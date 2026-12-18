//! PLAN § API limits. Each rejection names the field and says what to do.
#![allow(clippy::expect_used)] // helper fns outside #[test] bodies

mod common;

use common::*;
use tetsu_core::{ValidationError, Workout, validate};
use time::Duration;

fn valid() -> Workout {
    simple(1, 1, &[(25.0, 12)])
}

fn err(w: Workout) -> ValidationError {
    validate(w).expect_err("should be rejected")
}

#[test]
fn a_normal_workout_passes_unchanged() {
    assert_eq!(validate(valid()), Ok(valid()));
}

#[test]
fn weight_102_25_rounds_to_102_3() {
    let w = validate(simple(1, 1, &[(102.25, 10)])).expect("valid");
    assert_eq!(w.exercises[0].sets[0].weight_lb, 102.3);
}

#[test]
fn weights_round_to_a_tenth_in_both_directions() {
    let w = validate(simple(
        1,
        1,
        &[(100.04, 1), (100.06, 1), (7.0, 1), (0.0, 5)],
    ))
    .expect("valid");
    let weights: Vec<f64> = w.exercises[0].sets.iter().map(|s| s.weight_lb).collect();
    assert_eq!(weights, [100.0, 100.1, 7.0, 0.0]);
}

#[test]
fn weight_limits_are_zero_and_1000_inclusive() {
    assert!(validate(simple(1, 1, &[(0.0, 1), (1000.0, 1)])).is_ok());
    assert!(matches!(
        err(simple(1, 1, &[(1000.1, 1)])),
        ValidationError::BadWeight { .. }
    ));
    assert!(matches!(
        err(simple(1, 1, &[(-0.1, 1)])),
        ValidationError::BadWeight { .. }
    ));
}

#[test]
fn negative_zero_weight_becomes_plain_zero() {
    let w = validate(simple(1, 1, &[(-0.0, 5)])).expect("valid");
    assert!(w.exercises[0].sets[0].weight_lb.is_sign_positive());
}

#[test]
fn nan_and_infinite_weights_are_rejected() {
    for bad in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
        assert!(
            matches!(
                err(simple(1, 1, &[(bad, 5)])),
                ValidationError::BadWeight { .. }
            ),
            "{bad} should be rejected"
        );
    }
}

#[test]
fn reps_limits_are_1_and_100_inclusive() {
    assert!(validate(simple(1, 1, &[(10.0, 1), (10.0, 100)])).is_ok());
    assert!(matches!(
        err(simple(1, 1, &[(10.0, 0)])),
        ValidationError::BadReps { .. }
    ));
    assert!(matches!(
        err(simple(1, 1, &[(10.0, 101)])),
        ValidationError::BadReps { .. }
    ));
}

#[test]
fn a_bad_set_says_which_exercise_and_which_set() {
    let e = err(simple(1, 1, &[(10.0, 5), (10.0, 0)]));
    assert_eq!(
        e.to_string(),
        "Exercise 0007, set 2: reps must be a whole number from 1 to 100."
    );
}

#[test]
fn an_empty_workout_is_rejected() {
    assert_eq!(err(workout(1, 1, vec![])), ValidationError::NoExercises);
}

#[test]
fn an_exercise_with_no_sets_is_rejected() {
    assert_eq!(
        err(workout(1, 1, vec![entry("0007", &[])])),
        ValidationError::NoSets("0007".into())
    );
}

#[test]
fn thirty_exercises_pass_and_31_are_rejected() {
    let many = |n: usize| -> Workout {
        workout(
            1,
            1,
            (0..n)
                .map(|i| entry(&format!("{i:04}"), &[(10.0, 5)]))
                .collect(),
        )
    };
    assert!(validate(many(30)).is_ok());
    assert_eq!(err(many(31)), ValidationError::TooManyExercises(31));
}

#[test]
fn thirty_sets_pass_and_31_are_rejected() {
    assert!(validate(simple(1, 1, &[(10.0, 5); 30])).is_ok());
    assert!(matches!(
        err(simple(1, 1, &[(10.0, 5); 31])),
        ValidationError::TooManySets { count: 31, .. }
    ));
}

#[test]
fn a_duplicate_exercise_id_is_rejected() {
    let w = workout(
        1,
        1,
        vec![entry("0007", &[(10.0, 5)]), entry("0007", &[(20.0, 5)])],
    );
    assert_eq!(err(w), ValidationError::DuplicateExercise("0007".into()));
}

#[test]
fn custom_exercise_ids_work_like_any_other() {
    let c = "c_0193d2c4-7b1e-7a55-9c0e-3f2a6d1b8e47";
    assert!(validate(workout(1, 1, vec![entry(c, &[(10.0, 5)])])).is_ok());
}

#[test]
fn ended_at_before_started_at_is_rejected() {
    let mut w = valid();
    w.ended_at = w.started_at - Duration::seconds(1);
    assert_eq!(err(w), ValidationError::EndsBeforeStart);
}

#[test]
fn ended_at_equal_to_started_at_is_fine() {
    let mut w = valid();
    w.ended_at = w.started_at;
    assert!(validate(w).is_ok());
}

#[test]
fn twelve_hours_pass_and_one_second_more_is_rejected() {
    let mut w = valid();
    w.ended_at = w.started_at + Duration::hours(12);
    assert!(validate(w.clone()).is_ok());
    w.ended_at += Duration::seconds(1);
    assert_eq!(err(w), ValidationError::TooLong);
}

#[test]
fn timestamps_are_normalised_to_utc() {
    let mut w = valid();
    w.started_at = t("2026-12-01T12:00:00-05:00");
    w.ended_at = t("2026-12-01T13:00:00-05:00");
    let v = validate(w).expect("valid");
    assert_eq!(v.started_at.offset(), time::UtcOffset::UTC);
    assert_eq!(v.started_at, t("2026-12-01T17:00:00Z"));
    assert_eq!(v.ended_at.offset(), time::UtcOffset::UTC);
}

#[test]
fn notes_of_2000_characters_pass_and_2001_are_rejected() {
    let mut w = valid();
    w.notes = "x".repeat(2000);
    assert!(validate(w.clone()).is_ok());
    w.notes.push('x');
    assert_eq!(err(w), ValidationError::NotesTooLong(2001));
}

#[test]
fn notes_are_counted_in_characters_not_bytes() {
    let mut w = valid();
    w.notes = "鉄".repeat(2000); // 6,000 bytes, 2,000 characters
    assert!(validate(w).is_ok());
}

#[test]
fn every_error_message_tells_the_user_what_to_do() {
    let w = valid();
    let mut late = w.clone();
    late.ended_at = late.started_at - Duration::seconds(1);
    for e in [
        err(workout(1, 1, vec![])),
        err(simple(1, 1, &[(1001.0, 1)])),
        err(late),
    ] {
        let msg = e.to_string();
        assert!(msg.ends_with('.'), "{msg}");
        assert!(msg.len() > 30, "{msg}");
    }
}
