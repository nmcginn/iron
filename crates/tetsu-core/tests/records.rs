//! PLAN § Units and numbers and § Records, one sentence per rule.

mod common;

use common::*;
use tetsu_core::{
    RecordKind, RecordValue, Stats, Summary, epley, exercise_volume, summarize, volume,
};

fn summary_after(history: &[tetsu_core::Workout], today: &tetsu_core::Workout) -> Summary {
    summarize(today, &Stats::rebuild_before(history, today))
}

fn kinds(s: &Summary) -> Vec<RecordKind> {
    s.records.iter().map(|r| r.kind).collect()
}

// ---- Units and numbers ----

#[test]
fn volume_of_three_sets_of_100_by_10_is_3000() {
    let w = simple(1, 1, &[(100.0, 10), (100.0, 10), (100.0, 10)]);
    assert_eq!(volume(&w), 3000.0);
    assert_eq!(exercise_volume(&w.exercises[0]), 3000.0);
}

#[test]
fn zero_weight_sets_add_nothing_to_volume() {
    let w = simple(1, 1, &[(0.0, 20), (50.0, 2)]);
    assert_eq!(volume(&w), 100.0);
}

#[test]
fn volume_sums_across_exercises() {
    let w = workout(
        1,
        1,
        vec![entry("0007", &[(25.0, 12)]), entry("0010", &[(100.0, 5)])],
    );
    assert_eq!(volume(&w), 300.0 + 500.0);
}

#[test]
fn volume_has_no_float_noise_from_tenths_of_a_pound() {
    // 0.1 × 3 is 0.30000000000000004 in floats; in tenths it is exactly 0.3.
    assert_eq!(volume(&simple(1, 1, &[(0.1, 3)])), 0.3);
    // 22.5 lb × 3 sets of 10 = 675 exactly.
    assert_eq!(
        volume(&simple(1, 1, &[(22.5, 10), (22.5, 10), (22.5, 10)])),
        675.0
    );
}

#[test]
fn epley_of_100_lb_for_10_reps_is_133_point_3() {
    // 100 × (1 + 10/30) = 133.33…
    assert_eq!(epley(100.0, 10), Some(133.3));
}

#[test]
fn epley_at_1_rep_equals_the_weight() {
    assert_eq!(epley(100.0, 1), Some(100.0));
    assert_eq!(epley(102.5, 1), Some(102.5));
}

#[test]
fn epley_at_12_reps_is_the_last_that_counts() {
    // 100 × (1 + 12/30) = 140
    assert_eq!(epley(100.0, 12), Some(140.0));
}

#[test]
fn epley_at_13_reps_is_none() {
    assert_eq!(epley(100.0, 13), None);
}

#[test]
fn epley_is_none_for_zero_reps_zero_weight_and_bad_numbers() {
    assert_eq!(epley(100.0, 0), None);
    assert_eq!(epley(0.0, 5), None);
    assert_eq!(epley(f64::NAN, 5), None);
    assert_eq!(epley(f64::INFINITY, 5), None);
}

#[test]
fn epley_rounds_to_a_tenth() {
    // 135 × (1 + 5/30) = 157.5 exactly; 45 × (1 + 7/30) = 55.5 exactly;
    // 22 × (1 + 8/30) = 27.866… → 27.9
    assert_eq!(epley(135.0, 5), Some(157.5));
    assert_eq!(epley(45.0, 7), Some(55.5));
    assert_eq!(epley(22.0, 8), Some(27.9));
}

// ---- Records ----

#[test]
fn first_workout_ever_has_no_records_and_lists_every_exercise_as_a_first() {
    let w = workout(
        1,
        1,
        vec![entry("0007", &[(25.0, 12)]), entry("0010", &[(100.0, 5)])],
    );
    let s = summarize(&w, &Stats::default());
    assert!(s.records.is_empty());
    assert_eq!(s.firsts, vec![ex("0007"), ex("0010")]);
    assert_eq!(s.previous_best_volume_lb, None);
    assert!(!s.is_volume_record, "nothing earlier to beat");
    assert_eq!(s.volume_lb, 800.0);
}

