//! The storage seam. Handlers talk to this trait; `MemoryStore` backs tests and
//! `make run`, and `DynamoStore` (M8) backs the deployed Lambda.

use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use tetsu_core::{CustomExercise, ExerciseId, Routine, Stats, Summary, Workout};
use uuid::Uuid;

#[derive(Debug, thiserror::Error)]
pub enum StoreError {
    /// Someone else got there first: from `commit`, the stats `version` moved since it was
    /// read; from `put_share`, another account holds the link.
    #[error("a stored condition no longer holds")]
    Conflict,
    /// Anything else. The text goes to the logs only.
    #[error("{0}")]
    Backend(String),
}

/// A workout together with the summary snapshot taken when it was saved (PLAN § Records).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct StoredWorkout {
    pub workout: Workout,
    pub summary: Summary,
}

/// What a public link leads to.
#[derive(Debug, Clone, PartialEq)]
pub struct Shared {
    pub stored: StoredWorkout,
    /// The owner's own exercises that this workout uses, and no others. One that was deleted
    /// is missing.
    pub custom_exercises: Vec<CustomExercise>,
}

/// Everything a person has logged or made, in the shape `GET /api/export` sends it.
#[derive(Debug, Default, PartialEq, Serialize)]
pub struct Export {
    pub workouts: Vec<Workout>,
    pub custom_exercises: Vec<CustomExercise>,
    pub routines: Vec<Routine>,
}

impl StoredWorkout {
    /// Ids of the exercises in this workout that its owner made themselves.
    pub fn custom_exercise_ids(&self) -> impl Iterator<Item = &ExerciseId> {
        self.workout
            .exercises
            .iter()
            .map(|e| &e.exercise_id)
            .filter(|id| id.is_custom())
    }
}

/// What a save or delete needs to read first, in one round trip so the deployed store can
/// keep to one query per request (priority 3).
#[derive(Debug, Clone)]
pub struct Loaded {
    pub stats: Stats,
    /// 0 for a user who has never saved anything.
    pub version: u64,
    pub existing: Option<StoredWorkout>,
}

/// The one write a request makes. It carries the stats too, so the workout and the stats
/// land together or not at all. A crash can never leave a counted-but-missing workout, or
/// a stored workout that the stats never saw, so an idempotent retry always repairs.
#[derive(Debug, Clone, Copy)]
pub enum Change<'a> {
    Put(&'a StoredWorkout),
    Delete(Uuid),
}

#[async_trait]
pub trait Store: Send + Sync {
    /// Stats, their version and the workout with this id (if any).
    async fn load(&self, user: &str, id: Uuid) -> Result<Loaded, StoreError>;

    /// `(Stats::default(), 0)` for a new user.
    async fn get_stats(&self, user: &str) -> Result<(Stats, u64), StoreError>;

    async fn get_workout(&self, user: &str, id: Uuid) -> Result<Option<StoredWorkout>, StoreError>;

    /// The workout, and whether this user has turned its public link on (PLAN § Sharing).
    async fn get_workout_with_share(
        &self,
        user: &str,
        id: Uuid,
    ) -> Result<Option<(StoredWorkout, bool)>, StoreError>;

    /// Turns the public link for `id` on, pointing at this user's workout. Doing it again
    /// changes nothing. [`StoreError::Conflict`] when another account holds the link. The
    /// caller checks that the workout exists.
    async fn put_share(&self, user: &str, id: Uuid) -> Result<(), StoreError>;

    /// Turns the link off if it is this user's. With no link, or someone else's, there is
    /// nothing to do and that is `Ok`.
    async fn delete_share(&self, user: &str, id: Uuid) -> Result<(), StoreError>;

    /// The workout behind a public link. `None` if it was never shared, is no longer shared,
    /// or was deleted; callers can't tell which, and neither may the public.
    async fn get_shared(&self, id: Uuid) -> Result<Option<Shared>, StoreError>;

    /// Every exercise this user made, in no promised order.
    async fn list_custom_exercises(&self, user: &str) -> Result<Vec<CustomExercise>, StoreError>;

    /// Creates or replaces.
    async fn put_custom_exercise(
        &self,
        user: &str,
        exercise: &CustomExercise,
    ) -> Result<(), StoreError>;

    /// Deleting a missing one is `Ok`. Workouts that use it are left alone.
    async fn delete_custom_exercise(&self, user: &str, id: &ExerciseId) -> Result<(), StoreError>;

    /// Every routine this user made, in no promised order.
    async fn list_routines(&self, user: &str) -> Result<Vec<Routine>, StoreError>;

    /// Creates or replaces.
    async fn put_routine(&self, user: &str, routine: &Routine) -> Result<(), StoreError>;

    /// Deleting a missing one is `Ok`.
    async fn delete_routine(&self, user: &str, id: Uuid) -> Result<(), StoreError>;

    /// Up to `limit` workouts, newest id first (UUIDv7 ids sort by creation), starting
    /// strictly after `after` when given.
    async fn list_workouts(
        &self,
        user: &str,
        limit: usize,
        after: Option<Uuid>,
    ) -> Result<Vec<StoredWorkout>, StoreError>;

    /// Every workout the user has, for the rebuild path.
    async fn all_workouts(&self, user: &str) -> Result<Vec<Workout>, StoreError>;

    /// Everything this user has, in no promised order (PLAN § Export). All of it or an error:
    /// a file with a workout quietly missing would be found out only when it is needed.
    async fn export(&self, user: &str) -> Result<Export, StoreError>;

    /// Applies `change` and stores `stats` as version `expected_version + 1`, but only if
    /// the stored version is still `expected_version`; otherwise [`StoreError::Conflict`]
    /// and nothing changes. Deleting a missing workout still stores the stats.
    async fn commit(
        &self,
        user: &str,
        change: Change<'_>,
        stats: &Stats,
        expected_version: u64,
    ) -> Result<(), StoreError>;
}
