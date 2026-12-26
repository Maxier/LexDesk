import { groups, list, join, specs, type Data, type Row, type Store } from './catalog'
import {
  beginCommand,
  pageScope,
  access,
  allowed,
  assignableTeams,
  caseMoney,
  canOperate,
  candidates,
  confirmParty,
  canSee,
  check,
  get,
  indexedQueryStore,
  insert,
  issues,
  of,
  projected,
  remove,
  save,
  submit,
  workflowAction,
  liveIntakeStores,
} from './model'
import { examineConflicts, readReview, reviewEvidence, visibleReview } from './conflictReview'
import { buttons, markRead, noticeRows } from './operations'
import { installDefaults, intakeRules } from './defaults'
import { amountOf, day } from './format'
import { depositState } from './model'
import { columnsFor, contractSummary, display, fieldName, filterLedger, ledgerRows, valueOf } from './ledger'
import { label } from './model'
import { aliases, pages, processNames } from './catalog'
import { reportLines, reportGroup } from './reports'
import { analytics } from './analytics'
import { auditRows } from './model'

import { mergeEdit } from './editBase'
import { intakeFiles } from './intakeForm'
import { defaultLetterRecipient } from './officeLetter'
import { privateDraft } from './model'
import { bindBusinessAnswers, launchApplication, visibleLaunches, type FormInput } from './applicationForm'

import { distribute } from './distributions'
import { formField, saveDictionary } from './dictionaries'
import { reconcileRoleSelection } from './roleMembership'
import { projectCommand, projectKinds, projectMembers, projectSummary } from './projects'

export type Command = {
  type: 'save' | 'action' | 'check' | 'read' | 'import' | 'launch' | 'project' | 'party' | 'distribute' | 'dictionary'
  kind?: string
  id?: string
  action?: string
  values?: Data
  original?: Data
  send?: boolean
  form?: FormInput
  lines?: Data[]
}
type Member = {
  id: string
  title: string
  account: string
  phone: string
  enabled: boolean
  deleted: boolean
  accountManager: boolean
  teams: string
  grants: string
}
type Directory = {
  launches?: Store['launches']
  flowRoutes?: Store['flowRoutes']
  members: Member[]
  teams: { id: string; title: string; type: string; enabled: boolean }[]
}
function row(kind: string, id: string, title: string, status: string, data: Data): Row {
  return { kind, id, title, status, data, caseId: '', team: '', owner: '', date: day(), history: [] }
}
export function hydrate(s: Store, directory: Directory) {
  liveIntakeStores.add(s)
  s.launches = directory.launches || []
  s.flowRoutes = directory.flowRoutes || []
  if (!s.rows.some((r) => r.id === 'director')) installDefaults((...args) => s.rows.push(row(...args)))
  for (const [id,type,applies,value] of intakeRules) {
    if (!get(s,id) && !of(s,'rules').some(r=>r.data.type===type && r.data.applies===applies))
      s.rows.push(row('rules',id,applies+' · '+type,'已生效',{type,applies,value,version:'1',effective:'2000-01-01'}))
  }
  for (const t of directory.teams) {
    let unit = get(s, t.id)
    if (!unit) {
      unit = row('departments', t.id, t.title, '启用', {})
      s.rows.push(unit)
    }
    unit.title = t.title
    unit.data.type = t.type
    if (unit.status !== '已删除') unit.status = t.enabled ? '启用' : '停用'
  }
  for (const m of directory.members) {
    let p = get(s, m.id)
    if (!p) {
      p = row('people', m.id, m.title, '启用', { teams: m.teams, roles: '', department: '' })
      s.rows.push(p)
    }
    p.title = m.title
    p.status = m.deleted ? '已删除' : m.enabled ? '启用' : '停用'
    p.data.accountManager = m.accountManager ? '是' : '否'
    p.owner = m.id
    const units = list(m.teams)
    p.data.teams = join(units.filter((id) => get(s, id)?.data.type === '办案团队'))
    p.data.department = units.find((id) => get(s, id)?.data.type === '部门') || ''
    p.team = list(p.data.teams)[0] || ''
    p.data.account = m.account
    p.data.phone = m.phone || ''
    p.data.accountRoles = m.grants
    // Explicit account grants come from the identity module. Business role membership is editable here.
    const assigned = of(s, 'roles')
      .filter((r) => list(r.data.assignedMembers).includes(m.id))
      .map((r) => r.id)
    const grants = list(m.grants).filter(id => !list(get(s, id)?.data.excludedMembers).includes(m.id))
    p.data.roles = join([...grants, ...assigned])
  }
  for (const unit of of(s, 'departments'))
    unit.data.members = join(
      of(s, 'people')
        .filter(
          (p) =>
            p.status === '启用' &&
            (list(p.data.teams).includes(unit.id) || p.data.department === unit.id),
        )
        .map((p) => p.id),
    )
  for (const role of of(s, 'roles'))
    role.data.members = join(
      of(s, 'people')
        .filter((p) => list(p.data.roles).includes(role.id))
        .map((p) => p.id),
    )
  return s
}
function pageFor(s: Store, p: Row, r: Row, menus = access(s, p).menus) {
  if (projectKinds.includes(r.kind)) {
    if(menus.has('projects'))return true
    if(menus.has('projectStats') && ['projects','projectTimes'].includes(r.kind))return true
    if(!menus.has('projectTasks'))return false
    const id=r.kind==='projects'?r.id:r.data.projectId
    const assigned=of(s,'projectWork').filter(t=>t.data.projectId===id && [t.data.assignee,t.data.reviewer].includes(p.id))
    return (r.kind==='projects' && assigned.length>0) || (r.kind==='projectWork' && assigned.some(t=>t.id===r.id)) ||
      (r.kind==='projectStages' && assigned.some(t=>t.data.stageId===r.id)) || (r.kind==='projectTimes' && r.owner===p.id)
  }
  if (r.kind === 'office' && r.data.projectId && menus.has('projects')) return true
  if (menus.has(r.kind)) return true
  if (r.kind === 'intake') return menus.has('cases') && !!r.data.caseNo
  if (r.kind === 'cashDeposits') return menus.has('deposits')
  if (r.kind === 'checks') return menus.has('conflicts')
  if (r.kind === 'events') return menus.has('messages')
  if (r.kind === 'tasks')
    return ['pending', 'handled', 'initiated', 'exceptions'].some((k) => menus.has(k))
  return (
    (['letters', 'seals'].includes(r.kind) &&
      menus.has('issued') &&
      ['已签发', '待签发', '已作废'].includes(r.status)) ||
    (r.kind === 'archives' && menus.has('archived') && r.status === '已归档')
  )
}
function actor(s: Store, id: string) {
  const p = get(s, id)
  if (!p || p.kind !== 'people' || p.status !== '启用') throw Error('无权访问工作区')
  return p
}
export function recordConflictCheck(s: Store, p: Row, input: Data) {
  const source = get(s,input.source)
  const probe = row('intake',input.source || '', '', '', {client:input.client,opponent:input.opponent || '',
    defendant:input.defendant || '',counterparty:input.counterparty || ''})
  const trace = examineConflicts(s,probe)
  const evidence = reviewEvidence(trace)
  return insert(s,'checks',input.client + ' · 受案预检',evidence.length ? '需复核' : '未命中',p,{
    ...probe.data, source:input.source || '', searchKey:input.searchKey || '',
    evidence:evidence.join('。'), reviewTrace:JSON.stringify(trace),
  },'',source?.team || '')
}

