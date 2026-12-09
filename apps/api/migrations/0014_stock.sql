-- Stock as physical units: lots, entries (receiving an order), units with
-- their own printed code, write-offs, and the movement history.
--
-- Quantity is never stored: a lot's stock in a store is the count of its
-- units with status 'in_stock' there. Every rule below is a constraint or a
-- trigger, so every write path obeys it; the inventory module maps the
-- SQLSTATEs and constraint names, never re-checks first (one guard per rule):
--   * unit codes: 7 characters from a 31-symbol alphabet, the last a check
--     character, unique per company                      (CHECK + unique)
--   * a unit is received in_stock, into its entry's store (trigger, SSUNT)
--   * status changes follow the life cycle; each one changes the status
--     (so nothing is sold or written off twice)          (trigger, SSUNT)
--   * a unit enters stock only in an active store, and a store with units in
--     stock can't be archived (both lock the store row)  (triggers, SSSTA)
--   * a written-off unit names its write-off, of the unit's store (CHECK + FK)
--   * every status or store change writes its movement, with the acting
--     user, in the same transaction; the app role can only read movements
--                                                        (SECURITY DEFINER trigger)
--   * an entry has 1..100 items of 1..500 units each, and each item has
--     exactly `quantity` units; a write-off has 1..200 units (CHECKs + deferred
--     constraint triggers, SSQTY)
--   * one entry / write-off per idempotency key and company (unique)
--   * documents are stamped with the acting user (trigger, SSACT when unset)
-- Store scope: entries, items, units and write-offs carry store_id and the
-- 0013 store policy; movements are visible when their unit is.
--
--   SSUNT  unit status change outside the life cycle   -> 409
--   SSSTA  store archived / store still has stock      -> 409
--   SSQTY  entry or write-off size out of bounds       -> 500 (the API never sends one)

-- "Today" in the company's timezone (America/Fortaleza; every company is
-- there for now). The instant is a parameter: the API passes its injected
-- Clock, so expiry is testable at any date and around midnight. Expired =
-- lot expires_on < inventory_local_date(now of the caller).
CREATE FUNCTION inventory_local_date(p_at timestamptz) RETURNS date
LANGUAGE sql STABLE STRICT PARALLEL SAFE SET search_path = pg_catalog, public
AS $$ SELECT (p_at AT TIME ZONE 'America/Fortaleza')::date $$;

-- Mirrors inventory_domain::UnitCode: 7 symbols of the alphabet, weighted
-- sum of their indexes (weights 1..7) divisible by 31. 31 is prime and the
-- weights are distinct and non-zero mod 31, so any single wrong symbol and
-- any swap of two different symbols breaks the sum.
CREATE FUNCTION inventory_unit_code_is_valid(p_code text) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path = pg_catalog, public
AS $$
  SELECT CASE WHEN p_code ~ '^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{7}$' THEN
    (SELECT sum(i * (strpos('23456789ABCDEFGHJKMNPQRSTUVWXYZ', substr(p_code, i, 1)) - 1)) % 31 = 0
     FROM generate_series(1, 7) AS i)
  ELSE false END
$$;

-- ---------------------------------------------------------------------------
-- Lots: variant + manufacturer lot code + expiry, both optional. Company-wide
-- (no store): the same lot can be in both stores. Found or created by
-- entries (ON CONFLICT on the identity, NULLs not distinct).
-- ---------------------------------------------------------------------------
CREATE TABLE lots (
  id         uuid PRIMARY KEY,
  tenant_id  uuid NOT NULL REFERENCES tenants (id),
  variant_id uuid NOT NULL,
  code       text CHECK (catalog_text_ok(code, 60, false)),
  expires_on date CHECK (expires_on BETWEEN DATE '2000-01-01' AND DATE '2199-12-31'),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, id, variant_id),
  CONSTRAINT lots_identity_key UNIQUE NULLS NOT DISTINCT (tenant_id, variant_id, code, expires_on),
  FOREIGN KEY (tenant_id, variant_id) REFERENCES variants (tenant_id, id)
);

-- ---------------------------------------------------------------------------
-- Documents: entries and write-offs. created_by is stamped from app.user_id.
-- ---------------------------------------------------------------------------
CREATE TABLE stock_entries (
  id              uuid PRIMARY KEY,
  tenant_id       uuid NOT NULL REFERENCES tenants (id),
  store_id        uuid NOT NULL,
  idempotency_key uuid NOT NULL,
  note            text CHECK (catalog_text_ok(note, 500, true)),
  created_by      uuid NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, id, store_id),
  CONSTRAINT stock_entries_idempotency_key UNIQUE (tenant_id, idempotency_key),
  FOREIGN KEY (tenant_id, store_id) REFERENCES stores (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES users (tenant_id, id)
);
CREATE INDEX stock_entries_listing_idx ON stock_entries (tenant_id, created_at DESC, id DESC);

