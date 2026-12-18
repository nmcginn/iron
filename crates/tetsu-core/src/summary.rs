//! The end-of-workout summary: today's workout against everything before it.

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::metrics::{ExerciseBests, exercise_volume, to_tenths, volume};
use crate::model::{ExerciseEntry, ExerciseId, RecordKind, SetEntry, Workout, lb};
use crate::stats::Stats;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Summary {
    pub workout_id: Uuid,
    pub duration_s: u64,
    pub set_count: u32,
    pub rep_count: u32,
    #[serde(serialize_with = "lb::serialize")]
    pub volume_lb: f64,
    #[serde(serialize_with = "lb::serialize_opt")]
    pub previous_best_volume_lb: Option<f64>,
    pub is_volume_record: bool,
    pub records: Vec<RecordHit>,
    pub firsts: Vec<ExerciseId>,
    pub per_exercise: Vec<PerExercise>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RecordHit {
    pub exercise_id: ExerciseId,
    pub kind: RecordKind,
    #[serde(serialize_with = "lb::serialize")]
    pub value: f64,
    #[serde(serialize_with = "lb::serialize")]
    pub previous: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PerExercise {
    pub exercise_id: ExerciseId,
    #[serde(serialize_with = "lb::serialize")]
    pub volume_lb: f64,
    /// The heaviest set, and the one with more reps if weights tie (so for bodyweight
    /// exercises, the set with the most reps). The earliest set wins an exact tie.
    pub top_set: SetEntry,
}

/// Summarise `w` against `prior`, the stats of workouts that started **before** it
/// (build them with [`Stats::rebuild_before`], or pass the current stats when `w` is newest).
///
/// - A record needs a previous value to beat and a strictly greater new one. Ties are not records.
/// - An exercise absent from `prior` is a "first": listed in `firsts`, with no records.
/// - An exercise done before, but never with a qualifying set for some kind (say, only ever
///   at 0 lb, now with weight) has no previous heaviest, so that kind cannot be a record yet.
#[must_use]
pub fn summarize(w: &Workout, prior: &Stats) -> Summary {
    let total = volume(w);
    let previous_best = prior.best_workout_volume_lb.as_ref().map(|r| r.value);
    let is_volume_record = total > 0.0 && previous_best.is_some_and(|prev| total > prev);

    let mut records = Vec::new();
    let mut firsts = Vec::new();
    for entry in &w.exercises {
        let Some(before) = prior.exercises.get(&entry.exercise_id) else {
            firsts.push(entry.exercise_id.clone());
            continue;
        };
        let now = ExerciseBests::of(entry);
        let candidates = [
            (RecordKind::Heaviest, now.heaviest_lb, &before.heaviest_lb),
            (RecordKind::E1rm, now.e1rm_lb, &before.best_e1rm_lb),
            (RecordKind::Volume, now.volume_lb, &before.best_volume_lb),
            (RecordKind::Reps, now.reps.map(f64::from), &before.most_reps),
        ];
        for (kind, value, previous) in candidates {
            if let (Some(value), Some(previous)) = (value, previous)
                && value > previous.value
            {
                records.push(RecordHit {
                    exercise_id: entry.exercise_id.clone(),
                    kind,
                    value,
                    previous: previous.value,
                });
            }
        }
    }

    let sets = || w.exercises.iter().flat_map(|e| &e.sets);
    Summary {
        workout_id: w.id,
        duration_s: u64::try_from((w.ended_at - w.started_at).whole_seconds()).unwrap_or(0),
        set_count: sets().count().try_into().unwrap_or(u32::MAX),
        rep_count: sets().map(|s| s.reps).sum(),
        volume_lb: total,
        previous_best_volume_lb: previous_best,
        is_volume_record,
        records,
        firsts,
        per_exercise: w.exercises.iter().filter_map(per_exercise).collect(),
    }
}

fn per_exercise(e: &ExerciseEntry) -> Option<PerExercise> {
    let mut top: Option<&SetEntry> = None;
    for s in &e.sets {
        let better =
            top.is_none_or(|t| (to_tenths(s.weight_lb), s.reps) > (to_tenths(t.weight_lb), t.reps));
        if better {
            top = Some(s);
        }
    }
    top.map(|t| PerExercise {
        exercise_id: e.exercise_id.clone(),
        volume_lb: exercise_volume(e),
        top_set: t.clone(),
    })
}
