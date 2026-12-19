//! `DynamoStore`: the only code that knows DynamoDB exists (PLAN § Storage).
//!
//! Everything that decides *what* is read or written is a pure function over
//! `HashMap<String, AttributeValue>` or the SDK's request builders (which need no client), so
//! the item layout, the condition expression and the failure mapping are all unit-tested
//! without AWS. `DynamoStore`'s methods only hand those requests to the client.

use std::collections::HashMap;

use async_trait::async_trait;
use aws_sdk_dynamodb::Client;
use aws_sdk_dynamodb::error::{DisplayErrorContext, SdkError};
use aws_sdk_dynamodb::operation::transact_write_items::TransactWriteItemsError;
use aws_sdk_dynamodb::types::{
    AttributeValue, CancellationReason, Delete, KeysAndAttributes, Put, TransactWriteItem,
};
use tetsu_core::{Stats, Workout};
use uuid::Uuid;

use crate::store::{Change, Loaded, Store, StoreError, StoredWorkout};

type Item = HashMap<String, AttributeValue>;

const WORKOUT_PREFIX: &str = "WORKOUT#";
const STATS_SK: &str = "STATS";

/// The stats half of every commit (PLAN § Storage, D23): a first save has no item yet; any
/// later one must find the version it read. This is what makes two devices saving at once
/// safe: the loser gets a conflict and re-reads.
///
/// `version` goes through an expression attribute name so no word here can collide with
/// DynamoDB's reserved-word list.
pub const STATS_CONDITION: &str = "attribute_not_exists(#pk) OR #version = :expected";

pub fn user_pk(user: &str) -> String {
    format!("USER#{user}")
}

pub fn workout_sk(id: Uuid) -> String {
    format!("{WORKOUT_PREFIX}{id}")
}

fn s(value: impl Into<String>) -> AttributeValue {
    AttributeValue::S(value.into())
}

fn n(value: impl ToString) -> AttributeValue {
    AttributeValue::N(value.to_string())
}

fn key(user: &str, sk: impl Into<String>) -> Item {
    Item::from([
        ("pk".to_owned(), s(user_pk(user))),
        ("sk".to_owned(), s(sk)),
    ])
}

/// A malformed stored item is a bug or a hand edit, never user input: it goes to the logs
/// and the person sees a plain 500.
fn corrupt(what: &str) -> StoreError {
    StoreError::Backend(format!("stored item is unreadable: {what}"))
}

fn text<'a>(item: &'a Item, name: &str) -> Result<&'a str, StoreError> {
    match item.get(name) {
        Some(AttributeValue::S(v)) => Ok(v),
        _ => Err(corrupt(&format!("missing text attribute {name}"))),
    }
}

// ---------------------------------------------------------------------------------------
// Item marshalling (pure)
// ---------------------------------------------------------------------------------------

/// `workout` and `summary` are JSON strings: that keeps the exact wire shapes (and their
/// one-decimal weights) and means the item never needs a schema migration. The other
/// attributes are denormalised copies for anyone reading the table by hand.
///
/// # Errors
/// If the workout or summary cannot be serialised, which would be a bug.
pub fn workout_to_item(user: &str, stored: &StoredWorkout) -> Result<Item, StoreError> {
    let w = &stored.workout;
    let mut item = key(user, workout_sk(w.id));
    item.insert("workout".into(), s(json(&stored.workout)?));
    item.insert("summary".into(), s(json(&stored.summary)?));
    item.insert("started_at".into(), s(rfc3339(w)?));
    item.insert("volume_lb".into(), n(stored.summary.volume_lb));
    item.insert("set_count".into(), n(stored.summary.set_count));
    item.insert(
        "exercise_ids".into(),
        AttributeValue::L(
            w.exercises
                .iter()
                .map(|e| s(e.exercise_id.as_str()))
                .collect(),
        ),
    );
    Ok(item)
}

/// # Errors
/// If a stored attribute is missing or not valid JSON for its type.
pub fn item_to_workout(item: &Item) -> Result<StoredWorkout, StoreError> {
    Ok(StoredWorkout {
        workout: from_json(text(item, "workout")?, "workout")?,
        summary: from_json(text(item, "summary")?, "summary")?,
    })
}

