//! 때가 되면 스스로 보내는 푸시. 알림 목록에는 남기지 않음.

use std::time::Duration;

use anyhow::Context;
use chrono::{DateTime, Days, NaiveDate, Timelike, Utc};
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use tokio::{sync::watch, task::JoinHandle};

use crate::{babies, error::AppResult, push::PushKind, settings, state::AppState};

pub mod anniversary;
mod memory;

/// 보낸 기록의 `settings` 키.
const KEY: &str = "push_reminders";
/// 일정 확인 간격.
const CHECK_INTERVAL: Duration = Duration::from_secs(60);
/// 발송 시간대(앱 시간대의 시). 늦은 확인도 `CLOSE_HOUR` 전까지만 발송.
const DAY_HOUR: u32 = 9;
const EVE_HOUR: u32 = 19;
const CLOSE_HOUR: u32 = 22;

/// 종류별 마지막 발송 날짜(앱 시간대).
#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(default)]
struct Sent {
    memory: Option<NaiveDate>,
    anniversary_eve: Option<NaiveDate>,
    anniversary_day: Option<NaiveDate>,
}

/// 형식 오류는 기본값. 다음 발송 때 새 값으로 교체.
async fn load_sent(pool: &PgPool) -> AppResult<Sent> {
    let value = sqlx::query_scalar!("SELECT value FROM settings WHERE key = $1", KEY)
        .fetch_optional(pool)
        .await?;
    Ok(value
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default())
}

async fn save_sent(pool: &PgPool, sent: &Sent) -> AppResult<()> {
    let value = serde_json::to_value(sent).context("push reminders serialize failed")?;
    settings::queries::set(pool, KEY, value).await
}

/// 일정 확인 1회. 보냈으면 그 종류. 한 번에 하나.
/// 기록 먼저, 발송 나중. 중간에 꺼지면 한 번 빠질 수 있어도 중복 발송 없음.
pub async fn tick(state: &AppState, now: DateTime<Utc>) -> AppResult<Option<PushKind>> {
    let timezone = settings::queries::load(&state.pool).await?.timezone;
    let clock = sqlx::query!(
        r#"SELECT l.at AS "local!",
                  ((l.at::date + 1)::timestamp AT TIME ZONE $2) AS "midnight!"
           FROM (SELECT $1::timestamptz AT TIME ZONE $2 AS at) l"#,
        now,
        timezone
    )
    .fetch_one(&state.pool)
    .await?;
    let (today, hour) = (clock.local.date(), clock.local.hour());
    if !(DAY_HOUR..CLOSE_HOUR).contains(&hour) {
        return Ok(None);
    }
    // 자정 뒤 도착 방지.
    let ttl = (clock.midnight - now).to_std().unwrap_or_default();
    let mut sent = load_sent(&state.pool).await?;

    let babies = babies::queries::list(&state.pool).await?;
    let on_today = anniversary::on(&babies, today);
    let on_tomorrow = anniversary::on(&babies, today + Days::new(1));
    // 기념일과 그 전날은 추억을 다음 날로.
    let memory_allowed = on_today.is_empty() && on_tomorrow.is_empty();
    let notice = if !on_today.is_empty() && sent.anniversary_day != Some(today) {
        sent.anniversary_day = Some(today);
        Some(("reminders.today", on_today))
    } else if hour >= EVE_HOUR && !on_tomorrow.is_empty() && sent.anniversary_eve != Some(today) {
        sent.anniversary_eve = Some(today);
        Some(("reminders.tomorrow", on_tomorrow))
    } else {
        None
    };
    if let Some((key, items)) = notice {
        save_sent(&state.pool, &sent).await?;
        anniversary::send(state, key, &items, ttl).await?;
        return Ok(Some(PushKind::Anniversary));
    }
    if memory_allowed
        && let Some(reminder) =
            memory::due(&state.pool, &timezone, clock.local, sent.memory).await?
    {
        sent.memory = Some(today);
        save_sent(&state.pool, &sent).await?;
        memory::send(state, &reminder, ttl).await?;
        return Ok(Some(PushKind::Memory));
    }
    Ok(None)
}

/// 1분마다 일정 확인. 오류는 로그만, 종료 신호 시 발송 중이어도 중단.
pub fn spawn(state: AppState, mut shutdown: watch::Receiver<bool>) -> JoinHandle<()> {
    tokio::spawn(async move {
        loop {
            tokio::select! {
                res = tick(&state, Utc::now()) => {
                    if let Err(err) = res {
                        tracing::error!(error = ?err, "push reminder failed");
                    }
                }
                _ = shutdown.wait_for(|stop| *stop) => break,
            }
            tokio::select! {
                _ = tokio::time::sleep(CHECK_INTERVAL) => {}
                _ = shutdown.wait_for(|stop| *stop) => break,
            }
        }
    })
}
