import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from '../apps/web/node_modules/vite/dist/node/index.js'
const vite = await createServer({
  root: fileURLToPath(new URL('../apps/web/', import.meta.url)),
  configFile: false,
  server: { middlewareMode: true, watch: null },
  logLevel: 'error',
})
after(() => vite.close())
const {editBase, editChanges} = await vite.ssrLoadModule('/src/domain/editBase.ts')
function editFields(s,kind,id,values) {
  const original = id ? editBase(get(s,id)) : undefined
  return {original, values:editChanges(kind,values,original)}
}
const { seed, day } = await vite.ssrLoadModule('/src/demo/seed.ts')
const {
  get,
  of,
  save,
  access,
  canSee,
  candidates,
  projected,
  workflowAction,
  remove,
  caseMoney,
  issues,
} = await vite.ssrLoadModule('/src/demo/model.ts')
const { groups } = await vite.ssrLoadModule('/src/demo/catalog.ts')
const { recordConflictCheck, view } = await vite.ssrLoadModule('/src/domain/workspace.ts')
const { readReview } = await vite.ssrLoadModule('/src/domain/conflictReview.ts')
const { query } = await vite.ssrLoadModule('/src/domain/workspace.ts')

test('受案团队只允许已启用的授权团队，无团队时可保存草稿并走全所审批', async () => {
  const { execute } = await vite.ssrLoadModule('/src/domain/workspace.ts')
  const { assignableTeams } = await vite.ssrLoadModule('/src/domain/model.ts')
  const s = seed()
  const teams = id => {
    const scoped = view(s, id, [])
    return assignableTeams(scoped, get(scoped,id)).map(t => t.id)
  }
  const submit = (id, team, send = false) => execute(s, 'p3', 'cases', {
    type: 'save', kind: 'intake', id, send,
    ...editFields(s,'intake',id,{
      title: '受案团队校验', type: '民事', lawyer: 'p3', team, secret: '普通',
      client: '甲公司', opponent: '乙公司', subject: '买卖合同', feeType: '固定收费',
      amount: '5000', feeBasis: '测试收费指引', contractFiles: '签署件.pdf',
      applied: day(), signed: day(), interview: day(),
    }),
  })
  assert.deepEqual(teams('p3'), ['t1'])
  assert.deepEqual(teams('p1'), ['t1','t2'])
  assert.throws(() => submit(undefined, 't2'), /团队超出当前授权范围/)
  assert.throws(() => submit(undefined, 'd1', true), /团队超出当前授权范围/)
  submit(undefined, 't1')
  const draft = of(s, 'intake').find(r => r.title === '受案团队校验')
  assert.equal(draft.team, 't1')
  assert.equal(draft.status, '草稿')
  const authorized = structuredClone(s)
  execute(authorized, 'p3', 'cases', { type:'action', id:draft.id, action:'提交审批' })
  assert.equal(of(authorized,'tasks').find(t => t.data.source === draft.id).team, 't1')
  get(s,'t1').status = '停用'
  assert.deepEqual(teams('p1'), ['t2'])
  assert.deepEqual(teams('p3'), [])
  assert.throws(() => submit(draft.id, 't1', true), /团队超出当前授权范围/)
  get(s,'p3').data.teams = ''
  assert.throws(() => execute(s,'p3','cases',{type:'action',id:draft.id,action:'提交审批'}), /团队超出当前授权范围/)
  submit(draft.id, '')
  assert.equal(draft.team, '')
  submit(draft.id, '', true)
  const task = of(s,'tasks').find(t => t.data.source === draft.id)
  assert.equal(task.team, '')
  assert.equal(task.data.engineAction, '提交')
})

test('通用审批只向流程引擎转交命中利冲的处置结论', async () => {
  const {review}=await vite.ssrLoadModule('/src/domain/model.ts')
  for (const [kind,flag,expected] of [['loans','',''],['seals','未命中',''],['seals','需复核','排除同名或误判']]) {
    const s=seed(),actor=get(s,'p1')
    const source={id:'review-record',kind,status:'审批中',caseId:'',data:{type:'合同',representedName:'模拟核查主体',conflictFlag:flag}}
    s.rows.push(source)
    const task={status:'审批中',data:{source:source.id,engine:'flowable',candidateIds:actor.id}}
    review(s,actor,task,'通过',{note:'核对模拟业务',disposition:'排除同名或误判'})
    assert.equal(task.data.engineDisposition,expected)
  }
})

test('个人案件按权限筛选，关联单据和统计不自动挂到经办人的团队', async () => {
  const { insert } = await vite.ssrLoadModule('/src/domain/model.ts')
  const { display } = await vite.ssrLoadModule('/src/domain/ledger.ts')
  const { personalIntakeFilter } = await vite.ssrLoadModule('/src/domain/intakeForm.ts')
  const { reportLines, reportGroup } = await vite.ssrLoadModule('/src/domain/reports.ts')
  const { analytics } = await vite.ssrLoadModule('/src/domain/analytics.ts')
  const s = seed(), admin = get(s,'p1'), c = get(s,'case0')
  c.team = ''
  c.data.assistants = ''
  get(s,'p4').data.teams = ''
  assert.equal(canSee(s, get(s,'p4'), c), false)
  const personal = personalIntakeFilter.value
  const list = (id, page, team) => query(s,id,'cases',{page, intent:'list', team},[]).rows
  assert.deepEqual(list('p2','cases',personal).map(r=>r.id), [c.id])
  assert.deepEqual(list('p4','cases',personal), [])
  assert.ok(!list('p1','cases','t1').some(r=>r.id===c.id))
  assert.equal(display(s,c,'team'), '个人办理')
  assert.ok(query(s,'p1','cases',{page:'cases',intent:'export',team:personal},[]).rows[0].includes('个人办理'))
  const letter = insert(s,'letters','案件函件','已签发',admin,{},c.id)
  assert.equal(letter.team, '')
  const contract = insert(s,'contracts','委托合同','履行中',admin,{amount:'5000'},c.id)
  contract.team = 't1' // Earlier records could retain the operator's team.
  const lines = reportLines(s,admin,true,['',''],personal,'').合同应收
  const line = lines.find(l=>l.r.id===contract.id)
  assert.equal(reportGroup(s,line,'团队'),'个人办理')
  assert.ok(!reportLines(s,admin,true,['',''],'t1','').合同应收.some(l=>l.r.id===contract.id))
  const grouped = analytics(s,admin,'firmAnalytics',3).teams.find(t=>t.id==='')
  assert.equal(grouped.name,'个人办理')
  assert.equal(grouped.active,1)
})

test('日程地图坐标随地点保存，网页修改地址后清除旧坐标', async () => {
  const { execute } = await vite.ssrLoadModule('/src/domain/workspace.ts')
  const s = seed()
  const fields = {title:'地图选点校验',type:'开庭',day:day(30),time:'08:15',endTime:'08:45',person:'p3',repeat:'不重复',place:'第一法庭'}
  function saveEvent(values, id) {
    execute(s,'p3','work',{type:'save',kind:'calendar',id,...editFields(s,'calendar',id,values)})
  }
  assert.throws(()=>saveEvent({...fields,latitude:'91',longitude:'114'}),/坐标无效/)
  saveEvent({...fields,latitude:'22.5',longitude:'114.1'})
  const event = of(s,'calendar').find(r=>r.title===fields.title)
  assert.equal(event.data.mapPlace,fields.place)
  saveEvent(fields,event.id)
  assert.equal(event.data.longitude,'114.1')
  saveEvent({...fields,place:'第二法庭'},event.id)
  assert.equal(event.data.mapPlace,'')
  assert.equal(event.data.latitude,'')
})

