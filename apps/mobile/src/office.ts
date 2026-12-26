import { list, specs, type Data, type Field, type Row, type Store } from '../../web/src/domain/catalog'
import { access, allowed, assignableTeams, canSee, get, label, of, partyLinks, rule } from '../../web/src/domain/model'
import { ledgerRows } from '../../web/src/domain/ledger'
import { day } from '../../web/src/domain/format'
import { projectMembers } from '../../web/src/domain/projects'
import { intakeFiles, intakeMaterialRequirement } from '../../web/src/domain/intakeForm'
import { formField } from '../../web/src/domain/dictionaries'

import {activeAdviser} from '../../web/src/domain/matterFlow'
export const launches = { loans:'借阅申请',closing:'结案与解除',archives:'归档申请',files:'卷宗材料登记',letters: '开函申请', opinions: '合同审查意见书', seals: '用印申请', invoices: '开票申请', intake: '受案申请', expenses: '费用报销', office: '考勤与日常申请' }
export const offices = [
  { key: 'launch', title: '发起申请', pages: Object.keys(launches), icon: 'launch' },
  { key: 'calendar', title: '我的日程', pages: ['calendar'], icon: 'calendar' },
  { key: 'directory', title: '通讯录', pages: ['directory'], icon: 'clients' },
  { key: 'projects', title: '项目协作', pages: ['projects','projectTasks'], icon: 'projects' },
  { key: 'archives', title: '卷宗档案', pages: ['files','archives','archived','loans'], icon: 'archives' },
  { key:'documents',title:'函件与用印',pages:['letters','opinions','seals','issued'],icon:'letters' },
  { key: 'finance', title: '财务与押金', pages: ['contracts','receipts','invoices','deposits','expenses'], icon: 'invoices' },
  { key: 'clients', title: '客户', pages: ['clients'], icon: 'clients' },
]
export function officeEntries(s: Store, p: Row) {
  const menus = access(s,p).menus
  return offices.filter(item => item.pages.some(key => menus.has(key) && (item.key !== 'launch' || allowed(s,p,key,'编辑'))))
}
export function records(s: Store,p: Row,page: string,fund='公函押金') {
  if (!access(s,p).menus.has(page)) return []
  if (page === 'projects') return of(s,page).filter(r => projectMembers(r).includes(p.id) && canSee(s,p,r))
  const rows = ledgerRows(s,p,page,fund)
  if (page === 'calendar') return rows.filter(r => r.owner === p.id || r.data.person === p.id)
    .sort((a,b) => (a.data.day+a.data.time).localeCompare(b.data.day+b.data.time))
  return rows
}
export function occursOn(row: Row, date: string) {
  if (row.data.day === date) return true
  return row.data.repeat === '每周' && date >= row.data.day &&
    (Date.parse(date) - Date.parse(row.data.day)) % 604800000 === 0
}
export function changeOfficeDay(values: Data, day: string) {
  if (!values.leaveEnd || values.leaveEnd < day || values.leaveEnd === values.day) values.leaveEnd = day
  values.day = day
}

