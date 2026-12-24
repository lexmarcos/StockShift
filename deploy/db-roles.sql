-- The server's login role, run by the `db-roles` service of compose.yaml as the
-- owner after every migration. Idempotent: it also applies a new password.
--
-- Roles in production:
--   stockshift_owner  superuser login (POSTGRES_USER): migrations only.
--   stockshift_app    NOLOGIN NOBYPASSRLS, created by migration 0001; every
--                     transaction does SET LOCAL ROLE to it, so RLS applies.
--   stockshift_auth   NOLOGIN BYPASSRLS, created by migration 0002; owns the
--                     SECURITY DEFINER functions. Nobody logs in as it or is
--                     a member of it.
--   stockshift_api    the server's login: no superuser, no BYPASSRLS, only a
--                     member of stockshift_app (apps/api/CLAUDE.md: "the app
--                     connects with a role without BYPASSRLS; only migrations
--                     use the owner role").

-- Re-runs print "already a member" otherwise.
SET client_min_messages = warning;

\getenv app_password DB_APP_PASSWORD
\if :{?app_password}
\else
  \warn 'DB_APP_PASSWORD is not set'
  \quit 1
\endif

SELECT NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'stockshift_api') AS create_role \gset
\if :create_role
  CREATE ROLE stockshift_api LOGIN;
\endif

-- Re-asserted every time, in case someone changed it by hand.
ALTER ROLE stockshift_api WITH LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION INHERIT
  PASSWORD :'app_password';

-- SET for the SET LOCAL ROLE of every transaction; INHERIT so a query outside
-- one (the health check's SELECT 1) has the same rights and no more.
GRANT stockshift_app TO stockshift_api WITH INHERIT TRUE, SET TRUE;

-- Membership in anything else (stockshift_auth above all) is a mistake: undo it.
DO $$
DECLARE
  granted record;
BEGIN
  FOR granted IN
    SELECT g.rolname
    FROM pg_auth_members m
    JOIN pg_roles g ON g.oid = m.roleid
    WHERE m.member = 'stockshift_api'::regrole AND g.rolname <> 'stockshift_app'
  LOOP
    EXECUTE format('REVOKE %I FROM stockshift_api', granted.rolname);
  END LOOP;
END
$$;
