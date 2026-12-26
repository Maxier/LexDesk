import assert from 'node:assert/strict'
import { before, test } from 'node:test'
import { randomUUID } from 'node:crypto'
import { strFromU8, unzipSync } from '../apps/web/node_modules/fflate/esm/index.mjs'
import { placeOpinion } from '../apps/web/src/domain/opinion.ts'
import { sampleContract } from './pdf-fixture.mjs'
import { login } from './session.mjs'

assert.equal(process.env.LEXDESK_URL, 'http://127.0.0.7:5177', 'Requires the isolated -Concurrency suite')
const users = []
const roleId = randomUUID()
const size = 10
const today = new Date().toLocaleDateString('sv-SE')
let admin
function check(response, status = 200) {
  return response.text().then(text => {
    assert.equal(response.status, status, text.slice(0, 300))
    return text ? JSON.parse(text) : undefined
  })
}
const get = async (actor, path) => check(await actor.get(path))
const post = async (actor, path, body, method='POST', status=200) => check(await actor.write(path,method,body),status)
const rows = async (actor=admin) => (await get(actor,'/api/oa/workspace')).store.rows
const record = async id => (await rows()).find(r=>r.id===id)
const inbox = actor => get(actor,'/api/oa/approval/pages/pending')
const taskFor = async (actor,id) => (await inbox(actor)).find(t=>t.data.source===id)
const pathFor = module => '/api/oa/'+module+'/commands'
const action = (id,action='通过',values={note:'并发验收'}) => ({type:'action',id,action,values})
const save = (kind,values,send=true) => ({type:'save',kind,values,send})
const command = (actor,module,command,status=204) => post(actor,pathFor(module),{requestId:randomUUID(),command},'POST',status)
async function upload(actor,name,bytes,type) {
  const file = new FormData()
  file.append('file',new Blob([bytes],{type}),name)
  return (await post(actor,'/api/oa/attachments',file)).key
}
async function publish(business,properties={},options={}) {
  const path = '/api/config/flows/'+randomUUID()
  const nodes = [
    {id:'start',kind:'start',label:'提交',x:0,y:0},
    {id:'review',kind:'approval',label:business+'审核',x:200,y:0,roleId,candidateScope:'firm',approvalMode:'any',excludeApplicant:true,...properties},
    {id:'end',kind:'end',label:'完成',x:400,y:0},
  ]
  const edges = [{source:'start',target:'review',branch:''},{source:'review',target:'end',branch:''}]
  const graph = {business,nodes,edges,...options}
  const draft = await post(admin,path,{name:business+'并发验证'+path.slice(-6),graph,revision:0},'PUT')
  return post(admin,path+'/publish',{revision:draft.revision,activate:true})
}

before(async () => {
  admin = await login('admin',process.env.LEXDESK_CONFIG_TEST_A)
  const staff = await get(admin,'/api/config/people')
  const department = staff.departments[0].id
  const profiles = []
  for (let i=0;i<size;i++) {
    const id = randomUUID()
    const profile = {
      username:'load.'+String(i+1).padStart(2,'0'),displayName:'测试经办人'+(i+1),enabled:true,revision:0,
      departmentIds:[department],roleIds:['lawyer','reviewer','admin','finance'],accountRoleIds:[],password:randomUUID(),
    }
    await post(admin,'/api/config/people/'+id,profile,'PUT')
    profiles.push({...profile,id})
  }
  await post(admin,'/api/config/roles/'+roleId,{
    name:'十人办理岗',enabled:true,permissions:[],directoryScope:'firm',memberIds:profiles.map(p=>p.id),revision:0,
  },'PUT')
  users.push(...await Promise.all(profiles.map(async profile=>{
    const actor = await login(profile.username,profile.password)
    const me = await get(actor,'/api/auth/me')
    assert.equal(me.id,profile.id)
    return {...actor,id:me.id}
  })))
  assert.equal(new Set(users.map(u=>u.id)).size,size)
})

