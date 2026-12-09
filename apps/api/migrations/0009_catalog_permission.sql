-- catalog.manage: create, edit and archive anything in the catalog (brands,
-- categories, tags, products, variants, barcodes, prices, photos). Reading
-- the catalog needs only a session.
--
-- Default grants: the owner holds it implicitly (every permission); manager
-- and stock_operator get it; seller only reads.

INSERT INTO permissions (code) VALUES ('catalog.manage');

-- Existing companies. Runs as the migration owner, so the 0006/0007/0008
-- escalation triggers (app role only) don't judge it.
INSERT INTO role_permissions (tenant_id, role_id, permission)
SELECT r.tenant_id, r.id, 'catalog.manage'
FROM roles r
WHERE r.system_key IN ('manager', 'stock_operator')
ON CONFLICT DO NOTHING;

-- New companies. auth_signup (0002) creates the default roles; instead of
-- redefining it (a later CREATE OR REPLACE elsewhere would silently drop
-- these grants, or this one would drop theirs), each module adds its
-- defaults when a default role row appears. Only auth_signup inserts rows
-- with a system_key: the app role has no INSERT on that column (0006).
-- Runs as the inserting role (stockshift_auth inside auth_signup), which the
-- escalation triggers don't judge either.
CREATE FUNCTION catalog_default_role_grants() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.system_key IN ('manager', 'stock_operator') THEN
    INSERT INTO role_permissions (tenant_id, role_id, permission)
    VALUES (NEW.tenant_id, NEW.id, 'catalog.manage');
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER roles_catalog_default_grants AFTER INSERT ON roles
  FOR EACH ROW EXECUTE FUNCTION catalog_default_role_grants();
