import {
  aliases,
  join,
  list,
  pages,
  processNames,
  specs,
  type Data,
  type Row,
  type Store,
} from './catalog'
import { amountOf, cents, day, stamp } from './format'
import { examineConflicts, reviewEvidence } from './conflictReview'
import { leaveDetails, leaveFields, leaveFieldShown } from './leave'
import { intakeMaterialRequirement } from './intakeForm'
import type { SubmissionPlan, ApprovalAction } from './approvalPlan'
export const of = (s: Store, k: string) => s.rows.filter((r) => r.kind === k && r.status !== '已删除')
const queryRecords = new WeakMap<Store, Map<string, Row>>()
export function indexedQueryStore(source: Store): Store {
  // The query owns this wrapper. Mutable command stores always use the current rows.
  const scoped = { ...source }
  const records = new Map<string, Row>()
  for (const row of scoped.rows) if (!records.has(row.id)) records.set(row.id, row)
  queryRecords.set(scoped, records)
  if (liveIntakeStores.has(source)) liveIntakeStores.add(scoped)
  return scoped
}
export const get = (s: Store, id: string) => {
  const records = queryRecords.get(s)
  return records ? records.get(id) : s.rows.find((r) => r.id === id)
}
export const label = (s: Store, id: string) => get(s, id)?.title || id || '—'
export const has = (v: string, id: string) => list(v).includes(id)
export const rolesOf = (s: Store, p: Row) =>
  of(s, 'roles').filter((r) => r.status === '启用' && has(p.data.roles, r.id))
export function access(s: Store, p: Row) {
  const roles = rolesOf(s, p)
  const menus = new Set(['home', ...roles.flatMap((r) => list(r.data.menus))])
  const approvals = of(s, 'tasks').filter(t => t.data.engine === 'flowable')
  if (approvals.some(t => t.status === '审批中' && has(t.data.candidateIds,p.id))) menus.add('pending')
  if (approvals.some(t => t.history.some(h => h.actor === p.id && ['通过','退补','拒绝'].includes(h.action)))) menus.add('handled')
  return {
    menus,
    ops: new Set(roles.flatMap((r) => list(r.data.actions))),
    all: roles.some((r) => r.data.scope === '全所'),
    team: roles.some((r) => r.data.scope === '所在团队'),
  }
}
export function allowed(s: Store, p: Row, page: string, action: string) {
  return rolesOf(s, p).some((role) => {
    if (!has(role.data.menus, page) || !has(role.data.actions, action)) return false
    const matrix: Record<string, string[]> = JSON.parse(role.data.pageOps || '{}')
    return !matrix[page] || matrix[page].includes(action)
  })
}
export const rule = (s: Store, type: string, defaultValue = '', scope = '') =>
  of(s, 'rules')
    .filter(
      (r) =>
        r.data.type === type && (!r.data.applies || r.data.applies === '全所' || r.data.applies === scope) && ['已生效', '历史版本'].includes(r.status) && r.data.effective <= day(),
    )
    .sort((a, b) => Number(!!scope && b.data.applies === scope) - Number(!!scope && a.data.applies === scope) || Number(b.data.version) - Number(a.data.version))[0]?.data.value ?? defaultValue