export function visibleCheck(s: Store, p: Row, r: Row): Row {
  const auth = access(s,p)
  const reviewer = allowed(s,p,'conflicts','审批') && canSee(s,p,r)
  const visible = (id:string) => {
    const ref = get(s,id)
    return !!ref && pageFor(s,p,ref,auth.menus) && canSee(s,p,ref)
  }
  const trace = readReview(r.data.reviewTrace)
  if (trace) {
    const scrubbed = visibleReview(trace,reviewer,reviewer && pageScope(s,p,'conflicts','审批').all,visible)
    return {...r,data:{...r.data,reviewTrace:JSON.stringify(scrubbed),evidence:reviewEvidence(scrubbed).join('。')}}
  }
  // Old records only contain free-text evidence. Recheck referenced records before disclosure.
  const evidence = reviewer ? (r.data.evidence || '').split('。').map(line=>{
    const [reason,id] = line.split(' · ')
    if (id && (reason==='主体在既有案件中的身份相反' || reason==='命中有效顾问单位或子公司') && !visible(id))
      return reason + ' · 受限记录'
    return line
  }).join('。') : ''
  return {...r,data:{...r.data,evidence}}
}
// A decision author may see the round they handled. It does not make them
// a reviewer of subsequent submissions, including the interval before the worker runs.
function pastDecision(task: Row, p: Row, source?: Row): Row | undefined {
  const history = task.history
  let last = history.length - 1
  while (last >= 0 && !(history[last].actor === p.id &&
    ['通过','退补','拒绝','改派'].includes(history[last].action))) last--
  let start = last
  while (start >= 0 && !['提交','补正重提'].includes(history[start].action)) start--
  const anotherRound = history.slice(last+1).some(h=>['提交','补正重提'].includes(h.action)) ||
    (source?.data.instanceId && source.data.instanceId!==task.data.instanceId)
  if (start >= 0 && !anotherRound && !['已撤回','待补正','草稿','流转中'].includes(task.status)) return
  const snapshot = history[start]?.snapshot
  const title = typeof snapshot?.title==='string' ? snapshot.title : task.data.process || '审批记录'
  return {
    id:task.id, kind:'tasks', owner:task.owner, title, date:task.date, team:'', caseId:'',
    status:'已办理', data:{process:task.data.process || '', historical:'1'},
    history:last < 0 ? [] : history.slice(start < 0 ? last : start,last+1),
  }
}

