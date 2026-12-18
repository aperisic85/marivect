import Kiosk from './Kiosk'
import React,{useContext,useState} from 'react'
import {useQuery} from '@tanstack/react-query'
import type {Device,Props} from './Monitor'
import type {Feed} from './Alarms'
import {Display,deviceRules} from './Display'
import {nameOf,optionName,type ChannelInfo} from './channelNames'
import './fleet.css'

type Reading=ChannelInfo & {device:string;priority:number;value:number|null;time:string|null}
type Column={name:string;key:string;overrides:Record<string,string>}
type Snapshot={columns:Column[]|null;readings:Reading[]}
type Inputs=Props & {monitorFailed:boolean;devices:Device[];states:Record<Device['state'],string>;counts:Map<string,number>;feed:Feed;open:(d:Device)=>void;suspended:boolean}

function cell(r:Reading|undefined,d:Device,precision?:number|null){
 if(!r)return <td title="Kanal nije povezan">—</td>
 if(r.value==null||!r.time)return <td title={optionName(r)}>Bez mjerenja</td>
 const old=d.period && Date.now()-Date.parse(r.time)>3000*d.period
 const fmt=precision??3
 return <td title={optionName(r)+' · '+new Date(r.time).toLocaleString('hr-HR')}>
  <strong className={r.digital && r.value===1 && r.priority>0?'flBad':''}>
   {r.digital?r.value:r.value.toLocaleString('hr-HR',{minimumFractionDigits:precision??0,maximumFractionDigits:fmt})}
  </strong> {!r.digital&&r.unit}
  {old?<small className="flWarn">Staro mjerenje</small>:null}
 </td>
}

