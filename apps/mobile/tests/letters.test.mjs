import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from '../../web/node_modules/vite/dist/node/index.js'

const vite=await createServer({root:fileURLToPath(new URL('../../',import.meta.url)),configFile:false,
  server:{middlewareMode:true,watch:null,hmr:false,ws:false},logLevel:'error'})
after(()=>vite.close())
const { attachmentKeys, submittedSource }=await vite.ssrLoadModule('/mobile/src/business.ts')
const { draftValues }=await vite.ssrLoadModule('/mobile/src/office.ts')
const { letterChange, letterFieldShown, letterRecipientState }=await vite.ssrLoadModule('/web/src/domain/officeLetter.ts')

test('手机开函按刑事案件带入律师和委托人，切换法律帮助隐藏不适用项',()=>{
  const lawyer={id:'l1',kind:'people',title:'张律师',data:{phone:'13800000001'}}
  const record={id:'c1',kind:'intake',data:{type:'刑事',lawyer:'l1',defendant:'张某',client:'张甲',subject:'盗窃罪'}}
  const s={rows:[lawyer,record]}
  const values=draftValues(s,lawyer,'letters')
  assert.equal(values.letterFormat,'')
  assert.equal(values.representedParty,'')
  values.caseId=record.id
  Object.assign(values,letterChange(s,values,'caseId'))
  assert.equal(values.letterFormat,'刑事一般格式')
  assert.equal(values.suspect,'张某')
  assert.equal(values.principal,'张甲')
  assert.equal(values.letterLawyer,lawyer.title)
  assert.equal(values.lawyerPhone,lawyer.data.phone)
  values.letterFormat='法律帮助固定格式'
  Object.assign(values,letterChange(s,values,'letterFormat'))
  assert.equal(values.recipient,'')
  s.firmProfile={aidCourt:'测试区人民法院'}
  Object.assign(values,letterChange(s,values,'letterFormat'))
  assert.equal(values.recipient,'测试区人民法院')
  values.recipient='另一区人民法院'
  Object.assign(values,letterChange(s,values,'letterFormat'))
  assert.equal(values.recipient,'另一区人民法院')
  for (const key of ['principal','secondLawyer','secondPhone','materials','plaintiff'])
    assert.equal(letterFieldShown(key,values.letterFormat,false,true),false)
})

test('法律帮助改为其他函类、格式或上传原件时，清除自动带入的法院，保留手填单位',()=>{
  const court='示例区人民法院'
  const s={rows:[],firmProfile:{aidCourt:court}}
  for (const [key,next] of [['type','律师函'],['documentMode','上传原件'],['letterFormat','刑事一般格式']]) {
    for (const entered of ['',court,'另一人民法院']) {
      const values={type:'案件公函',documentMode:'模板生成',recipient:entered}
      const state=letterRecipientState(s,values)
      values.letterFormat='法律帮助固定格式'
      Object.assign(values,letterChange(s,values,'letterFormat',state))
      assert.equal(values.recipient,entered || court)
      values[key]=next
      Object.assign(values,letterChange(s,values,key,state))
      assert.equal(values.recipient,entered)
    }
  }
  const draft={type:'案件公函',documentMode:'模板生成',letterFormat:'法律帮助固定格式',recipient:court}
  const state=letterRecipientState(s,draft)
  draft.recipient='手动修改人民法院'
  draft.type='会见函'
  Object.assign(draft,letterChange(s,draft,'type',state))
  assert.equal(draft.recipient,'手动修改人民法院')
})

test('普通模板终审后显示新生成的原件与盖章件，不将其他轮次的附件带入旧快照',()=>{
  const task={kind:'tasks',data:{instanceId:'one',snapshot:JSON.stringify({documentMode:'模板生成',materials:''})}}
  const record={kind:'letters',data:{instanceId:'one',documentMode:'模板生成',materials:'律师函.docx~file',stampedFile:'律师函.pdf~signed'}}
  assert.deepEqual(attachmentKeys({rows:[]},submittedSource(task,record),false),[record.data.materials,record.data.stampedFile])
  record.data.instanceId='two'
  assert.deepEqual(attachmentKeys({rows:[]},submittedSource(task,record),false),[])
})

test('手机审批详情展示终审生成的原件和盖章件，保留提交时的正文和快照',()=>{
  const task={kind:'tasks',data:{snapshot:JSON.stringify({letterBody:'提交时正文',materials:''})}}
  const materials='公函.docx~original', stampedFile='公函.pdf~stamped'
  const record={kind:'letters',data:{materials,stampedFile,letterNo:'律刑字（2026）第001号',letterDate:'2026-12-18'}}
  const detail=submittedSource(task,record)
  assert.equal(detail.data.letterBody,'提交时正文')
  assert.equal(detail.data.letterNo,record.data.letterNo)
  assert.deepEqual(attachmentKeys({rows:[]},detail,false),[materials,stampedFile])
  assert.equal(JSON.parse(task.data.snapshot).materials,'')
})
