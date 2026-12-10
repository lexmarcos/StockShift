//! Lowering someone's permissions reaches only users strictly below the
//! actor (migration 0008), at the database, as `stockshift_app` with the
//! acting user in `app.user_id`. Closes the two-step takeover: strip a
//! peer's roles, then reset the now-lesser peer.

#![allow(
    clippy::unwrap_used,
    reason = "integration test: a failed setup must fail the test"
)]

use sqlx::PgPool;
use uuid::Uuid;

mod support;

use support::*;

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

/// Target ⊊ actor: what a reset needs (0007), and now any demotion too.
fn strictly_less(target: &[&str], actor: &[&str]) -> bool {
    target.iter().all(|code| actor.contains(code)) && target.len() < actor.len()
}

const RESET: &str =
    "UPDATE users SET password_hash = $2, must_change_password = true WHERE id = $1";
const UNASSIGN_ALL: &str = "DELETE FROM user_roles WHERE user_id = $1";
const STRIP_ROLE: &str = "DELETE FROM role_permissions WHERE role_id = $1";

/// Exhaustive over the catalog: an actor holding A removes a role from a
/// target holding T iff T ⊊ A, exactly when a reset would be allowed.
/// The target also holds an empty role, so the rule is judged on their whole
/// set, not on what the removed role carries; removing both at once (two
/// rows, one statement) is judged on the set before the first row.
#[sqlx::test(migrations = "../../../migrations")]
async fn role_removals_reach_only_users_holding_strictly_less(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let empty = custom_role(&pool, &acme, &[]).await;
    for held in subsets() {
        let actor = member(&pool, &acme, &[custom_role(&pool, &acme, &held).await]).await;
        for target_holds in subsets() {
            let main = custom_role(&pool, &acme, &target_holds).await;
            let expected = (!strictly_less(&target_holds, &held)).then_some("SSESC");
            let case = format!("target {target_holds:?}, actor {held:?}");

            let target = member(&pool, &acme, &[main, empty]).await;
            let reset = write_user(&pool, &acme, actor, RESET, target).await;
            assert_eq!(sql_state(&reset).as_deref(), expected, "reset, {case}");
            for role in [empty, main] {
                let target = member(&pool, &acme, &[main, empty]).await;
                let removed = unassign(&pool, &acme, actor, target, role).await;
                assert_eq!(removed.as_deref(), expected, "remove {role}, {case}");
            }
            let target = member(&pool, &acme, &[main, empty]).await;
            let all = run_as(&pool, &acme, actor, UNASSIGN_ALL, &[target]).await;
            assert_eq!(all.as_deref(), expected, "remove both, {case}");
        }
    }
}

/// Exhaustive over the catalog: removing permission p from a role lowers
/// its holders, so it needs them strictly below the actor. Single rows (the
/// target holds p only through `only_p`, the rest through another role) and
/// a multi-row strip of the target's single role.
#[sqlx::test(migrations = "../../../migrations")]
async fn permission_removals_reach_only_holders_holding_strictly_less(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    for held in subsets() {
        let actor = member(&pool, &acme, &[custom_role(&pool, &acme, &held).await]).await;
        for target_holds in subsets().into_iter().filter(|set| !set.is_empty()) {
            let expected = (!strictly_less(&target_holds, &held)).then_some("SSESC");
            let case = format!("target {target_holds:?}, actor {held:?}");
            for &code in &target_holds {
                let only_p = custom_role(&pool, &acme, &[code]).await;
                let rest: Vec<&str> = target_holds
                    .iter()
                    .copied()
                    .filter(|c| *c != code)
                    .collect();
                member(
                    &pool,
                    &acme,
                    &[only_p, custom_role(&pool, &acme, &rest).await],
                )
                .await;
                let removed = remove_permission(&pool, &acme, actor, only_p, code).await;
                assert_eq!(removed.as_deref(), expected, "remove {code}, {case}");
            }
            let whole = custom_role(&pool, &acme, &target_holds).await;
            member(&pool, &acme, &[whole]).await;
            let stripped = run_as(&pool, &acme, actor, STRIP_ROLE, &[whole]).await;
            assert_eq!(stripped.as_deref(), expected, "strip all, {case}");
        }
    }
}

