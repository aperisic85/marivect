import React,{createContext,useState} from 'react'
import {useQuery} from '@tanstack/react-query'
import './display.css'

type Rule={key:string;card:boolean;column:boolean;decimals:number|null}
export const defaults={name:'',logo:'',color:'#102839',stats:true,alarms:true,reception:true,sites:true,channels:[] as Rule[]}
export type Config=typeof defaults
export const Display=createContext(defaults)
const widgets={stats:'Sažetak objekata',alarms:'Prioritetni alarmi',reception:'Problemi s prijamom',sites:'Lokacije'}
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
export function DisplayEditor({config,tenant,load,save,back}:{config:Config;tenant:string;load:()=>Promise<string[]>;save:(v:Config)=>Promise<void>;back:()=>void}){
 const keys=useQuery({queryKey:['tenant',tenant,'displayKeys'],queryFn:load})
 const [draft,set]=useState(config),[busy,wait]=useState(false),[error,fail]=useState('')
 const known=new Set(draft.channels.map(c=>c.key))
 const rows=[...draft.channels,...(keys.data??[]).filter(k=>!known.has(k)).map(fresh)]
 const patch=(changes:Partial<Config>)=>set(old=>({...old,...changes}))
 function change(i:number,v:Partial<Rule>){patch({channels:rows.map((r,j)=>i===j?{...r,...v}:r)})}
 function move(i:number,j:number){
  const next=rows.slice()
  next.splice(j,0,...next.splice(i,1))
  patch({channels:next})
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
  if(new Blob([JSON.stringify(data)]).size>65536)return fail('Postavke prelaze 64 KB. Ukloni logotip ili smanji broj prilagodbi.')
  wait(true);fail('')
  try{await save(data);back()}catch(err){fail((err as Error).message)}finally{wait(false)}
 }
 const empty=!draft.stats&&!draft.alarms&&!draft.reception&&!draft.sites
 return <form className="displayEditor" onSubmit={submit}>
 <h1>Prilagodba prikaza</h1>
 <p>Promjene vrijede za sve korisnike ove organizacije.</p>
 <div className="displayCols">
 <section><h2>Identitet organizacije</h2>
 <div className={draft.color===defaults.color?'brandSample':'brandSample custom'} style={{background:draft.color}}>{draft.logo&&<img src={draft.logo} alt=""/>}{draft.name||'Marivect'}</div>
 <label>Naziv u navigaciji<input maxLength={40} placeholder="Marivect" value={draft.name} onChange={e=>patch({name:e.target.value})}/></label>
 <label>Logotip<input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={e=>{const file=e.target.files?.[0];if(file)void upload(file);e.target.value=''}}/></label>
 {draft.logo&&<button type="button" className="secondary" onClick={()=>patch({logo:''})}>Ukloni logotip</button>}
 <label>Boja navigacije<input type="color" value={draft.color} onChange={e=>patch({color:e.target.value})}/></label>
 </section>
 <section><h2>Operativni pregled</h2>
 {(Object.keys(widgets) as (keyof typeof widgets)[]).map(k=><label className="widgetChoice" key={k}><input type="checkbox" checked={draft[k]} onChange={e=>patch({[k]:e.target.checked})}/>{widgets[k]}</label>)}
 <p>Traka alarma ostaje vidljiva neovisno o odabiru.</p>
 {empty&&<p role="alert">Odaberi barem jednu stavku.</p>}</section></div>
 <section><h2>Mjerni kanali i tablica</h2>
 <p>Pravila vrijede za isti ključ na svim uređajima. Strelicama mijenjaš redoslijed stupaca i kartica unutar grupe. Decimale vrijede za analogna mjerenja.</p>
 {keys.isPending?<p>Učitavam kanale…</p>:keys.isError?<p role="alert">Dohvat kanala nije uspio.</p>:!rows.length?<p>Još nema kanala.</p>:rows.map((r,i)=><div className="ruleRow" key={r.key}>
 <strong>{r.key}</strong>
 <label><input type="checkbox" checked={r.card} onChange={e=>change(i,{card:e.target.checked})}/>Kartica</label>
 <label><input type="checkbox" checked={r.column} onChange={e=>change(i,{column:e.target.checked})}/>Stupac</label>
 <label>Decimale<select value={r.decimals??''} onChange={e=>change(i,{decimals:e.target.value===''?null:Number(e.target.value)})}><option value="">Auto</option>{[0,1,2,3,4,5,6].map(n=><option key={n}>{n}</option>)}</select></label>
 <div>{[-1,1].map(n=><button type="button" className="secondary" aria-label={r.key+(n<0?' gore':' dolje')} key={n} disabled={!rows[i+n]} onClick={()=>move(i,i+n)}>{n<0?'↑':'↓'}</button>)}</div></div>)}</section>
 <div className="displayActions">{error&&<p role="alert">{error}</p>}
 <button type="button" className="secondary" onClick={()=>set(defaults)} disabled={busy}>Vrati zadano</button>
 <button type="button" className="secondary" onClick={back} disabled={busy}>Odustani</button>
 <button disabled={busy||empty}>Spremi prikaz</button></div></form>
}
