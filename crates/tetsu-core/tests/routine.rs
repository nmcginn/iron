//! The rules for routines (PLAN § Routines).

#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use serde_json::json;
use tetsu_core::{ExerciseId, Routine, RoutineError, validate_routine};

const ID: &str = "0193d2c4-7a10-7000-8000-000000000001";
const CUSTOM: &str = "c_0193d2c4-7a10-7000-8000-000000000002";

fn ids(raw: &[&str]) -> Vec<ExerciseId> {
    raw.iter().map(|id| ExerciseId::new(*id).unwrap()).collect()
}

fn push_day() -> Routine {
    Routine {
        id: ID.parse().unwrap(),
        name: "Push day".to_owned(),
        exercise_ids: ids(&["0025", CUSTOM, "0007"]),
    }
}

fn named(name: &str) -> Result<String, RoutineError> {
    let r = Routine {
        name: name.to_owned(),
        ..push_day()
    };
    validate_routine(r).map(|r| r.name)
}

/// A routine of this many different exercises.
fn with_exercises(n: usize) -> Result<Routine, RoutineError> {
    let exercise_ids = (0..n)
        .map(|i| ExerciseId::new(format!("{i:04}")).unwrap())
        .collect();
    validate_routine(Routine {
        exercise_ids,
        ..push_day()
    })
}

#[test]
fn a_good_routine_comes_back_as_it_was_in_the_same_order() {
    assert_eq!(validate_routine(push_day()), Ok(push_day()));
}

#[test]
fn the_wire_shape_is_the_one_plan_documents() {
    let wire = json!({
        "id": ID,
        "name": "Push day",
        "exercise_ids": ["0025", CUSTOM, "0007"],
    });
    assert_eq!(serde_json::to_value(push_day()).unwrap(), wire);
    assert_eq!(serde_json::from_value::<Routine>(wire).unwrap(), push_day());
}

#[test]
fn a_name_is_1_to_60_characters_counted_the_way_a_person_would() {
    assert_eq!(named(""), Err(RoutineError::NoName));
    assert_eq!(named(" \n\t "), Err(RoutineError::NoName));
    assert_eq!(named("X").unwrap(), "X");
    // Three bytes each: the limit is characters, not bytes.
    assert_eq!(named(&"懸".repeat(60)).unwrap().chars().count(), 60);
    assert_eq!(named(&"懸".repeat(61)), Err(RoutineError::NameTooLong(61)));
    // Stray spaces don't count towards it.
    assert!(named(&format!("  {}  ", "x".repeat(60))).is_ok());
}

#[test]
fn a_name_ends_up_on_one_line_with_single_spaces() {
    assert_eq!(named("  Push \n day\u{0}\u{7}  A ").unwrap(), "Push day A");
}

#[test]
fn a_routine_has_1_to_30_exercises() {
    assert_eq!(with_exercises(0), Err(RoutineError::NoExercises));
    assert_eq!(with_exercises(1).unwrap().exercise_ids.len(), 1);
    assert_eq!(with_exercises(30).unwrap().exercise_ids.len(), 30);
    assert_eq!(with_exercises(31), Err(RoutineError::TooManyExercises(31)));
}

#[test]
fn an_exercise_is_in_a_routine_only_once() {
    let r = Routine {
        exercise_ids: ids(&["0025", CUSTOM, "0007", CUSTOM]),
        ..push_day()
    };
    assert_eq!(
        validate_routine(r),
        Err(RoutineError::DuplicateExercise(CUSTOM.to_owned()))
    );
}

#[test]
fn an_id_that_cannot_be_an_exercise_is_refused_when_read() {
    for bad in [json!("7"), json!("c_nope"), json!(7), json!(null)] {
        let wire = json!({ "id": ID, "name": "Push day", "exercise_ids": ["0025", bad] });
        assert!(
            serde_json::from_value::<Routine>(wire).is_err(),
            "{bad} was accepted"
        );
    }
}
