CREATE TABLE campbell_templates (
 tenant_id uuid NOT NULL REFERENCES tenants(id),
 name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
 config jsonb NOT NULL,
 PRIMARY KEY (tenant_id,name)
);
ALTER TABLE campbell_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE campbell_templates FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON campbell_templates TO marivect_app
 USING (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON campbell_templates TO marivect_app;
