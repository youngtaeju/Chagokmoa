mod common;

use axum::http::StatusCode;
use chagokmoa::{
    assets,
    babies::{self, BabyInput},
    settings,
    users::Role,
};
use chrono::{DateTime, Duration, NaiveDate, TimeZone, Utc};
use common::{AssetSeed, assert_error, insert_asset, media_app, test_server};
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

async fn baby(pool: &PgPool, name: &str) -> Uuid {
    babies::queries::create(
        pool,
        BabyInput {
            name: name.to_string(),
            birth_date: "2024-01-01".parse().unwrap(),
            sex: None,
        },
    )
    .await
    .expect("baby")
    .id
}

async fn set_timezone(pool: &PgPool, tz: &str) {
    settings::queries::set(pool, "timezone", json!(tz))
        .await
        .unwrap();
}

async fn photo(pool: &PgPool, by: Uuid, taken_at: DateTime<Utc>) -> Uuid {
    let mut s = AssetSeed::photo(by);
    s.taken_at = taken_at;
    insert_asset(pool, s).await
}

async fn video(pool: &PgPool, by: Uuid, taken_at: DateTime<Utc>) -> Uuid {
    let mut s = AssetSeed::photo(by);
    s.kind = "video";
    s.mime = "video/mp4".to_string();
    s.taken_at = taken_at;
    insert_asset(pool, s).await
}

/// 장면 직접 지정. 대표는 가장 작은 ID.
async fn set_scene(pool: &PgPool, members: &[Uuid]) {
    sqlx::query!(
        "UPDATE assets SET scene_id = $1 WHERE id = ANY($2)",
        members.iter().min().unwrap(),
        members
    )
    .execute(pool)
    .await
    .unwrap();
}

/// UTC 기준 2024-05-`day` `hour`시.
fn at(day: u32, hour: u32) -> DateTime<Utc> {
    Utc.with_ymd_and_hms(2024, 5, day, hour, 0, 0).unwrap()
}

