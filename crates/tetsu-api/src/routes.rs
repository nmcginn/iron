//! The `/api` handlers for stats, workouts, sharing, custom exercises, routines, progress and
//! export (PLAN § API, § Storage, § Sharing, § Custom exercises, § Routines, § Progress, § Export).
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
        rejection::{BytesRejection, PathRejection, QueryRejection},
    },
    http::{HeaderValue, StatusCode, header::CACHE_CONTROL},
    response::{IntoResponse, Response},
    routing::{get, put},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use tetsu_core::{
    CustomExercise, ExerciseId, ProgressPoint, Routine, Stats, Summary, Workout, summarize,
    validate, validate_custom_exercise, validate_routine,
};
use time::{OffsetDateTime, format_description::well_known::Rfc3339};
use uuid::Uuid;

use crate::{
    AppState, UserId,
    error::ApiError,
    store::{Change, Shared, StoreError, StoredWorkout},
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
        .route(
            "/api/workouts/{id}/share",
            put(put_share).delete(delete_share),
        )
        .route("/api/shared/{id}", get(get_shared))
        .route("/api/exercises/custom", get(list_custom_exercises))
        .route(
            "/api/exercises/custom/{id}",
            put(put_custom_exercise).delete(delete_custom_exercise),
        )
        .route("/api/progress", get(get_progress))
        .route("/api/routines", get(list_routines))
        .route(
            "/api/routines/{id}",
            put(put_routine).delete(delete_routine),
        )
        .route("/api/export", get(get_export))
        .layer(DefaultBodyLimit::max(MAX_BODY_BYTES))
}

fn parse_id(raw: &str) -> Result<Uuid, ApiError> {
    parse_uuid(raw, "workout")
}