CREATE TABLE stock_entry_items (
  tenant_id       uuid NOT NULL,
  entry_id        uuid NOT NULL,
  store_id        uuid NOT NULL,
  position        smallint NOT NULL CHECK (position BETWEEN 0 AND 99),
  lot_id          uuid NOT NULL,
  variant_id      uuid NOT NULL,
  quantity        integer NOT NULL CHECK (quantity BETWEEN 1 AND 500),
  unit_cost_cents bigint NOT NULL CHECK (unit_cost_cents >= 0),
  PRIMARY KEY (entry_id, position),
  -- What a unit references: its item, lot, variant and cost can't disagree.
  UNIQUE (tenant_id, entry_id, position, lot_id, variant_id, unit_cost_cents),
  FOREIGN KEY (tenant_id, entry_id, store_id) REFERENCES stock_entries (tenant_id, id, store_id),
  FOREIGN KEY (tenant_id, lot_id, variant_id) REFERENCES lots (tenant_id, id, variant_id)
);

CREATE TABLE write_offs (
  id              uuid PRIMARY KEY,
  tenant_id       uuid NOT NULL REFERENCES tenants (id),
  store_id        uuid NOT NULL,
  idempotency_key uuid NOT NULL,
  reason          text NOT NULL
                  CHECK (reason IN ('damaged', 'expired', 'gift', 'own_use', 'lost', 'other')),
  note            text CHECK (catalog_text_ok(note, 500, true)),
  created_by      uuid NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT write_offs_other_needs_note CHECK (reason <> 'other' OR note IS NOT NULL),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, id, store_id),
  CONSTRAINT write_offs_idempotency_key UNIQUE (tenant_id, idempotency_key),
  FOREIGN KEY (tenant_id, store_id) REFERENCES stores (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES users (tenant_id, id)
);

CREATE FUNCTION inventory_stamp_author() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  NEW.created_by := inventory_actor();
  RETURN NEW;
END
$$;

CREATE TRIGGER stock_entries_stamp_author BEFORE INSERT ON stock_entries
  FOR EACH ROW EXECUTE FUNCTION inventory_stamp_author();
CREATE TRIGGER write_offs_stamp_author BEFORE INSERT ON write_offs
  FOR EACH ROW EXECUTE FUNCTION inventory_stamp_author();

-- ---------------------------------------------------------------------------
-- Units. store_id: where the unit is (NULL only in transit); a sold or
-- written-off unit keeps the store it left from, so the store's people can
-- still look it up. Phase B (transfers) and sales add their reference
-- columns next to write_off_id.
-- ---------------------------------------------------------------------------
CREATE TABLE units (
  id             uuid PRIMARY KEY,
  tenant_id      uuid NOT NULL REFERENCES tenants (id),
  code           text NOT NULL CHECK (inventory_unit_code_is_valid(code)),
  variant_id     uuid NOT NULL,
  lot_id         uuid NOT NULL,
  entry_id       uuid NOT NULL,
  entry_position smallint NOT NULL,
  cost_cents     bigint NOT NULL CHECK (cost_cents >= 0),
  status         text NOT NULL DEFAULT 'in_stock'
                 CHECK (status IN ('in_stock', 'in_transit', 'sold', 'written_off')),
  store_id       uuid,
  write_off_id   uuid,
  received_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT units_code_key UNIQUE (tenant_id, code),
  UNIQUE (tenant_id, id),
  CONSTRAINT units_store_matches_status CHECK ((status = 'in_transit') = (store_id IS NULL)),
  CONSTRAINT units_write_off_matches_status
    CHECK ((status = 'written_off') = (write_off_id IS NOT NULL)),
  FOREIGN KEY (tenant_id, store_id) REFERENCES stores (tenant_id, id),
  FOREIGN KEY (tenant_id, entry_id, entry_position, lot_id, variant_id, cost_cents)
    REFERENCES stock_entry_items (tenant_id, entry_id, position, lot_id, variant_id, unit_cost_cents),
  -- The write-off is of the store the unit is in.
  CONSTRAINT units_write_off_store_fkey FOREIGN KEY (tenant_id, write_off_id, store_id)
    REFERENCES write_offs (tenant_id, id, store_id)
);
CREATE INDEX units_in_stock_idx ON units (tenant_id, store_id, variant_id, lot_id)
  WHERE status = 'in_stock';
