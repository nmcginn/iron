//! HTTP-to-core translation. Handlers stay short: they hold no rules (decision 4).

use axum::{Json, Router, extract::State, routing::get};
use serde::Serialize;

/// Shared by every handler. Grows a store and an auth mode in M3.
#[derive(Clone, Debug)]
pub struct AppState {
    /// Git sha in a deploy, `"dev"` locally. Reported by `/api/health`.
    pub version: String,
}

impl AppState {
    /// Reads `TETSU_VERSION` from the environment, defaulting to `"dev"`.
    pub fn from_env() -> Self {
        Self {
            version: std::env::var("TETSU_VERSION").unwrap_or_else(|_| "dev".to_owned()),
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

/// The whole `/api` surface. No auth is needed for `/api/health` (PLAN § API).
pub fn router(state: AppState) -> Router {
    Router::new()
        .route("/api/health", get(health))
        .with_state(state)
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{body::Body, http::Request};
    use http_body_util::BodyExt;
    use tower::ServiceExt;

    #[tokio::test]
    async fn health_returns_ok_with_version() {
        let app = router(AppState {
            version: "abc123".to_owned(),
        });
        let res = app
            .oneshot(Request::get("/api/health").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(res.status(), 200);
        let bytes = res.into_body().collect().await.unwrap().to_bytes();
        let json: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(json, serde_json::json!({"ok": true, "version": "abc123"}));
    }

    #[tokio::test]
    async fn unknown_api_route_is_404() {
        let app = router(AppState {
            version: "dev".to_owned(),
        });
        let res = app
            .oneshot(Request::get("/api/nope").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(res.status(), 404);
    }
}
