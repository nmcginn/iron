//! Lambda shell: the same router under `lambda_http`. No AWS SDK yet (M8).

use tetsu_api::{AppState, router};

#[tokio::main]
async fn main() -> Result<(), lambda_http::Error> {
    lambda_http::run(router(AppState::from_env())).await
}
