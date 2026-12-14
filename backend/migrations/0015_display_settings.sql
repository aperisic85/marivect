CREATE TABLE display_settings (
    tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
    config jsonb NOT NULL
);
ALTER TABLE display_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE display_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON display_settings TO marivect_app
 USING (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid);
GRANT SELECT, INSERT, UPDATE ON display_settings TO marivect_app;
