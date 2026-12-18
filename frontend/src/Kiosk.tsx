import {useEffect,useRef,useState} from 'react'
import {useQuery} from '@tanstack/react-query'
import {MonitorPlay,ChevronLeft,ChevronRight,Pause,Play,X,Maximize2} from 'lucide-react'
import type {Device,Props,Channel} from './Monitor'
import type {Feed} from './Alarms'
import {Scada} from './Scada'
import './kiosk.css'

type Inputs=Props & {monitorFailed:boolean;devices:Device[];feed:Feed;states:Record<Device['state'],string>;onRun:(active:boolean)=>void}
function Screen({tenant,request,d}:{d:Device}&Props){
 const q=useQuery({queryKey:['tenant',tenant,'device',d.id],queryFn:({signal})=>request<{measurements:Channel[]}>('/api/v1/tenants/'+tenant+'/devices/'+d.id+'/latest',{},signal),refetchInterval:15000})
 const frame=useRef<HTMLDivElement>(null)
 useEffect(()=>{
  const box=frame.current!
  function fit(){
   const board=box.querySelector<HTMLElement>('.scBoard')
   if(!board)return
   const height=board.offsetHeight
   const scale=Math.min((box.clientWidth-6)/840,(box.clientHeight-6)/height,Math.max(1,(box.clientWidth-6)/1280))
   if(scale<=0||!Number.isFinite(scale))return
   board.style.width=Math.floor((box.clientWidth-6)/scale)+'px'
   board.style.transform='scale('+scale+')'
   board.parentElement!.style.height=Math.ceil(height*scale)+2+'px'
  }
  const resize=new ResizeObserver(fit)
  const changes=new MutationObserver(fit)
  resize.observe(box)
  changes.observe(box,{childList:true,subtree:true,attributes:true,attributeFilter:['class']})
  fit()
  return ()=>{resize.disconnect();changes.disconnect()}
 },[q.dataUpdatedAt])
 return <div ref={frame} className="tvScreen">
 {q.isPending?<p>Učitavam mjerenja…</p>:q.isError?<p role="alert">Mjerenja nisu dostupna. Ponovni pokušaj slijedi automatski.</p>:
 <Scada tenant={tenant} request={request} device={d.id} channels={q.data.measurements} period={d.period} stale={!d.last||d.state==='delayed'||d.state==='stale'}/>}
 </div>
}

