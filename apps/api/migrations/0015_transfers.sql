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
--     that way                                     (unit guard, 0016, SSUNT)
--   * completing: once, and only if nothing is left in transit, which the
--     completion itself settles                           (triggers, SSTRF / SSTRM)
--   * each unit's line in the transfer (in_transit, received, returned,
--     lost) is written only by a trigger from the unit's own change (0016),
--     so it can't disagree with the unit; a unit is in transit in one
--     transfer at most                                    (trigger + unique index)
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
-- store (its foreign key and rules come with counts, 0017).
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
-- count_id: the count whose closing wrote the units off (0017).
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
-- those a completion (or a count, 0017) makes, which can be larger. A
-- completion's write-off is of the origin, which the destination user may
-- not see; the deferred check still sees it because a deferred trigger runs
-- as the role that queued it (here stockshift_auth, inside the completion's
-- SECURITY DEFINER trigger; checked on PostgreSQL 18 and by the test that
-- completes "lost" as a destination-only user).
CREATE OR REPLACE FUNCTION inventory_assert_write_off_size(p_write_off uuid) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, public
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
