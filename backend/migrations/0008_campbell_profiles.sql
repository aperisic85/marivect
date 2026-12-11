-- Configuration only: network execution is not enabled by this migration.
CREATE TABLE campbell_profiles (
    tenant_id uuid NOT NULL,
    device_id uuid NOT NULL,
    endpoint text NOT NULL CHECK (char_length(endpoint) BETWEEN 1 AND 21),
    clock_offset_minutes integer NOT NULL CHECK (clock_offset_minutes BETWEEN -840 AND 840),
    credential_ref text CHECK (char_length(credential_ref) BETWEEN 1 AND 64),
    PRIMARY KEY (tenant_id,device_id),
    FOREIGN KEY (tenant_id,device_id) REFERENCES devices(tenant_id,id)
);
CREATE TABLE campbell_tables (
    tenant_id uuid NOT NULL,
    device_id uuid NOT NULL,
    table_name text NOT NULL CHECK (table_name ~ '^[A-Za-z0-9_]{1,64}$'),
    interval_seconds integer NOT NULL CHECK (interval_seconds BETWEEN 10 AND 604800),
    initial_records integer NOT NULL CHECK (initial_records BETWEEN 1 AND 1000),
    selected boolean NOT NULL DEFAULT true,
    PRIMARY KEY (tenant_id,device_id,table_name),
    FOREIGN KEY (tenant_id,device_id) REFERENCES campbell_profiles(tenant_id,device_id) ON DELETE CASCADE
);
ALTER TABLE campbell_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE campbell_profiles FORCE ROW LEVEL SECURITY;
ALTER TABLE campbell_tables ENABLE ROW LEVEL SECURITY;
ALTER TABLE campbell_tables FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON campbell_profiles TO marivect_app
    USING (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid)
    WITH CHECK (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid);
CREATE POLICY tenant_isolation ON campbell_tables TO marivect_app
    USING (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid)
    WITH CHECK (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON campbell_profiles,campbell_tables TO marivect_app;
