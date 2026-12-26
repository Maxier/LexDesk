import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { readFile } from 'node:fs/promises'
import { createServer } from '../apps/web/node_modules/vite/dist/node/index.js'
import { chromium } from '../apps/web/node_modules/playwright-core/index.mjs'
import { login } from './session.mjs'
import { exerciseBranches } from './approval-branches.mjs'

async function result(res, expected = 200) {
  const text = await res.text()
  assert.equal(res.status, expected, text.slice(0, 500))
  return text ? JSON.parse(text) : undefined
}
test('发布表单与流程、按团队发现入口，历史申请补交时保留绑定版本', async t => {
  const admin = await login('admin', process.env.LEXDESK_CONFIG_TEST_A)
  const reviewer = await login('lawyer.b', process.env.LEXDESK_CONFIG_TEST_B)
  const components = await result(await admin.get('/api/config/forms/components'))
  assert.deepEqual(components.filter(c => !c.code.startsWith('fc:')).map(c => c.code), ['amount','category'])
  assert.equal(components.filter(c => c.code.startsWith('fc:')).length,39)
  assert.equal(components.find(c => c.code === 'fc:upload').label,'附件上传')
  assert.deepEqual(components.find(c => c.code === 'category').defaultOptions, ['选项一','选项二'])
  await result(await reviewer.get('/api/config/forms/components'), 403)
  const workspace = async (user) => result(await user.get('/api/oa/workspace'))
  const mine = await result(await admin.get('/api/auth/me'))
  const team = (await workspace(admin)).store.rows.find((r) => r.id === mine.id).data.teams.split('、')[0]
  const form = randomUUID(),
    flow = randomUUID(),
    other = randomUUID()
  const formPath = '/api/config/forms/' + form
  const flowers = '/api/config/flows/'
  const role = (await result(await admin.get('/api/config/flows'))).roles.find(
    (r) => r.name === '受案审查员' && !r.businessKey,
  )
  const fields = [
    { key: 'reason', kind: 'textarea', label: '采购事由', required: true },
    { key: 'urgency', kind: 'select', label: '紧急程度', required: true, options: ['普通', '加急'] },
  ]
  const layout = [{ columns: [{ span: 12, items: ['reason'] }, { span: 12, items: ['urgency'] }] }]
  const formDraft = (revision, fields, layout) => admin.write(formPath, 'PUT', { name: '采购单', revision, fields, layout })
  const graph = {
    business: '自定义申请',
    formId: form,
    formVersion: 1,
    nodes: [
      { id: 'start', kind: 'start', x: 0, y: 0, label: '提交申请' },
      { id: 'review', kind: 'approval', x: 230, y: 0, label: '采购复核', roleId: role.id },
      { id: 'end', kind: 'end', x: 460, y: 0, label: '办结' },
    ],
    edges: [
      { source: 'start', target: 'review' },
      { source: 'review', target: 'end' },
    ],
  }
  const saveGraph = async (id, name, g, revision = 0) =>
    result(await admin.write(flowers + id, 'PUT', { name, revision, graph: g }))
  const publishGraph = (id, revision) =>
    admin.write(flowers + id + '/publish', 'POST', { revision, activate: true })
  const catalog = async (u) => (await workspace(u)).store.launches
  const write = async (user, command, status = 204) =>
    result(
      await user.write('/api/oa/approval/commands', 'POST', {
        requestId: randomUUID(),
        command,
      }),
      status,
    )

  await result(await formDraft(0, fields, ['reason', 'reason']), 400)
  await result(await formDraft(0, fields, layout))
  assert.deepEqual((await result(await admin.get(formPath))).layout, layout)
  await result(await reviewer.get(formPath), 403)
  await saveGraph(flow, '采购审批', graph)
  await result(await publishGraph(flow, 1), 400)
  assert.ok(!(await catalog(admin)).some((d) => d.flowId === flow))
  await result(await admin.write(formPath + '/publish', 'POST', { revision: 1 }))
  assert.ok(
    (await result(await admin.get(flowers + 'forms'))).some((f) => f.id === form && f.published === 1),
  )
  await result(await publishGraph(flow, 1))
  await saveGraph(other, '采购例外审批', { ...graph, teams: team })
  await result(await publishGraph(other, 1))
  const d = (await catalog(admin)).find((d) => d.flowId === flow)
  assert.ok((await catalog(admin)).some((d) => d.flowId === other))
  assert.ok(!(await catalog(reviewer)).some((d) => d.flowId === other))
  const cmd = {
    type: 'launch',
    kind: d.releaseId,
    values: { $title: '设备更新申请', $team: team, reason: '设备损坏', urgency: '普通' },
  }
  const preview = async command => (await result(await admin.write('/api/oa/approval/commands/approval-preview','POST',command))).plan
  const qualified = (await result(await reviewer.get('/api/auth/me'))).id
  assert.deepEqual((await preview(cmd)).nodes[0].people.map(p=>p.id),[qualified])
  const secondNode = {...graph.nodes[1],id:'team-review',label:'同团队终审',candidateScope:'team'}
  const extraGraph = {...graph,teams:team,nodes:[...graph.nodes,secondNode],
    edges:[graph.edges[0],{source:'review',target:'team-review'},{source:'team-review',target:'end'}]}
  const revised = await saveGraph(other,'采购例外审批',extraGraph,2)
  await result(await publishGraph(other,revised.revision))
  const extraCommand = async () => ({...cmd,kind:(await catalog(admin)).find(f=>f.flowId===other).releaseId,
    values:{...cmd.values,$title:'无人终审预检样本'}})
  const blockedCommand = await extraCommand()
  const before = await workspace(admin)
  const blocked = await preview(blockedCommand)
  assert.deepEqual(blocked.nodes.map(n=>[n.name,n.people.map(p=>p.id)]),[['采购复核',[qualified]],['同团队终审',[]]])
  assert.match(JSON.stringify(await write(admin,blockedCommand,400)),/同团队终审/)
  const after = await workspace(admin)
  assert.equal(after.store.serial,before.store.serial)
  assert.deepEqual(after.store.rows.map(r=>r.id),before.store.rows.map(r=>r.id))
  assert.ok(!after.store.rows.some(r=>r.title===blockedCommand.values.$title))
  const amountForm=randomUUID(), amountPath='/api/config/forms/'+amountForm
  await result(await admin.write(amountPath,'PUT',{name:'金额预检单',revision:0,
    fields:[{key:'total',kind:'amount',label:'流程金额',required:true}]}))
  await result(await admin.write(amountPath+'/publish','POST',{revision:1}))
  const gate = {id:'gate',kind:'condition',label:'有金额才复核',field:'amount',operator:'gt',value:'0',x:0,y:100}
  const gatedDraft = await saveGraph(other,'采购例外审批',{...extraGraph,formId:amountForm,nodes:[...extraGraph.nodes,gate],
    edges:[graph.edges[0],{source:'review',target:'gate'},{source:'gate',target:'team-review',branch:'yes'},
      {source:'gate',target:'end',branch:'no'},{source:'team-review',target:'end'}]},4)
  await result(await publishGraph(other,gatedDraft.revision))
  const gated=await extraCommand()
  const withAmount=total=>({...gated,values:{$team:team,$title:'金额分支预检',total}})
  assert.deepEqual((await preview(withAmount('0'))).nodes.map(n=>n.id),['review'])
  assert.deepEqual((await preview(withAmount('25'))).nodes.map(n=>n.id),['review','team-review'])
  const rejectDraft = await saveGraph(other,'采购例外审批',{...extraGraph,
    nodes:extraGraph.nodes.map(n=>n.id==='review'?{...n,routeRejection:true}:n),
    edges:[graph.edges[0],{source:'review',target:'end',branch:'approved'},
      {source:'review',target:'team-review',branch:'rejected'},{source:'team-review',target:'end'}]},6)
  await result(await publishGraph(other,rejectDraft.revision))
  const alternate = (await preview(await extraCommand())).nodes.find(n=>n.id==='team-review')
  assert.equal(alternate.alternate,true)
  assert.deepEqual(alternate.people,[])
  await write(admin, { ...cmd, values: { ...cmd.values, urgency: '非法选项' } }, 400)
  await t.test('自定义申请撤回、退补、按原表重提及拒绝',async()=>{
    const request = {...cmd,values:{...cmd.values,$title:'采购审批退出分支'}}
    await write(admin,request)
    const task = (await result(await reviewer.get('/api/oa/approval/pages/pending'))).find(t=>t.title===request.values.$title)
    await exerciseBranches(admin,reviewer,task.data.source,prior=>write(admin,{...request,id:prior.id}))
  })
  await write(admin, cmd)
  const tasks = async () => await result(await reviewer.get('/api/oa/approval/pages/pending'))
  const task = (await tasks()).find((t) => t.title === '设备更新申请')
  assert.equal(task.data.node, '采购复核')
  assert.ok(task.data.candidateIds)
  const progress = async (user, task) => result(await user.get('/api/oa/approval/instances/'+task.data.instanceId+'/progress'))
  const active = await progress(reviewer,task)
  assert.equal(active.forecast,false)
  assert.deepEqual(active.plan.nodes[0].people.map(p=>p.id),[qualified])
  assert.deepEqual(active.pending,active.plan.nodes[0].people.map(p=>p.name))
  assert.equal(active.current,'review')
  await result(await formDraft(2, [{ ...fields[0], label: '采购说明 V2' }]))
  await result(await admin.write(formPath + '/publish', 'POST', { revision: 3 }))
  assert.equal((await catalog(admin)).find((x) => x.flowId === flow).formVersion, 1)
  await saveGraph(flow, '采购审批', { ...graph, formVersion: 2 }, 2)
  await result(await publishGraph(flow, 3))
  await write(admin, cmd, 400)
  const updated = (await catalog(admin)).find((x) => x.flowId === flow)
  assert.equal(updated.formVersion, 2)
  assert.equal(updated.flowVersion, 2)
  await write(reviewer, { type: 'action', id: task.id, action: '退补', values: { note: '请补充数量' } })
  await write(admin, { ...cmd, id: task.id, values: { ...cmd.values, reason: '更换两台设备' } })
  const returned = (await tasks()).find((t) => t.id === task.id)
  assert.equal(returned.data.version, '1')
  await write(reviewer, { type: 'action', id: task.id, action: '通过', values: { note: '同意采购' } })
  const done = (await result(await admin.get('/api/oa/approval/pages/initiated'))).find(
    (t) => t.id === task.id,
  )
  assert.equal(done.status, '已通过')
  assert.deepEqual(JSON.parse(done.data.snapshot).definition.layout, layout)
  assert.deepEqual((await result(await admin.get(formPath + '/versions/1'))).layout, layout)
  assert.equal(JSON.parse(done.data.snapshot).definition.formVersion, 1)
  assert.equal(JSON.parse(done.data.snapshot).answers.reason, '更换两台设备')
  assert.equal((await result(await admin.get(formPath + '/versions/1'))).fields[0].label, '采购事由')
  const office = randomUUID()
  const {formId, formVersion, ...nativeGraph} = graph
  const flowCatalog = await result(await admin.get('/api/config/flows'))
  assert.deepEqual(flowCatalog.builtInBusinesses,
    ['受案', '开函', '用章', '合同审查意见书', '开票', '退押', '归档', '报销', '借阅', '日常申请', '项目审批', '解除合同'])
  await result(await admin.write(flowers + office, 'PUT', {
    name:'外勤登记审批', revision:0, graph:{...graph,business:'日常申请'},
  }),400)
  await result(await admin.write(flowers + randomUUID(), 'PUT', {
    name:'　 ', revision:0, graph,
  }),400)
  await saveGraph(office, '外勤登记审批', { ...nativeGraph, business: '日常申请' })
  await result(await publishGraph(office, 1))
  assert.ok(!(await catalog(admin)).some(x => x.flowId === office))
  const officeCommand = {
    type: 'save',
    kind: 'office',
    send: true,
    values: { title: '系统内置外勤', type: '外勤', day: '2026-11-21', team, content: '调取案卷' },
  }
  const officeWrite = async (command, status) =>
    result(
      await admin.write('/api/oa/office/commands', 'POST', {
        requestId: randomUUID(),
        command,
      }),
      status,
    )
  await officeWrite(officeCommand, 204)
  const officeTask = (await tasks()).find((t) => t.title === '系统内置外勤')
  assert.equal(JSON.parse(officeTask.data.snapshot).applicationForm, undefined)
  await write(reviewer, { type: 'action', id: officeTask.id, action: '通过' })
  const nativeId = randomUUID(), nativeFlow = randomUUID()
  const nativePath = '/api/config/forms/' + nativeId
  const designer = {rule:[
    {type:'input',field:'reason',title:'事由',$required:true},
    {type:'group',field:'lines',title:'费用明细',props:{rule:[
      {type:'input',field:'item',title:'项目'}, {type:'inputNumber',field:'cost',title:'金额'},
      {type:'upload',field:'receipts',title:'费用凭证'},
    ]}},
    {type:'switch',field:'advance',title:'预付'},
    {type:'aDivider',children:['经办情况']},
  ],options:{form:{layout:'vertical'},submitBtn:false}}
  await result(await admin.write(nativePath,'PUT',{name:'原生明细单',fields:[],revision:0,designer}))
  await result(await admin.write(nativePath+'/publish','POST',{revision:1}))
  assert.deepEqual((await result(await admin.get(nativePath+'/versions/1'))).designer, designer)
  await saveGraph(nativeFlow,'原生明细审批',{...graph,formId:nativeId})
  await result(await publishGraph(nativeFlow,1))
  const native = (await catalog(admin)).find(d=>d.flowId===nativeFlow)
  assert.deepEqual(native.designer,designer)
  const values = {$title:'明细申请验收',$team:team}
  async function upload(user,name) {
    const body = new FormData()
    body.append('file',new Blob(['审批凭证']),name)
    return (await result(await user.write('/api/oa/attachments','POST',body))).key
  }
  const receipt = await upload(admin,'交通票据.txt')
  const receiptPath = '/api/oa/attachments/' + receipt.split('~')[1]
  await result(await reviewer.get(receiptPath),404)
  const answers = {reason:'差旅', lines:[{item:'交通',cost:21.5,receipts:[{lexdeskAttachment:receipt}]},{item:'住宿',cost:280}],advance:false}
  const launch = {type:'launch',kind:native.releaseId,values,form:{releaseId:native.releaseId,answers}}
  await write(admin,{...launch,form:{...launch.form,answers:{...answers,reason:''}}},400)
  const privateFile = await upload(reviewer,'个人材料.txt')
  await write(admin,{...launch,form:{...launch.form,answers:{...answers,lines:[{receipts:[{lexdeskAttachment:privateFile}]}]}}},403)
  await write(admin,launch)
  const submitted = (await tasks()).find(t=>t.title===values.$title)
  assert.deepEqual(JSON.parse(submitted.data.snapshot).answers,answers)
  assert.equal(await (await reviewer.get(receiptPath)).text(),'审批凭证')
  const intakeFlow = randomUUID()
  await result(await admin.write(flowers + intakeFlow, 'PUT', {
    name:'受案验收审批', revision:0, graph:{...graph,business:'受案'},
  }),400)
  await saveGraph(intakeFlow,'受案验收审批',{...nativeGraph,business:'受案'})
  await result(await publishGraph(intakeFlow,1))
  assert.ok(!(await catalog(admin)).some(d=>d.business==='受案'))
  const files = await Promise.all(['签字扫描件.pdf','笔录.pdf','风险告知书.pdf'].map(name=>upload(admin,name)))
  const valuesForCase = {title:'专用受案台账核验',type:'民事',client:'甲方、共同委托方',opponent:'乙方',
    subject:'合同履行',team,lawyer:mine.id,feeType:'固定收费',amount:'2420.55',feeBasis:'委托协议',
    applied:'2026-11-20',signed:'2026-11-19',interview:'2026-11-18',contractFiles:files[0],otherFiles:files.slice(1).join('、')}
  const caseCommand = async (command,status=204) => result(await admin.write('/api/oa/cases/commands','POST',{
    requestId:randomUUID(),command}),status)
  const saveCase = {type:'save',kind:'intake',values:valuesForCase}
  await caseCommand({...saveCase,form:{releaseId:'1',answers:{title:'旧答案'}}},400)
  await caseCommand(saveCase)
  const savedCase = (await workspace(admin)).store.rows.find(r=>r.kind==='intake' && r.title===valuesForCase.title)
  assert.equal(savedCase.status,'草稿')
  await caseCommand({...saveCase,id:savedCase.id,send:true,original:valuesForCase,values:{contractFiles:''}},400)
  await caseCommand({...saveCase,id:savedCase.id,send:true,original:valuesForCase,values:{team:'',otherFiles:''}})
  const appliedCase = (await workspace(admin)).store.rows.find(r=>r.id===savedCase.id)
  assert.equal(appliedCase.data.amount,'2420.55')
  assert.equal(appliedCase.data.client,'甲方、共同委托方')
  assert.equal(appliedCase.team,'')
  assert.equal(appliedCase.data.materials,files[0])
  const caseTask = (await tasks()).find(r=>r.data.source===savedCase.id)
  assert.equal(caseTask.team,'')
  assert.ok(caseTask.data.instanceId)
  assert.equal(JSON.parse(caseTask.data.snapshot).applicationForm,undefined)
  await write(reviewer,{type:'action',id:caseTask.id,action:'退补',values:{note:'请更正案由'}})
  assert.equal((await workspace(admin)).store.rows.find(r=>r.id===savedCase.id).status,'待补正')
  await caseCommand({...saveCase,id:savedCase.id,send:true,original:{subject:valuesForCase.subject,otherFiles:''},
    values:{subject:'已补正的合同履行事项',otherFiles:valuesForCase.otherFiles}})
  const resubmitted = (await tasks()).find(r=>r.data.source===savedCase.id)
  assert.equal(JSON.parse(resubmitted.data.snapshot).subject,'已补正的合同履行事项')
  assert.equal(JSON.parse(resubmitted.data.snapshot).applicationForm,undefined)
  const substitute = randomUUID(), password = randomUUID(), username = 'relief.' + substitute.slice(0,8)
  await result(await admin.write('/api/config/people/'+substitute,'PUT',{username,password,displayName:'替班律师',
    departmentIds:[team],revision:0,enabled:true}))
  const rolePath = '/api/config/roles/'+role.id
  const originalRole = await result(await admin.get(rolePath))
  const assign = (person) => ({type:'action',id:submitted.id,action:'改派',values:{person,note:'原经办人调岗'}})
  await write(admin,assign(substitute),400)
  await result(await admin.write(rolePath,'PUT',{...originalRole,memberIds:[substitute]}))
  try {
    const exception = (await result(await admin.get('/api/oa/approval/pages/exceptions'))).find(t=>t.id===submitted.id)
    assert.equal(exception.data.replacementUsers,substitute)
    assert.equal(exception.data.candidateIds,'')
    await write(admin,assign(mine.id),400)
    await write(admin,assign(substitute))
    const relief = await login(username,password)
    const pending = (await result(await relief.get('/api/oa/approval/pages/pending'))).find(t=>t.id===submitted.id)
    assert.equal(pending.data.engineTaskId,submitted.data.engineTaskId)
    assert.equal(pending.data.instanceId,submitted.data.instanceId)
    assert.equal(pending.data.candidateIds,substitute)
    assert.equal(pending.history.filter(h=>h.action==='改派').length,1)
    assert.match(pending.history.find(h=>h.action==='改派').note,/替班律师.*原经办人调岗/)
    await write(relief,{type:'action',id:pending.id,action:'通过'})
    const finished = (await workspace(admin)).store.rows.find(r=>r.id===pending.id)
    assert.equal(finished.status,'已通过')
    assert.equal(finished.history.at(-1).actor,substitute)
    const trace = await progress(admin,finished)
    assert.deepEqual(trace.pending,[])
    assert.deepEqual(trace.plan.nodes[0].people.map(p=>p.id),[qualified])
    assert.deepEqual(trace.actions.filter(a=>a.action==='通过').map(a=>a.actor),['替班律师'])
    assert.ok(trace.activities.some(a=>a.node_id==='review' && a.task_id===pending.data.engineTaskId && a.finished_at))
  } finally {
    const currentRole = await result(await admin.get(rolePath))
    await result(await admin.write(rolePath,'PUT',{...currentRole,memberIds:originalRole.memberIds}))
  }
  if (process.env.LEXDESK_BROWSER) await verifyBrowser()
})