test('分析按可见案件、实际承办关系和业务日期汇总，不把押金计入核销', async () => {
  const { analytics } = await vite.ssrLoadModule('/src/domain/analytics.ts')
  const s = seed()
  s.rows = s.rows.filter(r => ['people','roles','departments'].includes(r.kind))
  const add = (kind, id, data, status = '办理中', team = 't1', owner = 'p3', caseId = '') =>
    s.rows.push({ kind, id, title: id, status, team, owner, caseId, data, date: '2026-12-01', history: [] })
  add('intake','old',{ caseNo:'A', approved:'2025-01-12', lawyer:'p3', type:'民事' })
  add('intake','current',{ caseNo:'B', approved:'2026-12-12', lawyer:'p2', assistants:'p3', type:'顾问' }, '待归档')
  add('intake','other',{ caseNo:'C', approved:'2026-11-03', lawyer:'p4', type:'刑事' }, '办理中','t2')
  add('intake','secret',{ caseNo:'D', approved:'2026-12-03', lawyer:'p4', secret:'密案' }, '办理中','t2','p4')
  add('closing','closed',{day:'2027-01-02'},'已办结','t1','p2','current')
  add('contracts','contract',{amount:'42.01'},'已生效','t1','p3','current')
  add('contracts','contingent',{amount:'500',feeType:'风险代理'},'已生效','t1','p3','current')
  add('receipts','receipt',{allocations:JSON.stringify([{contract:'contract',fee:'42.01',deposit:'100',date:'2027-01-03'}])},'已认领')
  add('calendar','own',{day:'2027-01-11',person:'p3'},'已安排')
  add('calendar','outside',{day:'2027-01-12',person:'p3'},'已安排')
  add('calendar','delegated',{day:'2027-01-11',person:'p2'},'已安排')
  add('calendar','weekly',{day:'2026-12-29',person:'p3',type:'开庭',repeat:'每周'},'已安排')
  const asOf = '2027-01-05'
  const firm = analytics(s, get(s,'p1'), 'firmAnalytics', 3, asOf)
  assert.equal(firm.start, '2026-11-01')
  assert.deepEqual(firm.totals, { received:2, closed:1, active:2 })
  assert.deepEqual(firm.months.map(m => [m.received,m.closed]), [[1,0],[1,0],[0,1]])
  assert.equal(firm.fees, 4201)
  assert.deepEqual(firm.finance.months.map(m => [m.accrued,m.collected]), [[0,0],[4201,0],[0,4201]])
  assert.equal(firm.finance.accrued,4201)
  assert.equal(firm.work,null)
  assert.equal(firm.teams.length, 2)
  const mine = analytics(s, get(s,'p3'), 'lawyerAnalytics', 3, asOf)
  assert.deepEqual(mine.totals, { received:1, closed:1, active:1 })
  assert.deepEqual(mine.scheduled.map(r => [r.id,r.date]), [['weekly','2027-01-05'],['own','2027-01-11']])
  assert.equal(mine.work.lead,1)
  assert.equal(mine.work.assist,0)
  assert.deepEqual(mine.work.aging.map(b => b.lead), [0,0,0,1])
  assert.deepEqual(mine.work.completed.map(c => [c.id,c.days]), [['current',21]])
  assert.equal(mine.work.medianDays,21)
  assert.equal(mine.finance,null)
  assert.deepEqual(mine.teams, [])
  assert.equal(mine.fees, null)
  const team = analytics(s, get(s,'p4'), 'firmAnalytics', 3, asOf)
  assert.deepEqual(team.teams.map(t => t.id), ['t2'])
  assert.equal(team.fees, null)
  assert.equal(team.finance, null)
  add('intake','assisted',{caseNo:'E',approved:'2026-10-07',lawyer:'p2',assistants:'p3'})
  add('intake','dual',{caseNo:'F',approved:'2026-12-06',lawyer:'p3',assistants:'p3'})
  const aged = analytics(s, get(s,'p3'), 'lawyerAnalytics', 12, asOf).work
  assert.equal(aged.lead,2)
  assert.equal(aged.assist,1)
  assert.deepEqual(aged.aging.map(b => [b.lead,b.assist]), [[1,0],[0,1],[0,0],[1,0]])
  assert.throws(() => query(s,'p3','reports',{page:'firmAnalytics'},[]), /无权/)
  assert.throws(() => query(s,'p1','reports',{page:'firmAnalytics',months:'100'},[]), /统计期间/)
})

test('P1 工作日志汇总使用业务日期，排除同日请假并跨越列表分页', () => {
  const s=seed(), p=get(s,'p1'), date='2050-01-01'
  const row={caseId:'',team:'t1',owner:p.id,date:'2051-01-01',kind:'office',history:[],status:'已记录'}
  for (let i=0;i<12;i++) s.rows.push({...row,id:'work-'+i,title:'日志'+i,data:{day:date,type:'工作日志',content:'核对案卷'}})
  s.rows.push({...row,id:'leave-qa',title:'当日事假',data:{day:date,type:'请假',content:'事假'}})
  const result=query(s,p.id,'office',{page:'office',from:date,to:date,intent:'export',format:'summary'},[])
  assert.equal(result.rows.length,12)
  assert.ok(result.rows.every(([day,title])=>day===date && title.startsWith('日志')))
})

test('P1 归档保证金不能用于签发首函，电子借阅不能选择纯纸质材料', () => {
  const s=seed(), p=get(s,'p1'), c=of(s,'intake').find(r=>r.data.caseNo)
  const before=caseMoney(s,c.id).held
  workflowAction(s,p,c,'收取归档保证金',{amount:'50',voucher:'TEST'})
  assert.equal(caseMoney(s,c.id).held,before)
  assert.equal(caseMoney(s,c.id,'','9999','归档保证金').available,5000)
  const paper={...c,kind:'files',id:'p1-paper',caseId:c.id,status:'已冻结',data:{carrier:'纸质'}}
  s.rows.push(paper)
  assert.throws(()=>save(s,p,'loans',{caseId:c.id,type:'电子阅卷',loanFiles:paper.id,title:'指定材料',purpose:'测试',due:'2050-01-01'}),/电子附件/)
})

test('P1 创收按分取整，个人只看本人，跨团队主任与审计员查不到明细', async () => {
  const {distributionAmounts}=await vite.ssrLoadModule('/src/domain/distributions.ts')
  const amounts=distributionAmounts(101,[{rate:'33.33',tax:'0'},{rate:'33.33',tax:'0'},{rate:'33.34',tax:'0'}])
  assert.equal(amounts.reduce((sum,x)=>sum+x.net,0),101)
  const s=seed(), p=get(s,'p1')
  const share={...p,id:'p1-share',kind:'shares',team:'t1',status:'已付款',data:{beneficiary:'ordinary'},history:[{at:day(),by:'测试',action:'付款',note:''}]}
  s.rows.push(share)
  const ordinary={...p,id:'ordinary',data:{...p.data,roles:'lawyer',teams:'t1'}}
  assert.equal(canSee(s,ordinary,share),true)
  assert.equal(canSee(s,{...ordinary,id:'teammate'},share),false)
  const outsider={...p,id:'outsider',data:{...p.data,teams:'t2',roles:'director、auditrole'}}
  s.rows.push(outsider)
  assert.equal(canSee(s,outsider,share),false)
  assert.ok(!query(s,outsider.id,'settings',{page:'audit',intent:'list',word:share.id},[]).rows.some(x=>x.data.source===share.id))
})

