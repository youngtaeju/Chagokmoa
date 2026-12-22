//! 액자 사진 묶음. 묶음과 이미지가 같은 노출 조건을 씀.

use chrono::{DateTime, Duration, NaiveDate, Utc};
use rand::seq::SliceRandom;
use serde::Serialize;
use sqlx::{PgConnection, PgExecutor, PgPool, Postgres, Transaction};
use utoipa::ToSchema;
use uuid::Uuid;

use super::{FrameScope, device::FrameDevice};
use crate::{error::AppResult, memories::MemoryKind, settings};

/// 새 사진 구간 최대 장면 수. 장면마다 한 장.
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
    /// 장면 ID. 같은 날 비슷한 사진끼리 같은 값. 한 묶음에 같은 장면은 한 장.
    pub scene: Uuid,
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
    /// 여백 채우기용 흐린 미리보기. 없으면 `null`.
    #[schema(required = true)]
    pub blurhash: Option<String>,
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
    scene: Uuid,
    local_date: NaiveDate,
    width: Option<i32>,
    height: Option<i32>,
    dominant_color: Option<String>,
    caption: Option<String>,
    blurhash: Option<String>,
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
            scene: r.scene,
            local_date: r.local_date,
            width: r.width,
            height: r.height,
            dominant_color: r.dominant_color,
            caption: r.caption,
            blurhash: r.blurhash,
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
                 AND a.frame_excluded_at IS NULL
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

/// 새 사진, 추억, 바퀴 순으로 채운 묶음. 한 묶음에 같은 장면은 한 장.
/// 같은 액자의 요청이 겹쳐 바퀴 저장이 직렬화 실패하면 한 번 다시. 또 실패하면 저장 없이 결과만.
pub async fn bundle(
    pool: &PgPool,
    device: &FrameDevice,
    limit: i64,
    since: Option<DateTime<Utc>>,
    memory: bool,
) -> AppResult<FramePhotos> {
    match pick(pool, device, limit, since, memory).await? {
        Picked::Saved(b) => Ok(b),
        Picked::Conflict(_) => match pick(pool, device, limit, since, memory).await? {
            Picked::Saved(b) | Picked::Conflict(b) => Ok(b),
        },
    }
}

enum Picked {
    Saved(FramePhotos),
    /// 바퀴 저장 못 함.
    Conflict(FramePhotos),
}

/// 바퀴 하나(최근 또는 전체). 장면 순서는 `md5(seed || scene)`, 커서는 마지막으로 지나간 키.
#[derive(Default)]
struct Lap {
    seed: Option<Uuid>,
    cursor: Option<String>,
}

