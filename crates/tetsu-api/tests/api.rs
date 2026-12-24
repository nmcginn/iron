//! Every route and status code in PLAN § API, driven through the real router with
//! `tower::ServiceExt::oneshot` over `MemoryStore`. No network, no AWS.

#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use std::sync::Arc;

use async_trait::async_trait;
use axum::{
    Router,
    body::Body,
    http::{Method, Request, StatusCode},
};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tetsu_api::{
    AppState, AuthMode, Change, Export, Loaded, MemoryStore, Shared, Store, StoreError,
    StoredWorkout, router,
};
use tetsu_core::{CustomExercise, ExerciseId, Routine, Stats, Workout};
use time::{OffsetDateTime, format_description::well_known::Rfc3339};
use tower::ServiceExt;
use uuid::Uuid;

// ---------- helpers ----------

struct Api {
    app: Router,
    store: Arc<MemoryStore>,
}

fn api() -> Api {
    let store = Arc::new(MemoryStore::new());
    let state = AppState {
        version: "test".to_owned(),
        auth: AuthMode::Dev,
        store: store.clone(),
        site_url: SITE.to_owned(),
    };
    Api {
        app: router(state),
        store,
    }
}

/// A deterministic, time-ordered id, like a UUIDv7.
fn id(n: u128) -> Uuid {
    Uuid::from_u128(n)
}

/// A one-exercise workout that started on 2026-12-`day` at 17:00 UTC and lasted an hour.
fn workout(n: u128, day: u8, sets: &[(f64, u32)]) -> Value {
    workout_with("0007", n, day, sets)
}

fn workout_with(exercise: &str, n: u128, day: u8, sets: &[(f64, u32)]) -> Value {
    let sets: Vec<Value> = sets
        .iter()
        .map(|(w, r)| json!({"weight_lb": w, "reps": r}))
        .collect();
    json!({
        "id": id(n),
        "started_at": format!("2026-12-{day:02}T17:00:00Z"),
        "ended_at": format!("2026-12-{day:02}T18:00:00Z"),
        "notes": "",
        "exercises": [{"exercise_id": exercise, "sets": sets}],
    })
}

struct Reply {
    status: StatusCode,
    cache_control: Option<String>,
    text: String,
}

impl Reply {
    fn json(&self) -> Value {
        serde_json::from_str(&self.text)
            .unwrap_or_else(|e| panic!("body isn't JSON ({e}): {}", self.text))
    }
}

async fn call(
    app: &Router,
    method: Method,
    uri: &str,
    auth: Option<&str>,
    body: Option<String>,
) -> Reply {
    let mut req = Request::builder().method(method).uri(uri);
    if let Some(a) = auth {
        req = req.header("authorization", a);
    }
    if body.is_some() {
        req = req.header("content-type", "application/json");
    }
    let req = req.body(body.map_or_else(Body::empty, Body::from)).unwrap();
    reply(app.clone().oneshot(req).await.unwrap()).await
}

async fn reply(res: axum::response::Response) -> Reply {
    let status = res.status();
    let cache_control = res
        .headers()
        .get("cache-control")
        .map(|v| v.to_str().unwrap().to_owned());
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    Reply {
        status,
        cache_control,
        text: String::from_utf8(bytes.to_vec()).unwrap(),
    }
}

/// Where the tests pretend the site is.
const SITE: &str = "https://tetsu.example.test";
const ME: &str = "Bearer dev:me";
const SOMEONE_ELSE: &str = "Bearer dev:other";

impl Api {
    async fn put_as(&self, auth: &str, w: &Value) -> Reply {
        let uri = format!("/api/workouts/{}", w["id"].as_str().unwrap());
        call(
            &self.app,
            Method::PUT,
            &uri,
            Some(auth),
            Some(w.to_string()),
        )
        .await
    }
    async fn put(&self, w: &Value) -> Reply {
        self.put_as(ME, w).await
    }
    async fn get_as(&self, auth: &str, uri: &str) -> Reply {
        call(&self.app, Method::GET, uri, Some(auth), None).await
    }
    async fn get(&self, uri: &str) -> Reply {
        self.get_as(ME, uri).await
    }
    async fn delete_as(&self, auth: &str, n: u128) -> Reply {
        let uri = format!("/api/workouts/{}", id(n));
        call(&self.app, Method::DELETE, &uri, Some(auth), None).await
    }
    async fn delete(&self, n: u128) -> Reply {
        self.delete_as(ME, n).await
    }
    async fn share_as(&self, auth: &str, n: u128) -> Reply {
        let uri = format!("/api/workouts/{}/share", id(n));
        call(&self.app, Method::PUT, &uri, Some(auth), None).await
    }
    async fn unshare_as(&self, auth: &str, n: u128) -> Reply {
        let uri = format!("/api/workouts/{}/share", id(n));
        call(&self.app, Method::DELETE, &uri, Some(auth), None).await
    }
    /// What a stranger gets: no `Authorization` header at all.
    async fn visit(&self, raw_id: &str) -> Reply {
        let uri = format!("/api/shared/{raw_id}");
        call(&self.app, Method::GET, &uri, None, None).await
    }
    /// Does the owner's own copy say the link is on?
    async fn says_shared(&self, auth: &str, n: u128) -> Value {
        let uri = format!("/api/workouts/{}", id(n));
        self.get_as(auth, &uri).await.json()["shared"].clone()
    }
}

// ---------- health and routing ----------

#[tokio::test]
async fn health_needs_no_auth_and_reports_the_version() {
    let api = api();
    let res = call(&api.app, Method::GET, "/api/health", None, None).await;
    assert_eq!(res.status, 200);
    assert_eq!(res.json(), json!({"ok": true, "version": "test"}));
}

#[tokio::test]
async fn unknown_api_route_is_404() {
    let api = api();
    let res = call(&api.app, Method::GET, "/api/nope", Some(ME), None).await;
    assert_eq!(res.status, 404);
}

// ---------- auth ----------

#[tokio::test]
async fn every_route_but_health_and_shared_needs_a_user() {
    let api = api();
    let a_workout = workout(1, 1, &[(100.0, 10)]).to_string();
    let a_path = format!("/api/workouts/{}", id(1));
    let cases = [
        (Method::GET, "/api/stats".to_owned(), None),
        (Method::GET, "/api/workouts".to_owned(), None),
        (Method::GET, a_path.clone(), None),
        (Method::PUT, a_path.clone(), Some(a_workout)),
        (Method::DELETE, a_path.clone(), None),
        (Method::PUT, format!("{a_path}/share"), None),
        (Method::DELETE, format!("{a_path}/share"), None),
        (Method::GET, "/api/exercises/custom".to_owned(), None),
        (Method::GET, SINCE_DECEMBER.to_owned(), None),
        (
            Method::PUT,
            format!("/api/exercises/custom/{}", custom_id(1)),
            Some(exercise(1, "Belt Squat").to_string()),
        ),
        (
            Method::DELETE,
            format!("/api/exercises/custom/{}", custom_id(1)),
            None,
        ),
        (Method::GET, "/api/routines".to_owned(), None),
        (Method::GET, "/api/export".to_owned(), None),
        (
            Method::PUT,
            format!("/api/routines/{}", id(1)),
            Some(routine(1, "Push day").to_string()),
        ),
        (Method::DELETE, format!("/api/routines/{}", id(1)), None),
    ];
    for (method, uri, body) in cases {
        for auth in [
            None,
            Some("Bearer nope"),
            Some("Bearer dev:"),
            Some("Basic dev:me"),
        ] {
            let res = call(&api.app, method.clone(), &uri, auth, body.clone()).await;
            assert_eq!(res.status, 401, "{method} {uri} with {auth:?}");
            assert_eq!(res.json(), json!({"error": "Sign in required."}));
        }
    }
    assert_eq!(
        api.store.commit_count(),
        0,
        "an unauthenticated PUT must not write"
    );
    assert_eq!(api.store.share_count().await, 0);
}

#[tokio::test]
async fn a_shared_link_opens_in_both_auth_modes_with_no_user_or_a_useless_one() {
    for (api, owner) in [(api(), "dev:me"), (gateway_api(), "abc-123")] {
        let stored: StoredWorkout = {
            let w: Workout = serde_json::from_value(workout(1, 1, &[(100.0, 10)])).unwrap();
            let summary = tetsu_core::summarize(&w, &Stats::default());
            StoredWorkout {
                workout: w,
                summary,
            }
        };
        api.store
            .commit(owner, Change::Put(&stored), &Stats::default(), 0)
            .await
            .unwrap();
        api.store.put_share(owner, id(1)).await.unwrap();
        for auth in [None, Some("Bearer expired"), Some("Bearer dev:other")] {
            let uri = format!("/api/shared/{}", id(1));
            let res = call(&api.app, Method::GET, &uri, auth, None).await;
            assert_eq!(res.status, 200, "{owner} with {auth:?}: {}", res.text);
        }
    }
}

fn gateway_api() -> Api {
    let store = Arc::new(MemoryStore::new());
    let state = AppState {
        version: "test".to_owned(),
        auth: AuthMode::ApiGateway,
        store: store.clone(),
        site_url: SITE.to_owned(),
    };
    Api {
        app: router(state),
        store,
    }
}

/// What API Gateway's JWT authorizer attaches to the request.
fn gateway_context(claims: Value) -> lambda_http::request::RequestContext {
    let ctx: lambda_http::aws_lambda_events::apigw::ApiGatewayV2httpRequestContext = serde_json::from_value(json!({
        "http": {"method": "GET", "path": "/api/stats", "protocol": "HTTP/1.1", "sourceIp": "1.2.3.4", "userAgent": "t"},
        "authorizer": {"jwt": {"claims": claims, "scopes": null}},
    }))
    .unwrap();
    lambda_http::request::RequestContext::ApiGatewayV2(ctx)
}

