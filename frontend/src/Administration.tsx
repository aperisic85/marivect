import {useState,type FormEvent} from 'react'
import {useQuery} from '@tanstack/react-query'
import {Building2,Users,Plus,ArrowLeft} from 'lucide-react'
import './administration.css'

type Org={name:string;id:string;members:number;admins:string[]}
type User={email:string;role:'viewer'|'operator'|'tenant_admin'}
const titles={viewer:'Pregled',operator:'Operater',tenant_admin:'Administrator'}
type Props={
 tenant?:string;name:string;back?:()=>void
 request:<T>(path:string,options?:RequestInit,signal?:AbortSignal)=>Promise<T>
 send:(path:string,data:unknown)=>Promise<void>
}

export function Administration({tenant,name,back,request,send}:Props){
 const global=!tenant
 const path=global?'/api/v1/admin/organizations':'/api/v1/tenants/'+tenant+'/members'
 const directory=useQuery({queryKey:['tenant',tenant||'platform','directory'],queryFn:({signal})=>request<(Org|User)[]>(path,{},signal)})
 const [target,edit]=useState<Org|'new'|null>(null)
 const [existing,reuse]=useState(false),[search,filter]=useState('')
 const [error,fail]=useState(''),[notice,announce]=useState(''),[busy,wait]=useState(false)
 const rows=(directory.data??[]).filter(r=>('email' in r?r.email:[r.name,...r.admins].join(' ')).toLowerCase().includes(search.trim().toLowerCase()))
 function open(value:typeof target){
  edit(value);reuse(false);fail('');announce('')
 }
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault()
  const data=new FormData(e.currentTarget)
  const email=String(data.get('email')).trim()
  const password=existing?undefined:String(data.get('password'))
  fail('')
  if(!existing&&password!==data.get('repeat'))return fail('Lozinke se razlikuju.')
  wait(true)
  try{
   await send(path,global?{email,password,existing,...(target==='new'?{organization:String(data.get('organization')).trim()}:{tenant:target?.id})}:{email,password,role:data.get('role')})
   open(null);filter('')
   announce(global?(target==='new'?'Organizacija je kreirana. ':'')+'Dodan administrator · '+email:'Dodan korisnik · '+email)
   await directory.refetch()
  }catch(err){fail((err as Error).message)}finally{wait(false)}
 }
 return <div className="adminPanel">
 {back&&<button className="back-link" onClick={back}><ArrowLeft size={16}/> Natrag</button>}
 <div className="adminTitle"><div><small>{global?'SUPERADMIN':name}</small><h1>{global?'Organizacije':'Korisnici'} · {directory.data?.length??'–'}</h1></div>
 {!target&&<button onClick={()=>open('new')}><Plus size={17}/>{global?'Nova organizacija':'Novi korisnik'}</button>}</div>
 {notice&&<p role="status">{notice}</p>}
 {target&&<section><form onSubmit={submit}>
 <h2>{!global?'Novi korisnik':target==='new'?'Organizacija i prvi administrator':'Dodaj administratora · '+target.name}</h2>
 {global&&target==='new'&&<label>Naziv organizacije<input required name="organization" maxLength={120}/></label>}
 {global?<label>Administrator<select value={existing?'existing':'new'} onChange={e=>reuse(e.target.value==='existing')}>
 <option value="new">Novi račun</option><option value="existing">Postojeći administrator ili superadmin</option></select></label>:
 <label>Uloga<select name="role"><option value="viewer">Pregled · čitanje podataka</option><option value="operator">Operater · može potvrđivati alarme</option></select></label>}
 <label>E-mail<input type="email" name="email" required autoComplete="off" maxLength={254}/></label>
 {existing?<p>Račun dobiva administrativni pristup ovoj organizaciji i zadržava lozinku.</p>:<>
 <div className="adminFields"><label>Lozinka · najmanje 12 znakova<input type="password" autoComplete="new-password" name="password" required minLength={12} maxLength={1024}/></label>
 <label>Ponovi lozinku<input type="password" autoComplete="new-password" name="repeat" required minLength={12} maxLength={1024}/></label></div>
 <p className="hint">Aplikacija ne šalje e-mail. Lozinku predaj korisniku sigurnim putem.</p></>}
 {error&&<p role="alert">{error}</p>}
 <div className="adminButtons"><button disabled={busy}>{busy?'Spremam…':!global?'Kreiraj korisnika':target==='new'?'Kreiraj organizaciju':'Dodaj administratora'}</button>
 <button type="button" className="secondary" disabled={busy} onClick={()=>open(null)}>Odustani</button></div>
 </form></section>}
 <section>
 <input type="search" aria-label="Pretraži popis" placeholder={global?'Organizacija ili e-mail administratora':'Pretraži po e-mailu'} value={search} onChange={e=>filter(e.target.value)}/>
 {directory.isError?<p role="alert">{directory.error.message}</p>:directory.isPending?<p>Učitavam…</p>:!rows.length?<p>{search?'Nema rezultata.':'Popis je prazan.'}</p>:rows.map(r=>'email' in r?
 <div key={r.email} className="adminRow"><Users size={20}/><strong>{r.email}</strong><span>{titles[r.role]}</span></div>:
 <div key={r.id} className="adminRow"><Building2 size={22}/><div><strong>{r.name}</strong><div>Administratori · {r.admins.join(', ')||'—'}</div></div><span>Korisnika · {r.members}</span>
 {!target&&<button className="secondary" onClick={()=>{open(r);window.scrollTo(0,0)}}>+ Administrator</button>}</div>)}
 </section></div>
}
