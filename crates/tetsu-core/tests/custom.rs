//! The rules for exercises people make themselves (PLAN § Custom exercises).

#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use std::collections::HashSet;

use serde_json::{Value, json};
use tetsu_core::{
    CustomExercise, CustomExerciseError, Equipment, ExerciseId, Region, validate_custom_exercise,
};

const ID: &str = "c_0193d2c4-7a10-7000-8000-000000000001";

fn belt_squat() -> CustomExercise {
    CustomExercise {
        id: ExerciseId::new(ID).unwrap(),
        name: "Titan Belt Squat".to_owned(),
        equipment: Equipment::Cable,
        primary: vec![Region::Quads],
        secondary: vec![Region::Glutes],
    }
}

fn named(name: &str) -> Result<String, CustomExerciseError> {
    let e = CustomExercise {
        name: name.to_owned(),
        ..belt_squat()
    };
    validate_custom_exercise(e).map(|e| e.name)
}

#[test]
fn a_good_exercise_comes_back_as_it_was() {
    assert_eq!(validate_custom_exercise(belt_squat()), Ok(belt_squat()));
}

#[test]
fn the_wire_shape_is_the_one_plan_documents() {
    let wire = json!({
        "id": ID,
        "name": "Titan Belt Squat",
        "equipment": "cable",
        "primary": ["quads"],
        "secondary": ["glutes"],
    });
    assert_eq!(serde_json::to_value(belt_squat()).unwrap(), wire);
    assert_eq!(
        serde_json::from_value::<CustomExercise>(wire).unwrap(),
        belt_squat()
    );
}

#[test]
fn a_name_is_1_to_60_characters_counted_the_way_a_person_would() {
    assert_eq!(named(""), Err(CustomExerciseError::NoName));
    assert_eq!(named(" \n\t "), Err(CustomExerciseError::NoName));
    assert_eq!(named("X").unwrap(), "X");
    // Three bytes each: the limit is characters, not bytes.
    assert_eq!(named(&"懸".repeat(60)).unwrap().chars().count(), 60);
    assert_eq!(
        named(&"懸".repeat(61)),
        Err(CustomExerciseError::NameTooLong(61))
    );
    // Stray spaces don't count towards it.
    assert!(named(&format!("  {}  ", "x".repeat(60))).is_ok());
}

#[test]
fn a_name_ends_up_on_one_line_with_single_spaces() {
    assert_eq!(
        named("  Titan \n Belt\u{0}\u{7}  Squat ").unwrap(),
        "Titan Belt Squat"
    );
}

#[test]
fn an_exercise_needs_a_main_muscle() {
    let e = CustomExercise {
        primary: vec![],
        ..belt_squat()
    };
    assert_eq!(
        validate_custom_exercise(e),
        Err(CustomExerciseError::NoPrimary)
    );
}

#[test]
fn a_muscle_is_listed_once_and_main_wins_over_secondary() {
    let e = CustomExercise {
        primary: vec![Region::Quads, Region::Chest, Region::Quads],
        secondary: vec![
            Region::Calves,
            Region::Quads,
            Region::Glutes,
            Region::Calves,
        ],
        ..belt_squat()
    };
    let e = validate_custom_exercise(e).unwrap();
    assert_eq!(e.primary, [Region::Chest, Region::Quads]);
    assert_eq!(e.secondary, [Region::Glutes, Region::Calves]);
}

#[test]
fn a_built_in_exercise_cannot_be_redefined() {
    let e = CustomExercise {
        id: ExerciseId::new("0007").unwrap(),
        ..belt_squat()
    };
    assert_eq!(
        validate_custom_exercise(e),
        Err(CustomExerciseError::BuiltIn("0007".to_owned()))
    );
}

#[test]
fn an_unknown_muscle_or_equipment_group_is_refused_when_read() {
    for (field, value) in [
        ("equipment", json!("treadmill")),
        ("primary", json!(["ankles"])),
        ("secondary", json!(["Quads"])),
        ("id", json!("0007x")),
    ] {
        let mut wire = serde_json::to_value(belt_squat()).unwrap();
        wire[field] = value;
        assert!(
            serde_json::from_value::<CustomExercise>(wire).is_err(),
            "{field}"
        );
    }
}

/// Rust and the browser each hold a copy of these lists; the committed catalog uses all of both.
#[test]
fn the_muscles_and_equipment_are_exactly_those_of_the_catalog() {
    let catalog: Value =
        serde_json::from_str(include_str!("../../../web/data/exercises.json")).unwrap();
    let mut regions = HashSet::new();
    let mut groups = HashSet::new();
    for e in catalog["exercises"].as_array().unwrap() {
        let group = e["equipment"].clone();
        serde_json::from_value::<Equipment>(group.clone()).unwrap();
        groups.insert(group.as_str().unwrap().to_owned());
        for key in ["primary", "secondary"] {
            for region in e[key].as_array().unwrap() {
                let parsed: Region = serde_json::from_value(region.clone()).unwrap();
                assert_eq!(parsed.as_str(), region.as_str().unwrap());
                regions.insert(parsed);
            }
        }
    }
    assert_eq!(regions.len(), 17);
    assert_eq!(groups.len(), 6);
}
