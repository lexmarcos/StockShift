//! No privilege escalation (migration 0006), at the database, as
//! `stockshift_app` with the acting user in `app.user_id`.

#![allow(
    clippy::unwrap_used,
    reason = "integration test: a failed setup must fail the test"
)]

use sqlx::PgPool;

mod support;

use support::*;

/// `CATALOG` is what the "whole catalog" tests below hold: it must be every
/// permission there is, so a new one can't leave them holding less.
#[sqlx::test(migrations = "../../../migrations")]
async fn catalog_is_the_permissions_table(pool: PgPool) {
    let codes: Vec<String> = sqlx::query_scalar("SELECT code FROM permissions ORDER BY code")
        .fetch_all(&pool)
        .await
        .unwrap();
    assert_eq!(codes, CATALOG);
}

// --- no privilege escalation ----------------------------------------------

fn subsets() -> Vec<Vec<&'static str>> {
    (0..1_usize << SUBSET_BASIS.len())
        .map(|mask| {
            SUBSET_BASIS
                .iter()
                .enumerate()
                .filter(|(bit, _)| mask & (1 << bit) != 0)
                .map(|(_, code)| *code)
                .collect()
        })
        .collect()
}

/// Exhaustive over the catalog: an actor whose permissions are A can grant
/// a role carrying R iff R ⊆ A. Revoking it also lowers the target, who
/// holds exactly R here, so it needs R ⊊ A (migration 0008: a peer can't be
/// stripped, then reset).
#[sqlx::test(migrations = "../../../migrations")]
async fn roles_are_granted_and_revoked_only_within_the_actors_permissions(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    for held in subsets() {
        for carried in subsets() {
            let actor = member(&pool, &acme, &[custom_role(&pool, &acme, &held).await]).await;
            let role = custom_role(&pool, &acme, &carried).await;
            let target = member(&pool, &acme, &[]).await;
            let allowed = carried.iter().all(|code| held.contains(code));
            let expected = (!allowed).then_some("SSESC");
            let strictly_less = allowed && carried.len() < held.len();
            let expected_revoke = (!strictly_less).then_some("SSESC");

            let granted = assign(&pool, &acme, actor, target, role).await;
            assert_eq!(
                granted.as_deref(),
                expected,
                "grant {carried:?} holding {held:?}"
            );
            sqlx::query("INSERT INTO user_roles (tenant_id, user_id, role_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING")
                .bind(acme.tenant).bind(target).bind(role).execute(&pool).await.unwrap();
            let revoked = unassign(&pool, &acme, actor, target, role).await;
            assert_eq!(
                revoked.as_deref(),
                expected_revoke,
                "revoke {carried:?} holding {held:?}"
            );
        }
    }
}

/// The owner role has no permission rows, so "R ⊆ A" holds vacuously: the
/// owner check must be separate. A non-owner holding the whole catalog still
/// can't grant or revoke it, nor act on an owner.
#[sqlx::test(migrations = "../../../migrations")]
async fn only_owners_grant_revoke_or_manage_owners(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let owner_role = system_role(&pool, &acme, "owner").await;
    let almighty = member(&pool, &acme, &[custom_role(&pool, &acme, &CATALOG).await]).await;
    let target = member(&pool, &acme, &[]).await;

    assert_eq!(
        assign(&pool, &acme, almighty, target, owner_role)
            .await
            .as_deref(),
        ESCALATION
    );
    assert_eq!(
        assign(&pool, &acme, almighty, almighty, owner_role)
            .await
            .as_deref(),
        ESCALATION
    );
    assert_eq!(
        unassign(&pool, &acme, almighty, acme.owner, owner_role)
            .await
            .as_deref(),
        ESCALATION
    );
    assert_eq!(
        disable(&pool, &acme, almighty, acme.owner).await.as_deref(),
        ESCALATION
    );

    assert_eq!(
        assign(&pool, &acme, acme.owner, target, owner_role).await,
        None
    );
}

