ALTER TABLE campbell_profiles DROP COLUMN credential_ref,
 ADD COLUMN secret bytea,
 ADD COLUMN timeout_seconds integer NOT NULL DEFAULT 30 CHECK(timeout_seconds BETWEEN 1 AND 30),
 ADD COLUMN pull_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE campbell_tables ADD COLUMN pull_cursor bigint,
 ADD COLUMN due_at timestamptz NOT NULL DEFAULT now(),
 ADD COLUMN lease uuid, ADD COLUMN pull_status text, ADD COLUMN last_pull timestamptz;

CREATE FUNCTION claim_campbell() RETURNS TABLE(tid uuid,did uuid,tname text,token uuid)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 WITH job AS (
 SELECT t.tenant_id,t.device_id,t.table_name FROM public.campbell_tables t
 JOIN public.campbell_profiles p USING(tenant_id,device_id)
 WHERE p.pull_enabled AND t.selected AND t.due_at<=now()
 AND EXISTS(SELECT FROM public.campbell_mappings m WHERE (m.tenant_id,m.device_id,m.table_name)=(t.tenant_id,t.device_id,t.table_name))
 ORDER BY t.due_at LIMIT 1 FOR UPDATE OF t SKIP LOCKED
 )
 UPDATE public.campbell_tables t SET lease=gen_random_uuid(),due_at=now()+interval '2 minutes'
 FROM job j WHERE (t.tenant_id,t.device_id,t.table_name)=(j.tenant_id,j.device_id,j.table_name)
 RETURNING t.tenant_id,t.device_id,t.table_name,t.lease
$$;
REVOKE ALL ON FUNCTION claim_campbell() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION claim_campbell() TO marivect_app;