/// 한 스냅숏에서 묶음을 채우고 바퀴 상태 저장.
async fn pick(
    pool: &PgPool,
    device: &FrameDevice,
    limit: i64,
    since: Option<DateTime<Utc>>,
    memory: bool,
) -> AppResult<Picked> {
    let mut tx = pool
        .begin_with("BEGIN ISOLATION LEVEL REPEATABLE READ")
        .await?;
    let tz = settings::queries::load(&mut *tx).await?.timezone;
    let s = Scope::from(device);
    let today = sqlx::query_scalar!(r#"SELECT (now() AT TIME ZONE $1)::date AS "today!""#, tz)
        .fetch_one(&mut *tx)
        .await?;
    let (mut recent_lap, mut all_lap) = load_laps(&mut tx, device.id).await?;

    let (fresh, newest_at) = new_photos(&mut tx, &tz, &s, since, limit.min(MAX_NEW)).await?;
    // 사진 ID 가 아니라 장면 ID.
    let mut chosen: Vec<Uuid> = fresh.iter().map(|p| p.scene).collect();
    let mut items = fresh;

    let room = limit - items.len() as i64;
    if memory && room > 0 {
        let found = memory_photos(&mut tx, &tz, &s, today, &chosen, room.min(MAX_MEMORY)).await?;
        chosen.extend(found.iter().map(|p| p.scene));
        items.extend(found);
    }

    let room = limit - items.len() as i64;
    let recent_from = today - Duration::days(RECENT_DAYS);
    let mut scenes = take_lap(
        &mut tx,
        &tz,
        &s,
        Some(recent_from),
        &mut recent_lap,
        &mut chosen,
        (room + 2) / 3,
    )
    .await?;
    let rest = room - scenes.len() as i64;
    scenes.extend(take_lap(&mut tx, &tz, &s, None, &mut all_lap, &mut chosen, rest).await?);
    let mut shuffled = scene_photos(&mut tx, &tz, &s, &scenes).await?;
    shuffled.shuffle(&mut rand::rng());
    items.extend(shuffled);
    let bundle = FramePhotos { items, newest_at };

    match save_laps(tx, device.id, &recent_lap, &all_lap).await {
        Ok(()) => Ok(Picked::Saved(bundle)),
        Err(e) if is_serialization_failure(&e) => Ok(Picked::Conflict(bundle)),
        Err(e) => Err(e.into()),
    }
}

/// (최근, 전체) 바퀴. 액자 행이 사라졌으면 빈 바퀴.
async fn load_laps(conn: &mut PgConnection, frame: Uuid) -> AppResult<(Lap, Lap)> {
    let row = sqlx::query!(
        "SELECT recent_seed, recent_cursor, all_seed, all_cursor FROM frames WHERE id = $1",
        frame,
    )
    .fetch_optional(conn)
    .await?;
    Ok(row.map_or_else(Default::default, |r| {
        (
            Lap {
                seed: r.recent_seed,
                cursor: r.recent_cursor,
            },
            Lap {
                seed: r.all_seed,
                cursor: r.all_cursor,
            },
        )
    }))
}

async fn save_laps(
    mut tx: Transaction<'_, Postgres>,
    frame: Uuid,
    recent: &Lap,
    all: &Lap,
) -> Result<(), sqlx::Error> {
    sqlx::query!(
        "UPDATE frames
         SET recent_seed = $2, recent_cursor = $3, all_seed = $4, all_cursor = $5
         WHERE id = $1",
        frame,
        recent.seed,
        recent.cursor,
        all.seed,
        all.cursor,
    )
    .execute(&mut *tx)
    .await?;
    tx.commit().await
}

/// REPEATABLE READ 에서 스냅숏 뒤 커밋된 행을 고치려 할 때.
fn is_serialization_failure(e: &sqlx::Error) -> bool {
    matches!(e, sqlx::Error::Database(d) if d.code().as_deref() == Some("40001"))
}

/// 바퀴에서 `chosen` 에 없는 장면을 차례로 최대 `want` 개. 가져간 장면은 `chosen` 에 추가.
/// 끝에 닿으면 새 씨앗으로 한 번만 넘어감. `chosen` 의 장면은 건너뛰되 커서는 지나감.
async fn take_lap(
    conn: &mut PgConnection,
    tz: &str,
    s: &Scope<'_>,
    recent_from: Option<NaiveDate>,
    lap: &mut Lap,
    chosen: &mut Vec<Uuid>,
    want: i64,
) -> AppResult<Vec<Uuid>> {
    let mut taken = vec![];
    if want <= 0 {
        return Ok(taken);
    }
    // 처음 쓰는 바퀴는 이미 새 바퀴.
    let mut turned = lap.seed.is_none();
    loop {
        let seed = match lap.seed {
            Some(seed) => seed,
            None => {
                let seed = sqlx::query_scalar!(r#"SELECT gen_random_uuid() AS "seed!""#)
                    .fetch_one(&mut *conn)
                    .await?;
                lap.seed = Some(seed);
                lap.cursor = None;
                seed
            }
        };
        // 건너뛸 장면은 `chosen` 안에서만 나옴. 이만큼 읽고도 모자라면 바퀴 끝.
        let read = want - taken.len() as i64 + chosen.len() as i64;
        let rows = sqlx::query!(
            r#"SELECT scene AS "scene!", key AS "key!"
               FROM (
                   SELECT d.scene, md5($6::uuid::text || d.scene::text) COLLATE "C" AS key
                   FROM (
                       SELECT DISTINCT COALESCE(a.scene_id, a.id) AS scene
                       FROM assets a
                       WHERE a.kind = 'photo' AND a.status = 'ready' AND a.deleted_at IS NULL
                         AND a.frame_excluded_at IS NULL
                         AND a.derivatives->'preview'->'formats' ? 'webp'
                         AND ($2::text = 'all'
                              OR ($2 = 'babies' AND EXISTS (
                                    SELECT 1 FROM asset_babies ab
                                    WHERE ab.asset_id = a.id AND ab.baby_id = ANY($3::uuid[])))
                              OR ($2 = 'album' AND EXISTS (
                                    SELECT 1 FROM album_assets aa
                                    WHERE aa.asset_id = a.id AND aa.album_id = $4)))
                         AND ($5::date IS NULL OR (a.taken_at AT TIME ZONE $1)::date >= $5)
                   ) d
               ) k
               WHERE $7::text IS NULL OR key > $7
               ORDER BY key
               LIMIT $8"#,
            tz,
            s.kind,
            s.babies,
            s.album,
            recent_from,
            seed,
            lap.cursor,
            read,
        )
        .fetch_all(&mut *conn)
        .await?;
        for r in rows {
            if taken.len() as i64 == want {
                break;
            }
            lap.cursor = Some(r.key);
            if !chosen.contains(&r.scene) {
                chosen.push(r.scene);
                taken.push(r.scene);
            }
        }
        if taken.len() as i64 == want || turned {
            return Ok(taken);
        }
        lap.seed = None;
        turned = true;
    }
}

/// 장면마다 노출 가능한 사진 무작위 한 장. 대표 사진이 숨겨져도 나머지에서 고름.
async fn scene_photos(
    conn: &mut PgConnection,
    tz: &str,
    s: &Scope<'_>,
    scenes: &[Uuid],
) -> AppResult<Vec<FramePhoto>> {
    if scenes.is_empty() {
        return Ok(vec![]);
    }
    let rows = sqlx::query_as!(
        Row,
        r#"WITH pick AS (
               SELECT DISTINCT ON (COALESCE(a.scene_id, a.id)) a.id
               FROM assets a
               WHERE a.kind = 'photo' AND a.status = 'ready' AND a.deleted_at IS NULL
                 AND a.frame_excluded_at IS NULL
                 AND a.derivatives->'preview'->'formats' ? 'webp'
                 AND ($2::text = 'all'
                      OR ($2 = 'babies' AND EXISTS (
                            SELECT 1 FROM asset_babies ab
                            WHERE ab.asset_id = a.id AND ab.baby_id = ANY($3::uuid[])))
                      OR ($2 = 'album' AND EXISTS (
                            SELECT 1 FROM album_assets aa
                            WHERE aa.asset_id = a.id AND aa.album_id = $4)))
                 AND (a.scene_id = ANY($5::uuid[]) OR (a.scene_id IS NULL AND a.id = ANY($5)))
               ORDER BY COALESCE(a.scene_id, a.id), random()
           )
           SELECT a.id, COALESCE(a.scene_id, a.id) AS "scene!",
                  (a.taken_at AT TIME ZONE $1)::date AS "local_date!",
                  a.width, a.height, a.dominant_color, a.caption, a.blurhash,
                  ARRAY(SELECT b.name FROM asset_babies ab JOIN babies b ON b.id = ab.baby_id
                        WHERE ab.asset_id = a.id
                        ORDER BY b.sort_order, b.created_at, b.id) AS "baby_names!",
                  ARRAY(SELECT b.birth_date FROM asset_babies ab JOIN babies b ON b.id = ab.baby_id
                        WHERE ab.asset_id = a.id
                        ORDER BY b.sort_order, b.created_at, b.id) AS "baby_births!",
                  NULL::int AS "months_ago?"
           FROM pick JOIN assets a ON a.id = pick.id"#,
        tz,
        s.kind,
        s.babies,
        s.album,
        scenes,
    )
    .fetch_all(conn)
    .await?;
    Ok(rows.into_iter().map(FramePhoto::from).collect())
}

/// `since` 이후 올라온 사진과 다음 기준 시각. 최근에 올린 장면부터 최대 `cap` 장면,
/// 장면마다 무작위 한 장, 장면이 처음 올라온 순. 넘친 사진은 다음 요청의 새 사진이 아니라 바퀴에서.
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
             AND a.frame_excluded_at IS NULL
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
        r#"WITH n AS (
               SELECT a.id, COALESCE(a.scene_id, a.id) AS scene, a.created_at
               FROM assets a
               WHERE a.kind = 'photo' AND a.status = 'ready' AND a.deleted_at IS NULL
                 AND a.frame_excluded_at IS NULL
                 AND a.derivatives->'preview'->'formats' ? 'webp'
                 AND ($2::text = 'all'
                      OR ($2 = 'babies' AND EXISTS (
                            SELECT 1 FROM asset_babies ab
                            WHERE ab.asset_id = a.id AND ab.baby_id = ANY($3::uuid[])))
                      OR ($2 = 'album' AND EXISTS (
                            SELECT 1 FROM album_assets aa
                            WHERE aa.asset_id = a.id AND aa.album_id = $4)))
                 AND a.created_at > $5
                 AND ($6::timestamptz IS NULL OR a.created_at < $6)
           ),
           latest AS (
               SELECT scene, min(created_at) AS first_at
               FROM n
               GROUP BY scene
               ORDER BY max(created_at) DESC, scene
               LIMIT $7
           ),
           pick AS (
               SELECT DISTINCT ON (n.scene) n.id, n.scene, latest.first_at
               FROM n JOIN latest USING (scene)
               ORDER BY n.scene, random()
           )
           SELECT a.id, pick.scene AS "scene!",
                  (a.taken_at AT TIME ZONE $1)::date AS "local_date!",
                  a.width, a.height, a.dominant_color, a.caption, a.blurhash,
                  (SELECT max(created_at) FROM n) AS "newest!",
                  ARRAY(SELECT b.name FROM asset_babies ab JOIN babies b ON b.id = ab.baby_id
                        WHERE ab.asset_id = a.id
                        ORDER BY b.sort_order, b.created_at, b.id) AS "baby_names!",
                  ARRAY(SELECT b.birth_date FROM asset_babies ab JOIN babies b ON b.id = ab.baby_id
                        WHERE ab.asset_id = a.id
                        ORDER BY b.sort_order, b.created_at, b.id) AS "baby_births!"
           FROM pick JOIN assets a ON a.id = pick.id
           ORDER BY pick.first_at, a.id"#,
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
    let newest = rows.first().map_or(since, |r| r.newest);
    let items = rows
        .into_iter()
        .map(|r| {
            FramePhoto::from(Row {
                id: r.id,
                scene: r.scene,
                local_date: r.local_date,
                width: r.width,
                height: r.height,
                dominant_color: r.dominant_color,
                caption: r.caption,
                blurhash: r.blurhash,
                baby_names: r.baby_names,
                baby_births: r.baby_births,
                months_ago: None,
            })
        })
        .collect();
    Ok((items, newest))
}

