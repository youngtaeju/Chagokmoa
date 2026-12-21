mod common;

use std::path::PathBuf;

use chagokmoa::{
    jobs::worker,
    media::{
        regen,
        signature::{self, SIG_LEN},
    },
    scenes, settings,
    users::Role,
};
use chrono::{DateTime, NaiveDate, Utc};
use common::{AssetSeed, MediaApp, XRW, XRW_VALUE, insert_asset, media_app, upload_bytes};
use image::{Rgb, RgbImage};
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

const RED: [u8; 3] = [200, 40, 40];
const BLUE: [u8; 3] = [40, 40, 200];
const GREEN: [u8; 3] = [40, 200, 40];
const GRAY: [u8; 3] = [128, 128, 128];

fn at(s: &str) -> DateTime<Utc> {
    s.parse().unwrap()
}

fn day(s: &str) -> NaiveDate {
    s.parse().unwrap()
}

fn sig(color: [u8; 3]) -> Vec<u8> {
    signature::compute(&RgbImage::from_pixel(64, 48, Rgb(color))).to_vec()
}

async fn set_tz(pool: &PgPool, tz: &str) {
    settings::queries::set(pool, "timezone", json!(tz))
        .await
        .unwrap();
}

/// 특징값 있는 ready 사진.
async fn photo(app: &MediaApp, taken_at: &str, color: [u8; 3]) -> Uuid {
    let id = insert_asset(
        &app.state.pool,
        AssetSeed {
            taken_at: at(taken_at),
            ..AssetSeed::photo(app.user.id)
        },
    )
    .await;
    set_sig(&app.state.pool, id, Some(sig(color))).await;
    id
}

async fn set_sig(pool: &PgPool, id: Uuid, sig: Option<Vec<u8>>) {
    sqlx::query!("UPDATE assets SET visual_sig = $2 WHERE id = $1", id, sig)
        .execute(pool)
        .await
        .unwrap();
}

async fn scene(pool: &PgPool, id: Uuid) -> Option<Uuid> {
    sqlx::query_scalar!("SELECT scene_id FROM assets WHERE id = $1", id)
        .fetch_one(pool)
        .await
        .unwrap()
}

#[sqlx::test(migrations = "./migrations")]
async fn same_day_similar_photos_share_scene(pool: PgPool) {
    let app = media_app(&pool, Role::Owner).await;
    set_tz(&pool, "UTC").await;
    let reds = [
        photo(&app, "2025-03-01T09:00:00Z", RED).await,
        photo(&app, "2025-03-01T09:01:00Z", RED).await,
        photo(&app, "2025-03-01T09:02:00Z", RED).await,
    ];
    let blue = photo(&app, "2025-03-01T09:03:00Z", BLUE).await;

    scenes::regroup_day(&pool, "UTC", day("2025-03-01"))
        .await
        .unwrap();

    let min = *reds.iter().min().unwrap();
    for id in reds {
        assert_eq!(scene(&pool, id).await, Some(min));
    }
    assert_eq!(scene(&pool, blue).await, Some(blue));
}

#[sqlx::test(migrations = "./migrations")]
async fn scenes_split_at_local_midnight(pool: PgPool) {
    let app = media_app(&pool, Role::Owner).await;
    set_tz(&pool, "Asia/Seoul").await;
    let before = photo(&app, "2025-03-01T14:50:00Z", RED).await;
    let after = photo(&app, "2025-03-01T15:10:00Z", RED).await;

    scenes::regroup_day(&pool, "Asia/Seoul", day("2025-03-01"))
        .await
        .unwrap();
    scenes::regroup_day(&pool, "Asia/Seoul", day("2025-03-02"))
        .await
        .unwrap();

    assert_eq!(scene(&pool, before).await, Some(before));
    assert_eq!(scene(&pool, after).await, Some(after));
}

