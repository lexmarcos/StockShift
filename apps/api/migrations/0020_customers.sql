-- Customers of the company (not of a store: the same person buys in both).
-- Optional on a sale; required later when a payment is "fiado".
--
--   * name: the catalog's text rule, 1..120 characters  (CHECK catalog_text_ok)
--   * phone: Brazilian, stored as digits only: area code (2 digits, no 0)
--     + 8-digit landline starting 2..5 or 9-digit mobile starting with 9,
--     no country code (mirrors sales_domain::Phone, test-checked)  (CHECK)
--   * one customer per phone and company, archived ones included: an
--     archived customer keeps their number (unarchive to use it)  (unique)
--   * archived, never deleted (no DELETE grant)
--   * created_by stamped from app.user_id (trigger, SSACT when unset)
-- Search: folded name (catalog_fold, like products) or phone digits.

CREATE FUNCTION sales_phone_is_valid(p_phone text) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path = pg_catalog, public
AS $$ SELECT p_phone ~ '^[1-9]{2}(9[0-9]{8}|[2-5][0-9]{7})$' $$;

CREATE TABLE customers (
  id         uuid PRIMARY KEY,
  tenant_id  uuid NOT NULL REFERENCES tenants (id),
  name       text NOT NULL CHECK (catalog_text_ok(name, 120, false)),
  name_key   text NOT NULL GENERATED ALWAYS AS (catalog_fold(name)) STORED,
  phone      text CHECK (sales_phone_is_valid(phone)),
  archived   boolean NOT NULL DEFAULT false,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT customers_phone_key UNIQUE (tenant_id, phone),
  FOREIGN KEY (tenant_id, created_by) REFERENCES users (tenant_id, id)
);
CREATE INDEX customers_listing_idx ON customers (tenant_id, archived, name_key, id);

CREATE TRIGGER customers_stamp_author BEFORE INSERT ON customers
  FOR EACH ROW EXECUTE FUNCTION inventory_stamp_author();

ALTER TABLE customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE customers FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON customers
  USING (tenant_id = current_tenant_id()) WITH CHECK (tenant_id = current_tenant_id());

GRANT SELECT, INSERT (id, tenant_id, name, phone), UPDATE (name, phone, archived)
  ON customers TO stockshift_app;
