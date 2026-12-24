//! Exercises people make themselves (PLAN § Custom exercises).

use serde::{Deserialize, Serialize};

use crate::model::ExerciseId;

pub const MAX_NAME_CHARS: usize = 60;

/// The equipment groups of the catalog, spelled as they are in `web/data/exercises.json`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Equipment {
    Cable,
    Bodyweight,
    Dumbbell,
    Barbell,
    Band,
    Kettlebell,
}

/// The 17 muscle regions, in PLAN's order, which is also the order they are stored in.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Region {
    Chest,
    FrontDelts,
    RearDelts,
    Biceps,
    Triceps,
    Forearms,
    Abs,
    Obliques,
    Traps,
    UpperBack,
    LowerBack,
    Glutes,
    Quads,
    Hamstrings,
    Adductors,
    Abductors,
    Calves,
}

impl Region {
    /// The id the catalog and the muscle map use.
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Chest => "chest",
            Self::FrontDelts => "front_delts",
            Self::RearDelts => "rear_delts",
            Self::Biceps => "biceps",
            Self::Triceps => "triceps",
            Self::Forearms => "forearms",
            Self::Abs => "abs",
            Self::Obliques => "obliques",
            Self::Traps => "traps",
            Self::UpperBack => "upper_back",
            Self::LowerBack => "lower_back",
            Self::Glutes => "glutes",
            Self::Quads => "quads",
            Self::Hamstrings => "hamstrings",
            Self::Adductors => "adductors",
            Self::Abductors => "abductors",
            Self::Calves => "calves",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CustomExercise {
    /// `c_<uuid>`, made on the phone, so a retried save never makes a second one.
    pub id: ExerciseId,
    pub name: String,
    pub equipment: Equipment,
    pub primary: Vec<Region>,
    #[serde(default)]
    pub secondary: Vec<Region>,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum CustomExerciseError {
    #[error("\"{0}\" is a built-in exercise, so it can't be changed. Make a new one instead.")]
    BuiltIn(String),
    #[error("The exercise has no name. Give it one.")]
    NoName,
    #[error("The name is {0} characters long; the limit is 60. Shorten it.")]
    NameTooLong(usize),
    #[error("The exercise has no main muscle. Pick at least one.")]
    NoPrimary,
}

/// A name as it is kept: every run of spaces, line breaks and control characters is one space, and
/// there are none at the ends.
pub(crate) fn on_one_line(name: &str) -> String {
    name.split(|c: char| c.is_whitespace() || c.is_control())
        .filter(|word| !word.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

/// Check an exercise and return it normalised: the name on one line without stray spaces, each
/// region once and in PLAN's order, and no main muscle listed again as secondary.
///
/// # Errors
/// Returns the first [`CustomExerciseError`] found.
pub fn validate_custom_exercise(
    mut e: CustomExercise,
) -> Result<CustomExercise, CustomExerciseError> {
    if !e.id.is_custom() {
        return Err(CustomExerciseError::BuiltIn(e.id.to_string()));
    }
    e.name = on_one_line(&e.name);
    if e.name.is_empty() {
        return Err(CustomExerciseError::NoName);
    }
    let chars = e.name.chars().count();
    if chars > MAX_NAME_CHARS {
        return Err(CustomExerciseError::NameTooLong(chars));
    }
    if e.primary.is_empty() {
        return Err(CustomExerciseError::NoPrimary);
    }
    e.primary.sort_unstable();
    e.primary.dedup();
    e.secondary.retain(|r| !e.primary.contains(r));
    e.secondary.sort_unstable();
    e.secondary.dedup();
    Ok(e)
}
