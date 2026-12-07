-- User and role management (auth slice 2).
--
-- Managers work through TenantTx (stockshift_app, RLS forced), so these are
-- plain column-level grants: RLS keeps every statement inside the caller's
-- company. SECURITY DEFINER would bypass RLS and have to re-implement tenant
-- filtering by hand, so it is used only where the app role must not get the
-- privilege at all (revoking sessions).
--
-- The rules below are triggers, so they hold for every write path, not just
-- the Rust use cases:
--   * every company keeps at least one active owner (all roles, deferred);
--   * the owner role is immutable, default roles can't be deleted;
--   * no privilege escalation by the app role: the acting user
--     (app.user_id, set by TenantTx) can only grant, revoke or edit what
--     they hold, and only act on users who don't outrank them;
--   * a password the app role writes is temporary, and issuing one, or
--     disabling a user, ends that user's sessions.
--
-- Errors use project SQLSTATEs so the API maps them without parsing text:
--   SSESC  would escalate privileges            -> 403
--   SSOWN  company would lose its last owner    -> 409
--   SSROL  protected role (owner / default)     -> 409

-- ---------------------------------------------------------------------------
-- Grants. password_hash stays unreadable (0003): it is writable only, and
-- the CHECK still accepts nothing but argon2id hashes.
-- ---------------------------------------------------------------------------
GRANT INSERT (id, tenant_id, email, display_name, password_hash, must_change_password)
  ON users TO stockshift_app;
GRANT UPDATE (display_name, status, password_hash, must_change_password)
  ON users TO stockshift_app;
-- system_key is neither insertable nor updatable: only auth_signup creates
-- default roles, so the app can't mint a second "owner".
GRANT SELECT, DELETE ON roles TO stockshift_app;
GRANT INSERT (id, tenant_id, name), UPDATE (name) ON roles TO stockshift_app;
GRANT SELECT, INSERT, DELETE ON role_permissions, user_roles TO stockshift_app;

-- Deleting an assigned role used to cascade and silently strip it from its
-- users. Now it fails (23001 restrict_violation) and the API answers 409:
-- unassign first.
ALTER TABLE user_roles DROP CONSTRAINT user_roles_tenant_id_role_id_fkey;
ALTER TABLE user_roles ADD CONSTRAINT user_roles_tenant_id_role_id_fkey
  FOREIGN KEY (tenant_id, role_id) REFERENCES roles (tenant_id, id) ON DELETE RESTRICT;

CREATE INDEX user_roles_role_idx ON user_roles (tenant_id, role_id);

-- ---------------------------------------------------------------------------
-- Who holds what. SECURITY INVOKER: under the app role RLS limits them to
-- the caller's company. Same definition as auth_resolve_session.
-- ---------------------------------------------------------------------------
CREATE FUNCTION identity_is_owner(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM user_roles ur
    JOIN roles r ON r.tenant_id = ur.tenant_id AND r.id = ur.role_id
    WHERE ur.user_id = p_user AND r.system_key = 'owner'
  )
$$;

-- Owner = the whole catalog (implicit, like auth_resolve_session).
CREATE FUNCTION identity_user_permissions(p_user uuid) RETURNS text[]
LANGUAGE sql STABLE SET search_path = pg_catalog, public
AS $$
  SELECT CASE WHEN identity_is_owner(p_user)
    THEN ARRAY(SELECT code FROM permissions)
    ELSE ARRAY(
      SELECT DISTINCT rp.permission FROM user_roles ur
      JOIN role_permissions rp ON rp.tenant_id = ur.tenant_id AND rp.role_id = ur.role_id
      WHERE ur.user_id = p_user)
  END
$$;

CREATE FUNCTION identity_role_permissions(p_role uuid) RETURNS text[]
LANGUAGE sql STABLE SET search_path = pg_catalog, public
AS $$
  SELECT ARRAY(SELECT permission FROM role_permissions WHERE role_id = p_role)
$$;

-- ---------------------------------------------------------------------------
-- Escalation guard. Applies only to the app role: definer functions
-- (signup) and migrations act for nobody. The actor comes from app.user_id,
-- which TenantTx sets from the session; missing = refuse (fail closed).
-- BEFORE triggers on purpose: an AFTER trigger would see the change itself,
-- so a user granting a role (or a permission) to themselves would already
-- "hold" it when the check runs.
-- ---------------------------------------------------------------------------
CREATE FUNCTION identity_actor() RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public
AS $$
DECLARE
  v_actor uuid := nullif(current_setting('app.user_id', true), '')::uuid;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'identity change without an acting user (app.user_id unset)'
      USING ERRCODE = 'SSESC';
  END IF;
  RETURN v_actor;
