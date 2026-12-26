import {after,test} from 'node:test'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {createServer} from '../apps/web/node_modules/vite/dist/node/index.js';
const vite=await createServer({root:fileURLToPath(new URL('../apps/',import.meta.url)),configFile:false,server:{middlewareMode:true,watch:null,hmr:false,ws:false},logLevel:'error'});
after(()=>vite.close())
const load=path=>vite.ssrLoadModule('/web/src/'+path+'.ts');
const {seed}=await load('demo/seed');
const {specs,groups}=await load('domain/catalog');
const {execute,view,hydrate}=await load('domain/workspace');
const {get,assignableTeams,canSee,allowed,projected,access,of,managesShares}=await load('domain/model');
const {buttons}=await load('domain/operations');
const {draftValues,choices}=await vite.ssrLoadModule('/mobile/src/office.ts');
const {recipients,incomeSources}=await load('domain/distributions');
const mod=kind=>groups.find(g=>g.pages.some(p=>p.key===kind))?.id;

const {editBase,editChanges}=await load('domain/editBase')
const {caseMoney}=await load('domain/model')

const {query,recordConflictCheck,visibleCheck}=await load('domain/workspace')
const {auditRows}=await load('domain/model')
const {changeOfficeDay}=await vite.ssrLoadModule('/mobile/src/office.ts')
const {leaveDetails,leaveFieldShown}=await load('domain/leave')

const {canCorrect}=await vite.ssrLoadModule('/mobile/src/business.ts')
function submittedApplication(kind) {
  const s=seed(),p=get(s,'p3')
  s.flowRoutes=['报销','日常申请','受案'].map(business=>({business,team:''}))
  const values=draftValues(s,p,kind)
  const filled={title:'初始申请',team:'t1',client:'甲方',opponent:'乙方',subject:'借款',amount:'1200',
    [kind==='intake'?'contractFiles':'materials']:'合同-1.jpg~00000000-0000-4000-8000-000000000001',content:'测试说明'}
  for(const key in filled) if(key in values) values[key]=filled[key]
  execute(s,p.id,mod(kind),{type:'save',kind,values,send:true})
  const row=of(s,kind).find(x=>x.title===values.title)
  const task=of(s,'tasks').find(x=>x.data.source===row.id)
  return {s,p,row,task}
}

test('撤回后手机可修改并沿用原任务，前一轮经办人无权读取新一轮内容',()=>{
  for(const kind of ['intake','office','expenses']){
    const {s,p,row,task}=submittedApplication(kind)
    const reviewer=get(s,'p4')
    task.data.instanceId=row.data.instanceId='first'
    task.status=row.status='已撤回'
    delete task.data.engineAction
    const submit={at:'2026-11-01',actor:p.id,by:p.title,action:'提交',note:'',snapshot:JSON.parse(task.data.snapshot)}
    const decision={at:'2026-11-02',actor:reviewer.id,by:reviewer.title,action:'通过',note:'同意'}
    task.history.push(submit,decision,{at:'2026-11-03',actor:p.id,by:p.title,action:'撤回',note:''})
    assert.equal(canCorrect(s,p,row),true)
    assert.equal(canCorrect(s,reviewer,row),false)
    execute(s,p.id,mod(kind),{type:'save',kind,id:row.id,original:editBase(row),values:{team:'',title:'更正后的申请'},send:true})
    assert.equal(projected(s,p,'initiated').filter(t=>t.data.source===row.id).length,1)
    assert.equal(task.title,'更正后的申请')
    const verifyHistory=()=>{
      const visible=view(s,reviewer.id,[])
      assert.equal(get(visible,row.id),undefined)
      assert.equal(JSON.stringify(visible).includes('更正后的申请'),false)
      const past=get(visible,task.id)
      assert.equal(past.title,'初始申请')
      assert.equal(past.status,'已办理')
      assert.equal(past.data.instanceId,undefined)
      assert.equal(past.data.source,undefined)
      assert.deepEqual(past.history,[submit,decision])
    }
    verifyHistory()
    task.status=row.status='审批中'
    task.data.instanceId=row.data.instanceId='second'
    task.data.candidateIds='p5'
    task.history.push({...submit,at:'2026-12-01',snapshot:JSON.parse(task.data.snapshot)})
    verifyHistory()
    const handled=query(s,reviewer.id,'approval',{page:'handled',intent:'list',from:'2026-11-02',to:'2026-11-02'},[])
    assert.equal(handled.rows.find(r=>r.id===task.id)?.data.handledDay,'2026-11-02')
    assert.equal(canSee(s,reviewer,{...task,history:[{...decision,actor:undefined}]}),false)
    task.data.candidateIds=reviewer.id
    assert.equal(get(view(s,reviewer.id,[]),row.id)?.title,'更正后的申请')
    task.status=row.status='草稿'
    assert.equal(projected(s,p,'initiated').filter(t=>t.id===row.id||t.data.source===row.id).length,1)
  }
})

