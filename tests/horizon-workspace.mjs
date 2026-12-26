import assert from 'node:assert/strict'
import { chromium } from '../apps/web/node_modules/playwright-core/index.mjs'

const base = process.env.LEXDESK_WEB_URL || 'http://127.0.0.1:5178'
const browser = await chromium.launch(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : { channel: 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, locale: 'zh-CN', reducedMotion: 'reduce' })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.route('**/api/auth/me', route => route.fulfill({ status: 401, body: '' }))
  const button = name => page.getByRole('button', { name, exact: true })
  const link = name => page.getByRole('link', { name, exact: true })
  const choose = async name => {
    await button('切换主题').click()
    await page.getByRole('menuitem', { name, exact: true }).click()
  }
  const checkWidth = async width => {
    await page.setViewportSize({ width, height: 900 })
    // setViewportSize can return before Grid.useBreakpoint switches the header.
    // Check the rendered breakpoint, then let ResizeObserver update the table.
    await page.locator('.workspace-menu-trigger').waitFor({ state: width < 768 ? 'visible' : 'detached' })
    const measured = await page.evaluate(async () => {
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
      await document.fonts.ready
      await frame()
      await Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations === 1)
        .map(a => a.finished.catch(() => {})))
      await frame()
      await frame()
      return { viewport: innerWidth, content: document.documentElement.scrollWidth }
    })
    assert.equal(measured.viewport, width)
    assert.ok(measured.content <= width, 'page overflow at ' + width + ': ' + measured.content)
  }
  await page.goto(base)
  await page.locator('.hz-login-art').waitFor()
  await page.goto(base + '/?mode=demo')
  await page.locator('.hz-hero').waitFor()
  assert.equal(await page.locator('html').getAttribute('data-material'), 'horizon')
  assert.match(await page.locator('.hz-task').first().innerText(), /已逾期/)
  await page.setViewportSize({width:1280,height:720})
  assert.ok((await page.locator('.hz-hero').boundingBox()).height <= 148)
  await page.setViewportSize({width:1440,height:960})
  const selection = () => page.locator('.hz-week [aria-pressed=true]').getAttribute('aria-label')
  const today = await selection()
  await button('下一周').click()
  assert.notEqual(await selection(), today)
  await page.locator('.hz-month').getByText('今天').click()
  assert.equal(await selection(), today)
  await page.locator('.hz-tabs').getByText('在办案件').click()
  await page.locator('.hz-task').first().click()
  await page.getByRole('dialog').waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({state:'hidden'})
  await button('收起导航').click()
  await page.locator('.hz-nav.is-compact').waitFor()
  await button('案件管理').click()
  await link('案件台账').click()
  await page.locator('.hz-ledger .record-link').first().waitFor()
  await button('展开导航').click()
  await page.locator('.hz-nav-children [aria-current=page]').waitFor()
  for (const width of [1280, 1024, 820, 390, 320, 1440]) {
    await checkWidth(width)
    if (width < 1024) continue
    const amount = page.locator('tbody .hz-amount').first()
    await amount.waitFor()
    assert.ok(await amount.evaluate(cell => {
      const box = cell.getBoundingClientRect()
      const actions = cell.parentElement.lastElementChild.getBoundingClientRect()
      return cell.scrollWidth <= cell.clientWidth && box.right <= actions.left && box.right <= innerWidth
    }), 'amount clipped at ' + width)
    if (width === 1280) {
      const expand=page.locator('.ant-table-row-expand-icon').first()
      await expand.click()
      assert.match(await page.locator('.hz-folded-fields').first().innerText(), /所属团队/)
      await expand.click()
    }
  }
  if (await button('展开导航').isVisible()) await button('展开导航').click()
  await button('审批中心').click()
  await link('待我审批').click()
  await page.locator('.hz-overdue').first().waitFor()
  await button('我发起的').click()
  await page.waitForURL('**#/approval/initiated')
  await page.keyboard.press('Control+k')
  await page.getByRole('combobox', { name:'搜索菜单和业务记录' }).fill('案件')
  await page.keyboard.press('Escape')
  await page.locator('.hz-launch').click()
  await page.waitForURL('**#/approval/launch')
  await page.getByRole('textbox', { name: '搜索申请' }).fill('受案')
  await page.locator('.hz-application-list button').first().click()
  await page.getByRole('dialog').waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await link('工作台').click()
  await page.locator('.hz-hero').waitFor()
  await choose('白色')
  await page.getByRole('region', { name: '案件概览' }).waitFor()
  await page.reload()
  await page.locator('html[data-material=white] .workspace-view').waitFor()
  await choose(/^寰宇\s*默认主题$/)
  await page.locator('.hz-hero').waitFor()
  assert.equal(await page.evaluate(() => localStorage.getItem('lexdesk.appearance')), 'horizon')
  await page.reload()
  await page.locator('.hz-hero').waitFor()
  await link('我的日程').click()
  await page.locator('.schedule-calendar').waitFor()
  await button('新增日程').click()
  await page.getByRole('dialog').waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await page.getByText('列表', { exact: true }).first().click()
  await page.locator('.schedule-calendar').waitFor({ state: 'hidden' })
  await page.locator('.record-link').first().waitFor()
  await link('工作台').click()
  await page.locator('.hz-hero').waitFor()
  for (const width of [1280, 1024, 820, 390, 320]) await checkWidth(width)
  await button('打开导航菜单').click()
  await link('我的日程').click()
  await page.waitForURL('**#/work/calendar')
  await page.locator('.schedule-calendar').waitFor()
  await checkWidth(320)
  // These settings pages should share both edges of the workspace on wide displays.
  await page.goto(base + '/?mode=demo#/settings/departments')
  const edges = selector => page.locator(selector).evaluate(el => {
    const { left, right } = el.getBoundingClientRect()
    return [Math.round(left), Math.round(right)]
  })
  await page.locator('.settings-split').waitFor()
  await checkWidth(2048)
  const departmentEdges = await edges('.settings-split')
  await page.goto(base + '/?mode=demo#/settings/firmProfile')
  await page.locator('.firm-profile-grid').waitFor()
  await checkWidth(2048)
  for (const selector of ['.firm-settings', '.firm-profile-grid', '.firm-profile-footer']) {
    assert.deepEqual(await edges(selector), departmentEdges, selector + ' should align with department management')
  }
  assert.deepEqual(errors, [])
  console.log('Passed default theme, week view, records, navigation, approvals, search, theme persistence and responsive layouts.')
} finally {
  await browser.close()
}
