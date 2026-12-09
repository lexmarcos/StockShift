-- Lowering a user's permissions reaches only users strictly below the actor.
--
-- 0007 made a password reset need strictly more permissions than the target
-- holds, but a peer could still be taken over in two steps: strip their
-- roles (0006 allows it: they hold nothing beyond the actor), then reset
-- the now-lesser user. Every write that lowers someone else's effective
-- permissions now needs the same reach as a reset, judged on what the
-- target holds before the write. The paths, and why each is or isn't here:
--
--   * DELETE on user_roles (PATCH /users/{id} role_ids): always judged,
--     even for a role whose permissions the target also holds elsewhere.
--     Taking a role away from a named user is acting on them; refusing a
--     no-op removal on a peer costs nothing.
--   * DELETE on role_permissions (PATCH /roles/{id} permissions): judged
--     for every holder of the role but owners (they hold the catalog
--     implicitly and never lose anything). Also holders who get the
--     permission through another role: exempting them would read that other
--     role's rows, and two concurrent edits (strip p from role A, strip p
--     from role B, the peer holding p through both) would each see the other
--     role still carrying p and both pass, leaving the peer below the actor.
--     Judging every holder doesn't depend on any other row, so concurrency
--     can only make a check see more than the target ends up with (stricter).
--   * DELETE on roles: an assigned role is refused by the RESTRICT foreign
--     key (0006), so deleting a role lowers nobody.
--   * Disabling: permissions don't change (a disabled peer still can't be
--     demoted or reset), so it keeps the 0006 rule. Renames, enabling and
--     every INSERT only keep or raise.
--
-- Lowering yourself hands nothing over and stays allowed here (the API
-- refuses changing your own roles with a 409 anyway). Owners lower anyone,
-- co-owners included: two owners hold the same set, so a strict rule would
-- make an owner impossible to demote; owners can already reset co-owners
-- (0007), and the deferred last-owner trigger (SSOWN, 0006) still keeps one
-- active owner per company.
--
-- Rows are judged as each statement reaches them, so a write that first
-- raises the target and then lowers them in the same transaction is judged
-- on the raised set (stricter, never looser). The app removes before it adds
-- when replacing a set, so a swap is judged on the target as it was.
--
-- Same conventions as 0006/0007: BEFORE row triggers, app role only, actor
-- from app.user_id, SQLSTATE SSESC (403). No SECURITY DEFINER: under the
-- app role RLS keeps every lookup inside the actor's company.

-- ---------------------------------------------------------------------------
-- The reach shared by a reset (0007) and a demotion: owners reach everyone,
-- anyone else only users holding strictly fewer permissions. Self is the
-- caller's decision, so it isn't handled here.
-- ---------------------------------------------------------------------------
CREATE FUNCTION identity_assert_strictly_below(p_actor uuid, p_target uuid, p_action text)
RETURNS void
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public
AS $$
DECLARE
  v_actor_holds  text[];
  v_target_holds text[];
BEGIN
  IF identity_is_owner(p_actor) THEN
    RETURN;
  END IF;
  v_actor_holds := identity_user_permissions(p_actor);
  v_target_holds := identity_user_permissions(p_target);
  IF NOT (v_target_holds <@ v_actor_holds AND NOT v_actor_holds <@ v_target_holds) THEN
    RAISE EXCEPTION '% user % needs strictly more permissions than they hold', p_action, p_target
      USING ERRCODE = 'SSESC';
  END IF;
END
$$;

-- 0007's rule, now through the shared reach: no self reset, then strictly below.
CREATE OR REPLACE FUNCTION identity_assert_can_reset_password(p_actor uuid, p_target uuid)
RETURNS void
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public
AS $$
BEGIN
  IF p_actor = p_target THEN
    RAISE EXCEPTION 'your own password changes through /auth/password, not a reset'
      USING ERRCODE = 'SSESC';
  END IF;
  PERFORM identity_assert_strictly_below(p_actor, p_target, 'resetting the password of');
END
$$;

-- Lowering: yourself freely, anyone else only strictly below.
CREATE FUNCTION identity_assert_can_lower(p_actor uuid, p_target uuid) RETURNS void
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public
AS $$
BEGIN
  IF p_actor = p_target THEN
    RETURN;
  END IF;
  PERFORM identity_assert_strictly_below(p_actor, p_target, 'lowering the permissions of');
END
$$;

-- Holders of p_role whose permissions a removal from it may lower: all but
-- owners (they hold the catalog implicitly). Deliberately blind to other
-- roles (see the header: that exemption races).
CREATE FUNCTION identity_role_holders_lowered(p_role uuid)
RETURNS SETOF uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, public
AS $$
  SELECT ur.user_id FROM user_roles ur
  WHERE ur.role_id = p_role AND NOT identity_is_owner(ur.user_id)
$$;

-- ---------------------------------------------------------------------------
-- Triggers: 0006's checks, plus the demotion reach on DELETE.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION identity_guard_assignment() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  v_row user_roles;
  v_actor uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN v_row := OLD; ELSE v_row := NEW; END IF;
  IF current_user <> 'stockshift_app' THEN
    RETURN v_row;
  END IF;
  v_actor := identity_actor();
  PERFORM identity_assert_role_in_reach(v_actor, v_row.role_id);
  PERFORM identity_assert_outranks(v_actor, v_row.user_id);
  IF TG_OP = 'DELETE' THEN
    PERFORM identity_assert_can_lower(v_actor, v_row.user_id);
  END IF;
  RETURN v_row;
END
$$;

CREATE OR REPLACE FUNCTION identity_guard_role_permission() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  v_row role_permissions;
  v_actor uuid;
  v_holder uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN v_row := OLD; ELSE v_row := NEW; END IF;
  PERFORM identity_assert_role_permissions_editable(v_row.role_id);
  IF current_user <> 'stockshift_app' THEN
    RETURN v_row;
  END IF;
  v_actor := identity_actor();
  IF NOT ARRAY[v_row.permission] <@ identity_user_permissions(v_actor) THEN
    RAISE EXCEPTION 'you do not hold permission %', v_row.permission USING ERRCODE = 'SSESC';
  END IF;
  PERFORM identity_assert_role_in_reach(v_actor, v_row.role_id);
  IF TG_OP = 'DELETE' THEN
    FOR v_holder IN SELECT identity_role_holders_lowered(v_row.role_id) LOOP
      PERFORM identity_assert_can_lower(v_actor, v_holder);
    END LOOP;
  END IF;
  RETURN v_row;
END
$$;
