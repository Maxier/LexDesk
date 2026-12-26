import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { preview } from '../apps/web/node_modules/vite/dist/node/index.js'
import { chromium } from '../apps/web/node_modules/playwright-core/index.mjs'
import { randomUUID } from 'node:crypto'
import { login } from './session.mjs'

const api = process.env.LEXDESK_URL
assert.equal(api,'http://127.0.0.4:5177','Run with the isolated browser suite')
const browser=await chromium.launch({executablePath:process.env.LEXDESK_BROWSER,headless:true})
after(()=>browser.close())

// Exercise shipped bundles. API traffic goes to the temporary firm, not the developer's service.
async function serve(dir) {
  const server=await preview({
    root:resolve(dir),configFile:false,logLevel:'error',build:{outDir:resolve(dir)},
    preview:{host:'127.0.0.1',port:0,proxy:{'/api':{target:api, ws:true}}},
  })
  after(()=>server.close())
  return 'http://127.0.0.1:'+server.httpServer.address().port
}
const pc=await serve('.local/qa-web')
const mobile=await serve('.local/qa-h5')

test('登录页未登录刷新不误报，服务故障时提示，恢复后可正常刷新',async t=>{
  const page=await browser.newPage()
  t.after(()=>page.close())
  const login=page.locator('#workspace-login_username')
  const check=async (status,showError)=>{
    const response=page.waitForResponse(r=>r.url().endsWith('/api/auth/me'))
    if (page.url()==='about:blank') await page.goto(pc)
    else await page.reload()
    assert.equal((await response).status(),status)
    await login.waitFor()
    assert.equal(await page.locator('.lex-login .ant-alert').count(),showError ? 1 : 0)
    assert.equal(await page.locator('.lex-login-submit').isEnabled(),true)
  }
  await check(401,false)
  await check(401,false)
  await page.route('**/api/auth/me',route=>route.fulfill({status:503,body:''}))
  await check(503,true)
  await page.unroute('**/api/auth/me')
  await check(401,false)
})

test('桌面登录后刷新仍有会话，退出后刷新仅保留记住的账号，取消后不再带入',async t=>{
  const page=await browser.newPage()
  t.after(()=>page.close())
  await page.goto(pc)
  const account=page.locator('#workspace-login_username')
  const password=page.locator('#workspace-login_password')
  const checkbox=page.getByRole('checkbox',{name:'记住密码'})
  await account.fill('admin')
  await password.fill(process.env.LEXDESK_CONFIG_TEST_A)
  await checkbox.check()
  await page.locator('.lex-login-submit').click()
  const home=page.locator('.home-page,.hz-home').first()
  await home.waitFor()
  await page.reload()
  await home.waitFor()
  await page.getByRole('button',{name:/账号菜单/}).click()
  await page.getByRole('menuitem',{name:/退出本机/}).click()
  await page.getByRole('button',{name:/^退\s*出$/}).click()
  await account.waitFor()
  await page.reload()
  await account.waitFor()
  assert.equal(await account.inputValue(),'admin')
  assert.equal(await password.inputValue(),'')
  assert.ok(await checkbox.isChecked())
  const forgotten=page.waitForResponse(r=>r.url().endsWith('/login/forget'))
  await checkbox.uncheck()
  assert.ok((await forgotten).ok())
  await page.reload()
  await account.waitFor()
  assert.equal(await account.inputValue(),'')
  assert.equal(await checkbox.isChecked(),false)
})

test('手机 H5 使用真实账号进入工作日、案件、审批、日历，刷新后仍可用',async t=>{
  const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true})
  t.after(()=>page.close())
  const errors=[]
  page.on('pageerror',err=>errors.push(err.message))
  await page.goto(mobile)
  const fields=page.locator('.login-body input')
  await fields.first().fill('admin')
  await fields.nth(1).fill(process.env.LEXDESK_CONFIG_TEST_A)
  const workspace=page.waitForResponse(r=>r.url().endsWith('/api/oa/workspace'))
  await page.locator('.login-submit').click()
  assert.equal((await workspace).status(),200)
  for (const label of ['案件','审批','日历','工作日']) {
    const tab=page.locator('.tab-bar').getByText(label,{exact:true})
    await tab.click()
    await page.locator('.tab-bar .active-tab').filter({hasText:label}).waitFor()
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),label+'横向溢出')
  }
  await page.reload()
  await page.locator('.tab-bar').waitFor()
  assert.deepEqual(errors,[])
})

test('同一申请由手机 H5 审批，桌面端刷新后显示真实办理结果',async t=>{
  const owner=await login('admin',process.env.LEXDESK_CONFIG_TEST_A)
  const catalog=await (await owner.get('/api/config/flows')).json()
  const roleId=catalog.roles.find(r=>r.name==='受案审查员' && !r.businessKey).id
  const path='/api/config/flows/'+randomUUID()
  const nodes=[
    {id:'start',kind:'start',label:'开始',x:0,y:0},
    {id:'decision',kind:'approval',label:'外勤审批',x:200,y:0,roleId,excludeApplicant:true},
    {id:'end',kind:'end',label:'结束',x:400,y:0},
  ]
  const edges=[{source:'start',target:'decision',branch:''},{source:'decision',target:'end',branch:''}]
  const draft=await owner.write(path,'PUT',{name:'跨端办公验证',revision:0,graph:{business:'日常申请',nodes,edges}})
  assert.equal(draft.status,200)
  const published=await owner.write(path+'/publish','POST',{revision:(await draft.json()).revision,activate:true})
  assert.equal(published.status,200)
  const title='跨端外勤验收'
  const submitted=await owner.write('/api/oa/office/commands','POST',{requestId:randomUUID(),command:{
    type:'save',kind:'office',send:true,values:{title,type:'外勤',day:new Date().toLocaleDateString('sv-SE'),content:'调取案卷'},
  }})
  assert.equal(submitted.status,204,await submitted.text())
  const desktop=await browser.newPage()
  const phone=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true})
  t.after(()=>Promise.all([desktop.close(),phone.close()]))
  await desktop.goto(pc)
  await desktop.locator('#workspace-login_username').fill('admin')
  await desktop.locator('#workspace-login_password').fill(process.env.LEXDESK_CONFIG_TEST_A)
  await desktop.locator('.lex-login-submit').click()
  await desktop.locator('.home-page,.hz-home').first().waitFor()
  await desktop.goto(pc+'/#/approval/initiated')
  const row=desktop.getByRole('row').filter({hasText:title})
  await row.getByText('审批中',{exact:true}).first().waitFor()
  await phone.goto(mobile)
  const fields=phone.locator('.login-body input')
  await fields.first().fill('lawyer.b')
  await fields.nth(1).fill(process.env.LEXDESK_CONFIG_TEST_B)
  await phone.locator('.login-submit').click()
  await phone.locator('.tab-bar').getByText('审批',{exact:true}).click()
  await phone.locator('.approval-item').filter({hasText:title}).click()
  await phone.locator('.sticky-footer .primary').getByText('通过',{exact:true}).or(
    phone.locator('.sticky-footer .primary').filter({hasText:/^通过$/})).first().click()
  await phone.locator('.sticky-footer .primary').filter({hasText:'确认通过'}).click()
  await phone.getByText('审批已通过',{exact:true}).waitFor()
  await desktop.reload()
  await row.getByText('已通过',{exact:true}).first().waitFor()
})

process.env.LEXDESK_WEB_URL=pc
await import('./login-puzzle-dialog.mjs')