test('归档目录按案类匹配必交材料，自定义清单优先于全所，保留历史规则', async () => {
  const {archiveCategories,archiveRequired}=await vite.ssrLoadModule('/src/domain/model.ts')
  const s=seed()
  const civil=of(s,'intake').find(r=>r.data.type==='民事'), criminal=of(s,'intake').find(r=>r.data.type==='刑事')
  assert.ok(archiveCategories(s,civil.id).includes('诉辩文书'))
  assert.ok(archiveCategories(s,criminal.id).includes('会见笔录'))
  const rules=of(s,'rules').find(r=>r.data.type==='归档材料')
  s.rows.push({...rules,id:'civil-rule',data:{...rules.data,applies:'民事',value:'委托合同、判决书'}})
  assert.deepEqual(archiveRequired(s,civil.id),['委托合同','判决书'])
  assert.deepEqual(archiveRequired(s,criminal.id),['委托合同','办结报告'])
  const previous={...civil,status:'审批中',data:{}}
  assert.deepEqual(archiveRequired(s,civil.id,previous),['委托合同','办结报告'])
  previous.data.requiredMaterials='原版合同'
  assert.deepEqual(archiveRequired(s,civil.id,previous),['原版合同'])
})
test('Flowable 会签改派仅接受异常节点的未签席位和合格接手人', () => {
  const s=seed(), admin=get(s,'p1'), source=of(s,'intake')[0]
  const task={...source,kind:'tasks',id:'routing-test',status:'审批中',data:{engine:'flowable',source:source.id,
    node:'合伙人会签',due:'2099-01-01',assignmentMode:'all',pendingSeats:'former、p2',candidateIds:'p2',replacementUsers:'p2、p3'}}
  s.rows.push(task)
  assert.ok(projected(s,admin,'exceptions').includes(task))
  const act=(from,person)=>workflowAction(s,admin,task,'改派',{from,person,note:'原经办人调岗'})
  assert.throws(()=>act('','p3'),/原办理人/)
  assert.throws(()=>act('former','p2'),/承担/)
  assert.throws(()=>act('列席人','p3'),/原办理人/)
  assert.throws(()=>act('former','未授权人员'),/接手人员/)
  act('former','p3')
  assert.equal(task.data.engineOrigin,'former')
  assert.equal(task.data.engineTarget,'p3')
  assert.equal(task.data.engineAction,'改派')
  assert.equal(task.status,'流转中')
})
test('独立事项的发票、合同及核销计入财务汇总，与导出、团队及案类过滤一致', () => {
  const s = seed(), actor = get(s,'p1'), day = '2050-01-01'
  const base = {title:'验证',owner:actor.id,team:'t1',date:day,caseId:'',history:[]}
  s.rows.push(
    {...base,id:'free-invoice',kind:'invoices',status:'已开票',data:{actual:'900',amount:'1000',issuedDay:day}},
    {...base,id:'free-contract',kind:'contracts',status:'履行中',data:{amount:'1200'}},
    {...base,id:'free-receipt',kind:'receipts',status:'已核销',data:{amount:'500',day,allocations:JSON.stringify([{contract:'free-contract',fee:'500',deposit:'0',date:day}])}},
  )
  const read = (filters={})=>query(s,actor.id,'reports',{page:'financial',from:day,to:day,...filters},[])
  const report = read({team:'t1'})
  assert.equal(report.已开票额[0].value,90000)
  assert.equal(report.合同应收[0].value,120000)
  assert.equal(report.律师费核销[0].value,50000)
  assert.equal(read({type:'民事'}).已开票额.length,0)
  assert.equal(read({team:'t2'}).已开票额.length,0)
  const csv = read({intent:'export',group:'案类'})
  const other = csv.rows.find(r=>r[0]==='未关联案件')
  for (const [metric,amount] of [['已开票额',900],['合同应收',1200],['律师费核销',500]]) assert.equal(other[csv.headers.indexOf(metric)],amount)
})
function tx(s, fn) {
  const d = structuredClone(s)
  const out = fn(d)
  Object.assign(s, d)
  return out
}
test('合同台账分别显示本期与整案金额，按案类筛选且导出相同列', () => {
  const s=seed(), c=get(s,'case0'), actor=get(s,'p1')
  const base={caseId:c.id,team:c.team,date:day(),owner:actor.id,history:[]}
  s.rows.push({...base,kind:'contracts',id:'period01',title:'测试合同第一期',status:'履行中',data:{amount:'1200',installment:'一期'}},
    {...base,kind:'invoices',id:'i01',title:'本期发票',status:'已开票',data:{contract:'period01',actual:'95',amount:'100'}},
    {...base,kind:'invoices',id:'i02',title:'旧发票',status:'已开票',data:{amount:'20'}})
  const params={page:'contracts',word:'测试合同第一期',type:c.data.type}
  const row=query(s,'p1','finance',{...params,intent:'list'},[]).rows[0]
  assert.equal(row.data.installmentBilled,'95.00')
  assert.equal(+row.data.caseBilled,caseMoney(s,c.id).billed/100)
  assert.equal(+row.data.caseRefunded,caseMoney(s,c.id).paid/100)
  assert.ok(row.data.archiveState)
  const report=query(s,'p1','finance',{...params,intent:'export'},[])
  assert.equal(report.rows[0][report.headers.indexOf('已开票（本期）')],95)
  const period2={...s.rows.find(x=>x.id==='period01'),id:'period02',title:'测试合同第二期'}
  s.rows.push(period2)
  const both={...params,word:'测试合同第',pageSize:'1'}
  const summary=query(s,actor.id,'finance',{...both,intent:'list'},[]).summary
  assert.equal(summary.find(m=>m.label==='合同金额').value,2400)
  assert.equal(summary.find(m=>m.label==='所涉案件已开票').value,caseMoney(s,c.id).billed/100)
  assert.deepEqual(query(s,actor.id,'finance',{...both,intent:'export',format:'summary'},[]).rows,summary.map(m=>[m.label,m.value]))
})
function perform(s, person, id, name, v = {}) {
  return tx(s, (d) => workflowAction(d, get(d, person), get(d, id), name, v))
}
function write(s, person, kind, v, id) {
  return tx(s, (d) => save(d, get(d, person), kind, v, id)).id
}
const taskFor = (s, id) => of(s, 'tasks').find((t) => t.data.source === id && t.status === '审批中')
function send(s, person, id) {
  perform(s, person, id, '提交审批')
  return taskFor(s, id).id
}
function approve(s, person, task, values = {}) {
  perform(s, person, task, '通过', values)
}
test('解除合同只在财务核对与终审完成后办结，并建立归档草稿',()=>{
  const s=seed(),values={caseId:'case0',type:'解除委托',day:day(),result:'协商解除',settlement:'待核对',materials:'解除合同.pdf'}
  const id=write(s,'p2','closing',values)
  assert.equal(get(s,id).status,'草稿')
  const t=send(s,'p2',id)
  assert.equal(get(s,'case0').status,'办理中')
  assert.throws(()=>write(s,'p2','closing',values),/已有解除/)
  assert.throws(()=>approve(s,'p5',t),/实收/)
  const money={financeReceived:get(s,id).data.postedFee,refundDue:'100',refundPaid:'100'}
  assert.throws(()=>approve(s,'p5',t,{...money,refundPaid:'0'}),/实退/)
  assert.throws(()=>approve(s,'p5',t,money),/凭证/)
  approve(s,'p5',t,{...money,refundVoucher:'TEST'})
  assert.equal(get(s,'case0').status,'办理中')
  assert.equal(get(s,id).data.financeCheckedBy,'p5')
  assert.equal(get(s,id).data.refundPaid,'100.00')
  perform(s,'p1',t,'退补',{note:'重新核对'})
  assert.equal(get(s,'case0').status,'办理中')
  const resubmit=send(s,'p2',id)
  assert.ok(!get(s,id).data.financeCheckedBy)
  approve(s,'p5',resubmit,{...money,refundVoucher:'TEST'})
  approve(s,'p1',resubmit)
  assert.equal(get(s,'case0').status,'待归档')
  assert.equal(get(s,id).status,'已办结')
  assert.equal(get(s,get(s,id).data.archiveId).owner,'p2')
  assert.throws(()=>approve(s,'p1',resubmit))
  const late=write(s,'p2','letters',{title:'补函',path:'已登记案件',caseId:'case0',type:'案件公函',party:'测试',recipient:'机构',copies:'1',documentMode:'上传原件',materials:'原件.pdf'})
  assert.throws(()=>send(s,'p2',late),/办结/)
})
test('解除撤回或拒绝均不结束案件',()=>{
  for(const action of ['撤回','拒绝']){
    const s=seed(),id=write(s,'p2','closing',{caseId:'case0',type:'解除委托',day:day(),result:'协商解除',settlement:'待核对',materials:'解除合同.pdf'})
    const t=send(s,'p2',id)
    perform(s,action==='撤回'?'p2':'p5',t,action,{note:'待确认'})
    assert.equal(get(s,'case0').status,'办理中')
    assert.ok(!get(s,id).data.archiveId)
  }
})
test('八类用印重新核查利冲，仅人口查询强制关联案件',()=>{
  for(const type of ['法律意见书','介绍信','调查专用证明','律师函','人口信息查询','投标报价','其他','合同']){
    const s=seed(),v={title:type+'测试',type,seal:'律所公章',recipient:'测试机构',copies:'1',materials:'样稿.pdf',sealMode:'线下用印'}
    const id=write(s,'p2','seals',v)
    if(type==='人口信息查询'){
      assert.throws(()=>send(s,'p2',id),/案件/)
      write(s,'p2','seals',{...v,caseId:'case0'},id)
    }
    const t=send(s,'p2',id)
    assert.ok(get(s,id).data.conflictCheckedAt)
    if(issues(s,get(s,id)).length)assert.throws(()=>approve(s,'p6',t),/处置/)
    approve(s,'p6',t,{disposition:'排除同名或误判',note:'核实'})
    perform(s,'p6',id,'登记签发')
    assert.ok(get(s,id).data.issuedNo,type)
  }
})
test('52 pages, grants, membership changes, account uniqueness and original actor snapshots', () => {
  const s = seed()
  assert.equal(groups.flatMap((g) => g.pages).length, 52)
  assert.ok(groups.find(g=>g.id==='settings').pages.some(p=>p.key==='dictionaries'))
  const role = write(s, 'p1', 'roles', {
    title: '专案协办',
    menus: 'home、cases',
    actions: '编辑',
    scope: '本人',
    status: '启用',
  })
  const data = {
    title: '试用人员',
    account: 'demo.extra',
    department: 'd1',
    teams: 't1、t2',
    roles: role,
    status: '启用',
  }
  const person = write(s, 'p1', 'people', data)
  assert.equal(access(s, get(s, person)).menus.has('cases'), true)
  assert.equal(access(s, get(s, person)).menus.has('roles'), false)
  assert.throws(() => write(s, 'p1', 'people', data), /账号/)
  write(s, 'p1', 'people', { ...data, title: '经办人乙' }, person)
  write(
    s,
    'p1',
    'roles',
    { ...get(s, role).data, title: '专案协办', members: person, menus: 'home' },
    role,
  )
  assert.equal(access(s, get(s, person)).menus.has('cases'), false)
  assert.throws(() => tx(s, (d) => remove(d, get(d, 'p1'), get(d, 'reviewer'))), /引用/)
  tx(s, (d) => remove(d, get(d, 'p1'), get(d, person)))
  tx(s, (d) => remove(d, get(d, 'p1'), get(d, role)))
  assert.equal(get(s, person).status, '已删除')
})
test('旧受案分开回显合同和其他附件，移除合同后再次提交须重新上传', async () => {
  const { execute } = await vite.ssrLoadModule('/src/domain/workspace.ts')
  const s = seed(), draft = get(s, 'case11')
  delete draft.data.contractFiles
  delete draft.data.otherFiles
  draft.data.materials = '签字扫描件.pdf、笔录.jpg'
  draft.data.applicationForm = JSON.stringify({
    definition:{fields:[{key:'contractFiles',kind:'fc:upload'}]},
    answers:{contractFiles:[{lexdeskAttachment:'签字扫描件.pdf'}]},
  })
  const original = editBase(draft)
  assert.equal(original.contractFiles,'签字扫描件.pdf')
  assert.equal(original.otherFiles,'笔录.jpg')
  assert.equal(get(view(s,draft.owner,[]),draft.id).data.contractFiles,original.contractFiles)
  execute(s,draft.owner,'cases',{type:'save',kind:'intake',id:draft.id,original,
    values:{contractFiles:'',otherFiles:'笔录.jpg、合同说明.txt'}})
  assert.equal(draft.data.materials,'笔录.jpg、合同说明.txt')
  assert.equal(editBase(draft).contractFiles,'')
  assert.throws(()=>execute(s,draft.owner,'cases',{type:'action',id:draft.id,action:'提交审批'}),/请上传合同附件/)
})
test('受案按全所、年度、案类编号，改类重新取号，列表可查询并导出', () => {
  const s = seed()
  s.rows = s.rows.filter(r => r.kind !== 'intake')
  delete s.intakeSerials
  const year = day().slice(0,4)
  const draft = (user, type, team, id) => write(s,user,'intake',{title:'测试受案',type,team},id)
  const a = draft('p1','民事','t1'), b = draft('p4','民事','t2')
  const c = draft('p2','刑事',''), d = draft('p2','行政','')
  const number = id => get(s,id).data.intakeNo
  assert.deepEqual([a,b,c,d].map(number), ['民代字第001','民代字第002','刑代字第001','行代字第001']
    .map(n => '（'+year+'）律'+n+'号'))
  assert.ok(!get(s,a).data.caseNo)
  draft('p1','民事','',a)
  assert.equal(number(a),'（'+year+'）律民代字第001号')
  draft('p1','刑事','',a)
  assert.equal(number(a),'（'+year+'）律刑代字第002号')
  draft('p1','民事','',a)
  assert.equal(number(a),'（'+year+'）律民代字第003号')
  const criteria = {page:'intake',word:number(a)}
  assert.deepEqual(query(s,'p1','cases',{...criteria,intent:'list'},[]).rows.map(r=>r.id),[a])
  const result = query(s,'p1','cases',{...criteria,intent:'export'},[])
  assert.equal(result.rows[0][result.headers.indexOf('受案编号')],number(a))
  s.firmProfile={numberPrefix:'甲律'}
  draft('p1','民事','',a)
  assert.equal(number(a),'（'+year+'）律民代字第003号')
  assert.equal(number(draft('p1','民事','')),'（'+year+'）甲律民代字第004号')
  s.firmProfile.numberPrefix='乙律'
  assert.equal(number(draft('p1','民事','')),'（'+year+'）乙律民代字第005号')
})
test('intake, self-recusal, supplement, approval version snapshot and one case number', () => {
  const s = seed(),
    v = {
      ...get(s, 'case0').data,
      title: '独立演示合同争议',
      lawyer: 'p2',
      team: 't1',
      client: '甲方演示',
      opponent: '乙方演示',
      contractFiles: '', otherFiles: '笔录.pdf、风险告知书.pdf、合同附件.pdf',
    }
  delete v.caseNo
  delete v.approved
  const id = write(s, 'p2', 'intake', v)
  const number = get(s,id).data.intakeNo
  assert.match(number, /^（\d{4}）律民代字第\d{3}号$/)
  assert.notEqual(number, get(s,'case0').data.intakeNo)
  assert.throws(() => send(s, 'p2', id), /合同附件/)
  v.contractFiles = '签字扫描件.pdf'
  v.team = ''
  write(s, 'p2', 'intake', v, id)
  let t = send(s, 'p2', id)
  assert.equal(get(s, id).team, '')
  assert.equal(get(s, t).team, '')
  assert.ok(!candidates(s, get(s, t)).some((p) => p.id === 'p2'))
  assert.throws(() => approve(s, 'p2', t), /回避/)
  perform(s, 'p1', t, '退补', { note: '请补收费依据' })
  assert.equal(get(s, id).status, '待补正')
  write(s, 'p2', 'intake', { ...v, feeBasis: '试点收费指引补充说明' }, id)
  assert.equal(send(s, 'p2', id), t)
  approve(s, 'p1', t)
  assert.equal(get(s, t).data.node, '收费依据复核')
  approve(s, 'p1', t)
  assert.equal(get(s,id).data.intakeNo,number)
  assert.equal(get(s,id).data.caseNo,number)
  assert.throws(() => approve(s, 'p1', t), /办理/)
  assert.equal(get(s, t).history.filter((h) => h.snapshot).length, 2)
})
test('conflict search catches adviser subsidiaries and ambiguous names, confidential case is scoped', () => {
  const s = seed(),
    probe = { ...get(s, 'case0'), data: { client: '新主体', opponent: '远舟供应链有限公司' } }
  assert.ok(issues(s, probe).some((x) => x.includes('子公司')))
  probe.data.opponent = '顾子衡'
  assert.ok(issues(s, probe).some((x) => x.includes('同名')))
  assert.equal(canSee(s, get(s, 'p3'), get(s, 'case9')), false)
  assert.equal(
    projected(s, get(s, 'p3'), 'cases').some((r) => r.id === 'case9'),
    false,
  )
})
test('conflict review preserves executed and skipped steps, evidence and disclosure at read time', () => {
  const s = seed()
  const secret = get(s,'case9')
  Object.assign(secret.data,{caseNo:'验证案号',client:'保密比对主体'})
  const owner = get(s,'p3')
  const check = recordConflictCheck(s,owner,{client:'新检索主体',opponent:'保密比对主体、远舟供应链有限公司、顾子衡'})
  const forUser = id => get(view(s,id,[]),check.id)
  const trace = readReview(check.data.reviewTrace)
  assert.deepEqual(trace.steps.map(step=>step.rule),['affiliation','caseRoles','adviser','duplicate'])
  assert.deepEqual(trace.steps.map(step=>step.status),['未命中','需复核','需复核','需复核'])
  assert.ok(trace.steps[1].findings.some(f=>f.records.includes(secret.id) && f.note.includes('委托方')))
  assert.ok(trace.steps[2].findings.some(f=>f.note.includes('登记子公司')))
  assert.ok(readReview(forUser('p3').data.reviewTrace).steps.every(step=>!step.findings.length && step.count===undefined))
  assert.equal(forUser('p3').data.evidence,'')
  const restricted = forUser('p1')
  assert.ok(restricted.data.evidence.includes('受限记录'))
  assert.ok(!restricted.data.reviewTrace.includes(secret.id))
  assert.ok(readReview(restricted.data.reviewTrace).steps.every(step=>Number.isInteger(step.count)))
  secret.data.assistants = 'p1'
  secret.data.client = '变更后的名称'
  assert.ok(forUser('p1').data.evidence.includes(secret.id))
  const skipped = recordConflictCheck(s,owner,{client:'无关联档案的新主体',source:secret.id})
  const steps = readReview(skipped.data.reviewTrace).steps
  assert.deepEqual(steps.map(step=>step.status),['未执行','未命中','未执行','未命中'])
  assert.equal(steps[1].count,of(s,'intake').filter(r=>r.data.caseNo && r.id!==secret.id).length)
  assert.equal(readReview(get(s,'check1').data.reviewTrace),undefined)
})
test('contract and receipts, split allocations, advance invoice, first and subsequent letter', () => {
  const s = seed(),
    id = 'case0'
  const m = caseMoney(s, id)
  assert.deepEqual(
    [m.due, m.fee, m.billed, m.remaining, m.held],
    [3000000, 1150000, 1500000, 1850000, 50000],
  )
  const rc = write(s, 'p5', 'receipts', {
    title: '回款',
    caseId: id,
    amount: '1000',
    payer: '模拟付款人',
    voucher: 'R-QA',
    day: day(),
  })
  perform(s, 'p5', rc, '核销分摊', { contract: 'ct0', fee: '900', deposit: '100' })
  assert.throws(
    () => perform(s, 'p5', rc, '核销分摊', { contract: 'ct0', fee: '1', deposit: '0' }),
    /余额/,
  )
  const inv = write(s, 'p2', 'invoices', {
    title: '分期开票',
    caseId: id,
    buyer: '第三方',
    amount: '2000',
    installment: '第二期',
    reason: '按约定先开票',
    taxId: 'DEMO',
  })
  approve(s, 'p5', send(s, 'p2', inv))
  perform(s, 'p5', inv, '登记开票', { voucher: 'F-QA' })
  assert.equal(caseMoney(s, id).billed, 1700000)
  const lt = write(s, 'p2', 'letters', {
    title: '再次代理函',
    path: '已登记案件',
    caseId: id,
    type: '代理公函',
    party: '第二当事人',
    recipient: '人民法院',
    representedParty:'被告', plaintiff:'第一当事人', defendingParty:'第二当事人', letterLawyer:'甲律师',lawyerPhone:'13800000001',
    copies: '1',
  })
  approve(s, 'p6', send(s, 'p2', lt))
  perform(s, 'p6', lt, '登记签发')
  assert.ok(get(s, lt).data.issuedNo)
  assert.equal(caseMoney(s, id).held, 60000)
  const first = write(s, 'p2', 'letters', {
    title: '普通首函',
    path: '已登记案件',
    caseId: 'case4',
    type: '代理公函',
    party: '委托人',
    recipient: '法院',
    representedParty:'原告', plaintiff:'委托人', defendingParty:'对方', letterLawyer:'甲律师',lawyerPhone:'13800000001',
    copies: '1',
  })
  const reviewFirst=send(s,'p2',first)
  assert.equal(get(s,first).data.letterStage,'首函')
  assert.equal(get(s,reviewFirst).data.currentRole,'finance')
  assert.throws(()=>approve(s,'p6',reviewFirst))
  assert.throws(()=>approve(s,'p5',reviewFirst),/首函押金/)
  assert.ok(!get(s,first).data.letterNo)
  perform(s,'p5','case4','登记收押',{amount:'500',voucher:'TEST-01'})
  approve(s,'p5',reviewFirst)
  assert.equal(get(s,reviewFirst).data.currentRole,'admin')
  assert.equal(get(s,first).data.depositCheckedBy,'p5')
  approve(s,'p6',reviewFirst)
  perform(s,'p6',first,'登记签发')
  const again=write(s,'p2','letters',{title:'同案再开函',path:'已登记案件',caseId:'case4',type:'案件公函',
    party:'委托人',recipient:'法院',copies:'1',documentMode:'上传原件',materials:'原件.pdf'})
  const next=send(s,'p2',again)
  assert.equal(get(s,again).data.letterStage,'续函')
  assert.equal(get(s,next).data.currentRole,'admin')
  approve(s,'p6',next)
  perform(s,'p6',again,'登记签发')
  assert.equal(caseMoney(s,'case4').held,50000)
})
test('公函正文只添加一次律师称谓，并按去除称谓后的姓名检查重复', async () => {
  const {confirmLetter,civilLetter,criminalLetter,aidLetter}=await vite.ssrLoadModule('/src/domain/officeLetter.ts')
  const base={type:'案件公函',documentMode:'模板生成',recipient:'测试法院',letterLawyer:'陈明律师',lawyerPhone:'13800000001',
    party:'甲某',representedParty:'原告',plaintiff:'甲某',defendingParty:'乙某',cause:'买卖合同纠纷',letterFormat:civilLetter}
  const civil={...base}
  confirmLetter(civil,'民事')
  assert.match(civil.letterBody,/委托本所陈明律师担任其诉讼代理人。$/)
  assert.equal(civil.letterLawyer,base.letterLawyer)
  const criminal={...base,letterFormat:criminalLetter,cause:'盗窃',principal:'甲某',suspect:'甲某',
    secondLawyer:'林青 律师',secondPhone:'13800000002'}
  confirmLetter(criminal,'刑事')
  assert.match(criminal.letterBody,/委托本所陈明、林青律师作为其辩护人。$/)
  const aid={...base,letterFormat:aidLetter,cause:'盗窃',suspect:'甲某'}
  confirmLetter(aid,'刑事')
  assert.match(aid.letterBody,/指派本所陈明律师担任其辩护人。$/)
  assert.throws(()=>confirmLetter({...criminal,secondLawyer:'陈明'},'刑事'),/两位律师不能重复/)
  assert.throws(()=>confirmLetter({...base,letterLawyer:'律师'},'民事'),/承办律师/)
})
test('开函按案件选模板，退回无函号，终审后生成并保留同一刑字号', async () => {
  const {letterChange,formatsForLetter}=await vite.ssrLoadModule('/src/domain/officeLetter.ts')
  const s=seed()
  const base={title:'刑事公函',type:'案件公函',path:'历史案件',oldNo:'历史001',proof:'卷宗',copies:'1',
    party:'甲某',suspect:'甲某',principal:'甲某',cause:'涉嫌盗窃罪',recipient:'某市公安局',letterLawyer:'乙律师',lawyerPhone:'13800000001',
    documentMode:'模板生成',letterFormat:'刑事一般格式'}
  assert.deepEqual(formatsForLetter(base.type,'刑事'),['刑事一般格式','法律帮助固定格式'])
  assert.deepEqual(formatsForLetter(base.type,'民事'),['民事一般格式'])
  assert.deepEqual(formatsForLetter('会见函','刑事'),[])
  const civil=get(s,'case0')
  const sides=letterChange(s,{...base,caseId:civil.id,representedParty:'被告'},'representedParty')
  assert.equal(sides.defendingParty,civil.data.client)
  assert.equal(sides.plaintiff,civil.data.opponent)
  const bad=write(s,'p1','letters',{...base,secondLawyer:'丙律师'})
  assert.throws(()=>send(s,'p1',bad),/第二位律师/)
  const rejected=write(s,'p1','letters',base)
  perform(s,'p6',send(s,'p1',rejected),'退补',{note:'补充材料'})
  assert.ok(!get(s,rejected).data.letterNo)
  const first=write(s,'p1','letters',base)
  const task=send(s,'p1',first)
  assert.ok(!get(s,first).data.letterNo)
  approve(s,'p6',task)
  const data=get(s,first).data
  assert.match(data.letterBody,/贵局受理的犯罪嫌疑人甲某涉嫌盗窃罪一案，现其本人委托/)
  assert.match(data.letterNo,/^律刑字（\d{4}）第001号$/)
  assert.ok(!data.issuedNo)
  const aidDraft={...base,letterFormat:'法律帮助固定格式',recipient:'',secondLawyer:'隐藏律师',secondPhone:'123'}
  const missing=write(s,'p1','letters',aidDraft)
  assert.ok(!get(s,missing).data.recipient)
  assert.throws(()=>send(s,'p1',missing),/收件单位/)
  s.firmProfile={aidCourt:'测试区人民法院'}
  const aid=write(s,'p1','letters',aidDraft)
  assert.equal(get(s,aid).data.recipient,'测试区人民法院')
  approve(s,'p6',send(s,'p1',aid))
  const approved=get(s,aid).data
  assert.match(approved.letterNo,/^律刑字（\d{4}）第002号$/)
  assert.match(approved.letterBody,/被告人甲某.*法律帮助.*乙律师/)
  assert.ok(!approved.secondPhone && !approved.secondLawyer)
  perform(s,'p6',first,'登记签发')
  assert.equal(get(s,first).data.issuedNo,data.letterNo)
  const manual=write(s,'p1','letters',{...aidDraft,recipient:'另一区人民法院'})
  assert.equal(get(s,manual).data.recipient,'另一区人民法院')
})
test('风险代理关键词、案件类型和笔录日期容差在受案提交时生效', () => {
  const s = seed()
  const v = {...get(s,'case0').data, title:'新事项', lawyer:'p2', team:'t1', client:'甲', opponent:'乙',
    type:'民事', feeType:'风险代理', ratio:'5', subject:'离婚财产争议', signed:day(), interview:day(),
    contractFiles:'委托合同.pdf',otherFiles:'笔录.pdf、风险告知.pdf'}
  const id = write(s,'p2','intake',v)
  assert.throws(()=>send(s,'p2',id), /离婚.*禁止风险代理/)
  write(s,'p2','intake',{...v,type:'刑事',subject:'刑事辩护',defendant:'被告',relationship:'母亲'},id)
  assert.throws(()=>send(s,'p2',id), /刑事.*禁止风险代理/)
  write(s,'p2','intake',{...v,subject:'货款纠纷',signed:'2026-10-10',interview:'2026-10-13'},id)
  assert.throws(()=>send(s,'p2',id), /相差不能超过 2 天/)
  write(s,'p2','intake',{...v,subject:'货款纠纷',signed:'2026-10-10',interview:'2026-10-08'},id)
  assert.ok(send(s,'p2',id))
})
test('同集团客户和既有刑事案件被告人参与利冲检索', () => {
  const s = seed()
  for (const title of ['甲子公司','乙子公司']) write(s,'p1','clients',{title,type:'单位',team:'t1',groupName:'测试集团'})
  const probe = {...get(s,'case0'),id:'probe',data:{client:'乙子公司',opponent:'甲子公司'}}
  assert.ok(issues(s,probe).some(x=>x.includes('集团')))
  const criminal = get(s,'case7')
  criminal.data.defendant = '被告测试'
  probe.data = {client:'无关委托人',opponent:'被告测试'}
  assert.ok(issues(s,probe).some(x=>x.includes(criminal.id)))
})
test('普通函件与线下用印按本次提交锁定律所全称和正文，后续签发不换抬头', () => {
  const s=seed()
  s.firmProfile={name:'甲律所'}
  const visit={title:'会见函',type:'会见函',path:'刑事临时事项',oldNo:'临时-案件1',proof:'准予会见',
    party:'甲某',recipient:'示例看守所',copies:'1',documentMode:'模板生成',sealMode:'线下用印'}
  const id=write(s,'p2','letters',visit)
  const seal=write(s,'p2','seals',{title:'出具介绍信',type:'介绍信',seal:'律所公章',
    recipient:'测试机构',copies:'1',materials:'样稿.pdf',sealMode:'线下用印'})
  const letterTask=send(s,'p2',id), sealTask=send(s,'p2',seal)
  const frozen=JSON.parse(get(s,letterTask).data.snapshot)
  assert.equal(frozen.letterFirmName,'甲律所')
  assert.equal(frozen.template,get(s,'letter-visit').data.value)
  const originalSeal=get(s,'letter-intro').data.value
  s.firmProfile.name='乙律所'
  get(s,'letter-visit').data.value='新版会见函'
  get(s,'letter-intro').data.value='新版介绍信'
  approve(s,'p6',letterTask)
  approve(s,'p6',sealTask,{disposition:'排除同名或误判',note:'核实'})
  for (const [key,body] of [[id,frozen.template],[seal,originalSeal]]) {
    perform(s,'p6',key,'登记签发')
    const data=get(s,key).data
    assert.ok(data.issuedNo)
    assert.ok(!data.letterNo)
    assert.equal(data.letterFirmName,'甲律所')
    assert.equal(data.template,body)
  }
})
test('在线普通函件从上传切换为模板时清除旧附件，补正重提采用最新所名和正文', async () => {
  const {execute}=await vite.ssrLoadModule('/src/domain/workspace.ts')
  const s=seed()
  s.firmProfile={name:'初始律师事务所'}
  s.flowRoutes=[{business:'开函',team:''}]
  const draft={title:'普通函件重提',type:'会见函',path:'历史案件',oldNo:'档案-会见1',proof:'卷宗',due:day(5),
    recipient:'示例看守所',party:'某某',copies:'1',documentMode:'上传原件',sealMode:'图片盖章',materials:'旧文件.docx~old'}
  const live=(values,id,send=false)=>execute(s,'p1','letters',{type:'save',kind:'letters',id,send,...editFields(s,'letters',id,values)})
  assert.throws(()=>live({...draft,letterFirmName:'伪造抬头'}),/未知或无效字段/)
  assert.throws(()=>live({...draft,template:'伪造正文'}),/未知或无效字段/)
  live(draft)
  const row=of(s,'letters').find(r=>r.title===draft.title)
  assert.equal(row.data.materials,draft.materials)
  live({documentMode:'模板生成'},row.id)
  assert.ok(!row.data.materials)
  row.data.materials=draft.materials // draft saved by a previous version
  live({},row.id,true)
  const submitted=of(s,'tasks').find(t=>t.data.source===row.id)
  const snapshot=JSON.parse(submitted.data.snapshot)
  assert.equal(snapshot.letterFirmName,s.firmProfile.name)
  assert.equal(snapshot.template,get(s,'letter-visit').data.value)
  assert.ok(!snapshot.materials)
  assert.ok(!snapshot.letterNo)
  row.status=submitted.status='待补正'
  s.firmProfile.name='更名律师事务所'
  get(s,'letter-visit').data.value='新规则'
  live({},row.id,true)
  assert.equal(row.data.letterFirmName,s.firmProfile.name)
  assert.equal(row.data.template,'新规则')
})
test('默认占位所名不能用于模板开函，补全后可继续；上传原件仍可送审',()=>{
  const s=seed()
  s.firmProfile={name:'律所'}
  const v={title:'会见函',path:'历史案件',oldNo:'临-011',proof:'已有卷宗',type:'会见函',party:'甲某',recipient:'看守所',copies:'1',documentMode:'模板生成'}
  const first=write(s,'p1','letters',v)
  assert.throws(()=>send(s,'p1',first),/律所全称/)
  assert.equal(get(s,first).status,'草稿')
  const uploaded=write(s,'p1','letters',{...v,documentMode:'上传原件',materials:'会见函原件.pdf'})
  assert.ok(send(s,'p1',uploaded))
  s.firmProfile.name='示例律师事务所'
  assert.ok(send(s,'p1',first))
})
test('旧版开函未传文书来源时保留上传的原件，无原件时按模板生成并校验抬头',()=>{
  const s=seed()
  s.firmProfile={name:'律所'}
  const v={title:'通知事项',path:'已登记案件',caseId:'case0',type:'律师函',party:'某某',recipient:'收件单位',copies:'1'}
  const uploaded=write(s,'p1','letters',{...v,materials:'委托原件.pdf'})
  assert.equal(get(s,uploaded).data.documentMode,'上传原件')
  assert.equal(get(s,uploaded).data.materials,'委托原件.pdf')
  const generated=write(s,'p1','letters',v)
  assert.equal(get(s,generated).data.documentMode,'模板生成')
  assert.throws(()=>send(s,'p1',generated),/律所全称/)
  s.firmProfile.name='示例律师事务所'
  s.rows=s.rows.filter(r=>r.kind!=='rules'||r.data.type!=='文书模板')
  assert.ok(send(s,'p1',generated))
  assert.match(get(s,generated).data.template,/致函/)
})
test('可视化编号校验和预览，发布后取号，历史及其他号段不得重复',async()=>{
  const {defaultNumberConfig,numberRuleError,formatNumber}=await vite.ssrLoadModule('/src/domain/numbering.ts')
  const cfg={...defaultNumberConfig('案号','民事受案'),code:'民诉',yearFormat:'YY',width:5,start:37,
    pattern:'{律所前缀}{业务代字}〔{年份}〕第{流水号}号'}
  assert.equal(numberRuleError('甲律',cfg),'')
  assert.equal(formatNumber('甲律',cfg,'2027'),'甲律民诉〔27〕第00037号')
  assert.equal(formatNumber('甲律',cfg,'2027',100003),'甲律民诉〔27〕第100003号')
  for(const bad of [{pattern:'{律所前缀}{流水号}'},{pattern:cfg.pattern+'{流水号}'},{pattern:cfg.pattern+'{未知}'},
    {width:0},{width:11},{start:0},{start:1.5},{reset:'monthly'},{yearFormat:'XXX'},{code:'!'}])
    assert.ok(numberRuleError('甲律',{...cfg,...bad}),JSON.stringify(bad))
  const s=seed(),year=day().slice(0,4)
  const ruleData={title:'民事编号',type:'案号',applies:'民事受案',effective:day(),value:'甲律'}
  const make=type=>write(s,'p1','intake',{title:'取号',type,team:'t1'})
  const no=id=>get(s,id).data.intakeNo
  for(const parameters of ['{','{}',JSON.stringify({...cfg,start:-1})])
    assert.throws(()=>write(s,'p1','rules',{...ruleData,parameters}),/编号|流水号/)
  const ruleId=write(s,'p1','rules',{...ruleData,parameters:JSON.stringify(cfg)})
  const before=make('民事')
  assert.match(no(before),/律民代字第/)
  perform(s,'p1',ruleId,'发布版本')
  const first=make('民事')
  assert.equal(no(first),formatNumber('甲律',cfg,year))
  get(s,'case0').data.archiveNo=formatNumber('甲律',cfg,year,38)
  assert.equal(no(make('民事')),formatNumber('甲律',cfg,year,39))
  assert.match(no(make('行政')),/律行代字第/)
  const future=write(s,'p1','rules',{...ruleData,value:'将来',effective:'2099-01-01',parameters:JSON.stringify(cfg)})
  perform(s,'p1',future,'发布版本')
  assert.equal(no(make('民事')),formatNumber('甲律',cfg,year,40))
  assert.equal(no(first),formatNumber('甲律',cfg,year))
})
test('首函押金仅允许非负金额，收费标准保留独立文本',()=>{
  const s=seed()
  const create=(type,value)=>write(s,'p1','rules',{title:type,type,value,applies:'全所',effective:day()})
  for(const bad of ['-2','1.005','1e3','100元'])assert.throws(()=>create('首函押金',bad),/押金/)
  assert.equal(get(s,create('首函押金','0')).data.value,'0')
  assert.equal(get(s,create('收费标准','分阶段按合同约定收取')).data.value,'分阶段按合同约定收取')
})
test('启用引导只统计已生效规则，零押金有效，编号示例对应实际格式',async()=>{
  const {setupProgress}=await vite.ssrLoadModule('/src/domain/firmSetup.ts')
  const {ruleExample}=await vite.ssrLoadModule('/src/domain/firmIdentity.ts')
  assert.equal(ruleExample('案号','甲律','2027'),'（2027）甲律字第0001号')
  for(const key of ['函号','档号']) assert.equal(ruleExample(key,'甲','2027'),'甲-2027-0001')
  const s=seed()
  s.firmProfile={name:'示例律师事务所',revision:1}
  s.flowRoutes=['受案','开函','用章'].map(business=>({business,team:''}))
  const deposit=of(s,'rules').find(r=>r.data.type==='首函押金')
  deposit.data.value='0'
  assert.equal(setupProgress(s).done,5)
  s.flowRoutes[1].team='t1'
  assert.deepEqual(setupProgress(s).teamOnly,['开函'])
  assert.equal(setupProgress(s).done,4)
  s.flowRoutes[1].team=''
  const inactive=structuredClone(s)
  for(const r of of(inactive,'roles')) r.status='停用'
  assert.equal(setupProgress(inactive).members,0)
  deposit.status='草稿'
  assert.equal(setupProgress(s).done,4)
  deposit.status='已生效'
  deposit.data.effective='2099-01-01'
  assert.equal(setupProgress(s).done,4)
  s.firmProfile.name='律所'
  s.flowRoutes.pop()
  assert.equal(setupProgress(s).done,2)
})
test('介绍信及调查证明按用途独立编号并固定提交时模板', () => {
  const s=seed()
  const issue = type => {
    const id=write(s,'p2','letters',{title:type,path:'已登记案件',caseId:'case4',type,party:'委托人',recipient:'收件单位',copies:'1'})
    approve(s,'p6',send(s,'p2',id))
    perform(s,'p6',id,'登记签发')
    return get(s,id).data
  }
  const intro=issue('介绍信'), proof=issue('调查专用证明'), next=issue('介绍信')
  assert.equal(intro.issueSequence,'1')
  assert.equal(proof.issueSequence,'1')
  assert.equal(next.issueSequence,'2')
  assert.notEqual(intro.issuedNo,proof.issuedNo)
  assert.ok(intro.template && proof.template && intro.template!==proof.template)
})
test('temporary first criminal visit, no second visit until criminal case is approved', () => {
  const s = seed(),
    v = {
      title: '会见函',
      path: '刑事临时事项',
      oldNo: '临-01',
      proof: '首函特批',
      type: '刑事会见函',
      party: '演示当事人',
      recipient: '看守所',
      copies: '1',
    }
  const first = write(s, 'p1', 'letters', v)
  approve(s, 'p6', send(s, 'p1', first))
  perform(s, 'p6', first, '登记签发')
  const next = write(s, 'p1', 'letters', v)
  assert.throws(() => send(s, 'p1', next), /再次会见/)
  write(s, 'p1', 'letters', { ...v, path: '已登记案件', caseId: 'case7' }, next)
  // A free-text temporary number cannot make another matter exempt. Link the approved exception first.
  perform(s,'p1',first,'关联正式案件',{caseId:'case7'})
  approve(s, 'p6', send(s, 'p1', next))
  assert.equal(get(s,next).data.letterStage,'续函')
  perform(s, 'p6', next, '登记签发')
  assert.ok(get(s, next).data.issuedNo)
})
test('事项开票、财务认领和二维码回传按实际关联对象处理', () => {
  const s=seed()
  const fields={title:'顾问服务开票',buyer:'远舟物流',amount:'100',taxId:'T',installment:'本期'}
  assert.throws(()=>write(s,'p4','invoices',fields),/关联/)
  const invoice=write(s,'p4','invoices',{...fields,otherMatter:'adv1'})
  assert.equal(get(s,invoice).team,'t2')
  assert.throws(()=>perform(s,'p2','rc2','提出认领'))
  const receipt=write(s,'p5','receipts',{title:'代付',payer:'第三方付款人',amount:'100',voucher:'R',day:day(),otherMatter:'adv1'})
  perform(s,'p5',receipt,'核销分摊',{contract:'adv1',fee:'100',deposit:'0'})
  const posted=JSON.parse(get(s,receipt).data.allocations)[0]
  assert.equal(get(s,posted.contract).data.adviserId,'adv1')
  assert.equal(get(s,receipt).data.payer,'第三方付款人')
  assert.throws(()=>perform(s,'p5','iv1','补传发票二维码',{invoiceQr:'票据.txt~test'}),/图片/)
  perform(s,'p5','iv1','补传发票二维码',{invoiceQr:'发票.jpg~test'})
  assert.equal(get(s,'iv1').data.invoiceQr,'发票.jpg~test')
})

