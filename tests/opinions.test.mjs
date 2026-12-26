import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { login } from './session.mjs'
import { exerciseBranches } from './approval-branches.mjs'
import { placeOpinion } from '../apps/web/src/domain/opinion.ts'
import { zipSync, strToU8 } from '../apps/web/node_modules/fflate/esm/index.mjs'

import { sampleContract } from './pdf-fixture.mjs'

function sampleDocx() {
  return zipSync({
    '[Content_Types].xml': strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
    '_rels/.rels': strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
    'word/document.xml': strToU8('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>TEST ONLY</w:t></w:r></w:p></w:body></w:document>')
  })
}

test('意见书使用系统内置审批，最终通过后自动生成盖章 PDF', async t => {
  const a = await login('admin', process.env.LEXDESK_CONFIG_TEST_A),
    b = await login('lawyer.b', process.env.LEXDESK_CONFIG_TEST_B)
  const expect = async (res, status = 200) => {
    const raw = await res.text()
    assert.equal(res.status, status, raw.slice(0, 500))
    return raw ? JSON.parse(raw) : undefined
  }
  const view = async (u) => expect(await u.get('/api/oa/workspace'))

  const other = (await expect(await b.get('/api/auth/me'))).id
  const apply = async (u, module, cmd, status = 204) => {
    const request = { requestId: randomUUID(), command: cmd }
    return expect(await u.write('/api/oa/' + module + '/commands', 'POST', request), status)
  }

  const upload = async (name, contents = 'QA', type = 'text/plain') => {
    const data = new FormData()
    data.append('file', new Blob([contents], { type }), name)
    return (await expect(await a.write('/api/oa/attachments', 'POST', data))).key
  }

  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAMCAYAAABr5z2BAAAAIklEQVR4nGO8w8VxgoECwESJ5lEDIICJgULANGoAA8VhAABaRwHOSPT30gAAAABJRU5ErkJggg==','base64')
  const library = '/api/oa/letters/seal-library', sealId = randomUUID()
  const sealForm = (revision, name, category, enabled, bytes) => {
    const form = new FormData()
    for (const [k,v] of Object.entries({revision,name,category,enabled})) form.append(k,String(v))
    if (bytes) form.append('image',new Blob([bytes],{type:'image/png'}),'样章.png')
    return form
  }
  const createSeal = (name, kind, bytes=png) => sealForm(0,name,kind,true,bytes)

  const endpoint=library+'/'+sealId
  const select = (revision,selected=true) => expectSelect(a,revision,selected,204)
  const expectSelect = async (user,revision,selected,status) =>
    expect(await user.write(endpoint+'/opinion','PUT',{revision,selected}),status)
  const preview = async (u, source, page=0, record, status=200) =>
    expect(await u.write('/api/oa/letters/opinions/preview','POST',{source,page,record}),status)
  const role = randomUUID(), flow = '/api/config/flows/' + randomUUID()
  await expect(await a.write('/api/config/roles/' + role,'PUT',{
    name:'测试意见书审批岗',enabled:true,permissions:[],directoryScope:'firm',memberIds:[other],revision:0,
  }))
  let flowRevision = 0
  async function publish(extra = false) {
    const node = (id,kind,label,properties={}) => ({id,kind,label,x:0,y:0,...properties})
    const approval = (id,label) => node(id,'approval',label,{roleId:role})
    const edge = (source,target,branch='') => ({source,target,branch})
    const nodes = [node('start','start','开始'),approval('review','初审'),node('end','end','结束')]
    let edges = [edge('start','review'),edge('review','end')]
    if (extra) {
      nodes.push(approval('final','终审'),node('condition','condition','金额判断',{field:'amount',value:'0',operator:'eq'}))
      edges = [edge('start','review'),edge('review','condition'),edge('condition','final','yes'),edge('condition','end','no'),edge('final','end')]
    }
    const draft = await expect(await a.write(flow,'PUT',{
      name:'合同审查意见书流程',revision:flowRevision,graph:{business:'合同审查意见书',nodes,edges},
    }))
    const published = await expect(await a.write(flow + '/publish','POST',{revision:draft.revision,activate:true}))
    flowRevision = published.revision
  }
  const original=await upload('测试意见书.pdf',sampleContract(),'application/pdf')
  await preview(a,original,0,undefined,400)
  const seal = await expect(await a.write(endpoint,'PUT',createSeal('测试图形','律所公章')))
  await expectSelect(b,seal.revision,true,403)
  await select(seal.revision)
  const last = await preview(a,original)
  assert.equal(last.page,2)
  assert.equal(last.pages,2)
  assert.equal(last.sealId,sealId)
  const first = await preview(a,original,1)
  assert.equal(first.page,1)
  const values = {title:'测试意见书',recipient:'测试',materials:original,placement:JSON.stringify(placeOpinion(original,first,.4,.5))}
  const submit = async (values,status=204,id) => {
    const current=id && await row(id)
    const original=current && {...current.data,title:current.title}
    return apply(a,'letters',{type:'save',kind:'opinions',id,original,values,send:true},status)
  }
  const pending = async () => (await expect(await b.get('/api/oa/approval/pages/pending'))).find(t=>t.data.process==='合同审查意见书')
  const row = async id => (await view(a)).store.rows.find(r=>r.id===id)
  const act = (u,id,action,status=204) => apply(u,'approval',{type:'action',id,action,values:{note:'测试'}},status)
  assert.match(JSON.stringify(await submit(values,400)),/发布.*流程/)
  await publish()
  await t.test('意见书撤回、退补、重新提交、拒绝均不提前生成盖章件',async()=>{
    const draft = {...values,title:'意见书退出分支'}
    await submit(draft)
    const source = (await pending()).data.source
    await exerciseBranches(a,b,source,()=>submit(draft,204,source))
  })
  assert.match(JSON.stringify(await submit({...values,placement:''},400)),/位置/)
  const changedPage = {...placeOpinion(original,first),pageHash:'0'.repeat(64)}
  await submit({...values,placement:JSON.stringify(changedPage)})
  const invalid = await pending()
  await act(b,invalid.id,'通过',400)
  assert.equal((await row(invalid.data.source)).status,'审批中')
  await act(b,invalid.id,'拒绝')
  assert.ok(!(await row(invalid.data.source)).data.stampedFile)
  await submit(values)
  const task=await pending()
  assert.ok(task)
  assert.equal(task.data.engine,'flowable')
  assert.equal(task.data.node,'初审')
  const id=task.data.source
  assert.equal((await row(id)).status,'审批中')
  assert.equal((await preview(b,original,1,id)).page,1)
  assert.equal((await b.get(endpoint+'/image?revision='+first.revision)).status,403)
  await act(a,task.id,'通过',400)
  await act(b,task.id,'退补')
  assert.ok(!(await row(id)).data.stampedFile)
  await submit(values,204,id)
  await select(first.revision,false)
  await act(b,task.id,'通过',409)
  assert.equal((await row(id)).status,'审批中')
  await act(b,task.id,'退补')
  await select(first.revision+1)
  await submit(values,409,id)
  const pos=placeOpinion(original,await preview(a,original,1),.4,.5)
  await submit({...values,placement:JSON.stringify(pos)},204,id)
  async function verify(task) {
    const decision={requestId:randomUUID(),command:{type:'action',id:task.id,action:'通过'}}
    for (let attempt=0;attempt<2;attempt++) await expect(await b.write('/api/oa/approval/commands','POST',decision),204)
    const issued=await row(task.data.source)
    assert.equal(issued.status,'已签发')
    assert.match(issued.data.stampedFile,/已盖章\.pdf~/)
    const res=await a.get('/api/oa/attachments/'+issued.data.stampedFile.split('~')[1])
    assert.equal(res.status,200)
    const pdf=Buffer.from(await res.arrayBuffer()).toString('latin1')
    assert.match(pdf,/^%PDF-/)
    assert.match(pdf,/\/Subtype\s*\/Image/)
    assert.equal(issued.data.reviewedBy,other)
    assert.equal(await pending(),undefined)
    return pdf
  }
  const pdf=await verify(task)
  // 200 x 300 pt page, centre (40%, 50%), test image 16:12, capped to 45% width.
  assert.match(pdf,/90\s+0\s+0\s+67\.5\s+35\s+116\.25\s+cm/)
  const word=await upload('测试.docx',sampleDocx())
  const p=await preview(a,word)
  assert.equal(p.page,1)
  await publish(true)
  await submit({...values,title:'Word 测试',materials:word,placement:JSON.stringify(placeOpinion(word,p))})
  const review=await pending()
  const firstDecision={requestId:randomUUID(),command:{type:'action',id:review.id,action:'通过'}}
  for (let attempt=0;attempt<2;attempt++) await expect(await b.write('/api/oa/approval/commands','POST',firstDecision),204)
  const next=await pending()
  assert.equal(next.data.node,'终审')
  const unissued = await row(review.data.source)
  assert.equal(unissued.status,'审批中')
  assert.ok(!unissued.data.stampedFile)
  assert.ok(!unissued.data.issuedDay)
  await verify(next)
})
