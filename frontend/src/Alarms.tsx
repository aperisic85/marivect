import {useEffect,useRef,useState} from 'react'
import {useQuery} from '@tanstack/react-query'
import {BellRing,CheckCheck,ChevronRight,Clock3,History,RefreshCw,ShieldCheck,TriangleAlert} from 'lucide-react'
import './alarms.css'

type EventRow={kind:string;trip:number|null;unit:string|null;note:string|null;muted:string|null;id:string;device:string;name:string;site:string|null;label:string;priority:number;start:string;end:string|null;reason:string|null;ack:string|null;by:string|null;last:string|null;stale:boolean}
type RequestFn=<T>(path:string,options?:RequestInit,signal?:AbortSignal)=>Promise<T>
export const priorities=['Samo stanje','Upozorenje','Alarm','Kritično']
const stamp=(v:string|null)=>v?new Date(v).toLocaleString('hr-HR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'}):'—'
function elapsed(e:EventRow){
 const s=Math.floor(((e.end?Date.parse(e.end):Date.now())-Date.parse(e.start))/1000)
 if(s<0)return 'Provjeri sat'
 if(s<60)return s+' s'
 if(s<3600)return Math.floor(s/60)+' min'
 if(s<86400)return Math.floor(s/3600)+' h '+Math.floor(s%3600/60)+' min'
 return Math.floor(s/86400)+' d '+Math.floor(s%86400/3600)+' h'
}
const muted=(e:EventRow)=>!!e.muted&&Date.parse(e.muted)>Date.now()
function tone(ctx:AudioContext,critical:boolean){
 const wave=ctx.createOscillator(),gain=ctx.createGain(),t=ctx.currentTime
 wave.frequency.value=critical?920:660
 gain.gain.setValueAtTime(0,t)
 gain.gain.linearRampToValueAtTime(0.055,t+0.02)
 gain.gain.exponentialRampToValueAtTime(0.0001,t+0.42)
 wave.connect(gain);gain.connect(ctx.destination);wave.start(t);wave.stop(t+0.45)
}
export function useAlarmFeed(tenant:string,request:RequestFn,csrf:string,viewer:boolean){
 const path='/api/v1/tenants/'+tenant+'/alarms'
 const q=useQuery({queryKey:['tenant',tenant,'alarms'],queryFn:({signal})=>request<{events:EventRow[]}>(path,{},signal),refetchInterval:10000,refetchOnWindowFocus:'always'})
 const [busy,setBusy]=useState(''),[error,setError]=useState('')
 const events=q.data?.events??[]
 const audio=useRef<AudioContext|null>(null)
 const [sound,enable]=useState(false)
 useEffect(()=>()=>{void audio.current?.close();audio.current=null},[])
 async function toggleSound(){
  setError('')
  if(sound){enable(false);return}
  try{
   const ctx=audio.current??new AudioContext()
   audio.current=ctx
   await ctx.resume()
   enable(true)
   tone(ctx,false)
  }catch{setError('Preglednik ne dopušta zvuk.')}
 }
 const audible=events.filter(e=>!e.end&&!e.ack&&!muted(e))
 const signature=audible.map(e=>e.id+':'+e.priority).join(',')
 useEffect(()=>{
  if(!sound||!signature||q.isError)return
  const play=()=>{if(audio.current)tone(audio.current,signature.includes(':3'))}
  play()
  const timer=window.setInterval(play,15000)
  return ()=>clearInterval(timer)
 },[sound,signature,q.isError])
 async function ack(id:string){
   const note=window.prompt('Komentar uz potvrdu alarma (neobavezno, do 500 znakova)','')
   if(note===null)return
   if(note.length>500){setError('Komentar može imati do 500 znakova.');return}
   setBusy(id);setError('')
   try{await request(path+'/'+id+'/ack',{method:'POST',headers:{'X-CSRF-Token':csrf,'Content-Type':'application/json'},body:JSON.stringify({note})})}
   catch(e){setError((e as Error).message)}
   finally{await q.refetch();setBusy('')}
 }
 return {sound,toggleSound,events,active:events.filter(e=>!e.end),pending:events.filter(e=>!e.ack),viewer,ack,busy,error,loading:q.isPending,failed:q.isError,updated:q.dataUpdatedAt,reload:()=>q.refetch()}
}
export type Feed=ReturnType<typeof useAlarmFeed>
export function AlarmStrip({feed:f,open}:{feed:Feed;open:()=>void}){
 const urgent=f.active.filter(e=>e.priority===3).length
 const state=f.failed?'offline':f.active.length?'danger':f.pending.length?'waiting':'normal'
 const Icon=f.failed?TriangleAlert:f.loading?RefreshCw:state==='normal'?ShieldCheck:BellRing
 return <button className={'alarmStrip '+state} onClick={open}>
 <Icon size={19}/><strong aria-live="polite">{f.loading?'Učitavam alarme…':f.failed?'Alarmi se ne osvježavaju':f.active.length?'Aktivni alarmi · '+f.active.length:'Nema aktivnih alarma'}</strong>
 {!f.loading&&<>{urgent>0&&<b>Kritično · {urgent}</b>}<span>Nepotvrđeno · {f.pending.length}</span></>}
 <small>{f.updated?'Zadnja provjera '+new Date(f.updated).toLocaleTimeString('hr-HR'):''}</small><ChevronRight size={16}/></button>
}
export function AlarmPanel({feed:f,device,full,open,all}:{feed:Feed;device?:string;full?:boolean;open:(id:string)=>void;all:()=>void}){
 const [mode,setMode]=useState('open'),[term,setTerm]=useState(''),[level,setLevel]=useState(0)
 const scope=f.events.filter(e=>!device||e.device===device)
 const tabs=[['open','Za praćenje'],['active','Aktivni'],['pending','Nepotvrđeni'],['closed','Povijest']]
 const match=(e:EventRow,key:string)=>key==='active'?!e.end:key==='pending'?!e.ack:key==='closed'?!!e.end:!e.end||!e.ack
 const rows=scope.filter(e=>match(e,mode)&&(!level||level===e.priority)&&[e.label,e.kind,e.name,e.site,e.by,e.note].join(' ').toLowerCase().includes(term.toLowerCase().trim()))
 if(mode==='closed')rows.sort((a,b)=>Date.parse(b.end!)-Date.parse(a.end!))
 if(device&&!rows.length&&!f.failed)return null
 return <div className={'alarmPanel '+(full?'full':'')}>
 <div className="aHead"><h2><BellRing size={18}/>{full?'Alarmi i događaji':device?'Alarmi objekta':'Prioritetni alarmi'} <span>{rows.length}</span></h2>
 {full&&<button className={f.sound?'soundOn':''} aria-pressed={f.sound} onClick={f.toggleSound}>{f.sound?'Isključi zvuk':'Uključi zvuk'}</button>}
 {full?<button onClick={f.reload}><RefreshCw size={15}/> Osvježi</button>:<button onClick={all}>Svi alarmi <ChevronRight size={15}/></button>}</div>
 {full&&<><div className="aTabs">{tabs.map(([id,label])=><button key={id} aria-pressed={id===mode} onClick={()=>setMode(id)}>{id==='closed'&&<History size={15}/>}{label} <strong>{scope.filter(e=>match(e,id)).length}</strong></button>)}</div>
 <div className="aFilters"><input type="search" aria-label="Pretraži alarme" placeholder="Objekt, lokacija, alarm ili operater…" value={term} onChange={e=>setTerm(e.target.value)}/><select aria-label="Prioritet" value={level} onChange={e=>setLevel(Number(e.target.value))}><option value={0}>Svi prioriteti</option>{[3,2,1].map(n=><option key={n} value={n}>{priorities[n]}</option>)}</select></div></>}
 {f.failed&&<p role="alert">Provjera nije uspjela. Prikazani podaci mogu biti zastarjeli.</p>}
 {f.error&&<p role="alert">{f.error}</p>}
 {f.loading?<p>Učitavanje…</p>:!rows.length&&!f.failed?<p className="aEmpty"><ShieldCheck size={20}/>{full?'Nema događaja za odabrani prikaz.':'Nema aktivnih ni nepotvrđenih alarma.'}</p>:null}
 {rows.length>0&&<div className="aGrid aLegend"><span>Prioritet</span><span>Alarm i objekt</span><span>Početak / trajanje</span><span>Stanje</span><span>Potvrda</span></div>}
 {(full||device?rows:rows.slice(0,6)).map(e=><div key={e.id} className={'aGrid aRow p'+e.priority+(e.end?' ended':'')+(e.ack?' seen':'')}>
 <div><span className="aLevel">{priorities[e.priority]}</span></div>
 <div><strong>{e.kind&&e.kind!=='digital'&&e.kind!=='offline'?e.kind+' · ':''}{e.label}</strong>{e.trip!=null&&<small>Pri aktivaciji · {e.trip.toLocaleString('hr-HR',{maximumSignificantDigits:6})} {e.unit}</small>}{!e.end&&muted(e)&&<small>Zvuk utišan do {stamp(e.muted)}</small>}{device?<small>{e.name}</small>:<button className="aLink" onClick={()=>open(e.device)}>{e.name}{e.site?' · '+e.site:''} <ChevronRight size={13}/></button>}</div>
 <div><time title={new Date(e.start).toLocaleString('hr-HR')}>{stamp(e.start)}</time><small><Clock3 size={12}/> {elapsed(e)}</small></div>
 <div><strong className="aState">{!e.end?'Aktivan':e.reason==='level'?'Promjena razine':e.reason==='disabled'?'Isključen u postavkama':'Normaliziran'}</strong><small>{e.end?stamp(e.end):e.kind==='offline'?'Zadnji prijam '+stamp(e.last):e.stale?'Zastario prijam':'Uzorak '+stamp(e.last)}</small></div>
 <div>{e.ack?<><span className="confirmed"><CheckCheck size={15}/> Potvrđeno</span><small title={new Date(e.ack).toLocaleString('hr-HR')}>{e.by} · {stamp(e.ack)}</small>{e.note&&<span className="aNote">{e.note}</span>}</>:f.viewer?<strong>Nepotvrđeno</strong>:<button className="aAck" disabled={!!f.busy||f.failed} onClick={()=>f.ack(e.id)}>{f.busy===e.id?'Potvrđujem…':'Potvrdi'}</button>}</div>
 </div>)}
 {full&&<p className="aFoot">Potvrda bilježi operatera i vrijeme. Potvrda ne zatvara alarm. Zvuk vrijedi za ovu sesiju i ponavlja se svakih 15 s za aktivne nepotvrđene alarme. Prikaz uključuje sve otvorene i nepotvrđene događaje te zadnjih 200 završenih i potvrđenih.</p>}
 </div>
}
