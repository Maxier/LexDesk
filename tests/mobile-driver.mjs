import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { preview } from '../apps/web/node_modules/vite/dist/node/index.js'
import { chromium } from '../apps/web/node_modules/playwright-core/index.mjs'
import { sampleContract } from './pdf-fixture.mjs'
import { login } from './session.mjs'

const api = process.env.LEXDESK_URL
assert.equal(api, 'http://127.0.0.8:5177', 'Only run against the disposable mobile suite')
export async function start() {
  const servers = []
  const browser = await chromium.launch({ executablePath: process.env.LEXDESK_BROWSER, headless: true })
  async function serve(dir) {
    const server = await preview({
      root: resolve(dir),
      configFile: false,
      build: { outDir: resolve(dir) },
      logLevel: 'error',
      preview: { host: '127.0.0.1', port: 0, proxy: { '/api': {target:api, ws:true} } },
    })
    servers.push(server)
    return 'http://127.0.0.1:' + server.httpServer.address().port
  }
  const close = async () => {
    await browser.close()
    await Promise.all(servers.map((s) => s.close()))
  }
  try {
    const pc = await serve('.local/qa-web'),
      h5 = await serve('.local/qa-h5')
    const owner = await login('admin', process.env.LEXDESK_CONFIG_TEST_A)
    const errors = []
    async function open(phone, username, password) {
      const page = await browser.newPage(
        phone
          ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }
          : { viewport: { width: 1490, height: 1000 } },
      )
      page.setDefaultTimeout(20000)
      page.on('pageerror', (e) => errors.push(e.message))
      await page.goto(phone ? h5 : pc)
      const fields = page.locator('.login-body input')
      await (phone ? fields.first() : page.locator('#workspace-login_username')).fill(username)
      await (phone ? fields.nth(1) : page.locator('#workspace-login_password')).fill(password)
      const submitted = page.waitForResponse((res) => res.url().endsWith('/api/auth/login'))
      await page.locator(phone ? '.login-submit' : '.lex-login-submit').click()
      assert.equal((await submitted).status(), 204, username)
      await page
        .locator(phone ? '.tab-bar' : '.home-page,.hz-home')
        .first()
        .waitFor()
      return page
    }
    return { pc, h5, owner, open, close, errors }
  } catch (error) {
    await close()
    throw error
  }
}

export async function launch(page, label) {
  await page.reload()
  await page.locator('.tab-bar [aria-label="新建"]').tap()
  await page.locator('.launcher').getByText(label, { exact: true }).last().tap()
  await page.locator('#entry-title').waitFor()
}
export async function fill(page, values) {
  for (const [key, value] of Object.entries(values))
    await page
      .locator('#entry-' + key + ' :is(input,textarea)')
      .first()
      .fill(value)
}