async fn remove_permission(
    pool: &PgPool,
    company: &Company,
    actor: Uuid,
    role: Uuid,
    code: &'static str,
) -> Option<String> {
    // One arm per catalog code: a catch-all arm deleted `users.manage` for
    // any new code (catalog.manage in 0009), removed no row, and read as
    // "allowed". An unknown code now fails the test instead.
    let sql = match code {
        "catalog.manage" => {
            "DELETE FROM role_permissions WHERE role_id = $1 AND permission = 'catalog.manage'"
        }
        "roles.manage" => {
            "DELETE FROM role_permissions WHERE role_id = $1 AND permission = 'roles.manage'"
        }
        "stock.manage" => {
            "DELETE FROM role_permissions WHERE role_id = $1 AND permission = 'stock.manage'"
        }
        "stores.manage" => {
            "DELETE FROM role_permissions WHERE role_id = $1 AND permission = 'stores.manage'"
        }
        "users.manage" => {
            "DELETE FROM role_permissions WHERE role_id = $1 AND permission = 'users.manage'"
        }
        // Never equals an expected outcome (None or "SSESC"): the assert fails and names it.
        other => return Some(format!("remove_permission has no statement for {other:?}")),
    };
    run_as(pool, company, actor, sql, &[role]).await
}

/// A role edit is judged on every holder but owners (who hold everything
/// implicitly) and the actor (lowering yourself). A peer who also gets the
/// permission through another role still blocks it: exempting them would
/// read that other role, and two concurrent edits (one per role) would each
/// see the other role still carrying the permission and both pass.
#[sqlx::test(migrations = "../../../migrations")]
async fn role_edits_judge_every_holder_but_owners_and_the_actor(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let owner_role = system_role(&pool, &acme, "owner").await;
    let admin_role = custom_role(&pool, &acme, &CATALOG).await;
    let admin = member(&pool, &acme, &[admin_role]).await;
    let with_owner = custom_role(&pool, &acme, &["users.manage"]).await;
    member(&pool, &acme, &[with_owner, owner_role]).await;
    let with_peer = custom_role(&pool, &acme, &["users.manage"]).await;
    member(&pool, &acme, &[with_peer, admin_role]).await;
    let own = custom_role(&pool, &acme, &["roles.manage"]).await;
    let selfish = member(&pool, &acme, &[own]).await;

    let owner_held = run_as(&pool, &acme, admin, STRIP_ROLE, &[with_owner]).await;
    let own_strip = run_as(&pool, &acme, selfish, STRIP_ROLE, &[own]).await;
    let peer_held = run_as(&pool, &acme, admin, STRIP_ROLE, &[with_peer]).await;

    assert_eq!((owner_held, own_strip), (None, None));
    assert_eq!(peer_held.as_deref(), ESCALATION, "a peer holds the role");
}

/// Removing your own role at the database lowers only you (the API refuses
/// it with a 409 before it gets here).
#[sqlx::test(migrations = "../../../migrations")]
async fn lowering_yourself_hands_nothing_over(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let manager_role = system_role(&pool, &acme, "manager").await;
    let manager = member(&pool, &acme, &[manager_role]).await;

    let dropped = unassign(&pool, &acme, manager, manager, manager_role).await;

    assert_eq!(dropped, None);
}

/// The exact takeover: a manager strips a peer manager's role, then resets
/// them. Step 1 is refused now, and step 2 still is.
#[sqlx::test(migrations = "../../../migrations")]
async fn a_peer_cannot_be_demoted_then_reset(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let manager_role = system_role(&pool, &acme, "manager").await;
    let max = member(&pool, &acme, &[manager_role]).await;
    let mia = member(&pool, &acme, &[manager_role]).await;

    let demoted = unassign(&pool, &acme, max, mia, manager_role).await;
    let reset = write_user(&pool, &acme, max, RESET, mia).await;

    assert_eq!(demoted.as_deref(), ESCALATION);
    assert_eq!(sql_state(&reset).as_deref(), ESCALATION);
    let (roles,): (i64,) = sqlx::query_as("SELECT count(*) FROM user_roles WHERE user_id = $1")
        .bind(mia)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(roles, 1);
}

/// Owners lower anyone, co-owners included (two owners are never strictly
/// ordered); the deferred last-owner rule still answers SSOWN, not SSESC.
#[sqlx::test(migrations = "../../../migrations")]
async fn owners_demote_anyone_while_an_active_owner_stays(pool: PgPool) {
    let acme = company(&pool, "ana@acme.test").await;
    let owner_role = system_role(&pool, &acme, "owner").await;
    let admin_role = custom_role(&pool, &acme, &CATALOG).await;
    let admin = member(&pool, &acme, &[admin_role]).await;
    let bia = member(&pool, &acme, &[owner_role]).await;

    let admin_demoted = unassign(&pool, &acme, acme.owner, admin, admin_role).await;
    let bia_demoted = unassign(&pool, &acme, acme.owner, bia, owner_role).await;
    assert_eq!((admin_demoted, bia_demoted), (None, None));

    let last = unassign(&pool, &acme, acme.owner, acme.owner, owner_role).await;
    assert_eq!(last.as_deref(), LAST_OWNER);
    let revenge = unassign(&pool, &acme, bia, acme.owner, owner_role).await;
    assert_eq!(revenge.as_deref(), ESCALATION);
}
