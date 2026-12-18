//! Every limit in PLAN § API, enforced in one place. Messages are written for the person
//! whose save just failed: they name the field and say what to change.

use std::collections::HashSet;

use time::{Duration, UtcOffset};

use crate::metrics::round_to_tenth;
use crate::model::Workout;

pub const MAX_EXERCISES: usize = 30;
pub const MAX_SETS: usize = 30;
pub const MAX_WEIGHT_LB: f64 = 1000.0;
pub const MAX_REPS: u32 = 100;
pub const MAX_NOTES_CHARS: usize = 2000;
pub const MAX_DURATION_HOURS: i64 = 12;

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum ValidationError {
    #[error("This workout has no exercises. Add at least one exercise with a logged set.")]
    NoExercises,
    #[error(
        "A workout can have at most 30 exercises, and this one has {0}. Split it into two workouts."
    )]
    TooManyExercises(usize),
    #[error(
        "Exercise {0} appears twice. Each exercise can only be in a workout once; combine its sets."
    )]
    DuplicateExercise(String),
    #[error("Exercise {0} has no sets. Remove it or log at least one set.")]
    NoSets(String),
    #[error("Exercise {exercise_id} has {count} sets, but 30 is the most. Remove some sets.")]
    TooManySets { exercise_id: String, count: usize },
    #[error("Exercise {exercise_id}, set {set}: the weight must be a number from 0 to 1000 lb.")]
    BadWeight { exercise_id: String, set: usize },
    #[error("Exercise {exercise_id}, set {set}: reps must be a whole number from 1 to 100.")]
    BadReps { exercise_id: String, set: usize },
    #[error(
        "The workout ends before it starts (ended_at is earlier than started_at). Check the clock on this device."
    )]
    EndsBeforeStart,
    #[error("The workout lasts more than 12 hours. Check the start and end times.")]
    TooLong,
    #[error("Notes are {0} characters long; the limit is 2000. Shorten them.")]
    NotesTooLong(usize),
}

/// Check a workout and return it normalised: weights rounded to 0.1 lb and both timestamps
/// in UTC.
///
/// # Errors
/// Returns the first [`ValidationError`] found, in the order of the checks above.
pub fn validate(mut w: Workout) -> Result<Workout, ValidationError> {
    if w.exercises.is_empty() {
        return Err(ValidationError::NoExercises);
    }
    if w.exercises.len() > MAX_EXERCISES {
        return Err(ValidationError::TooManyExercises(w.exercises.len()));
    }

    let mut seen = HashSet::new();
    for e in &mut w.exercises {
        let id = e.exercise_id.to_string();
        if !seen.insert(id.clone()) {
            return Err(ValidationError::DuplicateExercise(id));
        }
        if e.sets.is_empty() {
            return Err(ValidationError::NoSets(id));
        }
        if e.sets.len() > MAX_SETS {
            return Err(ValidationError::TooManySets {
                exercise_id: id,
                count: e.sets.len(),
            });
        }
        for (i, s) in e.sets.iter_mut().enumerate() {
            let set = i + 1;
            // NaN fails both comparisons, so `contains` rejects it as well as ±inf.
            if !s.weight_lb.is_finite() || !(0.0..=MAX_WEIGHT_LB).contains(&s.weight_lb) {
                return Err(ValidationError::BadWeight {
                    exercise_id: id,
                    set,
                });
            }
            if !(1..=MAX_REPS).contains(&s.reps) {
                return Err(ValidationError::BadReps {
                    exercise_id: id,
                    set,
                });
            }
            s.weight_lb = round_to_tenth(s.weight_lb);
        }
    }

    w.started_at = w.started_at.to_offset(UtcOffset::UTC);
    w.ended_at = w.ended_at.to_offset(UtcOffset::UTC);
    if w.ended_at < w.started_at {
        return Err(ValidationError::EndsBeforeStart);
    }
    if w.ended_at - w.started_at > Duration::hours(MAX_DURATION_HOURS) {
        return Err(ValidationError::TooLong);
    }

    let notes_chars = w.notes.chars().count();
    if notes_chars > MAX_NOTES_CHARS {
        return Err(ValidationError::NotesTooLong(notes_chars));
    }
    Ok(w)
}
