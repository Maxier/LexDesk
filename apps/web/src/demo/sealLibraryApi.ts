import { csrf, request } from './live'

export interface SealEntry {
  id: string
  name: string
  category: string
  enabled: boolean
  opinionDefault: boolean
  revision: number
  updatedAt: string
}
const path = 'letters/seal-library'

export async function setOpinionSeal(row: SealEntry) {
  await request(path+'/'+row.id+'/opinion', {
    method:'PUT', headers:{'Content-Type':'application/json','X-CSRF-TOKEN':await csrf()},
    body:JSON.stringify({revision:row.revision,selected:!row.opinionDefault}),
  })
}

export function sealImage(entry: SealEntry, record?: string) {
  const query = new URLSearchParams({revision: String(entry.revision)})
  if (record) query.set('record', record)
  return '/api/oa/' + path + '/' + entry.id + '/image?' + query
}

export async function loadSeals(record?: string, signal?: AbortSignal): Promise<SealEntry[]> {
  return (await request(path + (record ? '?record=' + encodeURIComponent(record) : ''), {signal})).json()
}

export async function deleteSeal(row: SealEntry) {
  await request(path+'/'+row.id+'?revision='+row.revision,{method:'DELETE',headers:{'X-CSRF-TOKEN':await csrf()}})
}

export async function saveSeal(id: string, revision: number, name: string, category: string, enabled: boolean, image?: File): Promise<SealEntry> {
  const data = new FormData()
  data.append('name', name.trim())
  data.append('revision', String(revision))
  data.append('category', category)
  data.append('enabled', String(enabled))
  if (image) data.append('image', image)
  return (await request(path + '/' + id, {
    method:'PUT', headers:{'X-CSRF-TOKEN':await csrf()}, body:data,
  })).json()
}