#[sqlx::test(migrations = "./migrations")]
async fn photo_without_signature_keeps_null_scene(pool: PgPool) {
    let app = media_app(&pool, Role::Owner).await;
    let red = photo(&app, "2025-03-01T09:00:00Z", RED).await;
    let bare = photo(&app, "2025-03-01T09:01:00Z", RED).await;
    set_sig(&pool, bare, None).await;

    scenes::regroup_day(&pool, "UTC", day("2025-03-01"))
        .await
        .unwrap();

    assert_eq!(scene(&pool, red).await, Some(red));
    assert_eq!(scene(&pool, bare).await, None);
}

#[sqlx::test(migrations = "./migrations")]
async fn regroup_is_idempotent_and_shrinks(pool: PgPool) {
    let app = media_app(&pool, Role::Owner).await;
    let ids = [
        photo(&app, "2025-03-01T09:00:00Z", RED).await,
        photo(&app, "2025-03-01T09:01:00Z", RED).await,
        photo(&app, "2025-03-01T09:02:00Z", RED).await,
    ];
    let d = day("2025-03-01");
    scenes::regroup_day(&pool, "UTC", d).await.unwrap();
    let first: Vec<_> = scenes_of(&pool, &ids).await;
    scenes::regroup_day(&pool, "UTC", d).await.unwrap();
    assert_eq!(scenes_of(&pool, &ids).await, first);
    assert!(first.iter().all(|s| *s == Some(ids[0])));

    // 대표(최소 id)를 다른 날로 이동
    sqlx::query!(
        "UPDATE assets SET taken_at = $2 WHERE id = $1",
        ids[0],
        at("2025-03-05T09:00:00Z")
    )
    .execute(&pool)
    .await
    .unwrap();
    scenes::regroup_day(&pool, "UTC", d).await.unwrap();
    assert_eq!(scene(&pool, ids[1]).await, Some(ids[1]));
    assert_eq!(scene(&pool, ids[2]).await, Some(ids[1]));
}

async fn scenes_of(pool: &PgPool, ids: &[Uuid]) -> Vec<Option<Uuid>> {
    let mut out = Vec::new();
    for &id in ids {
        out.push(scene(pool, id).await);
    }
    out
}

#[sqlx::test(migrations = "./migrations")]
async fn videos_and_processing_are_ignored(pool: PgPool) {
    let app = media_app(&pool, Role::Owner).await;
    let red = photo(&app, "2025-03-01T09:00:00Z", RED).await;
    let video = insert_asset(
        &pool,
        AssetSeed {
            kind: "video",
            taken_at: at("2025-03-01T08:00:00Z"),
            ..AssetSeed::photo(app.user.id)
        },
    )
    .await;
    set_sig(&pool, video, Some(sig(RED))).await;
    let processing = insert_asset(
        &pool,
        AssetSeed {
            status: "processing",
            taken_at: at("2025-03-01T08:30:00Z"),
            ..AssetSeed::photo(app.user.id)
        },
    )
    .await;
    set_sig(&pool, processing, Some(sig(RED))).await;

    scenes::regroup_day(&pool, "UTC", day("2025-03-01"))
        .await
        .unwrap();

    assert_eq!(scene(&pool, red).await, Some(red));
    assert_eq!(scene(&pool, video).await, None);
    assert_eq!(scene(&pool, processing).await, None);
}

#[sqlx::test(migrations = "./migrations")]
async fn trashed_photos_still_group(pool: PgPool) {
    let app = media_app(&pool, Role::Owner).await;
    let trashed = insert_asset(
        &pool,
        AssetSeed {
            taken_at: at("2025-03-01T09:00:00Z"),
            deleted_at: Some(Utc::now()),
            ..AssetSeed::photo(app.user.id)
        },
    )
    .await;
    set_sig(&pool, trashed, Some(sig(RED))).await;
    let kept = photo(&app, "2025-03-01T09:01:00Z", RED).await;

    scenes::regroup_day(&pool, "UTC", day("2025-03-01"))
        .await
        .unwrap();

    let min = trashed.min(kept);
    assert_eq!(scene(&pool, trashed).await, Some(min));
    assert_eq!(scene(&pool, kept).await, Some(min));
}