export const primary = (p) => p.locator('.sticky-footer .primary')
export async function choose(p, key, text) {
  const field = p.locator('#entry-' + key + ' .picker-input').first()
  if ((await field.innerText()).trim() === text) return
  await field.tap()
  const list = p.locator('.uni-picker-view-content:visible')
  await list.waitFor()
  await p.waitForTimeout(380) // uni-app animates the sheet and selector into position
  const options = list.locator('.uni-picker-item')
  const labels = await options.allTextContents()
  const index = labels.findIndex((v) => (typeof text === 'string' ? v === text : text.test(v)))
  assert.ok(index >= 0, key + ' ' + labels.join('/'))
  for (let i = 0; i <= labels.length; i++) {
    const current = await list.evaluate((e) =>
      Math.round(-new DOMMatrix(getComputedStyle(e).transform).m42 / e.firstElementChild.clientHeight),
    )
    if (index === current) break
    await options.nth(current + Math.max(-2, Math.min(2, index - current))).tap()
    await p.waitForTimeout(400)
  }
  await p.locator('.uni-picker-action-confirm:visible').tap()
  await p.locator('.uni-picker-action-confirm:visible').waitFor({ state: 'hidden' })
  assert.equal((await field.innerText()).trim(), labels[index])
}
export async function upload(p, key, name, direct = false) {
  const field = p.locator('#entry-' + key)
  const [chooser] = await Promise.all([
    p.waitForEvent('filechooser'),
    (async () => {
      await field.locator('.material-add,.secondary').tap()
      if (!direct) await p.getByText('选择文件', { exact: true }).last().tap()
    })(),
  ])
  const [res] = await Promise.all([
    p.waitForResponse((r) => r.url().endsWith('/api/oa/attachments')),
    chooser.setFiles({ name, mimeType: 'application/pdf', buffer: sampleContract() }),
  ])
  assert.equal(res.status(), 200)
  await field.getByText(name, { exact: true }).first().waitFor()
}
export async function send(p, button = primary(p), phone = true) {
  const [res] = await Promise.all([
    p.waitForResponse((r) => r.url().endsWith('/commands') && r.request().method() === 'POST', { timeout: 18000 }),
    phone ? button.tap() : button.click(),
  ])
  assert.ok([202, 204].includes(res.status()), await res.text())
}
export async function goPC(p, path) {
  const url = new URL('/#/' + path, p.url()).href
  if (p.url() === url) await p.reload()
  else await p.goto(url)
}
export async function pcApprove(p, title) {
  await goPC(p, 'approval/pending')
  const row = p.getByRole('row').filter({ hasText: title })
  await row.getByRole('button', { name: '通过' }).click()
  await send(p, p.getByRole('button', { name: '确认通过' }), false)
  await row.waitFor({ state: 'hidden', timeout: 30000 })
}
export async function pcOffice(p, title) {
  await goPC(p, 'office/office')
  await p.getByText('新增办公事项', { exact: true }).first().click()
  await p.locator('#title').fill(title)
  await p.locator('#content').fill('跨端测试')
  await p.getByRole('button', { name: '提交申请' }).click()
  await send(p, p.getByRole('button', { name: '确认发起' }), false)
}
export async function review(p, title, action = '通过') {
  await p.reload()
  await p.locator('.tab-bar').getByText('审批', { exact: true }).tap()
  await p.locator('.approval-item').filter({ hasText: title }).tap()
  await p.locator('.sticky-footer').getByText(action, { exact: true }).tap()
  const confirm = p.locator('.confirm-page')
  await confirm.locator('textarea').fill('移动审批核验' + action)
  for (const item of await confirm.locator('.chip').all()) await item.tap()
  return confirm.getByText('确认' + action, { exact: true })
}
export async function approve(p, title, action = '通过') {
  await send(p, await review(p, title, action))
  const receipt = { 通过: '审批已通过', 驳回: '申请已驳回', 退回补正: '已退回补正' }[action]
  await p.getByText(receipt, { exact: true }).waitFor({ timeout: 30000 })
}
export async function seal(p, title) {
  await launch(p, '用印申请')
  await choose(p, 'type', '合同')
  await choose(p, 'sealMode', '图片盖章')
  await fill(p, { title, recipient: '测试收件人' })
  await upload(p, 'materials', title + '.pdf', true)
}
export async function letter(p, title, party, format = '刑事一般格式') {
  await launch(p, '开函申请')
  await choose(p, 'path', '历史案件')
  await choose(p, 'letterFormat', format)
  const values = {
    title,
    oldNo: 'QA-' + party,
    proof: '案卷',
    letterLawyer: '甲律师',
    lawyerPhone: '13800000001',
    party,
  }
  if (format === '民事一般格式') {
    await choose(p, 'representedParty', '原告')
    Object.assign(values, { plaintiff: party, defendingParty: '对方', cause: '买卖合同纠纷' })
  } else Object.assign(values, { suspect: party, cause: '涉嫌盗窃罪' })
  if (format === '刑事一般格式') values.principal = '委托人'
  if (format !== '法律帮助固定格式') values.recipient = format === '民事一般格式' ? '测试法院' : '测试公安局'
  await fill(p, values)
}
export async function pcStamp(p, title) {
  await goPC(p, 'letters/issued')
  await p.getByText('待盖章', { exact: true }).click()
  const row = p.getByRole('row').filter({ hasText: title })
  await row.getByRole('button', { name: '文书盖章' }).click()
  const dialog = p.getByRole('dialog', { name: '合同图片盖章' })
  await dialog.getByAltText('合同第 1 页').waitFor()
  await dialog.getByLabel('合同页码').fill('2')
  await dialog.getByLabel('合同页码').press('Enter')
  await dialog.getByAltText('合同第 2 页').waitFor()
  await dialog.getByLabel('选择印章').click()
  await p.locator('.ant-select-item-option').filter({ hasText: '手机测试章' }).click()
  await dialog.getByAltText('印章位置预览').waitFor()
  await dialog.getByLabel('合同盖章位置').click({ position: { x: 120, y: 160 } })
  await dialog.getByRole('button', { name: '生成盖章件并签发' }).click()
  await dialog.waitFor({ state: 'hidden', timeout: 30000 })
  await row.waitFor({ state: 'hidden' })
}
export async function opinion(p, title) {
  await launch(p, '合同审查意见书')
  await fill(p, { title, recipient: '测试客户' })
  await upload(p, 'materials', title + '.pdf', true)
  await p.locator('.opinion-marker').waitFor()
  await p.locator('.opinion-sheet').tap({ position: { x: 123, y: 150 } })
  await p.getByText('确认盖章位置', { exact: true }).tap()
  await p.getByText('位置已确认', { exact: true }).waitFor()
}
export async function intake(p, title, suffix = '') {
  await launch(p, '受案申请')
  await fill(p, { title, client: '测试甲方' + suffix, opponent: '测试乙方' + suffix, subject: '买卖合同纠纷' })
  await primary(p).tap()
  await fill(p, { amount: '1200', feeBasis: '合同约定' })
  await primary(p).tap()
  await p.getByText('请上传合同附件', { exact: true }).waitFor()
  await upload(p, 'contractFiles', '服务委托' + suffix + '.pdf')
  await upload(p, 'otherFiles', '其他材料' + suffix + '.pdf')
}
export async function expense(p, title) {
  await launch(p, '费用报销')
  await fill(p, { title, amount: '132' })
  await upload(p, 'materials', title + '.pdf')
}

