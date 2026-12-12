#!/usr/bin/env python3
"""HTTP identity/RBAC tests. Provision isolated test users using Compose bootstrap first."""
import datetime, http.cookiejar, json, os, pathlib, secrets, subprocess, unittest, urllib.request, urllib.error, uuid
ROOT=pathlib.Path(__file__).resolve().parents[1]
CONFIG=dict(line.split('=',1) for line in (ROOT/'.env').read_text().splitlines() if line and not line.startswith('#') and '=' in line) if (ROOT/'.env').exists() else {}
URL=os.environ.get('TEST_API_URL','http://localhost:'+CONFIG.get('HTTP_PORT','8097'))
ORIGIN=os.environ.get('TEST_APP_ORIGIN',URL)
A='00000000-0000-0000-0000-000000000001';B='00000000-0000-0000-0000-000000000002'
def provision(email,password,tenant,role):
    if os.environ.get('TEST_BOOTSTRAP_BINARY'):
        cmd=[os.environ['TEST_BOOTSTRAP_BINARY']]
    else:cmd=['docker','compose','--profile','tools','run','--rm','--no-deps','--pull','never','-T','-e','BOOTSTRAP_EMAIL','-e','BOOTSTRAP_TENANT_ID','-e','BOOTSTRAP_ROLE','bootstrap']
    env=os.environ.copy();env.update(BOOTSTRAP_EMAIL=email,BOOTSTRAP_TENANT_ID=tenant,BOOTSTRAP_ROLE=role)
    subprocess.run(cmd,input=password+'\n',text=True,env=env,cwd=ROOT,check=True,capture_output=True)
class Browser:
    def __init__(self):self.cookies=http.cookiejar.CookieJar();self.opener=urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.cookies))
    def call(self,path,body=None,csrf=None,origin=ORIGIN,method=None):
        headers={'Content-Type':'application/json','Origin':origin}
        if csrf:headers['X-CSRF-Token']=csrf
        r=urllib.request.Request(URL+path,data=None if body is None else json.dumps(body).encode(),headers=headers,method=method)
        try:
            with self.opener.open(r,timeout=15) as response:
                return response.status,(json.load(response) if response.status!=204 else None),response.headers
        except urllib.error.HTTPError as response:
            return response.code,None,response.headers
