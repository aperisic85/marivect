CREATE TABLE fleet_settings (
 tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
 config jsonb NOT NULL
);
ALTER TABLE fleet_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE fleet_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON fleet_settings TO marivect_app
 USING(tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid);
GRANT SELECT, INSERT, UPDATE ON fleet_settings TO marivect_app;
