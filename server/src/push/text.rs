//! 푸시 문장과 이동 주소. 문구는 웹 locale 파일 원본 그대로.

use std::collections::HashMap;
use std::sync::LazyLock;

use serde_json::Value;
use uuid::Uuid;

use crate::notifications::{Notification, NotificationKind};

// 웹 앱 안 알림 목록과 같은 문구 원본.
static KO: LazyLock<Value> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../../web/src/locales/ko.json")).unwrap_or_default()
});
static EN: LazyLock<Value> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../../web/src/locales/en.json")).unwrap_or_default()
});

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Locale {
    Ko,
    En,
}

/// 사용자 언어 → 인스턴스 기본 언어 → ko.
pub fn pick_locale(user_locale: &str, default_locale: &str) -> Locale {
    for l in [user_locale, default_locale] {
        match l {
            "ko" => return Locale::Ko,
            "en" => return Locale::En,
            _ => {}
        }
    }
    Locale::Ko
}

// 점 경로 키 조회.
fn lookup(locale: Locale, key: &str) -> Option<&'static str> {
    let root: &'static Value = match locale {
        Locale::Ko => &KO,
        Locale::En => &EN,
    };
    key.split('.')
        .try_fold(root, |v, part| v.get(part))
        .and_then(Value::as_str)
}

/// 점 경로 키 조회와 `{{이름}}` 치환. 없는 키는 키 그대로.
pub fn t(locale: Locale, key: &str, args: &[(&str, &str)]) -> String {
    let Some(s) = lookup(locale, key) else {
        return key.to_string();
    };
    args.iter().fold(s.to_string(), |acc, (name, value)| {
        acc.replace(&format!("{{{{{name}}}}}"), value)
    })
}

// 이름 끝 글자 받침으로 이/가 문장 키 고르기. 웹 `lib/josa.ts` 와 같은 규칙.
fn josa_suffix(name: &str) -> &'static str {
    match name.chars().last().map(u32::from) {
        Some(c @ 0xac00..=0xd7a3) if (c - 0xac00) % 28 == 0 => "",
        Some(0xac00..=0xd7a3) => "_batchim",
        _ => "_unknown",
    }
}

// 행동자 이름으로 시작하는 문장. 조사를 붙인 키가 없으면(en) 기본 키.
fn sentence(locale: Locale, key: &str, name: &str, count: &str) -> String {
    let base = format!("notifications.{key}");
    let suffixed = format!("{base}{}", josa_suffix(name));
    let key = if lookup(locale, &suffixed).is_some() {
        suffixed
    } else {
        base
    };
    t(locale, &key, &[("name", name), ("count", count)])
}

/// 마일스톤 이름. 모르는 프리셋 키는 키 그대로.
pub fn milestone_label(
    locale: Locale,
    preset_key: Option<&str>,
    custom_label: Option<&str>,
) -> String {
    let Some(key) = preset_key else {
        return custom_label.unwrap_or_default().to_string();
    };
    let path = format!("milestones.presets.{key}");
    let s = t(locale, &path, &[]);
    if s == path { key.to_string() } else { s }
}

/// 멘션 토큰 → `@이름` 평문. 끝의 잘린 토큰은 버림, 모르는 id 는 `@unknown`.
pub fn plain_mentions(body: &str, names: &HashMap<Uuid, String>, unknown: &str) -> String {
    let mut body = body;
    if let Some(pos) = body.rfind("<@") {
        let rest = &body[pos + 2..];
        if rest.len() <= 36
            && rest
                .bytes()
                .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f' | b'-'))
        {
            body = &body[..pos];
        }
    }
    let mut out = String::with_capacity(body.len());
    let mut rest = body;
    while let Some(start) = rest.find("<@") {
        let after = &rest[start + 2..];
        let token = after
            .get(..36)
            .filter(|id| after[36..].starts_with('>') && is_lower_uuid(id));
        match token {
            Some(id) => {
                out.push_str(&rest[..start]);
                let name = Uuid::parse_str(id).ok().and_then(|u| names.get(&u));
                out.push('@');
                out.push_str(name.map_or(unknown, String::as_str));
                rest = &after[37..];
            }
            None => {
                out.push_str(&rest[..start + 2]);
                rest = after;
            }
        }
    }
    out.push_str(rest);
    out
}