/// # Errors
/// If the stats cannot be serialised, which would be a bug.
pub fn stats_to_item(user: &str, stats: &Stats, version: u64) -> Result<Item, StoreError> {
    let mut item = key(user, STATS_SK);
    item.insert("stats".into(), s(json(stats)?));
    item.insert("version".into(), n(version));
    Ok(item)
}

/// # Errors
/// If a stored attribute is missing or not valid.
pub fn item_to_stats(item: &Item) -> Result<(Stats, u64), StoreError> {
    let stats = from_json(text(item, "stats")?, "stats")?;
    let version = match item.get("version") {
        Some(AttributeValue::N(v)) => v.parse().map_err(|_| corrupt("version is not a number"))?,
        _ => return Err(corrupt("missing version")),
    };
    Ok((stats, version))
}

fn json<T: serde::Serialize>(value: &T) -> Result<String, StoreError> {
    serde_json::to_string(value).map_err(|e| StoreError::Backend(format!("serialising: {e}")))
}

fn from_json<T: serde::de::DeserializeOwned>(text: &str, what: &str) -> Result<T, StoreError> {
    serde_json::from_str(text).map_err(|e| corrupt(&format!("{what}: {e}")))
}

fn rfc3339(w: &Workout) -> Result<String, StoreError> {
    w.started_at
        .format(&time::format_description::well_known::Rfc3339)
        .map_err(|e| StoreError::Backend(format!("formatting started_at: {e}")))
}

// ---------------------------------------------------------------------------------------
// Requests (pure)
// ---------------------------------------------------------------------------------------

/// The transaction for one save or delete: the workout put or delete, plus the stats put
/// guarded by [`STATS_CONDITION`]. Both land or neither does (D23).
///
/// # Errors
/// If an item cannot be serialised, or the SDK rejects the request shape (a bug).
pub fn commit_items(
    table: &str,
    user: &str,
    change: Change<'_>,
    stats: &Stats,
    expected_version: u64,
) -> Result<Vec<TransactWriteItem>, StoreError> {
    let build = |e: aws_sdk_dynamodb::error::BuildError| StoreError::Backend(e.to_string());
    let workout_half = match change {
        Change::Put(stored) => TransactWriteItem::builder().put(
            Put::builder()
                .table_name(table)
                .set_item(Some(workout_to_item(user, stored)?))
                .build()
                .map_err(build)?,
        ),
        Change::Delete(id) => TransactWriteItem::builder().delete(
            Delete::builder()
                .table_name(table)
                .set_key(Some(key(user, workout_sk(id))))
                .build()
                .map_err(build)?,
        ),
    };
    let stats_half = TransactWriteItem::builder().put(
        Put::builder()
            .table_name(table)
            .set_item(Some(stats_to_item(user, stats, expected_version + 1)?))
            .condition_expression(STATS_CONDITION)
            .expression_attribute_names("#pk", "pk")
            .expression_attribute_names("#version", "version")
            .expression_attribute_values(":expected", n(expected_version))
            .build()
            .map_err(build)?,
    );
    Ok(vec![workout_half.build(), stats_half.build()])
}

/// Why a cancelled transaction was cancelled. The workout half has no condition, so a
/// failed condition can only be the stats version moving: someone else saved in between.
/// `TransactionConflict` is DynamoDB saying another transaction is touching the same item
/// right now, which a re-read and retry also resolves. Anything else (throttling, size,
/// validation) is a backend failure and becomes a 500.
pub fn classify_cancellation(reasons: &[CancellationReason]) -> StoreError {
    let codes: Vec<&str> = reasons.iter().filter_map(|r| r.code()).collect();
    if codes
        .iter()
        .any(|c| matches!(*c, "ConditionalCheckFailed" | "TransactionConflict"))
    {
        StoreError::Conflict
    } else {
        StoreError::Backend(format!("transaction cancelled: {codes:?}"))
    }
}

// ---------------------------------------------------------------------------------------
// The store
// ---------------------------------------------------------------------------------------

pub struct DynamoStore {
    client: Client,
    table: String,
}

