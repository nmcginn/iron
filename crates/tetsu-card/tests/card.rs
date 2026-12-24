//! What the link-preview card says and shows. Every picture drawn here is also saved under
//! `target/tmp/cards/`, to look at.

#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use tetsu_card::{Card, HEIGHT, WIDTH};
use tetsu_core::{
    CustomExercise, Equipment, ExerciseId, PerExercise, RecordHit, RecordKind, Region, SetEntry,
    Summary,
};
use tiny_skia::Pixmap;
use uuid::Uuid;

const BENCH: &str = "0025"; // chest; also front delts, rear delts, triceps
const DEADLIFT: &str = "0032"; // glutes; also lower back, hamstrings
const PULLDOWN: &str = "0198"; // upper back; also biceps, forearms
const SQUAT: &str = "0043"; // glutes; also abs, obliques, quads, hamstrings, calves
const LATERAL_RAISE: &str = "0334"; // front delts, rear delts; also traps
const NOT_IN_CATALOG: &str = "9999";

fn summary(exercises: &[&str], volume_lb: f64, previous: Option<f64>) -> Summary {
    Summary {
        workout_id: Uuid::nil(),
        duration_s: 47 * 60,
        set_count: 10,
        rep_count: 148,
        volume_lb,
        previous_best_volume_lb: previous,
        is_volume_record: volume_lb > 0.0 && previous.is_some_and(|p| volume_lb > p),
        records: vec![],
        firsts: vec![],
        per_exercise: exercises
            .iter()
            .map(|id| PerExercise {
                exercise_id: ExerciseId::new(*id).unwrap(),
                volume_lb: 0.0,
                top_set: SetEntry {
                    weight_lb: 0.0,
                    reps: 10,
                },
            })
            .collect(),
    }
}

fn record(exercise: &str, kind: RecordKind) -> RecordHit {
    RecordHit {
        exercise_id: ExerciseId::new(exercise).unwrap(),
        kind,
        value: 2.0,
        previous: 1.0,
    }
}

fn card(s: &Summary) -> Card {
    Card::describe(s, &[]).unwrap()
}

fn draw(name: &str, s: &Summary) -> Pixmap {
    let png = card(s).draw().unwrap();
    let dir = std::path::Path::new(env!("CARGO_TARGET_TMPDIR")).join("cards");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join(format!("{name}.png")), &png).unwrap();
    Pixmap::decode_png(&png).unwrap()
}

/// How many pixels in columns `from..to` are exactly this colour.
fn count(picture: &Pixmap, from: u32, to: u32, rgb: [u8; 3]) -> usize {
    (0..HEIGHT)
        .flat_map(|y| (from..to).map(move |x| (x, y)))
        .filter_map(|(x, y)| picture.pixel(x, y))
        .filter(|p| [p.red(), p.green(), p.blue()] == rgb)
        .count()
}

const BACKGROUND: [u8; 3] = [0x14, 0x17, 0x1a];
const ACCENT: [u8; 3] = [0xff, 0x6a, 0x1a];
/// The words stay left of this, and the map right of it.
const MAP_LEFT: u32 = 600;

// ---------- exercises the owner made ----------

const BELT_SQUAT: &str = "c_0193d2c4-7a10-7000-8000-000000000001";

fn belt_squat(name: &str) -> CustomExercise {
    CustomExercise {
        id: ExerciseId::new(BELT_SQUAT).unwrap(),
        name: name.to_owned(),
        equipment: Equipment::Cable,
        primary: vec![Region::Quads],
        secondary: vec![Region::Glutes, Region::UpperBack],
    }
}

#[test]
fn an_exercise_the_owner_made_is_named_and_lights_its_muscles() {
    let s = summary(&[BENCH, BELT_SQUAT], 9000.0, None);
    let c = Card::describe(&s, &[belt_squat("Titan Belt Squat")]).unwrap();
    assert_eq!(c.muscles, ["Chest", "Quads"]);
    assert_eq!(c.title(), "Chest, Quads: 9,000 lb");
    assert_eq!(
        c.description(),
        "47m, 10 sets. Barbell Bench Press, Titan Belt Squat."
    );

    // On its own it draws the same picture as a catalog exercise would: quads in full orange.
    let alone = summary(&[BELT_SQUAT], 9000.0, None);
    let png = Card::describe(&alone, &[belt_squat("Titan Belt Squat")])
        .unwrap()
        .draw()
        .unwrap();
    let picture = Pixmap::decode_png(&png).unwrap();
    assert!(count(&picture, MAP_LEFT, WIDTH, ACCENT) > 500);
}

#[test]
fn an_exercise_the_owner_deleted_is_left_out() {
    let s = summary(&[BENCH, BELT_SQUAT], 9000.0, None);
    assert_eq!(card(&s).muscles, ["Chest"]);
    assert_eq!(card(&s).description(), "47m, 10 sets. Barbell Bench Press.");
    let alone = summary(&[BELT_SQUAT], 9000.0, None);
    assert_eq!(card(&alone).title(), "Workout: 9,000 lb");
}

