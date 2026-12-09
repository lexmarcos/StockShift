-- Auth hardening on top of 0006:
--   1. a password reset reaches only users strictly below the actor;
--   2. a login refuses to open a session when the password it verified was
--      replaced meanwhile (login racing a reset or a change);
--   3. replacing a password restarts the per-email login failure count;
--   4. the owner role's permissions are refused even when the requested set
--      changes no row (an empty list on a role without permission rows).
-- Same rules as before: SECURITY DEFINER only where the app role must not
-- hold the privilege (owner stockshift_auth, pinned search_path, no EXECUTE
-- for PUBLIC), SQLSTATEs SSESC (403) and SSROL (409).

-- ---------------------------------------------------------------------------
-- 1. Password reset: strictly below the actor.
--
-- 0006 lets an actor reset anyone who doesn't outrank them, peers included,
-- and a reset hands the actor the account (they learn the new password).
-- Owners are the top trust level and can already demote a co-owner before
-- resetting them, and with no self-service reset yet, a co-owner resetting
-- is the only recovery for a forgotten owner password: owners may reset
-- anyone but themselves. Disabling keeps the 0006 rule (peers allowed): it
-- hands over nothing, is undone by enabling, and peers can already strip
-- each other's roles, which harms no less.
-- ---------------------------------------------------------------------------
CREATE FUNCTION identity_assert_can_reset_password(p_actor uuid, p_target uuid) RETURNS void
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public
AS $$
DECLARE
  v_actor_holds  text[];
  v_target_holds text[];
BEGIN
  IF p_actor = p_target THEN
    RAISE EXCEPTION 'your own password changes through /auth/password, not a reset'
      USING ERRCODE = 'SSESC';
  END IF;
  IF identity_is_owner(p_actor) THEN
    RETURN;
  END IF;
  v_actor_holds := identity_user_permissions(p_actor);
  v_target_holds := identity_user_permissions(p_target);
  IF NOT (v_target_holds <@ v_actor_holds AND NOT v_actor_holds <@ v_target_holds) THEN
    RAISE EXCEPTION 'resetting the password of user % needs strictly more permissions than they hold',
      p_target USING ERRCODE = 'SSESC';
  END IF;
END
$$;

-- 0006's guard, plus the reset rule when the hash changes.
CREATE OR REPLACE FUNCTION identity_guard_user_write() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  v_actor uuid;
BEGIN
  IF current_user <> 'stockshift_app' THEN
    RETURN NEW;
  END IF;
  v_actor := identity_actor();
  -- Passwords the app writes are set by someone else: always temporary, so
  -- the sessions trigger ends the user's sessions and they must change it.
  IF NEW.must_change_password THEN
    NULL;
  ELSIF TG_OP = 'INSERT' THEN
    RAISE EXCEPTION 'a password set by the app must be temporary (must_change_password)'
      USING ERRCODE = 'SSESC';
  ELSIF NEW.password_hash IS DISTINCT FROM OLD.password_hash OR OLD.must_change_password THEN
    RAISE EXCEPTION 'a password set by the app must be temporary (must_change_password)'
      USING ERRCODE = 'SSESC';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    PERFORM identity_assert_outranks(v_actor, NEW.id);
    IF NEW.password_hash IS DISTINCT FROM OLD.password_hash THEN
      PERFORM identity_assert_can_reset_password(v_actor, NEW.id);
    END IF;
  END IF;
  RETURN NEW;
END
$$;

-- ---------------------------------------------------------------------------
-- 2. Login racing a password replacement.
--
-- The login verifies the password against the hash it read, then opens the
-- session; a reset (or change) committing in between would leave a session
-- opened with a password that no longer exists. The caller passes the hash
-- it verified, and the FOR SHARE row lock compares it: a login that waits
-- for a concurrent reset re-reads the row after the reset commits (READ
-- COMMITTED re-check) and finds a different hash, so it is refused with the
-- same P0002 as a disabled user (uniform 401). New signature, so the 0006
-- function is dropped: no unchecked overload stays callable.
-- ---------------------------------------------------------------------------
DROP FUNCTION auth_create_session(uuid, uuid, bytea, timestamptz);