END
$$;

-- Owner role: only owners grant or revoke it, whatever permissions the actor
-- holds (it has no role_permissions rows, so a subset test alone would pass).
-- Other roles: the actor must hold every permission the role carries.
CREATE FUNCTION identity_assert_role_in_reach(p_actor uuid, p_role uuid) RETURNS void
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM roles WHERE id = p_role AND system_key = 'owner')
     AND NOT identity_is_owner(p_actor) THEN
    RAISE EXCEPTION 'only an owner can grant or revoke the owner role' USING ERRCODE = 'SSESC';
  END IF;
  IF NOT identity_role_permissions(p_role) <@ identity_user_permissions(p_actor) THEN
    RAISE EXCEPTION 'role % carries permissions you do not hold', p_role USING ERRCODE = 'SSESC';
  END IF;
END
$$;

-- Acting on a user (rename, disable, enable, reset password, change roles)
-- needs the actor to outrank or equal them: a manager resetting an owner's
-- password would otherwise take over the owner's account.
CREATE FUNCTION identity_assert_outranks(p_actor uuid, p_target uuid) RETURNS void
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public
AS $$
BEGIN
  IF p_actor = p_target THEN
    RETURN;
  END IF;
  IF identity_is_owner(p_target) AND NOT identity_is_owner(p_actor) THEN
    RAISE EXCEPTION 'only an owner can manage an owner' USING ERRCODE = 'SSESC';
  END IF;
  IF NOT identity_user_permissions(p_target) <@ identity_user_permissions(p_actor) THEN
    RAISE EXCEPTION 'user % holds permissions you do not hold', p_target USING ERRCODE = 'SSESC';
  END IF;
END
$$;

CREATE FUNCTION identity_guard_user_write() RETURNS trigger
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
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER users_guard_write BEFORE INSERT OR UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION identity_guard_user_write();

CREATE FUNCTION identity_guard_assignment() RETURNS trigger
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
  RETURN v_row;
END
$$;

CREATE TRIGGER user_roles_guard_write BEFORE INSERT OR DELETE ON user_roles
  FOR EACH ROW EXECUTE FUNCTION identity_guard_assignment();

-- The owner holds every permission implicitly: listing some would be a lie.
-- For everyone else: add or remove only permissions you hold, on roles
-- whose permissions you hold.
CREATE FUNCTION identity_guard_role_permission() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  v_row role_permissions;
  v_actor uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN v_row := OLD; ELSE v_row := NEW; END IF;
  IF EXISTS (SELECT 1 FROM roles WHERE id = v_row.role_id AND system_key = 'owner') THEN
    RAISE EXCEPTION 'the owner role holds every permission; its permissions can''t be edited'
      USING ERRCODE = 'SSROL';
  END IF;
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

CREATE TRIGGER role_permissions_guard_write BEFORE INSERT OR DELETE ON role_permissions
  FOR EACH ROW EXECUTE FUNCTION identity_guard_role_permission();

-- Owner role: no rename, no delete (system_key itself has no UPDATE grant).
-- Default roles: renamable and editable, never deleted, so system_key stays
-- a stable anchor for later migrations that extend the defaults.
-- BEFORE: these must win over the RESTRICT foreign key (the owner role is
-- always assigned), and a delete's cascade to role_permissions runs as the
-- table owner, so the permission guard can't judge it: the reach check for
-- rename and delete happens here.
CREATE FUNCTION identity_guard_role() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  IF OLD.system_key = 'owner' THEN
    RAISE EXCEPTION 'the owner role can''t be renamed or deleted' USING ERRCODE = 'SSROL';
  END IF;
  IF TG_OP = 'DELETE' AND OLD.system_key IS NOT NULL THEN
    RAISE EXCEPTION 'default role % can''t be deleted', OLD.name USING ERRCODE = 'SSROL';
  END IF;
  IF current_user = 'stockshift_app' THEN
    PERFORM identity_assert_role_in_reach(identity_actor(), OLD.id);
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER roles_guard_write BEFORE UPDATE OR DELETE ON roles
  FOR EACH ROW EXECUTE FUNCTION identity_guard_role();

