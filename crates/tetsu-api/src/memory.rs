//! In-memory store for tests and `make run`. State is lost when the process exits.

use std::collections::{BTreeMap, HashMap};
use std::sync::atomic::{AtomicUsize, Ordering};

use async_trait::async_trait;
use tetsu_core::{CustomExercise, ExerciseId, Routine, Stats, Workout};
use time::OffsetDateTime;
use tokio::sync::RwLock;
use uuid::Uuid;

use crate::store::{
    Change, Export, Loaded, Shared, Store, StoreError, StoredWorkout, lowest_id_since,
};

#[derive(Default)]
struct UserData {
    stats: Stats,
    version: u64,
    /// Keyed by id: `Uuid` orders bytewise, which is the creation order of UUIDv7.
    workouts: BTreeMap<Uuid, StoredWorkout>,
    custom_exercises: BTreeMap<ExerciseId, CustomExercise>,
    routines: BTreeMap<Uuid, Routine>,
}

#[derive(Default)]
pub struct MemoryStore {
    users: RwLock<HashMap<String, UserData>>,
    /// Workout id to the user who shared it. Like the real table, it outlives the workout.
    shares: RwLock<HashMap<Uuid, String>>,
    commits: AtomicUsize,
    forced_conflicts: AtomicUsize,
}

impl MemoryStore {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// How many commits have been applied. Tests use it to prove an idempotent re-PUT
    /// writes nothing.
    pub fn commit_count(&self) -> usize {
        self.commits.load(Ordering::SeqCst)
    }

    /// How many public links exist. Tests use it to prove sharing twice leaves one item.
    pub async fn share_count(&self) -> usize {
        self.shares.read().await.len()
    }

    /// Makes the next `n` commits fail with a version conflict, as if another device had
    /// saved in between. For tests of the retry path.
    pub fn force_conflicts(&self, n: usize) {
        self.forced_conflicts.store(n, Ordering::SeqCst);
    }
}

#[async_trait]
impl Store for MemoryStore {
    async fn load(&self, user: &str, id: Uuid) -> Result<Loaded, StoreError> {
        let users = self.users.read().await;
        Ok(match users.get(user) {
            Some(u) => Loaded {
                stats: u.stats.clone(),
                version: u.version,
                existing: u.workouts.get(&id).cloned(),
            },
            None => Loaded {
                stats: Stats::default(),
                version: 0,
                existing: None,
            },
        })
    }

    async fn get_stats(&self, user: &str) -> Result<(Stats, u64), StoreError> {
        let users = self.users.read().await;
        Ok(users
            .get(user)
            .map_or_else(|| (Stats::default(), 0), |u| (u.stats.clone(), u.version)))
    }

    async fn get_workout(&self, user: &str, id: Uuid) -> Result<Option<StoredWorkout>, StoreError> {
        let users = self.users.read().await;
        Ok(users.get(user).and_then(|u| u.workouts.get(&id).cloned()))
    }

    async fn get_workout_with_share(
        &self,
        user: &str,
        id: Uuid,
    ) -> Result<Option<(StoredWorkout, bool)>, StoreError> {
        let shared = self.shares.read().await.get(&id).is_some_and(|o| o == user);
        Ok(self.get_workout(user, id).await?.map(|w| (w, shared)))
    }

    async fn put_share(&self, user: &str, id: Uuid) -> Result<(), StoreError> {
        let mut shares = self.shares.write().await;
        if shares.get(&id).is_some_and(|owner| owner != user) {
            return Err(StoreError::Conflict);
        }
        shares.insert(id, user.to_owned());
        Ok(())
    }

    async fn delete_share(&self, user: &str, id: Uuid) -> Result<(), StoreError> {
        let mut shares = self.shares.write().await;
        if shares.get(&id).is_some_and(|owner| owner == user) {
            shares.remove(&id);
        }
        Ok(())
    }

    async fn get_shared(&self, id: Uuid) -> Result<Option<Shared>, StoreError> {
        let Some(owner) = self.shares.read().await.get(&id).cloned() else {
            return Ok(None);
        };
        let users = self.users.read().await;
        let Some(u) = users.get(&owner) else {
            return Ok(None);
        };
        Ok(u.workouts.get(&id).map(|stored| Shared {
            custom_exercises: stored
                .custom_exercise_ids()
                .filter_map(|id| u.custom_exercises.get(id).cloned())
                .collect(),
            stored: stored.clone(),
        }))
    }