/// 추억 날짜의 사진(장면마다 무작위 한 장, 촬영 순). `exclude` 는 장면 ID.
/// 날짜 규칙은 `memories::pick` 과 같고 후보는 노출 가능한 사진의 날짜만.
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
               SELECT a.id, COALESCE(a.scene_id, a.id) AS scene, a.taken_at, a.width, a.height,
                      a.dominant_color, a.caption, a.blurhash,
                      (a.taken_at AT TIME ZONE $1)::date AS local_date
               FROM assets a
               WHERE a.kind = 'photo' AND a.status = 'ready' AND a.deleted_at IS NULL
                 AND a.frame_excluded_at IS NULL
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
           ),
           pick AS (
               SELECT DISTINCT ON (e.scene) e.*, best.months_ago
               FROM e JOIN best ON best.date = e.local_date
               WHERE e.scene <> ALL($6::uuid[])
               ORDER BY e.scene, random()
           )
           SELECT p.id, p.scene AS "scene!", p.local_date AS "local_date!", p.width, p.height,
                  p.dominant_color, p.caption, p.blurhash,
                  ARRAY(SELECT b.name FROM asset_babies ab JOIN babies b ON b.id = ab.baby_id
                        WHERE ab.asset_id = p.id
                        ORDER BY b.sort_order, b.created_at, b.id) AS "baby_names!",
                  ARRAY(SELECT b.birth_date FROM asset_babies ab JOIN babies b ON b.id = ab.baby_id
                        WHERE ab.asset_id = p.id
                        ORDER BY b.sort_order, b.created_at, b.id) AS "baby_births!",
                  p.months_ago AS "months_ago?"
           FROM pick p
           ORDER BY p.taken_at, p.id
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
