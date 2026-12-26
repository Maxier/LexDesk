import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { resolve, sep } from 'node:path'
import { chromium } from '../apps/web/node_modules/playwright-core/index.mjs'

// Run after build:h5, or point LEXDESK_MOBILE_DIST to the extracted APK's assets/ui.
const root = resolve(process.env.LEXDESK_MOBILE_DIST || fileURLToPath(new URL('../apps/mobile/dist/build/h5', import.meta.url)))
const origin = 'https://mobile.test'

test('mobile puzzle checks once on release, refreshes after errors and resumes login', async () => {
  const browser = await chromium.launch(process.env.CHROME_BIN ? {executablePath:process.env.CHROME_BIN} : {channel:'chrome'})
  try {
    const page = await browser.newPage({ viewport: {width:440,height:956}, isMobile:true, hasTouch:true })
    page.setDefaultTimeout(5000)
    const errors = [], attempts = [], checks = []
    let challenge = 0, signedIn = false
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/*', async route => {
      const req = route.request()
      const url = new URL(req.url())
      if (url.origin !== origin) return route.abort()
      const path = url.pathname
      const reply = (json, status = 200) => route.fulfill({ status, json })
      if (!path.startsWith('/api/')) {
        const file = resolve(root, path === '/' ? 'index.html' : path.slice(1))
        if (!file.startsWith(root + sep)) return route.abort()
        return route.fulfill({ path:file })
      }
      if (path === '/api/auth/me') return signedIn
        ? reply({ id:'test',displayName:'测试用户',teams:[],permissions:[] }) : reply({},401)
      if (path === '/api/auth/csrf') return reply({ token:'test-only' })
      if (path === '/api/auth/puzzle') {
        const picture = '/static/universe/headquarters.jpg'
        return reply({ challengeId:String(++challenge), width:320, height:136, pieceSize:48,
          background:picture, piece:picture, y:12 })
      }
      if (path === '/api/auth/puzzle/verify') {
        checks.push(req.postDataJSON())
        await new Promise(done => setTimeout(done, 200))
        return checks.length === 1 ? reply({code:'puzzle_invalid'},403) : reply({ puzzleTicket:'test-ticket-' + checks.length })
      }
      if (path === '/api/auth/login') {
        attempts.push(req.postDataJSON().puzzleTicket)
        if (attempts.length === 1) return reply({code:'puzzle_required'},403)
        if (attempts.length === 2) return reply({puzzleRequired:true},401)
        signedIn = true
        return route.fulfill({status:204})
      }
      if (path === '/api/oa/workspace') return reply({ firmName:'测试律所',store:{rows:[]} })
      return reply({},404)
    })
    await page.goto(origin)
    const fields = page.locator('.login-body input')
    const submit = page.locator('.login-submit')
    await fields.first().fill('test-user')
    await fields.nth(1).fill('test-password')
    await submit.click()
    await page.locator('.puzzle-board').waitFor()
    assert.equal(await page.locator('.error-banner').count(),0)
    await page.getByText('换一张',{exact:true}).click()
    await page.waitForFunction(() => document.querySelector('.login-submit')?.textContent.includes('验证并登录'))
    assert.equal(challenge,2)
    assert.equal(checks.length,0)
    const touch = await page.context().newCDPSession(page)
    const send = (type, touchPoints) => touch.send('Input.dispatchTouchEvent', {type,touchPoints})
    async function drag() {
      const count = checks.length
      const slider = page.locator('.puzzle input[type="range"]')
      await slider.scrollIntoViewIfNeeded()
      const box = await slider.boundingBox()
      const y = box.y + box.height / 2
      const thumb = await page.locator('.uni-slider-thumb-value').boundingBox()
      const x = thumb.x + thumb.width / 2
      await send('touchStart',[{x,y}])
      for (const ratio of [0.1,0.25,0.45,0.6]) {
        await send('touchMove',[{x:x + ratio * (box.width - thumb.width),y}])
      }
      assert.equal(checks.length,count)
      const verifying = page.waitForRequest(origin + '/api/auth/puzzle/verify')
      await send('touchEnd',[])
      await page.getByText('正在验证拼图…',{exact:true}).first().waitFor()
      const answer = (await verifying).postDataJSON()
      assert.equal(answer.challengeId,String(challenge))
      assert.ok(Math.abs(answer.x - 0.6 * (320 - 48)) <= 2, String(answer.x))
    }
    await drag()
    await page.getByText(/拼图未对齐/).waitFor()
    assert.equal(attempts.length,1)
    await drag()
    await page.getByText(/账号或密码错误/).waitFor()
    assert.equal(attempts.length,2)
    await fields.nth(1).fill('corrected-test-password')
    await drag()
    await page.locator('.workday').waitFor()
    assert.deepEqual(attempts,[undefined,'test-ticket-2','test-ticket-3'])
    assert.equal(challenge,4)
    assert.equal(checks.length,3)
    assert.deepEqual(errors,[])
  } finally {
    await browser.close()
  }
})