#[test]
fn first_time_doing_an_exercise_is_a_first_with_no_records() {
    let history = [simple(1, 1, &[(100.0, 5)])];
    let today = workout(
        2,
        2,
        vec![entry("0007", &[(200.0, 5)]), entry("0099", &[(50.0, 8)])],
    );
    let s = summary_after(&history, &today);
    assert_eq!(s.firsts, vec![ex("0099")]);
    assert!(s.records.iter().all(|r| r.exercise_id == ex("0007")));
    assert!(!kinds(&s).is_empty(), "0007 was beaten");
}

#[test]
fn beating_every_record_reports_each_with_its_previous_value() {
    let history = [simple(1, 1, &[(100.0, 10)])]; // heaviest 100, e1rm 133.3, volume 1000
    let today = simple(2, 2, &[(110.0, 10)]); // heaviest 110, e1rm 146.7, volume 1100
    let s = summary_after(&history, &today);
    let got: Vec<_> = s
        .records
        .iter()
        .map(|r| (r.kind, r.value, r.previous))
        .collect();
    assert_eq!(
        got,
        vec![
            (RecordKind::Heaviest, 110.0, 100.0),
            (RecordKind::E1rm, 146.7, 133.3),
            (RecordKind::Volume, 1100.0, 1000.0),
        ]
    );
    assert!(s.is_volume_record);
    assert_eq!(s.previous_best_volume_lb, Some(1000.0));
}

#[test]
fn tie_is_not_a_record() {
    let history = [simple(1, 1, &[(100.0, 10)])];
    let today = simple(2, 2, &[(100.0, 10)]);
    let s = summary_after(&history, &today);
    assert!(s.records.is_empty(), "got {:?}", s.records);
    assert!(!s.is_volume_record, "equal workout volume is not a record");
}

#[test]
fn a_tie_keeps_the_earlier_workout_as_the_record_holder() {
    let mut stats = Stats::default();
    stats.apply(&simple(1, 1, &[(100.0, 10)]));
    stats.apply(&simple(2, 2, &[(100.0, 10)]));
    let s = &stats.exercises[&ex("0007")];
    assert_eq!(s.heaviest_lb.as_ref().map(|r| r.workout_id), Some(id(1)));
    assert_eq!(
        stats.best_workout_volume_lb.as_ref().map(|r| r.workout_id),
        Some(id(1))
    );
}

#[test]
fn a_lower_workout_beats_nothing() {
    let history = [simple(1, 1, &[(100.0, 10)])];
    let today = simple(2, 2, &[(90.0, 10)]);
    let s = summary_after(&history, &today);
    assert!(s.records.is_empty());
    assert!(!s.is_volume_record);
}

#[test]
fn reps_13_gives_no_e1rm_but_can_still_set_other_records() {
    let history = [simple(1, 1, &[(100.0, 12)])]; // e1rm 140
    let today = simple(2, 2, &[(120.0, 13)]); // 13 reps: no e1rm; heavier; more volume
    let s = summary_after(&history, &today);
    assert!(!kinds(&s).contains(&RecordKind::E1rm));
    assert!(kinds(&s).contains(&RecordKind::Heaviest));
    assert!(kinds(&s).contains(&RecordKind::Volume));
    let stats = Stats::rebuild(&[history[0].clone(), simple(2, 2, &[(120.0, 13)])]);
    assert_eq!(
        stats.exercises[&ex("0007")]
            .best_e1rm_lb
            .as_ref()
            .map(|r| r.value),
        Some(140.0)
    );
}

#[test]
fn reps_12_counts_for_e1rm() {
    let history = [simple(1, 1, &[(100.0, 5)])]; // 116.7
    let today = simple(2, 2, &[(100.0, 12)]); // 140
    let s = summary_after(&history, &today);
    let e1rm = s.records.iter().find(|r| r.kind == RecordKind::E1rm);
    assert_eq!(e1rm.map(|r| (r.value, r.previous)), Some((140.0, 116.7)));
}

