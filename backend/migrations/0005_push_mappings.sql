-- One mapped push configuration per device; existing normalized push remains supported.
CREATE TABLE push_mappings (
    tenant_id uuid NOT NULL,
    device_id uuid NOT NULL,
    external_key text NOT NULL CHECK (char_length(external_key) BETWEEN 1 AND 120),
    sensor_id uuid NOT NULL,
    PRIMARY KEY (tenant_id, device_id, external_key),
    UNIQUE (tenant_id, device_id, sensor_id),
    FOREIGN KEY (tenant_id, device_id, sensor_id) REFERENCES sensors(tenant_id, device_id, id)
);
ALTER TABLE push_mappings ENABLE ROW LEVEL SECURITY;
ALTER TABLE push_mappings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON push_mappings
    USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, DELETE ON push_mappings TO marivect_app;

CREATE INDEX ingestion_events_device_received
    ON ingestion_events (tenant_id, device_id, received_at DESC);