export default function Kiosk({monitorFailed,devices,tenant,feed,request,states,onRun}:Inputs){
 const dialog=useRef<HTMLDialogElement>(null)
 const ownsFull=useRef(false)
 const storage='marivect.tv.'+tenant
 const [ids,select]=useState<string[]>([])
 const [seconds,interval]=useState(30)
 const [running,run]=useState(false),[paused,pause]=useState(false)
 const [index,show]=useState(0)
 const list=ids.map(id=>devices.find(d=>d.id===id)).filter((d):d is Device=>!!d)
 const count=list.length
 const d=list[index%Math.max(1,count)]
 function open(){
  let selected=devices.map(d=>d.id)
  try{
   const saved=JSON.parse(localStorage.getItem(storage)||'null')
   const valid=selected.filter(id=>saved?.ids?.includes(id))
   if(valid.length)selected=valid
   if([5,10,15,30,60,120,300].includes(saved?.seconds))interval(saved.seconds)
  }catch{}
  select(selected);dialog.current?.showModal()
 }
 async function fullscreen(){
  if(document.fullscreenElement||!document.fullscreenEnabled)return
  try{
   ownsFull.current=true
   await document.documentElement.requestFullscreen()
   if(!dialog.current?.open&&document.fullscreenElement)await document.exitFullscreen()
  }catch{ownsFull.current=false}
 }
 function start(){
  try{localStorage.setItem(storage,JSON.stringify({ids,seconds}))}catch{}
  show(0);pause(false);run(true);onRun(true);void fullscreen()
 }
 function close(){
  dialog.current?.close();run(false);onRun(false)
  if(ownsFull.current&&document.fullscreenElement)void document.exitFullscreen().catch(()=>{})
  ownsFull.current=false
 }
 useEffect(()=>()=>{
  if(ownsFull.current&&document.fullscreenElement)void document.exitFullscreen().catch(()=>{})
 },[])
 useEffect(()=>{
  if(!running||paused||count<2)return
  const timer=setTimeout(()=>show(i=>(i+1)%count),seconds*1000)
  return ()=>clearTimeout(timer)
 },[running,paused,count,index,seconds])
 function step(delta:number){if(count)show(i=>(i+delta+count)%count)}
 const alarm=feed.escalated[0]??feed.active[0]
 const here=feed.active.filter(a=>a.device===d?.id).length
 return <>
 <button disabled={!devices.length} onClick={open}><MonitorPlay size={16}/> TV prikaz</button>
 <dialog ref={dialog} aria-label="TV prikaz" className={'tvPanel'+(running?' live':'')} onCancel={e=>{e.preventDefault();close()}}
 onKeyDown={e=>{
  if(!running)return
  if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();step(e.key==='ArrowRight'?1:-1)}
  if(e.code==='Space'&&count>1){e.preventDefault();if(!e.repeat)pause(v=>!v)}
 }}>
 {!running?<div className="tvSetup">
  <h2>TV prikaz</h2>
  <div className="tvBar"><label>Promijeni objekt nakon <select value={seconds} onChange={e=>interval(+e.target.value)}>
   {[5,10,15,30,60,120,300].map(s=><option key={s} value={s}>{s<60?s+' s':s/60+' min'}</option>)}
  </select></label>
  <button onClick={()=>select(count===devices.length?[]:devices.map(d=>d.id))}>{count===devices.length?'Poništi odabir':'Odaberi sve'}</button></div>
  <p>Za stalni prikaz jedne sheme odaberi samo jedan objekt.</p>
  <div className="tvList">{devices.map(item=><label key={item.id}>
   <input type="checkbox" checked={ids.includes(item.id)} onChange={e=>select(e.target.checked?[...ids,item.id]:ids.filter(id=>id!==item.id))}/>
   <span>{item.name}<small>{item.site}</small></span><small>{states[item.state]}</small>
  </label>)}</div>
  <div className="tvBar"><button onClick={close}>Odustani</button><button disabled={!count} onClick={start}>Pokreni · {count}</button></div>
 </div>:<>
 <div className="tvBar">
  <div className="tvName"><b>{d?.name??'Nema odabranih objekata'}</b><small>{d?.site}</small></div>
  {d&&<div><b>{monitorFailed?'Status prijama nije dostupan':states[d.state]}</b><small>Zadnji prijam · {d.last?new Date(d.last).toLocaleString('hr-HR'):'—'}</small></div>}
  {count>1&&<div className="tvControls">
   <button aria-label="Prethodni objekt" onClick={()=>step(-1)}><ChevronLeft/></button>
   <span>{index%count+1} / {count}</span>
   <button aria-label={paused?'Nastavi':'Pauziraj'} onClick={()=>pause(!paused)}>{paused?<Play/>:<Pause/>}</button>
   <button aria-label="Sljedeći objekt" onClick={()=>step(1)}><ChevronRight/></button>
  </div>}
  {document.fullscreenEnabled&&<button className="tvExpand" aria-label="Cijeli zaslon" onClick={fullscreen}><Maximize2/></button>}
  <button onClick={close}><X size={18}/> Izlaz</button>
 </div>
 <div className={'tvAlarms'+(feed.failed||alarm?' danger':'')} role="status">
 {feed.failed?'Alarmi se ne osvježavaju':feed.loading?'Provjeravam alarme…':alarm?
 <><strong>Aktivni · {feed.active.length} &nbsp; Eskalirani · {feed.escalated.length} &nbsp; Na objektu · {here}</strong>
 <span>{alarm.name} — {alarm.label}</span></>:'Nema aktivnih alarma'}
 </div>
 {count>1&&<div className="tvTime">{paused?'Rotacija pauzirana':<i key={d.id} style={{animationDuration:seconds+'s'}}/>}</div>}
 {d&&<Screen key={d.id} d={monitorFailed?{...d,state:'stale'}:d} tenant={tenant} request={request}/>}
 </>}
 </dialog>
 </>
}
