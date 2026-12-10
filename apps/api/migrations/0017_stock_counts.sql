-- Stock counts (inventário): someone scans every unit they find in a store;
-- closing the count compares that with what the store should hold.
--
--   * one open count per store                       (partial unique index)
--   * scans only while the count is open; a scan is a unit code of the
--     company, once per count                         (trigger SSCNT, FK, PK)
--   * expected = units in stock in the store *now*: a sale or a transfer
--     during the count just changes the expectation. Closing records the
--     outcome line by line (found, missing, or scanned but other_store /
--     in_transit / sold / written_off), so a closed count reads the same
--     forever                                         (definer trigger)
--   * closing applies the choice in the same statement: missing units
--     written off as lost (one write-off naming the count) or kept; scanned
--     units in stock in another store moved here (count_adjusted) when
--     asked, but only from stores the closer can access: that statement
--     runs as the closer, under the store policy      (trigger)
--   * the unit guard lets a count write off only its missing units and move
--     only its other_store units, once, after closing (unit guard, SSUNT)
--   * closed counts are read-only                     (trigger SSCNT, grants)
--
--   SSCNT  count closed (scan after close, close twice) -> 409
--
-- Visibility: a count, its scans and lines belong to its store (0013's
-- policy). A scanned unit may be in a store the counter can't see; its
-- line still names code, variant, lot and why (the unit is in their hands),
-- read through inventory_count_lines(), never its store or history.

CREATE TABLE stock_counts (
  id                 uuid PRIMARY KEY,
  tenant_id          uuid NOT NULL REFERENCES tenants (id),
  store_id           uuid NOT NULL,
  idempotency_key    uuid NOT NULL,
  note               text CHECK (catalog_text_ok(note, 500, true)),
  status             text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  missing_resolution text CHECK (missing_resolution IN ('write_off', 'keep')),
  bring_here         boolean,
  created_by         uuid NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  closed_by          uuid,
  closed_at          timestamptz,
  CONSTRAINT stock_counts_closing_recorded
    CHECK ((status = 'closed') = (closed_at IS NOT NULL AND closed_by IS NOT NULL
                                  AND missing_resolution IS NOT NULL AND bring_here IS NOT NULL)),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, id, store_id),
  CONSTRAINT stock_counts_idempotency_key UNIQUE (tenant_id, idempotency_key),
  FOREIGN KEY (tenant_id, store_id) REFERENCES stores (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES users (tenant_id, id),
  FOREIGN KEY (tenant_id, closed_by) REFERENCES users (tenant_id, id)
);
CREATE UNIQUE INDEX stock_counts_one_open_key ON stock_counts (tenant_id, store_id)
  WHERE status = 'open';
CREATE INDEX stock_counts_listing_idx ON stock_counts (tenant_id, created_at DESC, id DESC);

-- A scan names the unit by its code: the composite foreign key accepts any
-- code of the company, also one in a store the counter can't see (it is
-- here, in their hands); an unknown code is refused.
CREATE TABLE stock_count_scans (
  tenant_id  uuid NOT NULL,
  count_id   uuid NOT NULL,
  store_id   uuid NOT NULL,
  code       text NOT NULL,
  scanned_by uuid NOT NULL,
  scanned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (count_id, code),
  FOREIGN KEY (tenant_id, count_id, store_id) REFERENCES stock_counts (tenant_id, id, store_id),
  CONSTRAINT stock_count_scans_unit_fkey FOREIGN KEY (tenant_id, code) REFERENCES units (tenant_id, code),
  FOREIGN KEY (tenant_id, scanned_by) REFERENCES users (tenant_id, id)
);

-- The outcome, recorded when the count closes.
CREATE TABLE stock_count_lines (
  tenant_id  uuid NOT NULL,
  count_id   uuid NOT NULL,
  store_id   uuid NOT NULL,
  code       text NOT NULL,
  unit_id    uuid NOT NULL,
  variant_id uuid NOT NULL,
  lot_id     uuid NOT NULL,
  place      text NOT NULL
             CHECK (place IN ('found', 'missing', 'other_store', 'in_transit', 'sold', 'written_off')),
  PRIMARY KEY (count_id, code),
  UNIQUE (count_id, unit_id),
  FOREIGN KEY (tenant_id, count_id, store_id) REFERENCES stock_counts (tenant_id, id, store_id),
  FOREIGN KEY (tenant_id, unit_id, code, variant_id, lot_id)
    REFERENCES units (tenant_id, id, code, variant_id, lot_id)
);