export function draftValues(s: Store, p: Row, kind: string, existing?: Row, draft?: Data): Data {
  const values: Data = {}
  const defaults: Data = { handover:p.id, ...(kind==='closing'?{type:'解除委托'}:{}), ...(kind==='files'?{carrier:'纸质'}:{}), team: '', lawyer: p.id, person: p.id, copies: '1',
    time: '09:00', endTime: '10:00', remind: '30' }
  for (const f of specs[kind].fields) {
    if (existing) {
      if (f.key === 'title' || f.key === 'team' || f.key === 'caseId') values[f.key] = existing[f.key]
      else if (f.type === 'party') values[f.key] = partyLinks(existing,f.key as 'client'|'opponent').map(link => link.id ? '@client:'+link.id : link.name).join('、')
      else values[f.key] = existing.data[f.key] || ''
    } else values[f.key] = defaults[f.key] || formField(s,kind,f).options?.[0] || (f.type === 'date' ? day() : '')
  }
  if (kind==='letters' && !existing) {
    values.letterFormat=''
    values.representedParty=''
  }
  if (draft && !existing) Object.assign(values, draft)
  if (kind === 'office') {
    values.leaveMode ||= '整天'
    values.leaveEnd ||= values.day
    values.startSession ||= '上午'
    values.endSession = existing?.data.endSession || draft?.endSession || '下午'
    values.leaveStartTime ||= '09:00'
    values.leaveEndTime ||= '18:00'
  }
  if (kind === 'intake') {
    if (existing || draft) Object.assign(values, intakeFiles(existing?.data || draft!))
    delete values.materials
    if (values.team && !assignableTeams(s,p).some(t => t.id === values.team)) values.team = ''
    if (!existing && !values.feeBasis?.trim()) values.feeBasis = rule(s,'收费标准','',values.type)
  }
  return values
}
export function choices(s: Store,p: Row,field: Field,values: Data, kindOfForm?: string, existing?: Row) {
  if (field.options) return formField(s,kindOfForm || '',field,existing).options!.map(value => ({ value, title: value }))
  if (field.type==='archiveMulti') return of(s,'files')
    .filter(r=>r.caseId===values.caseId && r.status==='已冻结' && canSee(s,p,r) && (values.type!=='电子阅卷'||!!r.data.materials))
    .map(r=>({value:r.id,title:r.title}))
  const sources: Record<string,string> = { case:'intake', adviser:'advisers', people:'people', peopleMulti:'people', teams:'departments', client:'clients', contract:'contracts' }
  const kind = sources[field.type || '']
  if (!kind) return []
  if (field.type === 'teams') {
    return assignableTeams(s,p,kindOfForm).map(row => ({value:row.id, title:row.title}))
  }
  return of(s,kind).filter(row => {
    if (kind === 'people') return row.status === '启用'
    if (kind === 'departments') return list(p.data.teams).includes(row.id)
    if (!canSee(s,p,row)) return false
    if (kind==='advisers') return activeAdviser(row)&&access(s,p).menus.has('advisers')
    if (kind === 'intake' && kindOfForm==='loans') return !!row.data.caseNo && row.status==='已归档'
    if (kind === 'intake') return !!row.data.caseNo && (kindOfForm==='archives'?row.status==='待归档':!['letters','closing'].includes(kindOfForm||'')||row.status==='办理中')
    return kind !== 'contracts' || !values.caseId || row.caseId === values.caseId
  }).map(row => ({ value: row.id, title: kind==='advisers' ? label(s,row.data.client)+' · '+row.title : kind === 'intake' ? row.data.caseNo+' · '+row.title : row.title }))
}

export function intakeFieldError(field: Field & {choices: {value:string}[]}, values: Data) {
  const key = field.key
  const value = values[key]?.trim() || ''
  if (key === 'contractFiles') return intakeMaterialRequirement(values) || ''
  if (field.required && (!value || (field.type === 'party' && !list(value).some(v => v.trim()))))
    return (field.options || ['teams','people','date'].includes(field.type || '') ? '请选择' : '请填写') + field.label
  if (value && (field.options || ['teams','people'].includes(field.type || '')) && !field.choices.some(c => c.value === value))
    return '原选项已不可用，请重新选择' + field.label
  if (key === 'amount' && !(Number(value) > 0)) return '合同金额须大于 0'
  if (key === 'ratio' && !(Number(value) > 0 && Number(value) <= 100)) return '风险比例须大于 0 且不超过 100%'
  return ''
}
export function taskActions(s:Store,p:Row,task:Row) {
  if (!allowed(s,p,'projects','编辑') && !allowed(s,p,'projectTasks','编辑')) return []
  if (task.status === '待复核') return task.data.reviewer === p.id ? ['通过复核','退回任务'] : []
  if (task.data.assignee !== p.id || ['已取消','已完成'].includes(task.status) || get(s,task.data.stageId)?.status !== '进行中') return []
  return [task.status === '办理中' ? '等待补件' : '开始任务', '提交任务']
}
export function rowMatches(s: Store,row: Row,query: string) {
  const words = [row.title,row.id,row.status,row.data.intakeNo,row.data.caseNo,row.data.phone,row.data.payer,row.data.buyer,
    label(s,row.caseId),label(s,row.data.department),...list(row.data.teams).map(id => label(s,id))]
  return words.join(' ').toLowerCase().includes(query.trim().toLowerCase())
}
