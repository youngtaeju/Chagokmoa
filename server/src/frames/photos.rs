//! 액자 사진과 영상 묶음. 묶음과 파일 응답이 같은 노출 조건을 씀.

use chrono::{DateTime, Duration, NaiveDate, Utc};
use rand::seq::SliceRandom;
use serde::Serialize;
use sqlx::{PgConnection, PgExecutor, PgPool, Postgres, Transaction};
use utoipa::ToSchema;
use uuid::Uuid;

use super::{FrameScope, device::FrameDevice};
use crate::{assets::AssetKind, error::AppResult, memories::MemoryKind, settings};

/// 새 사진 구간 최대 장면 수. 장면마다 한 장.
const MAX_NEW: i64 = 20;
/// 추억 구간 최대 장수.
const MAX_MEMORY: i64 = 10;
/// 묶음에서 이만큼마다 영상 최대 하나.
const ITEMS_PER_VIDEO: i64 = 10;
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
#[derive(Debug, Clone, Copy, Serialize, ToSchema)]
pub struct FrameMemory {
    pub kind: MemoryKind,
    pub n: i32,
}

impl FrameMemory {
    fn from_months(m: i32) -> Self {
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
    }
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
    /// 영상이면 이번에 재생할 짧은 영상 번호(1부터). 사진은 `null`.
    #[schema(required = true)]
    pub clip: Option<i32>,
    /// 새로 올라와 먼저 보일 사진과 영상.
    pub fresh: bool,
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
    clip: Option<i32>,
}

impl From<Row> for FramePhoto {
    fn from(r: Row) -> Self {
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
            memory: r.months_ago.map(FrameMemory::from_months),
            clip: r.clip,
            fresh: false,
        }
    }
}

/// 이 액자에 보일 수 있는 항목의 짧은 영상 수(사진은 0). 안 보이면 `None`. 이미지와 영상 응답용.
pub async fn visible_clips(
    exec: impl PgExecutor<'_>,
    device: &FrameDevice,
    id: Uuid,
) -> AppResult<Option<i32>> {
    let s = Scope::from(device);
    let clips = sqlx::query_scalar!(
        r#"SELECT CASE WHEN a.kind = 'video' THEN a.frame_clips ELSE 0 END AS "clips!"
           FROM assets a
           WHERE a.id = $1
             AND (a.kind = 'photo' OR ($5 AND a.frame_clips IS NOT NULL))
             AND a.status = 'ready' AND a.deleted_at IS NULL
             AND a.frame_excluded_at IS NULL
             AND a.derivatives->'preview'->'formats' ? 'webp'
             AND ($2::text = 'all'
                  OR ($2 = 'babies' AND EXISTS (
                        SELECT 1 FROM asset_babies ab
                        WHERE ab.asset_id = a.id AND ab.baby_id = ANY($3::uuid[])))
                  OR ($2 = 'album' AND EXISTS (
                        SELECT 1 FROM album_assets aa
                        WHERE aa.asset_id = a.id AND aa.album_id = $4)))"#,
        id,
        s.kind,
        s.babies,
        s.album,
        device.settings.show_videos,
    )
    .fetch_optional(exec)
    .await?;
    Ok(clips)
}

/// 새 사진, 추억, 바퀴 순으로 채운 묶음. 한 묶음에 같은 장면은 한 장. 영상은 그 사이에 고르게.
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

/// 바퀴 하나(최근 사진, 전체 사진, 영상). 장면 순서는 `md5(seed || scene)`, 커서는 마지막으로 지나간 키.
#[derive(Default)]
struct Lap {
    seed: Option<Uuid>,
    cursor: Option<String>,
}

/// 바퀴가 도는 대상.
enum Source {
    /// 이 날짜부터 찍은 사진.
    Recent(NaiveDate),
    All,
    Videos,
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
    let mut laps = load_laps(&mut tx, device.id).await?;
    let max_videos = if device.settings.show_videos {
        limit / ITEMS_PER_VIDEO
    } else {
        0
    };

    let new_videos = new_videos(&mut tx, &s, &mut laps.video_since, max_videos).await?;
    let mut videos = new_videos.clone();

    let cap = (limit - videos.len() as i64).min(MAX_NEW);
    let (fresh, newest_at) = new_photos(&mut tx, &tz, &s, since, cap).await?;
    // 사진 ID 가 아니라 장면 ID.
    let mut chosen: Vec<Uuid> = fresh.iter().map(|p| p.scene).collect();
    let mut items = fresh;
    for p in &mut items {
        p.fresh = true;
    }

    let mut memory_day = None;
    let room = limit - (items.len() + videos.len()) as i64;
    if memory && room > 0 {
        let found = memory_photos(&mut tx, &tz, &s, today, &chosen, room.min(MAX_MEMORY)).await?;
        chosen.extend(found.iter().map(|p| p.scene));
        memory_day = found.first().map(|p| (p.local_date, p.memory));
        items.extend(found);
    }

