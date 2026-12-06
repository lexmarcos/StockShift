-- Identity: users, roles, permissions, sessions, login attempts.
--
-- Tenant tables follow the 0001 rules: RLS enabled + forced, composite FKs
-- with tenant_id. Signup, login and session resolution happen BEFORE the
-- tenant is known, so they can't run inside a TenantTx. They go through the
-- SECURITY DEFINER functions below, owned by stockshift_auth: the only role
-- that bypasses RLS, and it cannot log in. The app role gets EXECUTE on those
-- functions and no direct access to users/sessions/login_attempts.

-- Cluster-wide role; sqlx::test runs this per database in parallel, so
-- tolerate concurrent creators (same pattern as stockshift_app in 0001).
DO $$
BEGIN
  CREATE ROLE stockshift_auth NOLOGIN BYPASSRLS;
EXCEPTION
  WHEN duplicate_object OR unique_violation THEN NULL;
END
$$;

GRANT USAGE ON SCHEMA public TO stockshift_auth;

-- Closed permission catalog. Mirrors the Rust `Permission` enum; a test fails
-- when they drift. Global (no tenant), readable by everyone.
CREATE TABLE permissions (
  code text PRIMARY KEY CHECK (code ~ '^[a-z_]+\.[a-z_]+$')
);

INSERT INTO permissions (code) VALUES
  ('users.manage'),
  ('roles.manage');

