import {useEffect,useRef,useState,type PointerEvent} from 'react'
import {useQuery,useQueryClient} from '@tanstack/react-query'
import {BatteryCharging,RadioTower,Server,Power,PlugZap,Box,Fan,Thermometer,Droplets,Type,CircleDot,Minus,ArrowUpDown,Sun,Battery,Lightbulb,ToggleLeft,Gauge,Radio,Activity,GripVertical,Maximize2,Minimize2,Trash2,Undo2,Redo2,Copy,Link2} from 'lucide-react'
import {nameOf,optionName,type ChannelInfo} from './channelNames'
import './scada.css'

const kinds={background:'Pozadina',image:'Simbol',solar:'Solarni panel',battery:'Baterija',beacon:'Pomorsko svjetlo',lamp:'Svjetiljka',switch:'Prekidač',gauge:'Instrument',status:'Indikator',value:'Mjerenje',charger:'Regulator punjenja',inverter:'Inverter',generator:'Agregat',radio:'Antena',logger:'Datalogger',pump:'Pumpa',fuse:'Osigurač',thermometer:'Temperatura',level:'Razina',text:'Tekst',junction:'Spoj',horizontal:'Vodoravni vod',vertical:'Okomiti vod'}
const icons={background:Box,image:Box,solar:Sun,battery:Battery,beacon:RadioTower,lamp:Lightbulb,switch:ToggleLeft,gauge:Gauge,status:Radio,value:Activity,charger:BatteryCharging,inverter:PlugZap,generator:Power,radio:RadioTower,logger:Server,pump:Fan,fuse:Box,thermometer:Thermometer,level:Droplets,text:Type,junction:CircleDot,horizontal:Minus,vertical:ArrowUpDown}
type Kind=keyof typeof kinds
const groups:Record<string,Kind[]>={
 'Oprema':['battery','solar','charger','inverter','generator','beacon','lamp','switch','fuse','radio','logger','pump'],
 'Prikazi':['gauge','status','value','thermometer','level'],
 'Crtanje':['text','junction','horizontal','vertical']
}
const off='#16a34a',on='#dc2626'
type Band={from:number;color:string}
type Item={drive?:string;threshold?:number;cycle?:number;invert?:boolean;height?:number;angle?:number;group?:string;image?:string;flow?:string;bands?:Band[];off_color?:string;on_color?:string;id:number;kind:Kind;label:string;key:string;extra?:string[];x:number;y:number;width:number;min:number;max:number;source:number|null}
type Signal=ChannelInfo & {value:number|null;observed_at:string|null;alarm_priority:number}
type Props={period:number|null;tenant:string;device:string;channels:Signal[];stale:boolean;csrf?:string;request:<T>(path:string,options?:RequestInit,signal?:AbortSignal)=>Promise<T>}
const h=(n:Item)=>n.height??1
const inside=(n:Item)=>n.x>=0&&n.y>=0&&n.x+n.width<=5.00001&&n.y+h(n)<=8.00001
const free=(all:Item[],n:Item)=>inside(n)&&!all.some(a=>a.kind!=='background'&&a.id!==n.id&&a.y<n.y+h(n)&&n.y<a.y+h(a)&&a.x<n.x+n.width&&n.x<a.x+a.width)
const center=(n:Item)=>[(n.x+n.width/2)*200,(n.y+h(n)/2)*160]
const round=(v:number)=>Math.round(v*1000)/1000
const adjust=(all:Item[],n:Item,changes:Partial<Item>)=>all.map(a=>{
 if(a.id===n.id)return {...a,...changes}
 if(n.group&&a.group===n.group)return {...a,x:round(a.x+(changes.x??n.x)-n.x),y:round(a.y+(changes.y??n.y)-n.y)}
 return a
})
async function raster(file:File,bg:boolean){
 if(!['image/png','image/svg+xml','image/jpeg','image/webp'].includes(file.type)||file.size>6*1024*1024)throw Error('Odaberi PNG, SVG, WebP ili JPEG do 6 MB.')
 const img=new Image(),src=URL.createObjectURL(file)
 try{
  img.src=src;await img.decode()
  const scale=Math.min(1,(bg?1600:400)/Math.max(img.naturalWidth,img.naturalHeight))
  const canvas=document.createElement('canvas')
  canvas.width=Math.max(1,Math.round(img.naturalWidth*scale))
  canvas.height=Math.max(1,Math.round(img.naturalHeight*scale))
  canvas.getContext('2d')!.drawImage(img,0,0,canvas.width,canvas.height)
  return canvas.toDataURL('image/webp',0.9)
 }finally{URL.revokeObjectURL(src)}
}

