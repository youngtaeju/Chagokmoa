//! 액자 장면 묶기. 같은 촬영 날짜(인스턴스 시간대)의 사진을 특징값 거리로 묶어 `assets.scene_id` 기록.

use anyhow::{Context, anyhow};
use chrono::{DateTime, Duration, NaiveDate, NaiveTime, Utc};
use sqlx::{PgExecutor, PgPool};
use uuid::Uuid;

use crate::{
    error::AppResult,
    jobs::Job,
    media::{
        image,
        signature::{self, SCENE_THRESHOLD, Signature},
        sniff::MediaType,
        storage,
    },
    settings,
    state::AppState,
};

/// 한 번에 묶는 최대 장 수. 평균 연결 계산량(n^3) 상한. 넘는 날은 촬영 순 조각별로 따로 묶음.
pub const MAX_DAY: usize = 300;

/// `day` 의 ready 사진(휴지통 포함, 영상과 특징값 없는 사진 제외) 다시 묶기.
/// 장면 ID 는 묶음 안 최소 자산 ID. 값이 바뀌는 행만 갱신.
pub async fn regroup_day(pool: &PgPool, tz: &str, day: NaiveDate) -> AppResult<()> {
    let mut tx = pool.begin().await?;
    // 같은 날짜 동시 실행 직렬화. 읽기부터 갱신까지 한 덩어리.
    sqlx::query!(
        "SELECT pg_advisory_xact_lock(hashtextextended('scene:' || $1::date::text, 0))",
        day
    )
    .execute(&mut *tx)
    .await?;
    // 시간대 오프셋(-12h ~ +14h)과 무관하게 그날을 담는 UTC 범위. 시간대 변환 없는 사전 조건.
    let midnight = day.and_time(NaiveTime::MIN).and_utc();
    let rows = sqlx::query!(
        r#"SELECT id, visual_sig AS "visual_sig!", scene_id FROM assets
           WHERE kind = 'photo' AND status = 'ready' AND visual_sig IS NOT NULL
             AND taken_at >= $3 AND taken_at < $4
             AND (taken_at AT TIME ZONE $1)::date = $2
           ORDER BY taken_at, id"#,
        tz,
        day,
        midnight - Duration::hours(14),
        midnight + Duration::hours(38),
    )
    .fetch_all(&mut *tx)
    .await?;
    if rows.is_empty() {
        return Ok(());
    }

    let sigs = rows
        .iter()
        .map(|r| {
            Signature::try_from(r.visual_sig.as_slice())
                .map_err(|_| anyhow!("visual_sig length {} for {}", r.visual_sig.len(), r.id))
        })
        .collect::<anyhow::Result<Vec<_>>>()?;
    let groups = tokio::task::spawn_blocking(move || {
        sigs.chunks(MAX_DAY)
            .enumerate()
            .flat_map(|(i, chunk)| {
                signature::group(chunk, SCENE_THRESHOLD)
                    .into_iter()
                    .map(move |g| g.into_iter().map(|j| i * MAX_DAY + j).collect::<Vec<_>>())
            })
            .collect::<Vec<_>>()
    })
    .await
    .context("scene grouping task")?;

    let mut ids = Vec::new();
    let mut scenes = Vec::new();
    for group in groups {
        let Some(scene) = group.iter().map(|&i| rows[i].id).min() else {
            continue;
        };
        for i in group {
            if rows[i].scene_id != Some(scene) {
                ids.push(rows[i].id);
                scenes.push(scene);
            }
        }
    }
    if !ids.is_empty() {
        // 여러 사진을 함께 갱신하는 다른 요청과 같은 ID 순 잠금. 교착 방지.
        sqlx::query!(
            "SELECT id FROM assets WHERE id = ANY($1) ORDER BY id FOR NO KEY UPDATE",
            &ids,
        )
        .fetch_all(&mut *tx)
        .await?;
        sqlx::query!(
            "UPDATE assets a SET scene_id = t.scene_id
             FROM UNNEST($1::uuid[], $2::uuid[]) AS t(id, scene_id)
             WHERE a.id = t.id",
            &ids,
            &scenes,
        )
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    Ok(())
}

/// 자산의 현재 촬영 날짜(인스턴스 시간대) 다시 묶기. 자산이 없으면 할 일 없음.
pub async fn regroup_asset_day(pool: &PgPool, asset_id: Uuid) -> AppResult<()> {
    let tz = settings::queries::load(pool).await?.timezone;
    let day = sqlx::query_scalar!(
        r#"SELECT (taken_at AT TIME ZONE $2)::date AS "day!" FROM assets WHERE id = $1"#,
        asset_id,
        tz,
    )
    .fetch_optional(pool)
    .await?;
    match day {
        Some(day) => regroup_day(pool, &tz, day).await,
        None => Ok(()),
    }
}

/// 시각들의 촬영 날짜(인스턴스 시간대)마다 다시 묶기. 촬영 시각 수정 때 옛 시각과 새 시각.
pub async fn regroup_at(pool: &PgPool, times: &[DateTime<Utc>]) -> AppResult<()> {
    let tz = settings::queries::load(pool).await?.timezone;
    let days = sqlx::query_scalar!(
        r#"SELECT DISTINCT (t AT TIME ZONE $1)::date AS "day!"
           FROM UNNEST($2::timestamptz[]) AS u(t)"#,
        tz,
        times,
    )
    .fetch_all(pool)
    .await?;
    for day in days {
        regroup_day(pool, &tz, day).await?;
    }
    Ok(())
}

/// 특징값 있는 모든 사진의 촬영 날짜(현재 시간대)마다 다시 묶기. 최근 날짜부터.
/// 특징값 없이 장면만 남은 사진은 먼저 장면 해제.
pub async fn regroup_all(pool: &PgPool) -> AppResult<()> {
    sqlx::query!(
        "UPDATE assets SET scene_id = NULL WHERE scene_id IS NOT NULL AND visual_sig IS NULL"
    )
    .execute(pool)
    .await?;
    let tz = settings::queries::load(pool).await?.timezone;
    let days = sqlx::query_scalar!(
        r#"SELECT DISTINCT (taken_at AT TIME ZONE $1)::date AS "day!" FROM assets
           WHERE kind = 'photo' AND status = 'ready' AND visual_sig IS NOT NULL
           ORDER BY 1 DESC"#,
        tz,
    )
    .fetch_all(pool)
    .await?;
    for day in days {
        regroup_day(pool, &tz, day).await?;
    }
    Ok(())
}

/// 특징값 없는 ready 사진(업그레이드 전 사진, 이전 계산 실패)의 `compute_signature` 작업 등록.
/// 대기 또는 실행 중인 자산은 제외, 이전 실패 행은 삭제(새 작업이 대체). 반환은 넣은 수.
pub async fn enqueue_missing(pool: &PgPool) -> AppResult<u64> {
    let mut tx = pool.begin().await?;
    sqlx::query!("DELETE FROM jobs WHERE kind = 'compute_signature' AND status = 'failed'")
        .execute(&mut *tx)
        .await?;
    let ids = sqlx::query_scalar!(
        "SELECT id FROM assets a
         WHERE kind = 'photo' AND status = 'ready' AND visual_sig IS NULL
           AND NOT EXISTS (SELECT 1 FROM jobs j
                           WHERE j.kind = 'compute_signature'
                             AND j.status IN ('queued', 'running')
                             AND j.payload ->> 'asset_id' = a.id::text)"
    )
    .fetch_all(&mut *tx)
    .await?;
    let job_ids: Vec<Uuid> = ids.iter().map(|_| Uuid::now_v7()).collect();
    let res = sqlx::query!(
        "INSERT INTO jobs (id, kind, payload)
         SELECT job_id, 'compute_signature', jsonb_build_object('asset_id', asset_id)
         FROM UNNEST($1::uuid[], $2::uuid[]) AS t(job_id, asset_id)",
        &job_ids,
        &ids,
    )
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(res.rows_affected())
}

/// 전체 다시 묶기 작업 등록. 대기 중인 작업이 있으면 생략(실행 중 작업은 옛 설정을 읽었을 수 있어 무시).
/// 이전 실패 행은 삭제. 넣었으면 `true`. 호출 측이 커밋 후 `AppState::jobs_wake.notify_one()`.
pub async fn enqueue_regroup(exec: impl PgExecutor<'_>) -> AppResult<bool> {
    let job = Job::RegroupScenes;
    let res = sqlx::query!(
        "WITH cleared AS (DELETE FROM jobs WHERE kind = $2 AND status = 'failed')
         INSERT INTO jobs (id, kind, payload)
         SELECT $1, $2, $3
         WHERE NOT EXISTS (SELECT 1 FROM jobs WHERE kind = $2 AND status = 'queued')",
        Uuid::now_v7(),
        job.kind(),
        job.payload(),
    )
    .execute(exec)
    .await?;
    Ok(res.rows_affected() == 1)
}

/// 특징값은 있는데 장면이 없는 ready 사진(처리 뒤 묶기 실패)이 있으면 전체 다시 묶기 작업 등록.
/// 서버 시작 시 워커 전 1회. 같은 작업이 대기 또는 실행 중이면 생략. 넣었으면 `true`.
pub async fn repair_ungrouped(pool: &PgPool) -> AppResult<bool> {
    let needed = sqlx::query_scalar!(
        r#"SELECT EXISTS (SELECT 1 FROM assets
                          WHERE kind = 'photo' AND status = 'ready'
                            AND visual_sig IS NOT NULL AND scene_id IS NULL)
              AND NOT EXISTS (SELECT 1 FROM jobs
                              WHERE kind = 'regroup_scenes' AND status IN ('queued', 'running'))
           AS "needed!""#
    )
    .fetch_one(pool)
    .await?;
    if !needed {
        return Ok(false);
    }
    enqueue_regroup(pool).await
}

