mod common;

use std::{collections::HashSet, path::PathBuf};

use axum::http::{StatusCode, header};
use axum_test::{TestResponse, TestServer};
use chagokmoa::{app::build_router, jobs::worker, settings, users::Role};
use chrono::{DateTime, Datelike, Duration, NaiveDate, SecondsFormat, Utc};
use common::{
    AssetSeed, MediaApp, XRW, XRW_VALUE, assert_error, insert_asset, media_app, upload_bytes,
};
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

struct Fx {
    app: MediaApp,
    device: TestServer,
    frame_id: String,
}

fn at(s: &str) -> DateTime<Utc> {
    s.parse().unwrap()
}

/// 승인까지 끝낸 액자(기본 설정 전체 범위). 시간대는 UTC 고정.
async fn fx(pool: &PgPool) -> Fx {
    let app = media_app(pool, Role::Owner).await;
    settings::queries::set(pool, "timezone", json!("UTC"))
        .await
        .unwrap();
    let device = TestServer::builder()
        .save_cookies()
        .build(build_router(app.state.clone()))
        .unwrap();
    let pairing: Value = device.post("/api/frame/pairing").await.json();
    let res = app
        .server
        .post("/api/frames")
        .add_header(XRW, XRW_VALUE)
        .json(&json!({ "code": pairing["code"], "name": "거실" }))
        .await;
    res.assert_status(StatusCode::CREATED);
    let frame_id = res.json::<Value>()["id"].as_str().unwrap().to_string();
    Fx {
        app,
        device,
        frame_id,
    }
}

impl Fx {
    async fn scope(&self, scope: &str, baby_ids: &[Uuid], album_id: Option<Uuid>) {
        self.settings(scope, baby_ids, album_id, 30).await;
    }

    async fn settings(
        &self,
        scope: &str,
        baby_ids: &[Uuid],
        album_id: Option<Uuid>,
        interval: i32,
    ) {
        self.save(scope, baby_ids, album_id, interval, false).await;
    }

    /// 전체 범위에서 영상 표시만 변경.
    async fn show_videos(&self, on: bool) {
        self.save("all", &[], None, 30, on).await;
    }

    async fn save(
        &self,
        scope: &str,
        baby_ids: &[Uuid],
        album_id: Option<Uuid>,
        interval: i32,
        show_videos: bool,
    ) {
        let res = self
            .app
            .server
            .patch(&format!("/api/frames/{}", self.frame_id))
            .add_header(XRW, XRW_VALUE)
            .json(&json!({ "settings": {
                "scope": scope,
                "baby_ids": baby_ids,
                "album_id": album_id,
                "interval_seconds": interval,
                "night_enabled": false,
                "night_start": "22:00",
                "night_end": "07:00",
                "show_info": true,
                "show_videos": show_videos,
            }}))
            .await;
        res.assert_status_ok();
    }

    /// 액자용 영상까지 준비된 영상.
    async fn video(&self) -> Uuid {
        self.video_with(1, |_| {}).await
    }

    async fn video_with(&self, clips: i16, edit: impl FnOnce(&mut AssetSeed)) -> Uuid {
        let id = self
            .photo_with(|s| {
                s.kind = "video";
                edit(s);
            })
            .await;
        sqlx::query!(
            "UPDATE assets SET frame_clips = $2 WHERE id = $1",
            id,
            clips
        )
        .execute(&self.app.state.pool)
        .await
        .unwrap();
        id
    }

    async fn clip(&self, id: Uuid, n: &str) -> TestResponse {
        self.device
            .get(&format!("/api/frame/photos/{id}/clips/{n}"))
            .await
    }

    async fn photos(&self, query: &str) -> Value {
        let res = self.device.get(&format!("/api/frame/photos{query}")).await;
        res.assert_status_ok();
        res.json()
    }

    fn user(&self) -> Uuid {
        self.app.user.id
    }

    async fn photo(&self) -> Uuid {
        self.photo_with(|_| {}).await
    }

    async fn photo_with(&self, edit: impl FnOnce(&mut AssetSeed)) -> Uuid {
        let mut s = AssetSeed::photo(self.user());
        s.derivatives = json!({ "preview": { "formats": ["webp"] } });
        edit(&mut s);
        insert_asset(&self.app.state.pool, s).await
    }

    async fn baby(&self, name: &str) -> Uuid {
        let id = Uuid::now_v7();
        sqlx::query!(
            "INSERT INTO babies (id, name, birth_date) VALUES ($1, $2, '2024-03-01')",
            id,
            name
        )
        .execute(&self.app.state.pool)
        .await
        .unwrap();
        id
    }

    async fn tag(&self, asset: Uuid, baby: Uuid) {
        sqlx::query!(
            "INSERT INTO asset_babies (asset_id, baby_id, tagged_by) VALUES ($1, $2, $3)",
            asset,
            baby,
            self.user()
        )
        .execute(&self.app.state.pool)
        .await
        .unwrap();
    }

    async fn album(&self, assets: &[Uuid]) -> Uuid {
        let id = Uuid::now_v7();
        sqlx::query!(
            "INSERT INTO albums (id, name, created_by) VALUES ($1, 'a', $2)",
            id,
            self.user()
        )
        .execute(&self.app.state.pool)
        .await
        .unwrap();
        for asset in assets {
            sqlx::query!(
                "INSERT INTO album_assets (album_id, asset_id, added_by) VALUES ($1, $2, $3)",
                id,
                asset,
                self.user()
            )
            .execute(&self.app.state.pool)
            .await
            .unwrap();
        }
        id
    }

    /// 같은 촬영 시각 사진 `n` 장을 한 장면으로. (장면 ID, 사진 ID) 반환.
    async fn scene_of(&self, n: usize, taken_at: DateTime<Utc>) -> (Uuid, Vec<Uuid>) {
        let mut members = vec![];
        for _ in 0..n {
            members.push(self.photo_with(|s| s.taken_at = taken_at).await);
        }
        (set_scene(&self.app.state.pool, &members).await, members)
    }

    async fn laps(&self) -> Laps {
        let id: Uuid = self.frame_id.parse().unwrap();
        sqlx::query_as!(
            Laps,
            "SELECT recent_seed, recent_cursor, all_seed, all_cursor, video_seed, video_cursor
             FROM frames WHERE id = $1",
            id
        )
        .fetch_one(&self.app.state.pool)
        .await
        .unwrap()
    }

    async fn image(&self, id: Uuid) -> TestResponse {
        self.device
            .get(&format!("/api/frame/photos/{id}/image"))
            .await
    }
}

#[derive(Debug, PartialEq)]
struct Laps {
    recent_seed: Option<Uuid>,
    recent_cursor: Option<String>,
    all_seed: Option<Uuid>,
    all_cursor: Option<String>,
    video_seed: Option<Uuid>,
    video_cursor: Option<String>,
}

/// 장면 직접 지정. 대표는 가장 작은 ID.
async fn set_scene(pool: &PgPool, members: &[Uuid]) -> Uuid {
    let scene = *members.iter().min().unwrap();
    sqlx::query!(
        "UPDATE assets SET scene_id = $1 WHERE id = ANY($2)",
        scene,
        members
    )
    .execute(pool)
    .await
    .unwrap();
    scene
}

async fn exclude(pool: &PgPool, ids: &[Uuid]) {
    sqlx::query!(
        "UPDATE assets SET frame_excluded_at = now() WHERE id = ANY($1)",
        ids
    )
    .execute(pool)
    .await
    .unwrap();
}

