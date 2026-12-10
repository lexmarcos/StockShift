-- Sales permissions.
--   sales.create: make sales, read the sales of one's stores, register and
--                 edit customers. Default: manager, seller.
--   sales.cancel: cancel a sale (its units go back to stock, the money
--                 received is refunded). Default: manager only: a seller
--                 who could cancel could also pocket the refund.
--   costs.view:   see cost prices (entries, units, sale lines) and a sale's
--                 profit. Default: manager, stock_operator (they type the
--                 costs of entries). Never seller.
-- The owner holds all three implicitly (every permission). Without
-- costs.view the API answers cost and profit fields with null
-- (platform::auth::cost: the value can't be serialized any other way).
--
-- Same pattern as 0009/0012: a backfill for existing companies (runs as the
-- migration owner, which the escalation triggers don't judge) and an AFTER
-- INSERT ON roles trigger for new ones, never a redefinition of auth_signup.

INSERT INTO permissions (code) VALUES ('sales.create'), ('sales.cancel'), ('costs.view');

-- Which default role gets which sales permission. One place, read by the
-- backfill and the trigger, so they can't disagree.
CREATE FUNCTION sales_default_grants(p_system_key text) RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public
AS $$
  SELECT CASE p_system_key
    WHEN 'manager' THEN ARRAY['sales.create', 'sales.cancel', 'costs.view']
    WHEN 'seller' THEN ARRAY['sales.create']
    WHEN 'stock_operator' THEN ARRAY['costs.view']
    ELSE ARRAY[]::text[]
  END
$$;

INSERT INTO role_permissions (tenant_id, role_id, permission)
SELECT r.tenant_id, r.id, unnest(sales_default_grants(r.system_key))
FROM roles r
WHERE r.system_key IS NOT NULL
ON CONFLICT DO NOTHING;

CREATE FUNCTION sales_default_role_grants() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  INSERT INTO role_permissions (tenant_id, role_id, permission)
  SELECT NEW.tenant_id, NEW.id, unnest(sales_default_grants(NEW.system_key));
  RETURN NULL;
END
$$;

CREATE TRIGGER roles_sales_default_grants AFTER INSERT ON roles
  FOR EACH ROW EXECUTE FUNCTION sales_default_role_grants();
