mod common;

use axum::http::StatusCode;
use axum_test::{TestResponse, TestServer};
use chagokmoa::{maintenance, state::AppState, users::Role};
use common::{XRW, XRW_VALUE, assert_error, server_as, test_config, test_server};
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

const COOKIE: &str = "cgm_frame";

/// 액자 쪽 클라이언트. 쿠키는 이 서버에만 저장.
async fn start_pairing(pool: &PgPool) -> (TestServer, Value) {
    let device = test_server(pool.clone()).await;
    let res = device.post("/api/frame/pairing").await;
    res.assert_status(StatusCode::CREATED);
    (device, res.json())
}

async fn approve(owner: &TestServer, code: &str, name: &str) -> TestResponse {
    owner
        .post("/api/frames")
        .add_header(XRW, XRW_VALUE)
        .json(&json!({ "code": code, "name": name }))
        .await
}

/// `scope` 의 필드를 합쳐 보내는 승인.
async fn approve_scoped(owner: &TestServer, code: &str, scope: Value) -> TestResponse {
    let mut body = scope;
    body["code"] = json!(code);
    body["name"] = json!("거실");
    owner
        .post("/api/frames")
        .add_header(XRW, XRW_VALUE)
        .json(&body)
        .await
}

async fn connected(pool: &PgPool, owner: &TestServer, name: &str) -> (TestServer, Value) {
    let (device, pairing) = start_pairing(pool).await;
    let res = approve(owner, pairing["code"].as_str().expect("code"), name).await;
    res.assert_status(StatusCode::CREATED);
    (device, res.json())
}

async fn expire_all_pending(pool: &PgPool) {
    sqlx::query!(
        "UPDATE frames SET pairing_expires_at = now() - interval '1 minute'
         WHERE approved_at IS NULL"
    )
    .execute(pool)
    .await
    .expect("expire");
}

