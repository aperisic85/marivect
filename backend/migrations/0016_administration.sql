-- Only the local migrator can designate a platform administrator.
CREATE TABLE platform_admins (user_id uuid PRIMARY KEY REFERENCES users(id));
REVOKE ALL ON platform_admins FROM PUBLIC, marivect_app;
GRANT SELECT ON platform_admins TO marivect_auth;
GRANT INSERT ON tenants, users, memberships TO marivect_auth;
CREATE POLICY provision_members ON memberships FOR INSERT TO marivect_auth
 WITH CHECK (role IN ('tenant_admin','operator','viewer'));

CREATE FUNCTION platform_access(candidate text) RETURNS boolean
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS(SELECT 1 FROM public.auth_session(candidate) s
 JOIN public.platform_admins p USING(user_id))
$$;

CREATE FUNCTION platform_directory(candidate text)
 RETURNS TABLE(id uuid,name text,admins text[],members bigint)
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT t.id,t.name,COALESCE(array_agg(u.email ORDER BY u.email)
 FILTER (WHERE m.role='tenant_admin'),ARRAY[]::text[]),count(m.user_id)
 FROM public.tenants t LEFT JOIN public.memberships m ON m.tenant_id=t.id
 LEFT JOIN public.users u ON u.id=m.user_id
 WHERE public.platform_access(candidate)
 GROUP BY t.id,t.name ORDER BY t.name,t.id
$$;

CREATE FUNCTION member_directory(candidate text, tid uuid)
 RETURNS TABLE(email text,role text)
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT u.email,m.role FROM public.memberships m JOIN public.users u ON u.id=m.user_id
 WHERE m.tenant_id=tid AND EXISTS(SELECT 1 FROM public.auth_memberships(candidate) a
 WHERE a.tenant_id=tid AND a.role='tenant_admin') ORDER BY u.email
$$;

-- Caller commits only on 'ok'. NULL digest explicitly attaches an existing
-- tenant administrator account, never changing its password.
CREATE FUNCTION provision_member(candidate text, tid uuid, org text, address text, digest text, wanted text)
 RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE uid uuid;
BEGIN
 PERFORM pg_advisory_xact_lock(82405719);
 IF wanted='tenant_admin' THEN
   IF NOT public.platform_access(candidate) THEN RETURN 'admin_required'; END IF;
 ELSIF wanted IN ('operator','viewer') THEN
   IF org IS NOT NULL OR digest IS NULL OR NOT EXISTS(
      SELECT 1 FROM public.auth_memberships(candidate) a WHERE a.tenant_id=tid AND a.role='tenant_admin'
   ) THEN RETURN 'admin_required'; END IF;
 ELSE RETURN 'admin_required';
 END IF;
 IF org IS NOT NULL THEN
   IF EXISTS(SELECT 1 FROM public.tenants WHERE lower(name)=lower(org)) THEN RETURN 'organization_exists'; END IF;
 ELSIF NOT EXISTS(SELECT 1 FROM public.tenants WHERE id=tid) THEN RETURN 'organization_missing';
 END IF;
 IF digest IS NULL THEN
   SELECT u.id INTO uid FROM public.users u WHERE u.email=address AND u.active
    AND (EXISTS (SELECT 1 FROM public.memberships m WHERE m.user_id=u.id AND m.role='tenant_admin')
         OR EXISTS (SELECT 1 FROM public.platform_admins p WHERE p.user_id=u.id));
   IF uid IS NULL THEN RETURN 'admin_missing'; END IF;
   IF EXISTS(SELECT 1 FROM public.memberships WHERE tenant_id=tid AND user_id=uid)
     THEN RETURN 'already_member'; END IF;
 ELSE
   INSERT INTO public.users(id,email,password_hash) VALUES(gen_random_uuid(),address,digest)
     ON CONFLICT(email) DO NOTHING RETURNING id INTO uid;
   IF uid IS NULL THEN RETURN 'email_unavailable'; END IF;
 END IF;
 IF org IS NOT NULL THEN INSERT INTO public.tenants(id,name) VALUES(tid,org); END IF;
 INSERT INTO public.memberships(tenant_id,user_id,role) VALUES(tid,uid,wanted);
 RETURN 'ok';
END;
$$;

ALTER FUNCTION platform_access(text) OWNER TO marivect_auth;
ALTER FUNCTION platform_directory(text) OWNER TO marivect_auth;
ALTER FUNCTION member_directory(text,uuid) OWNER TO marivect_auth;
ALTER FUNCTION provision_member(text,uuid,text,text,text,text) OWNER TO marivect_auth;
REVOKE ALL ON FUNCTION platform_access(text),platform_directory(text),member_directory(text,uuid),
 provision_member(text,uuid,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform_access(text),platform_directory(text),member_directory(text,uuid),
 provision_member(text,uuid,text,text,text,text) TO marivect_app;
