mod common;

use std::collections::HashSet;

use axum::http::StatusCode;
use axum_test::{TestResponse, TestServer};
use chagokmoa::users::Role;
use chrono::{DateTime, Utc};
use common::{AssetSeed, XRW, XRW_VALUE, assert_error, insert_asset, media_app};
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

const EXCLUDE: &str = "/api/frames/excluded";
const REMOVE: &str = "/api/frames/excluded/remove";

async fn post(server: &TestServer, path: &str, ids: &[Uuid]) -> TestResponse {
    server
        .post(path)
        .add_header(XRW, XRW_VALUE)
        .json(&json!({ "asset_ids": ids }))
        .await
}

/// 제외 성공 확인 후 `similar_ids` 반환.
async fn exclude(server: &TestServer, ids: &[Uuid]) -> Vec<Uuid> {
    let res = post(server, EXCLUDE, ids).await;
    res.assert_status_ok();
    serde_json::from_value(res.json::<Value>()["similar_ids"].clone()).unwrap()
}

async fn is_excluded(server: &TestServer, id: Uuid) -> bool {
    let res = server.get(&format!("/api/assets/{id}")).await;
    res.assert_status_ok();
    res.json::<Value>()["frame_excluded"].as_bool().unwrap()
}

async fn list(server: &TestServer, query: &str) -> (Vec<Uuid>, Value) {
    let res = server.get(&format!("{EXCLUDE}{query}")).await;
    res.assert_status_ok();
    let body: Value = res.json();
    let ids = body["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| i["id"].as_str().unwrap().parse().unwrap())
        .collect();
    (ids, body)
}

async fn photo(pool: &PgPool, by: Uuid) -> Uuid {
    insert_asset(pool, AssetSeed::photo(by)).await
}

async fn photo_with(pool: &PgPool, by: Uuid, edit: impl FnOnce(&mut AssetSeed)) -> Uuid {
    let mut s = AssetSeed::photo(by);
    edit(&mut s);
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

async fn set_excluded_at(pool: &PgPool, id: Uuid, at: DateTime<Utc>) {
    sqlx::query!(
        "UPDATE assets SET frame_excluded_at = $2 WHERE id = $1",
        id,
        at
    )
    .execute(pool)
    .await
    .unwrap();
}

async fn excluded_at(pool: &PgPool, id: Uuid) -> Option<DateTime<Utc>> {
    sqlx::query_scalar!("SELECT frame_excluded_at FROM assets WHERE id = $1", id)
        .fetch_one(pool)
        .await
        .unwrap()
}

#[sqlx::test]
async fn exclude_marks_and_returns_similar(pool: PgPool) {
    let app = media_app(&pool, Role::Owner).await;
    let by = app.user.id;
    let (a, b, c, d) = (
        photo(&pool, by).await,
        photo(&pool, by).await,
        photo(&pool, by).await,
        photo(&pool, by).await,
    );
    set_scene(&pool, &[a, b, c]).await;
    set_scene(&pool, &[d]).await;

    let similar = exclude(&app.server, &[a]).await;
    assert_eq!(similar.len(), 2);
    assert_eq!(HashSet::from_iter(similar), HashSet::from([b, c]));
    assert!(is_excluded(&app.server, a).await);
    assert!(!is_excluded(&app.server, b).await);
}

#[sqlx::test]
async fn similar_skips_excluded_trashed_and_requested(pool: PgPool) {
    let app = media_app(&pool, Role::Owner).await;
    let by = app.user.id;
    let a = photo(&pool, by).await;
    let ready = photo(&pool, by).await;
    let excluded = photo(&pool, by).await;
    let trashed = photo_with(&pool, by, |s| s.deleted_at = Some(Utc::now())).await;
    let processing = photo_with(&pool, by, |s| s.status = "processing").await;
    set_scene(&pool, &[a, ready, excluded, trashed, processing]).await;
    set_excluded_at(&pool, excluded, Utc::now()).await;

    assert_eq!(exclude(&app.server, &[a]).await, [ready]);
    assert!(exclude(&app.server, &[ready, processing]).await.is_empty());

    // 장면 없는 사진끼리는 비슷한 사진 아님.
    let alone = photo(&pool, by).await;
    photo(&pool, by).await;
    assert!(exclude(&app.server, &[alone]).await.is_empty());
}

#[sqlx::test]
async fn exclude_twice_keeps_first_time(pool: PgPool) {
    let app = media_app(&pool, Role::Owner).await;
    let id = photo(&pool, app.user.id).await;

    exclude(&app.server, &[id, id]).await;
    let first = excluded_at(&pool, id).await;
    assert!(first.is_some());
    exclude(&app.server, &[id]).await;
    assert_eq!(excluded_at(&pool, id).await, first);
}

#[sqlx::test]
async fn exclude_rejects_whole_request(pool: PgPool) {
    let app = media_app(&pool, Role::Owner).await;
    let by = app.user.id;
    let good = photo(&pool, by).await;
    let trashed = photo_with(&pool, by, |s| s.deleted_at = Some(Utc::now())).await;

    for bad in [Uuid::now_v7(), trashed] {
        assert_error(
            &post(&app.server, EXCLUDE, &[good, bad]).await,
            StatusCode::NOT_FOUND,
            "asset.notFound",
        );
        assert_eq!(excluded_at(&pool, good).await, None);
    }
}

#[sqlx::test]
async fn videos_can_be_excluded(pool: PgPool) {
    let app = media_app(&pool, Role::Owner).await;
    let video = photo_with(&pool, app.user.id, |s| s.kind = "video").await;
    assert_eq!(exclude(&app.server, &[video]).await, Vec::<Uuid>::new());
    assert_eq!(list(&app.server, "").await.0, [video]);
}

#[sqlx::test]
async fn count_limits(pool: PgPool) {
    let app = media_app(&pool, Role::Owner).await;
    let many: Vec<Uuid> = (0..501).map(|_| Uuid::now_v7()).collect();
    for path in [EXCLUDE, REMOVE] {
        for ids in [&[][..], &many] {
            assert_error(
                &post(&app.server, path, ids).await,
                StatusCode::BAD_REQUEST,
                "request.invalidBody",
            );
        }
    }
    post(&app.server, REMOVE, &many[..500])
        .await
        .assert_status(StatusCode::NO_CONTENT);
}

#[sqlx::test]
async fn remove_ignores_unknown(pool: PgPool) {
    let app = media_app(&pool, Role::Owner).await;
    let by = app.user.id;
    let excluded = photo(&pool, by).await;
    let other = photo(&pool, by).await;
    let trashed = photo_with(&pool, by, |s| s.deleted_at = Some(Utc::now())).await;
    set_excluded_at(&pool, trashed, Utc::now()).await;
    exclude(&app.server, &[excluded]).await;

    post(
        &app.server,
        REMOVE,
        &[excluded, other, trashed, Uuid::now_v7()],
    )
    .await
    .assert_status(StatusCode::NO_CONTENT);
    assert!(!is_excluded(&app.server, excluded).await);
    assert!(!is_excluded(&app.server, other).await);
    assert_eq!(excluded_at(&pool, trashed).await, None);
}

#[sqlx::test]
async fn list_orders_and_pages(pool: PgPool) {
    let app = media_app(&pool, Role::Owner).await;
    let by = app.user.id;
    let at = |s: &str| s.parse::<DateTime<Utc>>().unwrap();
    // 제외 순서와 ID 순서를 다르게.
    let newest = photo(&pool, by).await;
    let oldest = photo(&pool, by).await;
    let middle = photo(&pool, by).await;
    let trashed = photo_with(&pool, by, |s| s.deleted_at = Some(Utc::now())).await;
    photo(&pool, by).await;
    set_excluded_at(&pool, newest, at("2026-12-03T00:00:00Z")).await;
    set_excluded_at(&pool, oldest, at("2026-12-01T00:00:00Z")).await;
    set_excluded_at(&pool, middle, at("2026-12-02T00:00:00Z")).await;
    set_excluded_at(&pool, trashed, at("2026-12-04T00:00:00Z")).await;

    let (ids, body) = list(&app.server, "?limit=2").await;
    assert_eq!(ids, [newest, middle]);
    assert_eq!(
        at(body["items"][0]["excluded_at"].as_str().unwrap()),
        at("2026-12-03T00:00:00Z")
    );
    let cursor = body["next_cursor"].as_str().unwrap();
    let (ids, body) = list(&app.server, &format!("?limit=2&cursor={cursor}")).await;
    assert_eq!(ids, [oldest]);
    assert_eq!(body["next_cursor"], Value::Null);

    for limit in [0, 501] {
        assert_error(
            &app.server.get(&format!("{EXCLUDE}?limit={limit}")).await,
            StatusCode::BAD_REQUEST,
            "request.invalidQuery",
        );
    }
}

#[sqlx::test]
async fn excluded_survives_trash_and_restore(pool: PgPool) {
    let app = media_app(&pool, Role::Owner).await;
    let id = photo(&pool, app.user.id).await;
    exclude(&app.server, &[id]).await;
    assert_eq!(list(&app.server, "").await.0, [id]);

    app.server
        .delete(&format!("/api/assets/{id}"))
        .add_header(XRW, XRW_VALUE)
        .await
        .assert_status(StatusCode::NO_CONTENT);
    assert!(list(&app.server, "").await.0.is_empty());

    app.server
        .post(&format!("/api/assets/{id}/restore"))
        .add_header(XRW, XRW_VALUE)
        .await
        .assert_status_ok();
    assert_eq!(list(&app.server, "").await.0, [id]);
    assert!(is_excluded(&app.server, id).await);
}

#[sqlx::test]
async fn roles(pool: PgPool) {
    let app = media_app(&pool, Role::Owner).await;
    let id = photo(&pool, app.user.id).await;
    let (family, _) = app.login_as("kid", Role::Family).await;
    let (guardian, _) = app.login_as("dad", Role::Guardian).await;

    for path in [EXCLUDE, REMOVE] {
        assert_error(
            &post(&family, path, &[id]).await,
            StatusCode::FORBIDDEN,
            "auth.forbidden",
        );
    }
    for server in [&family, &guardian] {
        assert_error(
            &server.get(EXCLUDE).await,
            StatusCode::FORBIDDEN,
            "auth.forbidden",
        );
    }
    for server in [&guardian, &app.server] {
        exclude(server, &[id]).await;
        post(server, REMOVE, &[id])
            .await
            .assert_status(StatusCode::NO_CONTENT);
    }
    list(&app.server, "").await;
}