CREATE INDEX units_variant_idx ON units (tenant_id, variant_id);
CREATE INDEX units_entry_idx ON units (tenant_id, entry_id, entry_position);
CREATE INDEX units_write_off_idx ON units (tenant_id, write_off_id) WHERE write_off_id IS NOT NULL;

-- A unit may enter stock (received or back from transit / a sale) only in an
-- active store. FOR SHARE on the store row: an archive (UPDATE) of the same
-- store waits for this transaction and then sees its units, or this waits
-- for the archive and then sees it archived. The foreign key's KEY SHARE
-- lock doesn't conflict with a non-key UPDATE, hence the explicit lock.
CREATE FUNCTION inventory_assert_store_active(p_store uuid) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  v_archived boolean;
BEGIN
  -- Lock whatever its state: locking only archived rows would serialize nothing.
  SELECT archived INTO v_archived FROM stores WHERE id = p_store FOR SHARE;
  IF v_archived THEN
    RAISE EXCEPTION 'store % is archived; unarchive it before adding stock', p_store
      USING ERRCODE = 'SSSTA';
  END IF;
END
$$;

-- The unit life cycle. Every UPDATE must change the status along one of
-- these edges (mirrored by inventory_domain::UnitStatus, test-checked):
--   in_stock    -> written_off | sold        (store unchanged)
--   in_stock    -> in_transit                (store cleared)
--   in_transit  -> in_stock                  (arrives in a store)
--   sold        -> in_stock                  (returned, same store)
-- written_off is final. A repeated status (sold twice, written off twice)
-- is refused, whatever else the statement changes.
CREATE FUNCTION inventory_unit_transition_allowed(p_from text, p_to text) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path = pg_catalog, public
AS $$
  SELECT (p_from, p_to) IN (('in_stock', 'written_off'), ('in_stock', 'sold'),
                            ('in_stock', 'in_transit'), ('in_transit', 'in_stock'),
                            ('sold', 'in_stock'))
$$;

CREATE FUNCTION inventory_guard_unit() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'in_stock' OR NEW.store_id IS DISTINCT FROM
        (SELECT store_id FROM stock_entries WHERE id = NEW.entry_id) THEN
      RAISE EXCEPTION 'unit % must be received in stock, in its entry''s store', NEW.code
        USING ERRCODE = 'SSUNT';
    END IF;
  ELSIF NOT inventory_unit_transition_allowed(OLD.status, NEW.status) THEN
    RAISE EXCEPTION 'unit % can''t go from % to %', OLD.code, OLD.status, NEW.status
      USING ERRCODE = 'SSUNT';
  ELSIF NEW.status IN ('written_off', 'sold') AND NEW.store_id IS DISTINCT FROM OLD.store_id
     OR OLD.status = 'sold' AND NEW.store_id IS DISTINCT FROM OLD.store_id THEN
    RAISE EXCEPTION 'unit % changes store only through a transfer', OLD.code
      USING ERRCODE = 'SSUNT';
  END IF;
  IF NEW.status = 'in_stock' THEN
    PERFORM inventory_assert_store_active(NEW.store_id);
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER units_guard BEFORE INSERT OR UPDATE ON units
  FOR EACH ROW EXECUTE FUNCTION inventory_guard_unit();

CREATE FUNCTION inventory_guard_store_archive() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.archived AND NOT OLD.archived
     AND EXISTS (SELECT 1 FROM units WHERE store_id = NEW.id AND status = 'in_stock') THEN
    RAISE EXCEPTION 'store % still has units in stock; write them off or move them first', NEW.name
      USING ERRCODE = 'SSSTA';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER stores_guard_archive BEFORE UPDATE OF archived ON stores
  FOR EACH ROW EXECUTE FUNCTION inventory_guard_store_archive();

