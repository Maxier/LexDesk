import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { login } from './session.mjs'
import { exerciseBranches } from './approval-branches.mjs'

test('真实项目立项、跨团队任务、不可替换的签发版本、合同核销、批准变更与结项归档',async t=>{
  const a=await login('admin',process.env.LEXDESK_CONFIG_TEST_A)
  const b=await login('lawyer.b',process.env.LEXDESK_CONFIG_TEST_B)
  const body=async(res,expected=200)=>{const text=await res.text();assert.equal(res.status,expected,text.slice(0,500));return text?JSON.parse(text):null}
  const view=async(user=a)=>body(await user.get('/api/oa/workspace'))
  const cmd=async(user,module,command,ok=true)=>{
    const res=await user.write('/api/oa/'+module+'/commands','POST',{requestId:randomUUID(),command})
    if(ok)return body(res,204)
    assert.ok([400,403].includes(res.status),'Unexpected '+res.status+' '+await res.text())
  }
  const me=(await body(await a.get('/api/auth/me'))).id, other=(await body(await b.get('/api/auth/me'))).id
  const mine=async(id)=>(await view()).store.rows.find(r=>r.id===id)
  const team=(await mine(me)).data.teams.split('、')[0]
  const date=new Date().toLocaleDateString('sv-SE')
  const run=(action,id,values={},user=a,ok=true)=>cmd(user,'projects',{type:'project',id,action,values},ok)
  const title='项目全程验收 '+randomUUID().slice(0,8)
  await run('建立项目',undefined,{title,type:'专项服务',secret:'密件',client:'项目测试客户',scope:'合同审查',budget:'2500',team,start:date,due:date,lead:me})
  const project=(await view()).store.rows.find(r=>r.title===title)
  const rows=async kind=>(await view()).store.rows.filter(r=>r.data.projectId===project.id && r.kind===kind)
  assert.ok(!(await view(b)).store.rows.some(r=>r.id===project.id))
  await run('维护成员',project.id,{lead:me,members:other,secret:'密件'},b,false)
  await run('提交立项',project.id)
  await t.test('项目立项撤回、退补、拒绝后不能确认立项，须重新申请',async()=>{
    const request = (await mine(project.id)).data.approvalId
    await exerciseBranches(a,b,request,()=>run('提交立项',project.id))
    await run('确认立项',project.id,{},a,false)
    await run('提交立项',project.id)
    assert.notEqual((await mine(project.id)).data.approvalId,request)
  })
  async function approve(target,checkFile){
    const parent=await mine(target),req=await mine(parent.data.approvalId)
    const task=(await body(await b.get('/api/oa/approval/pages/pending'))).find(r=>r.data.source===req.id)
    assert.ok(task,'审批中心应有对应待办');assert.equal(task.data.engine,'flowable');assert.equal(task.data.process,'项目审批')
    if(checkFile)assert.equal(await (await b.get('/api/oa/attachments/'+checkFile.split('~')[1])).text(),'定稿内容')
    await cmd(b,'approval',{type:'action',id:task.id,action:'通过',values:{note:'已核对'}})
    assert.equal((await mine(req.id)).status,'已通过')
  }
  await approve(project.id)
  await run('确认立项',project.id)
  await run('维护成员',project.id,{lead:me,reviewer:other,members:other,secret:'密件'})
  assert.ok((await view(b)).store.rows.some(r=>r.id===project.id))
  const stages=(await rows('projectStages')).sort((x,y)=>+x.data.sequence-+y.data.sequence)
  await run('分派任务',project.id,{title:'核对条款',stageId:stages[0].id,assignee:other,reviewer:me,due:date,priority:'普通'})
  const task=(await rows('projectWork'))[0]
  await run('完成阶段',stages[0].id,{},a,false)
  await run('开始任务',task.id,{},b)
  await run('登记工时',task.id,{taskId:task.id,worked:date,hours:'2.5',content:'完成条款核对'},b)
  assert.ok((await body(await b.get('/api/oa/projects/pages/projectTasks'))).some(r=>r.id===task.id))
  await run('登记工时',task.id,{taskId:task.id,worked:date,hours:'23',content:'超过每天上限'},b,false)
  await run('提交任务',task.id,{},b);await run('通过复核',task.id,{},b,false);await run('通过复核',task.id)
  await run('记录沟通',project.id,{title:'客户访谈',contact:'项目经理',content:'已确认时间表'})
  await run('登记风险',project.id,{title:'材料时效',content:'补齐证明',assignee:other,due:date})
  const risk=(await rows('projectNotes')).find(r=>r.data.category==='风险')
  await run('关闭风险',risk.id,{note:'已补齐'},b)
  await run('申请变更',project.id,{title:'扩大核对范围',content:'新增一份合同',newScope:'两份合同',newDue:date,newBudget:'2800'})
  const change=(await rows('projectNotes')).find(r=>r.data.category==='范围变更')
  await run('执行变更',change.id,{},a,false);await approve(change.id);await run('执行变更',change.id)
  assert.equal((await mine(project.id)).data.scope,'两份合同')
  await run('新增材料',project.id,{title:'法律意见书',category:'交付成果',required:'是',stageId:stages[0].id})
  const doc=(await rows('projectDocs'))[0]
  const upload=async(text,name)=>{const data=new FormData();data.append('file',new Blob([text]),name);return (await body(await a.write('/api/oa/attachments','POST',data))).key}
  await run('上传版本',doc.id,{edition:'初稿',materials:await upload('草稿','初稿.txt')})
  const final=await upload('定稿内容','定稿.txt')
  await run('上传版本',doc.id,{edition:'定稿',materials:final})
  await run('申请签发',doc.id)
  await run('上传版本',doc.id,{edition:'定稿',materials:final},a,false)
  await approve(doc.id,final);await run('登记交付',doc.id,{recipient:'客户代表',delivered:date})
  await run('登记合同',project.id,{title:'项目合同一期',installment:'一期',amount:'1500',due:date})
  const contract=(await rows('contracts'))[0]
  await cmd(a,'finance',{type:'save',kind:'receipts',values:{title:'项目到款',payer:'项目测试客户',amount:'1300',day:date,voucher:'PROJ-QA'}})
  const receipt=(await view()).store.rows.find(r=>r.kind==='receipts' && r.data.voucher==='PROJ-QA')
  await cmd(a,'finance',{type:'action',id:receipt.id,action:'核销分摊',values:{contract:contract.id,fee:'1300',deposit:'0'}})
  await run('新增报销',project.id,{title:'项目差旅费',type:'差旅',amount:'160',materials:await upload('票据','差旅票据.txt')})
  const expense=(await rows('expenses'))[0]
  for(let step=0;step<4;step++) {
    const pending=(await body(await b.get('/api/oa/approval/pages/pending'))).find(t=>t.data.source===expense.id)
    if(!pending)break
    await cmd(b,'approval',{type:'action',id:pending.id,action:'通过',values:{note:'票据已核对'}})
  }
  assert.equal((await mine(expense.id)).status,'待付款')
  await cmd(a,'finance',{type:'action',id:expense.id,action:'登记付款',values:{voucher:'PROJ-QA-PAY'}})
  assert.equal((await mine(expense.id)).status,'已付款')
  const readonlyStats=await body(await a.get('/api/oa/projects/pages/projectStats?group='+encodeURIComponent('客户')))
  const totals=readonlyStats.find(r=>r.key==='项目测试客户');assert.equal(totals.hours,2.5);assert.equal(totals.received,130000)
  const output=await a.get('/api/oa/projects/pages/projects/export?word='+encodeURIComponent(title));assert.equal(output.status,200);assert.equal(Buffer.from(await output.arrayBuffer()).subarray(0,2).toString(),'PK')
  for(const stage of stages)await run('完成阶段',stage.id)
  await run('申请结项',project.id,{note:'剩余 200 元按合同继续催收'})
  await approve(project.id);await run('确认结项',project.id);await run('项目归档',project.id,{location:'项目档案 A-01',handover:me})
  assert.equal((await mine(project.id)).status,'已归档')
  assert.equal(JSON.parse((await rows('projectArchives'))[0].data.manifest).length,2)
  // Historical import rows may have no subject. Use the approved V2 intake from the business suite.
  const source=(await view()).store.rows.find(r=>r.kind==='intake' && r.title==='新版受案')
  assert.equal(source?.status,'办理中')
  assert.ok(source.data.caseNo)
  assert.equal(source.data.subject,'合同')
  const fromCase={caseId:source.id,title:'已立案案件转项目',client:source.data.client,scope:source.data.subject,type:'争议解决',start:date,due:date,lead:me,team,budget:'0'}
  await run('建立项目',undefined,fromCase);await run('建立项目',undefined,fromCase,a,false)
  await run('上传版本',doc.id,{edition:'定稿',materials:final},a,false)
})
