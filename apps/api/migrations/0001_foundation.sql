-- Role every TenantTx switches to (SET LOCAL ROLE). NOLOGIN + NOBYPASSRLS:
-- it only exists to make RLS apply. Login roles get membership from infra.
-- The role is cluster-wide while sqlx::test runs this per database, in
-- parallel, so tolerate "already exists" from concurrent creators.
DO $$
BEGIN
  CREATE ROLE stockshift_app NOLOGIN NOBYPASSRLS;
EXCEPTION
  WHEN duplicate_object OR unique_violation THEN NULL;
END
$$;

GRANT USAGE ON SCHEMA public TO stockshift_app;

-- NULL when unset, so a policy compares against NULL and matches no row.
CREATE FUNCTION current_tenant_id() RETURNS uuid
LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('app.tenant_id', true), '')::uuid $$;

CREATE TABLE tenants (
  id         uuid PRIMARY KEY,
  name       text NOT NULL CHECK (length(btrim(name)) > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tenants
  USING (id = current_tenant_id())
  WITH CHECK (id = current_tenant_id());

-- Tenants are created by a platform admin flow (owner role), not by the app.
GRANT SELECT ON tenants TO stockshift_app;