async fn gateway_get(
    api: &Api,
    auth: Option<&str>,
    ctx: Option<lambda_http::request::RequestContext>,
) -> Reply {
    let mut req = Request::builder().uri("/api/stats");
    if let Some(a) = auth {
        req = req.header("authorization", a);
    }
    let mut req = req.body(Body::empty()).unwrap();
    if let Some(ctx) = ctx {
        req.extensions_mut().insert(ctx);
    }
    reply(api.app.clone().oneshot(req).await.unwrap()).await
}

#[tokio::test]
async fn gateway_mode_without_a_verified_user_is_401() {
    let api = gateway_api();
    let res = gateway_get(&api, None, None).await;
    assert_eq!(res.status, 401);
    assert_eq!(res.json(), json!({"error": "Sign in required."}));
}

#[tokio::test]
async fn gateway_mode_rejects_the_dev_bearer_token() {
    let api = gateway_api();
    let res = gateway_get(&api, Some("Bearer dev:x"), None).await;
    assert_eq!(res.status, 401);
    // Even next to a real context, the header is never what identifies the user.
    let ctx = gateway_context(json!({}));
    let res = gateway_get(&api, Some("Bearer dev:x"), Some(ctx)).await;
    assert_eq!(
        res.status, 401,
        "a context without a sub claim is not a user"
    );
}

#[tokio::test]
async fn gateway_mode_uses_the_sub_claim_as_the_user() {
    let api = gateway_api();
    let ctx = || gateway_context(json!({"sub": "abc-123"}));
    let res = gateway_get(&api, None, Some(ctx())).await;
    assert_eq!(res.status, 200);

    // The user's data is under their sub, not under a dev name.
    let w = workout(1, 1, &[(100.0, 10)]);
    let mut req = Request::builder()
        .method(Method::PUT)
        .uri(format!("/api/workouts/{}", id(1)))
        .body(Body::from(w.to_string()))
        .unwrap();
    req.extensions_mut().insert(ctx());
    let res = api.app.clone().oneshot(req).await.unwrap();
    assert_eq!(res.status(), 200);
    assert!(
        api.store
            .get_workout("abc-123", id(1))
            .await
            .unwrap()
            .is_some()
    );
}

#[tokio::test]
async fn dev_mode_names_the_user_from_the_token() {
    let api = api();
    api.put(&workout(1, 1, &[(100.0, 10)])).await;
    assert!(
        api.store
            .get_workout("dev:me", id(1))
            .await
            .unwrap()
            .is_some()
    );
}

// ---------- stats ----------

#[tokio::test]
async fn an_empty_account_has_empty_stats_not_404() {
    let api = api();
    let res = api.get("/api/stats").await;
    assert_eq!(res.status, 200);
    assert_eq!(
        res.json(),
        json!({"workouts": 0, "best_workout_volume_lb": null, "exercises": {}})
    );
}

// ---------- PUT and GET ----------

#[tokio::test]
async fn put_then_get_round_trips_the_workout_and_its_summary() {
    let api = api();
    let w = workout(1, 1, &[(100.0, 10), (100.0, 10), (100.0, 10)]);
    let put = api.put(&w).await;
    assert_eq!(put.status, 200, "{}", put.text);
    let got = api.get(&format!("/api/workouts/{}", id(1))).await;
    assert_eq!(got.status, 200);
    assert_eq!(got.json()["workout"], put.json()["workout"]);
    assert_eq!(got.json()["summary"], put.json()["summary"]);
    // Only the GET says whether the link is on (PLAN § API).
    assert_eq!(got.json()["shared"], false);
    assert_eq!(put.json().get("shared"), None);
    // JSON `100` and `100.0` are different `Value`s, so compare the numbers, not the text.
    let sets = |v: &Value| -> Vec<(f64, u64)> {
        v["exercises"][0]["sets"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| {
                (
                    s["weight_lb"].as_f64().unwrap(),
                    s["reps"].as_u64().unwrap(),
                )
            })
            .collect()
    };
    assert_eq!(sets(&got.json()["workout"]), sets(&w));
}

#[tokio::test]
async fn first_workout_ever_has_firsts_and_no_records() {
    let api = api();
    let res = api
        .put(&workout(1, 1, &[(100.0, 10), (100.0, 10), (100.0, 10)]))
        .await;
    let summary = &res.json()["summary"];
    assert_eq!(summary["volume_lb"], 3000, "3 x 100 lb x 10");
    assert_eq!(summary["set_count"], 3);
    assert_eq!(summary["rep_count"], 30);
    assert_eq!(summary["duration_s"], 3600);
    assert_eq!(summary["firsts"], json!(["0007"]));
    assert_eq!(summary["records"], json!([]));
    assert_eq!(summary["previous_best_volume_lb"], Value::Null);
    assert_eq!(summary["is_volume_record"], false);
    assert!(
        res.text.contains("\"volume_lb\":3000,"),
        "whole pounds have no .0: {}",
        res.text
    );
}

#[tokio::test]
async fn a_second_heavier_workout_sets_records_against_the_first() {
    let api = api();
    api.put(&workout(1, 1, &[(100.0, 10)])).await;
    let res = api.put(&workout(2, 2, &[(110.0, 10)])).await;
    let summary = res.json()["summary"].clone();
    assert_eq!(summary["is_volume_record"], true);
    assert_eq!(summary["previous_best_volume_lb"], 1000);
    let kinds: Vec<&str> = summary["records"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r["kind"].as_str().unwrap())
        .collect();
    assert_eq!(kinds, ["heaviest", "e1rm", "volume"]);
    assert_eq!(summary["firsts"], json!([]));
}

#[tokio::test]
async fn repeating_a_workout_exactly_is_a_tie_and_no_record() {
    let api = api();
    api.put(&workout(1, 1, &[(100.0, 10)])).await;
    let res = api.put(&workout(2, 2, &[(100.0, 10)])).await;
    let summary = &res.json()["summary"];
    assert_eq!(summary["records"], json!([]));
    assert_eq!(summary["is_volume_record"], false);
}

#[tokio::test]
async fn weights_are_rounded_to_a_tenth_of_a_pound() {
    let api = api();
    let res = api.put(&workout(1, 1, &[(102.25, 10)])).await;
    assert_eq!(
        res.json()["workout"]["exercises"][0]["sets"][0]["weight_lb"],
        102.3
    );
}

#[tokio::test]
async fn bodyweight_sets_are_saved_with_zero_volume() {
    let api = api();
    let res = api.put(&workout_with("0100", 1, 1, &[(0.0, 15)])).await;
    assert_eq!(res.status, 200);
    assert_eq!(res.json()["summary"]["volume_lb"], 0);
}

#[tokio::test]
async fn put_updates_stats() {
    let api = api();
    api.put(&workout(1, 1, &[(100.0, 10)])).await;
    let stats = api.get("/api/stats").await.json();
    assert_eq!(stats["workouts"], 1);
    assert_eq!(stats["best_workout_volume_lb"]["value"], 1000);
    assert_eq!(
        stats["exercises"]["0007"]["last_sets"],
        json!([{"weight_lb": 100, "reps": 10}])
    );
    assert_eq!(stats["exercises"]["0007"]["times_done"], 1);
}

#[tokio::test]
async fn an_id_in_the_path_that_differs_from_the_body_is_400() {
    let api = api();
    let w = workout(1, 1, &[(100.0, 10)]);
    let uri = format!("/api/workouts/{}", id(2));
    let res = call(&api.app, Method::PUT, &uri, Some(ME), Some(w.to_string())).await;
    assert_eq!(res.status, 400);
    assert!(
        res.json()["error"]
            .as_str()
            .unwrap()
            .contains("doesn't match")
    );
    assert_eq!(api.store.commit_count(), 0);
}

#[tokio::test]
async fn a_workout_that_breaks_a_limit_is_400_with_a_message_saying_what_to_change() {
    let api = api();
    let mut w = workout(1, 1, &[(100.0, 10)]);
    w["exercises"] = json!([]);
    let res = api.put(&w).await;
    assert_eq!(res.status, 400);
    assert!(
        res.json()["error"]
            .as_str()
            .unwrap()
            .contains("Add at least one exercise")
    );

    let res = api.put(&workout(2, 1, &[(1001.0, 10)])).await;
    assert_eq!(res.status, 400);
    let res = api.put(&workout(3, 1, &[(100.0, 0)])).await;
    assert_eq!(res.status, 400);
    assert_eq!(api.store.commit_count(), 0);
}

#[tokio::test]
async fn unreadable_json_and_bad_ids_are_400_with_a_json_error() {
    let api = api();
    let uri = format!("/api/workouts/{}", id(1));
    let res = call(
        &api.app,
        Method::PUT,
        &uri,
        Some(ME),
        Some("{not json".to_owned()),
    )
    .await;
    assert_eq!(res.status, 400);
    assert!(res.json()["error"].is_string());

    let res = call(
        &api.app,
        Method::GET,
        "/api/workouts/not-a-uuid",
        Some(ME),
        None,
    )
    .await;
    assert_eq!(res.status, 400);
    let res = call(
        &api.app,
        Method::PUT,
        "/api/workouts/not-a-uuid",
        Some(ME),
        Some("{}".to_owned()),
    )
    .await;
    assert_eq!(res.status, 400);
}

