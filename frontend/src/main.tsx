import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import './style.css';
const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
type Member={tenant_id:string;name:string;role:'tenant_admin'|'operator'|'viewer'};
type Me={user:{email:string;csrf_token:string};memberships:Member[]};
type Device={id:string;name:string;capabilities:string[];site_id:string|null;manufacturer:string|null;model:string|null;serial_number:string|null};
type Site={id:string;name:string;description:string;latitude:number|null;longitude:number|null};
type Reading={key:string;label?:string|null;unit:string;value:number|null;observed_at:string|null;received_at:string|null;quality:string};
const roles={tenant_admin:'Administrator',operator:'Operater',viewer:'Pregled'};
async function api<T>(url:string,options:RequestInit={},signal?:AbortSignal):Promise<T>{
 const r=await fetch(url,{...options,signal,credentials:'same-origin'});
 if(!r.ok){const b=await r.json().catch(()=>null);const code=b?.error?.code;
 if(r.status===401&&!url.endsWith('/login')){client.removeQueries({queryKey:['tenant']});void client.invalidateQueries({queryKey:['me']});}
 const messages:Record<string,string>={invalid_login:'E-mail ili lozinka nisu ispravni.',invalid_origin:'Adresa preglednika ne odgovara APP_ORIGIN postavci servera. Provjeri protokol, IP ili naziv i port.',csrf_required:'Osvježi stranicu i pokušaj ponovno.',admin_required:'Potreban je administrator.',tenant_access_denied:'Nemaš pristup organizaciji.',invalid_device:'Provjeri podatke uređaja.',duplicate_key:'Ključ već postoji.',invalid_parameter:'Provjeri parametar.',invalid_sensor:'Provjeri mjerni kanal.',invalid_interval:'Interval mora biti između 10 i 604800 sekundi.',invalid_campbell_profile:'Provjeri dopuštenu IP adresu, vremenski pomak i jedinstvene nazive tablica.',invalid_mapping:'Provjeri mapiranje; polje i kanal moraju biti jedinstveni.',sensor_limit:'Najviše 128 kanala po uređaju.',invalid_site:'Provjeri naziv i koordinate lokacije.',site_in_use:'Lokacija ima povezane uređaje. Prvo ih premjesti.',site_not_found:'Lokacija nije pronađena.',login_required:'Sesija je istekla. Prijavi se ponovno.'};
 throw new Error(messages[code]??(r.status===429?'Previše pokušaja. Pričekaj.':`Zahtjev nije uspio (${r.status}).`));}
 return r.status===204?undefined as T:r.json();
}
function post(body:unknown,csrf?:string):RequestInit{return {method:'POST',headers:{'Content-Type':'application/json',...(csrf?{'X-CSRF-Token':csrf}:{})},body:JSON.stringify(body)};}
function Login({done}:{done:()=>void}){
 const [email,setEmail]=useState(''),[password,setPassword]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 return <section className="login"><div className="eyebrow">DOBRO DOŠLI</div><h2>Prijava u Marivect</h2><p>Organizacije i udaljena oprema na jednom mjestu.</p><form onSubmit={async e=>{e.preventDefault();setBusy(true);setError('');try{await api('/api/v1/auth/login',post({email,password}));setPassword('');done();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>
 <label htmlFor="email">E-mail</label><input id="email" type="email" autoComplete="username" required maxLength={254} value={email} onChange={e=>setEmail(e.target.value)}/>
 <label htmlFor="password">Lozinka</label><input id="password" type="password" autoComplete="current-password" required maxLength={1024} value={password} onChange={e=>setPassword(e.target.value)}/>
 {error&&<p role="alert">{error}</p>}<button disabled={busy}>{busy?'Prijava…':'Prijavi se'}</button></form><p className="hint">Prvi korisnik: <code>python3 scripts/create-user.py --email tvoj@email.hr</code></p></section>;
}
function Values({tenant,device}:{tenant:string;device:Device}){
 const q=useQuery<{measurements:Reading[]}>({queryKey:['tenant',tenant,'device',device.id],queryFn:({signal})=>api(`/api/v1/tenants/${tenant}/devices/${device.id}/latest`,{},signal),refetchInterval:15000});
 return <section><div className="section-title"><div><div className="eyebrow">DETALJ UREĐAJA</div><h2>{device.name}</h2></div><span className="pill">Push API</span></div><p className="hint">{device.id}</p>
 {q.isPending&&<p role="status">Učitavam mjerenja…</p>}{q.isError&&<p role="alert">{q.error.message}</p>}{q.data&&<><p className="hint">Osvježeno {new Date(q.dataUpdatedAt).toLocaleTimeString('hr-HR')} · svakih 15 s · {Intl.DateTimeFormat().resolvedOptions().timeZone}</p><div className="grid">{q.data.measurements.map(m=><article key={m.key}><span>{m.label??m.key}</span><h2>{m.value??'—'} <small>{m.unit}</small></h2><p>{m.observed_at?new Date(m.observed_at).toLocaleString('hr-HR'):'Podaci još nisu primljeni.'}</p>{m.received_at&&<p className="hint">Primljeno: {new Date(m.received_at).toLocaleString('hr-HR')}</p>}<p className="hint">Kvaliteta: {m.quality}</p>{m.observed_at&&Date.now()-Date.parse(m.observed_at)>300000&&<b>Zastarjelo mjerenje (&gt; 5 min, razvojni prag)</b>}</article>)}</div></>}
 </section>;
}
function Create({tenant,csrf,done}:{tenant:string;csrf:string;done:()=>void}){
 const [name,setName]=useState(''),[sensors,setSensors]=useState('battery_voltage,V'),[token,setToken]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 return <section><h2>Dodaj uređaj</h2><p>Brojčani senzori, normalizirani push API. Ključevi: slova, brojevi i donja crta.</p>{token?<div className="token-box"><b>Spremi servisni token — prikazuje se samo sada.</b><p>Token pripada upravo kreiranom uređaju.</p><textarea aria-label="Servisni token" readOnly value={token}/><button className="secondary" onClick={()=>setToken('')}>Spremio sam token, zatvori</button></div>:
 <form onSubmit={async e=>{e.preventDefault();setBusy(true);setError('');try{const parsed=sensors.split('\n').filter(l=>l.trim()).map(l=>{const p=l.split(',');if(p.length!==2)throw new Error('Svaki red mora biti: ključ,jedinica');return {key:p[0].trim(),unit:p[1].trim()};});const r=await api<{source_token:string}>(`/api/v1/tenants/${tenant}/devices`,post({name,sensors:parsed},csrf));setToken(r.source_token);setName('');done();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>
 <label htmlFor="name">Naziv uređaja</label><input id="name" required maxLength={120} value={name} onChange={e=>setName(e.target.value)}/><label htmlFor="sensors">Senzori — jedan ključ,jedinica po retku</label><textarea id="sensors" required value={sensors} onChange={e=>setSensors(e.target.value)}/><p className="hint">Primjer: battery_voltage,V ili air_temperature,degC</p>{error&&<p role="alert">{error}</p>}<button disabled={busy}>{busy?'Spremanje…':'Kreiraj uređaj i token'}</button></form>}</section>;
}
function SiteForm({tenant,csrf,site,done}:{tenant:string;csrf:string;site?:Site;done:()=>void}){
 const [name,setName]=useState(site?.name??''),[description,setDescription]=useState(site?.description??''),[lat,setLat]=useState(site?.latitude?.toString()??''),[lon,setLon]=useState(site?.longitude?.toString()??''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 return <form onSubmit={async e=>{e.preventDefault();setBusy(true);setError('');try{
 const body={name,description,latitude:lat.trim()===''?null:Number(lat),longitude:lon.trim()===''?null:Number(lon)};
 if((body.latitude===null)!==(body.longitude===null))throw new Error('Unesi obje koordinate ili nijednu.');
 await api('/api/v1/tenants/'+tenant+'/sites'+(site?'/'+site.id:''),{...post(body,csrf),method:site?'PUT':'POST'});done();
 }catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>
 <label>Naziv lokacije<input required maxLength={120} value={name} onChange={e=>setName(e.target.value)}/></label>
 <label>Opis<textarea maxLength={2000} value={description} onChange={e=>setDescription(e.target.value)}/></label>
 <label>Geografska širina<input type="number" step="any" min={-90} max={90} value={lat} onChange={e=>setLat(e.target.value)}/></label>
 <label>Geografska dužina<input type="number" step="any" min={-180} max={180} value={lon} onChange={e=>setLon(e.target.value)}/></label>
 {error&&<p role="alert">{error}</p>}<button disabled={busy}>{busy?'Spremanje…':'Spremi lokaciju'}</button>
 <button type="button" className="secondary" disabled={busy} onClick={done}>Zatvori</button></form>;
}
function Sites({tenant,csrf,admin,sites}:{tenant:string;csrf:string;admin:boolean;sites:Site[]}){
 const [editing,setEditing]=useState<Site|'new'|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const done=()=>{setEditing(null);void client.invalidateQueries({queryKey:['tenant',tenant,'sites']});};
 return <section><div className="section-title"><h2>Lokacije</h2>{admin&&<button className="secondary" onClick={()=>setEditing('new')}>+ Dodaj lokaciju</button>}</div>
 {!sites.length&&<p>Nema evidentiranih lokacija.</p>}
 <div className="grid">{sites.map(s=><article key={s.id}><strong>{s.name}</strong><p>{s.description}</p><p className="hint">{s.latitude===null?'Bez koordinata':s.latitude+', '+s.longitude}</p>{admin&&<><button className="secondary" disabled={busy} onClick={()=>setEditing(s)}>Uredi</button><button className="secondary" disabled={busy} onClick={async()=>{if(!window.confirm('Obrisati lokaciju '+s.name+'?'))return;setBusy(true);setError('');try{await api('/api/v1/tenants/'+tenant+'/sites/'+s.id,{method:'DELETE',headers:{'X-CSRF-Token':csrf}});done();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>Obriši</button></>}</article>)}</div>
 {error&&<p role="alert">{error}</p>}{admin&&editing&&<SiteForm key={editing==='new'?'new':editing.id} tenant={tenant} csrf={csrf} site={editing==='new'?undefined:editing} done={done}/>}</section>;
}
function DeviceMetadata({tenant,csrf,device,sites,admin}:{tenant:string;csrf:string;device:Device;sites:Site[];admin:boolean}){
 const [editing,setEditing]=useState(false),[name,setName]=useState(device.name),[site,setSite]=useState(device.site_id??''),[manufacturer,setManufacturer]=useState(device.manufacturer??''),[model,setModel]=useState(device.model??''),[serial,setSerial]=useState(device.serial_number??''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 return <section><div className="section-title"><h2>Podaci uređaja</h2>{admin&&!editing&&<button className="secondary" onClick={()=>{setName(device.name);setSite(device.site_id??'');setManufacturer(device.manufacturer??'');setModel(device.model??'');setSerial(device.serial_number??'');setError('');setEditing(true);}}>Uredi uređaj</button>}</div>
 <p>Lokacija: {sites.find(s=>s.id===device.site_id)?.name??(device.site_id?'Nedostupna':'Nije dodijeljena')}</p><p>Proizvođač: {device.manufacturer??'—'} · Model: {device.model??'—'} · Serijski broj: {device.serial_number??'—'}</p>
 {admin&&editing&&<form onSubmit={async e=>{e.preventDefault();setBusy(true);setError('');try{await api('/api/v1/tenants/'+tenant+'/devices/'+device.id,{...post({name,site_id:site||null,manufacturer,model,serial_number:serial},csrf),method:'PUT'});await client.invalidateQueries({queryKey:['tenant',tenant,'devices']});setEditing(false);}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>
 <label>Naziv<input required maxLength={120} value={name} onChange={e=>setName(e.target.value)}/></label><label>Lokacija<select value={site} onChange={e=>setSite(e.target.value)}><option value="">Bez lokacije</option>{sites.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
 <label>Proizvođač<input maxLength={120} value={manufacturer} onChange={e=>setManufacturer(e.target.value)}/></label><label>Model<input maxLength={120} value={model} onChange={e=>setModel(e.target.value)}/></label><label>Serijski broj<input maxLength={120} value={serial} onChange={e=>setSerial(e.target.value)}/></label>
 {error&&<p role="alert">{error}</p>}<button disabled={busy}>Spremi uređaj</button><button type="button" disabled={busy} className="secondary" onClick={()=>setEditing(false)}>Odustani</button></form>}</section>;
}
type Parameter={code:string;label:string;unit:string;builtin:boolean};
type Catalog={parameters:Parameter[];units:string[]};
type Sensor={id:string;key:string;label:string|null;unit:string};
function ChannelFields({catalog,code,setCode,label,setLabel,unit,setUnit}:{catalog:Catalog;code:string;setCode:(v:string)=>void;label:string;setLabel:(v:string)=>void;unit:string;setUnit:(v:string)=>void}){
 return <><label>Ključ<input required pattern="[A-Za-z0-9_]{1,64}" maxLength={64} value={code} onChange={e=>setCode(e.target.value)}/></label>
 <label>Naziv<input required maxLength={120} value={label} onChange={e=>setLabel(e.target.value)}/></label>
 <label>Jedinica<input list="measurement-units" maxLength={32} value={unit} onChange={e=>setUnit(e.target.value)}/></label>
 <datalist id="measurement-units">{catalog.units.map(u=><option key={u} value={u}/>)}</datalist></>;
}
function CatalogPanel({tenant,csrf,admin,catalog}:{tenant:string;csrf:string;admin:boolean;catalog:Catalog}){
 const [adding,setAdding]=useState(false),[code,setCode]=useState(''),[label,setLabel]=useState(''),[unit,setUnit]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 return <section><div className="section-title"><h2>Mjerni parametri</h2>{admin&&<button className="secondary" onClick={()=>setAdding(!adding)}>+ Vlastiti parametar</button>}</div>
 <details><summary>Katalog ({catalog.parameters.length})</summary><ul>{catalog.parameters.map(p=><li key={p.code}>{p.label} ({p.unit||'bez jedinice'}) — {p.code}{!p.builtin?' · vlastiti':''}</li>)}</ul></details>
 {admin&&adding&&<form onSubmit={async e=>{e.preventDefault();setBusy(true);setError('');try{await api('/api/v1/tenants/'+tenant+'/catalog',post({code,label,unit},csrf));await client.invalidateQueries({queryKey:['tenant',tenant,'catalog']});setAdding(false);setCode('');setLabel('');setUnit('');}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>
 <label>Ključ<input required pattern="[A-Za-z0-9_]{1,64}" value={code} onChange={e=>setCode(e.target.value)}/></label><label>Naziv<input required maxLength={120} value={label} onChange={e=>setLabel(e.target.value)}/></label><label>Jedinica<input maxLength={32} value={unit} onChange={e=>setUnit(e.target.value)}/></label>
 {error&&<p role="alert">{error}</p>}<button disabled={busy}>Spremi parametar</button></form>}</section>;
}
function Channels({tenant,csrf,device,admin,catalog}:{tenant:string;csrf:string;device:Device;admin:boolean;catalog:Catalog}){
 const path='/api/v1/tenants/'+tenant+'/devices/'+device.id+'/sensors';
 const q=useQuery<{sensors:Sensor[]}>({queryKey:['tenant',tenant,'sensors',device.id],queryFn:({signal})=>api(path,{},signal)});
 const [adding,setAdding]=useState(false),[code,setCode]=useState(''),[label,setLabel]=useState(''),[unit,setUnit]=useState(''),[preset,setPreset]=useState(''),[rename,setRename]=useState(''),[newLabel,setNewLabel]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 async function refresh(){await client.invalidateQueries({queryKey:['tenant',tenant,'sensors',device.id]});await client.invalidateQueries({queryKey:['tenant',tenant,'device',device.id]});}
 return <section><div className="section-title"><h2>Mjerni kanali</h2>{admin&&<button className="secondary" onClick={()=>setAdding(!adding)}>+ Dodaj kanal</button>}</div>
 {q.isPending&&<p>Učitavam kanale…</p>}{q.isError&&<p role="alert">{q.error.message}</p>}
 {q.data?.sensors.map(s=><article key={s.id}><strong>{s.label??s.key}</strong><p>{s.key} · {s.unit||'bez jedinice'}</p>{admin&&<button className="secondary" onClick={()=>{setRename(s.id);setNewLabel(s.label??s.key);setError('');}}>Uredi naziv</button>}
 {admin&&rename===s.id&&<form onSubmit={async e=>{e.preventDefault();setBusy(true);setError('');try{await api(path+'/'+s.id,{...post({label:newLabel},csrf),method:'PUT'});await refresh();setRename('');}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}><label>Naziv<input required maxLength={120} value={newLabel} onChange={e=>setNewLabel(e.target.value)}/></label><button disabled={busy}>Spremi naziv</button><button type="button" className="secondary" onClick={()=>setRename('')}>Odustani</button></form>}</article>)}
 {admin&&adding&&<form onSubmit={async e=>{e.preventDefault();setBusy(true);setError('');try{await api(path,post({key:code,label,unit},csrf));await refresh();setAdding(false);setPreset('');setCode('');setLabel('');setUnit('');}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>
 <label>Predložak<select value={preset} onChange={e=>{setPreset(e.target.value);const p=catalog.parameters.find(p=>p.code===e.target.value);if(p){setCode(p.code);setLabel(p.label);setUnit(p.unit);}else{setCode('');setLabel('');setUnit('');}}}><option value="">Ručni unos</option>{catalog.parameters.map(p=><option key={p.code} value={p.code}>{p.label} ({p.unit})</option>)}</select></label>
 <ChannelFields catalog={catalog} code={code} setCode={setCode} label={label} setLabel={setLabel} unit={unit} setUnit={setUnit}/><p className="hint">Ključ i jedinica ostaju nepromjenjivi radi postojećih podataka.</p><button disabled={busy}>Spremi kanal</button></form>}
 {error&&<p role="alert">{error}</p>}</section>;
}
type Mapping={external_key:string;sensor_id:string};
type Communication={expected_interval_seconds:number|null;reception_state:'unconfigured'|'never_received'|'receiving'|'delayed'|'stale';checked_at:string;mappings:Mapping[];last_received_at:string|null;normalized_push:boolean;mapped_push:boolean;pull_implemented:boolean};
const receptionLabels={unconfigured:'Nije konfigurirano',never_received:'Nema podataka',receiving:'Redovit prijam',delayed:'Kašnjenje',stale:'Prijam zastario'};
function IntervalForm({path,csrf,current,done}:{path:string;csrf:string;current:number|null;done:()=>void}){
 const [value,setValue]=useState(current?.toString()??''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 return <form onSubmit={async e=>{e.preventDefault();setBusy(true);setError('');try{await api(path+'/interval',{...post({expected_interval_seconds:value===''?null:Number(value)},csrf),method:'PUT'});done();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>
 <label>Očekivani interval prijama (sekunde)<input type="number" min={10} max={604800} step={1} value={value} onChange={e=>setValue(e.target.value)}/></label>
 <p className="hint">Prazno = praćenje isključeno. Kašnjenje nakon jednog intervala, zastarjelo nakon tri.</p>
 {error&&<p role="alert">{error}</p>}<button disabled={busy}>Spremi interval</button></form>;
}
function CommunicationPanel({tenant,device,csrf,admin}:{tenant:string;device:Device;csrf:string;admin:boolean}){
 const path='/api/v1/tenants/'+tenant+'/devices/'+device.id+'/communication';
 const q=useQuery<Communication>({queryKey:['tenant',tenant,'communication',device.id],queryFn:({signal})=>api(path,{},signal),refetchInterval:15000});
 const sq=useQuery<{sensors:Sensor[]}>({queryKey:['tenant',tenant,'sensors',device.id],queryFn:({signal})=>api('/api/v1/tenants/'+tenant+'/devices/'+device.id+'/sensors',{},signal)});
 const [draft,setDraft]=useState<Mapping[]|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 return <section><div className="section-title"><h2>Komunikacija</h2>{admin&&q.data&&sq.data&&draft===null&&<button className="secondary" onClick={()=>setDraft(q.data!.mappings.map(m=>({...m})))}>Uredi mapiranje</button>}</div>
 {q.isPending&&<p>Učitavam komunikaciju…</p>}{q.isError&&<p role="alert">{q.error.message}</p>}{sq.isError&&<p role="alert">{sq.error.message}</p>}
 {q.data&&<><p><strong>Status prijama: {receptionLabels[q.data.reception_state]}</strong></p><p>Očekivani interval: {q.data.expected_interval_seconds===null?'Nije postavljen':q.data.expected_interval_seconds+' s'}</p>{admin&&<IntervalForm key={String(q.data.expected_interval_seconds)} path={path} csrf={csrf} current={q.data.expected_interval_seconds} done={()=>void client.invalidateQueries({queryKey:['tenant',tenant,'communication',device.id]})}/>}<p>Normalizirani PUSH: dostupan · Mapirani PUSH: {q.data.mapped_push?'konfiguriran':'nije konfiguriran'}</p><p>Zadnji uspješno primljeni događaj: {q.data.last_received_at?new Date(q.data.last_received_at).toLocaleString('hr-HR'):'Još nema podataka'}</p><p className="hint">PULL nije implementiran. Status se temelji na prijamu novih uspješnih događaja, ne dokazuje mrežnu dostupnost uređaja.</p><p className="hint">Mapirani JSON: <code>POST /api/v1/ingest/mapped</code></p>
 {q.data.mappings.map(m=><p key={m.external_key}>{m.external_key} → {sq.data?.sensors.find(s=>s.id===m.sensor_id)?.key??m.sensor_id}</p>)}</>}
 {admin&&draft!==null&&sq.data&&<form onSubmit={async e=>{e.preventDefault();setBusy(true);setError('');try{await api(path,{...post({mappings:draft},csrf),method:'PUT'});await client.invalidateQueries({queryKey:['tenant',tenant,'communication',device.id]});setDraft(null);}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>
 {draft.map((m,i)=><div key={i}><label>Izvorno polje<input required maxLength={120} value={m.external_key} onChange={e=>setDraft(draft.map((x,j)=>j===i?{...x,external_key:e.target.value}:x))}/></label>
 <label>Mjerni kanal<select required value={m.sensor_id} onChange={e=>setDraft(draft.map((x,j)=>j===i?{...x,sensor_id:e.target.value}:x))}><option value="">Odaberi kanal</option>{sq.data!.sensors.map(s=><option key={s.id} value={s.id}>{s.label??s.key} ({s.unit})</option>)}</select></label>
 <button type="button" className="secondary" disabled={busy} onClick={()=>setDraft(draft.filter((_,j)=>j!==i))}>Ukloni mapiranje</button></div>)}
 <button type="button" className="secondary" disabled={busy||draft.length>=128} onClick={()=>setDraft([...draft,{external_key:'',sensor_id:''}])}>+ Polje</button><button disabled={busy}>Spremi mapiranje</button><button type="button" className="secondary" disabled={busy} onClick={()=>setDraft(null)}>Odustani</button></form>}
 {error&&<p role="alert">{error}</p>}</section>;
}
type PollSchedule={sensor_id:string;interval_seconds:number;enabled:boolean;next_due_at:string;last_run_at:string|null;run_count:number};
function SchedulerPanel({tenant,device,csrf,admin}:{tenant:string;device:Device;csrf:string;admin:boolean}){
 const path='/api/v1/tenants/'+tenant+'/devices/'+device.id+'/poll-simulator';
 const q=useQuery<{schedule:PollSchedule|null}>({queryKey:['tenant',tenant,'poll-simulator',device.id],queryFn:({signal})=>api(path,{},signal),refetchInterval:5000});
 const sq=useQuery<{sensors:Sensor[]}>({queryKey:['tenant',tenant,'sensors',device.id],queryFn:({signal})=>api('/api/v1/tenants/'+tenant+'/devices/'+device.id+'/sensors',{},signal)});
 const [editing,setEditing]=useState(false),[sensor,setSensor]=useState(''),[interval,setInterval]=useState('600'),[enabled,setEnabled]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const s=q.data?.schedule;
 return <section><div className="section-title"><h2>Scheduler – razvojni simulator</h2>{admin&&q.data&&sq.data&&!editing&&<button className="secondary" onClick={()=>{setSensor(s?.sensor_id??'');setInterval(String(s?.interval_seconds??600));setEnabled(s?.enabled??false);setEditing(true);}}>Konfiguriraj</button>}</div>
 <p className="hint">Testira raspored workera. Ne kontaktira uređaj, ne stvara mjerenja i ne mijenja status prijama.</p>
 {q.isPending&&<p>Učitavam raspored…</p>}{q.isError&&<p role="alert">{q.error.message}</p>}{sq.isError&&<p role="alert">{sq.error.message}</p>}
 {s?<><p>Raspored: {s.enabled?'Uključen':'Isključen'} · {s.interval_seconds} s</p><p>Izvršeni ciklusi: {s.run_count}</p><p>Zadnji ciklus: {s.last_run_at?new Date(s.last_run_at).toLocaleString('hr-HR'):'—'}</p><p>Sljedeći ciklus: {s.enabled?new Date(s.next_due_at).toLocaleString('hr-HR'):'—'}</p></>:q.data&&<p>Nije konfiguriran.</p>}
 {admin&&editing&&sq.data&&<form onSubmit={async e=>{e.preventDefault();setBusy(true);setError('');try{await api(path,{...post({sensor_id:sensor,interval_seconds:Number(interval),enabled},csrf),method:'PUT'});await client.invalidateQueries({queryKey:['tenant',tenant,'poll-simulator',device.id]});setEditing(false);}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>
 <label>Testni kanal<select required value={sensor} onChange={e=>setSensor(e.target.value)}><option value="">Odaberi kanal</option>{sq.data.sensors.map(x=><option key={x.id} value={x.id}>{x.label??x.key}</option>)}</select></label>
 <label>Interval (sekunde)<input required type="number" min={10} max={604800} step={1} value={interval} onChange={e=>setInterval(e.target.value)}/></label>
 <label><input type="checkbox" checked={enabled} onChange={e=>setEnabled(e.target.checked)}/> Uključi razvojni simulator</label>
 <button disabled={busy}>Spremi raspored</button><button type="button" className="secondary" disabled={busy} onClick={()=>setEditing(false)}>Odustani</button></form>}
 {error&&<p role="alert">{error}</p>}</section>;
}
type CampbellTable={table_name:string;interval_seconds:number;initial_records:number;selected:boolean};
type CampbellProfile={endpoint:string;clock_offset_minutes:number;credential_ref:string|null};
function CampbellPanel({tenant,device,csrf,admin}:{tenant:string;device:Device;csrf:string;admin:boolean}){
 const path='/api/v1/tenants/'+tenant+'/devices/'+device.id+'/campbell';
 const key=['tenant',tenant,'campbell',device.id];
 const q=useQuery<{profile:CampbellProfile|null;tables:CampbellTable[];polling_implemented:boolean}>({queryKey:key,queryFn:({signal})=>api(path,{},signal)});
 const [draft,setDraft]=useState<CampbellProfile|null>(null),[tables,setTables]=useState<CampbellTable[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const update=(i:number,patch:Partial<CampbellTable>)=>setTables(old=>old.map((t,j)=>i===j?{...t,...patch}:t));
 return <section><div className="section-title"><h2>Campbell PULL – komunikacijski profil</h2>{admin&&q.data&&!draft&&<button className="secondary" onClick={()=>{setDraft(q.data!.profile??{endpoint:'',clock_offset_minutes:0,credential_ref:null});setTables(q.data!.tables.map(t=>({...t})));setError('');}}>Uredi profil</button>}</div>
 <p className="hint">Konfiguracija se sprema u bazu. Automatski PULL još nije aktivan. Adresu mora odobriti administrator servera.</p>
 {q.isPending&&<p>Učitavam profil…</p>}{q.isError&&<p role="alert">{q.error.message}</p>}
 {q.data?.profile?<><p>Adresa: {q.data.profile.endpoint} · pomak sata: {q.data.profile.clock_offset_minutes} min</p><p>Referenca vjerodajnice: {q.data.profile.credential_ref??'Bez autentikacije'}</p>{q.data.tables.map(t=><p key={t.table_name}>{t.table_name} · {t.interval_seconds} s · početno {t.initial_records} zapisa · {t.selected?'Odabrana':'Neodabrana'}</p>)}</>:q.data&&<p>Nije konfigurirano.</p>}
 {admin&&draft&&<form onSubmit={async e=>{e.preventDefault();setBusy(true);setError('');try{await api(path,{...post({...draft,tables},csrf),method:'PUT'});await client.invalidateQueries({queryKey:key});setDraft(null);}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>
 <label>IPv4:port<input required placeholder="192.168.10.20:80" maxLength={21} value={draft.endpoint} onChange={e=>setDraft({...draft,endpoint:e.target.value})}/></label>
 <label>UTC pomak sata dataloggera (minute)<input required type="number" min={-840} max={840} value={draft.clock_offset_minutes} onChange={e=>setDraft({...draft,clock_offset_minutes:Number(e.target.value)})}/></label>
 <label>Referenca vjerodajnice (ne lozinka)<input maxLength={64} value={draft.credential_ref??''} onChange={e=>setDraft({...draft,credential_ref:e.target.value||null})}/></label>
 <p className="hint">Referenca je rezervirana za buduće povezivanje s tajnama na serveru.</p>
 {tables.map((t,i)=><div key={i}><label>Naziv tablice<input required pattern="[A-Za-z0-9_]+" maxLength={64} value={t.table_name} onChange={e=>update(i,{table_name:e.target.value})}/></label>
 <label>Interval (s)<input required type="number" min={10} max={604800} value={t.interval_seconds} onChange={e=>update(i,{interval_seconds:Number(e.target.value)})}/></label>
 <label>Početni broj zapisa<input required type="number" min={1} max={1000} value={t.initial_records} onChange={e=>update(i,{initial_records:Number(e.target.value)})}/></label>
 <label><input type="checkbox" checked={t.selected} onChange={e=>update(i,{selected:e.target.checked})}/> Odabrana za budući dohvat</label>
 <button type="button" className="secondary" onClick={()=>setTables(old=>old.filter((_,j)=>i!==j))}>Ukloni tablicu</button></div>)}
 <button type="button" className="secondary" disabled={tables.length>=32||busy} onClick={()=>setTables(old=>[...old,{table_name:'',interval_seconds:600,initial_records:3,selected:true}])}>+ Dodaj tablicu</button>
 <button disabled={busy}>Spremi profil</button><button type="button" className="secondary" disabled={busy} onClick={()=>setDraft(null)}>Odustani</button></form>}
 {admin&&q.data?.profile&&!draft&&<button className="secondary" disabled={busy} onClick={async()=>{if(!window.confirm('Ukloniti Campbell konfiguraciju? Mjerenja ostaju.'))return;setBusy(true);setError('');try{await api(path,{method:'DELETE',headers:{'X-CSRF-Token':csrf}});await client.invalidateQueries({queryKey:key});}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>Ukloni profil</button>}
 {error&&<p role="alert">{error}</p>}</section>;
}
function Board({member,csrf}:{member:Member;csrf:string}){
 const tenant=member.tenant_id;const [selected,setSelected]=useState(''),[adding,setAdding]=useState(false);
 const q=useQuery<{devices:Device[];limit:number}>({queryKey:['tenant',tenant,'devices'],queryFn:({signal})=>api(`/api/v1/tenants/${tenant}/devices`,{},signal),refetchInterval:30000});
 const sq=useQuery<{sites:Site[]}>({queryKey:['tenant',tenant,'sites'],queryFn:({signal})=>api('/api/v1/tenants/'+tenant+'/sites',{},signal)});
 const cq=useQuery<Catalog>({queryKey:['tenant',tenant,'catalog'],queryFn:({signal})=>api('/api/v1/tenants/'+tenant+'/catalog',{},signal)});
 const device=q.data?.devices.find(d=>d.id===selected)??q.data?.devices[0];
 return <>{cq.isError&&<p role="alert">{cq.error.message}</p>}{cq.data&&<CatalogPanel tenant={tenant} csrf={csrf} admin={member.role==='tenant_admin'} catalog={cq.data}/>}{sq.isError&&<p role="alert">{sq.error.message}</p>}{sq.isPending&&<p role="status">Učitavam lokacije…</p>}{sq.data&&<Sites tenant={tenant} csrf={csrf} admin={member.role==='tenant_admin'} sites={sq.data.sites}/>}<section><div className="section-title"><div><div className="eyebrow">UDALJENA OPREMA</div><h2>{member.name}</h2></div>{member.role==='tenant_admin'&&<button className="secondary" onClick={()=>setAdding(!adding)}>{adding?'Zatvori obrazac':'+ Dodaj uređaj'}</button>}</div>
 {q.isPending&&<p role="status">Učitavam uređaje…</p>}{q.isError&&<p role="alert">{q.error.message}</p>}{q.data&&<><p className="hint">Uloga: {roles[member.role]} · uređaji: {q.data.devices.length}{q.data.devices.length===q.data.limit?' · prikaz ograničen na 200':''}</p>{!q.data.devices.length&&<p>Nema uređaja u ovoj organizaciji.</p>}<div className="device-list">{q.data.devices.map(d=><button key={d.id} className={d.id===device?.id?'device selected':'device'} onClick={()=>setSelected(d.id)}><strong>{d.name}</strong><span>{sq.data?.sites.find(s=>s.id===d.site_id)?.name??'Bez lokacije'} · {d.capabilities.join(' · ')}</span></button>)}</div></>}
 </section>{adding&&member.role==='tenant_admin'&&<Create tenant={tenant} csrf={csrf} done={()=>void client.invalidateQueries({queryKey:['tenant',tenant,'devices']})}/>}{device&&sq.data&&<DeviceMetadata key={device.id} tenant={tenant} csrf={csrf} device={device} sites={sq.data.sites} admin={member.role==='tenant_admin'}/>}{device&&cq.data&&<Channels key={device.id} tenant={tenant} csrf={csrf} device={device} admin={member.role==='tenant_admin'} catalog={cq.data}/>}{device&&<CommunicationPanel key={'communication-'+device.id} tenant={tenant} device={device} csrf={csrf} admin={member.role==='tenant_admin'}/>}{device&&<CampbellPanel key={'campbell-'+device.id} tenant={tenant} device={device} csrf={csrf} admin={member.role==='tenant_admin'}/>}{device&&<SchedulerPanel key={'scheduler-'+device.id} tenant={tenant} device={device} csrf={csrf} admin={member.role==='tenant_admin'}/>}{device&&<Values key={device.id} tenant={tenant} device={device}/>}</>;
}
function App(){
 const [tenant,setTenant]=useState(''),[error,setError]=useState('');
 const me=useQuery<Me|null>({queryKey:['me'],queryFn:async({signal})=>{const r=await fetch('/api/v1/auth/me',{signal,credentials:'same-origin'});if(r.status===401)return null;if(!r.ok)throw new Error('Poslužitelj nije dostupan.');return r.json();},refetchInterval:60000});
 const active=me.data?.memberships.find(m=>m.tenant_id===tenant)??me.data?.memberships[0];
 function refresh(){client.removeQueries({queryKey:['tenant']});client.setQueryData(['me'],null);setTenant('');void client.invalidateQueries({queryKey:['me']});}
 return <main><header><div className="mark">M</div><div><h1>Marivect</h1><p>Nadzor udaljene opreme</p></div><span className="badge">RAZVOJ 0.4.6</span></header>
 {me.isPending?<section role="status">Provjeravam sesiju…</section>:me.isError?<section role="alert">{me.error.message}<button onClick={()=>void me.refetch()}>Pokušaj ponovno</button></section>:!me.data?<Login done={refresh}/>:
 <><section className="toolbar"><div><strong>{me.data.user.email}</strong><p className="hint">{active?roles[active.role]:'Nema članstva'}</p></div><div><label htmlFor="tenant">Organizacija</label><select id="tenant" value={active?.tenant_id??''} onChange={e=>{void client.cancelQueries({queryKey:['tenant']});client.removeQueries({queryKey:['tenant']});setTenant(e.target.value);}}>{me.data.memberships.map(m=><option key={m.tenant_id} value={m.tenant_id}>{m.name}</option>)}</select></div><button className="secondary" onClick={async()=>{setError('');try{await api('/api/v1/auth/logout',post({},me.data!.user.csrf_token));refresh();}catch(e){setError((e as Error).message);}}}>Odjava</button>{error&&<p role="alert">{error}</p>}</section>
 {active?<Board key={active.tenant_id} member={active} csrf={me.data.user.csrf_token}/>:<section>Nema članstava. Administrator treba dodijeliti organizaciju.</section>}</>}
 <footer>Marivect · sesije i tenant izolacija · Campbell pull, ChirpStack i alarmi slijede u idućim fazama.</footer></main>;
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><QueryClientProvider client={client}><App/></QueryClientProvider></React.StrictMode>);
