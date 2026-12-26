import { byDeadline } from './deadlines'
import { personalIntakeFilter, personalIntakeLabel } from './intakeForm'
import { aliases, list, metaLabels, pages, specs, type Data, type Row, type Store } from './catalog'
import { access, archiveCompletionDay, canSee, caseMoney, depositState, get, allocations, auditRows, candidates, liveIntakeStores, has, label, of, projected, recordNumber } from './model'
import { amountOf, cents, money } from './format'

export function fieldName(kind: string, k: string) {
  if(kind==='intake'&&k==='approved')return '受案通过日期'
  if(kind==='cashDeposits'){
    const title:Record<string,string>={depositType:'押金类别',amount:'金额（元）',voucher:'凭证号／减免批件'}
    if(title[k])return title[k]
  }
  return (
    specs[kind]?.fields.find((f) => f.key === k)?.label ||
    metaLabels[k] ||
    (
      {
        archiveState: '归档状态', parties:'当事人',depositState:'押金缴纳情况',refundState:'退还情况',cashReceived:'已核销到账',fundHeld:'已收押金',fundPaid:'已退押金',fundBalance:'押金余额',lawyer:'承办律师',
        matterType: '案类', caseRefunded: '已退押（全案）', caseBilled: '已开票（全案）', installmentBilled:'已开票（本期）',
        plan: '模板配置',
        process: '流程',
        fee: '律师费',
        deposit: '押金',
        step: '步骤',
        recipients: '接收名单',
        candidateIds: '待办人',
        frozen: '冻结目录', requiredMaterials:'必交材料', directoryCategories:'归档分类',
        oldNo: '旧号',
        assignee: '改派经办人',
        snapshot: '提交快照',
        remaining: '未收',
        signedBy: '已签人员',
        member: '成员', leaveDuration:'请假时长', deduction:'扣项金额',deductionNote:'扣项依据',taxAmount:'税额',grossShare:'分配金额', shareRole:'分配对象', receiptId:'到账单', contractId:'合同期次', batchId:'分配批次',
        day: '业务日期',
        reviewer: '审查角色',
        mode: '办理方式',
        scope: '数据范围',
        data: '记录',
        income: '已核销律师费',
        taxId: '税号',
        contract: '合同',
        confirmed: '核实日',
        issuedDay: '签发／开票日',
        previous: '原单',
        used: '核销律师费',
        held: '已扣押金',
      } as Record<string, string>
    )[k] ||
    k
  )
}
export function valueOf(r: Row, k: string) {
  if (k === 'appliesTo') return r.kind
  return ['title', 'status', 'owner', 'team', 'date', 'caseId', 'id'].includes(k)
    ? String(r[k as keyof Row] || '')
    : r.data[k] || ''
}
export function display(s: Store, r: Row, k: string) {
  if (k === 'intakeNo' && r.kind === 'intake') return recordNumber(s, r)
  if (k==='tax' && r.kind==='shares' && r.data.batchId) return r.data.tax+'%'
  if (k === 'candidateIds' && r.kind === 'tasks' && r.status === '审批中' && r.data.engine !== 'flowable')
    return candidates(s, r).map(person => person.title).join('、') || '—'
  const v = valueOf(r, k)
  if (r.kind === 'intake' && k === 'team' && !v) return personalIntakeLabel
  if (k === 'depositType' && !v && ['deposits','cashDeposits'].includes(r.kind)) return '公函押金'
  if (!v) return '—'
  const f = specs[r.kind]?.fields.find((f) => f.key === k)
  if (
    f?.type === 'money' || (r.kind==='cashDeposits'&&k==='amount') ||
    [
      'fundHeld','fundPaid','fundBalance','cashReceived','net','grossShare','deduction','taxAmount',
      'used',
      'held',
      'balance',
      'billed', 'caseBilled', 'caseRefunded', 'installmentBilled',
      'outstanding',
      'income',
      'reserved',
      'returned',
      'received',
      'available',
      'required',
    ].includes(k)
  )
    return '¥' + money(v)
  if (f?.type === 'upload')
    return list(v)
      .map((x) => x.split('~')[0])
      .join('、')
  if (k === 'extraStages')
    return (JSON.parse(v) as { name: string }[]).map((x) => x.name).join(' → ') || '无追加节点'
  if (k === 'pageOps') {
    const n = Object.keys(JSON.parse(v || '{}')).length
    return n ? '已单独配置 ' + n + ' 个页面' : '沿用角色业务操作'
  }
  if (k === 'menus')
    return list(v)
      .map((key) => pages[key])
      .filter(Boolean)
      .join('、')
  if (
    [
      'owner','lawyer','otherMatter','lead','reviewer',
      'team',
      'caseId',
      'source','receiptId','contractId','loanFiles',
      'recipient',
      'assignee',
      'currentRole',
      'readers',
      'recipients',
      'candidateIds',
      'signedBy','financeCheckedBy','depositCheckedBy','adviserId',
      'claimant',
    ].includes(k) ||
    [
      'dept',
      'teams',
      'teamsMulti',
      'role',
      'rolesMulti',
      'people',
      'peopleMulti',
      'client','adviser',
      'case',
      'letter',
      'contract',
    ].includes(f?.type || '')
  )
    return list(v)
      .map((id) => label(s, id))
      .join('、')
  return v
}
export function columnsFor(page: string) {
  const specific: Record<string, string[]> = {
    shares: ['team','caseId','batchId','beneficiary','shareRole','grossShare','net'],
    directory: ['department', 'teams', 'roles', 'phone'],
    cases: ['caseNo','type','parties','lawyer','team','depositState','cashReceived'],
    conflicts: ['client', 'opponent', 'lawyer', 'team'],
    issued: ['issuedNo', 'type', 'recipient', 'caseId', 'issuedDay'],
    archived: ['archiveNo', 'caseId', 'location', 'archivedDay'],
    pending: ['process', 'node', 'candidateIds', 'owner', 'due'],
    initiated: ['process', 'node', 'candidateIds', 'due'],
    handled: ['process', 'node', 'owner', 'handledDay'],
    exceptions: ['process', 'node', 'currentRole', 'due'],
    audit: ['source', 'by', 'at', 'note'],
    contracts: ['caseId','matterType','installment','amount','income','outstanding','archiveState','caseRefunded','caseBilled','installmentBilled'],
    deposits: ['caseNo','lawyer','depositState','fundHeld','fundPaid','fundBalance','refundState'],
    receipts: ['payer', 'amount', 'used', 'held', 'balance'],
  }
  return specific[page] || specs[aliases[page] || page]?.columns || []
}

