use axum::{
    Json as AxumJson,
    extract::{Request, State},
    http::StatusCode,
    response::Response,
};
use axum_extra::extract::CookieJar;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use utoipa_axum::{router::OpenApiRouter, routes};
use uuid::Uuid;

use super::{
    ExcludedItem, Frame, FrameScope, FrameSettings, clips,
    device::{self, FrameDevice},
    excluded, normalize_name,
    photos::{self, DEFAULT_LIMIT, FramePhotos, MAX_LIMIT},
    queries, validate_target,
};
use crate::{
    assets::{Page, cursor, files::serve},
    auth::{extract::CurrentUser, token},
    error::{AppError, AppResult, ErrorBody},
    media::storage,
    openapi::BinaryBody,
    request::{Json, Path, Query},
    settings,
    state::AppState,
    update,
    users::Role,
};

pub fn router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(start_pairing))
        .routes(routes!(frame_state))
        .routes(routes!(frame_photos))
        .routes(routes!(frame_photo_image))
        .routes(routes!(frame_video_clip))
        .routes(routes!(list_frames, approve_frame))
        .routes(routes!(update_frame, delete_frame))
        .routes(routes!(list_excluded_photos, exclude_photos))
        .routes(routes!(include_photos))
}

#[derive(Serialize, ToSchema)]
pub struct PairingResponse {
    /// 6자리 숫자. 앞자리 0 유지.
    code: String,
    expires_at: DateTime<Utc>,
}

/// 액자 페이지가 폴링하는 상태.
#[derive(Serialize, ToSchema)]
#[serde(tag = "status", rename_all = "lowercase")]
pub enum FrameState {
    /// 승인 대기. 폰의 설정에서 코드를 입력.
    Pending {
        code: String,
        expires_at: DateTime<Utc>,
    },
    Active {
        name: String,
        settings: FrameSettings,
        /// 서버 시각. 액자 시계 보정용.
        server_now: DateTime<Utc>,
        /// 인스턴스 시간대의 현재 UTC 오프셋(분).
        utc_offset_minutes: i32,
        /// 인스턴스 기본 언어.
        locale: String,
        /// 서버 버전. 액자 페이지와 다르면 페이지가 스스로 새로 고침.
        version: String,
    },
}

#[derive(Deserialize, ToSchema)]
pub struct ApproveFrameRequest {
    /// 액자 화면의 6자리 코드.
    code: String,
    /// 앞뒤 공백 제거 후 1~50자.
    name: String,
    /// 보여 줄 사진 범위. 생략하면 전체.
    scope: Option<FrameScope>,
    /// `babies` 일 때 1개 이상. 그 밖에는 빈 목록이나 생략.
    #[serde(default)]
    baby_ids: Vec<Uuid>,
    /// `album` 일 때 필수.
    album_id: Option<Uuid>,
}

/// 보낸 필드만 교체. `settings` 는 전체 교체.
#[derive(Deserialize, ToSchema)]
pub struct UpdateFrameRequest {
    /// 앞뒤 공백 제거 후 1~50자.
    name: Option<String>,
    settings: Option<FrameSettings>,
}

#[derive(Serialize, ToSchema)]
pub struct FramesResponse {
    frames: Vec<Frame>,
}

const EXCLUDED_DEFAULT_LIMIT: i64 = 100;
const EXCLUDED_MAX_LIMIT: i64 = 500;

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
struct ExcludedQuery {
    /// 이전 응답의 `next_cursor`.
    cursor: Option<String>,
    /// 1~500, 기본 100.
    limit: Option<i64>,
}

#[derive(Deserialize, ToSchema)]
struct ExcludedPhotosRequest {
    /// 1~500개. 중복은 한 번만.
    asset_ids: Vec<Uuid>,
}

#[derive(Serialize, ToSchema)]
struct ExcludePhotosResponse {
    /// 요청한 사진과 같은 장면의 아직 제외 안 한 사진. 촬영 순, 최대 500개.
    similar_ids: Vec<Uuid>,
}

