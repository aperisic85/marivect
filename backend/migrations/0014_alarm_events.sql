ALTER TABLE sensors ADD COLUMN alarm_priority smallint NOT NULL DEFAULT 2 CHECK (alarm_priority BETWEEN 0 AND 3);
GRANT UPDATE (alarm_priority) ON sensors TO marivect_app;

CREATE TABLE alarm_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL,
 device_id uuid NOT NULL,
 sensor_id uuid NOT NULL,
 priority smallint NOT NULL CHECK(priority BETWEEN 1 AND 3),
 started_at timestamptz NOT NULL,
 cleared_at timestamptz,
 end_reason text,
 acknowledged_at timestamptz,
 acknowledged_by text,
 FOREIGN KEY(tenant_id,device_id,sensor_id) REFERENCES sensors(tenant_id,device_id,id)
);
CREATE UNIQUE INDEX alarm_one_active ON alarm_events(tenant_id,sensor_id) WHERE cleared_at IS NULL;
CREATE INDEX alarm_recent ON alarm_events(tenant_id,started_at DESC);
CREATE INDEX alarm_unconfirmed ON alarm_events(tenant_id) WHERE acknowledged_at IS NULL;

INSERT INTO alarm_events(tenant_id,device_id,sensor_id,priority,started_at)
SELECT l.tenant_id,l.device_id,l.sensor_id,s.alarm_priority,l.observed_at
FROM device_latest_values l JOIN sensors s ON (s.tenant_id,s.device_id,s.id)=(l.tenant_id,l.device_id,l.sensor_id)
WHERE s.digital AND l.value_number>0.5;

ALTER TABLE alarm_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE alarm_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON alarm_events TO marivect_app
 USING (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid);
GRANT SELECT, INSERT, UPDATE ON alarm_events TO marivect_app;

CREATE FUNCTION sync_alarm_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
 sid uuid;
 level_no smallint;
 sample_time timestamptz;
 sample_value double precision;
BEGIN
 IF TG_TABLE_NAME='sensors' THEN
   sid:=NEW.id;
   level_no:=CASE WHEN NEW.digital THEN NEW.alarm_priority ELSE 0 END;
   SELECT observed_at,value_number INTO sample_time,sample_value FROM device_latest_values
     WHERE tenant_id=NEW.tenant_id AND sensor_id=sid FOR UPDATE;
 ELSE
   sid:=NEW.sensor_id;
   sample_time:=NEW.observed_at;
   sample_value:=NEW.value_number;
   SELECT CASE WHEN digital THEN alarm_priority ELSE 0 END INTO level_no
     FROM sensors WHERE tenant_id=NEW.tenant_id AND id=sid;
 END IF;
 IF sample_time IS NULL THEN RETURN NEW; END IF;
 IF level_no>0 AND sample_value>0.5 THEN
   INSERT INTO alarm_events(tenant_id,device_id,sensor_id,priority,started_at)
    VALUES(NEW.tenant_id,NEW.device_id,sid,level_no,sample_time)
    ON CONFLICT (tenant_id,sensor_id) WHERE cleared_at IS NULL
    DO UPDATE SET priority=excluded.priority WHERE alarm_events.priority<>excluded.priority;
 ELSE
   UPDATE alarm_events SET cleared_at=CASE WHEN level_no=0 THEN now() ELSE sample_time END,
     end_reason=CASE WHEN level_no=0 THEN 'disabled' ELSE 'normal' END
   WHERE tenant_id=NEW.tenant_id AND sensor_id=sid AND cleared_at IS NULL;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER alarm_sample AFTER INSERT OR UPDATE ON device_latest_values
 FOR EACH ROW EXECUTE FUNCTION sync_alarm_event();
CREATE TRIGGER alarm_config AFTER UPDATE OF digital,alarm_priority ON sensors
 FOR EACH ROW WHEN (OLD.digital IS DISTINCT FROM NEW.digital OR OLD.alarm_priority IS DISTINCT FROM NEW.alarm_priority)
 EXECUTE FUNCTION sync_alarm_event();