export function depositRegister(s:Store,p:Row,fund:string): Row[] {
  if (!access(s,p).menus.has('deposits')) return []
  return of(s,'intake').filter(c=>c.data.caseNo && canSee(s,p,c,undefined,'deposits')).map(c=>{
    const m=caseMoney(s,c.id,'','9999',fund)
    return {id:c.id,kind:'depositSummary',title:c.title,status:c.status,owner:'',team:c.team,date:c.date,caseId:c.id,history:[],data:{
      caseNo:c.data.caseNo,lawyer:c.data.lawyer,depositState:depositState(s,c.id,fund),fundHeld:amountOf(m.held),fundPaid:amountOf(m.paid),fundBalance:amountOf(m.balance),
      refundState:m.reserved?'退款在途':m.paid && m.balance?'部分退还':m.paid?'已退还':m.held?'未退还':'无待退押金',
    }}
  })
}
export function ledgerRows(s: Store, p: Row, page: string,fund='公函押金') {
  if(page==='deposits') return depositRegister(s,p,fund)
  let base: Row[] = page === 'audit' ? auditRows(s, p) : projected(s, p, page)
  if (page === 'archived') base=base.map(r=>({...r,data:{...r.data,archivedDay:archiveCompletionDay(r)}}))
  if (page === 'handled') base=base.map(r=>({...r,data:{...r.data,handledDay:handledDay(r,p)}}))
  if (page === 'flows' && liveIntakeStores.has(s)) base = base.filter(r => r.data.process !== '受案')
  if (page==='cases') base=base.map(c=>({...c,data:{...c.data,parties:[c.data.client,c.data.opponent,c.data.defendant].filter(Boolean).join('／'),depositState:depositState(s,c.id),cashReceived:amountOf(caseMoney(s,c.id).fee)}}))
  if (page === 'contracts') {
    const menus = access(s,p).menus
    const fees = new Map<string,number>(), refunded = new Map<string,number>(), billed = new Map<string,number>(), byContract = new Map<string,number>()
    const add = (map:Map<string,number>, id:string, value:string) => {if(id) map.set(id,(map.get(id) || 0)+cents(value))}
    for (const receipt of of(s,'receipts').filter(r => canSee(s,p,r)))
      for (const a of allocations(receipt)) add(fees,a.contract,a.fee)
    for (const r of of(s,'invoices').filter(r => r.status==='已开票' && canSee(s,p,r))) {
      add(billed,r.caseId,r.data.actual || r.data.amount)
      add(byContract,r.data.contract,r.data.actual || r.data.amount)
    }
    for (const r of of(s,'deposits').filter(r => r.status==='已退款' && canSee(s,p,r))) add(refunded,r.caseId,r.data.amount)
    base = base.map((r) => {
      const fee = fees.get(r.id) || 0
      const linked = get(s,r.caseId), matter = linked && canSee(s,p,linked) ? linked : undefined
      const project = get(s,r.data.projectId)
      return {
        ...r,
        data: {
          ...r.data,
          matterType: r.data.importId && r.data.type || matter?.data.type || (project && !r.caseId ? '独立项目' : ''),
          archiveState: matter || project ? (({'已归档':'已归档','待归档':'待归档','已结项':'待归档'} as Data)[(matter || project)!.status] || '未归档') : '',
          caseRefunded: matter && menus.has('deposits') ? amountOf(refunded.get(r.caseId) || 0) : '',
          caseBilled: matter && menus.has('invoices') ? amountOf(billed.get(r.caseId) || 0) : '',
          installmentBilled: menus.has('invoices') && byContract.has(r.id) ? amountOf(byContract.get(r.id)!) : '',
          income: amountOf(fee),
          outstanding: amountOf(
            (r.data.feeType === '风险代理' && !r.data.trigger ? 0 : cents(r.data.amount)) - fee,
          ),
        },
      }
    })
  }
  if (page === 'receipts')
    base = base.map((r) => ({
      ...r,
      data: {
        ...r.data,
        balance: amountOf(cents(r.data.amount) - cents(r.data.used) - cents(r.data.held)),
      },
    }))
  return base
}

