-- Stores (lojas), who belongs to which store, and store price overrides.
--
-- Store scope is enforced here, not in Rust: every store-scoped table has
-- a policy that keeps reads and writes inside the stores the acting user
-- (app.user_id, set by TenantTx) may access. Owners access every store of
-- their company; anyone else only the stores they are a member of. A store
-- the actor can't access is invisible, so the API answers 404, exactly as
-- for another company's ids.
--
-- Errors (project SQLSTATEs, mapped by the inventory module):
--   SSACT  inventory write without an acting user (app.user_id unset)
--   SSESC  membership change on a user who outranks the actor (identity, 0006) -> 403

CREATE TABLE stores (
  id         uuid PRIMARY KEY,
  tenant_id  uuid NOT NULL REFERENCES tenants (id),
  -- Same text rule as catalog names (catalog_text_ok, 0010): trimmed,
  -- 1..60 characters, single line. Rust mirrors it with CatalogName.
  name       text NOT NULL CHECK (catalog_text_ok(name, 60, false)),
  archived   boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX stores_name_key ON stores (tenant_id, lower(name));

-- Membership. Owners need no rows: they access every store.
CREATE TABLE user_stores (
  tenant_id uuid NOT NULL,
  user_id   uuid NOT NULL,
  store_id  uuid NOT NULL,
  PRIMARY KEY (user_id, store_id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id),
  FOREIGN KEY (tenant_id, store_id) REFERENCES stores (tenant_id, id)
);
CREATE INDEX user_stores_store_idx ON user_stores (tenant_id, store_id);

-- ---------------------------------------------------------------------------
-- The acting user's stores. SECURITY DEFINER (owner stockshift_auth, audited
-- like every definer function) because the policies below call it: a policy
-- on user_stores that read user_stores under RLS would recurse. It bypasses
-- RLS, so every read is filtered by current_tenant_id() by hand, the owner
-- check included. No tenant or no acting user: no store (fail closed).
-- Policies call it as `(SELECT inventory_actor_store_ids())`, an InitPlan
-- evaluated once per statement, not once per row.
-- ---------------------------------------------------------------------------
CREATE FUNCTION inventory_actor_store_ids() RETURNS uuid[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  v_tenant uuid := current_tenant_id();
  v_actor  uuid := nullif(current_setting('app.user_id', true), '')::uuid;
BEGIN
  IF v_tenant IS NULL OR v_actor IS NULL THEN
    RETURN ARRAY[]::uuid[];
  END IF;
  IF EXISTS (
    SELECT 1 FROM user_roles ur
    JOIN roles r ON r.tenant_id = ur.tenant_id AND r.id = ur.role_id
    WHERE ur.tenant_id = v_tenant AND ur.user_id = v_actor AND r.system_key = 'owner'
  ) THEN
    RETURN ARRAY(SELECT id FROM stores WHERE tenant_id = v_tenant);
  END IF;
  RETURN ARRAY(SELECT store_id FROM user_stores WHERE tenant_id = v_tenant AND user_id = v_actor);
END
$$;

ALTER FUNCTION inventory_actor_store_ids() OWNER TO stockshift_auth;
REVOKE EXECUTE ON FUNCTION inventory_actor_store_ids() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION inventory_actor_store_ids() TO stockshift_app;
GRANT SELECT ON stores, user_stores TO stockshift_auth;

-- The acting user for inventory writes (stamped on documents, movements and
-- price history). Unset = refused, never a row without its author.
CREATE FUNCTION inventory_actor() RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public
AS $$
DECLARE
  v_actor uuid := nullif(current_setting('app.user_id', true), '')::uuid;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'inventory change without an acting user (app.user_id unset)'
      USING ERRCODE = 'SSACT';
  END IF;
  RETURN v_actor;
END
$$;

-- ---------------------------------------------------------------------------
-- A store's creator gets access to it, unless they are an owner (who has
-- every store already). Without this, a manager creating a store couldn't
-- see it, nor add themselves (membership writes need access to the store).
-- SECURITY DEFINER: it writes user_stores past the membership guard and the
-- store policy, for the inserting row's tenant and the acting user only (the
-- composite foreign key keeps that user inside the tenant). No acting user
-- (migrations, seeding): nobody to grant.
-- ---------------------------------------------------------------------------
CREATE FUNCTION inventory_grant_store_creator() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  v_actor uuid := nullif(current_setting('app.user_id', true), '')::uuid;
BEGIN
  IF v_actor IS NULL OR EXISTS (
    SELECT 1 FROM user_roles ur
    JOIN roles r ON r.tenant_id = ur.tenant_id AND r.id = ur.role_id
    WHERE ur.tenant_id = NEW.tenant_id AND ur.user_id = v_actor AND r.system_key = 'owner'
  ) THEN
    RETURN NULL;
  END IF;
  INSERT INTO user_stores (tenant_id, user_id, store_id) VALUES (NEW.tenant_id, v_actor, NEW.id);
  RETURN NULL;
END
$$;

ALTER FUNCTION inventory_grant_store_creator() OWNER TO stockshift_auth;
REVOKE EXECUTE ON FUNCTION inventory_grant_store_creator() FROM PUBLIC;
GRANT INSERT ON user_stores TO stockshift_auth;

CREATE TRIGGER stores_grant_creator AFTER INSERT ON stores
  FOR EACH ROW EXECUTE FUNCTION inventory_grant_store_creator();

