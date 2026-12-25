use chrono::{DateTime, Utc};
use rand::Rng;
use sqlx::{PgConnection, PgExecutor, PgPool};
use uuid::Uuid;

use super::{Frame, FrameScope, FrameSettings, ScopeTarget, ValidSettings, device::FrameDevice};
use crate::{
    albums,
    error::{AppError, AppResult},
};

/// 대기 행 동시 보유 상한.
const MAX_PENDING: i64 = 20;
/// 코드 UNIQUE 충돌 시 재시도 횟수.
const CODE_ATTEMPTS: usize = 5;
/// 발급 직렬화용 advisory lock 키. 상한 검사와 삽입을 한 덩어리로 묶음.
const PAIRING_LOCK: i64 = 0x6672_616d_6570_6169;

struct Row {
    id: Uuid,
    name: Option<String>,
    scope: FrameScope,
    baby_ids: Vec<Uuid>,
    album_id: Option<Uuid>,
    interval_seconds: i32,
    night_enabled: bool,
    night_start: String,
    night_end: String,
    show_info: bool,
    blur_fill: bool,
    show_videos: bool,
    created_at: DateTime<Utc>,
    last_seen_at: DateTime<Utc>,
}

impl From<Row> for Frame {
    fn from(r: Row) -> Self {
        Frame {
            id: r.id,
            // 승인된 행은 CHECK 로 이름 보장.
            name: r.name.unwrap_or_default(),
            settings: FrameSettings {
                scope: r.scope,
                baby_ids: r.baby_ids,
                album_id: r.album_id,
                interval_seconds: r.interval_seconds,
                night_enabled: r.night_enabled,
                night_start: r.night_start,
                night_end: r.night_end,
                show_info: r.show_info,
                blur_fill: r.blur_fill,
                show_videos: r.show_videos,
            },
            created_at: r.created_at,
            last_seen_at: r.last_seen_at,
        }
    }
}

/// 승인된 액자. 만든 순. `id`, `token_hash` 는 주어진 것만 조건.
async fn select(
    exec: impl PgExecutor<'_>,
    id: Option<Uuid>,
    token_hash: Option<&[u8]>,
) -> AppResult<Vec<Frame>> {
    let rows = sqlx::query_as!(
        Row,
        r#"SELECT f.id, f.name, f.scope AS "scope: FrameScope",
                  ARRAY(SELECT baby_id FROM frame_babies WHERE frame_id = f.id
                        ORDER BY baby_id) AS "baby_ids!",
                  f.album_id, f.interval_seconds, f.night_enabled,
                  to_char(f.night_start, 'HH24:MI') AS "night_start!",
                  to_char(f.night_end, 'HH24:MI') AS "night_end!",
                  f.show_info, f.blur_fill, f.show_videos, f.created_at, f.last_seen_at
           FROM frames f
           WHERE f.approved_at IS NOT NULL
             AND ($1::uuid IS NULL OR f.id = $1)
             AND ($2::bytea IS NULL OR f.token_hash = $2)
           ORDER BY f.created_at, f.id"#,
        id,
        token_hash,
    )
    .fetch_all(exec)
    .await?;
    Ok(rows.into_iter().map(Frame::from).collect())
}

pub async fn list(exec: impl PgExecutor<'_>) -> AppResult<Vec<Frame>> {
    select(exec, None, None).await
}

pub async fn get(exec: impl PgExecutor<'_>, id: Uuid) -> AppResult<Option<Frame>> {
    Ok(select(exec, Some(id), None).await?.pop())
}

pub async fn find_approved(
    exec: impl PgExecutor<'_>,
    token_hash: &[u8],
) -> AppResult<Option<FrameDevice>> {
    Ok(select(exec, None, Some(token_hash))
        .await?
        .pop()
        .map(|f| FrameDevice {
            id: f.id,
            name: f.name,
            settings: f.settings,
        }))
}

/// 만료되지 않은 연결 대기 행의 (코드, 만료 시각).
pub async fn find_pending(
    exec: impl PgExecutor<'_>,
    token_hash: &[u8],
) -> AppResult<Option<(String, DateTime<Utc>)>> {
    let row = sqlx::query!(
        r#"SELECT pairing_code AS "code!", pairing_expires_at AS "expires_at!"
           FROM frames
           WHERE token_hash = $1 AND approved_at IS NULL AND pairing_expires_at > now()"#,
        token_hash,
    )
    .fetch_optional(exec)
    .await?;
    Ok(row.map(|r| (r.code, r.expires_at)))
}

pub async fn touch(exec: impl PgExecutor<'_>, id: Uuid) -> AppResult<()> {
    sqlx::query!("UPDATE frames SET last_seen_at = now() WHERE id = $1", id)
        .execute(exec)
        .await?;
    Ok(())
}

