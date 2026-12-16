-- Card charges made in InfinitePay's app (InfiniteTap): the web opens that
-- app with an amount and our order_ref; the seller charges the customer's
-- card there, and that app then opens a page of ours with the charge's
-- codes (nsu, aut, card brand). That return is unsigned, says nothing of
-- success (a failed charge can carry codes too), may land in a browser with
-- no session, and may never come; there is no API to ask. So a return never
-- means paid: the seller, who saw InfinitePay's screen, says so. Every rule
-- is a constraint or a trigger; the sales module maps the SQLSTATEs
-- (mirrors in sales-domain: card_charge.rs, charge_return.rs):
--
--   * a charge is a debit or credit card, >= 1.00, in 1..12 installments of
--     >= 1.00 each, exactly 1 for debit: InfinitePay's documented minimums
--     (CHECKs)
--   * order_ref is unique across companies and has the one shape the phone
--     test proved (sales_order_ref_is_valid: 22 characters, lowercase
--     letters, digits and hyphen); the API draws it from the OS RNG, 95 bits
--   * status: open -> approved | declined, declined <-> approved (the wrong
--     button), approved -> refunded (given back in InfinitePay's app because
--     no sale used it); anything else is SSCHG. An answer stamps
--     decided_by/at (a corrected one again), the refund refunded_by/at, from
--     app.user_id (SSACT)
--   * the return codes are written once, together, whatever the status, and
--     only by sales_record_charge_return, the public path (column grants:
--     only stockshift_auth). They never change the status
--   * a sale payment may name the charge that paid it: at most one payment
--     per charge, ever (unique sale_payments_charge_key); store, method and
--     amount are the charge's (composite FK sale_payments_charge_fkey); the
--     charge is approved (trigger, SSCHG). A charge that paid a sale can't
--     be declined or refunded (trigger, SSCHG), also once that sale is
--     cancelled: the sale keeps its payments, and its refund is recorded there
--   * one charge per idempotency key and company (unique)
--   * charges belong to their store (0013's policy)
--
-- The public return (no session, no tenant): sales_record_charge_return is
-- the only unauthenticated write to a company's data. It fills the codes of
-- the charge with that order_ref, if it exists, was made less than 24 h
-- before and has none yet; it returns nothing, so its caller can't tell
-- those cases apart. The instant is the API's injected clock, the one that
-- wrote created_at (0014's instant-as-parameter rule). Calls are limited per
-- client IP like signups (0005): same claim, lock and pruning.
--
-- Lock order (test-checked with pg_stat_activity lock waits; extends 0021's
-- and 0024's headers):
--   * making a sale: its units in code order, then its charges in id order
--     (FOR NO KEY UPDATE), then the sale row, lines and payments. The
--     payment trigger locks the charge again for any other write path. The
--     foreign key alone would serialize nothing: its KEY SHARE doesn't
--     conflict with the UPDATE of a status.
--   * approve, decline, refund and the public return lock the charge row and
--     wait for nothing after it; a cancellation never locks a charge.
--     Charges are therefore always last: whoever holds one waits only for
--     another charge (in id order) or an idempotency key.
--
--   SSCHG  charge state (a change it can't make, not approved, already used)  -> 409

-- ---------------------------------------------------------------------------
-- Text shapes, mirrored exactly by sales_domain::{OrderRef, ReturnCodes}.
-- ---------------------------------------------------------------------------
CREATE FUNCTION sales_order_ref_is_valid(p_ref text) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path = pg_catalog, public
AS $$ SELECT p_ref ~ '^ss-[2-9a-kmnp-z]{19}$' $$;

CREATE FUNCTION sales_card_aut_is_valid(p_aut text) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path = pg_catalog, public
AS $$ SELECT p_aut ~ '^[A-Za-z0-9]{1,20}$' $$;

CREATE FUNCTION sales_card_brand_is_valid(p_brand text) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path = pg_catalog, public
AS $$ SELECT p_brand ~ '^[A-Za-z0-9 _-]{1,30}$' $$;

CREATE TABLE card_charges (
  id              uuid PRIMARY KEY,
  tenant_id       uuid NOT NULL REFERENCES tenants (id),
  store_id        uuid NOT NULL,
  idempotency_key uuid NOT NULL,
  -- InfinitePay's order_id: how the public return names the charge.
  order_ref       text NOT NULL CHECK (sales_order_ref_is_valid(order_ref)),
  method          text NOT NULL CHECK (method IN ('debit_card', 'credit_card')),
  amount_cents    bigint NOT NULL CHECK (amount_cents >= 100),
  installments    smallint NOT NULL CHECK (installments BETWEEN 1 AND 12),
  status          text NOT NULL DEFAULT 'open'
                  CHECK (status IN ('open', 'approved', 'declined', 'refunded')),
  -- The API's clock (injected, so tests pin it).
  created_at      timestamptz NOT NULL,
  created_by      uuid NOT NULL,
  decided_at      timestamptz,
  decided_by      uuid,
  refunded_at     timestamptz,
  refunded_by     uuid,
  nsu             uuid,
  aut             text CHECK (sales_card_aut_is_valid(aut)),
  card_brand      text CHECK (sales_card_brand_is_valid(card_brand)),
  returned_at     timestamptz,
  CONSTRAINT card_charges_debit_in_one CHECK (method <> 'debit_card' OR installments = 1),
  CONSTRAINT card_charges_installment_minimum CHECK (amount_cents >= installments * 100),
  CONSTRAINT card_charges_decision_recorded
    CHECK ((status <> 'open') = (decided_at IS NOT NULL AND decided_by IS NOT NULL)),
  CONSTRAINT card_charges_refund_recorded
    CHECK ((status = 'refunded') = (refunded_at IS NOT NULL AND refunded_by IS NOT NULL)),
  CONSTRAINT card_charges_codes_together
    CHECK ((returned_at IS NULL) = (nsu IS NULL) AND (nsu IS NULL) = (aut IS NULL)
           AND (card_brand IS NULL OR returned_at IS NOT NULL)),
  CONSTRAINT card_charges_order_ref_key UNIQUE (order_ref),
  CONSTRAINT card_charges_idempotency_key UNIQUE (tenant_id, idempotency_key),
  -- What a payment made with it must agree on.
  CONSTRAINT card_charges_payment_facts_key
    UNIQUE (tenant_id, id, store_id, method, amount_cents),
  FOREIGN KEY (tenant_id, store_id) REFERENCES stores (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES users (tenant_id, id),
  FOREIGN KEY (tenant_id, decided_by) REFERENCES users (tenant_id, id),
  FOREIGN KEY (tenant_id, refunded_by) REFERENCES users (tenant_id, id)
);
-- A store's charges that may hold money no sale accounts for, newest first:
-- approved, or never answered (the app closed before the seller could).
CREATE INDEX card_charges_unsettled_idx
  ON card_charges (tenant_id, store_id, created_at DESC, id DESC)
  WHERE status IN ('open', 'approved');

CREATE TRIGGER card_charges_stamp_author BEFORE INSERT ON card_charges
  FOR EACH ROW EXECUTE FUNCTION inventory_stamp_author();

-- ---------------------------------------------------------------------------
-- What a sale payment paid with a charge must agree with. NULL = another
-- card machine, or not a card.
-- ---------------------------------------------------------------------------
ALTER TABLE sale_payments
  ADD COLUMN charge_id uuid,
  ADD CONSTRAINT sale_payments_charge_key UNIQUE (tenant_id, charge_id),
  ADD CONSTRAINT sale_payments_charge_fkey
    FOREIGN KEY (tenant_id, charge_id, store_id, method, amount_cents)
    REFERENCES card_charges (tenant_id, id, store_id, method, amount_cents);

-- ---------------------------------------------------------------------------
-- Why a charge in p_status can't make the change to p_to; NULL = it can.
-- Mirrored by sales_domain::ChargeStatus::change (which also takes whether
-- it paid a sale). A change to the status it has is the caller's no-op.
-- ---------------------------------------------------------------------------
CREATE FUNCTION sales_charge_change_refusal(p_status text, p_to text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path = pg_catalog, public
AS $$
  SELECT CASE
    WHEN (p_status, p_to) IN (('open', 'approved'), ('open', 'declined'),
                              ('declined', 'approved'), ('approved', 'declined'),
                              ('approved', 'refunded')) THEN NULL
    WHEN p_status = 'refunded' THEN 'it was already refunded'
    WHEN p_status = 'approved' THEN 'it was already approved'
    ELSE 'it was never approved' END
$$;

CREATE FUNCTION sales_guard_charge_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  v_why text;
  v_sale uuid;
BEGIN
  IF OLD.returned_at IS NOT NULL
     AND (NEW.nsu, NEW.aut, NEW.card_brand, NEW.returned_at)
         IS DISTINCT FROM (OLD.nsu, OLD.aut, OLD.card_brand, OLD.returned_at) THEN
    RAISE EXCEPTION 'card charge % already has its return codes', OLD.id USING ERRCODE = 'SSCHG';
  END IF;
  -- The same status again changes nothing. The public return ends here too:
  -- it has no acting user to stamp.
  IF NEW.status = OLD.status THEN
    RETURN NEW;
  END IF;
  v_why := sales_charge_change_refusal(OLD.status, NEW.status);
  IF v_why IS NULL AND OLD.status = 'approved' THEN
    -- This trigger runs with the row locked, so a sale using the charge has
    -- committed or hasn't started; a fixed snapshot could still miss it.
    IF current_setting('transaction_isolation') <> 'read committed' THEN
      RAISE EXCEPTION 'undoing an approved card charge needs READ COMMITTED isolation, not %',
        current_setting('transaction_isolation') USING ERRCODE = 'SSCHG';
    END IF;
    SELECT sale_id INTO v_sale FROM sale_payments
    WHERE tenant_id = OLD.tenant_id AND charge_id = OLD.id;
    IF FOUND THEN
      v_why := format('it paid sale %s', v_sale);
    END IF;
  END IF;
  IF v_why IS NOT NULL THEN
    RAISE EXCEPTION 'card charge % can''t be %: %', OLD.id, NEW.status, v_why USING ERRCODE = 'SSCHG';
  END IF;
  IF NEW.status = 'refunded' THEN
    NEW.refunded_by := inventory_actor();
    NEW.refunded_at := now();
  ELSE
    NEW.decided_by := inventory_actor();
    NEW.decided_at := now();
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER card_charges_guard_update BEFORE UPDATE ON card_charges
  FOR EACH ROW EXECUTE FUNCTION sales_guard_charge_update();

-- A payment takes only an approved charge. The row lock serializes it with a
-- decline or a refund (it reads the status as they left it); the
-- unique key with another sale.
CREATE FUNCTION sales_guard_charge_use() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  v_status text;
BEGIN
  SELECT status INTO v_status FROM card_charges
  WHERE tenant_id = NEW.tenant_id AND id = NEW.charge_id FOR NO KEY UPDATE;
  IF v_status IS DISTINCT FROM 'approved' THEN
    RAISE EXCEPTION 'card charge % can''t pay a sale: it is %', NEW.charge_id,
      coalesce(v_status, 'unknown') USING ERRCODE = 'SSCHG';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER sale_payments_guard_charge BEFORE INSERT ON sale_payments
  FOR EACH ROW WHEN (NEW.charge_id IS NOT NULL) EXECUTE FUNCTION sales_guard_charge_use();

-- ---------------------------------------------------------------------------
-- The public return. No argument reaches an error message: they must not
-- get into a log.
-- ---------------------------------------------------------------------------
CREATE FUNCTION sales_record_charge_return(p_order_ref text, p_nsu uuid, p_aut text,
                                           p_card_brand text, p_at timestamptz) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
  UPDATE card_charges
  SET nsu = p_nsu, aut = p_aut, card_brand = p_card_brand, returned_at = p_at
  WHERE order_ref = p_order_ref AND returned_at IS NULL
    AND p_at < created_at + interval '24 hours'
$$;

-- Returns received per client IP: signup_attempts' twin (0005). RLS forced
-- with no policy: only stockshift_auth reaches it.
CREATE TABLE charge_return_attempts (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ip           inet NOT NULL,
  attempted_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX charge_return_attempts_ip_idx ON charge_return_attempts (ip, attempted_at);
-- Pruning deletes by age alone.
CREATE INDEX charge_return_attempts_attempted_at_idx ON charge_return_attempts (attempted_at);
ALTER TABLE charge_return_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE charge_return_attempts FORCE ROW LEVEL SECURITY;

-- Records one return from p_ip unless p_limit already happened after
-- p_since; returns whether it was recorded. Same shape and reasons as
-- auth_claim_signup_attempt (0005): per-IP lock around count + insert, a
-- refused attempt isn't recorded, STRICT so a NULL never reads as allowed.
CREATE FUNCTION sales_claim_charge_return(p_ip inet, p_since timestamptz, p_limit integer)
RETURNS boolean
LANGUAGE plpgsql STRICT SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('charge_returns:' || p_ip::text, 0));
  IF (SELECT count(*) FROM charge_return_attempts a
      WHERE a.ip = p_ip AND a.attempted_at > p_since) >= p_limit THEN
    RETURN false;
  END IF;
  INSERT INTO charge_return_attempts (ip) VALUES (p_ip);
  RETURN true;
END
$$;

-- Never anything younger than the limit's window (1 hour), whatever
-- p_before says (0018's rule): wiping the window would reset the limit.
CREATE FUNCTION sales_prune_charge_returns(p_before timestamptz) RETURNS bigint
LANGUAGE sql STRICT SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
  WITH gone AS (
    DELETE FROM charge_return_attempts
    WHERE attempted_at < least(p_before, now() - interval '1 hour')
    RETURNING 1
  )
  SELECT count(*) FROM gone
$$;

ALTER FUNCTION sales_record_charge_return(text, uuid, text, text, timestamptz) OWNER TO stockshift_auth;
ALTER FUNCTION sales_claim_charge_return(inet, timestamptz, integer) OWNER TO stockshift_auth;
ALTER FUNCTION sales_prune_charge_returns(timestamptz) OWNER TO stockshift_auth;

REVOKE EXECUTE ON FUNCTION
  sales_record_charge_return(text, uuid, text, text, timestamptz),
  sales_claim_charge_return(inet, timestamptz, integer),
  sales_prune_charge_returns(timestamptz)
FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  sales_record_charge_return(text, uuid, text, text, timestamptz),
  sales_claim_charge_return(inet, timestamptz, integer),
  sales_prune_charge_returns(timestamptz)
TO stockshift_app;

-- ---------------------------------------------------------------------------
-- RLS: a charge belongs to its store (0013's policy).
-- ---------------------------------------------------------------------------
ALTER TABLE card_charges ENABLE ROW LEVEL SECURITY;
ALTER TABLE card_charges FORCE ROW LEVEL SECURITY;
CREATE POLICY store_scope ON card_charges
  USING (tenant_id = current_tenant_id()
         AND store_id = ANY ((SELECT inventory_actor_store_ids())::uuid[]))
  WITH CHECK (tenant_id = current_tenant_id()
              AND store_id = ANY ((SELECT inventory_actor_store_ids())::uuid[]));

-- ---------------------------------------------------------------------------
-- Grants: the app creates charges and changes their status; the codes are
-- the public return's (stockshift_auth, through the function above).
-- ---------------------------------------------------------------------------
GRANT SELECT,
      INSERT (id, tenant_id, store_id, idempotency_key, order_ref, method, amount_cents,
              installments, created_at),
      UPDATE (status)
  ON card_charges TO stockshift_app;
GRANT INSERT (charge_id) ON sale_payments TO stockshift_app;
GRANT SELECT, UPDATE (nsu, aut, card_brand, returned_at) ON card_charges TO stockshift_auth;
GRANT SELECT, INSERT, DELETE ON charge_return_attempts TO stockshift_auth;
