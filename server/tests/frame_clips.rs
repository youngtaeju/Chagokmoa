mod common;

use std::path::{Path, PathBuf};

use axum::http::StatusCode;
use chagokmoa::{
    app::build_router,
    frames::clips,
    jobs::{self, Job, worker},
    media::{
        storage,
        video::{make_clip, probe},
    },
    users::Role,
};
use common::{AssetSeed, MediaApp, XRW, XRW_VALUE, insert_asset, media_app, upload_bytes};
use serde_json::{Value, json};
use sqlx::PgPool;
use tempfile::TempDir;
use tokio::process::Command;
use uuid::Uuid;

fn fixture(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures")
        .join(name)
}

/// 소리 있는 시험 영상.
async fn sample(path: &Path, size: &str, rate: u32, secs: u32) {
    let status = Command::new("ffmpeg")
        .args(["-v", "error", "-y", "-f", "lavfi", "-i"])
        .arg(format!("testsrc=size={size}:rate={rate}:duration={secs}"))
        .args(["-f", "lavfi", "-i"])
        .arg(format!("sine=duration={secs}"))
        .args(["-c:v", "libx264", "-preset", "ultrafast"])
        .args(["-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest"])
        .arg(path)
        .status()
        .await
        .unwrap();
    assert!(status.success());
}

async fn frame_rate(path: &Path) -> String {
    let out = Command::new("ffprobe")
        .args(["-v", "error", "-select_streams", "v:0"])
        .args(["-show_entries", "stream=avg_frame_rate", "-of", "csv=p=0"])
        .arg(path)
        .output()
        .await
        .unwrap();
    String::from_utf8(out.stdout).unwrap().trim().to_string()
}

#[tokio::test]
async fn clip_is_small_silent_and_bounded() {
    let dir = TempDir::new().unwrap();
    let src = dir.path().join("src.mp4");
    let dst = dir.path().join("clip.mp4");
    sample(&src, "1920x1080", 60, 33).await;
    let info = probe(&src).await.unwrap();
    make_clip(&src, &dst, 1_500, &info).await.unwrap();

    let p = probe(&dst).await.unwrap();
    assert_eq!((p.width, p.height), (1280, 720));
    assert_eq!(p.video_codec, "h264");
    assert_eq!(p.pix_fmt.as_deref(), Some("yuv420p"));
    assert_eq!(p.audio_codec, None);
    let d = p.duration_ms.unwrap();
    assert!((29_900..=30_100).contains(&d), "duration {d}");
    assert_eq!(frame_rate(&dst).await, "30/1");
}

#[tokio::test]
async fn clip_keeps_small_size_low_rate_and_rotation() {
    let dir = TempDir::new().unwrap();
    let src = dir.path().join("src.mp4");
    let dst = dir.path().join("clip.mp4");
    sample(&src, "160x120", 24, 2).await;
    let info = probe(&src).await.unwrap();
    make_clip(&src, &dst, 0, &info).await.unwrap();
    let p = probe(&dst).await.unwrap();
    assert_eq!((p.width, p.height), (160, 120));
    assert_eq!(frame_rate(&dst).await, "24/1");

    let src = fixture("clip-hevc.mov");
    let info = probe(&src).await.unwrap();
    make_clip(&src, &dst, 0, &info).await.unwrap();
    let p = probe(&dst).await.unwrap();
    assert_eq!((p.width, p.height), (120, 160));
}

async fn finalize(app: &MediaApp, name: &str) -> Uuid {
    finalize_bytes(app, &std::fs::read(fixture(name)).unwrap(), name).await
}

async fn finalize_bytes(app: &MediaApp, bytes: &[u8], name: &str) -> Uuid {
    let upload = upload_bytes(app, bytes, name).await;
    let res = app
        .server
        .post(&format!("/api/uploads/{upload}/finalize"))
        .add_header(XRW, XRW_VALUE)
        .json(&json!({}))
        .await;
    res.assert_status(StatusCode::CREATED);
    res.json::<Value>()["id"].as_str().unwrap().parse().unwrap()
}

async fn drain(app: &MediaApp) {
    while worker::run_next(&app.state).await.unwrap() {}
}

/// 승인된 액자. 영상 표시는 꺼짐.
async fn frame(app: &MediaApp) -> String {
    let device = axum_test::TestServer::builder()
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
    res.json::<Value>()["id"].as_str().unwrap().to_string()
}

