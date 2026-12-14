export type ChannelInfo = {
  key: string
  label?: string | null
  table_name?: string | null
  field_name?: string | null
  unit: string
  digital: boolean
}

export const generated = (key: string) => /^cb_[a-f0-9]{32}$/i.test(key)

export function readable(key: string) {
  return generated(key) ? 'Campbell kanal · ' + key.slice(-6) : key
}

export function nameOf(c: ChannelInfo) {
  const label = c.label?.trim()
  return (label && !generated(label) ? label : c.field_name) || readable(c.key)
}

export function sourceOf(c: ChannelInfo) {
  return [c.table_name, c.field_name !== nameOf(c) ? c.field_name : null]
    .filter(Boolean).join(' → ') || (!generated(c.key) && c.key !== nameOf(c) ? c.key : '')
}

export function optionName(c?: ChannelInfo) {
  return c ? [nameOf(c), sourceOf(c), c.digital ? '0/1' : c.unit].filter(Boolean).join(' · ') : 'Nedostupan kanal'
}

export type DeviceChannel = ChannelInfo & {device_id:string;device_name:string;site:string|null}

export function byDevice(list:DeviceChannel[]){
  const groups=new Map<string,DeviceChannel[]>()
  for(const c of list){
    const group=groups.get(c.device_id)??[]
    group.push(c)
    groups.set(c.device_id,group)
  }
  return groups
}

export function describeChannels(list: ChannelInfo[]) {
  const groups = new Map<string,{names:Set<string>,details:Set<string>}>()
  for (const c of list) {
    const group = groups.get(c.key) ?? {names:new Set<string>(),details:new Set<string>()}
    group.names.add(nameOf(c))
    group.details.add([sourceOf(c), c.digital ? 'Digitalni' : c.unit].filter(Boolean).join(' · '))
    groups.set(c.key,group)
  }
  return new Map([...groups].map(([key,g]) => [key,{
    name:[...g.names].join(' / '), detail:[...g.details].filter(Boolean).join(' / ')
  }] as const).sort((a,b)=>a[1].name.localeCompare(b[1].name,'hr',{numeric:true})))
}