async fn pending_count(pool: &PgPool) -> i64 {
    sqlx::query_scalar!(r#"SELECT count(*) AS "n!" FROM frames WHERE approved_at IS NULL"#)
        .fetch_one(pool)
        .await
        .expect("count")
}

fn settings_body() -> Value {
    json!({
        "scope": "all",
        "baby_ids": [],
        "album_id": null,
        "interval_seconds": 60,
        "night_enabled": false,
        "night_start": "21:30",
        "night_end": "06:15",
        "show_info": false,
        "blur_fill": true,
        "show_videos": false,
    })
}

async fn patch(owner: &TestServer, id: &str, body: Value) -> TestResponse {
    owner
        .patch(&format!("/api/frames/{id}"))
        .add_header(XRW, XRW_VALUE)
        .json(&body)
        .await
}

#[sqlx::test]
async fn pairing_flow(pool: PgPool) {
    let (owner, _) = server_as(&pool, "mom", Role::Owner).await;
    let device = test_server(pool.clone()).await;

    let res = device.post("/api/frame/pairing").await;
    res.assert_status(StatusCode::CREATED);
    let code = res.json::<Value>()["code"]
        .as_str()
        .expect("code")
        .to_string();
    assert!(
        code.len() == 6 && code.bytes().all(|b| b.is_ascii_digit()),
        "{code}"
    );
    assert_eq!(res.cookie(COOKIE).http_only(), Some(true));

    let state: Value = device.get("/api/frame/state").await.json();
    assert_eq!(state["status"], "pending");
    assert_eq!(state["code"], code);
    assert!(state.get("version").is_none());

    let res = approve(&owner, &code, "  할머니 댁 ").await;
    res.assert_status(StatusCode::CREATED);
    let frame: Value = res.json();
    assert_eq!(frame["name"], "할머니 댁");

    let res = device.get("/api/frame/state").await;
    res.assert_status_ok();
    let state: Value = res.json();
    assert_eq!(state["status"], "active");
    assert_eq!(state["name"], "할머니 댁");
    let s = &state["settings"];
    assert_eq!(s["scope"], "all");
    assert_eq!(s["interval_seconds"], 30);
    assert_eq!(s["night_enabled"], true);
    assert_eq!(s["night_start"], "22:00");
    assert_eq!(s["night_end"], "07:00");
    assert_eq!(s["show_info"], true);
    assert_eq!(state["utc_offset_minutes"], 540);
    assert_eq!(state["locale"], "ko");
    assert!(state["server_now"].is_string());
    assert_eq!(state["version"], env!("CARGO_PKG_VERSION"));
    // 쿠키 재발급으로 수명 연장.
    assert_eq!(
        res.cookie(COOKIE).max_age().map(|d| d.whole_days()),
        Some(400)
    );

    let list: Value = owner.get("/api/frames").await.json();
    assert_eq!(list["frames"].as_array().expect("frames").len(), 1);
    assert_eq!(list["frames"][0]["id"], frame["id"]);
}

#[sqlx::test]
async fn connected_device_cannot_start_pairing(pool: PgPool) {
    let (owner, _) = server_as(&pool, "mom", Role::Owner).await;
    let (device, _) = connected(&pool, &owner, "거실").await;
    let res = device.post("/api/frame/pairing").await;
    assert_error(&res, StatusCode::CONFLICT, "frame.alreadyConnected");
    device.get("/api/frame/state").await.assert_status_ok();
}

#[sqlx::test]
async fn code_single_use(pool: PgPool) {
    let (owner, _) = server_as(&pool, "mom", Role::Owner).await;
    let (_, pairing) = start_pairing(&pool).await;
    let code = pairing["code"].as_str().expect("code");
    approve(&owner, code, "하나")
        .await
        .assert_status(StatusCode::CREATED);
    let res = approve(&owner, code, "둘").await;
    assert_error(&res, StatusCode::NOT_FOUND, "frame.codeNotFound");
    let code_left = sqlx::query_scalar!("SELECT pairing_code FROM frames")
        .fetch_one(&pool)
        .await
        .expect("row");
    assert_eq!(code_left, None);
}

#[sqlx::test]
async fn concurrent_approvals_only_one_wins(pool: PgPool) {
    let (owner, _) = server_as(&pool, "mom", Role::Owner).await;
    let (_, pairing) = start_pairing(&pool).await;
    let code = pairing["code"].as_str().expect("code");
    let (a, b) = tokio::join!(approve(&owner, code, "a"), approve(&owner, code, "b"));
    let mut statuses = [a.status_code(), b.status_code()];
    statuses.sort();
    assert_eq!(statuses, [StatusCode::CREATED, StatusCode::NOT_FOUND]);
}

#[sqlx::test]
async fn unknown_code_and_bad_name(pool: PgPool) {
    let (owner, _) = server_as(&pool, "mom", Role::Owner).await;
    let (_, pairing) = start_pairing(&pool).await;
    let res = approve(&owner, "000000x", "이름").await;
    assert_error(&res, StatusCode::NOT_FOUND, "frame.codeNotFound");
    let code = pairing["code"].as_str().expect("code");
    for name in [" ".repeat(3), "가".repeat(51)] {
        let res = approve(&owner, code, &name).await;
        assert_error(&res, StatusCode::BAD_REQUEST, "frame.nameInvalid");
    }
    // 이름 오류로 코드가 소모되지 않음.
    approve(&owner, code, &"가".repeat(50))
        .await
        .assert_status(StatusCode::CREATED);
}

#[sqlx::test]
async fn expired_code(pool: PgPool) {
    let (owner, _) = server_as(&pool, "mom", Role::Owner).await;
    let (kept, _) = connected(&pool, &owner, "남는 액자").await;
    let (device, pairing) = start_pairing(&pool).await;
    expire_all_pending(&pool).await;

    let res = approve(&owner, pairing["code"].as_str().expect("code"), "늦음").await;
    assert_error(&res, StatusCode::NOT_FOUND, "frame.codeNotFound");
    let res = device.get("/api/frame/state").await;
    assert_error(&res, StatusCode::UNAUTHORIZED, "frame.notConnected");

    let state = AppState::new(pool.clone(), test_config());
    maintenance::run_once(&state).await.expect("run_once");
    assert_eq!(pending_count(&pool).await, 0);
    let total = sqlx::query_scalar!(r#"SELECT count(*) AS "n!" FROM frames"#)
        .fetch_one(&pool)
        .await
        .expect("count");
    assert_eq!(total, 1);
    kept.get("/api/frame/state").await.assert_status_ok();
}

#[sqlx::test]
async fn pending_limit(pool: PgPool) {
    let mut devices = Vec::new();
    for _ in 0..20 {
        devices.push(start_pairing(&pool).await.0);
    }
    let extra = test_server(pool.clone()).await;
    let res = extra.post("/api/frame/pairing").await;
    assert_error(&res, StatusCode::CONFLICT, "frame.tooManyPending");

    // 같은 쿠키의 재요청은 이전 대기 행 교체. 행 수 유지.
    let res = devices[0].post("/api/frame/pairing").await;
    res.assert_status(StatusCode::CREATED);
    assert_eq!(pending_count(&pool).await, 20);
    let after: Value = devices[0].get("/api/frame/state").await.json();
    assert_eq!(after["status"], "pending");
    assert_eq!(after["code"], res.json::<Value>()["code"]);

    // 한 행 만료되면 다시 가능.
    sqlx::query!(
        "UPDATE frames SET pairing_expires_at = now() - interval '1 minute'
         WHERE id = (SELECT id FROM frames ORDER BY id LIMIT 1)"
    )
    .execute(&pool)
    .await
    .expect("expire one");
    extra
        .post("/api/frame/pairing")
        .await
        .assert_status(StatusCode::CREATED);
    assert_eq!(pending_count(&pool).await, 20);
}

#[sqlx::test]
async fn concurrent_pairing_respects_limit(pool: PgPool) {
    let mut servers = Vec::new();
    for _ in 0..25 {
        servers.push(test_server(pool.clone()).await);
    }
    let results = futures_util::future::join_all(
        servers
            .iter()
            .map(|s| async move { s.post("/api/frame/pairing").await }),
    )
    .await;
    let created = results
        .iter()
        .filter(|r| r.status_code() == StatusCode::CREATED)
        .count();
    assert_eq!(created, 20);
    assert_eq!(pending_count(&pool).await, 20);
}

#[sqlx::test]
async fn delete_disconnects(pool: PgPool) {
    let (owner, _) = server_as(&pool, "mom", Role::Owner).await;
    let (device, frame) = connected(&pool, &owner, "안방").await;
    let id = frame["id"].as_str().expect("id");

    owner
        .delete(&format!("/api/frames/{id}"))
        .add_header(XRW, XRW_VALUE)
        .await
        .assert_status(StatusCode::NO_CONTENT);

    let res = device.get("/api/frame/state").await;
    assert_error(&res, StatusCode::UNAUTHORIZED, "frame.notConnected");
    owner.get("/api/auth/me").await.assert_status_ok();
    let res = owner
        .delete(&format!("/api/frames/{id}"))
        .add_header(XRW, XRW_VALUE)
        .await;
    assert_error(&res, StatusCode::NOT_FOUND, "frame.notFound");
}

#[sqlx::test]
async fn pending_row_is_not_listed_or_manageable(pool: PgPool) {
    let (owner, _) = server_as(&pool, "mom", Role::Owner).await;
    start_pairing(&pool).await;
    let list: Value = owner.get("/api/frames").await.json();
    assert_eq!(list["frames"], json!([]));
    let id = sqlx::query_scalar!("SELECT id FROM frames")
        .fetch_one(&pool)
        .await
        .expect("id");
    let res = owner
        .delete(&format!("/api/frames/{id}"))
        .add_header(XRW, XRW_VALUE)
        .await;
    assert_error(&res, StatusCode::NOT_FOUND, "frame.notFound");
    let res = patch(&owner, &id.to_string(), json!({ "name": "x" })).await;
    assert_error(&res, StatusCode::NOT_FOUND, "frame.notFound");
}

#[sqlx::test]
async fn credentials_do_not_mix(pool: PgPool) {
    let (owner, _) = server_as(&pool, "mom", Role::Owner).await;
    let (device, _) = connected(&pool, &owner, "거실").await;

    for path in [
        "/api/auth/me",
        "/api/assets",
        "/api/settings",
        "/api/frames",
    ] {
        let res = device.get(path).await;
        assert_eq!(res.status_code(), StatusCode::UNAUTHORIZED, "{path}");
    }
    let res = owner.get("/api/frame/state").await;
    assert_error(&res, StatusCode::UNAUTHORIZED, "frame.notConnected");

    // Bearer 세션 토큰도 액자 자격이 아님.
    let session = owner
        .post("/api/auth/login")
        .json(&json!({ "username": "mom", "password": common::PASSWORD }))
        .await
        .cookie("cgm_session");
    let bare = common::test_server_without_cookies(pool.clone()).await;
    let res = bare
        .get("/api/frame/state")
        .authorization_bearer(session.value())
        .await;
    assert_error(&res, StatusCode::UNAUTHORIZED, "frame.notConnected");
}

#[sqlx::test]
async fn guardian_manages_frames(pool: PgPool) {
    let (owner, _) = server_as(&pool, "mom", Role::Owner).await;
    let (_, by_owner) = connected(&pool, &owner, "거실").await;
    let (guardian, _) = server_as(&pool, "dad", Role::Guardian).await;
    let (_, by_guardian) = connected(&pool, &guardian, "안방").await;

    let list = guardian.get("/api/frames").await;
    list.assert_status_ok();
    let list: Value = list.json();
    assert_eq!(list["frames"], json!([by_owner, by_guardian]));

    // 관리자가 연결한 액자도 수정과 연결 끊기 가능.
    let id = by_owner["id"].as_str().expect("id");
    let renamed = patch(&guardian, id, json!({ "name": "주방" })).await;
    renamed.assert_status_ok();
    assert_eq!(renamed.json::<Value>()["name"], "주방");
    guardian
        .delete(&format!("/api/frames/{id}"))
        .add_header(XRW, XRW_VALUE)
        .await
        .assert_status(StatusCode::NO_CONTENT);
}

#[sqlx::test]
async fn family_forbidden(pool: PgPool) {
    let (owner, _) = server_as(&pool, "mom", Role::Owner).await;
    let (_, frame) = connected(&pool, &owner, "거실").await;
    let id = frame["id"].as_str().expect("id").to_string();
    let (family, _) = server_as(&pool, "aunt", Role::Family).await;
    family
        .get("/api/frames")
        .await
        .assert_status(StatusCode::FORBIDDEN);
    approve(&family, "123456", "x")
        .await
        .assert_status(StatusCode::FORBIDDEN);
    patch(&family, &id, json!({ "name": "x" }))
        .await
        .assert_status(StatusCode::FORBIDDEN);
    family
        .delete(&format!("/api/frames/{id}"))
        .add_header(XRW, XRW_VALUE)
        .await
        .assert_status(StatusCode::FORBIDDEN);
}

async fn make_baby(pool: &PgPool, name: &str) -> Uuid {
    sqlx::query_scalar!(
        "INSERT INTO babies (id, name, birth_date) VALUES (gen_random_uuid(), $1, '2026-01-01')
         RETURNING id",
        name,
    )
    .fetch_one(pool)
    .await
    .expect("baby")
}

async fn make_album(pool: &PgPool, owner: Uuid) -> Uuid {
    sqlx::query_scalar!(
        "INSERT INTO albums (id, name, created_by) VALUES (gen_random_uuid(), '앨범', $1)
         RETURNING id",
        owner,
    )
    .fetch_one(pool)
    .await
    .expect("album")
}

fn with(patch: Value) -> Value {
    let mut s = settings_body();
    for (k, v) in patch.as_object().expect("obj") {
        s[k] = v.clone();
    }
    json!({ "settings": s })
}

#[sqlx::test]
async fn settings_validation(pool: PgPool) {
    let (owner, user) = server_as(&pool, "mom", Role::Owner).await;
    let (device, frame) = connected(&pool, &owner, "거실").await;
    let id = frame["id"].as_str().expect("id");
    let baby = make_baby(&pool, "하나").await;
    let album = make_album(&pool, user.id).await;
    let ghost = Uuid::now_v7();

    let bad = [
        with(json!({ "interval_seconds": 15 })),
        with(json!({ "night_start": "7:00" })),
        with(json!({ "night_end": "25:00" })),
        with(json!({ "scope": "babies", "baby_ids": [] })),
        with(json!({ "scope": "babies", "baby_ids": [ghost] })),
        with(json!({ "scope": "babies", "baby_ids": [baby], "album_id": album })),
        with(json!({ "scope": "album", "album_id": null })),
        with(json!({ "scope": "album", "album_id": ghost })),
        with(json!({ "scope": "album", "album_id": album, "baby_ids": [baby] })),
        with(json!({ "scope": "all", "baby_ids": [baby] })),
    ];
    for body in bad {
        let res = patch(&owner, id, body.clone()).await;
        assert_error(&res, StatusCode::BAD_REQUEST, "frame.settingsInvalid");
    }
    let res = patch(&owner, id, json!({ "name": " " })).await;
    assert_error(&res, StatusCode::BAD_REQUEST, "frame.nameInvalid");
    // 실패한 변경은 반영되지 않음.
    let state: Value = device.get("/api/frame/state").await.json();
    assert_eq!(state["name"], "거실");
    assert_eq!(state["settings"]["interval_seconds"], 30);

    let mut body = with(json!({}));
    body["name"] = json!("  침실 ");
    patch(&owner, id, body).await.assert_status_ok();
    let state: Value = device.get("/api/frame/state").await.json();
    assert_eq!(state["name"], "침실");
    assert_eq!(state["settings"], settings_body());
    let list: Value = owner.get("/api/frames").await.json();
    assert_eq!(list["frames"][0]["settings"], settings_body());

    let body = with(json!({ "scope": "babies", "baby_ids": [baby, baby] }));
    patch(&owner, id, body).await.assert_status_ok();
    let state: Value = device.get("/api/frame/state").await.json();
    assert_eq!(state["settings"]["scope"], "babies");
    assert_eq!(state["settings"]["baby_ids"], json!([baby]));

    let body = with(json!({ "scope": "album", "album_id": album }));
    patch(&owner, id, body).await.assert_status_ok();
    let state: Value = device.get("/api/frame/state").await.json();
    assert_eq!(state["settings"]["baby_ids"], json!([]));
    assert_eq!(state["settings"]["album_id"], json!(album));

    let res = patch(&owner, &ghost.to_string(), json!({})).await;
    assert_error(&res, StatusCode::NOT_FOUND, "frame.notFound");
}

/// 기본 설정에 범위만 바꾼 값.
fn default_settings_with(scope: &str, baby_ids: Value, album_id: Value) -> Value {
    json!({
        "scope": scope,
        "baby_ids": baby_ids,
        "album_id": album_id,
        "interval_seconds": 30,
        "night_enabled": true,
        "night_start": "22:00",
        "night_end": "07:00",
        "show_info": true,
        "blur_fill": true,
        "show_videos": false,
    })
}

#[sqlx::test]
async fn approve_with_scope(pool: PgPool) {
    let (owner, user) = server_as(&pool, "mom", Role::Owner).await;
    let baby = make_baby(&pool, "하나").await;
    let album = make_album(&pool, user.id).await;

    for (body, expected) in [
        (
            json!({ "scope": "babies", "baby_ids": [baby, baby] }),
            default_settings_with("babies", json!([baby]), Value::Null),
        ),
        (
            json!({ "scope": "album", "album_id": album }),
            default_settings_with("album", json!([]), json!(album)),
        ),
    ] {
        let (device, pairing) = start_pairing(&pool).await;
        let code = pairing["code"].as_str().expect("code");
        let res = approve_scoped(&owner, code, body).await;
        res.assert_status(StatusCode::CREATED);
        assert_eq!(res.json::<Value>()["settings"], expected);
        let state: Value = device.get("/api/frame/state").await.json();
        assert_eq!(state["settings"], expected);
    }
}

/// 옛 관리 화면은 범위를 보내지 않음.
#[sqlx::test]
async fn approve_without_scope_is_all(pool: PgPool) {
    let (owner, _) = server_as(&pool, "mom", Role::Owner).await;
    let (device, frame) = connected(&pool, &owner, "거실").await;
    let expected = default_settings_with("all", json!([]), Value::Null);
    assert_eq!(frame["settings"], expected);
    let state: Value = device.get("/api/frame/state").await.json();
    assert_eq!(state["settings"], expected);
}

#[sqlx::test]
async fn approve_bad_scope_keeps_code(pool: PgPool) {
    let (owner, _) = server_as(&pool, "mom", Role::Owner).await;
    let baby = make_baby(&pool, "하나").await;
    let ghost = Uuid::now_v7();
    let (device, pairing) = start_pairing(&pool).await;
    let code = pairing["code"].as_str().expect("code");

    for body in [
        json!({ "scope": "babies", "baby_ids": [] }),
        json!({ "scope": "album" }),
        json!({ "scope": "all", "baby_ids": [baby] }),
        // 범위 생략은 전체와 같은 검사.
        json!({ "baby_ids": [baby] }),
        json!({ "scope": "babies", "baby_ids": [baby, ghost] }),
        json!({ "scope": "album", "album_id": ghost }),
    ] {
        let res = approve_scoped(&owner, code, body).await;
        assert_error(&res, StatusCode::BAD_REQUEST, "frame.settingsInvalid");
        let state: Value = device.get("/api/frame/state").await.json();
        assert_eq!(state["status"], "pending");
        assert_eq!(state["code"], code);
    }

    let body = json!({ "scope": "babies", "baby_ids": [baby] });
    let res = approve_scoped(&owner, code, body).await;
    res.assert_status(StatusCode::CREATED);
    assert_eq!(res.json::<Value>()["settings"]["baby_ids"], json!([baby]));
}

#[sqlx::test]
async fn approve_wrong_code_with_missing_target(pool: PgPool) {
    let (owner, _) = server_as(&pool, "mom", Role::Owner).await;
    let body = json!({ "scope": "album", "album_id": Uuid::now_v7() });
    let res = approve_scoped(&owner, "000000x", body).await;
    assert_error(&res, StatusCode::NOT_FOUND, "frame.codeNotFound");
    // 조합 오류는 코드보다 먼저 검사.
    let res = approve_scoped(&owner, "000000x", json!({ "scope": "album" })).await;
    assert_error(&res, StatusCode::BAD_REQUEST, "frame.settingsInvalid");
}

#[sqlx::test]
async fn deleted_targets_keep_scope(pool: PgPool) {
    let (owner, user) = server_as(&pool, "mom", Role::Owner).await;
    let (device, frame) = connected(&pool, &owner, "거실").await;
    let id = frame["id"].as_str().expect("id");
    let album = make_album(&pool, user.id).await;
    let baby = make_baby(&pool, "하나").await;

    let body = with(json!({ "scope": "album", "album_id": album }));
    patch(&owner, id, body).await.assert_status_ok();
    sqlx::query!("DELETE FROM albums WHERE id = $1", album)
        .execute(&pool)
        .await
        .expect("delete album");
    let state: Value = device.get("/api/frame/state").await.json();
    assert_eq!(state["settings"]["scope"], "album");
    assert_eq!(state["settings"]["album_id"], Value::Null);
    // 설정 없이 이름만 바꾸는 요청은 성공.
    let res = patch(&owner, id, json!({ "name": "새 이름" })).await;
    res.assert_status_ok();
    assert_eq!(res.json::<Value>()["settings"]["scope"], "album");

    let body = with(json!({ "scope": "babies", "baby_ids": [baby] }));
    patch(&owner, id, body).await.assert_status_ok();
    sqlx::query!("DELETE FROM babies WHERE id = $1", baby)
        .execute(&pool)
        .await
        .expect("delete baby");
    let state: Value = device.get("/api/frame/state").await.json();
    assert_eq!(state["settings"]["scope"], "babies");
    assert_eq!(state["settings"]["baby_ids"], json!([]));
}

#[sqlx::test]
async fn blur_fill_defaults_on_and_saves(pool: PgPool) {
    let (owner, _) = server_as(&pool, "mom", Role::Owner).await;
    let (device, frame) = connected(&pool, &owner, "거실").await;
    let id = frame["id"].as_str().expect("id");
    assert_eq!(frame["settings"]["blur_fill"], true);
    let state: Value = device.get("/api/frame/state").await.json();
    assert_eq!(state["settings"]["blur_fill"], true);

    let res = patch(&owner, id, with(json!({ "blur_fill": false }))).await;
    res.assert_status_ok();
    assert_eq!(res.json::<Value>()["settings"]["blur_fill"], false);
    let list: Value = owner.get("/api/frames").await.json();
    assert_eq!(list["frames"][0]["settings"]["blur_fill"], false);
    let state: Value = device.get("/api/frame/state").await.json();
    assert_eq!(state["settings"]["blur_fill"], false);
}

#[sqlx::test]
async fn show_videos_defaults_off_and_saves(pool: PgPool) {
    let (owner, _) = server_as(&pool, "mom", Role::Owner).await;
    let (device, frame) = connected(&pool, &owner, "거실").await;
    let id = frame["id"].as_str().expect("id");
    assert_eq!(frame["settings"]["show_videos"], false);

    let res = patch(&owner, id, with(json!({ "show_videos": true }))).await;
    res.assert_status_ok();
    assert_eq!(res.json::<Value>()["settings"]["show_videos"], true);
    let state: Value = device.get("/api/frame/state").await.json();
    assert_eq!(state["settings"]["show_videos"], true);

    // 옛 관리 화면은 보내지 않음.
    let mut body = with(json!({}));
    body["settings"]
        .as_object_mut()
        .expect("settings")
        .remove("show_videos");
    let res = patch(&owner, id, body).await;
    res.assert_status_ok();
    assert_eq!(res.json::<Value>()["settings"]["show_videos"], false);
}

/// 옛 관리 화면은 `blur_fill` 을 보내지 않음.
#[sqlx::test]
async fn settings_without_blur_fill_are_accepted(pool: PgPool) {
    let (owner, _) = server_as(&pool, "mom", Role::Owner).await;
    let (device, frame) = connected(&pool, &owner, "거실").await;
    let id = frame["id"].as_str().expect("id");
    patch(&owner, id, with(json!({ "blur_fill": false })))
        .await
        .assert_status_ok();

    let mut body = with(json!({}));
    body["settings"]
        .as_object_mut()
        .expect("settings")
        .remove("blur_fill");
    let res = patch(&owner, id, body).await;
    res.assert_status_ok();
    assert_eq!(res.json::<Value>()["settings"]["blur_fill"], true);
    let state: Value = device.get("/api/frame/state").await.json();
    assert_eq!(state["settings"]["blur_fill"], true);
}

#[sqlx::test]
async fn state_updates_last_seen(pool: PgPool) {
    let (owner, _) = server_as(&pool, "mom", Role::Owner).await;
    let (device, frame) = connected(&pool, &owner, "거실").await;
    let id: Uuid = frame["id"].as_str().expect("id").parse().expect("uuid");
    sqlx::query!(
        "UPDATE frames SET last_seen_at = now() - interval '1 day' WHERE id = $1",
        id
    )
    .execute(&pool)
    .await
    .expect("age");

    device.get("/api/frame/state").await.assert_status_ok();

    let recent = sqlx::query_scalar!(
        r#"SELECT last_seen_at > now() - interval '1 minute' AS "r!" FROM frames WHERE id = $1"#,
        id
    )
    .fetch_one(&pool)
    .await
    .expect("row");
    assert!(recent);
}

/// 승인이 행 잠금을 쥔 채 커밋되는 동안 들어온 재발급은 대기 행을 만들지 않고 409.
#[sqlx::test]
async fn pairing_after_concurrent_approval_conflicts(pool: PgPool) {
    let (device, pairing) = start_pairing(&pool).await;
    let code = pairing["code"].as_str().expect("code").to_string();
    let mut tx = pool.begin().await.expect("tx");
    sqlx::query!(
        "SELECT id FROM frames WHERE pairing_code = $1 FOR UPDATE",
        code
    )
    .fetch_one(&mut *tx)
    .await
    .expect("lock");

    let request = device.post("/api/frame/pairing");
    let release = async {
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
        sqlx::query!(
            "UPDATE frames SET approved_at = now(), name = 'a', pairing_code = NULL,
                               pairing_expires_at = NULL
             WHERE pairing_code = $1",
            code
        )
        .execute(&mut *tx)
        .await
        .expect("approve");
        tx.commit().await.expect("commit");
    };
    let (res, ()) = tokio::join!(request, release);
    assert_error(&res, StatusCode::CONFLICT, "frame.alreadyConnected");
    assert_eq!(pending_count(&pool).await, 0);
}