CREATE FUNCTION auth_create_session(
  p_session_id    uuid,
  p_user_id       uuid,
  p_token_hash    bytea,
  p_expires_at    timestamptz,
  p_verified_hash text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
BEGIN
  PERFORM 1 FROM users u
  WHERE u.id = p_user_id AND u.status = 'active' AND u.password_hash = p_verified_hash
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'cannot open session: user % missing, not active or password replaced', p_user_id
      USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO sessions (id, tenant_id, user_id, token_hash, expires_at)
  SELECT p_session_id, u.tenant_id, u.id, p_token_hash, p_expires_at
  FROM users u
  WHERE u.id = p_user_id;
END
$$;

ALTER FUNCTION auth_create_session(uuid, uuid, bytea, timestamptz, text) OWNER TO stockshift_auth;
REVOKE EXECUTE ON FUNCTION auth_create_session(uuid, uuid, bytea, timestamptz, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_create_session(uuid, uuid, bytea, timestamptz, text) TO stockshift_app;

-- ---------------------------------------------------------------------------
-- 3. A new password restarts the per-email failure count.
--
-- The per-email limit stops guessing one password; guesses made against a
-- password that has since been replaced say nothing about the new one. So
-- failures count only after the password was last set, as they already
-- count only after the last success. A marker on the user, not a fake
-- "successful login" row: nobody logged in, and login_attempts stays a log
-- of attempts. Stamped by a trigger in the same transaction as the hash
-- (admin reset and auth_change_password alike; a refused reset rolls it
-- back). Not in the app role's column grants: it can neither read nor set
-- it. The per-IP count is untouched (one IP spraying many emails).
-- ---------------------------------------------------------------------------
ALTER TABLE users ADD COLUMN password_changed_at timestamptz NOT NULL DEFAULT now();

CREATE FUNCTION identity_stamp_password_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  NEW.password_changed_at := now();
  RETURN NEW;
END
$$;

CREATE TRIGGER users_stamp_password_change BEFORE UPDATE OF password_hash ON users
  FOR EACH ROW WHEN (NEW.password_hash IS DISTINCT FROM OLD.password_hash)
  EXECUTE FUNCTION identity_stamp_password_change();

-- Same signature as 0002, so owner and grants carry over. greatest()
-- ignores NULLs: no success yet, or an unknown email, just drop out.
CREATE OR REPLACE FUNCTION auth_login_failures(p_email text, p_ip inet, p_since timestamptz)
RETURNS TABLE (email_failures integer, ip_failures integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
  SELECT
    (SELECT count(*)::integer FROM login_attempts a
      WHERE a.email = lower(btrim(p_email)) AND NOT a.succeeded
        AND a.attempted_at > greatest(
          p_since,
          (SELECT max(s.attempted_at) FROM login_attempts s
            WHERE s.email = lower(btrim(p_email)) AND s.succeeded),
          (SELECT u.password_changed_at FROM users u
            WHERE u.email = lower(btrim(p_email))))),
    (SELECT count(*)::integer FROM login_attempts a
      WHERE a.ip = p_ip AND NOT a.succeeded AND a.attempted_at > p_since)
$$;

-- ---------------------------------------------------------------------------
-- 4. The owner role's permissions can't be edited, even by a no-op.
--
-- The owner role has no permission rows (it holds the catalog implicitly),
-- so replacing its set with an empty one changes no row and no row trigger
-- fires: the request would succeed doing nothing. The check moves into a
-- function the trigger calls and the app runs before replacing any role's
-- permissions, so both paths raise the same SSROL with the same message.
-- ---------------------------------------------------------------------------
CREATE FUNCTION identity_assert_role_permissions_editable(p_role uuid) RETURNS void
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM roles WHERE id = p_role AND system_key = 'owner') THEN
    RAISE EXCEPTION 'the owner role holds every permission; its permissions can''t be edited'
      USING ERRCODE = 'SSROL';
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION identity_guard_role_permission() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  v_row role_permissions;
  v_actor uuid;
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
  RETURN v_row;
END
$$;
