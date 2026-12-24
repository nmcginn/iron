//! What a card says.
//!
//! Most workouts aren't records, so a headline is a bonus and never a blank to fill. Without one
//! the muscles worked move up and lead; without those either, the amount lifted does.

use std::collections::{HashMap, HashSet};

use tetsu_core::{CustomExercise, ExerciseId, Region, Summary};

use crate::CardError;
use crate::data::{catalog, theme};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Level {
    Primary,
    Secondary,
}

/// How many muscles or exercises a line of text names before it says "+2 more".
const MAX_NAMED: usize = 3;

#[derive(Debug, Clone)]
pub struct Card {
    /// Something worth celebrating, or `None` on an ordinary day.
    pub headline: Option<String>,
    /// Labels of the main muscles worked. Empty if no exercise is known.
    pub muscles: Vec<String>,
    /// "11,015 lb", or "148 reps" when nothing was weighted.
    pub amount: String,
    /// "47m, 10 sets"
    pub effort: String,
    exercises: Vec<String>,
    pub(crate) load: HashMap<String, Level>,
}

impl Card {
    /// `custom` is the exercises the owner made that this workout uses. An exercise in neither
    /// that nor the catalog was deleted, and is left out.
    ///
    /// # Errors
    /// Only if a file built into this crate can't be read.
    pub fn describe(summary: &Summary, custom: &[CustomExercise]) -> Result<Self, CardError> {
        let catalog = catalog()?;
        let mut load = HashMap::new();
        let mut exercises = Vec::new();
        for entry in &summary.per_exercise {
            let id = &entry.exercise_id;
            let (name, primary, secondary) = if let Some(e) = catalog.get(id.as_str()) {
                (&e.name, e.primary.clone(), e.secondary.clone())
            } else if let Some(e) = custom.iter().find(|e| e.id == *id) {
                (&e.name, region_ids(&e.primary), region_ids(&e.secondary))
            } else {
                continue;
            };
            exercises.push(name.clone());
            for region in secondary {
                load.entry(region).or_insert(Level::Secondary);
            }
            for region in primary {
                load.insert(region, Level::Primary);
            }
        }
        let muscles = theme()?
            .regions
            .iter()
            .filter(|r| load.get(&r.id) == Some(&Level::Primary))
            .map(|r| r.label.clone())
            .collect();
        let sets = count(summary.set_count, "set", "sets");
        Ok(Self {
            headline: headline(summary),
            muscles,
            amount: if summary.volume_lb > 0.0 {
                format!("{} lb", grouped(summary.volume_lb))
            } else {
                count(summary.rep_count, "rep", "reps")
            },
            effort: format!("{}, {sets}", duration(summary.duration_s)),
            exercises,
            load,
        })
    }

    /// The bold line a chat app prints under the picture.
    #[must_use]
    pub fn title(&self) -> String {
        let lead = match &self.headline {
            Some(headline) => headline.trim_end_matches('!').to_owned(),
            None if self.muscles.is_empty() => "Workout".to_owned(),
            None => some_of(&self.muscles),
        };
        format!("{lead}: {}", self.amount)
    }

    /// The smaller line, in the apps that show one.
    #[must_use]
    pub fn description(&self) -> String {
        if self.exercises.is_empty() {
            return format!("{}.", self.effort);
        }
        format!("{}. {}.", self.effort, some_of(&self.exercises))
    }

    /// The picture in words, for someone who can't see it.
    #[must_use]
    pub fn alt(&self) -> String {
        if self.muscles.is_empty() {
            return self.title();
        }
        format!("Muscles worked: {}.", self.muscles.join(", "))
    }
}

fn region_ids(regions: &[Region]) -> Vec<String> {
    regions.iter().map(|r| r.as_str().to_owned()).collect()
}

/// The best thing to say about this workout, if there is one. "Workout complete" isn't on the
/// list: it is true of every workout, so it would only push the interesting part down.
fn headline(s: &Summary) -> Option<String> {
    if s.is_volume_record {
        return Some("New volume record!".to_owned());
    }
    // One exercise can set several records at once (heaviest and most volume, say).
    let improved: HashSet<&ExerciseId> = s.records.iter().map(|r| &r.exercise_id).collect();
    match improved.len() {
        0 => {}
        1 => return Some("New exercise record!".to_owned()),
        n => return Some(format!("{n} exercise records!")),
    }
    #[allow(clippy::float_cmp)] // both are rounded to 0.1 lb by tetsu-core
    let tied = s.volume_lb > 0.0 && s.previous_best_volume_lb == Some(s.volume_lb);
    tied.then(|| "Matched their best".to_owned())
}

fn some_of(names: &[String]) -> String {
    let shown = names
        .iter()
        .take(MAX_NAMED)
        .cloned()
        .collect::<Vec<_>>()
        .join(", ");
    match names.len().saturating_sub(MAX_NAMED) {
        0 => shown,
        more => format!("{shown} +{more} more"),
    }
}

fn count(n: u32, one: &str, many: &str) -> String {
    format!(
        "{} {}",
        grouped(f64::from(n)),
        if n == 1 { one } else { many }
    )
}

/// `11015.0` as "11,015" and `102.5` as "102.5", like `formatVolume` in web/js/core/format.js.
fn grouped(n: f64) -> String {
    let text = format!("{:.1}", (n * 10.0).round() / 10.0);
    let (whole, tenths) = text.split_once('.').unwrap_or((&text, "0"));
    let mut out = String::new();
    for (i, digit) in whole.chars().enumerate() {
        if i > 0 && (whole.len() - i).is_multiple_of(3) {
            out.push(',');
        }
        out.push(digit);
    }
    if tenths != "0" {
        out.push('.');
        out.push_str(tenths);
    }
    out
}

/// "45s", "47m" or "1h 02m", like `formatDuration` in web/js/core/format.js.
fn duration(seconds: u64) -> String {
    let minutes = seconds / 60;
    match (minutes / 60, minutes) {
        (0, 0) => format!("{seconds}s"),
        (0, m) => format!("{m}m"),
        (h, m) => format!("{h}h {:02}m", m % 60),
    }
}
