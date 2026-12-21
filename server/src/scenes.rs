//! 액자 장면 묶기. 같은 촬영 날짜(인스턴스 시간대)의 사진을 특징값 거리로 묶어 `assets.scene_id` 기록.

use anyhow::{Context, anyhow};
use chrono::NaiveDate;
use sqlx::PgPool;
use uuid::Uuid;

use crate::{
    error::AppResult,
    media::signature::{self, SCENE_THRESHOLD, Signature},
    settings,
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
    let rows = sqlx::query!(
        r#"SELECT id, visual_sig AS "visual_sig!", scene_id FROM assets
           WHERE kind = 'photo' AND status = 'ready' AND visual_sig IS NOT NULL
             AND (taken_at AT TIME ZONE $1)::date = $2
           ORDER BY taken_at, id"#,
        tz,
        day,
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