test('历史重复任务仅允许从当前流程实例重提，旧任务保留原样',()=>{
  const {s,p,row,task}=submittedApplication('office')
  task.status=row.status='已撤回'
  task.data.instanceId=row.data.instanceId='current'
  delete task.data.engineAction
  const old={...structuredClone(task),id:'old-task',title:'旧轮次申请'}
  old.data.instanceId='previous'
  s.rows.unshift(old)
  assert.equal(canCorrect(s,p,row,old),false)
  assert.equal(canCorrect(s,p,row,task),true)
  execute(s,p.id,mod('office'),{type:'save',kind:'office',id:row.id,original:editBase(row),values:{title:'本次申请'},send:true})
  assert.equal(task.title,'本次申请')
  assert.equal(old.title,'旧轮次申请')
  assert.equal(old.status,'已撤回')
  assert.equal(of(s,'tasks').filter(t=>t.data.source===row.id).length,2)
})

test('归档月报、归档台账及签发导出按实际办理日期筛选',()=>{
  const s=seed(),a=get(s,'ar1'),letter=get(s,'lt1')
  a.date=letter.date='2026-11-24'
  a.history.push({action:'财务完结归档',by:'财务',actor:'p5',at:'2026-12-05 09:30:00',note:''})
  letter.data.issuedDay='2026-12-07'
  for(const month of ['11','12']){
    const range={from:'2026-'+month+'-01',to:'2026-'+month+'-28'}
    const lines=query(s,'p1','reports',{page:'business',...range},[])
    assert.deepEqual(lines.已归档.filter(x=>x.r.id===a.id).map(x=>x.date),month==='11'?[]:['2026-12-05'])
    for(const [module,page,row,column,date] of [
      ['archives','archived',a,'归档日期','2026-12-05'],
      ['letters','issued',letter,'签发／开票日','2026-12-07'],
    ]){
      const list=query(s,'p1',module,{page,intent:'list',...range},[])
      assert.equal(list.rows.some(x=>x.id===row.id),month==='12')
      const result=query(s,'p1',module,{page,intent:'export',...range},[])
      const index=result.headers.indexOf(column)
      assert.ok(index>=0)
      assert.deepEqual(result.rows.filter(x=>x[0]===row.title).map(x=>x[index]),month==='11'?[]:[date])
    }
  }
  a.data.archivedDay='2026-12-08'
  const lines=query(s,'p1','reports',{page:'business',from:'2026-12-08',to:'2026-12-08'},[])
  assert.equal(lines.已归档.find(x=>x.r.id===a.id)?.date,'2026-12-08')
})

test('退补后更正标题与归属，任务同步到本次申请并保留原任务历史',()=>{
  for(const kind of ['intake','office','expenses']){
    for(const team of ['t1','']){
      const {s,p,row,task}=submittedApplication(kind)
      task.status=row.status='待补正'
      delete task.data.engineAction
      const snapshot=JSON.parse(task.data.snapshot)
      task.history.push({at:'2026-12-18',by:'模拟审批人',action:'退补',note:'更正申请',snapshot})
      execute(s,p.id,mod(kind),{type:'save',kind,id:row.id,original:editBase(row),values:{team,title:'更正后的申请'},send:true})
      assert.equal(task.title,'更正后的申请')
      assert.equal(task.team,team)
      assert.equal(task.caseId,kind==='intake'?row.id:row.caseId)
      assert.equal(task.history.at(-1).snapshot.title,'初始申请')
      assert.equal(task.data.engineReroute,team?undefined:'1')
      assert.equal(task.data.engineAction,'提交')
      assert.equal(of(s,'tasks').filter(t=>t.data.source===row.id).length,1)
    }
  }
})

