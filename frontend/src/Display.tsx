import {ThemeCards} from './Themes'
import {describeChannels,readable,byDevice,type DeviceChannel} from './channelNames'
import React,{createContext,useState} from 'react'
import {useQuery} from '@tanstack/react-query'
import './display.css'

type Rule={key:string;card:boolean;column:boolean;decimals:number|null}
const widgets={stats:'Sažetak objekata',alarms:'Prioritetni alarmi',reception:'Problemi s prijamom',sites:'Lokacije',map:'Karta objekata'}
type Widget=keyof typeof widgets
const order=Object.keys(widgets) as Widget[]
const widths:Record<Widget,number>={stats:3,alarms:2,reception:1,sites:3,map:3}
export const defaults={skin:'classic',name:'',logo:'',color:'#102839',stats:true,alarms:true,reception:true,sites:true,map:false,order,widths,channels:[] as Rule[],device_rules:{} as Record<string,Rule[]>}
export type Config=typeof defaults
export function navigationStyle(backgroundColor:string){
 const linear=[1,3,5].map(i=>{
  const c=parseInt(backgroundColor.slice(i,i+2),16)/255
  return c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4
 })
 const luminance=0.2126*linear[0]+0.7152*linear[1]+0.0722*linear[2]
 return {backgroundColor,color:luminance>0.179?'#000000':'#ffffff'}
}
export const Display=createContext(defaults)
export function deviceRules(config:Config,id:string){
 return config.device_rules[id]??config.channels
}

export function WidgetGrid({config,children,preview=false}:{config:Config;children:Record<Widget,React.ReactNode>;preview?:boolean}){
 const rows:Widget[][]=[]
 let remaining=0
 for(const id of config.order){
  if(!config[id])continue
  const size=config.widths[id]
  if(size>remaining){rows.push([]);remaining=3}
  rows[rows.length-1].push(id)
  remaining-=size
 }
 return <div className={preview?'layoutPreview':'layoutGrid'}>
 {rows.map(row=><div key={row.join('-')} className="layoutLine" style={{gridTemplateColumns:row.map(id=>'minmax(0,'+config.widths[id]+'fr)').join(' ')}}>
 {row.map(id=><div key={id} className={'widgetSlot slot-'+id+(row.length>1?' shared':'')}>{children[id]}</div>)}
 </div>)}</div>
}

