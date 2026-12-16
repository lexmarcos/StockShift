use sqlx::postgres::{PgConnection, PgPool, PgPoolOptions};
use sqlx::{Postgres, Transaction};

use crate::auth::AuthContext;

/// Switches to the role created in 0001_foundation.sql. It has no BYPASSRLS,
/// so RLS applies even when the login role is a superuser (local dev, tests).
pub(crate) const SET_APP_ROLE: &str = "SET LOCAL ROLE stockshift_app";

/// Tables allowed to live without RLS. Keep this list tiny and justified.
const RLS_EXEMPT_TABLES: &[&str] = &["_sqlx_migrations"];

#[derive(Debug, thiserror::Error)]
pub enum DbError {
    #[error("database error: {0}")]
    Sqlx(#[from] sqlx::Error),
    #[error("migration failed: {0}")]
    Migrate(#[from] sqlx::migrate::MigrateError),
    /// A value from the database (or derived for it) breaks an invariant
    /// the schema should guarantee.
    #[error("unexpected data: {0}")]
    Corrupt(String),
}

/// Connection pool wrapper. Modules receive this, never a raw `PgPool`, so
/// the only way to run tenant queries is through [`TenantTx`].
#[derive(Debug, Clone)]
pub struct Database {
    pool: PgPool,
}

impl Database {
    pub async fn connect(url: &str) -> Result<Self, DbError> {
        let pool = PgPoolOptions::new()
            .max_connections(20)
            .connect(url)
            .await?;
        Ok(Self { pool })
    }

    pub fn from_pool(pool: PgPool) -> Self {
        Self { pool }
    }

    /// Crate-private: only TenantTx and the pre-tenant AuthStore open transactions.
    pub(crate) fn pool(&self) -> &PgPool {
        &self.pool
    }

    pub async fn migrate(&self) -> Result<(), DbError> {
        sqlx::migrate!("../../migrations").run(&self.pool).await?;
        Ok(())
    }

    /// Liveness probe for `/health/ready`; touches no tenant data.
    pub async fn ping(&self) -> Result<(), DbError> {
        sqlx::query("SELECT 1").execute(&self.pool).await?;
        Ok(())
    }

    /// Names of tables without RLS enabled + forced. CI test expects none.
    pub async fn tables_missing_rls(&self) -> Result<Vec<String>, DbError> {
        let rows: Vec<(String,)> = sqlx::query_as(
            "SELECT c.relname::text FROM pg_class c
             JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
               AND NOT (c.relrowsecurity AND c.relforcerowsecurity)
               AND c.relname <> ALL($1)
             ORDER BY 1",
        )
        .bind(RLS_EXEMPT_TABLES)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows.into_iter().map(|(name,)| name).collect())
    }

    /// SECURITY DEFINER functions that break the pre-tenant rules (migration
    /// 0002): owner must be `stockshift_auth`, `search_path` pinned, and
    /// PUBLIC must not execute them. A test expects none.
    pub async fn security_definer_violations(&self) -> Result<Vec<String>, DbError> {
        let rows: Vec<(String,)> = sqlx::query_as(
            "SELECT p.proname || ': ' || concat_ws(', ',
                 CASE WHEN pg_get_userbyid(p.proowner) <> $1
                      THEN 'owner is ' || pg_get_userbyid(p.proowner) END,
                 CASE WHEN NOT coalesce(array_to_string(p.proconfig, ',') LIKE '%search_path=%', false)
                      THEN 'search_path not pinned' END,
                 CASE WHEN has_function_privilege('public', p.oid, 'EXECUTE')
                      THEN 'PUBLIC can execute' END)
             FROM pg_proc p
             JOIN pg_namespace n ON n.oid = p.pronamespace
             WHERE n.nspname = 'public' AND p.prosecdef
               AND (pg_get_userbyid(p.proowner) <> $1
                    OR NOT coalesce(array_to_string(p.proconfig, ',') LIKE '%search_path=%', false)
                    OR has_function_privilege('public', p.oid, 'EXECUTE'))
             ORDER BY 1",
        )
        .bind(DEFINER_OWNER)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows.into_iter().map(|(problem,)| problem).collect())
    }
}

/// Owns every SECURITY DEFINER function: NOLOGIN + BYPASSRLS (migration 0002).
const DEFINER_OWNER: &str = "stockshift_auth";

/// Transaction scoped to one tenant: switches to the RLS-bound role and sets
/// `app.tenant_id` and `app.user_id`, all `LOCAL`, so nothing leaks to the
/// next pool user. `app.user_id` names the acting user for the identity
/// escalation triggers (migration 0006), which refuse writes without it.
///
/// ```ignore
/// let mut tx = TenantTx::begin(&db, &auth).await?;
/// sqlx::query("SELECT * FROM warehouses").fetch_all(tx.conn()).await?;
/// tx.commit().await?;
/// ```
#[derive(Debug)]
pub struct TenantTx {
    tx: Transaction<'static, Postgres>,
    auth: AuthContext,
}

impl TenantTx {
    pub async fn begin(db: &Database, auth: &AuthContext) -> Result<Self, DbError> {
        let mut tx = db.pool.begin().await?;
        sqlx::query(SET_APP_ROLE).execute(&mut *tx).await?;
        sqlx::query(
            "SELECT set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true)",
        )
        .bind(auth.tenant_id().to_string())
        .bind(auth.user_id().to_string())
        .execute(&mut *tx)
        .await?;
        Ok(Self {
            tx,
            auth: auth.clone(),
        })
    }

    pub fn auth(&self) -> &AuthContext {
        &self.auth
    }

    pub fn conn(&mut self) -> &mut PgConnection {
        &mut self.tx
    }

    pub async fn commit(self) -> Result<(), DbError> {
        self.tx.commit().await?;
        Ok(())
    }
}

/// Transaction for work that belongs to no company (pruning old rows, the
/// public return of a card charge): the app role with no `app.tenant_id`, so RLS hides every tenant
/// row. Only SECURITY DEFINER functions (owned by `stockshift_auth`) reach
/// across companies from here, and the definer-rules test covers those.
///
/// ```ignore
/// let mut tx = NoTenantTx::begin(&db).await?;
/// sqlx::query("SELECT catalog_prune_photo_readings($1)").bind(before).execute(tx.conn()).await?;
/// tx.commit().await?;
/// ```
#[derive(Debug)]
pub struct NoTenantTx {
    tx: Transaction<'static, Postgres>,
}

impl NoTenantTx {
    pub async fn begin(db: &Database) -> Result<Self, DbError> {
        let mut tx = db.pool.begin().await?;
        sqlx::query(SET_APP_ROLE).execute(&mut *tx).await?;
        Ok(Self { tx })
    }

    pub fn conn(&mut self) -> &mut PgConnection {
        &mut self.tx
    }

    pub async fn commit(self) -> Result<(), DbError> {
        self.tx.commit().await?;
        Ok(())
    }
}