/// `compute_signature` 작업 1개. `preview.webp` 로 특징값 계산과 저장 뒤 그 날짜 다시 묶기.
/// 자산이 없거나, ready 사진이 아니거나, 이미 특징값이 있으면 할 일 없이 `Ok`. 실패는 에러(자산 상태 불변).
pub async fn compute_for(state: &AppState, asset_id: Uuid) -> anyhow::Result<()> {
    let _lock = state.derivative_locks.acquire(asset_id).await;
    let pending = sqlx::query_scalar!(
        r#"SELECT EXISTS (SELECT 1 FROM assets
                          WHERE id = $1 AND kind = 'photo' AND status = 'ready'
                            AND visual_sig IS NULL) AS "pending!""#,
        asset_id
    )
    .fetch_one(&state.pool)
    .await?;
    if !pending {
        return Ok(());
    }
    let path = storage::derivative_dir(&state.config.data_dir, asset_id).join("preview.webp");
    // preview 는 회전 적용본. 방향 값 1(그대로).
    let sig = tokio::task::spawn_blocking(move || {
        image::decode(&path, MediaType::Webp, 1).map(|img| signature::compute(&img))
    })
    .await
    .context("signature task")??;
    let stored = sqlx::query!(
        "UPDATE assets SET visual_sig = $2
         WHERE id = $1 AND kind = 'photo' AND status = 'ready'",
        asset_id,
        &sig[..],
    )
    .execute(&state.pool)
    .await?;
    if stored.rows_affected() == 1 {
        regroup_asset_day(&state.pool, asset_id).await?;
    }
    Ok(())
}
