-- Payment links (0026), stock side: what a reservation stops, and how a
-- paid link becomes a sale.
--
--   * a unit a waiting link reserves is neither sold, written off, sent in a
--     transfer nor moved by a count (unit guard, SSUNT), until the
--     reservation lapses. Closing a count skips it: still expected, and
--     reported missing when nobody scanned it, but neither written off nor
--     brought over
--   * one instant per change, always the API's injected clock, through the
--     row that makes it (0014's rule): the sale's sold_at, or the judged_at
--     of the write-off, the transfer or the count's closing. Never now()
--     next to it: a pinned or skewed clock would disagree with the link's
--   * inventory_sell_units is the one statement that sells units: both the
--     sales module and a paid link go through it ("only inventory writes
--     stock")
--   * sales_settle_payment_link records that a link was paid, for whoever
--     says so (the seller now, InfinitePay's notice later). It never fails
--     because of what a sale refuses: the money is in. When the units are
--     all there, the sale is made, with the link's prices, discount,
--     customer and note, dated when it was confirmed or at the link's
--     deadline, whichever comes first (the customer paid by then), and the
--     link is sold. Otherwise the link is paid, with why. A link that had
--     been given up becomes paid too: her customer was told no, so she
--     decides, with sales_sell_payment_link (the same sale, tried again) or
--     a refund in InfinitePay's app
--   * a late confirmation judges reservations at the real instant
--     (decided_at), not at the sale's capped date: another link that lapsed
--     in between no longer holds anything
--
-- Lock order (no deadlocks; test-checked with pg_stat_activity lock waits):
-- settling and selling lock the link row first, then its units in code
-- order. Making a link locks units in code order, then writes a new link
-- nobody else sees. Giving up and refunding lock only the link row. Every
-- other change of a unit reads links without locking them. So whoever holds
-- a unit never waits for a link.

-- ---------------------------------------------------------------------------
-- The instant reservations are judged on. NULL on older rows: never judged
-- again. The default serves writers with no clock of their own.
-- ---------------------------------------------------------------------------
ALTER TABLE write_offs ADD COLUMN judged_at timestamptz;
ALTER TABLE write_offs ALTER COLUMN judged_at SET DEFAULT now();
ALTER TABLE transfers ADD COLUMN judged_at timestamptz;
ALTER TABLE transfers ALTER COLUMN judged_at SET DEFAULT now();
-- Set when the count closes.
ALTER TABLE stock_counts ADD COLUMN judged_at timestamptz;
GRANT INSERT (judged_at) ON write_offs, transfers TO stockshift_app;
GRANT UPDATE (judged_at) ON stock_counts TO stockshift_app;

CREATE OR REPLACE FUNCTION inventory_guard_count_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  IF OLD.status <> 'open' OR NEW.status <> 'closed' THEN
    RAISE EXCEPTION 'count % is already closed', OLD.id USING ERRCODE = 'SSCNT';
  END IF;
  NEW.closed_by := inventory_actor();
  NEW.closed_at := now();
  NEW.judged_at := coalesce(NEW.judged_at, now());
  RETURN NEW;
END
$$;

CREATE FUNCTION inventory_assert_not_held(p_change text, o units, n units) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  v_at timestamptz;
  v_held timestamptz;
BEGIN
  -- A fixed snapshot would miss a link committed after it was taken.
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'changing units needs READ COMMITTED isolation, not %',
      current_setting('transaction_isolation') USING ERRCODE = 'SSUNT';
  END IF;
  IF p_change = 'sell' THEN
    -- A link's own sale is dated by its deadline: its confirmation counts.
    SELECT coalesce(l.decided_at, s.sold_at) INTO v_at FROM sales s
    LEFT JOIN payment_links l ON l.tenant_id = s.tenant_id AND l.sale_id = s.id
    WHERE s.id = n.sale_id;
  ELSIF p_change = 'write_off' THEN
    SELECT judged_at INTO v_at FROM write_offs WHERE id = n.write_off_id;
  ELSIF p_change = 'send' THEN
    SELECT judged_at INTO v_at FROM transfers WHERE id = n.transfer_id;
  ELSE
    SELECT judged_at INTO v_at FROM stock_counts WHERE id = n.count_id;
  END IF;
  -- A statement of its own, after the unit's row lock: it sees a link made
  -- while this change waited for it.
  v_held := sales_unit_held_until(o.id, coalesce(v_at, now()));
  IF v_held IS NOT NULL THEN
    RAISE EXCEPTION 'unit % is reserved by a payment link until %', o.code, inventory_utc_text(v_held)
      USING ERRCODE = 'SSUNT';
  END IF;
END
$$;

-- 0022's function, plus the reservation.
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
  IF p_change IN ('sell', 'write_off', 'send', 'move_by_count') THEN
    PERFORM inventory_assert_not_held(p_change, o, n);
  END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- 0022's function, skipping reserved units. Locked first and asked about in
-- a later statement: a link made while the lock was awaited is then seen,
-- and a closing is never refused because of it.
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
      AND u.status = 'in_stock' AND u.store_id <> NEW.store_id
      AND sales_unit_held_until(u.id, NEW.judged_at) IS NULL;
  END IF;
  IF NEW.missing_resolution <> 'write_off' THEN
    RETURN NULL;
  END IF;
  SELECT array_agg(locked.id) INTO v_missing FROM (
    SELECT u.id FROM units u JOIN stock_count_lines l ON l.unit_id = u.id
    WHERE l.count_id = NEW.id AND l.place = 'missing' AND u.status = 'in_stock'
      AND u.store_id = NEW.store_id
    ORDER BY u.code FOR NO KEY UPDATE OF u) AS locked;
  SELECT array_agg(id) INTO v_missing FROM unnest(v_missing) AS id
  WHERE sales_unit_held_until(id, NEW.judged_at) IS NULL;
  IF v_missing IS NULL THEN
    RETURN NULL;
  END IF;
  v_write_off := uuidv7();
  INSERT INTO write_offs (id, tenant_id, store_id, idempotency_key, reason, count_id, judged_at)
  VALUES (v_write_off, NEW.tenant_id, NEW.store_id, uuidv7(), 'lost', NEW.id, NEW.judged_at);
  UPDATE units SET status = 'written_off', write_off_id = v_write_off WHERE id = ANY (v_missing);
  RETURN NULL;
END
$$;

-- ---------------------------------------------------------------------------
-- Selling units, the only way: locked in code order (again, when the caller
-- already did), then the sell change; the unit guard refuses each one that
-- can't be. A unit the store policy hides is refused too, never skipped.
-- ---------------------------------------------------------------------------
CREATE FUNCTION inventory_sell_units(p_sale uuid, p_units uuid[]) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  v_sold bigint;
BEGIN
  PERFORM 1 FROM units WHERE tenant_id = current_tenant_id() AND id = ANY (p_units)
  ORDER BY code FOR NO KEY UPDATE;
  UPDATE units SET status = 'sold', sale_id = p_sale
  WHERE tenant_id = current_tenant_id() AND id = ANY (p_units);
  GET DIAGNOSTICS v_sold = ROW_COUNT;
  IF v_sold <> cardinality(p_units) THEN
    RAISE EXCEPTION 'only % of % units can be reached to be sold', v_sold, cardinality(p_units)
      USING ERRCODE = 'SSUNT';
  END IF;
END
$$;

-- Why a unit can't be sold in p_store, in the words of inventory's
-- app/selling.rs (test-checked); NULL = it can. p_sold_at dates the sale,
-- p_at judges reservations, p_except is the link selling it. A unit the
-- actor can't see is in a store they can't access.
CREATE FUNCTION inventory_sale_refusal(p_unit uuid, p_store uuid, p_sold_at timestamptz,
                                       p_at timestamptz, p_except uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, public
AS $$
  SELECT CASE
    WHEN u.status = 'sold' THEN 'already sold'
    WHEN u.status = 'written_off' THEN 'already written off'
    WHEN u.status = 'in_transit' THEN 'in transit between stores'
    WHEN u.store_id IS DISTINCT FROM p_store THEN 'in another store'
    WHEN l.expires_on < inventory_local_date(p_sold_at) THEN
      'expired on ' || to_char(l.expires_on, 'YYYY-MM-DD')
    ELSE 'reserved by a payment link until '
         || inventory_utc_text(sales_unit_held_until(p_unit, p_at, p_except)) END
  FROM (SELECT 1) AS one
  LEFT JOIN units u ON u.tenant_id = current_tenant_id() AND u.id = p_unit
  LEFT JOIN lots l ON l.tenant_id = u.tenant_id AND l.id = u.lot_id
$$;

-- ---------------------------------------------------------------------------
-- The sale a link makes; p_link carries what is known of its payment. The
-- link turns sold before its units do: its own reservation must not stop
-- them. Everything commit would check is checked here, so a refusal is the
-- caller's to catch.
-- ---------------------------------------------------------------------------
CREATE FUNCTION sales_make_link_sale(p_link payment_links, p_at timestamptz) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  v_sale uuid := uuidv7();
BEGIN
  INSERT INTO sales (id, tenant_id, store_id, idempotency_key, customer_id, subtotal_cents,
                     discount_cents, total_cents, note, sold_at)
  VALUES (v_sale, p_link.tenant_id, p_link.store_id, uuidv7(), p_link.customer_id,
          p_link.subtotal_cents, p_link.discount_cents, p_link.total_cents, p_link.note,
          least(p_at, p_link.expires_at));
  UPDATE payment_links
  SET status = 'sold', sale_id = v_sale, decided_at = p_at, unsold_reason = NULL,
      unsold_detail = NULL, method = p_link.method, confirmed_by = p_link.confirmed_by,
      paid_cents = p_link.paid_cents, installments = p_link.installments, slug = p_link.slug,
      transaction_nsu = p_link.transaction_nsu, receipt_url = p_link.receipt_url
  WHERE id = p_link.id;
  PERFORM inventory_sell_units(v_sale, ARRAY(SELECT unit_id FROM payment_link_units
                                             WHERE link_id = p_link.id));
  INSERT INTO sale_lines (tenant_id, sale_id, store_id, unit_id, code, variant_id, lot_id,
                          unit_price_cents, unit_cost_cents)
  SELECT l.tenant_id, v_sale, l.store_id, l.unit_id, l.code, l.variant_id, l.lot_id,
         l.unit_price_cents, u.cost_cents
  FROM payment_link_units l JOIN units u ON u.tenant_id = l.tenant_id AND u.id = l.unit_id
  WHERE l.link_id = p_link.id;
  INSERT INTO sale_payments (id, tenant_id, sale_id, store_id, position, method, amount_cents,
                             payment_link_id)
  VALUES (uuidv7(), p_link.tenant_id, v_sale, p_link.store_id, 0, p_link.method,
          p_link.total_cents, p_link.id);
  SET CONSTRAINTS ALL IMMEDIATE;
  SET CONSTRAINTS ALL DEFERRED;
END
$$;

-- Tries the sale of a link whose row the caller locked: both NULL = made.
-- Otherwise nothing was written, and reason/detail say why. It decides by
-- reading the locked units; the exceptions catch what only a write finds.
CREATE FUNCTION sales_try_link_sale(p_link payment_links, p_at timestamptz,
                                    OUT reason text, OUT detail text)
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  PERFORM 1 FROM units u
  JOIN payment_link_units l ON l.tenant_id = u.tenant_id AND l.unit_id = u.id
  WHERE l.link_id = p_link.id ORDER BY u.code FOR NO KEY UPDATE OF u;
  SELECT 'unit_unavailable', format('unit %s can''t be sold: %s', x.code, x.why)
  INTO reason, detail
  FROM (SELECT l.code, inventory_sale_refusal(l.unit_id, p_link.store_id,
                 least(p_at, p_link.expires_at), p_at, p_link.id) AS why
        FROM payment_link_units l WHERE l.link_id = p_link.id) AS x
  WHERE x.why IS NOT NULL ORDER BY x.code LIMIT 1;
  IF reason IS NULL THEN
    PERFORM sales_make_link_sale(p_link, p_at);
  END IF;
EXCEPTION
  WHEN SQLSTATE 'SSUNT' THEN
    reason := 'unit_unavailable';
    detail := left(SQLERRM, 500);
  WHEN SQLSTATE 'SSCUS' THEN
    reason := 'customer_archived';
    detail := left(SQLERRM, 500);
  WHEN SQLSTATE 'SSSAL' OR SQLSTATE 'SSSUM' OR SQLSTATE 'SSSTA' THEN
    reason := 'refused';
    detail := left(SQLERRM, 500);
END
$$;

-- ---------------------------------------------------------------------------
-- The money of p_link is in, says p_confirmed_by. Returns the status it left
-- the link in: sold or paid. Confirmed before: nothing changes. Refunded:
-- SSLNK. NULL: no such link. The last five are InfinitePay's facts.
-- ---------------------------------------------------------------------------
CREATE FUNCTION sales_settle_payment_link(
  p_link uuid, p_at timestamptz, p_confirmed_by text, p_method text,
  p_paid_cents bigint DEFAULT NULL, p_installments smallint DEFAULT NULL, p_slug text DEFAULT NULL,
  p_transaction_nsu text DEFAULT NULL, p_receipt_url text DEFAULT NULL) RETURNS text
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  v_link payment_links;
  v_unsold record;
BEGIN
  SELECT * INTO v_link FROM payment_links
  WHERE tenant_id = current_tenant_id() AND id = p_link FOR UPDATE;
  IF NOT FOUND OR v_link.status IN ('sold', 'paid') THEN
    RETURN v_link.status;
  END IF;
  v_link.confirmed_by := p_confirmed_by;
  v_link.method := p_method;
  v_link.paid_cents := p_paid_cents;
  v_link.installments := p_installments;
  v_link.slug := p_slug;
  v_link.transaction_nsu := p_transaction_nsu;
  v_link.receipt_url := p_receipt_url;
  IF v_link.status = 'waiting' THEN
    SELECT * INTO v_unsold FROM sales_try_link_sale(v_link, p_at);
    IF v_unsold.reason IS NULL THEN
      RETURN 'sold';
    END IF;
  ELSE
    SELECT 'given_up' AS reason, 'it was given up before its payment was confirmed' AS detail
    INTO v_unsold;
  END IF;
  UPDATE payment_links
  SET status = 'paid', decided_at = p_at, unsold_reason = v_unsold.reason,
      unsold_detail = v_unsold.detail, method = v_link.method, confirmed_by = v_link.confirmed_by,
      paid_cents = v_link.paid_cents, installments = v_link.installments, slug = v_link.slug,
      transaction_nsu = v_link.transaction_nsu, receipt_url = v_link.receipt_url
  WHERE id = p_link;
  RETURN 'paid';
END
$$;

-- Makes the sale of a paid link now. Returns sold, or paid with why it
-- still can't. Sold before: nothing changes. Never paid, or refunded: SSLNK.
CREATE FUNCTION sales_sell_payment_link(p_link uuid, p_at timestamptz) RETURNS text
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  v_link payment_links;
  v_unsold record;
BEGIN
  SELECT * INTO v_link FROM payment_links
  WHERE tenant_id = current_tenant_id() AND id = p_link FOR UPDATE;
  IF NOT FOUND OR v_link.status = 'sold' THEN
    RETURN v_link.status;
  END IF;
  IF v_link.status <> 'paid' THEN
    RAISE EXCEPTION 'payment link % can''t be sold: %', p_link,
      CASE v_link.status WHEN 'refunded' THEN 'it was already refunded'
                         ELSE 'it was never confirmed as paid' END USING ERRCODE = 'SSLNK';
  END IF;
  SELECT * INTO v_unsold FROM sales_try_link_sale(v_link, p_at);
  IF v_unsold.reason IS NULL THEN
    RETURN 'sold';
  END IF;
  UPDATE payment_links SET unsold_reason = v_unsold.reason, unsold_detail = v_unsold.detail
  WHERE id = p_link;
  RETURN 'paid';
END
$$;
