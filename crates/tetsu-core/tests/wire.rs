//! The JSON shapes from PLAN § API, byte for byte.

mod common;

use common::*;
use serde_json::{Value, json};
use tetsu_core::{
    ExerciseId, ProgressPoint, RecordKind, Stats, Summary, Workout, summarize, validate,
};

fn plan_workout() -> Value {
    json!({
        "id": "0193d2c4-7b1e-7a55-9c0e-3f2a6d1b8e47",
        "started_at": "2026-12-18T17:00:00Z",
        "ended_at": "2026-12-18T18:02:00Z",
        "notes": "felt strong",
        "exercises": [
            { "exercise_id": "0007", "sets": [ { "weight_lb": 25, "reps": 12 }, { "weight_lb": 102.5, "reps": 8 } ] }
        ]
    })
}

#[test]
fn the_plan_workout_example_round_trips_exactly() {
    let w: Workout = serde_json::from_value(plan_workout()).expect("parses");
    assert_eq!(
        serde_json::to_value(&w).expect("serializes"),
        plan_workout()
    );
}

#[test]
fn whole_pound_weights_are_written_without_a_decimal_point() {
    let text =
        serde_json::to_string(&simple(1, 1, &[(100.0, 10), (0.0, 5), (102.5, 3)])).expect("ok");
    assert!(text.contains(r#""weight_lb":100,"#), "{text}");
    assert!(text.contains(r#""weight_lb":0,"#), "{text}");
    assert!(text.contains(r#""weight_lb":102.5,"#), "{text}");
}

#[test]
fn missing_notes_default_to_empty() {
    let mut v = plan_workout();
    v.as_object_mut().expect("object").remove("notes");
    let w: Workout = serde_json::from_value(v).expect("parses");
    assert_eq!(w.notes, "");
}

#[test]
fn timestamps_with_an_offset_parse_and_come_out_in_utc_after_validation() {
    let mut v = plan_workout();
    v["started_at"] = json!("2026-12-18T12:00:00-05:00");
    v["ended_at"] = json!("2026-12-18T13:00:00-05:00");
    let w = validate(serde_json::from_value(v).expect("parses")).expect("valid");
    let out = serde_json::to_value(&w).expect("ok");
    assert_eq!(out["started_at"], "2026-12-18T17:00:00Z");
}

#[test]
fn malformed_exercise_ids_are_rejected_when_parsing() {
    for bad in [
        "7",
        "00007",
        "abcd",
        "c_",
        "c_not-a-uuid",
        "C_0193D2C4-7B1E-7A55-9C0E-3F2A6D1B8E47",
        "０００７",
        "",
    ] {
        assert!(ExerciseId::new(bad).is_err(), "{bad:?} should be rejected");
        let mut v = plan_workout();
        v["exercises"][0]["exercise_id"] = json!(bad);
        assert!(
            serde_json::from_value::<Workout>(v).is_err(),
            "{bad:?} should not parse"
        );
    }
}

#[test]
fn an_uppercase_custom_id_is_not_a_second_spelling_of_the_same_exercise() {
    assert!(ExerciseId::new("c_0193d2c4-7b1e-7a55-9c0e-3f2a6d1b8e47").is_ok());
    assert!(ExerciseId::new("c_0193D2C4-7B1E-7A55-9C0E-3F2A6D1B8E47").is_err());
}

#[test]
fn the_exercise_id_error_says_what_a_valid_id_looks_like() {
    let msg = ExerciseId::new("nope").expect_err("invalid").to_string();
    assert!(msg.contains("four digits") && msg.contains("c_"), "{msg}");
}

#[test]
fn an_empty_account_serializes_to_empty_maps_and_nulls() {
    assert_eq!(
        serde_json::to_value(Stats::default()).expect("ok"),
        json!({ "workouts": 0, "best_workout_volume_lb": null, "exercises": {} })
    );
}

#[test]
fn the_plan_stats_example_round_trips_exactly() {
    let wid = "0193d2c4-7b1e-7a55-9c0e-3f2a6d1b8e47";
    let v = json!({
        "workouts": 12,
        "best_workout_volume_lb": { "value": 15000, "workout_id": wid },
        "exercises": { "0007": {
            "times_done": 5, "last_done_at": "2026-12-18T17:00:00Z", "last_workout_id": wid,
            "last_sets": [ { "weight_lb": 25, "reps": 12 } ],
            "heaviest_lb":    { "value": 30,   "workout_id": wid },
            "best_e1rm_lb":   { "value": 40.5, "workout_id": wid },
            "best_volume_lb": { "value": 900,  "workout_id": wid },
            "most_reps":      null } }
    });
    let stats: Stats = serde_json::from_value(v.clone()).expect("parses");
    assert_eq!(serde_json::to_value(&stats).expect("ok"), v);
}

#[test]
fn stats_built_from_a_workout_survive_a_json_round_trip() {
    let stats = Stats::rebuild(&[
        simple(1, 1, &[(100.0, 10), (0.0, 20)]),
        simple(2, 2, &[(105.5, 3)]),
    ]);
    let text = serde_json::to_string(&stats).expect("ok");
    assert_eq!(serde_json::from_str::<Stats>(&text).expect("parses"), stats);
}

#[test]
fn the_plan_summary_example_round_trips_exactly() {
    let v = json!({
        "workout_id": "0193d2c4-7b1e-7a55-9c0e-3f2a6d1b8e47",
        "duration_s": 3720, "set_count": 14, "rep_count": 140,
        "volume_lb": 12340,
        "previous_best_volume_lb": 11200,
        "is_volume_record": true,
        "records": [ { "exercise_id": "0007", "kind": "heaviest", "value": 30, "previous": 25 },
                     { "exercise_id": "0007", "kind": "e1rm", "value": 40.5, "previous": 38 },
                     { "exercise_id": "0007", "kind": "volume", "value": 900, "previous": 800 },
                     { "exercise_id": "0010", "kind": "reps", "value": 20, "previous": 18 } ],
        "firsts": [ "0123" ],
        "per_exercise": [ { "exercise_id": "0007", "volume_lb": 900, "top_set": { "weight_lb": 30, "reps": 10 } } ]
    });
    let s: Summary = serde_json::from_value(v.clone()).expect("parses");
    assert_eq!(serde_json::to_value(&s).expect("ok"), v);
}

#[test]
fn a_first_ever_summary_has_null_previous_best() {
    let s = summarize(&simple(1, 1, &[(100.0, 10)]), &Stats::default());
    let v = serde_json::to_value(&s).expect("ok");
    assert_eq!(v["previous_best_volume_lb"], Value::Null);
    assert_eq!(v["is_volume_record"], false);
    assert_eq!(v["firsts"], json!(["0007"]));
}

#[test]
fn record_kinds_are_lowercase_strings() {
    for (k, s) in [
        (RecordKind::Heaviest, "heaviest"),
        (RecordKind::E1rm, "e1rm"),
        (RecordKind::Volume, "volume"),
        (RecordKind::Reps, "reps"),
    ] {
        assert_eq!(serde_json::to_value(k).expect("ok"), s);
        assert_eq!(
            serde_json::from_value::<RecordKind>(json!(s)).expect("parses"),
            k
        );
    }
}

#[test]
fn a_progress_point_has_the_documented_shape() {
    let w = workout(
        1,
        18,
        vec![
            // 30 × (1 + 10/30) = 40. The 13-rep set is heavier, and has no estimate.
            entry("0007", &[(30.0, 10), (25.0, 12), (32.5, 13)]),
            entry("0662", &[(0.0, 20), (0.0, 13)]),
        ],
    );
    let v = serde_json::to_value(ProgressPoint::of(&w)).expect("ok");
    assert_eq!(
        v,
        json!({
            "started_at": "2026-12-18T17:00:00Z",
            "volume_lb": 1022.5, // 300 + 300 + 422.5
            "exercises": [
                { "exercise_id": "0007", "set_count": 3, "heaviest_lb": 32.5,
                  "best_e1rm_lb": 40, "most_reps": null },
                { "exercise_id": "0662", "set_count": 2, "heaviest_lb": null,
                  "best_e1rm_lb": null, "most_reps": 20 },
            ],
        })
    );
}