#[test]
fn reps_1_e1rm_equals_the_weight_in_stats() {
    let stats = Stats::rebuild(&[simple(1, 1, &[(250.0, 1)])]);
    let s = &stats.exercises[&ex("0007")];
    assert_eq!(s.best_e1rm_lb.as_ref().map(|r| r.value), Some(250.0));
    assert_eq!(s.heaviest_lb.as_ref().map(|r| r.value), Some(250.0));
}

#[test]
fn zero_weight_sets_count_only_toward_reps_records() {
    let stats = Stats::rebuild(&[simple(1, 1, &[(0.0, 15), (0.0, 20)])]);
    let s = &stats.exercises[&ex("0007")];
    assert_eq!(s.heaviest_lb, None);
    assert_eq!(s.best_e1rm_lb, None);
    assert_eq!(s.best_volume_lb, None, "volume of bodyweight sets is 0");
    assert_eq!(s.most_reps.as_ref().map(|r| r.value), Some(20.0));
}

#[test]
fn bodyweight_reps_beat_the_previous_most_reps() {
    let history = [simple(1, 1, &[(0.0, 15)])];
    let today = simple(2, 2, &[(0.0, 16)]);
    let s = summary_after(&history, &today);
    assert_eq!(kinds(&s), vec![RecordKind::Reps]);
    assert_eq!((s.records[0].value, s.records[0].previous), (16.0, 15.0));
}

#[test]
fn weighted_sets_do_not_count_toward_reps_records() {
    let history = [simple(1, 1, &[(0.0, 10)])];
    let today = simple(2, 2, &[(25.0, 30)]);
    let s = summary_after(&history, &today);
    assert!(!kinds(&s).contains(&RecordKind::Reps));
}

#[test]
fn a_workout_with_volume_zero_is_never_a_volume_record() {
    let history = [simple(1, 1, &[(0.0, 10)])];
    let today = simple(2, 2, &[(0.0, 12)]);
    let s = summary_after(&history, &today);
    assert!(!s.is_volume_record);
    assert_eq!(s.volume_lb, 0.0);
    assert!(!kinds(&s).contains(&RecordKind::Volume));
    assert_eq!(Stats::rebuild(&[today]).best_workout_volume_lb, None);
}

#[test]
fn volume_record_needs_an_earlier_workout_with_volume() {
    // The only earlier workout was bodyweight-only (volume 0), so there is no best to beat.
    let history = [simple(1, 1, &[(0.0, 10)])];
    let today = simple(2, 2, &[(100.0, 10)]);
    let s = summary_after(&history, &today);
    assert!(!s.is_volume_record);
    assert_eq!(s.previous_best_volume_lb, None);
}

#[test]
fn going_from_bodyweight_to_weighted_has_no_previous_to_beat() {
    let history = [simple(1, 1, &[(0.0, 10)])];
    let today = simple(2, 2, &[(50.0, 10)]);
    let s = summary_after(&history, &today);
    assert!(s.firsts.is_empty());
    assert!(
        s.records.is_empty(),
        "no previous heaviest/e1rm/volume exists: {:?}",
        s.records
    );
}

#[test]
fn workout_volume_record_is_flagged_when_total_beats_the_best() {
    let history = [simple(1, 1, &[(100.0, 10)]), simple(2, 2, &[(100.0, 5)])];
    let today = simple(3, 3, &[(100.0, 11)]);
    let s = summary_after(&history, &today);
    assert!(s.is_volume_record);
    assert_eq!(s.previous_best_volume_lb, Some(1000.0));
}

// ---- Back-dated and edited workouts ----