    async fn list_custom_exercises(&self, user: &str) -> Result<Vec<CustomExercise>, StoreError> {
        let users = self.users.read().await;
        Ok(users
            .get(user)
            .map_or_else(Vec::new, |u| u.custom_exercises.values().cloned().collect()))
    }

    async fn put_custom_exercise(
        &self,
        user: &str,
        exercise: &CustomExercise,
    ) -> Result<(), StoreError> {
        let mut users = self.users.write().await;
        let u = users.entry(user.to_owned()).or_default();
        u.custom_exercises
            .insert(exercise.id.clone(), exercise.clone());
        Ok(())
    }

    async fn delete_custom_exercise(&self, user: &str, id: &ExerciseId) -> Result<(), StoreError> {
        if let Some(u) = self.users.write().await.get_mut(user) {
            u.custom_exercises.remove(id);
        }
        Ok(())
    }

    async fn list_routines(&self, user: &str) -> Result<Vec<Routine>, StoreError> {
        let users = self.users.read().await;
        Ok(users
            .get(user)
            .map_or_else(Vec::new, |u| u.routines.values().cloned().collect()))
    }

    async fn put_routine(&self, user: &str, routine: &Routine) -> Result<(), StoreError> {
        let mut users = self.users.write().await;
        let u = users.entry(user.to_owned()).or_default();
        u.routines.insert(routine.id, routine.clone());
        Ok(())
    }

    async fn delete_routine(&self, user: &str, id: Uuid) -> Result<(), StoreError> {
        if let Some(u) = self.users.write().await.get_mut(user) {
            u.routines.remove(&id);
        }
        Ok(())
    }

    async fn list_workouts(
        &self,
        user: &str,
        limit: usize,
        after: Option<Uuid>,
    ) -> Result<Vec<StoredWorkout>, StoreError> {
        let users = self.users.read().await;
        let Some(u) = users.get(user) else {
            return Ok(Vec::new());
        };
        Ok(u.workouts
            .iter()
            .rev()
            .filter(|(id, _)| after.is_none_or(|a| **id < a))
            .take(limit)
            .map(|(_, w)| w.clone())
            .collect())
    }

    async fn all_workouts(&self, user: &str) -> Result<Vec<Workout>, StoreError> {
        let users = self.users.read().await;
        Ok(users.get(user).map_or_else(Vec::new, |u| {
            u.workouts.values().map(|w| w.workout.clone()).collect()
        }))
    }

    async fn export(&self, user: &str) -> Result<Export, StoreError> {
        let users = self.users.read().await;
        Ok(users.get(user).map_or_else(Export::default, |u| Export {
            workouts: u.workouts.values().map(|w| w.workout.clone()).collect(),
            custom_exercises: u.custom_exercises.values().cloned().collect(),
            routines: u.routines.values().cloned().collect(),
        }))
    }

    async fn workouts_since(
        &self,
        user: &str,
        since: OffsetDateTime,
    ) -> Result<Vec<Workout>, StoreError> {
        let users = self.users.read().await;
        Ok(users.get(user).map_or_else(Vec::new, |u| {
            let recent = u.workouts.range(lowest_id_since(since)..);
            recent.map(|(_, w)| w.workout.clone()).collect()
        }))
    }

    async fn commit(
        &self,
        user: &str,
        change: Change<'_>,
        stats: &Stats,
        expected_version: u64,
    ) -> Result<(), StoreError> {
        let mut users = self.users.write().await;
        let current = users.get(user).map_or(0, |u| u.version);
        let forced = self
            .forced_conflicts
            .try_update(Ordering::SeqCst, Ordering::SeqCst, |n| n.checked_sub(1))
            .is_ok();
        if forced || current != expected_version {
            return Err(StoreError::Conflict);
        }
        let u = users.entry(user.to_owned()).or_default();
        match change {
            Change::Put(stored) => {
                u.workouts.insert(stored.workout.id, stored.clone());
            }
            Change::Delete(id) => {
                u.workouts.remove(&id);
            }
        }
        u.stats = stats.clone();
        u.version = expected_version + 1;
        self.commits.fetch_add(1, Ordering::SeqCst);
        Ok(())
    }
}