const archiveSuggestions: Record<string,string[]> = {
  民事:['诉辩文书','证据材料','庭审笔录','裁判文书'],
  刑事:['会见笔录','阅卷笔录','辩护意见','裁判文书'],
  行政:['行政行为材料','诉辩文书','证据材料','裁判文书'],
  非诉:['工作底稿','审查意见','交付成果'],
  顾问:['服务记录','咨询意见','年度服务报告'],
}
export function archiveRequired(s: Store, caseId: string, request?: Row) {
  // In-flight requests created before directory snapshots used the firm-wide checklist.
  const legacy = request && ['审批中','流转中','已归档'].includes(request.status)
  const configured = request?.data.requiredMaterials ?? rule(s,'归档材料','委托合同、办结报告',
    legacy ? '' : get(s,caseId)?.data.type)
  return [...new Set(configured.split(/[、，,\n]/).map(name=>name.trim()).filter(Boolean))]
}
export function archiveCategories(s: Store, caseId: string, request?: Row) {
  const required = archiveRequired(s,caseId,request)
  const suggested = request?.data.directoryCategories ? list(request.data.directoryCategories) :
    archiveSuggestions[get(s,caseId)?.data.type || ''] || []
  return [...new Set([...required,...suggested])]
}
export function plan(t: Row): Data {
  return JSON.parse(t.data.plan || '{}')
}
export const liveIntakeStores = new WeakSet<Store>()
export function requestIntake(t: Row, source: Row, action: string, note = '', disposition = '') {
  Object.assign(t.data, { engineAction: action, engineNote: note, engineDisposition: disposition,
    beforeTask: t.status, beforeCase: source.status, engineError: '' })
  source.status = t.status = '流转中'
}
export function assignmentException(s: Store, t: Row) {
  const pending = candidates(s,t)
  return t.kind === 'tasks' && t.status === '审批中' && (!pending.length || t.data.due < day() ||
    (t.data.assignmentMode === 'all' && list(t.data.pendingSeats).length > pending.length))
}
export function candidates(s: Store, t: Row) {
  if (t.data.engine === 'flowable')
    return of(s, 'people').filter(p => p.status === '启用' && has(t.data.candidateIds, p.id))
  const f = plan(t),
    src = get(s, t.data.source)
  const eligible = (p: Row) =>
    p.status === '启用' &&
    p.id !== t.owner &&
    p.id !== src?.owner &&
    p.id !== src?.data.lawyer &&
    allowed(s, p, 'pending', '审批') &&
    (!f.scope || f.scope !== '同团队' || has(p.data.teams, t.team))
  const people = of(s, 'people').filter(eligible)
  if (t.data.assignee)
    return people.filter(
      (p) =>
        p.id === t.data.assignee &&
        rolesOf(s, p).some((r) => [t.data.currentRole, f.fallback].includes(r.id)),
    )
  const primary = people.filter((p) => rolesOf(s, p).some((r) => r.id === t.data.currentRole))
  return primary.length ? primary : people.filter((p) => rolesOf(s, p).some((r) => r.id === f.fallback))
}
export function managesShares(s: Store,p: Row,team: string) {
  return !!team && has(p.data.teams,team) && (rolesOf(s,p).some(r=>['finance','director','lead'].includes(r.id)) || get(s,team)?.data.leader===p.id)
}
export function canSee(s: Store, p: Row, r: Row): boolean {
  if (p.status !== '启用' || r.status === '已删除') return false
  if (r.kind==='shares') return has(p.data.teams,r.team) && (r.data.beneficiary===p.id || managesShares(s,p,r.team))
  if (r.kind === 'projects' || r.data.projectId) {
    const project = r.kind === 'projects' ? r : get(s, r.data.projectId)
    if (project?.kind !== 'projects' || project.status==='已删除') return false
    const scope = access(s,p), member = project.owner === p.id || project.data.lead === p.id ||
      project.data.reviewer === p.id || has(project.data.members,p.id)
    if (['contracts','expenses','invoices'].includes(r.kind) && project.caseId) {
      const c=get(s,project.caseId);if(!c || !canSee(s,p,c)) return false
    }
    if (project.data.secret === '密件' || get(s,project.caseId)?.data.secret === '密案') return member
    return member || scope.all || (scope.team && has(p.data.teams,project.team))
  }
  if (r.kind === 'notices')
    return (
      r.owner === p.id || (r.status === '已发布' && (!r.data.recipients || has(r.data.recipients, p.id)))
    )
  if (r.kind === 'calendar') return r.owner === p.id || r.data.person === p.id || access(s, p).all
  if (['people', 'departments', 'roles', 'flows', 'rules', 'library'].includes(r.kind)) return true
  if (r.kind === 'checks') return r.owner === p.id || access(s, p).ops.has('审批')
  if (r.kind === 'tasks')
    return (
      r.owner === p.id ||
      candidates(s, r).some((x) => x.id === p.id) ||
      r.history.some((h) => (h.actor ? h.actor === p.id : h.by === p.title))
    )
  if (r.kind === 'events') return has(r.data.recipients, p.id)
  const c = r.kind === 'intake' ? r : get(s, r.caseId),
    a = access(s, p)
  const member = c && (c.owner === p.id || c.data.lawyer === p.id || has(c.data.assistants, p.id))
  if (c?.data.secret === '密案' && !member) return false
  return !!member || r.owner === p.id || a.all || (a.team && has(p.data.teams, r.team))
}
export type PartyRole = 'client' | 'opponent'
export interface PartyLink { name:string; id?:string }
export function partyLinks(r: Row, role: PartyRole): PartyLink[] {
  const stored = r.data[role+'Links']
  return stored ? JSON.parse(stored) : list(r.data[role]).map(name=>({name}))
}
function resolveParties(s: Store, p: Row, value: string, previous: PartyLink[]) {
  const clients = of(s,'clients')
  return list(value).map(token => {
    if (token.startsWith('@client:')) {
      const id = token.slice(8), client = get(s,id)
      const existing = previous.find(link=>link.id===id)
      if (existing) return existing
      if (client?.kind!=='clients' || !access(s,p).menus.has('clients') || !canSee(s,p,client)) throw Error('该客户不可用')
      return {id,name:client.title}
    }
    const matches = clients.filter(x=>x.title===token)
    return matches.length===1 && access(s,p).menus.has('clients') && canSee(s,p,matches[0]) ? {name:token,id:matches[0].id} : {name:token}
  })
}
export function clientData(s:Store,p:Row,value:string,previous?: Row) {
  const links=resolveParties(s,p,value,previous ? partyLinks(previous,'client') : [])
  return {client:join(links.map(x=>x.name)),clientLinks:JSON.stringify(links)}
}
export function confirmParty(s: Store,p: Row,r: Row,v:Data) {
  check(r.kind==='intake' && canSee(s,p,r) && allowed(s,p,'intake','编辑') && access(s,p).menus.has('clients'),'无权维护案件客户关联')
  check(v.role==='client' || v.role==='opponent','无效的当事人类型')
  const matches=partyLinks(r,v.role as PartyRole), target=get(s,v.clientId)
  const entry=matches.find(item=>item.name===v.name && !item.id)
  if (!entry || target?.kind!=='clients' || !canSee(s,p,target) || ![target.title,...list(target.data.alias)].includes(entry.name)) throw Error('请选择与历史当事人姓名相符的客户')
  entry.id=target.id
  r.data[v.role+'Links']=JSON.stringify(matches)
  history(r,p,'确认客户关联',entry.name+' · '+target.id)
}
export function issues(s: Store, c: Row) {
  const matches = reviewEvidence(examineConflicts(s,c))
  if (!matches.length && c.data.conflictFlag === '需复核') matches.push('受限主体匹配，须记录复核意见')
  return matches
}
export interface Allocation {
  contract: string
  fee: string
  deposit: string
  date: string
}
export const allocations = (r: Row): Allocation[] => JSON.parse(r.data.allocations || '[]')
export const caseMoney = (s: Store, id: string, from = '', to = '9999', depositType = '公函押金') => {
  const within = (v: string) => v >= from && v <= to
  const contracts = of(s, 'contracts').filter((r) => r.caseId === id && within(r.date))
  const rows = of(s, 'receipts')
    .flatMap((r) => allocations(r))
    .filter((a) => get(s, a.contract)?.caseId === id && within(a.date))
  const sum = (rs: Row[]) => rs.reduce((a, r) => a + cents(r.data.amount), 0)
  const due = sum(contracts.filter((r) => r.data.feeType !== '风险代理' || r.data.trigger))
  const fee = rows.reduce((a, r) => a + cents(r.fee), 0)
  const sameFund = (r: Row) => (r.data.depositType || '公函押金') === depositType
  const held =
    (depositType === '公函押金' ? rows.reduce((a, r) => a + cents(r.deposit), 0) : 0) +
    sum(of(s, 'cashDeposits').filter((r) => r.caseId === id && sameFund(r) && r.status === '已收押' && within(r.date))) +
    sum(
      of(s, 'imports').filter(
        (r) =>
          r.caseId === id &&
          depositType === '公函押金' && r.data.type === '押金期初' &&
          r.status === '已确认' &&
          within(r.data.confirmed || r.date),
      ),
    )
  const refunds = of(s, 'deposits').filter((r) => r.caseId === id && sameFund(r))
  const paid = sum(refunds.filter((r) => r.status === '已退款' && within(r.data.paidDay || r.date)))
  const reserved = sum(refunds.filter((r) => ['流转中', '审批中', '待付款', '付款待核'].includes(r.status)))
  const billed = of(s, 'invoices')
    .filter((r) => r.caseId === id && r.status === '已开票' && within(r.data.issuedDay || r.date))
    .reduce((total, x) => total + cents(x.data.actual || x.data.amount), 0)
  return {
    due,
    fee,
    billed,
    held,
    paid,
    reserved,
    remaining: due - fee,
    balance: held - paid,
    available: Math.max(0, held - paid - reserved),
  }
}
export function history(r: Row, p: Row, action: string, note = '', snapshot?: Data) {
  r.history.push({ at: stamp(), actor: p.id, by: p.title, action, note, snapshot })
}
export function insert(
  s: Store,
  kind: string,
  title: string,
  status: string,
  p: Row,
  data: Data = {},
  caseId = '',
  team = '',
  recordId?: string,
): Row {
  const id = recordId || kind.toUpperCase().slice(0, 4) + '-' + ++s.serial
  const r: Row = {
    id,
    kind,
    title,
    status,
    owner: p.id,
    team: team || get(s, caseId)?.team || list(p.data.teams)[0] || '',
    caseId,
    date: day(),
    data,
    history: [],
  }
  s.rows.unshift(r)
  history(r, p, '新建')
  return r
}
export function signal(s: Store, r: Row, p: Row, title: string, ids: string[]) {
  if (ids.length)
    insert(s, 'events', title, '未读', p, { source: r.id, recipients: join(ids) }, r.caseId, r.team)
}
export const check = (ok: unknown, msg: string) => {
  if (!ok) throw Error(msg)
}
function requireCase(s: Store, r: Row) {
  const c = get(s, r.caseId)
  check(c && c.kind === 'intake' && c.data.caseNo, '请选择已通过受案审批的案件')
  return c!
}
function isExempt(s: Store, c: Row | undefined) {
  return (
    !!c &&
    of(s, 'advisers').some(
      (a) =>
        a.data.exempt === '是' &&
        a.data.start <= day() &&
        a.data.end >= day() &&
        partyLinks(c,'client').some(link => link.id === a.data.client || (!link.id && list(a.data.subs).includes(link.name))),
    )
  )
}
export function firstLetter(s: Store, r: Row) {
  return of(s, 'letters').find(
    (x) =>
      x.id !== r.id &&
      !['调查专用证明','介绍信'].includes(x.data.type) && x.status !== '已作废' && x.data.issuedNo &&
      ((x.caseId && x.caseId === r.caseId) || (x.data.oldNo && x.data.oldNo === r.data.oldNo)),
  )
}
function postingFromImport(s: Store, p: Row, r: Row) {
  const d = r.data,
    dateText = day(),
    caseId = r.caseId
  if (d.type === '押金期初') {
    requireCase(s, r)
    check(cents(d.amount) >= 0, '期初押金不可为负数')
    return
  }
  const keys: Record<string, [string, string]> = {
    案件: ['intake', '办理中'],
    合同: ['contracts', '履行中'],
    公函: ['letters', '已签发'],
    档案: ['archives', '已归档'],
  }
  const [kind, status] = keys[d.type] || []
  check(kind, '未知的补录类别')
  check(
    !of(s, kind).some((x) =>
      [x.data.oldNo, x.data.caseNo, x.data.issuedNo, x.data.archiveNo].includes(d.oldNo),
    ),
    '编号已出现在业务台账',
  )
  if (kind === 'contracts') requireCase(s, r)
  const data: Data = {
    oldNo: d.oldNo,
    importId: r.id,
    note: d.note || '历史台账确认',
    type: d.caseType || '民事',
    client: d.client || '历史主体待完善',
    amount: d.amount || '0',
  }
  if (kind === 'intake')
    Object.assign(data, {
      caseNo: d.oldNo,
      lawyer: p.id,
      approved: dateText,
      secret: '普通',
      feeType: '固定收费',
    })
  if (kind === 'contracts')
    Object.assign(data, { due: dateText, installment: '历史期初', feeType: '固定收费' })
  if (kind === 'letters')
    Object.assign(data, { type: '代理公函', issuedNo: d.oldNo, issuedDay: dateText, path: '历史案件' })
  if (kind === 'archives')
    Object.assign(data, {
      archiveNo: d.oldNo,
      location: d.note || '历史位置待完善',
      checklist: '历史纸卷',
      frozen: '[]',
    })
  const posted = insert(s, kind, r.title, status, p, data, kind === 'intake' ? '' : caseId, r.team)
  r.data.posted = posted.id
  history(posted, p, '历史补录', r.id)
}
function validate(s: Store, r: Row) {
  const d = r.data
  if (r.kind === 'people') {
    check(
      !of(s, 'people').some(
        (p) => p.id !== r.id && p.data.account.toLowerCase() === d.account.toLowerCase(),
      ),
      '登录账号已存在',
    )
    check(get(s, d.department)?.status === '启用', '请选择启用的部门')
  }
  if (['roles', 'departments'].includes(r.kind))
    check(
      !of(s, r.kind).some((x) => x.id !== r.id && x.title === r.title && x.status !== '已删除'),
      '名称已存在',
    )
  if (r.kind === 'departments') {
    let parent = d.parent
    const visited = new Set([r.id])
    while (parent) {
      check(!visited.has(parent), '上级部门不能是自身或下属部门')
      visited.add(parent)
      parent = get(s, parent)?.data.parent || ''
    }
  }
  if (r.kind === 'calendar') {
    check(d.time < d.endTime, '结束时间应晚于开始时间')
    const overlaps = of(s, 'calendar')
      .filter(
        (x) =>
          x.id !== r.id &&
          x.status !== '已取消' &&
          x.data.person === d.person &&
          x.data.time < d.endTime &&
          d.time < x.data.endTime,
      )
      .some((x) => {
        if (x.data.day === d.day) return true
        if (new Date(x.data.day).getDay() !== new Date(d.day).getDay()) return false
        return (
          (x.data.repeat === '每周' && d.repeat === '每周') ||
          (x.data.repeat === '每周' && d.day >= x.data.day) ||
          (d.repeat === '每周' && x.data.day >= d.day)
        )
      })
    check(!overlaps, '该责任人已有重叠日程或周期值班，请调整时段')
  }
  if (r.kind==='loans' && d.loanFiles) {
    for (const id of list(d.loanFiles)) {
      const file=get(s,id)
      check(file?.kind==='files' && file.status==='已冻结' && file.caseId===r.caseId,'所选材料不属于本案已归档卷宗')
      check(d.type!=='电子阅卷' || file?.data.materials,'所选材料没有电子附件')
    }
  }
  if (r.kind === 'invoices' && d.contract) {
    const contract = get(s,d.contract)
    check(contract?.kind === 'contracts' && contract.status !== '已删除' && contract.caseId === r.caseId,'所选合同期次与案件不一致')
  }
  if (r.kind === 'advisers') check(d.start <= d.end, '服务截止日应晚于起始日')
  if (r.kind === 'imports' && r.data.type === '合同') requireCase(s, r)
  if (
    r.kind === 'receipts' ||
    r.kind === 'contracts' ||
    r.kind === 'deposits' ||
    r.kind === 'expenses' ||
    r.kind === 'invoices'
  )
    check(cents(d.amount) > 0, '金额应大于零')
  if (r.kind === 'contracts' && r.data.projectId) {
    const project = get(s,r.data.projectId)
    check(project?.kind === 'projects' && r.caseId === project.caseId,'合同关联项目或案件无效')
  } else if (['contracts', 'closing', 'files', 'archives', 'deposits', 'loans'].includes(r.kind))
    requireCase(s, r)
  if (r.kind === 'closing') {
    check(requireCase(s, r).status === '办理中', '只有办理中案件可以结案')
    if (d.type === '解除委托') check(get(s, d.contract)?.caseId === r.caseId, '请选择本案原合同')
  }
  if (r.kind === 'files') {
    check(d.carrier === '纸质' || d.materials, '请选择卷宗文件')
    check(d.carrier === '电子' || d.location, '请填写纸卷位置')
  }
  if (r.kind === 'rules' && d.type === '风险代理准入')
    check(['允许', '禁止'].includes(d.value), '风险代理准入规则内容请选择允许或禁止')
  if (r.kind === 'rules' && d.type === '笔录日期容差')
    check(/^\d{1,3}$/.test(d.value), '笔录日期容差须填写 0 至 999 天')
  if (r.kind === 'rules' && d.type === '归档材料')
    check(d.value?.split(/[、，,\n]/).some(item=>item.trim()), '请填写至少一项目录材料')
  if (r.kind === 'rules' && d.type === '首函押金')
    check(Number.isFinite(Number(d.value)) && Number(d.value) >= 0, '首函押金须为非负金额')
}
export function directorySync(s: Store, r: Row) {
  const people = of(s, 'people')
  if (r.kind === 'roles' || r.kind === 'departments') {
    for (const p of people) {
      const isMember = has(r.data.members, p.id) && r.status !== '已删除'
      if (r.kind === 'departments' && r.data.type === '部门') {
        if (isMember) p.data.department = r.id
        else if (p.data.department === r.id) {
          check(r.data.transfer && r.data.transfer !== r.id, '请为原部门成员选择移交部门')
          p.data.department = r.data.transfer
        }
        continue
      }
      const key = r.kind === 'roles' ? 'roles' : 'teams'
      p.data[key] = join([...list(p.data[key]).filter((id) => id !== r.id), ...(isMember ? [r.id] : [])])
    }
  }
  for (const role of of(s, 'roles'))
    role.data.members = join(
      people.filter((p) => p.status !== '已删除' && has(p.data.roles, role.id)).map((p) => p.id),
    )
  for (const dep of of(s, 'departments'))
    dep.data.members = join(
      people
        .filter(
          (p) => p.status !== '已删除' && (p.data.department === dep.id || has(p.data.teams, dep.id)),
        )
        .map((p) => p.id),
    )
  check(
    people.some(
      (p) => p.status === '启用' && allowed(s, p, 'roles', '配置') && allowed(s, p, 'roles', '编辑'),
    ),
    '请保留至少一名可管理授权的启用人员',
  )
}
export function editable(r: Row) {
  if (r.status === '已删除') return false
  if (r.kind === 'contracts') return r.status === '履行中'
  if (r.status === '历史版本') return false
  if (r.kind === 'files') return r.status !== '已冻结'
  if (
    [
      'people',
      'departments',
      'roles',
      'flows',
      'rules',
      'calendar',
      'clients',
      'advisers',
      'services',
      'library',
      'imports',
    ].includes(r.kind)
  )
    return !['已确认', '已取消', '已删除'].includes(r.status)
  return ['草稿', '待补正', '已撤回', '待提交', '已记录'].includes(r.status)
}
export function save(s: Store, p: Row, kind: string, values: Data, id = '', recordId?: string) {
  check(kind!=='shares','请从已核销的律师费创建创收分配')
  check(allowed(s, p, kind, '编辑'), '当前身份没有此页面的编辑权限')
  if (['people', 'departments', 'roles', 'flows', 'rules', 'imports'].includes(kind))
    check(allowed(s, p, kind, '配置'), '需要系统配置权限')
  const old = id ? get(s, id) : undefined
  if (old) {
    check(old.kind === kind && canSee(s, p, old) && editable(old), '该记录当前不可编辑')
  }
  const v = { ...values },
    title = (v.title || label(s, v.caseId) + ' · ' + specs[kind].noun).trim(),
    team = v.team,
    caseId = v.caseId
  if (kind === 'intake') for (const role of ['client','opponent'] as const) {
    if (!(role in v)) continue
    const links = resolveParties(s,p,v[role],old ? partyLinks(old,role) : [])
    v[role] = join(links.map(link=>link.name))
    v[role+'Links'] = JSON.stringify(links)
  }
  if (kind==='contracts' && v.client) Object.assign(v,clientData(s,p,v.client,old || get(s,v.projectId)))
  delete v.title
  delete v.caseId
  delete v.team
  const defaults: Record<string, string> = {
    people: '启用',
    roles: '启用',
    departments: '启用',
    rules: '草稿',
    flows: '草稿',
    calendar: '已安排',
    clients: '有效',
    advisers: '服务中',
    services: '已记录',
    contracts: '履行中',
    receipts: '待认领',
    closing: '已办结',
    shares: '待付款',
    files: '已入卷',
    library: '有效',
    imports: '待核实',
  }
  const r = old || insert(s, kind, title, defaults[kind] || '草稿', p, {}, caseId, team, recordId)
  const before: Data = { ...r.data, title: r.title, status: r.status }
  if (old && kind === 'contracts') {
    const allocated = of(s, 'receipts')
      .flatMap(allocations)
      .filter((a) => a.contract === old.id)
    const total = allocated.reduce((sum, a) => sum + cents(a.fee), 0)
    check(!allocated.length || caseId === old.caseId, '已有核销的合同期次不能改关联案件')
    check(cents(v.amount) >= total, '调整后应收不能低于已核销律师费')
    if (cents(v.amount) !== cents(old.data.amount) || v.due !== old.data.due)
      check(v.note, '请在备注中填写金额或到期日调整依据')
  }
  if (old && kind === 'archives' && caseId !== old.caseId) {
    delete old.data.requiredMaterials
    delete old.data.directoryCategories
  }
  r.title = title
  r.team = team || get(s, caseId)?.team || r.team
  r.caseId = caseId || ''
  r.data = { ...r.data, ...v }
  if (kind === 'deposits') r.data.depositType ||= '公函押金'
  if (kind === 'invoices') {
    const contract = get(s,r.data.contract)
    if (contract?.kind === 'contracts') {
      check(canSee(s,p,contract),'所选合同超出当前授权范围')
      r.team = contract.team
      if (contract.data.projectId) r.data.projectId = contract.data.projectId
      else delete r.data.projectId
    } else delete r.data.projectId
  }
  if (v.status) r.status = v.status
  if (kind === 'office') {
    if (old?.status === '已记录' && v.type !== '工作日志') throw Error('已记录的日志不能改为审批事项')
    if (v.type === '工作日志') r.status = '已记录'
    if (v.type === '请假') Object.assign(r.data,leaveDetails(r.data))
    else delete r.data.leaveDuration
    for (const key of leaveFields) if (!leaveFieldShown(key,v.type,r.data.leaveMode)) delete r.data[key]
  }
  if (kind === 'calendar' && r.data.person) signal(s, r, p, '日程安排 · ' + r.title, [r.data.person])
  if (kind === 'files') {
    check(get(s, r.caseId)?.status !== '已归档', '已归档目录已冻结')
    r.data.version = String(Number(r.data.version || 0) + 1)
  }
  if (['flows', 'rules'].includes(kind) && old && ['已发布', '已生效'].includes(r.status)) {
    const published = structuredClone(old)
    published.data = { ...before }
    delete published.data.title
    delete published.data.status
    published.title = before.title
    published.status = before.status
    // Keep the currently published definition active until its replacement is published.
    published.id = r.id + '-v' + before.version
    if (!get(s, published.id)) s.rows.push(published)
    r.status = '草稿'
  }
  if (r.caseId) {
    const linked = get(s, r.caseId)
    check(linked && canSee(s, p, linked), '案件超出当前授权范围')
  }
  validate(s, r)
  if (['people', 'roles', 'departments'].includes(kind)) {
    if (kind === 'roles' && r.status !== '启用') unusedRole(s, r)
    directorySync(s, r)
  }
  if (kind === 'roles' && r.status === '启用')
    check(
      list(r.data.menus).some((key) => pages[key]),
      '请至少选择一个可访问页面',
    )
  if (kind === 'closing') {
    const c = requireCase(s, r)
    c.status = '待归档'
    history(c, p, r.data.type, r.data.result)
  }
  history(r, p, old ? '修改' : '保存', old ? '更新表单' : '', old ? before : undefined)
  if (old) r.history[r.history.length - 1].after = { ...r.data, title: r.title, status: r.status }
  return r
}
function unusedRole(s: Store, r: Row) {
  const ref = of(s, 'flows').find(
    (f) =>
      f.status === '已发布' &&
      [
        f.data.reviewer,
        f.data.nextRole,
        f.data.fallback,
        ...(JSON.parse(f.data.extraStages || '[]') as Data[]).map((n) => n.role),
      ].includes(r.id),
  )
  check(!ref, '发布中的流程「' + ref?.title + '」引用此角色，请先更换')
}
export function mayRemove(s: Store, p: Row, r: Row) {
  if (r.kind === 'applications' || r.kind === 'checks') {
    const page = r.kind === 'applications' ? 'launch' : 'conflicts'
    return canSee(s,p,r) && allowed(s,p,page,'编辑') && (r.owner === p.id || (r.kind === 'checks' && access(s,p).all))
  }
  return Object.hasOwn(specs,r.kind) && canSee(s,p,r) && allowed(s,p,r.kind,'编辑') &&
    (!['roles','departments','people','flows','rules','imports'].includes(r.kind) || allowed(s,p,r.kind,'配置')) &&
    (r.kind !== 'shares' || (r.status==='待付款' && managesShares(s,p,r.team))) &&
    (r.kind !== 'notices' || r.owner === p.id || access(s,p).all)
}
export function markDeleted(r: Row, p: Row) {
  const before = {status:r.status}
  r.status = '已删除'
  history(r,p,'删除','',before)
  Object.assign(r.data,{deletedAt:r.history.at(-1)!.at,deletedBy:p.id,previousStatus:before.status})
}
export function remove(s: Store, p: Row, r: Row) {
  check(mayRemove(s,p,r),'没有删除此记录的权限')
  if (r.kind==='clients') check(!s.rows.filter(c=>['intake','contracts','projects'].includes(c.kind) && c.status!=='已删除').some(c=>(['client','opponent'] as const).some(role=>partyLinks(c,role).some(link=>link.id===r.id))),'案件仍关联此客户')
  if (r.kind === 'roles') unusedRole(s, r)
  if (r.kind === 'departments') {
    check(
      !of(s, 'departments').some((x) => x.data.parent === r.id && x.status !== '已删除'),
      '请先调整下属部门',
    )
    check(!r.data.members, '请先移交成员')
  }
  check(r.id !== p.id, '当前使用的账号不能删除')
  const tasks = of(s,'tasks').filter(t=>t.data.source===r.id)
  check(!['审批中','流转中'].includes(r.status) && !tasks.some(t=>['审批中','流转中'].includes(t.status)),
    '申请正在审批，请先撤回或结束审批后再删除')
  if (['deposits','shares'].includes(r.kind)) check(!['已退款','已付款','付款待核'].includes(r.status),'已付款或待核款项须先核实付款记录')
  if (r.kind==='files') check(r.status!=='已冻结','卷宗材料已归档冻结')
  if (r.kind==='receipts') check(!allocations(r).length,'到账已核销分摊，不能单独删除')
  if (r.kind==='contracts') check(!of(s,'receipts').some(x=>allocations(x).some(a=>a.contract===r.id)),'此合同已有到账核销记录')
  if (r.kind==='loans') check(r.status!=='借阅中','请先归还借阅的卷宗')
  const reference = s.rows.some(x=>x.id!==r.id && x.status!=='已删除' && !['tasks','events','checks'].includes(x.kind) &&
    (x.caseId===r.id || ['contract','fileId','approvalId','archiveId','client','letterId','importId'].some(k=>x.data[k]===r.id)))
  check(!reference,'其他业务记录仍引用此记录，请先处理关联记录')
  markDeleted(r,p)
  for (const t of tasks) markDeleted(t,p)
  for (const e of of(s,'events')) if (e.data.source===r.id || tasks.some(t=>t.id===e.data.source)) markDeleted(e,p)
  if (['roles','departments','people'].includes(r.kind)) directorySync(s,r)
}
export function stages(f: Data, amount: string) {
  const items = [{ role: f.reviewer, name: f.process === '受案' ? '利益冲突复核' : f.process + '审核' }]
  if (f.nextRole && (f.condition !== '金额达到阈值' || cents(amount) >= cents(f.threshold)))
    items.push({ role: f.nextRole, name: f.process === '受案' ? '收费依据复核' : '后续复核' })
  for (const n of JSON.parse(f.extraStages || '[]') as Data[])
    if (cents(amount) >= cents(n.threshold)) items.push({ role: n.role, name: n.name })
  return items
}
export function legacyApprovalPlan(s:Store,t:Row):SubmissionPlan {
  const config=plan(t)
  const sequence:{role:string;name:string}[]=t.data.stagePlan ? JSON.parse(t.data.stagePlan) :
    stages(config,JSON.parse(t.data.snapshot || '{}').amount || '')
  return {
    name:get(s,t.data.flowId)?.title || t.data.process, version:Number(t.data.version),
    nodes:sequence.map((stage,index)=>({
      id:String(index), name:stage.name, mode:config.mode==='全员会签'?'all':'any', alternate:false,
      people:candidates(s,{...t,data:{...t.data,currentRole:stage.role,assignee:''}}).map(user=>({id:user.id,name:user.title})),
    })),
  }
}
export class UnstaffedApproval extends Error {
  readonly approvalPlan:SubmissionPlan
  constructor(approvalPlan:SubmissionPlan) {
    super(approvalPlan.nodes.filter(n=>!n.people.length).map(n=>'「'+n.name+'」').join('、')+'没有可办理的审批人，请检查岗位成员、团队范围和回避设置。')
    this.approvalPlan=approvalPlan
  }
}
function recordApprovalAction(t:Row,p:Row,action:string,note:string) {
  const actions:ApprovalAction[]=JSON.parse(t.data.approvalActions || '[]')
  actions.push({nodeId:t.data.step,node:t.data.node,actor:p.title,action,at:stamp(),note})
  t.data.approvalActions=JSON.stringify(actions)
}
export function submit(s: Store, p: Row, r: Row) {
  check(allowed(s, p, r.kind === 'office' && r.data.projectId ? 'projects' : r.kind, '编辑') && canSee(s, p, r), '没有提交资格')
  check(['草稿', '待补正', '已撤回'].includes(r.status), '该单据已提交')
  const d = r.data
  if (r.kind === 'intake') {
    check(d.type !== '刑事' || (d.defendant && d.relationship), '请补齐被告人和家属关系')
    check(!['民事', '行政'].includes(d.type) || d.opponent, '请填写对方当事人')
    check(d.type !== '非诉' || d.serviceTerm, '请填写非诉服务期间')
    check(
      d.feeType === '风险代理' ? Number(d.ratio) > 0 && Number(d.ratio) <= 100 : cents(d.amount) > 0,
      '请核对合同金额或风险比例',
    )
    if (d.feeType === '风险代理') {
      const type = '风险代理准入'
      const scope = d.type || ''
      check(rule(s, type, '允许', scope) !== '禁止', scope + '业务当前禁止风险代理')
      const scopes = new Set(of(s, 'rules').filter(r => r.data.type === type).map(r => r.data.applies))
      const subject = [r.title, d.subject].join(' ')
      for (const keywords of scopes) {
        if (!keywords || ['全所',...specs.intake.fields.find(f => f.key === 'type')!.options!].includes(keywords)) continue
        const matched = keywords.split(/[、，,；;]/).map(word => word.trim()).find(word => word && subject.includes(word))
        if (matched) check(rule(s, type, '允许', keywords) !== '禁止', '案由或案件名称命中“' + matched + '”，当前规则禁止风险代理')
      }
    }
    if (d.signed && d.interview) {
      const tolerance = Number(rule(s, '笔录日期容差', '2', d.type))
      const days = Math.abs(Date.parse(d.signed) - Date.parse(d.interview)) / 86400000
      check(days <= tolerance, '笔录日期与合同签订日期相差不能超过 ' + tolerance + ' 天')
    }
    const missingMaterial = intakeMaterialRequirement(d)
    if (missingMaterial) throw Error(missingMaterial)
  }
  if (r.kind === 'intake')
    check(
      d.subject && d.client && d.lawyer && r.team && d.feeBasis && d.applied && d.signed && d.interview,
      '请补齐主体、承办团队、案由、收费依据与受案日期',
    )
  if (r.kind === 'deposits') {
    check(requireCase(s, r).status === '已归档', '案件归档后才能退押')
    check(cents(d.amount) <= caseMoney(s, r.caseId,'','9999',d.depositType).available, '申请金额超过该类别的可退余额')
  }
  if (r.kind === 'letters') {
    if (d.path === '已登记案件') requireCase(s, r)
    else check(d.oldNo && d.proof, '请补充旧案号或临时号以及依据')
    if (d.path === '刑事临时事项') {
      check(d.type === '刑事会见函', '临时事项仅适用刑事会见函')
      check(
        !of(s, 'letters').some(
          (x) =>
            x.id !== r.id &&
            x.data.type === '刑事会见函' &&
            (x.data.oldNo === d.oldNo || x.data.party === d.party) &&
            !['草稿', '已拒绝', '已作废', '已撤回'].includes(x.status),
        ),
        '再次会见须关联已审批刑事案件',
      )
    }
    if (d.type === '刑事会见函' && r.caseId)
      check(requireCase(s, r).data.type === '刑事', '会见函须关联刑事案件')
  }
  if (['letters','seals'].includes(r.kind) && ['人口信息查询','调查专用证明','介绍信'].includes(d.type)) requireCase(s, r)
  if (r.kind === 'seals' && d.sealMode === '图片盖章') {
    const originals = list(d.materials)
    check(originals.length === 1 && /\.(docx|pdf)$/i.test(originals[0].split('~')[0]), '图片盖章请提交一份 PDF 或 DOCX 合同原件')
  }
  if (r.kind === 'invoices') {
    const c = get(s, r.caseId)
    if (c && (c.data.client !== d.buyer || caseMoney(s, c.id).fee !== cents(d.amount)))
      check(d.reason, '请说明抬头或金额差异／提前开票依据')
  }
  if (r.kind === 'archives') {
    check(requireCase(s, r).status === '待归档', '请先办理结案并确认待归档')
    d.requiredMaterials = join(archiveRequired(s,r.caseId,r))
    d.directoryCategories = join(archiveCategories(s,r.caseId,r))
    check(
      !of(s, 'archives').some((x) => x.id !== r.id && x.caseId === r.caseId && ['流转中', '审批中'].includes(x.status)),
      '该案件已有进行中的归档验收',
    )
  }
  if (r.kind === 'loans') check(requireCase(s, r).status === '已归档', '请选择已归档案件')
  const f = of(s, 'flows')
    .filter(
      (x) =>
        x.status === '已发布' &&
        x.data.process === processNames[r.kind] &&
        (!x.data.teams || has(x.data.teams, r.team)),
    )
    .sort(
      (a, b) =>
        Number(!!b.data.teams) - Number(!!a.data.teams) ||
        Number(b.data.version) - Number(a.data.version),
    )[0]
  const prior = of(s, 'tasks').find(t => t.data.source === r.id && ['待补正', '草稿'].includes(t.status))
  const isProjectApproval = r.kind==='office' && !!d.projectId
  const process = isProjectApproval && liveIntakeStores.has(s) ? '项目审批' : processNames[r.kind]
  const routed = r.kind === 'intake' || s.flowRoutes?.some(route => route.business === process &&
    (route.team === r.team || (!route.team && (isProjectApproval || !f?.data.teams))))
  if (isProjectApproval && liveIntakeStores.has(s)) check(routed,'请在流程配置中发布适用于本团队的项目审批流程')
  if (liveIntakeStores.has(s) && (prior ? prior.data.engine === 'flowable' : routed)) {
    const t = prior || insert(s, 'tasks', r.title, '草稿', p, {}, r.kind === 'intake' ? r.id : r.caseId, r.team)
    const snapshot = { ...d, title: r.title } as Data
    if (r.kind === 'intake') delete snapshot.applicationForm
    Object.assign(t.data, { engine: 'flowable', source: r.id, process, due: day(2),
      snapshot: JSON.stringify(snapshot), formMaterials: d.formMaterials || '', casePrefix: rule(s, '案号', '明律') })
    if (snapshot.applicationForm) t.data.releaseId = JSON.parse(snapshot.applicationForm).definition.releaseId
    requestIntake(t, r, '提交')
    return
  }
  check(f, '请先发布对应的流程模板')
  const t =
    prior || insert(s, 'tasks', r.title, '审批中', p, {}, r.kind === 'intake' ? r.id : r.caseId, r.team)
  const config = prior ? plan(prior) : f.data
  t.data = {
    ...t.data,
    source: r.id,
    process: processNames[r.kind],
    currentRole: config.reviewer,
    flowId: prior?.data.flowId || f.id,
    version: config.version,
    plan: JSON.stringify(config),
    stagePlan: JSON.stringify(stages(config, d.amount)),
    assignee: '',
    signedBy: '',
    step: '0',
    node: r.kind === 'intake' ? '利益冲突复核' : processNames[r.kind] + '审核',
    snapshot: JSON.stringify({ ...d, title: r.title }),
    formMaterials: d.formMaterials || '',
    due: day(2),
  }
  const approvalPlan=legacyApprovalPlan(s,t)
  t.data.approvalPlan = JSON.stringify(approvalPlan)
  t.data.approvalActions = '[]'
  if (!liveIntakeStores.has(s) && approvalPlan.nodes.some(n=>!n.people.length)) throw new UnstaffedApproval(approvalPlan)
  r.status = t.status = '审批中'
  history(t, p, prior ? '补正重提' : '提交', r.title, { ...d, title: r.title })
  history(r, p, '提交审批', t.id)
  signal(
    s,
    t,
    p,
    '待办 · ' + r.title,
    candidates(s, t).map((x) => x.id),
  )
}
export function review(s: Store, p: Row, t: Row, action: string, inputs: Data) {
  const src = get(s, t.data.source)!
  check(
    t.status === '审批中' && candidates(s, t).some((x) => x.id === p.id) && !has(t.data.signedBy, p.id),
    '当前任务已办理或需回避',
  )
  const f = plan(t),
    note = inputs.note?.trim() || ''
  check(action === '通过' || note, '请填写具体原因')
  check(action !== '退补' || f.returns !== '否', '该模板未开放退补')
  if (action === '通过' && src.kind === 'intake' && issues(s, src).length) {
    check(inputs.disposition, '请选择人工复核处置结论')
    check(note, '请记录利冲处置依据')
    if (inputs.disposition === '确认冲突') throw Error('确认利冲时请退补或拒绝申请')
    if (inputs.disposition === '经授权例外放行')
      check(canOperate(s, p, 'director'), '例外放行须由主任批准')
    if (t.data.engine !== 'flowable') src.data.conflictDecision = inputs.disposition + ' · ' + note
  }
  if (action === '通过' && src.kind === 'archives') {
    const required = archiveRequired(s,src.caseId,src)
    const files = of(s, 'files').filter((r) => r.caseId === src.caseId)
    check(
      required.every(
        (n) =>
          files.some((x) => x.data.category === n) && has(src.data.checklist, n) && has(inputs.check, n),
      ),
      '请逐项核验归档清单，缺少材料时退补',
    )
  }
  if (t.data.engine === 'flowable') {
    if (src.kind === 'archives' && action === '通过') {
      t.data.refundNotice = (caseMoney(s,src.caseId).available > 0 || caseMoney(s,src.caseId,'','9999','归档保证金').available > 0) ? join([get(s,src.caseId)!.owner,
        ...of(s,'people').filter(x => has(x.data.roles,'finance')).map(x=>x.id)]) : ''
    }
    requestIntake(t, src, action, note, inputs.disposition)
    return
  }
  recordApprovalAction(t,p,action,note)
  history(t, p, action, note)
  history(src, p, action, t.data.node + ' ' + note)
  if (action === '退补' || action === '拒绝') {
    src.status = t.status = action === '退补' ? '待补正' : '已拒绝'
    signal(s, t, p, src.status + ' · ' + src.title, [src.owner])
    return
  }
  t.data.signedBy = join([...list(t.data.signedBy), p.id])
  if (f.mode === '全员会签' && candidates(s, t).some((x) => !has(t.data.signedBy, x.id))) return
  const nextIndex = Number(t.data.step) + 1,
    next = (t.data.stagePlan ? (JSON.parse(t.data.stagePlan) as Data[]) : stages(f, src.data.amount))[nextIndex]
  if (next) {
    Object.assign(t.data, {
      step: String(nextIndex),
      currentRole: next.role,
      node: next.name,
      assignee: '',
      signedBy: '',
    })
    signal(
      s,
      t,
      p,
      '待复核 · ' + src.title,
      candidates(s, t).map((x) => x.id),
    )
    return
  }
  t.status = '已通过'
  src.status =
    (
      {
        intake: '办理中',
        letters: '待签发',
        seals: '待签发',
        invoices: '待开票',
        deposits: '待付款',
        expenses: '待付款',
        archives: '已归档',
        loans: '借阅中',
        office: '已通过',
      } as Data
    )[src.kind] || '已通过'
  if (src.kind === 'intake') {
    src.data.caseNo =
      '（' + day().slice(0, 4) + '）' + rule(s, '案号', '明律') + '字第' + ++s.serial + '号'
    src.data.approved = day()
  }
  if (src.kind === 'archives') {
    const c = requireCase(s, src)
    c.status = '已归档'
    src.data.archiveNo = '明档-' + ++s.serial
    src.data.frozen = JSON.stringify(
      of(s, 'files')
        .filter((x) => x.caseId === c.id)
        .sort((a,b)=>Number(a.data.order || 0)-Number(b.data.order || 0) || a.id.localeCompare(b.id))
        .map((x) => [x.title, x.data.version, x.data.category, x.id]),
    )
    for (const file of of(s, 'files').filter((x) => x.caseId === c.id)) file.status = '已冻结'
    history(c, p, '归档验收', src.data.archiveNo)
    if (caseMoney(s, c.id).available > 0 || caseMoney(s,c.id,'','9999','归档保证金').available > 0)
      signal(s, c, p, '已归档，可申请退押', [
        c.owner,
        ...of(s, 'people')
          .filter((x) => has(x.data.roles, 'finance'))
          .map((x) => x.id),
      ])
  }
  signal(s, t, p, src.status + ' · ' + src.title, [src.owner])
}
export function canOperate(s: Store, p: Row, role: string) {
  return rolesOf(s, p).some((r) => r.id === role || r.id === 'director')
}
export function exempt(s: Store, id: string) {
  return (
    isExempt(s, get(s, id)) || of(s, 'cashDeposits').some((x) => x.caseId === id && x.status === '已减免')
  )
}
export function charge(s: Store, r: Row) {
  return ['调查专用证明','介绍信'].includes(r.data.type) || firstLetter(s, r) || exempt(s, r.caseId) ? 0 : cents(rule(s, '首函押金', '500'))
}
export function workflowAction(s: Store, p: Row, r: Row, action: string, v: Data = {}) {
  const a = access(s, p)
  check(canSee(s, p, r) || (r.kind === 'tasks' && a.menus.has('exceptions')), '当前身份不可操作此记录')
  if (['通过', '退补', '拒绝'].includes(action)) {
    review(s, p, r, action, v)
    return
  }
  if (action === '提交审批') {
    submit(s, p, r)
    return
  }
  if (action === '撤回') {
    const t =
      r.kind === 'tasks' ? r : of(s, 'tasks').find((t) => t.data.source === r.id && t.status === '审批中')
    check(t && t.owner === p.id && t.status === '审批中' && plan(t).withdraw !== '否', '当前不能撤回')
    if (t!.data.engine === 'flowable') {
      requestIntake(t!, get(s, t!.data.source)!, '撤回', v.note)
      return
    }
    t!.status = '已撤回'
    recordApprovalAction(t!,p,'撤回',v.note || '')
    get(s, t!.data.source)!.status = '已撤回'
    history(t!, p, '撤回')
    return
  }
  if (action === '确认阅读') {
    r.data.readers = join([...list(r.data.readers), p.id])
    return
  }
  const operationPage = ['登记收押', '登记减免','收取归档保证金'].includes(action)
    ? 'deposits'
    : r.kind === 'tasks'
      ? 'exceptions'
      : r.kind
  check(
    action === '提出认领'
      ? a.menus.has('receipts')
      : allowed(s, p, operationPage, '编辑') || allowed(s, p, operationPage, '配置'),
    '缺少该页面的操作权限',
  )
  switch (action) {
    case '改派': {
      check(a.menus.has('exceptions') && r.status === '审批中', '没有改派权限')
      const source = get(s,r.data.source)
      check(source && canSee(s,p,source) && allowed(s,p,'exceptions','编辑') && assignmentException(s,r), '只能改派授权范围内的异常待办')
      check(v.note?.trim(), '请填写改派原因')
      if (r.data.engine === 'flowable') {
        const seats = list(r.data.pendingSeats)
        check(has(r.data.replacementUsers,v.person), '接手人员须符合本节点的角色、团队和回避规则')
        const all = r.data.assignmentMode === 'all'
        const origin = all ? v.from || (seats.length === 1 ? seats[0] : '') : ''
        check(!all || seats.includes(origin), '请选择要改派的原办理人')
        check(!(all || seats.length === 1) || !seats.includes(v.person), '请选择尚未承担当前待办的人员')
        Object.assign(r.data,{engineTarget:v.person,engineOrigin:origin})
        requestIntake(r,source!,'改派',v.note.trim())
        return
      }
      const assigned = get(s, v.person)
      const probe = { ...r, data: { ...r.data, assignee: v.person } }
      check(
        assigned && candidates(s, probe).some((x) => x.id === v.person),
        '须选具备经办资格且无需回避的人员',
      )
      r.data.assignee = v.person
      recordApprovalAction(r,p,'改派',label(s,v.person)+' · '+v.note)
      signal(s, r, p, '已改派 · ' + r.title, [v.person])
      break
    }
    case '发布版本': {
      check(a.ops.has('配置') && r.status === '草稿', '仅可发布配置草稿')
      if (r.kind === 'flows') {
        check(!liveIntakeStores.has(s) || r.data.process !== '受案', '请从受案审批设计发布版本')
        for (const node of stages(r.data, '999999999999'))
          check(
            node.name && node.role && get(s, node.role)?.status === '启用',
            '请补齐各节点名称和启用的审批角色',
          )
      }
      const same = of(s, r.kind).filter(
        (x) =>
          x.id !== r.id &&
          (r.kind === 'flows'
            ? x.data.process === r.data.process &&
              list(x.data.teams).sort().join() === list(r.data.teams).sort().join()
            : x.data.type === r.data.type && (x.data.applies || '全所') === (r.data.applies || '全所')),
      )
      r.data.version = String(
        1 + Math.max(0, Number(r.data.version || 0), ...same.map((x) => Number(x.data.version || 0))),
      )
      same
        .filter((x) => x.status === '已发布' || x.status === '已生效')
        .forEach((x) => (x.status = '历史版本'))
      r.status = r.kind === 'flows' ? '已发布' : '已生效'
      break
    }
    case '收取归档保证金':
    case '登记收押':
    case '登记减免': {
      check(
        r.kind === 'intake' && r.data.caseNo && canOperate(s, p, 'finance') && a.menus.has('deposits'),
        '请由财务选择已登记案件',
      )
      check(cents(v.amount) > 0 && v.voucher, '请填写金额及收款凭证或减免批件')
      if (action === '登记减免')
        check(
          !exempt(s, r.id) && cents(v.amount) === cents(rule(s, '首函押金', '500')),
          '本次减免应等于应缴首函押金，且不可重复',
        )
      const entry = insert(
        s,
        'cashDeposits',
        r.title + ' · ' + action,
        action === '登记减免' ? '已减免' : '已收押',
        p,
        { amount: v.amount, voucher: v.voucher, depositType:action==='收取归档保证金' ? '归档保证金' : '公函押金' },
        r.id,
      )
      history(entry, p, action, v.voucher)
      break
    }
    case '核销分摊': {
      check(canOperate(s, p, 'finance') && r.kind === 'receipts', '请切换财务岗位')
      const contract = get(s, v.contract)
      check(contract?.kind === 'contracts', '请选择应收合同期次')
      check(!r.caseId || r.caseId === contract!.caseId, '请选择本笔到账关联案件的合同')
      const fee = cents(v.fee),
        held = cents(v.deposit)
      check(fee >= 0 && held >= 0 && fee + held > 0, '请填写本次分摊金额')
      const used = cents(r.data.used),
        old = cents(r.data.held)
      check(used + old + fee + held <= cents(r.data.amount), '超过本笔可分配余额')
      const prior = of(s, 'receipts')
        .flatMap(allocations)
        .filter((x) => x.contract === v.contract)
        .reduce((n, x) => n + cents(x.fee), 0)
      check(fee <= cents(contract!.data.amount) - prior, '超过合同期次剩余应收')
      check(contract!.data.feeType !== '风险代理' || contract!.data.trigger, '风险应收尚未确认')
      r.data.allocations = JSON.stringify([
        ...allocations(r),
        { contract: v.contract, fee: amountOf(fee), deposit: amountOf(held), date: day() },
      ])
      Object.assign(r.data, { used: amountOf(used + fee), held: amountOf(old + held) })
      r.caseId = r.caseId || contract!.caseId
      r.status = used + old + fee + held === cents(r.data.amount) ? '已核销' : '部分核销'
      break
    }
    case '提出认领':
      check(r.kind === 'receipts' && r.status === '待认领', '到账已处理')
      r.status = '待核销'
      r.data.claimant = p.id
      break
    case '登记开票':
      check(canOperate(s, p, 'finance') && r.status === '待开票' && v.voucher, '请由财务填写票号')
      const issued = v.actual || r.data.amount
      check(cents(issued) > 0, '票面金额须大于零')
      check(cents(issued) === cents(r.data.amount) || v.note, '请填写票面金额与申请金额的差异原因')
      r.data.actual = issued
      r.data.ticket = v.voucher
      r.data.issuedDay = day()
      r.status = '已开票'
      break
    case '登记付款':
    case '付款失败':
      check(
        canOperate(s, p, 'finance') && ['待付款', '付款待核'].includes(r.status) && v.voucher,
        '请由财务填写凭证号或失败原因',
      )
      r.data.voucher = v.voucher
      r.data.paidDay = day()
      r.status = action === '付款失败' ? '付款待核' : r.kind === 'deposits' ? '已退款' : '已付款'
      break
    case '登记签发':
      check(canOperate(s, p, 'admin') && r.status === '待签发', '请由行政登记已获批函件')
      if (r.kind === 'letters' && r.caseId)
        check(caseMoney(s, r.caseId).balance >= charge(s, r), '首函押金未到账，请先由财务登记扣收')
      if (r.kind === 'seals' && r.data.sealMode === '图片盖章') {
        check(v.stampedFile && v.stampedFile !== r.data.materials && v.stampSource === r.data.materials, '请先在已批准的合同原件上加盖印章')
        r.data.stampedFile = v.stampedFile
      }
      if (['介绍信','调查专用证明'].includes(r.data.type)) {
        const series = r.data.type
        const year = day().slice(0,4)
        const prefix = (series === '介绍信' ? '介' : '证') + '〔' + year + '〕'
        const highest = s.rows.reduce((max, row) => {
          if (!['letters','seals'].includes(row.kind)) return max
          const serial = row.data.issuedNo || ''
          const match = serial.startsWith(prefix) && /^(\d+)号$/.exec(serial.slice(prefix.length))
          return match ? Math.max(max, Number(match[1])) : max
        }, 0)
        const seq = highest + 1
        Object.assign(r.data,{issueSeries:series, issueYear:year, issueSequence:String(seq)})
        r.data.issuedNo = prefix + String(seq).padStart(4,'0') + '号'
      } else r.data.issuedNo = rule(s, '函号', '明函',r.data.type) + '-' + ++s.serial
      r.data.issuedDay = day()
      r.data.template = rule(s, '文书模板','',r.data.type)
      r.status = '已签发'
      break
    case '作废':
      check(canOperate(s, p, 'admin') && r.status === '已签发' && v.note, '请填写作废理由')
      r.status = '已作废'
      break
    case '关联正式案件': {
      const linked = get(s, v.caseId)
      check(
        linked?.kind === 'intake' && linked.data.caseNo && canSee(s, p, linked),
        '请选择有权查看的正式案件',
      )
      check(!r.caseId && (r.data.oldNo || r.data.path === '刑事临时事项'), '请从尚未映射的历史记录进入')
      if (r.data.type === '刑事会见函') check(linked!.data.type === '刑事', '会见函须关联刑事案件')
      r.caseId = linked!.id
      r.team = linked!.team
      break
    }
    case '确认补录': {
      check(a.ops.has('配置') && r.status === '待核实', '请核对补录行')
      check(
        !of(s, 'imports').some(
          (x) =>
            x.id !== r.id &&
            x.data.oldNo === r.data.oldNo &&
            x.data.type === r.data.type &&
            x.status === '已确认',
        ),
        '存在相同类型及旧编号',
      )
      check(
        !r.data.expected || cents(r.data.expected) === cents(r.data.amount),
        '补录金额与原账金额存在差额，请退回修订',
      )
      postingFromImport(s, p, r)
      r.data.confirmed = day()
      r.status = '已确认'
      break
    }
    case '退回补录':
      check(r.status === '待核实' && v.note, '请填写退回原因')
      r.status = '待修订'
      break
    case '重新送核':
      r.status = '待核实'
      break
    case '归还':
      check(r.status === '借阅中', '当前未借出')
      r.status = '已归还'
      break
    case '发布公告':
      check(r.status === '草稿', '公告已发布')
      r.status = '已发布'
      r.data.published = day()
      r.data.recipients = join(
        of(s, 'people')
          .filter(
            (x) =>
              x.status === '启用' &&
              (!r.data.audience || list(x.data.teams).some((t) => has(r.data.audience, t))),
          )
          .map((x) => x.id),
      )
      signal(s, r, p, '公告 · ' + r.title, list(r.data.recipients))
      break
    case '作废重开':
      throw Error('请从原单再次申请')
    case '取消日程':
      check(r.status === '已安排', '日程已取消')
      r.status = '已取消'
      break
    default:
      throw Error('未知业务操作')
  }
  history(r, p, action, v.note || v.voucher || Object.values(v).join(' · '))
}
export function projected(s: Store, p: Row, page: string): Row[] {
  if(page==='projectTasks') return of(s,'projectWork').filter(r=>canSee(s,p,r) && [r.data.assignee,r.data.reviewer].includes(p.id))
  const a = access(s, p)
  if (!a.menus.has(page)) return []
  if (['pending', 'initiated', 'handled', 'exceptions'].includes(page)) {
    const tasks = of(s, 'tasks')
    if (page === 'initiated')
      return [
        ...tasks.filter((t) => t.owner === p.id),
        ...s.rows.filter((r) => processNames[r.kind] && r.owner === p.id && r.status === '草稿'),
      ]
    if (page === 'handled')
      return tasks.filter((t) =>
        t.history.some(
          (h) =>
            (h.actor ? h.actor === p.id : h.by === p.title) &&
            ['通过', '退补', '拒绝'].includes(h.action),
        ),
      )
    if (page === 'exceptions')
      return tasks.filter(
        (t) => assignmentException(s,t),
      )
    return tasks.filter(
      (t) =>
        t.status === '审批中' &&
        !has(t.data.signedBy, p.id) &&
        candidates(s, t).some((x) => x.id === p.id),
    )
  }
  if (page === 'issued')
    return s.rows.filter(
      (r) =>
        ['letters', 'seals'].includes(r.kind) &&
        ['已签发', '待签发', '已作废'].includes(r.status) &&
        canSee(s, p, r),
    )
  let rows = of(s, aliases[page] || page).filter(
    (r) => r.status !== '已删除' && ((page === 'conflicts' && a.ops.has('审批')) || canSee(s, p, r)),
  )
  if (page === 'directory') rows = rows.filter((r) => r.status === '启用')
  if (page === 'cases') rows = rows.filter((r) => r.data.caseNo)
  if (page === 'files') rows.sort((a, b) => Number(a.data.order || 0) - Number(b.data.order || 0))
  if (page === 'archived') rows = rows.filter((r) => r.status === '已归档')
  if (page === 'conflicts') rows = rows.filter((r) => r.status !== '草稿')
  return rows
}
export function auditRows(s: Store, p: Row, rows = s.rows) {
  const a = access(s, p)
  return rows
    .filter(
      (r) =>
        (a.menus.has(r.kind) && canSee(s, p, r.status==='已删除' ? {...r,status:r.data.previousStatus || '停用'} : r)) ||
        (r.kind!=='shares' && rolesOf(s, p).some((role) => role.id === 'auditrole') &&
          (!(r.kind==='projects' || r.data.projectId) || canSee(s,p,r)) && r.data.secret !== '密案' &&
          get(s, r.caseId)?.data.secret !== '密案'),
    )
    .flatMap((r) =>
      r.history.map((h, i) => ({
        ...r,
        id: r.id + '@' + i,
        title: r.title,
        status: h.action,
        data: {
          source: r.id,
          type: pages[r.kind] || r.kind,
          by: h.by,
          at: h.at,
          note: h.note,
          before: h.snapshot ? JSON.stringify(h.snapshot) : '',
          after: h.after ? JSON.stringify(h.after) : '',
        },
      })),
    )
    .sort((a, b) => b.data.at.localeCompare(a.data.at))
}
