//! What the tests of a reused idempotency key share: the refusal's words,
//! one change to each property of a request, and two requests held at the
//! insert, where only the key's unique index can tell them apart.

use std::collections::BTreeSet;
use std::future::Future;

use serde_json::Value;
use sqlx::PgPool;

use super::client::Reply;
use super::sales::until_waiting;

/// The problem's `detail`.
pub fn detail(reply: &Reply) -> String {
    let body: Value = serde_json::from_str(&reply.body).unwrap();
    text(&body, "/detail")
}

/// What a key used by another request says when the caller can't see what it
/// made.
pub fn taken_unseen(body: &Value) -> String {
    let key = text(body, "/idempotency_key");
    format!("idempotency key {key} was already used by another request")
}

/// What it says when they can: `made` is "sale", "entry", "transfer", …
pub fn taken(body: &Value, made: &str, id: &str) -> String {
    format!("{}, which made {made} {id}", taken_unseen(body))
}

/// `body` with the JSON pointer `at` set to `value`.
pub fn changed(body: &Value, at: &str, value: Value) -> Value {
    let mut other = body.clone();
    let (parent, field) = at.rsplit_once('/').unwrap();
    match other.pointer_mut(parent).unwrap() {
        Value::Array(rows) => *rows.get_mut(field.parse::<usize>().unwrap()).unwrap() = value,
        parent => {
            let fields = parent.as_object_mut().unwrap();
            fields.insert(field.to_owned(), value);
        }
    }
    other
}

/// (schema, property, the request with only that changed).
pub type Change = (&'static str, &'static str, Value);

/// The contract's properties of `schema`.
fn properties(schema: &str) -> BTreeSet<String> {
    let spec: Value = serde_json::from_str(include_str!("../../../../openapi.json")).unwrap();
    let properties = spec
        .pointer(&format!("/components/schemas/{schema}/properties"))
        .and_then(Value::as_object)
        .unwrap();
    properties.keys().cloned().collect()
}

/// `changes` touches every property of `schemas`, the first being the
/// request itself (its key is what they share). A property of the contract
/// with no change fails here: a new field of a request has to be compared,
/// and shown to be.
pub fn assert_every_property(schemas: &[&str], changes: &[Change]) {
    for (index, schema) in schemas.iter().enumerate() {
        let mut shown: BTreeSet<String> = changes
            .iter()
            .filter(|(of, _, _)| of == schema)
            .map(|(_, field, _)| (*field).to_owned())
            .collect();
        if index == 0 {
            shown.insert("idempotency_key".to_owned());
        }
        assert_eq!(shown, properties(schema), "{schema}: every property");
    }
}

/// Both requests are past every check and wait to write `table`'s row (a
/// lock on the table holds them there); then the lock is released.
pub async fn at_the_insert<R>(pool: &PgPool, table: &str, requests: [R; 2]) -> [Reply; 2]
where
    R: Future<Output = Reply> + Send + 'static,
{
    let mut held = pool.begin().await.unwrap();
    let lock = format!("LOCK TABLE {table} IN SHARE MODE");
    sqlx::query(sqlx::AssertSqlSafe(lock))
        .execute(&mut *held)
        .await
        .unwrap();
    let [a, b] = requests.map(tokio::spawn);
    until_waiting(pool, 2).await;
    held.rollback().await.unwrap();
    [a.await.unwrap(), b.await.unwrap()]
}

/// The string at `pointer`.
fn text(json: &Value, pointer: &str) -> String {
    json.pointer(pointer)
        .and_then(Value::as_str)
        .unwrap()
        .to_owned()
}
