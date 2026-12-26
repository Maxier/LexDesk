import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { preview } from '../apps/web/node_modules/vite/dist/node/index.js'
import { chromium } from '../apps/web/node_modules/playwright-core/index.mjs'

const api=process.env.LEXDESK_URL
assert.equal(api,'http://127.0.0.5:5177','Only run against the disposable system suite')

test('管理员在律所基础信息修改编号、替换模板、恢复内置，普通账号无权访问', async t=>{
  const dist=resolve('.local/qa-web')
  const server=await preview({root:dist,configFile:false,logLevel:'error',build:{outDir:dist},
    preview:{host:'127.0.0.1',port:0,proxy:{'/api':api}}})
  const url='http://127.0.0.1:'+server.httpServer.address().port
  const browser=await chromium.launch({executablePath:process.env.LEXDESK_BROWSER,headless:true})
  t.after(()=>browser.close())
  t.after(()=>server.close())
  async function signIn(username,password) {
    const page=await browser.newPage({viewport:{width:1420,height:1010}})
    page.setDefaultTimeout(12000)
    await page.goto(url)
    await page.locator('#workspace-login_username').fill(username)
    await page.locator('#workspace-login_password').fill(password)
    async function submit() {
      const login=page.waitForResponse(r=>r.url().endsWith('/api/auth/login'))
      await page.locator('.lex-login-submit').click()
      return (await login).status()
    }
    let status=await submit()
    if (status===429) {
      // The preceding auth tests exercise this same loopback IP's one-minute login quota.
      await new Promise(resolve=>setTimeout(resolve,61000))
      await page.locator('#workspace-login_password').fill(password)
      status=await submit()
    }
    assert.equal(status,204)
    await page.locator('.home-page,.hz-home').first().waitFor()
    if (username==='admin') {
      await page.getByRole('button',{name:/开始设置|继续设置/}).click()
      await page.locator('.firm-guide-step').first().waitFor()
      assert.equal(await page.locator('.firm-guide-step').count(),6)
      await page.getByRole('button',{name:'填写资料'}).click()
    } else {
      assert.equal(await page.getByRole('button',{name:/开始设置|继续设置/}).count(),0)
      await page.goto(url+'/#/settings/firmProfile?section=guide')
    }
    return page
  }
  const page=await signIn('admin',process.env.LEXDESK_CONFIG_TEST_A)
  const panel=page.locator('.firm-profile')
  const save=async()=>{
    const request=page.waitForResponse(r=>r.url().endsWith('/api/oa/settings/firm-profile') && r.request().method()==='POST')
    await panel.getByRole('button',{name:'保存设置'}).click()
    const response=await request
    assert.equal(response.status(),200)
    await page.getByText('已保存律所基础信息',{exact:true}).first().waitFor()
    await panel.locator('button[type=submit]:disabled').waitFor()
  }
  await panel.locator('#name').fill('远山律师事务所')
  await panel.locator('#shortName').fill('远山律所')
  await panel.locator('#numberPrefix').fill('远山律')
  await panel.locator('#address').fill('示范大街16号')
  await panel.locator('#aidCourt').fill('示例区人民法院')
  await panel.locator('#province').fill('湖北')
  await page.locator('.ant-select-item-option').filter({hasText:'湖北省'}).click()
  await panel.locator('#city').fill('宜昌市')
  await panel.getByText(/当前采用湖北.*宜昌/).waitFor()
  await panel.getByText('远山律',{exact:true}).first().waitFor()
  await panel.locator('input[type=file]').first().setInputFiles(resolve('services/intake-flow/src/main/resources/letters/civil.docx'))
  await panel.getByText(/待上传.*civil.docx/).waitFor()
  await save()
  await page.reload()
  await panel.locator('a[title="civil.docx"]').waitFor()
  assert.equal(await panel.locator('#name').inputValue(),'远山律师事务所')
  assert.equal(await panel.locator('#numberPrefix').inputValue(),'远山律')
  await page.locator('.nav-brand').filter({hasText:'远山律所'}).waitFor({state:'attached'})
  await page.screenshot({path:'.local/firm-profile-desktop.png',fullPage:true,animations:'disabled'})
  await page.setViewportSize({width:390,height:844})
  assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+2))
  await page.setViewportSize({width:1420,height:1010})
  await panel.getByRole('button',{name:'恢复内置'}).click()
  await save()
  await panel.locator('a[title="civil.docx"]').waitFor({state:'detached'})
  await page.getByRole('tab',{name:'首次使用引导'}).click()
  await page.locator('.firm-guide-step').first().waitFor()
  await page.getByRole('button',{name:'管理编号'}).click()
  const rules=page.locator('.firm-rules')
  for (const [kind,value] of [['案号','远山非诉'],['函号','远山函'],['档号','远山档'],['首函押金','0'],['收费标准','本所收费指引']]) {
    const row=rules.locator('[data-rule="'+kind+'"]')
    await row.getByRole('button',{name:'设置'+kind}).click()
    const editor=page.locator('.ant-drawer:visible').filter({hasText:'新增规则'}).last()
    await editor.locator('textarea#value,textarea[id$="_value"]').first().fill(value)
    await editor.getByRole('button',{name:/保\s*存/}).click()
    await row.getByRole('button',{name:'发布版本'}).click()
    await page.getByRole('button',{name:'确认发布版本'}).click()
    await row.getByRole('button',{name:'新增版本'}).waitFor()
  }
  await page.reload()
  await rules.getByText(/^（\d{4}）远山非诉字第0001号$/).waitFor()
  await rules.getByText(/^远山函-\d{4}-0001$/).waitFor()
  await rules.getByText(/^远山档-\d{4}-0001$/).waitFor()
  await rules.getByText('0.00 元',{exact:true}).waitFor()
  await page.screenshot({path:'.local/firm-rules.png',fullPage:true,animations:'disabled'})
  await page.getByRole('tab',{name:'首次使用引导'}).click()
  await page.locator('.firm-guide').getByText(/首函押金 0.00 元/).waitFor()
  await page.locator('.firm-guide').getByText(/尚未启用印章|已启用 \d+ 枚印章/).waitFor()
  await page.screenshot({path:'.local/firm-guide.png',fullPage:true,animations:'disabled'})
  await page.setViewportSize({width:390,height:844})
  assert.ok(await page.locator('.firm-guide').evaluate(el=>el.scrollWidth<=el.clientWidth+2))
  await page.setViewportSize({width:1420,height:1010})
  await page.getByRole('button',{name:'人员管理',exact:true}).click()
  await page.getByRole('button',{name:'返回首次使用引导'}).click()
  await page.locator('.firm-guide-step').first().waitFor()
  await page.goto(url+'/#/work/tools')
  await page.locator('.tools-stack').getByText(/湖北.*宜昌/).waitFor()
  const ordinary=await signIn('lawyer.b',process.env.LEXDESK_CONFIG_TEST_B)
  await ordinary.getByText('当前岗位无权访问').waitFor()
  assert.equal(await ordinary.locator('.firm-profile').count(),0)
})