export function view(s: Store, id: string, delivered: string[]) {
  const p = actor(s, id),
    a = access(s, p),
    inbox = new Set(delivered)
  const launches = visibleLaunches(s,p)
  const teamIds = list(p.data.teams)
  const visibleFlows = new Set(launches.filter(d=>d.business==='自定义申请').map(d=>'custom:'+d.flowId))
  const flowRoutes = (s.flowRoutes || []).filter(route=> {
    if (a.menus.has('flows')) return true
    if (route.business==='项目审批') return a.menus.has('projects') && (!route.team || pageScope(s,p,'projects','编辑').all || teamIds.includes(route.team))
    if (route.business.startsWith('custom:')) return visibleFlows.has(route.business)
    return Object.entries(processNames).some(([key,business])=>business===route.business && a.menus.has(key) &&
      (!route.team || teamIds.includes(route.team) || pageScope(s,p,key,'编辑').all))
  })
  const firmProfile = s.firmProfile && p.data.accountManager !== '是'
    ? { ...s.firmProfile, templates: undefined, revision: undefined } : s.firmProfile
  if (a.menus.size === 1 && !a.menus.has('directory'))
    return { ...s, firmProfile, launches, flowRoutes, rows: [p, ...of(s, 'roles').filter((r) => list(p.data.roles).includes(r.id))] }
  const exceptions = new Set(
    projected(s, p, 'exceptions')
      .filter((t) => {
        const source = get(s, t.data.source)
        return source && canSee(s, p, source)
      })
      .map((r) => r.id),
  )
  const scopedTasks = new Map<string,Row>()
  const sources = new Set<string>()
  for (const task of of(s,'tasks')) {
    const exception = exceptions.has(task.id)
    if (!pageFor(s,p,task,a.menus) || !(exception || canSee(s,p,task))) continue
    if (task.owner!==id && !exception &&
        !(task.status==='审批中' && candidates(s,task).some(user=>user.id===id))) {
      const past = pastDecision(task,p,get(s,task.data.source))
      if (past) {
        if (past.history.length) scopedTasks.set(task.id,past)
        continue
      }
    }
    scopedTasks.set(task.id,task)
    sources.add(task.data.source)
  }
  // 早期的解除流程只记录解除单。用已办结的同案、同合同记录还原状态，不改写历史合同和金额。
  const endedContracts = new Set(of(s,'closing')
    .filter(r=>r.status==='已办结' && r.data.type==='解除委托' && r.caseId && r.data.contract &&
      get(s,r.data.contract)?.caseId===r.caseId)
    .map(r=>r.data.contract))
  const reviewVersions = new Set([...sources].map(id=>get(s,id)).filter(r=>r?.kind==='office').map(r=>r!.data.reviewVersion).filter(Boolean))
  return {
    ...s,
    firmProfile,
    launches,
    flowRoutes,
    rows: s.rows.flatMap((r) => {
      if (r.status==='已删除') return []
      if (r.kind==='contracts' && r.status==='履行中' && endedContracts.has(r.id))
        r = {...r, status:'已解除'}
      // Older rows stored a failed attempt's reason and date in the payment fields.
      if (r.status==='付款待核' && ['expenses','shares','deposits'].includes(r.kind)) {
        const data = {...r.data}
        data.paymentFailure ||= data.voucher || ''
        delete data.voucher
        delete data.paidDay
        r = {...r,data}
      }
      if (r.kind === 'dictionaries') {
        if (a.menus.has('dictionaries')) return [r]
        const items = JSON.parse(r.data.items).filter((i: {enabled: boolean}) => i.enabled)
        return [{ ...r, owner: '', history: [], data: { code: r.data.code, items: JSON.stringify(items) } }]
      }
      if (r.kind === 'people' && r.id !== id && !a.menus.has('people'))
        return [
          {
            ...r,
            history: [],
            data: {
              roles: r.data.roles,
              teams: r.data.teams,
              department: r.data.department,
              ...(a.menus.has('directory') ? { phone: r.data.phone || '' } : {}),
            },
          },
        ]
      if (r.kind === 'roles' && !a.menus.has('roles'))
        return [{ ...r, history: [], data: { ...r.data, members: '', assignedMembers: '', excludedMembers: '' } }]
      if (['roles', 'people', 'departments', 'rules', 'flows'].includes(r.kind)) {
        if (r.kind === 'rules' && !a.menus.has('rules') && !['已生效', '历史版本'].includes(r.status))
          return []
        if (r.kind === 'flows' && !a.menus.has('flows') && !['已发布', '历史版本'].includes(r.status))
          return []
        if (!a.menus.has(r.kind) && ['rules', 'flows', 'departments'].includes(r.kind))
          return [{ ...r, history: [], data: { ...r.data, members: '', note: '' } }]
        return [r]
      }
      if (r.kind === 'checks') {
        if (!pageFor(s,p,r,a.menus) || !canSee(s,p,r)) return []
        return [visibleCheck(s,p,r)]
      }
      if (r.kind === 'events' && !inbox.has(r.id)) return []
      if (privateDraft(r) && r.owner!==p.id) return []
      if (r.kind === 'intake' && r.data.materials && !('contractFiles' in r.data))
        r = { ...r, data: { ...r.data, ...intakeFiles(r.data) } }
      if (['intake','opinions','seals','letters'].includes(r.kind) && sources.has(r.id) && issues(s, r).length)
        return [{ ...r, data: { ...r.data, conflictFlag: '需复核' } }]
      if (r.kind==='tasks') {
        const task = scopedTasks.get(r.id)
        if (!task) return []
        if (task !== r || r.data.replacementUsers === undefined ||
            (exceptions.has(r.id) && allowed(s,p,'exceptions','编辑'))) return [task]
        const data = {...r.data}
        delete data.replacementUsers
        delete data.pendingSeats
        delete data.assignmentMode
        return [{...r,data}]
      }
      if (r.kind==='projectVersions' && reviewVersions.has(r.id)) return [r]
      if (exceptions.has(r.id) || sources.has(r.id) || (pageFor(s, p, r, a.menus) && canSee(s, p, r))) return [r]
      return []
    }),
  }
}
const refs: Record<string, string> = {
  people: 'people',
  peopleMulti: 'people',
  role: 'roles',
  rolesMulti: 'roles',
  dept: 'departments',
  teams: 'departments',
  teamsMulti: 'departments',
  case: 'intake',
  adviser: 'advisers',
  contract: 'contracts',
  letter: 'letters',
  client: 'clients',
}
function writeForm(s: Store, p: Row, kind: string, v: Data, id?: string, recordId?: string) {
  if (kind === 'intake' && 'materials' in v) throw Error('请重新打开受案申请，在「合同上传」中单独上传合同附件')
  if (id && kind === 'office') check(!get(s,id)?.data.projectId,'请在项目详情办理此审批')
  if (kind === 'departments') check(p.data.accountManager === '是', '需要人员与组织管理权限')
  const spec = Object.hasOwn(specs, kind) && specs[kind]
  if (!spec || kind === 'people') throw Error('请通过对应的管理页面办理')
  check(!id || get(s, id)?.kind === kind, '记录不存在或类型不符')
  if (v.team) check(assignableTeams(s, p,kind).some(team => team.id === v.team), '团队超出当前授权范围，请重新选择所属团队')
  let mapPoint: Data = {}
  if (kind === 'calendar') {
    const { latitude, longitude, ...values } = v
    v = values
    if (latitude !== undefined || longitude !== undefined) {
      const valid = (value: string, bound: number) => typeof value === 'string' &&
        /^-?\d{1,3}(?:\.\d{1,16})?$/.test(value) && Math.abs(Number(value)) <= bound
      check(v.place?.trim() && valid(latitude,90) && valid(longitude,180), '日程地点或地图坐标无效')
      mapPoint = {latitude, longitude, mapPlace:v.place}
    } else if (id && get(s,id)?.data.place !== v.place) {
      mapPoint = {latitude:'',longitude:'',mapPlace:''}
    }
  }
  const fields = new Map(spec.fields.map((f) => [f.key, f]))
  for (const [key, value] of Object.entries(v)) {
    const f = fields.get(key)
    check(f && typeof value === 'string' && value.length <= 64000, '表单含未知或无效字段')
    if (!f || !value) continue
    if (f.type === 'date') {
      const parsed = new Date(value)
      check(/^\d{4}-\d{2}-\d{2}$/.test(value) && !isNaN(parsed.getTime()) &&
        parsed.toISOString().slice(0,10) === value && Number(value.slice(0,4)) > 0, '日期无效')
    }
    if (f.type === 'time') check(/^([01]\d|2[0-3]):[0-5]\d$/.test(value), '时间无效')
    if (f.type === 'matrix') {
      const obj = JSON.parse(value)
      check(
        obj &&
          typeof obj === 'object' &&
          !Array.isArray(obj) &&
          Object.values(obj).every(
            (arr) => Array.isArray(arr) && arr.every((x) => ['编辑', '配置', '审批', '导出'].includes(x)),
          ),
        '权限矩阵无效',
      )
    }
    if (f.type === 'stages') {
      const nodes = JSON.parse(value)
      check(
        Array.isArray(nodes) &&
          nodes.length <= 50 &&
          nodes.every((n) => n?.name && get(s, n.role)?.kind === 'roles'),
        '流程节点无效',
      )
    }
    if (f.type === 'money')
      check(/^\d{1,12}(?:\.\d{1,2})?$/.test(value), '金额必须是非负数，最多两位小数')
    if (['ratio', 'tax', 'rate'].includes(key))
      check(Number(value) >= 0 && Number(value) <= 100, '比例应在 0 至 100 之间')
    if (f.options) check(formField(s,kind,f).options!.includes(value) || (!!id && get(s,id)?.data[key]===value), '选项已变更，请重新选择' + f.label)
    if (['number', 'money'].includes(f.type || ''))
      check(Number.isFinite(Number(value)) && Math.abs(Number(value)) < 1e12, '数值超出范围')
    if (f.type && refs[f.type])
      for (const rid of list(value)) {
        const linked = get(s, rid)
        check(linked && linked.kind === refs[f.type] && canSee(s, p, linked), '引用的记录不可用')
      }
  }
  if (kind === 'letters') {
    const court = defaultLetterRecipient(s,v)
    if (court) v = { ...v, recipient:court }
  }
  if (kind !== 'intake')
    for (const f of spec.fields) if (f.required) check(v[f.key]?.trim(), '请填写' + f.label)
  if (kind === 'imports')
    check(!of(s,'imports').some(r => r.id !== id && r.status !== '已删除' && r.data.type === v.type &&
      r.data.oldNo === v.oldNo), '该类型的原台账编号已经存在')
  return save(s, p, kind, { ...v,...mapPoint }, id, recordId)
}
export function sealLibraryAccess(s: Store, user: string, write: boolean) {
  const p = actor(s,user)
  check(write ? allowed(s,p,'sealLibrary','编辑') : access(s,p).menus.has('sealLibrary'), '无权访问印章维护')
  return true
}
export function sealOriginal(s: Store, user: string, id: string) {
  const p = actor(s,user), r = get(s,id)
  check(r && ['seals','letters'].includes(r.kind) && canSee(s,p,r) && allowed(s,p,r.kind,'编辑') && canOperate(s,p,'admin'), '无权用印')
  check(r!.status === '待签发' && r!.data.sealMode === '图片盖章', '合同尚未批准或已完成用印')
  return { materials:r!.data.materials, category:r!.data.seal || '' }
}
export function opinionAccess(s:Store, user:string) {
  check(allowed(s,actor(s,user),'opinions','编辑'), '无权申请合同审查意见书')
  return true
}
export function execute(s: Store, id: string, module: string, c: Command, recordId?: string) {
  liveIntakeStores.add(s)
  if(recordId) beginCommand(s,recordId)
  const p = actor(s, id),
    v = c.values || {},
    r = get(s, c.id || '')
  const pages = groups.find((g) => g.id === module)?.pages.map((q) => q.key) || []
  const menu = (key: string) => pages.includes(key) && access(s, p).menus.has(key)
  if (c.type === 'dictionary') {
    check(menu('dictionaries'), '无权维护字典')
    saveDictionary(s, p, v, c.action === '新增字典')
  } else if (c.type === 'distribute') {
    check(menu('shares'),'没有分配权限')
    distribute(s,p,v,c.lines || [])
  } else if (c.type === 'party') {
    if (!menu('intake') || !r) throw Error('无权维护案件客户关联')
    confirmParty(s,p,r,v)
  } else if (c.type === 'project') {
    check(module === 'projects','无权操作此模块')
    projectCommand(s,p,c.action || '',v,c.id)
  } else if (c.type === 'launch') {
    check(menu('launch') && allowed(s,p,'launch','编辑'), '没有发起申请权限')
    launchApplication(s,p,c.kind || '',v,r,c.id,c.form)
  } else if (c.type === 'save') {
    const kind = c.kind || ''
    check(menu(kind), '没有此模块的权限')
    check(kind !== 'flows' || (v.process || r?.data.process) !== '受案', '请从受案审批设计维护受案流程')
    if (c.id) check(r && r.kind===kind && canSee(s,p,r,'编辑') && allowed(s,p,kind,'编辑'),'无权编辑该记录')
    const result = writeForm(s, p, kind, r ? mergeEdit(r,v,c.original) : v, c.id, kind === 'departments' ? recordId : undefined)
    if (kind === 'roles' && v.members !== undefined) {
      const defaults = of(s, 'people').filter(person => list(person.data.accountRoles).includes(result.id)).map(person => person.id)
      const next = reconcileRoleSelection(list(v.members), list(result.data.assignedMembers), defaults, list(result.data.excludedMembers))
      result.data.assignedMembers = join(next.direct)
      result.data.excludedMembers = join(next.excluded)
    }
    // Older mobile clients send every office entry for approval, including work logs.
    const send = !!c.send && !(kind === 'office' && result.data.type === '工作日志')
    bindBusinessAnswers(s,result,c.form,send)
    if (send) submit(s, p, result)
  } else if (c.type === 'action') {
    if (!r) throw Error('记录不存在')
    check(r.kind !== 'dictionaries', '请通过字典管理维护选项')
    const action = c.action || ''
    check(r.kind !== 'office' || !r.data.projectId || action==='撤回','请在项目详情办理此审批')
    const deposit =
      ['登记收押', '登记减免','收取归档保证金','结清历史押金'].includes(action) &&
      menu('deposits') &&
      r.kind === 'intake' && canSee(s,p,r,'编辑','deposits') &&
      canOperate(s, p, 'finance')
    if (r.kind === 'tasks' && !canSee(s, p, r)) {
      const source = get(s, r.data.source)
      check(source && canSee(s, p, source), '无权办理该任务')
    }
    const permits = pages.some(
      (pg) =>
        menu(pg) &&
        (pg === r.kind ||
          (['tasks', 'intake', 'letters', 'seals', 'archives'].includes(r.kind) &&
            projected(s, p, pg).some((x) => x.id === r.id))) &&
        buttons(s, p, r, pg).includes(action),
    )
    if (action==='确认阅读' && r.kind==='notices') {
      check(permits && canSee(s,p,r),'无权阅读该公告')
      const ids=of(s,'events').filter(event=>event.data.source===r.id && canSee(s,p,event)).map(event=>event.id)
      return {...s,personalReads:[r.id,...ids]}
    }
    const specialDelete = action === '删除' && ((r.kind === 'checks' && menu('conflicts')) || (r.kind === 'applications' && menu('launch')))
    check(deposit || permits || specialDelete, '当前记录不允许此操作')
    check(r.kind !== 'people', '请从人员管理修改账号')
    if (r.kind === 'departments') check(p.data.accountManager === '是', '需要人员与组织管理权限')
    if (action === '删除') {
      const source = r.kind === 'tasks' ? get(s,r.data.source) : r
      check(source && (r.kind !== 'tasks' || source.kind === 'applications'), '找不到申请单')
      remove(s,p,source!)
    }
    else {
      for (const line of [v, ...(action === '核销分摊' ? c.lines || [] : [])]) {
        for (const field of ['amount', 'actual', 'fee', 'deposit']) {
          if (line[field])
            check(/^\d{1,12}(?:\.\d{1,2})?$/.test(line[field]), '金额必须是非负数，最多两位小数')
        }
        if (line.disposition)
          check(
            ['排除同名或误判', '确认冲突', '经授权例外放行'].includes(line.disposition),
            '请选择有效的利冲处置结论',
          )
        if (line.contract)
          check(get(s, line.contract) && canSee(s, p, get(s, line.contract)!), '合同不在授权范围')
        if (action === '提交审批') bindBusinessAnswers(s,r,c.form,true)
        workflowAction(s, p, r, action, line)
      }
    }
  } else if (c.type === 'check') {
    check(menu('conflicts') && !!v.client?.trim(), '请填写委托主体')
    if (v.source)
      check(get(s, v.source)?.kind === 'intake' && canSee(s, p, get(s, v.source)!), '案件不可用')
    recordConflictCheck(s,p,v)
  } else if (c.type === 'read') {
    check(menu('messages'), '无消息权限')
    const reads = new Set<string>()
    for (const n of noticeRows(s,p)) if (!c.id || c.id===n.id) {
      reads.add(n.id)
      if (n.kind==='events' && get(s,n.data.source)?.kind==='notices') reads.add(n.data.source)
      markRead(s,p,n)
    }
    return {...s, personalReads:[...reads]}
  } else if (c.type === 'import') {
    check(menu('imports') && allowed(s, p, 'imports', '配置') && allowed(s, p, 'imports', '编辑'), '无权导入台账')
    check(c.lines?.length && c.lines.length <= 500, '请提供 1 至 500 行台账')
    const occupied = new Set(importNumbers(s))
    for (const { excelRow, ...line } of c.lines!) {
      try {
        const key = line.type + '\t' + line.oldNo
        check(line.oldNo?.trim() && !occupied.has(key), '原编号已存在，请更新表格后重新预览')
        if (['合同', '押金期初'].includes(line.type))
          check(get(s, line.caseId)?.data.caseNo, '请关联已立案案件')
        writeForm(s, p, 'imports', line)
        occupied.add(key)
      } catch (error) {
        throw Error('第 ' + excelRow + ' 行：' + (error instanceof Error ? error.message : String(error)))
      }
    }
  } else throw Error('未知操作')
  return s
}

