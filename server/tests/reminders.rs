mod common;

use std::time::Duration;

use chagokmoa::{
    push::PushKind,
    reminders,
    state::AppState,
    users::{Role, User},
};
use chrono::{DateTime, Utc};
use common::{
    push::{Device, Fake, spawn_fake, subscribe},
    server_as,
};
use serde_json::{Value, json};
use sqlx::PgPool;
use tokio::sync::watch;
use uuid::Uuid;

/// 서울 시간대 인스턴스와 푸시를 켠 아빠.
struct Home {
    pool: PgPool,
    state: AppState,
    fake: Fake,
    base: String,
    dad: User,
    device: Device,
}

impl Home {
    /// 서울 현지 시각(`YYYY-MM-DDTHH:MM`)에 확인 1회. 보낸 종류와 그 사이 도착한 요청 수.
    async fn tick(&self, local: &str) -> (Option<PushKind>, usize) {
        let before = self.fake.received().len();
        let sent = reminders::tick(&self.state, seoul(local)).await.unwrap();
        (sent, self.fake.received().len() - before)
    }

    /// 아빠가 마지막으로 받은 내용.
    fn last(&self) -> Value {
        let got = self.fake.received();
        let r = got.iter().rfind(|r| r.path == "/dad").unwrap();
        self.device.open(r)
    }

    async fn record(&self) -> Option<Value> {
        sqlx::query_scalar("SELECT value FROM settings WHERE key = 'push_reminders'")
            .fetch_optional(&self.pool)
            .await
            .unwrap()
    }
}

const NONE: (Option<PushKind>, usize) = (None, 0);
const ONE: (Option<PushKind>, usize) = (Some(PushKind::Anniversary), 1);

fn seoul(local: &str) -> DateTime<Utc> {
    format!("{local}:00+09:00").parse().unwrap()
}

async fn set(pool: &PgPool, key: &str, value: Value) {
    sqlx::query(
        "INSERT INTO settings (key, value) VALUES ($1, $2)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
    )
    .bind(key)
    .bind(value)
    .execute(pool)
    .await
    .unwrap();
}

async fn home(pool: &PgPool) -> Home {
    set(pool, "instance_name", json!("우리집")).await;
    set(pool, "timezone", json!("Asia/Seoul")).await;
    let (_, dad) = server_as(pool, "dad", Role::Guardian).await;
    let fake = Fake::default();
    let base = spawn_fake(&fake).await;
    let device = subscribe(pool, &dad, &format!("{base}/dad")).await;
    Home {
        pool: pool.clone(),
        state: AppState::new(pool.clone(), common::test_config()),
        fake,
        base,
        dad,
        device,
    }
}

async fn baby(pool: &PgPool, name: &str, birth: &str, sort_order: i32) -> Uuid {
    let id = Uuid::now_v7();
    sqlx::query(
        "INSERT INTO babies (id, name, birth_date, sort_order) VALUES ($1, $2, $3::date, $4)",
    )
    .bind(id)
    .bind(name)
    .bind(birth)
    .bind(sort_order)
    .execute(pool)
    .await
    .unwrap();
    id
}

#[sqlx::test(migrations = "./migrations")]
async fn anniversary_day_window_and_once(pool: PgPool) {
    let h = home(&pool).await;
    let id = baby(&pool, "서아", "2024-01-31", 0).await;

    assert_eq!(h.tick("2025-01-31T08:59").await, NONE);
    assert_eq!(h.tick("2025-01-31T09:00").await, ONE);
    assert_eq!(
        h.last(),
        json!({
            "title": "우리집",
            "body": "오늘은 서아의 첫 생일이에요",
            "url": format!("/babies/{id}"),
        })
    );
    // 현지 자정까지 15시간
    assert_eq!(h.fake.received()[0].headers["ttl"], "54000");
    assert_eq!(h.tick("2025-01-31T09:00").await, NONE);
    // 재시작
    let restarted = AppState::new(pool.clone(), common::test_config());
    let again = reminders::tick(&restarted, seoul("2025-01-31T09:01")).await;
    assert_eq!(again.unwrap(), None);
    assert_eq!(h.fake.received().len(), 1);
}

#[sqlx::test(migrations = "./migrations")]
async fn late_check_sends_until_22(pool: PgPool) {
    let h = home(&pool).await;
    baby(&pool, "서아", "2024-01-31", 0).await;
    assert_eq!(h.tick("2025-01-31T22:00").await, NONE);
    assert_eq!(h.record().await, None);
    assert_eq!(h.tick("2025-01-31T21:59").await, ONE);
}