async function verifyBrowser() {
  const vite = await createServer({
    root: fileURLToPath(new URL('../apps/web/', import.meta.url)),
    configFile: false,
    server: { host: '127.0.0.1', port: 0, proxy: { '/api': {target:process.env.LEXDESK_URL, ws:true} } },
    logLevel: 'error',
    esbuild: { jsx: 'automatic' },
  })
  await vite.listen()
  const browser = await chromium.launch({ executablePath: process.env.LEXDESK_BROWSER, headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    const base = 'http://127.0.0.1:' + vite.httpServer.address().port
    await page.goto(base)
    await page.getByLabel('账号', { exact: true }).fill('admin')
    await page.getByLabel('密码', { exact: true }).fill(process.env.LEXDESK_CONFIG_TEST_A)
    await page.getByRole('button', { name: /登\s*录/ }).click()
    await page.locator('.home-page, .hz-home').waitFor()
    for (const [route, button] of [['cases/intake','新增受案申请'],['approval/launch','发起受案验收审批']]) {
      await page.goto(base + '/#/' + route)
      await page.getByRole('button',{name:new RegExp(button + '$')}).click()
      const editor = page.getByRole('dialog',{name:'新增受案申请'})
      const titleInput = editor.getByLabel('案件名称')
      await titleInput.waitFor()
      for (const name of ['申请信息','收费约定','附件材料']) {
        await editor.getByRole('heading',{name,exact:true}).waitFor()
      }
      const directory = editor.getByRole('navigation',{name:'受案表单目录'})
      await directory.getByRole('link',{name:'附件材料'}).click()
      assert.ok(page.url().endsWith('/' + route))
      await directory.getByRole('link',{name:'申请信息'}).click()
      assert.equal(await editor.getByRole('button',{name:/上一步|下一步/}).count(),0)
      await editor.getByRole('button',{name:'提交受案审批'}).click()
      await editor.getByText('请填写案件名称',{exact:true}).waitFor()
      assert.equal(await editor.locator('iframe').count(),0)
      if (route === 'cases/intake') {
        await titleInput.fill('浏览器专用受案草稿')
        await editor.getByRole('button',{name:'保存草稿'}).click()
        await editor.waitFor({state:'hidden'})
        const draftRow = page.getByRole('row').filter({hasText:'浏览器专用受案草稿'})
        await draftRow.getByRole('button',{name:'编辑',exact:true}).click()
        const editDrawer = page.getByRole('dialog',{name:'编辑受案申请'})
        assert.equal(await editDrawer.getByLabel('案件名称').inputValue(),'浏览器专用受案草稿')
        await editDrawer.getByRole('button',{name:/取\s*消/}).click()
      } else {
        await editor.getByRole('button',{name:/取\s*消/}).click()
      }
    }
    await page.goto(base + '/#/settings/flows')
    await page.getByRole('button', { name: '表单设计器' }).click()
    await page.getByRole('button', { name: '新建表单' }).click()
    await page.getByLabel('表单名称', { exact: true }).fill('培训登记表')
    const canvas = page.frameLocator('iframe[title="表单设计画布"]')
    const palette = label => canvas.locator('._fc-l-item').filter({has:canvas.getByText(label,{exact:true})})
    await palette('输入框').waitFor()
    assert.equal(await canvas.locator('._fc-l-item').count(), 41)
    await palette('栅格布局').click()
    const columns = canvas.locator('._fd-col-drag')
    await palette('输入框').dragTo(columns.nth(0))
    const fieldTitle = canvas.locator('._fc-r').getByLabel('字段名称')
    await fieldTitle.fill('课程名称')
    await fieldTitle.press('Tab')
    await palette('多行输入框').dragTo(columns.nth(1))
    await palette('附件上传').click()
    await palette('数字输入框').click()
    await palette('标题').click()
    await palette('标题').click()
    const numberStyle = input => input.evaluate(el => ({
      fullWidth:Math.abs(el.offsetWidth - el.parentElement.clientWidth) <= 1,
      border:getComputedStyle(el).borderTopColor,
    }))
    const canvasNumber = canvas.locator('._fc-m-drag .ant-input-number').first()
    const canvasStyle = await numberStyle(canvasNumber)
    assert.equal(canvasStyle.fullWidth,true)
    await page.getByRole('button',{name:'填写预览'}).click()
    const fillFrame = page.frameLocator('iframe[title="申请表单内容"]')
    await fillFrame.getByLabel('课程名称').waitFor()
    await fillFrame.getByLabel('多行输入框').waitFor()
    const appearance = async () => {
      const input = fillFrame.getByLabel('课程名称')
      await input.waitFor()
      await page.waitForFunction(() => {
        const drawer = document.querySelector('.designed-form-drawer')
        return drawer && Math.abs(drawer.getBoundingClientRect().width - Math.min(864,innerWidth)) < 1
      })
      await input.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      return {
        fieldWidth:Math.round((await input.boundingBox()).width),
        labelSize:await fillFrame.locator('label').filter({hasText:'课程名称'}).evaluate(el => getComputedStyle(el).fontSize),
        number:await numberStyle(fillFrame.locator('.ant-input-number').first()),
        sections:await page.locator('.form-section-links button').allTextContents(),
      }
    }
    const preview = await appearance()
    assert.deepEqual(preview.number,canvasStyle)
    assert.equal(preview.sections.length,2)
    await page.setViewportSize({width:390,height:844})
    await page.getByRole('combobox',{name:'跳转到表单分组'}).waitFor()
    const mobilePreview = await appearance()
    await page.setViewportSize({width:1440,height:1000})
    await page.getByRole('button', { name: '保存草稿' }).click()
    await page.getByRole('button', { name: '发布版本' }).click()
    await page.getByText('已发布表单 V1', { exact: true }).waitFor()
    await page.getByRole('button',{name:'返回设计'}).click()
    await page.getByLabel('返回表单列表').click()
    await page.getByRole('row').filter({hasText:'培训登记表'}).getByRole('button',{name:'设计表单'}).click()
    await columns.nth(0).getByText('课程名称', {exact:true}).waitFor()
    await columns.nth(1).getByText('多行输入框', {exact:true}).waitFor()
    await page.getByLabel('返回表单列表').click()
    await page.getByRole('link', { name: '流程配置', exact: true }).click()
    const builtInFlow = page.getByRole('row').filter({hasText:'外勤登记审批'})
    await builtInFlow.getByRole('cell',{name:'系统内置',exact:true}).waitFor()
    await builtInFlow.getByRole('button',{name:'设计流程'}).click()
    await page.getByText('申请表单版本',{exact:true}).waitFor()
    await page.getByText('系统内置',{exact:true}).waitFor()
    assert.equal(await page.getByRole('combobox',{name:'申请表单版本'}).count(),0)
    await page.getByRole('button',{name:'返回流程列表'}).click()
    await page.getByRole('button', { name: '新建流程' }).click()
    await page.getByLabel('适用业务', { exact: true }).click()
    await page.locator('.ant-select-dropdown:visible').getByText('退押', { exact: true }).waitFor()
    await page.locator('.ant-select-dropdown:visible').getByText('合同审查意见书', { exact: true }).waitFor()
    await page.locator('.ant-select-dropdown:visible').getByText('自定义申请', { exact: true }).click()
    await page.getByRole('button', { name: '下一步' }).click()
    await page.getByText('请输入自定义流程名称',{exact:true}).waitFor()
    await page.getByLabel('自定义流程名称', { exact: true }).fill('  培训审批  ')
    await page.getByRole('button', { name: '下一步' }).click()
    await page.getByRole('heading',{name:'培训审批',exact:true}).waitFor()
    await page.getByLabel('申请表单版本').click()
    await page.locator('.ant-select-dropdown:visible').getByText('培训登记表 · V1', { exact: true }).click()
    await page.locator('.react-flow__node').filter({ hasText: '业务审批' }).click()
    await page.getByLabel('候选角色', { exact: true }).click()
    await page.locator('.ant-select-dropdown:visible').getByText('受案审查员', { exact: true }).click()
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: '保存草稿' }).click()
    await page.getByRole('button', { name: '发布为自定义申请流程' }).click()
    await page.getByText(/培训审批」已发布 V1/).waitFor()
    await page.getByRole('button',{name:'返回流程列表'}).click()
    await page.getByRole('row').filter({hasText:'培训审批'}).getByRole('cell',{name:'自定义',exact:true}).waitFor()
    await page.goto(base + '/#/approval/launch')
    await page.getByRole('button', { name: '发起外勤登记审批', exact: true }).click()
    const office = page.getByRole('dialog', { name: '新增办公事项' })
    await office.getByLabel('事项名称').waitFor()
    assert.equal(await office.getByLabel('采购说明 V2').count(),0)
    await office.getByLabel('事项名称').fill('网页外勤申请')
    await office.getByLabel('事由／工作内容').fill('取证')
    await office.getByRole('button', { name: '提交申请' }).click()
    await page.getByRole('button',{name:'确认发起'}).click()
    await office.waitFor({ state: 'hidden' })
    await page.getByRole('button', { name: '发起培训审批', exact: true }).click()
    assert.deepEqual(await appearance(), preview, '自定义申请应使用与填写预览相同的字段样式和分组')
    await page.setViewportSize({width:390,height:844})
    await page.getByRole('combobox',{name:'跳转到表单分组'}).waitFor()
    assert.deepEqual(await appearance(), mobilePreview)
    await page.setViewportSize({width:1440,height:1000})
    await fillFrame.getByLabel('课程名称').fill('案卷归档实务')
    await fillFrame.locator('input[type=file]').setInputFiles([
      {name:'课件.txt',mimeType:'text/plain',buffer:Buffer.from('培训课件')},
      {name:'报名单.txt',mimeType:'text/plain',buffer:Buffer.from('培训报名')},
    ])
    await fillFrame.getByRole('link',{name:'课件.txt',exact:true}).waitFor()
    await fillFrame.getByRole('link',{name:'报名单.txt',exact:true}).waitFor()
    await page.getByRole('button', { name: '提交申请' }).click()
    await page.getByRole('button',{name:'确认发起'}).click()
    await page.getByRole('region', { name: '我发起的', exact: true }).waitFor({state:'attached'})
    await page.getByLabel('搜索记录').fill('培训审批')
    await page.locator('.record-link').filter({ hasText: '培训审批' }).click()
    const detailInput = fillFrame.getByLabel('课程名称')
    await detailInput.waitFor()
    assert.equal(await detailInput.inputValue(), '案卷归档实务')
    await fillFrame.getByRole('link',{name:'报名单.txt',exact:true}).waitFor()
    const downloaded = page.waitForEvent('download')
    await fillFrame.getByRole('link',{name:'课件.txt',exact:true}).click()
    const file = await downloaded
    assert.equal(file.suggestedFilename(),'课件.txt')
    assert.equal(await readFile(await file.path(),'utf8'),'培训课件')
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
    await vite.close()
  }
}
