-- The day a sale or a customer payment happened, apart from when it was
-- recorded. Both are sometimes typed in days later, and month reports need
-- the real day.
--
-- sold_at / received_at stay the record instant, from the API's injected
-- Clock: reservations, idempotent replays, the settling order between equal
-- due dates and "registered later" use them. sold_on / received_on are the
-- business date, chosen by the seller:
--   - between 60 days before the record day and that day, never in the
--     future (CHECK; sales_domain::BusinessDate says it first, with a 422);
--   - absent on insert = the record day (sales a payment link makes, 0027,
--     always are);
--   - never changed later: the app role has no UPDATE on them.
-- What follows the business date: a lot's expiry, the fiado first due date
-- and what a payment settles (only sales made until its date: nobody pays a
-- debt before it exists). The listings sort by it.
--
-- The backfill runs in the type change, which rewrites the rows without
-- UPDATE: sales_guard_update refuses any update but a cancellation, and row
-- security is forced on both tables.
ALTER TABLE sales ADD COLUMN sold_on date;
ALTER TABLE sales
  ALTER COLUMN sold_on TYPE date USING inventory_local_date(sold_at),
  ALTER COLUMN sold_on SET NOT NULL,
  ADD CONSTRAINT sales_sold_on_recent CHECK (
    sold_on BETWEEN inventory_local_date(sold_at) - 60 AND inventory_local_date(sold_at));

ALTER TABLE customer_payments ADD COLUMN received_on date;
ALTER TABLE customer_payments
  ALTER COLUMN received_on TYPE date USING inventory_local_date(received_at),
  ALTER COLUMN received_on SET NOT NULL,
  ADD CONSTRAINT customer_payments_received_on_recent CHECK (
    received_on BETWEEN inventory_local_date(received_at) - 60 AND inventory_local_date(received_at));

GRANT INSERT (sold_on) ON sales TO stockshift_app;
GRANT INSERT (received_on) ON customer_payments TO stockshift_app;

CREATE FUNCTION sales_default_sold_on() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  NEW.sold_on := inventory_local_date(NEW.sold_at);
  RETURN NEW;
END
$$;
CREATE TRIGGER sales_default_sold_on BEFORE INSERT ON sales
  FOR EACH ROW WHEN (NEW.sold_on IS NULL) EXECUTE FUNCTION sales_default_sold_on();

CREATE FUNCTION sales_default_received_on() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  NEW.received_on := inventory_local_date(NEW.received_at);
  RETURN NEW;
END
$$;
CREATE TRIGGER customer_payments_default_received_on BEFORE INSERT ON customer_payments
  FOR EACH ROW WHEN (NEW.received_on IS NULL) EXECUTE FUNCTION sales_default_received_on();

-- The listings' keysets.
DROP INDEX sales_listing_idx;
CREATE INDEX sales_listing_idx ON sales (tenant_id, sold_on DESC, sold_at DESC, id DESC);
DROP INDEX customer_payments_customer_idx;
CREATE INDEX customer_payments_customer_idx
  ON customer_payments (tenant_id, customer_id, received_on DESC, received_at DESC, id DESC);

-- ---------------------------------------------------------------------------
-- 0022's function, expiry judged on sold_on.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION inventory_assert_sale_change(p_change text, o units, n units) RETURNS void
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
  SELECT s.status, s.store_id, s.sold_on INTO v_sale FROM sales s WHERE s.id = n.sale_id;
  IF v_sale.status IS DISTINCT FROM 'completed' OR v_sale.store_id IS DISTINCT FROM o.store_id THEN
    RAISE EXCEPTION 'unit % is sold only by a live sale of its store', o.code USING ERRCODE = 'SSUNT';
  END IF;
  SELECT expires_on INTO v_expires FROM lots WHERE id = o.lot_id;
  IF v_expires < v_sale.sold_on THEN
    RAISE EXCEPTION 'unit % expired on %; it can''t be sold', o.code, v_expires
      USING ERRCODE = 'SSUNT';
  END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- 0024's functions. CREATE OR REPLACE keeps their owner (stockshift_auth)
