//! 액자 사진 묶음. 묶음과 이미지가 같은 노출 조건을 씀.

use chrono::{DateTime, Duration, NaiveDate, Utc};
use rand::seq::SliceRandom;
use serde::Serialize;
use sqlx::{PgConnection, PgExecutor, PgPool};
use utoipa::ToSchema;
use uuid::Uuid;

use super::{FrameScope, device::FrameDevice};
use crate::{error::AppResult, memories::MemoryKind, settings};

/// 새 사진 구간 최대 장수.
const MAX_NEW: i64 = 20;
/// 추억 구간 최대 장수.
const MAX_MEMORY: i64 = 10;
/// "최근" 으로 치는 촬영 기간(일).
const RECENT_DAYS: i64 = 60;
pub const MAX_LIMIT: i64 = 50;
pub const DEFAULT_LIMIT: i64 = 30;

#[derive(Debug, Serialize, ToSchema)]
pub struct FrameBaby {
    pub name: String,
    pub birth_date: NaiveDate,
}

/// 추억으로 고른 사진의 표시. `n` 은 `kind` 단위 경과 수.
#[derive(Debug, Serialize, ToSchema)]
pub struct FrameMemory {
    pub kind: MemoryKind,
    pub n: i32,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct FramePhoto {
    pub id: Uuid,
    /// 인스턴스 시간대 기준 촬영 날짜.
    pub local_date: NaiveDate,
    #[schema(required = true)]
    pub width: Option<i32>,
    #[schema(required = true)]
    pub height: Option<i32>,
    #[schema(required = true)]
    pub dominant_color: Option<String>,
    #[schema(required = true)]
    pub caption: Option<String>,
    /// 태그된 아기. 정렬 순서대로.
    pub babies: Vec<FrameBaby>,
    /// 추억으로 고른 사진만.
    #[schema(required = true)]
    pub memory: Option<FrameMemory>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct FramePhotos {
    pub items: Vec<FramePhoto>,
    /// 다음 요청의 `since`. 이 시각 이후 올라온 사진이 새 사진.
    pub newest_at: DateTime<Utc>,
}

/// 쿼리 매개변수로 넘기는 범위 조건. 빈 대상은 0장이며 전체로 넓어지지 않음.
struct Scope<'a> {
    kind: &'static str,
    babies: &'a [Uuid],
    album: Option<Uuid>,
}

impl<'a> From<&'a FrameDevice> for Scope<'a> {
    fn from(d: &'a FrameDevice) -> Self {
        Scope {
            kind: match d.settings.scope {
                FrameScope::All => "all",
                FrameScope::Babies => "babies",
                FrameScope::Album => "album",
            },
            babies: &d.settings.baby_ids,
            album: d.settings.album_id,
        }
    }
}

struct Row {
    id: Uuid,
    local_date: NaiveDate,
    width: Option<i32>,
    height: Option<i32>,
    dominant_color: Option<String>,
    caption: Option<String>,
    baby_names: Vec<String>,
    baby_births: Vec<NaiveDate>,
    months_ago: Option<i32>,
}

impl From<Row> for FramePhoto {
    fn from(r: Row) -> Self {
        let memory = r.months_ago.map(|m| {
            if m % 12 == 0 {
                FrameMemory {
                    kind: MemoryKind::Years,
                    n: m / 12,
                }
            } else {
                FrameMemory {
                    kind: MemoryKind::Months,
                    n: m,
                }
            }
        });
        FramePhoto {
            id: r.id,
            local_date: r.local_date,
            width: r.width,
            height: r.height,
            dominant_color: r.dominant_color,
            caption: r.caption,
            babies: r
                .baby_names
                .into_iter()
                .zip(r.baby_births)
                .map(|(name, birth_date)| FrameBaby { name, birth_date })
                .collect(),
            memory,
        }
    }
}

