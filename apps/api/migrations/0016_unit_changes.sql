-- The unit life cycle as named changes, for transfers (0015) and counts
-- (0017): the unit guard classifies every update into one change and checks
-- its context; the movement trigger records it with its reference; a
-- transfer's lines follow their units. Replaces 0014's status-pair rule.
--
-- Errors: SSUNT (a change outside the life cycle, or without its context) -> 409.

-- ---------------------------------------------------------------------------
-- The unit life cycle, as named changes (mirrored by
-- inventory_domain::UnitChange, test-checked change by change):
--   sell             in_stock    -> sold         same store
--   write_off        in_stock    -> written_off  same store (a write-off of it)
--   send             in_stock    -> in_transit   into an open transfer from its store
--   receive          in_transit  -> in_stock     at the destination, transfer open
--   return           in_transit  -> in_stock     at the origin, transfer completed with "return"
--   lose_in_transit  in_transit  -> written_off  at the origin, transfer completed with "lost"
--   return_sale      sold        -> in_stock     same store
--   move_by_count    in_stock    -> in_stock     into another store, by a closed count (0017)
-- Anything else is refused (written_off is final; nothing repeats).
-- Replaces 0014's status-pair rule (inventory_unit_transition_allowed).
-- ---------------------------------------------------------------------------
CREATE FUNCTION inventory_unit_change(o units, n units) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, public
AS $$
  SELECT CASE
    WHEN o.status = 'in_stock' AND n.status = 'sold' THEN 'sell'
    WHEN o.status = 'in_stock' AND n.status = 'written_off' THEN 'write_off'
    WHEN o.status = 'in_stock' AND n.status = 'in_transit' THEN 'send'
    WHEN o.status = 'in_transit' AND n.status = 'in_stock' AND n.store_id = t.to_store_id THEN 'receive'
    WHEN o.status = 'in_transit' AND n.status = 'in_stock' AND n.store_id = t.from_store_id THEN 'return'
    WHEN o.status = 'in_transit' AND n.status = 'written_off' THEN 'lose_in_transit'
    WHEN o.status = 'sold' AND n.status = 'in_stock' THEN 'return_sale'
    WHEN o.status = 'in_stock' AND n.status = 'in_stock'
         AND n.store_id IS DISTINCT FROM o.store_id THEN 'move_by_count'
  END
  FROM (SELECT 1) AS one LEFT JOIN transfers t ON t.id = o.transfer_id
$$;

