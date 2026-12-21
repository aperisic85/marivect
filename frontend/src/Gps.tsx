import {useState} from 'react'
import {useQueryClient} from '@tanstack/react-query'
import type {Device,Props,Channel} from './Monitor'
import {optionName} from './channelNames'

export type Config={north:string;east:string;anchor_lat:number;anchor_lon:number;radius:number;metres:number|null;stamp:string|null;stale:boolean}
export function position(d:Device){
 const g=d.gps
 if(!g)return ''
 if(g.metres==null)return 'Čekam GPS poziciju'
 return (g.stale?'Zastarjela pozicija · ':'')+g.metres.toFixed(1)+' m / '+g.radius+' m · '+(g.metres>g.radius?'Izvan zone':'Unutar zone')
}
export default function Gps({d,channels,tenant,request,csrf}:Props&{d:Device;channels:Channel[]}){
 const g=d.gps
 const client=useQueryClient()
 const [busy,wait]=useState(false),[error,fail]=useState('')
 const [lat,setLat]=useState(String(g?.anchor_lat??d.site_lat??''))
 const [lon,setLon]=useState(String(g?.anchor_lon??d.site_lon??''))
 const [north,N]=useState(g?.north??''),[east,E]=useState(g?.east??'')
 const [radius,R]=useState(String(g?.radius??30))
 async function save(remove=false){
  if(!csrf||busy)return
  if(g&&!confirm(remove?'Isključiti GPS nadzor i vratiti položaj lokacije?':'Ponovno procijeniti zonu? Trenutačni GPS alarm bit će zatvoren.'))return
  wait(true);fail('')
  try{
   await request('/api/v1/tenants/'+tenant+'/devices/'+d.id+'/gps',{method:'PUT',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},body:JSON.stringify(remove?null:{north,east,anchor_lat:Number(lat),anchor_lon:Number(lon),radius:Number(radius)})})
   await Promise.all(['monitor','alarms'].map(k=>client.invalidateQueries({queryKey:['tenant',tenant,k]})))
  }catch(e){fail((e as Error).message)}finally{wait(false)}
 }
 return <section className="card pad">
 <h3>GPS i zona sidrišta</h3>
 {g?<><strong style={{color:g.stale?'var(--amber)':(g.metres??0)>g.radius?'var(--alert)':'var(--success)'}}>{position(d)}</strong>
 <p>Sidrište · {g.anchor_lat}, {g.anchor_lon}</p>
 {g.stamp&&<p>Zadnja valjana pozicija · {d.lat?.toFixed(6)}, {d.lon?.toFixed(6)} · {new Date(g.stamp).toLocaleString('hr-HR')}</p>}</>:<p>GPS nadzor nije uključen. Karta koristi položaj lokacije ako postoji.</p>}
 {csrf&&<form onSubmit={e=>{e.preventDefault();void save()}}>
 <p>Odaberi dva analogna kanala u decimalnim stupnjevima s istim vremenom mjerenja. Izlazak iz kruga pokreće kritični alarm.</p>
 <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,210px),1fr))',gap:12}}>
 {(['Latitude · širina','Longitude · dužina']).map((label,i)=><label key={label} style={{minWidth:0}}>{label}
 <select required value={i?east:north} onChange={e=>(i?E:N)(e.target.value)}>
 <option value="">Odaberi kanal</option>
 {channels.filter(c=>!c.digital).map(c=><option key={c.key} value={c.key} disabled={c.key===(i?north:east)}>{optionName(c)}</option>)}
 </select></label>)}
 <label>Širina sidrišta (°)<input type="number" step="any" min="-90" max="90" required value={lat} onChange={e=>setLat(e.target.value)}/></label>
 <label>Dužina sidrišta (°)<input type="number" step="any" min="-180" max="180" required value={lon} onChange={e=>setLon(e.target.value)}/></label>
 <label>Radijus (m)<input type="number" min="1" max="100000" required value={radius} onChange={e=>R(e.target.value)}/></label>
 </div>
 <div className="line" style={{marginTop:16,flexWrap:'wrap',gap:8}}>
 <button disabled={busy||north===east}>{busy?'Spremam…':g?'Spremi zonu':'Uključi GPS nadzor'}</button>
 {g&&<button type="button" className="btn" disabled={busy} onClick={()=>save(true)}>Isključi GPS nadzor</button>}
 </div>{error&&<p role="alert">{error}</p>}
 </form>}
 </section>
}
