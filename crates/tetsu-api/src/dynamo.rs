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
use aws_sdk_dynamodb::operation::batch_get_item::BatchGetItemOutput;
use aws_sdk_dynamodb::operation::delete_item::DeleteItemError;
use aws_sdk_dynamodb::operation::delete_item::builders::DeleteItemInputBuilder;
use aws_sdk_dynamodb::operation::put_item::PutItemError;
use aws_sdk_dynamodb::operation::put_item::builders::PutItemInputBuilder;
use aws_sdk_dynamodb::operation::transact_write_items::TransactWriteItemsError;
use aws_sdk_dynamodb::types::{
    AttributeValue, CancellationReason, Delete, KeysAndAttributes, Put, TransactWriteItem,
};
use tetsu_core::{CustomExercise, ExerciseId, Routine, Stats, Workout};
use time::OffsetDateTime;
use uuid::Uuid;

use crate::store::{
    Change, Export, Loaded, Shared, Store, StoreError, StoredWorkout, lowest_id_since,
};

type Item = HashMap<String, AttributeValue>;

const WORKOUT_PREFIX: &str = "WORKOUT#";
const CUSTOM_EXERCISE_PREFIX: &str = "CUSTOMEX#";
const ROUTINE_PREFIX: &str = "ROUTINE#";
const STATS_SK: &str = "STATS";
const SHARE_SK: &str = "SHARE";

/// The stats half of every commit (PLAN § Storage, D23): a first save has no item yet; any
/// later one must find the version it read. This is what makes two devices saving at once
/// safe: the loser gets a conflict and re-reads.
///
/// `version` goes through an expression attribute name so no word here can collide with
/// DynamoDB's reserved-word list.
pub const STATS_CONDITION: &str = "attribute_not_exists(#pk) OR #version = :expected";

/// Turning a link on: nobody holds it, or the caller already does. `owner` is a reserved word
/// in DynamoDB, so it must go through an attribute name.
pub const PUT_SHARE_CONDITION: &str = "attribute_not_exists(#pk) OR #owner = :caller";

/// Turning a link off: only the caller's own.
pub const DELETE_SHARE_CONDITION: &str = "#owner = :caller";

pub fn user_pk(user: &str) -> String {
    format!("USER#{user}")
}

pub fn workout_sk(id: Uuid) -> String {
    format!("{WORKOUT_PREFIX}{id}")
}

pub fn custom_exercise_sk(id: &ExerciseId) -> String {
    format!("{CUSTOM_EXERCISE_PREFIX}{id}")
}