#[sqlx::test(migrations = "./migrations")]
async fn large_day_finishes(pool: PgPool) {
    let app = media_app(&pool, Role::Owner).await;
    let colors = [RED, BLUE, GREEN, GRAY];
    let base = at("2025-03-01T00:00:00Z");
    let mut ids = Vec::new();
    for i in 0..320 {
        let id = insert_asset(
            &pool,
            AssetSeed {
                taken_at: base + chrono::Duration::minutes(i),
                ..AssetSeed::photo(app.user.id)
            },
        )
        .await;
        set_sig(&pool, id, Some(sig(colors[i as usize % 4]))).await;
        ids.push(id);
    }

    scenes::regroup_day(&pool, "UTC", day("2025-03-01"))
        .await
        .unwrap();

    let missing = sqlx::query_scalar!(
        r#"SELECT count(*) AS "n!" FROM assets WHERE id = ANY($1) AND scene_id IS NULL"#,
        &ids
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(missing, 0);
    assert_eq!(scenes::MAX_DAY, 300);
}

fn fixture(name: &str) -> Vec<u8> {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures")
        .join(name);
    std::fs::read(path).unwrap()
}

async fn ingest(app: &MediaApp, bytes: &[u8], filename: &str) -> Uuid {
    let upload = upload_bytes(app, bytes, filename).await;
    let res = app
        .server
        .post(&format!("/api/uploads/{upload}/finalize"))
        .add_header(XRW, XRW_VALUE)
        .json(&json!({}))
        .await;
    res.assert_status(axum::http::StatusCode::CREATED);
    res.json::<Value>()["id"].as_str().unwrap().parse().unwrap()
}

#[sqlx::test(migrations = "./migrations")]
async fn processed_upload_gets_signature_and_scene(pool: PgPool) {
    let app = media_app(&pool, Role::Guardian).await;
    let jpeg = fixture("orient6.jpg");
    // EOI 뒤 덧붙인 바이트. 디코드 결과는 같고 해시만 다름
    let mut other = jpeg.clone();
    other.extend_from_slice(b"chagokmoa");
    let a = ingest(&app, &jpeg, "a.jpg").await;
    let b = ingest(&app, &other, "b.jpg").await;
    assert!(worker::run_next(&app.state).await.unwrap());
    assert!(worker::run_next(&app.state).await.unwrap());

    let rows = sqlx::query!(
        r#"SELECT id, status::text AS "status!", visual_sig, scene_id FROM assets
           WHERE id = ANY($1) ORDER BY id"#,
        &[a, b][..]
    )
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(rows.len(), 2);
    for r in &rows {
        assert_eq!(r.status, "ready");
        assert_eq!(r.visual_sig.as_ref().map(Vec::len), Some(SIG_LEN));
        assert_eq!(r.scene_id, Some(a.min(b)));
    }
}

#[sqlx::test(migrations = "./migrations")]
async fn regen_restores_signature_and_scene(pool: PgPool) {
    let app = media_app(&pool, Role::Guardian).await;
    let jpeg = fixture("orient6.jpg");
    let mut other = jpeg.clone();
    other.extend_from_slice(b"chagokmoa");
    let a = ingest(&app, &jpeg, "a.jpg").await;
    let b = ingest(&app, &other, "b.jpg").await;
    assert!(worker::run_next(&app.state).await.unwrap());
    assert!(worker::run_next(&app.state).await.unwrap());
    sqlx::query!(
        "UPDATE assets SET visual_sig = NULL, scene_id = NULL WHERE id = ANY($1)",
        &[a, b][..]
    )
    .execute(&pool)
    .await
    .unwrap();

    regen::run(&app.state, a).await.unwrap();
    regen::run(&app.state, b).await.unwrap();

    let min = a.min(b);
    for id in [a, b] {
        assert_eq!(scene(&pool, id).await, Some(min));
    }
}