fn scenes(body: &Value) -> Vec<String> {
    body["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| i["scene"].as_str().unwrap().to_string())
        .collect()
}

/// 한 묶음 안 장면 중복 없음. 장면 집합 반환.
fn unique_scenes(body: &Value) -> HashSet<String> {
    let all = scenes(body);
    let set: HashSet<String> = all.iter().cloned().collect();
    assert_eq!(set.len(), all.len(), "장면 중복: {all:?}");
    set
}

fn ids(body: &Value) -> Vec<String> {
    body["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| i["id"].as_str().unwrap().to_string())
        .collect()
}

/// 새 사진과 새 영상으로 표시된 항목.
fn fresh_ids(body: &Value) -> Vec<String> {
    body["items"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|i| i["fresh"].as_bool().unwrap())
        .map(|i| i["id"].as_str().unwrap().to_string())
        .collect()
}

fn id_set(body: &Value) -> HashSet<String> {
    ids(body).into_iter().collect()
}

fn strs(set: &[Uuid]) -> HashSet<String> {
    set.iter().map(|u| u.to_string()).collect()
}

fn since_query(since: DateTime<Utc>) -> String {
    format!(
        "?since={}&limit=50",
        since.to_rfc3339_opts(SecondsFormat::AutoSi, true)
    )
}

fn newest_at(body: &Value) -> DateTime<Utc> {
    body["newest_at"].as_str().unwrap().parse().unwrap()
}

#[sqlx::test]
async fn only_ready_photos(pool: PgPool) {
    let fx = fx(&pool).await;
    let ok = fx.photo().await;
    fx.photo_with(|s| s.kind = "video").await;
    fx.photo_with(|s| s.status = "processing").await;
    fx.photo_with(|s| s.status = "failed").await;
    fx.photo_with(|s| s.deleted_at = Some(Utc::now())).await;
    fx.photo_with(|s| s.derivatives = json!({})).await;
    fx.photo_with(|s| s.derivatives = json!({ "preview": { "formats": ["avif"] } }))
        .await;
    assert_eq!(ids(&fx.photos("").await), vec![ok.to_string()]);
}

#[sqlx::test]
async fn scope_filters(pool: PgPool) {
    let fx = fx(&pool).await;
    let (a, b) = (fx.baby("a").await, fx.baby("b").await);
    let only_a = fx.photo().await;
    let only_b = fx.photo().await;
    let both = fx.photo().await;
    let none = fx.photo().await;
    fx.tag(only_a, a).await;
    fx.tag(only_b, b).await;
    fx.tag(both, a).await;
    fx.tag(both, b).await;
    let album = fx.album(&[none, only_a]).await;

    assert_eq!(
        id_set(&fx.photos("").await),
        strs(&[only_a, only_b, both, none])
    );
    fx.scope("babies", &[a], None).await;
    assert_eq!(id_set(&fx.photos("").await), strs(&[only_a, both]));
    fx.scope("babies", &[a, b], None).await;
    assert_eq!(id_set(&fx.photos("").await), strs(&[only_a, only_b, both]));
    fx.scope("album", &[], Some(album)).await;
    assert_eq!(id_set(&fx.photos("").await), strs(&[none, only_a]));
    assert_eq!(fx.image(only_b).await.status_code(), StatusCode::NOT_FOUND);
}

#[sqlx::test]
async fn deleted_target_shows_nothing(pool: PgPool) {
    let fx = fx(&pool).await;
    let a = fx.baby("a").await;
    let p = fx.photo().await;
    fx.photo().await;
    fx.tag(p, a).await;
    let album = fx.album(&[p]).await;

    fx.scope("album", &[], Some(album)).await;
    assert_eq!(fx.photos("").await["items"].as_array().unwrap().len(), 1);
    sqlx::query!("DELETE FROM albums WHERE id = $1", album)
        .execute(&pool)
        .await
        .unwrap();
    assert!(fx.photos("").await["items"].as_array().unwrap().is_empty());
    assert_error(&fx.image(p).await, StatusCode::NOT_FOUND, "asset.notFound");

    fx.scope("babies", &[a], None).await;
    assert_eq!(fx.photos("").await["items"].as_array().unwrap().len(), 1);
    sqlx::query!("DELETE FROM babies WHERE id = $1", a)
        .execute(&pool)
        .await
        .unwrap();
    assert!(fx.photos("").await["items"].as_array().unwrap().is_empty());
    assert_error(&fx.image(p).await, StatusCode::NOT_FOUND, "asset.notFound");
}

#[sqlx::test]
async fn new_photos_first(pool: PgPool) {
    let fx = fx(&pool).await;
    let base = at("2026-03-01T10:00:00.000001Z");
    let mut old = vec![];
    for _ in 0..4 {
        old.push(
            fx.photo_with(|s| s.created_at = base - Duration::days(1))
                .await,
        );
    }
    let mut new = vec![];
    for i in 1..=3 {
        new.push(
            fx.photo_with(|s| s.created_at = base + Duration::microseconds(i * 1_000_123))
                .await,
        );
    }
    let q = format!(
        "?since={}",
        base.to_rfc3339_opts(SecondsFormat::AutoSi, true)
    );
    let body = fx.photos(&q).await;
    let got = ids(&body);
    assert_eq!(
        &got[..3],
        &new.iter().map(|u| u.to_string()).collect::<Vec<_>>()[..]
    );
    assert_eq!(got.len(), 7);
    assert_eq!(fresh_ids(&body), got[..3]);
    let newest: DateTime<Utc> = body["newest_at"].as_str().unwrap().parse().unwrap();
    assert_eq!(newest, base + Duration::microseconds(3_000_369));

    // 되돌려 받은 값으로 다시 부르면 새 사진 없음, 기준 유지
    let again = fx
        .photos(&format!("?since={}", body["newest_at"].as_str().unwrap()))
        .await;
    assert_eq!(again["newest_at"], body["newest_at"]);
    assert_eq!(ids(&again).len(), 7);
    assert!(fresh_ids(&again).is_empty());
}

#[sqlx::test]
async fn new_photos_latest_twenty_first(pool: PgPool) {
    let fx = fx(&pool).await;
    let base = at("2026-03-01T10:00:00Z");
    let mut new = vec![];
    for i in 1..=25 {
        new.push(
            fx.photo_with(|s| s.created_at = base + Duration::seconds(i))
                .await,
        );
    }
    let body = fx.photos(&since_query(base)).await;
    assert_eq!(
        &ids(&body)[..20],
        &new[5..].iter().map(|u| u.to_string()).collect::<Vec<_>>()[..]
    );
    assert_eq!(newest_at(&body), base + Duration::seconds(25));

    let next = fx.photos(&since_query(newest_at(&body))).await;
    assert_eq!(next["newest_at"], body["newest_at"]);
    // 넘친 5장은 바퀴에서
    let mut lap: HashSet<String> = ids(&body)[20..].iter().cloned().collect();
    lap.extend(ids(&next));
    assert!(strs(&new[..5]).is_subset(&lap));
}

#[sqlx::test]
async fn new_photos_cap_counts_scenes(pool: PgPool) {
    let fx = fx(&pool).await;
    let base = at("2026-03-01T10:00:00Z");
    let mut lone = vec![];
    for i in 1..=30 {
        lone.push(
            fx.photo_with(|s| s.created_at = base + Duration::seconds(i))
                .await,
        );
    }
    let mut burst = vec![];
    for i in 31..=55 {
        burst.push(
            fx.photo_with(|s| s.created_at = base + Duration::seconds(i))
                .await,
        );
    }
    let scene = set_scene(&pool, &burst).await;

    let body = fx.photos(&since_query(base)).await;
    // 묶이지 않은 사진의 장면 ID 는 사진 ID
    let mut want: Vec<String> = lone[11..].iter().map(|u| u.to_string()).collect();
    want.push(scene.to_string());
    assert_eq!(&scenes(&body)[..20], &want[..]);
    assert_eq!(newest_at(&body), base + Duration::seconds(55));
}

#[sqlx::test]
async fn new_photos_scene_not_repeated(pool: PgPool) {
    let fx = fx(&pool).await;
    let base = at("2026-03-01T10:00:00Z");
    let mut members = vec![];
    for i in 1..=5 {
        members.push(
            fx.photo_with(|s| s.created_at = base + Duration::seconds(i))
                .await,
        );
    }
    let scene = set_scene(&pool, &members).await;
    // 고르는 장이 무작위라 반복
    for _ in 0..20 {
        sqlx::query!(
            "UPDATE frames
             SET recent_seed = NULL, recent_cursor = NULL, all_seed = NULL, all_cursor = NULL"
        )
        .execute(&pool)
        .await
        .unwrap();
        let body = fx.photos(&since_query(base)).await;
        assert_eq!(scenes(&body), vec![scene.to_string()]);
        assert_eq!(newest_at(&body), base + Duration::seconds(5));
    }
}

#[sqlx::test]
async fn late_processing_not_skipped(pool: PgPool) {
    let fx = fx(&pool).await;
    let a_at = at("2026-03-01T10:00:00Z");
    let b_at = at("2026-03-01T10:01:00Z");
    let a = fx
        .photo_with(|s| {
            s.created_at = a_at;
            s.status = "processing";
            s.derivatives = json!({});
        })
        .await;
    let b = fx.photo_with(|s| s.created_at = b_at).await;

    // since 없는 첫 요청도 처리 중 사진 직전
    let first = fx.photos("").await;
    let first_at: DateTime<Utc> = first["newest_at"].as_str().unwrap().parse().unwrap();
    assert_eq!(first_at, a_at - Duration::microseconds(1));

    let since = at("2026-03-01T09:59:00Z");
    let body = fx
        .photos(&format!(
            "?since={}",
            since.to_rfc3339_opts(SecondsFormat::AutoSi, true)
        ))
        .await;
    assert_eq!(
        body["newest_at"]
            .as_str()
            .unwrap()
            .parse::<DateTime<Utc>>()
            .unwrap(),
        since
    );
    assert_eq!(ids(&body), vec![b.to_string()]);

    sqlx::query!(
        "UPDATE assets SET status = 'ready', derivatives = $2 WHERE id = $1",
        a,
        json!({ "preview": { "formats": ["webp"] } })
    )
    .execute(&pool)
    .await
    .unwrap();
    let body = fx
        .photos(&format!(
            "?since={}",
            since.to_rfc3339_opts(SecondsFormat::AutoSi, true)
        ))
        .await;
    assert_eq!(&ids(&body)[..2], &[a.to_string(), b.to_string()]);
    let newest: DateTime<Utc> = body["newest_at"].as_str().unwrap().parse().unwrap();
    assert_eq!(newest, b_at);
}

/// 오늘과 일이 같은 과거 날짜 중 `after` 년보다 먼 첫 년 단위 날(2월 29일 대비).
fn memory_day(today: NaiveDate, after: i32) -> (NaiveDate, i32) {
    (after + 1..=16)
        .find_map(|y| {
            NaiveDate::from_ymd_opt(today.year() - y, today.month(), today.day()).map(|d| (d, y))
        })
        .unwrap()
}

/// 오늘과 일이 같은 11개월 이내 가장 가까운 날(29~31일 대비).
fn month_day(today: NaiveDate) -> (NaiveDate, i32) {
    (1..=11)
        .find_map(|m| {
            let total = today.year() * 12 + today.month0() as i32 - m;
            NaiveDate::from_ymd_opt(
                total.div_euclid(12),
                total.rem_euclid(12) as u32 + 1,
                today.day(),
            )
            .map(|d| (d, m))
        })
        .unwrap()
}

fn morning(day: NaiveDate) -> DateTime<Utc> {
    day.and_hms_opt(8, 0, 0).unwrap().and_utc()
}

async fn db_today(pool: &PgPool) -> NaiveDate {
    sqlx::query_scalar!(r#"SELECT (now() AT TIME ZONE 'UTC')::date AS "d!""#)
        .fetch_one(pool)
        .await
        .unwrap()
}

/// 시나리오는 시드와 요청 뒤 오늘이 그대로면 단정까지 마치고 `true`.
/// 자정을 넘겨 오늘이 바뀌었으면 시드를 지우고 새 오늘로 처음부터 다시.
async fn on_stable_day<'a, F, Fut>(fx: &'a Fx, scenario: F)
where
    F: Fn(&'a Fx, NaiveDate) -> Fut,
    Fut: std::future::Future<Output = bool>,
{
    let pool = &fx.app.state.pool;
    for _ in 0..3 {
        if scenario(fx, db_today(pool).await).await {
            return;
        }
        sqlx::query!("DELETE FROM stories")
            .execute(pool)
            .await
            .unwrap();
        sqlx::query!("DELETE FROM assets")
            .execute(pool)
            .await
            .unwrap();
    }
    panic!("날짜가 계속 바뀜");
}

/// 요청 뒤에도 오늘이 같은지.
async fn same_day(fx: &Fx, today: NaiveDate) -> bool {
    db_today(&fx.app.state.pool).await == today
}

fn memory_of(body: &Value, id: Uuid) -> Value {
    body["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|i| i["id"] == id.to_string())
        .unwrap()["memory"]
        .clone()
}

#[sqlx::test]
async fn memory_photos(pool: PgPool) {
    let fx = fx(&pool).await;
    on_stable_day(&fx, |fx, today| async move {
        // 더 가까운 해에는 이야기만 있고 사진은 그 다음 해에 있음. 이야기는 후보가 아님.
        let (story_day, nearer) = memory_day(today, 0);
        let (day, years) = memory_day(today, nearer);
        let m1 = fx.photo_with(|s| s.taken_at = morning(day)).await;
        let m2 = fx
            .photo_with(|s| s.taken_at = morning(day) + Duration::hours(1))
            .await;
        sqlx::query!(
            "INSERT INTO stories (id, author_id, entry_date, body) VALUES ($1, $2, $3, 's')",
            Uuid::now_v7(),
            fx.user(),
            story_day
        )
        .execute(&fx.app.state.pool)
        .await
        .unwrap();
        for i in 0..3 {
            fx.photo_with(|s| s.taken_at = Utc::now() - Duration::days(100 + i))
                .await;
        }

        let body = fx.photos("?memory=true&limit=10").await;
        let plain = fx.photos("?limit=10").await;
        if !same_day(fx, today).await {
            return false;
        }
        let items = body["items"].as_array().unwrap();
        assert_eq!(items[0]["id"], m1.to_string());
        assert_eq!(items[1]["id"], m2.to_string());
        for i in &items[..2] {
            assert_eq!(i["memory"], json!({ "kind": "years", "n": years }));
        }
        assert!(items[2..].iter().all(|i| i["memory"].is_null()));
        assert!(
            plain["items"]
                .as_array()
                .unwrap()
                .iter()
                .all(|i| i["memory"].is_null())
        );
        true
    })
    .await;
}

#[sqlx::test]
async fn memory_nearest_year(pool: PgPool) {
    let fx = fx(&pool).await;
    on_stable_day(&fx, |fx, today| async move {
        let (near, ny) = memory_day(today, 0);
        let (far, _) = memory_day(today, ny);
        let p = fx.photo_with(|s| s.taken_at = morning(near)).await;
        fx.photo_with(|s| s.taken_at = morning(far)).await;
        let body = fx.photos("?memory=true").await;
        if !same_day(fx, today).await {
            return false;
        }
        assert_eq!(ids(&body)[0], p.to_string());
        assert_eq!(memory_of(&body, p), json!({ "kind": "years", "n": ny }));
        // 2월 29일이 아니면 가장 가까운 해는 1년 전
        if NaiveDate::from_ymd_opt(today.year() - 1, today.month(), today.day()).is_some() {
            assert_eq!(ny, 1);
        }
        true
    })
    .await;
}

#[sqlx::test]
async fn memory_months_when_no_year_match(pool: PgPool) {
    let fx = fx(&pool).await;
    on_stable_day(&fx, |fx, today| async move {
        let (day, m) = month_day(today);
        let p = fx.photo_with(|s| s.taken_at = morning(day)).await;
        fx.photo().await;
        let body = fx.photos("?memory=true").await;
        if !same_day(fx, today).await {
            return false;
        }
        assert_eq!(ids(&body)[0], p.to_string());
        assert_eq!(memory_of(&body, p), json!({ "kind": "months", "n": m }));
        true
    })
    .await;
}

#[sqlx::test]
async fn memory_year_beats_nearer_month(pool: PgPool) {
    let fx = fx(&pool).await;
    on_stable_day(&fx, |fx, today| async move {
        let (month_date, _) = month_day(today);
        let (year_date, y) = memory_day(today, 0);
        fx.photo_with(|s| s.taken_at = morning(month_date)).await;
        let p = fx.photo_with(|s| s.taken_at = morning(year_date)).await;
        let body = fx.photos("?memory=true").await;
        if !same_day(fx, today).await {
            return false;
        }
        assert_eq!(ids(&body)[0], p.to_string());
        assert_eq!(memory_of(&body, p), json!({ "kind": "years", "n": y }));
        true
    })
    .await;
}

#[sqlx::test]
async fn memory_ignores_ineligible_photos(pool: PgPool) {
    let fx = fx(&pool).await;
    on_stable_day(&fx, |fx, today| async move {
        // 가까운 해는 휴지통과 처리 중 사진뿐이라 후보가 아니고, 먼 해의 보이는 사진이 뽑힘.
        let (near, ny) = memory_day(today, 0);
        let (far, fy) = memory_day(today, ny);
        fx.photo_with(|s| {
            s.taken_at = morning(near);
            s.deleted_at = Some(Utc::now());
        })
        .await;
        fx.photo_with(|s| {
            s.taken_at = morning(near);
            s.status = "processing";
            s.derivatives = json!({});
        })
        .await;
        let visible = fx.photo_with(|s| s.taken_at = morning(far)).await;
        let body = fx.photos("?memory=true").await;
        if !same_day(fx, today).await {
            return false;
        }
        assert_eq!(ids(&body)[0], visible.to_string());
        assert_eq!(
            memory_of(&body, visible),
            json!({ "kind": "years", "n": fy })
        );
        assert_eq!(
            body["items"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|i| !i["memory"].is_null())
                .count(),
            1
        );
        true
    })
    .await;
}

#[sqlx::test]
async fn recent_photos_are_preferred_share(pool: PgPool) {
    let fx = fx(&pool).await;
    let recent = fx.photo().await;
    for _ in 0..20 {
        fx.photo_with(|s| s.taken_at = at("2020-01-02T00:00:00Z"))
            .await;
    }
    // 6장 중 3분의 1(2장)이 최근 몫인데 최근은 1장뿐이라 그 1장은 반드시 포함
    let body = fx.photos("?limit=6").await;
    assert_eq!(ids(&body).len(), 6);
    assert!(id_set(&body).contains(&recent.to_string()));
}

#[sqlx::test]
async fn no_duplicates_and_limit(pool: PgPool) {
    let fx = fx(&pool).await;
    let base = at("2026-03-01T10:00:00Z");
    for i in 0..60 {
        fx.photo_with(|s| s.created_at = base + Duration::seconds(i))
            .await;
    }
    let (day, _) = memory_day(db_today(&pool).await, 0);
    for _ in 0..3 {
        fx.photo_with(|s| s.taken_at = day.and_hms_opt(9, 0, 0).unwrap().and_utc())
            .await;
    }
    for q in [
        "",
        "?limit=30&memory=true",
        "?limit=50&memory=true&since=2026-03-01T10:00:20Z",
    ] {
        let body = fx.photos(q).await;
        let got = ids(&body);
        assert_eq!(
            got.len(),
            if q.contains("limit=50") { 50 } else { 30 },
            "{q}"
        );
        assert_eq!(got.iter().collect::<HashSet<_>>().len(), got.len(), "{q}");
        unique_scenes(&body);
    }
    let one = fx.photos("?limit=1").await;
    assert_eq!(ids(&one).len(), 1);
}

#[sqlx::test]
async fn few_photos_all_returned(pool: PgPool) {
    let fx = fx(&pool).await;
    let mut all = vec![];
    for _ in 0..5 {
        all.push(fx.photo().await);
    }
    let body = fx.photos("?memory=true").await;
    assert_eq!(ids(&body).len(), 5);
    assert_eq!(id_set(&body), strs(&all));
}

#[sqlx::test]
async fn one_photo_per_scene_in_a_bundle(pool: PgPool) {
    let fx = fx(&pool).await;
    let (a, a_members) = fx.scene_of(5, Utc::now()).await;
    let (b, b_members) = fx.scene_of(3, at("2020-01-02T09:00:00Z")).await;
    let l1 = fx.photo().await;
    let l2 = fx
        .photo_with(|s| s.taken_at = at("2021-05-05T09:00:00Z"))
        .await;
    let body = fx.photos("?limit=30").await;
    assert_eq!(ids(&body).len(), 4);
    assert_eq!(unique_scenes(&body), strs(&[a, b, l1, l2]));
    for item in body["items"].as_array().unwrap() {
        let id: Uuid = item["id"].as_str().unwrap().parse().unwrap();
        let scene = item["scene"].as_str().unwrap();
        let members = if scene == a.to_string() {
            &a_members
        } else if scene == b.to_string() {
            &b_members
        } else {
            &vec![id]
        };
        assert!(members.contains(&id), "{id} 는 장면 {scene} 소속 아님");
    }
}

#[sqlx::test]
async fn photos_without_scene_stand_alone(pool: PgPool) {
    let fx = fx(&pool).await;
    let mut all = vec![];
    for _ in 0..6 {
        all.push(fx.photo().await);
    }
    let body = fx.photos("").await;
    assert_eq!(id_set(&body), strs(&all));
    for item in body["items"].as_array().unwrap() {
        assert_eq!(item["scene"], item["id"]);
    }
}

#[sqlx::test]
async fn scene_survives_hidden_representative(pool: PgPool) {
    let fx = fx(&pool).await;
    let (scene, members) = fx.scene_of(3, Utc::now()).await;
    sqlx::query!("UPDATE assets SET deleted_at = now() WHERE id = $1", scene)
        .execute(&pool)
        .await
        .unwrap();
    let body = fx.photos("").await;
    let got = ids(&body);
    assert_eq!(got.len(), 1);
    assert_ne!(got[0], scene.to_string());
    assert!(strs(&members).contains(&got[0]));
    assert_eq!(body["items"][0]["scene"], scene.to_string());

    // 대표는 다른 아기만 태그, 나머지는 대상 아기 태그
    let (target, other) = (fx.baby("a").await, fx.baby("b").await);
    let (scene, members) = fx.scene_of(3, at("2020-01-02T09:00:00Z")).await;
    fx.tag(scene, other).await;
    for m in members.iter().filter(|m| **m != scene) {
        fx.tag(*m, target).await;
    }
    fx.scope("babies", &[target], None).await;
    let body = fx.photos("").await;
    let got = ids(&body);
    assert_eq!(got.len(), 1);
    assert_ne!(got[0], scene.to_string());
    assert!(strs(&members).contains(&got[0]));
    assert_eq!(body["items"][0]["scene"], scene.to_string());
}

#[sqlx::test]
async fn few_scenes_no_duplicates(pool: PgPool) {
    let fx = fx(&pool).await;
    let (scene, members) = fx.scene_of(4, Utc::now()).await;
    for _ in 0..5 {
        let body = fx.photos("?memory=true").await;
        let got = ids(&body);
        assert_eq!(got.len(), 1);
        assert!(strs(&members).contains(&got[0]));
        assert_eq!(body["items"][0]["scene"], scene.to_string());
    }
}

#[sqlx::test]
async fn full_lap_before_repeat(pool: PgPool) {
    let fx = fx(&pool).await;
    let mut all = vec![];
    for i in 0..25 {
        let day = at("2020-01-01T09:00:00Z") + Duration::days(i);
        all.push(fx.scene_of(i as usize % 3 + 1, day).await.0);
    }
    let mut got = vec![];
    for _ in 0..3 {
        let body = fx.photos("?limit=10").await;
        assert_eq!(ids(&body).len(), 10);
        got.push(unique_scenes(&body));
    }
    // 세 번째 응답은 앞 바퀴의 남은 5개와 새 바퀴 5개
    assert!(got[0].is_disjoint(&got[1]));
    let seen: HashSet<String> = got[0].union(&got[1]).cloned().collect();
    let rest: HashSet<String> = strs(&all).difference(&seen).cloned().collect();
    assert_eq!(rest.len(), 5);
    assert!(rest.is_subset(&got[2]));
}

#[sqlx::test]
async fn new_lap_uses_new_order(pool: PgPool) {
    let fx = fx(&pool).await;
    let mut all = vec![];
    for i in 0..12 {
        let day = at("2020-01-01T09:00:00Z") + Duration::days(i);
        all.push(fx.scene_of(2, day).await.0);
    }
    let first = fx.photos("?limit=12").await;
    let first_seed = fx.laps().await.all_seed;
    let second = fx.photos("?limit=12").await;
    let second_seed = fx.laps().await.all_seed;
    assert_eq!(unique_scenes(&first), strs(&all));
    assert_eq!(unique_scenes(&second), strs(&all));
    assert!(first_seed.is_some());
    assert_ne!(first_seed, second_seed);
}

#[sqlx::test]
async fn recent_share_is_a_third(pool: PgPool) {
    let fx = fx(&pool).await;
    for _ in 0..40 {
        fx.photo().await;
    }
    for i in 0..40 {
        fx.photo_with(|s| s.taken_at = at("2020-01-01T09:00:00Z") + Duration::days(i))
            .await;
    }
    let recent_from = db_today(&pool).await - Duration::days(60);
    let body = fx.photos("?limit=30").await;
    assert_eq!(ids(&body).len(), 30);
    unique_scenes(&body);
    let recent = body["items"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|i| {
            i["local_date"]
                .as_str()
                .unwrap()
                .parse::<NaiveDate>()
                .unwrap()
                >= recent_from
        })
        .count();
    assert!(recent >= 10, "최근 {recent}");
    let laps = fx.laps().await;
    assert!(laps.recent_seed.is_some() && laps.recent_cursor.is_some());
    assert!(laps.all_seed.is_some() && laps.all_cursor.is_some());
}

#[sqlx::test]
async fn new_photos_one_per_scene(pool: PgPool) {
    let fx = fx(&pool).await;
    let base = at("2026-03-01T10:00:00Z");
    let mut made = vec![];
    for i in 1..=8 {
        made.push(
            fx.photo_with(|s| s.created_at = base + Duration::seconds(i))
                .await,
        );
    }
    // 3번째와 6번째만 혼자
    let (lone1, lone2) = (made[2], made[5]);
    let members: Vec<Uuid> = made
        .iter()
        .copied()
        .filter(|m| *m != lone1 && *m != lone2)
        .collect();
    let scene = set_scene(&pool, &members).await;
    let body = fx
        .photos(&format!(
            "?since={}",
            base.to_rfc3339_opts(SecondsFormat::AutoSi, true)
        ))
        .await;
    let got = ids(&body);
    assert_eq!(got.len(), 3);
    assert!(strs(&members).contains(&got[0]));
    assert_eq!(body["items"][0]["scene"], scene.to_string());
    assert_eq!(got[1], lone1.to_string());
    assert_eq!(got[2], lone2.to_string());
    let newest: DateTime<Utc> = body["newest_at"].as_str().unwrap().parse().unwrap();
    assert_eq!(newest, base + Duration::seconds(8));
}

#[sqlx::test]
async fn memory_one_per_scene(pool: PgPool) {
    let fx = fx(&pool).await;
    on_stable_day(&fx, |fx, today| async move {
        let (day, years) = memory_day(today, 0);
        let (scene, members) = fx.scene_of(4, morning(day)).await;
        let lone = fx
            .photo_with(|s| s.taken_at = morning(day) + Duration::hours(2))
            .await;
        for i in 0..2 {
            fx.photo_with(|s| s.taken_at = Utc::now() - Duration::days(100 + i))
                .await;
        }
        let body = fx.photos("?memory=true").await;
        if !same_day(fx, today).await {
            return false;
        }
        unique_scenes(&body);
        let memory: Vec<&Value> = body["items"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|i| !i["memory"].is_null())
            .collect();
        assert_eq!(memory.len(), 2);
        assert_eq!(memory[0]["scene"], scene.to_string());
        assert!(strs(&members).contains(memory[0]["id"].as_str().unwrap()));
        assert_eq!(memory[1]["id"], lone.to_string());
        for m in memory {
            assert_eq!(m["memory"], json!({ "kind": "years", "n": years }));
        }
        true
    })
    .await;
}

#[sqlx::test]
async fn scope_change_restarts_laps(pool: PgPool) {
    let fx = fx(&pool).await;
    let baby = fx.baby("a").await;
    fx.photo().await;
    fx.video().await;
    fx.show_videos(true).await;
    fx.photos("").await;
    let before = fx.laps().await;
    assert!(before.recent_seed.is_some() && before.recent_cursor.is_some());
    assert!(before.all_seed.is_some() && before.all_cursor.is_some());
    assert!(before.video_seed.is_some() && before.video_cursor.is_some());

    // 간격만 바꾸면 유지
    fx.settings("all", &[], None, 60).await;
    assert_eq!(fx.laps().await, before);

    fx.settings("babies", &[baby], None, 60).await;
    assert_eq!(
        fx.laps().await,
        Laps {
            recent_seed: None,
            recent_cursor: None,
            all_seed: None,
            all_cursor: None,
            video_seed: None,
            video_cursor: None,
        }
    );
}

#[sqlx::test]
async fn photo_fields_include_scene_and_blurhash(pool: PgPool) {
    let fx = fx(&pool).await;
    let with_hash = fx.photo().await;
    let without = fx.photo().await;
    sqlx::query!(
        "UPDATE assets SET blurhash = 'LEHV6nWB2yk8pyo0adR*.7kCMdnj' WHERE id = $1",
        with_hash
    )
    .execute(&pool)
    .await
    .unwrap();
    let body = fx.photos("").await;
    let item = |id: Uuid| {
        body["items"]
            .as_array()
            .unwrap()
            .iter()
            .find(|i| i["id"] == id.to_string())
            .unwrap()
            .clone()
    };
    assert_eq!(item(with_hash)["scene"], with_hash.to_string());
    assert_eq!(item(with_hash)["blurhash"], "LEHV6nWB2yk8pyo0adR*.7kCMdnj");
    assert_eq!(item(without)["scene"], without.to_string());
    assert!(item(without)["blurhash"].is_null());
}

#[sqlx::test]
async fn concurrent_lap_update_retried(pool: PgPool) {
    let fx = fx(&pool).await;
    fx.photo().await;
    let frame: Uuid = fx.frame_id.parse().unwrap();
    // 다른 트랜잭션이 액자 행을 먼저 고쳐 둔 상태
    let mut other = pool.begin().await.unwrap();
    sqlx::query!("UPDATE frames SET all_cursor = 'x' WHERE id = $1", frame)
        .execute(&mut *other)
        .await
        .unwrap();
    let release = async {
        // 묶음 조회가 행 잠금을 기다리면 커밋. 조회 쪽 저장은 직렬화 실패
        for _ in 0..500 {
            let waiting = sqlx::query_scalar!(
                r#"SELECT EXISTS (
                       SELECT 1 FROM pg_stat_activity
                       WHERE datname = current_database() AND wait_event_type = 'Lock'
                   ) AS "w!""#
            )
            .fetch_one(&pool)
            .await
            .unwrap();
            if waiting {
                other.commit().await.unwrap();
                return;
            }
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        }
        panic!("묶음 조회가 잠금을 기다리지 않음");
    };
    let (body, ()) = tokio::join!(fx.photos(""), release);
    assert_eq!(ids(&body).len(), 1);
    // 다시 시도한 쪽 저장
    let laps = fx.laps().await;
    assert!(laps.all_seed.is_some());
    assert_ne!(laps.all_cursor.as_deref(), Some("x"));
}

#[sqlx::test]
async fn invalid_query_rejected(pool: PgPool) {
    let fx = fx(&pool).await;
    for q in [
        "?limit=0",
        "?limit=51",
        "?limit=x",
        "?since=yesterday",
        "?memory=maybe",
    ] {
        let res = fx.device.get(&format!("/api/frame/photos{q}")).await;
        assert_error(&res, StatusCode::BAD_REQUEST, "request.invalidQuery");
    }
}

#[sqlx::test]
async fn photo_fields(pool: PgPool) {
    let fx = fx(&pool).await;
    let a = fx.baby("민준").await;
    let p = fx
        .photo_with(|s| s.taken_at = at("2026-03-01T23:30:00Z"))
        .await;
    fx.tag(p, a).await;
    sqlx::query!(
        "UPDATE assets SET width = 800, height = 600, dominant_color = '#112233',
                caption = '첫 나들이' WHERE id = $1",
        p
    )
    .execute(&pool)
    .await
    .unwrap();
    let body = fx.photos("").await;
    let item = &body["items"][0];
    assert_eq!(item["local_date"], "2026-03-01");
    assert_eq!(item["width"], 800);
    assert_eq!(item["height"], 600);
    assert_eq!(item["dominant_color"], "#112233");
    assert_eq!(item["caption"], "첫 나들이");
    assert_eq!(
        item["babies"],
        json!([{ "name": "민준", "birth_date": "2024-03-01" }])
    );
}

#[sqlx::test]
async fn no_private_fields(pool: PgPool) {
    let fx = fx(&pool).await;
    let baby = fx.baby("민준").await;
    let p = fx.photo().await;
    fx.tag(p, baby).await;
    let res = fx.device.get("/api/frame/photos").await;
    res.assert_status_ok();
    let body: Value = res.json();
    let keys = |v: &Value| -> Vec<String> {
        let mut k: Vec<String> = v.as_object().unwrap().keys().cloned().collect();
        k.sort();
        k
    };
    assert_eq!(keys(&body), ["items", "newest_at"]);
    let items = body["items"].as_array().unwrap();
    assert_eq!(items.len(), 1);
    assert_eq!(
        keys(&items[0]),
        [
            "babies",
            "blurhash",
            "caption",
            "clip",
            "dominant_color",
            "fresh",
            "height",
            "id",
            "local_date",
            "memory",
            "scene",
            "width"
        ]
    );
    assert_eq!(keys(&items[0]["babies"][0]), ["birth_date", "name"]);
}

#[sqlx::test]
async fn pending_frame_rejected(pool: PgPool) {
    let fx = fx(&pool).await;
    let p = fx.photo().await;
    let pending = TestServer::builder()
        .save_cookies()
        .build(build_router(fx.app.state.clone()))
        .unwrap();
    pending
        .post("/api/frame/pairing")
        .await
        .assert_status(StatusCode::CREATED);
    for url in [
        "/api/frame/photos".to_string(),
        format!("/api/frame/photos/{p}/image"),
    ] {
        assert_error(
            &pending.get(&url).await,
            StatusCode::UNAUTHORIZED,
            "frame.notConnected",
        );
    }
    // 사용자 세션은 액자 자격이 아님
    assert_error(
        &fx.app.server.get("/api/frame/photos").await,
        StatusCode::UNAUTHORIZED,
        "frame.notConnected",
    );
    // 액자 쿠키는 사용자 API 자격이 아님
    for url in [
        "/api/assets".to_string(),
        format!("/api/assets/{p}/original"),
    ] {
        fx.device
            .get(&url)
            .await
            .assert_status(StatusCode::UNAUTHORIZED);
    }
}

fn fixture(name: &str) -> Vec<u8> {
    std::fs::read(
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures")
            .join(name),
    )
    .unwrap()
}

async fn ingest_processed(app: &MediaApp) -> Uuid {
    ingest(app, &fixture("plain.png"), "a.png").await
}

async fn ingest(app: &MediaApp, bytes: &[u8], name: &str) -> Uuid {
    let upload = upload_bytes(app, bytes, name).await;
    let res = app
        .server
        .post(&format!("/api/uploads/{upload}/finalize"))
        .add_header(XRW, XRW_VALUE)
        .json(&json!({}))
        .await;
    res.assert_status(StatusCode::CREATED);
    let id = res.json::<Value>()["id"].as_str().unwrap().parse().unwrap();
    while worker::run_next(&app.state).await.unwrap() {}
    id
}

#[sqlx::test]
async fn image_served(pool: PgPool) {
    let fx = fx(&pool).await;
    let id = ingest_processed(&fx.app).await;
    let res = fx.image(id).await;
    res.assert_status_ok();
    assert_eq!(res.header(header::CONTENT_TYPE), "image/webp");
    assert_eq!(res.header(header::CACHE_CONTROL), "private, max-age=86400");
    assert_eq!(&res.as_bytes()[..4], b"RIFF");

    assert!(id_set(&fx.photos("").await).contains(&id.to_string()));

    // 휴지통과 범위 밖은 404
    let other = fx.baby("x").await;
    fx.scope("babies", &[other], None).await;
    assert_error(&fx.image(id).await, StatusCode::NOT_FOUND, "asset.notFound");
    fx.scope("all", &[], None).await;
    fx.image(id).await.assert_status_ok();
    sqlx::query!("UPDATE assets SET deleted_at = now() WHERE id = $1", id)
        .execute(&pool)
        .await
        .unwrap();
    assert_error(&fx.image(id).await, StatusCode::NOT_FOUND, "asset.notFound");
    assert_error(
        &fx.image(Uuid::now_v7()).await,
        StatusCode::NOT_FOUND,
        "asset.notFound",
    );
}

#[sqlx::test]
async fn excluded_photo_is_hidden_everywhere(pool: PgPool) {
    let fx = fx(&pool).await;
    on_stable_day(&fx, |fx, today| async move {
        let pool = &fx.app.state.pool;
        let since = at("2026-03-01T10:00:00Z");
        let (day, _) = memory_day(today, 0);
        let mut shown = vec![];
        let mut hidden = vec![];
        for (taken_at, created_at) in [
            (Utc::now(), since + Duration::seconds(1)),
            (morning(day), since - Duration::days(1)),
            (Utc::now(), since - Duration::days(1)),
        ] {
            for group in [&mut shown, &mut hidden] {
                group.push(
                    fx.photo_with(|s| {
                        s.taken_at = taken_at;
                        s.created_at = created_at;
                    })
                    .await,
                );
            }
        }
        exclude(pool, &hidden).await;

        let q = format!(
            "?memory=true&since={}&limit=50",
            since.to_rfc3339_opts(SecondsFormat::AutoSi, true)
        );
        let without = fx.photos(&q).await;
        sqlx::query!("UPDATE assets SET frame_excluded_at = NULL")
            .execute(pool)
            .await
            .unwrap();
        let restored = fx.photos(&q).await;
        if !same_day(fx, today).await {
            return false;
        }
        // 새 사진, 추억, 바퀴 순.
        let expected: Vec<String> = shown.iter().map(|u| u.to_string()).collect();
        assert_eq!(ids(&without), expected);
        assert!(!memory_of(&without, shown[1]).is_null());
        assert_eq!(id_set(&restored), strs(&[shown, hidden].concat()));
        true
    })
    .await;
}

#[sqlx::test]
async fn excluded_image_is_not_found(pool: PgPool) {
    let fx = fx(&pool).await;
    let id = ingest_processed(&fx.app).await;
    fx.image(id).await.assert_status_ok();
    exclude(&pool, &[id]).await;
    assert_error(&fx.image(id).await, StatusCode::NOT_FOUND, "asset.notFound");
}

#[sqlx::test]
async fn excluding_representative_keeps_scene(pool: PgPool) {
    let fx = fx(&pool).await;
    let (scene, members) = fx.scene_of(3, Utc::now()).await;
    exclude(&pool, &[scene]).await;
    // 장면 안 선택이 무작위라 우연한 통과가 없을 만큼 반복.
    for _ in 0..30 {
        let body = fx.photos("").await;
        let got = ids(&body);
        assert_eq!(got.len(), 1);
        assert_ne!(got[0], scene.to_string());
        assert!(strs(&members).contains(&got[0]));
        assert_eq!(scenes(&body), vec![scene.to_string()]);
    }

    exclude(&pool, &members).await;
    assert!(ids(&fx.photos("").await).is_empty());

    // 전부 제외한 장면은 바퀴 자리도 차지하지 않음.
    let other = fx.photo().await;
    for _ in 0..4 {
        assert_eq!(ids(&fx.photos("?limit=1").await), vec![other.to_string()]);
    }
}

#[sqlx::test]
async fn excluded_processing_photo_does_not_block_new(pool: PgPool) {
    let fx = fx(&pool).await;
    let since = at("2026-03-01T09:59:00Z");
    let ready_at = at("2026-03-01T10:01:00Z");
    let processing = fx
        .photo_with(|s| {
            s.created_at = at("2026-03-01T10:00:00Z");
            s.status = "processing";
            s.derivatives = json!({});
        })
        .await;
    fx.photo_with(|s| s.created_at = ready_at).await;

    let q = format!(
        "?since={}",
        since.to_rfc3339_opts(SecondsFormat::AutoSi, true)
    );
    let newest = |body: Value| -> DateTime<Utc> { at(body["newest_at"].as_str().unwrap()) };
    assert_eq!(newest(fx.photos(&q).await), since);
    exclude(&pool, &[processing]).await;
    assert_eq!(newest(fx.photos(&q).await), ready_at);
}

/// 영상 항목의 (순서, ID).
fn videos(body: &Value) -> Vec<(usize, String)> {
    body["items"]
        .as_array()
        .unwrap()
        .iter()
        .enumerate()
        .filter(|(_, i)| !i["clip"].is_null())
        .map(|(at, i)| (at, i["id"].as_str().unwrap().to_string()))
        .collect()
}

#[sqlx::test]
async fn videos_only_when_turned_on(pool: PgPool) {
    let fx = fx(&pool).await;
    let photo = fx.photo().await;
    let video = fx.video().await;
    let unprepared = fx.photo_with(|s| s.kind = "video").await;

    assert_eq!(id_set(&fx.photos("").await), strs(&[photo]));
    assert_error(
        &fx.image(video).await,
        StatusCode::NOT_FOUND,
        "asset.notFound",
    );
    fx.show_videos(true).await;
    let body = fx.photos("").await;
    assert_eq!(id_set(&body), strs(&[photo, video]));
    assert!(!id_set(&body).contains(&unprepared.to_string()));
    for item in body["items"].as_array().unwrap() {
        let is_video = item["id"] == json!(video);
        assert_eq!(item["clip"], if is_video { json!(1) } else { json!(null) });
    }
    fx.show_videos(false).await;
    assert_eq!(id_set(&fx.photos("").await), strs(&[photo]));
}

#[sqlx::test]
async fn one_video_per_ten_items_spread_out(pool: PgPool) {
    let fx = fx(&pool).await;
    for _ in 0..40 {
        fx.photo().await;
    }
    let mut all = vec![];
    for _ in 0..7 {
        all.push(fx.video().await);
    }
    fx.show_videos(true).await;

    // 한 바퀴를 다 돌기 전에는 같은 영상이 다시 안 나옴.
    let mut seen = vec![];
    for _ in 0..2 {
        let body = fx.photos("?limit=30").await;
        assert_eq!(ids(&body).len(), 30);
        let found = videos(&body);
        assert_eq!(found.len(), 3);
        for pair in found.windows(2) {
            assert!(pair[1].0 - pair[0].0 >= 5, "{found:?}");
        }
        assert!(found[0].0 >= 5 && found[2].0 <= 25, "{found:?}");
        seen.extend(found.into_iter().map(|(_, id)| id));
    }
    let body = fx.photos("?limit=10").await;
    assert_eq!(videos(&body).len(), 1);
    seen.push(videos(&body)[0].1.clone());
    assert_eq!(seen.len(), 7);
    assert_eq!(seen.into_iter().collect::<HashSet<_>>(), strs(&all));
}

#[sqlx::test]
async fn videos_do_not_change_photo_lap(pool: PgPool) {
    let fx = fx(&pool).await;
    let mut photos = vec![];
    for _ in 0..54 {
        photos.push(fx.photo().await);
    }
    for _ in 0..3 {
        fx.video().await;
    }
    fx.show_videos(true).await;
    let mut seen: Vec<String> = vec![];
    for _ in 0..2 {
        let body = fx.photos("?limit=30").await;
        let skip: HashSet<String> = videos(&body).into_iter().map(|(_, id)| id).collect();
        seen.extend(ids(&body).into_iter().filter(|id| !skip.contains(id)));
    }
    assert_eq!(seen.len(), 54);
}

#[sqlx::test]
async fn only_videos_still_play(pool: PgPool) {
    let fx = fx(&pool).await;
    let mut all = vec![];
    for _ in 0..5 {
        all.push(fx.video().await);
    }
    fx.show_videos(true).await;
    let mut seen = id_set(&fx.photos("").await);
    assert_eq!(seen.len(), 3);
    seen.extend(id_set(&fx.photos("").await));
    assert_eq!(seen, strs(&all));
}

#[sqlx::test]
async fn new_videos_come_first_once(pool: PgPool) {
    let fx = fx(&pool).await;
    for _ in 0..40 {
        fx.photo().await;
    }
    let mut old = vec![];
    for _ in 0..20 {
        old.push(
            fx.video_with(1, |s| s.created_at = Utc::now() - Duration::days(1))
                .await,
        );
    }
    fx.show_videos(true).await;
    let mut fresh = vec![];
    for _ in 0..4 {
        fresh.push(fx.video().await);
    }
    // 올린 순서대로. 개수 제한에 걸린 영상은 다음 묶음에서.
    let body = fx.photos("").await;
    let first = videos(&body);
    let first: Vec<String> = first.into_iter().map(|(_, id)| id).collect();
    let expected: Vec<String> = fresh.iter().map(|id| id.to_string()).collect();
    assert_eq!(first, expected[..3]);
    assert_eq!(fresh_ids(&body), first);
    let body = fx.photos("").await;
    let second = videos(&body);
    assert_eq!(second.len(), 3);
    assert_eq!(second[0], (0, expected[3].clone()));
    assert_eq!(fresh_ids(&body), expected[3..]);

    // 껐다 켜면 그 전 영상은 새 영상 아님.
    let since = |pool: PgPool| async move {
        sqlx::query_scalar!(r#"SELECT video_since AS "at!" FROM frames"#)
            .fetch_one(&pool)
            .await
            .unwrap()
    };
    let before = since(pool.clone()).await;
    fx.show_videos(true).await;
    assert_eq!(since(pool.clone()).await, before);
    fx.show_videos(false).await;
    fx.show_videos(true).await;
    assert!(since(pool.clone()).await > before);
}

#[sqlx::test]
async fn memory_day_includes_its_videos(pool: PgPool) {
    let fx = fx(&pool).await;
    fx.show_videos(true).await;
    on_stable_day(&fx, |fx, today| async move {
        let (day, _) = memory_day(today, 0);
        let photo = fx.photo_with(|s| s.taken_at = morning(day)).await;
        let video = fx
            .video_with(1, |s| {
                s.taken_at = morning(day);
                s.created_at = morning(day);
            })
            .await;
        let body = fx.photos("?memory=true").await;
        if !same_day(fx, today).await {
            return false;
        }
        assert_eq!(id_set(&body), strs(&[photo, video]));
        assert_eq!(ids(&body).len(), 2);
        assert!(!memory_of(&body, photo).is_null());
        assert_eq!(memory_of(&body, video), memory_of(&body, photo));
        assert!(fresh_ids(&body).is_empty());
        true
    })
    .await;
}

#[sqlx::test]
async fn videos_follow_scope_and_exclusion(pool: PgPool) {
    let fx = fx(&pool).await;
    let photo = fx.photo().await;
    let inside = fx.video().await;
    let outside = fx.video().await;
    let excluded = fx.video().await;
    let trashed = fx.video_with(1, |s| s.deleted_at = Some(Utc::now())).await;
    let album = fx.album(&[photo, inside, excluded, trashed]).await;
    exclude(&pool, &[excluded]).await;
    fx.save("album", &[], Some(album), 30, true).await;
    assert_eq!(id_set(&fx.photos("").await), strs(&[photo, inside]));
    for hidden in [outside, excluded, trashed] {
        assert_error(
            &fx.clip(hidden, "1").await,
            StatusCode::NOT_FOUND,
            "asset.notFound",
        );
    }
}

/// 65초 영상은 세 조각. 번호 하나가 무작위로 나오고 모두 재생 가능.
#[sqlx::test]
async fn clip_served(pool: PgPool) {
    let fx = fx(&pool).await;
    fx.show_videos(true).await;
    let dir = tempfile::TempDir::new().unwrap();
    let src = dir.path().join("long.mp4");
    let status = std::process::Command::new("ffmpeg")
        .args(["-v", "error", "-f", "lavfi", "-i"])
        .arg("testsrc=size=64x48:rate=10:duration=65")
        .args(["-c:v", "libx264", "-preset", "ultrafast"])
        .args(["-pix_fmt", "yuv420p"])
        .arg(&src)
        .status()
        .unwrap();
    assert!(status.success());
    let id = ingest(&fx.app, &std::fs::read(&src).unwrap(), "long.mp4").await;

    for n in ["1", "2", "3"] {
        let res = fx.clip(id, n).await;
        res.assert_status_ok();
        assert_eq!(res.header(header::CONTENT_TYPE), "video/mp4");
        assert_eq!(res.header(header::CACHE_CONTROL), "private, max-age=86400");
        assert_eq!(&res.as_bytes()[4..8], b"ftyp");
    }
    for n in ["0", "4", "-1"] {
        assert_error(
            &fx.clip(id, n).await,
            StatusCode::NOT_FOUND,
            "asset.notFound",
        );
    }
    let part = fx
        .device
        .get(&format!("/api/frame/photos/{id}/clips/1"))
        .add_header(header::RANGE, "bytes=0-9")
        .await;
    part.assert_status(StatusCode::PARTIAL_CONTENT);
    fx.image(id).await.assert_status_ok();

    let mut seen = HashSet::new();
    for _ in 0..60 {
        let body = fx.photos("").await;
        seen.insert(body["items"][0]["clip"].as_i64().unwrap());
    }
    assert_eq!(seen, HashSet::from([1, 2, 3]));

    // 사진에는 조각 없음. 끄면 바로 막힘.
    let photo = ingest_processed(&fx.app).await;
    assert_error(
        &fx.clip(photo, "1").await,
        StatusCode::NOT_FOUND,
        "asset.notFound",
    );
    fx.show_videos(false).await;
    assert_error(
        &fx.clip(id, "1").await,
        StatusCode::NOT_FOUND,
        "asset.notFound",
    );
}