test('定向公告无接收人时保留草稿，历史空名单不向全所开放',()=>{
  const s=seed(),p=get(s,'p6'),outside=get(s,'p3')
  for(const person of of(s,'people')) person.data.teams=person.data.teams.split('、').filter(x=>x!=='t2').join('、')
  execute(s,p.id,'office',{type:'save',kind:'notices',values:{title:'仅发给指定团队',audience:'t2',content:'测试公告'}})
  const r=of(s,'notices').find(x=>x.title==='仅发给指定团队')
  const publish=()=>execute(s,p.id,'office',{type:'action',id:r.id,action:'发布公告'})
  assert.throws(publish,/没有启用的成员/)
  assert.equal(r.status,'草稿')
  r.status='已发布'
  r.data.recipients=''
  assert.ok(!get(view(s,outside.id,[]),r.id))
  assert.ok(canSee(s,p,r))
  r.status='草稿'
  get(s,'p4').data.teams='t2'
  get(s,'t2').status='停用'
  assert.throws(publish,/停用/)
  get(s,'t2').status='启用'
  publish()
  assert.equal(r.data.recipients,'p4')
  assert.ok(!canSee(s,outside,r))
  assert.ok(canSee(s,get(s,'p4'),r))
})

test('未成功付款不产生付款日期和凭证，再次付款保留失败记录',()=>{
  const s=seed(),r=get(s,'ex1')
  r.status='待付款'
  const pay=(action,voucher)=>execute(s,'p5','finance',{type:'action',id:r.id,action,values:{voucher}})
  for (const action of ['登记付款','付款失败']) assert.throws(()=>pay(action,'  '),/凭证号/)
  pay('付款失败',' 银行退回 ')
  assert.equal(r.status,'付款待核')
  assert.equal(r.data.paymentFailure,'银行退回')
  assert.ok(!r.data.paidDay && !r.data.voucher)
  pay('登记付款',' 实际付款凭证 ')
  assert.equal(r.status,'已付款')
  assert.ok(r.data.paidDay)
  assert.equal(r.data.voucher,'实际付款凭证')
  assert.ok(!r.data.paymentFailure)
  assert.ok(r.history.some(line=>line.action==='付款失败' && line.note==='银行退回'))
})

test('旧付款待核记录按失败原因展示，不改原始记录',()=>{
  const s=seed(),r=get(s,'ex1')
  r.status='付款待核'
  Object.assign(r.data,{paidDay:'2026-12-18',voucher:'账户信息待核'})
  const data=get(view(s,'p5',[]),r.id).data
  assert.equal(data.paymentFailure,'账户信息待核')
  assert.ok(!data.voucher && !data.paidDay)
  assert.equal(r.data.voucher,'账户信息待核')
})

test('票号、差异原因和收押凭证不能只填写空格',()=>{
  const s=seed(),r=get(s,'iv1')
  r.status='待开票'
  const act=(id,action,values)=>execute(s,'p5','finance',{type:'action',id,action,values})
  assert.throws(()=>act(r.id,'登记开票',{voucher:'   '}),/票号/)
  assert.throws(()=>act(r.id,'登记开票',{voucher:'123',actual:'0.01',note:'   '}),/差异原因/)
  assert.throws(()=>act('case0','登记收押',{amount:'100',voucher:'   '}),/凭证/)
})

test('律师兼任财务时不能从利冲预检读取审查明细和全所数量',()=>{
  const s=seed(),p=get(s,'p3'),c=get(s,'case0')
  p.data.roles='lawyer、finance'
  c.data.secret='密案'
  const probe=recordConflictCheck(s,p,{client:c.data.opponent,opponent:c.data.client})
  const check=view(s,p.id,[]).rows.find(x=>x.id===probe.id)
  assert.ok(probe.data.evidence)
  assert.equal(check.data.evidence,'')
  assert.equal(JSON.parse(check.data.reviewTrace).steps[1].count,undefined)
  p.data.roles='lawyer、reviewer'
  const restricted=visibleCheck(s,p,probe)
  assert.match(restricted.data.evidence,/受限记录/)
  assert.ok(!restricted.data.evidence.includes(c.id))
  assert.equal(JSON.parse(restricted.data.reviewTrace).steps[1].count,undefined)
})