export function contractSummary(s:Store, p:Row, rows:Row[]) {
  const menus = access(s,p).menus
  const cases = [...new Map(rows.filter(r=>r.caseId).map(r=>[r.caseId,r])).values()]
  const total = (records:Row[],field:string) => records.reduce((sum,r)=>sum+cents(r.data[field]),0) / 100
  const metrics = [{label:'合同金额',value:total(rows,'amount')}]
  if (menus.has('receipts')) metrics.push({label:'已核销律师费',value:total(rows,'income')},
    {label:'未收应收款',value:total(rows,'outstanding')})
  if (menus.has('invoices')) metrics.push({label:'期次已开票',value:total(rows,'installmentBilled')},
    {label:'所涉案件已开票',value:total(cases,'caseBilled')})
  if (menus.has('deposits')) metrics.push({label:'所涉案件已退押',value:total(cases,'caseRefunded')})
  return metrics
}

export function occurs(r: Row, date: string) {
  return (
    r.data.day === date ||
    (r.data.repeat === '每周' &&
      r.data.day <= date &&
      new Date(r.data.day).getUTCDay() === new Date(date).getUTCDay())
  )
}

function handledDay(r:Row,p:Row) {
  return [...r.history].reverse().find(h=>h.actor===p.id && ['通过','拒绝','退补'].includes(h.action))?.at.slice(0,10) || r.date
}
export function filterLedger(s: Store, p: Row, page: string, base: Row[], q: Data) {
  const { word, status, type, from, to, team, person, dep, role, rangeDay, scope } = q
  const keyDate =
    q.dateField ||
    (
      {
        audit: 'at',
        calendar: 'day', office:'day', services:'day',
        receipts: 'day',
        pending: 'due',
        handled: 'handledDay', archived:'archivedDay', issued:'issuedDay',
        cases: 'approved',
      } as Data
    )[page]
  const dateOf = (r: Row) =>
    keyDate === 'handledDay'
      ? handledDay(r,p)
      : (r.data[keyDate] || r.date).slice(0, 10)
  const cat = (r: Row) => page === 'contracts' ? r.data.matterType : r.data.process || r.data.type || ''
  const belongs = (r: Row) => {
    if (page === 'people' || page === 'directory') return has(r.data.teams, team)
    if (r.kind === 'intake' && team === personalIntakeFilter.value) return !r.team
    return r.team === team
  }
  const filtered = base.filter(
    (r) =>
      (!word ||
        [
          r.id,
          recordNumber(s, r),
          r.title,
          r.status,
          label(s, r.owner),
          ...Object.entries(r.data)
            .filter(([k]) => !['plan', 'snapshot', 'frozen'].includes(k))
            .map(([k]) => display(s, r, k)),
        ]
          .join(' ')
          .toLowerCase()
          .includes(word.trim().toLowerCase())) &&
      (!status || r.status === status) &&
      (!type || cat(r) === type) &&
      (page!=='library' || ((!q.year || r.data.year===q.year) && (!q.purpose || r.data.purpose===q.purpose))) &&
      (!from || dateOf(r) >= from) &&
      (!to || dateOf(r) <= to) &&
      (!team || belongs(r)) &&
      (!person || r.data.person === person) &&
      (!dep || r.data.department === dep || r.id === dep || r.data.parent === dep) &&
      (!role || has(r.data.roles, role)) &&
      (!rangeDay || occurs(r, rangeDay)) &&
      (!scope ||
        scope === '授权范围' ||
        (page === 'issued' && scope === '待盖章' && ['letters','seals'].includes(r.kind) && r.data.sealMode === '图片盖章' && r.status === '待签发') ||
        (page === 'expenses' && scope === '我的报销' && r.owner === p.id) ||
        (scope === '我主办' && r.data.lawyer === p.id) ||
        (scope === '我协办' && has(r.data.assistants, p.id)) ||
        (scope === '我的团队' && has(p.data.teams, r.team))) &&
      (!q.caseId || r.caseId === q.caseId || r.id === q.caseId),
  )
  // Apply the same deadline order before server pagination and in the local demo.
  return page === 'pending' ? filtered.sort(byDeadline) : filtered
}
