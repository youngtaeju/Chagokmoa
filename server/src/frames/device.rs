//! 액자 기기 자격. 쿠키만 보며 Bearer, 세션 쿠키는 보지 않음.

use axum::{extract::FromRequestParts, http::request::Parts};
use axum_extra::extract::{CookieJar, cookie::Cookie};
use uuid::Uuid;

use super::{FrameSettings, queries};
use crate::{
    auth::{session, token},
    config::Config,
    error::AppError,
    state::AppState,
};

pub const COOKIE_NAME: &str = "cgm_frame";

/// 발급 속성은 세션 쿠키와 같음. 이름만 다름.
pub fn cookie(config: &Config, raw: String) -> Cookie<'static> {
    let mut cookie = session::cookie(config, raw);
    cookie.set_name(COOKIE_NAME);
    cookie
}

/// 요청 쿠키의 원문 토큰.
pub fn raw_token(jar: &CookieJar) -> Option<String> {
    jar.get(COOKIE_NAME).map(|c| c.value().to_string())
}

pub fn not_connected() -> AppError {
    AppError::Unauthorized("frame.notConnected")
}

/// 승인된 액자만 통과. 연결 대기, 만료, 모르는 토큰은 401 `frame.notConnected`.
#[derive(Debug, Clone)]
pub struct FrameDevice {
    pub id: Uuid,
    pub name: String,
    pub settings: FrameSettings,
}

impl FromRequestParts<AppState> for FrameDevice {
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, AppError> {
        let jar = CookieJar::from_headers(&parts.headers);
        let raw = raw_token(&jar).ok_or_else(not_connected)?;
        queries::find_approved(&state.pool, &token::hash(&raw))
            .await?
            .ok_or_else(not_connected)
    }
}