fn dates(page: &Value) -> Vec<String> {
    page["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|d| d["date"].as_str().unwrap().to_string())
        .collect()
}

fn uuids(v: &Value) -> Vec<Uuid> {
    v.as_array()
        .unwrap()
        .iter()
        .map(|i| i.as_str().unwrap().parse().unwrap())
        .collect()
}

fn preview_ids(day: &Value) -> Vec<Uuid> {
    day["preview"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| i["id"].as_str().unwrap().parse().unwrap())
        .collect()
}

#[sqlx::test]
async fn days_group_by_local_date(pool: PgPool) {
    let app = media_app(&pool, Role::Family).await;
    set_timezone(&pool, "UTC").await;
    let me = app.user.id;
    // 05-03: 사진 4 + 영상 1, 05-02: 사진 2, 05-01: 영상 1
    let mut d3 = Vec::new();
    for h in [1, 2, 3, 4] {
        d3.push(photo(&pool, me, at(3, h)).await);
    }
    d3.push(video(&pool, me, at(3, 5)).await);
    let d2a = photo(&pool, me, at(2, 8)).await;
    let d2b = photo(&pool, me, at(2, 9)).await;
    video(&pool, me, at(1, 8)).await;

    let res = app.server.get("/api/days").await;
    res.assert_status_ok();
    let page: Value = res.json();
    assert_eq!(dates(&page), ["2024-05-03", "2024-05-02", "2024-05-01"]);
    assert!(page["next_cursor"].is_null());

    let items = page["items"].as_array().unwrap();
    let counts: Vec<(i64, i64)> = items
        .iter()
        .map(|d| {
            (
                d["photo_count"].as_i64().unwrap(),
                d["video_count"].as_i64().unwrap(),
            )
        })
        .collect();
    assert_eq!(counts, [(4, 1), (2, 0), (0, 1)]);
    // taken_at 내림차순
    assert_eq!(preview_ids(&items[0]), [d3[4], d3[3], d3[2], d3[1], d3[0]]);
    assert_eq!(preview_ids(&items[1]), [d2b, d2a]);
    assert_eq!(items[0]["preview"][0]["kind"], "video");
    assert_eq!(items[0]["preview"][0]["local_date"], "2024-05-03");
    assert_eq!(uuids(&items[0]["uploader_ids"]), [me]);
    assert_eq!(items[0]["baby_ids"], json!([]));
}

#[sqlx::test]
async fn preview_caps_at_six(pool: PgPool) {
    let app = media_app(&pool, Role::Family).await;
    set_timezone(&pool, "UTC").await;
    let mut p = Vec::new();
    for h in 1..=8 {
        p.push(photo(&pool, app.user.id, at(3, h)).await);
    }

    let page: Value = app.server.get("/api/days").await.json();
    let day = day_of(&page, "2024-05-03");
    assert_eq!(preview_ids(day), [p[7], p[6], p[5], p[4], p[3], p[2]]);
    assert_eq!(day["photo_count"], 8);
}

#[sqlx::test]
async fn preview_one_per_scene(pool: PgPool) {
    let app = media_app(&pool, Role::Family).await;
    set_timezone(&pool, "UTC").await;
    let mut p = Vec::new();
    for h in 1..=6 {
        p.push(photo(&pool, app.user.id, at(3, h)).await);
    }
    let [a, b1, b2, c1, c2, d] = p[..] else {
        unreachable!()
    };
    set_scene(&pool, &[b1, b2]).await;
    set_scene(&pool, &[c1, c2]).await;

    let page: Value = app.server.get("/api/days").await.json();
    let day = day_of(&page, "2024-05-03");
    assert_eq!(preview_ids(day), [d, c2, b2, a]);
    assert_eq!(day["photo_count"], 6);
}

#[sqlx::test]
async fn preview_shrinks_when_scenes_are_few(pool: PgPool) {
    let app = media_app(&pool, Role::Family).await;
    set_timezone(&pool, "UTC").await;
    let me = app.user.id;
    let mut burst = Vec::new();
    for h in 1..=4 {
        burst.push(photo(&pool, me, at(1, h)).await);
    }
    set_scene(&pool, &burst).await;
    // 비슷한 사진 사이에 낀 영상
    let p1 = photo(&pool, me, at(2, 1)).await;
    let p2 = photo(&pool, me, at(2, 2)).await;
    let v = video(&pool, me, at(2, 3)).await;
    let p3 = photo(&pool, me, at(2, 4)).await;
    set_scene(&pool, &[p1, p2, p3]).await;

    let page: Value = app.server.get("/api/days").await.json();
    let day = day_of(&page, "2024-05-01");
    assert_eq!(preview_ids(day), [burst[3]]);
    assert_eq!(day["photo_count"], 4);
    let day = day_of(&page, "2024-05-02");
    assert_eq!(preview_ids(day), [p3, v]);
    assert_eq!(
        (&day["photo_count"], &day["video_count"]),
        (&json!(3), &json!(1))
    );
}

#[sqlx::test]
async fn preview_uses_visible_member(pool: PgPool) {
    let app = media_app(&pool, Role::Family).await;
    set_timezone(&pool, "UTC").await;
    let a = baby(&pool, "a").await;
    let first = photo(&pool, app.user.id, at(1, 1)).await;
    let second = photo(&pool, app.user.id, at(1, 2)).await;
    let latest = photo(&pool, app.user.id, at(1, 3)).await;
    set_scene(&pool, &[first, second, latest]).await;
    assets::queries::add_babies(&pool, first, &[a], app.user.id)
        .await
        .unwrap();
    sqlx::query!("UPDATE assets SET deleted_at = now() WHERE id = $1", latest)
        .execute(&pool)
        .await
        .unwrap();

    let page: Value = app.server.get("/api/days").await.json();
    assert_eq!(preview_ids(day_of(&page, "2024-05-01")), [second]);
    let page: Value = app
        .server
        .get("/api/days")
        .add_query_param("baby_id", a)
        .await
        .json();
    assert_eq!(preview_ids(day_of(&page, "2024-05-01")), [first]);
}

/// 촬영일 수정 뒤 다시 묶기 전. 같은 장면이 두 날짜에 걸친 상태.
#[sqlx::test]
async fn preview_scene_across_days(pool: PgPool) {
    let app = media_app(&pool, Role::Family).await;
    set_timezone(&pool, "UTC").await;
    let d1 = photo(&pool, app.user.id, at(1, 12)).await;
    let d2 = photo(&pool, app.user.id, at(2, 12)).await;
    set_scene(&pool, &[d1, d2]).await;

    let page: Value = app.server.get("/api/days").await.json();
    assert_eq!(preview_ids(day_of(&page, "2024-05-01")), [d1]);
    assert_eq!(preview_ids(day_of(&page, "2024-05-02")), [d2]);
}

#[sqlx::test]
async fn days_cursor_pages(pool: PgPool) {
    let app = media_app(&pool, Role::Family).await;
    set_timezone(&pool, "UTC").await;
    for d in 1..=5 {
        photo(&pool, app.user.id, at(d, 12)).await;
        photo(&pool, app.user.id, at(d, 13)).await;
    }

    let mut got = Vec::new();
    let mut cursors = Vec::new();
    let mut cursor: Option<String> = None;
    loop {
        let mut req = app.server.get("/api/days").add_query_param("limit", 2);
        if let Some(c) = &cursor {
            req = req.add_query_param("cursor", c);
        }
        let page: Value = req.await.json();
        got.extend(dates(&page));
        match page["next_cursor"].as_str() {
            Some(c) => {
                cursors.push(c.to_string());
                cursor = Some(c.to_string());
            }
            None => break,
        }
    }
    assert_eq!(
        got,
        [
            "2024-05-05",
            "2024-05-04",
            "2024-05-03",
            "2024-05-02",
            "2024-05-01"
        ]
    );
    assert_eq!(cursors, ["2024-05-04", "2024-05-02"]);
}

#[sqlx::test]
async fn days_baby_filter(pool: PgPool) {
    let app = media_app(&pool, Role::Family).await;
    set_timezone(&pool, "UTC").await;
    let (_, dad) = app.login_as("dad", Role::Guardian).await;
    let a = baby(&pool, "a").await;
    let b = baby(&pool, "b").await;
    let both = photo(&pool, app.user.id, at(2, 10)).await;
    photo(&pool, dad.id, at(2, 11)).await;
    photo(&pool, app.user.id, at(2, 12)).await;
    let only_b = photo(&pool, dad.id, at(1, 10)).await;
    // 태그 순서와 무관하게 아기 표시 순서
    assets::queries::add_babies(&pool, both, &[b, a], app.user.id)
        .await
        .unwrap();
    assets::queries::add_babies(&pool, only_b, &[b], app.user.id)
        .await
        .unwrap();

    let all: Value = app.server.get("/api/days").await.json();
    assert_eq!(dates(&all), ["2024-05-02", "2024-05-01"]);
    assert_eq!(uuids(&all["items"][0]["baby_ids"]), [a, b]);
    let mut uploaders = uuids(&all["items"][0]["uploader_ids"]);
    uploaders.sort();
    let mut expected = vec![app.user.id, dad.id];
    expected.sort();
    assert_eq!(uploaders, expected);
    assert_eq!(all["items"][0]["photo_count"], 3);

    let filtered: Value = app
        .server
        .get("/api/days")
        .add_query_param("baby_id", a)
        .await
        .json();
    assert_eq!(dates(&filtered), ["2024-05-02"]);
    let day = &filtered["items"][0];
    assert_eq!(day["photo_count"], 1);
    assert_eq!(preview_ids(day), [both]);
    assert_eq!(uuids(&day["uploader_ids"]), [app.user.id]);

    let detail = app
        .server
        .get("/api/days/2024-05-01")
        .add_query_param("baby_id", a)
        .await;
    assert_error(&detail, StatusCode::NOT_FOUND, "day.notFound");
    let detail: Value = app
        .server
        .get("/api/days/2024-05-01")
        .add_query_param("baby_id", b)
        .await
        .json();
    assert_eq!(detail["photo_count"], 1);
    assert_eq!(uuids(&detail["baby_ids"]), [b]);
    assert_eq!(detail["next_date"], "2024-05-02");
}

#[sqlx::test]
async fn days_from_to_inclusive(pool: PgPool) {
    let app = media_app(&pool, Role::Family).await;
    set_timezone(&pool, "UTC").await;
    for d in 1..=5 {
        photo(&pool, app.user.id, at(d, 12)).await;
    }
    let page: Value = app
        .server
        .get("/api/days")
        .add_query_param("from", "2024-05-02")
        .add_query_param("to", "2024-05-04")
        .await
        .json();
    assert_eq!(dates(&page), ["2024-05-04", "2024-05-03", "2024-05-02"]);

    let page: Value = app
        .server
        .get("/api/days")
        .add_query_param("from", "2024-05-02")
        .add_query_param("to", "2024-05-04")
        .add_query_param("cursor", "2024-05-04")
        .add_query_param("limit", 1)
        .await
        .json();
    assert_eq!(dates(&page), ["2024-05-03"]);
    assert_eq!(page["next_cursor"], "2024-05-03");
}

#[sqlx::test]
async fn days_follow_instance_timezone(pool: PgPool) {
    let app = media_app(&pool, Role::Family).await;
    set_timezone(&pool, "Asia/Seoul").await;
    // 현지 05-01 23:30, 05-02 00:30
    let late = Utc.with_ymd_and_hms(2024, 5, 1, 14, 30, 0).unwrap();
    photo(&pool, app.user.id, late).await;
    photo(&pool, app.user.id, late + Duration::hours(1)).await;

    let page: Value = app.server.get("/api/days").await.json();
    assert_eq!(dates(&page), ["2024-05-02", "2024-05-01"]);
    let detail: Value = app.server.get("/api/days/2024-05-01").await.json();
    assert_eq!(detail["photo_count"], 1);
    assert_eq!(detail["next_date"], "2024-05-02");

    set_timezone(&pool, "UTC").await;
    let page: Value = app.server.get("/api/days").await.json();
    assert_eq!(dates(&page), ["2024-05-01"]);
}

#[sqlx::test]
async fn trashed_day_is_gone(pool: PgPool) {
    let app = media_app(&pool, Role::Family).await;
    set_timezone(&pool, "UTC").await;
    photo(&pool, app.user.id, at(1, 12)).await;
    for h in [10, 11] {
        let mut s = AssetSeed::photo(app.user.id);
        s.taken_at = at(2, h);
        s.deleted_at = Some(Utc::now());
        insert_asset(&pool, s).await;
    }

    let page: Value = app.server.get("/api/days").await.json();
    assert_eq!(dates(&page), ["2024-05-01"]);
    let res = app.server.get("/api/days/2024-05-02").await;
    assert_error(&res, StatusCode::NOT_FOUND, "day.notFound");
    let detail: Value = app.server.get("/api/days/2024-05-01").await.json();
    assert!(detail["next_date"].is_null());
}

#[sqlx::test]
async fn day_detail_prev_next(pool: PgPool) {
    let app = media_app(&pool, Role::Family).await;
    set_timezone(&pool, "UTC").await;
    let (_, dad) = app.login_as("dad", Role::Guardian).await;
    let a = baby(&pool, "a").await;
    // 사이에 빈 날짜(05-02, 05-04)
    photo(&pool, app.user.id, at(1, 12)).await;
    let mid = photo(&pool, app.user.id, at(3, 9)).await;
    photo(&pool, dad.id, at(3, 10)).await;
    photo(&pool, dad.id, at(3, 11)).await;
    video(&pool, app.user.id, at(3, 12)).await;
    photo(&pool, app.user.id, at(5, 12)).await;
    assets::queries::add_babies(&pool, mid, &[a], app.user.id)
        .await
        .unwrap();

    let res = app.server.get("/api/days/2024-05-03").await;
    res.assert_status_ok();
    let detail: Value = res.json();
    assert_eq!(detail["date"], "2024-05-03");
    assert_eq!(detail["photo_count"], 3);
    assert_eq!(detail["video_count"], 1);
    assert_eq!(detail["prev_date"], "2024-05-01");
    assert_eq!(detail["next_date"], "2024-05-05");
    assert_eq!(uuids(&detail["baby_ids"]), [a]);
    let mut uploaders = uuids(&detail["uploader_ids"]);
    uploaders.sort();
    let mut expected = vec![app.user.id, dad.id];
    expected.sort();
    assert_eq!(uploaders, expected);

    let oldest: Value = app.server.get("/api/days/2024-05-01").await.json();
    assert!(oldest["prev_date"].is_null());
    assert_eq!(oldest["next_date"], "2024-05-03");
    let newest: Value = app.server.get("/api/days/2024-05-05").await.json();
    assert_eq!(newest["prev_date"], "2024-05-03");
    assert!(newest["next_date"].is_null());

    let empty = app.server.get("/api/days/2024-05-02").await;
    assert_error(&empty, StatusCode::NOT_FOUND, "day.notFound");
}

async fn like(pool: &PgPool, asset: Uuid, user: Uuid) {
    sqlx::query!(
        "INSERT INTO asset_likes (asset_id, user_id) VALUES ($1, $2)",
        asset,
        user
    )
    .execute(pool)
    .await
    .unwrap();
}

async fn comment(pool: &PgPool, asset: Uuid, author: Uuid) {
    sqlx::query!(
        "INSERT INTO asset_comments (id, asset_id, author_id, body) VALUES ($1, $2, $3, 'hi')",
        Uuid::now_v7(),
        asset,
        author
    )
    .execute(pool)
    .await
    .unwrap();
}

fn reaction_counts(day: &Value) -> (i64, i64) {
    (
        day["like_count"].as_i64().unwrap(),
        day["comment_count"].as_i64().unwrap(),
    )
}

#[sqlx::test]
async fn day_counts_reactions(pool: PgPool) {
    let app = media_app(&pool, Role::Family).await;
    set_timezone(&pool, "UTC").await;
    let (_, dad) = app.login_as("dad", Role::Guardian).await;
    let a = baby(&pool, "a").await;
    let me = app.user.id;
    // 05-02: 아기 a 사진(하트 2, 댓글 1), 태그 없는 사진(하트 1), 휴지통 사진(하트 1, 댓글 1)
    let tagged = photo(&pool, me, at(2, 10)).await;
    let untagged = photo(&pool, me, at(2, 11)).await;
    let mut s = AssetSeed::photo(me);
    s.taken_at = at(2, 12);
    s.deleted_at = Some(Utc::now());
    let trashed = insert_asset(&pool, s).await;
    // 05-01: 반응 없음
    photo(&pool, me, at(1, 10)).await;
    assets::queries::add_babies(&pool, tagged, &[a], me)
        .await
        .unwrap();
    like(&pool, tagged, me).await;
    like(&pool, tagged, dad.id).await;
    comment(&pool, tagged, dad.id).await;
    like(&pool, untagged, me).await;
    like(&pool, trashed, me).await;
    comment(&pool, trashed, me).await;

    let all: Value = app.server.get("/api/days").await.json();
    assert_eq!(dates(&all), ["2024-05-02", "2024-05-01"]);
    assert_eq!(reaction_counts(&all["items"][0]), (3, 1));
    assert_eq!(reaction_counts(&all["items"][1]), (0, 0));
    let detail: Value = app.server.get("/api/days/2024-05-02").await.json();
    assert_eq!(reaction_counts(&detail), (3, 1));
    let detail: Value = app.server.get("/api/days/2024-05-01").await.json();
    assert_eq!(reaction_counts(&detail), (0, 0));

    let filtered: Value = app
        .server
        .get("/api/days")
        .add_query_param("baby_id", a)
        .await
        .json();
    assert_eq!(reaction_counts(&filtered["items"][0]), (2, 1));
    let detail: Value = app
        .server
        .get("/api/days/2024-05-02")
        .add_query_param("baby_id", a)
        .await
        .json();
    assert_eq!(reaction_counts(&detail), (2, 1));
}

/// 이야기 직접 삽입. 쓴 시각 명시.
async fn story(
    pool: &PgPool,
    author: Uuid,
    date: &str,
    babies: &[Uuid],
    created_at: DateTime<Utc>,
) -> Uuid {
    let id = Uuid::now_v7();
    let date: NaiveDate = date.parse().unwrap();
    sqlx::query!(
        "INSERT INTO stories (id, author_id, entry_date, body, created_at)
         VALUES ($1, $2, $3, 'story', $4)",
        id,
        author,
        date,
        created_at
    )
    .execute(pool)
    .await
    .unwrap();
    sqlx::query!(
        "INSERT INTO story_babies (story_id, baby_id) SELECT $1, unnest($2::uuid[])",
        id,
        babies
    )
    .execute(pool)
    .await
    .unwrap();
    id
}

/// 직접 입력 마일스톤 직접 삽입. 기록 시각 명시.
async fn milestone(
    pool: &PgPool,
    baby: Uuid,
    by: Uuid,
    date: &str,
    created_at: DateTime<Utc>,
) -> Uuid {
    let id = Uuid::now_v7();
    let date: NaiveDate = date.parse().unwrap();
    sqlx::query!(
        "INSERT INTO milestones (id, baby_id, custom_label, achieved_on, created_by, created_at)
         VALUES ($1, $2, 'first', $3, $4, $5)",
        id,
        baby,
        date,
        by,
        created_at
    )
    .execute(pool)
    .await
    .unwrap();
    id
}

fn record_ids(day: &Value, field: &str) -> Vec<Uuid> {
    day[field]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| i["id"].as_str().unwrap().parse().unwrap())
        .collect()
}