#[utoipa::path(
    post,
    path = "/api/frame/pairing",
    responses(
        (status = 201, description = "연결 코드 발급과 액자 쿠키 설정. 요청 쿠키가 연결 대기 행이면 교체", body = PairingResponse),
        (status = 403, description = "브라우저에 세션 쿠키가 함께 있는데 CSRF 헤더 누락 (`auth.csrf`)", body = ErrorBody),
        (status = 409, description = "이미 연결된 액자 (`frame.alreadyConnected`) 또는 대기 중인 액자가 너무 많음 (`frame.tooManyPending`)", body = ErrorBody),
    )
)]
async fn start_pairing(
    State(state): State<AppState>,
    jar: CookieJar,
) -> AppResult<(StatusCode, CookieJar, AxumJson<PairingResponse>)> {
    let old = device::raw_token(&jar).map(|raw| token::hash(&raw));
    let (raw, token_hash) = token::generate();
    let (code, expires_at) =
        queries::create_pending(&state.pool, old.as_deref(), &token_hash).await?;
    Ok((
        StatusCode::CREATED,
        jar.add(device::cookie(&state.config, raw)),
        AxumJson(PairingResponse { code, expires_at }),
    ))
}

#[utoipa::path(
    get,
    path = "/api/frame/state",
    responses(
        (status = 200, description = "액자 상태. 승인된 액자면 쿠키 수명 연장", body = FrameState),
        (status = 401, description = "쿠키 없음, 모르는 토큰, 만료된 대기 (`frame.notConnected`)", body = ErrorBody),
    )
)]
async fn frame_state(
    State(state): State<AppState>,
    jar: CookieJar,
) -> AppResult<(CookieJar, AxumJson<FrameState>)> {
    let raw = device::raw_token(&jar).ok_or_else(device::not_connected)?;
    let hash = token::hash(&raw);
    // 대기 조회 사이에 승인이 커밋되면 대기 행이 사라지므로 승인 조회를 한 번 더.
    let mut approved = queries::find_approved(&state.pool, &hash).await?;
    let mut pending = None;
    if approved.is_none() {
        pending = queries::find_pending(&state.pool, &hash).await?;
        if pending.is_none() {
            approved = queries::find_approved(&state.pool, &hash).await?;
        }
    }
    if let Some(frame) = approved {
        queries::touch(&state.pool, frame.id).await?;
        let instance = settings::queries::load(&state.pool).await?;
        let (server_now, utc_offset_minutes) =
            queries::clock(&state.pool, &instance.timezone).await?;
        return Ok((
            jar.add(device::cookie(&state.config, raw)),
            AxumJson(FrameState::Active {
                name: frame.name,
                settings: frame.settings,
                server_now,
                utc_offset_minutes,
                locale: instance.default_locale,
                version: update::CURRENT.to_string(),
            }),
        ));
    }
    let (code, expires_at) = pending.ok_or_else(device::not_connected)?;
    Ok((jar, AxumJson(FrameState::Pending { code, expires_at })))
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
struct PhotosQuery {
    /// 1~50, 기본 30.
    limit: Option<i64>,
    /// 지난 응답의 `newest_at`. 이후 올라온 사진을 최근에 올린 장면부터 앞에 최대 20장면, 장면마다 한 장. 넘친 사진은 바퀴에서.
    since: Option<DateTime<Utc>>,
    /// `true` 면 오늘과 같은 날의 과거 사진을 최대 10장 포함. 기본 `false`.
    memory: Option<bool>,
}

#[utoipa::path(
    get,
    path = "/api/frame/photos",
    params(PhotosQuery),
    responses(
        (status = 200, description = "사진 묶음. 새 사진, 추억, 바퀴 순. 한 묶음에 같은 장면 없음. 바퀴는 액자별로 이어지며 다 돌기 전에는 같은 장면을 다시 고르지 않음. 영상 표시를 켜면 10개마다 영상 최대 하나를 고르게 배치", body = FramePhotos),
        (status = 400, description = "쿼리 오류 (`request.invalidQuery`)", body = ErrorBody),
        (status = 401, description = "승인된 액자 아님 (`frame.notConnected`)", body = ErrorBody),
    )
)]
async fn frame_photos(
    State(state): State<AppState>,
    device: FrameDevice,
    Query(q): Query<PhotosQuery>,
) -> AppResult<AxumJson<FramePhotos>> {
    let limit = q.limit.unwrap_or(DEFAULT_LIMIT);
    if !(1..=MAX_LIMIT).contains(&limit) {
        return Err(AppError::bad_request("request.invalidQuery"));
    }
    let bundle = photos::bundle(
        &state.pool,
        &device,
        limit,
        q.since,
        q.memory.unwrap_or(false),
    )
    .await?;
    Ok(AxumJson(bundle))
}

