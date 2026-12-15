-- Keep digital events and their unique index intact. Derived events have
-- their own source, so the digital trigger cannot clear an analog event.
ALTER TABLE alarm_events ALTER COLUMN sensor_id DROP NOT NULL,
 ADD COLUMN analog_id uuid, ADD COLUMN condition text NOT NULL DEFAULT 'digital',
 ADD COLUMN trip_value double precision, ADD COLUMN ack_note text,
 ADD FOREIGN KEY (tenant_id,device_id,analog_id) REFERENCES sensors(tenant_id,device_id,id),
 ADD CHECK ((condition='digital' AND sensor_id IS NOT NULL AND analog_id IS NULL)
 OR (condition='offline' AND sensor_id IS NULL AND analog_id IS NULL)
 OR (condition IN ('LO-LO','LO','HI','HI-HI') AND analog_id IS NOT NULL AND sensor_id IS NULL));
CREATE UNIQUE INDEX one_analog_alarm ON alarm_events(tenant_id,analog_id)
 WHERE analog_id IS NOT NULL AND cleared_at IS NULL;
CREATE UNIQUE INDEX one_link_alarm ON alarm_events(tenant_id,device_id)
 WHERE condition='offline' AND cleared_at IS NULL;

CREATE TABLE analog_rules (
 tenant_id uuid NOT NULL, device_id uuid NOT NULL, sensor_id uuid NOT NULL,
 limits jsonb NOT NULL, candidate text, since timestamptz,
 PRIMARY KEY(tenant_id,sensor_id),
 FOREIGN KEY (tenant_id,device_id,sensor_id) REFERENCES sensors(tenant_id,device_id,id)
);
CREATE TABLE alarm_options (
 tenant_id uuid NOT NULL, device_id uuid NOT NULL, timeout_s integer NOT NULL DEFAULT 0,
 muted_until timestamptz, last_seen timestamptz, enabled_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant_id,device_id), FOREIGN KEY(tenant_id,device_id) REFERENCES devices(tenant_id,id)
);
ALTER TABLE analog_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE analog_rules FORCE ROW LEVEL SECURITY;
ALTER TABLE alarm_options ENABLE ROW LEVEL SECURITY;
ALTER TABLE alarm_options FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_rules ON analog_rules TO marivect_app
 USING(tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid);
CREATE POLICY tenant_options ON alarm_options TO marivect_app
 USING(tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid);
GRANT SELECT,INSERT,UPDATE,DELETE ON analog_rules TO marivect_app;
GRANT SELECT,INSERT,UPDATE ON alarm_options TO marivect_app;

CREATE FUNCTION check_analog() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE
 r analog_rules%ROWTYPE;
 old_level text;
 next_level text;
 lo float8; ll float8; hi float8; hh float8; h float8; v float8;
 delay_s integer;