/// The card's font has Latin letters only, so a name must stay in the text, which the chat app
/// draws with its own fonts.
#[test]
fn a_name_in_another_script_reaches_the_text_and_never_the_picture() {
    let s = summary(&[BELT_SQUAT], 9000.0, None);
    let latin = Card::describe(&s, &[belt_squat("Pull-Up")]).unwrap();
    let kanji = Card::describe(&s, &[belt_squat("懸垂 💪")]).unwrap();
    assert_eq!(kanji.description(), "47m, 10 sets. 懸垂 💪.");
    assert_eq!(kanji.title(), latin.title());
    assert_eq!(kanji.draw().unwrap(), latin.draw().unwrap());
}

// ---------- the headline and what replaces it ----------

#[test]
fn a_volume_record_is_the_headline_even_when_exercises_set_records_too() {
    let mut s = summary(&[BENCH], 14585.0, Some(13920.0));
    s.records = vec![record(BENCH, RecordKind::Heaviest)];
    assert_eq!(card(&s).headline.as_deref(), Some("New volume record!"));
    assert_eq!(card(&s).title(), "New volume record: 14,585 lb");
}

#[test]
fn exercise_records_are_counted_by_exercise_not_by_kind() {
    let mut s = summary(&[BENCH, SQUAT], 9000.0, Some(13920.0));
    s.records = vec![
        record(BENCH, RecordKind::Heaviest),
        record(BENCH, RecordKind::E1rm),
    ];
    assert_eq!(card(&s).headline.as_deref(), Some("New exercise record!"));
    s.records.push(record(SQUAT, RecordKind::Volume));
    assert_eq!(card(&s).headline.as_deref(), Some("2 exercise records!"));
    assert_eq!(card(&s).title(), "2 exercise records: 9,000 lb");
}

#[test]
fn a_tie_matches_their_best_and_is_not_a_record() {
    let s = summary(&[BENCH], 1000.0, Some(1000.0));
    assert_eq!(card(&s).headline.as_deref(), Some("Matched their best"));
}

#[test]
fn an_ordinary_workout_has_no_headline_and_leads_with_its_muscles() {
    let c = card(&summary(&[DEADLIFT, PULLDOWN], 11015.0, Some(14585.0)));
    assert_eq!(c.headline, None);
    assert_eq!(c.muscles, ["Upper back", "Glutes"]);
    assert_eq!(c.title(), "Upper back, Glutes: 11,015 lb");
    assert_eq!(
        c.description(),
        "47m, 10 sets. Barbell Deadlift, Cable Pulldown."
    );
    assert_eq!(c.alt(), "Muscles worked: Upper back, Glutes.");
}

#[test]
fn the_first_workout_ever_has_no_headline_because_there_was_nothing_to_beat() {
    let c = card(&summary(&[BENCH], 1350.0, None));
    assert_eq!(c.headline, None);
    assert_eq!(c.title(), "Chest: 1,350 lb");
}

#[test]
fn a_bodyweight_workout_counts_reps_and_never_ties_at_zero_pounds() {
    let mut s = summary(&["0652"], 0.0, Some(0.0));
    assert_eq!(card(&s).headline, None);
    assert_eq!(card(&s).title(), "Upper back: 148 reps");
    s.rep_count = 1;
    assert_eq!(card(&s).amount, "1 rep");
}

#[test]
fn with_no_headline_and_no_known_exercise_the_amount_leads() {
    let c = card(&summary(&[NOT_IN_CATALOG], 1350.0, None));
    assert_eq!(c.headline, None);
    assert!(c.muscles.is_empty());
    assert_eq!(c.title(), "Workout: 1,350 lb");
    assert_eq!(c.description(), "47m, 10 sets.");
    assert_eq!(c.alt(), "Workout: 1,350 lb");
}

#[test]
fn long_lists_are_cut_short_in_the_text_under_the_picture() {
    let s = summary(
        &[SQUAT, BENCH, PULLDOWN, LATERAL_RAISE],
        5000.0,
        Some(9000.0),
    );
    assert_eq!(
        card(&s).title(),
        "Chest, Front delts, Rear delts +2 more: 5,000 lb"
    );
    assert_eq!(
        card(&s).description(),
        "47m, 10 sets. Barbell Full Squat, Barbell Bench Press, Cable Pulldown +1 more."
    );
}

#[test]
fn numbers_and_times_read_the_way_the_app_writes_them() {
    let amount = |v| card(&summary(&[BENCH], v, None)).amount;
    assert_eq!(amount(102.3), "102.3 lb");
    assert_eq!(amount(999.0), "999 lb");
    assert_eq!(amount(1_234_567.5), "1,234,567.5 lb");
    let effort = |duration_s, set_count| {
        let mut s = summary(&[BENCH], 1.0, None);
        (s.duration_s, s.set_count) = (duration_s, set_count);
        card(&s).effort
    };
    assert_eq!(effort(45, 1), "45s, 1 set");
    assert_eq!(effort(60, 2), "1m, 2 sets");
    assert_eq!(effort(3720, 16), "1h 02m, 16 sets");
}