// 소문자 하이픈 UUID 36자 형식.
fn is_lower_uuid(s: &str) -> bool {
    s.len() == 36
        && s.bytes().enumerate().all(|(i, b)| match i {
            8 | 13 | 18 | 23 => b == b'-',
            _ => matches!(b, b'0'..=b'9' | b'a'..=b'f'),
        })
}

/// 푸시 본문. 웹 알림 목록과 같은 문장에 내용을 한 줄로 붙임. 사진은 `delta`(직전 푸시 이후 새 사진 수).
pub fn body(
    locale: Locale,
    n: &Notification,
    delta: i32,
    recipient: Uuid,
    names: &HashMap<Uuid, String>,
) -> String {
    let unknown = t(locale, "comments.unknownUser", &[]);
    let say = |key: &str| sentence(locale, key, &n.actor.display_name, &delta.to_string());
    let with_text = |key: &str, text: &str| {
        t(
            locale,
            "notifications.withText",
            &[
                ("sentence", &say(key)),
                ("text", &plain_mentions(text, names, &unknown)),
            ],
        )
    };
    match n.kind {
        NotificationKind::Upload => say(if delta > 1 { "uploadMany" } else { "uploadOne" }),
        NotificationKind::Comment => {
            let key = match &n.asset {
                None => "commentStory",
                Some(a) if a.uploaded_by == recipient => "commentMyPhoto",
                Some(_) => "commentPhoto",
            };
            with_text(key, n.comment.as_ref().map_or("", |c| &c.excerpt))
        }
        NotificationKind::Mention => {
            // 이야기 본문 멘션은 댓글 없이 이야기 발췌.
            let src = n
                .comment
                .as_ref()
                .map(|c| c.excerpt.as_str())
                .or(n.story.as_ref().map(|s| s.excerpt.as_str()))
                .unwrap_or("");
            with_text("mention", src)
        }
        NotificationKind::Story => with_text("story", n.story.as_ref().map_or("", |s| &s.excerpt)),
        NotificationKind::Milestone => {
            let label = match &n.milestone {
                Some(m) => {
                    milestone_label(locale, m.preset_key.as_deref(), m.custom_label.as_deref())
                }
                None => String::new(),
            };
            t(
                locale,
                "notifications.withLabel",
                &[("sentence", &say("milestone")), ("label", &label)],
            )
        }
        NotificationKind::Backup => {
            if n.count > 1 {
                t(
                    locale,
                    "notifications.backupFailedMany",
                    &[("count", &n.count.to_string())],
                )
            } else {
                t(locale, "notifications.backupFailed", &[])
            }
        }
    }
}

/// 알림 클릭 이동 주소. 대상 요약이 없으면 `None`.
pub fn url(n: &Notification, delta: i32) -> Option<String> {
    match n.kind {
        NotificationKind::Upload => {
            let a = n.asset.as_ref()?;
            Some(if delta > 1 {
                format!("/days/{}", a.local_date)
            } else {
                format!("/photos/{}", a.id)
            })
        }
        NotificationKind::Comment | NotificationKind::Mention => match (&n.asset, &n.story) {
            (Some(a), _) => Some(format!("/photos/{}?panel=comments", a.id)),
            // 댓글이 없으면 이야기 본문 멘션.
            (None, Some(s)) if n.comment.is_some() => {
                Some(format!("/stories/{}?panel=comments", s.id))
            }
            (None, Some(s)) => Some(format!("/stories/{}", s.id)),
            _ => None,
        },
        NotificationKind::Story => n.story.as_ref().map(|s| format!("/stories/{}", s.id)),
        NotificationKind::Milestone => n
            .milestone
            .as_ref()
            .map(|m| format!("/milestones/{}", m.id)),
        NotificationKind::Backup => Some("/settings/backup".to_string()),
    }
}

#[cfg(test)]
mod tests {
    use chrono::{NaiveDate, Utc};
    use serde_json::json;

