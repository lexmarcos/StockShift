-- Company settings: choices an administrator makes once for the whole
-- company, read by everyone signed in to it. The first one is how many
-- units one label of the label printer's roll carries (1, or 2 halves she
-- cuts apart with scissors).
--
-- One row per company, created by the first change (`INSERT … ON CONFLICT
-- DO UPDATE`): a company without a row has the defaults, which live in
-- identity-domain (`UnitsPerRollLabel::DEFAULT`), so the column has no
-- DEFAULT of its own to drift from them. Reading takes a session; changing
-- takes settings.manage (`Authorized<SettingsManage>` in the use case).
--
-- settings.manage: change the company's settings. Default: manager (the
-- owner holds it implicitly). Same pattern as 0009/0012/0019: a backfill for
-- existing companies and an AFTER INSERT ON roles trigger for new ones,
-- never a redefinition of auth_signup.

INSERT INTO permissions (code) VALUES ('settings.manage');

CREATE FUNCTION identity_settings_default_grants(p_system_key text) RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public
AS $$
  SELECT CASE p_system_key
    WHEN 'manager' THEN ARRAY['settings.manage']
    ELSE ARRAY[]::text[]
  END
$$;

INSERT INTO role_permissions (tenant_id, role_id, permission)
SELECT r.tenant_id, r.id, unnest(identity_settings_default_grants(r.system_key))
FROM roles r
WHERE r.system_key IS NOT NULL
ON CONFLICT DO NOTHING;

CREATE FUNCTION identity_settings_default_role_grants() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  INSERT INTO role_permissions (tenant_id, role_id, permission)
  SELECT NEW.tenant_id, NEW.id, unnest(identity_settings_default_grants(NEW.system_key));
  RETURN NULL;
END
$$;

CREATE TRIGGER roles_settings_default_grants AFTER INSERT ON roles
  FOR EACH ROW EXECUTE FUNCTION identity_settings_default_role_grants();

CREATE TABLE company_settings (
  tenant_id uuid PRIMARY KEY REFERENCES tenants (id),
  -- Mirrors identity_domain::UnitsPerRollLabel (test-checked).
  units_per_roll_label smallint NOT NULL
    CONSTRAINT company_settings_units_per_roll_label_check
    CHECK (units_per_roll_label IN (1, 2))
);

ALTER TABLE company_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE company_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON company_settings
  USING (tenant_id = current_tenant_id()) WITH CHECK (tenant_id = current_tenant_id());

-- No DELETE: a company goes back to a default by choosing it.
GRANT SELECT, INSERT (tenant_id, units_per_roll_label), UPDATE (units_per_roll_label)
  ON company_settings TO stockshift_app;
