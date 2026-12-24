//! The files built into this crate: the exercise catalog the browser uses, and the outlines,
//! labels and colours `make card-data` copies from the web app.

use std::collections::HashMap;
use std::sync::LazyLock;

use serde::Deserialize;

use crate::CardError;

#[derive(Deserialize)]
pub struct Exercise {
    id: String,
    pub name: String,
    pub primary: Vec<String>,
    pub secondary: Vec<String>,
}

#[derive(Deserialize)]
struct CatalogFile {
    exercises: Vec<Exercise>,
}

#[derive(Deserialize)]
pub struct Region {
    pub id: String,
    pub label: String,
}

/// `#rrggbb`.
#[derive(Deserialize)]
pub struct Colors {
    pub background: String,
    pub text: String,
    pub text_dim: String,
    pub accent: String,
    pub muscle_base: String,
    pub muscle_secondary: String,
    pub muscle_primary: String,
}

/// One side of the body: SVG `points` strings in a 1000 × 2000 box.
#[derive(Deserialize)]
pub struct View {
    pub base: Vec<String>,
    pub regions: HashMap<String, Vec<String>>,
}

#[derive(Deserialize)]
pub struct Theme {
    pub colors: Colors,
    /// In the order the app lists them.
    pub regions: Vec<Region>,
    pub front: View,
    pub back: View,
}

pub type Catalog = HashMap<String, Exercise>;

// Parsed on first use, so a Lambda that only saves workouts never pays for them.
static CATALOG: LazyLock<Option<Catalog>> = LazyLock::new(|| {
    let file: CatalogFile =
        serde_json::from_str(include_str!("../../../web/data/exercises.json")).ok()?;
    Some(
        file.exercises
            .into_iter()
            .map(|e| (e.id.clone(), e))
            .collect(),
    )
});
static THEME: LazyLock<Option<Theme>> =
    LazyLock::new(|| serde_json::from_str(include_str!("../data/card.json")).ok());

pub fn catalog() -> Result<&'static Catalog, CardError> {
    CATALOG
        .as_ref()
        .ok_or(CardError::BadAsset("exercise catalog"))
}

pub fn theme() -> Result<&'static Theme, CardError> {
    THEME.as_ref().ok_or(CardError::BadAsset("card data"))
}