test('系统管理员可导出全所押金汇总，行数据只包含登记表信息', () => {
  const s=seed()
  const data=query(s,'p8','finance',{page:'deposits',intent:'export'})
  assert.ok(data.headers.includes('承办律师') && data.headers.includes('退还情况'))
  assert.equal(data.rows.length,of(s,'intake').filter(c=>c.data.caseNo).length)
  const rows=query(s,'p8','finance',{page:'deposits',intent:'list',pageSize:'100'}).rows
  assert.ok(rows.every(r=>r.kind==='depositSummary' && !r.data.materials && !r.data.client))
})

test('计算标准参数可版本化，调整后的费率实际影响结果', async () => {
  const {calculationParameters}=await vite.ssrLoadModule('/src/domain/calculationRule.ts')
  const {configuredCalculators}=await vite.ssrLoadModule('/src/tools/calculators.ts')
  assert.throws(()=>calculationParameters('诉讼费','1000 1'))
  const cfg=configuredCalculators('诉讼费',calculationParameters('诉讼费','100000 2\n* 1'))
  assert.equal(cfg.court.run({mode:0,amount:20000,half:0})[0].amount,250)
})

test('归档经行政交接、档案核验及财务实际退款后完结，不能重复退押', () => {
  const s = seed(),
    id = 'case0',
    closed = write(s, 'p2', 'closing', {
      caseId: id,
      type: '正常结案',
      day: day(),
      result: '办结',
      settlement: '分期收款',
    })
  assert.ok(closed)
  const ar = write(s, 'p2', 'archives', {
    title: '归档验收演示',
    caseId: id,
    location: 'A柜2盒',
    handover: 'p2',
    checklist: '委托合同、办结报告',
  })
  const t = send(s, 'p2', ar)
  perform(s, 'p6', t, '退补', { note: '请交接纸质材料' })
  send(s, 'p2', ar)
  approve(s, 'p6', t, { paperReceived: '已接收' })
  assert.equal(get(s,ar).status,'待档案核验')
  assert.throws(()=>perform(s,'p7',ar,'确认档案与领导签字',{signer:'签字人',check:'委托合同'}),/逐项/)
  perform(s,'p7',ar,'确认档案与领导签字',{signer:'签字人',check:'委托合同、办结报告'})
  assert.equal(get(s,id).status,'待归档')
  assert.equal(get(s,ar).status,'待财务完结')
  assert.ok(get(s,ar).data.frozen.includes('办结报告'))
  assert.throws(()=>perform(s,'p5',ar,'财务完结归档',{}),/退款凭证/)
  assert.throws(()=>perform(s,'p2',ar,'财务完结归档',{voucher:'X'}))
  perform(s,'p5',ar,'财务完结归档',{voucher:'P-QA'})
  assert.equal(get(s,id).status,'已归档')
  assert.equal(caseMoney(s,id).balance,0)
  assert.equal(of(s,'deposits').filter(r=>r.data.archiveId===ar).length,1)
  assert.throws(()=>perform(s,'p5',ar,'财务完结归档',{voucher:'P-QA'}))
  assert.throws(()=>write(s,'p2','deposits',{caseId:id,amount:'500'}),/归档流程/)
})
test('read receipts do not complete tasks, repeat calendar conflicts and historical import posts once', () => {
  const s = seed()
  perform(s, 'p1', 'task1', '确认阅读')
  assert.ok(projected(s, get(s, 'p1'), 'pending').some((x) => x.id === 'task1'))
  const v = {
    title: '周值班',
    day: day(7),
    time: '09:00',
    endTime: '10:00',
    person: 'p3',
    repeat: '每周',
    type: '顾问值班',
  }
  write(s, 'p3', 'calendar', v)
  assert.throws(() => write(s, 'p3', 'calendar', { ...v, day: day(14) }), /重叠/)
  const id = write(s, 'p8', 'imports', {
    title: '历史代理函',
    type: '公函',
    oldNo: 'OLD-001',
    mapping: '函号映射',
  })
  perform(s, 'p8', id, '确认补录')
  assert.equal(get(s, get(s, id).data.posted).data.issuedNo, 'OLD-001')
  assert.throws(() => perform(s, 'p8', id, '确认补录'), /核对/)
})

