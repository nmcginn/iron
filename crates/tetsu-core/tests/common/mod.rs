//! Builders for tests. Ids and times are deterministic: no clock, no randomness.
#![allow(dead_code, clippy::expect_used)]

use tetsu_core::{ExerciseEntry, ExerciseId, SetEntry, Workout};
use time::{Duration, OffsetDateTime, format_description::well_known::Rfc3339};
use uuid::Uuid;

pub fn t(rfc3339: &str) -> OffsetDateTime {
    OffsetDateTime::parse(rfc3339, &Rfc3339).expect("test timestamp parses")
}

/// 2026-12-<day> at 17:00 UTC.
pub fn day(d: u8) -> OffsetDateTime {
    t(&format!("2026-12-{d:02}T17:00:00Z"))
}

pub fn id(n: u128) -> Uuid {
    Uuid::from_u128(n)
}

pub fn ex(id: &str) -> ExerciseId {
    ExerciseId::new(id).expect("test exercise id is valid")
}

pub fn set(weight_lb: f64, reps: u32) -> SetEntry {
    SetEntry { weight_lb, reps }
}

pub fn entry(exercise_id: &str, sets: &[(f64, u32)]) -> ExerciseEntry {
    ExerciseEntry {
        exercise_id: ex(exercise_id),
        sets: sets.iter().map(|&(w, r)| set(w, r)).collect(),
    }
}

/// A workout that started on `day(d)` and lasted an hour.
pub fn workout(n: u128, d: u8, exercises: Vec<ExerciseEntry>) -> Workout {
    Workout {
        id: id(n),
        started_at: day(d),
        ended_at: day(d) + Duration::hours(1),
        notes: String::new(),
        exercises,
    }
}

/// One exercise (`0007`) with the given sets.
pub fn simple(n: u128, d: u8, sets: &[(f64, u32)]) -> Workout {
    workout(n, d, vec![entry("0007", sets)])
}