impl DynamoStore {
    #[must_use]
    pub fn new(client: Client, table: impl Into<String>) -> Self {
        Self {
            client,
            table: table.into(),
        }
    }

    /// Credentials and region come from the Lambda environment; the table from `TABLE_NAME`.
    ///
    /// # Errors
    /// If `TABLE_NAME` is unset, so a misconfigured deploy fails at start, not on first save.
    pub async fn from_env() -> Result<Self, StoreError> {
        let table = std::env::var("TABLE_NAME").map_err(|_| {
            StoreError::Backend(
                "TABLE_NAME is not set; the table name comes from the deploy".into(),
            )
        })?;
        let config = aws_config::load_from_env().await;
        Ok(Self::new(Client::new(&config), table))
    }

    /// Strongly consistent reads: the version check at commit would catch a stale read, but
    /// only by failing the save, and 3 users never come near the capacity this costs.
    async fn get_item(&self, user: &str, sk: String) -> Result<Option<Item>, StoreError> {
        let out = self
            .client
            .get_item()
            .table_name(&self.table)
            .set_key(Some(key(user, sk)))
            .consistent_read(true)
            .send()
            .await
            .map_err(backend)?;
        Ok(out.item)
    }

    /// Every item under `begins_with(sk, "WORKOUT#")`, newest first, following pages until
    /// `limit` items are collected (or the partition ends).
    async fn query_workouts(
        &self,
        user: &str,
        limit: Option<usize>,
        after: Option<Uuid>,
        projection: &[&str],
    ) -> Result<Vec<Item>, StoreError> {
        if limit == Some(0) {
            return Ok(Vec::new());
        }
        let names: HashMap<String, String> = projection
            .iter()
            .map(|a| (format!("#{a}"), (*a).to_owned()))
            .collect();
        let projection = projection
            .iter()
            .map(|a| format!("#{a}"))
            .collect::<Vec<_>>()
            .join(", ");
        let mut items = Vec::new();
        let mut start = after.map(|id| key(user, workout_sk(id)));
        loop {
            let mut q = self
                .client
                .query()
                .table_name(&self.table)
                .key_condition_expression("pk = :pk AND begins_with(sk, :prefix)")
                .expression_attribute_values(":pk", s(user_pk(user)))
                .expression_attribute_values(":prefix", s(WORKOUT_PREFIX))
                .projection_expression(&projection)
                .set_expression_attribute_names(Some(names.clone()))
                .scan_index_forward(false)
                .consistent_read(true)
                .set_exclusive_start_key(start.take());
            if let Some(limit) = limit {
                q = q.limit(i32::try_from(limit - items.len()).unwrap_or(i32::MAX));
            }
            let out = q.send().await.map_err(backend)?;
            items.extend(out.items.unwrap_or_default());
            start = out.last_evaluated_key;
            let full = limit.is_some_and(|l| items.len() >= l);
            if start.is_none() || full {
                return Ok(items);
            }
        }
    }
}

fn backend<E, R>(e: SdkError<E, R>) -> StoreError
where
    E: std::error::Error + Send + Sync + 'static,
    R: std::fmt::Debug,
{
    StoreError::Backend(DisplayErrorContext(e).to_string())
}

#[async_trait]
impl Store for DynamoStore {
    /// One `BatchGetItem` for the stats and the workout: one round trip (priority 3).
    async fn load(&self, user: &str, id: Uuid) -> Result<Loaded, StoreError> {
        let keys = KeysAndAttributes::builder()
            .keys(key(user, STATS_SK))
            .keys(key(user, workout_sk(id)))
            .consistent_read(true)
            .build()
            .map_err(|e| StoreError::Backend(e.to_string()))?;
        let out = self
            .client
            .batch_get_item()
            .request_items(&self.table, keys)
            .send()
            .await
            .map_err(backend)?;
        // Unprocessed keys mean DynamoDB throttled us. Treating them as "absent" would make
        // a stats-less user look new and overwrite their stats, so fail the request; the
        // client retries.
        if out.unprocessed_keys.is_some_and(|u| !u.is_empty()) {
            return Err(StoreError::Backend("BatchGetItem was throttled".into()));
        }
        let items = out
            .responses
            .and_then(|mut r| r.remove(&self.table))
            .unwrap_or_default();
        let sk_of = |item: &Item| match item.get("sk") {
            Some(AttributeValue::S(v)) => v.clone(),
            _ => String::new(),
        };
        let mut loaded = Loaded {
            stats: Stats::default(),
            version: 0,
            existing: None,
        };
        for item in &items {
            match sk_of(item).as_str() {
                STATS_SK => (loaded.stats, loaded.version) = item_to_stats(item)?,
                sk if sk == workout_sk(id) => loaded.existing = Some(item_to_workout(item)?),
                _ => {}
            }
        }
        Ok(loaded)
    }

