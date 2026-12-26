import assert from 'node:assert/strict'
import { before, test } from 'node:test'
import { randomUUID } from 'node:crypto'
import { strFromU8, strToU8, unzipSync, zipSync } from '../apps/web/node_modules/fflate/esm/index.mjs'
import { login } from './session.mjs'

// Only the runner's disposable firm may receive the test workflow and postings.
assert.equal(process.env.LEXDESK_URL,'http://127.0.0.5:5177')
let applicant,reviewer
const read=async(response,status=200)=>{
  const text=await response.text()
  assert.equal(response.status,status,text.slice(0,300))
  return text ? JSON.parse(text) : null
}
const write=async(actor,module,command,status=204,requestId=randomUUID())=>
  read(await actor.write('/api/oa/'+module+'/commands','POST',{requestId,command}),status)
const records=async()=> (await read(await applicant.get('/api/oa/workspace'))).store.rows
const record=async id=>(await records()).find(row=>row.id===id)
before(async()=>{
  applicant=await login('admin',process.env.LEXDESK_CONFIG_TEST_A)
  reviewer=await login('lawyer.b',process.env.LEXDESK_CONFIG_TEST_B)
})

test('客户并发编辑合并不同字段，拒绝用旧版本覆盖同一字段',async()=>{
  const title='并发客户-'+randomUUID()
  await write(applicant,'clients',{type:'save',kind:'clients',values:{title,type:'单位'}})
  const {id}=(await records()).find(r=>r.title===title)
  const edit=(values,status)=>write(applicant,'clients',{type:'save',kind:'clients',id,values,original:{title,phone:''}},status)
  await edit({title:'客户甲'})
  await edit({phone:'13800000001'})
  const fault=await edit({title:'客户乙'},400)
  assert.match(fault.message,/已被修改/)
  const saved=await record(id)
  assert.equal(saved.title,'客户甲')
  assert.equal(saved.data.phone,'13800000001')
})

const profilePath='/api/oa/settings/firm-profile'
const firm={name:'知微律师事务所',shortName:'知微',numberPrefix:'知微律',aidCourt:'示例区人民法院',
  province:'浙江省',city:'杭州市',address:'示范路88号',calculatorRegion:'auto'}
function settings(revision,values={}) {
  const form=new FormData()
  for (const [key,value] of Object.entries({...firm,revision,...values})) form.append(key,value)
  return form
}
test('律所基础信息校验授权、模板、并发版本与全所可见性', async()=>{
  const url=profilePath+'/templates/civil'
  assert.equal((await reviewer.get(url)).status,403)
  await read(await reviewer.write(profilePath,'POST',settings(0)),403)
  await read(await applicant.write(profilePath,'POST',settings(0,{name:' 律所 '})),400)
  await read(await applicant.write(profilePath,'POST',settings(0,{numberPrefix:'../'})),400)
  await read(await applicant.write(profilePath,'POST',settings(0,{aidCourt:'某公司'})),400)
  const response=await applicant.get(url+'?standard=true')
  assert.equal(response.status,200)
  const parts=unzipSync(new Uint8Array(await response.arrayBuffer()))
  const doc=strFromU8(parts['word/document.xml'])
  assert.ok(doc.includes('{{firmName}}'))
  const upload=text=>{
    const form=settings(0)
    parts['word/document.xml']=strToU8(text)
    form.append('civil',new Blob([zipSync(parts)]),'民事自定义.docx')
    return form
  }
  await read(await applicant.write(profilePath,'POST',upload(doc.replace('{{body}}','缺少正文'))),400)
  await read(await applicant.write(profilePath,'POST',upload(doc.replace('{{body}}','{{body}}{{address}}'))),400)
  const root = parts['_rels/.rels']
  delete parts['_rels/.rels']
  await read(await applicant.write(profilePath,'POST',upload(doc)),400)
  parts['_rels/.rels']=root
  const custom=doc.replace('{{number}}','测试版式{{num</w:t></w:r><w:r><w:t>ber}}')
  const saved=await read(await applicant.write(profilePath,'POST',upload(custom)))
  assert.equal(saved.revision,1)
  await read(await applicant.write(profilePath,'POST',settings(0)),409)
  const view=await read(await reviewer.get('/api/oa/workspace'))
  assert.equal(view.firmName,firm.name)
  assert.equal(view.store.firmProfile.templates,undefined)
  assert.equal(view.store.firmProfile.revision,undefined)
  for(const [key,value] of Object.entries(firm)) assert.equal(view.store.firmProfile[key],value)
  const current=await applicant.get(url)
  assert.equal(current.status,200)
  assert.equal(strFromU8(unzipSync(new Uint8Array(await current.arrayBuffer()))['word/document.xml']),custom)
})