function importNumbers(s: Store) {
  const historical: Record<string, [string, string]> = {
    intake: ['案件', 'caseNo'], contracts: ['合同', 'oldNo'], letters: ['公函', 'issuedNo'], seals:['用印','issuedNo'], archives: ['档案', 'archiveNo'],
  }
  return s.rows.flatMap((r) => {
    if (r.status === '已删除') return r.kind === 'intake' && r.data.intakeNo ? ['案件\t' + r.data.intakeNo] : []
    if (r.kind === 'imports') return [r.data.type + '\t' + r.data.oldNo]
    const target = historical[r.kind]
    return target ? [...new Set([r.data.oldNo, r.data.intakeNo, r.data[target[1]]].filter(Boolean))].map((no) => target[0] + '\t' + no) : []
  })
}

export function ledgerScope(s:Store,id:string,module:string,page:string) {
  const p=actor(s,id)
  check(groups.some(g=>g.id===module && g.pages.some(pg=>pg.key===page)) && access(s,p).menus.has(page),'无权访问此页面')
  return {...pageScope(s,p,page),teams:list(p.data.teams)}
}

export function query(source: Store, id: string, module: string, q: Data, delivered: string[], configAudit?: Row[]) {
  const s = indexedQueryStore(source)
  const p = actor(s, id),
    page = q.page
  check(
    groups.find((g) => g.id === module)?.pages.some((it) => it.key === page) &&
      access(s, p).menus.has(page),
    '无权访问此页面',
  )
  if (page === 'tools') return []
  if (page === 'launch') return visibleLaunches(s,p)
  if (page === 'imports' && q.intent === 'preview') {
    check(allowed(s, p, page, '编辑') && allowed(s, p, page, '配置'), '无权导入台账')
    return {
      occupied: importNumbers(s),
      ...(q.caseDirectory === 'yes' ? {
        lawyers: Object.fromEntries(of(s,'people').filter(user => user.status === '启用')
          .map(user => [user.data.account,user.id])),
        teams: Object.fromEntries(assignableTeams(s,p).map(team => [team.title,team.id])),
      } : {}),
      cases: of(s, 'intake').filter((r) => r.data.caseNo && canSee(s, p, r))
        .map((r) => ({ id: r.id, number: r.data.caseNo })),
    }
  }
  if (page === 'firmAnalytics' || page === 'lawyerAnalytics') {
    check(!q.intent, '请通过统计分析页面查看数据')
    check(!q.months || ['3', '6', '12'].includes(q.months), '请选择有效的统计期间')
    return analytics(s, p, page, q.months === '3' ? 3 : q.months === '12' ? 12 : 6)
  }
  if (page === 'business' || page === 'financial') {
    // Drill-down records follow the same scope as workspace records. A report grant alone
    // does not grant access to documents hidden by the user's other permissions.
    const scoped = indexedQueryStore(view(s, id, delivered))
    const report = reportLines(scoped, p, page === 'financial', [q.from, q.to], q.team, q.type)
    if (q.intent !== 'export') return report
    check(allowed(s, p, page, '导出'), '无权导出报表')
    const group = q.group === '案类' ? '案类' : '团队'
    const keys = Object.keys(report), totals = new Map<string, Record<string, number>>()
    for (const [metric, lines] of Object.entries(report)) for (const entry of lines) {
      const key = reportGroup(scoped,entry,group), sum = totals.get(key) || {}
      sum[metric] = (sum[metric] || 0) + entry.value
      totals.set(key,sum)
    }
    return { title: pages[page], headers: [group,...keys], rows: [...totals].map(([key,sum]) =>
      [key,...keys.map(k => (sum[k] || 0) / (page === 'financial' ? 100 : 1))]) }
  }
  const scoped = indexedQueryStore(view(s, id, delivered))
  if(page==='projects' || page==='projectTasks') {
    const text=(q.word || '').trim().toLowerCase()
    const rows=projected(scoped,p,page).filter(r=>(!q.type || r.data.type===q.type) && (!q.status || r.status===q.status) &&
      (!text || [r.title,r.id,r.data.client,label(scoped,r.data.lead)].join(' ').toLowerCase().includes(text)) &&
      (q.scope!=='我的团队' || list(p.data.teams).includes(r.team)) && (q.scope!=='我参与的' || projectMembers(r).includes(p.id)))
    if(q.intent==='export') {
      check(allowed(s,p,page,'导出'),'无权导出项目数据')
      return page==='projects'? {title:'项目台账',headers:['编号','项目','客户','类型','负责人','主办团队','截止日','状态'],rows:rows.map(r=>[r.id,r.title,r.data.client,r.data.type,label(scoped,r.data.lead),label(scoped,r.team),r.data.due,r.status])}
        : {title:'我的项目任务',headers:['任务','项目','办理人','截止日','状态'],rows:rows.map(r=>[r.title,label(scoped,r.data.projectId),label(scoped,r.data.assignee),r.data.due,r.status])}
    }
    if(q.intent!=='list')return rows
    const size=Number(q.pageSize || 10),index=Number(q.current || 1)
    check(Number.isInteger(size) && size>=1 && size<=100 && Number.isInteger(index) && index>=1,'分页参数无效')
    const current=Math.min(index,Math.max(1,Math.ceil(rows.length/size)))
    return {total:rows.length,current,rows:rows.slice((current-1)*size,current*size)}
  }
  if (page==='projectStats') {
    const by=['客户','项目类型'].includes(q.group)?q.group:'主办团队'
    const totals=projectSummary(scoped,p,by)
    if(q.intent!=='export')return totals
    check(allowed(s,p,page,'导出'),'无权导出项目统计')
    const finance=['contracts','expenses','receipts'].every(k=>access(s,p).menus.has(k))
    return {title:'项目统计',headers:[by,'项目数','已结项','平均结项周期（天）','工时',...(finance?['可见已收律师费（元）']:[])],
      rows:totals.map(r=>[r.key,r.count,r.closed,r.closed?+(r.days/r.closed).toFixed(1):'',r.hours,...(finance?[r.received/100]:[])])}
  }
  const audit = page === 'audit' ? [...auditRows(scoped,p),...auditRows(s,p,s.rows.filter(r=>r.status==='已删除')),...(configAudit || []).filter(r =>
    (r.kind==='firmProfile' && p.data.accountManager==='是') ||
    access(s,p).menus.has(r.kind) || list(p.data.roles).includes('auditrole'))]
    .sort((a,b) => b.data.at.localeCompare(a.data.at)) : undefined
  if (q.intent === 'list' || q.intent === 'export') {
    const rows = filterLedger(scoped,p,page,audit || ledgerRows(page==='deposits'?s:scoped,p,page,q.fund==='归档保证金'?'归档保证金':'公函押金'),page==='office' && q.format==='summary' ? {...q,type:'工作日志'} : q)
    if (page==='cases') for (const c of rows) {
      c.data.depositState=depositState(s,c.id)
      c.data.cashReceived=amountOf(caseMoney(s,c.id).fee)
    }
    if (q.intent === 'export') {
      check(allowed(s, p, page, '导出'), '无权导出台账')
      if (q.format === 'summary' && page === 'contracts')
        return {title:'合同汇总',headers:['指标','金额（元）'],rows:contractSummary(scoped,p,rows).map(m=>[m.label,m.value])}
      if (q.format === 'summary' && ['services','office'].includes(page))
        return { title: page==='office' ? '期间工作报告' : pages[page] + '汇总', headers: ['日期','事项','内容'],
          rows: rows.map(r => [r.data.day || r.date,r.title,r.data.content || r.data.note || '']) }
      const keys = columnsFor(page)
      return { title: pages[page], headers: ['名称',...keys.map(k => fieldName(aliases[page] || page,k)),'状态'],
        rows: rows.map(r => [r.title,...keys.map(k => {
          const text = display(scoped,r,k)
          return text.startsWith('¥') && Number.isFinite(Number(valueOf(r,k))) ? Number(valueOf(r,k)) : text
        }),r.status]) }
    }
    const size = Number(q.pageSize || 8), index = Number(q.current || 1)
    check(Number.isSafeInteger(size) && size >= 1 && size <= 100 && Number.isSafeInteger(index) && index >= 1, '分页参数无效')
    const current = Math.min(index,Math.max(1,Math.ceil(rows.length/size)))
    const fundBalances = page==='deposits' ? Object.fromEntries(of(scoped,'intake').filter(c=>c.data.caseNo && canSee(s,p,c,undefined,'deposits')).map(c=>{
      const {held,paid,reserved,available} = caseMoney(s,c.id,'','9999',q.fund==='归档保证金'?'归档保证金':'公函押金')
      return [c.id,{held,paid,reserved,available}]
    })) : undefined
    return { rows: rows.slice((current-1)*size,current*size), total: rows.length, current, fundBalances, fund:fundBalances ? (q.fund || '公函押金') : undefined,
      ...(page==='contracts' ? {summary:contractSummary(scoped,p,rows)} : {}) }
  }
  if (page === 'messages') return noticeRows(scoped, p)
  if (page === 'home')
    return {
      pending: projected(scoped, p, 'pending').length,
      messages: noticeRows(scoped, p).length,
      calendar: projected(scoped, p, 'calendar'),
    }
  if (audit) return audit
  if (page === 'permissions') return of(scoped, 'roles')
  return projected(scoped, p, page)
}