#[tokio::test]
async fn a_300_kb_body_is_413() {
    let api = api();
    let mut w = workout(1, 1, &[(100.0, 10)]);
    w["notes"] = json!("x".repeat(300 * 1024));
    let res = api.put(&w).await;
    assert_eq!(res.status, 413);
    assert!(res.json()["error"].as_str().unwrap().contains("256 KB"));
    assert_eq!(api.store.commit_count(), 0);
}

#[tokio::test]
async fn getting_a_workout_that_does_not_exist_is_404() {
    let api = api();
    let res = api.get(&format!("/api/workouts/{}", id(9))).await;
    assert_eq!(res.status, 404);
    assert!(res.json()["error"].is_string());
}

// ---------- idempotency ----------

#[tokio::test]
async fn an_identical_re_put_returns_the_stored_summary_and_writes_nothing() {
    let api = api();
    let w = workout(1, 1, &[(100.0, 10)]);
    let first = api.put(&w).await;
    assert_eq!(api.store.commit_count(), 1);

    let again = api.put(&w).await;
    assert_eq!(again.status, 200);
    assert_eq!(again.json(), first.json());
    assert_eq!(api.store.commit_count(), 1, "the retry must not write");

    // A later workout must not change what a retry of the first one returns.
    api.put(&workout(2, 2, &[(200.0, 10)])).await;
    let third = api.put(&w).await;
    assert_eq!(third.json(), first.json());
    assert_eq!(api.store.commit_count(), 2);
}

#[tokio::test]
async fn a_retry_with_the_time_in_another_offset_is_still_identical() {
    let api = api();
    let w = workout(1, 1, &[(100.0, 10)]);
    api.put(&w).await;
    let mut shifted = w.clone();
    shifted["started_at"] = json!("2026-12-01T12:00:00-05:00");
    shifted["ended_at"] = json!("2026-12-01T13:00:00-05:00");
    let res = api.put(&shifted).await;
    assert_eq!(res.status, 200);
    assert_eq!(api.store.commit_count(), 1);
}

// ---------- back-dated and edited workouts ----------

#[tokio::test]
async fn a_back_dated_put_is_judged_only_against_earlier_workouts() {
    let api = api();
    api.put(&workout(1, 20, &[(200.0, 10)])).await; // saved first, started last
    let res = api.put(&workout(2, 5, &[(100.0, 10)])).await; // saved later, started earlier
    let summary = &res.json()["summary"];
    assert_eq!(summary["firsts"], json!(["0007"]), "nothing came before it");
    assert_eq!(summary["records"], json!([]));
    assert_eq!(summary["previous_best_volume_lb"], Value::Null);

    let stats = api.get("/api/stats").await.json();
    assert_eq!(stats["workouts"], 2);
    assert_eq!(stats["best_workout_volume_lb"]["workout_id"], json!(id(1)));
    let ex = &stats["exercises"]["0007"];
    assert_eq!(
        ex["last_workout_id"],
        json!(id(1)),
        "the day-20 workout is still the latest"
    );
    assert_eq!(ex["last_sets"], json!([{"weight_lb": 200, "reps": 10}]));
    assert_eq!(ex["times_done"], 2);
}

#[tokio::test]
async fn a_back_dated_put_between_two_saved_workouts_gets_the_right_records() {
    let api = api();
    api.put(&workout(1, 1, &[(100.0, 10)])).await;
    api.put(&workout(2, 20, &[(150.0, 10)])).await;
    // Heavier than day 1, lighter than day 20.
    let res = api.put(&workout(3, 10, &[(120.0, 10)])).await;
    let summary = &res.json()["summary"];
    let heaviest = summary["records"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["kind"] == "heaviest")
        .unwrap();
    assert_eq!(
        heaviest["previous"], 100,
        "the later 150 lb workout isn't 'before' it"
    );
    assert_eq!(heaviest["value"], 120);
}

#[tokio::test]
async fn editing_a_workout_recomputes_its_summary_but_not_later_snapshots() {
    let api = api();
    api.put(&workout(1, 1, &[(100.0, 10)])).await;
    let second = api.put(&workout(2, 2, &[(110.0, 10)])).await;
    assert_eq!(second.json()["summary"]["is_volume_record"], true);

    // Edit the first workout so it is heavier than the second.
    let edited = api.put(&workout(1, 1, &[(300.0, 10)])).await;
    assert_eq!(edited.status, 200);
    assert_eq!(edited.json()["summary"]["volume_lb"], 3000);
    assert_eq!(edited.json()["summary"]["firsts"], json!(["0007"]));

    let stored_second = api.get(&format!("/api/workouts/{}", id(2))).await.json();
    assert_eq!(
        stored_second["summary"],
        second.json()["summary"],
        "later snapshots are untouched"
    );

    let stats = api.get("/api/stats").await.json();
    assert_eq!(stats["workouts"], 2, "an edit doesn't add a workout");
    assert_eq!(stats["exercises"]["0007"]["heaviest_lb"]["value"], 300);
    assert_eq!(stats["exercises"]["0007"]["last_workout_id"], json!(id(2)));
}

// ---------- delete ----------

#[tokio::test]
async fn deleting_the_record_holder_falls_back_to_the_next_best() {
    let api = api();
    api.put(&workout(1, 1, &[(100.0, 10)])).await;
    api.put(&workout(2, 2, &[(110.0, 10)])).await;
    api.put(&workout(3, 3, &[(120.0, 10)])).await;
    let before = api.get("/api/stats").await.json();
    assert_eq!(
        before["exercises"]["0007"]["heaviest_lb"]["workout_id"],
        json!(id(3))
    );

    let res = api.delete(3).await;
    assert_eq!(res.status, 204);
    assert!(res.text.is_empty());

    let after = api.get("/api/stats").await.json();
    assert_eq!(after["workouts"], 2);
    let ex = &after["exercises"]["0007"];
    assert_eq!(
        ex["heaviest_lb"],
        json!({"value": 110, "workout_id": id(2)})
    );
    assert_eq!(ex["last_sets"], json!([{"weight_lb": 110, "reps": 10}]));
    assert_eq!(
        after["best_workout_volume_lb"],
        json!({"value": 1100, "workout_id": id(2)})
    );
    assert_eq!(
        api.get(&format!("/api/workouts/{}", id(3))).await.status,
        404
    );
}

#[tokio::test]
async fn deleting_the_only_workout_leaves_empty_stats() {
    let api = api();
    api.put(&workout(1, 1, &[(100.0, 10)])).await;
    assert_eq!(api.delete(1).await.status, 204);
    assert_eq!(
        api.get("/api/stats").await.json(),
        json!({"workouts": 0, "best_workout_volume_lb": null, "exercises": {}})
    );
}

#[tokio::test]
async fn deleting_a_missing_workout_is_204_and_writes_nothing() {
    let api = api();
    assert_eq!(api.delete(7).await.status, 204);
    api.put(&workout(1, 1, &[(100.0, 10)])).await;
    assert_eq!(api.delete(1).await.status, 204);
    let commits = api.store.commit_count();
    assert_eq!(api.delete(1).await.status, 204, "deleting twice is fine");
    assert_eq!(api.store.commit_count(), commits);
}

#[tokio::test]
async fn after_a_delete_the_same_workout_can_be_saved_again() {
    let api = api();
    let w = workout(1, 1, &[(100.0, 10)]);
    api.put(&w).await;
    api.delete(1).await;
    let res = api.put(&w).await;
    assert_eq!(res.status, 200);
    assert_eq!(res.json()["summary"]["firsts"], json!(["0007"]));
}

// ---------- two users ----------

#[tokio::test]
async fn a_second_user_cannot_read_list_or_delete_the_first_users_workout() {
    let api = api();
    api.put(&workout(1, 1, &[(100.0, 10)])).await;
    let uri = format!("/api/workouts/{}", id(1));

    assert_eq!(api.get_as(SOMEONE_ELSE, &uri).await.status, 404);
    let list = api.get_as(SOMEONE_ELSE, "/api/workouts").await;
    assert_eq!(list.json(), json!({"items": [], "next_cursor": null}));
    assert_eq!(
        api.get_as(SOMEONE_ELSE, "/api/stats").await.json()["workouts"],
        0
    );

    assert_eq!(api.delete_as(SOMEONE_ELSE, 1).await.status, 204);
    assert_eq!(
        api.get(&uri).await.status,
        200,
        "the owner's workout survives"
    );
    assert_eq!(api.get("/api/stats").await.json()["workouts"], 1);
}

#[tokio::test]
async fn two_users_can_save_a_workout_with_the_same_id_independently() {
    let api = api();
    let w = workout(1, 1, &[(100.0, 10)]);
    api.put(&w).await;
    let theirs = api
        .put_as(SOMEONE_ELSE, &workout(1, 1, &[(50.0, 10)]))
        .await;
    assert_eq!(theirs.status, 200);
    assert_eq!(theirs.json()["summary"]["firsts"], json!(["0007"]));
    let mine = api.get(&format!("/api/workouts/{}", id(1))).await.json();
    assert_eq!(mine["workout"]["exercises"][0]["sets"][0]["weight_lb"], 100);
}

// ---------- link previews ----------

/// The `content` of one preview tag.
fn tag<'a>(html: &'a str, name: &str) -> &'a str {
    let start = format!("=\"{name}\" content=\"");
    let (_, rest) = html
        .split_once(&start)
        .unwrap_or_else(|| panic!("no {name} in {html}"));
    rest.split('"').next().unwrap()
}

impl Api {
    /// What a chat app gets when it looks at a link.
    async fn unfurl(&self, raw_id: &str) -> Reply {
        call(&self.app, Method::GET, &format!("/s/{raw_id}"), None, None).await
    }
    async fn card(&self, raw_id: &str) -> axum::response::Response {
        let uri = format!("/s/{raw_id}/card.png");
        let req = Request::builder().uri(uri).body(Body::empty()).unwrap();
        self.app.clone().oneshot(req).await.unwrap()
    }
}