function LayoutEditor({draft,patch}:{draft:Config;patch:(value:Partial<Config>)=>void}){
 const [drag,setDrag]=useState<Widget|null>(null)
 const [over,setOver]=useState<Widget|null>(null)
 function move(id:Widget,to:number){
  const next=draft.order.filter(k=>k!==id)
  next.splice(to,0,id)
  patch({order:next})
 }
 function clear(){setDrag(null);setOver(null)}
 return <>
 <p className="hint">Povuci redak ili koristi strelice. Širina vrijedi na velikim zaslonima. Samostalni blok popunjava red.</p>
 {draft.order.map((id,i)=><div key={id} className={'layoutItem'+(over===id&&drag!==id?' dropHere':'')}
  draggable onDragStart={e=>{setDrag(id);e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',id)}}
  onDragOver={e=>{if(drag){e.preventDefault();setOver(id)}}}
  onDrop={e=>{e.preventDefault();if(drag)move(drag,i);clear()}} onDragEnd={clear}>
  <label><span aria-hidden="true">⠿</span><input type="checkbox" checked={draft[id]} onChange={e=>patch({[id]:e.target.checked})}/>{widgets[id]}</label>
  <select aria-label={'Širina · '+widgets[id]} disabled={!draft[id]} value={draft.widths[id]} onChange={e=>patch({widths:{...draft.widths,[id]:Number(e.target.value)}})}>
   {id!=='alarms'&&id!=='stats'&&<option value={1}>⅓</option>}<option value={2}>⅔</option><option value={3}>Cijeli red</option>
  </select>
  <div>{[-1,1].map(n=><button type="button" className="secondary" key={n} disabled={!draft.order[i+n]} aria-label={widgets[id]+(n<0?' gore':' dolje')} onClick={()=>move(id,i+n)}>{n<0?'↑':'↓'}</button>)}</div>
 </div>)}
 <h3>Pregled rasporeda</h3>
 <WidgetGrid config={draft} preview>{widgets}</WidgetGrid>
 <button type="button" className="secondary" onClick={()=>patch({order,widths,stats:true,alarms:true,reception:true,sites:true,map:false})}>Vrati zadani raspored</button>
 </>
}
const fresh=(key:string):Rule=>({key,card:true,column:true,decimals:null})
export function arrange<T extends {key:string}>(all:T[],rules:Rule[],view:'card'|'column'){
 const index=new Map(all.map(c=>[c.key,c]))
 const result:T[]=[]
 for(const rule of rules){
  const c=index.get(rule.key)
  if(c && rule[view])result.push(c)
  index.delete(rule.key)
 }
 return result.concat([...index.values()])
}
export function DisplayEditor({config,tenant,load,save,back,preview}:{preview:(skin:string)=>void;config:Config;tenant:string;load:()=>Promise<DeviceChannel[]>;save:(v:Config,colorOnly:boolean)=>Promise<void>;back:()=>void}){
 const keys=useQuery({queryKey:['tenant',tenant,'displayKeys'],queryFn:load})
 const [initial]=useState(config)
 const [draft,set]=useState(config),[busy,wait]=useState(false),[error,fail]=useState('')
 React.useLayoutEffect(()=>{preview(draft.skin);return ()=>preview('')},[draft.skin,preview])
 const [selected,selectDevice]=useState('')
 const groups=React.useMemo(()=>byDevice(keys.data??[]),[keys.data])
 const device=groups.has(selected)?selected:groups.keys().next().value??''
 const channels=groups.get(device)??[]
 const descriptions=React.useMemo(()=>describeChannels(channels),[channels])
 const inherited=deviceRules(draft,device).filter(r=>descriptions.has(r.key))
 const known=new Set(inherited.map(c=>c.key))
 const rows=[...inherited,...[...descriptions.keys()].filter(k=>!known.has(k)).map(fresh)]
 function updateRules(next:Rule[]){patch({device_rules:{...draft.device_rules,[device]:next}})}
 function restoreDevice(){
  const rules={...draft.device_rules}
  delete rules[device]
  patch({device_rules:rules})
 }
 const patch=(changes:Partial<Config>)=>set(old=>({...old,...changes}))
 function change(i:number,v:Partial<Rule>){updateRules(rows.map((r,j)=>i===j?{...r,...v}:r))}
 function move(i:number,j:number){
  const next=rows.slice()
  next.splice(j,0,...next.splice(i,1))
  updateRules(next)
 }
 async function upload(file:File){
  fail('');wait(true)
  try{
   if(file.size>3000000||!['image/png','image/jpeg','image/webp'].includes(file.type))throw Error()
   const img=await createImageBitmap(file)
   const canvas=document.createElement('canvas')
   const scale=64/Math.max(img.width,img.height)
   canvas.width=Math.max(1,Math.round(img.width*scale))
   canvas.height=Math.max(1,Math.round(img.height*scale))
   canvas.getContext('2d')!.drawImage(img,0,0,canvas.width,canvas.height)
   img.close()
   patch({logo:canvas.toDataURL()})
  }catch{fail('Odaberi PNG, JPEG ili WebP do 3 MB.')}finally{wait(false)}
 }
 async function submit(e:React.FormEvent){
  e.preventDefault()
  const data={...draft,name:draft.name.trim()}
  const colorOnly=data.color!==initial.color && JSON.stringify({...data,color:initial.color})===JSON.stringify(initial)
  if(!colorOnly&&new Blob([JSON.stringify(data)]).size>65536)return fail('Postavke prelaze 64 KB. Ukloni logotip ili smanji broj prilagodbi.')
  wait(true);fail('')
  try{await save(data,colorOnly);back()}catch(err){fail((err as Error).message)}finally{wait(false)}
 }
 const empty=!order.some(k=>draft[k])
 return <form className="displayEditor" onSubmit={submit}>
 <h1>Prilagodba prikaza</h1>
 <p>Tema vrijedi za cijelu organizaciju. Ako u izborniku računa odabereš vlastitu temu, ona ima prednost nakon izlaska iz pregleda.</p>
 <ThemeCards selected={draft.skin} change={skin=>patch({skin})}/>
 <div className="displayCols">
 <section><h2>Identitet organizacije</h2>
 <div className="brandSample" style={navigationStyle(draft.color)}>{draft.logo&&<img src={draft.logo} alt=""/>}{draft.name||'Marivect'}</div>
 <label>Naziv u navigaciji<input maxLength={40} placeholder="Marivect" value={draft.name} onChange={e=>patch({name:e.target.value})}/></label>
 <label>Logotip<input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={e=>{const file=e.target.files?.[0];if(file)void upload(file);e.target.value=''}}/></label>
 {draft.logo&&<button type="button" className="secondary" onClick={()=>patch({logo:''})}>Ukloni logotip</button>}
 <label>Boja navigacije<input type="color" value={draft.color} onChange={e=>patch({color:e.target.value})}/></label>
 </section>
 <section><h2>Operativni pregled</h2>
 <LayoutEditor draft={draft} patch={patch}/>
 <p>Traka alarma ostaje vidljiva neovisno o odabiru.</p>
 {empty&&<p role="alert">Odaberi barem jednu stavku.</p>}</section></div>
 <section><h2>Mjerni kanali i tablica</h2>
 <p>Odaberi uređaj. Vidljivost, redoslijed i decimale mijenjaju se samo za njegove kanale.</p>
 {groups.size>0&&<div className="deviceChoices" role="group" aria-label="Uređaji s mjernim kanalima">
 {[...groups].map(([id,list])=><button type="button" key={id} aria-pressed={device===id} onClick={()=>selectDevice(id)}>
 <strong>{list[0].device_name}</strong>
 <span>{list[0].site||'Bez lokacije'} · {list.length} kanala</span>
 </button>)}</div>}
 {channels.length>0&&<div className="rulesHeading"><h3>{channels[0].device_name} · {channels[0].site||'Bez lokacije'}</h3>
 {draft.device_rules[device]&&<button type="button" className="secondary" onClick={restoreDevice}>Vrati naslijeđene postavke uređaja</button>}</div>}
 {keys.isPending?<p>Učitavam kanale…</p>:keys.isError?<p role="alert">Dohvat kanala nije uspio.</p>:!rows.length?<p>Još nema kanala.</p>:rows.map((r,i)=><div className="ruleRow" key={r.key}>
 <div><strong>{descriptions.get(r.key)?.name??readable(r.key)}</strong><div className="hint">{descriptions.get(r.key)?.detail??'Kanal više nije povezan'}</div></div>
 <label><input type="checkbox" checked={r.card} onChange={e=>change(i,{card:e.target.checked})}/>Kartica</label>
 <label><input type="checkbox" checked={r.column} onChange={e=>change(i,{column:e.target.checked})}/>Stupac</label>
 <label>Decimale<select value={r.decimals??''} onChange={e=>change(i,{decimals:e.target.value===''?null:Number(e.target.value)})}><option value="">Auto</option>{[0,1,2,3,4,5,6].map(n=><option key={n}>{n}</option>)}</select></label>
 <div>{[-1,1].map(n=><button type="button" className="secondary" aria-label={(descriptions.get(r.key)?.name??readable(r.key))+(n<0?' gore':' dolje')} key={n} disabled={!rows[i+n]} onClick={()=>move(i,i+n)}>{n<0?'↑':'↓'}</button>)}</div></div>)}</section>
 <div className="displayActions">{error&&<p role="alert">{error}</p>}
 <button type="button" className="secondary" onClick={()=>set(defaults)} disabled={busy}>Vrati zadano</button>
 <button type="button" className="secondary" onClick={back} disabled={busy}>Odustani</button>
 <button disabled={busy||empty}>Spremi prikaz</button></div></form>
}