fn day_of<'a>(page: &'a Value, date: &str) -> &'a Value {
    page["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|d| d["date"] == date)
        .unwrap()
}

#[sqlx::test]
async fn text_only_day_listed(pool: PgPool) {
    let app = media_app(&pool, Role::Family).await;
    set_timezone(&pool, "UTC").await;
    let me = app.user.id;
    let a = baby(&pool, "a").await;
    let b = baby(&pool, "b").await;
    photo(&pool, me, at(1, 12)).await;
    photo(&pool, me, at(5, 12)).await;
    let s = story(&pool, me, "2024-05-03", &[b], at(3, 9)).await;
    let m = milestone(&pool, a, me, "2024-05-04", at(4, 9)).await;

    let page: Value = app.server.get("/api/days").await.json();
    assert_eq!(
        dates(&page),
        ["2024-05-05", "2024-05-04", "2024-05-03", "2024-05-01"]
    );
    for date in ["2024-05-04", "2024-05-03"] {
        let day = day_of(&page, date);
        assert_eq!(day["photo_count"], 0, "{date}");
        assert_eq!(day["video_count"], 0, "{date}");
        assert_eq!(day["preview"], json!([]), "{date}");
        assert_eq!(day["uploader_ids"], json!([]), "{date}");
        assert_eq!(reaction_counts(day), (0, 0), "{date}");
    }
    // 아기는 이야기 태그, 마일스톤 아기에서
    assert_eq!(uuids(&day_of(&page, "2024-05-03")["baby_ids"]), [b]);
    assert_eq!(uuids(&day_of(&page, "2024-05-04")["baby_ids"]), [a]);
    assert_eq!(day_of(&page, "2024-05-05")["baby_ids"], json!([]));
    assert_eq!(record_ids(day_of(&page, "2024-05-03"), "stories"), [s]);
    assert_eq!(day_of(&page, "2024-05-03")["milestones"], json!([]));
    assert_eq!(record_ids(day_of(&page, "2024-05-04"), "milestones"), [m]);
    assert_eq!(day_of(&page, "2024-05-04")["stories"], json!([]));
    assert_eq!(day_of(&page, "2024-05-05")["stories"], json!([]));

    let res = app.server.get("/api/days/2024-05-03").await;
    res.assert_status_ok();
    let detail: Value = res.json();
    assert_eq!(detail["photo_count"], 0);
    assert_eq!(detail["video_count"], 0);
    assert_eq!(detail["uploader_ids"], json!([]));
    assert_eq!(uuids(&detail["baby_ids"]), [b]);
    assert_eq!(detail["prev_date"], "2024-05-01");
    assert_eq!(detail["next_date"], "2024-05-04");
    assert_eq!(record_ids(&detail, "stories"), [s]);
    assert_eq!(detail["stories"][0]["entry_date"], "2024-05-03");
    assert_eq!(detail["milestones"], json!([]));

    let detail: Value = app.server.get("/api/days/2024-05-04").await.json();
    assert_eq!(uuids(&detail["baby_ids"]), [a]);
    assert_eq!(record_ids(&detail, "milestones"), [m]);
    assert_eq!(detail["milestones"][0]["achieved_on"], "2024-05-04");
    assert_eq!(detail["prev_date"], "2024-05-03");
    assert_eq!(detail["next_date"], "2024-05-05");

    let first: Value = app.server.get("/api/days/2024-05-01").await.json();
    assert_eq!(first["next_date"], "2024-05-03");
    assert_eq!(first["stories"], json!([]));
    let res = app.server.get("/api/days/2024-05-02").await;
    assert_error(&res, StatusCode::NOT_FOUND, "day.notFound");
}