// Prepare each user's anti-forgery token first, then launch every write without an intervening await.
async function batch(label, prepare, winners=size, accepted=[204], blocked=[400,409], checkRejection) {
  const startFns = await Promise.all(users.map(prepare))
  const start = performance.now()
  const jobs = startFns.map(async (send,i) => {
    const response = await send()
    const text = await response.text()
    return {i,status:response.status,ms:Math.round(performance.now()-start),text:text.slice(0,330)}
  })
  const spread = Math.round(performance.now()-start)
  const done = await Promise.allSettled(jobs)
  const results = done.map(r=>r.status==='fulfilled' ? r.value : {status:0,text:String(r.reason)})
  const counts = {}
  for (const r of results) counts[r.status]=(counts[r.status]||0)+1
  const times = results.map(r=>r.ms).sort((a,b)=>a-b)
  const success = results.filter(r=>accepted.includes(r.status))
  console.log('BATCH '+JSON.stringify({label,accounts:size,spread,counts,success:success.length,median:times[4],max:times.at(-1)}))
  const errors = results.filter(r=>!accepted.includes(r.status))
  assert.equal(success.length,winners,label+' '+JSON.stringify(errors.slice(0,3)))
  for (const failure of errors) {
    if (checkRejection && checkRejection(failure,success)) continue
    assert.ok(blocked.includes(failure.status),JSON.stringify(failure))
  }
  return success
}
const batchCommands = (label,module,build,winners) => batch(label,(user,i) =>
  user.prepareWrite(pathFor(module),'POST',{requestId:randomUUID(),command:build(user,i)}),winners)
const locate = async (kind,prefix) => {
  const items = (await rows()).filter(r=>r.kind===kind && r.title.startsWith(prefix)).sort((a,b)=>a.title.localeCompare(b.title))
  assert.equal(items.length,size)
  return items
}
const letter = (title,who) => ({
  title,type:'案件公函',path:'历史案件',proof:'案卷',oldNo:'QA-'+who,documentMode:'模板生成',
  party:who,letterLawyer:'甲律师',lawyerPhone:'13800000001',copies:'1',due:'2099-01-01',sealMode:'线下用印',
  recipient:'测试公安局',suspect:who,principal:'家属'+who,cause:'涉嫌盗窃罪',letterFormat:'刑事一般格式',
})
const attachment = async key => {
  const res = await admin.get('/api/oa/attachments/'+key.split('~')[1])
  assert.equal(res.status,200)
  return new Uint8Array(await res.arrayBuffer())
}
const sourceByTitle = async (kind,title) => (await rows()).find(r=>r.kind===kind && r.title===title)
async function sampleSeal() {
  const sealId = randomUUID()
  const library = '/api/oa/letters/seal-library/'+sealId
  const form = new FormData()
  for (const [k,v] of Object.entries({revision:0,name:'并发测试章',category:'律所公章',enabled:true})) form.append(k,String(v))
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAMCAYAAABr5z2BAAAAIklEQVR4nGO8w8VxgoECwESJ5lEDIICJgULANGoAA8VhAABaRwHOSPT30gAAAABJRU5ErkJggg==','base64')
  form.append('image',new Blob([png],{type:'image/png'}),'测试图形.png')
  const seal = await post(admin,library,form,'PUT')
  await post(admin,library+'/opinion',{revision:seal.revision,selected:true},'PUT',204)
  return sealId
}
let sealId
const checkStamp = async key => {
  assert.match(key,/已盖章\.pdf~/)
  const content=Buffer.from(await attachment(key)).toString('latin1')
  assert.match(content,/^%PDF-/)
  assert.match(content,/\/Subtype\s*\/Image/)
}
async function crossApprove(requests,label) {
  const tasks = await Promise.all(users.map((u,i)=>taskFor(u,requests[(i+1)%size].id)))
  assert.ok(tasks.every(t=>t?.data.engine==='flowable'))
  return batchCommands(label,'approval',(u,i)=>action(tasks[i].id))
}

