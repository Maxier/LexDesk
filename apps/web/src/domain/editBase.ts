import { specs, join, type Row, type Data } from './catalog'
import { check, partyLinks } from './model'
import { intakeFiles } from './intakeForm'

// Values are captured when opening the editor, not when refreshing the ledger.
export function editBase(row: Row): Data {
  const values: Data = {}
  for (const f of specs[row.kind]?.fields || []) {
    const k=f.key
    values[k]=f.type==='party' ? join(partyLinks(row,k as 'client'|'opponent').map(x=>x.id?'@client:'+x.id:x.name))
      : (k==='title'||k==='caseId'||k==='team'||k==='status' ? row[k] : row.data[k]) || ''
  }
  if (row.kind === 'intake') Object.assign(values, intakeFiles(row.data))
  return values
}

export function editChanges(kind:string, values:Data, original?:Data):Data {
  if (!original) return values
  const changes:Data = {}
  for (const [key,value] of Object.entries(values)) {
    if (original[key] === value) continue
    const type = specs[kind]?.fields.find(field=>field.key===key)?.type
    if ((type==='money'||type==='number') && value && original[key] && Number(original[key])===Number(value)) continue
    changes[key]=value
  }
  return changes
}

export function mergeEdit(row: Row, changes: Data, original?: Data) {
  if (!original) throw Error('请更新客户端并重新打开此记录后再保存，避免覆盖已修改的内容')
  const current=editBase(row)
  const result={...current,...changes}
  for (const key of Object.keys(changes)) {
    if (!Object.hasOwn(current,key)) continue
    check(Object.hasOwn(original,key),'缺少原始字段，请重新打开记录')
    if (original[key]===current[key]) continue
    if (changes[key]===original[key]) result[key]=current[key]
    else if (changes[key]!==current[key]) {
      const label=specs[row.kind].fields.find(f=>f.key===key)?.label || key
      throw Error('「'+label+'」已被修改，请核对该字段后再保存')
    }
  }
  return result
}
