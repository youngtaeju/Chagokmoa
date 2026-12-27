//! 추억 알림. 홈 화면 추억 카드와 같은 하루를 그날 사진을 찍은 시각에.

use std::time::Duration;

use chrono::{NaiveDate, NaiveDateTime, NaiveTime};
use sqlx::PgPool;

use crate::{
    error::AppResult,
    memories::{self, MemoryKind},
    push::{
        PushKind, send,
        text::{self, Locale, t},
    },
    state::AppState,
};

/// 마지막 추억 알림에서 지나야 하는 날 수. 돌아볼 만한 날과 평범한 날.
const NOTABLE_GAP: i64 = 5;
const PLAIN_GAP: i64 = 9;

/// 보낼 추억 하루.
pub(super) struct Reminder {
    kind: MemoryKind,
    n: i32,
    date: NaiveDate,
    highlight: Highlight,
}

/// 하루치 요약. 휴지통 제외.
struct Highlight {
    /// 하트나 댓글을 받은 사진이나 영상, 이야기, 마일스톤 중 하나라도 있음.
    notable: bool,
    photo_count: i64,
    /// 하트와 댓글이 가장 많은 자산의 촬영 시각. 같으면 가장 늦게 찍은 것.
    taken_at: Option<NaiveTime>,
    /// 먼저 기록한 것 하나.
    milestone: Option<Milestone>,
}

struct Milestone {
    preset_key: Option<String>,
    custom_label: Option<String>,
}

async fn highlight(pool: &PgPool, tz: &str, date: NaiveDate) -> AppResult<Highlight> {
    let milestone = sqlx::query_as!(
        Milestone,
        "SELECT preset_key, custom_label FROM milestones
         WHERE achieved_on = $1 ORDER BY created_at, id LIMIT 1",
        date
    )
    .fetch_optional(pool)
    .await?;
    let row = sqlx::query!(
        r#"WITH d AS (
               SELECT a.kind, a.taken_at,
                      (SELECT count(*) FROM asset_likes l WHERE l.asset_id = a.id)
                      + (SELECT count(*) FROM asset_comments c WHERE c.asset_id = a.id) AS score
               FROM assets a
               WHERE a.deleted_at IS NULL AND (a.taken_at AT TIME ZONE $1)::date = $2
           )
           SELECT (SELECT count(*) FROM d WHERE d.kind = 'photo') AS "photo_count!",
                  (SELECT (d.taken_at AT TIME ZONE $1)::time FROM d
                   ORDER BY d.score DESC, d.taken_at DESC LIMIT 1) AS taken_at,
                  (EXISTS (SELECT 1 FROM d WHERE d.score > 0)
                   OR EXISTS (SELECT 1 FROM stories s WHERE s.entry_date = $2)) AS "notable!""#,
        tz,
        date
    )
    .fetch_one(pool)
    .await?;
    Ok(Highlight {
        notable: row.notable || milestone.is_some(),
        photo_count: row.photo_count,
        taken_at: row.taken_at,
        milestone,
    })
}

/// 보낼 시각. 09:00~21:00 안, 자산이 없으면 10:00.
fn send_time(taken_at: Option<NaiveTime>) -> NaiveTime {
    let at = |hour| NaiveTime::from_hms_opt(hour, 0, 0).unwrap_or_default();
    taken_at.map_or(at(10), |t| t.clamp(at(9), at(21)))
}

/// 지금 보낼 추억. `last` 는 마지막 추억 알림 날짜, 없으면 바로 대상.
pub(super) async fn due(
    pool: &PgPool,
    tz: &str,
    now: NaiveDateTime,
    last: Option<NaiveDate>,
) -> AppResult<Option<Reminder>> {
    let today = now.date();
    // 내일보다 뒤의 기록은 서버 시계가 앞섰던 흔적. 하루 차이는 시간대 변경으로 가능.
    let gap = last
        .map(|last| (today - last).num_days())
        .filter(|gap| *gap >= -1)
        .unwrap_or(PLAIN_GAP);
    if gap < NOTABLE_GAP {
        return Ok(None);
    }
    let Some((kind, n, date)) = memories::pick(pool, tz, today, None).await? else {
        return Ok(None);
    };
    let highlight = highlight(pool, tz, date).await?;
    if (gap < PLAIN_GAP && !highlight.notable) || now.time() < send_time(highlight.taken_at) {
        return Ok(None);
    }
    Ok(Some(Reminder {
        kind,
        n,
        date,
        highlight,
    }))
}

fn body(locale: Locale, reminder: &Reminder) -> String {
    let unit = match reminder.kind {
        MemoryKind::Years => "years",
        MemoryKind::Months => "months",
    };
    let plural = if reminder.n == 1 { "one" } else { "other" };
    let when = t(
        locale,
        &format!("memory.{unit}_{plural}"),
        &[("count", &reminder.n.to_string())],
    );
    let highlight = &reminder.highlight;
    if let Some(m) = &highlight.milestone {
        let label =
            text::milestone_label(locale, m.preset_key.as_deref(), m.custom_label.as_deref());
        return t(
            locale,
            "reminders.milestone",
            &[("when", &when), ("label", &label)],
        );
    }
    let key = if highlight.photo_count > 0 {
        "reminders.photo"
    } else {
        "reminders.other"
    };
    t(locale, key, &[("when", &when)])
}

pub(super) async fn send(state: &AppState, reminder: &Reminder, ttl: Duration) -> AppResult<()> {
    let url = format!("/days/{}", reminder.date);
    send::broadcast(state, PushKind::Memory, ttl, |locale| {
        (body(locale, reminder), url.clone())
    })
    .await
}
