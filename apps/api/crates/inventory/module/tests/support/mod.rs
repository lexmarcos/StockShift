//! Shared setup for the migration 0013–0014 rule tests: companies, members,
//! products and stores built as the superuser; inventory writes run as
//! `stockshift_app` with `app.tenant_id`/`app.user_id` set, like a TenantTx.

#![allow(dead_code, reason = "each test binary uses a different subset")]

use inventory_domain::UnitCode;
use sqlx::{PgPool, Postgres, Transaction};
use uuid::Uuid;

const FAKE_HASH: &str = "$argon2id$v=19$m=19456,t=2,p=1$c2FsdHNhbHQ$aGFzaGhhc2hoYXNo";

pub type Tx = Transaction<'static, Postgres>;

pub struct Company {
    pub tenant: Uuid,
    pub owner: Uuid,
}

pub async fn company(pool: &PgPool, email: &str) -> Company {
    let (tenant, owner) = (Uuid::now_v7(), Uuid::now_v7());
    sqlx::query(
        "SELECT auth_signup($1, 'Acme', $2, $3, 'Ana', $4, $5, $6, now() + interval '30 days')",
    )
    .bind(tenant)
    .bind(owner)
    .bind(email)
    .bind(FAKE_HASH)
    .bind(Uuid::now_v7())
    .bind(Uuid::now_v7().as_bytes().repeat(2))
    .execute(pool)
    .await
    .unwrap();
    Company { tenant, owner }
}

/// An active member holding the default role `system_key` (superuser setup).
pub async fn member(pool: &PgPool, company: &Company, system_key: &str) -> Uuid {
    let id = Uuid::now_v7();
    sqlx::query(
        "INSERT INTO users (id, tenant_id, email, display_name, password_hash)
         VALUES ($1, $2, $3, 'Member', $4)",
    )
    .bind(id)
    .bind(company.tenant)
    .bind(format!("{id}@acme.test"))
    .bind(FAKE_HASH)
    .execute(pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO user_roles (tenant_id, user_id, role_id)
         SELECT $1, $2, id FROM roles WHERE tenant_id = $1 AND system_key = $3",
    )
    .bind(company.tenant)
    .bind(id)
    .bind(system_key)
    .execute(pool)
    .await
    .unwrap();
    id
}

/// A transaction as the app sees it when `actor` (or nobody) is logged in.
pub async fn as_user(pool: &PgPool, tenant: Uuid, actor: Option<Uuid>) -> Tx {
    let mut tx = pool.begin().await.unwrap();
    sqlx::query("SET LOCAL ROLE stockshift_app")
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::query(
        "SELECT set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true)",
    )
    .bind(tenant.to_string())
    .bind(actor.map(|a| a.to_string()).unwrap_or_default())
    .execute(&mut *tx)
    .await
    .unwrap();
    tx
}

/// The superuser (bypasses RLS and privileges) acting as the owner: for
/// rules that bind every role.
pub async fn as_superuser(pool: &PgPool, company: &Company) -> Tx {
    let mut tx = pool.begin().await.unwrap();
    sqlx::query(
        "SELECT set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true)",
    )
    .bind(company.tenant.to_string())
    .bind(company.owner.to_string())
    .execute(&mut *tx)
    .await
    .unwrap();
    tx
}

pub async fn as_actor(pool: &PgPool, company: &Company, actor: Uuid) -> Tx {
    as_user(pool, company.tenant, Some(actor)).await
}

/// A committed store (superuser) with `members`.
pub async fn store(pool: &PgPool, company: &Company, name: &str, members: &[Uuid]) -> Uuid {
    let id = Uuid::now_v7();
    sqlx::query("INSERT INTO stores (id, tenant_id, name) VALUES ($1, $2, $3)")
        .bind(id)
        .bind(company.tenant)
        .bind(name)
        .execute(pool)
        .await
        .unwrap();
    for user in members {
        sqlx::query("INSERT INTO user_stores (tenant_id, user_id, store_id) VALUES ($1, $2, $3)")
            .bind(company.tenant)
            .bind(user)
            .bind(id)
            .execute(pool)
            .await
            .unwrap();
    }
    id
}

/// A committed one-variant product (as the owner); returns the variant.
pub async fn variant(pool: &PgPool, company: &Company, name: &str) -> Uuid {
    let (product, variant) = (Uuid::now_v7(), Uuid::now_v7());
    let mut tx = as_actor(pool, company, company.owner).await;
    sqlx::query("INSERT INTO products (id, tenant_id, name) VALUES ($1, current_tenant_id(), $2)")
        .bind(product)
        .bind(name)
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO variants (id, tenant_id, product_id, sale_price_cents)
         VALUES ($1, current_tenant_id(), $2, 1000)",
    )
    .bind(variant)
    .bind(product)
    .execute(&mut *tx)
    .await
    .unwrap();
    tx.commit().await.unwrap();
    variant
}

/// A valid unit code, distinct for each `n`.
pub fn code(n: u16) -> String {
    let [high, low] = n.to_be_bytes();
    let bytes = [high % 31, low % 31, (low / 31) % 31, 7, 11, 13];
    UnitCode::from_entropy(&bytes).unwrap().as_str().to_owned()
}

