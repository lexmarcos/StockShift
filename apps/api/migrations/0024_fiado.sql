-- Fiado: part (or all) of a sale paid later, in 1..12 monthly installments,
-- and what customers pay towards them. Every rule is a constraint or a
-- trigger; the sales module maps the SQLSTATEs (mirrors in sales-domain:
-- installments.rs, allocation.rs, test-checked against these functions):
--
--   * a sale has at most one fiado payment row (partial unique
--     sale_payments_one_fiado_key), carrying its terms: installment_count
--     1..12 and first_due_on (CHECKs: terms exactly on fiado rows, at
--     least 1 cent per installment). The old refusal
--     (sale_payments_no_fiado_yet) is dropped
--   * fiado needs a customer, and the first due date is between the sale's
--     date (inventory_local_date(sold_at), America/Fortaleza) and 12 months
--     later (trigger, SSFIA)
--   * the installments are written by the database from the terms (definer
--     trigger; the app role only reads them): installment n is due
--     first_due_on + (n - 1) months, PostgreSQL clamping to the month's last
--     day (Jan 31 -> Feb 28 -> Mar 31: counted from the first date);
--     amounts equal, the leftover cents on the last one. An installment
--     belongs to its sale's store and customer (composite FKs)
--   * a sale adds up, at commit: its fiado row's installments are as many
--     as its terms say and sum to its amount (deferred, SSSUM)
--   * customers pay (customer_payments: cash, pix or a card, > 0, one per
--     idempotency key and company). The database settles the customer's
--     open installments with it, oldest due date first (then the older
--     sale, then the installment number), partially when short: a definer
--     trigger on the payment, under the customer's lock, writes the
--     allocations (the app role can't). More than the customer owes is
--     refused naming both numbers (SSPAY)
--   * a payment's allocations sum to it; an installment's allocations never
--     exceed it and never go to a void installment (deferred, SSSUM)
--   * cancelling a sale voids its installments (definer trigger, under the
--     customer's lock); what must be refunded (sales_received_cents) is
--     every payment but fiado plus what customers' payments settled of its
--     installments. A payment that also settled another sale stays as it
--     was: only this sale's share is refunded
--
-- Store scope (0013's policy): an installment and its allocations belong to
-- the sale's store; a customer payment to the store it was received in (one
-- the caller accesses, sent by the client). A payment settles only the
-- installments of stores its receiver accesses: the allocating trigger
-- bypasses RLS (definer) and filters by inventory_actor_store_ids() by
-- hand, the same set the policy uses. Installments of stores the receiver
-- can't access are neither counted in what the customer owes nor settled;
-- someone who accesses them receives those. So a balance, the "more than
-- owed" refusal and the late list all agree for one caller. Someone who
-- accesses a settled installment's store but not the store the payment was
-- received in sees the installment paid (its allocations), not the payment.
--
-- Lock order (no deadlocks; test-checked with pg_stat_activity lock waits):
--   * a customer payment: the payment row (new), then the customer's lock
--     (sales_lock_customer, transaction advisory lock), then reads what is
--     open in a later statement (READ COMMITTED: it sees every payment
--     committed while it waited) and writes allocations (KEY SHARE on the
--     installments). It never locks a sale or a unit.
--   * a cancellation: the sale row, then (if it has installments) the
--     customer's lock, then voids the installments; then its units in code
--     order (0021). A racing payment either committed first (its money is
--     then part of what must be refunded) or waits and finds the
--     installments void.
--   * making a sale never takes the customer's lock: it holds units, and a
--     cancellation takes the customer's lock before its units.
--
--   SSFIA  fiado rule (no customer, first due date out of range)          -> 422
--   SSPAY  a customer payment more than what they owe                     -> 422
--   SSSUM  installments / allocations don't add up                        -> 422

-- ---------------------------------------------------------------------------
-- The customer's lock: serializes everything that reads what a customer
-- owes and then changes it (payments, cancellations). Any isolation but READ
-- COMMITTED is refused: a fixed snapshot would read the balance as it was
-- before the lock was granted.
-- ---------------------------------------------------------------------------
CREATE FUNCTION sales_lock_customer(p_customer uuid) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'fiado changes need READ COMMITTED isolation, not %',
      current_setting('transaction_isolation') USING ERRCODE = 'SSPAY';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('sales_customer:' || p_customer::text, 0));
END
$$;

-- ---------------------------------------------------------------------------
-- Fiado terms on the payment row.
-- ---------------------------------------------------------------------------
ALTER TABLE sale_payments DROP CONSTRAINT sale_payments_no_fiado_yet;
ALTER TABLE sale_payments
  ADD COLUMN installment_count smallint
    CHECK (installment_count BETWEEN 1 AND 12),
  ADD COLUMN first_due_on date,
  ADD CONSTRAINT sale_payments_fiado_terms
    CHECK ((method = 'fiado') = (installment_count IS NOT NULL)
           AND (installment_count IS NULL) = (first_due_on IS NULL)),
  ADD CONSTRAINT sale_payments_fiado_splits
    CHECK (installment_count IS NULL OR amount_cents >= installment_count),
  ADD CONSTRAINT sale_payments_installment_key UNIQUE (tenant_id, id, method, sale_id, store_id);
CREATE UNIQUE INDEX sale_payments_one_fiado_key ON sale_payments (sale_id) WHERE method = 'fiado';
GRANT INSERT (installment_count, first_due_on) ON sale_payments TO stockshift_app;

-- An installment names its sale's customer: (sale, store, customer) must be
-- a sale's, so a sale without a customer can't have installments.
ALTER TABLE sales ADD CONSTRAINT sales_customer_key UNIQUE (tenant_id, id, store_id, customer_id);

-- Mirrors sales_domain::months_after: installment n of a plan starting on
-- p_first, PostgreSQL clamping the day to the month's end.
CREATE FUNCTION sales_installment_due_on(p_first date, p_number integer) RETURNS date
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path = pg_catalog, public
AS $$ SELECT (p_first + make_interval(months => p_number - 1))::date $$;

-- Mirrors sales_domain::plan: equal shares, the leftover on the last.
CREATE FUNCTION sales_installment_amount(p_total bigint, p_count integer, p_number integer)
RETURNS bigint
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path = pg_catalog, public
AS $$
  SELECT p_total / p_count + CASE WHEN p_number = p_count THEN p_total % p_count ELSE 0 END
$$;

CREATE TABLE sale_installments (
  tenant_id    uuid NOT NULL,
  sale_id      uuid NOT NULL,
  store_id     uuid NOT NULL,
  customer_id  uuid NOT NULL,
  payment_id   uuid NOT NULL,
  method       text NOT NULL DEFAULT 'fiado' CHECK (method = 'fiado'),
  number       smallint NOT NULL CHECK (number BETWEEN 1 AND 12),
  due_on       date NOT NULL,
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  -- Set when the sale is cancelled: nothing more is owed on it.
  voided_at    timestamptz,
  PRIMARY KEY (payment_id, number),
  UNIQUE (tenant_id, payment_id, number, sale_id, store_id, customer_id),
  FOREIGN KEY (tenant_id, payment_id, method, sale_id, store_id)
    REFERENCES sale_payments (tenant_id, id, method, sale_id, store_id),
  FOREIGN KEY (tenant_id, sale_id, store_id, customer_id)
    REFERENCES sales (tenant_id, id, store_id, customer_id)
);
CREATE INDEX sale_installments_customer_idx ON sale_installments (tenant_id, customer_id, due_on);
CREATE INDEX sale_installments_sale_idx ON sale_installments (tenant_id, sale_id);

-- Writes a fiado row's installments. Definer: the app role can't write them.
CREATE FUNCTION sales_write_installments() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  v_customer uuid;
  v_today date;
  v_latest date;
BEGIN
  SELECT customer_id, inventory_local_date(sold_at) INTO v_customer, v_today
  FROM sales WHERE tenant_id = NEW.tenant_id AND id = NEW.sale_id;
  IF v_customer IS NULL THEN
    RAISE EXCEPTION 'fiado needs a customer: sale % has none', NEW.sale_id USING ERRCODE = 'SSFIA';
  END IF;
  v_latest := (v_today + interval '12 months')::date;
  IF NEW.first_due_on NOT BETWEEN v_today AND v_latest THEN
    RAISE EXCEPTION 'the first installment is due on %; it must be between % (the sale''s date) and %',
      to_char(NEW.first_due_on, 'YYYY-MM-DD'), to_char(v_today, 'YYYY-MM-DD'),
      to_char(v_latest, 'YYYY-MM-DD') USING ERRCODE = 'SSFIA';
  END IF;
  INSERT INTO sale_installments (tenant_id, sale_id, store_id, customer_id, payment_id, number,
                                 due_on, amount_cents)
  SELECT NEW.tenant_id, NEW.sale_id, NEW.store_id, v_customer, NEW.id, n,
         sales_installment_due_on(NEW.first_due_on, n),
         sales_installment_amount(NEW.amount_cents, NEW.installment_count, n)
  FROM generate_series(1, NEW.installment_count) AS n;
  RETURN NULL;
END
$$;
ALTER FUNCTION sales_write_installments() OWNER TO stockshift_auth;
REVOKE EXECUTE ON FUNCTION sales_write_installments() FROM PUBLIC;

CREATE TRIGGER sale_payments_write_installments AFTER INSERT ON sale_payments
  FOR EACH ROW WHEN (NEW.method = 'fiado') EXECUTE FUNCTION sales_write_installments();

-- An installment changes only by being voided, once, when its sale is
-- cancelled (grants: only stockshift_auth may update, and only voided_at).
CREATE FUNCTION sales_guard_installment_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.voided_at IS NOT DISTINCT FROM OLD.voided_at THEN
    RETURN NEW;
  END IF;
  IF OLD.voided_at IS NOT NULL
     OR (SELECT status FROM sales WHERE tenant_id = OLD.tenant_id AND id = OLD.sale_id)
        IS DISTINCT FROM 'cancelled' THEN
    RAISE EXCEPTION 'installment % of sale % is voided only once, by cancelling the sale',
      OLD.number, OLD.sale_id USING ERRCODE = 'SSSAL';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER sale_installments_guard_update BEFORE UPDATE ON sale_installments
  FOR EACH ROW EXECUTE FUNCTION sales_guard_installment_update();

-- ---------------------------------------------------------------------------
-- Customer payments and what they settle.
-- ---------------------------------------------------------------------------
CREATE TABLE customer_payments (
  id              uuid PRIMARY KEY,
  tenant_id       uuid NOT NULL REFERENCES tenants (id),
  -- Where the money was received (the receiver's current store).
  store_id        uuid NOT NULL,
  customer_id     uuid NOT NULL,
  idempotency_key uuid NOT NULL,
  method          text NOT NULL CHECK (method IN ('cash', 'pix', 'debit_card', 'credit_card')),
  amount_cents    bigint NOT NULL CHECK (amount_cents > 0),
  note            text CHECK (catalog_text_ok(note, 500, true)),
  -- The API's clock (injected, so tests pin it).
  received_at     timestamptz NOT NULL,
  created_by      uuid NOT NULL,
  UNIQUE (tenant_id, id, customer_id),
  CONSTRAINT customer_payments_idempotency_key UNIQUE (tenant_id, idempotency_key),
  FOREIGN KEY (tenant_id, store_id) REFERENCES stores (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES users (tenant_id, id)
);
CREATE INDEX customer_payments_customer_idx
  ON customer_payments (tenant_id, customer_id, received_at DESC, id DESC);

CREATE TRIGGER customer_payments_stamp_author BEFORE INSERT ON customer_payments
  FOR EACH ROW EXECUTE FUNCTION inventory_stamp_author();

-- How much of a customer payment went to which installment. store_id is
-- the installment's (its sale's) store.
CREATE TABLE customer_payment_allocations (
  tenant_id           uuid NOT NULL,
  customer_payment_id uuid NOT NULL,
  customer_id         uuid NOT NULL,
  sale_id             uuid NOT NULL,
  store_id            uuid NOT NULL,
  payment_id          uuid NOT NULL,
  number              smallint NOT NULL,
  amount_cents        bigint NOT NULL CHECK (amount_cents > 0),
  PRIMARY KEY (customer_payment_id, payment_id, number),
  FOREIGN KEY (tenant_id, customer_payment_id, customer_id)
    REFERENCES customer_payments (tenant_id, id, customer_id),
  FOREIGN KEY (tenant_id, payment_id, number, sale_id, store_id, customer_id)
    REFERENCES sale_installments (tenant_id, payment_id, number, sale_id, store_id, customer_id)
);
CREATE INDEX customer_payment_allocations_installment_idx
  ON customer_payment_allocations (tenant_id, payment_id, number);
CREATE INDEX customer_payment_allocations_sale_idx
  ON customer_payment_allocations (tenant_id, sale_id);

-- Mirrors sales_domain::allocate: p_owed is what each open installment
-- still owes, oldest first; each gets all it owes until the money runs out.
-- More than the total is refused, naming both.
CREATE FUNCTION sales_allocate(p_amount bigint, p_owed bigint[]) RETURNS bigint[]
LANGUAGE plpgsql IMMUTABLE STRICT SET search_path = pg_catalog, public
AS $$
DECLARE
  v_total numeric := (SELECT coalesce(sum(o), 0) FROM unnest(p_owed) AS o);
  v_left bigint := p_amount;
  v_owed bigint;
  v_shares bigint[] := ARRAY[]::bigint[];
BEGIN
  IF p_amount > v_total THEN
    RAISE EXCEPTION 'a payment of % cents is more than the % cents the customer owes',
      p_amount, v_total USING ERRCODE = 'SSPAY';
  END IF;
  FOREACH v_owed IN ARRAY p_owed LOOP
    v_shares := v_shares || least(v_left, v_owed);
    v_left := v_left - least(v_left, v_owed);
  END LOOP;
  RETURN v_shares;
END
$$;

-- Settles the customer's open installments with a new payment. Definer:
-- the app role can't write allocations; RLS is bypassed, so tenant and
-- store reach are filtered by hand (inventory_actor_store_ids(), the set
-- 0013's policy uses).
CREATE FUNCTION sales_allocate_payment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  v_payments uuid[];
  v_numbers smallint[];
  v_sales uuid[];
  v_stores uuid[];
  v_owed bigint[];
BEGIN
  PERFORM sales_lock_customer(NEW.customer_id);
  -- A later statement than the lock: it sees what committed while we waited.
  SELECT array_agg(o.payment_id ORDER BY o.due_on, o.sold_at, o.sale_id, o.number),
         array_agg(o.number ORDER BY o.due_on, o.sold_at, o.sale_id, o.number),
         array_agg(o.sale_id ORDER BY o.due_on, o.sold_at, o.sale_id, o.number),
         array_agg(o.store_id ORDER BY o.due_on, o.sold_at, o.sale_id, o.number),
         array_agg(o.owed ORDER BY o.due_on, o.sold_at, o.sale_id, o.number)
  INTO v_payments, v_numbers, v_sales, v_stores, v_owed
  FROM (
    SELECT i.payment_id, i.number, i.sale_id, i.store_id, i.due_on, s.sold_at,
           i.amount_cents - coalesce((
             SELECT sum(a.amount_cents) FROM customer_payment_allocations a
             WHERE a.tenant_id = i.tenant_id AND a.payment_id = i.payment_id
               AND a.number = i.number), 0)::bigint AS owed
    FROM sale_installments i
    JOIN sales s ON s.tenant_id = i.tenant_id AND s.id = i.sale_id
    WHERE i.tenant_id = NEW.tenant_id AND i.customer_id = NEW.customer_id
      AND i.voided_at IS NULL
      AND i.store_id = ANY (inventory_actor_store_ids())
  ) AS o
  WHERE o.owed > 0;
  INSERT INTO customer_payment_allocations (tenant_id, customer_payment_id, customer_id, sale_id,
                                            store_id, payment_id, number, amount_cents)
  SELECT NEW.tenant_id, NEW.id, NEW.customer_id, u.sale_id, u.store_id, u.payment_id, u.number,
         u.share
  FROM unnest(v_payments, v_numbers, v_sales, v_stores,
              sales_allocate(NEW.amount_cents, coalesce(v_owed, ARRAY[]::bigint[])))
       AS u (payment_id, number, sale_id, store_id, share)
  WHERE u.share > 0;
  RETURN NULL;
END
$$;
ALTER FUNCTION sales_allocate_payment() OWNER TO stockshift_auth;
REVOKE EXECUTE ON FUNCTION sales_allocate_payment() FROM PUBLIC;

CREATE TRIGGER customer_payments_allocate AFTER INSERT ON customer_payments
  FOR EACH ROW EXECUTE FUNCTION sales_allocate_payment();

-- Cancelling a sale voids its installments, under the customer's lock (a
-- payment racing the cancellation either committed first, and is refunded,
-- or finds them void). Definer: the app role can't update installments.
CREATE FUNCTION sales_void_installments() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM sale_installments
                 WHERE tenant_id = NEW.tenant_id AND sale_id = NEW.id) THEN
    RETURN NULL;
  END IF;
  PERFORM sales_lock_customer(NEW.customer_id);
  UPDATE sale_installments SET voided_at = NEW.cancelled_at
  WHERE tenant_id = NEW.tenant_id AND sale_id = NEW.id AND voided_at IS NULL;
  RETURN NULL;
END
$$;
ALTER FUNCTION sales_void_installments() OWNER TO stockshift_auth;
REVOKE EXECUTE ON FUNCTION sales_void_installments() FROM PUBLIC;

CREATE TRIGGER sales_void_installments AFTER UPDATE OF status ON sales
  FOR EACH ROW WHEN (NEW.status = 'cancelled' AND NEW.customer_id IS NOT NULL)
  EXECUTE FUNCTION sales_void_installments();

-- ---------------------------------------------------------------------------
-- What a cancellation refunds: every payment but fiado, plus what customer
-- payments settled of this sale's installments.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION sales_received_cents(p_sale uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, public
AS $$
  SELECT (SELECT coalesce(sum(amount_cents), 0) FROM sale_payments
          WHERE sale_id = p_sale AND method <> 'fiado')::bigint
       + (SELECT coalesce(sum(amount_cents), 0) FROM customer_payment_allocations
          WHERE sale_id = p_sale)::bigint
$$;

-- ---------------------------------------------------------------------------
-- Adds up, at commit (deferred; every role).
-- ---------------------------------------------------------------------------
-- A sale's fiado row has as many installments as its terms say, summing to
-- its amount.
CREATE FUNCTION sales_assert_installments(p_sale uuid) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  v_amount bigint;
  v_terms integer;
  v_count integer;
  v_sum bigint;
BEGIN
  SELECT p.amount_cents, p.installment_count, count(i.number), coalesce(sum(i.amount_cents), 0)
  INTO v_amount, v_terms, v_count, v_sum
  FROM sale_payments p
  LEFT JOIN sale_installments i ON i.tenant_id = p.tenant_id AND i.payment_id = p.id
  WHERE p.sale_id = p_sale AND p.method = 'fiado'
  GROUP BY p.id, p.amount_cents, p.installment_count;
  IF FOUND AND (v_count <> v_terms OR v_sum <> v_amount) THEN
    RAISE EXCEPTION 'sale %: fiado of % cents in % installments has % installments summing to % cents',
      p_sale, v_amount, v_terms, v_count, v_sum USING ERRCODE = 'SSSUM';
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION sales_assert_money(p_sale sales) RETURNS void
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
  PERFORM sales_assert_installments(p_sale.id);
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

-- A customer payment is settled in full by its allocations.
CREATE FUNCTION sales_assert_payment_settles() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  v_amount bigint;
  v_settled bigint;
BEGIN
  -- The row as it is now, not as it was inserted.
  SELECT amount_cents INTO v_amount FROM customer_payments WHERE id = NEW.id;
  SELECT coalesce(sum(amount_cents), 0) INTO v_settled
  FROM customer_payment_allocations WHERE customer_payment_id = NEW.id;
  IF v_settled <> v_amount THEN
    RAISE EXCEPTION 'customer payment % of % cents settles % cents of installments',
      NEW.id, v_amount, v_settled USING ERRCODE = 'SSSUM';
  END IF;
  RETURN NULL;
END
$$;

CREATE CONSTRAINT TRIGGER customer_payments_settle AFTER INSERT ON customer_payments
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sales_assert_payment_settles();

-- An installment is never settled beyond its amount, nor once void.
CREATE FUNCTION sales_assert_allocation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  v_amount bigint;
  v_voided timestamptz;
  v_settled bigint;
BEGIN
  SELECT i.amount_cents, i.voided_at,
         (SELECT coalesce(sum(a.amount_cents), 0) FROM customer_payment_allocations a
          WHERE a.tenant_id = i.tenant_id AND a.payment_id = i.payment_id AND a.number = i.number)
  INTO v_amount, v_voided, v_settled
  FROM sale_installments i
  WHERE i.tenant_id = NEW.tenant_id AND i.payment_id = NEW.payment_id AND i.number = NEW.number;
  IF v_settled > v_amount THEN
    RAISE EXCEPTION 'installment % of sale % is % cents but payments settle % cents of it',
      NEW.number, NEW.sale_id, v_amount, v_settled USING ERRCODE = 'SSSUM';
  END IF;
  IF v_voided IS NOT NULL THEN
    RAISE EXCEPTION 'installment % of sale % is void (the sale was cancelled)',
      NEW.number, NEW.sale_id USING ERRCODE = 'SSSUM';
  END IF;
  RETURN NULL;
END
$$;

CREATE CONSTRAINT TRIGGER customer_payment_allocations_within AFTER INSERT
  ON customer_payment_allocations
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sales_assert_allocation();

-- ---------------------------------------------------------------------------
-- RLS: installments and allocations belong to their sale's store, a
-- customer payment to the store it was received in (0013's policy).
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['sale_installments', 'customer_payments',
                                 'customer_payment_allocations'] LOOP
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
-- Grants: the app role reads installments and allocations and records
-- payments; the database writes the rest (definer triggers, as
-- stockshift_auth). Nothing is updated or deleted by the app.
-- ---------------------------------------------------------------------------
GRANT SELECT ON sale_installments, customer_payments, customer_payment_allocations
  TO stockshift_app;
GRANT INSERT (id, tenant_id, store_id, customer_id, idempotency_key, method, amount_cents, note,
              received_at)
  ON customer_payments TO stockshift_app;
GRANT SELECT ON sale_payments, customer_payments TO stockshift_auth;
GRANT SELECT, INSERT, UPDATE (voided_at) ON sale_installments TO stockshift_auth;
GRANT SELECT, INSERT ON customer_payment_allocations TO stockshift_auth;