ALTER TABLE units ADD CONSTRAINT units_count_fkey FOREIGN KEY (tenant_id, count_id)
  REFERENCES stock_counts (tenant_id, id);
ALTER TABLE write_offs
  ADD CONSTRAINT write_offs_count_fkey FOREIGN KEY (tenant_id, count_id, store_id)
    REFERENCES stock_counts (tenant_id, id, store_id),
  ADD CONSTRAINT write_offs_count_loss CHECK (count_id IS NULL OR reason = 'lost');

-- ---------------------------------------------------------------------------
-- Lines of a count: every unit in stock in its store (found if scanned,
-- else missing) and every scanned unit that isn't (why). Live while open.
-- SECURITY DEFINER (scanned units may be in stores the counter can't see),
-- not executable by the app: only through inventory_count_lines() and the
-- closing trigger, both of which check the count first. Tenant by hand.
-- ---------------------------------------------------------------------------
CREATE FUNCTION inventory_count_live_lines(p_count uuid)
RETURNS TABLE (code text, unit_id uuid, variant_id uuid, lot_id uuid, place text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
  SELECT u.code, u.id, u.variant_id, u.lot_id,
         CASE WHEN s.code IS NULL THEN 'missing' ELSE 'found' END
  FROM stock_counts c
  JOIN units u ON u.tenant_id = c.tenant_id AND u.store_id = c.store_id AND u.status = 'in_stock'
  LEFT JOIN stock_count_scans s ON s.count_id = c.id AND s.code = u.code
  WHERE c.id = p_count AND c.tenant_id = current_tenant_id()
  UNION ALL
  SELECT u.code, u.id, u.variant_id, u.lot_id,
         CASE WHEN u.status = 'in_stock' THEN 'other_store' ELSE u.status END
  FROM stock_counts c
  JOIN stock_count_scans s ON s.count_id = c.id
  JOIN units u ON u.tenant_id = s.tenant_id AND u.code = s.code
  WHERE c.id = p_count AND c.tenant_id = current_tenant_id()
    AND NOT (u.status = 'in_stock' AND u.store_id = c.store_id)
$$;

ALTER FUNCTION inventory_count_live_lines(uuid) OWNER TO stockshift_auth;
REVOKE EXECUTE ON FUNCTION inventory_count_live_lines(uuid) FROM PUBLIC;

-- A count's lines for the acting user: none unless they can access its
-- store; recorded lines once closed, live ones while open.
CREATE FUNCTION inventory_count_lines(p_count uuid)
RETURNS TABLE (code text, unit_id uuid, variant_id uuid, lot_id uuid, place text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  v_status text;
BEGIN
  SELECT c.status INTO v_status FROM stock_counts c
  WHERE c.id = p_count AND c.tenant_id = current_tenant_id()
    AND c.store_id = ANY (inventory_actor_store_ids());
  IF v_status = 'open' THEN
    RETURN QUERY SELECT * FROM inventory_count_live_lines(p_count);
  ELSIF v_status = 'closed' THEN
    RETURN QUERY SELECT l.code, l.unit_id, l.variant_id, l.lot_id, l.place
                 FROM stock_count_lines l WHERE l.count_id = p_count;
  END IF;
END
$$;

ALTER FUNCTION inventory_count_lines(uuid) OWNER TO stockshift_auth;
REVOKE EXECUTE ON FUNCTION inventory_count_lines(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION inventory_count_lines(uuid) TO stockshift_app;
GRANT SELECT ON stock_counts, stock_count_scans, stock_count_lines TO stockshift_auth;
GRANT INSERT ON stock_count_lines TO stockshift_auth;

-- ---------------------------------------------------------------------------
-- Count documents: author stamped, store active; closing is the one
-- update, once, stamped.
-- ---------------------------------------------------------------------------
CREATE FUNCTION inventory_guard_count_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  NEW.created_by := inventory_actor();
  PERFORM inventory_assert_store_active(NEW.store_id);
  RETURN NEW;
END
$$;

CREATE TRIGGER stock_counts_guard_insert BEFORE INSERT ON stock_counts
  FOR EACH ROW EXECUTE FUNCTION inventory_guard_count_insert();

CREATE FUNCTION inventory_guard_count_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  IF OLD.status <> 'open' OR NEW.status <> 'closed' THEN
    RAISE EXCEPTION 'count % is already closed', OLD.id USING ERRCODE = 'SSCNT';
  END IF;
  NEW.closed_by := inventory_actor();
  NEW.closed_at := now();
  RETURN NEW;
END
$$;

CREATE TRIGGER stock_counts_guard_update BEFORE UPDATE ON stock_counts
  FOR EACH ROW EXECUTE FUNCTION inventory_guard_count_update();

-- AFTER triggers fire in name order: record the lines (a_), then apply (b_).
CREATE FUNCTION inventory_record_count_lines() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
BEGIN
  INSERT INTO stock_count_lines (tenant_id, count_id, store_id, code, unit_id, variant_id, lot_id, place)
  SELECT NEW.tenant_id, NEW.id, NEW.store_id, l.code, l.unit_id, l.variant_id, l.lot_id, l.place
  FROM inventory_count_live_lines(NEW.id) l;
  RETURN NULL;
END
$$;

ALTER FUNCTION inventory_record_count_lines() OWNER TO stockshift_auth;
REVOKE EXECUTE ON FUNCTION inventory_record_count_lines() FROM PUBLIC;

CREATE TRIGGER stock_counts_a_record_lines AFTER UPDATE OF status ON stock_counts
  FOR EACH ROW EXECUTE FUNCTION inventory_record_count_lines();

-- Applies the closer's choice. Not SECURITY DEFINER on purpose: it runs as
-- the closer, so the store policy limits "bring here" to units in stores
-- they can access; the others stay where they are and are only reported.
-- Units are locked in code order before the write-off is created, so a sale
-- racing the close can't leave an empty write-off.
CREATE FUNCTION inventory_settle_count() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  v_missing uuid[];
  v_write_off uuid;
BEGIN
  IF NEW.bring_here THEN
    UPDATE units u SET store_id = NEW.store_id, count_id = NEW.id
    FROM stock_count_lines l
    WHERE l.count_id = NEW.id AND l.place = 'other_store' AND u.id = l.unit_id
      AND u.status = 'in_stock' AND u.store_id <> NEW.store_id;
  END IF;
  IF NEW.missing_resolution <> 'write_off' THEN
    RETURN NULL;
  END IF;
  SELECT array_agg(locked.id) INTO v_missing FROM (
    SELECT u.id FROM units u JOIN stock_count_lines l ON l.unit_id = u.id
    WHERE l.count_id = NEW.id AND l.place = 'missing' AND u.status = 'in_stock'
      AND u.store_id = NEW.store_id
    ORDER BY u.code FOR UPDATE OF u) AS locked;
  IF v_missing IS NULL THEN
    RETURN NULL;
  END IF;
  v_write_off := uuidv7();
  INSERT INTO write_offs (id, tenant_id, store_id, idempotency_key, reason, count_id)
  VALUES (v_write_off, NEW.tenant_id, NEW.store_id, uuidv7(), 'lost', NEW.id);
  UPDATE units SET status = 'written_off', write_off_id = v_write_off WHERE id = ANY (v_missing);
  RETURN NULL;
END
$$;

CREATE TRIGGER stock_counts_b_settle AFTER UPDATE OF status ON stock_counts
  FOR EACH ROW EXECUTE FUNCTION inventory_settle_count();

-- Scans: only into an open count, locked FOR SHARE so a close (UPDATE)
-- waits for a scan in flight and a scan after it sees the count closed.
CREATE FUNCTION inventory_guard_count_scan() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  v_status text;
BEGIN
  SELECT status INTO v_status FROM stock_counts WHERE id = NEW.count_id FOR SHARE;
  IF v_status IS DISTINCT FROM 'open' THEN
    RAISE EXCEPTION 'count % is closed; scans are read-only', NEW.count_id USING ERRCODE = 'SSCNT';
  END IF;
  NEW.scanned_by := inventory_actor();
  RETURN NEW;
END
$$;

CREATE TRIGGER stock_count_scans_guard BEFORE INSERT ON stock_count_scans
  FOR EACH ROW EXECUTE FUNCTION inventory_guard_count_scan();

-- ---------------------------------------------------------------------------
-- The unit guard's count rules (replaces 0016's refusal): a count-made
-- write-off takes only that count's missing units, after it closed with
-- "write_off"; a count moves only its other_store units into its store,
-- after it closed with bring_here, once.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION inventory_assert_count_change(p_change text, o units, n units) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  v_count stock_counts;
  v_place text;
BEGIN
  IF p_change = 'write_off' THEN
    SELECT c.* INTO v_count FROM stock_counts c
    JOIN write_offs w ON w.count_id = c.id WHERE w.id = n.write_off_id;
    IF v_count.id IS NULL THEN
      RETURN;
    END IF;
  ELSIF p_change = 'move_by_count' THEN
    SELECT * INTO v_count FROM stock_counts WHERE id = n.count_id;
  ELSE
    RETURN;
  END IF;
  SELECT place INTO v_place FROM stock_count_lines WHERE count_id = v_count.id AND unit_id = o.id;
  IF p_change = 'write_off' AND v_count.status = 'closed' AND v_count.missing_resolution = 'write_off'
     AND v_place = 'missing' THEN
    RETURN;
  END IF;
  IF p_change = 'move_by_count' AND v_count.status = 'closed' AND v_count.bring_here
     AND v_count.store_id = n.store_id AND v_place = 'other_store'
     AND NOT EXISTS (SELECT 1 FROM unit_movements m WHERE m.unit_id = o.id
                     AND m.kind = 'count_adjusted' AND m.reference_id = v_count.id) THEN
    RETURN;
  END IF;
  RAISE EXCEPTION 'unit % is moved or written off by a count only as its closing decided', o.code
    USING ERRCODE = 'SSUNT';
END
$$;

-- A store with stock, an open transfer or an open count stays active.
CREATE OR REPLACE FUNCTION inventory_guard_store_archive() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.archived AND NOT OLD.archived
     AND EXISTS (SELECT 1 FROM units WHERE store_id = NEW.id AND status = 'in_stock') THEN
    RAISE EXCEPTION 'store % still has units in stock; write them off or move them first', NEW.name
      USING ERRCODE = 'SSSTA';
  END IF;
  IF NEW.archived AND NOT OLD.archived
     AND EXISTS (SELECT 1 FROM transfers WHERE status = 'in_transit'
                 AND NEW.id IN (from_store_id, to_store_id)) THEN
    RAISE EXCEPTION 'store % has an open transfer; complete it first', NEW.name
      USING ERRCODE = 'SSSTA';
  END IF;
  IF NEW.archived AND NOT OLD.archived
     AND EXISTS (SELECT 1 FROM stock_counts WHERE status = 'open' AND store_id = NEW.id) THEN
    RAISE EXCEPTION 'store % has an open count; close it first', NEW.name USING ERRCODE = 'SSSTA';
  END IF;
  RETURN NEW;
END
$$;

-- ---------------------------------------------------------------------------
-- RLS: the count's store (0013's policy) for counts, scans and lines.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['stock_counts', 'stock_count_scans', 'stock_count_lines'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', v_table);
    EXECUTE format('CREATE POLICY store_scope ON %I
                    USING (tenant_id = current_tenant_id()
                           AND store_id = ANY ((SELECT inventory_actor_store_ids())::uuid[]))
                    WITH CHECK (tenant_id = current_tenant_id()
                                AND store_id = ANY ((SELECT inventory_actor_store_ids())::uuid[]))', v_table);
  END LOOP;
END
$$;

-- ---------------------------------------------------------------------------
-- Grants: counts are created and closed; scans only added; lines and the
-- closing's effects are the triggers' alone.
-- ---------------------------------------------------------------------------
GRANT SELECT ON stock_counts, stock_count_scans, stock_count_lines TO stockshift_app;
GRANT INSERT (id, tenant_id, store_id, idempotency_key, note),
      UPDATE (status, missing_resolution, bring_here)
  ON stock_counts TO stockshift_app;
GRANT INSERT (tenant_id, count_id, store_id, code) ON stock_count_scans TO stockshift_app;
GRANT UPDATE (count_id) ON units TO stockshift_app;
GRANT INSERT (count_id) ON write_offs TO stockshift_app;
