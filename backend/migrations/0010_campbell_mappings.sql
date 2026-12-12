CREATE TABLE campbell_mappings (
    tenant_id uuid NOT NULL,
    device_id uuid NOT NULL,
    table_name text NOT NULL,
    field_name text NOT NULL CHECK (char_length(field_name) BETWEEN 1 AND 120),
    sensor_id uuid NOT NULL,
    PRIMARY KEY (tenant_id,device_id,table_name,field_name),
    UNIQUE (tenant_id,device_id,sensor_id),
    FOREIGN KEY (tenant_id,device_id,table_name) REFERENCES campbell_tables(tenant_id,device_id,table_name) ON DELETE CASCADE,
    FOREIGN KEY (tenant_id,device_id,sensor_id) REFERENCES sensors(tenant_id,device_id,id)
);
ALTER TABLE campbell_mappings ENABLE ROW LEVEL SECURITY;
ALTER TABLE campbell_mappings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON campbell_mappings TO marivect_app
    USING (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid)
    WITH CHECK (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid);
GRANT SELECT, INSERT, DELETE ON campbell_mappings TO marivect_app;