#[utoipa::path(
    get,
    path = "/api/frame/photos/{id}/image",
    params(("id" = Uuid, Path, description = "자산 ID")),
    responses(
        (status = 200, description = "`preview.webp` (Range, 조건부 요청 지원)", content_type = "image/webp", body = BinaryBody),
        (status = 206, description = "Range 응답", content_type = "image/webp", body = BinaryBody),
        (status = 304, description = "조건부 요청, 변경 없음"),
        (status = 400, description = "ID 형식 오류", body = ErrorBody),
        (status = 401, description = "승인된 액자 아님 (`frame.notConnected`)", body = ErrorBody),
        (status = 404, description = "범위 밖, 제외한 사진, 휴지통, 처리 안 됨, 영상 표시를 끈 액자의 영상 (`asset.notFound`), 파일 없음 (`asset.fileNotFound`)", body = ErrorBody),
    )
)]
async fn frame_photo_image(
    State(state): State<AppState>,
    device: FrameDevice,
    Path(id): Path<Uuid>,
    req: Request,
) -> AppResult<Response> {
    photos::visible_clips(&state.pool, &device, id)
        .await?
        .ok_or(AppError::NotFound("asset.notFound"))?;
    let path = storage::derivative_dir(&state.config.data_dir, id).join("preview.webp");
    serve(path, req, None, None, true).await
}

#[utoipa::path(
    get,
    path = "/api/frame/photos/{id}/clips/{n}",
    params(
        ("id" = Uuid, Path, description = "자산 ID"),
        ("n" = i32, Path, description = "묶음 항목의 `clip`"),
    ),
    responses(
        (status = 200, description = "소리 없는 짧은 영상 (Range, 조건부 요청 지원)", content_type = "video/mp4", body = BinaryBody),
        (status = 206, description = "Range 응답", content_type = "video/mp4", body = BinaryBody),
        (status = 304, description = "조건부 요청, 변경 없음"),
        (status = 400, description = "경로 형식 오류", body = ErrorBody),
        (status = 401, description = "승인된 액자 아님 (`frame.notConnected`)", body = ErrorBody),
        (status = 404, description = "이미지와 같은 노출 조건, 영상 표시 꺼짐, 없는 번호 (`asset.notFound`), 파일 없음 (`asset.fileNotFound`)", body = ErrorBody),
    )
)]
async fn frame_video_clip(
    State(state): State<AppState>,
    device: FrameDevice,
    Path((id, n)): Path<(Uuid, i32)>,
    req: Request,
) -> AppResult<Response> {
    photos::visible_clips(&state.pool, &device, id)
        .await?
        .filter(|&count| (1..=count).contains(&n))
        .ok_or(AppError::NotFound("asset.notFound"))?;
    let path = storage::derivative_dir(&state.config.data_dir, id).join(clips::file_name(n));
    serve(path, req, Some("video/mp4"), None, true).await
}