test('利冲复核遵守团队、草稿和密案范围',()=>{
  const s=seed(),p=get(s,'p3'),c=get(s,'case0')
  p.data.roles='lawyer、reviewer'
  const probe=recordConflictCheck(s,get(s,c.owner),{client:c.data.client,source:c.id})
  const visible=()=>view(s,p.id,[]).rows.some(x=>x.id===probe.id)
  assert.equal(visible(),true)
  p.data.teams='t2'
  assert.equal(visible(),false)
  p.data.teams='t1'
  c.data.secret='密案'
  assert.equal(visible(),false)
  c.data.secret='普通'
  c.status='草稿'
  assert.equal(visible(),false)
  probe.data.previousStatus=probe.status
  probe.status='已删除'
  assert.equal(auditRows(s,get(s,'p10'),[probe]).length,0)
})

test('押金列表及导出保留可见记录并排除非经办密案',()=>{
  const s=seed(),p=get(s,'p3'),c=get(s,'case0')
  for (const roles of ['lawyer、finance','lawyer、system','director']){
    p.data.roles=roles
    for(const intent of ['list','export']){
      const read=()=>JSON.stringify(query(s,p.id,'finance',{page:'deposits',intent,pageSize:'100'},[]).rows)
      c.data.secret='普通'
      assert.ok(read().includes(c.title))
      c.data.secret='密案'
      assert.equal(canSee(s,p,c),false)
      assert.ok(!read().includes(c.title))
    }
  }
})

test('删除个人草稿不会把草稿标题公开给审计人员',()=>{
  const s=seed(),r=get(s,'case11'),p=get(s,'p10')
  r.status='已删除'
  r.data.previousStatus='草稿'
  assert.equal(auditRows(s,p,[r]).length,0)
  r.data.previousStatus='已归档'
  assert.ok(auditRows(s,p,[r]).length>0)
})

test('新旧移动端均能直接保存日志，退回审批不能改成日志',()=>{
  for(const send of [false,true]){
    const s=seed(),p=get(s,'p3'),kind='office'
    s.flowRoutes=[]
    const values={...draftValues(s,p,kind),title:'模拟日志',type:'工作日志',content:'整理案卷',day:'2027-01-01'}
    execute(s,p.id,'office',{type:'save',kind,values,send})
    const r=of(s,kind).find(x=>x.title===values.title)
    assert.equal(r.status,'已记录')
    assert.equal(r.data.leaveEnd,undefined)
    assert.ok(!of(s,'tasks').some(t=>t.data.source===r.id))
    r.status='待补正'
    r.data.type='请假'
    const original=editBase(r)
    assert.throws(()=>execute(s,p.id,'office',{type:'save',kind,id:r.id,original,values:editChanges(kind,values,original),send}),/已发起审批/)
    assert.equal(r.data.type,'请假')
  }
})

test('手机单日请假跟随日期，跨日保留有效结束日，按小时及半天分别计算',()=>{
  const s=seed(),v=draftValues(s,get(s,'p3'),'office')
  v.type='请假'
  changeOfficeDay(v,'2027-01-05')
  assert.equal(v.leaveEnd,v.day)
  v.leaveEnd='2027-01-09'
  changeOfficeDay(v,'2027-01-06')
  assert.equal(leaveDetails(v).leaveDuration,'4 天')
  changeOfficeDay(v,'2027-01-10')
  v.leaveMode='按小时'
  assert.equal(leaveDetails(v).leaveDuration,'9 小时')
  v.leaveMode='半天'
  v.startSession='下午'
  assert.equal(leaveDetails(v).leaveDuration,'0.5 天')
  assert.equal(leaveFieldShown('leaveEnd','工作日志','整天'),false)
  assert.equal(leaveFieldShown('leaveStartTime','请假','半天'),false)
})