-- and their revoked EXECUTE.
-- ---------------------------------------------------------------------------
-- First due date judged on sold_on.
CREATE OR REPLACE FUNCTION sales_write_installments() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  v_customer uuid;
  v_sold_on date;
  v_latest date;
BEGIN
  SELECT customer_id, sold_on INTO v_customer, v_sold_on
  FROM sales WHERE tenant_id = NEW.tenant_id AND id = NEW.sale_id;
  IF v_customer IS NULL THEN
    RAISE EXCEPTION 'fiado needs a customer: sale % has none', NEW.sale_id USING ERRCODE = 'SSFIA';
  END IF;
  v_latest := (v_sold_on + interval '12 months')::date;
  IF NEW.first_due_on NOT BETWEEN v_sold_on AND v_latest THEN
    RAISE EXCEPTION 'the first installment is due on %; it must be between % (the sale''s date) and %',
      to_char(NEW.first_due_on, 'YYYY-MM-DD'), to_char(v_sold_on, 'YYYY-MM-DD'),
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

-- Settles only installments of sales made until received_on. The order is
-- 0024's: due date, then the sale recorded first, id, number.
CREATE OR REPLACE FUNCTION sales_allocate_payment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  v_payments uuid[];
  v_numbers smallint[];
  v_sales uuid[];
  v_stores uuid[];
  v_owed bigint[];
  v_owed_then bigint;
  v_owed_now bigint;
BEGIN
  PERFORM sales_lock_customer(NEW.customer_id);
  -- A later statement than the lock: it sees what committed while we waited.
  WITH owing AS (
    SELECT i.payment_id, i.number, i.sale_id, i.store_id, i.due_on, s.sold_at,
           s.sold_on <= NEW.received_on AS made_by_then,
           i.amount_cents - coalesce((
             SELECT sum(a.amount_cents) FROM customer_payment_allocations a
             WHERE a.tenant_id = i.tenant_id AND a.payment_id = i.payment_id
               AND a.number = i.number), 0)::bigint AS owed
    FROM sale_installments i
    JOIN sales s ON s.tenant_id = i.tenant_id AND s.id = i.sale_id
    WHERE i.tenant_id = NEW.tenant_id AND i.customer_id = NEW.customer_id
      AND i.voided_at IS NULL
      AND i.store_id = ANY (inventory_actor_store_ids())
  ), o AS (SELECT * FROM owing WHERE owed > 0)
  SELECT array_agg(o.payment_id ORDER BY o.due_on, o.sold_at, o.sale_id, o.number)
           FILTER (WHERE o.made_by_then),
         array_agg(o.number ORDER BY o.due_on, o.sold_at, o.sale_id, o.number)
           FILTER (WHERE o.made_by_then),
         array_agg(o.sale_id ORDER BY o.due_on, o.sold_at, o.sale_id, o.number)
           FILTER (WHERE o.made_by_then),
         array_agg(o.store_id ORDER BY o.due_on, o.sold_at, o.sale_id, o.number)
           FILTER (WHERE o.made_by_then),
         array_agg(o.owed ORDER BY o.due_on, o.sold_at, o.sale_id, o.number)
           FILTER (WHERE o.made_by_then),
         coalesce(sum(o.owed) FILTER (WHERE o.made_by_then), 0)::bigint,
         coalesce(sum(o.owed), 0)::bigint
  INTO v_payments, v_numbers, v_sales, v_stores, v_owed, v_owed_then, v_owed_now
  FROM o;
  IF NEW.amount_cents > v_owed_then AND v_owed_then < v_owed_now THEN
    RAISE EXCEPTION 'a payment of % cents on % is more than the % cents owed of sales made until then',
      NEW.amount_cents, to_char(NEW.received_on, 'YYYY-MM-DD'), v_owed_then
      USING ERRCODE = 'SSPAY';
  END IF;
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
