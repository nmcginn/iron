//! Local dev server: serves `web/` and `/api` on 127.0.0.1 (`make run`).

use std::net::SocketAddr;

use anyhow::{Context, bail};
use std::sync::Arc;

use tetsu_api::{AppState, AuthMode, MemoryStore, router};
use tower_http::services::ServeDir;

fn port_from_args() -> anyhow::Result<u16> {
    let mut args = std::env::args().skip(1);
    let mut port = 8080;
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--port" => {
                let value = args
                    .next()
                    .context("--port needs a number, e.g. --port 8080")?;
                port = value
                    .parse()
                    .with_context(|| format!("--port {value:?} is not a valid port number"))?;
            }
            other => bail!("unknown argument {other:?}; the only option is --port <number>"),
        }
    }
    Ok(port)
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let port = port_from_args()?;
    // Store errors are logged, never sent to the browser; show them in this terminal.
    tracing_subscriber::fmt()
        .with_max_level(tracing::Level::INFO)
        .init();
    // `web/` is exactly what gets served in production, so no build step sits in between.
    // In-memory and dev-auth: data lives until this process exits, and any
    // `Authorization: Bearer dev:<name>` is that user. Never used in a deploy.
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let store = Arc::new(MemoryStore::new());
    let state = AppState::from_env(AuthMode::Dev, store, format!("http://{addr}"));
    let app = router(state).fallback_service(ServeDir::new("web"));
    let listener = tokio::net::TcpListener::bind(addr).await.with_context(|| {
        format!("couldn't listen on {addr}; is another server using that port?")
    })?;
    println!("Tetsu running at http://{addr}");
    axum::serve(listener, app).await?;
    Ok(())
}