    let room = limit - items.len() as i64;
    if let Some((day, _)) = memory_day {
        let want = max_videos.min(room) - videos.len() as i64;
        videos.extend(day_videos(&mut tx, &tz, &s, day, &videos, want).await?);
    }
    let want = max_videos.min(room) - videos.len() as i64;
    let mut chosen_videos = videos.clone();
    videos.extend(
        take_lap(
            &mut tx,
            &tz,
            &s,
            Source::Videos,
            &mut laps.video,
            &mut chosen_videos,
            want,
        )
        .await?,
    );

    let room = room - videos.len() as i64;
    let recent_from = today - Duration::days(RECENT_DAYS);
    let mut scenes = take_lap(
        &mut tx,
        &tz,
        &s,
        Source::Recent(recent_from),
        &mut laps.recent,
        &mut chosen,
        (room + 2) / 3,
    )
    .await?;
    let rest = room - scenes.len() as i64;
    scenes.extend(
        take_lap(
            &mut tx,
            &tz,
            &s,
            Source::All,
            &mut laps.all,
            &mut chosen,
            rest,
        )
        .await?,
    );
    let mut shuffled = scene_photos(&mut tx, &tz, &s, AssetKind::Photo, &scenes).await?;
    shuffled.shuffle(&mut rand::rng());
    items.extend(shuffled);

    let mut found = scene_photos(&mut tx, &tz, &s, AssetKind::Video, &videos).await?;
    found.sort_by_key(|v| videos.iter().position(|id| *id == v.id));
    for v in &mut found {
        v.fresh = new_videos.contains(&v.id);
    }
    if let Some((day, label)) = memory_day {
        for v in found.iter_mut().filter(|v| v.local_date == day) {
            v.memory = label;
        }
    }
    let bundle = FramePhotos {
        items: spread(items, found, !new_videos.is_empty()),
        newest_at,
    };

    match save_laps(tx, device.id, &laps).await {
        Ok(()) => Ok(Picked::Saved(bundle)),
        Err(e) if is_serialization_failure(&e) => Ok(Picked::Conflict(bundle)),
        Err(e) => Err(e.into()),
    }
}

/// 영상을 묶음 전체에 같은 간격으로. `first` 면 맨 앞부터(새 영상), 아니면 간격의 절반 뒤부터.
fn spread(photos: Vec<FramePhoto>, videos: Vec<FramePhoto>, first: bool) -> Vec<FramePhoto> {
    let total = photos.len() + videos.len();
    let count = videos.len();
    let mut photos = photos.into_iter();
    let mut out = Vec::with_capacity(total);
    for (i, video) in videos.into_iter().enumerate() {
        let twice = if first { 2 * i } else { 2 * i + 1 };
        let at = twice * total / (2 * count);
        out.extend(photos.by_ref().take(at.saturating_sub(out.len())));
        out.push(video);
    }
    out.extend(photos);
    out
}

/// 액자의 고르기 상태.
#[derive(Default)]
struct Laps {
    recent: Lap,
    all: Lap,
    video: Lap,
    /// 이 시각 뒤에 올라온 영상이 새 영상.
    video_since: Option<DateTime<Utc>>,
}

/// 액자 행이 사라졌으면 빈 상태.
async fn load_laps(conn: &mut PgConnection, frame: Uuid) -> AppResult<Laps> {
    let row = sqlx::query!(
        "SELECT recent_seed, recent_cursor, all_seed, all_cursor,
                video_seed, video_cursor, video_since
         FROM frames WHERE id = $1",
        frame,
    )
    .fetch_optional(conn)
    .await?;
    Ok(row.map_or_else(Default::default, |r| Laps {
        recent: Lap {
            seed: r.recent_seed,
            cursor: r.recent_cursor,
        },
        all: Lap {
            seed: r.all_seed,
            cursor: r.all_cursor,
        },
        video: Lap {
            seed: r.video_seed,
            cursor: r.video_cursor,
        },
        video_since: r.video_since,
    }))
}

