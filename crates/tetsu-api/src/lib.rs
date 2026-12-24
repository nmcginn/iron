//! HTTP-to-core translation. Handlers stay short: they hold no rules (decision 4).
//!
//! Extract the user, validate via core, load, compute via core, store, respond.

mod auth;
mod dynamo;
mod error;
mod memory;
mod preview;
mod routes;
mod store;

use std::sync::Arc;

use axum::{Json, Router, extract::State, routing::get};
use serde::Serialize;

pub use auth::{AuthMode, UserId};
pub use dynamo::DynamoStore;
pub use error::ApiError;
pub use memory::MemoryStore;
pub use routes::MAX_BODY_BYTES;
pub use store::{Change, Export, Loaded, Shared, Store, StoreError, StoredWorkout};

/// Shared by every handler.
#[derive(Clone)]
pub struct AppState {
    /// Git sha in a deploy, `"dev"` locally. Reported by `/api/health`.
    pub version: String,
    pub auth: AuthMode,
    pub store: Arc<dyn Store>,
    /// Where people reach the site, with no slash at the end: `https://tetsu.example.com`. Link
    /// previews need it, because CloudFront doesn't pass on the address that was asked for.
    pub site_url: String,
}

impl AppState {
    /// Reads `TETSU_VERSION` from the environment, defaulting to `"dev"`.
    pub fn from_env(auth: AuthMode, store: Arc<dyn Store>, site_url: String) -> Self {
        Self {
            version: std::env::var("TETSU_VERSION").unwrap_or_else(|_| "dev".to_owned()),
            auth,
            store,
            site_url,
        }
    }
}

#[derive(Serialize)]
struct Health {
    ok: bool,
    version: String,
}

async fn health(State(state): State<AppState>) -> Json<Health> {
    Json(Health {
        ok: true,
        version: state.version,
    })
}

/// The whole `/api` surface, and the pages behind shared links. Every route needs a user except
/// `GET /api/health`, `GET /api/shared/{id}`, `GET /s/{id}` and `GET /s/{id}/card.png`
/// (PLAN § API).
pub fn router(state: AppState) -> Router {
    Router::new()
        .route("/api/health", get(health))
        .merge(routes::routes())
        .merge(preview::routes())
        .with_state(state)
}