    async fn get_stats(&self, user: &str) -> Result<(Stats, u64), StoreError> {
        match self.get_item(user, STATS_SK.into()).await? {
            Some(item) => item_to_stats(&item),
            None => Ok((Stats::default(), 0)),
        }
    }

    async fn get_workout(&self, user: &str, id: Uuid) -> Result<Option<StoredWorkout>, StoreError> {
        self.get_item(user, workout_sk(id))
            .await?
            .as_ref()
            .map(item_to_workout)
            .transpose()
    }

    async fn list_workouts(
        &self,
        user: &str,
        limit: usize,
        after: Option<Uuid>,
    ) -> Result<Vec<StoredWorkout>, StoreError> {
        // A projection does not reduce read capacity, but it does shrink the response.
        let items = self
            .query_workouts(user, Some(limit), after, &["workout", "summary"])
            .await?;
        items.iter().map(item_to_workout).collect()
    }

    /// The documented rebuild path (PLAN § Storage): the one request that reads everything.
    async fn all_workouts(&self, user: &str) -> Result<Vec<Workout>, StoreError> {
        let items = self.query_workouts(user, None, None, &["workout"]).await?;
        items
            .iter()
            .map(|item| from_json(text(item, "workout")?, "workout"))
            .collect()
    }

    async fn commit(
        &self,
        user: &str,
        change: Change<'_>,
        stats: &Stats,
        expected_version: u64,
    ) -> Result<(), StoreError> {
        let items = commit_items(&self.table, user, change, stats, expected_version)?;
        match self
            .client
            .transact_write_items()
            .set_transact_items(Some(items))
            .send()
            .await
        {
            Ok(_) => Ok(()),
            Err(SdkError::ServiceError(e)) => match e.err() {
                TransactWriteItemsError::TransactionCanceledException(c) => {
                    Err(classify_cancellation(c.cancellation_reasons()))
                }
                other => Err(StoreError::Backend(DisplayErrorContext(other).to_string())),
            },
            Err(e) => Err(backend(e)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tetsu_core::summarize;

    const USER: &str = "7b2c-user";
    const ID: &str = "0193d2c4-0000-7000-8000-000000000001";

    fn workout(id: &str, notes: &str, sets: &serde_json::Value) -> Workout {
        serde_json::from_value(json!({
            "id": id,
            "started_at": "2026-12-18T17:00:00Z",
            "ended_at": "2026-12-18T18:02:00Z",
            "notes": notes,
            "exercises": [{"exercise_id": "0007", "sets": sets},
                          {"exercise_id": "0123", "sets": [{"weight_lb": 0, "reps": 15}]}],
        }))
        .expect("fixture is a valid workout")
    }

    fn stored(w: Workout) -> StoredWorkout {
        let summary = summarize(&w, &Stats::default());
        StoredWorkout {
            workout: w,
            summary,
        }
    }

    fn text_of<'a>(item: &'a Item, name: &str) -> &'a str {
        text(item, name).expect("attribute is text")
    }

    #[test]
    fn a_workout_survives_a_round_trip_through_its_item() {
        let w = stored(workout(
            ID,
            "felt strong 💪 — 重い",
            &json!([{"weight_lb": 102.5, "reps": 10}, {"weight_lb": 102.3, "reps": 8}]),
        ));
        let item = workout_to_item(USER, &w).expect("marshals");
        assert_eq!(item_to_workout(&item).expect("unmarshals"), w);
    }

    #[test]
    fn the_item_layout_is_the_one_plan_documents() {
        let w = stored(workout(ID, "", &json!([{"weight_lb": 100, "reps": 10}])));
        let item = workout_to_item(USER, &w).expect("marshals");
        assert_eq!(text_of(&item, "pk"), "USER#7b2c-user");
        assert_eq!(text_of(&item, "sk"), format!("WORKOUT#{ID}"));
        assert_eq!(text_of(&item, "started_at"), "2026-12-18T17:00:00Z");
        // 100 × 10 + 0 × 15
        assert_eq!(
            item.get("volume_lb"),
            Some(&AttributeValue::N("1000".into()))
        );
        assert_eq!(item.get("set_count"), Some(&AttributeValue::N("2".into())));
        assert_eq!(
            item.get("exercise_ids"),
            Some(&AttributeValue::L(vec![s("0007"), s("0123")]))
        );
    }

    #[test]
    fn a_fractional_volume_is_written_without_float_noise() {
        // 102.3 × 3 is 306.9 in tenths arithmetic; the item must say 306.9, not 306.90000000000003.
        let w = stored(workout(ID, "", &json!([{"weight_lb": 102.3, "reps": 3}])));
        let item = workout_to_item(USER, &w).expect("marshals");
        assert_eq!(
            item.get("volume_lb"),
            Some(&AttributeValue::N("306.9".into()))
        );
    }

    #[test]
    fn two_users_never_share_a_partition() {
        let w = stored(workout(ID, "", &json!([{"weight_lb": 100, "reps": 10}])));
        let a = workout_to_item("alice", &w).expect("marshals");
        let b = workout_to_item("bob", &w).expect("marshals");
        assert_eq!(text_of(&a, "pk"), "USER#alice");
        assert_eq!(text_of(&b, "pk"), "USER#bob");
    }

    #[test]
    fn stats_survive_a_round_trip_with_their_version() {
        let w = workout(
            ID,
            "",
            &json!([{"weight_lb": 100, "reps": 10}, {"weight_lb": 105, "reps": 8}]),
        );
        let mut stats = Stats::default();
        stats.apply(&w);
        let item = stats_to_item(USER, &stats, 7).expect("marshals");
        assert_eq!(text_of(&item, "sk"), "STATS");
        assert_eq!(item_to_stats(&item).expect("unmarshals"), (stats, 7));
    }

    #[test]
    fn stats_with_an_empty_last_sets_survive_a_round_trip() {
        let w = workout(ID, "", &json!([{"weight_lb": 100, "reps": 10}]));
        let mut stats = Stats::default();
        stats.apply(&w);
        for e in stats.exercises.values_mut() {
            e.last_sets.clear();
        }
        let item = stats_to_item(USER, &stats, 1).expect("marshals");
        assert_eq!(item_to_stats(&item).expect("unmarshals").0, stats);
    }

    #[test]
    fn empty_stats_for_a_brand_new_account_round_trip() {
        let item = stats_to_item(USER, &Stats::default(), 1).expect("marshals");
        assert_eq!(
            item_to_stats(&item).expect("unmarshals"),
            (Stats::default(), 1)
        );
    }

    #[test]
    fn unreadable_items_are_backend_errors_not_empty_data() {
        let mut item = stats_to_item(USER, &Stats::default(), 1).expect("marshals");
        item.insert("stats".into(), s("{not json"));
        assert!(matches!(item_to_stats(&item), Err(StoreError::Backend(_))));
        item.insert(
            "stats".into(),
            s("{\"workouts\":0,\"best_workout_volume_lb\":null,\"exercises\":{}}"),
        );
        item.remove("version");
        assert!(matches!(item_to_stats(&item), Err(StoreError::Backend(_))));
        assert!(matches!(
            item_to_workout(&key(USER, "WORKOUT#x")),
            Err(StoreError::Backend(_))
        ));
    }

    fn put_of(item: &TransactWriteItem) -> &Put {
        item.put().expect("is a put")
    }

    #[test]
    fn a_save_is_one_transaction_with_a_conditional_stats_put() {
        let w = stored(workout(ID, "", &json!([{"weight_lb": 100, "reps": 10}])));
        let mut stats = Stats::default();
        stats.apply(&w.workout);
        let items = commit_items("tetsu", USER, Change::Put(&w), &stats, 4).expect("builds");
        assert_eq!(items.len(), 2, "workout and stats travel together");

        let workout_half = put_of(&items[0]);
        assert_eq!(workout_half.table_name(), "tetsu");
        assert_eq!(
            workout_half.condition_expression(),
            None,
            "re-saving a workout is always allowed"
        );
        assert_eq!(
            workout_half.item().get("sk"),
            Some(&s(format!("WORKOUT#{ID}")))
        );

        let stats_half = put_of(&items[1]);
        assert_eq!(stats_half.condition_expression(), Some(STATS_CONDITION));
        assert_eq!(
            STATS_CONDITION,
            "attribute_not_exists(#pk) OR #version = :expected"
        );
        let values = stats_half
            .expression_attribute_values()
            .expect("has values");
        assert_eq!(values.len(), 1);
        assert_eq!(
            values.get(":expected"),
            Some(&AttributeValue::N("4".into()))
        );
        let names = stats_half.expression_attribute_names().expect("has names");
        assert_eq!(names.get("#pk").map(String::as_str), Some("pk"));
        assert_eq!(names.get("#version").map(String::as_str), Some("version"));
        // The stored version moves up by one, so the next writer must have read this one.
        assert_eq!(
            stats_half.item().get("version"),
            Some(&AttributeValue::N("5".into()))
        );
        assert_eq!(stats_half.item().get("sk"), Some(&s("STATS")));
    }

    #[test]
    fn a_first_ever_save_expects_version_zero_and_writes_version_one() {
        let w = stored(workout(ID, "", &json!([{"weight_lb": 100, "reps": 10}])));
        let items =
            commit_items("tetsu", USER, Change::Put(&w), &Stats::default(), 0).expect("builds");
        let stats_half = put_of(&items[1]);
        assert_eq!(
            stats_half
                .expression_attribute_values()
                .and_then(|v| v.get(":expected")),
            Some(&AttributeValue::N("0".into()))
        );
        assert_eq!(
            stats_half.item().get("version"),
            Some(&AttributeValue::N("1".into()))
        );
    }

    #[test]
    fn a_delete_removes_the_workout_and_still_writes_the_stats() {
        let id = Uuid::parse_str(ID).expect("valid uuid");
        let items =
            commit_items("tetsu", USER, Change::Delete(id), &Stats::default(), 2).expect("builds");
        let delete = items[0].delete().expect("is a delete");
        assert_eq!(delete.key().get("pk"), Some(&s("USER#7b2c-user")));
        assert_eq!(delete.key().get("sk"), Some(&s(format!("WORKOUT#{ID}"))));
        assert_eq!(
            delete.condition_expression(),
            None,
            "deleting a missing workout is fine"
        );
        assert_eq!(
            put_of(&items[1]).condition_expression(),
            Some(STATS_CONDITION)
        );
    }

    fn reason(code: &str) -> CancellationReason {
        CancellationReason::builder().code(code).build()
    }

    #[test]
    fn a_failed_stats_condition_is_a_conflict() {
        let err = classify_cancellation(&[reason("None"), reason("ConditionalCheckFailed")]);
        assert!(matches!(err, StoreError::Conflict));
    }

    #[test]
    fn a_concurrent_transaction_on_the_same_item_is_also_a_conflict() {
        let err = classify_cancellation(&[reason("TransactionConflict"), reason("None")]);
        assert!(matches!(err, StoreError::Conflict));
    }

    #[test]
    fn throttling_and_other_cancellations_are_backend_errors_not_conflicts() {
        for code in [
            "ThrottlingError",
            "ProvisionedThroughputExceeded",
            "ItemCollectionSizeLimitExceeded",
            "ValidationError",
        ] {
            let err = classify_cancellation(&[reason("None"), reason(code)]);
            assert!(
                matches!(err, StoreError::Backend(_)),
                "{code} must not be retried as a conflict"
            );
        }
        assert!(matches!(classify_cancellation(&[]), StoreError::Backend(_)));
    }
}