test('十个独立账号同时保存受案，同一年同一案类连续取号',async()=>{
  const prefix = '并发民事受案'
  await batchCommands('十人受案取号','cases',(u,i)=>save('intake',{title:prefix+i,type:'民事'},false))
  const drafts = await Promise.all(users.map(async (u,i)=>(await rows(u)).find(r=>r.kind==='intake' && r.title===prefix+i)))
  assert.equal(new Set(drafts.map(d=>d.owner)).size,size)
  assert.deepEqual(drafts.map(d=>d.data.intakeNo).sort(),drafts.map((d,i)=>
    '（'+d.date.slice(0,4)+'）律民代字第'+String(i+1).padStart(3,'0')+'号'))
})

test('受案取号后事务被中止，自动重试及重复提交仍只生成一份草稿',async()=>{
  const user = users[0]
  const title = '并发回滚受案'
  const body = {requestId:randomUUID(),command:save('intake',{title,type:'刑事'},false)}
  for (let n=0;n<2;n++) await post(user,pathFor('cases'),body,'POST',204)
  const drafts = (await rows(user)).filter(r=>r.kind==='intake' && r.title===title)
  assert.equal(drafts.length,1)
  assert.equal(drafts[0].data.intakeNo,'（'+drafts[0].date.slice(0,4)+'）律刑代字第001号')
})

test('十名律师分别上传合同、同时送审，交叉批准后各案沿用受案编号',async()=>{
  await publish('受案')
  const prefix='批量送审受案'
  const files=await Promise.all(users.map((u,i)=>upload(u,'委托合同'+i+'.txt','合成合同'+i,'text/plain')))
  await batchCommands('十人受案送审','cases',(u,i)=>save('intake',{
    title:prefix+i,type:'民事',lawyer:u.id,client:'独立测试客户'+i,opponent:'测试对方'+i,subject:'买卖合同纠纷',
    feeType:'固定收费',amount:'1800',signed:today,interview:today,applied:today,contractFiles:files[i],feeBasis:'合同约定',
  }))
  const pending=await locate('intake',prefix)
  assert.equal(new Set(pending.map(r=>r.data.intakeNo)).size,size)
  for(const [i,r] of pending.entries()){
    assert.equal(r.status,'审批中')
    assert.equal(r.owner,users[i].id)
    assert.equal(r.data.contractFiles,files[i])
    assert.ok(!r.data.caseNo)
  }
  await crossApprove(pending,'十人交叉批准受案')
  for(const [i,r] of (await locate('intake',prefix)).entries()){
    assert.equal(r.status,'办理中')
    assert.equal(r.data.caseNo,pending[i].data.intakeNo)
  }
})

test('十人交叉办理十份开函，公函号、原件正文及签发结果分别对应',async()=>{
  await publish('开函')
  const prefix = '并发公函'
  await batchCommands('十人申请开函','letters',(u,i)=>save('letters',letter(prefix+i,'当事人'+i)))
  const pending = await locate('letters',prefix)
  for (const [i,r] of pending.entries()) {
    assert.equal(r.owner,users[i].id)
    assert.ok(!r.data.letterNo && !r.data.materials)
  }
  const tasks = await Promise.all(users.map((u,i)=>taskFor(u,pending[(i+1)%size].id)))
  for (const [i,t] of tasks.entries()) {
    assert.equal(t.data.candidateIds.split('、').length,size-1)
    assert.ok(!t.data.candidateIds.includes(users[(i+1)%size].id))
  }
  await batchCommands('十人交叉终审出函','approval',(u,i)=>action(tasks[i].id))
  const issued = await locate('letters',prefix)
  assert.equal(new Set(issued.map(r=>r.data.materials)).size,size)
  assert.deepEqual(issued.map(r=>r.data.letterNo).sort(),issued.map((r,i)=>
    '律刑字（'+r.data.letterDate.slice(0,4)+'）第'+String(i+1).padStart(3,'0')+'号'))
  for (const [i,r] of issued.entries()) {
    assert.equal(r.status,'待签发')
    const xml = strFromU8(unzipSync(await attachment(r.data.materials))['word/document.xml'])
    assert.ok(xml.includes(r.data.letterNo) && xml.includes('当事人'+i+'涉嫌盗窃罪'))
  }
  await batchCommands('十人登记签发','letters',(u,i)=>action(issued[i].id,'登记签发'))
  for (const r of await locate('letters',prefix)) {
    assert.equal(r.status,'已签发')
    assert.equal(r.data.issuedNo,r.data.letterNo)
  }
})