export default function Fleet({monitorFailed,tenant,request,devices,states,counts,csrf,feed,open,suspended}:Inputs){
 const [tv,setTv]=useState(false)
 const cfg=useContext(Display)
 const path='/api/v1/tenants/'+tenant+'/fleet'
 const q=useQuery({queryKey:['tenant',tenant,'fleet'],queryFn:({signal})=>request<Snapshot>(path,{},signal),enabled:!suspended&&!tv,refetchInterval:15000})
 const [search,find]=useState(''),[mode,filter]=useState('all')
 const [draft,edit]=useState<Column[]|null>(null),[device,choose]=useState('')
 const [saving,busy]=useState(false),[error,fail]=useState('')
 if(!q.data)return q.isError?<button onClick={()=>q.refetch()}>Pregled nije dostupan · Pokušaj ponovno</button>:<p>Učitavam mjerenja…</p>
 const byDevice=new Map<string,Map<string,Reading>>()
 const common=new Map<string,{r:Reading;n:number}>()
 for(const r of q.data.readings){
  if(!byDevice.has(r.device))byDevice.set(r.device,new Map())
  byDevice.get(r.device)!.set(r.key,r)
  const group=common.get(r.key)
  if(group)group.n++
  else common.set(r.key,{r,n:1})
 }
 const choices=[...common.values()].sort((a,b)=>b.n-a.n||nameOf(a.r).localeCompare(nameOf(b.r),'hr'))
 const defaults=choices.slice(0,5).map(({r}):Column=>({name:nameOf(r).slice(0,48),key:r.key,overrides:{}}))
 const columns=draft??q.data.columns??defaults
 const unknown=feed.failed||feed.loading
 const visible=devices.filter(d=>[d.name,d.site,d.model].join(' ').toLowerCase().includes(search.trim().toLowerCase())
  && (mode==='all'||(mode==='alarm'?counts.has(d.id):d.state!=='receiving')))
 visible.sort((a,b)=>(counts.get(b.id)??0)-(counts.get(a.id)??0)||a.name.localeCompare(b.name,'hr'))
 function patch(i:number,change:Partial<Column>){edit(columns.map((c,j)=>i===j?{...c,...change}:c))}
 function move(i:number,to:number){
  const next=columns.slice()
  next.splice(to,0,...next.splice(i,1))
  edit(next)
 }
 async function save(){
  if(!csrf||!draft)return
  busy(true);fail('')
  try{
   const next=draft.map(c=>({name:c.name.trim(),key:common.has(c.key)?c.key:'',
    overrides:Object.fromEntries(Object.entries(c.overrides).filter(([id])=>devices.some(d=>d.id===id)).map(([id,k])=>[id,byDevice.get(id)?.has(k)?k:'']))}))
   await request(path,{method:'PUT',headers:{'X-CSRF-Token':csrf,'Content-Type':'application/json'},body:JSON.stringify(next)})
   edit(null);await q.refetch()
  }catch(e){fail(e instanceof Error?e.message:'Spremanje nije uspjelo.')}
  finally{busy(false)}
 }
 return <section className="fleet">
  <div className="flBar"><div><h2>SCADA · Svi objekti</h2>
   <small>{visible.length} od {devices.length} objekata · Mjerenja osvježena u {new Date(q.dataUpdatedAt).toLocaleTimeString('hr-HR')}</small></div>
   {!draft&&<Kiosk monitorFailed={monitorFailed} tenant={tenant} request={request} devices={devices} states={states} feed={feed} onRun={setTv}/>}
   {csrf&&!draft&&<button onClick={()=>{edit(columns);choose(devices[0]?.id??'');fail('')}}>Uredi stupce</button>}
  </div>
  {(monitorFailed||q.isError)&&<p className="flBad" role="alert">Prekinuto osvježavanje. Prikazane su zadnje poznate vrijednosti.</p>}
  {unknown&&<p role="status">{feed.failed?'Alarmi se ne osvježavaju.':'Učitavam alarme…'}</p>}
  {draft&&csrf&&<fieldset disabled={saving} className="flEdit">
   <div className="flBar"><b>Stupci organizacije · {draft.length}/12</b>
    <label>Iznimke za objekt <select value={device} onChange={e=>choose(e.target.value)}>
     {devices.map(d=><option key={d.id} value={d.id}>{d.name} · {d.site||'Bez lokacije'}</option>)}
    </select></label>
   </div>
   <p>Zajednički kanal vrijedi za sve uređaje s istim ključem. Promijeni objekt za uređivanje njegovih iznimki. Tablica prikazuje promjene prije spremanja.</p>
   {draft.map((c,i)=><div className="flRow" key={i}>
    <label>Naziv stupca<input maxLength={48} value={c.name} onChange={e=>patch(i,{name:e.target.value})}/></label>
    <label>Zajednički kanal<select value={c.key} onChange={e=>patch(i,{key:e.target.value})}>
     <option value="">Bez zajedničkog kanala</option>
     {choices.map(({r,n})=><option key={r.key} value={r.key}>{optionName(r)} ({n})</option>)}
    </select></label>
    <label>Kanal objekta<select disabled={!device} value={c.overrides[device]??'*'} onChange={e=>{
     const overrides={...c.overrides}
     if(e.target.value==='*')delete overrides[device]
     else overrides[device]=e.target.value
     patch(i,{overrides})
    }}>
     <option value="*">Koristi zajednički</option><option value="">Prazno</option>
     {Array.from(byDevice.get(device)?.values()??[]).map(r=><option key={r.key} value={r.key}>{optionName(r)}</option>)}
    </select></label>
    <div><button title="Pomakni ulijevo" disabled={!i} onClick={()=>move(i,i-1)}>←</button>
     <button title="Pomakni udesno" disabled={i===draft.length-1} onClick={()=>move(i,i+1)}>→</button>
     <button title="Ukloni stupac" onClick={()=>edit(draft.filter((_,j)=>i!==j))}>×</button></div>
   </div>)}
   {error&&<p role="alert">{error}</p>}
   <div className="flBar"><button disabled={draft.length>=12} onClick={()=>edit([...draft,{name:'',key:'',overrides:{}}])}>+ Dodaj stupac</button>
    <button onClick={()=>edit(null)}>Odustani</button>
    <button disabled={draft.some(c=>!c.name.trim())} onClick={save}>{saving?'Spremam…':'Spremi za organizaciju'}</button>
   </div>
  </fieldset>}
  <div className="flBar"><input aria-label="Pretraži objekte" placeholder="Objekt, lokacija ili model" value={search} onChange={e=>find(e.target.value)}/>
   <select aria-label="Filtriraj objekte" value={mode} onChange={e=>filter(e.target.value)}>
    <option value="all">Svi objekti</option><option value="alarm">Aktivni alarmi</option><option value="comm">Bez redovitog prijma</option>
   </select>
  </div>
  <div className="flScroll"><table><thead><tr><th>Objekt</th><th>Alarmi</th><th>Komunikacija</th>
   {columns.map((c,i)=><th key={i}>{c.name||'Novi stupac'}</th>)}</tr></thead>
   <tbody>{visible.map(d=>{
    const rules=deviceRules(cfg,d.id)
    return <tr key={d.id} onClick={()=>open(d)}>
     <td><button onClick={e=>{e.stopPropagation();open(d)}}>{d.name} ›</button><small>{d.site}</small></td>
     <td>{unknown?'Nepoznato':counts.has(d.id)?<b className="flBad">{counts.get(d.id)} aktivno</b>:'0'}</td>
     <td><b className={d.state==='receiving'?'flOk':d.state==='stale'?'flBad':'flWarn'}>{states[d.state]}</b>
      <small>{d.last&&new Date(d.last).toLocaleString('hr-HR')}</small></td>
     {columns.map((c,i)=>{
      const key=c.overrides[d.id]??c.key
      return <React.Fragment key={i}>{cell(byDevice.get(d.id)?.get(key),d,rules.find(r=>r.key===key)?.decimals)}</React.Fragment>
     })}
    </tr>
   })}</tbody></table>
   {!visible.length&&<p>Nema objekata za ovaj odabir.</p>}
  </div>
 </section>
}