#[test]
fn a_back_dated_workouts_summary_ignores_later_workouts() {
    let day1 = simple(1, 1, &[(100.0, 10)]);
    let day3 = simple(3, 3, &[(300.0, 10)]); // far heavier, but later
    let back_dated = simple(2, 2, &[(110.0, 10)]);
    let s = summary_after(&[day1, day3], &back_dated);
    assert!(
        s.is_volume_record,
        "110×10 beats day 1's 100×10; day 3 does not exist yet"
    );
    assert_eq!(s.previous_best_volume_lb, Some(1000.0));
    assert_eq!(s.records[0].previous, 100.0);
}

#[test]
fn editing_a_workout_compares_it_with_what_came_before_it_not_with_its_old_self() {
    let day1 = simple(1, 1, &[(100.0, 10)]);
    let old_day2 = simple(2, 2, &[(200.0, 10)]);
    let edited_day2 = simple(2, 2, &[(105.0, 10)]);
    // The store still holds the old copy while the edit is judged.
    let s = summary_after(&[day1, old_day2], &edited_day2);
    assert_eq!(s.records[0].previous, 100.0);
    assert_eq!(s.records[0].value, 105.0);
}

#[test]
fn a_workout_that_moved_in_time_is_not_judged_against_its_old_position() {
    let day1 = simple(1, 1, &[(100.0, 10)]);
    let old_day5 = simple(2, 5, &[(100.0, 10)]);
    let moved_to_day3 = simple(2, 3, &[(120.0, 10)]);
    let prior = Stats::rebuild_before(&[day1, old_day5], &moved_to_day3);
    assert_eq!(prior.workouts, 1);
}

#[test]
fn workouts_that_start_at_the_same_instant_are_ordered_by_id() {
    let a = simple(1, 1, &[(100.0, 10)]);
    let b = simple(2, 1, &[(100.0, 10)]);
    assert_eq!(
        Stats::rebuild_before(&[a.clone(), b.clone()], &b).workouts,
        1
    );
    assert_eq!(Stats::rebuild_before(&[a.clone(), b], &a).workouts, 0);
}

// ---- Stats ----

#[test]
fn stats_for_a_new_account_are_empty() {
    let s = Stats::rebuild(&[]);
    assert_eq!(s, Stats::default());
    assert_eq!(s.workouts, 0);
    assert!(s.exercises.is_empty());
}

#[test]
fn stats_remember_the_latest_sets_for_pre_fill() {
    let stats = Stats::rebuild(&[
        simple(1, 1, &[(100.0, 10), (100.0, 10)]),
        simple(2, 3, &[(105.0, 8), (105.0, 7), (95.0, 10)]),
    ]);
    let s = &stats.exercises[&ex("0007")];
    assert_eq!(s.times_done, 2);
    assert_eq!(s.last_workout_id, id(2));
    assert_eq!(s.last_done_at, day(3));
    assert_eq!(
        s.last_sets,
        vec![set(105.0, 8), set(105.0, 7), set(95.0, 10)]
    );
}

#[test]
fn rebuild_does_not_care_what_order_the_workouts_arrive_in() {
    let a = simple(1, 1, &[(100.0, 10)]);
    let b = simple(2, 2, &[(110.0, 10)]);
    let c = simple(3, 3, &[(90.0, 10)]);
    let in_order = Stats::rebuild(&[a.clone(), b.clone(), c.clone()]);
    assert_eq!(Stats::rebuild(&[c, a, b]), in_order);
    assert_eq!(in_order.exercises[&ex("0007")].last_workout_id, id(3));
}

#[test]
fn stats_track_the_best_workout_volume_and_who_set_it() {
    let stats = Stats::rebuild(&[
        simple(1, 1, &[(100.0, 10)]),
        simple(2, 2, &[(200.0, 10)]),
        simple(3, 3, &[(100.0, 10)]),
    ]);
    assert_eq!(
        stats.best_workout_volume_lb,
        Some(RecordValue {
            value: 2000.0,
            workout_id: id(2)
        })
    );
    assert_eq!(stats.workouts, 3);
}

