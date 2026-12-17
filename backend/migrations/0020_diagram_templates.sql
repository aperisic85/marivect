CREATE TABLE diagram_templates (
 tenant_id uuid NOT NULL REFERENCES tenants(id),
 id uuid NOT NULL DEFAULT gen_random_uuid(),
 name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
 nodes jsonb NOT NULL,
 PRIMARY KEY (tenant_id,id), UNIQUE(tenant_id,name)
);
ALTER TABLE diagram_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE diagram_templates FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON diagram_templates TO marivect_app
 USING(tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid);
GRANT SELECT, INSERT, DELETE ON diagram_templates TO marivect_app;