async fn show_videos(app: &MediaApp, frame: &str, on: bool) {
    app.server
        .patch(&format!("/api/frames/{frame}"))
        .add_header(XRW, XRW_VALUE)
        .json(&json!({ "settings": {
            "scope": "all",
            "interval_seconds": 30,
            "night_enabled": false,
            "night_start": "22:00",
            "night_end": "07:00",
            "show_info": true,
            "show_videos": on,
        }}))
        .await
        .assert_status_ok();
}

async fn frame_clips(pool: &PgPool, id: Uuid) -> Option<i16> {
    sqlx::query_scalar!("SELECT frame_clips FROM assets WHERE id = $1", id)
        .fetch_one(pool)
        .await
        .unwrap()
}

async fn clip_jobs(pool: &PgPool, status: &str) -> i64 {
    sqlx::query_scalar::<_, i64>(
        "SELECT count(*) FROM jobs WHERE kind = 'make_frame_clips' AND status = $1::job_status",
    )
    .bind(status)
    .fetch_one(pool)
    .await
    .unwrap()
}

fn clip_path(app: &MediaApp, id: Uuid, n: u32) -> PathBuf {
    storage::derivative_dir(app.data.path(), id).join(format!("frame-{n}.mp4"))
}

#[sqlx::test]
async fn no_clips_until_a_frame_shows_videos(pool: PgPool) {
    let app = media_app(&pool, Role::Owner).await;
    let id = finalize(&app, "clip-hevc.mov").await;
    drain(&app).await;
    assert_eq!(frame_clips(&pool, id).await, None);
    assert_eq!(clips::enqueue_missing(&pool).await.unwrap(), 0);

    let frame = frame(&app).await;
    assert_eq!(clips::enqueue_missing(&pool).await.unwrap(), 0);

    // 켜면 기존 영상부터 만듦.
    show_videos(&app, &frame, true).await;
    assert_eq!(clip_jobs(&pool, "queued").await, 1);
    drain(&app).await;
    assert_eq!(frame_clips(&pool, id).await, Some(1));
    assert!(clip_path(&app, id, 1).exists());
    assert_eq!(clip_jobs(&pool, "queued").await, 0);

    // 켜져 있으면 새 영상도. 사진은 대상 아님.
    let id = finalize(&app, "clip-h264.mp4").await;
    let photo = finalize(&app, "plain.png").await;
    drain(&app).await;
    assert_eq!(frame_clips(&pool, id).await, Some(1));
    assert_eq!(frame_clips(&pool, photo).await, None);
}

#[sqlx::test]
async fn queued_clips_are_dropped_when_turned_off(pool: PgPool) {
    let app = media_app(&pool, Role::Owner).await;
    let id = finalize(&app, "clip-h264.mp4").await;
    drain(&app).await;
    let frame = frame(&app).await;
    show_videos(&app, &frame, true).await;
    show_videos(&app, &frame, false).await;
    drain(&app).await;
    assert_eq!(frame_clips(&pool, id).await, None);
    assert_eq!(clip_jobs(&pool, "failed").await, 0);
}

#[sqlx::test]
async fn regeneration_rebuilds_clips(pool: PgPool) {
    let app = media_app(&pool, Role::Owner).await;
    let frame = frame(&app).await;
    show_videos(&app, &frame, true).await;
    let id = finalize(&app, "clip-h264.mp4").await;
    drain(&app).await;
    std::fs::remove_file(clip_path(&app, id, 1)).unwrap();

    chagokmoa::media::regen::enqueue(&pool, app.data.path(), false)
        .await
        .unwrap();
    assert!(worker::run_next(&app.state).await.unwrap());
    // 새 폴더에는 아직 없음.
    assert_eq!(frame_clips(&pool, id).await, None);
    drain(&app).await;
    assert_eq!(frame_clips(&pool, id).await, Some(1));
    assert!(clip_path(&app, id, 1).exists());
}