    use super::*;
    use crate::assets::{AssetKind, AssetStatus, AssetSummary};
    use crate::notifications::{
        NotificationActor, NotificationComment, NotificationMilestone, NotificationStory,
    };

    fn asset(uploaded_by: Uuid) -> AssetSummary {
        AssetSummary {
            id: Uuid::now_v7(),
            kind: AssetKind::Photo,
            status: AssetStatus::Ready,
            taken_at: Utc::now(),
            local_date: NaiveDate::from_ymd_opt(2026, 11, 3).unwrap(),
            width: None,
            height: None,
            duration_ms: None,
            blurhash: None,
            dominant_color: None,
            uploaded_by,
            baby_ids: vec![],
            derivatives: json!({}),
        }
    }

    fn note(kind: NotificationKind) -> Notification {
        Notification {
            id: Uuid::now_v7(),
            kind,
            count: 1,
            created_at: Utc::now(),
            updated_at: Utc::now(),
            actor: NotificationActor {
                id: Uuid::now_v7(),
                display_name: "엄마".into(),
            },
            asset: None,
            story: None,
            milestone: None,
            comment: None,
        }
    }

    fn comment(n: &mut Notification, text: &str) {
        n.comment = Some(NotificationComment {
            excerpt: text.into(),
        });
    }

    #[test]
    fn locale_keys_exist() {
        for key in [
            "uploadOne",
            "uploadMany",
            "commentMyPhoto",
            "commentPhoto",
            "commentStory",
            "mention",
            "story",
            "milestone",
        ] {
            for suffix in ["_batchim", "_unknown"] {
                let path = format!("notifications.{key}{suffix}");
                assert_ne!(t(Locale::Ko, &path, &[]), path, "{path}");
            }
        }
        for locale in [Locale::Ko, Locale::En] {
            for key in [
                "withText",
                "withLabel",
                "uploadOne",
                "uploadMany",
                "commentMyPhoto",
                "commentPhoto",
                "commentStory",
                "mention",
                "story",
                "milestone",
                "backupFailed",
                "backupFailedMany",
            ] {
                let path = format!("notifications.{key}");
                assert_ne!(t(locale, &path, &[]), path, "{path}");
            }
            assert_ne!(
                t(locale, "comments.unknownUser", &[]),
                "comments.unknownUser"
            );
        }
    }

    #[test]
    fn pick_locale_fallback() {
        assert_eq!(pick_locale("en", "ko"), Locale::En);
        assert_eq!(pick_locale("ja", "en"), Locale::En);
        assert_eq!(pick_locale("ja", "fr"), Locale::Ko);
    }

    #[test]
    fn upload_texts() {
        let me = Uuid::now_v7();
        let mut n = note(NotificationKind::Upload);
        n.asset = Some(asset(me));
        let names = HashMap::new();
        assert_eq!(
            body(Locale::Ko, &n, 12, me, &names),
            "엄마가 사진 12장을 올렸어요"
        );
        assert_eq!(
            body(Locale::Ko, &n, 1, me, &names),
            "엄마가 사진을 올렸어요"
        );
        assert_eq!(body(Locale::En, &n, 3, me, &names), "엄마 added 3 photos");
    }

    // 웹 `josa` 테스트와 같은 이름들.
    #[test]
    fn josa_in_push() {
        let me = Uuid::now_v7();
        let names = HashMap::new();
        let upload = |locale: Locale, name: &str, delta: i32| {
            let mut n = note(NotificationKind::Upload);
            n.actor.display_name = name.into();
            n.asset = Some(asset(me));
            body(locale, &n, delta, me, &names)
        };
        for (name, josa) in [
            ("엄마", "가"),
            ("삼촌", "이"),
            ("Mina", "이(가)"),
            ("할머니2", "이(가)"),
            ("", "이(가)"),
            ("할머니 ", "이(가)"),
            ("엄마❤️", "이(가)"),
            ("엄마👶", "이(가)"),
            ("이모(부산)", "이(가)"),
            ("엄마ㅋ", "이(가)"),
        ] {
            assert_eq!(
                upload(Locale::Ko, name, 1),
                format!("{name}{josa} 사진을 올렸어요")
            );
            assert_eq!(
                upload(Locale::Ko, name, 12),
                format!("{name}{josa} 사진 12장을 올렸어요")
            );
            assert_eq!(upload(Locale::En, name, 1), format!("{name} added a photo"));
        }
    }

