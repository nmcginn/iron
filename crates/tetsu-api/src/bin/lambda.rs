//! Lambda shell: the same router under `lambda_http`, on DynamoDB, behind API Gateway's JWT
//! authorizer. No rules live here (decision 4).
//!
//! The auth mode is fixed in this file, so this binary can never accept the dev bearer token.

use std::sync::Arc;

use tetsu_api::{AppState, AuthMode, DynamoStore, router};

#[tokio::main]
async fn main() -> Result<(), lambda_http::Error> {
    tracing_subscriber::fmt()
        .json()
        .with_max_level(tracing::Level::INFO)
        .with_current_span(false)
        .without_time() // CloudWatch stamps every line already
        .init();
    // Fails at start, with a message naming the variable, if the deploy forgot `TABLE_NAME`.
    let store = DynamoStore::from_env().await?;
    let site_url = std::env::var("SITE_URL")
        .map_err(|_| "SITE_URL is not set; the site's address comes from the deploy")?;
    let state = AppState::from_env(AuthMode::ApiGateway, Arc::new(store), site_url);
    lambda_http::run(router(state)).await
}