#[sqlx::test(migrations = "./migrations")]
async fn anniversary_eve_window_and_once(pool: PgPool) {
    let h = home(&pool).await;
    baby(&pool, "서아", "2024-01-31", 0).await;

    assert_eq!(h.tick("2025-01-30T18:59").await, NONE);
    assert_eq!(h.tick("2025-01-30T22:00").await, NONE);
    assert_eq!(h.tick("2025-01-30T19:00").await, ONE);
    assert_eq!(h.last()["body"], "내일은 서아의 첫 생일이에요");
    assert_eq!(h.fake.received()[0].headers["ttl"], "18000");
    assert_eq!(h.tick("2025-01-30T19:01").await, NONE);
    // 전날 기록이 당일 발송을 막지 않음
    assert_eq!(h.tick("2025-01-31T09:00").await, ONE);
    assert_eq!(h.last()["body"], "오늘은 서아의 첫 생일이에요");
}

/// 당일과 전날이 겹친 저녁에 처음 확인하면 한 번에 하나씩.
#[sqlx::test(migrations = "./migrations")]
async fn day_then_eve_when_both_due(pool: PgPool) {
    let h = home(&pool).await;
    baby(&pool, "서아", "2024-01-31", 0).await;
    let second = baby(&pool, "도윤", "2023-02-01", 1).await;

    assert_eq!(h.tick("2025-01-31T19:00").await, ONE);
    assert_eq!(h.last()["body"], "오늘은 서아의 첫 생일이에요");
    assert_eq!(h.tick("2025-01-31T19:01").await, ONE);
    assert_eq!(h.last()["body"], "내일은 도윤의 두 번째 생일이에요");
    assert_eq!(h.last()["url"], format!("/babies/{second}"));
    assert_eq!(h.tick("2025-01-31T19:02").await, NONE);
}

/// 표시 순서대로 한 문장, 받는 사람 언어.
#[sqlx::test(migrations = "./migrations")]
async fn several_babies_in_one_message(pool: PgPool) {
    let h = home(&pool).await;
    // 2025-01-31 이 100일째
    baby(&pool, "도윤", "2024-10-24", 1).await;
    let first = baby(&pool, "서아", "2024-01-31", 0).await;
    baby(&pool, "하준", "2024-03-01", 2).await;
    let (_, mom) = server_as(&pool, "mom", Role::Owner).await;
    sqlx::query("UPDATE users SET locale = 'en' WHERE id = $1")
        .bind(mom.id)
        .execute(&pool)
        .await
        .unwrap();
    let phone = subscribe(&pool, &mom, &format!("{}/mom", h.base)).await;

    let sent = h.tick("2025-01-31T09:00").await;
    assert_eq!(sent, (Some(PushKind::Anniversary), 2));
    assert_eq!(
        h.last()["body"],
        "오늘은 서아의 첫 생일, 도윤의 100일이에요"
    );
    assert_eq!(h.last()["url"], format!("/babies/{first}"));
    let got = h.fake.received();
    let r = got.iter().find(|r| r.path == "/mom").unwrap();
    assert_eq!(
        phone.open(r)["body"],
        "Today: 서아's 1st birthday, 도윤's Day 100"
    );
}

/// 태어난 날(1일째)과 태어나기 전은 기념일 아님.
#[sqlx::test(migrations = "./migrations")]
async fn newborn_and_unborn_skipped(pool: PgPool) {
    let h = home(&pool).await;
    baby(&pool, "서아", "2025-01-31", 0).await;
    baby(&pool, "도윤", "2026-01-31", 1).await;
    for local in [
        "2025-01-30T19:00",
        "2025-01-31T09:00",
        "2025-01-31T19:00",
        "2025-02-01T09:00",
    ] {
        assert_eq!(h.tick(local).await, NONE, "{local}");
    }
    assert_eq!(h.record().await, None);
}

