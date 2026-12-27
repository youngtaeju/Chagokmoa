//! 100일, 200일, 300일, 생일 알림.

use std::time::Duration;

use chrono::{Datelike, Months, NaiveDate};

use crate::{
    babies::Baby,
    error::AppResult,
    push::{
        PushKind, send,
        text::{Locale, t},
    },
    state::AppState,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SpecialDay {
    Days(i64),
    Birthday(i32),
}

/// 그날의 기념일. 태어난 날이 1일째, 2월 29일생은 평년 2월 28일. `web/src/lib/age.ts` 의 `specialDay` 와 같은 규칙.
pub fn special_day(birth: NaiveDate, date: NaiveDate) -> Option<SpecialDay> {
    let days = (date - birth).num_days() + 1;
    if matches!(days, 100 | 200 | 300) {
        return Some(SpecialDay::Days(days));
    }
    let years = date.year() - birth.year();
    let months = u32::try_from(years).ok().filter(|y| *y >= 1)? * 12;
    // 없는 날짜는 그 달 말일.
    (birth.checked_add_months(Months::new(months)) == Some(date))
        .then_some(SpecialDay::Birthday(years))
}

/// 그날 기념일인 아기. 순서 유지.
pub(super) fn on(babies: &[Baby], date: NaiveDate) -> Vec<(&Baby, SpecialDay)> {
    babies
        .iter()
        .filter_map(|b| special_day(b.birth_date, date).map(|day| (b, day)))
        .collect()
}

fn ordinal(n: i32) -> String {
    let suffix = match (n % 10, n % 100) {
        (_, 11..=13) => "th",
        (1, _) => "st",
        (2, _) => "nd",
        (3, _) => "rd",
        _ => "th",
    };
    format!("{n}{suffix}")
}

fn label(locale: Locale, day: SpecialDay) -> String {
    match day {
        SpecialDay::Days(n) => t(locale, "age.specialDays", &[("n", &n.to_string())]),
        SpecialDay::Birthday(n @ 1..=10) => t(locale, &format!("age.birthdayWord.{n}"), &[]),
        SpecialDay::Birthday(n) => t(
            locale,
            "age.birthdayN",
            &[("n", &n.to_string()), ("ordinal", &ordinal(n))],
        ),
    }
}

/// `key` 는 당일 또는 전날 문장. 여러 아기는 한 알림으로, 이동은 첫 아기 화면.
pub(super) async fn send(
    state: &AppState,
    key: &str,
    items: &[(&Baby, SpecialDay)],
    ttl: Duration,
) -> AppResult<()> {
    let Some((first, _)) = items.first() else {
        return Ok(());
    };
    let url = format!("/babies/{}", first.id);
    send::broadcast(state, PushKind::Anniversary, ttl, |locale| {
        let items: Vec<String> = items
            .iter()
            .map(|(baby, day)| {
                t(
                    locale,
                    "reminders.item",
                    &[("label", &label(locale, *day)), ("name", &baby.name)],
                )
            })
            .collect();
        (t(locale, key, &[("items", &items.join(", "))]), url.clone())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn special(birth: &str, date: &str) -> Option<SpecialDay> {
        special_day(birth.parse().unwrap(), date.parse().unwrap())
    }

    // `web/src/lib/age.test.ts` 와 같은 예시.
    #[test]
    fn special_days() {
        for (date, expected) in [
            ("2024-05-09", Some(SpecialDay::Days(100))),
            ("2024-08-17", Some(SpecialDay::Days(200))),
            ("2024-11-25", Some(SpecialDay::Days(300))),
            ("2025-01-31", Some(SpecialDay::Birthday(1))),
            ("2027-01-31", Some(SpecialDay::Birthday(3))),
            ("2024-05-08", None),
            ("2024-05-10", None),
            ("2024-01-31", None),
            ("2024-01-30", None),
            ("2023-01-31", None),
        ] {
            assert_eq!(special("2024-01-31", date), expected, "{date}");
        }
    }

    #[test]
    fn leap_day_birth_uses_feb_28_in_common_years() {
        for (date, expected) in [
            ("2025-02-28", Some(SpecialDay::Birthday(1))),
            ("2025-03-01", None),
            ("2028-02-28", None),
            ("2028-02-29", Some(SpecialDay::Birthday(4))),
        ] {
            assert_eq!(special("2024-02-29", date), expected, "{date}");
        }
    }

    #[test]
    fn labels() {
        for (day, ko, en) in [
            (SpecialDay::Days(100), "100일", "Day 100"),
            (SpecialDay::Birthday(1), "첫 생일", "1st birthday"),
            (SpecialDay::Birthday(10), "열 번째 생일", "10th birthday"),
            (SpecialDay::Birthday(11), "11번째 생일", "11th birthday"),
            (SpecialDay::Birthday(12), "12번째 생일", "12th birthday"),
            (SpecialDay::Birthday(13), "13번째 생일", "13th birthday"),
            (SpecialDay::Birthday(21), "21번째 생일", "21st birthday"),
            (SpecialDay::Birthday(22), "22번째 생일", "22nd birthday"),
            (SpecialDay::Birthday(23), "23번째 생일", "23rd birthday"),
            (SpecialDay::Birthday(111), "111번째 생일", "111th birthday"),
        ] {
            assert_eq!(label(Locale::Ko, day), ko);
            assert_eq!(label(Locale::En, day), en);
        }
    }
}