-- ---------------------------------------------------------------------------
-- Sizes: an entry has 1..100 items (position 0..99 caps it) and each item
-- exactly `quantity` units; a write-off has 1..200 units. Deferred: the
-- document, its items and units are written by separate statements; the
-- end of the transaction counts. Every role. Each row checks only its own
-- item or write-off, so a 500-unit item costs 500 small counts, not a scan
-- of the whole entry per unit.
-- ---------------------------------------------------------------------------
CREATE FUNCTION inventory_assert_item_complete(p_entry uuid, p_position smallint) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  IF (SELECT quantity FROM stock_entry_items WHERE entry_id = p_entry AND position = p_position)
     IS DISTINCT FROM
     (SELECT count(*) FROM units WHERE entry_id = p_entry AND entry_position = p_position) THEN
    RAISE EXCEPTION 'item % of entry % must have exactly its quantity of units', p_position, p_entry
      USING ERRCODE = 'SSQTY';
  END IF;
END
$$;

CREATE FUNCTION inventory_assert_write_off_size(p_write_off uuid) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  IF (SELECT count(*) FROM units WHERE write_off_id = p_write_off) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'write-off % needs 1..200 units', p_write_off USING ERRCODE = 'SSQTY';
  END IF;
END
$$;

CREATE FUNCTION inventory_assert_document_sizes() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_TABLE_NAME = 'stock_entries' THEN
    IF NOT EXISTS (SELECT 1 FROM stock_entry_items WHERE entry_id = NEW.id) THEN
      RAISE EXCEPTION 'entry % has no items', NEW.id USING ERRCODE = 'SSQTY';
    END IF;
  ELSIF TG_TABLE_NAME = 'stock_entry_items' THEN
    PERFORM inventory_assert_item_complete(NEW.entry_id, NEW.position);
  ELSIF TG_TABLE_NAME = 'units' AND TG_OP = 'INSERT' THEN
    PERFORM inventory_assert_item_complete(NEW.entry_id, NEW.entry_position);
  ELSIF TG_TABLE_NAME = 'write_offs' THEN
    PERFORM inventory_assert_write_off_size(NEW.id);
  ELSE
    PERFORM inventory_assert_write_off_size(NEW.write_off_id);
  END IF;
  RETURN NULL;
END
$$;

CREATE CONSTRAINT TRIGGER stock_entries_sizes AFTER INSERT ON stock_entries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION inventory_assert_document_sizes();
CREATE CONSTRAINT TRIGGER stock_entry_items_sizes AFTER INSERT ON stock_entry_items
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION inventory_assert_document_sizes();
CREATE CONSTRAINT TRIGGER write_offs_sizes AFTER INSERT ON write_offs
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION inventory_assert_document_sizes();
CREATE CONSTRAINT TRIGGER units_sizes AFTER INSERT ON units
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION inventory_assert_document_sizes();
CREATE CONSTRAINT TRIGGER units_write_off_sizes AFTER UPDATE OF write_off_id ON units
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (NEW.write_off_id IS NOT NULL)
  EXECUTE FUNCTION inventory_assert_document_sizes();

-- ---------------------------------------------------------------------------
-- Movements: the append-only history of every unit. Written only by the
-- trigger below, in the transaction that changes the unit; the app role can
-- read it and nothing else.
-- ---------------------------------------------------------------------------
CREATE TABLE unit_movements (
  id             uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id      uuid NOT NULL,
  unit_id        uuid NOT NULL,
  kind           text NOT NULL CHECK (kind IN ('received', 'written_off', 'transferred_out',
                                               'transferred_in', 'sold', 'returned',
                                               'count_adjusted')),
  at             timestamptz NOT NULL DEFAULT now(),
  by_user        uuid NOT NULL,
  from_store     uuid,
  to_store       uuid,
  reference_kind text CHECK (reference_kind IN ('entry', 'write_off', 'transfer', 'sale', 'count')),
  reference_id   uuid,
  reason         text,
  note           text,
  CHECK ((reference_kind IS NULL) = (reference_id IS NULL)),
  FOREIGN KEY (tenant_id, unit_id) REFERENCES units (tenant_id, id),
  FOREIGN KEY (tenant_id, by_user) REFERENCES users (tenant_id, id),
  FOREIGN KEY (tenant_id, from_store) REFERENCES stores (tenant_id, id),
  FOREIGN KEY (tenant_id, to_store) REFERENCES stores (tenant_id, id)
);
CREATE INDEX unit_movements_unit_idx ON unit_movements (tenant_id, unit_id, at, id);