#[sqlx::test]
async fn day_has_stories_and_milestones(pool: PgPool) {
    let app = media_app(&pool, Role::Family).await;
    set_timezone(&pool, "UTC").await;
    let (_, dad) = app.login_as("dad", Role::Guardian).await;
    let me = app.user.id;
    let a = baby(&pool, "a").await;
    photo(&pool, me, at(2, 12)).await;
    photo(&pool, me, at(1, 12)).await;
    // 쓴 시각 역순 삽입. 응답은 쓴 시각 오래된 순.
    let late = story(&pool, dad.id, "2024-05-02", &[a], at(9, 10)).await;
    let early = story(&pool, me, "2024-05-02", &[], at(3, 10)).await;
    let m_late = milestone(&pool, a, dad.id, "2024-05-02", at(9, 11)).await;
    let m_early = milestone(&pool, a, me, "2024-05-02", at(4, 11)).await;

    let page: Value = app.server.get("/api/days").await.json();
    assert_eq!(dates(&page), ["2024-05-02", "2024-05-01"]);
    let day = &page["items"][0];
    assert_eq!(day["photo_count"], 1);
    assert_eq!(record_ids(day, "stories"), [early, late]);
    assert_eq!(record_ids(day, "milestones"), [m_early, m_late]);
    assert_eq!(uuids(&day["stories"][1]["baby_ids"]), [a]);
    assert_eq!(page["items"][1]["stories"], json!([]));
    assert_eq!(page["items"][1]["milestones"], json!([]));

    let detail: Value = app.server.get("/api/days/2024-05-02").await.json();
    assert_eq!(record_ids(&detail, "stories"), [early, late]);
    assert_eq!(record_ids(&detail, "milestones"), [m_early, m_late]);
    assert_eq!(detail["prev_date"], "2024-05-01");
}

