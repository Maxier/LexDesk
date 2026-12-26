import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { chromium } from '../apps/web/node_modules/playwright-core/index.mjs'

// Run against the Vite development server. Fixtures stay in this browser context.
const base = process.env.LEXDESK_WEB_URL || 'http://127.0.0.1:5178'
const browser = await chromium.launch(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : { channel: 'chrome' })
const shots = process.env.LEXDESK_SCREENSHOTS
try {
  if (shots) await mkdir(shots, { recursive: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const shot = async name => {
    if (shots) await page.screenshot({ path: shots + '/' + name + '.png', animations: 'disabled' })
  }
  const selectTheme = async label => {
    await page.getByRole('button',{name:'切换主题'}).click()
    await page.getByRole('menuitem',{name:label,exact:true}).press('Enter')
    await page.locator('button[aria-label="切换主题"][title="切换主题（'+label+'）"]').waitFor()
  }
  await page.goto(base)
  await page.getByRole('form', { name: '账号登录' }).waitFor()
  assert.equal(await page.locator('html').getAttribute('data-material'), 'horizon')
  await selectTheme('白色')
  await page.locator('html[data-material="white"] .lex-login').waitFor()
  await shot('white-login')
  await selectTheme('雾白玻璃')
  await page.reload()
  await page.locator('html[data-material="mist"] .lex-login').waitFor()
  await selectTheme('白色')
  await page.goto(base + '/?mode=demo')
  await page.getByRole('region', { name: '案件概览' }).waitFor()
  await page.getByText('近 30 天', { exact: true }).click()
  await page.getByRole('img', { name: /^近 30 天案件动态/ }).waitFor()
  await page.getByRole('link', { name: '跳到页面内容' }).focus()
  await page.keyboard.press('Enter')
  assert.equal(await page.evaluate(() => document.activeElement.id), 'workspace-content')
  await page.getByRole('button', { name: /最近受理/ }).click()
  await page.getByRole('dialog').waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({state:'hidden'})
  await shot('home')
  await page.goto(base + '/?mode=demo#/cases/cases')
  const search = page.getByRole('textbox', { name: '搜索记录' })
  const row = page.locator('.ant-table-tbody tr[data-row-key]').first()
  const heights = []
  for (const label of ['宽松','中等','紧凑']) {
    await page.getByRole('button',{name:/列表密度/}).click()
    await page.getByRole('menuitem',{name:label,exact:true}).click()
    await page.getByRole('button',{name:'列表密度（'+label+'）'}).waitFor()
    heights.push((await row.boundingBox()).height)
  }
  assert.ok(heights[0]>heights[1] && heights[1]>heights[2], 'Each density must change the actual row height')
  await search.fill('没有这个案件 12345')
  await page.getByText('没有符合筛选条件的记录').waitFor()
  await page.getByRole('button', { name: '清除筛选' }).click()
  assert.equal(await search.inputValue(), '')
  await page.setViewportSize({ width: 390, height: 844 })
  const filter = page.getByRole('button', { name: '筛选', exact: true })
  await filter.click()
  await page.getByRole('combobox', { name: '按状态筛选' }).click()
  await page.locator('.ant-select-dropdown:visible .ant-select-item-option').first().click()
  await page.getByRole('button', { name: '收起筛选（1）' }).click()
  await page.getByRole('button', { name: '筛选（1）' }).waitFor()
  const action = page.locator('.row-action-trigger').first()
  assert.ok((await action.boundingBox()).width < 55)
  await action.click()
  await page.getByRole('menuitem', {name:'详情'}).click()
  await page.getByRole('dialog').waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({state:'hidden'})
  await shot('ledger-mobile')

  const {store, graph} = await page.evaluate(async () => {
    const {seed} = await import('/src/demo/seed.ts')
    const {template} = await import('/src/config/graph.tsx')
    return {store:seed(),graph:template()}
  })
  const staff=store.rows.filter(r=>r.kind==='people')
  const extra=Array.from({length:100-staff.length},(_,i)=>({
    ...staff[0],id:'test-staff-'+i,title:'测试成员'+i,data:{...staff[0].data, account:'staff.'+i},
  }))
  const demoStore={...store,rows:[...store.rows,...extra]}
  await page.evaluate(s=>localStorage.setItem('lexdesk.pro.demo.v1',JSON.stringify(s)),demoStore)
  await page.setViewportSize({width:1440,height:900})
  await page.goto(base+'/?mode=demo#/settings/roles')
  await page.reload()
  await page.locator('[data-row-key="reviewer"]').getByRole('button',{name:'编辑',exact:true}).click()
  const choose=page.getByRole('button',{name:'选择成员',exact:true})
  await choose.click()
  const picker=page.getByRole('dialog',{name:'选择授权成员'})
  await picker.getByText('共 100 人',{exact:true}).waitFor()
  const memberSearch=picker.getByRole('textbox',{name:'搜索成员'})
  await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='搜索成员')
  const last=extra.at(-1)
  await memberSearch.fill(last.data.account)
  await picker.getByRole('checkbox',{name:last.title+' · '+last.data.account,exact:true}).check()
  await picker.getByRole('button',{name:/确\s*定/}).click()
  await choose.click()
  await memberSearch.fill(last.data.account)
  assert.ok(await picker.getByRole('checkbox',{name:last.title+' · '+last.data.account,exact:true}).isChecked())
  await picker.getByRole('button',{name:/取\s*消/}).click()
  const actor=store.rows.find(r=>r.id==='p1')
  const form={id:'fixture',name:'案件受理申请表',published:0,revision:1,dirty:true,fields:[],
    designer:{rule:[{type:'input',field:'case',title:'案件名称'}],options:{form:{layout:'vertical'}}}}
  const flow={id:'fixture',name:'受案审批',business:'受案',published:0,revision:1,dirty:true,graph}
  const catalogSql = await readFile(new URL('../services/form-designer/components.sql', import.meta.url), 'utf8')
  const components = Array.from(catalogSql.matchAll(/\('(fc:[^']+)',\s*'([^']+)',\s*'([^']+)'/g),
    ([,code,label,paletteGroup]) => ({code,label,paletteGroup,defaultRequired:false,defaultOptions:[]}))
  const api={
    'auth/me':{id:actor.id,displayName:actor.title,teams:[],permissions:['roles.manage','flows.edit','flows.publish']},
    'oa/workspace':{firmName:'演示律所',store},'auth/appearance':{},
    'config/forms':[form],'config/forms/fixture':form,
    'config/forms/components':components,
    'config/flows':{roles:[],flows:[flow]},'config/flows/fixture':flow,
  }
  await page.route('**/api/**', route=>{
    const key=new URL(route.request().url()).pathname.slice(5)
    return route.fulfill({status: key in api ? 200 : 404,json:api[key] || {}})
  })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(base + '/#/settings/forms')
  await page.getByRole('button',{name:'设计表单'}).click()
  const canvas=page.frameLocator('iframe[title="表单设计画布"]')
  await canvas.getByText('案件名称',{exact:true}).first().waitFor()
  await canvas.locator('html[data-material="white"] ._fc-m-drag').waitFor()
  await shot('white-form')
  await selectTheme('深色')
  await canvas.locator('html[data-theme="dark"] ._fc-m-drag').waitFor()
  await shot('form-dark')
  await page.getByRole('button',{name:'返回表单列表'}).click()
  await page.goto(base + '/#/settings/flows')
  await page.getByRole('row').filter({hasText:'受案审批'}).getByRole('button',{name:'设计流程'}).click()
  await page.locator('.react-flow__node').first().click()
  await page.getByLabel('节点名称').waitFor()
  await shot('flow-dark')
  await selectTheme('白色')
  await page.getByLabel('节点名称').waitFor()
  await shot('white-flow')
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.getByLabel('节点名称').waitFor()
  assert.equal(await page.locator('.workspace-view > *').first().evaluate(el=>getComputedStyle(el).animationName),'none')
  assert.deepEqual(errors,[])
  console.log('Passed dashboard navigation, narrow-screen filters and actions, editor frames, dark theme and reduced motion.')
} finally { await browser.close() }
