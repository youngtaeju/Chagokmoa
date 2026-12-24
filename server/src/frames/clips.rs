//! 액자용 짧은 영상. 영상 표시를 켠 액자가 있을 때만 생성.

use anyhow::{Context, bail};
use sqlx::PgPool;
use uuid::Uuid;

use crate::{
    assets,
    error::AppResult,
    media::{process, storage, video},
    state::AppState,
};

/// `n` 번째(1부터) 짧은 영상 파일 이름.
pub fn file_name(n: i32) -> String {
    format!("frame-{n}.mp4")
}

/// 짧은 영상이 없는 ready 영상(휴지통 제외)의 `make_frame_clips` 작업 등록. 최근 촬영부터.
/// 켠 액자가 없으면 0. 대기 또는 실행 중인 자산은 제외, 이전 실패 행은 삭제(새 작업이 대체).
pub async fn enqueue_missing(pool: &PgPool) -> AppResult<u64> {
    let mut tx = pool.begin().await?;
    sqlx::query!("DELETE FROM jobs WHERE kind = 'make_frame_clips' AND status = 'failed'")
        .execute(&mut *tx)
        .await?;
    let ids = sqlx::query_scalar!(
        "SELECT id FROM assets a
         WHERE kind = 'video' AND status = 'ready' AND frame_clips IS NULL
           AND deleted_at IS NULL
           AND EXISTS (SELECT 1 FROM frames WHERE approved_at IS NOT NULL AND show_videos)
           AND NOT EXISTS (SELECT 1 FROM jobs j
                           WHERE j.kind = 'make_frame_clips'
                             AND j.status IN ('queued', 'running')
                             AND j.payload ->> 'asset_id' = a.id::text)
         ORDER BY taken_at DESC, id"
    )
    .fetch_all(&mut *tx)
    .await?;
    let job_ids: Vec<Uuid> = ids.iter().map(|_| Uuid::now_v7()).collect();
    let res = sqlx::query!(
        "INSERT INTO jobs (id, kind, payload, run_after)
         SELECT job_id, 'make_frame_clips', jsonb_build_object('asset_id', asset_id),
                now() + ord * interval '1 microsecond'
         FROM UNNEST($1::uuid[], $2::uuid[]) WITH ORDINALITY AS t(job_id, asset_id, ord)",
        &job_ids,
        &ids,
    )
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(res.rows_affected())
}

/// 방금 처리한 영상 하나의 작업 등록. 밀린 짧은 영상보다 먼저. 켠 액자가 없으면 할 일 없음.
/// 실패는 경고만. 자산은 이미 ready, 서버 시작 때 다시 등록.
pub async fn enqueue_for(pool: &PgPool, asset_id: Uuid) {
    let res = sqlx::query!(
        "INSERT INTO jobs (id, kind, payload, run_after)
         SELECT $1, 'make_frame_clips', jsonb_build_object('asset_id', $2::uuid), 'epoch'
         WHERE EXISTS (SELECT 1 FROM frames WHERE approved_at IS NOT NULL AND show_videos)
           AND NOT EXISTS (SELECT 1 FROM jobs
                           WHERE kind = 'make_frame_clips' AND status = 'queued'
                             AND payload ->> 'asset_id' = $2::uuid::text)",
        Uuid::now_v7(),
        asset_id,
    )
    .execute(pool)
    .await;
    if let Err(err) = res {
        tracing::warn!(%err, %asset_id, "frame clips enqueue failed");
    }
}

/// `make_frame_clips` 작업 1개. 재생본(없으면 원본)에서 만들고 개수 기록.
/// ready 영상이 아니거나, 이미 있거나, 켠 액자가 없으면 할 일 없이 `Ok`. 실패는 에러(자산 상태 불변).
pub async fn make_for(state: &AppState, asset_id: Uuid) -> anyhow::Result<()> {
    let _lock = state.derivative_locks.acquire(asset_id).await;
    let Some(src) = sqlx::query!(
        r#"SELECT original_path,
                  COALESCE(derivatives->'playback'->'formats' ? 'mp4', false) AS "playback!"
           FROM assets
           WHERE id = $1 AND kind = 'video' AND status = 'ready' AND frame_clips IS NULL
             AND EXISTS (SELECT 1 FROM frames WHERE approved_at IS NOT NULL AND show_videos)"#,
        asset_id
    )
    .fetch_optional(&state.pool)
    .await?
    else {
        return Ok(());
    };
    let data_dir = &state.config.data_dir;
    let dir = storage::derivative_dir(data_dir, asset_id);
    // 새로 만들면 "없는 파생물만 재생성" 대상에서 빠짐.
    if !tokio::fs::try_exists(&dir)
        .await
        .context("check derivatives")?
    {
        bail!("derivatives missing");
    }
    let input = if src.playback {
        dir.join("playback.mp4")
    } else {
        data_dir.join(&src.original_path)
    };
    let probe = video::probe(&input).await.context("probe")?;
    let mut count: i16 = 0;
    for (n, start) in (1..).zip(video::clip_starts(probe.duration_ms)) {
        let dst = dir.join(file_name(n));
        let tmp = dir.join(format!("{}.tmp", file_name(n)));
        if let Err(err) = video::make_clip(&input, &tmp, start, &probe).await {
            process::remove_file(&tmp)
                .await
                .context("remove partial clip")?;
            return Err(err.context("clip"));
        }
        // 소리만 긴 파일의 뒤쪽 구간은 영상 없는 파일이 됨. 거기까지만.
        if let Err(err) = video::probe(&tmp).await {
            process::remove_file(&tmp)
                .await
                .context("remove empty clip")?;
            if count == 0 {
                return Err(err.context("probe clip"));
            }
            break;
        }
        tokio::fs::rename(&tmp, &dst).await.context("move clip")?;
        count = n as i16;
    }
    let stored = sqlx::query!(
        "UPDATE assets SET frame_clips = $2 WHERE id = $1 AND kind = 'video' AND status = 'ready'",
        asset_id,
        count,
    )
    .execute(&state.pool)
    .await?;
    if stored.rows_affected() == 0
        && assets::queries::source(&state.pool, asset_id)
            .await?
            .is_none()
    {
        process::remove_orphan_derivatives(state, asset_id).await;
    }
    Ok(())
}
