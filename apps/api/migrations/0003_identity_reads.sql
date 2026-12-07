-- The app role reads its own tenant's users (RLS still applies) for /auth/me
-- and, later, user management. Column-level on purpose: password_hash stays
-- reachable only through the auth_* SECURITY DEFINER functions. A test
-- asserts the app role is denied that column.
GRANT SELECT (id, tenant_id, email, display_name, status, must_change_password, created_at)
  ON users TO stockshift_app;
