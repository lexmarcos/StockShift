-- Old debts: what a customer already owed on a paper card before the app.
-- Not a sale: no stock leaves, nothing counts as sold and no profit is
-- made. It is owed, settled and listed next to fiado installments, in
-- tables of its own.
--
-- Rules (mirrors in sales-domain: old_debt.rs, allocation.rs, test-checked):
--
--   * an old debt has the balance (amount_cents > 0) true on as_of, what was
--     owed before the card's first line (opening_cents >= 0) and the card's
--     history (old_debt_lines: 0..300 purchases and payments)
--   * it adds up, at commit: opening + purchases - payments = amount, as
--     many lines as line_count (so no line is added later, not even a pair
--     that cancels out), none dated after as_of (deferred, SSSUM)
--   * as_of is from 2000 to the record day; due_on, the agreed deadline, from
--     2000 to 5 years after it (a card may be past due already); NULL = no
--     deadline, never late. Days are America/Fortaleza's, of recorded_at,
--     the API's clock (CHECKs)
--   * one live (not voided) old debt per customer and store (partial unique)
--   * not for an archived customer (SSCUS, like a sale)
--   * a typing mistake is voided, once, while nothing was settled of it
--     (SSSAL). Nothing else changes: no DELETE, UPDATE only of the void
--   * a customer payment settles old debts first (as_of, then id), then
--     installments in 0024's order; only debts with as_of <= received_on
--     (nobody pays a debt before it exists), only in the stores its receiver
--     accesses. "More than owed" counts both
--   * a payment's allocations, of both tables, sum to it; an old debt is
--     never settled beyond its amount nor once void (deferred, SSSUM)
--
-- Store scope (0013's policy): an old debt, its lines and its allocations
-- belong to the store it was recorded in.
--
-- Lock order (0024's, test-checked): recording takes the customer's lock,
-- then inserts. Voiding locks the old debt's row (the UPDATE), then the
-- customer's lock, then reads what was settled in a later statement. A
-- payment takes the customer's lock, then KEY SHARE on the old debts it
-- settles (their allocations' FK), which doesn't conflict with a void's row
-- lock. So a payment racing a void either committed first (the void is
-- refused) or finds the debt void.

CREATE TABLE old_debts (
  id              uuid PRIMARY KEY,
  tenant_id       uuid NOT NULL REFERENCES tenants (id),
  store_id        uuid NOT NULL,
  customer_id     uuid NOT NULL,
  idempotency_key uuid NOT NULL,
  opening_cents   bigint NOT NULL CHECK (opening_cents >= 0),
  amount_cents    bigint NOT NULL CHECK (amount_cents > 0),
  line_count      smallint NOT NULL CHECK (line_count BETWEEN 0 AND 300),
  as_of           date NOT NULL,
  due_on          date,
  note            text CHECK (catalog_text_ok(note, 500, true)),
  -- The API's clock (injected, so tests pin it).
  recorded_at     timestamptz NOT NULL,
  created_by      uuid NOT NULL,
  voided_at       timestamptz,
  voided_by       uuid,
  void_reason     text CHECK (catalog_text_ok(void_reason, 500, true)),
  CONSTRAINT old_debts_as_of_in_range CHECK (
    as_of BETWEEN DATE '2000-01-01' AND inventory_local_date(recorded_at)),
  CONSTRAINT old_debts_due_on_in_range CHECK (
    due_on BETWEEN DATE '2000-01-01'
           AND (inventory_local_date(recorded_at) + interval '5 years')::date),
  CONSTRAINT old_debts_void_recorded CHECK (
    (voided_at IS NULL) = (voided_by IS NULL) AND (voided_at IS NOT NULL OR void_reason IS NULL)),
  CONSTRAINT old_debts_idempotency_key UNIQUE (tenant_id, idempotency_key),
  UNIQUE (tenant_id, id, store_id),
  UNIQUE (tenant_id, id, store_id, customer_id),
  FOREIGN KEY (tenant_id, store_id) REFERENCES stores (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES users (tenant_id, id),
  FOREIGN KEY (tenant_id, voided_by) REFERENCES users (tenant_id, id)
);
CREATE UNIQUE INDEX old_debts_one_live_key ON old_debts (tenant_id, customer_id, store_id)
  WHERE voided_at IS NULL;
CREATE INDEX old_debts_customer_idx ON old_debts (tenant_id, customer_id, as_of, id);

CREATE TABLE old_debt_lines (
  tenant_id    uuid NOT NULL,
  old_debt_id  uuid NOT NULL,
  store_id     uuid NOT NULL,
  position     smallint NOT NULL CHECK (position BETWEEN 0 AND 299),
  kind         text NOT NULL CHECK (kind IN ('purchase', 'payment')),
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  -- NULL: the card doesn't say. Never after the debt's as_of (deferred).
  happened_on  date CHECK (happened_on >= DATE '2000-01-01'),
  description  text CHECK (catalog_text_ok(description, 200, false)),
  PRIMARY KEY (old_debt_id, position),
  FOREIGN KEY (tenant_id, old_debt_id, store_id) REFERENCES old_debts (tenant_id, id, store_id)
);

-- How much of a customer payment went to an old debt. store_id is the debt's.
CREATE TABLE old_debt_allocations (
  tenant_id           uuid NOT NULL,
  customer_payment_id uuid NOT NULL,
  customer_id         uuid NOT NULL,
  old_debt_id         uuid NOT NULL,
  store_id            uuid NOT NULL,
  amount_cents        bigint NOT NULL CHECK (amount_cents > 0),
  PRIMARY KEY (customer_payment_id, old_debt_id),
  FOREIGN KEY (tenant_id, customer_payment_id, customer_id)
    REFERENCES customer_payments (tenant_id, id, customer_id),
  FOREIGN KEY (tenant_id, old_debt_id, store_id, customer_id)
    REFERENCES old_debts (tenant_id, id, store_id, customer_id)
);
CREATE INDEX old_debt_allocations_debt_idx ON old_debt_allocations (tenant_id, old_debt_id);

-- ---------------------------------------------------------------------------
-- The document: author stamped, customer not archived; the only update is
-- the void, once, stamped.
-- ---------------------------------------------------------------------------
CREATE FUNCTION sales_guard_old_debt_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  NEW.created_by := inventory_actor();
  IF (SELECT archived FROM customers WHERE id = NEW.customer_id) THEN
    RAISE EXCEPTION 'customer % is archived; unarchive them to record what they owe', NEW.customer_id
      USING ERRCODE = 'SSCUS';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER old_debts_guard_insert BEFORE INSERT ON old_debts
  FOR EACH ROW EXECUTE FUNCTION sales_guard_old_debt_insert();

CREATE FUNCTION sales_guard_old_debt_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  v_settled bigint;
BEGIN
  IF OLD.voided_at IS NOT NULL THEN
    RAISE EXCEPTION 'old debt % is already voided', OLD.id USING ERRCODE = 'SSSAL';
  END IF;
  IF NEW.voided_at IS NULL THEN
    RAISE EXCEPTION 'old debt % changes only by being voided', OLD.id USING ERRCODE = 'SSSAL';
  END IF;
  PERFORM sales_lock_customer(OLD.customer_id);
  -- A later statement than the lock: it sees a payment that committed while
  -- we waited.
  SELECT coalesce(sum(amount_cents), 0) INTO v_settled FROM old_debt_allocations
  WHERE tenant_id = OLD.tenant_id AND old_debt_id = OLD.id;
  IF v_settled > 0 THEN
    RAISE EXCEPTION 'old debt % can''t be voided: payments already settled % cents of it',
      OLD.id, v_settled USING ERRCODE = 'SSSAL';
  END IF;
  NEW.voided_by := inventory_actor();
  RETURN NEW;
END
$$;

CREATE TRIGGER old_debts_guard_update BEFORE UPDATE ON old_debts
  FOR EACH ROW EXECUTE FUNCTION sales_guard_old_debt_update();

-- ---------------------------------------------------------------------------
-- An old debt adds up (deferred, at commit; every role). Mirrored by
-- sales_domain::OldDebt.
-- ---------------------------------------------------------------------------
CREATE FUNCTION sales_assert_old_debt() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  v_id uuid;
  v_debt old_debts;
  v_lines bigint;
  v_sum numeric;
  v_latest date;
BEGIN
  -- Two statements: an old_debts row has no old_debt_id field to evaluate.
  IF TG_TABLE_NAME = 'old_debts' THEN
    v_id := NEW.id;
  ELSE
    v_id := NEW.old_debt_id;
  END IF;
  SELECT * INTO v_debt FROM old_debts WHERE id = v_id;
  SELECT count(*), v_debt.opening_cents
                   + coalesce(sum(CASE kind WHEN 'purchase' THEN amount_cents ELSE -amount_cents END), 0),
         max(happened_on)
  INTO v_lines, v_sum, v_latest FROM old_debt_lines WHERE old_debt_id = v_id;
  IF v_lines <> v_debt.line_count THEN
    RAISE EXCEPTION 'old debt % was recorded with % lines, has %', v_id, v_debt.line_count, v_lines
      USING ERRCODE = 'SSSUM';
  END IF;
  IF v_sum <> v_debt.amount_cents THEN
    RAISE EXCEPTION 'old debt %: the balance is % cents but the card adds up to % cents',
      v_id, v_debt.amount_cents, v_sum USING ERRCODE = 'SSSUM';
  END IF;
  IF v_latest > v_debt.as_of THEN
    RAISE EXCEPTION 'old debt %: a line of % is after its balance''s day, %',
      v_id, to_char(v_latest, 'YYYY-MM-DD'), to_char(v_debt.as_of, 'YYYY-MM-DD')
      USING ERRCODE = 'SSSUM';
  END IF;
  RETURN NULL;
END
$$;

CREATE CONSTRAINT TRIGGER old_debts_adds_up AFTER INSERT ON old_debts
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sales_assert_old_debt();
CREATE CONSTRAINT TRIGGER old_debt_lines_adds_up AFTER INSERT ON old_debt_lines
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sales_assert_old_debt();

-- An old debt is never settled beyond its amount, nor once void.
CREATE FUNCTION sales_assert_old_debt_allocation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  v_amount bigint;
  v_voided timestamptz;
  v_settled bigint;
BEGIN
  SELECT d.amount_cents, d.voided_at,
         (SELECT coalesce(sum(a.amount_cents), 0) FROM old_debt_allocations a
          WHERE a.tenant_id = d.tenant_id AND a.old_debt_id = d.id)
  INTO v_amount, v_voided, v_settled
  FROM old_debts d WHERE d.tenant_id = NEW.tenant_id AND d.id = NEW.old_debt_id;
  IF v_settled > v_amount THEN
    RAISE EXCEPTION 'old debt % is % cents but payments settle % cents of it',
      NEW.old_debt_id, v_amount, v_settled USING ERRCODE = 'SSSUM';
  END IF;
  IF v_voided IS NOT NULL THEN
    RAISE EXCEPTION 'old debt % is void', NEW.old_debt_id USING ERRCODE = 'SSSUM';
  END IF;
  RETURN NULL;
END
$$;

CREATE CONSTRAINT TRIGGER old_debt_allocations_within AFTER INSERT ON old_debt_allocations
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sales_assert_old_debt_allocation();

-- ---------------------------------------------------------------------------
-- 0024's and 0033's functions, now with old debts. CREATE OR REPLACE keeps
-- their owner and, for the definer one, its revoked EXECUTE.
-- ---------------------------------------------------------------------------
-- A customer payment is settled in full by its allocations, of both kinds.
CREATE OR REPLACE FUNCTION sales_assert_payment_settles() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  v_amount bigint;
  v_settled bigint;
BEGIN
  -- The row as it is now, not as it was inserted.
  SELECT amount_cents INTO v_amount FROM customer_payments WHERE id = NEW.id;
  SELECT (SELECT coalesce(sum(amount_cents), 0) FROM customer_payment_allocations
          WHERE customer_payment_id = NEW.id)
       + (SELECT coalesce(sum(amount_cents), 0) FROM old_debt_allocations
          WHERE customer_payment_id = NEW.id) INTO v_settled;
  IF v_settled <> v_amount THEN
    RAISE EXCEPTION 'customer payment % of % cents settles % cents of installments and old debts',
      NEW.id, v_amount, v_settled USING ERRCODE = 'SSSUM';
  END IF;
  RETURN NULL;
END
$$;

-- Settles old debts of until received_on, by (as_of, id), then installments
-- of sales made until received_on in 0024's order (sales_domain::SettlingOrder).
-- Definer: RLS is bypassed, so tenant and store reach are filtered by hand.
-- The message about a past day keeps 0033's words, which the web reads; the
-- cents in it count old debts too.
CREATE OR REPLACE FUNCTION sales_allocate_payment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  v_debts uuid[];
  v_payments uuid[];
  v_numbers smallint[];
  v_sales uuid[];
  v_stores uuid[];
  v_owed bigint[];
  v_shares bigint[];
  v_owed_then bigint;
  v_owed_now bigint;
BEGIN
  PERFORM sales_lock_customer(NEW.customer_id);
  -- A later statement than the lock: it sees what committed while we waited.
  WITH owing AS (
    SELECT row_number() OVER (ORDER BY d.as_of, d.id) AS place, 1 AS turn,
           d.id AS old_debt_id, NULL::uuid AS payment_id, NULL::smallint AS number,
           NULL::uuid AS sale_id, d.store_id, d.as_of <= NEW.received_on AS made_by_then,
           d.amount_cents - coalesce((
             SELECT sum(a.amount_cents) FROM old_debt_allocations a
             WHERE a.tenant_id = d.tenant_id AND a.old_debt_id = d.id), 0)::bigint AS owed
    FROM old_debts d
    WHERE d.tenant_id = NEW.tenant_id AND d.customer_id = NEW.customer_id
      AND d.voided_at IS NULL
      AND d.store_id = ANY (inventory_actor_store_ids())
    UNION ALL
    SELECT row_number() OVER (ORDER BY i.due_on, s.sold_at, i.sale_id, i.number), 2,
           NULL, i.payment_id, i.number, i.sale_id, i.store_id, s.sold_on <= NEW.received_on,
           i.amount_cents - coalesce((
             SELECT sum(a.amount_cents) FROM customer_payment_allocations a
             WHERE a.tenant_id = i.tenant_id AND a.payment_id = i.payment_id
               AND a.number = i.number), 0)::bigint
    FROM sale_installments i
    JOIN sales s ON s.tenant_id = i.tenant_id AND s.id = i.sale_id
    WHERE i.tenant_id = NEW.tenant_id AND i.customer_id = NEW.customer_id
      AND i.voided_at IS NULL
      AND i.store_id = ANY (inventory_actor_store_ids())
  ), o AS (SELECT * FROM owing WHERE owed > 0)
  SELECT array_agg(o.old_debt_id ORDER BY o.turn, o.place) FILTER (WHERE o.made_by_then),
         array_agg(o.payment_id ORDER BY o.turn, o.place) FILTER (WHERE o.made_by_then),
         array_agg(o.number ORDER BY o.turn, o.place) FILTER (WHERE o.made_by_then),
         array_agg(o.sale_id ORDER BY o.turn, o.place) FILTER (WHERE o.made_by_then),
         array_agg(o.store_id ORDER BY o.turn, o.place) FILTER (WHERE o.made_by_then),
         array_agg(o.owed ORDER BY o.turn, o.place) FILTER (WHERE o.made_by_then),
         coalesce(sum(o.owed) FILTER (WHERE o.made_by_then), 0)::bigint,
         coalesce(sum(o.owed), 0)::bigint
  INTO v_debts, v_payments, v_numbers, v_sales, v_stores, v_owed, v_owed_then, v_owed_now
  FROM o;
  IF NEW.amount_cents > v_owed_then AND v_owed_then < v_owed_now THEN
    RAISE EXCEPTION 'a payment of % cents on % is more than the % cents owed of sales made until then',
      NEW.amount_cents, to_char(NEW.received_on, 'YYYY-MM-DD'), v_owed_then
      USING ERRCODE = 'SSPAY';
  END IF;
  v_shares := sales_allocate(NEW.amount_cents, coalesce(v_owed, ARRAY[]::bigint[]));
  INSERT INTO old_debt_allocations (tenant_id, customer_payment_id, customer_id, old_debt_id,
                                    store_id, amount_cents)
  SELECT NEW.tenant_id, NEW.id, NEW.customer_id, u.old_debt_id, u.store_id, u.share
  FROM unnest(v_debts, v_stores, v_shares) AS u (old_debt_id, store_id, share)
  WHERE u.share > 0 AND u.old_debt_id IS NOT NULL;
  INSERT INTO customer_payment_allocations (tenant_id, customer_payment_id, customer_id, sale_id,
                                            store_id, payment_id, number, amount_cents)
  SELECT NEW.tenant_id, NEW.id, NEW.customer_id, u.sale_id, u.store_id, u.payment_id, u.number,
         u.share
  FROM unnest(v_payments, v_numbers, v_sales, v_stores, v_shares)
       AS u (payment_id, number, sale_id, store_id, share)
  WHERE u.share > 0 AND u.payment_id IS NOT NULL;
  RETURN NULL;
END
$$;

-- ---------------------------------------------------------------------------
-- RLS: an old debt, its lines and what was settled of it belong to its
-- store (0013's policy).
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['old_debts', 'old_debt_lines', 'old_debt_allocations'] LOOP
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
-- Grants: the app role records and voids old debts; only the allocating
-- trigger (as stockshift_auth) settles them.
-- ---------------------------------------------------------------------------
GRANT SELECT ON old_debts, old_debt_lines, old_debt_allocations TO stockshift_app;
GRANT INSERT (id, tenant_id, store_id, customer_id, idempotency_key, opening_cents, amount_cents,
              line_count, as_of, due_on, note, recorded_at),
      UPDATE (voided_at, void_reason)
  ON old_debts TO stockshift_app;
GRANT INSERT (tenant_id, old_debt_id, store_id, position, kind, amount_cents, happened_on,
              description)
  ON old_debt_lines TO stockshift_app;
GRANT SELECT ON old_debts TO stockshift_auth;
GRANT SELECT, INSERT ON old_debt_allocations TO stockshift_auth;
