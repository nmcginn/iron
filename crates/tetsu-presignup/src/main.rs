//! Lambda shell for the pre-sign-up trigger. `ALLOWED_EMAILS` is set from a GitHub secret by
//! the deploy (never committed).

use lambda_runtime::{Error, service_fn};

#[tokio::main]
async fn main() -> Result<(), Error> {
    tracing_subscriber::fmt()
        .json()
        .with_max_level(tracing::Level::INFO)
        .without_time() // CloudWatch stamps every line already
        .init();
    // Unset reads as empty, which rejects everyone: the safe way to be misconfigured.
    let allowlist = std::env::var("ALLOWED_EMAILS").unwrap_or_default();
    let allowlist = allowlist.as_str();
    lambda_runtime::run(service_fn(move |event| {
        tetsu_presignup::handler(event, allowlist)
    }))
    .await
}
