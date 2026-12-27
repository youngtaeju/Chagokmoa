//! 로그인 시도 제한. 아이디별 연속 실패를 메모리에만 기록, 재시작 시 초기화.
//! 없는 아이디도 똑같이 세어 계정 존재 비노출.

use std::{
    collections::HashMap,
    sync::{Mutex, MutexGuard},
    time::{Duration, Instant},
};

use super::validate::USERNAME_MAX_CHARS;

/// 막기 전 연속으로 검증하는 횟수.
pub const MAX_ATTEMPTS: u32 = 10;
/// 막는 시간. 막힌 동안의 시도로 늘어나지 않음(남의 계정을 계속 막아 두기 방지).
const BLOCK: Duration = Duration::from_secs(60);
/// 기억하는 아이디 수 상한.
const MAX_ENTRIES: usize = 10_000;

struct Entry {
    attempts: u32,
    /// 마지막으로 허용한 시도 시각. `MAX_ATTEMPTS` 번째부터 `BLOCK` 동안 거부.
    last: Instant,
}

impl Entry {
    fn blocked(&self, now: Instant) -> bool {
        self.attempts >= MAX_ATTEMPTS && now.duration_since(self.last) < BLOCK
    }

    fn expired(&self, now: Instant) -> bool {
        self.attempts >= MAX_ATTEMPTS && !self.blocked(now)
    }
}

/// 키는 소문자 아이디.
#[derive(Default)]
pub struct LoginThrottle(Mutex<HashMap<String, Entry>>);

impl LoginThrottle {
    fn entries(&self) -> MutexGuard<'_, HashMap<String, Entry>> {
        // 독점 구간에 패닉 없음. 오염돼도 값은 유효.
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// 비밀번호 검증 전에 시도 1회 기록(동시 요청으로 한도 우회 방지). 반환은 연속 몇 번째인지, 막혔으면 None.
    pub fn attempt(&self, username: &str, now: Instant) -> Option<u32> {
        // 존재할 수 없는 아이디. 긴 이름으로 메모리를 채우지 못하게 기록 생략.
        if username.chars().count() > USERNAME_MAX_CHARS {
            return Some(0);
        }
        let mut entries = self.entries();
        if let Some(entry) = entries.get_mut(username) {
            if entry.blocked(now) {
                return None;
            }
            if entry.expired(now) {
                entry.attempts = 0;
            }
            entry.attempts += 1;
            entry.last = now;
            return Some(entry.attempts);
        }
        if entries.len() >= MAX_ENTRIES {
            entries.retain(|_, e| !e.expired(now));
        }
        if entries.len() >= MAX_ENTRIES
            && let Some(oldest) = entries
                .iter()
                .min_by_key(|(_, e)| e.last)
                .map(|(name, _)| name.clone())
        {
            entries.remove(&oldest);
        }
        entries.insert(
            username.to_owned(),
            Entry {
                attempts: 1,
                last: now,
            },
        );
        Some(1)
    }

    /// 비밀번호 일치.
    pub fn clear(&self, username: &str) {
        self.entries().remove(username);
    }

    /// 서버 오류로 검증하지 못한 시도 취소.
    pub fn refund(&self, username: &str) {
        if let Some(entry) = self.entries().get_mut(username) {
            entry.attempts = entry.attempts.saturating_sub(1);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn secs(n: u64) -> Duration {
        Duration::from_secs(n)
    }

    fn block(throttle: &LoginThrottle, name: &str, now: Instant) {
        for n in 1..=MAX_ATTEMPTS {
            assert_eq!(throttle.attempt(name, now), Some(n));
        }
        assert_eq!(throttle.attempt(name, now), None);
    }

    #[test]
    fn blocks_for_a_minute_without_extension() {
        let (throttle, start) = (LoginThrottle::default(), Instant::now());
        block(&throttle, "mom", start);
        assert_eq!(throttle.attempt("dad", start), Some(1));
        for n in 1..60 {
            assert_eq!(throttle.attempt("mom", start + secs(n)), None);
        }
        // 60초 뒤 0 부터.
        block(&throttle, "mom", start + secs(60));
    }

    #[test]
    fn clear_and_refund() {
        let (throttle, now) = (LoginThrottle::default(), Instant::now());
        block(&throttle, "mom", now);
        throttle.refund("mom");
        assert_eq!(throttle.attempt("mom", now), Some(MAX_ATTEMPTS));
        throttle.clear("mom");
        assert_eq!(throttle.attempt("mom", now), Some(1));
        // 기록 없는 이름은 무시.
        throttle.refund("nobody");
        throttle.clear("nobody");
    }

    #[test]
    fn overlong_names_are_not_stored() {
        let (throttle, now) = (LoginThrottle::default(), Instant::now());
        for _ in 0..=MAX_ATTEMPTS {
            assert_eq!(throttle.attempt(&"a".repeat(33), now), Some(0));
        }
        assert!(throttle.entries().is_empty());
        block(&throttle, &"a".repeat(32), now);
    }

    #[test]
    fn entry_count_is_bounded() {
        let (throttle, start) = (LoginThrottle::default(), Instant::now());
        block(&throttle, "expired", start);
        throttle.attempt("oldest", start);
        for n in 2..MAX_ENTRIES {
            throttle.attempt(&format!("u{n}"), start + secs(1));
        }
        assert_eq!(throttle.entries().len(), MAX_ENTRIES);

        // 막는 시간이 끝난 항목 먼저, 다음은 가장 오래된 항목.
        throttle.attempt("new1", start + secs(60));
        assert!(!throttle.entries().contains_key("expired"));
        assert!(throttle.entries().contains_key("oldest"));
        throttle.attempt("new2", start + secs(60));
        assert!(!throttle.entries().contains_key("oldest"));
        assert_eq!(throttle.entries().len(), MAX_ENTRIES);
    }
}
