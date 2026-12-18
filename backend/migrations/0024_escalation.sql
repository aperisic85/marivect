-- Start the acknowledgement timer on ingestion, including for historical samples.
ALTER TABLE alarm_events ADD COLUMN detected_at timestamptz NOT NULL DEFAULT now();
CREATE TABLE alarm_escalation (
 tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
 minutes integer[] NOT NULL CHECK (array_length(minutes,1)=3 AND 0<=ALL(minutes) AND 1440>=ALL(minutes))
);
ALTER TABLE alarm_escalation ENABLE ROW LEVEL SECURITY;
ALTER TABLE alarm_escalation FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON alarm_escalation TO marivect_app
 USING(tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid);
GRANT SELECT, INSERT, UPDATE ON alarm_escalation TO marivect_app;
