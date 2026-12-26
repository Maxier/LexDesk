import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { chromium } from '../apps/web/node_modules/playwright-core/index.mjs'
import { createServer } from '../apps/web/node_modules/vite/dist/node/index.js'

// Exercise the connected web form with the real domain rules and an isolated workspace.
const base = process.env.LEXDESK_WEB_URL || 'http://127.0.0.1:5178'
const vite = await createServer({
  root: fileURLToPath(new URL('../apps/web/', import.meta.url)),
  configFile: false, server: { middlewareMode: true, watch: null, hmr:false, ws:false }, logLevel: 'error',
})
const browser = await chromium.launch(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : { channel: 'chrome' })
try {
  const { seed } = await vite.ssrLoadModule('/src/demo/seed.ts')
  const { execute, query, view } = await vite.ssrLoadModule('/src/domain/workspace.ts')
  const page = await browser.newPage({ viewport: { width: 1440, height: 940 }, locale: 'zh-CN', reducedMotion: 'reduce' })
  page.setDefaultTimeout(8000)
  const errors = [], requests = []
  page.on('pageerror', e => errors.push(e.message))
  const id = 'p3'
  let store
  await page.route('**/api/**', async route => {
    const request = route.request()
    const { pathname, searchParams } = new URL(request.url())
    const reply = json => route.fulfill({json})
    try {
      if (pathname === '/api/realtime/workspace/negotiate' && request.method() === 'POST')
        return route.fulfill({status:404}) // This isolated fixture has no realtime backend.
      if (pathname === '/api/auth/me') return reply({ id, permissions: [], appearance: 'mist' })
      if (pathname === '/api/auth/csrf') return reply({token:'fixture'})
      if (pathname === '/api/oa/workspace') return reply({ firmName:'测试律所', store:view(store,id,[]) })
      if (pathname === '/api/oa/cases/pages/intake/list')
        return reply(query(store,id,'cases',{ ...Object.fromEntries(searchParams), intent:'list', page:'intake' },[]))
      if (pathname === '/api/oa/cases/commands/approval-preview' || pathname === '/api/oa/cases/commands') {
        const preview = pathname.endsWith('approval-preview')
        const command = preview ? request.postDataJSON() : request.postDataJSON().command
        execute(preview ? structuredClone(store) : store, id, 'cases', command)
        // An unchanged field is omitted from the patch. Verify what the user actually saved.
        const savedTeam = command.values.team ?? command.original?.team
        requests.push([preview ? 'preview' : command.send ? 'submit' : 'draft',savedTeam])
        return reply(preview ? {plan:null} : {})
      }
      throw Error('Unexpected request ' + pathname)
    } catch (e) {
      errors.push(e.message)
      return route.fulfill({ status:400, json:{message:e.message} })
    }
  })
  const dialog = page.getByRole('dialog')
  const team = dialog.getByRole('combobox',{ name:'案件归属' })
  const personal = dialog.getByText('个人办理',{exact:true})
  const button = name => page.getByRole('button',{ name, exact:true })
  for (const scenario of ['member', 'changed', 'none', 'cleared', 'personal']) {
    store = seed()
    const actor = store.rows.find(r => r.id === id)
    const record = store.rows.find(r => r.id === 'case11')
    record.owner = record.data.lawyer = id
    record.team = scenario === 'personal' ? '' : scenario === 'changed' || scenario === 'none' ? 't2' : 't1'
    if (scenario === 'none') actor.data.teams = ''
    store.rows.find(r => r.id === 't2').title = '所务管理'
    requests.length = 0
    await page.goto('about:blank')
    await page.goto(base + '/#/cases/intake')
    await page.getByText('新增受案申请',{ exact:true }).click()
    await personal.waitFor()
    assert.equal(await team.count(),scenario === 'none' ? 0 : 1)
    if (scenario === 'none' || scenario === 'personal') {
      await button('保存草稿').click()
      await dialog.waitFor({state:'hidden'})
      assert.deepEqual(requests,[['draft','']])
      requests.length = 0
    } else {
      await page.keyboard.press('Escape')
      await dialog.waitFor({state:'hidden'})
    }
    const edit = () => page.locator('tr[data-row-key="case11"]').getByRole('button',{name:'编辑'}).click()
    await edit()
    await dialog.waitFor()
    if (scenario === 'changed' || scenario === 'none')
      await dialog.getByText(/原所属团队已不可用/).waitFor()
    if (scenario === 'none' || scenario === 'personal') {
      await personal.waitFor()
    } else {
      if (scenario !== 'changed') await dialog.getByText('争议解决团队',{exact:true}).waitFor()
      await team.click()
      const choices = page.locator('.ant-select-dropdown:visible .ant-select-item-option')
      await choices.first().waitFor()
      assert.deepEqual(await choices.allTextContents(), ['个人办理','争议解决团队'])
      await choices.nth(scenario === 'cleared' ? 0 : 1).click()
    }
    const expected = ['none','cleared','personal'].includes(scenario) ? '' : 't1'
    await button('保存草稿').click()
    await dialog.waitFor({state:'hidden'})
    assert.deepEqual(requests,[['draft',expected]])
    await edit()
    if (!expected) await personal.waitFor()
    await button('提交受案审批').click()
    await dialog.waitFor({state:'hidden'})
    assert.deepEqual(requests,[['draft',expected],['preview',expected],['submit',expected]])
    assert.equal(record.team,expected)
    assert.equal(store.rows.find(r => r.kind === 'tasks' && r.data.source === record.id).team,expected)
    assert.deepEqual(errors,[])
    console.log('Passed intake team selection, draft, preview and submit for ' + scenario)
  }
  for (const memberships of ['', 't1']) {
    store = seed()
    store.rows.find(r=>r.id === id).data.teams = memberships
    store.flowRoutes = [{business:'受案',team:'',name:'受案登记',version:1,releaseId:'test-intake'}]
    for (const [path,open] of [
      ['work/home',page.locator('.shortcuts').getByText('受案登记')],
      ['approval/launch',page.getByRole('button',{name:'发起受案登记'})],
    ]) {
      await page.goto('about:blank')
      await page.goto(base + '/#/' + path)
      await open.click()
      await personal.waitFor()
      assert.equal(await team.count(), memberships ? 1 : 0)
    }
  }
  assert.deepEqual(errors,[])
  console.log('Passed individual defaults from home and approval launch for members and non-members')
} finally {
  await browser.close()
  await vite.close()
}
