import Gps,{position,type Config as GpsConfig} from './Gps'
import Fleet from './Fleet'
import {Scada} from './Scada'
import {nameOf} from './channelNames'
import {Display,arrange,WidgetGrid,deviceRules,navigationStyle} from './Display'
import React,{useEffect,useRef,useState} from 'react'
import {useQuery,useQueries} from '@tanstack/react-query'
import {LayoutDashboard,Radio,MapPin,GitCompare,Map as MapIcon,Settings,Sun,Moon,AlertTriangle,WifiOff,Wifi,ChevronRight,ArrowLeft,Search,LayoutGrid,List,Activity,TrendingUp,TrendingDown,Download,RefreshCw,Thermometer,Zap,Battery,Clock,LineChart as ChartIcon,Table2,SlidersHorizontal} from 'lucide-react'
import {LineChart,Line,ResponsiveContainer,Tooltip,CartesianGrid,XAxis,YAxis,Legend,Brush} from 'recharts'
import * as L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import './datalog.css'
import './monitor.css'
import {AlarmPanel,type Feed} from './Alarms'
import {BellRing,Menu as MenuIcon,X,ChevronDown,UserRound,ArrowUpRight,Building2} from 'lucide-react'

export type Device={gps: GpsConfig|null;site_lat:number|null;site_lon:number|null;id:string;name:string;site:string|null;model:string|null;last:string|null;period:number|null;state:keyof typeof states;lat:number|null;lon:number|null}
export type Channel={alarm_priority:number;digital:boolean;key:string;label:string|null;unit:string;value:number|null;observed_at:string|null;received_at:string|null}
type Series={rows:[string,Record<string,number>][];limited:boolean}
type RequestFn=<T>(path:string,options?:RequestInit,signal?:AbortSignal)=>Promise<T>
export type Props={tenant:string;csrf?:string;request:RequestFn;manage?:(id:string)=>void}
const states={receiving:'Redovit prijam',delayed:'Kasni',stale:'Zastoj',never_received:'Bez podataka',unconfigured:'Bez intervala'}
const colors={receiving:'#16a478',delayed:'#d98c16',stale:'#e45955',never_received:'#8794a5',unconfigured:'#7186c0'}
const palette=['#1898c5','#ee9639','#26af84','#9a7ce7','#de647e','#4e79cb']
const fmt=(n:number)=>n.toLocaleString('hr-HR',{maximumSignificantDigits:7})
const formatted=(n:number,d?:number|null)=>d==null?fmt(n):n.toLocaleString('hr-HR',{minimumFractionDigits:d,maximumFractionDigits:d})
const date=(t:string|number|null)=>t==null?'—':new Date(t).toLocaleString('hr-HR')
const channelName=(c:Channel)=>nameOf(c)
const site=(d:Device)=>d.site||'Bez lokacije'
const late=(d:Device)=>d.state==='stale'||d.state==='delayed'
const base=(tenant:string,id:string)=>'/api/v1/tenants/'+tenant+'/devices/'+id
const latest=(p:Props,id:string)=>({queryKey:['tenant',p.tenant,'device',id],queryFn:({signal}:{signal:AbortSignal})=>p.request<{measurements:Channel[]}>(base(p.tenant,id)+'/latest',{},signal),refetchInterval:15000})
function LighthouseIcon({ size = 24 }: { size?: number }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <line x1="12" y1="1" x2="12" y2="3" />
      <line x1="8.5" y1="1.8" x2="9.5" y2="3.6" />
      <line x1="15.5" y1="1.8" x2="14.5" y2="3.6" />
      <rect x="9" y="4" width="6" height="3" rx="0.5" />
      <path d="M10 7 L8.5 19 L15.5 19 L14 7" />
      <line x1="9.1" y1="12" x2="14.9" y2="12" />
      <rect x="7" y="19" width="10" height="2" rx="0.5" />
      <path d="M3 22.5 Q5 21.5 7 22.5 Q9 23.5 11 22.5 Q13 21.5 15 22.5 Q17 23.5 19 22.5 Q21 21.5 23 22.5" />
    </svg>
  );
}
function MetricCard({
  decimals,
  icon,
  label,
  value,
  unit,
  color,
  prev,
}: {
  decimals?:number|null;
  icon: React.ReactNode;
  label: string;
  value?: number | null;
  unit?: string;
  color?: string;
  prev?: number | null;
}) {
  let trend: 'up' | 'down' | null = null;
  if (value != null && prev != null) {
    const threshold = Math.max(Math.abs(prev), 0.01) * 0.02; // 2% relative threshold
    if (value - prev > threshold) trend = 'up';
    else if (prev - value > threshold) trend = 'down';
  }

  return (
    <div className="metric-card card">
      <div className="metric-icon" style={{ color: color || 'var(--accent)' }}>{icon}</div>
      <div className="metric-label">{label}</div>
      <div className="metric-value">
        {value != null ? (
          <>
            <span>{formatted(value,decimals)}</span>
            {unit && <span className="metric-unit">{unit}</span>}
            {trend === 'up' && <TrendingUp size={13} style={{ color: 'var(--success)', marginLeft: 3 }} />}
            {trend === 'down' && <TrendingDown size={13} style={{ color: 'var(--danger)', marginLeft: 3 }} />}
          </>
        ) : (
          <span className="metric-na">—</span>
        )}
      </div>
    </div>
  );
}


