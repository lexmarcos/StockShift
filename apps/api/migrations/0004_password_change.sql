-- Password change (POST /auth/password), same rules as the 0002 functions.
--
-- Keyed by the caller's session token hash, not by a user id: the app role
-- can't read sessions, so it can only change the password of the user whose
-- live session it was handed. Liveness comes from auth_resolve_session itself,
-- so "which sessions count as live" has a single definition.
--
-- p_expected_hash is the hash the caller verified the current password
-- against. The update only applies while it's still the stored one: a change
-- that committed in between (argon2 takes a while) makes this one fail
-- instead of silently overwriting it.
--
-- Returns false when the stored hash moved; raises P0002 when the session is
-- no longer live (revoked, expired, idle, user disabled).
CREATE FUNCTION auth_change_password(
  p_token_hash    bytea,
  p_expected_hash text,
  p_new_hash      text
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  v_session_id uuid;
  v_user_id    uuid;
  v_tenant_id  uuid;
BEGIN
  SELECT s.session_id, s.user_id, s.tenant_id
    INTO v_session_id, v_user_id, v_tenant_id
  FROM auth_resolve_session(p_token_hash) s;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'cannot change password: session is not live' USING ERRCODE = 'P0002';
  END IF;

  UPDATE users SET password_hash = p_new_hash, must_change_password = false
  WHERE tenant_id = v_tenant_id AND id = v_user_id AND password_hash = p_expected_hash;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  -- Every other session of this user ends; the caller's stays, so changing
  -- the password doesn't log the user out of the device they did it on.
  UPDATE sessions SET revoked_at = now()
  WHERE tenant_id = v_tenant_id AND user_id = v_user_id
    AND id <> v_session_id AND revoked_at IS NULL;

  RETURN true;
END
$$;

ALTER FUNCTION auth_change_password(bytea, text, text) OWNER TO stockshift_auth;
REVOKE EXECUTE ON FUNCTION auth_change_password(bytea, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_change_password(bytea, text, text) TO stockshift_app;