#[tokio::test]
async fn a_shared_link_tells_chat_apps_what_was_done_and_sends_people_to_the_app() {
    let api = api();
    api.put(&workout_with("0025", 1, 1, &[(100.0, 10)])).await;
    api.put(&workout_with("0025", 2, 2, &[(110.0, 10)])).await;
    api.share_as(ME, 2).await;
    let link = format!("{SITE}/s/{}", id(2));

    let res = api.unfurl(&id(2).to_string()).await;
    assert_eq!(res.status, 200);
    assert_eq!(res.cache_control.as_deref(), Some("no-store"));
    assert_eq!(tag(&res.text, "og:title"), "New volume record: 1,100 lb");
    assert_eq!(
        tag(&res.text, "og:description"),
        "1h 00m, 1 set. Barbell Bench Press."
    );
    assert_eq!(tag(&res.text, "og:url"), link);
    assert_eq!(tag(&res.text, "og:image"), format!("{link}/card.png"));
    assert_eq!(tag(&res.text, "twitter:card"), "summary_large_image");
    let hop = format!("location.replace(\"/#/share/{}\")", id(2));
    assert!(res.text.contains(&hop), "{}", res.text);
}

#[tokio::test]
async fn a_preview_without_a_record_names_the_muscles_instead() {
    let api = api();
    api.put(&workout_with("0025", 1, 1, &[(100.0, 10)])).await;
    api.put(&workout_with("0025", 2, 2, &[(90.0, 9)])).await;
    for (n, title) in [(1, "Chest: 1,000 lb"), (2, "Chest: 810 lb")] {
        api.share_as(ME, n).await;
        let res = api.unfurl(&id(n).to_string()).await;
        assert_eq!(tag(&res.text, "og:title"), title);
    }
}

#[tokio::test]
async fn a_preview_never_mentions_the_notes_or_the_owner() {
    let api = api();
    let mut w = workout_with("0025", 1, 1, &[(100.0, 10)]);
    w["notes"] = json!("zebra: left knee sore");
    api.put(&w).await;
    api.share_as(ME, 1).await;
    let res = api.unfurl(&id(1).to_string()).await;
    assert_eq!(res.status, 200);
    for private in ["zebra", "dev:me"] {
        assert!(!res.text.contains(private), "{private} in {}", res.text);
    }
}

#[tokio::test]
async fn the_preview_picture_is_a_png_at_the_size_the_tags_promise() {
    let api = api();
    api.put(&workout_with("0025", 1, 1, &[(100.0, 10)])).await;
    api.share_as(ME, 1).await;
    let html = api.unfurl(&id(1).to_string()).await.text;
    let res = api.card(&id(1).to_string()).await;
    assert_eq!(res.status(), 200);
    assert_eq!(res.headers()["content-type"], "image/png");
    assert_eq!(res.headers()["cache-control"], "no-store");
    let png = res.into_body().collect().await.unwrap().to_bytes();
    assert_eq!(&png[..8], b"\x89PNG\r\n\x1a\n");
    // The width and height open a PNG's first block.
    let size = |at: usize| u32::from_be_bytes(png[at..at + 4].try_into().unwrap()).to_string();
    assert_eq!(size(16), tag(&html, "og:image:width"));
    assert_eq!(size(20), tag(&html, "og:image:height"));
}

#[tokio::test]
async fn every_dead_link_gives_one_plain_page_that_leads_to_the_apps_explanation() {
    let api = api();
    for n in 1..=3 {
        api.put(&workout(n, 1, &[(100.0, 10)])).await;
    }
    api.share_as(ME, 2).await;
    api.unshare_as(ME, 2).await;
    api.share_as(ME, 3).await;
    api.delete(3).await;
    let mut pages = Vec::new();
    for raw_id in [
        id(1).to_string(),
        id(2).to_string(),
        id(3).to_string(),
        id(9).to_string(),
        "%22%3E%3Cscript%3E".to_owned(),
        id(1).to_string()[..30].to_owned(),
        "%FF".to_owned(),
    ] {
        let res = api.unfurl(&raw_id).await;
        assert_eq!(res.status, 404, "{raw_id}");
        assert_eq!(res.cache_control.as_deref(), Some("no-store"), "{raw_id}");
        pages.push(res.text);
        let card = api.card(&raw_id).await;
        assert_eq!(card.status(), 404, "{raw_id}");
        assert_eq!(card.headers()["cache-control"], "no-store", "{raw_id}");
    }
    assert!(pages.iter().all(|p| *p == pages[0]), "{pages:?}");
    assert!(pages[0].contains("location.replace(\"/#/share/\")"));
    assert!(!pages[0].contains("og:"), "nothing to preview");
}

// ---------- sharing ----------

#[tokio::test]
async fn sharing_and_unsharing_are_idempotent_and_the_owner_is_told_which_it_is() {
    let api = api();
    api.put(&workout(1, 1, &[(100.0, 10)])).await;
    assert_eq!(api.says_shared(ME, 1).await, false);

    for _ in 0..2 {
        let res = api.share_as(ME, 1).await;
        assert_eq!(res.status, 204, "{}", res.text);
        assert!(res.text.is_empty());
        assert_eq!(api.store.share_count().await, 1);
        assert_eq!(api.says_shared(ME, 1).await, true);
        assert_eq!(api.visit(&id(1).to_string()).await.status, 200);
    }
    for _ in 0..2 {
        assert_eq!(api.unshare_as(ME, 1).await.status, 204);
        assert_eq!(api.store.share_count().await, 0);
        assert_eq!(api.says_shared(ME, 1).await, false);
        assert_eq!(api.visit(&id(1).to_string()).await.status, 404);
    }
    // Sharing again brings back the same link.
    assert_eq!(api.share_as(ME, 1).await.status, 204);
    assert_eq!(api.visit(&id(1).to_string()).await.status, 200);
}

#[tokio::test]
async fn a_visitor_sees_the_start_time_and_summary_and_nothing_else() {
    let api = api();
    api.put(&workout(1, 1, &[(100.0, 10)])).await;
    let mut w = workout(2, 2, &[(110.0, 10)]);
    w["notes"] = json!("zebra-notes: left knee sore");
    let saved = api.put(&w).await.json();
    api.share_as(ME, 2).await;

    let res = api.visit(&id(2).to_string()).await;
    assert_eq!(res.status, 200);
    let body = res.json();
    let mut keys: Vec<&String> = body.as_object().unwrap().keys().collect();
    keys.sort();
    assert_eq!(keys, ["custom_exercises", "started_at", "summary"]);
    assert_eq!(body["custom_exercises"], json!([]));
    assert_eq!(body["started_at"], "2026-12-02T17:00:00Z");
    // The same numbers the owner sees: 110 x 10 against a best of 100 x 10.
    assert_eq!(body["summary"], saved["summary"]);
    assert_eq!(body["summary"]["volume_lb"], 1100);
    assert_eq!(body["summary"]["previous_best_volume_lb"], 1000);
    for private in ["zebra", "notes", "dev:me", "owner", "ended_at", "\"sets\""] {
        assert!(!res.text.contains(private), "{private} in {}", res.text);
    }
}

#[tokio::test]
async fn an_edit_shows_up_in_the_shared_page() {
    let api = api();
    api.put(&workout(1, 1, &[(100.0, 10)])).await;
    api.share_as(ME, 1).await;
    api.put(&workout(1, 1, &[(120.0, 10)])).await;
    let shared = api.visit(&id(1).to_string()).await.json();
    assert_eq!(shared["summary"]["volume_lb"], 1200);
    assert_eq!(api.says_shared(ME, 1).await, true, "an edit keeps the link");
}

#[tokio::test]
async fn another_user_cannot_share_unshare_or_learn_anything_about_your_workout() {
    let api = api();
    api.put(&workout(1, 1, &[(100.0, 10)])).await;
    // Theirs to share? The same answer whether it exists or not.
    let real = api.share_as(SOMEONE_ELSE, 1).await;
    let made_up = api.share_as(SOMEONE_ELSE, 9).await;
    assert_eq!(real.status, 404);
    assert_eq!((real.status, real.text), (made_up.status, made_up.text));
    assert_eq!(api.store.share_count().await, 0);

    api.share_as(ME, 1).await;
    let real = api.unshare_as(SOMEONE_ELSE, 1).await;
    let made_up = api.unshare_as(SOMEONE_ELSE, 9).await;
    assert_eq!(real.status, 204);
    assert_eq!((real.status, real.text), (made_up.status, made_up.text));
    assert_eq!(
        api.visit(&id(1).to_string()).await.status,
        200,
        "still shared"
    );
    assert_eq!(api.says_shared(ME, 1).await, true);
}

#[tokio::test]
async fn a_second_account_with_the_same_workout_id_cannot_take_over_the_link() {
    let api = api();
    api.put(&workout(1, 1, &[(100.0, 10)])).await;
    api.share_as(ME, 1).await;
    api.put_as(SOMEONE_ELSE, &workout(1, 1, &[(50.0, 10)]))
        .await;

    let res = api.share_as(SOMEONE_ELSE, 1).await;
    assert_eq!(res.status, 409);
    let message = res.json()["error"].as_str().unwrap().to_owned();
    assert!(message.contains("can't be shared"), "{message}");
    assert!(!message.contains("busy saving"), "{message}");
    assert_eq!(api.says_shared(SOMEONE_ELSE, 1).await, false);
    assert_eq!(api.says_shared(ME, 1).await, true);
    let shown = api.visit(&id(1).to_string()).await.json();
    assert_eq!(shown["summary"]["volume_lb"], 1000, "mine, not theirs");
}