const equipment=(n:Item)=>groups.Oprema.includes(n.kind)
const drawing=(n:Item)=>groups.Crtanje.includes(n.kind)
const scaled=(n:Item)=>['gauge','level','thermometer'].includes(n.kind)
const bindings=(n:Item)=>n.key?[n.key,...n.extra??[]]:[]
const renderNumber=(c:Signal)=>c.value==null?'—':c.value.toLocaleString('hr-HR',{maximumFractionDigits:4})+' '+c.unit
const dynamic=(n:Item)=>['beacon','lamp','pump','generator','solar','battery'].includes(n.kind)
function EquipmentIcon({n,value,size}:{n:Item;value:number|null;size:number}){
 const Icon=n.kind==='pump'||n.kind==='generator'&&n.drive?Fan:icons[n.kind]
 const charge=n.kind==='battery'
 const light=n.kind==='lamp'||n.kind==='beacon'
 const signed=(value??0)*(n.invert?-1:1)
 const direction=value==null?null:signed>(n.threshold??0)?1:charge&&signed<-(n.threshold??0)?-1:0
 const active=!!direction
 const state=direction==null?'Bez svježeg podatka':charge?(direction===1?'Punjenje':direction===-1?'Pražnjenje':'Mirovanje'):active?'Uključeno':'Isključeno'
 const color=direction==null?'var(--text2)':direction===-1?'#e98723':active?(light?'#eab308':'var(--success)'):'var(--text2)'
 const shape=n.kind==='beacon'?<svg width={size} height={size} viewBox="0 0 40 40" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
 <path d="M10 37h20M14 37l3-19h6l3 19M13 18h14M15 8l5-4 5 4zM16 8v10h8V8M15 27l10 4"/>
 <circle cx="20" cy="13" r="3" fill="currentColor"/>
 {active&&<path className="scBeam" d="M12 12L1 8v10l11-4M28 12l11-4v10l-11-4" fill="currentColor" stroke="none"/>}
 </svg>:<Icon size={size} strokeWidth={1.7}/>
 if(!n.drive)return shape
 return <span className={'scLive '+n.kind+(active?' moving':'')+(direction===-1?' discharge':'')}
 style={{color,animationDuration:(n.cycle??1)+'s'}} title={state}>
 {shape}<em>{state}</em></span>
}
function Reading({item:n,signals,drive}:{item:Item;signals:Map<string,Signal>;drive:number|null}){
 const c=signals.get(n.key)
 const SymbolIcon=icons[n.kind]
 if(n.kind==='image')return <div className="scCustom"><img draggable={false} src={n.image} alt={n.label}/>{(n.label||c)&&<b>{n.label} {c&&renderNumber(c)}</b>}</div>
 if(drawing(n))return <div className={'scDrawing '+n.kind}>
 {n.kind!=='text'&&<i/>}{(n.label||n.kind==='text')&&<strong>{n.label||'Tekst'}</strong>}</div>
 if(!n.key)return <div className="scReading scStatic">
 {dynamic(n)?<EquipmentIcon n={n} value={drive} size={40}/>:<SymbolIcon size={38} strokeWidth={1.5}/>}<strong>{n.label||kinds[n.kind]}</strong>
 <small>{n.drive?optionName(signals.get(n.drive)):"Bez mjerenja"}</small></div>
 if(equipment(n)){
  const list=bindings(n).map(k=>signals.get(k))
  const alarm=list.some(s=>s?.digital&&s.alarm_priority&&s.value===1)
  const times=list.map(s=>s?.observed_at?Date.parse(s.observed_at):0)
  const earliest=Math.min(...times)
  const caption=n.label||kinds[n.kind]
  return <div className={'scReading scEquipment'+(alarm?' alarm':'')}>
   <div className="scTag"><EquipmentIcon n={n} value={drive} size={n.drive?26:20}/><span>{caption}</span></div>
   {list.map((s,i)=>{
    const status=s?.digital&&s.alarm_priority&&s.value===1
    const name=s?nameOf(s):'Nepovezan kanal'
    const text=!s||s.value==null?'—':s.digital?(status?'ALARM':s.value===1?'1 · Aktivno':'0'):renderNumber(s)
    return <div key={i} className={'scMeasure'+(status?' scFault':'')} title={name+' · '+text+' · '+(s?.observed_at?new Date(s.observed_at).toLocaleString('hr-HR'):'Nema podatka')}>
     <span>{name}</span><b>{s?.digital&&s.value!=null&&<i className="scBit" style={{backgroundColor:s.value>0.5?n.on_color??on:n.off_color??off}}/>}{text}</b>
    </div>
   })}
   <small>{!earliest?'Nedostaje podatak':(Math.max(...times)!==earliest?'Najstarije · ':'')+new Date(earliest).toLocaleString('hr-HR')}</small>
  </div>
 }
 const value=c?.value
 const active=value!=null&&value>0.5
 const Icon=icons[n.kind]
 const ratio=value==null||n.max<=n.min?0:Math.min(1,Math.max(0,(value-n.min)/(n.max-n.min)))
 const tint=value==null?undefined:n.bands?.filter(b=>value>=b.from).at(-1)?.color
 const bit=n.kind==='status'
 const status=value==null?'missing':bit&&!c?.digital?(active?'on':'off'):c?.digital?active?(c.alarm_priority?'alarm':'on'):'off':'analog'
 return <div className={'scReading '+status}>
 <span>{n.label||(c?nameOf(c):kinds[n.kind])}</span>
 <div className="scInstrument" style={{color:tint}}>
 {bit?<span className={'scLight'+(value==null?' unknown':'')} style={{backgroundColor:value==null?'transparent':active?n.on_color??on:n.off_color??off}}>{value==null?'?':''}</span>:
 n.kind==='level'||n.kind==='thermometer'?<div className="scLevel"><Icon size={28}/><div><i style={{width:100*ratio+'%'}}/></div></div>:
 n.kind==='gauge'?<svg viewBox="-19 -3 138 70" width="110" height="54" aria-hidden="true">
 <path d="M8 50 A42 42 0 0 1 92 50" fill="none" stroke="var(--border)" strokeWidth="9"/>
 {Array.from({length:11},(_,i)=><path key={i} d={i%5?'M13 50H17':'M13 50H21'} stroke="var(--text2)" strokeWidth="1.5" transform={'rotate('+18*i+' 50 50)'}/>)}
 <g fill="var(--text2)" textAnchor="middle" fontSize="12"><text x="8" y="65">{n.min}</text><text x="92" y="65">{n.max}</text></g>
 {value!=null&&<><path d="M8 50 A42 42 0 0 1 92 50" pathLength="100" strokeDasharray={100*ratio+' 100'} fill="none" stroke="currentColor" strokeWidth="9"/>
 <path d="M50 50H17" stroke="currentColor" strokeWidth="4" transform={'rotate('+ratio*180+' 50 50)'}/><circle cx="50" cy="50" r="5" fill="currentColor"/></>}</svg>:<Icon size={34} strokeWidth={1.7}/>}

 </div>
 <strong>{!c?'Poveži kanal':value==null?'Nema podatka':bit&&!c.digital?(active?'1 · Aktivno':'0 · Neaktivno'):c.digital?(active?(c.alarm_priority?'1 · Alarm':'1 · Aktivno'):'0 · Neaktivno'):value.toLocaleString('hr-HR',{maximumFractionDigits:4})+' '+c.unit}</strong>
 <small>{c?.observed_at?new Date(c.observed_at).toLocaleString('hr-HR'):'—'}</small>
 </div>
}