test('受案按民、刑、行独立编号，草稿重存不换号，其他附件不能替代合同',async()=>{
  const file=new FormData()
  file.append('file',new Blob(['QA']),'委托合同.txt')
  const key=(await read(await applicant.write('/api/oa/attachments','POST',file))).key
  const user=await read(await applicant.get('/api/auth/me'))
  const date=new Date().toISOString().slice(0,10)
  const business={title:'仅其他附件',type:'民事',lawyer:user.id,client:'甲',opponent:'乙',subject:'合同纠纷',
    feeType:'固定收费',amount:'1000',feeBasis:'合约',signed:date,applied:date,interview:date,otherFiles:key}
  const denied=await write(applicant,'cases',{type:'save',kind:'intake',send:true,values:business},400)
  assert.match(denied.message,/合同附件/)
  assert.ok(!(await records()).some(r=>r.title===business.title))
  for (const [type,code] of [['民事','民'],['刑事','刑'],['行政','行']]) {
    const title=type+'受案编号检查'
    await write(applicant,'cases',{type:'save',kind:'intake',values:{title,type,contractFiles:key}})
    const row=(await records()).find(r=>r.title===title)
    assert.equal(row.data.intakeNo,'（'+row.date.slice(0,4)+'）'+firm.numberPrefix+code+'代字第001号')
    await write(applicant,'cases',{type:'save',kind:'intake',id:row.id,original:{title},values:{title:title+'修改'}})
    assert.equal((await record(row.id)).data.intakeNo,row.data.intakeNo)
  }
})