-- ---------------------------------------------------------------------------
-- Membership changes by the app role: the store policy already requires
-- access to the store; this adds identity's "don't outrank" rule toward the
-- target (identity_assert_outranks, 0006), the rule every other write on a
-- user follows (rename, disable, roles). Reused, not copied: one definition
-- of rank. Removing someone from a store takes nothing from their account
-- (permissions and other stores stay) and is undone by adding them back, so
-- it keeps the 0006 rule like disabling does, not the strictly-below reach
-- of a demotion (0008). BEFORE, so a self-grant isn't judged after the fact.
-- ---------------------------------------------------------------------------
CREATE FUNCTION inventory_guard_membership() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  v_row user_stores;
BEGIN
  IF TG_OP = 'DELETE' THEN v_row := OLD; ELSE v_row := NEW; END IF;
  IF current_user = 'stockshift_app' THEN
    PERFORM identity_assert_outranks(identity_actor(), v_row.user_id);
  END IF;
  RETURN v_row;
END
$$;

CREATE TRIGGER user_stores_guard_write BEFORE INSERT OR DELETE ON user_stores
  FOR EACH ROW EXECUTE FUNCTION inventory_guard_membership();

-- ---------------------------------------------------------------------------
-- Store prices: an override of the catalog's default sale price for one
-- variant in one store. Effective price = override ?? variants.sale_price_cents.
-- Every set, change or removal is recorded with the acting user by a
-- SECURITY DEFINER trigger; the app role only reads the history.
-- ---------------------------------------------------------------------------
CREATE TABLE store_prices (
  tenant_id        uuid NOT NULL,
  store_id         uuid NOT NULL,
  variant_id       uuid NOT NULL,
  sale_price_cents bigint NOT NULL CHECK (sale_price_cents >= 0),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (store_id, variant_id),
  FOREIGN KEY (tenant_id, store_id) REFERENCES stores (tenant_id, id),
  FOREIGN KEY (tenant_id, variant_id) REFERENCES variants (tenant_id, id)
);

CREATE TABLE store_price_changes (
  id               uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id        uuid NOT NULL,
  store_id         uuid NOT NULL,
  variant_id       uuid NOT NULL,
  -- NULL: the override was removed (back to the catalog price).
  sale_price_cents bigint CHECK (sale_price_cents >= 0),
  changed_at       timestamptz NOT NULL DEFAULT now(),
  changed_by       uuid NOT NULL,
  FOREIGN KEY (tenant_id, store_id) REFERENCES stores (tenant_id, id),
  FOREIGN KEY (tenant_id, variant_id) REFERENCES variants (tenant_id, id),
  FOREIGN KEY (tenant_id, changed_by) REFERENCES users (tenant_id, id)
);
CREATE INDEX store_price_changes_idx
  ON store_price_changes (tenant_id, store_id, variant_id, changed_at DESC, id DESC);

CREATE FUNCTION inventory_record_store_price() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.sale_price_cents IS NOT DISTINCT FROM OLD.sale_price_cents THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'DELETE' THEN
    INSERT INTO store_price_changes (tenant_id, store_id, variant_id, sale_price_cents, changed_by)
    VALUES (OLD.tenant_id, OLD.store_id, OLD.variant_id, NULL, inventory_actor());
  ELSE
    INSERT INTO store_price_changes (tenant_id, store_id, variant_id, sale_price_cents, changed_by)
    VALUES (NEW.tenant_id, NEW.store_id, NEW.variant_id, NEW.sale_price_cents, inventory_actor());
  END IF;
  RETURN NULL;
END
$$;

ALTER FUNCTION inventory_record_store_price() OWNER TO stockshift_auth;
REVOKE EXECUTE ON FUNCTION inventory_record_store_price() FROM PUBLIC;
GRANT INSERT ON store_price_changes TO stockshift_auth;

CREATE TRIGGER store_prices_record AFTER INSERT OR UPDATE OF sale_price_cents OR DELETE
  ON store_prices FOR EACH ROW EXECUTE FUNCTION inventory_record_store_price();

-- ---------------------------------------------------------------------------
-- RLS. Store-scoped tables: inside the actor's stores, for reads and writes.
-- Creating a store is the one write outside them (the store doesn't exist
-- yet): the INSERT policy only checks the tenant, and the creator trigger
-- grants access. A non-owner creator sees the new row from the next
-- statement on (INSERT … RETURNING would be checked against the SELECT
-- policy before the trigger runs).
-- ---------------------------------------------------------------------------
ALTER TABLE stores ENABLE ROW LEVEL SECURITY;
ALTER TABLE stores FORCE ROW LEVEL SECURITY;
CREATE POLICY store_scope ON stores
  USING (tenant_id = current_tenant_id() AND id = ANY ((SELECT inventory_actor_store_ids())::uuid[]))
  WITH CHECK (tenant_id = current_tenant_id() AND id = ANY ((SELECT inventory_actor_store_ids())::uuid[]));
CREATE POLICY store_create ON stores FOR INSERT
  WITH CHECK (tenant_id = current_tenant_id());

DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['user_stores', 'store_prices', 'store_price_changes'] LOOP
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
-- Grants: stores are archived, never deleted; history is read-only.
-- ---------------------------------------------------------------------------
GRANT SELECT ON stores, user_stores, store_prices, store_price_changes TO stockshift_app;
GRANT INSERT (id, tenant_id, name), UPDATE (name, archived) ON stores TO stockshift_app;
GRANT INSERT (tenant_id, user_id, store_id), DELETE ON user_stores TO stockshift_app;
GRANT INSERT (tenant_id, store_id, variant_id, sale_price_cents),
      UPDATE (sale_price_cents, updated_at), DELETE
  ON store_prices TO stockshift_app;
