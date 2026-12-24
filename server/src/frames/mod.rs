//! 액자 기기. 사용자 세션과 분리된 자격(`cgm_frame` 쿠키), 연결 승인, 액자별 설정.

use chrono::{DateTime, NaiveTime, Utc};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::{
    assets::AssetSummary,
    error::{AppError, AppResult},
};

pub mod clips;
pub mod device;
pub mod excluded;
pub mod photos;
pub mod queries;
pub mod routes;

const MAX_NAME_CHARS: usize = 50;
/// 슬라이드 간격(초) 허용 값.
const INTERVALS: [i32; 4] = [10, 30, 60, 300];

#[derive(Debug, Clone, Copy, PartialEq, Eq, sqlx::Type, Serialize, Deserialize, ToSchema)]
#[sqlx(type_name = "frame_scope", rename_all = "lowercase")]
#[serde(rename_all = "lowercase")]
pub enum FrameScope {
    /// 모든 사진.
    All,
    /// `baby_ids` 의 아기가 태그된 사진.
    Babies,
    /// `album_id` 앨범의 사진.
    Album,
}

/// 액자별 표시 설정. `PATCH` 에서는 전체 교체.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct FrameSettings {
    pub scope: FrameScope,
    /// `babies` 일 때 1개 이상. 그 밖에는 빈 목록. 삭제된 아기는 빠짐.
    #[serde(default)]
    #[schema(required = true)]
    pub baby_ids: Vec<Uuid>,
    /// `album` 일 때 필수. 앨범이 삭제됐으면 `null`(사진 0장).
    #[serde(default)]
    #[schema(required = true)]
    pub album_id: Option<Uuid>,
    /// 10, 30, 60, 300 중 하나.
    pub interval_seconds: i32,
    pub night_enabled: bool,
    /// `HH:MM`, 인스턴스 시간대. 화면을 끄는 시작 시각.
    pub night_start: String,
    /// `HH:MM`, 인스턴스 시간대. 화면을 다시 켜는 시각.
    pub night_end: String,
    pub show_info: bool,
    /// 여백을 같은 사진의 흐린 모습으로 채움. 끄면 대표 색. 생략 시 `true`(옛 관리 화면 호환).
    #[serde(default = "default_blur_fill")]
    #[schema(required = true)]
    pub blur_fill: bool,
    /// 사진 사이에 영상도 소리 없이 짧게 표시. 생략 시 `false`(옛 관리 화면 호환).
    #[serde(default)]
    #[schema(required = true)]
    pub show_videos: bool,
}

fn default_blur_fill() -> bool {
    true
}

/// 관리 화면용 승인된 액자.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct Frame {
    pub id: Uuid,
    pub name: String,
    pub settings: FrameSettings,
    pub created_at: DateTime<Utc>,
    pub last_seen_at: DateTime<Utc>,
}

/// 제외한 사진 목록 항목.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct ExcludedItem {
    #[serde(flatten)]
    pub asset: AssetSummary,
    /// 액자에서 제외한 시각.
    pub excluded_at: DateTime<Utc>,
}

/// 검증을 통과한 사진 범위. 아기 목록은 정렬, 중복 제거.
pub struct ScopeTarget {
    pub scope: FrameScope,
    pub baby_ids: Vec<Uuid>,
    pub album_id: Option<Uuid>,
}

/// 검증을 통과한 설정. 아기 목록은 중복 제거.
pub struct ValidSettings {
    pub scope: FrameScope,
    pub baby_ids: Vec<Uuid>,
    pub album_id: Option<Uuid>,
    pub interval_seconds: i32,
    pub night_enabled: bool,
    pub night_start: NaiveTime,
    pub night_end: NaiveTime,
    pub show_info: bool,
    pub blur_fill: bool,
    pub show_videos: bool,
}

/// 앞뒤 공백 제거 후 1~50자. 위반 시 400 `frame.nameInvalid`.
pub fn normalize_name(raw: &str) -> AppResult<&str> {
    let name = raw.trim();
    if name.is_empty() || name.chars().count() > MAX_NAME_CHARS {
        return Err(AppError::bad_request("frame.nameInvalid"));
    }
    Ok(name)
}