CREATE TABLE users (
  id                   uuid PRIMARY KEY,
  tenant_id            uuid NOT NULL REFERENCES tenants (id),
  -- One user = one company, so email is unique system-wide. Stored
  -- normalized; the CHECK makes un-normalized writes impossible.
  email                text NOT NULL UNIQUE
                       CHECK (email = lower(btrim(email)) AND email ~ '^[^@\s]+@[^@\s]+$'),
  display_name         text NOT NULL CHECK (length(btrim(display_name)) > 0),
  -- Only argon2id hashes can ever be stored: a plaintext password fails here.
  password_hash        text NOT NULL CHECK (password_hash LIKE '$argon2id$%'),
  status               text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  must_change_password boolean NOT NULL DEFAULT false,
  created_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

CREATE TABLE roles (
  id         uuid PRIMARY KEY,
  tenant_id  uuid NOT NULL REFERENCES tenants (id),
  name       text NOT NULL CHECK (length(btrim(name)) > 0),
  -- Default roles every company starts with. 'owner' implicitly holds every
  -- permission (see auth_resolve_session), so new permissions need no backfill.
  system_key text CHECK (system_key IN ('owner', 'manager', 'stock_operator', 'seller')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, name),
  UNIQUE (tenant_id, system_key)
);

CREATE TABLE role_permissions (
  tenant_id  uuid NOT NULL,
  role_id    uuid NOT NULL,
  permission text NOT NULL REFERENCES permissions (code),
  PRIMARY KEY (role_id, permission),
  FOREIGN KEY (tenant_id, role_id) REFERENCES roles (tenant_id, id) ON DELETE CASCADE
);

-- Warehouse scope arrives with the warehouses module; until then every
-- assignment applies to all warehouses.
CREATE TABLE user_roles (
  tenant_id uuid NOT NULL,
  user_id   uuid NOT NULL,
  role_id   uuid NOT NULL,
  PRIMARY KEY (user_id, role_id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, role_id) REFERENCES roles (tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE sessions (
  id           uuid PRIMARY KEY,
  tenant_id    uuid NOT NULL,
  user_id      uuid NOT NULL,
  -- SHA-256 of the cookie token; the token itself is never stored.
  token_hash   bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  revoked_at   timestamptz,
  CHECK (expires_at > created_at),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE
);

-- Pre-tenant by nature (the email may not even exist), so no tenant_id.
-- RLS is forced with no policy: only stockshift_auth (BYPASSRLS) reaches it.
CREATE TABLE login_attempts (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email        text NOT NULL,
  ip           inet,
  succeeded    boolean NOT NULL,
  attempted_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX login_attempts_email_idx ON login_attempts (email, attempted_at);
CREATE INDEX login_attempts_ip_idx ON login_attempts (ip, attempted_at);

-- RLS everywhere (the audit test fails on any table without it).
ALTER TABLE permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE permissions FORCE ROW LEVEL SECURITY;
CREATE POLICY catalog_read ON permissions FOR SELECT USING (true);

ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON users
  USING (tenant_id = current_tenant_id()) WITH CHECK (tenant_id = current_tenant_id());

ALTER TABLE roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE roles FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON roles
  USING (tenant_id = current_tenant_id()) WITH CHECK (tenant_id = current_tenant_id());

ALTER TABLE role_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE role_permissions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON role_permissions
  USING (tenant_id = current_tenant_id()) WITH CHECK (tenant_id = current_tenant_id());

ALTER TABLE user_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_roles FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON user_roles
  USING (tenant_id = current_tenant_id()) WITH CHECK (tenant_id = current_tenant_id());

ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE sessions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sessions
  USING (tenant_id = current_tenant_id()) WITH CHECK (tenant_id = current_tenant_id());

ALTER TABLE login_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE login_attempts FORCE ROW LEVEL SECURITY;

-- Table privileges. The app role reads only the permission catalog for now;
-- user/role management (slice 2) adds tenant-scoped grants.
GRANT SELECT ON permissions TO stockshift_app, stockshift_auth;
GRANT SELECT, INSERT ON tenants TO stockshift_auth;
GRANT SELECT, INSERT, UPDATE ON users TO stockshift_auth;
GRANT SELECT, INSERT ON roles, role_permissions, user_roles TO stockshift_auth;
GRANT SELECT, INSERT, UPDATE ON sessions TO stockshift_auth;
GRANT SELECT, INSERT ON login_attempts TO stockshift_auth;

-- ---------------------------------------------------------------------------
-- Pre-tenant functions. Every one: SECURITY DEFINER, owner stockshift_auth,
-- pinned search_path, no EXECUTE for PUBLIC, EXECUTE for stockshift_app.
-- A test audits all SECURITY DEFINER functions for exactly these properties.
-- ---------------------------------------------------------------------------

-- Creates a company with its default roles, the owner user and the first
-- session, atomically. Duplicate email raises unique_violation (23505).
CREATE FUNCTION auth_signup(
  p_tenant_id     uuid,
  p_tenant_name   text,
  p_user_id       uuid,
  p_email         text,
  p_display_name  text,
  p_password_hash text,
  p_session_id    uuid,
  p_token_hash    bytea,
  p_expires_at    timestamptz
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  v_owner_role   uuid := uuidv7();
  v_manager_role uuid := uuidv7();
BEGIN
  INSERT INTO tenants (id, name) VALUES (p_tenant_id, p_tenant_name);

  INSERT INTO roles (id, tenant_id, name, system_key) VALUES
    (v_owner_role,   p_tenant_id, 'Dono',                'owner'),
    (v_manager_role, p_tenant_id, 'Gerente',             'manager'),
    (uuidv7(),       p_tenant_id, 'Operador de estoque', 'stock_operator'),
    (uuidv7(),       p_tenant_id, 'Vendedor',            'seller');

  INSERT INTO role_permissions (tenant_id, role_id, permission)
    VALUES (p_tenant_id, v_manager_role, 'users.manage');

  INSERT INTO users (id, tenant_id, email, display_name, password_hash)
    VALUES (p_user_id, p_tenant_id, lower(btrim(p_email)), p_display_name, p_password_hash);

  INSERT INTO user_roles (tenant_id, user_id, role_id)
    VALUES (p_tenant_id, p_user_id, v_owner_role);

  INSERT INTO sessions (id, tenant_id, user_id, token_hash, expires_at)
    VALUES (p_session_id, p_tenant_id, p_user_id, p_token_hash, p_expires_at);
END
$$;

-- Credentials for a login attempt. Returns no row for an unknown email;
-- the caller must still spend a hash verification (timing).
CREATE FUNCTION auth_find_login(p_email text)
RETURNS TABLE (
  user_id              uuid,
  tenant_id            uuid,
  password_hash        text,
  status               text,
  must_change_password boolean
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
  SELECT u.id, u.tenant_id, u.password_hash, u.status, u.must_change_password
  FROM users u
  WHERE u.email = lower(btrim(p_email))
$$;

-- Opens a session for an ACTIVE user after a successful password check.
CREATE FUNCTION auth_create_session(
  p_session_id uuid,
  p_user_id    uuid,
  p_token_hash bytea,
  p_expires_at timestamptz
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
BEGIN
  INSERT INTO sessions (id, tenant_id, user_id, token_hash, expires_at)
  SELECT p_session_id, u.tenant_id, u.id, p_token_hash, p_expires_at
  FROM users u
  WHERE u.id = p_user_id AND u.status = 'active';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'cannot open session: user % missing or not active', p_user_id
      USING ERRCODE = 'P0002';
  END IF;
END
$$;

-- Turns a cookie token hash into who is calling and what they may do.
-- No row = not authenticated (unknown, revoked, expired, idle > 7 days, or
-- user disabled). Touches last_seen_at at most once a minute.
CREATE FUNCTION auth_resolve_session(p_token_hash bytea)
RETURNS TABLE (
  session_id           uuid,
  user_id              uuid,
  tenant_id            uuid,
  must_change_password boolean,
  permissions          text[]
)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
  WITH live AS (
    SELECT s.id, s.user_id, s.tenant_id, s.last_seen_at, u.must_change_password
    FROM sessions s
    JOIN users u ON u.tenant_id = s.tenant_id AND u.id = s.user_id
    WHERE s.token_hash = p_token_hash
      AND s.revoked_at IS NULL
      AND s.expires_at > now()
      AND s.last_seen_at > now() - interval '7 days'
      AND u.status = 'active'
  ),
  touched AS (
    UPDATE sessions SET last_seen_at = now()
    WHERE id IN (SELECT id FROM live WHERE last_seen_at < now() - interval '1 minute')
  )
  SELECT
    live.id,
    live.user_id,
    live.tenant_id,
    live.must_change_password,
    CASE
      WHEN EXISTS (
        SELECT 1 FROM user_roles ur
        JOIN roles r ON r.tenant_id = ur.tenant_id AND r.id = ur.role_id
        WHERE ur.tenant_id = live.tenant_id AND ur.user_id = live.user_id
          AND r.system_key = 'owner'
      )
      THEN ARRAY(SELECT code FROM permissions ORDER BY code)
      ELSE ARRAY(
        SELECT DISTINCT rp.permission
        FROM user_roles ur
        JOIN role_permissions rp ON rp.tenant_id = ur.tenant_id AND rp.role_id = ur.role_id
        WHERE ur.tenant_id = live.tenant_id AND ur.user_id = live.user_id
        ORDER BY rp.permission
      )
    END
  FROM live
$$;

CREATE FUNCTION auth_revoke_session(p_token_hash bytea) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
  UPDATE sessions SET revoked_at = now()
  WHERE token_hash = p_token_hash AND revoked_at IS NULL
$$;

CREATE FUNCTION auth_record_login_attempt(p_email text, p_ip inet, p_succeeded boolean)
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
  INSERT INTO login_attempts (email, ip, succeeded)
  VALUES (lower(btrim(p_email)), p_ip, p_succeeded)
$$;

-- Failures inside the window. Per email they reset on a successful login;
-- per IP they don't (one IP spraying many emails is the attack).
CREATE FUNCTION auth_login_failures(p_email text, p_ip inet, p_since timestamptz)
RETURNS TABLE (email_failures integer, ip_failures integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
  SELECT
    (SELECT count(*)::integer FROM login_attempts a
      WHERE a.email = lower(btrim(p_email)) AND NOT a.succeeded
        AND a.attempted_at > greatest(p_since, coalesce(
          (SELECT max(s.attempted_at) FROM login_attempts s
            WHERE s.email = lower(btrim(p_email)) AND s.succeeded),
          '-infinity'::timestamptz))),
    (SELECT count(*)::integer FROM login_attempts a
      WHERE a.ip = p_ip AND NOT a.succeeded AND a.attempted_at > p_since)
$$;

ALTER FUNCTION auth_signup(uuid, text, uuid, text, text, text, uuid, bytea, timestamptz) OWNER TO stockshift_auth;
ALTER FUNCTION auth_find_login(text) OWNER TO stockshift_auth;
ALTER FUNCTION auth_create_session(uuid, uuid, bytea, timestamptz) OWNER TO stockshift_auth;
ALTER FUNCTION auth_resolve_session(bytea) OWNER TO stockshift_auth;
ALTER FUNCTION auth_revoke_session(bytea) OWNER TO stockshift_auth;
ALTER FUNCTION auth_record_login_attempt(text, inet, boolean) OWNER TO stockshift_auth;
ALTER FUNCTION auth_login_failures(text, inet, timestamptz) OWNER TO stockshift_auth;

REVOKE EXECUTE ON FUNCTION
  auth_signup(uuid, text, uuid, text, text, text, uuid, bytea, timestamptz),
  auth_find_login(text),
  auth_create_session(uuid, uuid, bytea, timestamptz),
  auth_resolve_session(bytea),
  auth_revoke_session(bytea),
  auth_record_login_attempt(text, inet, boolean),
  auth_login_failures(text, inet, timestamptz)
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
  auth_signup(uuid, text, uuid, text, text, text, uuid, bytea, timestamptz),
  auth_find_login(text),
  auth_create_session(uuid, uuid, bytea, timestamptz),
  auth_resolve_session(bytea),
  auth_revoke_session(bytea),
  auth_record_login_attempt(text, inet, boolean),
  auth_login_failures(text, inet, timestamptz)
TO stockshift_app;
