-- Transfers between stores, confirmed on arrival.
--
-- A transfer sends units from its origin: they leave stock (in_transit, no
-- store) and stay in transit until someone with access to the destination
-- receives them there, one by one. Completing the transfer settles what
-- never arrived: back in stock at the origin ("return") or written off as
-- lost. Every rule is a constraint, a trigger or a policy, so every write
-- path obeys it; the inventory module maps the SQLSTATEs:
--   * origin <> destination, both active (and locked) when it is created;
--     a store with an open transfer can't be archived    (CHECK, SSSTA)
--   * a transfer has 1..200 units                         (deferred, SSQTY)
--   * a unit is sent only from the transfer's origin while it is open; it
--     arrives only at the destination while the transfer is open; it goes
--     back to the origin or is lost only when the transfer is completed
--     that way                                            (unit guard, SSUNT)
--   * completing: once, and only if nothing is left in transit, which the
--     completion itself settles                           (triggers, SSTRF / SSTRM)
--   * each unit's line in the transfer (in_transit, received, returned,
--     lost) is written only by a trigger from the unit's own change, so it
--     can't disagree with the unit; a unit is in transit in one transfer at
--     most                                                (trigger + unique index)
-- Visibility (extends 0013's store scope): a transfer, its lines and its
-- units in transit are visible to users of the origin or the destination.
-- Only the destination's users move units in transit; only the origin's
-- users send.
--
--   SSTRF  transfer already completed / not completable   -> 409
--   SSTRM  units still in transit and no `missing` given   -> 422
--
-- Store names: a company's store names are readable by every member through
-- inventory_store_directory(), so a transfer and a unit's history can name
-- the other store. Stock stays scoped.

-- ---------------------------------------------------------------------------
-- Store directory: id, name and archived flag of every store of the actor's
-- company. SECURITY DEFINER (stores are scoped by RLS): filtered by
-- current_tenant_id() by hand; no tenant or no acting user -> nothing.
-- ---------------------------------------------------------------------------
CREATE FUNCTION inventory_store_directory()
RETURNS TABLE (id uuid, name text, archived boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
  SELECT s.id, s.name, s.archived FROM stores s
  WHERE s.tenant_id = current_tenant_id()
    AND nullif(current_setting('app.user_id', true), '') IS NOT NULL
$$;

ALTER FUNCTION inventory_store_directory() OWNER TO stockshift_auth;
REVOKE EXECUTE ON FUNCTION inventory_store_directory() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION inventory_store_directory() TO stockshift_app;

-- ---------------------------------------------------------------------------
-- Transfers.
-- ---------------------------------------------------------------------------
CREATE TABLE transfers (
  id                 uuid PRIMARY KEY,
  tenant_id          uuid NOT NULL REFERENCES tenants (id),
  from_store_id      uuid NOT NULL,
  to_store_id        uuid NOT NULL,
  idempotency_key    uuid NOT NULL,
  note               text CHECK (catalog_text_ok(note, 500, true)),
  status             text NOT NULL DEFAULT 'in_transit' CHECK (status IN ('in_transit', 'completed')),
  -- What happened to the units still in transit at completion.
  missing_resolution text CHECK (missing_resolution IN ('return', 'lost')),
  created_by         uuid NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  completed_by       uuid,
  completed_at       timestamptz,
  CONSTRAINT transfers_distinct_stores CHECK (from_store_id <> to_store_id),
  CONSTRAINT transfers_completion_stamped
    CHECK ((status = 'completed') = (completed_at IS NOT NULL AND completed_by IS NOT NULL)),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, id, from_store_id),
  CONSTRAINT transfers_idempotency_key UNIQUE (tenant_id, idempotency_key),
  FOREIGN KEY (tenant_id, from_store_id) REFERENCES stores (tenant_id, id),
  FOREIGN KEY (tenant_id, to_store_id) REFERENCES stores (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES users (tenant_id, id),
  FOREIGN KEY (tenant_id, completed_by) REFERENCES users (tenant_id, id)
);
CREATE INDEX transfers_listing_idx ON transfers (tenant_id, created_at DESC, id DESC);
CREATE INDEX transfers_open_idx ON transfers (tenant_id, from_store_id, to_store_id)
  WHERE status = 'in_transit';

-- The unit's current (in transit) or last transfer. Kept after arrival: it
-- is how the guard and the movement trigger know which transfer a unit in
-- transit belongs to. count_id: the count that last moved it into another
-- store (its foreign key and rules come with counts, 0016).
ALTER TABLE units ADD COLUMN transfer_id uuid, ADD COLUMN count_id uuid,
  ADD CONSTRAINT units_transfer_fkey FOREIGN KEY (tenant_id, transfer_id)
    REFERENCES transfers (tenant_id, id),
  ADD CONSTRAINT units_in_transit_has_transfer CHECK (status <> 'in_transit' OR transfer_id IS NOT NULL),
  -- What a transfer line copies (code, variant, lot never change).
  ADD CONSTRAINT units_line_facts_key UNIQUE (tenant_id, id, code, variant_id, lot_id);
CREATE INDEX units_transfer_idx ON units (tenant_id, transfer_id) WHERE transfer_id IS NOT NULL;

-- One line per unit sent. Code, variant and lot are copied (the composite
-- foreign key keeps them equal to the unit's) so both sides can read the
-- transfer after the unit has left their scope.
CREATE TABLE transfer_units (
  tenant_id   uuid NOT NULL,
  transfer_id uuid NOT NULL,
  unit_id     uuid NOT NULL,
  code        text NOT NULL,
  variant_id  uuid NOT NULL,
  lot_id      uuid NOT NULL,
  state       text NOT NULL DEFAULT 'in_transit'
              CHECK (state IN ('in_transit', 'received', 'returned', 'lost')),
  PRIMARY KEY (transfer_id, unit_id),
  FOREIGN KEY (tenant_id, transfer_id) REFERENCES transfers (tenant_id, id),
  FOREIGN KEY (tenant_id, unit_id, code, variant_id, lot_id)
    REFERENCES units (tenant_id, id, code, variant_id, lot_id),
  FOREIGN KEY (tenant_id, lot_id, variant_id) REFERENCES lots (tenant_id, id, variant_id)
);
CREATE UNIQUE INDEX transfer_units_one_open_key ON transfer_units (tenant_id, unit_id)
  WHERE state = 'in_transit';
CREATE INDEX transfer_units_code_idx ON transfer_units (transfer_id, code);

-- Write-offs a completion makes for units lost in transit: of the origin
-- (where a written-off unit stays), naming the transfer.
-- count_id: the count whose closing wrote the units off (0016).
ALTER TABLE write_offs ADD COLUMN transfer_id uuid, ADD COLUMN count_id uuid,
  ADD CONSTRAINT write_offs_one_source CHECK (transfer_id IS NULL OR count_id IS NULL),
  ADD CONSTRAINT write_offs_transfer_fkey FOREIGN KEY (tenant_id, transfer_id, store_id)
    REFERENCES transfers (tenant_id, id, from_store_id),
  ADD CONSTRAINT write_offs_transfer_loss CHECK (transfer_id IS NULL OR reason = 'lost');
CREATE INDEX write_offs_transfer_idx ON write_offs (tenant_id, transfer_id) WHERE transfer_id IS NOT NULL;

-- Movement kinds: a unit back at its origin because the transfer was
-- completed with "return".
ALTER TABLE unit_movements DROP CONSTRAINT unit_movements_kind_check,
  ADD CONSTRAINT unit_movements_kind_check
    CHECK (kind IN ('received', 'written_off', 'transferred_out', 'transferred_in',
                    'transfer_returned', 'sold', 'returned', 'count_adjusted'));

-- ---------------------------------------------------------------------------
-- A store must exist and be active to take stock or a transfer: now
-- SECURITY DEFINER (tenant filtered by hand), because a transfer's
-- destination may be a store its sender can't see, and an invisible row
-- would be neither checked nor locked. FOR SHARE needs an UPDATE privilege.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION inventory_assert_store_active(p_store uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  v_archived boolean;
BEGIN
  -- Lock whatever its state: locking only archived rows would serialize nothing.
  SELECT archived INTO v_archived FROM stores
  WHERE id = p_store AND tenant_id = current_tenant_id() FOR SHARE;
  IF v_archived IS NULL THEN
    RAISE EXCEPTION 'store % does not exist', p_store USING ERRCODE = 'SSSTA';
  END IF;
  IF v_archived THEN
    RAISE EXCEPTION 'store % is archived; unarchive it before adding stock', p_store
      USING ERRCODE = 'SSSTA';
  END IF;
END
$$;

ALTER FUNCTION inventory_assert_store_active(uuid) OWNER TO stockshift_auth;
REVOKE EXECUTE ON FUNCTION inventory_assert_store_active(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION inventory_assert_store_active(uuid) TO stockshift_app;
GRANT UPDATE (archived) ON stores TO stockshift_auth;

-- A store with units in stock or an open transfer (either side) stays
-- active: a transfer must be able to arrive and to go back.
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
  RETURN NEW;
END
$$;

-- ---------------------------------------------------------------------------
-- Transfer documents: author stamped, both stores locked and active at
-- creation; completing is the one update, stamped, once.
-- ---------------------------------------------------------------------------
CREATE FUNCTION inventory_guard_transfer_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  NEW.created_by := inventory_actor();
  -- Store order: two transfers between the same stores lock them alike.
  PERFORM inventory_assert_store_active(s)
  FROM unnest(ARRAY[NEW.from_store_id, NEW.to_store_id]) AS s ORDER BY s;
  RETURN NEW;
END
$$;

CREATE TRIGGER transfers_guard_insert BEFORE INSERT ON transfers
  FOR EACH ROW EXECUTE FUNCTION inventory_guard_transfer_insert();

CREATE FUNCTION inventory_guard_transfer_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  IF OLD.status <> 'in_transit' OR NEW.status <> 'completed' THEN
    RAISE EXCEPTION 'transfer % is already completed', OLD.id USING ERRCODE = 'SSTRF';
  END IF;
  NEW.completed_by := inventory_actor();
  NEW.completed_at := now();
  RETURN NEW;
END
$$;

CREATE TRIGGER transfers_guard_update BEFORE UPDATE ON transfers
  FOR EACH ROW EXECUTE FUNCTION inventory_guard_transfer_update();

-- Completion settles what is still in transit, in the same statement:
-- "return" puts it back in stock at the origin, "lost" writes it off there
-- (one write-off of the origin naming the transfer). SECURITY DEFINER: the
-- destination's people complete, and may not access the origin. The
-- transfers update policy has already required access to the destination;
-- the unit guard checks every move. Tenant: the transfer's own.
CREATE FUNCTION inventory_settle_transfer() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  v_write_off uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM units WHERE tenant_id = NEW.tenant_id AND transfer_id = NEW.id
                 AND status = 'in_transit') THEN
    RETURN NULL;
  END IF;
  IF NEW.missing_resolution = 'return' THEN
    UPDATE units SET status = 'in_stock', store_id = NEW.from_store_id
    WHERE tenant_id = NEW.tenant_id AND transfer_id = NEW.id AND status = 'in_transit';
  ELSIF NEW.missing_resolution = 'lost' THEN
    v_write_off := uuidv7();
    INSERT INTO write_offs (id, tenant_id, store_id, idempotency_key, reason, transfer_id)
    VALUES (v_write_off, NEW.tenant_id, NEW.from_store_id, uuidv7(), 'lost', NEW.id);
    UPDATE units SET status = 'written_off', store_id = NEW.from_store_id, write_off_id = v_write_off
    WHERE tenant_id = NEW.tenant_id AND transfer_id = NEW.id AND status = 'in_transit';
  ELSE
    RAISE EXCEPTION 'transfer % still has units in transit: say whether they return or are lost', NEW.id
      USING ERRCODE = 'SSTRM';
  END IF;
  RETURN NULL;
END
$$;

ALTER FUNCTION inventory_settle_transfer() OWNER TO stockshift_auth;
REVOKE EXECUTE ON FUNCTION inventory_settle_transfer() FROM PUBLIC;
GRANT SELECT, UPDATE (status, store_id, write_off_id) ON units TO stockshift_auth;
GRANT INSERT (id, tenant_id, store_id, idempotency_key, reason, transfer_id) ON write_offs
  TO stockshift_auth;
GRANT SELECT ON transfers TO stockshift_auth;

CREATE TRIGGER transfers_settle AFTER UPDATE OF status ON transfers
  FOR EACH ROW EXECUTE FUNCTION inventory_settle_transfer();

-- Size: 1..200 units per transfer, counted at commit (the units are sent
-- by statements after the insert).
CREATE FUNCTION inventory_assert_transfer_size() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  IF (SELECT count(*) FROM transfer_units WHERE transfer_id = NEW.id) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'transfer % needs 1..200 units', NEW.id USING ERRCODE = 'SSQTY';
  END IF;
  RETURN NULL;
END
$$;

CREATE CONSTRAINT TRIGGER transfers_size AFTER INSERT ON transfers
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION inventory_assert_transfer_size();

-- Write-off sizes: 1..200 units for the ones people make; at least one for
-- those a completion (or a count, 0016) makes, which can be larger. Now
-- SECURITY DEFINER: a write-off of units lost in transit is of the origin,
-- which the destination user who completed may not see, and the check runs
-- at their commit. Tenant filtered by hand.
CREATE OR REPLACE FUNCTION inventory_assert_write_off_size(p_write_off uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  v_units bigint;
  v_generated boolean;
BEGIN
  SELECT count(u.id), w.transfer_id IS NOT NULL OR w.count_id IS NOT NULL
    INTO v_units, v_generated
  FROM write_offs w LEFT JOIN units u ON u.tenant_id = w.tenant_id AND u.write_off_id = w.id
  WHERE w.id = p_write_off AND w.tenant_id = current_tenant_id()
  GROUP BY w.id;
  IF v_units IS NULL OR v_units < 1 OR (NOT v_generated AND v_units > 200) THEN
    RAISE EXCEPTION 'write-off % needs 1..200 units', p_write_off USING ERRCODE = 'SSQTY';
  END IF;
END
$$;

ALTER FUNCTION inventory_assert_write_off_size(uuid) OWNER TO stockshift_auth;
REVOKE EXECUTE ON FUNCTION inventory_assert_write_off_size(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION inventory_assert_write_off_size(uuid) TO stockshift_app;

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
--   move_by_count    in_stock    -> in_stock     into another store, by a closed count (0016)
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
  SELECT * INTO v_transfer FROM inventory_lock_transfer(n.transfer_id);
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

-- Counts arrive in 0016, which replaces this: until then nothing is moved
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

-- ---------------------------------------------------------------------------
-- RLS. A transfer: visible to the origin's and the destination's users;
-- created by the origin's, completed by the destination's. Its lines: as
-- visible as the transfer. Units in transit: visible to both sides; only
-- the destination's users move them (receive), only the origin's send.
-- No policy on `transfers` reads `units`, so nothing recurses.
-- ---------------------------------------------------------------------------
ALTER TABLE transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE transfers FORCE ROW LEVEL SECURITY;
CREATE POLICY transfer_sides ON transfers FOR SELECT
  USING (tenant_id = current_tenant_id()
         AND (from_store_id = ANY ((SELECT inventory_actor_store_ids())::uuid[])
              OR to_store_id = ANY ((SELECT inventory_actor_store_ids())::uuid[])));
CREATE POLICY transfer_create ON transfers FOR INSERT
  WITH CHECK (tenant_id = current_tenant_id()
              AND from_store_id = ANY ((SELECT inventory_actor_store_ids())::uuid[]));
CREATE POLICY transfer_complete ON transfers FOR UPDATE
  USING (tenant_id = current_tenant_id()
         AND to_store_id = ANY ((SELECT inventory_actor_store_ids())::uuid[]))
  WITH CHECK (tenant_id = current_tenant_id()
              AND to_store_id = ANY ((SELECT inventory_actor_store_ids())::uuid[]));

ALTER TABLE transfer_units ENABLE ROW LEVEL SECURITY;
ALTER TABLE transfer_units FORCE ROW LEVEL SECURITY;
CREATE POLICY transfer_lines ON transfer_units FOR SELECT
  USING (tenant_id = current_tenant_id() AND transfer_id IN (SELECT id FROM transfers));

CREATE POLICY in_transit_visible ON units FOR SELECT
  USING (tenant_id = current_tenant_id() AND status = 'in_transit'
         AND transfer_id IN (SELECT id FROM transfers WHERE status = 'in_transit'));
CREATE POLICY in_transit_receive ON units FOR UPDATE
  USING (tenant_id = current_tenant_id() AND status = 'in_transit'
         AND transfer_id IN (SELECT id FROM transfers WHERE status = 'in_transit'
                             AND to_store_id = ANY ((SELECT inventory_actor_store_ids())::uuid[])))
  WITH CHECK (false);
CREATE POLICY in_transit_send ON units FOR UPDATE
  USING (false)
  WITH CHECK (tenant_id = current_tenant_id() AND status = 'in_transit'
              AND transfer_id IN (SELECT id FROM transfers WHERE status = 'in_transit'
                                  AND from_store_id = ANY ((SELECT inventory_actor_store_ids())::uuid[])));

-- ---------------------------------------------------------------------------
-- Grants: transfers are created and completed, never edited or deleted;
-- lines are read-only; a unit's transfer is set only by sending it.
-- ---------------------------------------------------------------------------
GRANT SELECT ON transfers, transfer_units TO stockshift_app;
GRANT INSERT (id, tenant_id, from_store_id, to_store_id, idempotency_key, note),
      UPDATE (status, missing_resolution)
  ON transfers TO stockshift_app;
GRANT UPDATE (transfer_id) ON units TO stockshift_app;
