//! The `/api` handlers for stats and workouts (PLAN § API, § Storage).
//!
//! Saving has two paths. The common one, a workout newer than everything stored, folds
//! into the current stats in one step. Anything else (an edit, a delete, a back-dated
//! create) rebuilds the stats from every workout, because records are judged against
//! only what came earlier (PLAN § Records).

use axum::{
    Json, Router,
    body::Bytes,
    extract::{
        DefaultBodyLimit, Path, Query, State,
        rejection::{BytesRejection, QueryRejection},
    },
    http::StatusCode,
    routing::{get, put},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::{Deserialize, Serialize};
use tetsu_core::{Stats, Summary, Workout, summarize, validate};
use time::OffsetDateTime;
use uuid::Uuid;

use crate::{
    AppState, UserId,
    error::ApiError,
    store::{Change, StoreError, StoredWorkout},
};

/// PLAN § API: bodies over 256 KB are refused with 413.
pub const MAX_BODY_BYTES: usize = 256 * 1024;

/// Another device saving at the same moment moves the stats version. Re-reading and
/// trying again settles that almost always; after this many tries it is a 409.
const MAX_ATTEMPTS: usize = 3;
const DEFAULT_LIMIT: usize = 20;
const MAX_LIMIT: usize = 50;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/stats", get(get_stats))
        .route("/api/workouts", get(list_workouts))
        .route(
            "/api/workouts/{id}",
            put(put_workout).get(get_workout).delete(delete_workout),
        )
        .layer(DefaultBodyLimit::max(MAX_BODY_BYTES))
}

fn parse_id(raw: &str) -> Result<Uuid, ApiError> {
    Uuid::parse_str(raw).map_err(|_| {
        ApiError::BadRequest(format!(
            "\"{raw}\" isn't a valid workout id. Ids look like 0193d2c4-7a10-7000-8000-000000000000."
        ))
    })
}

#[derive(Serialize)]
struct WorkoutResponse {
    workout: Workout,
    summary: Summary,
}

impl From<StoredWorkout> for WorkoutResponse {
    fn from(s: StoredWorkout) -> Self {
        Self {
            workout: s.workout,
            summary: s.summary,
        }
    }
}

async fn get_stats(
    State(state): State<AppState>,
    UserId(user): UserId,
) -> Result<Json<Stats>, ApiError> {
    let (stats, _version) = state.store.get_stats(&user).await?;
    Ok(Json(stats))
}

async fn put_workout(
    State(state): State<AppState>,
    UserId(user): UserId,
    Path(raw_id): Path<String>,
    body: Result<Bytes, BytesRejection>,
) -> Result<Json<WorkoutResponse>, ApiError> {
    let id = parse_id(&raw_id)?;
    let bytes = body.map_err(|rejection| {
        if rejection.status() == StatusCode::PAYLOAD_TOO_LARGE {
            ApiError::TooLarge
        } else {
            ApiError::BadRequest("The workout couldn't be read. Try saving it again.".to_owned())
        }
    })?;
    let workout: Workout = serde_json::from_slice(&bytes).map_err(|e| {
        ApiError::BadRequest(format!(
            "The workout couldn't be read ({e}). Update the app and try again."
        ))
    })?;
    if workout.id != id {
        return Err(ApiError::BadRequest(
            "The id in the address doesn't match the id inside the workout. Update the app and try again."
                .to_owned(),
        ));
    }
    let workout = validate(workout)?;
    save(&state, &user, workout).await.map(|s| Json(s.into()))
}

async fn save(state: &AppState, user: &str, w: Workout) -> Result<StoredWorkout, ApiError> {
    for _ in 0..MAX_ATTEMPTS {
        let loaded = state.store.load(user, w.id).await?;

        // Identical re-PUT (a retry after a lost response): answer from storage, write nothing.
        if let Some(existing) = &loaded.existing
            && existing.workout == w
        {
            return Ok(existing.clone());
        }

        let is_newest = loaded
            .stats
            .latest_sort_key()
            .is_none_or(|latest| w.sort_key() > latest);
        let (summary, stats) = if loaded.existing.is_none() && is_newest {
            let summary = summarize(&w, &loaded.stats);
            let mut stats = loaded.stats;
            stats.apply(&w);
            (summary, stats)
        } else {
            let mut all = state.store.all_workouts(user).await?;
            let summary = summarize(&w, &Stats::rebuild_before(&all, &w));
            all.retain(|other| other.id != w.id);
            all.push(w.clone());
            (summary, Stats::rebuild(&all))
        };

        let stored = StoredWorkout {
            workout: w.clone(),
            summary,
        };
        match state
            .store
            .commit(user, Change::Put(&stored), &stats, loaded.version)
            .await
        {
            Ok(()) => return Ok(stored),
            Err(StoreError::Conflict) => {}
            Err(e) => return Err(e.into()),
        }
    }
    Err(ApiError::Conflict)
}

