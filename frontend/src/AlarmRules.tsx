import {useState,type FormEvent} from 'react'
import {useQuery,useQueryClient} from '@tanstack/react-query'

type Limits={ll:number|null;lo:number|null;hi:number|null;hh:number|null;hysteresis:number;delay:number}
type Rules={channels:{id:string;name:string;unit:string;table:string|null;limits:Limits|null;value:number|null}[];options:{timeout:number;muted:string|null}|null}
type Props={tenant:string;device:string;admin:boolean;request:<T>(path:string,options?:RequestInit,signal?:AbortSignal)=>Promise<T>;send:(body:unknown)=>RequestInit}
const bands=[['ll','LO-LO · kritično'],['lo','LO · nisko'],['hi','HI · visoko'],['hh','HI-HI · kritično']] as const

export function AlarmRules({tenant,device,admin,request,send}:Props){
 const client=useQueryClient()
 const path='/api/v1/tenants/'+tenant+'/devices/'+device+'/alarm-rules'
 const q=useQuery({queryKey:['tenant',tenant,'alarm-rules',device],queryFn:({signal})=>request<Rules>(path,{},signal)})
 const [selected,select]=useState(''),[busy,wait]=useState(false),[error,fail]=useState(''),[notice,show]=useState('')
 const rows=q.data?.channels??[]
 const current=rows.find(c=>c.id===selected)??rows[0]
 const options=q.data?.options
 const muted=options?.muted&&Date.parse(options.muted)>Date.now()?options.muted:null
 async function save(data:unknown){
  wait(true);fail('');show('')
  try{
   await request(path,{...send(data),method:'PUT'})
   await Promise.all([q.refetch(),client.invalidateQueries({queryKey:['tenant',tenant,'alarms']})])
   show('Postavke su spremljene.')
  }catch(err){fail((err as Error).message)}finally{wait(false)}
 }
 function thresholds(e:FormEvent<HTMLFormElement>){
  e.preventDefault()
  const form=new FormData(e.currentTarget)
  const limits=Object.fromEntries([...bands.map(([k])=>k),'hysteresis','delay'].map(k=>[k,form.get(k)===''?null:Number(form.get(k))]))
  const values=bands.map(([k])=>limits[k]).filter((n):n is number=>n!=null)
  if(!values.length||values.some((v,i)=>i>0&&v-values[i-1]<=(limits.hysteresis??0))){
   show('');return fail('Unesi barem jedan prag. Pragovi moraju rasti od LO-LO do HI-HI, uz razmak veći od histereze.')
  }
  if(current.limits&&!confirm('Promjena pravila zatvara aktivni analogni alarm ovog kanala. Nastaviti?'))return
  void save({action:'set',sensor:current.id,limits})
 }
 if(q.isPending)return <p>Učitavam pravila…</p>
 if(q.isError)return <p role="alert">{q.error.message}</p>
 return <section className="ruleEditor">
 <h2>Alarmi uređaja</h2>
 {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
 <h3>Analogna mjerenja · {rows.filter(c=>c.limits).length} pravila</h3>
 {current?<><label>Mjerni kanal<select disabled={busy} value={current.id} onChange={e=>{select(e.target.value);fail('');show('')}}>{rows.map(c=><option key={c.id} value={c.id}>{c.limits?'● ':''}{[c.name,c.table,c.unit].filter(Boolean).join(' · ')}</option>)}</select></label>
 <form key={current.id+JSON.stringify(current.limits)} onSubmit={thresholds}>
 <fieldset disabled={!admin||busy}>
 <p>{current.limits?'Praćenje uključeno':'Bez pravila'} · Zadnja vrijednost pri učitavanju {current.value??'—'} {current.unit}</p>
 <div className="limitFields">{bands.map(([k,label])=><label key={k}>{label}<input type="number" step="any" name={k} placeholder="Isključeno" defaultValue={current.limits?.[k]??''}/></label>)}</div>
 <div className="limitFields"><label>Histereza {current.unit}<input required type="number" min={0} step="any" name="hysteresis" defaultValue={current.limits?.hysteresis??0}/></label>
 <label>Odgoda (s)<input required type="number" min={0} max={604800} name="delay" defaultValue={current.limits?.delay??0}/></label></div>
 <p className="hint">Prazan prag je isključen. Pravilo vrijedi od sljedećeg mjerenja. Odgodu potvrđuje novi uzorak nakon isteka zadanog vremena.</p>
 {admin&&<><button>Spremi pragove</button>{current.limits&&<button type="button" className="secondary" onClick={()=>{if(confirm('Isključiti pravilo i zatvoriti aktivni alarm kanala?'))void save({action:'disable',sensor:current.id})}}>Isključi pravilo</button>}</>}
 </fieldset></form></>:<p>Uređaj nema analognih kanala.</p>}
 <h3>Prekid komunikacije</h3>
 <form onSubmit={e=>{e.preventDefault();const seconds=Number(new FormData(e.currentTarget).get('seconds'));if(seconds===(options?.timeout??0))return;void save({action:'link',seconds})}}>
 <fieldset disabled={!admin||busy}><label>Alarm nakon izostanka prijama (s)<input key={options?.timeout} type="number" min={0} max={604800} required name="seconds" defaultValue={options?.timeout??0}/></label>
 <p className="hint">0 isključuje praćenje. Najmanje 10 sekundi. Novi zapis uređaja automatski zatvara alarm. Promjena intervala zatvara dosadašnji alarm.</p>
 {admin&&<button>Spremi interval alarma</button>}</fieldset></form>
 <h3>Održavanje</h3>
 <p>{muted?'Zvuk utišan do '+new Date(muted).toLocaleString('hr-HR'):'Nema aktivnog utišavanja'}. Alarmi ostaju vidljivi i bilježe se.</p>
 {admin&&[30,60,240,0].map(minutes=><button key={minutes} className="secondary" disabled={busy} onClick={()=>save({action:'mute',minutes})}>{minutes?'Utišaj '+minutes+' min':'Prekini utišavanje'}</button>)}
 </section>
}