#[sqlx::test]
async fn days_baby_filter_records(pool: PgPool) {
    let app = media_app(&pool, Role::Family).await;
    set_timezone(&pool, "UTC").await;
    let me = app.user.id;
    let a = baby(&pool, "a").await;
    let b = baby(&pool, "b").await;
    // 05-03: 태그 없는 이야기만, 05-02: b 마일스톤만
    let untagged = story(&pool, me, "2024-05-03", &[], at(3, 9)).await;
    let mb = milestone(&pool, b, me, "2024-05-02", at(3, 10)).await;
    // 05-01: a 이야기, a 와 b 마일스톤, 태그 없는 이야기
    let sa = story(&pool, me, "2024-05-01", &[a], at(3, 11)).await;
    let untagged_1 = story(&pool, me, "2024-05-01", &[], at(3, 12)).await;
    let ma = milestone(&pool, a, me, "2024-05-01", at(3, 13)).await;
    let mb_1 = milestone(&pool, b, me, "2024-05-01", at(3, 14)).await;

    let all: Value = app.server.get("/api/days").await.json();
    assert_eq!(dates(&all), ["2024-05-03", "2024-05-02", "2024-05-01"]);
    assert_eq!(record_ids(&all["items"][0], "stories"), [untagged]);
    assert_eq!(record_ids(&all["items"][1], "milestones"), [mb]);
    assert_eq!(record_ids(&all["items"][2], "stories"), [sa, untagged_1]);
    assert_eq!(record_ids(&all["items"][2], "milestones"), [ma, mb_1]);
    assert_eq!(all["items"][0]["baby_ids"], json!([]));
    assert_eq!(uuids(&all["items"][1]["baby_ids"]), [b]);
    assert_eq!(uuids(&all["items"][2]["baby_ids"]), [a, b]);

    let for_a: Value = app
        .server
        .get("/api/days")
        .add_query_param("baby_id", a)
        .await
        .json();
    assert_eq!(dates(&for_a), ["2024-05-01"]);
    assert_eq!(record_ids(&for_a["items"][0], "stories"), [sa]);
    assert_eq!(record_ids(&for_a["items"][0], "milestones"), [ma]);
    assert_eq!(uuids(&for_a["items"][0]["baby_ids"]), [a]);

    let for_b: Value = app
        .server
        .get("/api/days")
        .add_query_param("baby_id", b)
        .await
        .json();
    assert_eq!(dates(&for_b), ["2024-05-02", "2024-05-01"]);
    assert_eq!(for_b["items"][1]["stories"], json!([]));
    assert_eq!(record_ids(&for_b["items"][1], "milestones"), [mb_1]);
    assert_eq!(uuids(&for_b["items"][1]["baby_ids"]), [b]);

    let res = app
        .server
        .get("/api/days/2024-05-03")
        .add_query_param("baby_id", a)
        .await;
    assert_error(&res, StatusCode::NOT_FOUND, "day.notFound");
    let detail: Value = app
        .server
        .get("/api/days/2024-05-01")
        .add_query_param("baby_id", a)
        .await
        .json();
    assert_eq!(record_ids(&detail, "stories"), [sa]);
    assert_eq!(record_ids(&detail, "milestones"), [ma]);
    assert_eq!(uuids(&detail["baby_ids"]), [a]);
    assert!(detail["prev_date"].is_null());
    assert!(detail["next_date"].is_null());
    let detail: Value = app
        .server
        .get("/api/days/2024-05-01")
        .add_query_param("baby_id", b)
        .await
        .json();
    assert_eq!(detail["stories"], json!([]));
    assert_eq!(detail["next_date"], "2024-05-02");
}

#[sqlx::test]
async fn days_cursor_union(pool: PgPool) {
    let app = media_app(&pool, Role::Family).await;
    set_timezone(&pool, "UTC").await;
    let me = app.user.id;
    let a = baby(&pool, "a").await;
    // 같은 날 사진과 이야기는 한 번만
    photo(&pool, me, at(1, 12)).await;
    story(&pool, me, "2024-05-01", &[], at(1, 13)).await;
    photo(&pool, me, at(4, 12)).await;
    story(&pool, me, "2024-05-03", &[], at(3, 12)).await;
    milestone(&pool, a, me, "2024-05-02", at(2, 12)).await;
    milestone(&pool, a, me, "2024-05-05", at(5, 12)).await;

    let mut got = Vec::new();
    let mut cursors = Vec::new();
    let mut cursor: Option<String> = None;
    loop {
        let mut req = app.server.get("/api/days").add_query_param("limit", 2);
        if let Some(c) = &cursor {
            req = req.add_query_param("cursor", c);
        }
        let page: Value = req.await.json();
        got.extend(dates(&page));
        match page["next_cursor"].as_str() {
            Some(c) => {
                cursors.push(c.to_string());
                cursor = Some(c.to_string());
            }
            None => break,
        }
    }
    assert_eq!(
        got,
        [
            "2024-05-05",
            "2024-05-04",
            "2024-05-03",
            "2024-05-02",
            "2024-05-01"
        ]
    );
    assert_eq!(cursors, ["2024-05-04", "2024-05-02"]);

    let page: Value = app
        .server
        .get("/api/days")
        .add_query_param("from", "2024-05-02")
        .add_query_param("to", "2024-05-03")
        .await
        .json();
    assert_eq!(dates(&page), ["2024-05-03", "2024-05-02"]);
    assert!(page["next_cursor"].is_null());
}

#[sqlx::test]
async fn days_union_follows_instance_timezone(pool: PgPool) {
    let app = media_app(&pool, Role::Family).await;
    set_timezone(&pool, "Asia/Seoul").await;
    let me = app.user.id;
    // UTC 05-01 15:30 = 현지 05-02 00:30. 이야기는 현지 날짜 그대로
    let p = photo(
        &pool,
        me,
        Utc.with_ymd_and_hms(2024, 5, 1, 15, 30, 0).unwrap(),
    )
    .await;
    let s = story(&pool, me, "2024-05-02", &[], at(2, 1)).await;

    let page: Value = app.server.get("/api/days").await.json();
    assert_eq!(dates(&page), ["2024-05-02"]);
    let day = &page["items"][0];
    assert_eq!(day["photo_count"], 1);
    assert_eq!(preview_ids(day), [p]);
    assert_eq!(record_ids(day, "stories"), [s]);

    let detail: Value = app.server.get("/api/days/2024-05-02").await.json();
    assert_eq!(detail["photo_count"], 1);
    assert_eq!(record_ids(&detail, "stories"), [s]);
    assert!(detail["prev_date"].is_null());
    assert!(detail["next_date"].is_null());
    let res = app.server.get("/api/days/2024-05-01").await;
    assert_error(&res, StatusCode::NOT_FOUND, "day.notFound");
}

/// 처리 작업의 촬영 시각 갱신과 동시 조회. 개수와 미리보기는 같은 시점 기준.
/// 갱신이 날짜 목록과 미리보기 조회 사이에 끼면 개수만 있고 미리보기 없는 날 발생.
#[sqlx::test]
async fn days_preview_matches_counts_during_taken_at_updates(pool: PgPool) {
    let app = media_app(&pool, Role::Family).await;
    set_timezone(&pool, "UTC").await;
    let me = app.user.id;
    photo(&pool, me, at(1, 8)).await;
    photo(&pool, me, at(1, 9)).await;

    // 사진 2장을 05-01 과 05-02 사이로 계속 이동.
    let (stop_tx, mut stop_rx) = tokio::sync::watch::channel(false);
    let mover_pool = pool.clone();
    let mover = tokio::spawn(async move {
        while !*stop_rx.borrow_and_update() {
            sqlx::query!(
                "UPDATE assets SET taken_at = CASE WHEN taken_at < $1 THEN taken_at + interval '1 day'
                                                  ELSE taken_at - interval '1 day' END",
                at(2, 0)
            )
            .execute(&mover_pool)
            .await
            .unwrap();
        }
    });

    for _ in 0..20 {
        let page: Value = app.server.get("/api/days").await.json();
        let items = page["items"].as_array().unwrap();
        assert_eq!(items.len(), 1, "{page}");
        let day = &items[0];
        assert_eq!(day["photo_count"], 2, "{page}");
        assert_eq!(day["preview"].as_array().unwrap().len(), 2, "{page}");
        for p in day["preview"].as_array().unwrap() {
            assert_eq!(p["local_date"], day["date"], "{page}");
        }
    }
    stop_tx.send(true).unwrap();
    mover.await.unwrap();
}

