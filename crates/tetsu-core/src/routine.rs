//! Routines: a name and an ordered list of exercises (PLAN § Routines).

use std::collections::HashSet;

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::custom::{MAX_NAME_CHARS, on_one_line};
use crate::model::ExerciseId;
use crate::validate::MAX_EXERCISES;

/// It holds no sets or weights: starting one pre-fills from the last session, so it never goes
/// stale.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Routine {
    /// UUIDv7, made on the phone, so a retried save never makes a second one.
    pub id: Uuid,
    pub name: String,
    /// In the order they are done. An id may be of a custom exercise that has been deleted.
    pub exercise_ids: Vec<ExerciseId>,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum RoutineError {
    #[error("The routine has no name. Give it one.")]
    NoName,
    #[error("The name is {0} characters long; the limit is 60. Shorten it.")]
    NameTooLong(usize),
    #[error("The routine has no exercises. Add at least one.")]
    NoExercises,
    #[error("A routine can have at most 30 exercises, and this one has {0}. Remove some.")]
    TooManyExercises(usize),
    #[error("Exercise {0} is in the routine twice. Remove one of them.")]
    DuplicateExercise(String),
}

/// Check a routine and return it with its name on one line and without stray spaces.
///
/// # Errors
/// Returns the first [`RoutineError`] found.
pub fn validate_routine(mut r: Routine) -> Result<Routine, RoutineError> {
    r.name = on_one_line(&r.name);
    if r.name.is_empty() {
        return Err(RoutineError::NoName);
    }
    let chars = r.name.chars().count();
    if chars > MAX_NAME_CHARS {
        return Err(RoutineError::NameTooLong(chars));
    }
    if r.exercise_ids.is_empty() {
        return Err(RoutineError::NoExercises);
    }
    if r.exercise_ids.len() > MAX_EXERCISES {
        return Err(RoutineError::TooManyExercises(r.exercise_ids.len()));
    }
    let mut seen = HashSet::new();
    if let Some(twice) = r.exercise_ids.iter().find(|id| !seen.insert(*id)) {
        return Err(RoutineError::DuplicateExercise(twice.to_string()));
    }
    Ok(r)
}
