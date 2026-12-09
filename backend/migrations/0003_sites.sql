-- Tenant-scoped site registry and optional device metadata.
CREATE TABLE sites (
    id uuid NOT NULL,
    tenant_id uuid NOT NULL REFERENCES tenants(id),
    name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
    description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 2000),
    latitude double precision CHECK (latitude BETWEEN -90 AND 90),
    longitude double precision CHECK (longitude BETWEEN -180 AND 180),
    PRIMARY KEY (tenant_id, id),
    CHECK ((latitude IS NULL) = (longitude IS NULL))
);
ALTER TABLE sites ENABLE ROW LEVEL SECURITY;
ALTER TABLE sites FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sites
    USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON sites TO marivect_app;

ALTER TABLE devices
    ADD COLUMN site_id uuid,
    ADD COLUMN manufacturer text CHECK (char_length(manufacturer) <= 120),
    ADD COLUMN model text CHECK (char_length(model) <= 120),
    ADD COLUMN serial_number text CHECK (char_length(serial_number) <= 120),
    ADD CONSTRAINT devices_site_fk FOREIGN KEY (tenant_id, site_id) REFERENCES sites (tenant_id, id);
CREATE INDEX devices_site_idx ON devices (tenant_id, site_id);
GRANT UPDATE (site_id, manufacturer, model, serial_number, name) ON devices TO marivect_app;
