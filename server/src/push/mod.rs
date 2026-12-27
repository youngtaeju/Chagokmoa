//! 웹푸시. VAPID 키와 발송.

use crate::notifications::NotificationKind;

pub mod queries;
pub mod routes;
pub mod send;
pub mod text;
pub mod vapid;

/// 푸시 종류. 알림 목록의 종류에 푸시로만 보내는 추억과 기념일 추가. DB 는 `text`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, sqlx::Type)]
#[sqlx(type_name = "text", rename_all = "snake_case")]
pub enum PushKind {
    Upload,
    Comment,
    Mention,
    Story,
    Milestone,
    Backup,
    Memory,
    Anniversary,
}

impl From<NotificationKind> for PushKind {
    fn from(kind: NotificationKind) -> Self {
        match kind {
            NotificationKind::Upload => Self::Upload,
            NotificationKind::Comment => Self::Comment,
            NotificationKind::Mention => Self::Mention,
            NotificationKind::Story => Self::Story,
            NotificationKind::Milestone => Self::Milestone,
            NotificationKind::Backup => Self::Backup,
        }
    }
}

/// 설정 화면 표시 순서.
pub const PUSH_KINDS: [PushKind; 8] = [
    PushKind::Upload,
    PushKind::Comment,
    PushKind::Mention,
    PushKind::Story,
    PushKind::Milestone,
    PushKind::Memory,
    PushKind::Anniversary,
    PushKind::Backup,
];
