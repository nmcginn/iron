//! One error type for every handler. Each renders as `{"error": "<message>"}` with the
//! status from PLAN § API, and the message is written for the person holding the phone.

use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde_json::json;
use tetsu_core::ValidationError;

use crate::store::StoreError;

#[derive(Debug, thiserror::Error)]
pub enum ApiError {
    /// 401. The exact text is part of the contract (ROADMAP M3).
    #[error("Sign in required.")]
    Unauthorized,
    #[error(transparent)]
    Invalid(#[from] ValidationError),
    /// 400 for everything else wrong with the request itself.
    #[error("{0}")]
    BadRequest(String),
    #[error("That workout wasn't found. It may have been deleted.")]
    NotFound,
    #[error(
        "The server is busy saving other changes. Your workout is safe; try again in a moment."
    )]
    Conflict,
    #[error(
        "That workout is too large to save (the limit is 256 KB). Shorten the notes or split it in two."
    )]
    TooLarge,
    /// 500. The cause is logged, never sent: it may name AWS internals.
    #[error("Something went wrong on our side. Your workout is safe on this phone; it will retry.")]
    Internal,
}

impl From<StoreError> for ApiError {
    fn from(e: StoreError) -> Self {
        match e {
            // Handlers retry conflicts themselves; one that escapes is a 409 after 3 tries.
            StoreError::Conflict => Self::Conflict,
            StoreError::Backend(cause) => {
                tracing::error!(%cause, "store error");
                Self::Internal
            }
        }
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let status = match self {
            Self::Unauthorized => StatusCode::UNAUTHORIZED,
            Self::Invalid(_) | Self::BadRequest(_) => StatusCode::BAD_REQUEST,
            Self::NotFound => StatusCode::NOT_FOUND,
            Self::Conflict => StatusCode::CONFLICT,
            Self::TooLarge => StatusCode::PAYLOAD_TOO_LARGE,
            Self::Internal => StatusCode::INTERNAL_SERVER_ERROR,
        };
        (status, Json(json!({ "error": self.to_string() }))).into_response()
    }
}