/// What an entry writes, statement by statement, inside `tx`: a lot
/// (expiring `expires_on`, `NULL` = no expiry), the entry, one item and one
/// unit per code. Returns the entry id; errors surface as they happen.
pub async fn receive_in(
    tx: &mut Tx,
    store: Uuid,
    variant: Uuid,
    expires_on: Option<&str>,
    codes: &[String],
) -> Result<Uuid, sqlx::Error> {
    let entry = Uuid::now_v7();
    let (lot,): (Uuid,) = sqlx::query_as(
        "WITH new AS (
           INSERT INTO lots (id, tenant_id, variant_id, expires_on)
           VALUES (uuidv7(), current_tenant_id(), $1, $2::date)
           ON CONFLICT ON CONSTRAINT lots_identity_key DO NOTHING RETURNING id)
         SELECT id FROM new
         UNION ALL
         SELECT id FROM lots WHERE variant_id = $1 AND code IS NULL
           AND expires_on IS NOT DISTINCT FROM $2::date",
    )
    .bind(variant)
    .bind(expires_on)
    .fetch_one(&mut **tx)
    .await?;
    sqlx::query(
        "INSERT INTO stock_entries (id, tenant_id, store_id, idempotency_key)
         VALUES ($1, current_tenant_id(), $2, uuidv7())",
    )
    .bind(entry)
    .bind(store)
    .execute(&mut **tx)
    .await?;
    let quantity = i32::try_from(codes.len()).unwrap();
    sqlx::query(
        "INSERT INTO stock_entry_items (tenant_id, entry_id, store_id, position, lot_id, variant_id,
                                        quantity, unit_cost_cents)
         VALUES (current_tenant_id(), $1, $2, 0, $3, $4, $5, 500)",
    )
    .bind(entry)
    .bind(store)
    .bind(lot)
    .bind(variant)
    .bind(quantity)
    .execute(&mut **tx)
    .await?;
    insert_units(tx, entry, store, (lot, variant), codes).await?;
    Ok(entry)
}

pub async fn insert_units(
    tx: &mut Tx,
    entry: Uuid,
    store: Uuid,
    (lot, variant): (Uuid, Uuid),
    codes: &[String],
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO units (id, tenant_id, code, variant_id, lot_id, entry_id, entry_position,
                            cost_cents, store_id)
         SELECT uuidv7(), current_tenant_id(), code, $2, $3, $4, 0, 500, $5
         FROM unnest($1::text[]) AS code",
    )
    .bind(codes)
    .bind(variant)
    .bind(lot)
    .bind(entry)
    .bind(store)
    .execute(&mut **tx)
    .await
    .map(|_| ())
}

/// Receives `codes` into `store` as `actor` and commits.
pub async fn receive(
    pool: &PgPool,
    company: &Company,
    actor: Uuid,
    (store, variant): (Uuid, Uuid),
    codes: &[String],
) -> Uuid {
    let mut tx = as_actor(pool, company, actor).await;
    let entry = receive_in(&mut tx, store, variant, None, codes)
        .await
        .unwrap();
    tx.commit().await.unwrap();
    entry
}

/// A write-off header in `store`, inside `tx`.
pub async fn write_off_in(tx: &mut Tx, store: Uuid) -> Result<Uuid, sqlx::Error> {
    let id = Uuid::now_v7();
    sqlx::query(
        "INSERT INTO write_offs (id, tenant_id, store_id, idempotency_key, reason)
         VALUES ($1, current_tenant_id(), $2, uuidv7(), 'damaged')",
    )
    .bind(id)
    .bind(store)
    .execute(&mut **tx)
    .await?;
    Ok(id)
}

/// An open transfer header from `from` to `to`, inside `tx` (its units are
/// sent by later statements).
pub async fn transfer_in(tx: &mut Tx, from: Uuid, to: Uuid) -> Result<Uuid, sqlx::Error> {
    let id = Uuid::now_v7();
    sqlx::query(
        "INSERT INTO transfers (id, tenant_id, from_store_id, to_store_id, idempotency_key)
         VALUES ($1, current_tenant_id(), $2, $3, uuidv7())",
    )
    .bind(id)
    .bind(from)
    .bind(to)
    .execute(&mut **tx)
    .await?;
    Ok(id)
}

/// The statement a transfer uses to send `code` into `transfer`.
pub fn send_sql(code: &str, transfer: Uuid) -> String {
    format!(
        "UPDATE units SET status = 'in_transit', store_id = NULL, transfer_id = '{transfer}' WHERE code = '{code}'"
    )
}

/// A live sale of `store`, sold now, inside `tx` (migrations 0021–0022): what the
/// sell change needs. Its lines and payments are not written, so the
/// transaction must not commit (the sale wouldn't add up).
pub async fn sale_in(tx: &mut Tx, store: Uuid) -> Result<Uuid, sqlx::Error> {
    let id = Uuid::now_v7();
    sqlx::query(
        "INSERT INTO sales (id, tenant_id, store_id, idempotency_key, subtotal_cents,
                            discount_cents, total_cents, sold_at)
         VALUES ($1, current_tenant_id(), $2, uuidv7(), 1000, 0, 1000, now())",
    )
    .bind(id)
    .bind(store)
    .execute(&mut **tx)
    .await?;
    Ok(id)
}