test('a scoped template adds a conditional review node and preserves running versions', () => {
  const s = seed()
  const flow = write(s, 'p8', 'flows', {
    ...get(s, 'flow3').data,
    title: '团队开票加审',
    teams: 't1',
    extraStages: JSON.stringify([{ name: '主任复核', role: 'director', threshold: '1000' }]),
  })
  perform(s, 'p8', flow, '发布版本')
  const invoice = write(s, 'p2', 'invoices', {
    title: '超额复核',
    caseId: 'case0',
    buyer: '青禾科技有限公司',
    amount: '2000',
    reason: '分期提前开票',
    taxId: 'DEMO',
    installment: '1',
  })
  const task = send(s, 'p2', invoice)
  write(s, 'p8', 'flows', { ...get(s, flow).data, title: '拟取消加审', extraStages: '[]' }, flow)
  approve(s, 'p5', task)
  assert.equal(get(s, task).data.node, '主任复核')
  assert.equal(get(s, invoice).status, '审批中')
  approve(s, 'p1', task)
  assert.equal(get(s, invoice).status, '待开票')
})
test('cash deposit, waived deposit and actual invoice value reconcile separately', () => {
  const s = seed()
  perform(s, 'p5', 'case4', '登记收押', { amount: '500', voucher: 'CR-QA' })
  assert.equal(caseMoney(s, 'case4').available, 50000)
  perform(s, 'p5', 'case6', '登记减免', { amount: '500', voucher: '免押批件' })
  assert.equal(caseMoney(s, 'case6').available, 0)
  const invoice = write(s, 'p2', 'invoices', {
    title: '提前开票',
    caseId: 'case4',
    buyer: '启辰设备有限公司',
    amount: '1000',
    reason: '按约定提前开票',
    taxId: 'DEMO',
    installment: '1',
  })
  approve(s, 'p5', send(s, 'p2', invoice))
  assert.throws(() => perform(s, 'p5', invoice, '登记开票', { voucher: 'F2', actual: '980' }), /差异/)
  perform(s, 'p5', invoice, '登记开票', { voucher: 'F2', actual: '980', note: '本次实际核准980元' })
  assert.equal(caseMoney(s, 'case4').billed, 98000)
})
