-- Durable development-only pull simulator schedules. No outbound network access.
CREATE TABLE poll_schedules (
    tenant_id uuid NOT NULL,
    device_id uuid NOT NULL,
    sensor_id uuid NOT NULL,
    interval_seconds integer NOT NULL CHECK (interval_seconds BETWEEN 10 AND 604800),
    enabled boolean NOT NULL DEFAULT false,
    next_due_at timestamptz NOT NULL DEFAULT now(),
    last_run_at timestamptz,
    run_count bigint NOT NULL DEFAULT 0,
    PRIMARY KEY (tenant_id,device_id),
    FOREIGN KEY (tenant_id,device_id,sensor_id) REFERENCES sensors(tenant_id,device_id,id)
);
ALTER TABLE poll_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE poll_schedules FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON poll_schedules TO marivect_app
    USING (tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid)
    WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid);
GRANT SELECT, INSERT, UPDATE ON poll_schedules TO marivect_app;
-- A narrow cross-tenant discovery function exposes only due schedule identities.
CREATE POLICY scheduler_discovery ON poll_schedules FOR SELECT TO marivect_auth
    USING (enabled AND next_due_at <= now());
GRANT SELECT ON poll_schedules TO marivect_auth;
CREATE INDEX poll_due_idx ON poll_schedules(next_due_at) WHERE enabled;
CREATE FUNCTION due_poll_schedules() RETURNS TABLE(tenant_id uuid,device_id uuid)
    LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
    SELECT p.tenant_id,p.device_id FROM public.poll_schedules p
    WHERE p.enabled AND p.next_due_at <= now()
    ORDER BY p.next_due_at,p.tenant_id,p.device_id LIMIT 32
$$;
ALTER FUNCTION due_poll_schedules() OWNER TO marivect_auth;
REVOKE ALL ON FUNCTION due_poll_schedules() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION due_poll_schedules() TO marivect_app;