#[tokio::test]
async fn every_kind_of_dead_link_gives_the_same_404_which_nothing_may_cache() {
    let api = api();
    for n in 1..=3 {
        api.put(&workout(n, 1, &[(100.0, 10)])).await;
    }
    api.share_as(ME, 2).await;
    api.unshare_as(ME, 2).await;
    api.share_as(ME, 3).await;
    api.delete(3).await;
    let mut bodies = Vec::new();
    for (what, raw_id) in [
        ("never shared", id(1).to_string()),
        ("no longer shared", id(2).to_string()),
        ("deleted", id(3).to_string()),
        ("unknown", id(9).to_string()),
        ("malformed", "not-a-uuid".to_owned()),
        ("cut short", id(1).to_string()[..30].to_owned()),
        ("not even text", "%FF".to_owned()),
    ] {
        let res = api.visit(&raw_id).await;
        assert_eq!(res.status, 404, "{what}");
        assert_eq!(res.cache_control.as_deref(), Some("no-store"), "{what}");
        bodies.push(res.text);
    }
    assert!(bodies.iter().all(|b| *b == bodies[0]), "{bodies:?}");
    assert_eq!(
        bodies[0],
        json!({"error": "This link doesn't work. The workout may have been deleted, or its owner stopped sharing it."})
            .to_string()
    );
}

#[tokio::test]
async fn a_shared_page_is_never_cached_so_stop_sharing_takes_effect() {
    let api = api();
    api.put(&workout(1, 1, &[(100.0, 10)])).await;
    api.share_as(ME, 1).await;
    let res = api.visit(&id(1).to_string()).await;
    assert_eq!(res.status, 200);
    assert_eq!(res.cache_control.as_deref(), Some("no-store"));
}

#[tokio::test]
async fn sharing_a_missing_workout_is_404_and_a_malformed_id_is_400() {
    let api = api();
    assert_eq!(api.share_as(ME, 7).await.status, 404);
    assert_eq!(
        api.unshare_as(ME, 7).await.status,
        204,
        "nothing to turn off"
    );
    for method in [Method::PUT, Method::DELETE] {
        let uri = "/api/workouts/not-a-uuid/share";
        let res = call(&api.app, method, uri, Some(ME), None).await;
        assert_eq!(res.status, 400);
    }
}

// ---------- custom exercises ----------

fn custom_id(n: u128) -> String {
    format!("c_{}", id(n))
}

/// A cable exercise for the quads that also works the glutes.
fn exercise(n: u128, name: &str) -> Value {
    json!({
        "id": custom_id(n),
        "name": name,
        "equipment": "cable",
        "primary": ["quads"],
        "secondary": ["glutes"],
    })
}

impl Api {
    async fn put_exercise_as(&self, auth: &str, e: &Value) -> Reply {
        let uri = format!("/api/exercises/custom/{}", e["id"].as_str().unwrap());
        call(
            &self.app,
            Method::PUT,
            &uri,
            Some(auth),
            Some(e.to_string()),
        )
        .await
    }
    async fn delete_exercise_as(&self, auth: &str, raw_id: &str) -> Reply {
        let uri = format!("/api/exercises/custom/{raw_id}");
        call(&self.app, Method::DELETE, &uri, Some(auth), None).await
    }
    async fn exercises_of(&self, auth: &str) -> Value {
        let res = self.get_as(auth, "/api/exercises/custom").await;
        assert_eq!(res.status, 200);
        res.json()
    }
}

#[tokio::test]
async fn a_custom_exercise_is_created_listed_replaced_and_deleted() {
    let api = api();
    assert_eq!(api.exercises_of(ME).await, json!({"items": []}));

    let made = exercise(1, "Titan Belt Squat");
    for _ in 0..2 {
        let res = api.put_exercise_as(ME, &made).await;
        assert_eq!(res.status, 200, "{}", res.text);
        assert_eq!(res.json(), made);
    }
    assert_eq!(api.exercises_of(ME).await, json!({"items": [made]}));

    let renamed = exercise(1, "Belt Squat");
    api.put_exercise_as(ME, &renamed).await;
    api.put_exercise_as(ME, &exercise(2, "Sled Drag")).await;
    let items = api.exercises_of(ME).await["items"].clone();
    assert_eq!(items, json!([renamed, exercise(2, "Sled Drag")]));

    for _ in 0..2 {
        let res = api.delete_exercise_as(ME, &custom_id(1)).await;
        assert_eq!(res.status, 204);
        assert!(res.text.is_empty());
    }
    let items = api.exercises_of(ME).await["items"].clone();
    assert_eq!(items, json!([exercise(2, "Sled Drag")]));
}

#[tokio::test]
async fn a_custom_exercise_is_stored_and_returned_tidied() {
    let api = api();
    let mut e = exercise(1, "  Titan   Belt Squat ");
    e["secondary"] = json!(["glutes", "quads", "glutes"]);
    let tidy = exercise(1, "Titan Belt Squat");
    assert_eq!(api.put_exercise_as(ME, &e).await.json(), tidy);
    assert_eq!(api.exercises_of(ME).await, json!({"items": [tidy]}));
}

#[tokio::test]
async fn a_bad_custom_exercise_is_400_and_says_what_to_change() {
    let api = api();
    for (field, value, says) in [
        ("name", json!("  "), "no name"),
        ("name", json!("x".repeat(61)), "limit is 60"),
        ("primary", json!([]), "main muscle"),
        ("primary", json!(["ankles"]), "couldn't be read"),
        ("equipment", json!("treadmill"), "couldn't be read"),
        ("id", json!(custom_id(2)), "doesn't match"),
    ] {
        let mut e = exercise(1, "Belt Squat");
        e[field] = value;
        let uri = format!("/api/exercises/custom/{}", custom_id(1));
        let res = call(&api.app, Method::PUT, &uri, Some(ME), Some(e.to_string())).await;
        assert_eq!(res.status, 400, "{field}: {}", res.text);
        let message = res.json()["error"].as_str().unwrap().to_owned();
        assert!(message.contains(says), "{field}: {message}");
    }
    for raw_id in ["0007", "nope", "c_nope", "%FF"] {
        let mut e = exercise(1, "Belt Squat");
        e["id"] = json!(raw_id);
        assert_eq!(api.put_exercise_as(ME, &e).await.status, 400, "{raw_id}");
        assert_eq!(api.delete_exercise_as(ME, raw_id).await.status, 400);
    }
    let huge = exercise(1, &"x".repeat(300 * 1024));
    let res = api.put_exercise_as(ME, &huge).await;
    assert_eq!(res.status, 413);
    assert!(!res.text.contains("workout"), "{}", res.text);
    assert_eq!(api.exercises_of(ME).await, json!({"items": []}));
}

#[tokio::test]
async fn custom_exercises_are_never_visible_or_changeable_across_users() {
    let api = api();
    let mine = exercise(1, "Titan Belt Squat");
    api.put_exercise_as(ME, &mine).await;
    assert_eq!(api.exercises_of(SOMEONE_ELSE).await, json!({"items": []}));

    // The same id under another account is another exercise.
    api.put_exercise_as(SOMEONE_ELSE, &exercise(1, "Theirs"))
        .await;
    assert_eq!(api.exercises_of(ME).await, json!({"items": [mine]}));
    api.delete_exercise_as(SOMEONE_ELSE, &custom_id(1)).await;
    assert_eq!(api.exercises_of(ME).await, json!({"items": [mine]}));
}

#[tokio::test]
async fn deleting_a_custom_exercise_keeps_the_workouts_and_stats_that_use_it() {
    let api = api();
    api.put_exercise_as(ME, &exercise(1, "Titan Belt Squat"))
        .await;
    let w = workout_with(&custom_id(1), 1, 1, &[(100.0, 10)]);
    let saved = api.put(&w).await.json();
    api.delete_exercise_as(ME, &custom_id(1)).await;

    let read = api.get(&format!("/api/workouts/{}", id(1))).await;
    assert_eq!(read.status, 200);
    assert_eq!(read.json()["workout"], saved["workout"]);
    assert_eq!(read.json()["summary"], saved["summary"]);
    let stats = api.get("/api/stats").await.json();
    assert_eq!(stats["exercises"][custom_id(1)]["times_done"], 1);
}

#[tokio::test]
async fn a_visitor_gets_only_the_custom_exercises_that_workout_uses() {
    let api = api();
    for (n, name) in [
        (1, "Titan Belt Squat"),
        (2, "Secret Zebra Curl"),
        (3, "Gone"),
    ] {
        api.put_exercise_as(ME, &exercise(n, name)).await;
    }
    api.put_exercise_as(SOMEONE_ELSE, &exercise(1, "Not Mine"))
        .await;
    let mut w = workout_with(&custom_id(1), 1, 1, &[(100.0, 10)]);
    let sets = w["exercises"][0]["sets"].clone();
    for other in [custom_id(3), "0025".to_owned()] {
        let entry = json!({"exercise_id": other, "sets": sets});
        w["exercises"].as_array_mut().unwrap().push(entry);
    }
    api.put(&w).await;
    api.share_as(ME, 1).await;
    api.delete_exercise_as(ME, &custom_id(3)).await;

    let shared = api.visit(&id(1).to_string()).await;
    assert_eq!(shared.status, 200);
    assert_eq!(
        shared.json()["custom_exercises"],
        json!([exercise(1, "Titan Belt Squat")])
    );
    let page = api.unfurl(&id(1).to_string()).await;
    assert_eq!(tag(&page.text, "og:title"), "Chest, Quads: 3,000 lb");
    assert_eq!(
        tag(&page.text, "og:description"),
        "1h 00m, 3 sets. Titan Belt Squat, Barbell Bench Press."
    );
    for reply in [shared.text, page.text] {
        assert!(!reply.contains("Zebra") && !reply.contains("Not Mine"));
    }
}

