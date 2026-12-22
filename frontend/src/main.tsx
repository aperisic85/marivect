import {useAppearance} from './Themes'
import {AlarmRules} from './AlarmRules'
import {Virtual,expression,type Formula} from './Virtual'
import {nameOf,sourceOf,optionName,readable,type ChannelInfo,type DeviceChannel} from './channelNames'
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import './style.css';
import {useAlarmFeed, AlarmStrip,priorities} from './Alarms';
import {Monitor,Menu,type Page} from './Monitor';
import './workspace.css';
import {Display,DisplayEditor,defaults,type Config} from './Display'
const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
type Member={tenant_id:string;name:string;role:'tenant_admin'|'operator'|'viewer'};
import {Administration} from './Administration'
type Me={superadmin:boolean;user:{email:string;csrf_token:string};memberships:Member[]};
type Device={id:string;name:string;capabilities:string[];site_id:string|null;manufacturer:string|null;model:string|null;serial_number:string|null};
type Site={id:string;name:string;description:string;latitude:number|null;longitude:number|null};
type Reading={digital:boolean;key:string;label?:string|null;unit:string;value:number|null;observed_at:string|null;received_at:string|null;quality:string};
const roles={tenant_admin:'Administrator',operator:'Operater',viewer:'Pregled'};
async function api<T>(url:string,options:RequestInit={},signal?:AbortSignal):Promise<T>{
 const r=await fetch(url,{...options,signal,credentials:'same-origin'});
 if(!r.ok){const b=await r.json().catch(()=>null);const code=b?.error?.code;
 if(r.status===401&&!url.endsWith('/login')){client.removeQueries({queryKey:['tenant']});void client.invalidateQueries({queryKey:['me']});}
 if(url.endsWith('/display')&&(r.status===405||(r.status===422&&!code)))throw new Error('API ne prihvaća ovaj format postavki. Ažuriraj API i frontend zajedno pa osvježi stranicu.')
 const messages:Record<string,string>={
 pull_unavailable:'Dohvat je već u tijeku ili nema aktivnih tablica s povezanim kanalima.',
 invalid_gps:'Provjeri GPS koordinate, radijus i dva različita analogna kanala.', sensor_not_found:'Kanal više ne postoji. Osvježi prikaz.',
 sensor_history:'Kanal ima mjerenja ili povijest alarma. Brisanje je blokirano radi očuvanja podataka.',
 sensor_rules:'Prvo ukloni alarmna pravila za ovaj kanal.',
 sensor_connected:'Kanal je povezan s izvorom podataka. Prvo ukloni mapiranje ili raspored očitanja.',
 sensor_formula_dependency:'Kanal se koristi u formuli virtualnog kanala. Prvo ukloni ovisni kanal.',
 diagram_name:'Naziv je zauzet ili shema nije spremljena.',invalid_diagram:'Provjeri položaj elemenata, raspon i odabrane kanale.',invalid_formula:'Provjeri izvore, operaciju i dijeljenje nulom.',invalid_color:'Boja mora biti u obliku #RRGGBB.',invalid_display:'Provjeri postavke prikaza, raspored i kanale odabranih uređaja.',
 organization_exists:'Naziv organizacije već postoji.',organization_missing:'Organizacija nije pronađena.',
 invalid_account:'Provjeri naziv, e-mail i duljinu lozinke.',admin_missing:'Nema aktivnog administratora s tom adresom.',
 already_member:'Račun je već član ove organizacije.',email_unavailable:'E-mail je zauzet. Odaberi drugu adresu ili poveži postojećeg administratora.',
 channel_in_use:'Isti kanal ne može biti povezan s više polja. Provjeri odabir.',alarm_changed:'Alarm je već potvrđen ili više nije dostupan.',credential_error:'Provjeri ključ MARIVECT_KEY na serveru.',credentials_missing:'Ponovno unesi pristupne podatke za ovu adresu.',invalid_login:'E-mail ili lozinka nisu ispravni.',invalid_origin:'Adresa preglednika ne odgovara APP_ORIGIN postavci servera. Provjeri protokol, IP ili naziv i port.',csrf_required:'Osvježi stranicu i pokušaj ponovno.',admin_required:'Potreban je administrator.',tenant_access_denied:'Nemaš pristup organizaciji.',invalid_device:'Provjeri podatke uređaja.',duplicate_key:'Ključ već postoji.',invalid_parameter:'Provjeri parametar.',invalid_sensor:'Provjeri mjerni kanal.',invalid_interval:'Interval mora biti između 10 i 604800 sekundi.',campbell_unreachable:'Dohvat nije uspio. Provjeri DNS, port, pristupne podatke, mrežu i javnu IPv4 adresu. Privatne adrese nisu dopuštene za GUI dohvat.',campbell_table_not_found:'Prvo spremi konfiguraciju tablice.',campbell_unit_conflict:'Jedinica postojećeg kanala razlikuje se od pronađene.',invalid_discovery:'Provjeri adresu i pristupne podatke.',discovery_busy:'Dohvat je zauzet, pokušaj ponovno.',invalid_campbell_profile:'Provjeri DNS/IP adresu s portom, vremenski pomak i jedinstvene nazive tablica.',invalid_mapping:'Provjeri mapiranje; polje i kanal moraju biti jedinstveni.',sensor_limit:'Najviše 128 kanala po uređaju.',invalid_site:'Provjeri naziv i koordinate lokacije.',site_in_use:'Lokacija ima povezane uređaje. Prvo ih premjesti.',site_not_found:'Lokacija nije pronađena.',login_required:'Sesija je istekla. Prijavi se ponovno.'};
 throw new Error(messages[code]??(r.status===429?'Previše pokušaja. Pričekaj.':`Zahtjev nije uspio (${r.status}).`));}
 return r.status===204?undefined as T:r.json();
}
function post(body:unknown,csrf?:string):RequestInit{return {method:'POST',headers:{'Content-Type':'application/json',...(csrf?{'X-CSRF-Token':csrf}:{})},body:JSON.stringify(body)};}
function Login({done}:{done:()=>Promise<void>}){
 const [email,setEmail]=useState(''),[password,setPassword]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 return <section className="login"><div className="eyebrow">DOBRO DOŠLI</div><h2>Prijava u Marivect</h2><p>Pristupi mjerenjima, alarmima i stanju udaljenih objekata.</p><form noValidate onSubmit={async e=>{e.preventDefault();setError('');if(!email.trim()||!email.includes('@')){setError('Unesi ispravnu e-mail adresu.');return;}if(!password){setError('Unesi lozinku.');return;}setBusy(true);try{await api('/api/v1/auth/login',post({email:email.trim(),password},undefined),AbortSignal.timeout(20000));await done();setPassword('');}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>
 <label htmlFor="email">E-mail</label><input id="email" type="email" autoComplete="username" required maxLength={254} value={email} onChange={e=>setEmail(e.target.value)}/>
 <label htmlFor="password">Lozinka</label><input id="password" type="password" autoComplete="current-password" required maxLength={1024} value={password} onChange={e=>setPassword(e.target.value)}/>
 {error&&<p role="alert">{error}</p>}<button type="submit" disabled={busy}>{busy?'Prijava…':'Prijavi se'}</button>{busy&&<p role="status" className="hint">Provjeravam korisnički račun i sesiju…</p>}</form><p className="hint">Prijavi se korisničkim računom svoje organizacije.</p></section>;
}
function Values({tenant,device}:{tenant:string;device:Device}){
 const q=useQuery<{measurements:Reading[]}>({queryKey:['tenant',tenant,'device',device.id],queryFn:({signal})=>api(`/api/v1/tenants/${tenant}/devices/${device.id}/latest`,{},signal),refetchInterval:15000});
 return <section><div className="section-title"><div><div className="eyebrow">DETALJ UREĐAJA</div><h2>{device.name}</h2></div><span className="pill">Mjerenja</span></div>
 {q.isPending&&<p role="status">Učitavam mjerenja…</p>}{q.isError&&<p role="alert">{q.error.message}</p>}{q.data&&<><p className="hint">Osvježeno {new Date(q.dataUpdatedAt).toLocaleTimeString('hr-HR')} · svakih 15 s · {Intl.DateTimeFormat().resolvedOptions().timeZone}</p><div className="grid">{q.data.measurements.map(m=><article key={m.key}><span>{nameOf(m)}</span><h2>{m.digital?(m.value==null?'—':m.value===1?'1 · Aktivno':'0 · Neaktivno'):m.value??'—'} <small>{m.unit}</small></h2><p>{m.observed_at?new Date(m.observed_at).toLocaleString('hr-HR'):'Podaci još nisu primljeni.'}</p>{m.received_at&&<p className="hint">Primljeno: {new Date(m.received_at).toLocaleString('hr-HR')}</p>}</article>)}</div></>}
 </section>;
}
function Create({tenant,csrf,done}:{tenant:string;csrf:string;done:()=>void}){
 const [name,setName]=useState(''),[sensors,setSensors]=useState(''),[token,setToken]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 return <section><h2>Dodaj uređaj</h2><p>Registriraj stvarni uređaj. Mjerne kanale možeš dodati i naknadno.</p>{token?<div className="token-box"><b>Uređaj je spremljen. Servisni token sačuvaj ako ćeš koristiti PUSH.</b><p>Token pripada upravo kreiranom uređaju.</p><textarea aria-label="Servisni token" readOnly value={token}/><button className="secondary" onClick={()=>setToken('')}>Zatvori</button></div>:
 <form onSubmit={async e=>{e.preventDefault();setBusy(true);setError('');try{const parsed=sensors.split('\n').filter(l=>l.trim()).map(l=>{const p=l.split(',');if(p.length!==2)throw new Error('Svaki red mora biti: ključ,jedinica');const digital=p[1].trim().toLowerCase()==='digital';return {key:p[0].trim(),unit:digital?'':p[1].trim(),digital};});const r=await api<{source_token:string}>(`/api/v1/tenants/${tenant}/devices`,post({name,sensors:parsed},csrf));setToken(r.source_token);setName('');done();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>
 <label htmlFor="name">Naziv uređaja</label><input id="name" required maxLength={120} value={name} onChange={e=>setName(e.target.value)}/><label htmlFor="sensors">Senzori — jedan ključ,jedinica po retku</label><textarea id="sensors" value={sensors} onChange={e=>setSensors(e.target.value)}/><p className="hint">Analogni kanal upiši kao battery_voltage,V, a digitalni kao alarm,digital.</p>{error&&<p role="alert">{error}</p>}<button disabled={busy}>{busy?'Spremanje…':'Spremi uređaj'}</button></form>}</section>;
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
type Sensor=ChannelInfo & {formula?:Formula|null;alarm_priority:number;digital:boolean;id:string;key:string;label:string|null;unit:string};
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
function TypeSelect({value,change}:{value:boolean;change:(v:boolean)=>void}){
 return <select aria-label="Vrsta kanala" value={value?'digital':'analog'} onChange={e=>change(e.target.value==='digital')}><option value="analog">Analogni</option><option value="digital">Digitalni (0/1)</option></select>
}
function Channels({tenant,csrf,device,admin,catalog}:{tenant:string;csrf:string;device:Device;admin:boolean;catalog:Catalog}){
 const [newPriority,setNewPriority]=useState(2);
 const [priority,setPriority]=useState(2);
 const [digital,setDigital]=useState(false),[editDigital,setEditDigital]=useState(false);
 const path='/api/v1/tenants/'+tenant+'/devices/'+device.id+'/sensors';
 const q=useQuery<{sensors:Sensor[]}>({queryKey:['tenant',tenant,'sensors',device.id],queryFn:({signal})=>api(path,{},signal)});
 const [adding,setAdding]=useState(false),[code,setCode]=useState(''),[label,setLabel]=useState(''),[unit,setUnit]=useState(''),[preset,setPreset]=useState(''),[rename,setRename]=useState(''),[newLabel,setNewLabel]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [deleteError,setDeleteError]=useState<{id:string;message:string}|null>(null)
 async function removeChannel(s:Sensor){
  if(busy||!window.confirm('Trajno obrisati kanal „'+nameOf(s)+'” s uređaja „'+device.name+'”?'))return
  setBusy(true);setDeleteError(null)
  try{
   await api(path+'/'+s.id,{method:'DELETE',headers:{'X-CSRF-Token':csrf}})
   if(rename===s.id)setRename('')
   await client.invalidateQueries({queryKey:['tenant',tenant]})
  }catch(e){setDeleteError({id:s.id,message:(e as Error).message})}
  finally{setBusy(false)}
 }
 async function refresh(){await client.invalidateQueries({queryKey:['tenant',tenant,'alarms']});await client.invalidateQueries({queryKey:['tenant',tenant,'series',device.id]});await client.invalidateQueries({queryKey:['tenant',tenant,'campbell-mappings',device.id]});await client.invalidateQueries({queryKey:['tenant',tenant,'sensors',device.id]});await client.invalidateQueries({queryKey:['tenant',tenant,'device',device.id]});}
 return <section><div className="section-title"><h2>Mjerni kanali</h2>{admin&&<button className="secondary" onClick={()=>setAdding(!adding)}>+ Dodaj kanal</button>}</div>
 {q.isPending&&<p>Učitavam kanale…</p>}{q.isError&&<p role="alert">{q.error.message}</p>}
 {admin&&q.data&&<Virtual list={q.data.sensors} create={async body=>{await api(path,post(body,csrf));await refresh()}}/>}
 {q.data?.sensors.map(s=><article key={s.id}><strong>{nameOf(s)}</strong>{s.formula&&<p>ƒ · {expression(s.formula,q.data!.sensors)}</p>}<p>{sourceOf(s)&&sourceOf(s)+' · '}{s.digital?'Digitalni · '+priorities[s.alarm_priority]:'Analogni · '+(s.unit||'bez jedinice')}</p>{admin&&<button className="secondary" onClick={()=>{setPriority(s.alarm_priority);setEditDigital(s.digital);setRename(s.id);setNewLabel(nameOf(s));setError('');}}>Uredi kanal</button>}
 {admin&&<button type="button" className="secondary" style={{color:'#bb2835',background:'#fff1f2',marginInlineStart:6}} disabled={busy} onClick={()=>removeChannel(s)}>Obriši kanal</button>}
 {deleteError?.id===s.id&&<p role="alert">{deleteError.message}</p>}
 {admin&&rename===s.id&&<form onSubmit={async e=>{e.preventDefault();setBusy(true);setError('');try{await api(path+'/'+s.id,{...post({label:newLabel,digital:editDigital,alarm_priority:priority},csrf),method:'PUT'});await refresh();setRename('');}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}><label>Naziv<input required maxLength={120} value={newLabel} onChange={e=>setNewLabel(e.target.value)}/></label>{!s.formula&&<label>Vrsta kanala<TypeSelect value={editDigital} change={setEditDigital}/></label>}{editDigital&&<label>Prikaz alarma<select value={priority} onChange={e=>setPriority(Number(e.target.value))}>{priorities.map((title,n)=><option key={n} value={n}>{title}</option>)}</select></label>}{editDigital&&<p>Vrijednost iznad 0,5 znači aktivno stanje (1). Promjena vrijedi i za povijest.</p>}<button disabled={busy}>Spremi kanal</button><button type="button" className="secondary" onClick={()=>setRename('')}>Odustani</button></form>}</article>)}
 {admin&&adding&&<form onSubmit={async e=>{e.preventDefault();setBusy(true);setError('');try{await api(path,post({key:code,label,unit:digital?'':unit,digital,alarm_priority:newPriority},csrf));await refresh();setAdding(false);setPreset('');setCode('');setLabel('');setUnit('');}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>
 <label>Vrsta kanala<TypeSelect value={digital} change={setDigital}/></label>{digital?<><label>Ključ<input required pattern="[A-Za-z0-9_]{1,64}" value={code} onChange={e=>setCode(e.target.value)}/></label><label>Naziv<input required maxLength={120} value={label} onChange={e=>setLabel(e.target.value)}/></label><p className="hint">Bez jedinice. Iznad 0,5 je 1, inače 0.</p><label>Prikaz alarma<select value={newPriority} onChange={e=>setNewPriority(Number(e.target.value))}>{priorities.map((title,n)=><option key={n} value={n}>{title}</option>)}</select></label></>:<><label>Predložak<select value={preset} onChange={e=>{setPreset(e.target.value);const p=catalog.parameters.find(p=>p.code===e.target.value);if(p){setCode(p.code);setLabel(p.label);setUnit(p.unit);}else{setCode('');setLabel('');setUnit('');}}}><option value="">Ručni unos</option>{catalog.parameters.map(p=><option key={p.code} value={p.code}>{p.label} ({p.unit})</option>)}</select></label>
 <ChannelFields catalog={catalog} code={code} setCode={setCode} label={label} setLabel={setLabel} unit={unit} setUnit={setUnit}/><p className="hint">Ključ i jedinica ostaju nepromjenjivi radi postojećih podataka.</p></>}<button disabled={busy}>Spremi kanal</button></form>}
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
 {q.data.mappings.map(m=><p key={m.external_key}>{m.external_key} → {optionName(sq.data?.sensors.find(s=>s.id===m.sensor_id))}</p>)}</>}
 {admin&&draft!==null&&sq.data&&<form onSubmit={async e=>{e.preventDefault();setBusy(true);setError('');try{await api(path,{...post({mappings:draft},csrf),method:'PUT'});await client.invalidateQueries({queryKey:['tenant',tenant,'communication',device.id]});setDraft(null);}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>
 {draft.map((m,i)=><div key={i}><label>Izvorno polje<input required maxLength={120} value={m.external_key} onChange={e=>setDraft(draft.map((x,j)=>j===i?{...x,external_key:e.target.value}:x))}/></label>
 <label>Mjerni kanal<select required value={m.sensor_id} onChange={e=>setDraft(draft.map((x,j)=>j===i?{...x,sensor_id:e.target.value}:x))}><option value="">Odaberi kanal</option>{sq.data!.sensors.filter(s=>!s.formula).map(s=><option key={s.id} value={s.id}>{optionName(s)}</option>)}</select></label>
 <button type="button" className="secondary" disabled={busy} onClick={()=>setDraft(draft.filter((_,j)=>j!==i))}>Ukloni mapiranje</button></div>)}
 <button type="button" className="secondary" disabled={busy||draft.length>=128} onClick={()=>setDraft([...draft,{external_key:'',sensor_id:''}])}>+ Polje</button><button disabled={busy}>Spremi mapiranje</button><button type="button" className="secondary" disabled={busy} onClick={()=>setDraft(null)}>Odustani</button></form>}
 {error&&<p role="alert">{error}</p>}</section>;
}
type CampbellTable = {
  table_name: string;
  interval_seconds: number;
  initial_records: number;
  selected: boolean;
};
type CampbellProfile = {
  endpoint: string;
  clock_offset_minutes: number;
  has_credentials: boolean;
  timeout_seconds: number;
  pull_enabled: boolean;
};
type SourceField = {name:string; units:string|null; numeric?:boolean|null};
type LinkField = SourceField & {alarm_priority:number;digital:boolean;target:string; label:string; suggested?:boolean};
type Preset = {name:string; config:{tables:CampbellTable[]; timeout_seconds:number; clock_offset_minutes:number;
  channels:{alarm_priority?:number;digital?:boolean;table:string;name:string;unit:string;key:string;label:string|null}[]}};
function CampbellPanel({
  tenant,
  device,
  csrf,
  admin,
}: {
  tenant: string;
  device: Device;
  csrf: string;
  admin: boolean;
}) {
  const path = '/api/v1/tenants/' + tenant + '/devices/' + device.id + '/campbell';
  const key = ['tenant', tenant, 'campbell', device.id];
  const q = useQuery<{
    profile: CampbellProfile | null;
    tables: CampbellTable[];
    runs: { detail:string|null; attempt:string|null; due:string; running:boolean; name: string; status: string | null; time: string | null }[];
  }>({ refetchInterval: 15000, queryKey: key, queryFn: ({ signal }) => api(path, {}, signal) });
  const [draft, setDraft] = useState<CampbellProfile | null>(null),
    [tables, setTables] = useState<CampbellTable[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [username, setUsername] = useState(''),
    [password, setPassword] = useState(''),
    [found, setFound] = useState<string[] | null>(null),
    [fields, setFields] = useState<Record<string, LinkField[]>>({}),
    [discovering, setDiscovering] = useState(false),
    [notice, setNotice] = useState('');
  async function discover(table?: string, test = false) {
    setAction(test ? 'test' : table ? 'fields' : 'list');
    if (!draft || !draft.endpoint.trim()) return;
    setDiscovering(true);
    setError('');
    setNotice('');
    try {
      const r = await api<{ tables?: string[]; fields?: SourceField[] }>(
        path + '/discover',
        post(
          {
            endpoint: draft.endpoint.trim(),
            timeout_seconds: draft.timeout_seconds,
            auth: auth(),
            table: table ?? null,
          },
          csrf,
        ),
        AbortSignal.timeout(40000),
      );
      if (table) {
        const used = new Set((mq.data?.mappings??[]).map(m=>m.key));
        for(const [name,rows] of Object.entries(fields))if(name!==table)for(const row of rows)if(row.target)used.add(row.target);
        const rows=(r.fields??[]).map(f=>{
          const mapped=existing(table,f.name);
          const matches=sensors.filter(c=>c.unit===(f.units??'')&&!used.has(c.key)&&
            [c.label,c.key].some(v=>v?.trim().toLowerCase()===f.name.trim().toLowerCase()));
          const match=matches.length===1&&f.numeric!==false?matches[0]:undefined;
          if(match)used.add(match.key);
          const previous=(Object.hasOwn(fields,table)?fields[table]:[])?.find(x=>x.name===f.name&&(x.units??'')===(f.units??''));
          return {...f,alarm_priority:previous?.alarm_priority??mapped?.alarm_priority??match?.alarm_priority??2,digital:previous?.digital??mapped?.digital??match?.digital??false,target:mapped?.key??(f.numeric===false?'':previous?.target??match?.key??''),
            label:previous?.label??f.name,suggested:!!match&&!previous&&!mapped};
        });
        setFields((old) => ({ ...old, [table]: rows }));
        setNotice('Parametri učitani: ' + (r.fields?.length ?? 0));
      } else if (test) {
        setNotice('Veza je uspješna. Datalogger je odgovorio.');
      } else {
        setFound(r.tables ?? []);
        setNotice('Veza uspješna. Pronađeno tablica: ' + (r.tables?.length ?? 0));
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setDiscovering(false);
    }
  }
  const [templateName,setTemplateName]=useState('');
  const [preset,setPreset]=useState('');
  const sensorQuery=useQuery<{sensors:Sensor[]}>({
    queryKey:['tenant',tenant,'sensors',device.id], enabled:admin,
    queryFn:({signal})=>api('/api/v1/tenants/'+tenant+'/devices/'+device.id+'/sensors',{},signal)
  });
  const sensors=sensorQuery.data?.sensors.filter(s=>!s.formula)??[];
  const mq = useQuery<{
    templates:Preset[];
    mappings: { alarm_priority:number;digital:boolean; table_name: string; field_name: string; sensor_id: string; key: string; unit: string }[];
  }>({
    queryKey: ['tenant', tenant, 'campbell-mappings', device.id],
    queryFn: ({ signal }) => api(path + '/mappings', {}, signal),
  });
  const templates=mq.data?.templates??[];
  const existing=(table:string,name:string)=>mq.data?.mappings.find(m=>m.table_name===table&&m.field_name===name);
  const links=tables.map(t=>({table:t.table_name,fields:(Object.hasOwn(fields,t.table_name)?fields[t.table_name]:[])
    .filter(f=>f.target&&(f.target!==existing(t.table_name,f.name)?.key||f.digital!==existing(t.table_name,f.name)?.digital||f.alarm_priority!==existing(t.table_name,f.name)?.alarm_priority))
    .map(f=>({name:f.name,digital:f.digital,alarm_priority:f.alarm_priority,unit:f.units??'',key:f.target==='+'?null:f.target,label:f.label.trim()||f.name}))}))
    .filter(t=>t.fields.length);
  const total=links.reduce((n,t)=>n+t.fields.length,0);
  function patch(table:string,index:number,change:Partial<LinkField>){
    setFields(old=>({...old,[table]:old[table].map((f,i)=>i===index?{...f,...change,suggested:false}:f)}));
  }
  function applyTemplate(){
    const config=templates.find(t=>t.name===preset)?.config;
    if(!draft||!config)return;
    const rows:Record<string,LinkField[]>=Object.create(null);
    for(const c of config.channels){
      (rows[c.table]??=[]).push({alarm_priority:c.alarm_priority??2,digital:c.digital??false,name:c.name,units:c.unit,target:c.key,label:c.label||c.name});
    }
    const names=new Set(config.tables.map(t=>t.table_name));
    setTables([...tables.filter(t=>!names.has(t.table_name)),...config.tables]);
    setFields({...fields,...rows});setTemplateName('');
    setDraft({...draft,clock_offset_minutes:config.clock_offset_minutes,timeout_seconds:config.timeout_seconds,pull_enabled:false});
    setNotice('Predložak je učitan. Provjeri tablice i kanale, zatim po potrebi uključi PULL i spremi profil.');
  }
  const update = (i: number, patch: Partial<CampbellTable>) =>
    setTables((old) => old.map((t, j) => (i === j ? { ...t, ...patch } : t)));
  const profile = q.data?.profile;
  const [replace, setReplace] = useState(false);
  const saved = !!profile?.has_credentials && profile.endpoint === draft?.endpoint.trim();
  const locked = busy || discovering;
  const auth = () =>
    !draft?.has_credentials
      ? { mode: 'off' }
      : saved && !replace
        ? { mode: 'saved' }
        : { mode: 'replace', username, password };
  const canTest =
    !!draft?.endpoint.trim() &&
    (auth().mode !== 'replace' || !!username.trim()) &&
    draft.timeout_seconds >= 1 &&
    draft.timeout_seconds <= 30;
  const clear = () => {
    setPassword('');
    setUsername('');
    setReplace(false);
    setError('');
    setFound(null);
    setFields({});
    setTemplateName('');setPreset('');
    setNotice('');
  };
  const begin = () => {
    clear();
    setDraft(
      profile ?? {
        endpoint: '',
        clock_offset_minutes: 0,
        has_credentials: false,
        timeout_seconds: 30,
        pull_enabled: false,
      },
    );
    setTables(q.data!.tables.map((t) => ({ ...t })));
  };
  const [message, setMessage] = useState('');
  const [action, setAction] = useState('');
  return (
    <section className="cb">
      <div className="section-title">
        <h2>Campbell Scientific</h2>
        {admin && profile?.pull_enabled && !draft && <button disabled={locked} onClick={async()=>{
          setBusy(true);setMessage('')
          try{
            await api(path,post({},csrf))
            setMessage('Dohvat je zakazan. Status se osvježava svakih 15 sekundi.')
            await q.refetch()
          }catch(e){setMessage((e as Error).message)}finally{setBusy(false)}
        }}>Dohvati sada</button>}
        {admin && q.data && !draft && (
          <button
            onClick={() => {
              setMessage('');
              begin();
            }}
          >
            {profile ? 'Uredi profil' : 'Postavi vezu'}
          </button>
        )}
      </div>
      {q.isPending && <p>Učitavam profil…</p>}
      {q.isError && <p role="alert">{q.error.message}</p>}
      {message && !draft && <p role="status">{message}</p>}
      {!draft && profile && (
        <>
          <div className="facts">
            <div>
              Odredište<strong>{profile.endpoint}</strong>
            </div>
            <div>
              HTTP autentikacija<strong>{profile.has_credentials ? 'Spremljena' : 'Isključena'}</strong>
            </div>
            <div>
              UTC pomak<strong>{profile.clock_offset_minutes} min</strong>
            </div>
            <div>
              Timeout<strong>{profile.timeout_seconds} s</strong>
            </div>
            <div>
              Automatski PULL<strong>{profile.pull_enabled ? 'Uključen' : 'Isključen'}</strong>
            </div>
          </div>
          {!!q.data?.tables.length && (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Tablica</th>
                    <th>Interval</th>
                    <th>Kanali</th>
                    <th>Stanje</th>
                    <th>Zadnji pokušaj</th><th>Zadnji uspješan dohvat</th><th>Sljedeći pokušaj</th>
                  </tr>
                </thead>
                <tbody>
                  {q.data.tables.map((t) => {
                    const run = q.data.runs.find((r) => r.name === t.table_name);
                    const count = mq.data?.mappings.filter((m) => m.table_name === t.table_name).length;
                    return (
                      <tr key={t.table_name}>
                        <td>{t.table_name}</td>
                        <td>{t.interval_seconds} s</td>
                        <td>{count ?? '—'}</td>
                        <td>
                          {!t.selected ? (
                            'Pauzirano'
                          ) : count === 0 ? (
                            'Poveži kanale'
                          ) : !profile.pull_enabled ? (
                            'Isključeno'
                          ) : run?.running ? (
                            'Dohvat u tijeku'
                          ) : run?.status === 'partial' ? (
                            <b>Neispravne vrijednosti</b>
                          ) : run?.status === 'error' ? (
                            <b>Dohvat nije uspio</b>
                          ) : run?.status === 'empty' ? (
                            'Nema novih zapisa'
                          ) : run?.status === 'ok' ? (
                            'Uspješno'
                          ) : (
                            'Čeka dohvat'
                          )}
                          {profile.pull_enabled && t.selected && !!count && run?.detail && <div style={{maxWidth:320,whiteSpace:'normal'}}>{run.detail}</div>}
                          {admin && profile.pull_enabled && t.selected && !!count && run && !run.running &&
                            (run.status==='error'||run.status==='empty') &&
                            <button className="secondary" disabled={locked} onClick={async()=>{
                              if(!window.confirm('Ponovno uskladiti '+device.name+' / '+t.table_name+'? Sljedeći dohvat kreće od zadnjih '+t.initial_records+' zapisa. Stariji nepreuzeti zapisi mogu ostati izostavljeni. Spremljena povijest ostaje.'))return
                              setBusy(true);setMessage('')
                              try{
                                await api(path,post({resync_table:t.table_name},csrf))
                                setMessage('Zakazano ponovno usklađivanje tablice '+t.table_name+'.')
                                await q.refetch()
                              }catch(e){setMessage((e as Error).message)}finally{setBusy(false)}
                            }}>Uskladi tablicu</button>}
                        </td>
                        <td>{run?.attempt ? new Date(run.attempt).toLocaleString('hr-HR') : '—'}</td>
                        <td>{run?.time ? new Date(run.time).toLocaleString('hr-HR') : '—'}</td>
                        <td>{!profile.pull_enabled||!t.selected||!count||!run?.due||run.running?'—':
                          Date.parse(run.due)<Date.now()-60000?<b>Kasni · provjeri worker</b>:new Date(run.due).toLocaleString('hr-HR')}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      {!draft && q.data && !profile && (
        <p>Veza još nije postavljena. Za početak pripremi IP adresu ili DNS naziv i port dataloggera.</p>
      )}
      {admin && draft && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (locked || !canTest) return;
            if(templateName.trim()&&templates.some(t=>t.name===templateName.trim())&&!confirm('Zamijeniti postojeći predložak organizacije?'))return;
            const stay = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'continue';
            if (
              q.data?.tables.some((t) => !tables.some((a) => a.table_name === t.table_name)) &&
              !confirm(
                'Uklanjanjem ili preimenovanjem tablice brišu se i njezine veze s kanalima. Nastaviti?',
              )
            )
              return;
            setBusy(true);
            setError('');
            try {
              const { endpoint, clock_offset_minutes, timeout_seconds, pull_enabled } = draft;
              await api(path, {
                ...post(
                  {
                    endpoint: endpoint.trim(),
                    clock_offset_minutes,
                    timeout_seconds,
                    pull_enabled,
                    auth: auth(),
                    channels:links,template_name:templateName.trim()||null,
                    tables,
                  },
                  csrf,
                ),
                method: 'PUT',
              });
              await Promise.all([client.invalidateQueries({ queryKey: key }), mq.refetch()]);
              await Promise.all([client.invalidateQueries({queryKey:['tenant',tenant,'series',device.id]}),sensorQuery.refetch(),client.invalidateQueries({queryKey:['tenant',tenant,'device',device.id]})]);
              setTemplateName('');
              if (stay) {
                setPassword('');
                setUsername('');
                setReplace(false);
                setDraft({ ...draft, endpoint: endpoint.trim() });
                setNotice('Profil je spremljen. Učitaj parametre i odaberi kanale.');
              } else {
                clear();
                setDraft(null);
                setMessage('Profil je spremljen. '+(total?'Povezano polja: '+total+'. ':'')+(templateName.trim()?'Predložak je spremljen.':''));
              }
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <fieldset disabled={locked}>
            <legend>Veza s dataloggerom</legend>
            {templates.length>0&&<div className="preset"><label>Predložak organizacije<select value={preset} onChange={e=>setPreset(e.target.value)}>
            <option value="">Odaberi predložak…</option>{templates.map(t=><option key={t.name} value={t.name}>{t.name} · {t.config.tables.length} tablica · {t.config.channels.length} kanala</option>)}</select></label>
            <button type="button" className="secondary" disabled={!preset} onClick={applyTemplate}>Primijeni predložak</button></div>}
            {(mq.isError||sensorQuery.isError)&&<p role="alert">Učitavanje kanala ili predložaka nije uspjelo.</p>}
            <div className="conn">
              <label>
                IP / DNS naziv i port
                <input
                  required
                  placeholder="sample.ddns.net:8010"
                  maxLength={259}
                  value={draft.endpoint}
                  onChange={(e) => {
                    setPassword('');setUsername('');setReplace(false);setFound(null);setNotice('');
                    setDraft({ ...draft, endpoint: e.target.value });
                  }}
                />
              </label>
              <label>
                UTC pomak (min)
                <input
                  required
                  type="number"
                  min={-840}
                  max={840}
                  value={draft.clock_offset_minutes}
                  onChange={(e) => setDraft({ ...draft, clock_offset_minutes: Number(e.target.value) })}
                />
              </label>
              <label>
                Timeout (1–30 s)
                <input
                  required
                  type="number"
                  min={1}
                  max={30}
                  value={draft.timeout_seconds || ''}
                  onChange={(e) => setDraft({ ...draft, timeout_seconds: Number(e.target.value) })}
                />
              </label>
            </div>
            <label>
              <input
                type="checkbox"
                checked={draft.has_credentials}
                onChange={(e) => {
                  setPassword('');setUsername('');setReplace(false);
                  setDraft({ ...draft, has_credentials: e.target.checked });
                }}
              />
              HTTP autentikacija
            </label>
            {!draft.has_credentials && profile?.has_credentials && (
              <p className="warning">Spremanjem ćeš izbrisati pristupne podatke.</p>
            )}
            {draft.has_credentials &&
              (saved && !replace ? (
                <div className="actions">
                  Pristupni podaci su spremljeni.
                  <button type="button" className="secondary" onClick={() => setReplace(true)}>
                    Promijeni podatke
                  </button>
                </div>
              ) : (
                <>
                  {profile?.has_credentials && !saved && (
                    <p className="warning">Adresa je promijenjena. Unesi podatke za novo odredište.</p>
                  )}
                  <div className="grid">
                    <label>
                      Korisničko ime
                      <input
                        required
                        autoComplete="off"
                        placeholder="anonymous"
                        maxLength={256}
                        value={username}
                        onChange={(e) => {
                          setUsername(e.target.value);
                          setNotice('');
                        }}
                      />
                    </label>
                    <label>
                      Lozinka (opcionalno)
                      <input
                        type="password"
                        autoComplete="new-password"
                        maxLength={1024}
                        value={password}
                        onChange={(e) => {
                          setPassword(e.target.value);
                          setNotice('');
                        }}
                      />
                    </label>
                  </div>
                  {saved && (
                    <button type="button" className="secondary" onClick={()=>{setReplace(false);setPassword('');setUsername('')}}>
                      Zadrži spremljene podatke
                    </button>
                  )}
                </>
              ))}
            <p className="hint">
              Dostupne su samo javne IPv4 adrese i DNS nazivi koji na njih upućuju. HTTP ne šifrira promet.
              Koristi pouzdanu mrežu ili VPN.
            </p>
            <div className="actions">
              <button
                type="button"
                className="secondary"
                disabled={!canTest}
                onClick={() => void discover(undefined, true)}
              >
                {discovering && action === 'test' ? 'Provjeravam…' : 'Testiraj vezu'}
              </button>
              <button type="button" disabled={!canTest} onClick={() => void discover()}>
                {discovering && action === 'list' ? 'Tražim tablice…' : 'Otkrij tablice'}
              </button>
            </div>
            {notice && <p role="status">{notice}</p>}
            {error && <p role="alert">{error}</p>}
          </fieldset>
          <fieldset disabled={locked}>
            <legend>Tablice i mjerni kanali</legend>
            {found && (
              <div>
                <h3>Pronađene tablice</h3>
                {found.length === 0 && <p>Nema tablica.</p>}
                {found.map((name) => (
                  <label key={name}>
                    <input
                      type="checkbox"
                      checked={tables.some((t) => t.table_name === name)}
                      disabled={
                        busy ||
                        discovering ||
                        (!tables.some((t) => t.table_name === name) && tables.length >= 32)
                      }
                      onChange={(e) => {
                        if (e.target.checked)
                          setTables((old) => [
                            ...old,
                            { table_name: name, interval_seconds: 600, initial_records: 3, selected: true },
                          ]);
                        else setTables((old) => old.filter((t) => t.table_name !== name));
                      }}
                    />
                    {name}
                  </label>
                ))}
              </div>
            )}
            {tables.map((t, i) => (
              <div className="trow" key={i}>
                <div className="conn">
                  <label>
                    Naziv tablice
                    <input
                      required
                      pattern="[A-Za-z0-9_]+"
                      maxLength={64}
                      value={t.table_name}
                      onChange={(e) => update(i, { table_name: e.target.value })}
                    />
                  </label>
                  <label>
                    Interval (s)
                    <input
                      required
                      type="number"
                      min={10}
                      max={604800}
                      value={t.interval_seconds}
                      onChange={(e) => update(i, { interval_seconds: Number(e.target.value) })}
                    />
                  </label>
                  <label>
                    Početni broj zapisa
                    <input
                      required
                      type="number"
                      min={1}
                      max={1000}
                      value={t.initial_records}
                      onChange={(e) => update(i, { initial_records: Number(e.target.value) })}
                    />
                  </label>
                </div>
                <label>
                  <input
                    type="checkbox"
                    checked={t.selected}
                    onChange={(e) => update(i, { selected: e.target.checked })}
                  />{' '}
                  Uključi tablicu u PULL
                </label>
                <button
                  type="button"
                  className="secondary"
                  disabled={busy || discovering || !t.table_name}
                  onClick={() => void discover(t.table_name)}
                >
                  {discovering && action === 'fields' ? 'Učitavam…' : 'Učitaj parametre'}
                </button>
                {Object.hasOwn(fields,t.table_name)&&<div className="linkGrid">
                  <div className="actions">
                  <button type="button" className="secondary" onClick={()=>setFields(old=>({...old,[t.table_name]:old[t.table_name].map(f=>f.target||f.numeric!==true?f:{...f,target:'+'})}))}>Dodaj sve brojčane kao nove</button>
                  <button type="button" className="secondary" onClick={()=>setFields(old=>({...old,[t.table_name]:old[t.table_name].map(f=>({...f,target:existing(t.table_name,f.name)?.key??'',alarm_priority:existing(t.table_name,f.name)?.alarm_priority??2,digital:existing(t.table_name,f.name)?.digital??false,suggested:false}))}))}>Poništi odabir</button>
                  </div>
                  <p className="hint">Za alarm odaberi Digitalni (0/1). Vrijednosti iznad 0,5 daju 1. Analogni kanali zadržavaju jedinicu uređaja.</p>
                  <table><thead><tr><th>Polje</th><th>Vrsta kanala</th><th>Jedinica</th><th>Mjerni kanal</th><th>Naziv / stanje</th></tr></thead>
                  <tbody>{fields[t.table_name].map((f,i)=>{
                    const mapped=existing(t.table_name,f.name);
                    const options=sensors.filter(c=>(mapped?.key===c.key||(c.digital===f.digital&&(f.digital||c.unit===(f.units??''))))&&(!mq.data?.mappings.some(m=>m.key===c.key)||mapped?.key===c.key));
                    const custom=f.target&&f.target!=='+'&&!sensors.some(c=>c.key===f.target);
                    return <tr key={f.name}><td>{f.name}</td><td><TypeSelect value={f.digital} change={digital=>patch(t.table_name,i,{digital,target:mapped?.key??'+'})}/>{f.digital&&<select aria-label={'Prioritet za '+f.name} value={f.alarm_priority} onChange={e=>patch(t.table_name,i,{alarm_priority:Number(e.target.value)})}>{priorities.map((title,n)=><option key={n} value={n}>{title}</option>)}</select>}</td><td>{f.digital?'—':f.units||'—'}</td>
                    <td><select aria-label={'Kanal za '+f.name} disabled={f.numeric===false} value={f.target} onChange={e=>patch(t.table_name,i,{target:e.target.value,alarm_priority:sensors.find(c=>c.key===e.target.value)?.alarm_priority??f.alarm_priority})}>
                    {!mapped&&<option value="">Preskoči</option>}
                    <option value="+">+ Novi kanal</option>
                    {custom&&<option value={f.target}>+ Iz predloška · {f.label}</option>}
                    {options.map(c=><option key={c.key} value={c.key}>{optionName(c)}</option>)}
                    {f.target&&f.target!=='+'&&!custom&&!options.some(c=>c.key===f.target)&&<option value={f.target}>Nedostupan kanal · {readable(f.target)}</option>}
                    </select></td>
                    <td>{f.numeric===false?'Nije brojčano':f.target==='+'||custom?<input maxLength={120} aria-label={'Naziv za '+f.name} value={f.label} onChange={e=>patch(t.table_name,i,{label:e.target.value})}/>:mapped?.key===f.target?'Povezano':f.suggested?'Predloženo':f.target?'Poveži':f.numeric==null?'Provjeri tip':'—'}</td></tr>
                  })}</tbody></table>
                </div>}
                <button
                  type="button"
                  className="secondary"
                  disabled={discovering}
                  onClick={() => setTables((old) => old.filter((_, j) => i !== j))}
                >
                  Ukloni tablicu
                </button>
              </div>
            ))}
            <button
              type="button"
              className="secondary"
              disabled={tables.length >= 32 || busy}
              onClick={() =>
                setTables((old) => [
                  ...old,
                  { table_name: '', interval_seconds: 600, initial_records: 3, selected: true },
                ])
              }
            >
              + Dodaj tablicu
            </button>
          </fieldset>
          <label>
            <input
              type="checkbox"
              disabled={locked}
              checked={draft.pull_enabled}
              onChange={(e) => setDraft({ ...draft, pull_enabled: e.target.checked })}
            />
            Automatski PULL
          </label>
          <p className="hint">
            Dohvat počinje nakon spremanja, samo za uključene tablice s povezanim mjernim kanalima.
          </p>
          <label>Spremi i kao predložak organizacije (opcionalno)
          <input disabled={locked} maxLength={120} placeholder="npr. CR310 · Bova" value={templateName} onChange={e=>setTemplateName(e.target.value)}/></label>
          <p className="hint">Predložak sadrži tablice, intervale, UTC pomak, timeout i povezane kanale. Adresa, vjerodajnice i mjerenja ostaju na uređaju.</p>
          <div className="actions save">
            {total>0&&<strong>Za povezivanje: {total}</strong>}
            {error&&<span role="alert">{error}</span>}
            <button disabled={locked || !canTest}>{busy ? 'Spremam…' : 'Spremi profil'}</button>
            {tables.length > 0 && (
              <button value="continue" className="secondary" disabled={locked || !canTest}>
                Spremi i nastavi s kanalima
              </button>
            )}
            <button
              type="button"
              className="secondary"
              disabled={locked}
              onClick={() => {
                clear();
                setDraft(null);
              }}
            >
              Zatvori bez spremanja
            </button>
          </div>
        </form>
      )}
      {admin && q.data?.profile && !draft && (
        <button
          className="secondary"
          disabled={busy}
          onClick={async () => {
            if (
              !window.confirm(
                'Ukloniti Campbell konfiguraciju i spremljene pristupne podatke? Mjerenja ostaju.',
              )
            )
              return;
            setBusy(true);
            setError('');
            try {
              await api(path, { method: 'DELETE', headers: { 'X-CSRF-Token': csrf } });
              setMessage('Profil je uklonjen.');
              await Promise.all([client.invalidateQueries({ queryKey: key }), mq.refetch()]);
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          Ukloni profil
        </button>
      )}
      {mq.data && mq.data.mappings.length > 0 && (
        <div>
          <h3>Povezani mjerni kanali</h3>
          <table>
            <thead>
              <tr>
                <th>Tablica</th>
                <th>Parametar</th>
                <th>Jedinica</th>
              </tr>
            </thead>
            <tbody>
              {mq.data.mappings.map((m) => (
                <tr key={m.sensor_id}>
                  <td>{m.table_name}</td>
                  <td>{m.field_name} → {sensors.find(c=>c.id===m.sensor_id)?.label||m.field_name}</td>
                  <td>{m.digital?'Digitalni · 0/1':m.unit}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!draft && error && <p role="alert">{error}</p>}
    </section>
  );
}
function Board({member,csrf,account}:{member:Member;csrf:string;account:(settings?:React.ReactNode)=>React.ReactNode}){
 const tenant=member.tenant_id,admin=member.role==='tenant_admin';
 const [page,setPage]=useState<Page>('overview'),[selected,setSelected]=useState(''),[adding,setAdding]=useState(false),[tab,setTab]=useState<'values'|'settings'|'channels'|'rules'|'communication'>('values');
 const q=useQuery<{devices:Device[];limit:number}>({enabled:member.role!=='viewer',queryKey:['tenant',tenant,'devices'],queryFn:({signal})=>api('/api/v1/tenants/'+tenant+'/devices',{},signal),refetchInterval:30000});
 const sq=useQuery<{sites:Site[]}>({enabled:member.role!=='viewer',queryKey:['tenant',tenant,'sites'],queryFn:({signal})=>api('/api/v1/tenants/'+tenant+'/sites',{},signal)});
 const cq=useQuery<Catalog>({enabled:member.role!=='viewer',queryKey:['tenant',tenant,'catalog'],queryFn:({signal})=>api('/api/v1/tenants/'+tenant+'/catalog',{},signal)});
 const device=q.data?.devices.find(d=>d.id===selected);
 const openDevice=(id:string)=>{setSelected(id);setTab('values');setPage('devices');setAdding(false);};
 const [detail,select]=useState(''),[filter,setFilter]=useState(''),[location,setLocation]=useState('');
 const go=(next:Page)=>{setPage(next);setSelected('');select('');setAdding(false);setFilter('');setLocation('');window.scrollTo(0,0)};
 const feed=useAlarmFeed(tenant,api,csrf,member.role==='viewer',admin);
 const path='/api/v1/tenants/'+tenant+'/display'
 const queryKey=['tenant',tenant,'display']
 const display=useQuery({queryKey,queryFn:({signal})=>api<Partial<Config>>(path,{},signal),refetchInterval:60000})
 const config={...defaults,...display.data}
 const appearance=useAppearance(tenant,config.skin)
 return <Display.Provider value={config}><Menu account={close=>account(<>{appearance.selector}{admin?<><button onClick={()=>{close();go('members')}}>Korisnici</button><button onClick={()=>{close();go('display')}}>Prilagodba prikaza</button></>:null}</>)} org={member.name} count={feed.active.length} page={page} go={go} viewer={member.role==='viewer'}/>
 <AlarmStrip feed={feed} open={()=>go('alarms')}/>
 {display.isError&&<p role="alert">Dohvat postavki prikaza nije uspio. <button onClick={()=>display.refetch()}>Pokušaj ponovno</button></p>}
 {admin&&page==='members'&&<Administration tenant={tenant} name={member.name} request={api} send={(path,data)=>api<void>(path,post(data,csrf))} back={()=>go('overview')}/>}
 {admin&&page==='display'&&display.data&&<DisplayEditor preview={appearance.setPreview} tenant={tenant} config={config} load={()=>api<DeviceChannel[]>(path+'/channels')} save={async (value,colorOnly)=>{
 await client.cancelQueries({queryKey,exact:true})
 if(colorOnly){
  const saved=await api<Partial<Config>>(path,{...post({color:value.color},csrf),method:'PATCH'})
  client.setQueryData(queryKey,saved)
 }else{
  await api(path,{...post(value,csrf),method:'PUT'})
  client.setQueryData(queryKey,value)
 }
 }} back={()=>go('overview')}/>}
 {['overview','fleet','objects','alarms','compare','map'].includes(page)?<Monitor csrf={admin?csrf:undefined} feed={feed} tenant={tenant} request={api} page={page} go={go} selected={detail} select={select} filter={filter} setFilter={setFilter} location={location} setLocation={setLocation} manage={admin?id=>{openDevice(id);setTab('settings')}:undefined}/>:<>
 {[q,sq,cq].filter(x=>x.isError).map((x,i)=><p key={i} role="alert">{x.error?.message}</p>)}
 {page==='sites'&&sq.data&&<Sites tenant={tenant} csrf={csrf} admin={admin} sites={sq.data.sites}/>}
 {page==='catalog'&&cq.data&&<CatalogPanel tenant={tenant} csrf={csrf} admin={admin} catalog={cq.data}/>}
 {page==='devices'&&!device&&<><section><div className="section-title"><h2>Registar uređaja</h2>{admin&&<button onClick={()=>setAdding(!adding)}>{adding?'Zatvori':'+ Dodaj uređaj'}</button>}</div>{q.isPending&&<p>Učitavam uređaje…</p>}{q.data?.devices.length===0&&<p>Nema registriranih uređaja.</p>}<div className="table-scroll"><table><thead><tr><th>Naziv</th><th>Proizvođač / model</th><th>Lokacija</th><th></th></tr></thead><tbody>{q.data?.devices.map(d=><tr key={d.id}><td>{d.name}</td><td>{[d.manufacturer,d.model].filter(Boolean).join(' / ')||'—'}</td><td>{sq.data?.sites.find(s=>s.id===d.site_id)?.name??'—'}</td><td><button className="secondary" onClick={()=>openDevice(d.id)}>Detalji</button></td></tr>)}</tbody></table></div></section>{adding&&admin&&<Create tenant={tenant} csrf={csrf} done={()=>void client.invalidateQueries({queryKey:['tenant',tenant,'devices']})}/>}</>}
 {page==='devices'&&device&&<><section><button className="secondary" onClick={()=>setSelected('')}>← Svi uređaji</button><h2 className="device-heading">{device.name}</h2><p>{[device.manufacturer,device.model].filter(Boolean).join(' · ')||'Udaljeni uređaj'}</p><nav className="navigation subtabs">{([['values','Mjerenja'],['settings','Podaci uređaja'],['channels','Mjerni kanali'],['rules','Alarmi'],['communication','Komunikacija']] as const).map(([id,label])=><button key={id} className={tab===id?'active':''} onClick={()=>setTab(id)}>{label}</button>)}</nav></section>
 {tab==='values'&&<Values key={device.id} tenant={tenant} device={device}/>}
 {tab==='settings'&&sq.data&&<DeviceMetadata key={device.id} tenant={tenant} csrf={csrf} device={device} sites={sq.data.sites} admin={admin}/>}
 {tab==='rules'&&<AlarmRules key={device.id} tenant={tenant} device={device.id} admin={admin} request={api} send={data=>post(data,csrf)}/>}
 {tab==='channels'&&cq.data&&<Channels key={device.id} tenant={tenant} csrf={csrf} device={device} admin={admin} catalog={cq.data}/>}
 {tab==='communication'&&<><CampbellPanel key={'campbell-'+device.id} tenant={tenant} device={device} csrf={csrf} admin={admin}/><CommunicationPanel key={'communication-'+device.id} tenant={tenant} device={device} csrf={csrf} admin={admin}/></>}</>}
 </>} </Display.Provider>;
}
function App(){
 const [platform,setPlatform]=useState(false)
 const [tenant,setTenant]=useState(''),[error,setError]=useState('');
 const me=useQuery<Me|null>({queryKey:['me'],queryFn:async({signal})=>{const r=await fetch('/api/v1/auth/me',{signal,credentials:'same-origin'});if(r.status===401)return null;if(!r.ok)throw new Error('Poslužitelj nije dostupan.');return r.json();},refetchInterval:60000});
 const active=me.data?.memberships.find(m=>m.tenant_id===tenant)??me.data?.memberships[0];
 async function completeLogin(){
  await client.cancelQueries({queryKey:['me']});
  const response=await fetch('/api/v1/auth/me',{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(15000)});
  if(response.status===401)throw new Error('Prijava je prihvaćena, ali sesija nije dostupna. Provjeri dopuštenje kolačića za ovu adresu.');
  if(!response.ok)throw new Error('Provjera sesije nije uspjela ('+response.status+').');
  const data:Me=await response.json();
  if(!data.user||!Array.isArray(data.memberships))throw new Error('Poslužitelj je vratio neispravan odgovor sesije.');
  client.removeQueries({queryKey:['tenant']});setPlatform(false);setTenant('');client.setQueryData(['me'],data);
 }
 function refresh(){client.removeQueries({queryKey:['tenant']});client.setQueryData(['me'],null);setTenant('');void client.invalidateQueries({queryKey:['me']});}
 const account=(settings?:React.ReactNode)=>me.data?(<section className="toolbar"><div><strong>{me.data.user.email}</strong><p className="hint">{active?roles[active.role]:'Nema članstva'}</p></div><div><label htmlFor="tenant">Organizacija</label><select id="tenant" value={active?.tenant_id??''} onChange={e=>{void client.cancelQueries({queryKey:['tenant']});client.removeQueries({queryKey:['tenant']});setTenant(e.target.value);}}>{me.data.memberships.map(m=><option key={m.tenant_id} value={m.tenant_id}>{m.name}</option>)}</select></div>{me.data.superadmin&&<button onClick={()=>setPlatform(true)}>Organizacije</button>}{settings}<button className="secondary" onClick={async()=>{setError('');try{await api('/api/v1/auth/logout',post({},me.data!.user.csrf_token));refresh();}catch(e){setError((e as Error).message);}}}>Odjava</button>{error&&<p role="alert">{error}</p>}</section>):null;
 const management=me.data?.superadmin&&(platform||!active)
 return <main className={active||management?"signed":""}><header><div className="mark">M</div><div><h1>Marivect</h1><p>Nadzor udaljene opreme</p></div><span className="badge">0.22.1</span></header>
 {me.isPending?<section role="status">Provjeravam sesiju…</section>:me.isError?<section role="alert">{me.error.message}<button onClick={()=>void me.refetch()}>Pokušaj ponovno</button></section>:!me.data?<Login done={completeLogin}/>:
 <>{management?<><div className="platformBar"><strong>Marivect · {me.data.user.email}</strong>
 <button className="secondary" onClick={async()=>{try{await api('/api/v1/auth/logout',post({},me.data!.user.csrf_token));refresh()}catch(e){setError((e as Error).message)}}}>Odjava</button>{error&&<p role="alert">{error}</p>}</div>
 <Administration name="Marivect" request={api} back={active?()=>setPlatform(false):undefined} send={async(path,data)=>{await api(path,post(data,me.data!.user.csrf_token));setPlatform(true);await me.refetch()}}/></>:active?<Board key={active.tenant_id} member={active} csrf={me.data.user.csrf_token} account={account}/>:account()}</>}
 <footer>Marivect 0.22.1 · Nadzor udaljene opreme</footer></main>;
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><QueryClientProvider client={client}><App/></QueryClientProvider></React.StrictMode>);