/// 이야기 날짜 변경과 동시 조회. 그날 판정과 기록은 같은 시점 기준.
/// 변경이 그날 판정과 기록 조회 사이에 끼면 200 인데 아무 기록 없는 날 발생.
#[sqlx::test]
async fn day_records_match_found_during_entry_date_updates(pool: PgPool) {
    let app = media_app(&pool, Role::Family).await;
    let s = story(&pool, app.user.id, "2024-05-01", &[], at(1, 1)).await;

    // 이야기를 05-01 과 05-02 사이로 계속 이동.
    let (stop_tx, mut stop_rx) = tokio::sync::watch::channel(false);
    let mover_pool = pool.clone();
    let mover = tokio::spawn(async move {
        while !*stop_rx.borrow_and_update() {
            sqlx::query!(
                "UPDATE stories SET entry_date = CASE WHEN entry_date = $1 THEN $2 ELSE $1 END",
                NaiveDate::from_ymd_opt(2024, 5, 1).unwrap(),
                NaiveDate::from_ymd_opt(2024, 5, 2).unwrap(),
            )
            .execute(&mover_pool)
            .await
            .unwrap();
        }
    });

    let mut found = 0;
    for _ in 0..100 {
        let res = app.server.get("/api/days/2024-05-01").await;
        if res.status_code() == StatusCode::NOT_FOUND {
            continue;
        }
        let day: Value = res.json();
        assert_eq!(record_ids(&day, "stories"), [s], "{day}");
        found += 1;
    }
    stop_tx.send(true).unwrap();
    mover.await.unwrap();
    assert!(found > 0);
}

// 운영 compose 가 쓰는 PG 기본 `jit_above_cost`. 테스트 서버 설정(-1 로 JIT 끔 등)과 무관하게 고정.
const JIT_ABOVE_COST: f64 = 100_000.0;

/// 통계 없는 작은 새 DB(설치 직후, 아기 몇 명인 집)에서 하루 목록, 그날 정보 계획 비용이
/// `jit_above_cost` 미만. 넘으면 요청마다 JIT 컴파일 수백 ms.
#[sqlx::test]
async fn days_plans_below_jit_threshold(pool: PgPool) {
    let app = media_app(&pool, Role::Family).await;
    let a = baby(&pool, "a").await;
    for h in [1, 2, 3] {
        let id = photo(&pool, app.user.id, at(1, h)).await;
        assets::queries::add_babies(&pool, id, &[a], app.user.id)
            .await
            .unwrap();
    }
    let day = NaiveDate::from_ymd_opt(2024, 5, 1).unwrap();
    for filter in [None, Some(a)] {
        let list = format!("EXPLAIN (FORMAT JSON) {PERF_LIST_SQL}");
        let detail = format!("EXPLAIN (FORMAT JSON) {PERF_DETAIL_SQL}");
        let plans = [
            (
                "list",
                sqlx::query_scalar::<_, Value>(&list)
                    .bind("UTC")
                    .bind(filter)
                    .bind(None::<NaiveDate>)
                    .bind(None::<NaiveDate>)
                    .bind(None::<NaiveDate>)
                    .bind(21_i64)
                    .fetch_one(&pool)
                    .await
                    .unwrap(),
            ),
            (
                "detail",
                sqlx::query_scalar::<_, Value>(&detail)
                    .bind("UTC")
                    .bind(day)
                    .bind(filter)
                    .fetch_one(&pool)
                    .await
                    .unwrap(),
            ),
        ];
        for (name, plan) in plans {
            let cost = plan[0]["Plan"]["Total Cost"].as_f64().unwrap();
            assert!(
                cost < JIT_ABOVE_COST,
                "{name} baby={filter:?} cost {cost} >= jit_above_cost {JIT_ABOVE_COST}"
            );
        }
    }
}

#[sqlx::test]
async fn days_invalid_query(pool: PgPool) {
    let app = media_app(&pool, Role::Family).await;
    for (key, value) in [
        ("limit", "0"),
        ("limit", "101"),
        ("limit", "abc"),
        ("cursor", "2024-13-01"),
        ("from", "yesterday"),
    ] {
        let res = app
            .server
            .get("/api/days")
            .add_query_param(key, value)
            .await;
        assert_error(&res, StatusCode::BAD_REQUEST, "request.invalidQuery");
    }
    let res = app.server.get("/api/days/2024-02-30").await;
    assert_error(&res, StatusCode::BAD_REQUEST, "request.invalidPath");
}

#[sqlx::test]
async fn days_require_auth(pool: PgPool) {
    let server = test_server(pool).await;
    let res = server.get("/api/days").await;
    assert_error(&res, StatusCode::UNAUTHORIZED, "auth.required");
    let res = server.get("/api/days/2024-05-01").await;
    assert_error(&res, StatusCode::UNAUTHORIZED, "auth.required");
}

