CREATE TABLE gps_fences (
 tenant_id uuid NOT NULL, device_id uuid NOT NULL,
 north uuid NOT NULL, east uuid NOT NULL CHECK (north<>east),
 anchor_lat float8 NOT NULL CHECK(anchor_lat BETWEEN -90 AND 90),
 anchor_lon float8 NOT NULL CHECK(anchor_lon BETWEEN -180 AND 180),
 radius integer NOT NULL CHECK(radius BETWEEN 1 AND 100000),
 lat float8, lon float8, metres float8, stamp timestamptz,
 PRIMARY KEY(tenant_id,device_id),
 FOREIGN KEY(tenant_id,device_id,north) REFERENCES sensors(tenant_id,device_id,id),
 FOREIGN KEY(tenant_id,device_id,east) REFERENCES sensors(tenant_id,device_id,id)
);
ALTER TABLE gps_fences ENABLE ROW LEVEL SECURITY;
ALTER TABLE gps_fences FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON gps_fences TO marivect_app
 USING(tenant_id=nullif(current_setting('app.tenant_id',true),'')::uuid);
GRANT SELECT,INSERT,UPDATE,DELETE ON gps_fences TO marivect_app;

DO $$
DECLARE ck text;
BEGIN
 SELECT conname INTO STRICT ck FROM pg_constraint WHERE conrelid='alarm_events'::regclass
 AND contype='c' AND pg_get_constraintdef(oid) LIKE '%offline%';
 EXECUTE format('ALTER TABLE alarm_events DROP CONSTRAINT %I',ck);
END $$;
ALTER TABLE alarm_events ADD CONSTRAINT alarm_source CHECK (
 (condition='digital' AND sensor_id IS NOT NULL AND analog_id IS NULL)
 OR (condition IN ('offline','geofence') AND sensor_id IS NULL AND analog_id IS NULL)
 OR (condition IN ('LO-LO','LO','HI','HI-HI') AND analog_id IS NOT NULL AND sensor_id IS NULL));
CREATE UNIQUE INDEX one_fence_alarm ON alarm_events(tenant_id,device_id)
 WHERE condition='geofence' AND cleared_at IS NULL;

CREATE FUNCTION gps_evaluate(t uuid,d uuid) RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE
 g gps_fences%ROWTYPE;
 x float8; y float8; dist float8; ts timestamptz;
BEGIN
 SELECT * INTO g FROM gps_fences WHERE tenant_id=t AND device_id=d FOR UPDATE;
 IF NOT FOUND THEN RETURN; END IF;
 SELECT a.value_number,b.value_number,a.observed_at INTO x,y,ts
 FROM device_latest_values a JOIN device_latest_values b USING(tenant_id,device_id,observed_at)
 WHERE a.tenant_id=t AND a.device_id=d AND a.sensor_id=g.north AND b.sensor_id=g.east;
 IF NOT FOUND OR ts<=g.stamp OR ts>now()+interval '1 minute'
   OR x NOT BETWEEN -90 AND 90 OR y NOT BETWEEN -180 AND 180 OR (x=0 AND y=0) THEN RETURN; END IF;
 dist:=12742000*asin(sqrt(least(1.0,
    sin(radians(x-g.anchor_lat)/2)^2+cos(radians(x))*cos(radians(g.anchor_lat))*sin(radians(y-g.anchor_lon)/2)^2)));
 UPDATE gps_fences SET lat=x,lon=y,metres=dist,stamp=ts WHERE tenant_id=t AND device_id=d;
 IF dist>g.radius THEN
   INSERT INTO alarm_events(tenant_id,device_id,condition,priority,started_at,trip_value)
   VALUES(t,d,'geofence',3,ts,round(dist::numeric,1)) ON CONFLICT DO NOTHING;
 ELSE
   UPDATE alarm_events SET cleared_at=greatest(ts,started_at),end_reason='normal'
   WHERE tenant_id=t AND device_id=d AND condition='geofence' AND cleared_at IS NULL;
 END IF;
END $$;
CREATE FUNCTION gps_sample() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF EXISTS(SELECT FROM gps_fences WHERE tenant_id=NEW.tenant_id AND device_id=NEW.device_id
    AND NEW.sensor_id IN (north,east)) THEN
    PERFORM gps_evaluate(NEW.tenant_id,NEW.device_id);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER gps_sample AFTER INSERT OR UPDATE ON device_latest_values FOR EACH ROW EXECUTE FUNCTION gps_sample();
CREATE FUNCTION protect_gps_type() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT FROM gps_fences WHERE tenant_id=NEW.tenant_id AND device_id=NEW.device_id AND NEW.id IN (north,east))
 THEN RAISE EXCEPTION 'GPS channels must remain analog'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER gps_type BEFORE UPDATE OF digital ON sensors FOR EACH ROW WHEN (NEW.digital AND NOT OLD.digital) EXECUTE FUNCTION protect_gps_type();