export function Scada({period,tenant,device,request,channels,csrf,stale}:Props){
 const client=useQueryClient()
 const base='/api/v1/tenants/'+tenant
 const url=(d:string)=>base+'/devices/'+d+'/diagram'
 const key=['tenant',tenant,'diagram',device]
 const layout=useQuery({queryKey:key,queryFn:({signal})=>request<Item[]>(url(device),{},signal),refetchInterval:60000})
 const [draft,write]=useState<Item[]|null>(null),[selection,selectId]=useState(-1)
 const [filter,search]=useState(''),[linking,link]=useState(false)
 type Frame={nodes:Item[];selected:number}
 const past=useRef<Frame[]>([]),future=useRef<Frame[]>([])
 const original=useRef<Item[]>([])
 function pick(id:number){
  if(id!==selection)search('')
  selectId(id)
 }
 const [error,fail]=useState(''),[busy,wait]=useState(false),[large,expand]=useState(false)
 const [template,choose]=useState('')
 const editing=!!csrf&&draft!==null
 const templates=useQuery({queryKey:['tenant',tenant,'diagrams'],enabled:editing,queryFn:({signal})=>request<{id:string;name:string}[]>(base+'/diagrams',{},signal)})
 const libraryPath=base+'/diagram-library'
 const library=useQuery({queryKey:['tenant',tenant,'diagram-library'],enabled:editing,queryFn:({signal})=>request<{id:string;name:string}[]>(libraryPath,{},signal)})
 const [snap,align]=useState(false)
 const board=useRef<HTMLDivElement>(null)
 const drag=useRef<{id:number;dx:number;dy:number;moved:boolean}|null>(null)
 const items=editing?draft:layout.data??[]
 const background=items.find(n=>n.kind==='background')
 const elements=items.filter(n=>n.kind!=='background')
 const dirty=editing&&JSON.stringify(original.current)!==JSON.stringify(items)
 useEffect(()=>{
  if(!dirty)return
  const guard=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=''}
  window.addEventListener('beforeunload',guard)
  return ()=>window.removeEventListener('beforeunload',guard)
 },[dirty])
 function set(next:Item[]|null){
  if(!editing||next===null){
   past.current=[];future.current=[];original.current=next??[];link(false);search('')
  }else if(!drag.current?.moved){
   past.current.push({nodes:items,selected:selection})
   if(past.current.length>50)past.current.shift()
   future.current=[]
   if(drag.current)drag.current.moved=true
  }
  write(next)
 }
 function travel(redo=false){
  if(!editing||busy||drag.current)return
  const previous=(redo?future:past).current.pop()
  if(!previous)return
  ;(redo?past:future).current.push({nodes:items,selected:selection})
  write(previous.nodes);pick(previous.selected);fail('');link(false)
 }
 function reveal(id:number){
  requestAnimationFrame(()=>board.current?.querySelector<HTMLElement>('[data-item="'+id+'"]')?.scrollIntoView({block:'nearest',inline:'nearest'}))
 }
 const current=items.find(n=>n.id===selection)
 const signals=new Map(channels.map(c=>[c.key,c]))
 function live(key?:string){
  const c=key?signals.get(key):undefined
  if(stale||!c?.observed_at||c.value==null)return null
  const age=Date.now()-Date.parse(c.observed_at)
  if(!Number.isFinite(age)||age< -60000||(period&&age>period*3000))return null
  return c.digital?Number(c.value>0.5):c.value
 }
 const invalid=items.filter(n=>(n.drive&&!signals.has(n.drive))||bindings(n).some(k=>!signals.has(k))||(n.flow&&!signals.has(n.flow))||n.bands?.some((b,i,list)=>!Number.isFinite(b.from)||(i>0&&b.from<=list[i-1].from))||!(n.max>n.min))
 const height=Math.max(editing?4:2,...items.map(n=>n.y+h(n)+(editing?1:0)))
 const rows=Math.min(8,height)
 function update(n:Item,changes:Partial<Item>){
  const next=adjust(items,n,changes)
  if(!next.every(inside)){fail('Element ili grupa izlazi izvan sheme.');return}
  fail('');set(next)
 }
 function add(kind:Kind,clone?:Item,from?:Item,signal?:Signal,image?:string){
  if(items.length>=40){fail("Najviše 40 elemenata po shemi.");return}
  let id=1
  while(items.some(n=>n.id===id))id++
  const slots=Array.from({length:40},(_,i)=>i)
  if(from){
   const distance=(i:number)=>Math.abs(i%5-from.x)+Math.abs(Math.floor(i/5)-from.y)
   slots.sort((a,b)=>distance(a)-distance(b))
  }
  for(const i of slots){
   const n={width:1,label:'',key:signal?.key??'',min:signal?.unit==='A'?-10:0,max:signal?.unit==='V'?16:signal?.unit==='A'?10:100,image,...clone,group:'',flow:'',id,kind,x:i%5,y:Math.floor(i/5),source:from?.id??null}
   if(free(items,n)){set([...items,n]);pick(id);link(false);fail('');reveal(id);return}
  }
  const n={width:1,label:'',key:signal?.key??'',min:0,max:100,image,...clone,group:'',flow:'',id,kind,x:0,y:0,source:from?.id??null}
  set([...items,n]);pick(id);reveal(id);link(false);fail('')
 }
 function move(e:PointerEvent<HTMLButtonElement>,n:Item){
  if(!board.current||drag.current?.id!==n.id)return
  const area=board.current.getBoundingClientRect()
  const step=(v:number)=>snap?Math.round(v*4)/4:round(v)
  const x=step((e.clientX-area.left)*5/area.width-drag.current.dx)
  const y=step((e.clientY-area.top)/160-drag.current.dy)
  if((x!==n.x||y!==n.y)&&adjust(items,n,{x,y}).every(inside))update(n,{x,y})
 }
 async function upload(file:File,bg:boolean){
  wait(true);fail('')
  try{
   const image=await raster(file,bg)
   if(!bg){add('image',undefined,undefined,undefined,image);return}
   if(!background&&items.length>=40)throw Error('Nema mjesta za pozadinu.')
   let id=1;while(items.some(n=>n.id===id))id++
   const next:Item={kind:'background',key:'',label:'',id:background?.id??id,x:0,y:0,width:5,height:5,min:0,max:1,source:null,image}
   set([...elements,next])
  }catch{fail('Provjeri format i veličinu slike (do 6 MB) te broj elemenata.')}finally{wait(false)}
 }
 async function manageTemplate(remove=false){
  if(!csrf)return
  const name=remove?'':window.prompt('Naziv predloška spremljene sheme')?.trim()
  if(remove?!window.confirm('Izbrisati predložak iz biblioteke?'):!name)return
  wait(true);fail('')
  try{
   await request(remove?libraryPath+'/'+template.slice(1):libraryPath,{method:remove?'DELETE':'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},body:remove?undefined:JSON.stringify({name,device})})
   choose('');await library.refetch()
  }catch(err){fail((err as Error).message)}finally{wait(false)}
 }
 async function save(){
  if(!csrf||busy||invalid.length)return
  if(new Blob([JSON.stringify(items)]).size>2097152){fail('Shema je veća od 2 MB. Smanji slike.');return}
  wait(true);fail('')
  try{
   await request(url(device),{method:'PUT',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},body:JSON.stringify(items)})
   await client.cancelQueries({queryKey:key})
   client.setQueryData(key,items);set(null);pick(-1)
  }catch(err){fail((err as Error).message)}finally{wait(false)}
 }
 async function copy(){
  wait(true);fail('')
  try{
   const from=await request<Item[]>(template.startsWith('@')?libraryPath+'/'+template.slice(1):url(template))
   const next=from.map(n=>({...n}))
   link(false);search('');set(next);pick(next.find(n=>bindings(n).some(k=>!signals.has(k)))?.id??next.find(n=>n.kind!=='background')?.id??-1)
  }catch(err){fail((err as Error).message)}finally{wait(false)}
 }
 if(layout.isPending)return <p>Učitavam shemu…</p>
 if(layout.isError)return <p role="alert">{layout.error.message}</p>
 return <div className={'scada'+(large?' scWide':'')} onKeyDown={e=>{
  if(e.key==='Escape'){if(linking)link(false);else expand(false)}
  if(!editing||!(e.ctrlKey||e.metaKey)||(e.target as HTMLElement).matches('input,select,textarea'))return
  const k=e.key.toLowerCase()
  if(k==='z'||k==='y'){e.preventDefault();travel(k==='y'||e.shiftKey)}
 }}>
 <div className="scTools scTop"><strong>SCADA · {items.length} elemenata {dirty&&<small> · Nespremljeno</small>}</strong>
 {editing&&<>
 <button className="btn" disabled={busy||!past.current.length} onClick={()=>travel()} title="Ctrl+Z"><Undo2 size={16}/>Poništi</button>
 <button className="btn" disabled={busy||!future.current.length} onClick={()=>travel(true)} title="Ctrl+Y"><Redo2 size={16}/>Ponovi</button>
 </>}
 <button className="btn" onClick={()=>expand(!large)}>{large?<Minimize2 size={16}/>:<Maximize2 size={16}/>}{large?'Smanji':'Proširi'}</button>
 {csrf&&(!editing?<button className="btn" onClick={()=>{set(items);pick(elements[0]?.id??-1);fail('')}}>Uredi shemu</button>:<>
 <button className="btn" disabled={busy} onClick={()=>{if(dirty&&!window.confirm('Odbaciti nespremljene promjene sheme?'))return;set(null);fail('');pick(-1)}}>Odustani</button>
 <button className="scSave" disabled={busy||!!invalid.length} onClick={save}>Spremi shemu</button></>)}</div>
 {stale&&<p role="alert">Prijam nije redovit. Provjeri vrijeme posljednjeg mjerenja na svakom elementu.</p>}
 {error&&<p role="alert">{error}</p>}
 {editing&&<fieldset disabled={busy} className="scPalette">
 <div className="scKinds">{Object.entries(groups).map(([title,group])=><div key={title} className="scTools"><strong>{title}</strong>{group.map(k=>{const Icon=icons[k];return <button key={k} className="btn" onClick={()=>add(k)}><Icon size={16}/>{kinds[k]}</button>})}</div>)}</div>
 <div className="scTools scAssets">
 {['Simbol','Pozadina'].map((title,i)=><label className="btn" key={title}>+ {title}<input type="file" accept="image/png,image/svg+xml,image/webp,image/jpeg" onChange={e=>{const f=e.target.files?.[0];if(f)void upload(f,!!i);e.target.value=''}}/></label>)}
 {background&&<button className="btn" onClick={()=>set(elements)}>Ukloni pozadinu</button>}
 <label><input type="checkbox" checked={snap} onChange={e=>align(e.target.checked)}/> Poravnaj na mrežu</label>
 <select aria-label="Odaberi element" value={selection} onChange={e=>{pick(+e.target.value);reveal(+e.target.value);link(false)}}><option value="-1">Odaberi element…</option>{elements.map(n=><option key={n.id} value={n.id}>#{n.id} · {n.label||kinds[n.kind]}</option>)}</select>
 </div>
 <div className="scTools"><select aria-label="Predložak uređaja" value={template} onChange={e=>choose(e.target.value)}><option value="">Biblioteka i uređaji…</option>
 {library.data?.map(t=><option key={t.id} value={'@'+t.id}>Predložak · {t.name}</option>)}
 {templates.data?.filter(t=>t.id!==device).map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select>
 <button className="btn" disabled={!template} onClick={copy}>Učitaj kopiju</button>
 <button className="btn" disabled={dirty||!items.length} title="Najprije spremi promjene sheme" onClick={()=>manageTemplate()}>Spremi kao predložak</button>
 {template.startsWith('@')&&<button className="btn" onClick={()=>manageTemplate(true)}>Izbriši predložak</button>}</div>
 {(templates.isError||library.isError)&&<p role="alert">Dohvat predložaka nije uspio.</p>}
 <small>Opremi dodijeli do tri mjerenja ili je ostavi bez kanala. Za jednu vrijednost na skali odaberi Instrument. Odabrani element možeš pomicati i strelicama tipkovnice. Vod povezuje dva elementa i ne upravlja opremom.</small>
 {invalid.length>0&&<p role="alert">Provjeri kanal, raspon ili redoslijed pragova · {invalid.map(n=>'#'+n.id).join(', ')}</p>}
 </fieldset>}
 {editing&&linking&&current&&<div className="scLinkTip" role="status">Odaberi izvor voda za #{current.id} · {current.label||kinds[current.kind]}. Postojeći ulazni vod bit će zamijenjen. <button className="btn" onClick={()=>link(false)}>Odustani</button></div>}
 <div className={'scBody' +(editing?' editing':'')+(linking?' linking':'')}>
 <div className="scScroll">
 {!items.length&&!editing?<p>{csrf?'Odaberi Uredi shemu i dodaj prvi element.':'Za ovaj objekt još nema spremljene sheme.'}</p>:
 <div ref={board} className="scBoard" style={{height:rows*160}}>
 {background&&<img className="scBackground" src={background.image} alt="" draggable={false}/>}
 <svg className="scWires" viewBox={'0 0 1000 '+rows*160} preserveAspectRatio="none" aria-hidden="true">
 {elements.map(n=>{const s=elements.find(a=>a.id===n.source);if(!s)return null
 const [x,y]=center(s),[u,v]=center(n)
 const route=y===v&&Math.abs(u-x)>300?'V'+(y-80+3)+'H'+u+'V'+v:x===u&&Math.abs(v-y)>160?'H'+(x-s.width*100+3)+'V'+v+'H'+u:'V'+(y+v)/2+'H'+u+'V'+v
 const flow=live(n.flow)??0
 return <path className={flow>0?'scFlow':flow<0?'scFlow reverse':''} key={n.id} d={'M'+x+' '+y+route} stroke={editing&&(selection===n.id||selection===s.id)?'var(--accent)':'var(--text2)'} strokeWidth={editing&&selection===n.id?4:2} vectorEffect="non-scaling-stroke" fill="none"/>})}</svg>
 {elements.map(n=><button key={n.id} data-item={n.id} type="button" className={'scNode'+(editing&&n.id===selection?' picked':'')} disabled={busy||!editing}
 style={{left:n.x*20+'%',top:n.y*160,width:n.width*20+'%',height:h(n)*160,transform:'rotate('+(n.angle??0)+'deg)',zIndex:editing&&selection===n.id?3:1}}
 onPointerDown={e=>{if(!editing||busy||linking||!board.current)return;pick(n.id);e.currentTarget.setPointerCapture(e.pointerId);drag.current={id:n.id,moved:false,dx:(e.clientX-board.current.getBoundingClientRect().left)*5/board.current.getBoundingClientRect().width-n.x,dy:(e.clientY-board.current.getBoundingClientRect().top)/160-n.y}}}
 onPointerMove={e=>move(e,n)} onLostPointerCapture={()=>{drag.current=null}} onClick={()=>{
  if(linking&&current){
   if(current.id===n.id){fail('Odaberi drugi element kao izvor.');return}
   update(current,{source:n.id});link(false)
  }else pick(n.id)
 }}
 onKeyDown={e=>{if(!linking&&e.key.startsWith('Arrow')){e.preventDefault();pick(n.id);update(n,{x:round(n.x+(e.shiftKey?0.25:0.01)*(Number(e.key==='ArrowRight')-Number(e.key==='ArrowLeft'))),y:round(n.y+(e.shiftKey?0.25:0.01)*(Number(e.key==='ArrowDown')-Number(e.key==='ArrowUp')))})}}}>
 {editing&&<small className="scGrip"><GripVertical size={13}/>#{n.id}</small>}
 <Reading item={n} signals={signals} drive={live(n.drive)}/>
 </button>)}</div>}
 </div>
 {editing&&current&&<fieldset className="scInspector" disabled={busy}>
 <strong>#{current.id} · {kinds[current.kind]}</strong>
 <div className="scActions">
 <button className="btn" onClick={()=>add(current.kind,current)}><Copy size={15}/>Dupliciraj</button>
 <button className="btn" disabled={elements.length<2} aria-pressed={linking} onClick={()=>{link(!linking);fail('')}}><Link2 size={15}/>{linking?'Prekini':'Spoji vod'}</button>
 </div>
 <div className="scMoves">{([[-1,0,'←','Lijevo'],[0,-1,'↑','Gore'],[0,1,'↓','Dolje'],[1,0,'→','Desno']] as const).map(([dx,dy,arrow,title])=>{
  const x=round(current.x+dx*(snap?.25:.05)),y=round(current.y+dy*(snap?.25:.05))
  return <button key={arrow} className="btn" aria-label={title} disabled={!adjust(items,current,{x,y}).every(inside)} onClick={()=>{update(current,{x,y});reveal(current.id)}}>{arrow}</button>
 })}</div>
 {!drawing(current)&&<>
 {channels.length>0&&<input type="search" aria-label="Pretraži kanale" placeholder="Naziv, jedinica ili ključ…" value={filter} onChange={e=>search(e.target.value)}/>}
 <p className="hint">{equipment(current)?'Simbol opreme · do tri kanala':scaled(current)?'Jedna vrijednost na skali':current.kind==='status'?'Vrijednost veća od 0,5 prikazuje stanje 1.':'Jedan kanal'}</p>
 {Array.from({length:equipment(current)?Math.min(3,bindings(current).length+1):1},(_,i)=>{
  const selected=bindings(current),key=selected[i]??''
  return <label key={i}>{equipment(current)?'Mjerenje '+(i+1):'Kanal'}
  <select value={key} onChange={e=>{
   const next=selected.slice()
   if(e.target.value)next[i]=e.target.value
   else next.splice(i,1)
   search('');update(current,{key:next[0]??'',extra:next.slice(1)})
  }}>
   <option value="">{key&&selected.length>1?'Ukloni mjerenje':i?'+ Dodaj kanal':'Bez kanala'}</option>
   {key&&!signals.has(key)&&<option disabled value={key}>Nedostupan · odaberi zamjenu</option>}
   {channels.filter(c=>key===c.key||(!selected.includes(c.key)&&(optionName(c)+' '+c.key).toLowerCase().includes(filter.trim().toLowerCase()))).map(c=><option key={c.key} value={c.key}>{optionName(c)}</option>)}
  </select></label>
 })}
 {dynamic(current)&&<fieldset className="scMotion">
 <legend>Animacija opreme</legend>
 <label>Upravljački kanal<select value={current.drive??''} onChange={e=>update(current,{drive:e.target.value,threshold:0,invert:false})}>
 <option value="">Bez animacije</option>
 {current.drive&&!signals.has(current.drive)&&<option value={current.drive}>Nedostupan kanal</option>}
 {channels.filter(c=>current.kind!=='battery'||!c.digital).map(c=><option key={c.key} value={c.key}>{optionName(c)}</option>)}
 </select></label>
 {current.drive&&<>
 {!signals.get(current.drive)?.digital&&<label>Prag ({signals.get(current.drive)?.unit||'vrijednost'})<input type="number" step="any" min={0} value={current.threshold??0} onChange={e=>update(current,{threshold:Math.max(0,Number(e.target.value)||0)})}/></label>}
 {current.kind==='battery'&&<label><input type="checkbox" checked={!!current.invert} onChange={e=>update(current,{invert:e.target.checked})}/> Negativna struja znači punjenje</label>}
 <label>Period animacije (s)<select value={current.cycle??1} onChange={e=>update(current,{cycle:Number(e.target.value)})}>{[0.5,1,1.5,2,3,4,5,6,8,10,12,15,20,30,60].map(v=><option key={v} value={v}>{v}</option>)}</select></label>
 <small>{current.kind==='battery'?'Odaberi struju baterije. Unutar ± praga prikazuje se mirovanje.':signals.get(current.drive)?.digital?'Stanje 1 pokreće animaciju.':'Animacija kreće iznad praga.'} Period je samo za prikaz.</small>
 </>}
 </fieldset>}
 {equipment(current)&&<div className="scInstruments">
 {bindings(current).map(k=>signals.get(k)).map(c=>c&&!c.digital&&<button key={c.key} className="btn" onClick={()=>add('gauge',undefined,current,c)}><Gauge size={16}/>+ Instrument · {nameOf(c)}</button>)}
 <button className="btn" onClick={()=>add('gauge',undefined,current)}><Gauge size={16}/>+ Prazni instrument</button>
 </div>}
 {(current.kind==='status'||(equipment(current)&&bindings(current).some(k=>signals.get(k)?.digital)))&&<div className="scColors">
 <label>Stanje 0<input type="color" value={current.off_color??off} onChange={e=>update(current,{off_color:e.target.value})}/></label>
 <label>Stanje 1<input type="color" value={current.on_color??on} onChange={e=>update(current,{on_color:e.target.value})}/></label>
 <small>Boja prikaza ne mijenja prioritet alarma.</small></div>}
 </>}
 <label>Natpis<input value={current.label} placeholder={equipment(current)||!current.key?kinds[current.kind]:"Naziv iz kanala"} maxLength={48} onChange={e=>update(current,{label:e.target.value})}/></label>
 <label>Vod od elementa<select value={current.source??''} onChange={e=>update(current,{source:Number(e.target.value)||null})}><option value="">Bez voda</option>{elements.filter(n=>n!==current).map(n=><option key={n.id} value={n.id}>#{n.id} · {n.label||kinds[n.kind]}</option>)}</select></label>
 {current.source!=null&&<label>Smjer toka prema kanalu<select value={current.flow??''} onChange={e=>update(current,{flow:e.target.value})}><option value="">Bez animacije</option>{channels.map(c=><option key={c.key} value={c.key}>{optionName(c)}</option>)}</select></label>}
 <details open className="scGeometry"><summary>Položaj i dimenzije</summary>
 <label>Širina · {Math.round(current.width*20)} %<input type="range" min={drawing(current)?.25:1} max={5-current.x} step="0.05" value={current.width} onChange={e=>update(current,{width:+e.target.value})}/></label>
 <label>Visina · {Math.round(h(current)*160)} px<input type="range" min={drawing(current)?.25:1} max={Math.min(4,8-current.y)} step="0.05" value={h(current)} onChange={e=>update(current,{height:+e.target.value})}/></label>
 <label>Rotacija · {current.angle??0}°<input type="range" min="-180" max="180" step="5" value={current.angle??0} onChange={e=>update(current,{angle:+e.target.value})}/></label>
 <label>Grupa za pomicanje<input maxLength={32} placeholder="Npr. Napajanje" list="scGroups" value={current.group??''} onChange={e=>update(current,{group:e.target.value})}/></label>
 <datalist id="scGroups">{[...new Set(elements.map(n=>n.group).filter(Boolean))].map(g=><option key={g} value={g}/>)}</datalist>
 </details>
 {scaled(current)&&<div className="scBands"><strong>Boje od zadane vrijednosti</strong>
 {(current.bands??[]).map((b,i)=><div key={i}>
 <input type="number" step="any" aria-label={'Prag '+(i+1)} value={Number.isNaN(b.from)?'':b.from} onChange={e=>update(current,{bands:current.bands!.map((a,j)=>i===j?{...a,from:e.target.valueAsNumber}:a)})}/>
 <input type="color" aria-label={'Boja '+(i+1)} value={b.color} onChange={e=>update(current,{bands:current.bands!.map((a,j)=>i===j?{...a,color:e.target.value}:a)})}/>
 <button className="btn" aria-label="Ukloni prag" onClick={()=>update(current,{bands:current.bands!.filter((_,j)=>i!==j)})}>×</button></div>)}
 <button className="btn" disabled={(current.bands?.length??0)>=6} onClick={()=>update(current,{bands:[...current.bands??[],{from:current.bands?.length?current.bands.at(-1)!.from+1:current.min,color:'#14926e'}]})}>+ Prag boje</button></div>}
 {scaled(current)&&<div className="scRange">{(['min','max'] as const).map(k=><label key={k}>{k}<input type="number" step="any" value={Number.isNaN(current[k])?'':current[k]} onChange={e=>update(current,{[k]:e.target.valueAsNumber})}/></label>)}</div>}
 <button className="btn" onClick={()=>{link(false);set(items.filter(n=>n!==current).map(n=>n.source===current.id?{...n,source:null,flow:''}:n));pick(-1);fail('')}}><Trash2 size={15}/> Ukloni element</button>
 </fieldset>}
 </div></div>
}