#[tokio::test]
async fn a_custom_name_cannot_put_markup_into_the_preview_page() {
    let api = api();
    api.put_exercise_as(ME, &exercise(1, "\"><script>alert(1)</script>"))
        .await;
    api.put(&workout_with(&custom_id(1), 1, 1, &[(100.0, 10)]))
        .await;
    api.share_as(ME, 1).await;
    let page = api.unfurl(&id(1).to_string()).await.text;
    assert!(!page.contains("<script>alert"), "{page}");
    assert!(page.contains("&quot;&gt;&lt;script&gt;alert(1)"), "{page}");
}

// ---------- routines ----------

fn routine(n: u128, name: &str) -> Value {
    json!({ "id": id(n), "name": name, "exercise_ids": ["0025", custom_id(9), "0007"] })
}

impl Api {
    async fn put_routine_as(&self, auth: &str, r: &Value) -> Reply {
        let uri = format!("/api/routines/{}", r["id"].as_str().unwrap());
        let body = Some(r.to_string());
        call(&self.app, Method::PUT, &uri, Some(auth), body).await
    }
    async fn delete_routine_as(&self, auth: &str, raw_id: &str) -> Reply {
        let uri = format!("/api/routines/{raw_id}");
        call(&self.app, Method::DELETE, &uri, Some(auth), None).await
    }
    async fn routines_of(&self, auth: &str) -> Value {
        let res = self.get_as(auth, "/api/routines").await;
        assert_eq!(res.status, 200);
        res.json()
    }
}

#[tokio::test]
async fn a_routine_is_created_listed_replaced_and_deleted_and_repeats_are_harmless() {
    let api = api();
    assert_eq!(api.routines_of(ME).await, json!({"items": []}));

    // The exercise nobody has (`custom_id(9)`) is fine: a routine outlives a deleted one.
    let made = routine(1, "Push day");
    for _ in 0..2 {
        let res = api.put_routine_as(ME, &made).await;
        assert_eq!(res.status, 200, "{}", res.text);
        assert_eq!(res.json(), made);
    }
    assert_eq!(api.routines_of(ME).await, json!({"items": [made]}));

    let mut changed = routine(1, "Push day A");
    changed["exercise_ids"] = json!(["0007", "0025"]);
    api.put_routine_as(ME, &changed).await;
    // Two routines may share a name.
    api.put_routine_as(ME, &routine(2, "Push day A")).await;
    let items = api.routines_of(ME).await["items"].clone();
    assert_eq!(items, json!([changed, routine(2, "Push day A")]));

    for _ in 0..2 {
        let res = api.delete_routine_as(ME, &id(1).to_string()).await;
        assert_eq!(res.status, 204);
        assert!(res.text.is_empty());
    }
    let items = api.routines_of(ME).await["items"].clone();
    assert_eq!(items, json!([routine(2, "Push day A")]));
}

#[tokio::test]
async fn a_routine_is_stored_and_returned_with_a_tidy_name() {
    let api = api();
    let tidy = routine(1, "Push day");
    let res = api.put_routine_as(ME, &routine(1, "  Push \n  day ")).await;
    assert_eq!(res.json(), tidy);
    assert_eq!(api.routines_of(ME).await, json!({"items": [tidy]}));
}

#[tokio::test]
async fn a_bad_routine_is_400_and_says_what_to_change() {
    let api = api();
    let too_many: Vec<String> = (0..31).map(|n| format!("{n:04}")).collect();
    for (field, value, says) in [
        ("name", json!("  "), "no name"),
        ("name", json!("x".repeat(61)), "limit is 60"),
        ("name", json!(null), "couldn't be read"),
        ("exercise_ids", json!([]), "Add at least one"),
        ("exercise_ids", json!(too_many), "at most 30"),
        ("exercise_ids", json!(["0007", "0007"]), "twice"),
        ("exercise_ids", json!(["nope"]), "couldn't be read"),
        ("id", json!(id(2)), "doesn't match"),
    ] {
        let mut r = routine(1, "Push day");
        r[field] = value;
        let uri = format!("/api/routines/{}", id(1));
        let res = call(&api.app, Method::PUT, &uri, Some(ME), Some(r.to_string())).await;
        assert_eq!(res.status, 400, "{field}: {}", res.text);
        let message = res.json()["error"].as_str().unwrap().to_owned();
        assert!(message.contains(says), "{field}: {message}");
        assert!(!message.contains("workout"), "{field}: {message}");
    }
    for raw_id in ["0007", "nope", "%FF"] {
        let mut r = routine(1, "Push day");
        r["id"] = json!(raw_id);
        assert_eq!(api.put_routine_as(ME, &r).await.status, 400, "{raw_id}");
        assert_eq!(api.delete_routine_as(ME, raw_id).await.status, 400);
    }
    let huge = routine(1, &"x".repeat(300 * 1024));
    let res = api.put_routine_as(ME, &huge).await;
    assert_eq!(res.status, 413);
    assert!(res.text.contains("routine"), "{}", res.text);
    assert_eq!(api.routines_of(ME).await, json!({"items": []}));
}

#[tokio::test]
async fn routines_are_never_visible_or_changeable_across_users() {
    let api = api();
    let mine = routine(1, "Push day");
    api.put_routine_as(ME, &mine).await;
    assert_eq!(api.routines_of(SOMEONE_ELSE).await, json!({"items": []}));

    // Deleting an id that isn't theirs looks like deleting a missing one, and touches nothing.
    let res = api
        .delete_routine_as(SOMEONE_ELSE, &id(1).to_string())
        .await;
    assert_eq!(res.status, 204);
    assert_eq!(api.routines_of(ME).await, json!({"items": [mine]}));

    // The same id under another account is another routine.
    let same_id = routine(1, "Theirs");
    api.put_routine_as(SOMEONE_ELSE, &same_id).await;
    assert_eq!(api.routines_of(ME).await, json!({"items": [mine]}));
    assert_eq!(
        api.routines_of(SOMEONE_ELSE).await,
        json!({"items": [same_id]})
    );
}

#[tokio::test]
async fn routines_and_workouts_never_change_each_other() {
    let api = api();
    api.put(&workout(1, 1, &[(100.0, 10)])).await;
    let stats = api.get("/api/stats").await.json();
    // Even under the same id.
    api.put_routine_as(ME, &routine(1, "Push day")).await;
    assert_eq!(api.get("/api/stats").await.json(), stats);
    api.delete(1).await;
    assert_eq!(
        api.routines_of(ME).await,
        json!({"items": [routine(1, "Push day")]})
    );
}

// ---------- progress ----------

const SINCE_DECEMBER: &str = "/api/progress?since=2026-12-01T00:00:00Z";

/// A workout of one set of `reps` at 1 lb, whose UUIDv7 was made at `id_time`.
fn made_at(id_time: &str, started_at: &str, reps: u32) -> Value {
    let made = OffsetDateTime::parse(id_time, &Rfc3339).unwrap();
    let ms = u128::try_from(made.unix_timestamp_nanos() / 1_000_000).unwrap();
    let mut w = workout(
        ms << 80 | 7 << 76 | 2 << 62 | u128::from(reps),
        1,
        &[(1.0, reps)],
    );
    let started = OffsetDateTime::parse(started_at, &Rfc3339).unwrap();
    w["started_at"] = json!(started_at);
    w["ended_at"] = json!((started + time::Duration::HOUR).format(&Rfc3339).unwrap());
    w
}

fn started(t: &str, reps: u32) -> Value {
    made_at(t, t, reps)
}

/// The volumes of the points, which with `made_at` are the reps of each workout.
async fn volumes(api: &Api, uri: &str) -> Vec<u64> {
    let res = api.get(uri).await;
    assert_eq!(res.status, 200, "{}", res.text);
    let body = res.json();
    let items = body["items"].as_array().unwrap();
    items
        .iter()
        .map(|p| p["volume_lb"].as_u64().unwrap())
        .collect()
}

#[tokio::test]
async fn progress_of_a_new_account_is_an_empty_list() {
    let res = api().get(SINCE_DECEMBER).await;
    assert_eq!(res.status, 200);
    assert_eq!(res.json(), json!({"items": []}));
}

#[tokio::test]
async fn progress_has_the_documented_shape() {
    let api = api();
    let t = "2026-12-18T17:00:00Z";
    let mut w = started(t, 1);
    w["notes"] = json!("private");
    w["exercises"] = json!([
        {"exercise_id": "0007", "sets": [{"weight_lb": 102.25, "reps": 1}]},
        {"exercise_id": custom_id(1), "sets": [{"weight_lb": 0, "reps": 13}, {"weight_lb": 0, "reps": 12}]},
    ]);
    api.put(&w).await;
    assert_eq!(
        api.get(SINCE_DECEMBER).await.json(),
        json!({"items": [{"started_at": t, "volume_lb": 102.3, "exercises": [
            {"exercise_id": "0007", "set_count": 1, "heaviest_lb": 102.3, "best_e1rm_lb": 102.3,
             "most_reps": null},
            {"exercise_id": custom_id(1), "set_count": 2, "heaviest_lb": null, "best_e1rm_lb": null,
             "most_reps": 13},
        ]}]})
    );
}

