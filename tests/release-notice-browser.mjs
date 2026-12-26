import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { chromium } from '../apps/web/node_modules/playwright-core/index.mjs'
import { createServer } from '../apps/web/node_modules/vite/dist/node/index.js'

const base = process.env.LEXDESK_WEB_URL
assert.equal(new URL(base).hostname, '127.0.0.1')
const vite = await createServer({
  root:fileURLToPath(new URL('../apps/web/',import.meta.url)), configFile:false,
  server:{middlewareMode:true,watch:null,hmr:false,ws:false},logLevel:'error',
})
const browser = await chromium.launch(process.env.CHROME_BIN ? { executablePath:process.env.CHROME_BIN } : { channel:'chrome' })
try {
  const { seed } = await vite.ssrLoadModule('/src/demo/seed.ts')
  const { query, view } = await vite.ssrLoadModule('/src/domain/workspace.ts')
  const store = seed(), id = 'p1'
  const page = await browser.newPage({ viewport:{ width:1440, height:960 }, reducedMotion:'reduce' })
  await page.clock.install()
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const first = 'a'.repeat(40), second = 'b'.repeat(40), third = 'c'.repeat(40)
  let loaded = '', deployed = first, requests = 0
  await page.route('**/api/**', route => {
    const { pathname,searchParams } = new URL(route.request().url())
    const reply = json => route.fulfill({json})
    if (pathname === '/api/auth/me') return reply({id,permissions:[],appearance:'horizon'})
    if (pathname === '/api/oa/workspace') return reply({firmName:'测试律所',store:view(store,id,[])})
    if (pathname === '/api/oa/work/pages/calendar/list')
      return reply(query(store,id,'work',{...Object.fromEntries(searchParams),intent:'list',page:'calendar'},[]))
    return route.fulfill({status:404,json:{}})
  })
  await page.route(base+'/?check=updates', async route => {
    const response = await route.fetch()
    const html = await response.text()
    const commit = route.request().isNavigationRequest() ? loaded : deployed
    const meta = '<meta name="lexdesk-commit" content="'+commit+'">'
    await route.fulfill({ response, body:loaded ? html.replace('</head>',meta+'</head>') : html })
  })
  await page.route('**/version.json*', route => {
    requests++
    if (deployed === 'offline') return route.abort()
    if (deployed === 'html') return route.fulfill({ contentType:'text/html', body:'<html></html>' })
    return route.fulfill({ json:{ commit:deployed } })
  })
  const notice = page.locator('.release-notice')
  const refresh = notice.getByRole('button', { name:'立即刷新' })
  const check = async (event='lexdesk:release-check') => {
    const checked = page.waitForEvent('requestfinished', request => request.url().includes('/version.json'))
    await page.evaluate(type => window.dispatchEvent(new Event(type)), event)
    await checked
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
  }
  await page.goto(base+'/?check=updates')
  await page.locator('.hz-hero').waitFor()
  assert.equal(requests,0,'Unversioned local installs must not poll')
  loaded = first
  await page.reload()
  await page.locator('.hz-hero').waitFor()
  await check()
  assert.equal(await notice.count(),0)
  for (deployed of ['html','invalid']) {
    await check()
    assert.equal(await notice.count(),0)
  }
  deployed = second
  const before = requests
  await page.clock.fastForward(600000)
  assert.equal(requests,before,'No periodic version checks in an active tab')
  assert.equal(await notice.count(),0)
  await page.evaluate(() => {
    Object.defineProperty(document,'hidden',{value:true, configurable:true})
    window.dispatchEvent(new Event('lexdesk:release-check'))
  })
  assert.equal(requests,before,'No background checks')
  await page.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')) })
  await refresh.waitFor()
  const box = await notice.boundingBox()
  assert.ok(box.x > 900 && box.y < 120 && box.x + box.width <= 1440)
  await page.screenshot({path:'.local/release-notice.png',animations:'disabled'})
  await page.setViewportSize({width:390,height:844})
  const narrow = await notice.boundingBox()
  assert.ok(narrow.x >= 0 && narrow.x + narrow.width <= 390)
  await page.setViewportSize({width:1440,height:960})
  await notice.getByRole('button',{name:'稍后刷新'}).click()
  await notice.waitFor({state:'hidden'})
  await check()
  assert.equal(await notice.count(),0,'A postponed revision stays quiet')
  await page.getByRole('link',{name:'我的日程'}).click()
  await page.getByRole('button',{name:'新增日程'}).click()
  const field = page.getByRole('dialog').locator('#title')
  await field.fill('尚未保存的日程')
  deployed = third
  await check()
  await refresh.waitFor()
  assert.equal(await field.inputValue(),'尚未保存的日程')
  const confirmed = page.waitForEvent('dialog')
  page.once('dialog', dialog => dialog.dismiss())
  await refresh.click()
  assert.match((await confirmed).message(),/未保存/)
  assert.equal(await field.inputValue(),'尚未保存的日程')
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({state:'hidden'})
  deployed = 'offline'
  await refresh.click()
  await notice.getByText(/请稍后重试/).waitFor()
  deployed = first
  await check()
  await notice.waitFor({state:'hidden'})
  deployed = third
  await check()
  await refresh.waitFor()
  loaded = third
  const reload = page.waitForEvent('load')
  await refresh.click()
  await reload
  assert.equal(page.url(),base+'/?check=updates#/work/calendar')
  await page.locator('.schedule-calendar').waitFor()
  await check()
  assert.equal(await notice.count(),0,'Reloaded version should match')
  assert.deepEqual(errors,[])
  // A packaged build must require login even on loopback with the legacy sample URL.
  const guest = await browser.newPage()
  await guest.route(base+'/?mode=demo', async route => {
    const response = await route.fetch()
    const body = (await response.text()).replace('</head>', '<meta name="lexdesk-commit" content="'+third+'"></head>')
    await route.fulfill({response,body})
  })
  await guest.goto(base+'/?mode=demo')
  await guest.locator('#workspace-login_username').waitFor({timeout:10000})
  assert.doesNotMatch(await guest.locator('body').innerText(), /demo|演示样本|试点演示/i)
  await guest.close()
  console.log('Passed event-driven release notices, no polling, postponement, unsaved work, offline retry, rollback, reload and public login')
} finally {
  await browser.close()
  await vite.close()
}
