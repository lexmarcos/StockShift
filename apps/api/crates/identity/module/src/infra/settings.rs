//! company_settings, always inside a TenantTx (RLS: the caller's company's
//! row only). The row is created by the first change.

use identity_domain::UnitsPerRollLabel;
use kernel::TenantId;
use platform::db::DbError;
use sqlx::PgConnection;

/// The stored value, `None` while the company never changed a setting.
pub(crate) async fn units_per_roll_label(conn: &mut PgConnection) -> Result<Option<i16>, DbError> {
    let stored: Option<(i16,)> =
        sqlx::query_as("SELECT units_per_roll_label FROM company_settings")
            .fetch_optional(conn)
            .await?;
    Ok(stored.map(|(units,)| units))
}

/// Writes the company's choice, creating its row the first time.
pub(crate) async fn set_units_per_roll_label(
    conn: &mut PgConnection,
    tenant: TenantId,
    units: UnitsPerRollLabel,
) -> Result<(), DbError> {
    sqlx::query(
        "INSERT INTO company_settings (tenant_id, units_per_roll_label) VALUES ($1, $2)
         ON CONFLICT (tenant_id) DO UPDATE SET units_per_roll_label = EXCLUDED.units_per_roll_label",
    )
    .bind(tenant.as_uuid())
    .bind(units.count())
    .execute(conn)
    .await?;
    Ok(())
}