/// 성능 확인용. `cargo test --test days -- --ignored --nocapture days_perf_10k`
#[sqlx::test]
#[ignore]
async fn days_perf_10k(pool: PgPool) {
    let app = media_app(&pool, Role::Family).await;
    let (_, dad) = app.login_as("dad", Role::Guardian).await;
    let a = baby(&pool, "a").await;
    let b = baby(&pool, "b").await;
    // 1,000일 × 10장. 아기 태그는 절반, 업로더 둘
    sqlx::query(
        "INSERT INTO assets (id, kind, uploaded_by, original_path, original_filename, mime,
                             size_bytes, sha256, taken_at, taken_at_source, status)
         SELECT gen_random_uuid(),
                CASE WHEN g % 10 = 0 THEN 'video'::asset_kind ELSE 'photo'::asset_kind END,
                CASE WHEN g % 3 = 0 THEN $2 ELSE $1 END,
                'originals/x/' || g, g || '.jpg', 'image/jpeg', 1,
                sha256(g::text::bytea),
                timestamptz '2024-01-01 00:00:00+00'
                  + make_interval(days => g / 10, hours => g % 10 * 2),
                'upload_time', 'ready'
         FROM generate_series(0, 9999) AS g",
    )
    .bind(app.user.id)
    .bind(dad.id)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO asset_babies (asset_id, baby_id, tagged_by)
         SELECT id, CASE WHEN row_number() OVER (ORDER BY id) % 2 = 0 THEN $1 ELSE $2 END, $3
         FROM assets",
    )
    .bind(a)
    .bind(b)
    .bind(app.user.id)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query("ANALYZE").execute(&pool).await.unwrap();

    let mut times = Vec::new();
    for _ in 0..5 {
        let started = std::time::Instant::now();
        let page: Value = app.server.get("/api/days").await.json();
        times.push(started.elapsed());
        assert_eq!(page["items"].as_array().unwrap().len(), 20);
    }
    println!("GET /api/days first page (wall): {times:?}");
    let mut times = Vec::new();
    for _ in 0..5 {
        let started = std::time::Instant::now();
        app.server
            .get("/api/days/2025-05-01")
            .await
            .assert_status_ok();
        times.push(started.elapsed());
    }
    println!("GET /api/days/2025-05-01 (wall): {times:?}");

    // days/queries.rs 와 같은 SQL. 첫 페이지 매개변수.
    let tz = settings::queries::load(&pool).await.unwrap().timezone;
    let first: Vec<NaiveDate> = sqlx::query_scalar(
        "SELECT DISTINCT (taken_at AT TIME ZONE $1)::date FROM assets ORDER BY 1 DESC LIMIT 20",
    )
    .bind(&tz)
    .fetch_all(&pool)
    .await
    .unwrap();
    let mid = NaiveDate::from_ymd_opt(2025, 5, 1).unwrap();
    let plans = [
        ("list", PERF_LIST_SQL, None),
        ("previews", PERF_PREVIEWS_SQL, None),
        ("detail", PERF_DETAIL_SQL, Some(mid)),
    ];
    for (name, sql, date) in plans {
        println!("---- {name}");
        let explain = format!("EXPLAIN (ANALYZE, BUFFERS) {sql}");
        let mut q = sqlx::query_scalar::<_, String>(&explain).bind(&tz);
        q = match (name, date) {
            ("previews", _) => q.bind(&first).bind(None::<Uuid>),
            (_, Some(d)) => q.bind(d).bind(None::<Uuid>),
            _ => q
                .bind(None::<Uuid>)
                .bind(None::<NaiveDate>)
                .bind(None::<NaiveDate>)
                .bind(None::<NaiveDate>)
                .bind(21_i64),
        };
        for line in q.fetch_all(&pool).await.unwrap() {
            println!("{line}");
        }
    }
}

/// sqlx 별칭 표기(`AS "x!"`, `AS "x!: T"`)를 `AS x` 로, 공백 연속은 한 칸으로.
fn normalize_sql(sql: &str) -> String {
    let mut out = String::new();
    let mut rest = sql;
    while let Some(i) = rest.find("AS \"") {
        out.push_str(&rest[..i + 3]);
        let tail = &rest[i + 4..];
        let end = tail.find('"').unwrap();
        let name = tail[..end].split(['!', '?', ':']).next().unwrap();
        out.push_str(name);
        rest = &tail[end + 1..];
    }
    out.push_str(rest);
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// 성능 측정, JIT 가드용 SQL 사본이 실제 질의와 같은지. `days/queries.rs` 만 고치면 실패.
#[test]
fn perf_sql_copies_match_queries() {
    let source = normalize_sql(include_str!("../src/days/queries.rs"));
    for (name, copy) in [
        ("list", PERF_LIST_SQL),
        ("previews", PERF_PREVIEWS_SQL),
        ("detail", PERF_DETAIL_SQL),
    ] {
        assert!(
            source.contains(&normalize_sql(copy)),
            "PERF_{} 사본이 days/queries.rs 와 다름",
            name.to_uppercase()
        );
    }
}

const PERF_LIST_SQL: &str = r#"WITH f AS (
    SELECT a.id, a.kind, a.uploaded_by, (a.taken_at AT TIME ZONE $1)::date AS date
    FROM assets a
    WHERE a.deleted_at IS NULL
      AND ($2::uuid IS NULL OR EXISTS (
            SELECT 1 FROM asset_babies ab WHERE ab.asset_id = a.id AND ab.baby_id = $2))
),
s AS (
    SELECT s.id, s.entry_date FROM stories s
    WHERE $2::uuid IS NULL OR EXISTS (
          SELECT 1 FROM story_babies sb WHERE sb.story_id = s.id AND sb.baby_id = $2)
),
m AS (
    SELECT m.baby_id, m.achieved_on FROM milestones m
    WHERE $2::uuid IS NULL OR m.baby_id = $2
),
page AS (
    SELECT u.date
    FROM (
        SELECT f.date FROM f
        UNION
        SELECT s.entry_date FROM s
        UNION
        SELECT m.achieved_on FROM m
    ) u
    WHERE ($3::date IS NULL OR u.date < $3)
      AND ($4::date IS NULL OR u.date >= $4)
      AND ($5::date IS NULL OR u.date <= $5)
    ORDER BY u.date DESC
    LIMIT $6
),
days AS (
    SELECT f.date,
           count(*) FILTER (WHERE f.kind = 'photo') AS photo_count,
           count(*) FILTER (WHERE f.kind = 'video') AS video_count,
           array_agg(DISTINCT f.uploaded_by) AS uploader_ids,
           array_agg(f.id) AS asset_ids
    FROM f JOIN page p ON p.date = f.date
    GROUP BY f.date
),
tags AS (
    SELECT d.date, ab.baby_id
    FROM days d JOIN asset_babies ab ON ab.asset_id = ANY(d.asset_ids)
    UNION
    SELECT s.entry_date, sb.baby_id
    FROM s JOIN page p ON p.date = s.entry_date JOIN story_babies sb ON sb.story_id = s.id
    UNION
    SELECT m.achieved_on, m.baby_id FROM m JOIN page p ON p.date = m.achieved_on
),
day_babies AS (
    SELECT t.date, array_agg(b.id ORDER BY b.sort_order, b.created_at, b.id) AS baby_ids
    FROM tags t JOIN babies b ON b.id = t.baby_id
    GROUP BY t.date
)
SELECT p.date AS date, COALESCE(d.photo_count, 0) AS photo_count,
       COALESCE(d.video_count, 0) AS video_count,
       COALESCE(d.uploader_ids, '{}') AS uploader_ids,
       COALESCE(db.baby_ids, '{}') AS baby_ids,
       (SELECT count(*) FROM asset_likes l WHERE l.asset_id = ANY(d.asset_ids))
         AS like_count,
       (SELECT count(*) FROM asset_comments c WHERE c.asset_id = ANY(d.asset_ids))
         AS comment_count
FROM page p
LEFT JOIN days d ON d.date = p.date
LEFT JOIN day_babies db ON db.date = p.date
ORDER BY p.date DESC"#;

const PERF_PREVIEWS_SQL: &str = r#"SELECT p.id AS id, p.kind AS kind, p.status AS status,
       p.taken_at AS taken_at, p.local_date AS local_date,
       p.width, p.height, p.duration_ms, p.blurhash, p.dominant_color,
       p.uploaded_by AS uploaded_by,
       COALESCE((SELECT array_agg(b.id ORDER BY b.sort_order, b.created_at, b.id)
                 FROM asset_babies ab JOIN babies b ON b.id = ab.baby_id
                 WHERE ab.asset_id = p.id), '{}') AS baby_ids,
       p.derivatives AS derivatives
