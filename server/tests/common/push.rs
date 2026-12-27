//! 테스트용 푸시 서비스와 구독 기기.

use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};

use axum::{
    Router,
    body::Bytes,
    extract::State,
    http::{HeaderMap, StatusCode, Uri},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as B64};
use chagokmoa::{auth::session, push::queries as push_queries, users::User};
use serde_json::Value;
use sqlx::PgPool;
use uuid::Uuid;
use web_push_native::{Auth, decrypt, p256};

/// 가짜 푸시 서버가 받은 요청.
#[derive(Clone, Debug)]
pub struct Received {
    pub path: String,
    pub headers: HeaderMap,
    pub body: Vec<u8>,
}

/// 경로별 응답 코드(기본 201), 받은 요청 기록. `bump` 는 첫 요청 응답 전 그 알림 줄 count 1 증가.
#[derive(Clone, Default)]
pub struct Fake {
    pub received: Arc<Mutex<Vec<Received>>>,
    pub statuses: Arc<HashMap<&'static str, u16>>,
    pub bump: Arc<Mutex<Option<(PgPool, Uuid)>>>,
}

async fn fake_handler(
    State(fake): State<Fake>,
    uri: Uri,
    headers: HeaderMap,
    body: Bytes,
) -> StatusCode {
    let bump = fake.bump.lock().unwrap().take();
    if let Some((pool, id)) = bump {
        sqlx::query("UPDATE notifications SET count = count + 1 WHERE id = $1")
            .bind(id)
            .execute(&pool)
            .await
            .unwrap();
    }
    let path = uri.path().to_string();
    let status = fake.statuses.get(path.as_str()).copied().unwrap_or(201);
    fake.received.lock().unwrap().push(Received {
        path,
        headers,
        body: body.to_vec(),
    });
    StatusCode::from_u16(status).unwrap()
}

/// 임의 포트에 띄운 가짜 푸시 서버의 기준 주소.
pub async fn spawn_fake(fake: &Fake) -> String {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let app = Router::new()
        .fallback(fake_handler)
        .with_state(fake.clone());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    format!("http://{addr}")
}

impl Fake {
    pub fn received(&self) -> Vec<Received> {
        self.received.lock().unwrap().clone()
    }
}

/// 브라우저 쪽 키. 받은 본문 복호화용.
pub struct Device {
    secret: p256::SecretKey,
    auth: Auth,
}

impl Device {
    pub fn open(&self, r: &Received) -> Value {
        let plain = decrypt(r.body.clone(), &self.secret, &self.auth).unwrap();
        serde_json::from_slice(&plain).unwrap()
    }
}

/// 새 세션에 `endpoint` 구독 저장.
pub async fn subscribe(pool: &PgPool, user: &User, endpoint: &str) -> Device {
    let secret = p256::SecretKey::random(&mut p256::elliptic_curve::rand_core::OsRng);
    let auth: [u8; 16] = rand::random();
    let (_, session_id) = session::create(pool, user.id, None).await.unwrap();
    push_queries::replace(
        pool,
        session_id,
        endpoint,
        &B64.encode(secret.public_key().to_sec1_bytes()),
        &B64.encode(auth),
    )
    .await
    .unwrap();
    Device {
        secret,
        auth: Auth::clone_from_slice(&auth),
    }
}