fn parse_time(raw: &str) -> AppResult<NaiveTime> {
    let b = raw.as_bytes();
    // chrono 는 숫자 앞 공백을 허용하므로 자릿수를 직접 검사.
    let shape_ok =
        b.len() == 5 && b[2] == b':' && [0, 1, 3, 4].iter().all(|&i| b[i].is_ascii_digit());
    if !shape_ok {
        return Err(invalid_settings());
    }
    NaiveTime::parse_from_str(raw, "%H:%M").map_err(|_| invalid_settings())
}

fn invalid_settings() -> AppError {
    AppError::bad_request("frame.settingsInvalid")
}

/// 범위와 대상의 조합 검사. 위반 시 400 `frame.settingsInvalid`. 아기와 앨범의 존재 여부는 호출자가 확인.
pub fn validate_target(
    scope: FrameScope,
    baby_ids: &[Uuid],
    album_id: Option<Uuid>,
) -> AppResult<ScopeTarget> {
    let mut baby_ids = baby_ids.to_vec();
    baby_ids.sort();
    baby_ids.dedup();
    let target_ok = match scope {
        FrameScope::All => baby_ids.is_empty() && album_id.is_none(),
        FrameScope::Babies => !baby_ids.is_empty() && album_id.is_none(),
        FrameScope::Album => baby_ids.is_empty() && album_id.is_some(),
    };
    if !target_ok {
        return Err(invalid_settings());
    }
    Ok(ScopeTarget {
        scope,
        baby_ids,
        album_id,
    })
}

impl FrameSettings {
    /// DB 를 보지 않는 검사. 아기와 앨범의 존재 여부는 호출자가 확인.
    pub fn validate(&self) -> AppResult<ValidSettings> {
        if !INTERVALS.contains(&self.interval_seconds) {
            return Err(invalid_settings());
        }
        let night_start = parse_time(&self.night_start)?;
        let night_end = parse_time(&self.night_end)?;
        let target = validate_target(self.scope, &self.baby_ids, self.album_id)?;
        Ok(ValidSettings {
            scope: target.scope,
            baby_ids: target.baby_ids,
            album_id: target.album_id,
            interval_seconds: self.interval_seconds,
            night_enabled: self.night_enabled,
            night_start,
            night_end,
            show_info: self.show_info,
            blur_fill: self.blur_fill,
            show_videos: self.show_videos,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn settings() -> FrameSettings {
        FrameSettings {
            scope: FrameScope::All,
            baby_ids: vec![],
            album_id: None,
            interval_seconds: 30,
            night_enabled: true,
            night_start: "22:00".into(),
            night_end: "07:00".into(),
            show_info: true,
            blur_fill: true,
            show_videos: false,
        }
    }

    #[test]
    fn name_is_trimmed_and_bounded() {
        assert_eq!(normalize_name("  할머니 댁 ").unwrap(), "할머니 댁");
        assert!(normalize_name("   ").is_err());
        assert!(normalize_name(&"가".repeat(50)).is_ok());
        assert!(normalize_name(&"가".repeat(51)).is_err());
    }

    #[test]
    fn time_must_be_hh_mm() {
        for bad in [
            " 7:00", "07: 5", "7:00", "24:00", "07:60", "0700", "07:00:00", "", "ab:cd",
        ] {
            let mut s = settings();
            s.night_start = bad.into();
            assert!(s.validate().is_err(), "{bad}");
        }
        let mut s = settings();
        s.night_end = "23:59".into();
        assert!(s.validate().is_ok());
    }

    #[test]
    fn scope_must_match_target() {
        let id = Uuid::now_v7();
        let mut s = settings();
        s.scope = FrameScope::Babies;
        assert!(s.validate().is_err());
        s.baby_ids = vec![id, id];
        assert_eq!(s.validate().unwrap().baby_ids, vec![id]);
        s.album_id = Some(id);
        assert!(s.validate().is_err());
        s.scope = FrameScope::Album;
        s.baby_ids = vec![];
        assert!(s.validate().is_ok());
        s.album_id = None;
        assert!(s.validate().is_err());
        s.scope = FrameScope::All;
        s.baby_ids = vec![id];
        assert!(s.validate().is_err());
    }

    #[test]
    fn interval_must_be_listed() {
        let mut s = settings();
        s.interval_seconds = 15;
        assert!(s.validate().is_err());
    }
}