// ---- Summary details ----

#[test]
fn summary_counts_sets_reps_and_duration() {
    let mut w = workout(
        1,
        1,
        vec![
            entry("0007", &[(25.0, 12), (25.0, 10)]),
            entry("0010", &[(0.0, 8)]),
        ],
    );
    w.ended_at = w.started_at + time::Duration::seconds(3720);
    let s = summarize(&w, &Stats::default());
    assert_eq!((s.set_count, s.rep_count, s.duration_s), (3, 30, 3720));
    assert_eq!(s.volume_lb, 550.0);
    assert_eq!(s.workout_id, id(1));
}

#[test]
fn per_exercise_reports_volume_and_the_heaviest_set_as_the_top_set() {
    let w = workout(
        1,
        1,
        vec![entry(
            "0007",
            &[(100.0, 5), (110.0, 3), (110.0, 4), (90.0, 12)],
        )],
    );
    let s = summarize(&w, &Stats::default());
    assert_eq!(s.per_exercise.len(), 1);
    assert_eq!(s.per_exercise[0].volume_lb, 500.0 + 330.0 + 440.0 + 1080.0);
    assert_eq!(
        s.per_exercise[0].top_set,
        set(110.0, 4),
        "weight tie goes to more reps"
    );
}

#[test]
fn the_top_set_of_a_bodyweight_exercise_is_the_one_with_most_reps() {
    let w = simple(1, 1, &[(0.0, 12), (0.0, 20), (0.0, 15)]);
    let s = summarize(&w, &Stats::default());
    assert_eq!(s.per_exercise[0].top_set, set(0.0, 20));
}

#[test]
fn records_follow_the_exercise_order_of_the_workout() {
    let history = [workout(
        1,
        1,
        vec![entry("0010", &[(50.0, 10)]), entry("0007", &[(50.0, 10)])],
    )];
    let today = workout(
        2,
        2,
        vec![entry("0010", &[(60.0, 10)]), entry("0007", &[(60.0, 10)])],
    );
    let s = summary_after(&history, &today);
    let ids: Vec<_> = s
        .records
        .iter()
        .map(|r| r.exercise_id.to_string())
        .collect();
    assert_eq!(ids, ["0010", "0010", "0010", "0007", "0007", "0007"]);
}

#[test]
fn weights_with_102_25_lb_round_before_they_are_compared() {
    // 102.25 is 102.3 after validation; 102.3 × 10 = 1023, so this beats a 1020 volume.
    let prev = simple(1, 1, &[(102.0, 10)]);
    let today = tetsu_core::validate(simple(2, 2, &[(102.25, 10)])).expect("valid");
    assert_eq!(today.exercises[0].sets[0].weight_lb, 102.3);
    let s = summary_after(&[prev], &today);
    assert_eq!(s.volume_lb, 1023.0);
    assert!(s.is_volume_record);
}

#[test]
fn latest_sort_key_of_empty_stats_is_none() {
    assert_eq!(Stats::default().latest_sort_key(), None);
}

#[test]
fn latest_sort_key_is_the_latest_started_workout_even_if_it_was_saved_first() {
    // Saved in the order 1, 2, but workout 1 started later: a back-dated second save.
    let later = simple(1, 20, &[(100.0, 10)]);
    let earlier = workout(2, 5, vec![entry("0099", &[(50.0, 10)])]);
    let stats = Stats::rebuild(&[later.clone(), earlier]);
    assert_eq!(stats.latest_sort_key(), Some(later.sort_key()));
}

#[test]
fn latest_sort_key_breaks_a_same_start_tie_by_id() {
    let a = workout(1, 7, vec![entry("0007", &[(10.0, 10)])]);
    let b = workout(2, 7, vec![entry("0008", &[(10.0, 10)])]);
    let stats = Stats::rebuild(&[b.clone(), a]);
    assert_eq!(stats.latest_sort_key(), Some(b.sort_key()));
}
