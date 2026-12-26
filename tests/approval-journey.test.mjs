import assert from 'node:assert/strict'
import {after,test} from 'node:test'
import {fileURLToPath} from 'node:url'
import {createServer} from '../apps/web/node_modules/vite/dist/node/index.js'

const vite=await createServer({root:fileURLToPath(new URL('../apps/web/',import.meta.url)),
  configFile:false,server:{middlewareMode:true,watch:null,hmr:false},logLevel:'error'})
after(()=>vite.close())
const {approvalJourney,approvalRecord,approvalInstance,approvalCaption,recordJourney,detailRecords,flowSummary,journeyDisplay,journeyActor}=await vite.ssrLoadModule('/src/domain/approvalJourney.ts')
const {processNames}=await vite.ssrLoadModule('/src/domain/catalog.ts')
const p={id:'me',kind:'people',title:'本人',status:'启用',data:{}}
const row=(kind,data={},overrides={})=>({kind,id:'r',data,status:'审批中',title:'测试',owner:p.id,history:[],...overrides})
const s={rows:[p]}
const step=(id,name,extra={})=>({id,name,people:[{name:'发起时人选'}],mode:'any',alternate:false,...extra})
const action=(action,node,actor,note='')=>({action,node,actor,note,at:'2026-12-23 12:10'})
const plan={name:'开函',version:3,nodes:[step('finance','押金核验',{mode:'all'}),step('review','行政审批'),step('alt','条件分支',{alternate:true})]}
const active={plan,state:'审批中',current:'finance',pending:['财务乙'],activities:[],actions:[
  action('提交','提交开函','本人'),action('通过','押金核验','财务甲','已核实'),action('改派','押金核验','管理员','调岗'),
]}
const source=row('letters',{instanceId:'123',approvalNode:'押金核验'})
const {progressFor,invalidateApprovalProgress}=await vite.ssrLoadModule('/src/domain/approvalProgress.ts')
test('同一详情提前读取一次，切换标签时复用，手动刷新失败不保留旧审批意见',async()=>{
  let calls=0, fail=false
  const load=async id=>{
    calls++
    assert.equal(id,'123')
    if(fail) throw new Error('已无查看权限')
    return active
  }
  const progress=progressFor(s,p.id,'123',load)
  assert.equal(calls,0)
  const first=progress.read()
  const close=progress.observe(()=>{})
  await first
  assert.equal(calls,1)
  assert.equal(progress.snapshot().trace,active)
  close()
  const same=progressFor(s,p.id,'123',load)
  assert.equal(same,progress)
  await same.read()
  assert.equal(calls,1)
  fail=true
  const reload=same.read(true)
  assert.equal(same.snapshot().trace,active)
  await reload
  assert.equal(same.snapshot().trace,undefined)
  assert.equal(same.snapshot().error,'已无查看权限')
  fail=false
  await same.read()
  assert.equal(calls,3)
  assert.equal(same.snapshot().trace,active)
})
test('审批进度按工作台会话、人员和实例隔离，超时后按需重取',async t=>{
  t.mock.timers.enable({apis:['Date'],now:100})
  const session={rows:[]}
  let calls=0
  const load=async()=>{calls++; return active}
  const progress=progressFor(session,p.id,'123',load)
  await progress.read()
  for(const other of [progressFor(session,'other','123',load),progressFor(session,p.id,'456',load),progressFor({rows:[]},p.id,'123',load)])
    assert.equal(other.snapshot().trace,undefined)
  t.mock.timers.tick(30000)
  assert.equal(calls,1)
  await progress.read()
  assert.equal(calls,2)
})
test('重新校验审批权限失败时移除旧记录，未打开的实例不再复用上次结果',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  for (const status of [401,403]) {
    const projection={rows:[]}
    let denied=false
    const load=async()=>{
      if(denied) throw Object.assign(new Error('不可查看'),{status})
      return active
    }
    const visible=progressFor(projection,p.id,'123',load)
    const other=progressFor(projection,p.id,'456',load)
    await Promise.all([visible.read(),other.read()])
    const close=visible.observe(()=>{})
    denied=true
    invalidateApprovalProgress()
    assert.equal(other.snapshot().trace,undefined)
    t.mock.timers.tick(500)
    await Promise.resolve()
    assert.equal(visible.snapshot().trace,undefined)
    assert.equal(visible.snapshot().error,'不可查看')
    close()
  }
})
test('推送合并刷新当前记录，丢弃过期响应，关闭后不再主动请求',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const pending=[]
  const progress=progressFor({rows:[]},p.id,'123',()=>new Promise(resolve=>pending.push(resolve)))
  const close=progress.observe(()=>{})
  assert.equal(pending.length,1)
  for(let i=0;i<10;i++) invalidateApprovalProgress()
  t.mock.timers.tick(500)
  assert.equal(pending.length,2)
  const result={...active,state:'已通过'}
  pending[1](result)
  await Promise.resolve()
  pending[0](active)
  await Promise.resolve()
  assert.equal(progress.snapshot().trace,result)
  close()
  invalidateApprovalProgress()
  t.mock.timers.tick(500)
  assert.equal(pending.length,2)
  assert.equal(progress.snapshot().trace,undefined)
})
test('所有流程业务和自定义申请均按单据绑定，未提交的草稿及普通登记不出现入口',()=>{
  for (const kind of [...Object.keys(processNames),'applications','tasks']) {
    const r=row(kind,{instanceId:'123'})
    assert.equal(approvalRecord(s,p,r),r)
    assert.equal(approvalRecord(s,p,row(kind,{}, {status:'草稿'})),undefined)
  }
  assert.equal(approvalRecord(s,p,row('office',{type:'工作日志'})),undefined)
  assert.equal(approvalRecord(s,p,row('closing',{type:'正常结案'},{status:'已办结'})),undefined)
  assert.equal(approvalRecord(s,p,row('calendar')),undefined)
})
test('真实节点优先于列表旧快照，会签和改派按时间保留，条件分支不列为必经环节',()=>{
  const view=approvalJourney(s,{...source,data:{approvalNode:'原节点'}},active)
  assert.equal(view.currentName,'押金核验')
  assert.deepEqual(view.pending,['财务乙'])
  assert.deepEqual(view.items.map(a=>a.result),['提交','通过','改派','办理中','预计办理'])
  assert.equal(view.items[1].note,'已核实')
  assert.equal(view.items[3].detail,'全员会签')
  assert.equal(view.items.at(-1).title,'行政审批')
  assert.match(approvalCaption(source),/押金核验/)
})
test('续函已签发仍显示审批已通过，未走的财务节点不补写',()=>{
  const view=approvalJourney(s,{...source,status:'已签发'},{...active,current:null,state:'已通过',actions:[active.actions[0],action('通过','行政审批','行政')]})
  assert.equal(view.state,'已通过')
  assert.equal(view.currentName,'')
  assert.deepEqual(view.pending,[])
  assert.deepEqual(view.items.map(x=>x.title),['发起申请','行政审批'])
})
test('退回重提按轮次展示，当前轮不重复，过滤签发与押金登记',()=>{
  const history=['提交','退补','提交','通过','登记收押','登记签发'].map(action=>({by:'本人',at:'10:00',action,note:action==='退补'?'行政审批 · 请补合同':''}))
  const view=approvalJourney(s,{...source,history},active)
  assert.deepEqual(view.items.filter(a=>a.round).map(a=>a.round),[1,2])
  assert.equal(view.items[1].note,'请补合同')
  assert.equal(view.items[1].title,'行政审批')
  assert.equal(view.items.length,active.actions.length+4)
})
test('历史办理人仅可见本人参与的轮次，绝不读取重提后的实例或计划',()=>{
  const record=row('tasks',{historical:'1',instanceId:'new',source:'r'},{status:'已办理',history:[{action:'退补',by:'本人',at:'10:10',note:'补材料'}]})
  assert.equal(approvalInstance(record),'')
  const view=approvalJourney({rows:[source]},record,active)
  assert.equal(view.items.length,1)
  assert.equal(view.items[0].result,'退补')
  assert.deepEqual(view.pending,[])
  assert.equal(view.state,'已办理')
})
test('队列中不加载旧实例，拒绝、撤回、待补正均没有待办人或预测节点',()=>{
  const queue={...source,status:'流转中'}
  assert.equal(approvalInstance(queue),'')
  assert.equal(approvalJourney(s,queue,active).state,'流转中')
  for(const state of ['已拒绝','已撤回','待补正']) {
    const view=approvalJourney(s,source,{...active,state})
    assert.equal(view.state,state)
    assert.deepEqual(view.pending,[])
    assert(!view.items.some(i=>['current','future'].includes(i.tone)))
  }
})
test('项目明确关联的审批可见，无权限时不显示，不回退到其他审批',()=>{
  const pr=row('projects',{approvalId:'req'},{id:'project'})
  const req=row('office',{instanceId:'456',projectId:pr.id},{id:'req'})
  const store={rows:[p,pr,req]}
  assert.equal(approvalRecord(store,p,pr),req)
  assert.equal(approvalRecord(store,{...p,id:'other'},pr),undefined)
  assert.equal(approvalRecord({rows:[pr,source]},p,pr),undefined)
})
test('无实例的历史审批沿用保存的计划和意见，历史格式不完整时仍能查看办理记录',()=>{
  const task=row('tasks',{source:'r',approvalPlan:JSON.stringify(plan),step:'review',approvalActions:JSON.stringify(active.actions.slice(1))},
    {id:'task',status:'已通过',history:[{action:'提交',by:'本人',at:'10:10'},{action:'通过',by:'财务甲',at:'10:20'}]})
  assert.equal(approvalRecord({rows:[task]},p,row('letters')),task)
  assert.equal(approvalJourney(s,task).items[1].note,'已核实')
  task.data.approvalPlan='{'
  assert.equal(approvalJourney(s,task).items[1].result,'通过')
})

