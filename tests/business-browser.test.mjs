import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from '../apps/web/node_modules/vite/dist/node/index.js'
import { chromium } from '../apps/web/node_modules/playwright-core/index.mjs'
import { checkOpinionLedgerAccess } from './opinion-ledger-access.mjs'
import { login } from './session.mjs'
import { randomUUID } from 'node:crypto'

test('逐页打开工作区，验证项目、用印签发、流程设计及发布', async () => {
  const vite = await createServer({
    root: fileURLToPath(new URL('../apps/web/', import.meta.url)),
    configFile: false,
    server: { host: '127.0.0.1', port: 0, proxy: { '/api': process.env.LEXDESK_URL } },
    logLevel: 'error',
    esbuild: { jsx: 'automatic' },
  })
  await vite.listen()
  const base = 'http://127.0.0.1:' + vite.httpServer.address().port
  const browser = await chromium.launch({ executablePath: process.env.LEXDESK_BROWSER, headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(base)
    await page.getByLabel('账号', { exact: true }).fill('admin')
    await page.getByLabel('密码', { exact: true }).fill(process.env.LEXDESK_CONFIG_TEST_A)
    await page.getByRole('button', { name: /登\s*录/ }).click()
    await page.getByText('函件与用印', { exact: true }).first().waitFor()
    const { groups, processNames } = await vite.ssrLoadModule('/src/domain/catalog.ts')
    const visited=new Set()
    for (const group of groups) {
      for (const menu of group.pages) {
        await page.goto(base + '/#/' + group.id + '/' + menu.key)
        await page.getByRole('region', { name: menu.title, exact: true }).waitFor({state:'attached'})
        await page.locator('.ant-skeleton').first().waitFor({ state: 'hidden' })
        visited.add(menu.key)
        if (menu.key==='opinions') {
          await checkOpinionLedgerAccess(page)
          await page.getByRole('button',{name:/新增合同审查意见书/}).click()
          const editor=page.getByRole('dialog',{name:'新增合同审查意见书'})
          await editor.getByText('盖章位置',{exact:true}).waitFor()
          await editor.locator('.ant-drawer-close').click()
          await editor.waitFor({state:'hidden'})
        } else if (processNames[menu.key]) {
          const links = page.locator('.ant-table-tbody .record-link')
          assert.equal(await page.getByRole('button',{name:'查看流程',exact:true}).count(),0)
          const application = menu.key === 'office' ? links.filter({hasText:'外勤申请'})
            : menu.key==='deposits' ? links.filter({hasText:'合同履行争议'}).first() : links.first()
          await application.click()
          const detail = page.getByRole('dialog', {name:(menu.key==='deposits' ? '受案申请' : menu.title) + '详情'})
          // The fixture registers a normal closure. Only termination requests go through approval.
          if (menu.key==='closing') {
            await detail.getByRole('heading',{name:'结案信息',exact:true}).waitFor()
            await detail.getByRole('heading',{name:'办结与结算',exact:true}).waitFor()
            await detail.getByText('调解结案',{exact:true}).waitFor()
            await detail.getByText('费用已结',{exact:true}).waitFor()
            await detail.getByRole('tab',{name:'办理记录',exact:true}).waitFor()
          } else {
            await detail.getByRole('heading', {name:'申请信息', exact:true}).waitFor()
          }
          await detail.locator('.record-head h2').waitFor()
          assert.equal(await detail.evaluate(el=>el.offsetWidth),872)
          const records=detail.getByRole('tab', {name:/^(流程记录|办理记录)$/})
          if (await records.count()) {
            const flow=(await records.innerText())==='流程记录'
            await records.click()
            await detail.locator(flow?'.approval-journey':'.drawer-history').waitFor()
            assert.equal(await detail.getByText('审批进度',{exact:true}).count(),0)
          } else {
            await detail.getByText('草稿',{exact:true}).first().waitFor()
          }
          await detail.locator('.ant-drawer-close').click()
          await detail.waitFor({state:'hidden'})
        }
      }
    }
    assert.equal(visited.size,52)
    assert.deepEqual(errors,[])
    console.log('浏览器页面检查通过',visited.size)
    const admin = await login('admin',process.env.LEXDESK_CONFIG_TEST_A)
    const reviewer = await login('lawyer.b',process.env.LEXDESK_CONFIG_TEST_B)
    const workspace = async user => (await user.get('/api/oa/workspace')).json()
    const command = async (user,module,cmd) => {
      const response = await user.write('/api/oa/'+module+'/commands','POST',{
        requestId:randomUUID(),command:cmd})
      assert.equal(response.status,204,await response.text())
    }
    await page.goto(base+'/#/projects/projects')
    await page.getByRole('button',{name:/建立项目$/}).click()
    const projectForm=page.getByRole('dialog',{name:'建立项目'})
    await projectForm.getByLabel('名称',{exact:true}).fill('浏览器项目验收')
    await projectForm.getByLabel('客户／委托方').fill('浏览器委托方')
    await projectForm.getByLabel('客户／委托方').press('Enter')
    await projectForm.getByLabel('委托范围').fill('专项合同核查')
    const calendar=page.locator('.ant-picker-dropdown:visible')
    async function selectDay(drawer, day) {
      const input=drawer.getByLabel('截止日期')
      await input.click()
      await calendar.locator('.ant-picker-header-next-btn').click()
      const cell=calendar.locator('td.ant-picker-cell-in-view').getByText(day,{exact:true})
      const date=await cell.locator('..').getAttribute('title')
      await cell.click()
      await calendar.waitFor({state:'hidden'})
      assert.equal(await input.inputValue(),date)
      return date
    }
    const initialDue=await selectDay(projectForm,'15')
    await projectForm.getByRole('button',{name:'建立项目',exact:true}).click()
    await projectForm.waitFor({state:'hidden'})
    await page.getByRole('button',{name:/浏览器项目验收/}).first().click()
    const projectDetail=page.getByRole('dialog',{name:'项目详情'})
    await projectDetail.getByRole('button',{name:'编辑立项资料'}).click()
    const editing=page.getByRole('dialog',{name:'编辑立项资料'})
    assert.equal(await editing.getByLabel('截止日期').inputValue(),initialDue)
    const amendedDue=await selectDay(editing,'16')
    await editing.getByRole('button',{name:'编辑立项资料',exact:true}).click()
    await editing.waitFor({state:'hidden'})
    assert.equal((await workspace(admin)).store.rows.find(r=>r.kind==='projects' && r.title==='浏览器项目验收').data.due,amendedDue)
    await page.getByRole('tab',{name:'阶段与任务'}).click()
    await page.getByRole('cell',{name:'项目启动',exact:true}).waitFor()
    await page.reload();await page.getByText('专项合同核查',{exact:true}).waitFor()
    const signed=(await workspace(admin)).store.rows.find(r=>r.data.stampedFile)
    await page.goto(base+'/#/letters/sealLibrary')
    await page.getByRole('button',{name:'新增印章'}).click()
    const editor=page.getByRole('dialog',{name:'新增印章'})
    await editor.getByLabel('印章名称').fill('浏览器签发公章')
    await editor.locator('input[type=file]').setInputFiles({name:'公章.png',mimeType:'image/png',
      buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAMCAYAAABr5z2BAAAAIklEQVR4nGO8w8VxgoECwESJ5lEDIICJgULANGoAA8VhAABaRwHOSPT30gAAAABJRU5ErkJggg==','base64')})
    await editor.getByRole('button',{name:/^保\s*存$/}).click()
    await editor.waitFor({state:'hidden'})
    await page.getByRole('row').filter({hasText:'浏览器签发公章'}).waitFor()
    const title='浏览器盖章位置验证'
    await command(admin,'letters',{type:'save',kind:'seals',send:true,values:{
      title,caseId:signed.caseId,type:'合同',sealMode:'图片盖章',seal:'律所公章',copies:'1',
      recipient:'测试委托人',materials:signed.data.materials}})
    const seal=(await workspace(admin)).store.rows.find(r=>r.title===title && r.kind==='seals')
    const tasks=await (await reviewer.get('/api/oa/approval/pages/pending')).json()
    const pending=tasks.find(t=>t.data.source===seal.id)
    // The fixture contains a second client with the same name. This new seal requires its own review.
    const approveSeal={type:'action',id:pending.id,action:'通过'}
    const unreviewed=await reviewer.write('/api/oa/approval/commands','POST',{
      requestId:randomUUID(),command:{...approveSeal,values:{}}})
    assert.equal(unreviewed.status,400)
    assert.match((await unreviewed.json()).message,/人工复核处置结论/)
    const resolution={disposition:'排除同名或误判',note:'已核对同名测试客户的身份资料，确认与本案委托人不同'}
    await command(reviewer,'approval',{...approveSeal,values:resolution})
    await page.goto(base+'/#/letters/issued')
    await page.getByText('待盖章',{exact:true}).click()
    const sealRow=page.getByRole('row').filter({hasText:title})
    await sealRow.getByRole('button',{name:'文书盖章'}).click()
    const stamping=page.getByRole('dialog',{name:'合同图片盖章'})
    const pager=stamping.getByLabel('合同页码')
    await stamping.getByAltText('合同第 1 页').waitFor()
    await pager.fill('2')
    await pager.press('Enter')
    await stamping.getByAltText('合同第 2 页').waitFor()
    assert.equal(await stamping.locator('input[type=file]').count(),0)
    await stamping.getByLabel('选择印章').click()
    await page.locator('.ant-select-item-option').filter({hasText:'浏览器签发公章'}).click()
    await stamping.getByAltText('印章位置预览').waitFor()
    await stamping.getByLabel('合同盖章位置').click({position:{x:120,y:160}})
    await stamping.getByRole('button',{name:'生成盖章件并签发'}).click()
    await stamping.waitFor({state:'hidden'})
    await sealRow.waitFor({state:'hidden'})
    const issued=(await workspace(admin)).store.rows.find(r=>r.id===seal.id)
    assert.equal(issued.status,'已签发')
    assert.equal(issued.data.usedSealName,'浏览器签发公章')
    assert.equal(issued.data.conflictDecision,resolution.disposition+' · '+resolution.note)
    await page.goto(base + '/#/settings/flows')
    const intakeFlow = page.getByRole('row').filter({hasText:'受案审批'}).filter({hasText:'生效中'})
    await intakeFlow.getByRole('button',{name:'设计流程'}).waitFor()
    assert.equal(await page.getByRole('tab',{name:'受案审批设计'}).count(),0)
    const details = page.getByRole('dialog',{name:'流程配置详情'})
    await intakeFlow.getByRole('button',{name:'详情',exact:true}).click()
    await details.getByRole('heading',{name:'节点配置'}).waitFor()
    assert.equal(await details.getByText('流程试跑',{exact:true}).count(),0)
    await page.keyboard.press('Escape')
    await page.getByRole('button',{name:'新建流程'}).click()
    const wizard = page.getByRole('dialog',{name:'新建流程'})
    await wizard.getByRole('radio',{name:'按金额分级审批'}).check()
    await wizard.getByLabel('适用业务').click()
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option').filter({hasText:'日常申请'}).click()
    assert.equal(await wizard.getByRole('radio',{name:'按金额分级审批'}).isChecked(),true)
    await wizard.getByRole('button',{name:'下一步'}).click()
    await page.locator('.react-flow__node').filter({hasText:'金额分流'}).waitFor()
    const inspector = page.getByRole('complementary',{name:'流程属性'})
    await inspector.getByRole('heading',{name:'流程设置'}).waitFor()
    assert.equal(await page.locator('.canvas .react-flow__attribution').count(),0)
    assert.equal(await page.locator('.workspace h1').count(),1)
    assert.equal(await page.getByRole('combobox',{name:'查看流程版本'}).count(),0)
    await page.getByRole('button',{name:'添加节点'}).click()
    await page.getByRole('menuitem',{name:'人工审批'}).click()
    await inspector.getByLabel('候选角色',{exact:true}).waitFor()
    await inspector.getByRole('button',{name:'删除节点'}).click()
    await inspector.getByRole('switch',{name:'允许退补'}).waitFor()
    await page.getByRole('button',{name:'发布为日常申请流程'}).waitFor()
    page.once('dialog',d=>d.accept())
    await page.getByRole('button',{name:'返回流程列表'}).click()
    for (const business of ['开函','用章','开票','项目审批','归档','报销','借阅','日常申请']) {
      const row = page.getByRole('row').filter({hasText:business+'审批流程'})
      await row.getByRole('button',{name:'详情',exact:true}).click()
      await details.locator('td strong').filter({hasText:business+'审核'}).waitFor()
      await page.keyboard.press('Escape')
      await row.getByRole('button',{name:'设计流程'}).click()
      await page.locator('.react-flow__node').filter({hasText:business+'审核'}).waitFor()
      const publish = page.getByRole('button',{name:'发布为'+business+'流程'})
      await publish.waitFor()
      if (business === '用章') {
        await page.locator('.react-flow__node').filter({hasText:'用章审核'}).click()
        await page.getByLabel('节点名称',{exact:true}).fill('用章复核')
        await page.getByRole('button',{name:'保存草稿'}).click()
        await page.getByText('草稿已保存。',{exact:true}).waitFor()
        await page.getByRole('button',{name:'返回流程列表'}).click()
        await row.getByRole('button',{name:'详情',exact:true}).click()
        await details.locator('td strong').filter({hasText:'用章审核'}).waitFor()
        await details.getByRole('combobox',{name:'查看配置版本'}).click()
        await page.locator('.ant-select-dropdown:visible .ant-select-item-option').filter({hasText:'工作草稿'}).click()
        await details.locator('td strong').filter({hasText:'用章复核'}).waitFor()
        await details.locator('.ant-drawer-close').click()
        await row.getByRole('button',{name:'设计流程'}).click()
        await publish.click()
        await page.getByText(/用章审批流程」已发布 V2/).waitFor()
      }
      await page.getByRole('button',{name:'返回流程列表'}).click()
      if (business === '用章') await row.getByText('V2',{exact:true}).waitFor()
    }
    await intakeFlow.getByRole('button',{name:'设计流程'}).click()
    const review = page.locator('.react-flow__node[data-id="review"]')
    await review.waitFor()
    await page.getByRole('button',{name:'模拟审批路径'}).click()
    const simulation = page.getByRole('dialog',{name:'模拟审批路径'})
    const simulationResponse = page.waitForResponse(r => r.url().endsWith('/api/config/flows/preview'))
    await simulation.getByRole('button',{name:'运行模拟'}).click()
    assert.equal((await simulationResponse).status(),200)
    await simulation.getByRole('button',{name:'在画布显示路径'}).click()
    const rect = await review.boundingBox()
    await page.mouse.move(rect.x + 35, rect.y + 27)
    await page.mouse.down()
    await page.mouse.move(rect.x + 65, rect.y + 68,{steps:12})
    await page.mouse.up()
    await review.click()
    await page.locator('#flow-candidate-roles').click()
    const reviewerRole = page.locator('.ant-select-dropdown:visible').getByText('受案审查员',{exact:true})
    await reviewerRole.click()
    await reviewerRole.click()
    await page.keyboard.press('Escape')
    const line = page.locator('.react-flow__edge[data-id*="start"] path.react-flow__edge-path').first()
    const point = await line.evaluate(path => {
      const middle = path.getPointAtLength(path.getTotalLength()/2)
      const p = new DOMPoint(middle.x,middle.y).matrixTransform(path.getScreenCTM())
      return {x:p.x,y:p.y}
    })
    await page.mouse.click(point.x,point.y)
    await page.getByLabel('连线目标').click()
    await page.locator('.ant-select-dropdown:visible').getByText('完成登记',{exact:true}).click()
    await page.locator('.react-flow__node[data-id="start"]').click()
    await page.getByRole('combobox',{name:'下一节点',exact:true}).click()
    await page.locator('.ant-select-dropdown:visible').getByText(/受案审查/).click()
    await page.getByRole('button',{name:'保存草稿'}).click()
    await page.getByText('草稿已保存。',{exact:true}).waitFor()
    await page.getByRole('button',{name:'发布为受案流程'}).click()
    await page.getByText(/已发布 V3，可在审批中心/).waitFor()
    await page.getByRole('button',{name:'返回流程列表'}).click()
    await intakeFlow.getByText('V3',{exact:true}).waitFor()
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
    await vite.close()
  }
})