/// `what` the id is of, for the message.
fn parse_uuid(raw: &str, what: &str) -> Result<Uuid, ApiError> {
    Uuid::parse_str(raw).map_err(|_| {
        ApiError::BadRequest(format!(
            "\"{raw}\" isn't a valid {what} id. Ids look like 0193d2c4-7a10-7000-8000-000000000000."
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
        return Err(mismatched_id("workout"));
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

/// `GET /api/workouts/{id}` alone also says whether the public link is on.
#[derive(Serialize)]
struct WorkoutDetailResponse {
    workout: Workout,
    summary: Summary,
    shared: bool,
}

async fn get_workout(
    State(state): State<AppState>,
    UserId(user): UserId,
    Path(raw_id): Path<String>,
) -> Result<Json<WorkoutDetailResponse>, ApiError> {
    let id = parse_id(&raw_id)?;
    let (stored, shared) = state
        .store
        .get_workout_with_share(&user, id)
        .await?
        .ok_or(ApiError::NotFound)?;
    Ok(Json(WorkoutDetailResponse {
        workout: stored.workout,
        summary: stored.summary,
        shared,
    }))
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

async fn put_share(
    State(state): State<AppState>,
    UserId(user): UserId,
    Path(raw_id): Path<String>,
) -> Result<StatusCode, ApiError> {
    let id = parse_id(&raw_id)?;
    if state.store.get_workout(&user, id).await?.is_none() {
        return Err(ApiError::NotFound);
    }
    match state.store.put_share(&user, id).await {
        Ok(()) => Ok(StatusCode::NO_CONTENT),
        Err(StoreError::Conflict) => Err(ApiError::ShareTaken),
        Err(e) => Err(e.into()),
    }
}

async fn delete_share(
    State(state): State<AppState>,
    UserId(user): UserId,
    Path(raw_id): Path<String>,
) -> Result<StatusCode, ApiError> {
    let id = parse_id(&raw_id)?;
    state.store.delete_share(&user, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Everything a stranger may see (PLAN § Sharing). It is written out field by field and never
/// built by serialising a `Workout` or `StoredWorkout`, so a field added to those can't leak.
#[derive(Serialize)]
pub(crate) struct SharedWorkout {
    #[serde(with = "time::serde::rfc3339")]
    started_at: OffsetDateTime,
    pub(crate) summary: Summary,
    /// Only the ones this workout uses: a visitor has no other way to know their names.
    pub(crate) custom_exercises: Vec<CustomExercise>,
}

/// Reads user data without a user, as does the link's preview (`preview.rs`). These must never
/// take [`UserId`]: a visitor has none, and an expired token must not break a public page.
async fn get_shared(
    State(state): State<AppState>,
    raw_id: Result<Path<String>, PathRejection>,
) -> Response {
    let mut response = match find_shared(&state, raw_id).await {
        Ok(shared) => Json(shared).into_response(),
        Err(e) => e.into_response(),
    };
    // A saved copy would outlive "Stop sharing", or keep a link dead after it is turned on.
    response
        .headers_mut()
        .insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

pub(crate) async fn find_shared(
    state: &AppState,
    raw_id: Result<Path<String>, PathRejection>,
) -> Result<SharedWorkout, ApiError> {
    // An id that can't be read is one more dead link, not a 400 that would set it apart.
    let id = raw_id
        .ok()
        .and_then(|Path(raw)| Uuid::parse_str(&raw).ok())
        .ok_or(ApiError::DeadLink)?;
    let shared = state.store.get_shared(id).await.map_err(|cause| {
        tracing::error!(%cause, "store error on a shared link");
        ApiError::SharedUnavailable
    })?;
    let Shared {
        stored: StoredWorkout { workout, summary },
        custom_exercises,
    } = shared.ok_or(ApiError::DeadLink)?;
    Ok(SharedWorkout {
        started_at: workout.started_at,
        summary,
        custom_exercises,
    })
}

#[derive(Serialize)]
struct CustomExerciseList {
    items: Vec<CustomExercise>,
}

async fn list_custom_exercises(
    State(state): State<AppState>,
    UserId(user): UserId,
) -> Result<Json<CustomExerciseList>, ApiError> {
    let items = state.store.list_custom_exercises(&user).await?;
    Ok(Json(CustomExerciseList { items }))
}

/// Replies with the exercise as it was stored, which may be tidier than what was sent.
async fn put_custom_exercise(
    State(state): State<AppState>,
    UserId(user): UserId,
    Path(raw_id): Path<String>,
    body: Result<Bytes, BytesRejection>,
) -> Result<Json<CustomExercise>, ApiError> {
    let id = parse_custom_id(&raw_id)?;
    let exercise: CustomExercise = read_body(body, "exercise", ApiError::ExerciseTooLarge)?;
    if exercise.id != id {
        return Err(mismatched_id("exercise"));
    }
    let exercise = validate_custom_exercise(exercise)?;
    state.store.put_custom_exercise(&user, &exercise).await?;
    Ok(Json(exercise))
}

async fn delete_custom_exercise(
    State(state): State<AppState>,
    UserId(user): UserId,
    Path(raw_id): Path<String>,
) -> Result<StatusCode, ApiError> {
    let id = parse_custom_id(&raw_id)?;
    state.store.delete_custom_exercise(&user, &id).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// The JSON someone sent. `what` it is, for the messages.
fn read_body<T: DeserializeOwned>(
    body: Result<Bytes, BytesRejection>,
    what: &str,
    too_large: ApiError,
) -> Result<T, ApiError> {
    let unreadable = |why: &dyn std::fmt::Display| {
        ApiError::BadRequest(format!(
            "The {what} couldn't be read ({why}). Update the app and try again."
        ))
    };
    let bytes = match body {
        Ok(bytes) => bytes,
        Err(e) if e.status() == StatusCode::PAYLOAD_TOO_LARGE => return Err(too_large),
        Err(_) => return Err(unreadable(&"it was cut short")),
    };
    serde_json::from_slice(&bytes).map_err(|e| unreadable(&e))
}

fn mismatched_id(what: &str) -> ApiError {
    ApiError::BadRequest(format!(
        "The id in the address doesn't match the id inside the {what}. Update the app and try again."
    ))
}

#[derive(Serialize)]
struct RoutineList {
    items: Vec<Routine>,
}

async fn list_routines(
    State(state): State<AppState>,
    UserId(user): UserId,
) -> Result<Json<RoutineList>, ApiError> {
    let items = state.store.list_routines(&user).await?;
    Ok(Json(RoutineList { items }))
}

/// Replies with the routine as it was stored, which may be tidier than what was sent.
async fn put_routine(
    State(state): State<AppState>,
    UserId(user): UserId,
    Path(raw_id): Path<String>,
    body: Result<Bytes, BytesRejection>,
) -> Result<Json<Routine>, ApiError> {
    let id = parse_uuid(&raw_id, "routine")?;
    let routine: Routine = read_body(body, "routine", ApiError::RoutineTooLarge)?;
    if routine.id != id {
        return Err(mismatched_id("routine"));
    }
    let routine = validate_routine(routine)?;
    state.store.put_routine(&user, &routine).await?;
    Ok(Json(routine))
}

async fn delete_routine(
    State(state): State<AppState>,
    UserId(user): UserId,
    Path(raw_id): Path<String>,
) -> Result<StatusCode, ApiError> {
    let id = parse_uuid(&raw_id, "routine")?;
    state.store.delete_routine(&user, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Everything the person has. `no-store`, because it is all of it, and because a saved copy would
/// be missing the workouts logged since.
async fn get_export(State(state): State<AppState>, UserId(user): UserId) -> Response {
    let mut response = match state.store.export(&user).await {
        Ok(everything) => Json(everything).into_response(),
        Err(cause) => {
            tracing::error!(%cause, "store error on an export");
            ApiError::ExportUnavailable.into_response()
        }
    };
    response
        .headers_mut()
        .insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

fn parse_custom_id(raw: &str) -> Result<ExerciseId, ApiError> {
    ExerciseId::new(raw)
        .ok()
        .filter(ExerciseId::is_custom)
        .ok_or_else(|| {
            ApiError::BadRequest(format!(
                "\"{raw}\" isn't the id of an exercise you made. Those look like c_0193d2c4-7a10-7000-8000-000000000000."
            ))
        })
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

#[derive(Deserialize)]
struct ProgressParams {
    since: String,
}

#[derive(Serialize)]
struct ProgressResponse {
    items: Vec<ProgressPoint>,
}

async fn get_progress(
    State(state): State<AppState>,
    UserId(user): UserId,
    params: Result<Query<ProgressParams>, QueryRejection>,
) -> Result<Json<ProgressResponse>, ApiError> {
    let since = params
        .ok()
        .and_then(|Query(p)| OffsetDateTime::parse(&p.since, &Rfc3339).ok())
        .ok_or_else(|| {
            ApiError::BadRequest("since must be a time like 2026-01-31T00:00:00Z.".to_owned())
        })?;
    let mut workouts = state.store.workouts_since(&user, since).await?;
    workouts.retain(|w| w.started_at >= since);
    workouts.sort_by_key(Workout::sort_key);
    Ok(Json(ProgressResponse {
        items: workouts.iter().map(ProgressPoint::of).collect(),
    }))
}
