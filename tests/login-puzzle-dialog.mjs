import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium } from '../apps/web/node_modules/playwright-core/index.mjs'

const base = process.env.LEXDESK_WEB_URL ?? process.env.LEXDESK_URL ?? 'http://127.0.0.1:5178'

test('puzzle dialog verifies on release, supports retry, and resumes the pending login once', async () => {
  const browser = await chromium.launch(process.env.LEXDESK_BROWSER ? {executablePath:process.env.LEXDESK_BROWSER} : { channel:'chrome' })
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    const username = 'dialog-test-' + crypto.randomUUID()
    await page.goto(base)
    const password = page.getByLabel('密码', { exact: true })
    const login = page.getByRole('button', { name: '登录', exact: true })
    await page.getByLabel('账号', { exact: true }).fill(username)
    await password.fill('test-password')
    for (let i = 0; i < 3; i++) {
      const response = page.waitForResponse(r => r.url().endsWith('/api/auth/login'))
      await login.click()
      assert.equal((await response).status(), 401)
    }
    await login.click()
    const dialog = page.getByRole('dialog', { name: '拼图验证' })
    const range = dialog.getByRole('slider')
    await page.waitForFunction(() => document.querySelector('#lex-puzzle-position')?.disabled === false)
    assert.equal(await page.getByRole('form').getByRole('slider').count(), 0)
    const image = dialog.getByAltText('带缺口的拼图背景')
    const previous = await image.getAttribute('src')
    const track = await range.boundingBox()
    const rejected = page.waitForResponse(r => r.url().endsWith('/puzzle/verify'))
    await page.mouse.click(track.x + 4, track.y + track.height / 2)
    assert.equal((await rejected).status(), 403)
    await dialog.getByText(/验证失败/).waitFor()
    await page.waitForFunction(src => {
      const el = document.querySelector('.lex-puzzle-picture img')
      return el && el.src !== src && el.complete && el.naturalWidth > 0
    }, previous)
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
    assert.equal(await password.inputValue(), 'test-password')
    await login.click()
    await range.waitFor()

    // UI fixture: test the success response contract without solving a live challenge.
    const ticket = crypto.randomUUID()
    await page.route('**/api/auth/puzzle/verify', route => route.fulfill({ json: { puzzleTicket: ticket } }))
    let resumed = 0
    await page.route('**/api/auth/login', async route => {
      const payload = route.request().postDataJSON()
      assert.equal(payload.username, username)
      assert.equal(payload.puzzleTicket, ticket)
      resumed++
      await route.fulfill({ status: 401, json: { puzzleRequired: true } })
    })
    await range.press('ArrowRight')
    await range.press('Enter')
    await dialog.getByText(/验证成功/).waitFor()
    const response = page.waitForResponse(r => r.url().endsWith('/api/auth/login'))
    assert.equal((await response).status(), 401)
    await dialog.waitFor({ state: 'detached' })
    await page.getByText(/账号或密码不正确/).waitFor()
    assert.equal(resumed, 1)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  } finally { await browser.close() }
})
