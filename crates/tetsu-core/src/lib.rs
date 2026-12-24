//! Every rule about workouts, records and stats lives here (decision 4).
//!
//! No async, no AWS, no HTTP and no clock: time is always passed in. `make boundary`
//! fails if this crate depends on tokio, axum, hyper, lambda or aws.
//!
//! The pieces, in the order a save uses them:
//! 1. [`validate`] checks and normalises an incoming [`Workout`].
//! 2. [`Stats::rebuild_before`] (or the current [`Stats`] on the fast path) gives the
//!    history that came *before* this workout (PLAN § Records).
//! 3. [`summarize`] compares the workout with that history.
//! 4. [`Stats::apply`] / [`Stats::rebuild`] fold the workout into the running stats.
//!
//! [`ProgressPoint::of`] boils a workout down to what the Progress charts need.
//! [`validate_custom_exercise`] does step 1 for an exercise someone made themselves, and
//! [`validate_routine`] for a routine.

mod custom;
mod metrics;
mod model;
mod progress;
mod routine;
mod stats;
mod summary;
mod validate;

pub use custom::{
    CustomExercise, CustomExerciseError, Equipment, Region, validate_custom_exercise,
};
pub use metrics::{epley, exercise_volume, volume};
pub use model::{
    ExerciseEntry, ExerciseId, ExerciseIdError, RecordKind, RecordValue, SetEntry, Workout,
};
pub use progress::{ExercisePoint, ProgressPoint};
pub use routine::{Routine, RoutineError, validate_routine};
pub use stats::{ExerciseStats, Stats};
pub use summary::{PerExercise, RecordHit, Summary, summarize};
pub use validate::{ValidationError, validate};
