-- Inventory permissions.
--   stores.manage: create, rename, archive stores; manage store members;
--                  set store prices. Default: manager.
--   stock.manage:  stock entries and write-offs (later transfers and
--                  counts). Default: manager, stock_operator.
-- The owner holds both implicitly (every permission). Reading stock needs
-- only a session, limited to the stores the user belongs to (0013).
--
-- Same pattern as 0009: a backfill for existing companies (runs as the
-- migration owner, which the escalation triggers don't judge) and an
-- AFTER INSERT ON roles trigger for new ones, never a redefinition of
-- auth_signup.

INSERT INTO permissions (code) VALUES ('stores.manage'), ('stock.manage');

-- Which default role gets which inventory permission. One place, read by
-- the backfill and the trigger, so they can't disagree.
CREATE FUNCTION inventory_default_grants(p_system_key text) RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public
AS $$
  SELECT CASE p_system_key
    WHEN 'manager' THEN ARRAY['stores.manage', 'stock.manage']
    WHEN 'stock_operator' THEN ARRAY['stock.manage']
    ELSE ARRAY[]::text[]
  END
$$;

INSERT INTO role_permissions (tenant_id, role_id, permission)
SELECT r.tenant_id, r.id, unnest(inventory_default_grants(r.system_key))
FROM roles r
WHERE r.system_key IS NOT NULL
ON CONFLICT DO NOTHING;

CREATE FUNCTION inventory_default_role_grants() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  INSERT INTO role_permissions (tenant_id, role_id, permission)
  SELECT NEW.tenant_id, NEW.id, unnest(inventory_default_grants(NEW.system_key));
  RETURN NULL;
END
$$;

CREATE TRIGGER roles_inventory_default_grants AFTER INSERT ON roles
  FOR EACH ROW EXECUTE FUNCTION inventory_default_role_grants();