/// 사진 한 장이 이 액자에 보일 수 있는지. 이미지 응답용.
pub async fn is_visible(
    exec: impl PgExecutor<'_>,
    device: &FrameDevice,
    id: Uuid,
) -> AppResult<bool> {
    let s = Scope::from(device);
    let found = sqlx::query_scalar!(
        r#"SELECT EXISTS (
               SELECT 1 FROM assets a
               WHERE a.id = $1
                 AND a.kind = 'photo' AND a.status = 'ready' AND a.deleted_at IS NULL
                 AND a.derivatives->'preview'->'formats' ? 'webp'
                 AND ($2::text = 'all'
                      OR ($2 = 'babies' AND EXISTS (
                            SELECT 1 FROM asset_babies ab
                            WHERE ab.asset_id = a.id AND ab.baby_id = ANY($3::uuid[])))
                      OR ($2 = 'album' AND EXISTS (
                            SELECT 1 FROM album_assets aa
                            WHERE aa.asset_id = a.id AND aa.album_id = $4)))
           ) AS "found!""#,
        id,
        s.kind,
        s.babies,
        s.album,
    )
    .fetch_one(exec)
    .await?;
    Ok(found)
}

/// 한 번의 스냅숏에서 새 사진, 추억, 섞기 순으로 채운 묶음.
pub async fn bundle(
    pool: &PgPool,
    device: &FrameDevice,
    limit: i64,
    since: Option<DateTime<Utc>>,
    memory: bool,
) -> AppResult<FramePhotos> {
    let mut tx = pool
        .begin_with("BEGIN ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        .await?;
    let tz = settings::queries::load(&mut *tx).await?.timezone;
    let s = Scope::from(device);
    let today = sqlx::query_scalar!(r#"SELECT (now() AT TIME ZONE $1)::date AS "today!""#, tz)
        .fetch_one(&mut *tx)
        .await?;

    let (fresh, newest_at) = new_photos(&mut tx, &tz, &s, since, limit.min(MAX_NEW)).await?;
    let mut chosen: Vec<Uuid> = fresh.iter().map(|p| p.id).collect();
    let mut items = fresh;

    let room = limit - items.len() as i64;
    if memory && room > 0 {
        let found = memory_photos(&mut tx, &tz, &s, today, &chosen, room.min(MAX_MEMORY)).await?;
        chosen.extend(found.iter().map(|p| p.id));
        items.extend(found);
    }

    let room = limit - items.len() as i64;
    let recent_want = (room + 2) / 3;
    let mut shuffled = random_photos(&mut tx, &tz, &s, &chosen, Some(today), recent_want).await?;
    chosen.extend(shuffled.iter().map(|p| p.id));
    let rest = room - shuffled.len() as i64;
    shuffled.extend(random_photos(&mut tx, &tz, &s, &chosen, None, rest).await?);
    shuffled.shuffle(&mut rand::rng());
    items.extend(shuffled);
    tx.commit().await?;

    Ok(FramePhotos { items, newest_at })
}

/// `since` 이후 올라온 사진(오름차순)과 다음 기준 시각.
/// 범위 안에 처리 중인 사진이 있으면 그보다 앞선 것만. 늦게 끝난 사진이 건너뛰어지지 않게.
async fn new_photos(
    conn: &mut PgConnection,
    tz: &str,
    s: &Scope<'_>,
    since: Option<DateTime<Utc>>,
    cap: i64,
) -> AppResult<(Vec<FramePhoto>, DateTime<Utc>)> {
    let processing_from = sqlx::query_scalar!(
        r#"SELECT min(a.created_at) FROM assets a
           WHERE a.kind = 'photo' AND a.status = 'processing' AND a.deleted_at IS NULL
             AND ($1::text = 'all'
                  OR ($1 = 'babies' AND EXISTS (
                        SELECT 1 FROM asset_babies ab
                        WHERE ab.asset_id = a.id AND ab.baby_id = ANY($2::uuid[])))
                  OR ($1 = 'album' AND EXISTS (
                        SELECT 1 FROM album_assets aa
                        WHERE aa.asset_id = a.id AND aa.album_id = $3)))"#,
        s.kind,
        s.babies,
        s.album,
    )
    .fetch_one(&mut *conn)
    .await?;

    let Some(since) = since else {
        let newest = match processing_from {
            Some(from) => from - Duration::microseconds(1),
            None => {
                sqlx::query_scalar!(r#"SELECT now() AS "now!""#)
                    .fetch_one(&mut *conn)
                    .await?
            }
        };
        return Ok((vec![], newest));
    };

    let rows = sqlx::query!(
        r#"SELECT a.id, (a.taken_at AT TIME ZONE $1)::date AS "local_date!",
                  a.width, a.height, a.dominant_color, a.caption, a.created_at,
                  ARRAY(SELECT b.name FROM asset_babies ab JOIN babies b ON b.id = ab.baby_id
                        WHERE ab.asset_id = a.id
                        ORDER BY b.sort_order, b.created_at, b.id) AS "baby_names!",
                  ARRAY(SELECT b.birth_date FROM asset_babies ab JOIN babies b ON b.id = ab.baby_id
                        WHERE ab.asset_id = a.id
                        ORDER BY b.sort_order, b.created_at, b.id) AS "baby_births!"
           FROM assets a
           WHERE a.kind = 'photo' AND a.status = 'ready' AND a.deleted_at IS NULL
             AND a.derivatives->'preview'->'formats' ? 'webp'
             AND ($2::text = 'all'
                  OR ($2 = 'babies' AND EXISTS (
                        SELECT 1 FROM asset_babies ab
                        WHERE ab.asset_id = a.id AND ab.baby_id = ANY($3::uuid[])))
                  OR ($2 = 'album' AND EXISTS (
                        SELECT 1 FROM album_assets aa
                        WHERE aa.asset_id = a.id AND aa.album_id = $4))
                 )
             AND a.created_at > $5
             AND ($6::timestamptz IS NULL OR a.created_at < $6)
           ORDER BY a.created_at, a.id
           LIMIT $7"#,
        tz,
        s.kind,
        s.babies,
        s.album,
        since,
        processing_from,
        cap,
    )
    .fetch_all(&mut *conn)
    .await?;
    let newest = rows.last().map_or(since, |r| r.created_at);
    let items = rows
        .into_iter()
        .map(|r| {
            FramePhoto::from(Row {
                id: r.id,
                local_date: r.local_date,
                width: r.width,
                height: r.height,
                dominant_color: r.dominant_color,
                caption: r.caption,
                baby_names: r.baby_names,
                baby_births: r.baby_births,
                months_ago: None,
            })
        })
        .collect();
    Ok((items, newest))
}

/// 추억 날짜의 사진(촬영 순). 날짜 규칙은 `memories::pick` 과 같고 후보는 노출 가능한 사진의 날짜만.
async fn memory_photos(
    conn: &mut PgConnection,
    tz: &str,
    s: &Scope<'_>,
    today: NaiveDate,
    exclude: &[Uuid],
    cap: i64,
) -> AppResult<Vec<FramePhoto>> {
    let rows = sqlx::query_as!(
        Row,
        r#"WITH e AS (
               SELECT a.id, a.taken_at, a.width, a.height, a.dominant_color, a.caption,
                      (a.taken_at AT TIME ZONE $1)::date AS local_date
               FROM assets a
               WHERE a.kind = 'photo' AND a.status = 'ready' AND a.deleted_at IS NULL
                 AND a.derivatives->'preview'->'formats' ? 'webp'
                 AND ($2::text = 'all'
                      OR ($2 = 'babies' AND EXISTS (
                            SELECT 1 FROM asset_babies ab
                            WHERE ab.asset_id = a.id AND ab.baby_id = ANY($3::uuid[])))
                      OR ($2 = 'album' AND EXISTS (
                            SELECT 1 FROM album_assets aa
                            WHERE aa.asset_id = a.id AND aa.album_id = $4)))
           ),
           c AS (
               SELECT DISTINCT e.local_date AS date,
                      ((date_part('year', $5::date) - date_part('year', e.local_date)) * 12
                       + date_part('month', $5::date) - date_part('month', e.local_date))::int
                        AS months_ago
               FROM e
               WHERE e.local_date < $5::date
                 AND date_part('day', e.local_date) = date_part('day', $5::date)
           ),
           best AS (
               SELECT date, months_ago FROM c
               WHERE months_ago % 12 = 0 OR months_ago <= 11
               ORDER BY (months_ago % 12 = 0) DESC, months_ago ASC
               LIMIT 1
           )
           SELECT e.id, e.local_date AS "local_date!", e.width, e.height, e.dominant_color,
                  e.caption,
                  ARRAY(SELECT b.name FROM asset_babies ab JOIN babies b ON b.id = ab.baby_id
                        WHERE ab.asset_id = e.id
                        ORDER BY b.sort_order, b.created_at, b.id) AS "baby_names!",
                  ARRAY(SELECT b.birth_date FROM asset_babies ab JOIN babies b ON b.id = ab.baby_id
                        WHERE ab.asset_id = e.id
                        ORDER BY b.sort_order, b.created_at, b.id) AS "baby_births!",
                  best.months_ago AS "months_ago?"
           FROM e JOIN best ON best.date = e.local_date
           WHERE e.id <> ALL($6::uuid[])
           ORDER BY e.taken_at, e.id
           LIMIT $7"#,
        tz,
        s.kind,
        s.babies,
        s.album,
        today,
        exclude,
        cap,
    )
    .fetch_all(conn)
    .await?;
    Ok(rows.into_iter().map(FramePhoto::from).collect())
}

/// `exclude` 를 뺀 무작위 `want` 장. `recent_today` 가 있으면 최근 60일 촬영분 중에서만.
async fn random_photos(
    conn: &mut PgConnection,
    tz: &str,
    s: &Scope<'_>,
    exclude: &[Uuid],
    recent_today: Option<NaiveDate>,
    want: i64,
) -> AppResult<Vec<FramePhoto>> {
    if want <= 0 {
        return Ok(vec![]);
    }
    let recent_from = recent_today.map(|d| d - Duration::days(RECENT_DAYS));
    let rows = sqlx::query_as!(
        Row,
        r#"SELECT a.id, (a.taken_at AT TIME ZONE $1)::date AS "local_date!",
                  a.width, a.height, a.dominant_color, a.caption,
                  ARRAY(SELECT b.name FROM asset_babies ab JOIN babies b ON b.id = ab.baby_id
                        WHERE ab.asset_id = a.id
                        ORDER BY b.sort_order, b.created_at, b.id) AS "baby_names!",
                  ARRAY(SELECT b.birth_date FROM asset_babies ab JOIN babies b ON b.id = ab.baby_id
                        WHERE ab.asset_id = a.id
                        ORDER BY b.sort_order, b.created_at, b.id) AS "baby_births!",
                  NULL::int AS "months_ago?"
           FROM assets a
           WHERE a.kind = 'photo' AND a.status = 'ready' AND a.deleted_at IS NULL
             AND a.derivatives->'preview'->'formats' ? 'webp'
             AND ($2::text = 'all'
                  OR ($2 = 'babies' AND EXISTS (
                        SELECT 1 FROM asset_babies ab
                        WHERE ab.asset_id = a.id AND ab.baby_id = ANY($3::uuid[])))
                  OR ($2 = 'album' AND EXISTS (
                        SELECT 1 FROM album_assets aa
                        WHERE aa.asset_id = a.id AND aa.album_id = $4)))
             AND a.id <> ALL($5::uuid[])
             AND ($6::date IS NULL OR (a.taken_at AT TIME ZONE $1)::date >= $6)
           ORDER BY random()
           LIMIT $7"#,
        tz,
        s.kind,
        s.babies,
        s.album,
        exclude,
        recent_from,
        want,
    )
    .fetch_all(conn)
    .await?;
    Ok(rows.into_iter().map(FramePhoto::from).collect())
}