test('十人抢同一个开函待办和同一份签发，两个节点分别仅一次生效',async()=>{
  const title='单一公函'
  await command(admin,'letters',save('letters',letter(title,'测试人')))
  const request=(await rows()).find(r=>r.kind==='letters' && r.title===title)
  const task=await taskFor(users[0],request.id)
  assert.equal(task.data.candidateIds.split('、').length,size)
  await batchCommands('同一公函抢审','approval',()=>action(task.id),1)
  const approved=await record(request.id)
  assert.equal(approved.status,'待签发')
  assert.ok(approved.data.letterNo && approved.data.materials)
  await batchCommands('同一公函抢签发','letters',()=>action(request.id,'登记签发'),1)
  const final=await record(request.id)
  assert.equal(final.status,'已签发')
  assert.equal(final.data.issuedNo,approved.data.letterNo)
  assert.equal(final.data.materials,approved.data.materials)
})

test('十人同时审批同一份合同审查意见书，仅终审胜出者生成盖章件',async()=>{
  await publish('合同审查意见书')
  sealId=await sampleSeal()
  const title='单一意见书'
  const original=sampleContract()
  const materials=await upload(admin,title+'.pdf',original,'application/pdf')
  const preview=await post(admin,'/api/oa/letters/opinions/preview',{source:materials,page:2})
  assert.equal(preview.sealId,sealId)
  const placement=JSON.stringify(placeOpinion(materials,preview,.4,.5))
  await command(admin,'letters',save('opinions',{title,materials,recipient:'测试收件人',placement}))
  const request=await sourceByTitle('opinions',title)
  assert.ok(!request.data.stampedFile)
  const task=await taskFor(users[0],request.id)
  const [winner]=await batchCommands('同一份意见书终审自动盖章','approval',()=>action(task.id),1)
  const issued=await record(request.id)
  assert.equal(issued.status,'已签发')
  assert.equal(issued.data.reviewedBy,users[winner.i].id)
  assert.deepEqual(Buffer.from(await attachment(materials)),original)
  await checkStamp(issued.data.stampedFile)
})

