import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from '../../web/node_modules/vite/dist/node/index.js'

const vite=await createServer({root:fileURLToPath(new URL('../../',import.meta.url)),configFile:false,
  server:{middlewareMode:true,watch:null,hmr:false,ws:false},logLevel:'error'})
after(()=>vite.close())
const { attachmentKeys, submittedSource }=await vite.ssrLoadModule('/mobile/src/business.ts')
const { draftValues }=await vite.ssrLoadModule('/mobile/src/office.ts')
const { letterChange, letterFieldShown }=await vite.ssrLoadModule('/web/src/domain/officeLetter.ts')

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