test('已开票、签发、付款单据拒绝普通删除并保留关联历史',()=>{
  for(const id of ['iv1','lt1','ex1']){
    const s=seed(),r=get(s,id),p=get(s,r.owner),tasks=of(s,'tasks').filter(a=>a.data.source===id)
    if(id==='ex1'){
      r.status='待付款'
      tasks.forEach(t=>t.status='已通过')
      execute(s,'p5','finance',{type:'action',id,action:'登记付款',values:{voucher:'模拟付款凭证'}})
    }
    const before=structuredClone([r,tasks,caseMoney(s,r.caseId).billed])
    assert.ok(!buttons(s,p,r,r.kind).includes('删除'))
    assert.throws(()=>execute(s,p.id,mod(r.kind),{type:'action',id,action:'删除',values:{}}))
    assert.deepEqual([get(s,id),tasks,caseMoney(s,r.caseId).billed],before)
  }
})

test('财务登记真实凭证后冲销，保留原票号和历史并禁止重复登记',()=>{
  const s=seed(),r=get(s,'iv1'),ticket=r.data.ticket
  const reverse=(actor,values)=>execute(s,actor,'finance',{type:'action',action:'登记发票冲销',id:r.id,values})
  const values={voucher:'测试-001',note:'模拟更正'}
  assert.throws(()=>reverse(r.owner,values))
  assert.throws(()=>reverse('p5',{note:'缺凭证'}))
  reverse('p5',values)
  assert.equal(r.status,'已冲销')
  assert.equal(r.data.ticket,ticket)
  assert.equal(r.history.at(-1).snapshot.originalId,r.id)
  assert.throws(()=>reverse('p5',values))
})

test('草稿仅本人可见，财务岗位不能扩大律师的受案范围',()=>{
  for(const id of ['p2','p3']){
    const s=seed(),r=get(s,'case11'),p=get(s,id)
    assert.ok(canSee(s,get(s,r.owner),r))
    assert.ok(!get(view(s,id,[]),r.id))
    if(id==='p3'){
      r.status='审批中'
      p.data.roles='lawyer、finance'
      p.team=p.data.teams='t2'
      assert.equal(canSee(s,p,r),false)
    }
  }
})

test('编辑按字段合并，过期的同字段修改会指出具体字段',()=>{
  const s=seed(),p=get(s,'p3')
  const v={...draftValues(s,p,'clients'),title:'测试客户',type:'单位',team:'',phone:'13800000001',note:'原'}
  execute(s,p.id,'clients',{type:'save',kind:'clients',values:v})
  const row=s.rows.find(r=>r.title===v.title), original=editBase(row)
  const update=values=>execute(s,p.id,'clients',{type:'save',kind:'clients',id:row.id,original,values})
  const delta=editChanges('clients',{...original,phone:'13800000002'},original)
  assert.deepEqual(delta,{phone:'13800000002'})
  update(delta)
  update({note:'修订'})
  assert.equal(get(s,row.id).data.phone,'13800000002')
  assert.equal(get(s,row.id).data.note,'修订')
  assert.throws(()=>update({phone:'13800000003'}),/电话/)
})

test('无团队个人可办理客户、顾问、报销、日常、受案及项目',()=>{
  for(const k of ['clients','advisers','expenses','office','intake']){
    const s=seed(),p=get(s,'p3')
    p.data.teams=p.team=''
    s.flowRoutes=['报销','日常申请','受案'].map(business=>({business,team:''}))
    const values=draftValues(s,p,k), client=of(s,'clients')[0]
    client.owner=p.id
    const filled={title:'模拟业务',client:k==='advisers'?client.id:'甲方',opponent:'乙方',subject:'借款',amount:'1200',
      [k==='intake'?'contractFiles':'materials']:'合同-1.jpg~00000000-0000-4000-8000-000000000001',content:'测试说明'}
    for(const key in filled) if(key in values)values[key]=filled[key]
    const send=['office','expenses','intake'].includes(k)
    execute(s,p.id,mod(k),{type:'save',kind:k,values,send})
    assert.equal(of(s,k).find(a=>a.title===values.title)?.team,'',k)
    if(send)assert.equal(of(s,'tasks').find(a=>a.title===values.title)?.data.engine,'flowable',k)
  }
  const s=seed(),p=get(s,'p3')
  p.data.teams=p.team=''
  execute(s,p.id,'projects',{type:'project',action:'建立项目',values:{title:'模拟项目',client:'客户',type:'尽职调查',lead:p.id,scope:'专项',start:'2026-12-01'}})
  assert.equal(of(s,'projects').find(a=>a.title==='模拟项目').team,'')
})