/// Acting on someone who holds more is refused for every kind of write.
/// Peers may be renamed or disabled, but not reset: a reset hands the actor
/// the account (migration 0007), so it needs strictly more permissions.
#[sqlx::test(migrations = "../../../migrations")]
async fn users_who_outrank_the_actor_are_out_of_reach(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let manager = member(&pool, &acme, &[system_role(&pool, &acme, "manager").await]).await;
    let admin = member(&pool, &acme, &[custom_role(&pool, &acme, &CATALOG).await]).await;
    let peer = member(&pool, &acme, &[system_role(&pool, &acme, "manager").await]).await;
    let writes = [
        ("UPDATE users SET display_name = 'X' WHERE id = $1", None),
        ("UPDATE users SET status = 'disabled' WHERE id = $1", None),
        (
            "UPDATE users SET password_hash = $2, must_change_password = true WHERE id = $1",
            ESCALATION,
        ),
    ];
    for (sql, on_a_peer) in writes {
        let above = write_user(&pool, &acme, manager, sql, admin).await;
        assert_eq!(
            sql_state(&above).as_deref(),
            ESCALATION,
            "{sql} on a superior"
        );
        let same = write_user(&pool, &acme, manager, sql, peer).await;
        assert_eq!(sql_state(&same).as_deref(), on_a_peer, "{sql} on a peer");
    }
}

const RESET: &str =
    "UPDATE users SET password_hash = $2, must_change_password = true WHERE id = $1";

/// Exhaustive over the catalog: a non-owner holding A resets a user holding
/// T iff T ⊊ A (strictly fewer permissions).
#[sqlx::test(migrations = "../../../migrations")]
async fn resets_reach_only_users_holding_strictly_less(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    for held in subsets() {
        let actor = member(&pool, &acme, &[custom_role(&pool, &acme, &held).await]).await;
        for target_holds in subsets() {
            let role = custom_role(&pool, &acme, &target_holds).await;
            let target = member(&pool, &acme, &[role]).await;
            let strictly_less = target_holds.iter().all(|code| held.contains(code))
                && target_holds.len() < held.len();
            let expected = (!strictly_less).then_some("SSESC");

            let reset = write_user(&pool, &acme, actor, RESET, target).await;
            assert_eq!(
                sql_state(&reset).as_deref(),
                expected,
                "reset {target_holds:?} holding {held:?}"
            );
        }
    }
}

/// Owners reset anyone but themselves, co-owners and catalog holders
/// included; nobody resets themselves through the management path.
#[sqlx::test(migrations = "../../../migrations")]
async fn owners_reset_anyone_but_themselves(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let owner_role = system_role(&pool, &acme, "owner").await;
    let co_owner = member(&pool, &acme, &[owner_role]).await;
    let almighty = member(&pool, &acme, &[custom_role(&pool, &acme, &CATALOG).await]).await;

    for target in [co_owner, almighty] {
        let reset = write_user(&pool, &acme, acme.owner, RESET, target).await;
        assert!(reset.is_ok(), "owner resetting {target}: {reset:?}");
    }
    for actor in [acme.owner, almighty] {
        let own = write_user(&pool, &acme, actor, RESET, actor).await;
        assert_eq!(sql_state(&own).as_deref(), ESCALATION, "self reset");
    }
}