pub fn routine_sk(id: Uuid) -> String {
    format!("{ROUTINE_PREFIX}{id}")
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

/// Share items live outside any user's partition, because a visitor knows only the workout id.
fn share_key(id: Uuid) -> Item {
    Item::from([
        ("pk".to_owned(), s(format!("SHARE#{id}"))),
        ("sk".to_owned(), s(SHARE_SK)),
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
        workout: item_to_bare_workout(item)?,
        summary: from_json(text(item, "summary")?, "summary")?,
    })
}

/// For an item read without its summary.
fn item_to_bare_workout(item: &Item) -> Result<Workout, StoreError> {
    from_json(text(item, "workout")?, "workout")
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

/// Only a pointer to the workout, so an edit never has to touch it (D38).
pub fn share_to_item(owner: &str, id: Uuid) -> Item {
    let mut item = share_key(id);
    item.insert("owner".into(), s(owner));
    item
}

/// # Errors
/// If the item has no owner.
pub fn item_to_share_owner(item: &Item) -> Result<&str, StoreError> {
    text(item, "owner")
}

/// # Errors
/// If the exercise cannot be serialised, which would be a bug.
pub fn custom_exercise_to_item(user: &str, e: &CustomExercise) -> Result<Item, StoreError> {
    let mut item = key(user, custom_exercise_sk(&e.id));
    item.insert("exercise".into(), s(json(e)?));
    Ok(item)
}

/// # Errors
/// If the stored attribute is missing or not valid JSON for its type.
pub fn item_to_custom_exercise(item: &Item) -> Result<CustomExercise, StoreError> {
    from_json(text(item, "exercise")?, "exercise")
}

/// # Errors
/// If the routine cannot be serialised, which would be a bug.
pub fn routine_to_item(user: &str, r: &Routine) -> Result<Item, StoreError> {
    let mut item = key(user, routine_sk(r.id));
    item.insert("routine".into(), s(json(r)?));
    Ok(item)
}

/// # Errors
/// If the stored attribute is missing or not valid JSON for its type.
pub fn item_to_routine(item: &Item) -> Result<Routine, StoreError> {
    from_json(text(item, "routine")?, "routine")
}

/// Sorts a person's items into what an export holds, by the start of each `sk`. A prefix this code
/// doesn't know is skipped, as the stats are: they are worked out from the workouts, and an item
/// kind added later must not break the export until it is taught about it.
///
/// # Errors
/// If any item it does know is unreadable. A file with a workout quietly missing is worse than none.
pub fn export_from_items(items: &[Item]) -> Result<Export, StoreError> {
    let mut export = Export::default();
    for item in items {
        let sk = text(item, "sk")?;
        if sk.starts_with(WORKOUT_PREFIX) {
            export.workouts.push(item_to_bare_workout(item)?);
        } else if sk.starts_with(CUSTOM_EXERCISE_PREFIX) {
            export.custom_exercises.push(item_to_custom_exercise(item)?);
        } else if sk.starts_with(ROUTINE_PREFIX) {
            export.routines.push(item_to_routine(item)?);
        }
    }
    Ok(export)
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

pub fn put_share_request(table: &str, user: &str, id: Uuid) -> PutItemInputBuilder {
    PutItemInputBuilder::default()
        .table_name(table)
        .set_item(Some(share_to_item(user, id)))
        .condition_expression(PUT_SHARE_CONDITION)
        .expression_attribute_names("#pk", "pk")
        .expression_attribute_names("#owner", "owner")
        .expression_attribute_values(":caller", s(user))
}

pub fn delete_share_request(table: &str, user: &str, id: Uuid) -> DeleteItemInputBuilder {
    DeleteItemInputBuilder::default()
        .table_name(table)
        .set_key(Some(share_key(id)))
        .condition_expression(DELETE_SHARE_CONDITION)
        .expression_attribute_names("#owner", "owner")
        .expression_attribute_values(":caller", s(user))
}

/// Only a failed condition means another account holds the link. Throttling and everything else
/// is a backend failure, or a busy table would read as "already shared by someone else".
pub fn put_share_outcome<T, R: std::fmt::Debug>(
    result: Result<T, SdkError<PutItemError, R>>,
) -> Result<(), StoreError> {
    match result {
        Ok(_) => Ok(()),
        Err(SdkError::ServiceError(e)) if e.err().is_conditional_check_failed_exception() => {
            Err(StoreError::Conflict)
        }
        Err(e) => Err(backend(e)),
    }
}

/// A failed condition means the caller has no link here, so there is nothing to turn off. Any
/// other failure must surface: the person would believe the link is off while it still works.
pub fn delete_share_outcome<T, R: std::fmt::Debug>(
    result: Result<T, SdkError<DeleteItemError, R>>,
) -> Result<(), StoreError> {
    match result {
        Ok(_) => Ok(()),
        Err(SdkError::ServiceError(e)) if e.err().is_conditional_check_failed_exception() => Ok(()),
        Err(e) => Err(backend(e)),
    }
}

/// What a `BatchGetItem` on `table` found.
///
/// Unprocessed keys mean DynamoDB throttled us. Treating them as "absent" would make a user
/// with stats look new and overwrite them, or call a shared workout private, so the request
/// fails and the client retries.
///
/// # Errors
/// If any key went unread.
pub fn batch_items(out: BatchGetItemOutput, table: &str) -> Result<Vec<Item>, StoreError> {
    if out.unprocessed_keys.is_some_and(|u| !u.is_empty()) {
        return Err(StoreError::Backend("BatchGetItem was throttled".into()));
    }
    Ok(out
        .responses
        .and_then(|mut r| r.remove(table))
        .unwrap_or_default())
}

/// The caller's workout and whether they share it, out of what one `BatchGetItem` returned. A
/// link another account holds for the same id is not the caller's, so it doesn't count.
///
/// # Errors
/// If a stored item is unreadable.
pub fn workout_with_share(
    items: &[Item],
    user: &str,
) -> Result<Option<(StoredWorkout, bool)>, StoreError> {
    let mut workout = None;
    let mut shared = false;
    for item in items {
        if text(item, "sk")? == SHARE_SK {
            shared = item_to_share_owner(item)? == user;
        } else {
            workout = Some(item_to_workout(item)?);
        }
    }
    Ok(workout.map(|w| (w, shared)))
}

/// What else to read for a visitor: the owner's exercises that this workout uses. Empty for most
/// workouts, and then nothing more is read.
pub fn shared_exercise_keys(owner: &str, stored: &StoredWorkout) -> Vec<Item> {
    stored
        .custom_exercise_ids()
        .map(|id| key(owner, custom_exercise_sk(id)))
        .collect()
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

    /// A user's own reads are strongly consistent: the version check at commit would catch a
    /// stale read, but only by failing the save, and 3 users never come near the capacity this
    /// costs. A visitor's are not, which halves what a stranger's request costs (D38).
    async fn get_item(&self, key: Item, consistent: bool) -> Result<Option<Item>, StoreError> {
        let out = self
            .client
            .get_item()
            .table_name(&self.table)
            .set_key(Some(key))
            .consistent_read(consistent)
            .send()
            .await
            .map_err(backend)?;
        Ok(out.item)
    }

    /// Creates or replaces, whatever is there: for items only their owner writes.
    async fn put_item(&self, item: Item) -> Result<(), StoreError> {
        self.client
            .put_item()
            .table_name(&self.table)
            .set_item(Some(item))
            .send()
            .await
            .map_err(backend)?;
        Ok(())
    }

    /// Deleting a missing item is a success.
    async fn delete_item(&self, key: Item) -> Result<(), StoreError> {
        self.client
            .delete_item()
            .table_name(&self.table)
            .set_key(Some(key))
            .send()
            .await
            .map_err(backend)?;
        Ok(())
    }

    /// Several items in one round trip (priority 3), in no particular order.
    /// `consistent` is as for `get_item`. DynamoDB takes up to 100 keys; a workout has at most 30
    /// exercises.
    async fn batch_get(&self, keys: Vec<Item>, consistent: bool) -> Result<Vec<Item>, StoreError> {
        let keys = KeysAndAttributes::builder()
            .set_keys(Some(keys))
            .consistent_read(consistent)
            .build()
            .map_err(|e| StoreError::Backend(e.to_string()))?;
        let out = self
            .client
            .batch_get_item()
            .request_items(&self.table, keys)
            .send()
            .await
            .map_err(backend)?;
        batch_items(out, &self.table)
    }

    /// Every item under `begins_with(sk, prefix)`, or all the person's items with no prefix. They
    /// come last first (for workouts, newest first), following pages until `limit` items are
    /// collected (or there are no more).
    async fn query(
        &self,
        user: &str,
        prefix: Option<&str>,
        limit: Option<usize>,
        after_sk: Option<String>,
        projection: &[&str],
    ) -> Result<Vec<Item>, StoreError> {
        if limit == Some(0) {
            return Ok(Vec::new());
        }
        let mut values = Item::from([(":pk".to_owned(), s(user_pk(user)))]);
        let mut condition = "pk = :pk";
        if let Some(prefix) = prefix {
            values.insert(":prefix".to_owned(), s(prefix));
            condition = "pk = :pk AND begins_with(sk, :prefix)";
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
        let mut start = after_sk.map(|sk| key(user, sk));
        loop {
            let mut q = self
                .client
                .query()
                .table_name(&self.table)
                .key_condition_expression(condition)
                .set_expression_attribute_values(Some(values.clone()))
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
        let items = self
            .batch_get(vec![key(user, STATS_SK), key(user, workout_sk(id))], true)
            .await?;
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
        match self.get_item(key(user, STATS_SK), true).await? {
            Some(item) => item_to_stats(&item),
            None => Ok((Stats::default(), 0)),
        }
    }

    async fn get_workout(&self, user: &str, id: Uuid) -> Result<Option<StoredWorkout>, StoreError> {
        self.get_item(key(user, workout_sk(id)), true)
            .await?
            .as_ref()
            .map(item_to_workout)
            .transpose()
    }

    async fn get_workout_with_share(
        &self,
        user: &str,
        id: Uuid,
    ) -> Result<Option<(StoredWorkout, bool)>, StoreError> {
        let items = self
            .batch_get(vec![key(user, workout_sk(id)), share_key(id)], true)
            .await?;
        workout_with_share(&items, user)
    }

    async fn put_share(&self, user: &str, id: Uuid) -> Result<(), StoreError> {
        put_share_outcome(
            put_share_request(&self.table, user, id)
                .send_with(&self.client)
                .await,
        )
    }

    async fn delete_share(&self, user: &str, id: Uuid) -> Result<(), StoreError> {
        delete_share_outcome(
            delete_share_request(&self.table, user, id)
                .send_with(&self.client)
                .await,
        )
    }

    /// Two single-item reads, the documented exception to one query per request (D38), and a
    /// third read only for a workout with custom exercises in it.
    async fn get_shared(&self, id: Uuid) -> Result<Option<Shared>, StoreError> {
        let Some(share) = self.get_item(share_key(id), false).await? else {
            return Ok(None);
        };
        let owner = item_to_share_owner(&share)?;
        let Some(item) = self.get_item(key(owner, workout_sk(id)), false).await? else {
            return Ok(None);
        };
        let stored = item_to_workout(&item)?;
        let keys = shared_exercise_keys(owner, &stored);
        let exercises = if keys.is_empty() {
            Vec::new()
        } else {
            self.batch_get(keys, false).await?
        };
        Ok(Some(Shared {
            custom_exercises: exercises
                .iter()
                .map(item_to_custom_exercise)
                .collect::<Result<_, _>>()?,
            stored,
        }))
    }

    async fn list_custom_exercises(&self, user: &str) -> Result<Vec<CustomExercise>, StoreError> {
        let items = self
            .query(
                user,
                Some(CUSTOM_EXERCISE_PREFIX),
                None,
                None,
                &["exercise"],
            )
            .await?;
        items.iter().map(item_to_custom_exercise).collect()
    }

    async fn put_custom_exercise(
        &self,
        user: &str,
        exercise: &CustomExercise,
    ) -> Result<(), StoreError> {
        self.put_item(custom_exercise_to_item(user, exercise)?)
            .await
    }

    async fn delete_custom_exercise(&self, user: &str, id: &ExerciseId) -> Result<(), StoreError> {
        self.delete_item(key(user, custom_exercise_sk(id))).await
    }

    async fn list_routines(&self, user: &str) -> Result<Vec<Routine>, StoreError> {
        let items = self
            .query(user, Some(ROUTINE_PREFIX), None, None, &["routine"])
            .await?;
        items.iter().map(item_to_routine).collect()
    }

    async fn put_routine(&self, user: &str, routine: &Routine) -> Result<(), StoreError> {
        self.put_item(routine_to_item(user, routine)?).await
    }

    async fn delete_routine(&self, user: &str, id: Uuid) -> Result<(), StoreError> {
        self.delete_item(key(user, routine_sk(id))).await
    }

    async fn list_workouts(
        &self,
        user: &str,
        limit: usize,
        after: Option<Uuid>,
    ) -> Result<Vec<StoredWorkout>, StoreError> {
        // A projection does not reduce read capacity, but it does shrink the response.
        let items = self
            .query(
                user,
                Some(WORKOUT_PREFIX),
                Some(limit),
                after.map(workout_sk),
                &["workout", "summary"],
            )
            .await?;
        items.iter().map(item_to_workout).collect()
    }

    /// The documented rebuild path (PLAN § Storage): the one request that reads everything.
    async fn all_workouts(&self, user: &str) -> Result<Vec<Workout>, StoreError> {
        let items = self
            .query(user, Some(WORKOUT_PREFIX), None, None, &["workout"])
            .await?;
        items.iter().map(item_to_bare_workout).collect()
    }

    /// One query over the whole partition, following every page: a page is at most 1 MB, which can
    /// be less than a year of workouts. The projection leaves the
    /// summaries and stats behind. The read is consistent because the phone stops keeping a
    /// workout once it is saved, so one saved a moment ago must be here.
    async fn export(&self, user: &str) -> Result<Export, StoreError> {
        let kinds = ["sk", "workout", "exercise", "routine"];
        export_from_items(&self.query(user, None, None, None, &kinds).await?)
    }

    /// One query, following every page: DynamoDB stops at 1 MB, and missing the rest would draw a
    /// chart that is quietly wrong. It is eventually consistent, for half the read capacity: a
    /// save that was only just accepted may be missing for a moment (PLAN § Storage).
    async fn workouts_since(
        &self,
        user: &str,
        since: OffsetDateTime,
    ) -> Result<Vec<Workout>, StoreError> {
        let items: Vec<Item> = self
            .client
            .query()
            .table_name(&self.table)
            .key_condition_expression("pk = :pk AND sk BETWEEN :from AND :to")
            .expression_attribute_values(":pk", s(user_pk(user)))
            .expression_attribute_values(":from", s(workout_sk(lowest_id_since(since))))
            .expression_attribute_values(":to", s(workout_sk(Uuid::max())))
            .projection_expression("#workout")
            .expression_attribute_names("#workout", "workout")
            .into_paginator()
            .items()
            .send()
            .collect::<Result<_, _>>()
            .await
            .map_err(backend)?;
        items.iter().map(item_to_bare_workout).collect()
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

    // ---------- sharing ----------

    use aws_sdk_dynamodb::operation::get_item::GetItemError;
    use aws_sdk_dynamodb::types::error::{
        ConditionalCheckFailedException, ProvisionedThroughputExceededException,
        RequestLimitExceeded,
    };

    fn uuid() -> Uuid {
        Uuid::parse_str(ID).expect("valid uuid")
    }

    #[test]
    fn a_share_item_round_trips_and_holds_nothing_but_its_owner() {
        let item = share_to_item(USER, uuid());
        assert_eq!(text_of(&item, "pk"), format!("SHARE#{ID}"));
        assert_eq!(text_of(&item, "sk"), "SHARE");
        assert_eq!(item_to_share_owner(&item).expect("has an owner"), USER);
        assert_eq!(item.len(), 3, "a copy of the workout here would go stale");
        assert!(matches!(
            item_to_share_owner(&share_key(uuid())),
            Err(StoreError::Backend(_))
        ));
    }

    #[test]
    fn a_link_is_only_put_when_nobody_or_the_caller_holds_it() {
        let put = put_share_request("tetsu", USER, uuid())
            .build()
            .expect("builds");
        assert_eq!(put.table_name(), Some("tetsu"));
        assert_eq!(put.item(), Some(&share_to_item(USER, uuid())));
        assert_eq!(
            put.condition_expression(),
            Some("attribute_not_exists(#pk) OR #owner = :caller")
        );
        let names = put.expression_attribute_names().expect("has names");
        assert_eq!(names.len(), 2);
        assert_eq!(names.get("#pk").map(String::as_str), Some("pk"));
        assert_eq!(names.get("#owner").map(String::as_str), Some("owner"));
        let values = put.expression_attribute_values().expect("has values");
        assert_eq!(values, &Item::from([(":caller".to_owned(), s(USER))]));
    }

    #[test]
    fn a_link_is_only_deleted_when_the_caller_holds_it() {
        let delete = delete_share_request("tetsu", USER, uuid())
            .build()
            .expect("builds");
        assert_eq!(delete.table_name(), Some("tetsu"));
        assert_eq!(delete.key(), Some(&share_key(uuid())));
        assert_eq!(delete.condition_expression(), Some("#owner = :caller"));
        let names = delete.expression_attribute_names().expect("has names");
        assert_eq!(
            names,
            &HashMap::from([("#owner".to_owned(), "owner".to_owned())])
        );
        let values = delete.expression_attribute_values().expect("has values");
        assert_eq!(values, &Item::from([(":caller".to_owned(), s(USER))]));
    }

    fn refused<E>(e: E) -> Result<(), SdkError<E, ()>> {
        Err(SdkError::service_error(e, ()))
    }

    #[test]
    fn a_link_held_by_another_account_is_a_conflict_to_put_and_nothing_to_delete() {
        let failed = || ConditionalCheckFailedException::builder().build();
        assert!(matches!(
            put_share_outcome(refused(PutItemError::ConditionalCheckFailedException(
                failed()
            ))),
            Err(StoreError::Conflict)
        ));
        assert!(
            delete_share_outcome(refused(DeleteItemError::ConditionalCheckFailedException(
                failed()
            )))
            .is_ok()
        );
        assert!(put_share_outcome::<_, ()>(Ok(())).is_ok());
        assert!(delete_share_outcome::<_, ()>(Ok(())).is_ok());
    }

    #[test]
    fn throttling_is_a_backend_error_on_every_sharing_path() {
        let slow = || ProvisionedThroughputExceededException::builder().build();
        let limit = || RequestLimitExceeded::builder().build();
        for result in [
            put_share_outcome(refused(
                PutItemError::ProvisionedThroughputExceededException(slow()),
            )),
            put_share_outcome(refused(PutItemError::RequestLimitExceeded(limit()))),
            put_share_outcome::<(), ()>(Err(SdkError::timeout_error("slow"))),
            delete_share_outcome(refused(
                DeleteItemError::ProvisionedThroughputExceededException(slow()),
            )),
            delete_share_outcome(refused(DeleteItemError::RequestLimitExceeded(limit()))),
            delete_share_outcome::<(), ()>(Err(SdkError::timeout_error("slow"))),
            // The public read's two GetItems.
            Err(backend(SdkError::service_error(
                GetItemError::ProvisionedThroughputExceededException(slow()),
                (),
            ))),
        ] {
            assert!(matches!(result, Err(StoreError::Backend(_))), "{result:?}");
        }

        // BatchGetItem reports throttling as a success with keys left over.
        let left = KeysAndAttributes::builder()
            .keys(share_key(uuid()))
            .build()
            .expect("builds");
        let out = BatchGetItemOutput::builder()
            .responses("tetsu", vec![])
            .unprocessed_keys("tetsu", left)
            .build();
        assert!(matches!(
            batch_items(out, "tetsu"),
            Err(StoreError::Backend(_))
        ));
    }

    #[test]
    fn a_workout_is_shared_only_if_the_caller_owns_the_link() {
        let w = stored(workout(ID, "", &json!([{"weight_lb": 100, "reps": 10}])));
        let item = workout_to_item(USER, &w).expect("marshals");
        let read = |items: &[Item]| workout_with_share(items, USER).expect("readable");

        assert_eq!(
            read(std::slice::from_ref(&item)),
            Some((w.clone(), false)),
            "no link"
        );
        // BatchGetItem returns items in any order.
        let mine = share_to_item(USER, uuid());
        assert_eq!(read(&[mine.clone(), item.clone()]), Some((w.clone(), true)));
        assert_eq!(read(&[item.clone(), mine.clone()]), Some((w.clone(), true)));
        let theirs = share_to_item("someone-else", uuid());
        assert_eq!(read(&[item, theirs]), Some((w, false)));
        assert_eq!(read(&[mine]), None, "a link left behind by a delete");
        assert_eq!(read(&[]), None);
    }

    // ---------- custom exercises ----------

    const CUSTOM: &str = "c_0193d2c4-7a10-7000-8000-000000000001";

    fn belt_squat() -> CustomExercise {
        serde_json::from_value(json!({
            "id": CUSTOM,
            "name": "ベルトスクワット \"Titan\"",
            "equipment": "cable",
            "primary": ["quads"],
            "secondary": ["glutes", "upper_back"],
        }))
        .expect("fixture is a valid exercise")
    }

    #[test]
    fn a_custom_exercise_survives_a_round_trip_through_its_item() {
        let item = custom_exercise_to_item(USER, &belt_squat()).expect("marshals");
        assert_eq!(text_of(&item, "pk"), "USER#7b2c-user");
        assert_eq!(text_of(&item, "sk"), format!("CUSTOMEX#{CUSTOM}"));
        assert_eq!(item.len(), 3);
        assert_eq!(
            item_to_custom_exercise(&item).expect("unmarshals"),
            belt_squat()
        );
        assert!(matches!(
            item_to_custom_exercise(&key(USER, "CUSTOMEX#x")),
            Err(StoreError::Backend(_))
        ));
    }

    #[test]
    fn a_routine_survives_a_round_trip_through_its_item_in_the_same_order() {
        let routine: Routine = serde_json::from_value(json!({
            "id": ID,
            "name": "胸の日 \"Push\"",
            "exercise_ids": ["0123", CUSTOM, "0007"],
        }))
        .expect("fixture is a valid routine");
        let item = routine_to_item(USER, &routine).expect("marshals");
        assert_eq!(text_of(&item, "pk"), "USER#7b2c-user");
        assert_eq!(text_of(&item, "sk"), format!("ROUTINE#{ID}"));
        assert_eq!(item.len(), 3);
        assert_eq!(item_to_routine(&item).expect("unmarshals"), routine);
        assert!(matches!(
            item_to_routine(&key(USER, "ROUTINE#x")),
            Err(StoreError::Backend(_))
        ));
    }

    #[test]
    fn a_visitor_costs_a_third_read_only_for_a_workout_with_custom_exercises() {
        let mut w = workout(ID, "", &json!([{"weight_lb": 100, "reps": 10}]));
        assert!(shared_exercise_keys(USER, &stored(w.clone())).is_empty());

        w.exercises[1].exercise_id = belt_squat().id;
        assert_eq!(
            shared_exercise_keys(USER, &stored(w)),
            [key(USER, format!("CUSTOMEX#{CUSTOM}"))],
            "the owner's partition, and only the exercise it uses"
        );
    }

    // ---------- whole requests ----------

    /// A store that talks to a stand-in for DynamoDB on this machine, which gives `replies` in
    /// turn, and the requests it has been sent.
    async fn answering(
        replies: Vec<(u16, serde_json::Value)>,
    ) -> (
        DynamoStore,
        std::sync::Arc<std::sync::Mutex<Vec<serde_json::Value>>>,
    ) {
        use aws_sdk_dynamodb::config::{BehaviorVersion, Credentials, Region, retry::RetryConfig};
        use std::sync::{Arc, Mutex};

        let replies = Arc::new(Mutex::new(replies.into_iter()));
        let asked = Arc::new(Mutex::new(Vec::new()));
        let log = asked.clone();
        let app = axum::Router::new().fallback(move |body: String| {
            log.lock()
                .expect("not poisoned")
                .push(serde_json::from_str(&body).expect("a JSON request"));
            let (status, reply) = replies
                .lock()
                .expect("not poisoned")
                .next()
                .unwrap_or((400, json!({"message": "one request too many"})));
            let status = axum::http::StatusCode::from_u16(status).expect("a status");
            async move { (status, reply.to_string()) }
        });
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("binds");
        let address = listener.local_addr().expect("has an address");
        tokio::spawn(async move { axum::serve(listener, app).await });
        let config = aws_sdk_dynamodb::Config::builder()
            .behavior_version(BehaviorVersion::latest())
            .region(Region::new("us-east-1"))
            .credentials_provider(Credentials::new("test", "test", None, None, "test"))
            .endpoint_url(format!("http://{address}"))
            .retry_config(RetryConfig::disabled())
            .build();
        (DynamoStore::new(Client::from_conf(config), "tetsu"), asked)
    }

    // ---------- export ----------

    fn routine() -> Routine {
        serde_json::from_value(json!({"id": ID, "name": "Push day", "exercise_ids": ["0007"]}))
            .expect("fixture is a valid routine")
    }

    /// What a partition can hold, projected as the export reads it: no summaries, and the stats
    /// down to their key.
    fn partition() -> Vec<Item> {
        let w = stored(workout(
            ID,
            "felt, \"strong\"\n重い",
            &json!([{"weight_lb": 102.5, "reps": 10}]),
        ));
        let mut workout = workout_to_item(USER, &w).expect("marshals");
        workout.remove("summary");
        vec![
            workout,
            key(USER, STATS_SK),
            routine_to_item(USER, &routine()).expect("marshals"),
            custom_exercise_to_item(USER, &belt_squat()).expect("marshals"),
        ]
    }

    #[test]
    fn an_export_sorts_every_kind_of_item_and_skips_the_stats_and_kinds_it_does_not_know() {
        let mut items = partition();
        items.push(key(USER, "BODYWEIGHT#2027-01-01"));
        let export = export_from_items(&items).expect("readable");
        assert_eq!(
            export.workouts,
            [item_to_bare_workout(&items[0]).expect("readable")]
        );
        assert_eq!(export.workouts[0].notes, "felt, \"strong\"\n重い");
        assert_eq!(export.custom_exercises, [belt_squat()]);
        assert_eq!(export.routines, [routine()]);
        assert_eq!(export_from_items(&[]).expect("readable"), Export::default());
    }

    #[test]
    fn one_unreadable_item_fails_the_whole_export() {
        for (sk, attribute) in [
            (workout_sk(uuid()), "workout"),
            (custom_exercise_sk(&belt_squat().id), "exercise"),
            (routine_sk(uuid()), "routine"),
        ] {
            let mut items = partition();
            let mut bad = key(USER, sk);
            items.push(bad.clone());
            assert!(
                matches!(export_from_items(&items), Err(StoreError::Backend(_))),
                "{attribute} is missing"
            );
            bad.insert(attribute.into(), s("{not json"));
            items.pop();
            items.insert(0, bad);
            assert!(
                matches!(export_from_items(&items), Err(StoreError::Backend(_))),
                "{attribute} is corrupt"
            );
        }
        let mut no_sk = partition();
        no_sk[0].remove("sk");
        assert!(export_from_items(&no_sk).is_err());
    }

    /// Items as DynamoDB sends them. Only the attributes an export asks for, which are all text.
    fn on_the_wire(items: &[Item]) -> serde_json::Value {
        let of = |item: &Item| -> serde_json::Value {
            ["pk", "sk", "workout", "exercise", "routine"]
                .iter()
                .filter_map(|name| Some(((*name).to_owned(), json!({"S": text(item, name).ok()?}))))
                .collect::<serde_json::Map<_, _>>()
                .into()
        };
        items.iter().map(of).collect()
    }

    /// Runs one export against a stand-in for DynamoDB on this machine that gives `replies` in
    /// turn. Returns what came of it and the requests that were made.
    async fn export_against(
        replies: Vec<(u16, serde_json::Value)>,
    ) -> (Result<Export, StoreError>, Vec<serde_json::Value>) {
        let (store, asked) = answering(replies).await;
        let result = store.export(USER).await;
        let asked = asked.lock().expect("not poisoned").clone();
        (result, asked)
    }

    #[tokio::test]
    async fn an_export_reads_every_page_of_the_callers_partition_and_only_that() {
        let all = partition();
        let last = json!({"pk": {"S": "USER#7b2c-user"}, "sk": {"S": "STATS"}});
        let (export, asked) = export_against(vec![
            (
                200,
                json!({"Items": on_the_wire(&all[..2]), "LastEvaluatedKey": last}),
            ),
            // A page can be empty and still not be the last.
            (200, json!({"Items": [], "LastEvaluatedKey": last})),
            (200, json!({"Items": on_the_wire(&all[2..])})),
        ])
        .await;
        assert_eq!(
            export.expect("reads"),
            export_from_items(&all).expect("readable")
        );

        assert_eq!(asked.len(), 3);
        assert_eq!(asked[0].get("ExclusiveStartKey"), None);
        assert_eq!(asked[1]["ExclusiveStartKey"], last);
        assert_eq!(asked[2]["ExclusiveStartKey"], last);
        for request in &asked {
            assert_eq!(request["TableName"], "tetsu");
            assert_eq!(request["KeyConditionExpression"], "pk = :pk");
            assert_eq!(
                request["ExpressionAttributeValues"],
                json!({":pk": {"S": "USER#7b2c-user"}})
            );
            assert_eq!(request["ConsistentRead"], true);
            assert_eq!(
                request["ProjectionExpression"],
                "#sk, #workout, #exercise, #routine"
            );
            assert_eq!(
                request["ExpressionAttributeNames"],
                json!({"#sk": "sk", "#workout": "workout", "#exercise": "exercise", "#routine": "routine"})
            );
        }
    }

    #[tokio::test]
    async fn a_page_that_fails_part_way_fails_the_whole_export() {
        let last = json!({"pk": {"S": "USER#7b2c-user"}, "sk": {"S": "STATS"}});
        let (export, asked) = export_against(vec![
            (
                200,
                json!({"Items": on_the_wire(&partition()), "LastEvaluatedKey": last}),
            ),
            (
                400,
                json!({"__type": "com.amazonaws.dynamodb.v20120810#ProvisionedThroughputExceededException",
                       "message": "slow down"}),
            ),
        ])
        .await;
        assert!(matches!(export, Err(StoreError::Backend(_))), "{export:?}");
        assert_eq!(asked.len(), 2);
    }

    // ---------- progress ----------

    fn midnight() -> OffsetDateTime {
        // The day before starts at 0x01941a032000 ms.
        OffsetDateTime::from_unix_timestamp(1_735_689_600).expect("2025-01-01T00:00:00Z")
    }

    #[tokio::test]
    async fn progress_reads_every_page_of_one_bounded_query() {
        let ids = [ID, "0193d2c4-0000-7000-8000-000000000002"];
        let workouts = ids.map(|id| workout(id, "", &json!([{"weight_lb": 100, "reps": 10}])));
        let page = |w: &Workout| json!([{"workout": {"S": json(w).expect("serialises")}}]);
        let key = json!({"pk": {"S": "USER#7b2c-user"}, "sk": {"S": format!("WORKOUT#{ID}")}});
        let (store, asked) = answering(vec![
            (
                200,
                json!({"Items": page(&workouts[0]), "LastEvaluatedKey": key}),
            ),
            (200, json!({"Items": page(&workouts[1])})),
        ])
        .await;
        let found = store.workouts_since(USER, midnight()).await;
        assert_eq!(found.expect("reads"), workouts);

        let asked = asked.lock().expect("not poisoned").clone();
        assert_eq!(asked.len(), 2);
        assert_eq!(asked[1]["ExclusiveStartKey"], key);
        for request in &asked {
            assert_eq!(
                request["KeyConditionExpression"],
                "pk = :pk AND sk BETWEEN :from AND :to"
            );
            assert_eq!(
                request["ExpressionAttributeValues"],
                json!({
                    ":pk": {"S": "USER#7b2c-user"},
                    ":from": {"S": "WORKOUT#01941a03-2000-0000-0000-000000000000"},
                    ":to": {"S": "WORKOUT#ffffffff-ffff-ffff-ffff-ffffffffffff"},
                })
            );
            assert_ne!(request["ConsistentRead"], true, "half the read capacity");
            assert_eq!(request["ProjectionExpression"], "#workout");
        }
    }

    #[tokio::test]
    async fn a_page_that_fails_or_cannot_be_read_is_an_error_not_a_shorter_chart() {
        let good = json(&workout(ID, "", &json!([{"weight_lb": 100, "reps": 10}])));
        let good = json!({"workout": {"S": good.expect("serialises")}});
        let key = json!({"pk": {"S": "USER#7b2c-user"}, "sk": {"S": format!("WORKOUT#{ID}")}});
        for replies in [
            vec![(200, json!({"Items": [good], "LastEvaluatedKey": key}))], // and then a 400
            vec![(
                200,
                json!({"Items": [good, {"workout": {"S": "{not json"}}]}),
            )],
            vec![(200, json!({"Items": [good, {}]}))],
        ] {
            let (store, _) = answering(replies).await;
            let found = store.workouts_since(USER, midnight()).await;
            assert!(matches!(found, Err(StoreError::Backend(_))), "{found:?}");
        }
    }
}
