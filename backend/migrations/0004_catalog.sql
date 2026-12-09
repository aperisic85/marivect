-- Built-in catalog is global, read-only; custom definitions are tenant scoped.
CREATE TABLE measurement_parameters (
    code text PRIMARY KEY,
    label text NOT NULL,
    unit text NOT NULL
);
INSERT INTO measurement_parameters(code,label,unit) VALUES
 ('battery_voltage','Napon baterije','V'),
 ('solar_voltage','Napon solarnog panela','V'),
 ('load_current','Struja potrošnje','A'),
 ('charge_current','Struja punjenja','A'),
 ('air_temperature','Temperatura zraka','degC'),
 ('sea_temperature','Temperatura mora','degC'),
 ('humidity','Relativna vlažnost','%'),
 ('air_pressure','Atmosferski tlak','hPa'),
 ('wind_speed','Brzina vjetra','m/s'),
 ('wind_direction','Smjer vjetra','deg'),
 ('wave_height','Visina vala','m'),
 ('wave_period','Period vala','s'),
 ('water_level','Razina vode','m'),
 ('rainfall','Oborine','mm'),
 ('power','Snaga','W');
GRANT SELECT ON measurement_parameters TO marivect_app;

CREATE TABLE tenant_measurement_parameters (
    tenant_id uuid NOT NULL REFERENCES tenants(id),
    code text NOT NULL CHECK (code ~ '^[A-Za-z0-9_]{1,64}$'),
    label text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 120),
    unit text NOT NULL CHECK (char_length(unit) <= 32),
    PRIMARY KEY (tenant_id, code)
);
ALTER TABLE tenant_measurement_parameters ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_measurement_parameters FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tenant_measurement_parameters
    USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT ON tenant_measurement_parameters TO marivect_app;
ALTER TABLE sensors ADD COLUMN label text CHECK (char_length(btrim(label)) BETWEEN 1 AND 120);
GRANT UPDATE (label) ON sensors TO marivect_app;