#[utoipa::path(
    get,
    path = "/api/frames",
    responses(
        (status = 200, description = "승인된 액자. 만든 순", body = FramesResponse),
        (status = 401, description = "인증 필요", body = ErrorBody),
        (status = 403, description = "guardian 이상 아님", body = ErrorBody),
    )
)]
async fn list_frames(
    State(state): State<AppState>,
    current: CurrentUser,
) -> AppResult<AxumJson<FramesResponse>> {
    current.require(Role::Guardian)?;
    Ok(AxumJson(FramesResponse {
        frames: queries::list(&state.pool).await?,
    }))
}

#[utoipa::path(
    post,
    path = "/api/frames",
    request_body = ApproveFrameRequest,
    responses(
        (status = 201, description = "승인된 액자. 범위 외에는 기본 설정, 코드는 비워짐", body = Frame),
        (status = 400, description = "이름 오류 (`frame.nameInvalid`), 범위 오류나 없는 아기, 앨범 (`frame.settingsInvalid`). 코드는 그대로 유효", body = ErrorBody),
        (status = 401, description = "인증 필요", body = ErrorBody),
        (status = 403, description = "guardian 이상 아님 또는 CSRF 헤더 누락", body = ErrorBody),
        (status = 404, description = "코드 없음, 만료, 이미 사용됨 (`frame.codeNotFound`)", body = ErrorBody),
    )
)]
async fn approve_frame(
    State(state): State<AppState>,
    current: CurrentUser,
    Json(req): Json<ApproveFrameRequest>,
) -> AppResult<(StatusCode, AxumJson<Frame>)> {
    current.require(Role::Guardian)?;
    let name = normalize_name(&req.name)?;
    let target = validate_target(
        req.scope.unwrap_or(FrameScope::All),
        &req.baby_ids,
        req.album_id,
    )?;
    let frame =
        queries::approve(&state.pool, req.code.trim(), name, current.user.id, &target).await?;
    Ok((StatusCode::CREATED, AxumJson(frame)))
}

#[utoipa::path(
    patch,
    path = "/api/frames/{id}",
    params(("id" = Uuid, Path, description = "액자 ID")),
    request_body = UpdateFrameRequest,
    responses(
        (status = 200, description = "수정된 액자. 보여 줄 사진 범위가 바뀌면 사진 바퀴를 처음부터", body = Frame),
        (status = 400, description = "이름 오류 (`frame.nameInvalid`), 설정 오류 (`frame.settingsInvalid`)", body = ErrorBody),
        (status = 401, description = "인증 필요", body = ErrorBody),
        (status = 403, description = "guardian 이상 아님 또는 CSRF 헤더 누락", body = ErrorBody),
        (status = 404, description = "액자 없음 (`frame.notFound`)", body = ErrorBody),
    )
)]
async fn update_frame(
    State(state): State<AppState>,
    current: CurrentUser,
    Path(id): Path<Uuid>,
    Json(req): Json<UpdateFrameRequest>,
) -> AppResult<AxumJson<Frame>> {
    current.require(Role::Guardian)?;
    let name = req.name.as_deref().map(normalize_name).transpose()?;
    let settings = req
        .settings
        .as_ref()
        .map(FrameSettings::validate)
        .transpose()?;
    let frame = queries::update(&state.pool, id, name, settings.as_ref()).await?;
    // 켠 뒤 준비가 덜 된 영상. 실패해도 저장은 끝났고 서버 시작 때 다시 등록.
    if settings.is_some_and(|s| s.show_videos) {
        match clips::enqueue_missing(&state.pool).await {
            Ok(0) => {}
            Ok(_) => state.jobs_wake.notify_one(),
            Err(err) => tracing::warn!(%err, "frame clips enqueue failed"),
        }
    }
    Ok(AxumJson(frame))
}