    #[test]
    fn josa_in_every_kind() {
        let me = Uuid::now_v7();
        let story = || NotificationStory {
            id: Uuid::now_v7(),
            excerpt: "오늘은".into(),
            cover: None,
        };
        let mut mine = note(NotificationKind::Comment);
        mine.asset = Some(asset(me));
        comment(&mut mine, "귀엽다");
        let mut other = note(NotificationKind::Comment);
        other.asset = Some(asset(Uuid::now_v7()));
        comment(&mut other, "귀엽다");
        let mut on_story = note(NotificationKind::Comment);
        on_story.story = Some(story());
        comment(&mut on_story, "귀엽다");
        let mut mention = note(NotificationKind::Mention);
        comment(&mut mention, "이것 봐");
        let mut told = note(NotificationKind::Story);
        told.story = Some(story());
        let mut milestone = note(NotificationKind::Milestone);
        milestone.milestone = Some(NotificationMilestone {
            id: Uuid::now_v7(),
            preset_key: Some("first_smile".into()),
            custom_label: None,
            cover: None,
        });
        for (mut n, ko, en) in [
            (
                mine,
                "내 사진에 댓글을 남겼어요: \"귀엽다\"",
                "commented on your photo: \"귀엽다\"",
            ),
            (
                other,
                "댓글을 남겼어요: \"귀엽다\"",
                "commented: \"귀엽다\"",
            ),
            (
                on_story,
                "이야기에 댓글을 남겼어요: \"귀엽다\"",
                "commented on a story: \"귀엽다\"",
            ),
            (
                mention,
                "나를 언급했어요: \"이것 봐\"",
                "mentioned you: \"이것 봐\"",
            ),
            (
                told,
                "이야기를 남겼어요: \"오늘은\"",
                "shared a story: \"오늘은\"",
            ),
            (
                milestone,
                "마일스톤을 남겼어요: 첫 웃음",
                "added a milestone: First smile",
            ),
        ] {
            for (name, josa) in [("엄마", "가"), ("삼촌", "이"), ("Mina", "이(가)")] {
                n.actor.display_name = name.into();
                assert_eq!(
                    body(Locale::Ko, &n, 1, me, &HashMap::new()),
                    format!("{name}{josa} {ko}")
                );
                assert_eq!(
                    body(Locale::En, &n, 1, me, &HashMap::new()),
                    format!("{name} {en}")
                );
            }
        }
    }

    #[test]
    fn comment_my_photo_vs_other() {
        let owner = Uuid::now_v7();
        let mut n = note(NotificationKind::Comment);
        n.asset = Some(asset(owner));
        comment(&mut n, "귀엽다");
        let names = HashMap::new();
        assert_eq!(
            body(Locale::Ko, &n, 1, owner, &names),
            "엄마가 내 사진에 댓글을 남겼어요: \"귀엽다\""
        );
        assert_eq!(
            body(Locale::Ko, &n, 1, Uuid::now_v7(), &names),
            "엄마가 댓글을 남겼어요: \"귀엽다\""
        );
    }

    #[test]
    fn mention_names_rendered() {
        let dad = Uuid::now_v7();
        let mut n = note(NotificationKind::Mention);
        n.actor.display_name = "할머니".into();
        comment(&mut n, &format!("<@{dad}> 이 날 기억나?"));
        let names = HashMap::from([(dad, "아빠".to_string())]);
        assert_eq!(
            body(Locale::Ko, &n, 1, Uuid::now_v7(), &names),
            "할머니가 나를 언급했어요: \"@아빠 이 날 기억나?\""
        );
        let out = body(Locale::Ko, &n, 1, Uuid::now_v7(), &HashMap::new());
        assert!(out.contains("@알 수 없는 가족"), "{out}");
    }