async fn get_workout(
    State(state): State<AppState>,
    UserId(user): UserId,
    Path(raw_id): Path<String>,
) -> Result<Json<WorkoutResponse>, ApiError> {
    let id = parse_id(&raw_id)?;
    let stored = state.store.get_workout(&user, id).await?;
    stored.map(|s| Json(s.into())).ok_or(ApiError::NotFound)
}

async fn delete_workout(
    State(state): State<AppState>,
    UserId(user): UserId,
    Path(raw_id): Path<String>,
) -> Result<StatusCode, ApiError> {
    let id = parse_id(&raw_id)?;
    for _ in 0..MAX_ATTEMPTS {
        let loaded = state.store.load(&user, id).await?;
        if loaded.existing.is_none() {
            // Already gone: deleting twice is fine and writes nothing.
            return Ok(StatusCode::NO_CONTENT);
        }
        let mut all = state.store.all_workouts(&user).await?;
        all.retain(|w| w.id != id);
        let stats = Stats::rebuild(&all);
        match state
            .store
            .commit(&user, Change::Delete(id), &stats, loaded.version)
            .await
        {
            Ok(()) => return Ok(StatusCode::NO_CONTENT),
            Err(StoreError::Conflict) => {}
            Err(e) => return Err(e.into()),
        }
    }
    Err(ApiError::Conflict)
}

#[derive(Deserialize)]
struct ListParams {
    limit: Option<usize>,
    cursor: Option<String>,
}

#[derive(Serialize)]
struct WorkoutListItem {
    id: Uuid,
    #[serde(with = "time::serde::rfc3339")]
    started_at: OffsetDateTime,
    #[serde(with = "time::serde::rfc3339")]
    ended_at: OffsetDateTime,
    exercise_ids: Vec<String>,
    set_count: u32,
    volume_lb: serde_json::Number,
    notes: String,
}

#[derive(Serialize)]
struct ListResponse {
    items: Vec<WorkoutListItem>,
    next_cursor: Option<String>,
}

impl From<StoredWorkout> for WorkoutListItem {
    fn from(s: StoredWorkout) -> Self {
        let w = s.workout;
        Self {
            id: w.id,
            started_at: w.started_at,
            ended_at: w.ended_at,
            exercise_ids: w
                .exercises
                .iter()
                .map(|e| e.exercise_id.to_string())
                .collect(),
            set_count: s.summary.set_count,
            volume_lb: lb_number(s.summary.volume_lb),
            notes: w.notes,
        }
    }
}

/// Whole pounds as `900`, not `900.0`, like every other weight on the wire.
fn lb_number(v: f64) -> serde_json::Number {
    #[allow(clippy::cast_possible_truncation)]
    let whole = (v.fract() == 0.0 && v.abs() < 9.0e15).then(|| serde_json::Number::from(v as i64));
    whole
        .or_else(|| serde_json::Number::from_f64(v))
        .unwrap_or_else(|| serde_json::Number::from(0))
}

fn bad_cursor() -> ApiError {
    ApiError::BadRequest(
        "That page marker isn't valid. Reload the history and try again.".to_owned(),
    )
}

fn decode_cursor(raw: &str) -> Result<Uuid, ApiError> {
    let bytes = URL_SAFE_NO_PAD.decode(raw).map_err(|_| bad_cursor())?;
    let text = std::str::from_utf8(&bytes).map_err(|_| bad_cursor())?;
    Uuid::parse_str(text).map_err(|_| bad_cursor())
}

async fn list_workouts(
    State(state): State<AppState>,
    UserId(user): UserId,
    params: Result<Query<ListParams>, QueryRejection>,
) -> Result<Json<ListResponse>, ApiError> {
    let Query(params) = params.map_err(|_| {
        ApiError::BadRequest(format!(
            "limit must be a whole number from 1 to {MAX_LIMIT}."
        ))
    })?;
    let limit = params.limit.unwrap_or(DEFAULT_LIMIT);
    if !(1..=MAX_LIMIT).contains(&limit) {
        return Err(ApiError::BadRequest(format!(
            "limit must be a number from 1 to {MAX_LIMIT}."
        )));
    }
    let after = params.cursor.as_deref().map(decode_cursor).transpose()?;

    // One extra row tells us whether another page exists without a second query.
    let mut rows = state.store.list_workouts(&user, limit + 1, after).await?;
    let has_more = rows.len() > limit;
    rows.truncate(limit);
    let next_cursor = has_more
        .then(|| rows.last())
        .flatten()
        .map(|last| URL_SAFE_NO_PAD.encode(last.workout.id.to_string()));
    Ok(Json(ListResponse {
        items: rows.into_iter().map(Into::into).collect(),
        next_cursor,
    }))
}