FROM (
    SELECT s.*, row_number() OVER (PARTITION BY s.local_date
                                   ORDER BY s.taken_at DESC, s.id DESC) AS rn
    FROM (
        SELECT DISTINCT ON (local_date, COALESCE(a.scene_id, a.id))
               a.id, a.kind, a.status, a.taken_at, a.width, a.height, a.duration_ms,
               a.blurhash, a.dominant_color, a.uploaded_by, a.derivatives,
               (a.taken_at AT TIME ZONE $1)::date AS local_date
        FROM assets a
        WHERE a.deleted_at IS NULL
          AND (a.taken_at AT TIME ZONE $1)::date = ANY($2::date[])
          AND ($3::uuid IS NULL OR EXISTS (
                SELECT 1 FROM asset_babies ab WHERE ab.asset_id = a.id AND ab.baby_id = $3))
        ORDER BY local_date, COALESCE(a.scene_id, a.id), a.taken_at DESC, a.id DESC
    ) s
) p
WHERE p.rn <= 6
ORDER BY p.local_date DESC, p.taken_at DESC, p.id DESC"#;

const PERF_DETAIL_SQL: &str = r#"WITH f AS (
    SELECT a.id, a.kind, a.uploaded_by, (a.taken_at AT TIME ZONE $1)::date AS date
    FROM assets a
    WHERE a.deleted_at IS NULL
      AND ($3::uuid IS NULL OR EXISTS (
            SELECT 1 FROM asset_babies ab WHERE ab.asset_id = a.id AND ab.baby_id = $3))
),
n AS (
    SELECT COALESCE(bool_or(u.date = $2), false) AS found,
           max(u.date) FILTER (WHERE u.date < $2) AS prev_date,
           min(u.date) FILTER (WHERE u.date > $2) AS next_date,
           min(u.date) AS first_date,
           max(u.date) AS last_date
    FROM (
        SELECT f.date FROM f
        UNION ALL
        SELECT s.entry_date FROM stories s
        WHERE $3::uuid IS NULL OR EXISTS (
              SELECT 1 FROM story_babies sb WHERE sb.story_id = s.id AND sb.baby_id = $3)
        UNION ALL
        SELECT m.achieved_on FROM milestones m WHERE $3::uuid IS NULL OR m.baby_id = $3
    ) u
),
d AS (
    SELECT count(*) FILTER (WHERE f.kind = 'photo') AS photo_count,
           count(*) FILTER (WHERE f.kind = 'video') AS video_count,
           array_agg(DISTINCT f.uploaded_by) AS uploader_ids,
           array_agg(f.id) AS asset_ids
    FROM f WHERE f.date = $2
)
SELECT n.found AS found, d.photo_count AS photo_count,
       d.video_count AS video_count,
       COALESCE(d.uploader_ids, '{}') AS uploader_ids,
       ARRAY(SELECT b.id FROM babies b
             WHERE EXISTS (SELECT 1 FROM asset_babies ab
                           WHERE ab.baby_id = b.id AND ab.asset_id = ANY(d.asset_ids))
                OR EXISTS (SELECT 1 FROM stories s
                           JOIN story_babies sb ON sb.story_id = s.id
                           WHERE sb.baby_id = b.id AND s.entry_date = $2
                             AND ($3::uuid IS NULL OR EXISTS (
                                   SELECT 1 FROM story_babies fb
                                   WHERE fb.story_id = s.id AND fb.baby_id = $3)))
                OR EXISTS (SELECT 1 FROM milestones m
                           WHERE m.baby_id = b.id AND m.achieved_on = $2
                             AND ($3::uuid IS NULL OR m.baby_id = $3))
             ORDER BY b.sort_order, b.created_at, b.id) AS baby_ids,
       (SELECT count(*) FROM asset_likes l WHERE l.asset_id = ANY(d.asset_ids))
         AS like_count,
       (SELECT count(*) FROM asset_comments c WHERE c.asset_id = ANY(d.asset_ids))
         AS comment_count,
       n.prev_date AS prev_date, n.next_date AS next_date,
       n.first_date AS first_date, n.last_date AS last_date
FROM d, n"#;

#[sqlx::test]
async fn first_last_dates(pool: PgPool) {
    let app = media_app(&pool, Role::Family).await;
    set_timezone(&pool, "UTC").await;
    let a = baby(&pool, "a").await;
    photo(&pool, app.user.id, at(1, 12)).await;
    photo(&pool, app.user.id, at(2, 12)).await;
    milestone(&pool, a, app.user.id, "2024-05-05", at(9, 11)).await;

    for date in ["2024-05-01", "2024-05-02", "2024-05-05"] {
        let detail: Value = app.server.get(&format!("/api/days/{date}")).await.json();
        assert_eq!(detail["first_date"], "2024-05-01", "{date}");
        assert_eq!(detail["last_date"], "2024-05-05", "{date}");
    }
}

#[sqlx::test]
async fn first_last_respect_baby_filter(pool: PgPool) {
    let app = media_app(&pool, Role::Family).await;
    set_timezone(&pool, "UTC").await;
    let a = baby(&pool, "a").await;
    let b = baby(&pool, "b").await;
    let p1 = photo(&pool, app.user.id, at(1, 12)).await;
    let p2 = photo(&pool, app.user.id, at(2, 12)).await;
    let p3 = photo(&pool, app.user.id, at(3, 12)).await;
    photo(&pool, app.user.id, at(4, 12)).await;
    for (id, baby_id) in [(p1, b), (p2, a), (p3, a)] {
        assets::queries::add_babies(&pool, id, &[baby_id], app.user.id)
            .await
            .unwrap();
    }
    story(&pool, app.user.id, "2024-05-06", &[b], at(9, 10)).await;

    let detail: Value = app
        .server
        .get("/api/days/2024-05-02")
        .add_query_param("baby_id", a)
        .await
        .json();
    assert_eq!(detail["first_date"], "2024-05-02");
    assert_eq!(detail["last_date"], "2024-05-03");
    let detail: Value = app.server.get("/api/days/2024-05-02").await.json();
    assert_eq!(detail["first_date"], "2024-05-01");
    assert_eq!(detail["last_date"], "2024-05-06");
}

#[sqlx::test]
async fn first_last_skip_trashed(pool: PgPool) {
    let app = media_app(&pool, Role::Family).await;
    set_timezone(&pool, "UTC").await;
    let mut s = AssetSeed::photo(app.user.id);
    s.taken_at = at(1, 12);
    s.deleted_at = Some(Utc::now());
    insert_asset(&pool, s).await;
    photo(&pool, app.user.id, at(2, 12)).await;
    photo(&pool, app.user.id, at(3, 12)).await;

    let detail: Value = app.server.get("/api/days/2024-05-02").await.json();
    assert_eq!(detail["first_date"], "2024-05-02");
    assert_eq!(detail["last_date"], "2024-05-03");
}