const log=(action,by='本人',extra={})=>({action,by,at:'2026-12-23, 12:10:20',...extra})
test('基本信息只展示活跃审批摘要，普通单据和未发起的草稿没有流程记录',()=>{
  assert.deepEqual(detailRecords(s,p,source),{label:'流程记录',flow:source})
  assert.equal(detailRecords(s,p,row('letters',{},{status:'草稿'})).label,'')
  assert.equal(detailRecords(s,p,row('calendar')).label,'办理记录')
  assert.equal(detailRecords(s,p,row('flows')).label,'配置记录')
  assert.deepEqual(flowSummary(s,{...source,data:{...source.data,candidateIds:'me'}}),{node:'押金核验',pending:'本人'})
  assert.equal(flowSummary(s,{...source,status:'已签发'}),undefined)
  assert.equal(flowSummary(s,{...source,data:{historical:'1'}}),undefined)
})
test('业务单和审批任务只展示申请、会签和改派，排除表单编辑和签发',()=>{
  const saved={...source,status:'已签发',history:[log('新建'),log('提交'),log('通过','财务甲'),log('通过','财务乙'),log('登记签发','行政',{note:' ·  · '})]}
  const task=row('tasks',{source:'r',instanceId:'123'},{id:'task',status:'已通过',history:[log('提交','本人',{snapshot:{title:'首函'}}),log('通过'),log('改派'),log('通过')]})
  const store={rows:[p,saved,task]}
  const trace={...active,state:'已通过',actions:[...active.actions,action('通过','押金核验','财务乙'),action('登记签发','签发','行政')]}
  for (const record of [task,saved]) {
    const {items}=recordJourney(store,record,trace)
    assert.deepEqual(items.map(i=>i.result),['提交','通过','改派','通过'])
    assert.deepEqual(items.filter(i=>i.result==='通过').map(i=>i.detail),['财务甲','财务乙'])
    assert.equal(items[1].note,'已核实')
    assert.equal(items.at(-1).at,'2026-12-23 12:10')
    assert(!items.at(-1).note)
    if (record===task) assert.equal(items[0].snapshot.title,'首函')
  }
})
test('重新提交保留同一申请的审批轮次，排除修改、付款和其他实例',()=>{
  const saved=row('expenses',{instanceId:'123'},{status:'已付款',history:['提交','退补','修改','提交','通过','付款失败','登记付款'].map(a=>log(a))})
  const task=row('tasks',{source:saved.id,instanceId:'123'},{id:'task',status:'已通过',history:[log('提交','本人',{snapshot:{title:'修改后'}}),log('通过')]})
  const store={rows:[p,saved,task]}
  const trace={...active,state:'已通过',actions:active.actions.slice(0,2)}
  const {items}=recordJourney(store,task,trace)
  assert.deepEqual(items.map(i=>i.result),['提交','退补','提交','通过'])
  assert.deepEqual(items.filter(i=>i.round).map(i=>[i.round,i.snapshot?.title]),[[1,undefined],[2,'修改后']])
  for(const data of [{...task.data,historical:'1'},{...task.data,instanceId:'older'}]){
    const older=recordJourney(store,{...task,data},trace)
    assert.deepEqual(older.items.map(i=>i.result),['提交','通过'])
  }
})

