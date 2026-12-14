ALTER TABLE sensors ADD COLUMN formula jsonb, ADD COLUMN calculation_order integer;
CREATE INDEX sensor_calculation_order ON sensors(tenant_id,device_id,calculation_order) WHERE formula IS NOT NULL;

-- Only fixed operators are interpreted. No user expression is executed as SQL.
CREATE FUNCTION calculate_channels(t uuid,d uuid,e uuid,only_sensor uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE
 r record;
 samples jsonb;
 stamp timestamptz;
 a double precision;
 b double precision;
 v double precision;
BEGIN
 IF e IS NULL OR NOT EXISTS(SELECT 1 FROM sensors WHERE tenant_id=t AND device_id=d AND formula IS NOT NULL) THEN RETURN; END IF;
 SELECT jsonb_object_agg(s.key,channel_value(m.value_number,s.digital)),max(m.observed_at)
 INTO samples,stamp FROM measurements m JOIN sensors s
 ON (s.tenant_id,s.device_id,s.id)=(m.tenant_id,m.device_id,m.sensor_id)
 WHERE m.tenant_id=t AND m.device_id=d AND m.event_id=e AND m.quality<>'invalid';
 IF samples IS NULL THEN RETURN; END IF;
 FOR r IN SELECT id,key,formula FROM sensors WHERE tenant_id=t AND device_id=d AND formula IS NOT NULL
   AND (only_sensor IS NULL OR id=only_sensor) ORDER BY calculation_order
 LOOP
   a:=(samples->>(r.formula->>'left'))::float8;
   b:=coalesce((samples->>(r.formula->>'right'))::float8,(r.formula->>'constant')::float8);
   IF a IS NULL OR b IS NULL THEN CONTINUE; END IF;
   BEGIN
     v:=CASE r.formula->>'op'
       WHEN '+' THEN a+b WHEN '-' THEN a-b WHEN '*' THEN a*b WHEN '/' THEN a/nullif(b,0)
       WHEN '<' THEN (a<b)::int WHEN '>' THEN (a>b)::int
       WHEN '<=' THEN (a<=b)::int WHEN '>=' THEN (a>=b)::int
       WHEN 'and' THEN (a>0.5 AND b>0.5)::int WHEN 'or' THEN (a>0.5 OR b>0.5)::int
     END;
   EXCEPTION WHEN numeric_value_out_of_range THEN CONTINUE;
   END;
   IF v IS NULL OR NOT (abs(v)<'Infinity'::float8) THEN CONTINUE; END IF;
   samples:=samples || jsonb_build_object(r.key,v);
   INSERT INTO measurements(tenant_id,device_id,sensor_id,event_id,observed_at,value_number)
   VALUES(t,d,r.id,e,stamp,v) ON CONFLICT(tenant_id,event_id,sensor_id) DO NOTHING;
   IF FOUND THEN
     INSERT INTO device_latest_values(tenant_id,device_id,sensor_id,observed_at,value_number)
     VALUES(t,d,r.id,stamp,v) ON CONFLICT(tenant_id,sensor_id) DO UPDATE
     SET observed_at=excluded.observed_at,value_number=excluded.value_number,received_at=now()
     WHERE excluded.observed_at>device_latest_values.observed_at;
   END IF;
 END LOOP;
END $$;
REVOKE ALL ON FUNCTION calculate_channels(uuid,uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION calculate_channels(uuid,uuid,uuid,uuid) TO marivect_app;