export type Page='fleet'|'members'|'display'|'alarms'|'overview'|'objects'|'compare'|'map'|'sites'|'devices'|'catalog'
export function Menu({page,go,viewer,count,org,account}:{org:string;account:(close:()=>void)=>React.ReactNode;count:number;page:Page;go:(p:Page)=>void;viewer:boolean}){
 const config=React.useContext(Display)
 const [dark,setDark]=useState(()=>localStorage.getItem('mv-theme')==='dark')
 useEffect(()=>{document.documentElement.dataset.theme=dark?'dark':'light';localStorage.setItem('mv-theme',dark?'dark':'light')},[dark])
 const items=[['overview','Pregled',LayoutDashboard],['alarms','Alarmi',BellRing],['fleet','SCADA',Table2],['objects','Objekti',Radio],['compare','Usporedi',GitCompare],['map','Karta',MapIcon],['devices','Uređaji',Settings],['sites','Lokacije',MapPin],['catalog','Mjerni parametri',SlidersHorizontal]] as const
 const [popup,setPopup]=useState('')
 const bar=useRef<HTMLDivElement>(null)
 useEffect(()=>{
   function outside(e:PointerEvent){if(!bar.current?.contains(e.target as Node))setPopup('')}
   function escape(e:KeyboardEvent){if(e.key==='Escape')setPopup('')}
   document.addEventListener('pointerdown',outside);document.addEventListener('keydown',escape)
   return ()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape)}
 },[])
 const jump=(id:Page)=>{setPopup('');go(id)}
 const toggle=(s:string)=>setPopup(popup===s?'':s)
 return <div ref={bar} className={config.color==='#102839'?'topDeck':'topDeck custom'} style={navigationStyle(config.color)}>
 <button className="brand" onClick={()=>jump('overview')}>{config.logo?<img src={config.logo} alt=""/>:<LighthouseIcon size={28}/>}<span>{config.name||"Marivect"}</span></button>
 <nav id="mainMenu" className={'deckLinks '+(popup==='menu'?'expanded':'')} aria-label="Glavni izbornik">
 {items.slice(0,viewer?6:9).map(([id,name,Icon])=><button key={id} aria-current={page===id?'page':undefined} onClick={()=>jump(id)}><Icon size={17}/>{name}{id==='alarms'&&count>0&&<span className="navCount">{count}</span>}</button>)}
 </nav>
 <div className="deckTools">
 <button aria-label={dark?'Svijetla tema':'Tamna tema'} title={dark?'Svijetla tema':'Tamna tema'} onClick={()=>{setDark(!dark);setPopup('')}}>{dark?<Sun size={18}/>:<Moon size={18}/>}</button>
 <button className="userButton" aria-label="Račun i organizacija" aria-expanded={popup==='account'} onClick={()=>toggle('account')}><UserRound size={17}/><span>{org}</span><ChevronDown size={14}/></button>
 <button className="burger" aria-controls="mainMenu" aria-expanded={popup==='menu'} aria-label="Izbornik" onClick={()=>toggle('menu')}>{popup==='menu'?<X size={21}/>:<MenuIcon size={21}/>}</button>
 </div>{popup==='account'&&account(()=>setPopup(''))}
 </div>
}
function Badge({d}:{d:Device}){return <span className="mvBadge" style={{color:colors[d.state]}}><i/>{states[d.state]}</span>}
export function Monitor(p:Props&{feed:Feed;page:Page;go:(page:Page)=>void;selected:string;select:(id:string)=>void;filter:string;setFilter:(f:string)=>void;location:string;setLocation:(v:string)=>void}){
 const {tenant,page,go,selected,select,filter,setFilter,location,setLocation}=p
 const q=useQuery({queryKey:['tenant',tenant,'monitor'],queryFn:({signal})=>p.request<{devices:Device[]}>('/api/v1/tenants/'+tenant+'/monitor',{},signal),refetchInterval:30000})
 const [siteFilter,setSiteFilter]=useState('')
 const [search,find]=useState(''),[cards,setCards]=useState(false)
 const devices=q.data?.devices??[],active=devices.find(d=>d.id===selected)
 const sites=Array.from(new Set(devices.map(site))).sort((a,b)=>a.localeCompare(b,'hr'))
 const matches=(d:Device,f:string)=>!f||(f==='late'?late(d):d.state===f)
 const visible=devices.filter(d=>matches(d,filter)&&(!location||site(d)===location)&&[d.name,d.model,d.site].join(' ').toLowerCase().includes(search.trim().toLowerCase()))
 function list(f='',s=''){go('objects');setFilter(f);setLocation(s);find('')}
 function open(d:Device){select(d.id);window.scrollTo(0,0)}
 const alarmCount=new Map<string,number>()
 for(const e of p.feed.active)alarmCount.set(e.device,(alarmCount.get(e.device)??0)+1)
 const panel=(full=false,device?:string)=><AlarmPanel key={device||String(full)} feed={p.feed} full={full} device={device} open={id=>{select(id);window.scrollTo(0,0)}} all={()=>go('alarms')}/>
 const pending=devices.filter(d=>late(d)||!d.last).sort((a,b)=>Number(late(b))-Number(late(a)))
 const stats=[['','Objekata',Radio,'blue'],['receiving','Redovit prijam',Wifi,'blue'],['late','Kasni ili zastoj',AlertTriangle,'red'],['never_received','Bez podataka',WifiOff,'slate']] as const
 const cfg=React.useContext(Display)
 if(page==='alarms'&&!selected)return <div className="dl">{panel(true)}</div>
 if(q.isPending)return <p>Učitavam objekte…</p>
 if(q.isError&&(!q.data||page!=="fleet"||active))return <p role="alert">{q.error.message} <button onClick={()=>q.refetch()}>Pokušaj ponovno</button></p>
 return <div className="dl">{page==='fleet'&&<div hidden={!!active}><Fleet monitorFailed={q.isError} key={tenant} {...p} devices={devices} states={states} counts={alarmCount} open={open} suspended={!!active}/></div>}{active?<Detail alarms={panel(false,active.id)} key={active.id} {...p} d={active} back={()=>select('')}/>:page==='fleet'?null:page==='overview'?
 <div className="dashboard"><div className="dashboard-header"><div><h1>Operativni pregled</h1><p>Lokacije · {sites.length}　 Bez zadanog intervala · {devices.filter(d=>d.state==='unconfigured').length}</p></div>{p.manage&&<button className="btn" onClick={()=>go('display')}><Settings size={15}/> Uredi prikaz</button>}<button className="live-status" onClick={()=>q.refetch()}><span className="live-dot"/>Osvježi <span className="live-age">{new Date(q.dataUpdatedAt).toLocaleTimeString('hr-HR')}</span><RefreshCw size={13}/></button></div>
 <WidgetGrid config={cfg}>{{
 stats:<div className="stat-cards">{stats.map(([f,title,Icon,c])=><button key={f} className={"stat-card card kpi-"+(f||"all")} onClick={()=>list(f)}><div className={'stat-icon stat-icon-'+c}><Icon size={21}/></div><div className="stat-copy"><div className="stat-value">{devices.filter(d=>matches(d,f)).length}</div><div className="stat-label">{title}</div></div><ArrowUpRight className="drill" size={16}/><div className="ratio"><i style={{width:(100*devices.filter(d=>matches(d,f)).length/Math.max(1,devices.length))+'%'}}/></div></button>)}</div>,
 alarms:<div className="dispatch single">{panel()}</div>,
 reception:<div className="dispatch single"><div className="attention-panel card"><div className="section-title-row"><h2>Problemi s prijamom · {pending.length}</h2><button className="text-action" onClick={()=>list()}>Svi objekti →</button></div>
 {!devices.length?<div className="pad">Još nema uređaja. {p.manage&&<button className="btn" onClick={()=>p.manage?.('')}>Otvori registar</button>}</div>:!pending.length?<div className="pad">Nema zabilježenih kašnjenja.</div>:pending.map(d=><button className="attention-row" key={d.id} onClick={()=>open(d)}><span className="attention-dot" style={{background:colors[d.state]}}/><div className="attention-main"><strong>{d.name}</strong><span>{site(d)}</span></div><div className="attention-reason"><strong>Zadnji prijam</strong><span>{date(d.last)}</span></div><Badge d={d}/><ChevronRight size={17}/></button>)}</div></div>,
 sites:<><div className="regions-header"><h2>Lokacije</h2><input aria-label="Filtriraj lokacije" type="search" value={siteFilter} onChange={e=>setSiteFilter(e.target.value)} placeholder="Pronađi lokaciju…"/><button className="text-action" onClick={()=>go('map')}>Otvori kartu →</button></div>
 <div className="region-grid">{siteFilter&&!sites.some(s=>s.toLowerCase().includes(siteFilter.toLowerCase()))&&<p>Nema rezultata.</p>}{sites.filter(s=>s.toLowerCase().includes(siteFilter.toLowerCase())).map(s=>{const ds=devices.filter(d=>site(d)===s),alarms=ds.reduce((n,d)=>n+(alarmCount.get(d.id)??0),0),ok=ds.filter(d=>d.state==='receiving').length;return <button key={s} className="region-card card" onClick={()=>list('',s)}><div className="line"><MapPin size={16}/><strong>{s}</strong>{alarms>0&&<span className="navCount"><BellRing size={12}/> {alarms}</span>}<ChevronRight size={16}/></div><div className="region-availability"><span>Redovit prijam</span><strong>{ok} / {ds.length}</strong></div><div className="region-progress"><div className="region-progress-fill" style={{width:100*ok/ds.length+'%',background:'var(--success)'}}/></div><div className="region-signals"><span>Kasni ili zastoj · {ds.filter(late).length}</span><span>Bez podataka · {ds.filter(d=>!d.last).length}</span></div></button>})}</div></>,
 map:<div className="overviewMap card"><SiteMap devices={devices} open={open} alarms={alarmCount} embedded/></div>
 }}</WidgetGrid></div>
 :page==='map'?<SiteMap alarms={alarmCount} devices={devices} open={open}/>:page==='compare'?<Compare {...p} devices={devices}/>:
 <div className="objects-page"><div className="page-header"><h2>Objekti · {visible.length}</h2><div className="filter-tabs">{[List,LayoutGrid].map((Icon,i)=><button key={i} title={i?'Kartice':'Popis'} className={'filter-tab '+(cards===!!i?'active':'')} onClick={()=>setCards(!!i)}><Icon size={17}/></button>)}</div></div>
 <div className="objects-filters"><div className="filter-search"><Search size={16} className="filter-search-icon"/><input type="search" placeholder="Naziv, model ili lokacija…" value={search} onChange={e=>find(e.target.value)}/></div>
 <select aria-label="Lokacija" value={location} onChange={e=>setLocation(e.target.value)}><option value="">Sve lokacije</option>{sites.map(s=><option key={s}>{s}</option>)}</select>
 <select aria-label="Prijam" value={filter} onChange={e=>setFilter(e.target.value)}><option value="">Svi statusi</option><option value="late">Kasni ili zastoj</option>{Object.entries(states).map(([v,title])=><option key={v} value={v}>{title}</option>)}</select></div>
 <div className={cards?'region-grid':'operational-list card'}>{!visible.length&&<div className="pad">Nema rezultata. <button className="btn" onClick={()=>list()}>Očisti filtre</button></div>}{visible.map(d=><button key={d.id} className={cards?'card mvTile':'operational-row'} onClick={()=>open(d)}><span className="status-dot" style={{background:colors[d.state]}}/><div className="operational-main"><div className="operational-name-row"><strong>{d.name}</strong></div><div className="operational-meta"><span><MapPin size={12}/>{site(d)}</span>{d.model}</div></div><div className="operational-health"><strong>Zadnji prijam</strong><span>{date(d.last)}</span></div><div className="operational-status">{alarmCount.has(d.id)&&<span className="navCount">Alarmi · {alarmCount.get(d.id)}</span>}<Badge d={d}/></div><ChevronRight size={18} className="operational-chevron"/></button>)}</div></div>}</div>
}
function SiteMap({devices,open,alarms,embedded=false}:{embedded?:boolean;alarms:Map<string,number>;devices:Device[];open:(d:Device)=>void}){
 const ref=useRef<HTMLDivElement>(null)
 const view=useRef<{center:L.LatLng;zoom:number}|null>(null)
 const located=devices.filter(d=>d.lat!=null&&d.lon!=null)
 const action=useRef(open);action.current=open
 const key=JSON.stringify(located.map(d=>[d.id,d.name,d.lat,d.lon,d.gps,d.state,alarms.get(d.id)]))
 useEffect(()=>{if(!ref.current||!located.length)return
 const map=L.map(ref.current,{scrollWheelZoom:!embedded})
 L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,referrerPolicy:'strict-origin-when-cross-origin',attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'}).addTo(map)
 const groups=new Map<string,Device[]>()
 for(const d of located){const k=d.lat+','+d.lon;groups.set(k,[...groups.get(k)??[],d])}
 const bounds=L.latLngBounds([])
 for(const ds of groups.values()){const d=ds.find(late)??ds[0],pos=L.latLng(d.lat!,d.lon!);bounds.extend(pos)
 for(const item of ds){
  const g=item.gps
  if(!g)continue
  const centre=L.latLng(g.anchor_lat,g.anchor_lon)
  const color=g.stale?'#64748b':(g.metres??0)>g.radius?'#dc2626':'#008272'
  const zone=L.circle(centre,{radius:g.radius,color,weight:2,fillOpacity:0.1}).addTo(map)
  bounds.extend(zone.getBounds())
  L.polyline([centre,pos],{color,weight:2,dashArray:'5 4'}).addTo(map)
  L.circleMarker(centre,{radius:4,color,fillOpacity:1}).addTo(map).bindTooltip('Sidrište · '+g.radius+' m')
 }
 const box=document.createElement('div')
 for(const item of ds){const b=document.createElement('button');b.textContent=item.name+(item.gps?' · '+position(item)+' · '+date(item.gps.stamp):'')+(alarms.has(item.id)?' · Alarmi '+alarms.get(item.id):'')+' →';b.onclick=()=>action.current(item);box.append(b)}
 L.circleMarker(pos,{radius:9,color:'#fff',weight:2,fillColor:ds.some(v=>alarms.has(v.id))?'#e11d48':d.gps?.stale?'#64748b':colors[d.state],fillOpacity:1}).addTo(map).bindTooltip(()=>{const el=document.createElement('span');el.textContent=ds.map(v=>v.name).join(', ');return el}).bindPopup(box)}
 if(view.current)map.setView(view.current.center,view.current.zoom);else map.fitBounds(bounds,{maxZoom:located.some(d=>d.gps)?18:13,padding:[30,30]});const observer=new ResizeObserver(()=>map.invalidateSize());observer.observe(ref.current);return ()=>{view.current={center:map.getCenter(),zoom:map.getZoom()};observer.disconnect();map.remove()}
 },[key,embedded])
 return <><h2>Karta objekata</h2><p>{located.length} od {devices.length} uređaja ima poznat položaj. GPS nadzor · {devices.filter(d=>d.gps).length}.</p>{located.length>0&&<div className="mvMap" ref={ref}/>}
 {!embedded&&devices.filter(d=>d.gps).map(d=><button className="btn" key={d.id} onClick={()=>open(d)}>{d.name} · {position(d)}</button>)}</>
}
function Detail(p:Props&{alarms:React.ReactNode;d:Device;back:()=>void}){
 const {d,back}=p
 const q=useQuery(latest(p,d.id))
 const channels=q.data?.measurements??[]
 const rules=deviceRules(React.useContext(Display),d.id)
 const cards=arrange(channels,rules,'card'),columns=arrange(channels,rules,'column')
 const analog=channels.filter(c=>!c.digital),digital=cards.filter(c=>c.digital)
 if(!rules.length)digital.sort((a,b)=>(b.value??-1)-(a.value??-1))
 const [tab,setTab]=useState('SCADA'),[focus,setFocus]=useState('')
 const groups=new Map<string,Channel[]>()
 for(const c of cards.filter(c=>!c.digital)){const title=/^(v|a|ma|mv|w|wh|ah|kw|mah)$/i.test(c.unit)?'Energija':/^(°c|%|hpa|m\/s|mm|°|bar)$/i.test(c.unit)?'Okoliš':'Mjerenja';groups.set(title,[...groups.get(title)??[],c])}
 return <div className="object-detail"><div className="detail-header"><button className="back-link" onClick={back}><ArrowLeft size={16}/> Natrag</button><div className="line"><div className="detail-name-row"><h2>{d.name}</h2><Badge d={d}/></div>{p.manage&&<button className="btn" onClick={()=>p.manage?.(d.id)}><Settings size={15}/> Postavke</button>}</div><div className="detail-meta"><MapPin size={14}/>{site(d)} · {d.model||'Udaljeni uređaj'} <Clock size={14}/> Zadnji prijam {date(d.last)}</div></div>
 {p.alarms}<div className="detail-tabs">{['SCADA','Pregled','GPS','Grafovi','Tablica'].filter(t=>t!=='Grafovi'||analog.length>0).map((t,i)=>{const Icon=t==='GPS'?MapPin:t==='Tablica'?Table2:t==='SCADA'?LayoutGrid:t==='Grafovi'?ChartIcon:Activity;return <button key={t} className={'tab-btn '+(tab===t?'active':'')} onClick={()=>setTab(t)}><Icon size={16}/>{t}</button>})}</div>
 {q.isPending?<p>Učitavam mjerenja…</p>:q.isError?<p role="alert">{q.error.message}</p>:!channels.length&&tab!=='SCADA'&&tab!=='GPS'?<p>Nema povezanih kanala.</p>:<>
 {tab==='Pregled'&&<><div className="line"><span>Očekivani interval · {d.period?d.period+' s':'nije zadan'}</span><button className="btn" onClick={()=>q.refetch()}><RefreshCw size={14}/> Osvježi</button></div>
 {!cards.length&&<p>Sve kartice su skrivene u postavkama prikaza.</p>}
 {digital.length>0&&<div><h3>Digitalna stanja · {digital.filter(c=>c.value===1).length} aktivno</h3><div className="metrics-grid">{digital.map(c=><div key={c.key} className={'card bit '+(c.value==null?'unknown':!c.alarm_priority?'signal':c.value===1?'on':'off')}><strong>{channelName(c)}</strong><div><i/>{c.value==null?'Nema podatka':c.value===1?'1 · Aktivno':'0 · Neaktivno'}</div><time>{date(c.observed_at)}</time></div>)}</div></div>}
 {Array.from(groups).map(([name,ch])=><div key={name}><h3>{name}</h3><div className="metrics-grid">{ch.map(c=>{const Icon=/^m?v$/i.test(c.unit)?Battery:/^m?a$/i.test(c.unit)?Zap:/°c/i.test(c.unit)?Thermometer:Activity;return <button className="metricLink" key={c.key} onClick={()=>{setFocus(c.key);setTab('Grafovi')}}><MetricCard decimals={rules.find(r=>r.key===c.key)?.decimals} icon={<Icon size={19}/>} label={channelName(c)} value={c.value} unit={c.unit}/><time>{date(c.observed_at)}</time><ChartIcon className="metricAction" size={16}/></button>})}</div></div>)}</>}
 {tab==='GPS'?<Gps {...p} channels={channels} key={JSON.stringify([d.id,d.gps?.north,d.gps?.east,d.gps?.radius,d.gps?.anchor_lat,d.gps?.anchor_lon])}/>:tab==='SCADA'?<Scada period={d.period} tenant={p.tenant} device={d.id} channels={channels} request={p.request} csrf={p.csrf} stale={late(d)||!d.last}/>:tab==='Tablica'&&!columns.length?<p>Svi stupci su skriveni u postavkama prikaza.</p>:tab!=='Pregled'&&<Analysis {...p} devices={[d]} choices={[tab==='Tablica'?columns:analog]} table={tab==='Tablica'} focus={focus}/>}</>}
 </div>
}
function Compare(p:Props&{devices:Device[]}){
 const [ids,set]=useState<string[]>([])
 const devices=ids.flatMap(id=>p.devices.filter(d=>d.id===id))
 const queries=useQueries({queries:devices.map(d=>latest(p,d.id))})
 return <><div className="eyebrow">Analiza</div><h2>Usporedi objekte</h2><div className="card pad"><div className="line">{devices.map(d=><button className="btn" key={d.id} onClick={()=>set(ids.filter(id=>id!==d.id))}>{d.name} ×</button>)}{ids.length<4&&<select aria-label="Dodaj objekt" value="" onChange={e=>set([...ids,e.target.value])}><option value="" disabled>Dodaj objekt ({ids.length}/4)</option>{p.devices.filter(d=>!ids.includes(d.id)).map(d=><option key={d.id} value={d.id}>{d.name} · {site(d)}</option>)}</select>}</div></div>
 {queries.some(q=>q.isError)?<p role="alert">Dohvat kanala nije uspio.</p>:devices.length<2?<p>Odaberi dva do četiri objekta.</p>:queries.every(q=>q.data)?<Analysis key={ids.join()} {...p} devices={devices} choices={queries.map(q=>q.data!.measurements.filter(c=>!c.digital))} table={false} focus=""/>:<p>Učitavam kanale…</p>}</>
}
const localInput=(ms:number)=>new Date(ms-new Date(ms).getTimezoneOffset()*60000).toISOString().slice(0,16)
function Analysis(p:Props&{devices:Device[];choices:Channel[][];table:boolean;focus:string}){
 const precision=new Map(deviceRules(React.useContext(Display),p.devices[0].id).map(r=>[r.key,r.decimals]))
 const {devices,choices,table,focus}=p,compare=devices.length>1
 const [hours,setHours]=useState(24),[minutes,setMinutes]=useState(0),[from,setFrom]=useState(()=>localInput(Date.now()-86400000)),[to,setTo]=useState(()=>localInput(Date.now())),[limit,setLimit]=useState(100)
 const [keys,choose]=useState<string[]>(()=>compare?[]:focus?[focus]:[...choices[0]].sort((a,b)=>Number(a.value==null)-Number(b.value==null)).slice(0,4).map(c=>c.key))
 const [channel,setChannel]=useState<string[]>([])
 const common=choices[0].filter(c=>choices.every(list=>list.some(x=>x.unit===c.unit)))
 const first=common.find(c=>c.key===channel[0])??common[0]
 const lines=compare?choices.map((list,i)=>list.find(c=>c.unit===first?.unit&&c.key===channel[i])??list.find(c=>c.unit===first?.unit&&channelName(c)===channelName(first))??list.find(c=>c.unit===first?.unit)!).filter(Boolean):choices[0].filter(c=>table||keys.includes(c.key))
 const valid=hours>0||(Date.parse(to)>Date.parse(from)&&Date.parse(to)-Date.parse(from)<=31*86400000)
 const results=useQueries({queries:devices.map(d=>({queryKey:['tenant',p.tenant,'series',d.id,hours,minutes,hours?'':from,hours?'':to],enabled:valid,refetchInterval:hours?30000:false as const,queryFn:({signal}:{signal:AbortSignal})=>{
 const end=hours?Date.now():Date.parse(to),start=hours?end-hours*3600000:Date.parse(from)
 const params=new URLSearchParams({start:new Date(start).toISOString(),end:new Date(end).toISOString(),minutes:String(minutes)})
 return p.request<Series>(base(p.tenant,d.id)+'/series?'+params,{},signal)
 }}))})
 const merged=new Map<number,Record<string,number>>()
 results.forEach((q,i)=>q.data?.rows.forEach(([ts,vals])=>{const t=Date.parse(ts),row=merged.get(t)??{t};lines.forEach((c,j)=>{if((!compare||j===i)&&typeof vals[c.key]==='number')row['v'+j]=vals[c.key]});if(Object.keys(row).length>1)merged.set(t,row)}))
 const rows=Array.from(merged.values()).sort((a,b)=>a.t-b.t)
 const title=(i:number)=>(compare?devices[i].name+' · ':'')+channelName(lines[i])+(lines[i].digital?' (0/1)':lines[i].unit?' ('+lines[i].unit+')':'')
 function csv(){
 const quote=(s:string)=>'"'+(/^[=+@\-\t\r]/.test(s)?"'":'')+s.replaceAll('"','""')+'"'
 const data=[['Vrijeme UTC',...lines.map((_,i)=>quote(title(i)))].join(';'),...rows.map(r=>[new Date(r.t).toISOString(),...lines.map((_,i)=>String(r['v'+i]??'').replace('.',','))].join(';'))]
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\uFEFF'+data.join('\r\n')],{type:'text/csv;charset=utf-8'}));a.download='Marivect-'+new Date(rows[0].t).toISOString().slice(0,10)+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)
 }
 if(compare&&!first)return <p>Odabrani objekti nemaju kanale sa zajedničkom mjernom jedinicom.</p>
 return <div className="analysis">
 <div className="line"><div className="range-selector">{[6,24,168,720,0].map(h=><button key={h} className={'filter-tab '+(hours===h?'active':'')} onClick={()=>{setHours(h);setLimit(100)}}>{h===0?'Od–do':h>=168?h/24+' d':h+' h'}</button>)}</div>
 <select aria-label="Rezolucija" value={minutes} onChange={e=>setMinutes(Number(e.target.value))}><option value={0}>Izvorni zapisi</option>{[10,60,1440].map((n,i)=><option key={n} value={n}>{table&&choices[0].some(c=>c.digital)?'Interval':'Prosjek'} · {['10 min','1 h','24 h'][i]}</option>)}</select>
 <button className="btn" disabled={!rows.length||!valid||results.some(r=>r.isError)} onClick={csv}><Download size={15}/> CSV</button></div>
 {!hours&&<div className="line"><label>Od<input type="datetime-local" value={from} onChange={e=>setFrom(e.target.value)}/></label><label>Do<input type="datetime-local" value={to} onChange={e=>setTo(e.target.value)}/></label></div>}
 {compare?<div className="line">{choices.map((list,i)=><label key={i}>{devices[i].name}<select value={lines[i]?.key} onChange={e=>{const next=[...channel];next[i]=e.target.value;setChannel(next)}}>{(i?list.filter(c=>c.unit===first.unit):common).map(c=><option key={c.key} value={c.key}>{channelName(c)} · {c.unit}</option>)}</select></label>)}</div>:!table&&<div className="chpick">{choices[0].map(c=><button key={c.key} aria-pressed={keys.includes(c.key)} onClick={()=>choose(keys.includes(c.key)?keys.filter(k=>k!==c.key):[...keys,c.key])}>{channelName(c)} · {c.unit}</button>)}</div>}
 <p className="hint">{rows.length} zapisa · {Intl.DateTimeFormat().resolvedOptions().timeZone}{minutes>0?' · UTC intervali · analogni prosjek, digitalni 1 ako je barem jednom aktivan':''}</p>
 {results.some(q=>q.data?.limited)&&<p>Prikaz i izvoz obuhvaćaju do 5.000 najnovijih vremenskih redaka po uređaju. Skrati razdoblje za više detalja.</p>}
 {!valid?<p>Odaberi razdoblje do 31 dana s krajem nakon početka.</p>:results.some(q=>q.isError)?<p role="alert">Dohvat povijesti nije uspio.</p>:results.some(q=>q.isPending)?<p>Učitavam povijest…</p>:!lines.length?<p>Odaberi kanal.</p>:!rows.length?<p>Nema mjerenja za odabrano razdoblje.</p>:table?
 <div className="card measurements-table-card"><div className="table-scroll measurements-table-scroll"><table><thead><tr><th>Vrijeme</th>{lines.map((c,i)=><th key={i} title={channelName(c)}>{title(i)}</th>)}</tr></thead><tbody>{rows.slice(-limit).reverse().map(r=><tr key={r.t}><td>{date(r.t)}</td>{lines.map((_,i)=><td key={i}>{r['v'+i]==null?'—':formatted(r['v'+i],lines[i].digital?null:precision.get(lines[i].key))}</td>)}</tr>)}</tbody></table></div>{limit<rows.length&&<button className="btn" onClick={()=>setLimit(limit+100)}>Prikaži još 100</button>}</div>:
 Array.from(new Set(lines.map(c=>c.unit))).map(unit=><div className="card pad" key={unit}><strong>{unit||'Bez jedinice'}</strong>
 <ResponsiveContainer width="100%" height={320}><LineChart data={rows} margin={{top:18,right:16,left:0,bottom:0}}><CartesianGrid stroke="var(--border)" strokeDasharray="3 4"/><XAxis dataKey="t" type="number" domain={['dataMin','dataMax']} tickFormatter={v=>new Date(v).toLocaleString('hr-HR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})} minTickGap={44}/><YAxis width={72} domain={['auto','auto']} tickFormatter={fmt}/><Tooltip labelFormatter={v=>date(Number(v))} contentStyle={{background:'var(--bg2)',border:'1px solid var(--border)'}}/><Legend/><Brush dataKey="t" height={20} tickFormatter={date} fill="var(--bg2)" stroke="var(--text2)"/>
 {lines.map((c,i)=>c.unit===unit&&<Line key={i} dataKey={'v'+i} name={title(i)} stroke={palette[i%6]} strokeWidth={2} dot={rows.length<25} connectNulls isAnimationActive={false}/>)}</LineChart></ResponsiveContainer>
 {lines.map((c,i)=>{if(c.unit!==unit)return null;const v=rows.map(r=>r['v'+i]).filter(Number.isFinite);return <div className="summary" key={i}><strong>{title(i)}</strong>{v.length?<><span>Min {fmt(Math.min(...v))}</span><span>Prosjek {fmt(v.reduce((a,b)=>a+b,0)/v.length)}</span><span>Maks {fmt(Math.max(...v))}</span></>:'Bez podataka'}</div>})}</div>)}
 </div>
}