// Hold the actual browser requests until each session has clicked. No request or response is rewritten.
export async function batch(label, pages, buttons, expected = 10) {
  const pattern = '**/api/oa/*/commands'
  const arrived = new Map(),
    ids = new Set(),
    starts = []
  let begin
  const gate = Promise.withResolvers()
  const handlers = pages.map((page, i) => async (route) => {
    const req = route.request()
    if (req.method() !== 'POST') return route.continue()
    if (arrived.has(i)) return route.continue()
    arrived.set(i, req)
    ids.add(req.postDataJSON().requestId)
    if (arrived.size === pages.length) {
      begin = performance.now()
      gate.resolve(true)
    }
    if (!(await gate.promise)) return route.abort()
    starts.push(performance.now())
    await route.continue()
  })
  assert.equal(pages.length, 10)
  assert.equal(new Set(pages.map((p) => p.context())).size, 10)
  await Promise.all(pages.map((p, i) => p.route(pattern, handlers[i])))
  const timer = setTimeout(() => gate.resolve(false), 22000)
  try {
    const results = await Promise.all(
      pages.map(async (p, i) => {
        const [res] = await Promise.all([
          p.waitForResponse((r) => r.request() === arrived.get(i), { timeout: 60000 }),
          p.viewportSize().width < 500 ? buttons[i].tap() : buttons[i].click(),
        ])
        return { i, status: res.status(), ms: Math.round(performance.now() - begin) }
      }),
    )
    assert.equal(ids.size, 10)
    assert.ok(!ids.has(undefined))
    const accepted = results.filter((x) => [202, 204].includes(x.status))
    console.log(
      'MOBILE',
      JSON.stringify({
        label,
        releaseMs: Math.ceil(Math.max(...starts) - begin),
        maxMs: Math.max(...results.map((x) => x.ms)),
        status: results.map((x) => x.status),
      }),
    )
    assert.equal(accepted.length, expected)
    assert.ok(results.every((x) => [202, 204, 400, 409].includes(x.status)))
    return accepted
  } finally {
    gate.resolve(false)
    clearTimeout(timer)
    await Promise.all(pages.map((p, i) => p.unroute(pattern, handlers[i])))
  }
}

async function pcSubmit(p) {
  await p.getByRole('button', { name: '提交申请' }).click()
  await send(p, p.getByRole('button', { name: '确认发起' }), false)
}
export async function pcLetter(p, title) {
  await goPC(p, 'letters/letters')
  await p.getByRole('button', { name: '新增开函申请' }).click()
  for (const [key, value] of Object.entries({
    path: '历史案件',
    letterFormat: '民事一般格式',
    representedParty: '原告',
  })) {
    await p.locator('#' + key).click()
    await p.locator('.ant-select-dropdown:visible .ant-select-item-option').filter({ hasText: value }).last().click()
  }
  const values = {
    title,
    oldNo: 'QA-002',
    proof: '案卷',
    plaintiff: '测试原告',
    defendingParty: '测试被告',
    party: '测试原告',
    cause: '合同纠纷',
    recipient: '测试法院',
    letterLawyer: '甲律师',
    lawyerPhone: '13800000001',
  }
  for (const [key, value] of Object.entries(values)) await p.locator('#' + key).fill(value)
  await pcSubmit(p)
}
export async function pcIssue(p, title) {
  await goPC(p, 'letters/issued')
  await p.locator('input[aria-label="搜索记录"]:visible').fill(title)
  await p.getByRole('row').filter({ hasText: title }).getByRole('button', { name: '详情' }).click()
  await p.getByRole('button', { name: '登记签发', exact: true }).click()
  await send(p, p.getByRole('button', { name: '确认登记签发' }), false)
}
export async function pcOpinion(p, title) {
  await goPC(p, 'letters/opinions')
  await p.getByRole('button', { name: '新增合同审查意见书' }).click()
  await p.locator('#title').fill(title)
  await p.locator('#recipient').fill('移动用户')
  await p
    .getByRole('dialog')
    .locator('input[type=file]')
    .setInputFiles({ name: title + '.pdf', mimeType: 'application/pdf', buffer: sampleContract() })
  await p.getByRole('button', { name: '确认盖章位置' }).click()
  await pcSubmit(p)
}
export async function mixedReview(h, phones, title) {
  const pages = await Promise.all(
    phones.map(async (page, i) => {
      if (i < 5) return page
      const pc = await page
        .context()
        .browser()
        .newPage({ viewport: { width: 1490, height: 1000 }, storageState: await page.context().storageState() })
      pc.on('pageerror', (e) => h.errors.push(e.message))
      await pc.goto(h.pc + '/#/approval/pending')
      return pc
    }),
  )
  const buttons = await Promise.all(
    pages.map(async (p, i) => {
      if (i < 5) return review(p, title)
      await p.getByRole('row').filter({ hasText: title }).getByRole('button', { name: '通过' }).click()
      return p.getByRole('button', { name: '确认通过' })
    }),
  )
  return batch('五手机五电脑抢审开函', pages, buttons, 1)
}
