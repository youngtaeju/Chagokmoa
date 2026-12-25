//! 모든 액자에서 제외한 사진과 영상.

use chrono::{DateTime, Utc};
use sqlx::{PgExecutor, PgPool};
use uuid::Uuid;

use super::ExcludedItem;
use crate::{
    albums::check_count,
    assets::{AssetKind, AssetStatus, AssetSummary},
    error::{AppError, AppResult},
    links,
};

const MAX_SIMILAR: i64 = 500;

/// 제외 후 비슷한 사진(같은 장면의 아직 제외 안 한 ready 사진) 반환. 이미 제외한 사진은 처음 시각 유지.
/// 영상은 비슷한 사진 없음.
/// 개수 오류 400 `request.invalidBody`, 없는 항목이나 휴지통이 하나라도 있으면 404 `asset.notFound`.
pub async fn exclude(pool: &PgPool, ids: &[Uuid]) -> AppResult<Vec<Uuid>> {
    check_count(ids)?;
    let ids = links::dedup(ids);
    let mut tx = pool.begin().await?;
    // 장면 묶기와 같은 ID 순 잠금. 교착 방지.
    let locked = sqlx::query_scalar!(
        "SELECT id FROM assets
         WHERE id = ANY($1) AND deleted_at IS NULL
         ORDER BY id FOR NO KEY UPDATE",
        &ids,
    )
    .fetch_all(&mut *tx)
    .await?;
    if locked.len() != ids.len() {
        return Err(AppError::NotFound("asset.notFound"));
    }
    sqlx::query!(
        "UPDATE assets SET frame_excluded_at = now()
         WHERE id = ANY($1) AND frame_excluded_at IS NULL",
        &ids,
    )
    .execute(&mut *tx)
    .await?;
    // 요청한 사진은 위에서 모두 제외된 상태라 결과에 없음.
    let similar = sqlx::query_scalar!(
        "SELECT id FROM assets
         WHERE scene_id IN (SELECT scene_id FROM assets
                            WHERE id = ANY($1) AND scene_id IS NOT NULL)
           AND kind = 'photo' AND status = 'ready' AND deleted_at IS NULL
           AND frame_excluded_at IS NULL
         ORDER BY taken_at, id
         LIMIT $2",
        &ids,
        MAX_SIMILAR,
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(similar)
}

/// 되돌리기. 휴지통 사진 포함. 없는 사진과 제외 안 한 사진은 무시. 개수 오류 400 `request.invalidBody`.
pub async fn include(pool: &PgPool, ids: &[Uuid]) -> AppResult<()> {
    check_count(ids)?;
    let mut tx = pool.begin().await?;
    // 장면 묶기와 같은 ID 순 잠금. 교착 방지.
    sqlx::query!(
        "SELECT id FROM assets WHERE id = ANY($1) ORDER BY id FOR NO KEY UPDATE",
        ids,
    )
    .fetch_all(&mut *tx)
    .await?;
    sqlx::query!(
        "UPDATE assets SET frame_excluded_at = NULL
         WHERE id = ANY($1) AND frame_excluded_at IS NOT NULL",
        ids,
    )
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(())
}

/// 제외한 시각 최신순. 휴지통 제외. `limit` 만큼 가져오며 호출 측이 +1 로 다음 페이지 판정.
pub async fn list(
    exec: impl PgExecutor<'_>,
    timezone: &str,
    cursor: Option<(DateTime<Utc>, Uuid)>,
    limit: i64,
) -> AppResult<Vec<ExcludedItem>> {
    let (cursor_ts, cursor_id) = cursor.unzip();
    let rows = sqlx::query!(
        r#"SELECT a.id, a.kind AS "kind: AssetKind", a.status AS "status: AssetStatus",
                  a.taken_at, (a.taken_at AT TIME ZONE $1)::date AS "local_date!",
                  a.width, a.height, a.duration_ms, a.blurhash, a.dominant_color, a.uploaded_by,
                  COALESCE((SELECT array_agg(b.id ORDER BY b.sort_order, b.created_at, b.id)
                            FROM asset_babies ab JOIN babies b ON b.id = ab.baby_id
                            WHERE ab.asset_id = a.id), '{}') AS "baby_ids!",
                  a.derivatives, a.frame_excluded_at AS "excluded_at!"
           FROM assets a
           WHERE a.frame_excluded_at IS NOT NULL AND a.deleted_at IS NULL
             AND ($2::timestamptz IS NULL OR (a.frame_excluded_at, a.id) < ($2, $3::uuid))
           ORDER BY a.frame_excluded_at DESC, a.id DESC
           LIMIT $4"#,
        timezone,
        cursor_ts,
        cursor_id,
        limit,
    )
    .fetch_all(exec)
    .await?;
    Ok(rows
        .into_iter()
        .map(|r| ExcludedItem {
            asset: AssetSummary {
                id: r.id,
                kind: r.kind,
                status: r.status,
                taken_at: r.taken_at,
                local_date: r.local_date,
                width: r.width,
                height: r.height,
                duration_ms: r.duration_ms,
                blurhash: r.blurhash,
                dominant_color: r.dominant_color,
                uploaded_by: r.uploaded_by,
                baby_ids: r.baby_ids,
                derivatives: r.derivatives,
            },
            excluded_at: r.excluded_at,
        })
        .collect())
}
