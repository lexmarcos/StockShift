-- Photo readings (catalog): a vision model reads a product photo to prefill
-- the new-product form. Each reading costs money, so a company gets a
-- limited number per hour. Nothing about the photo is stored: one row per
-- reading that passed the limit, for counting.
--
--   * at most p_limit readings per company in a window      (claim function)
--   * concurrent claims of one company can't overshoot      (advisory lock)
--   * old rows are deleted by the server's pruning task     (definer function)

CREATE TABLE photo_readings (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants (id),
  read_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX photo_readings_tenant_idx ON photo_readings (tenant_id, read_at);
-- Pruning deletes by age alone, across companies.
CREATE INDEX photo_readings_read_at_idx ON photo_readings (read_at);

ALTER TABLE photo_readings ENABLE ROW LEVEL SECURITY;
ALTER TABLE photo_readings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON photo_readings
  USING (tenant_id = current_tenant_id())
  WITH CHECK (tenant_id = current_tenant_id());

-- The app counts and records its own company's readings; it never edits or
-- deletes them (a deleted row would be a free reading).
GRANT SELECT, INSERT (tenant_id) ON photo_readings TO stockshift_app;
GRANT SELECT, DELETE ON photo_readings TO stockshift_auth;

-- Records one reading for the current company unless p_limit readings
-- already happened after p_since; returns whether it was recorded. Invoker
-- rights: runs as the app role inside a TenantTx, under RLS. Same shape as
-- auth_claim_signup_attempt (0005): the per-company transaction lock makes
-- count + insert atomic, and each statement of a READ COMMITTED plpgsql
-- function takes a new snapshot, so a claim that waited sees the one it
-- waited for. A refused reading is not recorded. STRICT: a NULL argument
-- answers NULL, never "allowed".
CREATE FUNCTION catalog_claim_photo_reading(p_since timestamptz, p_limit integer)
RETURNS boolean
LANGUAGE plpgsql STRICT SET search_path = pg_catalog, public
AS $$
DECLARE
  v_tenant uuid := current_tenant_id();
BEGIN
  IF v_tenant IS NULL THEN
    RAISE EXCEPTION 'catalog_claim_photo_reading needs app.tenant_id';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('photo_readings:' || v_tenant::text, 0));
  IF (SELECT count(*) FROM photo_readings r
      WHERE r.tenant_id = v_tenant AND r.read_at > p_since) >= p_limit THEN
    RETURN false;
  END IF;
  INSERT INTO photo_readings (tenant_id) VALUES (v_tenant);
  RETURN true;
END
$$;

-- Deletes every company's readings older than p_before. Runs outside any
-- tenant (the server's pruning task), so it is SECURITY DEFINER, owned by
-- stockshift_auth (BYPASSRLS) like auth_prune_attempts. Never anything
-- younger than the limit's window (1 hour), whatever p_before says: the app
-- role can call it, and wiping the window would hand out free readings.
CREATE FUNCTION catalog_prune_photo_readings(p_before timestamptz)
RETURNS bigint
LANGUAGE sql STRICT SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
  WITH gone AS (
    DELETE FROM photo_readings
    WHERE read_at < least(p_before, now() - interval '1 hour')
    RETURNING 1
  )
  SELECT count(*) FROM gone
$$;

ALTER FUNCTION catalog_prune_photo_readings(timestamptz) OWNER TO stockshift_auth;

REVOKE EXECUTE ON FUNCTION
  catalog_claim_photo_reading(timestamptz, integer),
  catalog_prune_photo_readings(timestamptz)
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
  catalog_claim_photo_reading(timestamptz, integer),
  catalog_prune_photo_readings(timestamptz)
TO stockshift_app;