/// 실패는 작업 행에만. 자산은 `ready` 그대로, 서버를 다시 시작하면 재시도.
#[sqlx::test]
async fn clip_failure_keeps_asset_ready(pool: PgPool) {
    let app = media_app(&pool, Role::Owner).await;
    let frame = frame(&app).await;
    let mut seed = AssetSeed::photo(app.user.id);
    seed.kind = "video";
    seed.original_path = "originals/2025/03/none.mp4".into();
    let id = insert_asset(&pool, seed).await;
    show_videos(&app, &frame, true).await;
    drain(&app).await;
    assert_eq!(frame_clips(&pool, id).await, None);
    assert_eq!(clip_jobs(&pool, "failed").await, 1);
    let status = sqlx::query_scalar::<_, String>("SELECT status::text FROM assets WHERE id = $1")
        .bind(id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(status, "ready");
    // 파생물 폴더를 만들어 두면 "없는 파생물만 재생성" 에서 빠짐.
    assert!(!storage::derivative_dir(app.data.path(), id).exists());

    assert_eq!(clips::enqueue_missing(&pool).await.unwrap(), 1);
    assert_eq!(clip_jobs(&pool, "failed").await, 0);
    assert_eq!(clips::enqueue_missing(&pool).await.unwrap(), 0);
}

/// 짧은 영상은 다른 작업이 모두 끝난 뒤. 방금 올린 영상은 밀린 영상보다 먼저.
#[sqlx::test]
async fn clips_yield_to_other_jobs(pool: PgPool) {
    let app = media_app(&pool, Role::Owner).await;
    let mut backlog = AssetSeed::photo(app.user.id);
    backlog.kind = "video";
    insert_asset(&pool, backlog).await;
    let frame = frame(&app).await;
    show_videos(&app, &frame, true).await;
    let fresh = Uuid::now_v7();
    clips::enqueue_for(&pool, fresh).await;
    jobs::enqueue(&pool, &Job::RegroupScenes).await.unwrap();

    let kinds = ["make_frame_clips", "regroup_scenes"];
    let mut order = vec![];
    while let Some(claimed) = jobs::claim(&pool, &kinds).await.unwrap() {
        order.push(claimed.job);
    }
    assert_eq!(order.len(), 3);
    assert_eq!(order[0], Job::RegroupScenes);
    assert_eq!(order[1], Job::MakeFrameClips { asset_id: fresh });
}

/// 소리가 영상보다 긴 파일. 영상이 없는 구간은 개수에서 제외.
#[sqlx::test]
async fn section_without_picture_is_not_counted(pool: PgPool) {
    let app = media_app(&pool, Role::Owner).await;
    let frame = frame(&app).await;
    show_videos(&app, &frame, true).await;
    let src = app.data.path().join("src.mp4");
    let status = Command::new("ffmpeg")
        .args(["-v", "error", "-f", "lavfi", "-i"])
        .arg("testsrc=size=64x48:rate=10:duration=40")
        .args(["-f", "lavfi", "-i", "sine=duration=100"])
        .args(["-c:v", "libx264", "-preset", "ultrafast"])
        .args(["-pix_fmt", "yuv420p", "-c:a", "aac"])
        .arg(&src)
        .status()
        .await
        .unwrap();
    assert!(status.success());
    let id = finalize_bytes(&app, &std::fs::read(&src).unwrap(), "a.mp4").await;
    drain(&app).await;
    assert_eq!(frame_clips(&pool, id).await, Some(2));
}

/// 20초 기준으로 만든 짧은 영상 중 길이가 달라지는 것만 다시 생성.
#[sqlx::test]
async fn migration_rebuilds_only_clips_cut_at_twenty_seconds(pool: PgPool) {
    let app = media_app(&pool, Role::Owner).await;
    let frame = frame(&app).await;
    show_videos(&app, &frame, true).await;
    let mut ids = vec![];
    for (duration_ms, clips) in [
        (Some(20_000), 1_i16),
        (Some(20_001), 1),
        (Some(70_000), 3),
        (None, 1),
    ] {
        let mut seed = AssetSeed::photo(app.user.id);
        seed.kind = "video";
        let id = insert_asset(&pool, seed).await;
        sqlx::query("UPDATE assets SET duration_ms = $2, frame_clips = $3 WHERE id = $1")
            .bind(id)
            .bind(duration_ms)
            .bind(clips)
            .execute(&pool)
            .await
            .unwrap();
        ids.push(id);
    }
    sqlx::raw_sql(include_str!("../migrations/0017_longer_frame_clips.sql"))
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(frame_clips(&pool, ids[0]).await, Some(1));
    for id in &ids[1..] {
        assert_eq!(frame_clips(&pool, *id).await, None);
    }
    assert_eq!(clips::enqueue_missing(&pool).await.unwrap(), 3);
}

#[sqlx::test]
async fn trashed_videos_are_not_queued(pool: PgPool) {
    let app = media_app(&pool, Role::Owner).await;
    let mut seed = AssetSeed::photo(app.user.id);
    seed.kind = "video";
    seed.deleted_at = Some(chrono::Utc::now());
    insert_asset(&pool, seed).await;
    let frame = frame(&app).await;
    show_videos(&app, &frame, true).await;
    assert_eq!(clip_jobs(&pool, "queued").await, 0);
}
