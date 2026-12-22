import {useLayoutEffect,useState} from 'react'
import './themes.css'

const themes=[
 ['classic','Marivect','Izvorni prikaz i standardni razmaci'],
 ['lagoon','Laguna','Tirkizni detalji i zaobljene kartice'],
 ['terminal','Terminal','Zbijene tablice i istaknute brojke'],
 ['terra','Terra','Topli tonovi i veći naslovi']
]
export function useAppearance(tenant:string,shared:string){
 const key='mv-appearance:'+tenant
 const [choice,choose]=useState(()=>{
  try{const id=localStorage.getItem(key);return themes.some(t=>t[0]===id)?id||'':''}catch{return ''}
 })
 const [preview,setPreview]=useState('')
 const active=preview||choice||shared
 useLayoutEffect(()=>{
  const root=document.documentElement
  root.dataset.skin=active
  return ()=>{delete root.dataset.skin}
 },[active])
 const selector=<div><label htmlFor="skin">Tema na ovom uređaju</label>
 <select id="skin" value={choice} disabled={!!preview} onChange={e=>{
  choose(e.target.value)
  try{localStorage.setItem(key,e.target.value)}catch{}
 }}>
 <option value="">Organizacijska · {themes.find(t=>t[0]===shared)?.[1]}</option>
 {themes.map(([id,title])=><option key={id} value={id}>{title}</option>)}
 </select></div>
 return {selector,setPreview,choice}
}
export function ThemeCards({selected,change}:{selected:string;change:(s:string)=>void}){
 return <section><h2>Tema organizacije</h2>
 <p className="hint">Odaberi temu za pregled. Gumbom sa suncem ili mjesecom provjeri obje varijante.</p>
 <div className="skinGrid">{themes.map(([id,title,description])=>
 <button type="button" className="skinCard" data-skin={id} key={id} aria-pressed={selected===id} onClick={()=>change(id)}>
  <span className="skinDemo" aria-hidden="true">
   <span><b>SCADA</b><i>● 1 alarm</i></span>
   <span><strong>12,8 V</strong><strong>+1,4 A</strong></span>
   <span><small>Bova 01</small><b>Redovit prijam</b></span>
  </span>
  <strong>{title} {selected===id?'✓':''}</strong>
  <small>{description}</small>
 </button>)}</div></section>
}