async fn save_laps(
    mut tx: Transaction<'_, Postgres>,
    frame: Uuid,
    laps: &Laps,
) -> Result<(), sqlx::Error> {
    sqlx::query!(
        "UPDATE frames
         SET recent_seed = $2, recent_cursor = $3, all_seed = $4, all_cursor = $5,
             video_seed = $6, video_cursor = $7, video_since = $8
         WHERE id = $1",
        frame,
        laps.recent.seed,
        laps.recent.cursor,
        laps.all.seed,
        laps.all.cursor,
        laps.video.seed,
        laps.video.cursor,
        laps.video_since,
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
/// 영상은 장면이 없어 하나하나가 장면.
async fn take_lap(
    conn: &mut PgConnection,
    tz: &str,
    s: &Scope<'_>,
    source: Source,
    lap: &mut Lap,
    chosen: &mut Vec<Uuid>,
    want: i64,
) -> AppResult<Vec<Uuid>> {
    let (kind, recent_from) = match source {
        Source::Recent(from) => (AssetKind::Photo, Some(from)),
        Source::All => (AssetKind::Photo, None),
        Source::Videos => (AssetKind::Video, None),
    };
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
                       WHERE a.kind = $9 AND (a.kind = 'photo' OR a.frame_clips IS NOT NULL)
                         AND a.status = 'ready' AND a.deleted_at IS NULL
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
            kind as AssetKind,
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
/// 영상은 짧은 영상 번호도 무작위.
async fn scene_photos(
    conn: &mut PgConnection,
    tz: &str,
    s: &Scope<'_>,
    kind: AssetKind,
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
               WHERE a.kind = $6 AND (a.kind = 'photo' OR a.frame_clips IS NOT NULL)
                 AND a.status = 'ready' AND a.deleted_at IS NULL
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
                  NULL::int AS "months_ago?",
                  CASE WHEN a.kind = 'video'
                       THEN 1 + floor(random() * a.frame_clips)::int END AS "clip?"
           FROM pick JOIN assets a ON a.id = pick.id"#,
        tz,
        s.kind,
        s.babies,
        s.album,
        scenes,
        kind as AssetKind,
    )
    .fetch_all(conn)
    .await?;
    Ok(rows.into_iter().map(FramePhoto::from).collect())
}

/// 새 영상 ID, 올린 순 최대 `want` 개. `since` 는 돌려준 마지막 영상까지 전진.
/// 짧은 영상이 늦게 준비돼 지나친 영상은 바퀴에서.
async fn new_videos(
    conn: &mut PgConnection,
    s: &Scope<'_>,
    since: &mut Option<DateTime<Utc>>,
    want: i64,
) -> AppResult<Vec<Uuid>> {
    let Some(from) = *since else {
        return Ok(vec![]);
    };
    if want <= 0 {
        return Ok(vec![]);
    }
    let rows = sqlx::query!(
        r#"SELECT a.id, a.created_at FROM assets a
           WHERE a.kind = 'video' AND a.frame_clips IS NOT NULL
             AND a.status = 'ready' AND a.deleted_at IS NULL
             AND a.frame_excluded_at IS NULL
             AND a.derivatives->'preview'->'formats' ? 'webp'
             AND ($1::text = 'all'
                  OR ($1 = 'babies' AND EXISTS (
                        SELECT 1 FROM asset_babies ab
                        WHERE ab.asset_id = a.id AND ab.baby_id = ANY($2::uuid[])))
                  OR ($1 = 'album' AND EXISTS (
                        SELECT 1 FROM album_assets aa
                        WHERE aa.asset_id = a.id AND aa.album_id = $3)))
             AND a.created_at > $4
           ORDER BY a.created_at, a.id
           LIMIT $5"#,
        s.kind,
        s.babies,
        s.album,
        from,
        want,
    )
    .fetch_all(conn)
    .await?;
    if let Some(last) = rows.last() {
        *since = Some(last.created_at);
    }
    Ok(rows.into_iter().map(|r| r.id).collect())
}

/// 그 날짜(인스턴스 시간대)의 영상 ID 무작위 최대 `want` 개.
async fn day_videos(
    conn: &mut PgConnection,
    tz: &str,
    s: &Scope<'_>,
    day: NaiveDate,
    exclude: &[Uuid],
    want: i64,
) -> AppResult<Vec<Uuid>> {
    if want <= 0 {
        return Ok(vec![]);
    }
    let ids = sqlx::query_scalar!(
        r#"SELECT a.id FROM assets a
           WHERE a.kind = 'video' AND a.frame_clips IS NOT NULL
             AND a.status = 'ready' AND a.deleted_at IS NULL
             AND a.frame_excluded_at IS NULL
             AND a.derivatives->'preview'->'formats' ? 'webp'
             AND ($2::text = 'all'
                  OR ($2 = 'babies' AND EXISTS (
                        SELECT 1 FROM asset_babies ab
                        WHERE ab.asset_id = a.id AND ab.baby_id = ANY($3::uuid[])))
                  OR ($2 = 'album' AND EXISTS (
                        SELECT 1 FROM album_assets aa
                        WHERE aa.asset_id = a.id AND aa.album_id = $4)))
             AND (a.taken_at AT TIME ZONE $1)::date = $5
             AND a.id <> ALL($6::uuid[])
           ORDER BY random()
           LIMIT $7"#,
        tz,
        s.kind,
        s.babies,
        s.album,
        day,
        exclude,
        want,
    )
    .fetch_all(conn)
    .await?;
    Ok(ids)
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
                clip: None,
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
                  p.months_ago AS "months_ago?", NULL::int AS "clip?"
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