#[tokio::test]
async fn progress_starts_exactly_at_since_and_is_oldest_first() {
    let api = api();
    for w in [
        started("2026-12-20T17:00:00Z", 4),
        started("2026-11-30T23:59:59.999Z", 1),
        started("2026-12-01T00:00:00Z", 2),
        started("2026-12-01T00:00:00.001Z", 3),
    ] {
        assert_eq!(api.put(&w).await.status, 200);
    }
    assert_eq!(volumes(&api, SINCE_DECEMBER).await, [2, 3, 4]);
    // The same moment, written in another time zone.
    let uri = "/api/progress?since=2026-12-01T09:00:00%2B09:00";
    assert_eq!(volumes(&api, uri).await, [2, 3, 4]);
}

#[tokio::test]
async fn progress_goes_by_when_a_workout_started_not_by_when_its_id_was_made() {
    let api = api();
    for w in [
        // Logged in December for a day in November.
        made_at("2026-12-10T12:00:00Z", "2026-11-20T17:00:00Z", 1),
        // The phone's clock was put right by some hours between the id and the start.
        made_at("2026-11-30T01:00:00Z", "2026-12-01T00:00:00Z", 2),
        // Two that swap places.
        made_at("2026-12-06T12:00:00Z", "2026-12-04T17:00:00Z", 3),
        made_at("2026-12-05T12:00:00Z", "2026-12-05T17:00:00Z", 4),
    ] {
        assert_eq!(api.put(&w).await.status, 200);
    }
    assert_eq!(volumes(&api, SINCE_DECEMBER).await, [2, 3, 4]);
}

#[tokio::test]
async fn progress_follows_an_edit_and_a_delete() {
    let api = api();
    let mut w = started("2026-12-18T17:00:00Z", 5);
    api.put(&w).await;
    w["exercises"][0]["sets"][0]["reps"] = json!(8);
    api.put(&w).await;
    assert_eq!(volumes(&api, SINCE_DECEMBER).await, [8]);
    let uri = format!("/api/workouts/{}", w["id"].as_str().unwrap());
    call(&api.app, Method::DELETE, &uri, Some(ME), None).await;
    assert_eq!(volumes(&api, SINCE_DECEMBER).await, [0_u64; 0]);
}

#[tokio::test]
async fn progress_never_includes_another_users_workouts() {
    let api = api();
    let t = "2026-12-18T17:00:00Z";
    api.put(&started(t, 5)).await;
    api.put_as(SOMEONE_ELSE, &started(t, 7)).await;
    assert_eq!(volumes(&api, SINCE_DECEMBER).await, [5]);
}

#[tokio::test]
async fn progress_with_a_missing_or_malformed_since_is_400_and_says_what_it_should_be() {
    let api = api();
    for query in [
        "",
        "?since=",
        "?since=yesterday",
        "?since=2026-12-01",
        "?since=2026-13-01T00:00:00Z",
        "?since=2026-12-01T09:00:00+09:00", // a bare + is a space
        "?until=2026-12-01T00:00:00Z",
    ] {
        let res = api.get(&format!("/api/progress{query}")).await;
        assert_eq!(res.status, 400, "{query}");
        assert_eq!(
            res.json(),
            json!({"error": "since must be a time like 2026-01-31T00:00:00Z."})
        );
    }
}

// ---------- export ----------

#[tokio::test]
async fn an_export_holds_everything_the_person_has_and_nothing_else() {
    let api = api();
    let nothing = json!({"workouts": [], "custom_exercises": [], "routines": []});
    let res = api.get("/api/export").await;
    assert_eq!(res.status, 200);
    assert_eq!(res.json(), nothing, "an empty account is not a 404");

    // More workouts than one page of history, one of them shared.
    let mut logged = Vec::new();
    for n in 1..=60 {
        let mut w = workout(n, 1, &[]);
        // Whole pounds come back as `0`, not `0.0`.
        w["exercises"][0]["sets"] =
            json!([{"weight_lb": 102.5, "reps": 12}, {"weight_lb": 0, "reps": 13}]);
        w["notes"] = json!("felt, \"strong\"\n重い");
        assert_eq!(api.put(&w).await.status, 200);
        logged.push(w);
    }
    assert_eq!(api.share_as(ME, 1).await.status, 204);
    api.put_exercise_as(ME, &exercise(1, "Belt Squat")).await;
    api.put_routine_as(ME, &routine(1, "Push day")).await;
    // Someone else's, one of them under the same id.
    let mut theirs = workout(1, 2, &[(45.5, 1)]);
    theirs["notes"] = json!("theirs");
    api.put_as(SOMEONE_ELSE, &theirs).await;
    api.put_exercise_as(SOMEONE_ELSE, &exercise(2, "Theirs"))
        .await;
    api.put_routine_as(SOMEONE_ELSE, &routine(2, "Theirs"))
        .await;

    let res = api.get("/api/export").await;
    assert_eq!(res.status, 200);
    assert_eq!(res.cache_control.as_deref(), Some("no-store"));
    // Equal as a whole, so no stats, summaries or share links are in it either.
    assert_eq!(
        res.json(),
        json!({
            "workouts": logged,
            "custom_exercises": [exercise(1, "Belt Squat")],
            "routines": [routine(1, "Push day")],
        })
    );
    assert_eq!(
        api.get_as(SOMEONE_ELSE, "/api/export").await.json()["workouts"],
        json!([theirs])
    );

    // What was deleted is gone from the next one.
    api.delete(1).await;
    let after = api.get("/api/export").await.json();
    assert_eq!(after["workouts"], json!(logged[1..]));
}

// ---------- listing ----------

#[tokio::test]
async fn the_list_has_the_documented_item_shape() {
    let api = api();
    let mut w = workout(1, 1, &[(100.0, 10), (100.0, 10)]);
    w["notes"] = json!("felt strong");
    api.put(&w).await;
    let res = api.get("/api/workouts").await;
    assert_eq!(res.status, 200);
    assert_eq!(
        res.json(),
        json!({"items": [{
            "id": id(1),
            "started_at": "2026-12-01T17:00:00Z",
            "ended_at": "2026-12-01T18:00:00Z",
            "exercise_ids": ["0007"],
            "set_count": 2,
            "volume_lb": 2000,
            "notes": "felt strong",
        }], "next_cursor": null})
    );
}

#[tokio::test]
async fn pagination_over_45_workouts_with_limit_20_gives_20_20_5_newest_first() {
    let api = api();
    for n in 1..=45_u128 {
        // Days only go to 28, so reuse a day: ids carry the creation order.
        let res = api
            .put(&workout(
                n,
                1 + u8::try_from(n % 28).unwrap(),
                &[(100.0, 10)],
            ))
            .await;
        assert_eq!(res.status, 200, "{}", res.text);
    }
    let mut seen: Vec<String> = Vec::new();
    let mut sizes = Vec::new();
    let mut cursor: Option<String> = None;
    loop {
        let uri = match &cursor {
            None => "/api/workouts?limit=20".to_owned(),
            Some(c) => format!("/api/workouts?limit=20&cursor={c}"),
        };
        let page = api.get(&uri).await;
        assert_eq!(page.status, 200, "{}", page.text);
        let body = page.json();
        let items = body["items"].as_array().unwrap();
        sizes.push(items.len());
        seen.extend(items.iter().map(|i| i["id"].as_str().unwrap().to_owned()));
        cursor = body["next_cursor"].as_str().map(str::to_owned);
        if cursor.is_none() {
            break;
        }
    }
    assert_eq!(sizes, [20, 20, 5]);
    let expected: Vec<String> = (1..=45_u128).rev().map(|n| id(n).to_string()).collect();
    assert_eq!(seen, expected, "newest first, no duplicates, none missing");
}

#[tokio::test]
async fn a_list_that_exactly_fills_the_page_has_no_next_cursor() {
    let api = api();
    for n in 1..=3 {
        api.put(&workout(n, 1, &[(100.0, 10)])).await;
    }
    let body = api.get("/api/workouts?limit=3").await.json();
    assert_eq!(body["items"].as_array().unwrap().len(), 3);
    assert_eq!(body["next_cursor"], Value::Null);
}

#[tokio::test]
async fn the_default_page_size_is_20() {
    let api = api();
    for n in 1..=25 {
        api.put(&workout(n, 1, &[(100.0, 10)])).await;
    }
    let body = api.get("/api/workouts").await.json();
    assert_eq!(body["items"].as_array().unwrap().len(), 20);
    assert!(body["next_cursor"].is_string());
}

#[tokio::test]
async fn a_limit_outside_1_to_50_or_a_bad_cursor_is_400() {
    let api = api();
    for uri in [
        "/api/workouts?limit=0",
        "/api/workouts?limit=51",
        "/api/workouts?limit=abc",
        "/api/workouts?limit=-1",
        "/api/workouts?cursor=!!!",
        "/api/workouts?cursor=bm90LWEtdXVpZA", // base64url of "not-a-uuid"
    ] {
        let res = api.get(uri).await;
        assert_eq!(res.status, 400, "{uri}");
        assert!(res.json()["error"].is_string(), "{uri}");
    }
    assert_eq!(api.get("/api/workouts?limit=1").await.status, 200);
    assert_eq!(api.get("/api/workouts?limit=50").await.status, 200);
}

// ---------- concurrency and failures ----------

#[tokio::test]
async fn a_stats_conflict_is_retried_and_the_save_still_succeeds() {
    let api = api();
    api.store.force_conflicts(2);
    let res = api.put(&workout(1, 1, &[(100.0, 10)])).await;
    assert_eq!(res.status, 200, "{}", res.text);
    assert_eq!(api.store.commit_count(), 1);
    assert_eq!(api.get("/api/stats").await.json()["workouts"], 1);
}

