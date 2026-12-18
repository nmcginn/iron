//! Who is calling. The mode is fixed when the binary starts, so the Lambda can never
//! accept the dev header (CLAUDE.md: never weaken auth).

use axum::{extract::FromRequestParts, http::request::Parts};
use lambda_http::request::RequestContext;

use crate::{AppState, error::ApiError};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AuthMode {
    /// `tetsu-local` only: `Authorization: Bearer dev:<name>` is user `dev:<name>`.
    Dev,
    /// Deployed: API Gateway's JWT authorizer has already verified the Cognito token, and
    /// the user is its `sub` claim. Any `Authorization` header is ignored.
    ApiGateway,
}

/// The authenticated user's id, used as the DynamoDB partition key (`USER#<id>`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UserId(pub String);

impl FromRequestParts<AppState> for UserId {
    type Rejection = ApiError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let id = match state.auth {
            AuthMode::Dev => dev_user(parts),
            AuthMode::ApiGateway => gateway_user(parts),
        };
        id.map(Self).ok_or(ApiError::Unauthorized)
    }
}

fn dev_user(parts: &Parts) -> Option<String> {
    let value = parts.headers.get("authorization")?.to_str().ok()?;
    let name = value.strip_prefix("Bearer dev:")?;
    (!name.trim().is_empty()).then(|| format!("dev:{name}"))
}

fn gateway_user(parts: &Parts) -> Option<String> {
    let RequestContext::ApiGatewayV2(ctx) = parts.extensions.get::<RequestContext>()? else {
        return None;
    };
    let sub = ctx.authorizer.as_ref()?.jwt.as_ref()?.claims.get("sub")?;
    (!sub.is_empty()).then(|| sub.clone())
}
