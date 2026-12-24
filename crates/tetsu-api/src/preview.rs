//! What a shared link opens first (PLAN § Link previews). Chat apps never see the part of an
//! address after `#`, where the app's own share screen lives, so the link points here: a small
//! page that carries the preview's words and picture, and sends people on to the app.

use axum::{
    Router,
    extract::{Path, State, rejection::PathRejection},
    http::{
        HeaderValue, StatusCode,
        header::{CACHE_CONTROL, CONTENT_TYPE},
    },
    response::{IntoResponse, Response},
    routing::get,
};
use tetsu_card::{Card, HEIGHT, WIDTH};
use uuid::Uuid;

use crate::{AppState, error::ApiError, routes::find_shared};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/s/{id}", get(get_page))
        .route("/s/{id}/card.png", get(get_card))
}

type RawId = Result<Path<String>, PathRejection>;

async fn describe(state: &AppState, raw_id: RawId) -> Result<(Uuid, Card), ApiError> {
    let shared = find_shared(state, raw_id).await?;
    let card = Card::describe(&shared.summary, &shared.custom_exercises).map_err(unavailable)?;
    Ok((shared.summary.workout_id, card))
}

fn unavailable(cause: tetsu_card::CardError) -> ApiError {
    tracing::error!(%cause, "couldn't make a preview card");
    ApiError::SharedUnavailable
}

/// Always a page that leads into the app, whose share screen explains a dead link or offers to
/// try again. Someone who tapped a link should never be shown JSON.
async fn get_page(State(state): State<AppState>, raw_id: RawId) -> Response {
    let asked_for = raw_id
        .as_ref()
        .ok()
        .and_then(|Path(raw)| Uuid::parse_str(raw).ok());
    let (status, html) = match describe(&state, raw_id).await {
        Ok((id, card)) => (
            StatusCode::OK,
            page(&preview_tags(&state.site_url, id, &card), Some(id)),
        ),
        // The same page for every dead link: no id in it, and nothing to tell them apart.
        Err(ApiError::DeadLink) => (StatusCode::NOT_FOUND, page("", None)),
        Err(_) => (StatusCode::INTERNAL_SERVER_ERROR, page("", asked_for)),
    };
    respond(status, "text/html; charset=utf-8", html.into())
}

async fn get_card(State(state): State<AppState>, raw_id: RawId) -> Response {
    let drawn = match describe(&state, raw_id).await {
        Ok((_, card)) => card.draw().map_err(unavailable),
        Err(e) => Err(e),
    };
    match drawn {
        Ok(png) => respond(StatusCode::OK, "image/png", png),
        Err(e) => no_store(e.into_response()),
    }
}

fn respond(status: StatusCode, content_type: &'static str, body: Vec<u8>) -> Response {
    no_store((status, [(CONTENT_TYPE, content_type)], body).into_response())
}

/// Nothing we run may keep a copy past "Stop sharing". Chat apps keep their own regardless, which
/// the Share panel says.
fn no_store(mut response: Response) -> Response {
    response
        .headers_mut()
        .insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

/// Open Graph tags, which every chat app reads, and the one Twitter tag that asks for the large
/// picture. Picture addresses have to be absolute.
fn preview_tags(site_url: &str, id: Uuid, card: &Card) -> String {
    let link = format!("{site_url}/s/{id}");
    [
        ("property", "og:site_name", "Tetsu".to_owned()),
        ("property", "og:type", "website".to_owned()),
        ("property", "og:url", link.clone()),
        ("property", "og:title", card.title()),
        ("property", "og:description", card.description()),
        ("property", "og:image", format!("{link}/card.png")),
        ("property", "og:image:type", "image/png".to_owned()),
        ("property", "og:image:width", WIDTH.to_string()),
        ("property", "og:image:height", HEIGHT.to_string()),
        ("property", "og:image:alt", card.alt()),
        ("name", "twitter:card", "summary_large_image".to_owned()),
    ]
    .iter()
    .map(|(key, name, value)| format!("<meta {key}=\"{name}\" content=\"{}\">\n", escape(value)))
    .collect()
}

/// The app's own two themes, for the moment this page is up (`web/css/app.css`; a test in
/// `tests/js/pwa.test.js` compares them).
const LOOK: &str = r##"<meta name="theme-color" content="#14171a" media="(prefers-color-scheme: dark)">
<meta name="theme-color" content="#eef1f3" media="(prefers-color-scheme: light)">
<style>
body { margin: 16px; background: #14171a; color: #e8ecef; font: 1rem system-ui, sans-serif }
a { color: inherit }
@media (prefers-color-scheme: light) { body { background: #eef1f3; color: #14171a } }
</style>"##;

/// The hop is a script, not a `<meta http-equiv="refresh">`: some preview readers follow a refresh,
/// and would then describe the app's empty front page instead. `replace` keeps Back working.
fn page(tags: &str, id: Option<Uuid>) -> String {
    let target = format!(
        "/#/share/{}",
        id.map(|id| id.to_string()).unwrap_or_default()
    );
    format!(
        r##"<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
{LOOK}
<title>Tetsu</title>
{tags}<script>location.replace("{target}");</script>
</head>
<body>
<a href="{target}">Open this workout</a>
</body>
</html>
"##
    )
}

fn escape(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

#[cfg(test)]
mod tests {
    use super::escape;

    #[test]
    fn a_name_cannot_break_out_of_its_tag() {
        assert_eq!(escape(r#""><script>&"#), "&quot;&gt;&lt;script&gt;&amp;");
    }
}
