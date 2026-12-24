//! Property tests: incremental stats equal rebuilt stats, and validation is idempotent.

mod common;

use common::*;
use proptest::prelude::*;
use tetsu_core::{
    ExerciseEntry, ProgressPoint, RecordValue, SetEntry, Stats, Workout, summarize, validate,
};
use time::Duration;

fn arb_set() -> impl Strategy<Value = SetEntry> {
    // Tenths of a pound, so weights are already "normalised": 0.0 ..= 1000.0. Bodyweight sets are
    // common, or most_reps would hardly ever be tested.
    let tenths = prop_oneof![1 => Just(0u32), 3 => 0u32..=10_000];
    (tenths, 1u32..=100).prop_map(|(tenths, reps)| SetEntry {
        weight_lb: f64::from(tenths) / 10.0,
        reps,
    })
}

fn arb_entry(i: usize) -> impl Strategy<Value = ExerciseEntry> {
    // Draw ids from a small pool so histories overlap and records actually get broken;
    // `i` offsets the pool so one workout never repeats an exercise.
    prop::collection::vec(arb_set(), 1..=5).prop_map(move |sets| ExerciseEntry {
        exercise_id: ex(&format!("{:04}", i)),
        sets,
    })
}

fn arb_workout(n: u128) -> impl Strategy<Value = Workout> {
    // A tiny day range makes equal `started_at` common, exercising the id tiebreak.
    (1u8..=5, prop::collection::btree_set(0usize..6, 1..=4)).prop_flat_map(move |(d, picks)| {
        let entries: Vec<_> = picks.into_iter().map(arb_entry).collect();
        entries.prop_map(move |exercises| Workout {
            id: id(n),
            started_at: day(d),
            ended_at: day(d) + Duration::minutes(45),
            notes: String::new(),
            exercises,
        })
    })
}

fn arb_history() -> impl Strategy<Value = Vec<Workout>> {
    (1usize..=8).prop_flat_map(|len| {
        (0..len)
            .map(|i| arb_workout(i as u128 + 1))
            .collect::<Vec<_>>()
    })
}

proptest! {
    #[test]
    fn applying_workouts_in_order_equals_rebuild(history in arb_history()) {
        let mut ordered = history.clone();
        ordered.sort_by_key(Workout::sort_key);
        let mut incremental = Stats::default();
        for w in &ordered {
            incremental.apply(w);
        }
        prop_assert_eq!(&incremental, &Stats::rebuild(&history));
        prop_assert_eq!(&incremental, &Stats::rebuild(&ordered));
    }

    #[test]
    fn rebuild_before_the_newest_equals_rebuild_of_everyone_else(history in arb_history()) {
        let newest = history.iter().max_by_key(|w| w.sort_key()).expect("non-empty").clone();
        let others: Vec<Workout> = history.iter().filter(|w| w.id != newest.id).cloned().collect();
        prop_assert_eq!(Stats::rebuild_before(&history, &newest), Stats::rebuild(&others));
    }

    #[test]
    fn a_summary_never_reports_a_record_that_was_not_strictly_beaten(history in arb_history()) {
        let today = history.last().expect("non-empty");
        let prior = Stats::rebuild_before(&history, today);
        let s = summarize(today, &prior);
        for r in &s.records {
            prop_assert!(r.value > r.previous, "{:?}", r);
            prop_assert!(!s.firsts.contains(&r.exercise_id));
        }
        prop_assert_eq!(s.is_volume_record, s.previous_best_volume_lb.is_some_and(|p| s.volume_lb > p));
    }

    #[test]
    fn the_best_of_every_progress_point_is_the_record(history in arb_history()) {
        let points: Vec<ProgressPoint> = history.iter().map(ProgressPoint::of).collect();
        let stats = Stats::rebuild(&history);
        let best = |values: &mut dyn Iterator<Item = Option<f64>>| values.flatten().reduce(f64::max);
        let record = |r: &Option<RecordValue>| r.as_ref().map(|r| r.value);

        let volume = best(&mut points.iter().map(|p| Some(p.volume_lb)));
        prop_assert_eq!(volume.filter(|v| *v > 0.0), record(&stats.best_workout_volume_lb));
        for (id, s) in &stats.exercises {
            let done: Vec<_> = points
                .iter()
                .flat_map(|p| &p.exercises)
                .filter(|e| e.exercise_id == *id)
                .collect();
            prop_assert_eq!(done.len(), s.times_done as usize);
            prop_assert_eq!(best(&mut done.iter().map(|e| e.heaviest_lb)), record(&s.heaviest_lb));
            prop_assert_eq!(best(&mut done.iter().map(|e| e.best_e1rm_lb)), record(&s.best_e1rm_lb));
            let reps = best(&mut done.iter().map(|e| e.most_reps.map(f64::from)));
            prop_assert_eq!(reps, record(&s.most_reps));
        }
        let exercises: usize = points.iter().map(|p| p.exercises.len()).sum();
        let counted: u32 = stats.exercises.values().map(|s| s.times_done).sum();
        prop_assert_eq!(exercises, counted as usize);
    }

    #[test]
    fn validation_is_idempotent_and_stats_survive_json(history in arb_history()) {
        for w in history {
            let once = validate(w).expect("generated workouts are valid");
            prop_assert_eq!(validate(once.clone()), Ok(once));
        }
    }

    #[test]
    fn stats_round_trip_through_json(history in arb_history()) {
        let stats = Stats::rebuild(&history);
        let text = serde_json::to_string(&stats).expect("serializes");
        prop_assert_eq!(serde_json::from_str::<Stats>(&text).expect("parses"), stats);
    }
}