-- A unit's transfer, locked FOR SHARE: sending into it waits for (and then
-- sees) a completion, so nothing is left in transit in a completed
-- transfer. SECURITY DEFINER: a row lock on transfers needs its UPDATE
-- policy (destination only), and the origin's people send. Tenant by hand.
CREATE FUNCTION inventory_lock_transfer(p_transfer uuid)
RETURNS TABLE (status text, from_store_id uuid, to_store_id uuid, missing_resolution text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
BEGIN
  RETURN QUERY
  SELECT t.status, t.from_store_id, t.to_store_id, t.missing_resolution FROM transfers t
  WHERE t.id = p_transfer AND t.tenant_id = current_tenant_id() FOR SHARE;
END
$$;

ALTER FUNCTION inventory_lock_transfer(uuid) OWNER TO stockshift_auth;
REVOKE EXECUTE ON FUNCTION inventory_lock_transfer(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION inventory_lock_transfer(uuid) TO stockshift_app;
GRANT UPDATE (status) ON transfers TO stockshift_auth;

CREATE FUNCTION inventory_assert_transfer_change(p_change text, o units, n units) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  v_transfer record;
  v_write_off_transfer uuid;
BEGIN
  -- Only a send locks the transfer. The others already hold the unit's row
  -- lock (taken before BEFORE triggers fire), while receive and complete
  -- lock the transfer first: locking it here too would invert that order and
  -- could deadlock, e.g. a write-off attempt on a unit in transit racing a
  -- receipt. They serialize on the unit row instead, and only the unit's own
  -- side can see its transfer.
  IF p_change = 'send' THEN
    SELECT * INTO v_transfer FROM inventory_lock_transfer(n.transfer_id);
  ELSE
    SELECT t.status, t.from_store_id, t.to_store_id, t.missing_resolution INTO v_transfer
    FROM transfers t WHERE t.id = n.transfer_id;
  END IF;
  IF p_change = 'send' AND (n.transfer_id IS NOT DISTINCT FROM o.transfer_id
      OR v_transfer.status IS DISTINCT FROM 'in_transit'
      OR v_transfer.from_store_id IS DISTINCT FROM o.store_id) THEN
    RAISE EXCEPTION 'unit % can be sent only from its store, in an open transfer from there', o.code
      USING ERRCODE = 'SSUNT';
  END IF;
  IF p_change = 'receive' AND v_transfer.status IS DISTINCT FROM 'in_transit' THEN
    RAISE EXCEPTION 'unit % can''t be received: its transfer is completed', o.code USING ERRCODE = 'SSUNT';
  END IF;
  IF p_change IN ('return', 'lose_in_transit') AND (v_transfer.status IS DISTINCT FROM 'completed'
      OR v_transfer.missing_resolution IS DISTINCT FROM
         CASE p_change WHEN 'return' THEN 'return' ELSE 'lost' END) THEN
    RAISE EXCEPTION 'unit % goes back or is lost only when its transfer is completed that way', o.code
      USING ERRCODE = 'SSUNT';
  END IF;
  IF p_change = 'lose_in_transit' THEN
    SELECT transfer_id INTO v_write_off_transfer FROM write_offs WHERE id = n.write_off_id;
    IF n.store_id IS DISTINCT FROM v_transfer.from_store_id
       OR v_write_off_transfer IS DISTINCT FROM o.transfer_id THEN
      RAISE EXCEPTION 'unit % lost in transit is written off by its transfer, at the origin', o.code
        USING ERRCODE = 'SSUNT';
    END IF;
  END IF;
END
$$;

-- Counts arrive in 0017, which replaces this: until then nothing is moved
-- or written off by a count.
CREATE FUNCTION inventory_assert_count_change(p_change text, o units, n units) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  IF p_change = 'move_by_count' OR n.count_id IS NOT NULL THEN
    RAISE EXCEPTION 'unit % changes store only through a transfer or a count', o.code
      USING ERRCODE = 'SSUNT';
  END IF;
END
$$;

CREATE FUNCTION inventory_assert_unit_change(p_change text, o units, n units) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  v_write_off_transfer uuid;
BEGIN
  IF p_change IS NULL THEN
    RAISE EXCEPTION 'unit % can''t go from % to %', o.code, o.status, n.status USING ERRCODE = 'SSUNT';
  END IF;
  IF p_change IN ('sell', 'write_off', 'return_sale') AND n.store_id IS DISTINCT FROM o.store_id THEN
    RAISE EXCEPTION 'unit % changes store only through a transfer or a count', o.code
      USING ERRCODE = 'SSUNT';
  END IF;
  IF n.transfer_id IS DISTINCT FROM o.transfer_id AND p_change <> 'send'
     OR n.count_id IS DISTINCT FROM o.count_id AND p_change <> 'move_by_count' THEN
    RAISE EXCEPTION 'unit % keeps its transfer and count references', o.code USING ERRCODE = 'SSUNT';
  END IF;
  IF p_change = 'write_off' THEN
    SELECT transfer_id INTO v_write_off_transfer FROM write_offs WHERE id = n.write_off_id;
    IF v_write_off_transfer IS NOT NULL THEN
      RAISE EXCEPTION 'unit % is in stock: a transfer writes off only units lost in transit', o.code
        USING ERRCODE = 'SSUNT';
    END IF;
  END IF;
  IF p_change IN ('send', 'receive', 'return', 'lose_in_transit') THEN
    PERFORM inventory_assert_transfer_change(p_change, o, n);
  END IF;
  IF p_change IN ('write_off', 'move_by_count') THEN
    PERFORM inventory_assert_count_change(p_change, o, n);
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION inventory_guard_unit() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'in_stock' OR NEW.store_id IS DISTINCT FROM
        (SELECT store_id FROM stock_entries WHERE id = NEW.entry_id)
        OR NEW.transfer_id IS NOT NULL OR NEW.count_id IS NOT NULL THEN
      RAISE EXCEPTION 'unit % must be received in stock, in its entry''s store', NEW.code
        USING ERRCODE = 'SSUNT';
    END IF;
  ELSE
    PERFORM inventory_assert_unit_change(inventory_unit_change(OLD, NEW), OLD, NEW);
  END IF;
  IF NEW.status = 'in_stock' THEN
    PERFORM inventory_assert_store_active(NEW.store_id);
  END IF;
  RETURN NEW;
END
$$;

DROP FUNCTION inventory_unit_transition_allowed(text, text);

-- ---------------------------------------------------------------------------
-- Movements, per named change. from_store: where the unit was, or the
-- origin it left from while in transit; to_store: where it is, or the
-- destination it is headed to. Reference: the entry, the write-off, or the
-- transfer / count that moved or wrote it off.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION inventory_record_movement() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  v_change text;
  v_transfer transfers;
  v_write_off write_offs;
  v_ref_kind text;
  v_ref uuid;
  v_note text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT note INTO v_note FROM stock_entries WHERE id = NEW.entry_id;
    INSERT INTO unit_movements (tenant_id, unit_id, kind, by_user, to_store, reference_kind,
                                reference_id, note)
    VALUES (NEW.tenant_id, NEW.id, 'received', inventory_actor(), NEW.store_id, 'entry',
            NEW.entry_id, v_note);
    RETURN NULL;
  END IF;
  IF OLD.status IS NOT DISTINCT FROM NEW.status AND OLD.store_id IS NOT DISTINCT FROM NEW.store_id THEN
    RETURN NULL;
  END IF;
  v_change := inventory_unit_change(OLD, NEW);
  SELECT * INTO v_transfer FROM transfers WHERE id = NEW.transfer_id;
  SELECT * INTO v_write_off FROM write_offs WHERE id = NEW.write_off_id;
  IF v_change IN ('write_off', 'lose_in_transit') THEN
    v_ref_kind := CASE WHEN v_write_off.transfer_id IS NOT NULL THEN 'transfer'
                       WHEN v_write_off.count_id IS NOT NULL THEN 'count' ELSE 'write_off' END;
    v_ref := coalesce(v_write_off.transfer_id, v_write_off.count_id, v_write_off.id);
  ELSIF v_change IN ('send', 'receive', 'return') THEN
    v_ref_kind := 'transfer'; v_ref := NEW.transfer_id; v_note := v_transfer.note;
  ELSIF v_change = 'move_by_count' THEN
    v_ref_kind := 'count'; v_ref := NEW.count_id;
  ELSIF v_change IS NULL THEN
    RAISE EXCEPTION 'no movement kind for unit % going from % to %', NEW.code, OLD.status, NEW.status
      USING ERRCODE = 'SSUNT';
  END IF;
  INSERT INTO unit_movements (tenant_id, unit_id, kind, by_user, from_store, to_store,
                              reference_kind, reference_id, reason, note)
  VALUES (NEW.tenant_id, NEW.id,
          CASE v_change WHEN 'sell' THEN 'sold' WHEN 'write_off' THEN 'written_off'
                        WHEN 'send' THEN 'transferred_out' WHEN 'receive' THEN 'transferred_in'
                        WHEN 'return' THEN 'transfer_returned' WHEN 'lose_in_transit' THEN 'written_off'
                        WHEN 'return_sale' THEN 'returned' WHEN 'move_by_count' THEN 'count_adjusted' END,
          inventory_actor(),
          CASE WHEN OLD.status = 'in_transit' THEN v_transfer.from_store_id ELSE OLD.store_id END,
          CASE WHEN NEW.status = 'in_transit' THEN v_transfer.to_store_id
               WHEN NEW.status = 'in_stock' THEN NEW.store_id END,
          v_ref_kind, v_ref, v_write_off.reason, coalesce(v_note, v_write_off.note));
  RETURN NULL;
END
$$;

-- ---------------------------------------------------------------------------
-- Transfer lines follow their unit: inserted when it is sent, settled when
-- it arrives, goes back or is lost. SECURITY DEFINER: the app role can't
-- write lines at all. Tenant: the unit's own.
-- ---------------------------------------------------------------------------
CREATE FUNCTION inventory_track_transfer_line() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  v_change text := inventory_unit_change(OLD, NEW);
BEGIN
  IF v_change = 'send' THEN
    INSERT INTO transfer_units (tenant_id, transfer_id, unit_id, code, variant_id, lot_id)
    VALUES (NEW.tenant_id, NEW.transfer_id, NEW.id, NEW.code, NEW.variant_id, NEW.lot_id);
  ELSIF v_change IN ('receive', 'return', 'lose_in_transit') THEN
    UPDATE transfer_units
    SET state = CASE v_change WHEN 'receive' THEN 'received' WHEN 'return' THEN 'returned' ELSE 'lost' END
    WHERE tenant_id = NEW.tenant_id AND transfer_id = OLD.transfer_id AND unit_id = NEW.id
      AND state = 'in_transit';
  END IF;
  RETURN NULL;
END
$$;

ALTER FUNCTION inventory_track_transfer_line() OWNER TO stockshift_auth;
REVOKE EXECUTE ON FUNCTION inventory_track_transfer_line() FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE (state) ON transfer_units TO stockshift_auth;
GRANT SELECT ON lots TO stockshift_auth;

CREATE TRIGGER units_track_transfer_line AFTER UPDATE OF status, store_id ON units
  FOR EACH ROW EXECUTE FUNCTION inventory_track_transfer_line();
