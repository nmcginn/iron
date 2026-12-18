//! Per-user stats: what the pre-fill and the records are judged against (PLAN § Records).

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use time::OffsetDateTime;
use uuid::Uuid;

use crate::metrics::{ExerciseBests, volume};
use crate::model::{ExerciseId, RecordValue, SetEntry, Workout};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Stats {
    pub workouts: u32,
    pub best_workout_volume_lb: Option<RecordValue>,
    /// A `BTreeMap` so the stored JSON is byte-stable.
    pub exercises: BTreeMap<ExerciseId, ExerciseStats>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ExerciseStats {
    pub times_done: u32,
    /// The `started_at` of the most recent workout containing this exercise.
    #[serde(with = "time::serde::rfc3339")]
    pub last_done_at: OffsetDateTime,
    pub last_workout_id: Uuid,
    /// Every set from that workout, in order. The client pre-fills the next session from it.
    pub last_sets: Vec<SetEntry>,
    pub heaviest_lb: Option<RecordValue>,
    pub best_e1rm_lb: Option<RecordValue>,
    pub best_volume_lb: Option<RecordValue>,
    pub most_reps: Option<RecordValue>,
}

impl Default for Stats {
    /// A brand-new account: zero workouts, no records.
    fn default() -> Self {
        Self {
            workouts: 0,
            best_workout_volume_lb: None,
            exercises: BTreeMap::new(),
        }
    }
}

/// Take `candidate` only if it is strictly greater than what is there. A tie keeps the
/// earlier workout, because a tie is not a record.
fn raise(slot: &mut Option<RecordValue>, candidate: Option<f64>, workout_id: Uuid) {
    if let Some(value) = candidate
        && slot.as_ref().is_none_or(|best| value > best.value)
    {
        *slot = Some(RecordValue { value, workout_id });
    }
}

impl Stats {
    /// Fold in one workout that is **newer than everything already counted**. Stats built
    /// this way equal [`Stats::rebuild`] over the same workouts (a property test checks it).
    pub fn apply(&mut self, w: &Workout) {
        self.workouts += 1;
        let vol = volume(w);
        raise(
            &mut self.best_workout_volume_lb,
            (vol > 0.0).then_some(vol),
            w.id,
        );

        for entry in &w.exercises {
            let bests = ExerciseBests::of(entry);
            let s = self
                .exercises
                .entry(entry.exercise_id.clone())
                .or_insert_with(|| ExerciseStats {
                    times_done: 0,
                    last_done_at: w.started_at,
                    last_workout_id: w.id,
                    last_sets: Vec::new(),
                    heaviest_lb: None,
                    best_e1rm_lb: None,
                    best_volume_lb: None,
                    most_reps: None,
                });
            s.times_done += 1;
            s.last_done_at = w.started_at;
            s.last_workout_id = w.id;
            s.last_sets.clone_from(&entry.sets);
            raise(&mut s.heaviest_lb, bests.heaviest_lb, w.id);
            raise(&mut s.best_e1rm_lb, bests.e1rm_lb, w.id);
            raise(&mut s.best_volume_lb, bests.volume_lb, w.id);
            raise(&mut s.most_reps, bests.reps.map(f64::from), w.id);
        }
    }

    /// Stats from scratch, in `(started_at, id)` order whatever order `workouts` is in.
    /// The `(started_at, id)` of the latest workout these stats count, or `None` when empty.
    ///
    /// Every counted workout has at least one exercise, and each exercise remembers the
    /// last workout it appeared in, so the maximum over exercises is the latest workout.
    /// The API uses this to tell a plain "log a new workout" (incremental update) from a
    /// back-dated one (rebuild) without reading any workouts (PLAN § Storage).
    #[must_use]
    pub fn latest_sort_key(&self) -> Option<(OffsetDateTime, Uuid)> {
        self.exercises
            .values()
            .map(|s| (s.last_done_at, s.last_workout_id))
            .max()
    }

    #[must_use]
    pub fn rebuild(workouts: &[Workout]) -> Self {
        Self::rebuild_from(workouts.iter())
    }

    /// The stats a workout should be judged against: everything that started **before**
    /// `target`, never `target` itself (so editing an old workout compares it with what came
    /// before it, not after) and never a stale copy of it under the same id.
    #[must_use]
    pub fn rebuild_before(workouts: &[Workout], target: &Workout) -> Self {
        let key = target.sort_key();
        Self::rebuild_from(
            workouts
                .iter()
                .filter(|w| w.id != target.id && w.sort_key() < key),
        )
    }

    fn rebuild_from<'a>(workouts: impl Iterator<Item = &'a Workout>) -> Self {
        let mut ordered: Vec<&Workout> = workouts.collect();
        ordered.sort_by_key(|w| w.sort_key());
        let mut stats = Self::default();
        for w in ordered {
            stats.apply(w);
        }
        stats
    }
}