test('受益人换团队后可查自己的分配，不能用主任权限跨团队登记付款',()=>{
  const s=seed(),p=get(s,'p1')
  p.data.roles='director'
  p.data.teams='t2'
  const share={...p,id:'share-old-team',kind:'shares',team:'t1',status:'待付款',data:{beneficiary:p.id},history:[]}
  s.rows.push(share)
  assert.equal(canSee(s,p,share),true)
  assert.equal(managesShares(s,p,'t1'),false)
  for(const action of ['登记付款','付款失败']){
    assert.ok(!buttons(s,p,share,'shares').includes(action))
    assert.throws(()=>execute(s,p.id,'finance',{type:'action',action,id:share.id,values:{voucher:'模拟'}}),/不允许|授权/)
    assert.equal(share.status,'待付款')
  }
})

test('个人合同可由财务分配给主办律师',()=>{
  const s=seed(),f=get(s,'p5'),before=incomeSources(s,f)[0],c=before.contract,r=before.receipt,m=get(s,c.caseId),p=get(s,m.data.lawyer)
  assert.ok(c.team)
  f.data.teams=''
  assert.equal(managesShares(s,f,c.team),false)
  assert.ok(!incomeSources(s,f).some(item=>item.contract.id===c.id))
  c.team=m.team=r.team=p.team=p.data.teams=''
  assert.ok(incomeSources(s,f).some(item=>item.contract.id===c.id))
  assert.deepEqual(recipients(s,c,'主办').map(item=>item.id),[p.id])
})

test('未绑定流程的新报销只能存草稿，指定无授权团队会被拦截',()=>{
  const s=seed(),p=get(s,'p3'),kind='expenses'
  p.team=p.data.teams=''
  s.flowRoutes=[]
  const values={...draftValues(s,p,kind),title:'测试报销',amount:'100',materials:'票据.jpg'}
  const save=(data,send)=>execute(s,p.id,mod(kind),{type:'save',kind,values:data,send})
  assert.throws(()=>save({...values,team:'t2'},false),/授权范围/)
  assert.throws(()=>save(values,true),/发布.*报销/)
  save(values,false)
  assert.ok(of(s,kind).some(a=>a.title===values.title&&a.status==='草稿'))
})

test('本机多草稿相互独立，移除已提交的乙不影响旧草稿甲的附件',async()=>{
  const {localDrafts,upsertDraft,withoutDraft}=await vite.ssrLoadModule('/mobile/src/localDrafts.ts')
  const old=localDrafts({values:{title:'甲',materials:'合同甲.jpg'}})
  const two=upsertDraft(old,{id:'second',values:{title:'乙',materials:'合同乙.jpg'},time:'',extras:{}})
  const edited=upsertDraft(two,{...two[0],values:{title:'乙修改'}})
  assert.equal(edited.length,2)
  assert.deepEqual(withoutDraft(localDrafts(JSON.parse(JSON.stringify(edited))),'second'),old)
})

test('审批返回已受理后只查进度，中途断网恢复后仍使用原请求',async t=>{
  const {followCommand}=await load('domain/progress')
  const initial={status:'pending',requestId:'test-1'}
  let reads=0
  t.mock.method(globalThis,'setTimeout',fn=>queueMicrotask(fn))
  const result=await followCommand(initial,async()=>{
    reads++
    if(reads===2)throw Error('offline')
    return reads<11?initial:{...initial,status:'completed'}
  },()=>true)
  assert.equal(result.status,'completed')
  assert.equal(result.requestId,initial.requestId)
  assert.equal(reads,11)
})