class AuthSmoke(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if os.environ.get('TEST_ADMIN_EMAIL'):
            cls.admin=os.environ['TEST_ADMIN_EMAIL'];cls.viewer=os.environ['TEST_VIEWER_EMAIL'];cls.password=os.environ['TEST_USER_PASSWORD'];return
        cls.password=secrets.token_hex(20)
        cls.admin='test-admin-'+uuid.uuid4().hex+'@example.invalid'
        cls.viewer='test-viewer-'+uuid.uuid4().hex+'@example.invalid'
        provision(cls.admin,cls.password,A,'tenant_admin');provision(cls.viewer,cls.password,B,'viewer')
    def login(self,address):
        browser=Browser();status,body,headers=browser.call('/api/v1/auth/login',{'email':address,'password':self.password})
        self.assertEqual(status,200);self.assertIn('HttpOnly',headers['Set-Cookie']);self.assertIn('SameSite=Strict',headers['Set-Cookie'])
        return browser,body['csrf_token']
    def test_campbell_profile_access(self):
        b,csrf=self.login(self.admin)
        root=f'/api/v1/tenants/{A}/devices'
        status,d,_=b.call(root,{'name':'Campbell profile test','sensors':[{'key':'voltage','unit':'V'}]},csrf)
        self.assertEqual(status,201)
        path=root+'/'+d['device_id']+'/campbell'
        status,data,_=b.call(path)
        self.assertEqual(status,200)
        self.assertIsNone(data['profile'])
        config={'endpoint':'127.0.0.1:80','clock_offset_minutes':0,'auth':{'mode':'off'},'timeout_seconds':30,'pull_enabled':False,'tables':[]}
        self.assertEqual(b.call(path,config,method='PUT')[0],403)
        self.assertEqual(b.call(path,config,csrf,method='PUT')[0],422)
        config.update(endpoint='sample.example:8010',auth={'mode':'replace','username':'anonymous','password':'test-only'})
        self.assertEqual(b.call(path,config,csrf,method='PUT')[0],204)
        result=b.call(path)[1]
        self.assertTrue(result['profile']['has_credentials'])
        self.assertNotIn('test-only',str(result))
        self.assertNotIn('anonymous',str(result))
        config['auth']={'mode':'saved'}
        self.assertEqual(b.call(path,config,csrf,method='PUT')[0],204)
        config['endpoint']='other.example:80'
        self.assertEqual(b.call(path,config,csrf,method='PUT')[0],409)
        config['auth']={'mode':'off'}
        self.assertEqual(b.call(path,config,csrf,method='PUT')[0],204)
        self.assertFalse(b.call(path)[1]['profile']['has_credentials'])
        v,_=self.login(self.viewer)
        self.assertEqual(v.call(path)[0],403)
        self.assertEqual(b.call(path,csrf=csrf,method='DELETE')[0],204)
    def test_isolation_and_csrf_and_logout(self):
        b,csrf=self.login(self.admin)
        status,me,_=b.call('/api/v1/auth/me');self.assertEqual(status,200)
        self.assertEqual([m['tenant_id'] for m in me['memberships']],[A])
        self.assertEqual(b.call(f'/api/v1/tenants/{A}/devices')[0],200)
        self.assertEqual(b.call(f'/api/v1/tenants/{B}/devices')[0],403)
        self.assertEqual(b.call(f'/api/v1/tenants/{A}/devices/00000000-0000-0000-0000-000000000102/latest')[0],404)
        device={'name':'HTTP test '+uuid.uuid4().hex,'sensors':[{'key':'battery_voltage','unit':'V'}]}
        self.assertEqual(b.call(f'/api/v1/tenants/{A}/devices',device)[0],403)
        self.assertEqual(b.call(f'/api/v1/tenants/{A}/devices',device,csrf,origin='http://untrusted.invalid')[0],403)
        status,created,_=b.call(f'/api/v1/tenants/{A}/devices',device,csrf);self.assertEqual(status,201)
        self.assertGreaterEqual(len(created['source_token']),32)
        # User-created service token must work on the existing push path.
        event={'schema_version':1,'message_id':'http:'+uuid.uuid4().hex,'observed_at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'measurements':[{'key':'battery_voltage','value':12.7,'unit':'V'}]}
        req=urllib.request.Request(URL+'/api/v1/ingest/push',data=json.dumps(event).encode(),headers={'Authorization':'Bearer '+created['source_token'],'Content-Type':'application/json'})
        with urllib.request.urlopen(req,timeout=15) as response:self.assertEqual(response.status,200)
        status,latest,_=b.call(f"/api/v1/tenants/{A}/devices/{created['device_id']}/latest")
        self.assertEqual(status,200);self.assertEqual(latest['measurements'][0]['value'],12.7)
        viewer,vcsrf=self.login(self.viewer)
        self.assertEqual(viewer.call(f'/api/v1/tenants/{A}/devices')[0],403)
        self.assertEqual(viewer.call(f'/api/v1/tenants/{B}/devices')[0],200)
        self.assertEqual(viewer.call(f'/api/v1/tenants/{B}/devices',device,vcsrf)[0],403)
        old_cookie='; '.join(f'{c.name}={c.value}' for c in b.cookies)
        self.assertEqual(b.call('/api/v1/auth/logout',{},csrf)[0],204)
        replay=urllib.request.Request(URL+'/api/v1/auth/me',headers={'Cookie':old_cookie})
        with self.assertRaises(urllib.error.HTTPError) as expired:
            urllib.request.urlopen(replay,timeout=15)
        self.assertEqual(expired.exception.code,401)
        self.assertEqual(b.call('/api/v1/auth/me')[0],401)
    def test_site_registry(self):
        b,csrf=self.login(self.admin)
        root=f'/api/v1/tenants/{A}'
        site={'name':'Site '+uuid.uuid4().hex,'latitude':43.5,'longitude':16.4}
        self.assertEqual(b.call(root+'/sites',site)[0],403)
        self.assertEqual(b.call(root+'/sites',dict(site,latitude=99),csrf)[0],422)
        status,created,_=b.call(root+'/sites',site,csrf)
        self.assertEqual(status,201)
        sid=created['id']
        status,listed,_=b.call(root+'/sites')
        self.assertEqual(status,200)
        self.assertIn(sid,[s['id'] for s in listed['sites']])
        self.assertEqual(b.call(root+'/sites/'+sid,dict(site,name='Updated'),csrf,method='PUT')[0],200)
        status,d,_=b.call(root+'/devices',{'name':'Registry test','sensors':[{'key':'voltage','unit':'V'}]},csrf)
        self.assertEqual(status,201)
        path=root+'/devices/'+d['device_id']
        meta={'name':'CR300','site_id':sid,'manufacturer':'Campbell Scientific'}
        self.assertEqual(b.call(path,meta,csrf,method='PUT')[0],204)
        self.assertEqual(b.call(root+'/sites/'+sid,csrf=csrf,method='DELETE')[0],409)
        viewer,vcsrf=self.login(self.viewer)
        self.assertEqual(viewer.call(root+'/sites')[0],403)
        self.assertEqual(viewer.call(f'/api/v1/tenants/{B}/sites',site,vcsrf)[0],403)
        self.assertEqual(b.call(path,dict(meta,site_id=None),csrf,method='PUT')[0],204)
        self.assertEqual(b.call(root+'/sites/'+sid,csrf=csrf,method='DELETE')[0],204)
    def test_catalog_and_channels(self):
        b,csrf=self.login(self.admin)
        root=f'/api/v1/tenants/{A}'
        status,cat,_=b.call(root+'/catalog')
        self.assertEqual(status,200)
        self.assertIn('battery_voltage',[p['code'] for p in cat['parameters']])
        code='custom_'+uuid.uuid4().hex
        param={'code':code,'label':'Custom channel','unit':'mA'}
        self.assertEqual(b.call(root+'/catalog',param,csrf)[0],201)
        self.assertEqual(b.call(root+'/catalog',param,csrf)[0],409)
        v,vcsrf=self.login(self.viewer)
        status,other,_=v.call(f'/api/v1/tenants/{B}/catalog')
        self.assertEqual(status,200)
        self.assertNotIn(code,[p['code'] for p in other['parameters']])
        self.assertEqual(v.call(f'/api/v1/tenants/{B}/catalog',param,vcsrf)[0],403)
        status,d,_=b.call(root+'/devices',{'name':'Channel test','sensors':[{'key':'voltage','unit':'V'}]},csrf)
        self.assertEqual(status,201)
        path=root+'/devices/'+d['device_id']+'/sensors'
        channel={'key':code,'label':'Current','unit':'mA'}
        self.assertEqual(b.call(path,channel)[0],403)
        status,sensor,_=b.call(path,channel,csrf)
        self.assertEqual(status,201)
        self.assertEqual(b.call(path,channel,csrf)[0],409)
        self.assertEqual(b.call(path+'/'+sensor['id'],{'label':'New label'},csrf,method='PUT')[0],204)
        status,rows,_=b.call(path)
        self.assertEqual(status,200)
        self.assertEqual(next(s for s in rows['sensors'] if s['key']==code)['label'],'New label')
    def test_mapped_push(self):
        b,csrf=self.login(self.admin)
        root=f'/api/v1/tenants/{A}'
        status,d,_=b.call(root+'/devices',{'name':'Mapped test','sensors':[{'key':'voltage','unit':'V'}]},csrf)
        self.assertEqual(status,201)
        path=root+'/devices/'+d['device_id']
        status,sensors,_=b.call(path+'/sensors')
        self.assertEqual(status,200)
        mapping={'mappings':[{'external_key':'BattV_Avg','sensor_id':sensors['sensors'][0]['id']}]}
        self.assertEqual(b.call(path+'/communication',mapping,method='PUT')[0],403)
        self.assertEqual(b.call(path+'/communication',mapping,csrf,method='PUT')[0],204)
        raw={'message_id':'mapped:'+uuid.uuid4().hex,'observed_at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'measurements':[{'field':'BattV_Avg','value':12.6,'unit':'V'}]}
        def push(body):
            req=urllib.request.Request(URL+'/api/v1/ingest/mapped',data=json.dumps(body).encode(),headers={'Authorization':'Bearer '+d['source_token'],'Content-Type':'application/json'})
            with urllib.request.urlopen(req,timeout=15) as response:return json.load(response)
        self.assertEqual(b.call(path+'/communication/interval',{'expected_interval_seconds':60},method='PUT')[0],403)
        self.assertEqual(b.call(path+'/communication/interval',{'expected_interval_seconds':9},csrf,method='PUT')[0],422)
        self.assertEqual(b.call(path+'/communication/interval',{'expected_interval_seconds':600},csrf,method='PUT')[0],204)
        status,comm,_=b.call(path+'/communication')
        self.assertEqual(status,200)
        self.assertEqual(comm['reception_state'],'never_received')
        self.assertFalse(push(raw)['duplicate'])
        self.assertEqual(b.call(path+'/communication',{'mappings':[]},csrf,method='PUT')[0],204)
        self.assertTrue(push(raw)['duplicate'])
        status,latest,_=b.call(path+'/latest')
        self.assertEqual(status,200)
        self.assertEqual(latest['measurements'][0]['value'],12.6)
        status,comm,_=b.call(path+'/communication')
        self.assertEqual(status,200)
        self.assertIsNotNone(comm['last_received_at'])
        self.assertFalse(comm['mapped_push'])
        self.assertEqual(comm['expected_interval_seconds'],600)
        self.assertEqual(comm['reception_state'],'receiving')
        v,vcsrf=self.login(self.viewer)
        self.assertEqual(v.call(path+'/communication')[0],403)
        with self.assertRaises(urllib.error.HTTPError) as err:
            push(dict(raw,message_id='new:'+uuid.uuid4().hex))
        self.assertEqual(err.exception.code,422)
    def test_scheduler_config(self):
        b,csrf=self.login(self.admin)
        root=f'/api/v1/tenants/{A}'
        status,d,_=b.call(root+'/devices',{'name':'Scheduler test','sensors':[{'key':'voltage','unit':'V'}]},csrf)
        self.assertEqual(status,201)
        device=root+'/devices/'+d['device_id']
        status,sensors,_=b.call(device+'/sensors')
        self.assertEqual(status,200)
        path=device+'/poll-simulator'
        config={'sensor_id':sensors['sensors'][0]['id'],'interval_seconds':10,'enabled':False}
        self.assertEqual(b.call(path,config,method='PUT')[0],403)
        self.assertEqual(b.call(path,dict(config,interval_seconds=1),csrf,method='PUT')[0],422)
        self.assertEqual(b.call(path,config,csrf,method='PUT')[0],204)
        status,data,_=b.call(path)
        self.assertEqual(status,200)
        self.assertFalse(data['schedule']['enabled'])
        self.assertEqual(data['schedule']['run_count'],0)
        v,_=self.login(self.viewer)
        self.assertEqual(v.call(path)[0],403)
    def test_login_origin_and_wrong_password(self):
        b=Browser();self.assertEqual(b.call('/api/v1/auth/login',{'email':self.admin,'password':self.password},origin='http://untrusted.invalid')[0],403)
        self.assertEqual(b.call('/api/v1/auth/login',{'email':self.admin,'password':'wrong-password'})[0],401)
if __name__=='__main__':unittest.main()