test('十人分别发起合同用章、交叉审批、实际生成十份盖章 PDF 并签发',async()=>{
  await publish('用章')
  const title='签发编号规则'
  await command(admin,'settings',save('rules',{title,type:'函号',value:'测试函',applies:'全所',effective:'2000-01-01'},false))
  await command(admin,'settings',action((await sourceByTitle('rules',title)).id,'发布版本'))
  const prefix='十份用章申请'
  const original=sampleContract()
  const materials=await Promise.all(users.map((u,i)=>upload(u,'用章委托合同'+i+'.pdf',original,'application/pdf')))
  await batchCommands('十人提交用章','letters',(u,i)=>save('seals',{
    title:prefix+i,type:'合同',seal:'律所公章',sealMode:'图片盖章',recipient:'收件人'+i,copies:'1',materials:materials[i],
  }))
  const requests=await locate('seals',prefix)
  await crossApprove(requests,'十人交叉审批合同用章')
  const endpoint = i=>'/api/oa/letters/seals/'+requests[i].id+'/stamp'
  const seals=await get(users[0],'/api/oa/letters/seal-library?record='+requests[0].id)
  const {revision}=seals.find(s=>s.id===sealId)
  const placement=i=>({sealId,revision,position:{page:1+i%2,left:.25,top:.5,width:.2}})
  const outputs=await batch('十份合同图片盖章',(u,i)=>u.prepareWrite(endpoint(i),'POST',placement(i)),size,[200])
  const files=outputs.map(r=>JSON.parse(r.text).key)
  assert.equal(new Set(files).size,size)
  const register=(i,j=i)=>action(requests[i].id,'登记签发',{stampSource:materials[i],stampedFile:files[j]})
  await command(users[0],'letters',register(0,1),403)
  await batchCommands('十份盖章合同登记签发','letters',(u,i)=>register(i))
  const issued = await locate('seals',prefix)
  assert.equal(new Set(issued.map(r=>r.data.issuedNo)).size, size)
  for(const [i,r] of issued.entries()){
    assert.equal(r.status,'已签发')
    assert.equal(r.data.materials,materials[i])
    assert.equal(r.data.stampedFile,files[i])
    assert.equal(r.data.usedSealName,'并发测试章')
    await checkStamp(r.data.stampedFile)
    assert.deepEqual(Buffer.from(await attachment(materials[i])),original)
  }
  await batch('已签发合同禁止再次盖章',(u,i)=>u.prepareWrite(endpoint(i),'POST',placement(i)),0,[200],[400,403])
})

const officeRequest = title=>save('office',{type:'外勤',title,day:today,content:'测试外勤'})
test('全员会签十人同时签署，最后一人办理后才结束',async()=>{
  await publish('日常申请',{approvalMode:'all'})
  const title='十人全员会签'
  await command(admin,'office',officeRequest(title))
  const request=await sourceByTitle('office',title)
  const task=await taskFor(users[0],request.id)
  assert.equal(task.data.candidateIds.split('、').length,size)
  await batchCommands('十人同时会签','approval',()=>action(task.id))
  assert.equal((await record(request.id)).status,'已通过')
  assert.ok((await Promise.all(users.map(u=>taskFor(u,request.id)))).every(t=>!t))
})

test('十人同时审批同一报销并竞争付款，不重复登记凭证',async()=>{
  await publish('报销')
  const title='同一笔报销'
  const materials=await upload(admin,'凭证.txt','测试收据','text/plain')
  await command(admin,'finance',save('expenses',{title,type:'差旅',amount:'88.66',materials}))
  const request=await sourceByTitle('expenses',title)
  const task=await taskFor(users[0],request.id)
  await batchCommands('十人审批同一报销','approval',()=>action(task.id),1)
  assert.equal((await record(request.id)).status,'待付款')
  const [winner]=await batchCommands('十人登记同一付款','finance',(u,i)=>action(request.id,'登记付款',{voucher:'QA-PAY-'+i}),1)
  const paid=await record(request.id)
  assert.equal(paid.status,'已付款')
  assert.equal(paid.data.voucher,'QA-PAY-'+winner.i)
  assert.equal(Number(paid.data.amount),88.66)
})

