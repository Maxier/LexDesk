import assert from 'node:assert/strict'
import { test, after } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from '../../web/node_modules/vite/dist/node/index.js'
import { placeOpinion, readPosition, matchesPreview } from '../../web/src/domain/opinion.ts'

const preview = { page:2, pages:2, pageHash:'1'.repeat(64), sealId:'00000000-0000-0000-0000-000000000001',
  revision:1, width:.2, height:.15 }
const source='原件.docx~original'
test('意见书定位限制在纸面内，换页、换章、换原件或版面改变后须再次确认',()=>{
  const pos=placeOpinion(source,preview,-1,2)
  assert.equal(pos.left,0)
  assert.equal(pos.top,.85)
  assert.ok(matchesPreview(pos,preview))
  for (const change of [{page:1},{revision:2},{pageHash:'2'.repeat(64)},{height:.18}]) {
    assert.equal(matchesPreview(pos,{...preview,...change}),false)
  }
  assert.equal(readPosition(JSON.stringify(pos),'新原件.pdf~new'),null)
  for (const change of [{top:1},{left:-.1},{revision:0},{page:0},{width:0},{pageHash:''}]) {
    assert.equal(readPosition(JSON.stringify({...pos,...change}),source),null)
  }
})

const vite=await createServer({root:fileURLToPath(new URL('../../',import.meta.url)),configFile:false,
  server:{middlewareMode:true,watch:null,hmr:false,ws:false},logLevel:'error'})
after(()=>vite.close())
const { attachmentKeys, detailFields, submittedSource }=await vite.ssrLoadModule('/mobile/src/business.ts')
const { launches }=await vite.ssrLoadModule('/mobile/src/office.ts')
const { seed }=await vite.ssrLoadModule('/web/src/demo/seed.ts')
const { allowed, get }=await vite.ssrLoadModule('/web/src/domain/model.ts')

test('移动端提供独立申请入口，并在原提交快照旁展示新生成的 PDF',()=>{
  const s=seed()
  assert.equal(launches.opinions,'合同审查意见书')
  assert.equal(allowed(s,get(s,'p2'),'opinions','编辑'),true)
  assert.ok(!get(s,'opinionReviewer').data.members)
  const snapshot={recipient:'客户',materials:source,placement:JSON.stringify(placeOpinion(source,preview))}
  const task={kind:'tasks',data:{snapshot:JSON.stringify(snapshot)}}
  const stampedFile='原件-已盖章.pdf~issued'
  const record={kind:'opinions',data:{...snapshot,stampedFile}}
  const detail=submittedSource(task,record)
  assert.deepEqual(attachmentKeys(s,detail,false),[source,stampedFile])
  assert.ok(!detailFields(s,detail).some(item=>item.key==='placement'))
  assert.equal(JSON.parse(task.data.snapshot).stampedFile,undefined)
})

