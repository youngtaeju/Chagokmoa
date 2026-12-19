use std::time::Duration;

use tokio::{sync::watch, task::JoinHandle};

use crate::{
    assets::trash, auth::session, error::AppResult, frames, media::orphans, notifications,
    state::AppState, uploads,
};

// 하루 1회. 데이터 디스크(HDD) 순회 빈도 최소화. 만료 판정은 조회 시점에도 적용.
const INTERVAL: Duration = Duration::from_secs(24 * 3600);
/// 고아 파일 판정 유예. 진행 중 업로드·finalize 와의 경합 방지.
const ORPHAN_GRACE: Duration = Duration::from_secs(24 * 3600);
/// 알림 보관 기간. `updated_at` 기준.
const NOTIFICATION_RETENTION_DAYS: i32 = 90;

/// 정리 작업 1회 실행. 단계별 독립(에러는 단계마다 기록 후 다음 단계 진행). 반환은 첫 에러.
pub async fn run_once(state: &AppState) -> AppResult<()> {
    let steps = [
        (
            "expired sessions",
            session::delete_expired(&state.pool).await,
        ),
        (
            "expired uploads",
            uploads::queries::delete_expired(state).await,
        ),
        (
            "expired frame pairings",
            frames::queries::delete_expired_pending(&state.pool).await,
        ),
        ("expired trash", trash::purge_expired(state).await),
        (
            "old notifications",
            notifications::queries::delete_older_than(&state.pool, NOTIFICATION_RETENTION_DAYS)
                .await,
        ),
        (
            "orphan files",
            orphans::sweep(state, ORPHAN_GRACE).await.map(|report| {
                if report != orphans::SweepReport::default() {
                    tracing::info!(
                        temp_removed = report.temp_removed,
                        derivatives_removed = report.derivatives_removed,
                        originals_moved = report.originals_moved,
                        "orphan file sweep finished"
                    );
                }
                // 건수는 위에서 개별 기록. 단계 공통 로그 생략.
                0
            }),
        ),
    ];
    let mut first_err = None;
    for (step, result) in steps {
        match result {
            Ok(0) => {}
            Ok(count) => tracing::info!(step, count, "maintenance step removed rows"),
            Err(err) => {
                tracing::error!(step, %err, "maintenance step failed");
                first_err.get_or_insert(err);
            }
        }
    }
    first_err.map_or(Ok(()), Err)
}

/// 기동 직후 1회, 이후 하루마다 `run_once`. 종료 신호 시 즉시 반환.
pub fn spawn(state: AppState, mut shutdown: watch::Receiver<bool>) -> JoinHandle<()> {
    tokio::spawn(async move {
        loop {
            // 에러는 단계별로 run_once 가 기록.
            let _ = run_once(&state).await;
            tokio::select! {
                _ = tokio::time::sleep(INTERVAL) => {}
                // 송신측 드롭도 종료로 간주.
                _ = shutdown.wait_for(|stop| *stop) => break,
            }
        }
    })
}