test('新所不带入试点流程、号段或示例收费依据',()=>{
  const s={version:5,serial:1000,rows:[]}
  hydrate(s,{teams:[{id:'d1',type:'部门',title:'业务部',enabled:true}],members:[{id:'p3',enabled:true,title:'律师丙',teams:'d1',account:'test',grants:'lawyer'}]})
  const p=get(s,'p3')
  assert.ok(!p.data.teams)
  assert.ok(!draftValues(s,p,'intake').feeBasis)
  assert.ok(!of(s,'rules').some(a=>['案号','函号','档号'].includes(a.data.type) && a.data.value))
  assert.ok(!of(s,'flows').some(a=>a.status==='已发布'))
})

function letterImportFixture() {
  const s={version:5,serial:1000,rows:[]}
  hydrate(s,{teams:[],members:[{id:'qa',enabled:true,title:'测试管理员',teams:'',account:'test',grants:'director'}]})
  const oldNo='示例律民字（2026）第001号'
  const values={type:'公函',oldNo,title:'历史公函',amount:'0',mapping:'原函号'}
  const letter={id:'reserved',kind:'letters',title:'新公函',status:'待签发',owner:'qa',team:'',caseId:'',
    date:'2026-01-01',history:[],data:{letterNo:oldNo}}
  const preview=()=>query(s,'qa','settings',{page:'imports',intent:'preview'},[]).occupied
  const run=command=>execute(s,'qa','settings',command)
  const batch=()=>run({type:'import',lines:[{excelRow:'2',...values}]})
  const save=(fields={})=>run({type:'save',kind:'imports',values:{...values,...fields}})
  return {s,oldNo,letter,preview,run,batch,save,values}
}

test('公函在审批预留号码后阻止同号历史补录，含已删除号码和旧版签发记录',()=>{
  for(const status of ['待签发','已签发','已作废','已删除','旧版已删除']){
    const {s,letter,preview,batch,save,oldNo}=letterImportFixture()
    letter.status=status==='旧版已删除'?'已删除':status
    if(status==='已签发'||status==='旧版已删除') letter.data.issuedNo=oldNo
    if(status==='旧版已删除') delete letter.data.letterNo
    s.rows.push(letter)
    assert.deepEqual(preview(),['所内编号\t'+oldNo])
    assert.throws(batch,/第 2 行.*原编号已存在/)
    assert.throws(()=>save({oldNo:' '+oldNo+' '}),/原编号已存在/)
    assert.equal(of(s,'imports').length,0)
    for (const type of ['案件','用印','档案']) assert.throws(()=>save({type}),/原编号已存在/)
    save({type:'用印',oldNo:'其他编号'})
    assert.equal(of(s,'imports').length,1)
  }
})

test('同批、预览后和待核实期间新增的重号均须拦截，单行修改和已过账来源不与自己冲突',async()=>{
  const {importNumberTaken}=await load('domain/model')
  const {s,oldNo,letter,preview,batch,save,run,values}=letterImportFixture()
  assert.deepEqual(preview(),[])
  s.rows.push(letter)
  assert.throws(batch,/原编号已存在/)
  s.rows.pop()
  batch()
  const row=of(s,'imports')[0]
  run({type:'save',kind:'imports',id:row.id,original:{title:row.title},values:{title:'更名'}})
  assert.equal(importNumberTaken(s,row.data,row),false)
  const post=()=>run({type:'action',id:row.id,action:'确认补录'})
  s.rows.push(letter)
  assert.equal(importNumberTaken(s,row.data,row),true)
  assert.throws(post,/编号已出现在业务台账/)
  assert.equal(row.status,'待核实')
  s.rows.pop()
  post()
  assert.equal(get(s,row.data.posted).data.issuedNo,oldNo)
  assert.equal(importNumberTaken(s,row.data,row),false)
  assert.throws(save,/原编号已存在/)
  const fresh=letterImportFixture()
  assert.throws(()=>letterImportFixture().run({type:'import',lines:[{excelRow:'2',...values},{excelRow:'3',...values,type:'档案'}]}),/第 3 行.*原编号已存在/)
  const opinions=letterImportFixture()
  opinions.s.rows.push({...opinions.letter,kind:'opinions',data:{issuedNo:oldNo}})
  assert.throws(opinions.batch,/原编号已存在/)
  assert.throws(()=>fresh.run({type:'import',lines:[{excelRow:'2',...values},{excelRow:'3',...values}]}),/第 3 行.*原编号已存在/)
})