#[sqlx::test(migrations = "../../../migrations")]
async fn role_permissions_change_only_within_the_actors_permissions(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let editor = member(
        &pool,
        &acme,
        &[custom_role(&pool, &acme, &["roles.manage"]).await],
    )
    .await;
    let plain = custom_role(&pool, &acme, &[]).await;
    let powerful = custom_role(&pool, &acme, &["users.manage"]).await;
    let add = "INSERT INTO role_permissions (tenant_id, role_id, permission) VALUES (current_tenant_id(), $1, 'users.manage')";
    let add_held = "INSERT INTO role_permissions (tenant_id, role_id, permission) VALUES (current_tenant_id(), $1, 'roles.manage')";
    let remove = "DELETE FROM role_permissions WHERE role_id = $1 AND permission = 'users.manage'";
    let rename = "UPDATE roles SET name = 'Renamed' WHERE id = $1";
    let delete = "DELETE FROM roles WHERE id = $1";

    assert_eq!(
        run_as(&pool, &acme, editor, add, &[plain]).await.as_deref(),
        ESCALATION
    );
    assert_eq!(
        run_as(&pool, &acme, editor, remove, &[powerful])
            .await
            .as_deref(),
        ESCALATION
    );
    assert_eq!(
        run_as(&pool, &acme, editor, add_held, &[powerful])
            .await
            .as_deref(),
        ESCALATION
    );
    assert_eq!(
        run_as(&pool, &acme, editor, rename, &[powerful])
            .await
            .as_deref(),
        ESCALATION
    );
    assert_eq!(
        run_as(&pool, &acme, editor, delete, &[powerful])
            .await
            .as_deref(),
        ESCALATION
    );
    assert_eq!(run_as(&pool, &acme, editor, add_held, &[plain]).await, None);
}

/// The trap an AFTER trigger falls into: once the row is in, the actor
/// "holds" what they just gave themselves.
#[sqlx::test(migrations = "../../../migrations")]
async fn nobody_raises_their_own_permissions(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let own_role = custom_role(&pool, &acme, &["roles.manage"]).await;
    let editor = member(&pool, &acme, &[own_role]).await;
    let manager = member(&pool, &acme, &[system_role(&pool, &acme, "manager").await]).await;
    let powerful = custom_role(&pool, &acme, &["roles.manage", "users.manage"]).await;
    let grow = "INSERT INTO role_permissions (tenant_id, role_id, permission) VALUES (current_tenant_id(), $1, 'users.manage')";

    assert_eq!(
        run_as(&pool, &acme, editor, grow, &[own_role])
            .await
            .as_deref(),
        ESCALATION
    );
    assert_eq!(
        assign(&pool, &acme, manager, manager, powerful)
            .await
            .as_deref(),
        ESCALATION
    );
    let owner_role = system_role(&pool, &acme, "owner").await;
    assert_eq!(
        assign(&pool, &acme, manager, manager, owner_role)
            .await
            .as_deref(),
        ESCALATION
    );
}

/// Without app.user_id the triggers can't tell who acts: they refuse.
#[sqlx::test(migrations = "../../../migrations")]
async fn identity_writes_without_an_actor_are_refused(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let target = member(&pool, &acme, &[]).await;
    let mut tx = pool.begin().await.unwrap();
    sqlx::query("SET LOCAL ROLE stockshift_app")
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::query("SELECT set_config('app.tenant_id', $1, true)")
        .bind(acme.tenant.to_string())
        .execute(&mut *tx)
        .await
        .unwrap();

    let renamed = sqlx::query("UPDATE users SET display_name = 'X' WHERE id = $1")
        .bind(target)
        .execute(&mut *tx)
        .await;

    assert_eq!(sql_state(&renamed).as_deref(), ESCALATION);
}

/// The escalation triggers judge INSERT and DELETE. An UPDATE could swap an
/// assignment's role (or a role's permission) past them, so the app role has
/// no UPDATE on either table.
#[sqlx::test(migrations = "../../../migrations")]
async fn assignments_and_role_permissions_cannot_be_updated_in_place(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let owner_role = system_role(&pool, &acme, "owner").await;
    let manager_role = system_role(&pool, &acme, "manager").await;
    let manager = member(&pool, &acme, &[manager_role]).await;
    let swaps = [
        "UPDATE user_roles SET role_id = $1 WHERE user_id = $2",
        "UPDATE role_permissions SET permission = 'roles.manage' WHERE role_id = $1 AND $2::uuid IS NOT NULL",
    ];
    for sql in swaps {
        let mut tx = as_actor(&pool, &acme, manager).await;
        let swapped = sqlx::query(sql)
            .bind(if sql.contains("user_roles") {
                owner_role
            } else {
                manager_role
            })
            .bind(manager)
            .execute(&mut *tx)
            .await;
        assert_eq!(sql_state(&swapped).as_deref(), Some("42501"), "{sql}");
    }
}