    #[test]
    fn story_mention_uses_story_excerpt() {
        let mut n = note(NotificationKind::Mention);
        n.story = Some(NotificationStory {
            id: Uuid::now_v7(),
            excerpt: "오늘은".into(),
            cover: None,
        });
        assert_eq!(
            body(Locale::Ko, &n, 1, Uuid::now_v7(), &HashMap::new()),
            "엄마가 나를 언급했어요: \"오늘은\""
        );
    }

    #[test]
    fn cut_mention_token_dropped() {
        let mut n = note(NotificationKind::Comment);
        comment(&mut n, "보고 싶다 <@1234abcd");
        let out = body(Locale::Ko, &n, 1, Uuid::now_v7(), &HashMap::new());
        assert!(!out.contains("<@"), "{out}");
        assert!(out.contains("보고 싶다"), "{out}");
    }

    #[test]
    fn milestone_label() {
        let who = Uuid::now_v7();
        let mk = |preset: Option<&str>, custom: Option<&str>| {
            let mut n = note(NotificationKind::Milestone);
            n.milestone = Some(NotificationMilestone {
                id: Uuid::now_v7(),
                preset_key: preset.map(Into::into),
                custom_label: custom.map(Into::into),
                cover: None,
            });
            body(Locale::Ko, &n, 1, who, &HashMap::new())
        };
        assert_eq!(
            mk(Some("first_smile"), None),
            "엄마가 마일스톤을 남겼어요: 첫 웃음"
        );
        assert_eq!(
            mk(Some("no_such_key"), None),
            "엄마가 마일스톤을 남겼어요: no_such_key"
        );
        assert_eq!(
            mk(None, Some("첫 외출")),
            "엄마가 마일스톤을 남겼어요: 첫 외출"
        );
    }

    #[test]
    fn backup_texts() {
        let me = Uuid::now_v7();
        let mut n = note(NotificationKind::Backup);
        let names = HashMap::new();
        assert_eq!(
            body(Locale::Ko, &n, 1, me, &names),
            "백업에 실패했어요. 백업 화면에서 확인해 주세요"
        );
        n.count = 3;
        assert_eq!(
            body(Locale::En, &n, 1, me, &names),
            "Backup failed 3 times today. Check the backup screen"
        );
        assert_eq!(url(&n, 1), Some("/settings/backup".to_string()));
    }

    #[test]
    fn urls() {
        let me = Uuid::now_v7();
        let a = asset(me);
        let (aid, date) = (a.id, a.local_date);

        let mut up = note(NotificationKind::Upload);
        up.asset = Some(a.clone());
        assert_eq!(url(&up, 1), Some(format!("/photos/{aid}")));
        assert_eq!(url(&up, 2), Some(format!("/days/{date}")));
        up.asset = None;
        assert_eq!(url(&up, 1), None);

        for kind in [NotificationKind::Comment, NotificationKind::Mention] {
            let mut n = note(kind);
            n.asset = Some(a.clone());
            assert_eq!(url(&n, 1), Some(format!("/photos/{aid}?panel=comments")));
            let sid = Uuid::now_v7();
            n.asset = None;
            n.story = Some(NotificationStory {
                id: sid,
                excerpt: String::new(),
                cover: None,
            });
            assert_eq!(url(&n, 1), Some(format!("/stories/{sid}")));
            comment(&mut n, "좋아요");
            assert_eq!(url(&n, 1), Some(format!("/stories/{sid}?panel=comments")));
            n.story = None;
            assert_eq!(url(&n, 1), None);
        }

        let sid = Uuid::now_v7();
        let mut st = note(NotificationKind::Story);
        st.story = Some(NotificationStory {
            id: sid,
            excerpt: String::new(),
            cover: None,
        });
        assert_eq!(url(&st, 1), Some(format!("/stories/{sid}")));

        let mid = Uuid::now_v7();
        let mut ms = note(NotificationKind::Milestone);
        ms.milestone = Some(NotificationMilestone {
            id: mid,
            preset_key: None,
            custom_label: None,
            cover: None,
        });
        assert_eq!(url(&ms, 1), Some(format!("/milestones/{mid}")));
    }
}
