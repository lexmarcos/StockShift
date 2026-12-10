-- Sales: units in stock in one store, scanned and sold together, paid with
-- one or more methods; cancelled as a whole (units back in stock, money
-- received refunded). Every rule is a constraint or a trigger; the sales
-- module maps the SQLSTATEs and constraint names:
--   * a unit is sold only by a live (completed) sale of its store, and not
--     if its lot expired before the sale's date in America/Fortaleza
--     (unit guard: inventory_assert_sale_change, SSUNT). The date is the
--     sale's sold_at, the API's injected Clock: the instant-as-parameter
--     rule of 0014, through the row
--   * a sold unit names its sale and its line, in the same store
--     (CHECK units_sale_matches_status + deferred FK units_sale_line_fkey);
--     a sale line copies the unit's code, variant, lot and cost under a
--     composite FK (sale_lines_unit_fkey), so they can't disagree
--   * one live line per unit (partial unique sale_lines_one_live_key): a
--     unit is in at most one live sale
--   * a sold unit goes back to stock only when its sale is cancelled, and
--     its line is then marked returned (unit guard + definer trigger)
--   * a sale adds up, checked at commit (deferred, SSSUM -> 422): 1..200
--     lines; subtotal = sum of the lines' prices; 0 <= discount <= subtotal
--     and total = subtotal - discount (CHECKs); payments sum to the total;
--     a live sale's lines are all sold by it; a cancelled sale's are all
--     returned and its refunds sum to what was received. Lines, payments
--     and refunds are insert-only, so a late addition re-runs the check
--   * a sale only goes completed -> cancelled, once (trigger, SSSAL -> 409);
--     refunds only with the cancellation (trigger, SSSAL)
--   * "fiado" is a payment method of the schema (installments will hang off
--     its payment row: UNIQUE (tenant_id, id, method)) but is refused until
--     installments exist (CHECK sale_payments_no_fiado_yet)
--   * a sale names a customer only if they aren't archived (trigger, SSCUS)
--   * one sale per idempotency key and company (unique)
--   * authors (created_by, cancelled_by) stamped from app.user_id (SSACT)
--
-- Lock order (no deadlocks, nothing moved twice; test-checked with
-- pg_stat_activity lock waits):
--   * making a sale: the sale row is new (nobody else can see it); then the
--     units, locked FOR NO KEY UPDATE in code order, then updated
--   * cancelling: the sale row first (the UPDATE to cancelled: a second
--     cancel queues behind it and is refused), then the sale's units in code
--     order, then updated
--   * write-offs, transfer sends and count closings lock units in code
--     order too (0022 makes a count's bring_here do it), and no
--     unit change ever locks a sale row: everything that holds a unit row
--     and then waits does so on another unit in code order, never on a sale.
--   * units are locked FOR NO KEY UPDATE (the level their UPDATE takes),
--     never FOR UPDATE: a count closing takes KEY SHARE on every unit it
--     lists (stock_count_lines' foreign key) before locking the ones it
--     changes, and FOR UPDATE conflicts with KEY SHARE, so the two lock
--     upgrades deadlocked (test-checked).
--
--   SSSAL  sale state (cancelled twice, refund without cancel, line not sold) -> 409
--   SSSUM  sale doesn't add up (lines, subtotal, payments, refunds)          -> 422
--   SSCUS  customer archived                                                -> 409

CREATE TABLE sales (
  id              uuid PRIMARY KEY,
  tenant_id       uuid NOT NULL REFERENCES tenants (id),
  store_id        uuid NOT NULL,
  idempotency_key uuid NOT NULL,
  customer_id     uuid,
  status          text NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'cancelled')),
  subtotal_cents  bigint NOT NULL CHECK (subtotal_cents >= 0),
  discount_cents  bigint NOT NULL CHECK (discount_cents >= 0),
  total_cents     bigint NOT NULL,
  note            text CHECK (catalog_text_ok(note, 500, true)),
  -- The API's clock (injected, so tests pin it): when the sale happened and
  -- the date expiry is judged on.
  sold_at         timestamptz NOT NULL,
  created_by      uuid NOT NULL,
  cancelled_by    uuid,
  cancelled_at    timestamptz,
  cancel_reason   text CHECK (catalog_text_ok(cancel_reason, 500, true)),
  CONSTRAINT sales_discount_within_subtotal CHECK (discount_cents <= subtotal_cents),
  CONSTRAINT sales_total_is_subtotal_less_discount
    CHECK (total_cents = subtotal_cents - discount_cents),
  CONSTRAINT sales_cancellation_recorded
    CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL AND cancelled_by IS NOT NULL)),
  CONSTRAINT sales_reason_only_when_cancelled CHECK (status = 'cancelled' OR cancel_reason IS NULL),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, id, store_id),
  CONSTRAINT sales_idempotency_key UNIQUE (tenant_id, idempotency_key),
  FOREIGN KEY (tenant_id, store_id) REFERENCES stores (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES users (tenant_id, id),
  FOREIGN KEY (tenant_id, cancelled_by) REFERENCES users (tenant_id, id)
);
CREATE INDEX sales_listing_idx ON sales (tenant_id, sold_at DESC, id DESC);
CREATE INDEX sales_customer_idx ON sales (tenant_id, customer_id) WHERE customer_id IS NOT NULL;