#[tokio::test]
async fn three_conflicts_in_a_row_is_409_and_nothing_is_saved() {
    let api = api();
    api.store.force_conflicts(3);
    let res = api.put(&workout(1, 1, &[(100.0, 10)])).await;
    assert_eq!(res.status, 409);
    assert!(res.json()["error"].as_str().unwrap().contains("safe"));
    assert_eq!(api.get("/api/stats").await.json()["workouts"], 0);
    assert_eq!(
        api.get(&format!("/api/workouts/{}", id(1))).await.status,
        404
    );

    // The client's retry (same id) then succeeds.
    assert_eq!(api.put(&workout(1, 1, &[(100.0, 10)])).await.status, 200);
}

#[tokio::test]
async fn a_delete_conflict_is_retried_too() {
    let api = api();
    api.put(&workout(1, 1, &[(100.0, 10)])).await;
    api.store.force_conflicts(2);
    assert_eq!(api.delete(1).await.status, 204);
    api.put(&workout(2, 2, &[(100.0, 10)])).await;
    api.store.force_conflicts(3);
    assert_eq!(api.delete(2).await.status, 409);
}

#[tokio::test]
async fn two_saves_at_the_same_time_both_land_in_the_stats() {
    let api = api();
    let first = workout(1, 1, &[(100.0, 10)]);
    let second = workout_with("0008", 2, 2, &[(50.0, 10)]);
    let (a, b) = tokio::join!(api.put(&first), api.put(&second));
    assert_eq!(a.status, 200);
    assert_eq!(b.status, 200);
    let stats = api.get("/api/stats").await.json();
    assert_eq!(stats["workouts"], 2);
    assert_eq!(stats["exercises"].as_object().unwrap().len(), 2);
}

/// A store whose backend is down, with an error text that must never reach the client.
struct BrokenStore;

#[async_trait]
impl Store for BrokenStore {
    async fn load(&self, _: &str, _: Uuid) -> Result<Loaded, StoreError> {
        Err(StoreError::Backend(
            "AccessDeniedException: arn:aws:dynamodb:secret".into(),
        ))
    }
    async fn get_stats(&self, _: &str) -> Result<(Stats, u64), StoreError> {
        Err(StoreError::Backend(
            "AccessDeniedException: arn:aws:dynamodb:secret".into(),
        ))
    }
    async fn get_workout(&self, _: &str, _: Uuid) -> Result<Option<StoredWorkout>, StoreError> {
        Err(StoreError::Backend(
            "AccessDeniedException: arn:aws:dynamodb:secret".into(),
        ))
    }
    async fn get_workout_with_share(
        &self,
        _: &str,
        _: Uuid,
    ) -> Result<Option<(StoredWorkout, bool)>, StoreError> {
        Err(StoreError::Backend(
            "AccessDeniedException: arn:aws:dynamodb:secret".into(),
        ))
    }
    async fn put_share(&self, _: &str, _: Uuid) -> Result<(), StoreError> {
        Err(StoreError::Backend(
            "AccessDeniedException: arn:aws:dynamodb:secret".into(),
        ))
    }
    async fn delete_share(&self, _: &str, _: Uuid) -> Result<(), StoreError> {
        Err(StoreError::Backend(
            "AccessDeniedException: arn:aws:dynamodb:secret".into(),
        ))
    }
    async fn list_custom_exercises(&self, _: &str) -> Result<Vec<CustomExercise>, StoreError> {
        Err(StoreError::Backend(
            "AccessDeniedException: arn:aws:dynamodb:secret".into(),
        ))
    }
    async fn put_custom_exercise(&self, _: &str, _: &CustomExercise) -> Result<(), StoreError> {
        Err(StoreError::Backend(
            "AccessDeniedException: arn:aws:dynamodb:secret".into(),
        ))
    }
    async fn delete_custom_exercise(&self, _: &str, _: &ExerciseId) -> Result<(), StoreError> {
        Err(StoreError::Backend(
            "AccessDeniedException: arn:aws:dynamodb:secret".into(),
        ))
    }
    async fn list_routines(&self, _: &str) -> Result<Vec<Routine>, StoreError> {
        Err(StoreError::Backend(
            "AccessDeniedException: arn:aws:dynamodb:secret".into(),
        ))
    }
    async fn put_routine(&self, _: &str, _: &Routine) -> Result<(), StoreError> {
        Err(StoreError::Backend(
            "AccessDeniedException: arn:aws:dynamodb:secret".into(),
        ))
    }
    async fn delete_routine(&self, _: &str, _: Uuid) -> Result<(), StoreError> {
        Err(StoreError::Backend(
            "AccessDeniedException: arn:aws:dynamodb:secret".into(),
        ))
    }
    async fn get_shared(&self, _: Uuid) -> Result<Option<Shared>, StoreError> {
        Err(StoreError::Backend(
            "AccessDeniedException: arn:aws:dynamodb:secret".into(),
        ))
    }
    async fn list_workouts(
        &self,
        _: &str,
        _: usize,
        _: Option<Uuid>,
    ) -> Result<Vec<StoredWorkout>, StoreError> {
        Err(StoreError::Backend(
            "AccessDeniedException: arn:aws:dynamodb:secret".into(),
        ))
    }
    async fn all_workouts(&self, _: &str) -> Result<Vec<Workout>, StoreError> {
        Err(StoreError::Backend(
            "AccessDeniedException: arn:aws:dynamodb:secret".into(),
        ))
    }
    async fn workouts_since(&self, _: &str, _: OffsetDateTime) -> Result<Vec<Workout>, StoreError> {
        Err(StoreError::Backend(
            "AccessDeniedException: arn:aws:dynamodb:secret".into(),
        ))
    }
    async fn export(&self, _: &str) -> Result<Export, StoreError> {
        Err(StoreError::Backend(
            "AccessDeniedException: arn:aws:dynamodb:secret".into(),
        ))
    }
    async fn commit(&self, _: &str, _: Change<'_>, _: &Stats, _: u64) -> Result<(), StoreError> {
        Err(StoreError::Backend(
            "AccessDeniedException: arn:aws:dynamodb:secret".into(),
        ))
    }
}

#[tokio::test]
async fn a_storage_failure_is_500_with_a_kind_message_and_no_internals() {
    let state = AppState {
        version: "test".to_owned(),
        auth: AuthMode::Dev,
        store: Arc::new(BrokenStore),
        site_url: SITE.to_owned(),
    };
    let app = router(state);
    let w = workout(1, 1, &[(100.0, 10)]);
    let uri = format!("/api/workouts/{}", id(1));
    let custom = format!("/api/exercises/custom/{}", custom_id(1));
    let squat = exercise(1, "Belt Squat").to_string();
    let a_routine = format!("/api/routines/{}", id(1));
    let push_day = routine(1, "Push day").to_string();
    let cases = [
        call(&app, Method::GET, "/api/exercises/custom", Some(ME), None).await,
        call(&app, Method::PUT, &custom, Some(ME), Some(squat)).await,
        call(&app, Method::DELETE, &custom, Some(ME), None).await,
        call(&app, Method::GET, "/api/routines", Some(ME), None).await,
        call(&app, Method::PUT, &a_routine, Some(ME), Some(push_day)).await,
        call(&app, Method::DELETE, &a_routine, Some(ME), None).await,
        call(&app, Method::GET, "/api/stats", Some(ME), None).await,
        call(&app, Method::GET, SINCE_DECEMBER, Some(ME), None).await,
        call(&app, Method::GET, "/api/workouts", Some(ME), None).await,
        call(&app, Method::GET, &uri, Some(ME), None).await,
        call(&app, Method::PUT, &uri, Some(ME), Some(w.to_string())).await,
        call(&app, Method::DELETE, &uri, Some(ME), None).await,
        call(&app, Method::PUT, &format!("{uri}/share"), Some(ME), None).await,
        call(
            &app,
            Method::DELETE,
            &format!("{uri}/share"),
            Some(ME),
            None,
        )
        .await,
    ];
    for res in cases {
        assert_eq!(res.status, 500, "{}", res.text);
        assert!(!res.text.contains("AccessDenied") && !res.text.contains("arn:"));
        assert!(
            res.json()["error"]
                .as_str()
                .unwrap()
                .contains("safe on this phone")
        );
    }
    // Nothing retries an export, so its message doesn't promise that.
    let res = call(&app, Method::GET, "/api/export", Some(ME), None).await;
    assert_eq!(res.status, 500);
    assert_eq!(res.cache_control.as_deref(), Some("no-store"));
    assert_eq!(
        res.json(),
        json!({"error": "Couldn't read everything you've logged, so there is no file. Nothing was changed. Try again in a minute."})
    );

    // A visitor has no workout on their phone, and must still not see internals.
    let shared = format!("/api/shared/{}", id(1));
    let res = call(&app, Method::GET, &shared, None, None).await;
    assert_eq!(res.status, 500);
    assert_eq!(res.cache_control.as_deref(), Some("no-store"));
    assert_eq!(
        res.json(),
        json!({"error": "Couldn't load this workout right now. Try again in a minute."})
    );

    // A link still opens the app, on the workout that was asked for, where they can try again.
    let res = call(&app, Method::GET, &format!("/s/{}", id(1)), None, None).await;
    assert_eq!(res.status, 500);
    assert!(res.text.contains(&format!("/#/share/{}", id(1))));
    assert!(!res.text.contains("AccessDenied") && !res.text.contains("arn:"));
    let card = format!("/s/{}/card.png", id(1));
    let res = call(&app, Method::GET, &card, None, None).await;
    assert_eq!(res.status, 500);
    assert!(!res.text.contains("AccessDenied") && !res.text.contains("arn:"));
}