/// DB 시각과 `timezone` 의 현재 UTC 오프셋(분).
pub async fn clock(exec: impl PgExecutor<'_>, timezone: &str) -> AppResult<(DateTime<Utc>, i32)> {
    let row = sqlx::query!(
        r#"SELECT now() AS "now!",
                  (EXTRACT(EPOCH FROM (now() AT TIME ZONE $1) - (now() AT TIME ZONE 'UTC'))
                   / 60)::int4 AS "offset_minutes!""#,
        timezone,
    )
    .fetch_one(exec)
    .await?;
    Ok((row.now, row.offset_minutes))
}

/// 새 대기 행 발급. 같은 토큰의 이전 대기 행은 교체.
/// 이미 승인된 토큰이면 409 `frame.alreadyConnected`, 대기 행이 상한이면 409 `frame.tooManyPending`.
pub async fn create_pending(
    pool: &PgPool,
    old_hash: Option<&[u8]>,
    token_hash: &[u8],
) -> AppResult<(String, DateTime<Utc>)> {
    let mut tx = pool.begin().await?;
    sqlx::query!("SELECT pg_advisory_xact_lock($1)", PAIRING_LOCK)
        .execute(&mut *tx)
        .await?;
    if let Some(old) = old_hash {
        // 행 잠금으로 동시 승인과 직렬화. 승인이 먼저면 대기 행을 만들지 않음.
        let row = sqlx::query!(
            "SELECT approved_at FROM frames WHERE token_hash = $1 FOR UPDATE",
            old,
        )
        .fetch_optional(&mut *tx)
        .await?;
        match row {
            Some(r) if r.approved_at.is_some() => {
                return Err(AppError::conflict("frame.alreadyConnected"));
            }
            Some(_) => {
                sqlx::query!("DELETE FROM frames WHERE token_hash = $1", old)
                    .execute(&mut *tx)
                    .await?;
            }
            None => {}
        }
    }
    delete_expired_pending(&mut *tx).await?;
    let pending =
        sqlx::query_scalar!(r#"SELECT count(*) AS "n!" FROM frames WHERE approved_at IS NULL"#)
            .fetch_one(&mut *tx)
            .await?;
    if pending >= MAX_PENDING {
        return Err(AppError::conflict("frame.tooManyPending"));
    }
    for _ in 0..CODE_ATTEMPTS {
        let code = format!("{:06}", rand::rng().random_range(0..1_000_000));
        let inserted = sqlx::query!(
            r#"INSERT INTO frames (id, token_hash, pairing_code, pairing_expires_at)
               VALUES ($1, $2, $3, now() + interval '10 minutes')
               ON CONFLICT DO NOTHING
               RETURNING pairing_expires_at AS "expires_at!""#,
            Uuid::now_v7(),
            token_hash,
            code,
        )
        .fetch_optional(&mut *tx)
        .await?;
        if let Some(row) = inserted {
            tx.commit().await?;
            return Ok((code, row.expires_at));
        }
    }
    Err(AppError::Internal(anyhow::anyhow!(
        "frame pairing code collision"
    )))
}

/// 만료된 연결 대기 행 삭제. 삭제 건수 반환.
pub async fn delete_expired_pending(exec: impl PgExecutor<'_>) -> AppResult<u64> {
    let result = sqlx::query!(
        "DELETE FROM frames WHERE approved_at IS NULL AND pairing_expires_at <= now()"
    )
    .execute(exec)
    .await?;
    Ok(result.rows_affected())
}

/// 아기와 앨범이 모두 있으면 `true`. `baby_ids` 는 중복 없는 목록.
/// 키 공유 잠금으로 커밋까지 아기와 앨범 삭제 차단(FK 위반 방지).
async fn targets_exist(
    conn: &mut PgConnection,
    baby_ids: &[Uuid],
    album_id: Option<Uuid>,
) -> AppResult<bool> {
    let babies = sqlx::query_scalar!(
        "SELECT id FROM babies WHERE id = ANY($1) FOR KEY SHARE",
        baby_ids,
    )
    .fetch_all(&mut *conn)
    .await?
    .len();
    let album_ok = match album_id {
        Some(album) => albums::queries::lock_for_link(&mut *conn, album).await?,
        None => true,
    };
    Ok(babies == baby_ids.len() && album_ok)
}

/// 코드로 대기 행 승인과 범위 저장. 한 문장 UPDATE 라 동시 승인 중 하나만 성공.
/// 없는 코드, 만료, 이미 승인은 404 `frame.codeNotFound`.
/// 아기나 앨범이 없으면 400 `frame.settingsInvalid`. 승인도 취소돼 코드는 그대로 유효.
pub async fn approve(
    pool: &PgPool,
    code: &str,
    name: &str,
    approved_by: Uuid,
    target: &ScopeTarget,
) -> AppResult<Frame> {
    let mut tx = pool.begin().await?;
    let id = sqlx::query_scalar!(
        "UPDATE frames
         SET approved_at = now(), approved_by = $2, name = $3,
             pairing_code = NULL, pairing_expires_at = NULL, last_seen_at = now()
         WHERE pairing_code = $1 AND approved_at IS NULL AND pairing_expires_at > now()
         RETURNING id",
        code,
        approved_by,
        name,
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound("frame.codeNotFound"))?;
    if !targets_exist(&mut tx, &target.baby_ids, target.album_id).await? {
        return Err(AppError::bad_request("frame.settingsInvalid"));
    }
    sqlx::query!(
        "UPDATE frames SET scope = $2, album_id = $3 WHERE id = $1",
        id,
        target.scope as FrameScope,
        target.album_id,
    )
    .execute(&mut *tx)
    .await?;
    sqlx::query!(
        "INSERT INTO frame_babies (frame_id, baby_id) SELECT $1, UNNEST($2::uuid[])",
        id,
        &target.baby_ids,
    )
    .execute(&mut *tx)
    .await?;
    let frame = get(&mut *tx, id)
        .await?
        .ok_or(AppError::NotFound("frame.notFound"))?;
    tx.commit().await?;
    Ok(frame)
}

/// 이름 변경과 설정 전체 교체. 아기나 앨범이 없으면 400 `frame.settingsInvalid`.
/// 범위(`scope`, `baby_ids`, `album_id`)가 바뀌면 사진 바퀴를 처음부터.
pub async fn update(
    pool: &PgPool,
    id: Uuid,
    name: Option<&str>,
    settings: Option<&ValidSettings>,
) -> AppResult<Frame> {
    let mut tx = pool.begin().await?;
    let current = sqlx::query!(
        r#"SELECT f.scope AS "scope: FrameScope", f.album_id,
                  ARRAY(SELECT baby_id FROM frame_babies WHERE frame_id = f.id) AS "baby_ids!"
           FROM frames f
           WHERE f.id = $1 AND f.approved_at IS NOT NULL
           FOR UPDATE"#,
        id,
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound("frame.notFound"))?;
    if let Some(name) = name {
        sqlx::query!("UPDATE frames SET name = $2 WHERE id = $1", id, name)
            .execute(&mut *tx)
            .await?;
    }
    if let Some(s) = settings {
        if !targets_exist(&mut tx, &s.baby_ids, s.album_id).await? {
            return Err(AppError::bad_request("frame.settingsInvalid"));
        }
        let mut current_babies = current.baby_ids;
        current_babies.sort();
        // `s.baby_ids` 는 검증에서 정렬, 중복 제거.
        if current.scope != s.scope
            || current.album_id != s.album_id
            || current_babies != s.baby_ids
        {
            sqlx::query!(
                "UPDATE frames
                 SET recent_seed = NULL, recent_cursor = NULL, all_seed = NULL, all_cursor = NULL,
                     video_seed = NULL, video_cursor = NULL
                 WHERE id = $1",
                id,
            )
            .execute(&mut *tx)
            .await?;
        }
        sqlx::query!(
            "UPDATE frames
             SET scope = $2, album_id = $3, interval_seconds = $4, night_enabled = $5,
                 night_start = $6, night_end = $7, show_info = $8, blur_fill = $9,
                 video_since = CASE WHEN $10 AND NOT show_videos THEN now() ELSE video_since END,
                 show_videos = $10
             WHERE id = $1",
            id,
            s.scope as FrameScope,
            s.album_id,
            s.interval_seconds,
            s.night_enabled,
            s.night_start,
            s.night_end,
            s.show_info,
            s.blur_fill,
            s.show_videos,
        )
        .execute(&mut *tx)
        .await?;
        sqlx::query!("DELETE FROM frame_babies WHERE frame_id = $1", id)
            .execute(&mut *tx)
            .await?;
        sqlx::query!(
            "INSERT INTO frame_babies (frame_id, baby_id) SELECT $1, UNNEST($2::uuid[])",
            id,
            &s.baby_ids,
        )
        .execute(&mut *tx)
        .await?;
    }
    let frame = get(&mut *tx, id)
        .await?
        .ok_or(AppError::NotFound("frame.notFound"))?;
    tx.commit().await?;
    Ok(frame)
}

/// 승인된 액자 삭제. 없으면 404 `frame.notFound`.
pub async fn delete(exec: impl PgExecutor<'_>, id: Uuid) -> AppResult<()> {
    let result = sqlx::query!(
        "DELETE FROM frames WHERE id = $1 AND approved_at IS NOT NULL",
        id,
    )
    .execute(exec)
    .await?;
    if result.rows_affected() == 0 {
        return Err(AppError::NotFound("frame.notFound"));
    }
    Ok(())
}