// ---------- the picture ----------

#[test]
fn every_kind_of_workout_draws_a_full_size_card_with_clear_margins() {
    let mut exercise_record = summary(&[BENCH, SQUAT], 9000.0, Some(13920.0));
    exercise_record.records = vec![record(BENCH, RecordKind::Heaviest)];
    let everything: Vec<String> = every_muscle();
    let everything: Vec<&str> = everything.iter().map(String::as_str).collect();
    let mut huge = summary(&everything, 9_999_999.9, Some(1.0));
    huge.duration_s = 12 * 3600;
    huge.set_count = 900;
    let cases = [
        (
            "record",
            summary(
                &[SQUAT, BENCH, PULLDOWN, LATERAL_RAISE],
                14585.0,
                Some(13920.0),
            ),
        ),
        ("exercise-record", exercise_record),
        ("tie", summary(&[BENCH], 1000.0, Some(1000.0))),
        (
            "ordinary",
            summary(&[DEADLIFT, PULLDOWN], 11015.0, Some(14585.0)),
        ),
        (
            "ordinary-many",
            summary(
                &[SQUAT, BENCH, PULLDOWN, LATERAL_RAISE],
                5000.0,
                Some(9000.0),
            ),
        ),
        (
            "bodyweight",
            summary(&["0652", "0662", "0472"], 0.0, Some(14585.0)),
        ),
        ("first", summary(&[BENCH], 1350.0, None)),
        ("unknown", summary(&[NOT_IN_CATALOG], 1350.0, None)),
        (
            "unknown-record",
            summary(&[NOT_IN_CATALOG], 1350.0, Some(900.0)),
        ),
        ("everything-record", huge),
        ("everything", summary(&everything, 5000.0, Some(9000.0))),
    ];
    for (name, s) in cases {
        let picture = draw(name, &s);
        assert_eq!(
            (picture.width(), picture.height()),
            (WIDTH, HEIGHT),
            "{name}"
        );
        let edge = 40;
        for y in 0..HEIGHT {
            for x in 0..WIDTH {
                if x >= edge && x < WIDTH - edge && y >= edge && y < HEIGHT - edge {
                    continue;
                }
                let p = picture.pixel(x, y).unwrap();
                assert_eq!(
                    [p.red(), p.green(), p.blue()],
                    BACKGROUND,
                    "{name} at {x},{y}"
                );
            }
        }
        if !card(&s).muscles.is_empty() {
            // Only background in the gap, so the words never run into the map.
            let gap = count(&picture, MAP_LEFT, MAP_LEFT + 8, BACKGROUND);
            assert_eq!(gap, 8 * HEIGHT as usize, "{name}: words reach the map");
        }
    }
}

/// One catalog exercise for each region that has one, by its main muscle.
fn every_muscle() -> Vec<String> {
    let file: serde_json::Value =
        serde_json::from_str(include_str!("../../../web/data/exercises.json")).unwrap();
    let mut seen = std::collections::BTreeMap::new();
    for e in file["exercises"].as_array().unwrap() {
        let region = e["primary"][0].as_str().unwrap().to_owned();
        seen.entry(region)
            .or_insert_with(|| e["id"].as_str().unwrap().to_owned());
    }
    seen.into_values().collect()
}

#[test]
fn only_an_earned_headline_puts_orange_on_the_words() {
    let record = draw("record-one", &summary(&[BENCH], 1100.0, Some(1000.0)));
    let ordinary = draw("ordinary-one", &summary(&[BENCH], 900.0, Some(1000.0)));
    assert!(count(&record, 0, MAP_LEFT, ACCENT) > 1000);
    assert_eq!(count(&ordinary, 0, MAP_LEFT, ACCENT), 0);
}

#[test]
fn the_map_lights_the_muscles_that_were_worked() {
    let front = |s: &Summary| count(&draw("map", s), 616, 880, ACCENT);
    let back = |s: &Summary| count(&draw("map", s), 892, 1156, ACCENT);
    let bench = summary(&[BENCH], 900.0, Some(1000.0));
    let deadlift = summary(&[DEADLIFT], 900.0, Some(1000.0));
    assert!(
        front(&bench) > 1000 && back(&bench) == 0,
        "chest is in front"
    );
    assert!(
        front(&deadlift) == 0 && back(&deadlift) > 1000,
        "glutes are behind"
    );
}

#[test]
fn a_workout_with_no_known_exercise_has_no_unlit_body() {
    let picture = draw("no-map", &summary(&[NOT_IN_CATALOG], 0.0, None));
    assert_eq!(count(&picture, 0, WIDTH, ACCENT), 0);
    assert_eq!(
        count(&picture, 1000, WIDTH, BACKGROUND),
        200 * HEIGHT as usize
    );
}