ALTER TABLE units ADD CONSTRAINT units_sale_facts_key
  UNIQUE (tenant_id, id, code, variant_id, lot_id, cost_cents);

-- What was sold, at what price (the store's effective price at sale time,
-- from the API) and cost (the unit's, by foreign key).
CREATE TABLE sale_lines (
  tenant_id        uuid NOT NULL,
  sale_id          uuid NOT NULL,
  store_id         uuid NOT NULL,
  unit_id          uuid NOT NULL,
  code             text NOT NULL,
  variant_id       uuid NOT NULL,
  lot_id           uuid NOT NULL,
  unit_price_cents bigint NOT NULL CHECK (unit_price_cents >= 0),
  unit_cost_cents  bigint NOT NULL CHECK (unit_cost_cents >= 0),
  state            text NOT NULL DEFAULT 'sold' CHECK (state IN ('sold', 'returned')),
  PRIMARY KEY (sale_id, unit_id),
  UNIQUE (tenant_id, sale_id, unit_id, store_id),
  FOREIGN KEY (tenant_id, sale_id, store_id) REFERENCES sales (tenant_id, id, store_id),
  CONSTRAINT sale_lines_unit_fkey
    FOREIGN KEY (tenant_id, unit_id, code, variant_id, lot_id, unit_cost_cents)
    REFERENCES units (tenant_id, id, code, variant_id, lot_id, cost_cents)
);
CREATE UNIQUE INDEX sale_lines_one_live_key ON sale_lines (tenant_id, unit_id) WHERE state = 'sold';
CREATE INDEX sale_lines_unit_idx ON sale_lines (tenant_id, unit_id);

-- Deferred: the units are sold (guard first, so a refusal names the unit),
-- then their lines are written, in the same transaction.
ALTER TABLE units ADD COLUMN sale_id uuid,
  ADD CONSTRAINT units_sale_matches_status CHECK ((status = 'sold') = (sale_id IS NOT NULL)),
  ADD CONSTRAINT units_sale_line_fkey FOREIGN KEY (tenant_id, sale_id, id, store_id)
    REFERENCES sale_lines (tenant_id, sale_id, unit_id, store_id) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX units_sale_idx ON units (tenant_id, sale_id) WHERE sale_id IS NOT NULL;

CREATE TABLE sale_payments (
  id           uuid PRIMARY KEY,
  tenant_id    uuid NOT NULL,
  sale_id      uuid NOT NULL,
  store_id     uuid NOT NULL,
  position     smallint NOT NULL CHECK (position BETWEEN 0 AND 9),
  method       text NOT NULL
               CHECK (method IN ('cash', 'pix', 'debit_card', 'credit_card', 'fiado')),
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  CONSTRAINT sale_payments_no_fiado_yet CHECK (method <> 'fiado'),
  UNIQUE (sale_id, position),
  -- Installments (next slice) will reference a payment with method 'fiado'.
  UNIQUE (tenant_id, id, method),
  FOREIGN KEY (tenant_id, sale_id, store_id) REFERENCES sales (tenant_id, id, store_id)
);

CREATE TABLE sale_refunds (
  tenant_id    uuid NOT NULL,
  sale_id      uuid NOT NULL,
  store_id     uuid NOT NULL,
  position     smallint NOT NULL CHECK (position BETWEEN 0 AND 9),
  method       text NOT NULL CHECK (method IN ('cash', 'pix', 'debit_card', 'credit_card')),
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  PRIMARY KEY (sale_id, position),
  FOREIGN KEY (tenant_id, sale_id, store_id) REFERENCES sales (tenant_id, id, store_id)
);

-- ---------------------------------------------------------------------------
-- The sale document: author stamped, customer not archived; the only
-- update is the cancellation, once, stamped.
-- ---------------------------------------------------------------------------
CREATE FUNCTION sales_guard_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  NEW.created_by := inventory_actor();
  IF NEW.customer_id IS NOT NULL
     AND (SELECT archived FROM customers WHERE id = NEW.customer_id) THEN
    RAISE EXCEPTION 'customer % is archived; unarchive them to sell to them', NEW.customer_id
      USING ERRCODE = 'SSCUS';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER sales_guard_insert BEFORE INSERT ON sales
  FOR EACH ROW EXECUTE FUNCTION sales_guard_insert();

CREATE FUNCTION sales_guard_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  IF OLD.status = 'cancelled' THEN
    RAISE EXCEPTION 'sale % is already cancelled', OLD.id USING ERRCODE = 'SSSAL';
  END IF;
  IF NEW.status <> 'cancelled' THEN
    RAISE EXCEPTION 'sale % changes only by being cancelled', OLD.id USING ERRCODE = 'SSSAL';
  END IF;
  NEW.cancelled_by := inventory_actor();
  NEW.cancelled_at := now();
  RETURN NEW;
END
$$;

CREATE TRIGGER sales_guard_update BEFORE UPDATE ON sales
  FOR EACH ROW EXECUTE FUNCTION sales_guard_update();

CREATE FUNCTION sales_guard_refund() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  IF (SELECT status FROM sales WHERE id = NEW.sale_id) IS DISTINCT FROM 'cancelled' THEN
    RAISE EXCEPTION 'sale % is not cancelled; refunds come with its cancellation', NEW.sale_id
      USING ERRCODE = 'SSSAL';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER sale_refunds_guard BEFORE INSERT ON sale_refunds
  FOR EACH ROW EXECUTE FUNCTION sales_guard_refund();

-- What a cancellation must give back: every payment but fiado (the next
-- slice redefines this as the installments actually paid).
CREATE FUNCTION sales_received_cents(p_sale uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, public
AS $$
  SELECT coalesce(sum(amount_cents), 0)::bigint FROM sale_payments
  WHERE sale_id = p_sale AND method <> 'fiado'
$$;

-- ---------------------------------------------------------------------------
-- A sale adds up (deferred, at commit; every role). Mirrored by
-- sales_domain::{SaleTotals, settle_payments, settle_refunds}.
-- ---------------------------------------------------------------------------
CREATE FUNCTION sales_assert_lines(p_sale sales) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  v_lines bigint;
  v_sum bigint;
  v_stray text;
BEGIN
  SELECT count(*), coalesce(sum(unit_price_cents), 0) INTO v_lines, v_sum
  FROM sale_lines WHERE sale_id = p_sale.id;
  IF v_lines NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'sale % needs 1..200 units, has %', p_sale.id, v_lines USING ERRCODE = 'SSSUM';
  END IF;
  IF v_sum <> p_sale.subtotal_cents THEN
    RAISE EXCEPTION 'sale %: subtotal % cents is not the sum of its lines, % cents',
      p_sale.id, p_sale.subtotal_cents, v_sum USING ERRCODE = 'SSSUM';
  END IF;
  SELECT l.code INTO v_stray FROM sale_lines l
  LEFT JOIN units u ON u.tenant_id = l.tenant_id AND u.id = l.unit_id
  WHERE l.sale_id = p_sale.id
    AND CASE p_sale.status
          WHEN 'completed' THEN l.state <> 'sold' OR u.sale_id IS DISTINCT FROM p_sale.id
          ELSE l.state <> 'returned' END
  LIMIT 1;
  IF v_stray IS NOT NULL THEN
    RAISE EXCEPTION 'unit % of % sale % is not % by it', v_stray, p_sale.status, p_sale.id,
      CASE p_sale.status WHEN 'completed' THEN 'sold' ELSE 'given back' END
      USING ERRCODE = 'SSSAL';
  END IF;
END
$$;

CREATE FUNCTION sales_assert_money(p_sale sales) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  v_paid bigint;
  v_refunded bigint;
  v_received bigint;
BEGIN
  SELECT coalesce(sum(amount_cents), 0) INTO v_paid FROM sale_payments WHERE sale_id = p_sale.id;
  IF v_paid <> p_sale.total_cents THEN
    RAISE EXCEPTION 'payments add up to % cents but the total is % cents', v_paid, p_sale.total_cents
      USING ERRCODE = 'SSSUM';
  END IF;
  IF p_sale.status <> 'cancelled' THEN
    RETURN;
  END IF;
  SELECT coalesce(sum(amount_cents), 0) INTO v_refunded FROM sale_refunds WHERE sale_id = p_sale.id;
  v_received := sales_received_cents(p_sale.id);
  IF v_refunded <> v_received THEN
    RAISE EXCEPTION 'refunds add up to % cents but % cents were received', v_refunded, v_received
      USING ERRCODE = 'SSSUM';
  END IF;
END
$$;

CREATE FUNCTION sales_assert_adds_up() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  v_id uuid;
  v_sale sales;
BEGIN
  -- Two statements: a sales row has no sale_id field to evaluate.
  IF TG_TABLE_NAME = 'sales' THEN
    v_id := NEW.id;
  ELSE
    v_id := NEW.sale_id;
  END IF;
  SELECT * INTO v_sale FROM sales WHERE id = v_id;
  PERFORM sales_assert_lines(v_sale);
  PERFORM sales_assert_money(v_sale);
  RETURN NULL;
END
$$;

CREATE CONSTRAINT TRIGGER sales_adds_up AFTER INSERT OR UPDATE ON sales
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sales_assert_adds_up();
CREATE CONSTRAINT TRIGGER sale_lines_adds_up AFTER INSERT ON sale_lines
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sales_assert_adds_up();
CREATE CONSTRAINT TRIGGER sale_payments_adds_up AFTER INSERT ON sale_payments
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sales_assert_adds_up();
CREATE CONSTRAINT TRIGGER sale_refunds_adds_up AFTER INSERT ON sale_refunds
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sales_assert_adds_up();

-- ---------------------------------------------------------------------------
-- RLS: a sale, its lines, payments and refunds belong to its store (0013's
-- policy).
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['sales', 'sale_lines', 'sale_payments', 'sale_refunds'] LOOP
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
-- Grants: sales are created and cancelled; lines, payments and refunds only
-- added (a line's state is the trigger's); a unit's sale reference is set
-- and cleared only by the sell / return_sale changes (unit guard).
-- ---------------------------------------------------------------------------
GRANT SELECT ON sales, sale_lines, sale_payments, sale_refunds TO stockshift_app;
GRANT INSERT (id, tenant_id, store_id, idempotency_key, customer_id, subtotal_cents, discount_cents,
              total_cents, note, sold_at),
      UPDATE (status, cancel_reason)
  ON sales TO stockshift_app;
GRANT INSERT (tenant_id, sale_id, store_id, unit_id, code, variant_id, lot_id, unit_price_cents,
              unit_cost_cents)
  ON sale_lines TO stockshift_app;
GRANT INSERT (id, tenant_id, sale_id, store_id, position, method, amount_cents)
  ON sale_payments TO stockshift_app;
GRANT INSERT (tenant_id, sale_id, store_id, position, method, amount_cents)
  ON sale_refunds TO stockshift_app;
GRANT UPDATE (sale_id) ON units TO stockshift_app;
