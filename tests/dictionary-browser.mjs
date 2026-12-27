import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { readFile } from 'node:fs/promises'
import { chromium } from '../apps/web/node_modules/playwright-core/index.mjs'
import { createServer } from '../apps/web/node_modules/vite/dist/node/index.js'

const base=process.env.LEXDESK_WEB_URL || 'http://127.0.0.1:5178'
const vite=await createServer({root:fileURLToPath(new URL('../apps/web/',import.meta.url)),configFile:false,
  server:{middlewareMode:true,watch:null,hmr:false,ws:false},logLevel:'error'})
const browser=await chromium.launch(process.env.CHROME_BIN ? {executablePath:process.env.CHROME_BIN} : {channel:'chrome'})
try {
  const {seed}=await vite.ssrLoadModule('/src/demo/seed.ts')
  const {view,execute,query}=await vite.ssrLoadModule('/src/domain/workspace.ts')
  const store=seed(), id='p1'
  const sql=await readFile(new URL('../services/form-designer/components.sql',import.meta.url),'utf8')
  const components=[...sql.matchAll(/\('(fc:\w+)', '([^']+)', '(\w+)',/g)]
    .map(([,code,label,paletteGroup])=>({code,label,paletteGroup,defaultOptions:[]}))
  const design={id:'dd',name:'测试费用表',revision:1,published:0,dirty:true,fields:[],designer:{
    rule:[{type:'select',_fc_drag_tag:'select',title:'费用类型',field:'fee',options:[{label:'手填选项',value:'手填选项'}]}],options:{}}}
  const page=await browser.newPage({viewport:{width:1440,height:940},locale:'zh-CN',reducedMotion:'reduce'})
  page.setDefaultTimeout(12000)
  const errors=[]
  let paletteRequests=0, draftRequests=0
  let releasePalette
  const paletteReady=new Promise(resolve=>{releasePalette=resolve})
  page.on('pageerror',e=>errors.push(e.message))
  await page.route('**/api/**',async route=>{
    const req=route.request(),{pathname,searchParams}=new URL(req.url())
    const reply=json=>route.fulfill({json})
    if(pathname==='/api/auth/me') return reply({id,permissions:['flows.edit','flows.publish'],appearance:'horizon'})
    if(pathname==='/api/auth/csrf') return reply({token:'fixture'})
    if(pathname==='/api/oa/workspace') return reply({firmName:'测试律所',store:view(store,id,[])})
    if(pathname==='/api/oa/settings/commands') {
      execute(store,id,'settings',req.postDataJSON().command)
      return reply({})
    }
    if(pathname==='/api/oa/finance/pages/expenses/list')
      return reply(query(store,id,'finance',{...Object.fromEntries(searchParams),intent:'list',page:'expenses'},[]))
    if(pathname==='/api/config/forms/components') {
      paletteRequests++
      await paletteReady
      return reply(components)
    }
    if(pathname==='/api/config/forms') return reply([design])
    if(pathname==='/api/config/forms/dd') {
      if(req.method()==='PUT') { Object.assign(design,req.postDataJSON()); return reply({revision:2}) }
      draftRequests++
      return reply(design)
    }
    return route.fulfill({status:404,json:{}})
  })
  try {
    const button=name=>page.getByRole('button',{name})
    const go=async path=>{await page.goto('about:blank');await page.goto(base+'/#/'+path)}
    await go('settings/dictionaries')
    await button('新增选项').click()
    await page.getByLabel('选项名称',{exact:true}).fill('异地调查费')
    await page.locator('.ant-modal .ant-btn-primary').click()
    await page.getByText('异地调查费',{exact:true}).waitFor()
    await button('上移异地调查费').click()
    await page.locator('.ant-table-tbody tr:nth-child(4)').getByText('异地调查费').waitFor()
    await button('新增字典').click()
    await page.getByLabel('字典名称',{exact:true}).fill('耗材类别')
    await page.getByLabel('字典编码',{exact:true}).fill('office_supplies')
    await page.getByLabel('首个选项',{exact:true}).fill('笔芯')
    await page.locator('.ant-modal .ant-btn-primary').click()
    await page.getByText('笔芯',{exact:true}).waitFor()
    await go('settings/dictionaries')
    await page.getByText('异地调查费',{exact:true}).waitFor()
    if(process.env.DICT_SCREENSHOT) await page.screenshot({path:process.env.DICT_SCREENSHOT})
    await go('finance/expenses')
    await page.getByText('新增报销单',{exact:true}).click()
    await page.getByRole('combobox',{name:'费用类别'}).click()
    await page.locator('.ant-select-item-option-content').getByText('异地调查费',{exact:true}).waitFor()
    await go('settings/forms')
    // The list and empty canvas must work even if the palette is still in flight.
    const studio=page.frameLocator('iframe[title="表单设计画布"]')
    try {
      await button('设计表单').waitFor()
      await studio.locator('script[src*="index.umd"]').waitFor({state:'attached'})
      assert.equal(draftRequests,0)
      await button('设计表单').click()
      await page.getByLabel('表单名称',{exact:true}).waitFor()
      assert.equal(draftRequests,1)
      assert.equal(await button('填写预览').isDisabled(),true)
    } finally { releasePalette() }
    const tools=studio.locator('._fc-l-menu')
    await tools.locator('.icon-menu').waitFor()
    assert.equal(await tools.locator('.icon-ai').count(),0,'表单设计器不应显示 AI 入口')
    await tools.locator('.icon-script').click()
    await studio.getByText('渲染规则',{exact:true}).first().waitFor()
    await tools.locator('.icon-menu').click()
    await button('绑定字典').click()
    await page.getByRole('combobox',{name:'费用类型关联字典'}).click()
    await page.getByText('费用类别 · expenses.type',{exact:true}).click()
    await page.locator('.ant-modal .ant-btn-primary').click()
    // A designer identifier cannot replace the draft's display name. Keep the binding on retry.
    await studio.getByText('表单设置',{exact:true}).first().click()
    await studio.getByLabel(/表单标识/).first().fill('费用表')
    const name=page.getByLabel('表单名称',{exact:true})
    await name.fill('　 ')
    await button('保存草稿').click()
    await page.getByText('请在左上角填写表单名称后再保存。',{exact:true}).waitFor()
    assert.equal(await name.evaluate(el=>document.activeElement===el),true)
    assert.equal(design.name,'测试费用表')
    await name.fill(' 测试费用表 ')
    await button('保存草稿').click()
    await page.getByText('表单草稿已保存').waitFor()
    assert.equal(design.name,'测试费用表')
    assert.equal(design.designer.options.formName,'费用表')
    assert.equal(design.designer.dictionaryBindings.fee,'expenses.type')
    await button('填写预览').click()
    const preview=page.frameLocator('iframe[title="申请表单内容"]')
    await preview.locator('.ant-select').first().click()
    await preview.getByText('异地调查费',{exact:true}).waitFor()
    assert.equal(await preview.locator('script[src*="index.umd"]').count(),0)
    await button('返回设计').click()
    await button('返回表单列表').click()
    await button('设计表单').waitFor()
    assert.equal(paletteRequests,1)
    assert.deepEqual(errors,[])
    console.log('Passed dictionary edits, reload, expenses picker, designer binding and preview')
  } catch(e) {
    console.error(errors,(await page.locator('body').innerText()).slice(-490))
    throw e
  }
} finally {
  await browser.close()
  await vite.close()
}