-- SECURITY DEFINER (audited: owner stockshift_auth, pinned search_path, no
-- PUBLIC EXECUTE) so the app role needs no INSERT on the history and can't
-- forge it. It writes only the triggering unit's tenant; the actor comes
-- from app.user_id (unset = refused), the reference and note from the row.
-- An edge it doesn't know is refused, never recorded as something else.
CREATE FUNCTION inventory_record_movement() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  v_kind text;
  v_ref_kind text;
  v_ref uuid;
  v_reason text;
  v_note text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_kind := 'received'; v_ref_kind := 'entry'; v_ref := NEW.entry_id;
    SELECT note INTO v_note FROM stock_entries WHERE id = NEW.entry_id;
  ELSIF OLD.status IS NOT DISTINCT FROM NEW.status AND OLD.store_id IS NOT DISTINCT FROM NEW.store_id THEN
    RETURN NULL;
  ELSIF NEW.status = 'written_off' THEN
    v_kind := 'written_off'; v_ref_kind := 'write_off'; v_ref := NEW.write_off_id;
    SELECT reason, note INTO v_reason, v_note FROM write_offs WHERE id = NEW.write_off_id;
  ELSIF NEW.status = 'sold' THEN v_kind := 'sold';
  ELSIF NEW.status = 'in_transit' THEN v_kind := 'transferred_out';
  ELSIF OLD.status = 'in_transit' THEN v_kind := 'transferred_in';
  ELSIF OLD.status = 'sold' THEN v_kind := 'returned';
  ELSE
    RAISE EXCEPTION 'no movement kind for unit % going from % to %', NEW.code, OLD.status, NEW.status
      USING ERRCODE = 'SSUNT';
  END IF;
  INSERT INTO unit_movements (tenant_id, unit_id, kind, by_user, from_store, to_store,
                              reference_kind, reference_id, reason, note)
  VALUES (NEW.tenant_id, NEW.id, v_kind, inventory_actor(),
          CASE WHEN TG_OP = 'UPDATE' AND OLD.status = 'in_stock' THEN OLD.store_id END,
          CASE WHEN NEW.status = 'in_stock' THEN NEW.store_id END,
          v_ref_kind, v_ref, v_reason, v_note);
  RETURN NULL;
END
$$;

ALTER FUNCTION inventory_record_movement() OWNER TO stockshift_auth;
REVOKE EXECUTE ON FUNCTION inventory_record_movement() FROM PUBLIC;
GRANT INSERT ON unit_movements TO stockshift_auth;
GRANT SELECT ON stock_entries, write_offs TO stockshift_auth;

CREATE TRIGGER units_record_movement AFTER INSERT OR UPDATE OF status, store_id ON units
  FOR EACH ROW EXECUTE FUNCTION inventory_record_movement();

-- ---------------------------------------------------------------------------
-- RLS: lots are company-wide; documents and units are store-scoped (0013's
-- policy); a movement is visible when its unit is.
-- ---------------------------------------------------------------------------
ALTER TABLE lots ENABLE ROW LEVEL SECURITY;
ALTER TABLE lots FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON lots
  USING (tenant_id = current_tenant_id()) WITH CHECK (tenant_id = current_tenant_id());

DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['stock_entries', 'stock_entry_items', 'write_offs', 'units'] LOOP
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

ALTER TABLE unit_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE unit_movements FORCE ROW LEVEL SECURITY;
CREATE POLICY unit_scope ON unit_movements FOR SELECT
  USING (tenant_id = current_tenant_id()
         AND EXISTS (SELECT 1 FROM units u
                     WHERE u.tenant_id = unit_movements.tenant_id AND u.id = unit_movements.unit_id));

-- ---------------------------------------------------------------------------
-- Grants: documents and lots are immutable once written (no UPDATE, no
-- DELETE); a unit changes only status, store and its write-off reference;
-- movements are read-only. Authors and timestamps are never client input.
-- ---------------------------------------------------------------------------
GRANT SELECT ON lots, stock_entries, stock_entry_items, write_offs, units, unit_movements
  TO stockshift_app;
GRANT INSERT (id, tenant_id, variant_id, code, expires_on) ON lots TO stockshift_app;
GRANT INSERT (id, tenant_id, store_id, idempotency_key, note) ON stock_entries TO stockshift_app;
GRANT INSERT (tenant_id, entry_id, store_id, position, lot_id, variant_id, quantity, unit_cost_cents)
  ON stock_entry_items TO stockshift_app;
GRANT INSERT (id, tenant_id, store_id, idempotency_key, reason, note) ON write_offs TO stockshift_app;
GRANT INSERT (id, tenant_id, code, variant_id, lot_id, entry_id, entry_position, cost_cents, store_id),
      UPDATE (status, store_id, write_off_id)
  ON units TO stockshift_app;