test('公函两级审批、拒绝、重复终审及上传原件',async t=>{
  const roles=(await read(await applicant.get('/api/config/flows'))).roles
  const roleId=roles.find(r=>r.name==='受案审查员' && !r.businessKey).id
  const flow='/api/config/flows/'+randomUUID()
  const nodes=['start','first','final','end'].map((id,i)=>({id,x:i*220,y:0,
    label:['开始','初审','终审','结束'][i],...([1,2].includes(i)?{kind:'approval',roleId}:{kind:id})}))
  const edges=nodes.slice(1).map(({id},i)=>({source:nodes[i].id,target:id,branch:''}))
  const draft=await read(await applicant.write(flow,'PUT',{name:'公函验收',revision:0,graph:{business:'开函',nodes,edges}}))
  await read(await applicant.write(flow+'/publish','POST',{revision:draft.revision,activate:true}))
  const base={type:'案件公函',path:'历史案件',proof:'原始卷宗',oldNo:'QA-001',documentMode:'模板生成',
    party:'甲某',letterLawyer:'乙某',lawyerPhone:'13800000001',copies:'1',due:'2099-01-01',sealMode:'线下用印',
    recipient:'示例市公安局',suspect:'甲某',principal:'张某',cause:'涉嫌盗窃罪',letterFormat:'刑事一般格式'}
  const submit=async values=>{
    const title='开函-'+randomUUID()
    await write(applicant,'letters',{type:'save',kind:'letters',send:true,values:{...base,...values,title}})
    const request=(await records()).find(r=>r.kind==='letters' && r.title===title)
    assert.equal(request.status,'审批中')
    return request
  }
  const decide=async (id,action,step,replay=false)=>{
    const tasks=await read(await reviewer.get('/api/oa/approval/pages/pending'))
    const task=tasks.find(r=>r.data.source===id)
    assert.ok(task,'未找到开函申请的待办 '+id)
    assert.equal(task.data.node,step)
    const command={type:'action',id:task.id,action,values:{note:'检查申请资料'}}
    const requestId=randomUUID()
    await write(reviewer,'approval',command,204,requestId)
    const data=(await record(id)).data
    if (replay) {
      await write(reviewer,'approval',command,204,requestId)
      const again=(await record(id)).data
      assert.equal(again.letterNo,data.letterNo)
      assert.equal(again.materials,data.materials)
    }
    return data
  }
  await t.test('拒绝后不编号、不出函',async()=>{
    const rejected=await submit({})
    const data=await decide(rejected.id,'拒绝','初审')
    assert.ok(!data.letterNo && !data.materials)
    assert.equal((await record(rejected.id)).status,'已拒绝')
  })
  for (const [format,fields,number,expected] of [
    ['民事一般格式',{recipient:'示例区人民法院：',representedParty:'原告',plaintiff:'甲某',defendingParty:'A&B公司',cause:'合同纠纷',secondLawyer:'丙某',secondPhone:'13800000002'},'民001','甲某诉A&amp;B公司合同纠纷一案，现原告甲某委托本所乙某、丙某律师'],
    ['刑事一般格式',{},'刑001','贵局受理的犯罪嫌疑人甲某涉嫌盗窃罪一案，现其家属张某委托本所乙某律师'],
    ['法律帮助固定格式',{recipient:'',secondLawyer:'隐藏律师',secondPhone:'123'},'刑002','被告人甲某涉嫌盗窃罪一案，依据贵院提供法律帮助的通知，现指派本所乙某律师'],
  ]) await t.test(format+'终审生成唯一原件并沿用公函号',async part=>{
    const request=await submit({...fields,letterFormat:format})
    assert.ok(!request.data.materials && !request.data.letterNo)
    const pending=await decide(request.id,'通过','初审')
    assert.ok(!pending.materials && !pending.letterNo)
    const issued=await decide(request.id,'通过','终审',true)
    assert.equal((await record(request.id)).status,'待签发')
    assert.ok(!issued.issuedNo)
    assert.equal(issued.letterNo,firm.numberPrefix+number[0]+'字（'+issued.letterDate.slice(0,4)+'）第'+number.slice(1)+'号')
    assert.equal(issued.letterFirmName,firm.name)
    assert.equal(issued.letterAddress,firm.address)
    if(number==='刑002') assert.equal(issued.recipient,firm.aidCourt)
    const path='/api/oa/attachments/'+issued.materials.split('~')[1]
    const word=await applicant.get(path)
    assert.equal(word.status,200)
    const bytes=new Uint8Array(await word.arrayBuffer())
    const xml=strFromU8(unzipSync(bytes)['word/document.xml'])
    for(const value of [issued.letterNo,issued.recipient+'：',expected,'13800000001',firm.name,firm.address]) assert.ok(xml.includes(value),value)
    assert.equal(xml.includes('测试版式'),number==='民001')
    assert.doesNotMatch(xml,/\{\{|罪罪|隐藏律师|：：/)
    assert.equal(xml.match(/律师电话/g)?.length,number[0]==='民'?2:1)
    if (number==='刑002') await part.test('公函 Word 转 PDF 再转可编辑 Word，转换结果仅申请人可下载',async()=>{
      const endpoint='/api/oa/work/conversions'
      const convert=async (bytes,name)=>{
        const form=new FormData()
        form.append('file',new Blob([bytes]),name)
        const result=await read(await applicant.write(endpoint,'POST',form))
        assert.equal(result.error,null)
        const url=endpoint+'/'+result.id+'/file'
        assert.equal((await reviewer.get(url)).status,404)
        const response=await applicant.get(url)
        assert.equal(response.status,200)
        return new Uint8Array(await response.arrayBuffer())
      }
      const pdf=await convert(bytes,'法律帮助.docx')
      assert.equal(strFromU8(pdf.slice(0,5)),'%PDF-')
      const editable=await convert(pdf,'法律帮助.pdf')
      const content=strFromU8(unzipSync(editable)['word/document.xml']).replace(/<[^>]+>|\s/g,'')
      for (const fragment of [firm.name,'法律帮助','13800000001']) assert.ok(content.includes(fragment),fragment)
    })
    await write(applicant,'letters',{type:'action',id:request.id,action:'登记签发'})
    assert.equal((await record(request.id)).data.issuedNo,issued.letterNo)
  })
  await t.test('普通会见函不依赖客户端传原件，终审服务生成所名和模板正文，签发前不分配函号',async()=>{
    const r=await submit({type:'会见函',recipient:'示例看守所',documentMode:undefined,letterFormat:'',materials:''})
    assert.equal(r.data.documentMode,'模板生成')
    assert.ok(!r.data.materials)
    await decide(r.id,'通过','初审')
    const issued=await decide(r.id,'通过','终审',true)
    assert.equal(issued.letterFirmName,firm.name)
    assert.ok(!issued.letterNo && !issued.issuedNo)
    assert.match(issued.materials,/\.docx~/)
    const original=await applicant.get('/api/oa/attachments/'+issued.materials.split('~')[1])
    assert.equal(original.status,200)
    const doc=strFromU8(unzipSync(new Uint8Array(await original.arrayBuffer()))['word/document.xml'])
    for(const part of [firm.name,'示例看守所','会见函','申请会见当事人',r.title,r.data.party]) assert.ok(doc.includes(part),part)
  })
  await t.test('更名换前缀并恢复内置模板，不改历史函件也不重置流水号',async()=>{
    const old=(await records()).find(r=>r.kind==='letters' && r.data.letterNo?.includes('民字'))
    const ordinary=await submit({type:'律师函',recipient:'甲 & 乙',letterFormat:'',materials:''})
    await decide(ordinary.id,'通过','初审')
    const form=settings(1,{numberPrefix:'新律',name:'新名称律师事务所',address:''})
    form.append('reset','civil')
    await read(await applicant.write(profilePath,'POST',form))
    const approved=await decide(ordinary.id,'通过','终审')
    assert.equal(approved.letterFirmName,firm.name)
    assert.equal(approved.template,ordinary.data.template)
    const file=await applicant.get('/api/oa/attachments/'+approved.materials.split('~')[1])
    const text=strFromU8(unzipSync(new Uint8Array(await file.arrayBuffer()))['word/document.xml'])
    assert.ok(text.includes(firm.name) && text.includes('甲 &amp; 乙') && text.includes(ordinary.data.template))
    assert.doesNotMatch(text,/新名称律师事务所/)
    const prior=await record(old.id)
    assert.equal(prior.data.letterFirmName,firm.name)
    assert.equal(prior.data.materials,old.data.materials)
    assert.equal(prior.data.letterNo,old.data.letterNo)
    const next=await submit({letterFormat:'民事一般格式',recipient:'示例法院',representedParty:'原告',plaintiff:'甲某',defendingParty:'乙某',cause:'合同纠纷'})
    await decide(next.id,'通过','初审')
    const data=await decide(next.id,'通过','终审')
    assert.match(data.letterNo,/^新律民字（[0-9]{4}）第002号$/)
    const word=await applicant.get('/api/oa/attachments/'+data.materials.split('~')[1])
    const xml=strFromU8(unzipSync(new Uint8Array(await word.arrayBuffer()))['word/document.xml'])
    assert.match(xml,/新名称律师事务所/)
    assert.doesNotMatch(xml,/测试版式|送达地址|知微/)
  })
  await t.test('申请上传原件时保留原文件',async()=>{
    const file=new FormData()
    file.append('file',new Blob(['手工文件']),'函件.txt')
    const materials=(await read(await applicant.write('/api/oa/attachments','POST',file))).key
    const request=await submit({materials,documentMode:'上传原件'})
    await decide(request.id,'通过','初审')
    const data=await decide(request.id,'通过','终审')
    assert.equal(data.materials,materials)
    assert.ok(!data.letterNo)
  })
})
