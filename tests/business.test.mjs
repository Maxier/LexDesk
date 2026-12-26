import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { strFromU8, unzipSync } from '../apps/web/node_modules/fflate/esm/index.mjs'
import { businessDiagram } from '../apps/web/src/config/businessDiagram.ts'
import { login } from './session.mjs'
import { exerciseBranches } from './approval-branches.mjs'
import { fillWorkbook } from './ledger-workbook.mjs'

import { sampleContract } from './pdf-fixture.mjs'

const base = process.env.LEXDESK_URL
const modules = {
  work: 'home messages calendar tools',
  cases: 'intake conflicts cases closing',
  clients: 'clients advisers services',
  approval: 'launch pending initiated handled exceptions',
  letters: 'letters opinions seals issued sealLibrary',
  projects: 'projects projectTasks projectStats',
  finance: 'contracts receipts invoices deposits expenses shares',
  archives: 'files archives archived loans',
  office: 'directory notices library office',
  reports: 'firmAnalytics lawyerAnalytics business financial',
  settings: 'people departments roles permissions flows forms dictionaries rules imports audit',
}
test('真实账号通过 API 办理受案、收款、开函、归档、退押和借阅，并验证全部工作区页面', async t => {
  assert.equal((await fetch(base + '/api/oa/workspace')).status, 401)
  const a = await login('admin', process.env.LEXDESK_CONFIG_TEST_A),
    b = await login('lawyer.b', process.env.LEXDESK_CONFIG_TEST_B)
  const expect = async (res, status = 200) => {
    const raw = await res.text()
    assert.equal(res.status, status, raw.slice(0, 500))
    return raw ? JSON.parse(raw) : undefined
  }
  const view = async (u) => expect(await u.get('/api/oa/workspace'))
  const flowTemplate = (await expect(await a.get('/api/config/flows'))).flows.find(f=>f.name==='受案审批')
  const pathToFlow = '/api/config/flows/' + flowTemplate.id
  const draft = await expect(await a.get(pathToFlow))
  const graph = draft.graph
  const review = graph.nodes.find(n => n.kind === 'approval')
  graph.nodes.push({ ...review, id:'fees', label:'收费复核', x:450, y:170 },
    {id:'amount',label:'金额分支',kind:'condition',x:390,y:70,field:'amount',operator:'gte',value:'2000'})
  graph.edges.find(e => e.source === review.id).target = 'amount'
  graph.edges.push({source:'amount',target:'fees',branch:'yes'},{source:'amount',target:'end',branch:'no'},
    {source:'fees',target:'end',branch:''})
  const draft1 = await expect(await a.write(pathToFlow,'PUT',{name:draft.name,revision:draft.revision,graph}))
  const version1 = await expect(await a.write(pathToFlow+'/publish','POST',{revision:draft1.revision,intake:true}))
  const first = await view(a),
    me = (await expect(await a.get('/api/auth/me'))).id,
    other = (await expect(await b.get('/api/auth/me'))).id
  const team = first.store.rows.find((r) => r.id === me).data.teams.split('、')[0]
  assert.equal(first.store.rows.filter((r) => r.kind === 'intake').length, 0)
  const apply = async (u, module, cmd, status = 204) => {
    const request = { requestId: randomUUID(), command: cmd }
    return expect(await u.write('/api/oa/' + module + '/commands', 'POST', request), status)
  }
  const page = async (u, module, key) => expect(await u.get('/api/oa/' + module + '/pages/' + key))
  const branchCases = new Map([
    ['代理公函','开函'],['案件归档','归档'],['查阅纸卷','借阅'],['外勤申请','日常申请'],
    ['合同用印验证','用章'],['服务费票据','开票'],['差旅费','报销'],['新版受案','受案'],
  ])
  const saved = async (u, module, kind, values, send = false) => {
    if (branchCases.has(values.title)) {
      const business = branchCases.get(values.title)
      branchCases.delete(values.title)
      await t.test(business + '撤回重提、退补重提、拒绝及旧待办保护', async () => {
        const title = '分支验证-' + business
        await apply(u,module,{type:'save',kind,send:true,values:{...values,title}})
        const source = (await view(u)).store.rows.find(r=>r.kind===kind && r.title===title)
        assert.ok(source)
        await exerciseBranches(u,b,source.id,()=>act(u,module,source,'提交审批'), row=>{
          if (kind==='intake') assert.ok(!row.data.caseNo)
          if (kind==='letters') assert.ok(!row.data.materials)
        })
      })
    }
    await apply(u, module, { type: 'save', kind, values, send })
    return (await view(u)).store.rows.find(
      (r) => r.kind === kind && (!values.title || r.title === values.title),
    )
  }
  const act = (u, module, r, action, values = {}) =>
    apply(u, module, { type: 'action', id: r.id, action, values })
  const approval = async (r, values = {}) => {
    let task = (await page(b, 'approval', 'pending')).find((t) => t.data.source === r.id)
    assert.ok(task, '审批候选人应有待办 ' + r.kind)
    assert.equal(task.data.engine,'flowable')
    assert.ok(task.data.instanceId)
    await act(b, 'approval', task, '通过', values)
  }
  for (const [module, keys] of Object.entries(modules))
    for (const key of keys.split(' ')) await page(a, module, key)
  assert.equal((await b.get('/api/oa/settings/pages/roles')).status, 403)
  assert.equal(Object.hasOwn(first, 'revision'), false)
  const path = '/api/oa/clients/commands',
    request = {
      requestId: randomUUID(),
      command: { type: 'save', kind: 'clients', values: { title: '测试委托人', type: '单位', team } },
    }
  assert.equal((await a.get(path, 'POST', request)).status, 400)
  await expect(await a.write(path, 'POST', request), 204)
  await expect(await a.write(path, 'POST', request), 204)
  // The same request ID must not accept a different command.
  assert.equal((await a.write(path, 'POST', {
    ...request, command: { ...request.command, values: { ...request.command.values, title: '不得用同一编号修改内容' } },
  })).status, 409)
  assert.equal((await page(a, 'clients', 'clients')).length, 1)
  const upload = async (name, contents = 'QA', type = 'text/plain') => {
    const data = new FormData()
    data.append('file', new Blob([contents], { type }), name)
    return (await expect(await a.write('/api/oa/attachments', 'POST', data))).key
  }
  const key = await upload('委托合同.txt'),
    filePath = '/api/oa/attachments/' + key.split('~')[1]
  assert.equal((await b.get(filePath)).status, 404)
  const volume = sampleContract(320, 40000)
  assert.ok(volume.length > 10 * 1024 * 1024)
  const volumeKey = await upload('320页电子卷宗.pdf', volume, 'application/pdf')
  const volumeResponse = await a.get('/api/oa/attachments/' + volumeKey.split('~')[1])
  assert.equal(volumeResponse.status, 200)
  assert.deepEqual(Buffer.from(await volumeResponse.arrayBuffer()), volume)
  const hiddenFile = await upload('内部工作记录.txt')
  await apply(
    b,
    'cases',
    { type: 'save', kind: 'intake', values: { title: '非法附件引用', contractFiles: hiddenFile } },
    403,
  )
  const docs = [await upload('会见笔录.txt'), await upload('风险告知.txt')].join('、')
  const date = '2026-11-21'
  const intake = await saved(
    a,
    'cases',
    'intake',
    {
      title: '合同履行争议',
      type: '民事',
      client: '测试委托人',
      opponent: '另一主体',
      subject: '应收账款',
      lawyer: me,
      team,
      secret: '普通',
      feeType: '固定收费',
      amount: '2200',
      applied: date,
      signed: date,
      interview: date,
      contractFiles: key, otherFiles: docs,
      feeBasis: '按委托合同',
    },
    true,
  )
  assert.equal(intake.data.intakeNo,'（'+intake.date.slice(0,4)+'）律民代字第001号')
  assert.ok(!intake.data.caseNo)
  assert.equal(intake.data.contractFiles,key)
  assert.equal(intake.data.otherFiles,docs)
  assert.equal(intake.data.materials,key+'、'+docs)
  const running = (await page(a, 'approval', 'initiated')).find((r) => r.data.source === intake.id)
  const self = await a.write('/api/oa/approval/commands', 'POST', {
    requestId: randomUUID(),
    command: { type: 'action', id: running.id, action: '通过' },
  })
  assert.ok(self.status === 400 || self.status === 403)
  assert.equal(running.data.engine,'flowable')
  assert.ok(running.data.instanceId)
  assert.equal(running.data.node,review.label)
  assert.equal(running.data.candidateIds,other)
  // Publish a different path while V1 is running. Its high-value case must still visit fees.
  const draft2 = await expect(await a.write(pathToFlow,'PUT',{name:draft.name,revision:version1.revision,graph:{
    nodes:graph.nodes.filter(n=>!['fees','amount'].includes(n.id)),
    edges:[{source:'start',target:review.id,branch:''},{source:review.id,target:'end',branch:''}],
  }}))
  await expect(await a.write(pathToFlow+'/publish','POST',{revision:draft2.revision,intake:true}))
  await approval(intake)
  const second = (await page(b,'approval','pending')).find(t=>t.data.source===intake.id)
  assert.equal(second.data.version,String(version1.version))
  assert.equal(second.data.node,'收费复核')
  await approval(intake)
  assert.equal((await page(a, 'cases', 'cases'))[0].data.caseNo,intake.data.intakeNo)
  const draftPrefix = '受案并发校验'
  await Promise.all(Array.from({length: 8}, (_, i) => apply(i%2 ? a : b, 'cases', {
    type:'save', kind:'intake', values:{title:draftPrefix+i, type:'民事', team:i%2 ? team : ''},
  })))
  const drafts = (await Promise.all([a,b].map(async user => (await view(user)).store.rows
    .filter(row => row.kind === 'intake' && row.title.startsWith(draftPrefix))))).flat()
  assert.deepEqual(drafts.map(row => row.data.intakeNo).sort(), Array.from({length:8}, (_, i) =>
    '（'+intake.date.slice(0,4)+'）律民代字第00'+(i+2)+'号'))
  assert.ok(drafts.every(row => !row.data.caseNo))
  assert.equal((await b.get(filePath)).status, 200)
  await apply(a, 'cases', { type: 'check', values: { client: '另一主体', opponent: '测试委托人' } })
  assert.ok((await view(a)).store.rows.some((r) => r.kind === 'checks' && r.status === '需复核'))
  const caseId = intake.id
  // A clean firm does not inherit the pilot's numbering, deposit rules or flows.
  for (const [type,value] of [['函号','测试函'],['档号','测试档'],['首函押金','500'],['文书模板','测试文书']]) {
    const rule=await saved(a,'settings','rules',{title:'验收'+type,type,value,applies:'全所',effective:'2000-01-01'})
    await act(a,'settings',rule,'发布版本')
  }
  const contract = await saved(a, 'finance', 'contracts', {
    title: '委托合同',
    caseId,
    client: '测试委托人',
    feeType: '固定收费',
    amount: '2200',
    installment: '一期',
    due: date,
  })
  const transfer={title:'转账',caseId,payer:'测试委托人',amount:'2700',day:date,voucher:'P-001'}
  await apply(a,'finance',{type:'save',kind:'receipts',values:transfer},400)
  for (const id of ['admin', 'finance', 'archivist', 'lead']) {
    const role = (await view(a)).store.rows.find((r) => r.id === id)
    const { menus } = role.data
    await apply(a, 'settings', {
      type: 'save',
      kind: 'roles',
      id,
      // This issuer can use maintained seals on approved contracts but cannot administer the library.
      original:{menus,members:role.data.members || ''},
      values: { menus: id === 'admin' ? menus.split('、').filter(key=>key!=='sealLibrary').join('、') : menus,
        members:id==='finance' ? [me,other].join('、') : other },
    })
  }
  const configured = (await expect(await a.get('/api/config/flows'))).roles
  const receipt=await saved(a,'finance','receipts',transfer)
  await act(a, 'finance', receipt, '核销分摊', { contract: contract.id, fee: '2200', deposit: '500' })
  for (const [process,reviewer,nextRole] of [
    ['开函','admin'],['用章','admin'],['开票','finance'],['归档','admin'],
    ['报销','lead','finance'],['借阅','archivist'],['日常申请','lead'],['项目审批','lead'],
  ]) {
    const row={title:process+'审批流程',data:{process,reviewer,nextRole}}
    const path = '/api/config/flows/' + randomUUID()
    const graph = businessDiagram(row,configured)
    // The two test accounts belong to different teams. Explicitly design cross-team handling.
    for (const n of graph.nodes.filter(n=>n.kind==='approval')) n.candidateScope='firm'
    const draft = await expect(await a.write(path,'PUT',{name:row.title,revision:0,graph}))
    await expect(await a.write(path+'/publish','POST',{revision:draft.revision,activate:true}))
  }
  const letter = await saved(
    a,
    'letters',
    'letters',
    {
      title: '代理公函',
      caseId,
      path: '已登记案件',
      type: '案件公函',
      documentMode:'模板生成',letterFormat:'民事一般格式',
      representedParty:'原告',plaintiff:'测试委托人',defendingParty:'另一主体',cause:'买卖合同纠纷',
      letterLawyer:'甲律师',lawyerPhone:'13800000001',
      party: '测试委托人',
      recipient: '测试区人民法院',
      copies: '1',
      due: date,
    },
    true,
  )
  assert.ok(!letter.data.letterNo && !letter.data.materials)
  await approval(letter)
  const approvedLetter = (await view(a)).store.rows.find(r=>r.id===letter.id)
  assert.match(approvedLetter.data.letterNo,/^律民字（\d{4}）第\d{3,}号$/)
  assert.match(approvedLetter.data.materials,/民事一般格式\.docx~/)
  const word = await a.get('/api/oa/attachments/'+approvedLetter.data.materials.split('~')[1])
  assert.equal(word.status,200)
  const xml=strFromU8(unzipSync(new Uint8Array(await word.arrayBuffer()))['word/document.xml'])
  for (const fragment of [first.firmName,approvedLetter.data.letterNo,approvedLetter.data.letterBody,'测试区人民法院：','律师电话：13800000001。'])
    assert.ok(xml.includes(fragment),fragment)
  assert.doesNotMatch(xml,/送达地址/)
  assert.ok(xml.includes('贵院受理的测试委托人诉另一主体买卖合同纠纷一案，现原告测试委托人委托本所甲律师担任其诉讼代理人。'))
  assert.equal(xml.match(/律师电话/g)?.length,1)
  assert.doesNotMatch(xml,/\{\{/)
  await act(a, 'letters', letter, '登记签发')
  assert.equal((await page(a,'letters','issued')).find(r=>r.id===letter.id).data.issuedNo,approvedLetter.data.letterNo)
  await saved(a, 'cases', 'closing', {
    caseId,
    type: '正常结案',
    day: date,
    result: '调解结案',
    settlement: '费用已结',
  })
  const requiredCategories = '委托合同、办结报告、诉辩文书'
  const newArchiveRule = async (title,value) => {
    const rule = await saved(a,'settings','rules',{title,type:'归档材料',applies:'民事',value,effective:'2000-01-01'})
    await act(a,'settings',rule,'发布版本')
  }
  await newArchiveRule('民事归档目录',requiredCategories)
  for (const category of requiredCategories.split('、'))
    await saved(a, 'archives', 'files', {
      title: category,
      caseId,
      category,
      carrier: category === '办结报告' ? '纸质' : '纸电混合',
      ...(category !== '办结报告' ? { materials: category === '委托合同' ? key : volumeKey } : {}),
      location: 'A-01',
    })
  const archive = await saved(
    a,
    'archives',
    'archives',
    { title: '案件归档', caseId, location: 'A-01', handover: me, checklist: requiredCategories },
    true,
  )
  assert.equal(archive.data.requiredMaterials,requiredCategories)
  await newArchiveRule('新版民事目录','办结报告、调解书')
  await act(a,'finance',intake,'收取归档保证金',{amount:'125',voucher:'ARCH-001'})
  await approval(archive)
  const archiveStep = (action,values,status) => apply(b,'archives',{type:'action',id:archive.id,action,values},status)
  await archiveStep('财务完结归档',{voucher:'提前退款'},400)
  await archiveStep('确认收到纸质材料',{})
  await archiveStep('确认档案与领导签字',{check:'委托合同、办结报告',signer:'测试负责人'},400)
  await archiveStep('确认档案与领导签字',{check:requiredCategories,signer:'测试负责人'})
  const acceptedArchive = (await view(a)).store.rows.find(r=>r.id===archive.id)
  assert.equal(acceptedArchive.data.requiredMaterials,requiredCategories)
  const directory = JSON.parse(acceptedArchive.data.frozen)
  assert.deepEqual(directory.map(row=>row[2]).sort(),requiredCategories.split('、').sort())
  assert.ok(directory.every(([name,version,category,id])=>name===category && version==='1' && id))
  assert.equal(acceptedArchive.status,'待财务完结')
  const fundRequest={type:'save',kind:'deposits',send:true,values:{caseId,depositType:'归档保证金',amount:'125',account:'尾号8899'}}
  await apply(a,'finance',fundRequest,400)
  await apply(a,'finance',{...fundRequest,values:{...fundRequest.values,depositType:'公函押金'}},400)
  await archiveStep('财务完结归档',{},400)
  await archiveStep('财务完结归档',{voucher:'ARCH-PAY-001'})
  await archiveStep('财务完结归档',{voucher:'重复退款'},400)
  const refunds=(await view(a)).store.rows.filter(r=>r.kind==='deposits' && r.data.archiveId===archive.id)
  assert.deepEqual(refunds.map(r=>[r.data.depositType,Number(r.data.amount)]).sort(),[['公函押金',500],['归档保证金',125]])
  assert.ok(refunds.every(r=>r.status==='已退款' && r.data.voucher==='ARCH-PAY-001'))
  const loan = await saved(
    a,
    'archives',
    'loans',
    { title: '查阅纸卷', caseId, type: '纸卷借出', due: date, purpose: '复查' },
    true,
  )
  await approval(loan)
  await act(a, 'archives', loan, '归还')
  const selectedLoan=await saved(a,'archives','loans',{title:'指定材料阅卷',caseId,type:'电子阅卷',due:'2099-01-01',purpose:'复查指定材料',loanFiles:directory.find(row=>row[2]==='委托合同')[3]},true)
  await approval(selectedLoan)
  const selectedPath='/api/oa/archives/loans/'+selectedLoan.id+'/files'
  const selectedFiles=await expect(await a.get(selectedPath))
  assert.equal(selectedFiles.length,1)
  assert.equal(selectedFiles[0].documentTitle,'委托合同')
  const electronic = await saved(a, 'archives','loans',{title:'电子阅卷',caseId,type:'电子阅卷',due:'2099-01-01',purpose:'查阅附件'},true)
  const loanPath = '/api/oa/archives/loans/'+electronic.id+'/files'
  assert.equal((await a.get(loanPath)).status,404)
  await approval(electronic)
  const materials = await expect(await a.get(loanPath))
  assert.equal(materials.length,2)
  const excluded=materials.find(x=>x.attachmentId!==selectedFiles[0].attachmentId)
  assert.equal((await a.get(selectedPath+'/'+excluded.attachmentId)).status,404)
  const loanFile = loanPath+'/'+volumeKey.split('~')[1]
  assert.deepEqual(Buffer.from(await (await a.get(loanFile)).arrayBuffer()),volume)
  assert.equal((await a.get(loanFile)).status,200)
  assert.equal((await b.get(loanFile)).status,404)
  await act(a,'archives',electronic,'归还')
  assert.equal((await a.get(loanFile)).status,404)
  const report = await page(a, 'reports', 'financial')
  assert.equal(
    report['押金期末'].reduce((n, x) => n + x.value, 0),
    0,
  )
  assert.equal(report['律师费核销'][0].value, 220000)
  const calendar = await saved(a, 'work', 'calendar', {
    title: '庭期',
    type: '开庭',
    day: date,
    time: '09:00',
    endTime: '10:00',
    person: other,
    repeat: '不重复',
  })
  await saved(a, 'office', 'office', {
    title: '今日办案记录',
    type: '工作日志',
    team,
    day: date,
    content: '核实到账',
  })
  const office = await saved(a,'office','office',{title:'外勤申请',type:'外勤',day:date,team,content:'赴法院调卷'},true)
  await approval(office)
  const leaveValues={title:'跨日请假',type:'请假',team,day:date,leaveMode:'半天',leaveEnd:'2026-11-22',startSession:'下午',endSession:'上午',content:'事假'}
  const leave=await saved(a,'office','office',leaveValues,true)
  assert.equal(leave.data.leaveDuration,'1 天')
  await approval(leave)
  await apply(a,'office',{type:'save',kind:'office',values:{...leaveValues,leaveEnd:'2026-11-20'}},400)
  const hourly=await saved(a,'office','office',{...leaveValues,title:'小时请假',leaveMode:'按小时',leaveEnd:date,leaveStartTime:'09:15',leaveEndTime:'11:45'})
  assert.equal(hourly.data.leaveDuration,'2.5 小时')
  const logs=await expect(await a.get('/api/oa/office/pages/office/list?from='+date+'&to='+date+'&type='+encodeURIComponent('工作日志')))
  assert.equal(logs.total,1)
  assert.equal(logs.rows[0].title,'今日办案记录')
  for (let i = 0; i < 30; i++) {
    if ((await view(b)).store.rows.some((r) => r.kind === 'events' && r.data.source === calendar.id))
      break
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
  const event = (await view(b)).store.rows.find(
    (r) => r.kind === 'events' && r.data.source === calendar.id,
  )
  assert.ok(event, 'RabbitMQ 入站消息应已投递')
  await apply(b, 'work', { type: 'read', id: event.id })
  assert.ok((await view(b)).store.rows.find((r) => r.id === event.id).data.readers.includes(other))
  const dept = await saved(a, 'settings', 'departments', {
    title: '知识产权部',
    type: '部门',
    status: '启用',
    members: other,
  })
  const staff = await expect(await a.get('/api/config/people'))
  assert.ok(staff.departments.some((d) => d.id === dept.id))
  assert.ok(staff.people.find((p) => p.id === other).departmentIds.includes(dept.id))
  assert.equal((await view(b)).store.rows.find((r) => r.id === other).data.department, dept.id)
  const unit = await saved(a, 'settings', 'departments', {
    title: '新办案组',
    type: '办案团队',
    status: '启用',
  })
  await act(a, 'settings', unit, '删除')
  assert.ok(!(await expect(await a.get('/api/config/people'))).departments.some((d) => d.id === unit.id))
  const client = (await page(a, 'clients', 'clients'))[0]
  assert.equal(JSON.parse(intake.data.clientLinks)[0].id,client.id)
  const duplicate=await saved(a,'clients','clients',{title:client.title,type:'自然人',team,identity:'尾号0066'})
  const ambiguous=await saved(a,'cases','intake',{title:'同名待确认草稿',client:client.title})
  assert.equal(JSON.parse(ambiguous.data.clientLinks)[0].id,undefined)
  await apply(a,'cases',{type:'party',id:ambiguous.id,values:{role:'client',name:client.title,clientId:duplicate.id}})
  assert.equal(JSON.parse((await view(a)).store.rows.find(r=>r.id===ambiguous.id).data.clientLinks)[0].id,duplicate.id)
  await saved(a, 'clients', 'advisers', {
    title: '年度顾问服务',
    client: client.id,
    lawyer: me,
    team,
    start: date,
    signed: date,
    end: '2027-11-21',
    amount: '8000',
    exempt: '否',
  })
  await saved(a, 'clients', 'services', {
    title: '顾问回访',
    client: client.id,
    lawyer: me,
    type: '回访',
    day: date,
    nextDate: '2026-12-01',
  })
  const seal = await saved(
    a,
    'letters',
    'seals',
    {
      title: '盖章事项',
      caseId,
      type: '其他',
      seal: '律所公章',
      recipient: '委托人',
      copies: '1',
      materials: key,
    },
    true,
  )
  // A same-name client was deliberately added above. Both seal requests require
  // a documented review, just like the interactive approval form.
  const resolution={disposition:'排除同名或误判',note:'已核对本案委托人及同名客户的身份资料，确认主体不同'}
  await approval(seal,resolution)
  await act(a, 'letters', seal, '登记签发')

  const contractBytes = sampleContract()
  const originalKey = await upload('双页委托合同.pdf', contractBytes, 'application/pdf')
  const requestSeal = await saved(a, 'letters', 'seals', {
    title: '合同用印验证', caseId, type: '合同', seal: '律所公章', sealMode: '图片盖章',
    recipient: '委托人', copies: '1', materials: originalKey,
  }, true)
  const endpoint = '/api/oa/letters/seals/' + requestSeal.id
  assert.ok([400,403].includes((await a.get(endpoint + '/preview?page=1')).status))
  await approval(requestSeal,resolution)
  const queue = async () => (await expect(await a.get('/api/oa/letters/pages/issued/list?scope='+encodeURIComponent('待盖章')))).rows
  assert.ok((await queue()).some(row=>row.id===requestSeal.id))
  const preview = await a.get(endpoint + '/preview?page=2')
  assert.equal(preview.status, 200, preview.ok ? '' : await preview.text())
  assert.equal(preview.headers.get('X-Page-Count'), '2')
  assert.equal(Buffer.from(await preview.arrayBuffer()).subarray(1,4).toString(), 'PNG')
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAMCAYAAABr5z2BAAAAIklEQVR4nGO8w8VxgoECwESJ5lEDIICJgULANGoAA8VhAABaRwHOSPT30gAAAABJRU5ErkJggg==','base64')
  const library = '/api/oa/letters/seal-library', sealId = randomUUID()
  const sealForm = (revision, name, category, enabled, bytes) => {
    const form = new FormData()
    for (const [k,v] of Object.entries({revision,name,category,enabled})) form.append(k,String(v))
    if (bytes) form.append('image',new Blob([bytes],{type:'image/png'}),'样章.png')
    return form
  }
  const createSeal = (name, kind, bytes=png) => sealForm(0,name,kind,true,bytes)
  await expect(await b.get(library),403)
  await expect(await b.write(library+'/'+sealId,'PUT',createSeal('未授权印章','律所公章')),403)
  await expect(await a.write(library+'/'+sealId,'PUT',createSeal('损坏的图片','律所公章',Buffer.from('invalid'))),400)
  const maintained = await expect(await a.write(library+'/'+sealId,'PUT',createSeal('一号公章','律所公章')))
  await expect(await a.write(library+'/'+randomUUID(),'PUT',createSeal('一号公章','律所公章')),409)
  const wrongKind = await expect(await a.write(library+'/'+randomUUID(),'PUT',createSeal('合同专用样章','合同专用章')))
  const available = await expect(await a.get(library+'?record='+requestSeal.id))
  assert.deepEqual(available.map(s=>s.id),[sealId])
  assert.equal((await a.get(library+'/'+sealId+'/image?revision=1&record='+requestSeal.id)).status,200)
  assert.equal((await b.get(library+'/'+sealId+'/image?revision=1')).status,403)
  assert.equal((await b.get(library+'/'+sealId+'/image?revision=1&record='+requestSeal.id)).status,200)
  const placement = {sealId,revision:maintained.revision,position:{page:2,left:.25,top:.5,width:.2}}
  await expect(await a.write(endpoint+'/stamp','POST',{...placement,sealId:wrongKind.id}),403)
  const provisional = await expect(await a.write(endpoint+'/stamp','POST',placement))
  const inactive = await expect(await a.write(library+'/'+sealId,'PUT',sealForm(1,'一号公章','律所公章',false)))
  assert.equal((await expect(await a.get(library+'?record='+requestSeal.id))).length,0)
  await expect(await a.write(endpoint+'/stamp','POST',placement),409)
  await apply(a,'letters',{type:'action',id:requestSeal.id,action:'登记签发',values:{stampSource:originalKey,stampedFile:provisional.key}},403)
  await expect(await a.write(library+'/'+sealId,'PUT',sealForm(1,'过期修改','律所公章',true)),409)
  const active = await expect(await a.write(library+'/'+sealId,'PUT',sealForm(inactive.revision,'一号公章','律所公章',true)))
  placement.revision = active.revision
  const {key:stampedFile} = await expect(await a.write(endpoint + '/stamp','POST',placement))
  await apply(a,'letters',{type:'action',id:requestSeal.id,action:'登记签发',
    values:{stampSource:originalKey,stampedFile:key}},403)
  await act(a,'letters',requestSeal,'登记签发',{stampSource:originalKey,stampedFile})
  const registered = (await page(a,'letters','issued')).find(r=>r.id===requestSeal.id)
  assert.ok(!(await queue()).some(row=>row.id===requestSeal.id))
  assert.equal(registered.data.stampedFile,stampedFile)
  assert.equal(registered.data.usedSealName,'一号公章')
  const replacement = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAMCAYAAABr5z2BAAAAGklEQVR4nGMs4uFZwEABYKJE86gBowYMHgMAsJMBQlHWACMAAAAASUVORK5CYII=','base64')
  const retired = await expect(await a.write(library+'/'+sealId,'PUT',sealForm(active.revision,'原公章已封存','律所公章',false,replacement)))
  const currentImage = await a.get(library+'/'+sealId+'/image?revision='+retired.revision)
  assert.deepEqual(Buffer.from(await currentImage.arrayBuffer()), replacement)
  await expect(await a.write(library+'/'+randomUUID(),'PUT',createSeal('备选公章','律所公章')))
  assert.equal((await page(a,'letters','issued')).find(r=>r.id===requestSeal.id).data.usedSealName,'一号公章')
  assert.equal(registered.data.materials,originalKey)
  const download = async file => Buffer.from(await (await a.get('/api/oa/attachments/'+file.split('~')[1])).arrayBuffer())
  assert.deepEqual(await download(originalKey), contractBytes)
  const sealed = (await download(stampedFile)).toString('latin1')
  assert.ok(sealed.startsWith('%PDF-') && /\/Subtype\s*\/Image/.test(sealed))
  assert.ok([400,403].includes((await a.write(endpoint+'/stamp','POST',placement)).status))
  const invoice = await saved(
    a,
    'finance',
    'invoices',
    {
      title: '服务费票据',
      caseId,
      buyer: '测试委托人',
      taxId: '测试税号',
      amount: '2200',
      installment: '一期',
    },
    true,
  )
  await approval(invoice)
  await act(a, 'finance', invoice, '登记开票', { voucher: 'INV-01' })
  const expense = await saved(a, 'finance', 'expenses', {
    title: '差旅费',
    team,
    type: '差旅',
    amount: '188',
    materials: key,
  })
  assert.equal(expense.status, '草稿')
  await act(a,'finance',expense,'提交审批')
  await approval(expense)
  await approval(expense)
  assert.equal((await view(a)).store.rows.find(r=>r.id===expense.id).status,'待付款')
  const distribution = {type:'distribute',values:{title:'收入分配',receiptId:receipt.id,contractId:contract.id,base:'2200.00'},
    lines:[{shareRole:'主办',beneficiary:me,rate:'60',tax:'5',deduction:'20',deductionNote:'项目成本'},{shareRole:'团队留存',beneficiary:team,rate:'40',tax:'0'}]}
  await apply(a,'finance',{...distribution,lines:[...distribution.lines,{shareRole:'主办',beneficiary:me,rate:'1',tax:'0'}]},400)
  await apply(a,'finance',distribution)
  await apply(a,'finance',distribution,400)
  const share = (await page(a,'finance','shares')).find(r=>r.data.beneficiary===me)
  assert.equal(Number(share.data.net),1235)
  assert.equal(Number(share.data.grossShare),1320)
  assert.equal((await page(b,'finance','shares')).some(r=>r.data.batchId===share.data.batchId),false)
  const ownExpenses=await expect(await a.get('/api/oa/finance/pages/expenses/list?scope='+encodeURIComponent('我的报销')))
  assert.ok(ownExpenses.rows.some(r=>r.id===expense.id) && ownExpenses.rows.every(r=>r.owner===me))
  await act(a, 'finance', share, '登记付款', { voucher: 'PAY-01' })
  const notice = await saved(a, 'office', 'notices', { title: '工作安排', content: '更新本周办案日程' })
  await act(a, 'office', notice, '发布公告')
  await saved(a, 'office', 'library', {
    title: '投标资料',
    type: '简介与标识',
    year: '2026',
    purpose: '投标',
    materials: key,
  })
  const batchPath = '/api/oa/settings/import-batches'
  await apply(a, 'settings', { type:'import', lines:[] }, 400)
  const templateResponse = await a.get(batchPath + '/template')
  assert.equal(templateResponse.status, 200)
  const template = await templateResponse.arrayBuffer()
  const conversionRequest = new FormData()
  conversionRequest.append('file',new Blob([template]),'卷宗目录.xlsx')
  const converted = await expect(await a.write('/api/oa/work/conversions','POST',conversionRequest))
  assert.equal(converted.error,null)
  const convertedPath = '/api/oa/work/conversions/'+converted.id+'/file'
  const convertedPdf = await a.get(convertedPath)
  assert.equal(convertedPdf.status,200)
  assert.equal(Buffer.from(await convertedPdf.arrayBuffer()).subarray(0,5).toString(),'%PDF-')
  assert.equal((await b.get(convertedPath)).status,404)
  const uploadSheet = async (rows) => {
    const body = new FormData()
    body.append('file',new Blob([fillWorkbook(template,rows)]),'历史台账.xlsx')
    return expect(await a.write(batchPath,'POST',body))
  }
  const invalid = await uploadSheet([['案件','H-20','历史案件',0],['案件','H-20','重复原号',0],
    ['合同','H-F','错误金额',1.234,'不存在'],['押金期初','H-D','异常公式',{formula:'1+1'}],
    ['案件','H-DIFF','原账差额',10,'','',20],['档案','H-20','跨类别重号',0,caseId]])
  assert.deepEqual(invalid.rows.map(r=>Boolean(r.error)), [false,true,true,true,true,true])
  assert.match(invalid.rows[5].error,/原编号已存在/)
  assert.match(invalid.rows[3].error,/公式/)
  assert.match(invalid.rows[4].error,/相差/)
  await expect(await a.write(batchPath+'/'+invalid.id+'/confirm','POST'),400)
  assert.equal((await page(a,'settings','imports')).length,0)
  const entries = [['案件','H-20','历史案卷',0], ['合同','H-contract','历史合同',150,caseId],
    ['公函','H-letter','历史公函',0,caseId],['押金期初','H-deposit','期初押金',88,caseId],['档案','H-file','历史档案',0,caseId]]
  const staged = await uploadSheet(entries), competing = await uploadSheet(entries)
  assert.deepEqual(staged.rows.map(r=>r.error), Array(5).fill(''))
  const confirm = id => a.write(batchPath+'/'+id+'/confirm','POST')
  await expect(await b.get(batchPath+'/'+staged.id),403)
  const results = await Promise.all([confirm(staged.id),confirm(staged.id)])
  for(const result of results) {
    const committed = await expect(result)
    assert.ok(committed.committedAt)
    assert.ok(committed.rows.every(r=>r.recordId))
  }
  await expect(await confirm(competing.id),400)
  assert.equal((await page(a,'settings','imports')).length,5)
  assert.ok((await uploadSheet(entries)).rows.every(r=>r.error))
  for (const record of (await page(a,'settings','imports')).filter(r=>r.data.oldNo !== 'H-20'))
    await act(a, 'settings', record, '确认补录')
  const imported = (await page(a, 'settings', 'imports')).find((r) => r.data.oldNo === 'H-20')
  await act(a, 'settings', imported, '确认补录')
  assert.ok((await page(a, 'cases', 'cases')).some((c) => c.data.caseNo === 'H-20'))
  const searched = await expect(await a.get('/api/oa/settings/pages/imports/list?current=2&pageSize=2'))
  assert.equal(searched.total,5)
  assert.equal(searched.rows.length,2)
  const filtered = await expect(await a.get('/api/oa/settings/pages/imports/list?word=H-contract'))
  assert.equal(filtered.total,1)
  for (const path of ['/api/oa/settings/pages/imports/export?word=H-contract','/api/oa/reports/pages/financial/export?group='+encodeURIComponent('团队')]) {
    const output = await a.get(path)
    assert.equal(output.status,200)
    assert.match(output.headers.get('content-type'),/spreadsheetml/)
    assert.equal(Buffer.from(await output.arrayBuffer()).subarray(0,2).toString(),'PK')
  }
  assert.equal((await b.get('/api/oa/settings/pages/imports/export')).status,403)
  // Older apps may send an obsolete revision. Both independent commands must succeed.
  const writes = await Promise.all(
    ['并发甲', '并发乙'].map((title, index) =>
      a.write(path, 'POST', {
        requestId: randomUUID(),
        ...(index ? { revision: 'obsolete-workspace-value' } : {}),
        command: { ...request.command, values: { ...request.command.values, title } },
      }),
    ),
  )
  assert.deepEqual(writes.map((r) => r.status), [204, 204])
  const concurrent = (await page(a, 'clients', 'clients')).filter(r => ['并发甲', '并发乙'].includes(r.title))
  assert.deepEqual(concurrent.map(r => r.title).sort(), ['并发甲', '并发乙'].sort())
  assert.equal(new Set(concurrent.map(r => r.id)).size, 2)
  const recent = await expect(await a.get(batchPath))
  assert.ok(recent.some(b=>b.id===staged.id && b.rowCount===5 && b.committedAt))
  const original = await a.get(batchPath+'/'+staged.id+'/source')
  assert.equal(original.status,200)
  assert.equal(Buffer.from(await original.arrayBuffer()).subarray(0,2).toString(),'PK')
  assert.equal((await b.get(batchPath+'/'+staged.id+'/source')).status,403)
  const bulkFile = new FormData()
  const bulkRows = Array.from({length:500},(_,i)=>['案件','BULK-'+i,'批量容量验收'+i,0])
  bulkFile.append('file',new Blob([fillWorkbook(template,bulkRows)]),'容量验收.xlsx')
  const bulk = await expect(await a.write(batchPath,'POST',bulkFile))
  assert.equal(bulk.rows.length,500)
  assert.ok(bulk.rows.every(r=>!r.error))
  const postedBatch = await expect(await confirm(bulk.id))
  assert.ok(postedBatch.rows.every(r=>r.recordId))
  const pagedBulk = await expect(await a.get('/api/oa/settings/pages/imports/list?word=BULK-&pageSize=8&current=63'))
  assert.equal(pagedBulk.total,500)
  assert.equal(pagedBulk.rows.length,4)
  const again = await saved(a,'cases','intake',{title:'新版受案',type:'民事',client:'独立委托方',opponent:'独立相对方',
    subject:'合同',lawyer:me,team,feeType:'固定收费',amount:'2200',applied:date,signed:date,interview:date,
    contractFiles:key,feeBasis:'委托合同'},true)
  const findPending = async () => (await page(b,'approval','pending')).find(t=>t.data.source===again.id)
  const returned = await findPending()
  assert.equal(returned.data.version,'2')
  await act(b,'approval',returned,'退补',{note:'请核对委托事项'})
  await act(a,'cases',again,'提交审批')
  const retry = await findPending()
  assert.equal(retry.data.version,'2')
  assert.notEqual(retry.data.instanceId,returned.data.instanceId)
  await act(b,'approval',retry,'通过',{note:'已核对'})
  assert.equal(await findPending(),undefined)
  const done = (await view(a)).store.rows.find(r=>r.id===again.id)
  assert.equal(done.status,'办理中')
  assert.equal(done.data.caseNo,again.data.intakeNo)
  assert.equal(done.data.intakeNo,again.data.intakeNo)
  assert.deepEqual(JSON.parse(done.data.enginePath).map(s=>s.name),['提交受案',review.label,'完成登记'])
  assert.equal(branchCases.size,0,'有未运行的审批分支')
})