-- ---------------------------------------------------------------------------
-- Every company keeps at least one active owner. Deferred: the end state of
-- the transaction counts, not intermediate steps. Every role, not just the
-- app's: no write path may orphan a company.
--
-- Concurrency: two transactions each removing one of the last two owners
-- would each still see the other's owner (uncommitted) and both pass. The
-- per-company advisory lock serializes the check up to commit; the count is
-- a separate statement after the lock, so under READ COMMITTED it sees what
-- the previous holder committed. REPEATABLE READ and SERIALIZABLE keep the
-- transaction's first snapshot, which may predate the other's commit, so
-- anything but READ COMMITTED is refused.
-- Deferred triggers run last, after every row lock the transaction takes, so
-- holding this lock never waits on a row: no lock-order deadlock.
-- ---------------------------------------------------------------------------
CREATE FUNCTION identity_require_active_owner() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  v_tenant uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN v_tenant := OLD.tenant_id; ELSE v_tenant := NEW.tenant_id; END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'owner changes need READ COMMITTED isolation, not %',
      current_setting('transaction_isolation')
      USING ERRCODE = 'SSOWN';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('tenant_owners:' || v_tenant::text, 0));
  IF NOT EXISTS (
    SELECT 1 FROM users u
    JOIN user_roles ur ON ur.tenant_id = u.tenant_id AND ur.user_id = u.id
    JOIN roles r ON r.tenant_id = ur.tenant_id AND r.id = ur.role_id
    WHERE u.tenant_id = v_tenant AND u.status = 'active' AND r.system_key = 'owner'
  ) THEN
    RAISE EXCEPTION 'company % must keep at least one active owner', v_tenant
      USING ERRCODE = 'SSOWN';
  END IF;
  RETURN NULL;
END
$$;

CREATE CONSTRAINT TRIGGER users_keep_an_owner AFTER UPDATE OF status OR DELETE ON users
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION identity_require_active_owner();

CREATE CONSTRAINT TRIGGER user_roles_keep_an_owner AFTER UPDATE OR DELETE ON user_roles
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION identity_require_active_owner();

-- ---------------------------------------------------------------------------
-- Disabling a user, or issuing them a temporary password, ends every
-- session they have: revoked rows, so re-enabling doesn't revive them. The
-- app role has no access to sessions, hence SECURITY DEFINER (audited rules:
-- owner stockshift_auth, pinned search_path, no EXECUTE for PUBLIC). It can
-- only run as a trigger and touches only the triggering user's sessions.
-- auth_change_password clears must_change_password, so a user replacing
-- their own password keeps the session they did it from.
-- ---------------------------------------------------------------------------
CREATE FUNCTION identity_end_sessions_on_lockout() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
BEGIN
  IF (OLD.status = 'active' AND NEW.status <> 'active')
     OR (NEW.must_change_password AND NEW.password_hash IS DISTINCT FROM OLD.password_hash) THEN
    UPDATE sessions SET revoked_at = now()
    WHERE tenant_id = NEW.tenant_id AND user_id = NEW.id AND revoked_at IS NULL;
  END IF;
  RETURN NULL;
END
$$;

ALTER FUNCTION identity_end_sessions_on_lockout() OWNER TO stockshift_auth;
REVOKE EXECUTE ON FUNCTION identity_end_sessions_on_lockout() FROM PUBLIC;

CREATE TRIGGER users_end_sessions_on_lockout AFTER UPDATE OF status, password_hash ON users
  FOR EACH ROW EXECUTE FUNCTION identity_end_sessions_on_lockout();

-- A login racing a disable: the disable's trigger revokes the sessions it
-- can see, but a session inserted by a login that commits while the disable
-- is still open is invisible to it, and would come back on re-enable.
-- Inserting a session doesn't conflict with a status update (FOR KEY SHARE
-- vs FOR NO KEY UPDATE), so the 0002 function never waited. Locking the user
-- FOR SHARE does: the login waits for the disable to commit, then re-reads
-- the row (READ COMMITTED re-check) and refuses. Same signature, owner and
-- grants (CREATE OR REPLACE keeps them).
CREATE OR REPLACE FUNCTION auth_create_session(
  p_session_id uuid,
  p_user_id    uuid,
  p_token_hash bytea,
  p_expires_at timestamptz
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
BEGIN
  PERFORM 1 FROM users u WHERE u.id = p_user_id AND u.status = 'active' FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'cannot open session: user % missing or not active', p_user_id
      USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO sessions (id, tenant_id, user_id, token_hash, expires_at)
  SELECT p_session_id, u.tenant_id, u.id, p_token_hash, p_expires_at
  FROM users u
  WHERE u.id = p_user_id;
END
$$;