test('历史退押单补正、审批、付款失败后重试、十人结清余款及防重复退押',async()=>{
  await publish('退押')
  const id='legacy-refund'
  assert.equal((await record(id)).status,'待补正')
  await command(admin,'finance',action(id,'提交审批'))
  const returned=await taskFor(users[0],id)
  assert.equal(returned.data.process,'退押')
  await command(users[0],'approval',action(returned.id,'退补'))
  assert.equal((await record(id)).status,'待补正')
  await command(admin,'finance',action(id,'提交审批'))
  const task=await taskFor(users[0],id)
  assert.notEqual(task.data.instanceId,returned.data.instanceId)
  await batchCommands('历史退押单抢审','approval',()=>action(task.id),1)
  assert.equal((await record(id)).status,'待付款')
  const remaining=i=>action('legacy-held','结清历史押金',{depositType:'公函押金',voucher:'REST-'+i})
  await command(users[0],'finance',remaining(0),400)
  await command(users[0],'finance',action(id,'付款失败',{voucher:'测试退票'}))
  const failed=await record(id)
  assert.equal(failed.status,'付款待核')
  assert.ok(!failed.data.voucher && !failed.data.paidDay)
  await batchCommands('历史退押十人登记退款','finance',(u,i)=>action(id,'登记付款',{voucher:'LEGACY-'+i}),1)
  assert.equal((await record(id)).status,'已退款')
  await batchCommands('历史押金余额同时结清','finance',(u,i)=>remaining(i),1)
  const refunds=(await rows()).filter(r=>r.kind==='deposits' && r.caseId==='legacy-held' && r.status==='已退款')
  assert.deepEqual(refunds.map(r=>Number(r.data.amount)).sort(),[100,400])
  await command(users[0],'finance',remaining(0),400)
})

test('十人对同一个开函待办同时选择通过、拒绝和退补，仅保留胜出的决定',async()=>{
  const title='意见冲突公函'
  await command(admin,'letters',save('letters',letter(title,'冲突测试')))
  const request=await sourceByTitle('letters',title)
  const task=await taskFor(users[0],request.id)
  const choices=['拒绝','退补','通过']
  // All ten users can act before the race. A returned draft immediately becomes
  // private, so later participants can lose visibility as well as editability.
  for (const candidate of await Promise.all(users.map(u=>taskFor(u,request.id)))) assert.equal(candidate?.id,task.id)
  const [winner]=await batch('同一待办通过拒绝退补竞争',(user,i)=>
    user.prepareWrite(pathFor('approval'),'POST',{requestId:randomUUID(),command:action(task.id,choices[i%3])}),
    1,[204],[400,409],(failure,[won])=>choices[won.i%3]==='退补' &&
      failure.status===403 && JSON.parse(failure.text).message==='无权办理该任务')
  const outcome=await record(request.id)
  assert.equal(outcome.status,['已拒绝','待补正','待签发'][winner.i%3])
  assert.equal(Boolean(outcome.data.letterNo),winner.i%3===2)
  assert.equal(Boolean(outcome.data.materials),winner.i%3===2)
})

test('同一人十次重发一个提交编号，只创建一个开函申请及一个工作流',async()=>{
  const title='同一请求十次重发'
  const request={requestId:randomUUID(),command:save('letters',letter(title,'重试测试'))}
  const send=await admin.prepareWrite(pathFor('letters'),'POST',request)
  const replies=await Promise.all(Array.from({length:size},()=>send()))
  assert.ok(replies.every(r=>r.status===204))
  const requests=(await rows()).filter(r=>r.kind==='letters' && r.title===title)
  assert.equal(requests.length,1)
  const tasks=(await inbox(users[0])).filter(t=>t.data.source===requests[0].id)
  assert.equal(tasks.length,1)
  await command(admin,'approval',action(tasks[0].id,'撤回'))
  assert.equal((await record(requests[0].id)).status,'已撤回')
})

test('十人并发更改同一客户电话，防止旧值互相覆盖',async()=>{
  const title='十人电话冲突'
  await command(admin,'clients',save('clients',{title,type:'单位',phone:'13800000000'},false))
  const customer=await sourceByTitle('clients',title)
  const [winner]=await batchCommands('十人修改同一客户字段','clients',(u,i)=>({
    type:'save',kind:'clients',id:customer.id,original:{phone:'13800000000'},values:{phone:'1380000001'+i},
  }),1)
  assert.equal((await record(customer.id)).data.phone,'1380000001'+winner.i)
})

