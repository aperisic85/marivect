CREATE TABLE scada_diagrams (
 tenant_id uuid NOT NULL,
 device_id uuid NOT NULL,
 nodes jsonb NOT NULL CHECK (jsonb_typeof(nodes)='array' AND jsonb_array_length(nodes)<=40),
 PRIMARY KEY (tenant_id,device_id),
 FOREIGN KEY (tenant_id,device_id) REFERENCES devices(tenant_id,id) ON DELETE CASCADE
);
ALTER TABLE scada_diagrams ENABLE ROW LEVEL SECURITY;
ALTER TABLE scada_diagrams FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON scada_diagrams TO marivect_app
 USING (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid);
GRANT SELECT, INSERT, UPDATE ON scada_diagrams TO marivect_app;