test('终审核对金额与首函核验结果在当前轮次可见，历史快照保持原样',async()=>{
  const s=seed()
  const {moduleFor}=await vite.ssrLoadModule('/mobile/src/business.ts')
  const {draftValues,choices}=await vite.ssrLoadModule('/mobile/src/office.ts')
  const p=get(s,'p2')
  for(const key of ['closing','archives','files'])assert.ok(launches[key])
  assert.equal(moduleFor('closing'),'cases')
  assert.equal(moduleFor('loans'),'archives')
  assert.equal(launches.loans,'借阅申请')
  assert.ok(!choices(s,p,{type:'case'},{},'loans').some(c=>c.value==='case0'))
  const archived=get(s,'case0')
  archived.status='已归档'
  assert.ok(choices(s,p,{type:'case'},{},'loans').some(c=>c.value==='case0'))
  archived.status='办理中'
  assert.equal(moduleFor('archives'),'archives')
  assert.equal(draftValues(s,p,'closing').type,'解除委托')
  assert.equal(draftValues(s,p,'files').carrier,'纸质')
  const draft=draftValues(s,p,'archives')
  assert.equal(draft.handover,p.id)
  assert.ok(!choices(s,p,{type:'case'},draft,'archives').some(c=>c.value==='case0'))
  const row={kind:'closing',data:{instanceId:'new',financeCheckedBy:'p5',financeReceived:'800.00',refundPaid:'200.00'}}
  const task={kind:'tasks',data:{instanceId:'new',snapshot:'{"type":"解除委托"}'}}
  const fields=detailFields(s,submittedSource(task,row))
  assert.ok(fields.some(f=>f.key==='refundPaid'&&f.value.includes('200')))
  assert.ok(fields.some(f=>f.key==='financeCheckedBy'&&f.value===get(s,'p5').title))
  task.data.instanceId='old'
  assert.equal(submittedSource(task,row).data.refundPaid,undefined)
  const letter={kind:'letters',data:{instanceId:'new',depositCheckedBy:'p5',verifiedDeposit:'500.00',letterDeposit:'已交'}}
  task.data.snapshot=JSON.stringify({letterDeposit:'待核押',verifiedDeposit:'0.00'})
  assert.equal(submittedSource(task,letter).data.letterDeposit,'待核押')
  task.data.instanceId='new'
  assert.equal(submittedSource(task,letter).data.letterDeposit,'已交')
  assert.equal(submittedSource(task,letter).data.verifiedDeposit,'500.00')
  letter.data.letterDeposit='免交'
  letter.data.verifiedDeposit='0.00'
  assert.equal(submittedSource(task,letter).data.letterDeposit,'免交')
  assert.equal(JSON.parse(task.data.snapshot).letterDeposit,'待核押')
})

test('意见书审批前核查相对方，命中时须人工处置，终审产生独立编号',async()=>{
  const {save,submit,of,review}=await vite.ssrLoadModule('/web/src/domain/model.ts')
  const s=seed(),p=get(s,'p2'),approver=get(s,'p6')
  approver.data.roles+='、opinionReviewer'
  const r=save(s,p,'opinions',{title:'意见书',materials:source,placement:JSON.stringify(placeOpinion(source,preview)),recipient:'收件公司',opposingName:get(s,'case0').data.client})
  submit(s,p,r)
  const task=of(s,'tasks').find(t=>t.data.source===r.id)
  assert.equal(r.data.conflictFlag,'需复核')
  assert.throws(()=>review(s,approver,task,'通过',{}),/处置/)
  assert.ok(!r.data.issuedNo)
  review(s,approver,task,'通过',{disposition:'排除同名或误判',note:'核对主体登记信息'})
  assert.match(r.data.issuedNo,/^审意〔\d{4}〕\d{4}号$/)
  assert.equal(r.status,'已签发')
})

test('关联顾问单位仅允许可见且有效的合同，纸质卷宗无需上传附件',async()=>{
  const {save,submit}=await vite.ssrLoadModule('/web/src/domain/model.ts')
  const {choices}=await vite.ssrLoadModule('/mobile/src/office.ts')
  const s=seed(),p=get(s,'p1'),a=get(s,'adv1')
  const values={title:'律师函',type:'律师函',recipient:'测试机构',copies:'1',materials:source,seal:'律所公章',adviserId:a.id}
  const candidates=()=>choices(s,p,{type:'adviser'},values,'seals')
  assert.ok(candidates().some(c=>c.value===a.id))
  const r=save(s,p,'seals',values)
  a.data.end='2001-01-01'
  assert.ok(!candidates().some(c=>c.value===a.id))
  assert.throws(()=>submit(s,p,r),/顾问单位/)
  a.data.end='2099-01-01'
  submit(s,p,r)
  assert.ok(r.data.conflictCheckedAt)
  const file=save(s,p,'files',{caseId:'case0',title:'办结报告',category:'办结报告',carrier:'纸质',location:'柜一'})
  assert.equal(file.status,'已入卷')
  assert.ok(!file.data.materials)
})