#[utoipa::path(
    delete,
    path = "/api/frames/{id}",
    params(("id" = Uuid, Path, description = "액자 ID")),
    responses(
        (status = 204, description = "삭제. 그 액자의 연결은 즉시 끊김"),
        (status = 401, description = "인증 필요", body = ErrorBody),
        (status = 403, description = "guardian 이상 아님 또는 CSRF 헤더 누락", body = ErrorBody),
        (status = 404, description = "액자 없음 (`frame.notFound`)", body = ErrorBody),
    )
)]
async fn delete_frame(
    State(state): State<AppState>,
    current: CurrentUser,
    Path(id): Path<Uuid>,
) -> AppResult<StatusCode> {
    current.require(Role::Guardian)?;
    queries::delete(&state.pool, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(
    get,
    path = "/api/frames/excluded",
    params(ExcludedQuery),
    responses(
        (status = 200, description = "모든 액자에서 제외한 사진과 영상. 제외한 시각 최신순, 휴지통 제외", body = Page<ExcludedItem>),
        (status = 400, description = "쿼리 오류 (`request.invalidQuery`, `asset.invalidCursor`)", body = ErrorBody),
        (status = 401, description = "인증 필요", body = ErrorBody),
        (status = 403, description = "guardian 이상 아님", body = ErrorBody),
    )
)]
async fn list_excluded_photos(
    State(state): State<AppState>,
    current: CurrentUser,
    Query(q): Query<ExcludedQuery>,
) -> AppResult<AxumJson<Page<ExcludedItem>>> {
    current.require(Role::Guardian)?;
    let limit = q.limit.unwrap_or(EXCLUDED_DEFAULT_LIMIT);
    if !(1..=EXCLUDED_MAX_LIMIT).contains(&limit) {
        return Err(AppError::bad_request("request.invalidQuery"));
    }
    let after = q.cursor.as_deref().map(cursor::decode).transpose()?;
    let tz = settings::queries::load(&state.pool).await?.timezone;
    let mut items = excluded::list(&state.pool, &tz, after, limit + 1).await?;
    let next_cursor = if items.len() as i64 > limit {
        items.truncate(limit as usize);
        items
            .last()
            .map(|last| cursor::encode(last.excluded_at, last.asset.id))
    } else {
        None
    };
    Ok(AxumJson(Page { items, next_cursor }))
}

#[utoipa::path(
    post,
    path = "/api/frames/excluded",
    request_body = ExcludedPhotosRequest,
    responses(
        (status = 200, description = "모든 액자에서 제외. 이미 제외한 사진은 처음 시각 유지", body = ExcludePhotosResponse),
        (status = 400, description = "사진 개수 오류 (`request.invalidBody`)", body = ErrorBody),
        (status = 401, description = "인증 필요", body = ErrorBody),
        (status = 403, description = "guardian 이상 아님 또는 CSRF 헤더 누락", body = ErrorBody),
        (status = 404, description = "사진 없음, 휴지통 (`asset.notFound`). 하나라도 있으면 아무것도 제외하지 않음", body = ErrorBody),
    )
)]
async fn exclude_photos(
    State(state): State<AppState>,
    current: CurrentUser,
    Json(req): Json<ExcludedPhotosRequest>,
) -> AppResult<AxumJson<ExcludePhotosResponse>> {
    current.require(Role::Guardian)?;
    let similar_ids = excluded::exclude(&state.pool, &req.asset_ids).await?;
    Ok(AxumJson(ExcludePhotosResponse { similar_ids }))
}

#[utoipa::path(
    post,
    path = "/api/frames/excluded/remove",
    request_body = ExcludedPhotosRequest,
    responses(
        (status = 204, description = "액자에 다시 보이기. 없는 사진과 제외 안 한 사진은 무시"),
        (status = 400, description = "사진 개수 오류 (`request.invalidBody`)", body = ErrorBody),
        (status = 401, description = "인증 필요", body = ErrorBody),
        (status = 403, description = "guardian 이상 아님 또는 CSRF 헤더 누락", body = ErrorBody),
    )
)]
async fn include_photos(
    State(state): State<AppState>,
    current: CurrentUser,
    Json(req): Json<ExcludedPhotosRequest>,
) -> AppResult<StatusCode> {
    current.require(Role::Guardian)?;
    excluded::include(&state.pool, &req.asset_ids).await?;
    Ok(StatusCode::NO_CONTENT)
}
