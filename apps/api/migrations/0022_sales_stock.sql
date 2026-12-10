-- Sales, stock side (the tables are 0021's): the unit guard learns the sell
-- and return_sale rules, a returned unit marks its sale line, movements name
-- the sale, and a count's bring_here locks units in code order. Rules and
-- lock order: see 0021's header.

-- ---------------------------------------------------------------------------
-- The unit guard's sale rules (0016's function, plus the sale reference):
-- sell only into a live sale of the unit's store, not expired on the sale's
-- date; return_sale only once that sale is cancelled; sale_id changes only
-- with those two. Reads the sale without locking it: making a sale created
-- the row, cancelling locked it first (see the lock order above).
-- ---------------------------------------------------------------------------
CREATE FUNCTION inventory_assert_sale_change(p_change text, o units, n units) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  v_sale record;
  v_expires date;
BEGIN
  IF p_change = 'return_sale' THEN
    IF (SELECT status FROM sales WHERE id = o.sale_id) IS DISTINCT FROM 'cancelled' THEN
      RAISE EXCEPTION 'unit % goes back to stock only when its sale is cancelled', o.code
        USING ERRCODE = 'SSUNT';
    END IF;
    RETURN;
  END IF;
  SELECT s.status, s.store_id, s.sold_at INTO v_sale FROM sales s WHERE s.id = n.sale_id;
  IF v_sale.status IS DISTINCT FROM 'completed' OR v_sale.store_id IS DISTINCT FROM o.store_id THEN
    RAISE EXCEPTION 'unit % is sold only by a live sale of its store', o.code USING ERRCODE = 'SSUNT';
  END IF;
  SELECT expires_on INTO v_expires FROM lots WHERE id = o.lot_id;
  IF v_expires < inventory_local_date(v_sale.sold_at) THEN
    RAISE EXCEPTION 'unit % expired on %; it can''t be sold', o.code, v_expires
      USING ERRCODE = 'SSUNT';
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION inventory_assert_unit_change(p_change text, o units, n units) RETURNS void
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
     OR n.count_id IS DISTINCT FROM o.count_id AND p_change <> 'move_by_count'
     OR n.sale_id IS DISTINCT FROM o.sale_id AND p_change NOT IN ('sell', 'return_sale') THEN
    RAISE EXCEPTION 'unit % keeps its transfer, count and sale references', o.code
      USING ERRCODE = 'SSUNT';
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
  IF p_change IN ('sell', 'return_sale') THEN
    PERFORM inventory_assert_sale_change(p_change, o, n);
  END IF;
END
$$;

-- A sold line is marked returned when its unit goes back to stock.
-- SECURITY DEFINER: the app role can't update lines at all.
CREATE FUNCTION sales_return_line() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
BEGIN
  IF inventory_unit_change(OLD, NEW) = 'return_sale' THEN
    UPDATE sale_lines SET state = 'returned'
    WHERE tenant_id = NEW.tenant_id AND sale_id = OLD.sale_id AND unit_id = NEW.id AND state = 'sold';
  END IF;
  RETURN NULL;
END
$$;

ALTER FUNCTION sales_return_line() OWNER TO stockshift_auth;
REVOKE EXECUTE ON FUNCTION sales_return_line() FROM PUBLIC;
GRANT SELECT, UPDATE (state) ON sale_lines TO stockshift_auth;

CREATE TRIGGER units_return_sale_line AFTER UPDATE OF status ON units
  FOR EACH ROW EXECUTE FUNCTION sales_return_line();

-- ---------------------------------------------------------------------------
-- Movements (0016's function, plus the sale reference): sold and returned
-- name their sale; the note is the sale's note, or the cancellation reason.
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
  ELSIF v_change IN ('sell', 'return_sale') THEN
    v_ref_kind := 'sale'; v_ref := coalesce(NEW.sale_id, OLD.sale_id);
    SELECT CASE v_change WHEN 'sell' THEN s.note ELSE s.cancel_reason END INTO v_note
    FROM sales s WHERE s.id = v_ref;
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

GRANT SELECT ON sales TO stockshift_auth;

-- ---------------------------------------------------------------------------
-- Closing a count with bring_here locks the units it moves in code order
-- before updating them, and both its locks are FOR NO KEY UPDATE (see the
-- lock order above; 0017's function otherwise unchanged), so a sale (or a
-- write-off) of two of them, which locks the same way, queues instead of
-- deadlocking.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION inventory_settle_count() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  v_missing uuid[];
  v_write_off uuid;
BEGIN
  IF NEW.bring_here THEN
    PERFORM 1 FROM units u JOIN stock_count_lines l ON l.unit_id = u.id
    WHERE l.count_id = NEW.id AND l.place = 'other_store' AND u.status = 'in_stock'
      AND u.store_id <> NEW.store_id
    ORDER BY u.code FOR NO KEY UPDATE OF u;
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
    ORDER BY u.code FOR NO KEY UPDATE OF u) AS locked;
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
