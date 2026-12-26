import { groups, join, list, processNames, specs, type Row, type Store } from '../../web/src/domain/catalog'
import { display, valueOf, fieldName } from '../../web/src/domain/ledger'
import { receiptBreakdown } from '../../web/src/domain/caseTimeline'
import { money } from '../../web/src/domain/format'
import { access, allowed, archiveRequired, editable, get, issues, label, of, projected, rolesOf, partyLinks, resumableTask } from '../../web/src/domain/model'
import { buttons, noticeRows } from '../../web/src/domain/operations'
import type { Submission } from '../../web/src/domain/applicationForm'

export { archiveRequired, get, issues, label }
export type { Row, Store }

export const approvals = [
  { key: 'pending', label: '待我审批' },
  { key: 'handled', label: '我已办理' },
  { key: 'initiated', label: '我发起的' },
]

export function lookup(store: Store, person: Row, page: string) {
  const rows = page === 'messages'
    ? access(store, person).menus.has(page) ? noticeRows(store, person) : []
    : projected(store, person, page)
  return [...rows].sort((first, second) => second.date.localeCompare(first.date))
}

export function approvalActions(store: Store, person: Row, row: Row) {
  if (row.kind !== 'tasks' || !projected(store, person, 'pending').some(item => item.id === row.id)) return []
  return buttons(store, person, row, 'pending').filter(action => ['通过', '退补', '拒绝'].includes(action))
}

export function permission(store: Store, person: Row, key: string) {
  return access(store, person).menus.has(key)
}

export function roleNames(store: Store, person: Row) {
  return rolesOf(store, person).map(role => role.title)
}

export function sourceFor(store: Store, row: Row) {
  return row.kind === 'tasks' ? get(store, row.data.source) : row
}

export function submittedSource(task: Row, source: Row) {
  if (task.kind !== 'tasks' || !task.data.snapshot || source.kind === 'applications') return source
  try {
    const snapshot = JSON.parse(task.data.snapshot)
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return source
    if(task.data.instanceId===source.data.instanceId)
      for(const key of ['financeReceived','refundDue','refundPaid','refundVoucher','financeNote','financeCheckedBy','financeCheckedAt','postedFee','letterDeposit','depositCheckedBy','verifiedDeposit','issuedNo','issuedDay','conflictDecision'])
        if(source.data[key])snapshot[key]=source.data[key]
    if (source.kind==='opinions' && source.data.stampedFile) snapshot.stampedFile=source.data.stampedFile
    if (source.kind==='letters' && task.data.instanceId===source.data.instanceId &&
        (source.data.letterNo || (source.data.documentMode==='模板生成' && source.data.materials)))
      for (const key of ['materials','letterNo','letterDate','stampedFile'])
        if (source.data[key]) snapshot[key]=source.data[key]
    return { ...source, data: snapshot as Row['data'] }
  } catch {
    return source
  }
}

export function moduleFor(kind: string) {
  return groups.find(group => group.pages.some(page => page.key === kind))?.id
}

export function canCorrect(store: Store, person: Row, row: Row, selected?: Row) {
  if (row.owner !== person.id || !['待补正','已撤回'].includes(row.status)) return false
  if (selected?.kind==='tasks' && resumableTask(store,row)?.id!==selected.id) return false
  if (row.kind==='office' && row.data.projectId) return false
  if (row.kind==='deposits' && row.status!=='待补正') return false
  if (row.kind === 'applications') return allowed(store, person, 'launch', '编辑')
  return !!processNames[row.kind] && editable(row) && allowed(store, person, row.kind, '编辑')
}

export function sourceFields(row: Row) {
  return (specs[row.kind]?.fields || []).filter(field =>
    !['title', 'team', 'caseId'].includes(field.key) &&
    ['text', 'textarea', 'money', 'number', 'date', 'select', 'upload'].includes(field.type || 'text'))
}

export function attachmentKeys(store: Store, row: Row, includeCaseFiles: boolean) {
  const files = includeCaseFiles ? of(store, 'files').filter(file => file.caseId === row.id) : []
  const related = [row, ...files]
  const keys = related.flatMap(record => {
    const fields = [...(specs[record.kind]?.fields || []).filter(field => field.type === 'upload').map(field => field.key), 'formMaterials', 'materials']
    if (['seals','letters','opinions'].includes(record.kind)) fields.push('stampedFile')
    return fields.flatMap(field => list(record.data[field]))
  })
  return [...new Set(keys.filter(key => key.includes('~')))]
}

export function correctionValues(row: Row, edited: Record<string, string>) {
  const values: Record<string,string> = {}
  for (const field of specs[row.kind]?.fields || []) {
    if (field.key === 'title' || field.key === 'team' || field.key === 'caseId') values[field.key] = row[field.key]
    else if (field.type === 'party') values[field.key] = join(partyLinks(row,field.key as 'client'|'opponent').map(p=>p.id?'@client:'+p.id:p.name))
    else values[field.key] = edited[field.key] ?? row.data[field.key] ?? ''
  }
  return values
}

export function addAttachment(value: string, key: string) {
  return join([...list(value), key])
}

export function removeAttachment(value: string, key: string) {
  return join(list(value).filter(item => item !== key))
}

export function formSnapshot(row: Row | undefined): Submission | null {
  try {
    const raw = row?.kind === 'applications' ? row.data.snapshot : row?.data.applicationForm
    return raw ? JSON.parse(raw) as Submission : null
  } catch {
    return null
  }
}

export function detailFields(store: Store, row: Row) {
  if(row.kind==='cashDeposits')return ['depositType','amount','voucher'].map(key=>({
    key,label:fieldName(row.kind,key),value:display(store,row,key)
  }))
  const fields=(specs[row.kind]?.fields || []).filter(field =>
    !['title', 'team', 'caseId','placement'].includes(field.key) && field.type !== 'upload' && valueOf(row, field.key))
    .map(field => ({ key: field.key, label: field.label, value: display(store, row, field.key) }))
  for(const key of ['letterStage','letterDeposit','depositDue','verifiedDeposit','depositCheckedBy','postedFee','financeReceived','refundDue','refundPaid','refundVoucher','financeNote','financeCheckedBy','financeCheckedAt','conflictFlag','conflictCheckedAt','conflictDecision','issuedNo','letterNo','issuedDay','archiveNo','archivedDay','paidDay','ticket','voucher']){
    if(row.data[key]&&!fields.some(f=>f.key===key))fields.push({key,label:fieldName(row.kind,key),value:display(store,row,key)})
  }
  for(const part of receiptBreakdown(row))fields.push({key:part.title+part.index,label:part.title,value:(part.date?part.date+' · ':'')+'¥'+money(part.value)})
  return fields
}

export function messageUnread(message: Row, person: Row) {
  return !list(message.data.readers).includes(person.id)
}

export function rowNumber(row: Row, source: Row | undefined) {
  return source?.data.intakeNo || source?.data.caseNo || source?.data.no || row.data.intakeNo || row.data.caseNo || row.id
}

export function businessLabel(row: Row, source: Row | undefined) {
  return row.data.process || (source && processNames[source.kind]) || source?.data.type || row.data.type || ''
}
