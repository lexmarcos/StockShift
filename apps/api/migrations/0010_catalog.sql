-- Catalog: brands, categories (two levels), tags, products, variants,
-- barcodes, sale-price history and product photos.
--
-- Same rules as every tenant table (0001): tenant_id, RLS enabled + forced,
-- composite foreign keys with tenant_id. The CHECKs mirror catalog-domain
-- (Rust is at least as strict; a test runs generated values through them).
-- Invariants that span rows are enforced here, so no write path can skip
-- them:
--   * every product keeps >= 1 active variant          (deferred trigger, SSVAR -> 409)
--   * with 2+ active variants, every one has a label   (same trigger, SSLBL -> 422)
--   * active labels distinct per product, ignoring case (partial unique index -> 409)
--   * categories are at most two levels deep          (composite FK on a generated level)
--   * a barcode belongs to one variant per company     (primary key)
--   * at most 8 photos per product                     (position 0..7, unique per product)
--   * every sale price set or changed is in the history, with the acting user
--     (trigger; the app role can't write the history itself)
--   * brands, categories and tags in use can't be deleted (ON DELETE RESTRICT -> 409)

-- Accent-insensitive search ("perfume amadeirado" finds "Perfume Amadeirado
-- Ônix"). A trusted extension since Postgres 13: the database owner can
-- create it without superuser.
CREATE EXTENSION IF NOT EXISTS unaccent WITH SCHEMA public;

-- lower(unaccent(text)), IMMUTABLE so a generated column and an index can
-- use it. unaccent() itself is only STABLE because its dictionary could be
-- edited; ours never is, and the explicit dictionary argument pins it.
CREATE FUNCTION catalog_fold(p_text text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
SET search_path = pg_catalog, public
AS $$ SELECT lower(public.unaccent('public.unaccent'::regdictionary, p_text)) $$;

-- Mirrors catalog-domain's text rules: trimmed, 1..p_max characters, no
-- ASCII control characters (tab and line breaks allowed when multiline).
CREATE FUNCTION catalog_text_ok(p_value text, p_max integer, p_multiline boolean)
RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
SET search_path = pg_catalog, public
AS $$
  SELECT p_value = btrim(p_value)
     AND char_length(p_value) BETWEEN 1 AND p_max
     AND p_value !~ CASE WHEN p_multiline THEN '[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]'
                         ELSE '[\x01-\x1f\x7f]' END
$$;

-- GTIN-8/12/13/14 with a valid check digit (weights 3,1,3,… from the digit
-- left of the check digit). CASE, not AND: AND doesn't short-circuit, and
-- casting a non-digit would raise instead of returning false.
CREATE FUNCTION catalog_gtin_is_valid(p_code text) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
SET search_path = pg_catalog, public
AS $$
  SELECT CASE WHEN p_code ~ '^([0-9]{8}|[0-9]{12,14})$' THEN
    (SELECT (10 - sum(substr(p_code, length(p_code) - i, 1)::integer
                      * CASE WHEN i % 2 = 1 THEN 3 ELSE 1 END) % 10) % 10
     FROM generate_series(1, length(p_code) - 1) AS i) = right(p_code, 1)::integer
  ELSE false END
$$;

-- ---------------------------------------------------------------------------
-- Brands, categories, tags
-- ---------------------------------------------------------------------------
CREATE TABLE brands (
  id         uuid PRIMARY KEY,
  tenant_id  uuid NOT NULL REFERENCES tenants (id),
  name       text NOT NULL CHECK (catalog_text_ok(name, 60, false)),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX brands_name_key ON brands (tenant_id, lower(name));

-- Two levels: a category (level 1) or a subcategory (level 2). The parent
-- reference carries the parent's expected level (always 1), so it can only
-- point at a level-1 row; and a category with children can't become a
-- child (its level would change under the children's reference).
CREATE TABLE categories (
  id           uuid PRIMARY KEY,
  tenant_id    uuid NOT NULL REFERENCES tenants (id),
  parent_id    uuid CHECK (parent_id <> id),
  name         text NOT NULL CHECK (catalog_text_ok(name, 60, false)),
  level        smallint NOT NULL
               GENERATED ALWAYS AS (CASE WHEN parent_id IS NULL THEN 1 ELSE 2 END) STORED,
  parent_level smallint
               GENERATED ALWAYS AS (CASE WHEN parent_id IS NULL THEN NULL ELSE 1 END) STORED,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, id, level),
  CONSTRAINT categories_parent_is_top_level
    FOREIGN KEY (tenant_id, parent_id, parent_level)
    REFERENCES categories (tenant_id, id, level) ON DELETE RESTRICT
);
-- Unique among siblings; NULLS NOT DISTINCT makes top-level names unique too.
CREATE UNIQUE INDEX categories_name_key
  ON categories (tenant_id, parent_id, lower(name)) NULLS NOT DISTINCT;

CREATE TABLE tags (
  id         uuid PRIMARY KEY,
  tenant_id  uuid NOT NULL REFERENCES tenants (id),
  name       text NOT NULL CHECK (catalog_text_ok(name, 60, false)),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX tags_name_key ON tags (tenant_id, lower(name));

-- ---------------------------------------------------------------------------
-- Products and variants. Archived, never deleted: they will carry stock and
-- sales history. The app role has no DELETE on either.
-- ---------------------------------------------------------------------------
CREATE TABLE products (
  id          uuid PRIMARY KEY,
  tenant_id   uuid NOT NULL REFERENCES tenants (id),
  name        text NOT NULL CHECK (catalog_text_ok(name, 120, false)),
  -- Sort and search key: case- and accent-insensitive.
  name_key    text NOT NULL GENERATED ALWAYS AS (catalog_fold(name)) STORED,
  description text CHECK (catalog_text_ok(description, 2000, true)),
  brand_id    uuid,
  category_id uuid,
  archived    boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, brand_id) REFERENCES brands (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, category_id) REFERENCES categories (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX products_listing_idx ON products (tenant_id, archived, name_key, id);
CREATE INDEX products_brand_idx ON products (tenant_id, brand_id);
CREATE INDEX products_category_idx ON products (tenant_id, category_id);

CREATE TABLE product_tags (
  tenant_id  uuid NOT NULL,
  product_id uuid NOT NULL,
  tag_id     uuid NOT NULL,
  PRIMARY KEY (product_id, tag_id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id),
  FOREIGN KEY (tenant_id, tag_id) REFERENCES tags (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX product_tags_tag_idx ON product_tags (tenant_id, tag_id);

CREATE TABLE variants (
  id               uuid PRIMARY KEY,
  tenant_id        uuid NOT NULL,
  product_id       uuid NOT NULL,
  label            text CHECK (catalog_text_ok(label, 60, false)),
  weight_grams     integer CHECK (weight_grams BETWEEN 1 AND 1000000),
  sale_price_cents bigint NOT NULL CHECK (sale_price_cents >= 0),
  archived         boolean NOT NULL DEFAULT false,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id)
);
CREATE INDEX variants_product_idx ON variants (tenant_id, product_id);
-- Active labels are distinct per product, ignoring case. Archived variants
-- don't count; unarchiving one whose label is taken fails here.
CREATE UNIQUE INDEX variants_active_label_key
  ON variants (tenant_id, product_id, lower(label)) WHERE NOT archived;

-- Manufacturer barcodes. One barcode -> one variant within a company;
-- another company may register the same product's barcode.
CREATE TABLE variant_barcodes (
  tenant_id  uuid NOT NULL,
  code       text NOT NULL CHECK (catalog_gtin_is_valid(code)),
  variant_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, code),
  FOREIGN KEY (tenant_id, variant_id) REFERENCES variants (tenant_id, id)
);
CREATE INDEX variant_barcodes_variant_idx ON variant_barcodes (tenant_id, variant_id);

-- Append-only: written only by catalog_record_price_change below.
CREATE TABLE variant_price_changes (
  id               uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id        uuid NOT NULL,
  variant_id       uuid NOT NULL,
  sale_price_cents bigint NOT NULL CHECK (sale_price_cents >= 0),
  changed_at       timestamptz NOT NULL DEFAULT now(),
  changed_by       uuid NOT NULL,
  FOREIGN KEY (tenant_id, variant_id) REFERENCES variants (tenant_id, id),
  FOREIGN KEY (tenant_id, changed_by) REFERENCES users (tenant_id, id)
);
CREATE INDEX variant_price_changes_variant_idx
  ON variant_price_changes (tenant_id, variant_id, changed_at DESC, id DESC);

-- Photo files live in the catalog's storage (MEDIA_DIR); the row holds an
-- opaque random key, never a client-supplied name or path. position 0 is
-- the cover; 0..7 unique per product caps a product at 8 photos, even for
-- concurrent uploads. DEFERRABLE so one UPDATE can permute positions.
CREATE TABLE product_photos (
  id           uuid PRIMARY KEY,
  tenant_id    uuid NOT NULL,
  product_id   uuid NOT NULL,
  storage_key  text NOT NULL UNIQUE CHECK (storage_key ~ '^[0-9a-f]{64}$'),
  content_type text NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  width        integer NOT NULL CHECK (width BETWEEN 1 AND 20000),
  height       integer NOT NULL CHECK (height BETWEEN 1 AND 20000),
  byte_size    integer NOT NULL CHECK (byte_size BETWEEN 1 AND 5242880),
  position     smallint NOT NULL CHECK (position BETWEEN 0 AND 7),
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT product_photos_position_key
    UNIQUE (tenant_id, product_id, position) DEFERRABLE INITIALLY IMMEDIATE,
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id)
);

-- ---------------------------------------------------------------------------
-- Variant rules. Deferred: a product and its variants are written in one
-- transaction, and an archive + add can happen in either order; the end
-- state counts. Every role, not just the app's.
--
-- Concurrency: two transactions each archiving one of a product's last two
-- active variants would each still see the other's as active. The
-- per-product advisory lock serializes the check up to commit; the count is
-- a later statement, so under READ COMMITTED it sees what the previous
-- holder committed. Other isolation levels keep a stale snapshot: refused.
-- Deferred triggers run last, so the lock never waits on a row lock.
-- ---------------------------------------------------------------------------
CREATE FUNCTION catalog_assert_variant_rules(p_product uuid) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  v_active    integer;
  v_unlabeled integer;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'variant changes need READ COMMITTED isolation, not %',
      current_setting('transaction_isolation') USING ERRCODE = 'SSVAR';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('catalog_product:' || p_product::text, 0));
  SELECT count(*), count(*) FILTER (WHERE label IS NULL)
    INTO v_active, v_unlabeled
  FROM variants WHERE product_id = p_product AND NOT archived;
  IF v_active = 0 AND EXISTS (SELECT 1 FROM products WHERE id = p_product) THEN
    RAISE EXCEPTION 'product % must keep at least one active variant', p_product
      USING ERRCODE = 'SSVAR';
  END IF;
  IF v_active >= 2 AND v_unlabeled > 0 THEN
    RAISE EXCEPTION 'product % has % active variants: every one needs a label', p_product, v_active
      USING ERRCODE = 'SSLBL';
  END IF;
END
$$;

CREATE FUNCTION catalog_check_product_variants() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_TABLE_NAME = 'products' THEN
    PERFORM catalog_assert_variant_rules(NEW.id);
    RETURN NULL;
  END IF;
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    PERFORM catalog_assert_variant_rules(OLD.product_id);
  END IF;
  IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND NEW.product_id <> OLD.product_id) THEN
    PERFORM catalog_assert_variant_rules(NEW.product_id);
  END IF;
  RETURN NULL;
END
$$;

CREATE CONSTRAINT TRIGGER products_have_an_active_variant AFTER INSERT ON products
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION catalog_check_product_variants();

CREATE CONSTRAINT TRIGGER variants_keep_product_rules AFTER INSERT OR UPDATE OR DELETE ON variants
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION catalog_check_product_variants();

-- ---------------------------------------------------------------------------
-- Sale-price history: every price a variant gets (creation included) is
-- recorded in the same transaction, with the acting user (app.user_id, set
-- by TenantTx; unset = refused). SECURITY DEFINER so the app role needs no
-- INSERT on the history and can't forge entries; audited like every definer
-- function (owner stockshift_auth, pinned search_path, no PUBLIC EXECUTE).
-- It writes only the triggering row's tenant, and the composite foreign key
-- on changed_by keeps the actor inside that tenant.
-- ---------------------------------------------------------------------------
CREATE FUNCTION catalog_record_price_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  v_actor uuid := nullif(current_setting('app.user_id', true), '')::uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.sale_price_cents IS NOT DISTINCT FROM OLD.sale_price_cents THEN
    RETURN NULL;
  END IF;
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'price change without an acting user (app.user_id unset)'
      USING ERRCODE = 'SSPRC';
  END IF;
  INSERT INTO variant_price_changes (tenant_id, variant_id, sale_price_cents, changed_by)
  VALUES (NEW.tenant_id, NEW.id, NEW.sale_price_cents, v_actor);
  RETURN NULL;
END
$$;

ALTER FUNCTION catalog_record_price_change() OWNER TO stockshift_auth;
REVOKE EXECUTE ON FUNCTION catalog_record_price_change() FROM PUBLIC;

CREATE TRIGGER variants_record_price AFTER INSERT OR UPDATE OF sale_price_cents ON variants
  FOR EACH ROW EXECUTE FUNCTION catalog_record_price_change();

-- updated_at follows every write to the row, whoever makes it.
CREATE FUNCTION catalog_touch_updated_at() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END
$$;

CREATE TRIGGER products_touch BEFORE UPDATE ON products
  FOR EACH ROW EXECUTE FUNCTION catalog_touch_updated_at();
CREATE TRIGGER variants_touch BEFORE UPDATE ON variants
  FOR EACH ROW EXECUTE FUNCTION catalog_touch_updated_at();

-- ---------------------------------------------------------------------------
-- RLS everywhere.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['brands', 'categories', 'tags', 'products', 'product_tags',
                                 'variants', 'variant_barcodes', 'variant_price_changes',
                                 'product_photos'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', v_table);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I
                    USING (tenant_id = current_tenant_id())
                    WITH CHECK (tenant_id = current_tenant_id())', v_table);
  END LOOP;
END
$$;

-- ---------------------------------------------------------------------------
-- Grants: as narrow as the catalog module needs. No DELETE on products or
-- variants (archive), no UPDATE of tenant_id, ids or a variant's product,
-- nothing but SELECT on the price history.
-- ---------------------------------------------------------------------------
GRANT SELECT, DELETE ON brands, categories, tags, product_tags, variant_barcodes, product_photos
  TO stockshift_app;
GRANT SELECT ON products, variants, variant_price_changes TO stockshift_app;

GRANT INSERT (id, tenant_id, name), UPDATE (name) ON brands TO stockshift_app;
GRANT INSERT (id, tenant_id, parent_id, name), UPDATE (name) ON categories TO stockshift_app;
GRANT INSERT (id, tenant_id, name) ON tags TO stockshift_app;
GRANT INSERT (id, tenant_id, name, description, brand_id, category_id),
      UPDATE (name, description, brand_id, category_id, archived, updated_at)
  ON products TO stockshift_app;
GRANT INSERT (tenant_id, product_id, tag_id) ON product_tags TO stockshift_app;
GRANT INSERT (id, tenant_id, product_id, label, weight_grams, sale_price_cents),
      UPDATE (label, weight_grams, sale_price_cents, archived)
  ON variants TO stockshift_app;
GRANT INSERT (tenant_id, code, variant_id) ON variant_barcodes TO stockshift_app;
GRANT INSERT (id, tenant_id, product_id, storage_key, content_type, width, height, byte_size, position),
      UPDATE (position)
  ON product_photos TO stockshift_app;

GRANT INSERT ON variant_price_changes TO stockshift_auth;
