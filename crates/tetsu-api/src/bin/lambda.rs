//! Lambda shell: the same router under `lambda_http`, with API Gateway auth.
//!
//! The DynamoDB store arrives in M8. Until then this refuses to start rather than run on
//! `MemoryStore`, which would silently lose every workout when the container recycles.

use anyhow::bail;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    bail!("tetsu-lambda has no DynamoDB store yet (milestone M8); use tetsu-local for now")
}