BEGIN
 SELECT * INTO r FROM analog_rules WHERE tenant_id=NEW.tenant_id AND sensor_id=NEW.sensor_id FOR UPDATE;
 IF NOT FOUND THEN RETURN NEW; END IF;
 v:=NEW.value_number;
 lo:=(r.limits->>'lo')::float8; ll:=(r.limits->>'ll')::float8;
 hi:=(r.limits->>'hi')::float8; hh:=(r.limits->>'hh')::float8;
 h:=(r.limits->>'hysteresis')::float8;
 delay_s:=(r.limits->>'delay')::integer;
 SELECT condition INTO old_level FROM alarm_events WHERE tenant_id=r.tenant_id AND analog_id=r.sensor_id AND cleared_at IS NULL;
 next_level:=CASE
   WHEN v<=ll THEN 'LO-LO' WHEN v>=hh THEN 'HI-HI'
   WHEN old_level='LO-LO' AND v<ll+h THEN 'LO-LO'
   WHEN old_level='HI-HI' AND v>hh-h THEN 'HI-HI'
   WHEN v<=lo OR (old_level='LO' AND v<lo+h) THEN 'LO'
   WHEN v>=hi OR (old_level='HI' AND v>hi-h) THEN 'HI'
 END;
 IF next_level IS NOT DISTINCT FROM old_level THEN
   IF r.candidate IS NOT NULL THEN
     UPDATE analog_rules SET candidate=NULL,since=NULL WHERE tenant_id=r.tenant_id AND sensor_id=r.sensor_id;
   END IF;
   RETURN NEW;
 END IF;
 IF next_level IS NOT NULL AND delay_s>0 AND
    (old_level IS NULL OR (next_level IN ('LO-LO','HI-HI') AND old_level IN ('LO','HI'))) THEN
   IF r.candidate IS DISTINCT FROM next_level THEN
     UPDATE analog_rules SET candidate=next_level,since=NEW.observed_at WHERE tenant_id=r.tenant_id AND sensor_id=r.sensor_id;
     RETURN NEW;
   ELSIF NEW.observed_at < r.since+make_interval(secs=>delay_s) THEN RETURN NEW;
   END IF;
 END IF;
 UPDATE analog_rules SET candidate=NULL,since=NULL WHERE tenant_id=r.tenant_id AND sensor_id=r.sensor_id;
 UPDATE alarm_events SET cleared_at=NEW.observed_at,end_reason=CASE WHEN next_level IS NULL THEN 'normal' ELSE 'level' END
 WHERE tenant_id=r.tenant_id AND analog_id=r.sensor_id AND cleared_at IS NULL;
 IF next_level IS NOT NULL THEN
   INSERT INTO alarm_events(tenant_id,device_id,analog_id,priority,condition,trip_value,started_at)
   VALUES(r.tenant_id,r.device_id,r.sensor_id,CASE WHEN next_level IN ('HI-HI','LO-LO') THEN 3 ELSE 2 END,
          next_level,v,NEW.observed_at);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER analog_sample AFTER INSERT OR UPDATE ON device_latest_values
 FOR EACH ROW EXECUTE FUNCTION check_analog();

CREATE FUNCTION disable_analog() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 DELETE FROM analog_rules WHERE tenant_id=NEW.tenant_id AND sensor_id=NEW.id;
 UPDATE alarm_events SET cleared_at=now(),end_reason='disabled'
 WHERE tenant_id=NEW.tenant_id AND analog_id=NEW.id AND cleared_at IS NULL;
 RETURN NEW;
END $$;
CREATE TRIGGER analog_to_digital AFTER UPDATE OF digital ON sensors
 FOR EACH ROW WHEN (NEW.digital AND NOT OLD.digital) EXECUTE FUNCTION disable_analog();

CREATE FUNCTION link_received() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE alarm_options SET last_seen=greatest(last_seen,NEW.received_at)
 WHERE tenant_id=NEW.tenant_id AND device_id=NEW.device_id AND timeout_s>0;
 IF FOUND THEN
   UPDATE alarm_events SET cleared_at=greatest(started_at,NEW.received_at),end_reason='normal'
   WHERE tenant_id=NEW.tenant_id AND device_id=NEW.device_id AND condition='offline' AND cleared_at IS NULL;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER alarm_link_sample AFTER INSERT ON ingestion_events FOR EACH ROW
 WHEN (NEW.status='processed') EXECUTE FUNCTION link_received();

GRANT SELECT ON alarm_options TO marivect_auth;
CREATE POLICY link_discovery ON alarm_options FOR SELECT TO marivect_auth USING(timeout_s>0);
CREATE FUNCTION link_tenants() RETURNS SETOF uuid LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT DISTINCT tenant_id FROM alarm_options WHERE timeout_s>0
$$;
ALTER FUNCTION link_tenants() OWNER TO marivect_auth;
REVOKE ALL ON FUNCTION link_tenants() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION link_tenants() TO marivect_app;
