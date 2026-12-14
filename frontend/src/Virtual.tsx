import {useState,type FormEvent} from 'react'
import {optionName,nameOf,type ChannelInfo} from './channelNames'
import {priorities} from './Alarms'

const operators={'+':'+','-':'−','*':'×','/':'÷','<':'<','>':'>','<=':'≤','>=':'≥',and:'I',or:'ILI'}
export type Formula={left:string;op:keyof typeof operators;right:string|null;constant:number|null}
export function expression(f:Formula,list:ChannelInfo[]){
 const label=(key:string)=>{const c=list.find(c=>c.key===key);return c?nameOf(c):'—'}
 return [label(f.left),operators[f.op],f.right?label(f.right):f.constant].join(' ')
}

export function Virtual({list,create}:{list:ChannelInfo[];create:(body:unknown)=>Promise<void>}){
 const [open,toggle]=useState(false),[busy,wait]=useState(false),[error,fail]=useState('')
 const [left,setLeft]=useState(''),[op,setOp]=useState<Formula['op']>('*'),[right,setRight]=useState(''),[constant,setConstant]=useState('1')
 const a=list.find(c=>c.key===left),b=list.find(c=>c.key===right)
 const digital=!['+','-','*','/'].includes(op)
 const formula={left,op,right:right||null,constant:right?null:Number(constant)}
 const mismatch=a?.table_name&&b?.table_name&&a.table_name!==b.table_name
 const options=list.map(c=><option key={c.key} value={c.key}>{optionName(c)}</option>)
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault()
  const form=new FormData(e.currentTarget)
  wait(true);fail('')
  try{
   await create({key:form.get('key'),label:form.get('label'),unit:digital?'':form.get('unit'),digital,alarm_priority:Number(form.get('priority')??0),formula})
   toggle(false);setLeft('');setRight('');setConstant('1');setOp('*')
  }catch(err){fail((err as Error).message)}finally{wait(false)}
 }
 return <div className="virtual">
 <button className="secondary" disabled={!list.length||busy} onClick={()=>{toggle(!open);fail('')}}>{open?'Odustani':'+ Virtualni kanal'}</button>
 {open&&<form onSubmit={submit}>
 <h3>Izračun iz mjerenja</h3>
 <div className="formulaFields">
 <label>Prvi kanal<select required value={left} onChange={e=>setLeft(e.target.value)}><option value="">Odaberi kanal</option>{options}</select></label>
 <label>Operacija<select value={op} onChange={e=>setOp(e.target.value as Formula['op'])}>{Object.entries(operators).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
 <label>Drugi kanal ili broj<select value={right} onChange={e=>setRight(e.target.value)}><option value="">Konstanta</option>{options}</select></label>
 {!right&&<label>Konstanta<input type="number" step="any" required value={constant} onChange={e=>setConstant(e.target.value)}/></label>}
 </div>
 <p><strong>{expression(formula,list)} → {digital?'Digitalni rezultat 0/1':'Analogni rezultat'}</strong></p>
 <p className="hint">Ulazi moraju biti u istom zapisu uređaja. Formula nakon spremanja ostaje fiksna radi povijesti.</p>
 {mismatch&&<p role="alert">Odaberi polja iz iste Campbell tablice.</p>}
 <div className="formulaFields">
 <label>Naziv<input name="label" required maxLength={120} placeholder={digital?'Nizak napon':'Snaga'}/></label>
 <label>Ključ<input name="key" required pattern="[A-Za-z0-9_]{1,64}" placeholder={digital?'low_voltage':'power_w'}/></label>
 {digital?<label>Alarm<select name="priority">{priorities.map((title,i)=><option key={i} value={i}>{title}</option>)}</select></label>:<label>Jedinica<input name="unit" maxLength={32} placeholder="W"/></label>}
 </div>
 {error&&<p role="alert">{error}</p>}
 <button disabled={busy||!!mismatch}>{busy?'Spremam…':'Spremi virtualni kanal'}</button>
 </form>}</div>
}
