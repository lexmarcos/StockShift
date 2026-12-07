-- Signup rate limit per client IP, and retention for every auth attempt table.
--
-- Same pre-tenant rules as 0002: the attempt tables have RLS forced with no
-- policy (only stockshift_auth, BYPASSRLS, reaches them), and the app role
-- touches them only through the SECURITY DEFINER functions below.

-- Own table instead of a "kind" column on login_attempts: login rows need an
-- email and a success flag, and the 0002 login counters would have to learn
-- to skip signup rows. Here every row is one attempt that passed the limit.
CREATE TABLE signup_attempts (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ip           inet NOT NULL,
  attempted_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX signup_attempts_ip_idx ON signup_attempts (ip, attempted_at);
-- Pruning deletes by age alone; without these it scans the whole table.
CREATE INDEX signup_attempts_attempted_at_idx ON signup_attempts (attempted_at);
CREATE INDEX login_attempts_attempted_at_idx ON login_attempts (attempted_at);

ALTER TABLE signup_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE signup_attempts FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, DELETE ON signup_attempts TO stockshift_auth;
GRANT DELETE ON login_attempts TO stockshift_auth;

-- Records one signup attempt from p_ip unless p_limit attempts already
-- happened after p_since; returns whether it was recorded. A refused attempt
-- is not recorded, so a client that waits Retry-After gets in even if it kept
-- knocking meanwhile. The per-IP transaction lock makes count + insert
-- atomic: concurrent requests from one IP can't all slip under the limit.
-- STRICT: a NULL argument returns NULL, which the caller can't read as
-- "allowed" (fail closed).
CREATE FUNCTION auth_claim_signup_attempt(p_ip inet, p_since timestamptz, p_limit integer)
RETURNS boolean
LANGUAGE plpgsql STRICT SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('signup_attempts:' || p_ip::text, 0));
  IF (SELECT count(*) FROM signup_attempts a
      WHERE a.ip = p_ip AND a.attempted_at > p_since) >= p_limit THEN
    RETURN false;
  END IF;
  INSERT INTO signup_attempts (ip) VALUES (p_ip);
  RETURN true;
END
$$;

-- Deletes login and signup attempts older than p_before. The limits only
-- look back minutes to an hour; the caller keeps a margin on top (retention
-- is a Rust constant, compile-time checked to exceed every window).
CREATE FUNCTION auth_prune_attempts(p_before timestamptz)
RETURNS TABLE (login_deleted bigint, signup_deleted bigint)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
  WITH login AS (
    DELETE FROM login_attempts WHERE attempted_at < p_before RETURNING 1
  ),
  signup AS (
    DELETE FROM signup_attempts WHERE attempted_at < p_before RETURNING 1
  )
  SELECT (SELECT count(*) FROM login), (SELECT count(*) FROM signup)
$$;

ALTER FUNCTION auth_claim_signup_attempt(inet, timestamptz, integer) OWNER TO stockshift_auth;
ALTER FUNCTION auth_prune_attempts(timestamptz) OWNER TO stockshift_auth;

REVOKE EXECUTE ON FUNCTION
  auth_claim_signup_attempt(inet, timestamptz, integer),
  auth_prune_attempts(timestamptz)
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
  auth_claim_signup_attempt(inet, timestamptz, integer),
  auth_prune_attempts(timestamptz)
TO stockshift_app;
