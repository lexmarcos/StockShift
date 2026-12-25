-- reports.view: read the reports (sales, fiado and stock of one's stores,
-- added up). Default: manager (the owner holds it implicitly); never seller
-- or stock_operator, who work sale by sale and shelf by shelf. Costs and
-- profit inside a report still take costs.view (platform::auth::cost), and
-- row security still limits every figure to the caller's stores.
--
-- Same pattern as 0009/0012/0019/0029: a backfill for existing companies
-- (runs as the migration owner, which the escalation triggers don't judge)
-- and an AFTER INSERT ON roles trigger for new ones, never a redefinition
-- of auth_signup.

INSERT INTO permissions (code) VALUES ('reports.view');

CREATE FUNCTION identity_reports_default_grants(p_system_key text) RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public
AS $$
  SELECT CASE p_system_key
    WHEN 'manager' THEN ARRAY['reports.view']
    ELSE ARRAY[]::text[]
  END
$$;

INSERT INTO role_permissions (tenant_id, role_id, permission)
SELECT r.tenant_id, r.id, unnest(identity_reports_default_grants(r.system_key))
FROM roles r
WHERE r.system_key IS NOT NULL
ON CONFLICT DO NOTHING;

CREATE FUNCTION identity_reports_default_role_grants() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  INSERT INTO role_permissions (tenant_id, role_id, permission)
  SELECT NEW.tenant_id, NEW.id, unnest(identity_reports_default_grants(NEW.system_key));
  RETURN NULL;
END
$$;

CREATE TRIGGER roles_reports_default_grants AFTER INSERT ON roles
  FOR EACH ROW EXECUTE FUNCTION identity_reports_default_role_grants();
