//! One error type for every handler. Each renders as `{"error": "<message>"}` with the
//! status from PLAN § API, and the message is written for the person holding the phone.

use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde_json::json;
use tetsu_core::{CustomExerciseError, RoutineError, ValidationError};

use crate::store::StoreError;

#[derive(Debug, thiserror::Error)]
pub enum ApiError {
    /// 401. The exact text is part of the contract (ROADMAP M3).
    #[error("Sign in required.")]
    Unauthorized,
    #[error(transparent)]
    Invalid(#[from] ValidationError),
    #[error(transparent)]
    InvalidExercise(#[from] CustomExerciseError),
    #[error(transparent)]
    InvalidRoutine(#[from] RoutineError),
    /// 400 for everything else wrong with the request itself.
    #[error("{0}")]
    BadRequest(String),
    #[error("That workout wasn't found. It may have been deleted.")]
    NotFound,
    #[error(
        "The server is busy saving other changes. Your workout is safe; try again in a moment."
    )]
    Conflict,
    /// 409 for sharing. [`Self::Conflict`] talks about saving, which would be wrong here.
    #[error(
        "This workout can't be shared, because its link already belongs to another account. The workout itself is still saved."
    )]
    ShareTaken,
    /// The public 404. One text for every kind of dead link, so a reply never confirms that a
    /// workout exists (PLAN § Sharing).
    #[error(
        "This link doesn't work. The workout may have been deleted, or its owner stopped sharing it."
    )]
    DeadLink,
    /// The public 500. [`Self::Internal`] is written for the person who logged the workout.
    #[error("Couldn't load this workout right now. Try again in a minute.")]
    SharedUnavailable,
    /// 500 for an export. [`Self::Internal`] promises a retry, and nothing retries an export.
    #[error(
        "Couldn't read everything you've logged, so there is no file. Nothing was changed. Try again in a minute."
    )]
    ExportUnavailable,
    #[error(
        "That workout is too large to save (the limit is 256 KB). Shorten the notes or split it in two."
    )]
    TooLarge,
    #[error("That exercise is too large to save (the limit is 256 KB). Shorten its name.")]
    ExerciseTooLarge,
    #[error("That routine is too large to save (the limit is 256 KB). Shorten its name.")]
    RoutineTooLarge,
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
            Self::Invalid(_)
            | Self::InvalidExercise(_)
            | Self::InvalidRoutine(_)
            | Self::BadRequest(_) => StatusCode::BAD_REQUEST,
            Self::NotFound | Self::DeadLink => StatusCode::NOT_FOUND,
            Self::Conflict | Self::ShareTaken => StatusCode::CONFLICT,
            Self::TooLarge | Self::ExerciseTooLarge | Self::RoutineTooLarge => {
                StatusCode::PAYLOAD_TOO_LARGE
            }
            Self::Internal | Self::SharedUnavailable | Self::ExportUnavailable => {
                StatusCode::INTERNAL_SERVER_ERROR
            }
        };
        (status, Json(json!({ "error": self.to_string() }))).into_response()
    }
}