/// UTC 로는 전날이지만 앱 시간대로는 생일 당일, 그 반대도.
#[sqlx::test(migrations = "./migrations")]
async fn date_follows_app_timezone(pool: PgPool) {
    let h = home(&pool).await;
    baby(&pool, "서아", "2024-01-31", 0).await;
    set(&pool, "timezone", json!("Pacific/Auckland")).await;
    // 오클랜드 2025-01-31 09:00
    let now = "2025-01-30T20:00:00Z".parse().unwrap();
    let sent = reminders::tick(&h.state, now).await.unwrap();
    assert_eq!(sent, Some(PushKind::Anniversary));
    assert_eq!(h.last()["body"], "오늘은 서아의 첫 생일이에요");
    assert_eq!(h.record().await.unwrap()["anniversary_day"], "2025-01-31");

    set(&pool, "timezone", json!("America/Los_Angeles")).await;
    // 로스앤젤레스 2025-01-30 19:00
    let now = "2025-01-31T03:00:00Z".parse().unwrap();
    let sent = reminders::tick(&h.state, now).await.unwrap();
    assert_eq!(sent, Some(PushKind::Anniversary));
    assert_eq!(h.last()["body"], "내일은 서아의 첫 생일이에요");
    assert_eq!(h.record().await.unwrap()["anniversary_eve"], "2025-01-30");
}

#[sqlx::test(migrations = "./migrations")]
async fn muted_and_disabled_users_skipped(pool: PgPool) {
    let h = home(&pool).await;
    baby(&pool, "서아", "2024-01-31", 0).await;
    let (_, mom) = server_as(&pool, "mom", Role::Owner).await;
    subscribe(&pool, &mom, &format!("{}/mom", h.base)).await;
    let (_, aunt) = server_as(&pool, "aunt", Role::Guardian).await;
    subscribe(&pool, &aunt, &format!("{}/aunt", h.base)).await;
    for (user, kind) in [(&mom, "anniversary"), (&h.dad, "memory")] {
        sqlx::query("INSERT INTO push_mutes (user_id, kind) VALUES ($1, $2)")
            .bind(user.id)
            .bind(kind)
            .execute(&pool)
            .await
            .unwrap();
    }
    sqlx::query("UPDATE users SET disabled_at = now() WHERE id = $1")
        .bind(aunt.id)
        .execute(&pool)
        .await
        .unwrap();

    assert_eq!(h.tick("2025-01-31T09:00").await, ONE);
    assert_eq!(h.fake.received()[0].path, "/dad");
}

/// 받을 사람이 없어도 보낸 것으로 기록. 나중에 켠 사람에게 뒤늦게 가지 않게.
#[sqlx::test(migrations = "./migrations")]
async fn no_subscriber_still_recorded(pool: PgPool) {
    let h = home(&pool).await;
    baby(&pool, "서아", "2024-01-31", 0).await;
    sqlx::query("DELETE FROM push_subscriptions")
        .execute(&pool)
        .await
        .unwrap();

    let sent = h.tick("2025-01-31T09:00").await;
    assert_eq!(sent, (Some(PushKind::Anniversary), 0));
    assert_eq!(h.record().await.unwrap()["anniversary_day"], "2025-01-31");

    subscribe(&pool, &h.dad, &format!("{}/dad", h.base)).await;
    assert_eq!(h.tick("2025-01-31T09:01").await, NONE);
}

/// 첫 요청이 도착한 시점에 이미 기록됨. 발송 중 꺼져도 중복 발송 없음.
#[sqlx::test(migrations = "./migrations")]
async fn recorded_before_sending(pool: PgPool) {
    let h = home(&pool).await;
    baby(&pool, "서아", "2024-01-31", 0).await;
    sqlx::query("DELETE FROM push_subscriptions")
        .execute(&pool)
        .await
        .unwrap();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    subscribe(&pool, &h.dad, &format!("http://{addr}/dad")).await;

    let (sent, record) = tokio::join!(
        reminders::tick(&h.state, seoul("2025-01-31T09:00")),
        async {
            // 기록을 읽는 동안 응답 보류.
            let _conn = listener.accept().await.unwrap();
            h.record().await
        }
    );
    assert_eq!(record.unwrap()["anniversary_day"], "2025-01-31");
    assert_eq!(sent.unwrap(), Some(PushKind::Anniversary));
}

#[sqlx::test(migrations = "./migrations")]
async fn spawn_stops_on_shutdown(pool: PgPool) {
    let state = AppState::new(pool, common::test_config());
    let (stop, shutdown) = watch::channel(false);
    let handle = reminders::spawn(state, shutdown);
    stop.send(true).unwrap();
    tokio::time::timeout(Duration::from_secs(5), handle)
        .await
        .unwrap()
        .unwrap();
}
