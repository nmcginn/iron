//! One workout as a point on the Progress charts (PLAN § Progress). The numbers come from the
//! same functions as records, so a chart can never disagree with one.

use serde::Serialize;
use time::OffsetDateTime;

use crate::metrics::{ExerciseBests, volume};
use crate::model::{ExerciseEntry, ExerciseId, Workout, lb};

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ProgressPoint {
    #[serde(with = "time::serde::rfc3339")]
    pub started_at: OffsetDateTime,
    #[serde(serialize_with = "lb::serialize")]
    pub volume_lb: f64,
    pub exercises: Vec<ExercisePoint>,
}

/// `None` means the same as in [`crate::ExerciseStats`]: no set that counts for that record.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ExercisePoint {
    pub exercise_id: ExerciseId,
    pub set_count: usize,
    #[serde(serialize_with = "lb::serialize_opt")]
    pub heaviest_lb: Option<f64>,
    #[serde(serialize_with = "lb::serialize_opt")]
    pub best_e1rm_lb: Option<f64>,
    pub most_reps: Option<u32>,
}

impl ProgressPoint {
    #[must_use]
    pub fn of(w: &Workout) -> Self {
        Self {
            started_at: w.started_at,
            volume_lb: volume(w),
            exercises: w.exercises.iter().map(ExercisePoint::of).collect(),
        }
    }
}

impl ExercisePoint {
    fn of(e: &ExerciseEntry) -> Self {
        let bests = ExerciseBests::of(e);
        Self {
            exercise_id: e.exercise_id.clone(),
            set_count: e.sets.len(),
            heaviest_lb: bests.heaviest_lb,
            best_e1rm_lb: bests.e1rm_lb,
            most_reps: bests.reps,
        }
    }
}