test('收押、签发、解除委托、归档和表单操作均不进入审批记录',()=>{
  const history=['新建','保存','提交','通过','登记收押','登记签发','解除委托','财务完结归档'].map(a=>log(a))
  const done={...active,state:'已通过',actions:active.actions.slice(0,2)}
  const d=journeyDisplay(recordJourney(s,{...source,history},done))
  assert.equal(d.state,'审批已通过')
  assert.deepEqual(d.steps.map(i=>i.label),['已提交','已通过'])
  assert(!('operations' in d))
})
test('同一会签节点区分已签和待签，业务操作不拆开同一会签，未开始步骤不混入待审核人',()=>{
  const history=['提交','通过','补充材料'].map(a=>log(a))
  const d=journeyDisplay(recordJourney(s,{...source,history},active))
  const current=d.steps.filter(i=>i.tone==='current')
  assert.equal(current.length,1)
  assert.equal(d.steps.filter(i=>i.title==='押金核验').length,1)
  assert.equal(current[0].label,'审核中')
  assert.equal(current[0].detail,'全员会签')
  assert.equal(d.pending,'财务乙')
  assert.equal(d.reviewerLabel,'待审核人')
  assert.deepEqual(current[0].entries.map(e=>journeyActor(current[0],e)),['已通过　财务甲','已改派　管理员'])
  assert.equal(d.steps.at(-1).label,'未开始')
  assert.equal(d.steps.at(-1).title,'行政审批')
  assert(!d.steps.some(i=>i.title==='补充材料'))
})
test('同名不同节点不合并，或签用可审核人，退补重提保留独立轮次',()=>{
  const trace={...active,plan:{...plan,nodes:[step('first','复核'),step('next','复核')]},current:'next',pending:['甲','乙'],
    actions:[active.actions[0],{...action('通过','复核','丙'),nodeId:'first'}]}
  const history=[log('提交'),log('退补','乙',{note:'复核 · 补材料'}),log('修改'),log('提交')]
  const d=journeyDisplay(recordJourney(s,{...source,history},trace))
  assert.equal(d.reviewerLabel,'可审核人')
  assert.equal(d.pending,'甲、乙')
  assert.deepEqual(d.steps.map(i=>i.label),['已提交','已退回','已提交','已通过','审核中'])
  assert.deepEqual(d.steps.filter(i=>i.round).map(i=>i.round),[1,2])
})
