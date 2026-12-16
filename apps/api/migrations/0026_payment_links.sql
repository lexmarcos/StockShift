-- InfinitePay payment links: instead of paying at the counter, the customer
-- gets a link (Pix or credit card) that is valid for 24 h; the units it
-- charges for are reserved meanwhile. Once the money is in, the link
-- becomes a sale. Every rule is a constraint or a trigger; the sales module
-- maps the SQLSTATEs (mirror in sales-domain: payment_link.rs). How a link
-- becomes a sale, and what a reservation stops, are 0027's.
--
--   * a link: one store, 1..200 units with the price each had when it was
--     made, a discount on the total, at least 1.00 (InfinitePay's minimum);
--     its units are as many as it says and sum to its subtotal, at commit
--     (deferred, SSSUM: a late addition fails too)
--   * order_ref is how InfinitePay names it: card_charges' shape (0025),
--     unique across companies
--   * url: what InfinitePay answered, on its own hosts over https
--     (sales_checkout_url_is_valid), NULL until then, written once, only
--     while waiting (trigger, SSLNK)
--   * status: waiting -> sold (it made a sale) | cancelled (given up) | paid
--     (the money is in but no sale could be made: unsold_reason/detail say
--     why); cancelled -> paid | sold; paid -> sold | refunded; nothing else
--     (trigger, SSLNK). "Expired" is no status: waiting past expires_at, it
--     may still have been paid before the deadline
--   * what is known of the payment (method, confirmed_by, and InfinitePay's
--     facts) is written once, when the money is confirmed. Only InfinitePay's
--     own notice may say 'infinitepay', never the app role (trigger); a
--     seller's confirmation carries no such facts (CHECK)
--   * a sold link names its sale, and one payment of that sale, of the
--     link's store, method and total, names the link (composite FK, unique,
--     trigger, deferred check)
--   * a waiting link reserves its units until expires_at + 10 minutes (the
--     margin lets a payment made in the last second still find them):
--     sales_unit_held_until. The unit stays in_stock: it is on the shelf.
--     A lapsed reservation is simply no longer counted: nothing runs at the
--     deadline. A unit another link holds, not in stock in the link's store,
--     or whose lot expires before the link does can't be reserved (trigger,
--     SSUNT)
--
-- Instants: created_at, expires_at, decided_at and refunded_at are the API's
-- injected clock (0014's instant-as-parameter rule, through the row).
--
-- Lock order: making a link locks its units in code order, then writes rows
-- nobody else sees. See 0027 for the rest.
--
--   SSLNK  payment link state (a change it can't make)  -> 409

-- ---------------------------------------------------------------------------
-- Mirrored by sales_domain::{HOLD_MARGIN, PaymentLinkStatus} and
-- sales::CheckoutUrl.
-- ---------------------------------------------------------------------------
CREATE FUNCTION sales_link_hold_margin() RETURNS interval
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, public
AS $$ SELECT interval '10 minutes' $$;

CREATE FUNCTION sales_checkout_url_is_valid(p_url text) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path = pg_catalog, public
AS $$
  SELECT char_length(p_url) <= 2048
     AND p_url ~ '^https://([a-z0-9-]+[.])*infinitepay[.](com[.]br|io)/[\x21-\x7e]*$'
$$;

CREATE TABLE payment_links (
  id              uuid PRIMARY KEY,
  tenant_id       uuid NOT NULL REFERENCES tenants (id),
  store_id        uuid NOT NULL,
  idempotency_key uuid NOT NULL,
  order_ref       text NOT NULL CHECK (sales_order_ref_is_valid(order_ref)),
  customer_id     uuid,
  -- What InfinitePay shows the customer. Stored, not rebuilt: asking for the
  -- link again must send the same request.
  description     text NOT NULL CHECK (catalog_text_ok(description, 120, false)),
  unit_count      smallint NOT NULL CHECK (unit_count BETWEEN 1 AND 200),
  subtotal_cents  bigint NOT NULL,
  discount_cents  bigint NOT NULL CHECK (discount_cents >= 0),
  total_cents     bigint NOT NULL CHECK (total_cents >= 100),
  note            text CHECK (catalog_text_ok(note, 500, true)),
  url             text CHECK (sales_checkout_url_is_valid(url)),
  status          text NOT NULL DEFAULT 'waiting'
                  CHECK (status IN ('waiting', 'sold', 'cancelled', 'paid', 'refunded')),
  created_at      timestamptz NOT NULL,
  created_by      uuid NOT NULL,
  expires_at      timestamptz NOT NULL,
  decided_at      timestamptz,
  decided_by      uuid,
  refunded_at     timestamptz,
  refunded_by     uuid,
  sale_id         uuid,
  method          text CHECK (method IN ('pix', 'credit_card')),
  confirmed_by    text CHECK (confirmed_by IN ('seller', 'infinitepay')),
  -- InfinitePay's facts. paid_cents may exceed the total: the customer's
  -- interest, when the account passes it on.
  paid_cents      bigint CHECK (paid_cents > 0),
  installments    smallint CHECK (installments BETWEEN 1 AND 12),
  slug            text CHECK (catalog_text_ok(slug, 200, false)),
  transaction_nsu text CHECK (catalog_text_ok(transaction_nsu, 200, false)),
  receipt_url     text CHECK (char_length(receipt_url) <= 2048
                              AND receipt_url ~ '^https://[\x21-\x7e]+$'),
  unsold_reason   text CHECK (unsold_reason IN
                    ('given_up', 'unit_unavailable', 'customer_archived', 'refused')),
  unsold_detail   text CHECK (char_length(unsold_detail) BETWEEN 1 AND 500),
  CONSTRAINT payment_links_discount_within_subtotal CHECK (discount_cents <= subtotal_cents),
  CONSTRAINT payment_links_total_is_subtotal_less_discount
    CHECK (total_cents = subtotal_cents - discount_cents),
  CONSTRAINT payment_links_valid_for_a_day CHECK (expires_at - created_at = interval '24 hours'),
  CONSTRAINT payment_links_decision_recorded
    CHECK ((status <> 'waiting') = (decided_at IS NOT NULL AND decided_by IS NOT NULL)),
  CONSTRAINT payment_links_refund_recorded
    CHECK ((status = 'refunded') = (refunded_at IS NOT NULL AND refunded_by IS NOT NULL)),
  CONSTRAINT payment_links_sold_names_its_sale CHECK ((status = 'sold') = (sale_id IS NOT NULL)),
  CONSTRAINT payment_links_payment_known
    CHECK ((status IN ('sold', 'paid', 'refunded'))
           = (method IS NOT NULL AND confirmed_by IS NOT NULL)),
  CONSTRAINT payment_links_unsold_says_why
    CHECK ((status IN ('paid', 'refunded'))
           = (unsold_reason IS NOT NULL AND unsold_detail IS NOT NULL)),
  CONSTRAINT payment_links_facts_are_infinitepays
    CHECK (CASE WHEN confirmed_by = 'infinitepay'
             THEN paid_cents IS NOT NULL AND slug IS NOT NULL AND transaction_nsu IS NOT NULL
             ELSE num_nonnulls(paid_cents, installments, slug, transaction_nsu, receipt_url) = 0
           END),
  CONSTRAINT payment_links_order_ref_key UNIQUE (order_ref),
  CONSTRAINT payment_links_idempotency_key UNIQUE (tenant_id, idempotency_key),
  CONSTRAINT payment_links_sale_key UNIQUE (tenant_id, sale_id),
  UNIQUE (tenant_id, id, store_id),
  -- What the payment made through it must agree on.
  CONSTRAINT payment_links_payment_facts_key
    UNIQUE (tenant_id, id, store_id, method, total_cents),
  FOREIGN KEY (tenant_id, store_id) REFERENCES stores (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id),
  FOREIGN KEY (tenant_id, sale_id, store_id) REFERENCES sales (tenant_id, id, store_id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES users (tenant_id, id),
  FOREIGN KEY (tenant_id, decided_by) REFERENCES users (tenant_id, id),
  FOREIGN KEY (tenant_id, refunded_by) REFERENCES users (tenant_id, id)
);
-- A store's links that still ask for something, newest first.
CREATE INDEX payment_links_unsettled_idx
  ON payment_links (tenant_id, store_id, created_at DESC, id DESC)
  WHERE status IN ('waiting', 'paid');
-- Those given up: one may still be paid, and she must find it then.
CREATE INDEX payment_links_given_up_idx
  ON payment_links (tenant_id, store_id, created_at DESC, id DESC)
  WHERE status = 'cancelled';

-- The units it charges for, at the price each had when it was made.
CREATE TABLE payment_link_units (
  tenant_id        uuid NOT NULL,
  link_id          uuid NOT NULL,
  store_id         uuid NOT NULL,
  unit_id          uuid NOT NULL,
  code             text NOT NULL,
  variant_id       uuid NOT NULL,
  lot_id           uuid NOT NULL,
  unit_price_cents bigint NOT NULL CHECK (unit_price_cents >= 0),
  PRIMARY KEY (link_id, unit_id),
  FOREIGN KEY (tenant_id, link_id, store_id) REFERENCES payment_links (tenant_id, id, store_id),
  CONSTRAINT payment_link_units_unit_fkey
    FOREIGN KEY (tenant_id, unit_id, code, variant_id, lot_id)
    REFERENCES units (tenant_id, id, code, variant_id, lot_id)
);
CREATE INDEX payment_link_units_unit_idx ON payment_link_units (tenant_id, unit_id);

-- NULL = not paid through a link.
ALTER TABLE sale_payments
  ADD COLUMN payment_link_id uuid,
  ADD CONSTRAINT sale_payments_one_source CHECK (num_nonnulls(charge_id, payment_link_id) <= 1),
  ADD CONSTRAINT sale_payments_link_key UNIQUE (tenant_id, payment_link_id),
  ADD CONSTRAINT sale_payments_link_fkey
    FOREIGN KEY (tenant_id, payment_link_id, store_id, method, amount_cents)
    REFERENCES payment_links (tenant_id, id, store_id, method, total_cents);

-- ---------------------------------------------------------------------------
-- Until when a waiting link reserves the unit, as of p_at; NULL = free.
-- p_except: the link asking. SECURITY DEFINER: the link may belong to a
-- store the actor can't see; it tells nothing but the instant. Tenant by
-- hand. Reading it without a lock is safe once the unit's row is locked: a
-- link is made under that lock, and afterwards it only ever stops waiting.
-- ---------------------------------------------------------------------------
CREATE FUNCTION sales_unit_held_until(p_unit uuid, p_at timestamptz, p_except uuid DEFAULT NULL)
RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
  SELECT max(l.expires_at) + sales_link_hold_margin()
  FROM payment_link_units u
  JOIN payment_links l ON l.tenant_id = u.tenant_id AND l.id = u.link_id
  WHERE u.tenant_id = current_tenant_id() AND u.unit_id = p_unit AND l.status = 'waiting'
    AND l.expires_at + sales_link_hold_margin() > p_at AND l.id IS DISTINCT FROM p_except
$$;

ALTER FUNCTION sales_unit_held_until(uuid, timestamptz, uuid) OWNER TO stockshift_auth;
REVOKE EXECUTE ON FUNCTION sales_unit_held_until(uuid, timestamptz, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sales_unit_held_until(uuid, timestamptz, uuid) TO stockshift_app;

-- An instant in a message, whatever the session's time zone.
CREATE FUNCTION inventory_utc_text(p_at timestamptz) RETURNS text
LANGUAGE sql STABLE STRICT PARALLEL SAFE SET search_path = pg_catalog, public
AS $$ SELECT to_char(p_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') $$;

-- ---------------------------------------------------------------------------
-- Making a link: the author stamped and the customer not archived, as for a
-- sale (0021's trigger function, SSCUS); its units reservable.
-- ---------------------------------------------------------------------------
CREATE TRIGGER payment_links_guard_insert BEFORE INSERT ON payment_links
  FOR EACH ROW EXECUTE FUNCTION sales_guard_insert();

CREATE FUNCTION sales_guard_link_unit() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  v_link payment_links;
  v_unit record;
  v_held timestamptz;
  v_expires date;
BEGIN
  -- A fixed snapshot would miss a link committed after it was taken.
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'reserving units needs READ COMMITTED isolation, not %',
      current_setting('transaction_isolation') USING ERRCODE = 'SSUNT';
  END IF;
  SELECT * INTO v_link FROM payment_links WHERE tenant_id = NEW.tenant_id AND id = NEW.link_id;
  SELECT status, store_id INTO v_unit FROM units
  WHERE tenant_id = NEW.tenant_id AND id = NEW.unit_id FOR NO KEY UPDATE;
  IF v_link.status IS DISTINCT FROM 'waiting' OR v_unit.status IS DISTINCT FROM 'in_stock'
     OR v_unit.store_id IS DISTINCT FROM NEW.store_id THEN
    RAISE EXCEPTION 'unit % can be reserved only while in stock in the store of a waiting link', NEW.code
      USING ERRCODE = 'SSUNT';
  END IF;
  -- Read after the lock above: another link of this unit has committed.
  v_held := sales_unit_held_until(NEW.unit_id, v_link.created_at);
  IF v_held IS NOT NULL THEN
    RAISE EXCEPTION 'unit % is reserved by a payment link until %', NEW.code, inventory_utc_text(v_held)
      USING ERRCODE = 'SSUNT';
  END IF;
  SELECT expires_on INTO v_expires FROM lots WHERE id = NEW.lot_id;
  IF v_expires < inventory_local_date(v_link.expires_at) THEN
    RAISE EXCEPTION 'unit % expires on %, before the payment link does', NEW.code,
      to_char(v_expires, 'YYYY-MM-DD') USING ERRCODE = 'SSUNT';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER payment_link_units_guard BEFORE INSERT ON payment_link_units
  FOR EACH ROW EXECUTE FUNCTION sales_guard_link_unit();

-- ---------------------------------------------------------------------------
-- Why a link in p_status can't become p_to; NULL = it can. Mirrored by
-- sales_domain::PaymentLinkStatus::change. A change to the status it has is
-- the caller's no-op.
-- ---------------------------------------------------------------------------
CREATE FUNCTION sales_link_change_refusal(p_status text, p_to text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path = pg_catalog, public
AS $$
  SELECT CASE
    WHEN (p_status, p_to) IN (('waiting', 'sold'), ('waiting', 'cancelled'), ('waiting', 'paid'),
                              ('cancelled', 'paid'), ('cancelled', 'sold'),
                              ('paid', 'sold'), ('paid', 'refunded')) THEN NULL
    WHEN p_status = 'sold' THEN 'it already made a sale'
    WHEN p_status = 'refunded' THEN 'it was already refunded'
    WHEN p_status = 'paid' THEN 'it was already confirmed as paid'
    ELSE 'it was never confirmed as paid' END
$$;

-- What is known of the payment, to compare two versions of a link.
CREATE FUNCTION sales_link_payment(p_link payment_links) RETURNS text[]
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, public
AS $$
  SELECT ARRAY[p_link.method, p_link.confirmed_by, p_link.paid_cents::text,
               p_link.installments::text, p_link.slug, p_link.transaction_nsu, p_link.receipt_url]
$$;

CREATE FUNCTION sales_guard_link_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  v_why text := sales_link_change_refusal(OLD.status, NEW.status);
BEGIN
  IF NEW.url IS DISTINCT FROM OLD.url AND (OLD.url IS NOT NULL OR OLD.status <> 'waiting') THEN
    RAISE EXCEPTION 'payment link % gets its address once, while waiting', OLD.id USING ERRCODE = 'SSLNK';
  END IF;
  IF NEW.status <> OLD.status AND v_why IS NOT NULL THEN
    RAISE EXCEPTION 'payment link % can''t be %: %', OLD.id, NEW.status, v_why USING ERRCODE = 'SSLNK';
  END IF;
  IF (NEW.status = OLD.status OR OLD.status = 'paid')
     AND sales_link_payment(NEW) IS DISTINCT FROM sales_link_payment(OLD) THEN
    RAISE EXCEPTION 'payment link %: what is known of its payment is written once, when confirmed', OLD.id
      USING ERRCODE = 'SSLNK';
  END IF;
  IF NEW.confirmed_by = 'infinitepay' AND OLD.confirmed_by IS NULL AND current_user = 'stockshift_app' THEN
    RAISE EXCEPTION 'payment link %: only InfinitePay''s notice confirms as InfinitePay', OLD.id
      USING ERRCODE = 'SSLNK';
  END IF;
  IF NEW.status = OLD.status THEN
    -- The address, or why a paid link still made no sale: nothing else.
    IF (NEW.sale_id, NEW.decided_at, NEW.refunded_at)
         IS DISTINCT FROM (OLD.sale_id, OLD.decided_at, OLD.refunded_at)
       OR OLD.status <> 'paid' AND (NEW.unsold_reason, NEW.unsold_detail)
         IS DISTINCT FROM (OLD.unsold_reason, OLD.unsold_detail) THEN
      RAISE EXCEPTION 'payment link % changes only with its status', OLD.id USING ERRCODE = 'SSLNK';
    END IF;
  ELSIF NEW.status = 'refunded' THEN
    NEW.refunded_by := inventory_actor();
  ELSE
    NEW.decided_by := inventory_actor();
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER payment_links_guard_update BEFORE UPDATE ON payment_links
  FOR EACH ROW EXECUTE FUNCTION sales_guard_link_update();

-- A payment names a link only in the sale that link made.
CREATE FUNCTION sales_guard_link_use() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM payment_links WHERE tenant_id = NEW.tenant_id
                 AND id = NEW.payment_link_id AND sale_id = NEW.sale_id) THEN
    RAISE EXCEPTION 'payment link % pays only the sale it made', NEW.payment_link_id
      USING ERRCODE = 'SSLNK';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER sale_payments_guard_link BEFORE INSERT ON sale_payments
  FOR EACH ROW WHEN (NEW.payment_link_id IS NOT NULL) EXECUTE FUNCTION sales_guard_link_use();

-- ---------------------------------------------------------------------------
-- A link adds up (deferred, at commit; every role).
-- ---------------------------------------------------------------------------
CREATE FUNCTION sales_assert_link_adds_up() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  v_link payment_links;
  v_units bigint;
  v_sum bigint;
BEGIN
  -- Two statements: a payment_links row has no link_id field to evaluate.
  IF TG_TABLE_NAME = 'payment_links' THEN
    SELECT * INTO v_link FROM payment_links WHERE id = NEW.id;
  ELSE
    SELECT * INTO v_link FROM payment_links WHERE id = NEW.link_id;
  END IF;
  SELECT count(*), coalesce(sum(unit_price_cents), 0) INTO v_units, v_sum
  FROM payment_link_units WHERE link_id = v_link.id;
  IF v_units <> v_link.unit_count OR v_sum <> v_link.subtotal_cents THEN
    RAISE EXCEPTION 'payment link %: % units for % cents, but it has % units summing to % cents',
      v_link.id, v_link.unit_count, v_link.subtotal_cents, v_units, v_sum USING ERRCODE = 'SSSUM';
  END IF;
  IF v_link.status = 'sold' AND NOT EXISTS (
       SELECT 1 FROM sale_payments p WHERE p.tenant_id = v_link.tenant_id
       AND p.sale_id = v_link.sale_id AND p.payment_link_id = v_link.id) THEN
    RAISE EXCEPTION 'payment link % is sold, but no payment of sale % names it', v_link.id, v_link.sale_id
      USING ERRCODE = 'SSSAL';
  END IF;
  RETURN NULL;
END
$$;

CREATE CONSTRAINT TRIGGER payment_links_adds_up AFTER INSERT OR UPDATE ON payment_links
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sales_assert_link_adds_up();
CREATE CONSTRAINT TRIGGER payment_link_units_adds_up AFTER INSERT ON payment_link_units
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sales_assert_link_adds_up();

-- ---------------------------------------------------------------------------
-- RLS: a link and its units belong to its store (0013's policy).
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['payment_links', 'payment_link_units'] LOOP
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
-- Grants: what it charges for never changes; the rest only as the update
-- guard allows (0027's functions run as the app).
-- ---------------------------------------------------------------------------
GRANT SELECT,
      INSERT (id, tenant_id, store_id, idempotency_key, order_ref, customer_id, description,
              unit_count, subtotal_cents, discount_cents, total_cents, note, created_at, expires_at),
      UPDATE (url, status, decided_at, refunded_at, sale_id, method, confirmed_by, paid_cents,
              installments, slug, transaction_nsu, receipt_url, unsold_reason, unsold_detail)
  ON payment_links TO stockshift_app;
GRANT SELECT,
      INSERT (tenant_id, link_id, store_id, unit_id, code, variant_id, lot_id, unit_price_cents)
  ON payment_link_units TO stockshift_app;
GRANT INSERT (payment_link_id) ON sale_payments TO stockshift_app;
GRANT SELECT ON payment_links, payment_link_units TO stockshift_auth;