test('十个账号按相同自定义格式受案和开函，全所不重号且原件与签发一致',async()=>{
  const parameters=JSON.stringify({
    code:'诉',yearFormat:'YY',width:5,start:501,reset:'yearly',pattern:'{律所前缀}~{业务代字}〔{年份}〕第{流水号}号',
  })
  for (const [type,applies] of [['案号','民事受案'],['函号','刑事公函']]) {
    const title='跨业务统一格式'+applies
    await command(admin,'settings',save('rules',{title,type,value:'测试律',applies,parameters,effective:'2000-01-01'},false))
    await command(admin,'settings',action((await sourceByTitle('rules',title)).id,'发布版本'))
  }
  const expected=(date,i)=>'测试律~诉〔'+date.slice(2,4)+'〕第'+String(501+i).padStart(5,'0')+'号'
  const prefix='同格式受案'
  await batchCommands('十人自定义受案取号','cases',(u,i)=>save('intake',{title:prefix+i,type:'民事'},false))
  const drafts=await Promise.all(users.map(async (u,i)=>(await rows(u)).find(r=>r.kind==='intake' && r.title===prefix+i)))
  const intakeNos=drafts.map(r=>r.data.intakeNo)
  assert.deepEqual([...intakeNos].sort(),drafts.map((r,i)=>expected(r.date,i)))
  const letters='同格式开函'
  await batchCommands('十人自定义开函','letters',(u,i)=>save('letters',letter(letters+i,'委托人'+i)))
  await crossApprove(await locate('letters',letters),'十人自定义开函终审')
  const issued=await locate('letters',letters)
  const letterNos=issued.map(r=>r.data.letterNo)
  assert.equal(new Set([...intakeNos,...letterNos]).size,2*size)
  assert.deepEqual([...letterNos].sort(),issued.map((r,i)=>expected(r.data.letterDate,i+size)))
  for (const r of issued) {
    assert.match(r.data.materials,/^测试律_诉[^~、]+\.docx~[\da-f-]+$/)
    const xml=strFromU8(unzipSync(await attachment(r.data.materials))['word/document.xml'])
    assert.ok(xml.includes(r.data.letterNo))
  }
  await batchCommands('十人自定义公函登记签发','letters',(u,i)=>action(issued[i].id,'登记签发'))
  assert.deepEqual((await locate('letters',letters)).map(r=>r.data.issuedNo),letterNos)
})

test('会签末位人员停用，已签人员不能代签，改派替班人员后才能办结',async()=>{
  const title='会签末位改派'
  await command(admin,'office',officeRequest(title))
  const request=await sourceByTitle('office',title)
  const task=await taskFor(users[0],request.id)
  const origin=users.at(-1)
  for (const actor of users.slice(0,-1)) await command(actor,'approval',action(task.id))
  assert.equal((await record(request.id)).status,'审批中')
  const last=await taskFor(origin,request.id)
  assert.equal(last.data.candidateIds,origin.id)
  await command(users[0],'approval',action(task.id),400)
  const relief=await login('lawyer.b',process.env.LEXDESK_CONFIG_TEST_B)
  const substitute=(await get(relief,'/api/auth/me')).id
  const path='/api/config/people/'+origin.id
  const person=await get(admin,path)
  await post(admin,path,{...person,enabled:false},'PUT')
  assert.equal((await origin.get('/api/auth/me')).status,401)
  const rolePath='/api/config/roles/'+roleId
  const role=await get(admin,rolePath)
  await post(admin,rolePath,{...role,memberIds:[...users.slice(0,-1).map(u=>u.id),substitute]},'PUT')
  const assign=person=>action(task.id,'改派',{person,from:origin.id,note:'末位会签人员停用'})
  await command(admin,'approval',assign(users[0].id),400)
  await command(admin,'approval',assign(substitute))
  const pending=await taskFor(relief,request.id)
  assert.equal(pending.data.engineTaskId,task.data.engineTaskId)
  assert.equal(pending.data.candidateIds,substitute)
  await command(relief,'approval',action(task.id))
  assert.equal((await record(request.id)).status,'已通过')
})