/// The statement the sell change uses (inventory's `lock_units_for_sale`).
pub fn sell_sql(code: &str, sale: Uuid) -> String {
    format!("UPDATE units SET status = 'sold', sale_id = '{sale}' WHERE code = '{code}'")
}

/// Sells `code` (in stock in `store`) by a whole sale that adds up, so the
/// transaction can commit: header, sell change, line (the unit's facts, 1000
/// cents) and one cash payment — the statements the sales module runs.
pub async fn sell_fully(tx: &mut Tx, store: Uuid, code: &str) -> Result<Uuid, sqlx::Error> {
    let sale = sale_in(tx, store).await?;
    run(tx, &sell_sql(code, sale)).await?;
    let line = format!(
        "INSERT INTO sale_lines (tenant_id, sale_id, store_id, unit_id, code, variant_id, lot_id,
                                 unit_price_cents, unit_cost_cents)
         SELECT tenant_id, '{sale}', store_id, id, code, variant_id, lot_id, 1000, cost_cents
         FROM units WHERE code = '{code}'"
    );
    run(tx, &line).await?;
    let payment = format!(
        "INSERT INTO sale_payments (id, tenant_id, sale_id, store_id, position, method, amount_cents)
         VALUES (uuidv7(), current_tenant_id(), '{sale}', '{store}', 0, 'cash', 1000)"
    );
    run(tx, &payment).await?;
    Ok(sale)
}

/// Cancels the sale `code` is sold by, then puts the unit back in stock:
/// the statements a cancellation uses.
pub async fn return_sale(tx: &mut Tx, code: &str) -> Result<(), sqlx::Error> {
    run(
        tx,
        &format!(
            "UPDATE sales SET status = 'cancelled'
             WHERE id = (SELECT sale_id FROM units WHERE code = '{code}')"
        ),
    )
    .await?;
    run(
        tx,
        &format!("UPDATE units SET status = 'in_stock', sale_id = NULL WHERE code = '{code}'"),
    )
    .await
}

/// An open count of `store`, inside `tx`.
pub async fn count_in(tx: &mut Tx, store: Uuid) -> Result<Uuid, sqlx::Error> {
    let id = Uuid::now_v7();
    sqlx::query(
        "INSERT INTO stock_counts (id, tenant_id, store_id, idempotency_key)
         VALUES ($1, current_tenant_id(), $2, uuidv7())",
    )
    .bind(id)
    .bind(store)
    .execute(&mut **tx)
    .await?;
    Ok(id)
}

/// The statement a scan uses.
pub fn scan_sql(count: Uuid, store: Uuid, code: &str) -> String {
    format!(
        "INSERT INTO stock_count_scans (tenant_id, count_id, store_id, code)
         VALUES (current_tenant_id(), '{count}', '{store}', '{code}')"
    )
}

/// Returns once `task` waits on a lock (pg_stat_activity, never a sleep);
/// fails if it finished first.
pub async fn until_waiting_on_a_lock<T>(pool: &PgPool, task: &tokio::task::JoinHandle<T>) {
    let waiting = async {
        loop {
            let (blocked,): (bool,) = sqlx::query_as(
                "SELECT EXISTS (SELECT 1 FROM pg_stat_activity
                 WHERE datname = current_database() AND wait_event_type = 'Lock')",
            )
            .fetch_one(pool)
            .await
            .unwrap();
            if blocked || task.is_finished() {
                return;
            }
            tokio::task::yield_now().await;
        }
    };
    tokio::time::timeout(std::time::Duration::from_secs(10), waiting)
        .await
        .unwrap();
    assert!(!task.is_finished(), "the statement must wait for the lock");
}

/// Runs one statement and returns its error, if any.
pub async fn run(tx: &mut Tx, sql: &str) -> Result<(), sqlx::Error> {
    sqlx::query(sqlx::AssertSqlSafe(sql.to_owned()))
        .execute(&mut **tx)
        .await
        .map(|_| ())
}

/// SQLSTATE of a failed statement or commit.
pub fn code_of(error: &sqlx::Error) -> String {
    error
        .as_database_error()
        .and_then(|db| db.code().map(|c| c.into_owned()))
        .unwrap_or_else(|| format!("not a database error: {error}"))
}

/// How many rows `sql` (a `SELECT count(*)`) sees in `tx`.
pub async fn count(tx: &mut Tx, sql: &str) -> i64 {
    let (n,): (i64,) = sqlx::query_as(sqlx::AssertSqlSafe(sql.to_owned()))
        .fetch_one(&mut **tx)
        .await
        .unwrap();
    n
}

pub const PERMISSION_DENIED: &str = "42501";
pub const CHECK_VIOLATION: &str = "23514";
pub const UNIQUE_VIOLATION: &str = "23505";
pub const FOREIGN_KEY_VIOLATION: &str = "23503";
