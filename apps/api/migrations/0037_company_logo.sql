-- The company's logo, printed at the top of its receipts (and of whatever
-- document comes next). One per company: sending another replaces it.
--
-- The bytes live here, not in the photo storage of the catalog: it is one
-- file of at most 2 MB per company, and in the row it is replaced or removed
-- in the same transaction as what describes it (no orphan file, no broken
-- image), under the same row security. Its own table, so reading the
-- settings never touches the bytes.
--
-- `id` changes with every logo sent: the web may cache /company/logo/{id}
-- without ever showing the one before. Reading takes a session of the
-- company; writing takes settings.manage (`Authorized<SettingsManage>`).

CREATE TABLE company_logos (
  tenant_id    uuid PRIMARY KEY REFERENCES tenants (id),
  id           uuid NOT NULL UNIQUE,
  -- Mirrors identity_domain::LogoFormat (test-checked).
  content_type text NOT NULL
    CONSTRAINT company_logos_content_type_check
    CHECK (content_type IN ('image/jpeg', 'image/png')),
  -- Mirrors identity_domain::MAX_LOGO_SIDE.
  width        integer NOT NULL
    CONSTRAINT company_logos_width_check CHECK (width BETWEEN 1 AND 8000),
  height       integer NOT NULL
    CONSTRAINT company_logos_height_check CHECK (height BETWEEN 1 AND 8000),
  -- Mirrors identity_domain::MAX_LOGO_BYTES (2 MiB).
  bytes        bytea NOT NULL
    CONSTRAINT company_logos_size_check CHECK (octet_length(bytes) BETWEEN 1 AND 2097152),
  -- The type served is the one the bytes start with, whoever wrote the row.
  CONSTRAINT company_logos_bytes_match_type_check CHECK (
    CASE content_type
      WHEN 'image/png' THEN substring(bytes FROM 1 FOR 8) = '\x89504e470d0a1a0a'::bytea
      WHEN 'image/jpeg' THEN substring(bytes FROM 1 FOR 3) = '\xffd8ff'::bytea
      ELSE false
    END)
);

-- JPEG and PNG are compressed already: don't spend CPU trying again.
ALTER TABLE company_logos ALTER COLUMN bytes SET STORAGE EXTERNAL;

ALTER TABLE company_logos ENABLE ROW LEVEL SECURITY;
ALTER TABLE company_logos FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON company_logos
  USING (tenant_id = current_tenant_id()) WITH CHECK (tenant_id = current_tenant_id());

GRANT SELECT, DELETE,
      INSERT (tenant_id, id, content_type, width, height, bytes),
      UPDATE (id, content_type, width, height, bytes)
  ON company_logos TO stockshift_app;
