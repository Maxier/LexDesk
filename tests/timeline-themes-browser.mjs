import assert from 'node:assert/strict'
import test from 'node:test'
import { resolve } from 'node:path'
import { chromium } from '../apps/web/node_modules/playwright-core/index.mjs'
import { createServer, preview } from '../apps/web/node_modules/vite/dist/node/index.js'

async function checkMobileTabs(page, label, today) {
  const tab = name => page.locator('.tab-bar').getByText(name, {exact:true}).tap()
  const surface = el => {
    const style = getComputedStyle(el)
    return [style.backgroundColor, style.borderRadius, style.color]
  }
  const panel = await page.locator('.home-agenda').evaluate(surface)
  const roundControl = el => {
    const {width, height} = el.getBoundingClientRect()
    const radius = getComputedStyle(el).borderTopLeftRadius
    return radius.endsWith('%') ? parseFloat(radius) >= 50 : parseFloat(radius) >= Math.min(width,height)/2
  }
  assert.ok(parseFloat(panel[1]) >= 22, label + '工作台圆角')
  assert.ok(await page.locator('.new-tab-box').evaluate(roundControl), label + '新建按钮')
  const color = el => getComputedStyle(el).color
  const titleColor = await page.locator('.brand-name').evaluate(color)
  for (const [name, selector] of [['案件','.case-list'],['审批','.approval-group'],['日历','.month-panel']]) {
    await tab(name)
    const card = page.locator(selector).first()
    assert.equal(await card.count(), 1, label + name)
    assert.deepEqual(await card.evaluate(surface), panel, label + name)
    const choice = page.locator(name === '日历' ? '.month-grid .is-selected .date-num' : '.tabs-scroll .chosen')
    assert.ok(await choice.evaluate(roundControl), label + name + '选中样式')
    assert.ok(await page.locator('.active-tab').evaluate(roundControl), label + name + '导航')
    assert.equal(await page.locator('.page-heading .page-title').evaluate(color), titleColor, label + name)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), label + name)
  }
  const selected = page.locator('.month-grid .is-selected.is-today')
  assert.equal(await selected.getAttribute('data-date'), today, label)
  assert.ok(await selected.locator('.event-dot.on').count(), label)
  await page.locator('.calendar-item').filter({hasText:'工作台会谈'}).waitFor()
  await page.getByLabel('下月',{exact:true}).tap()
  await page.locator('.month-nav .today-link').tap()
  assert.equal(await selected.getAttribute('data-date'), today, label)
  await tab('工作日')
}

// Use the same synthetic case for both clients. Never change a real account's appearance.
test('手机主页面跟随账号主题，案件时间线切换配色时保留当前案件', async t => {
  const vite = await createServer({
    root: resolve('apps/web'), configFile: false, logLevel: 'error',
    server: { middlewareMode: true, watch: null, hmr: false, ws: false },
  })
  t.after(() => vite.close())
  const { seed } = await vite.ssrLoadModule('/src/demo/seed.ts')
  const { view } = await vite.ssrLoadModule('/src/domain/workspace.ts')
  const { themes } = await vite.ssrLoadModule('/src/domain/appearance.ts')
  const { day } = await vite.ssrLoadModule('/src/domain/format.ts')
  const id = 'p1', store = seed()
  const matter = store.rows.find(r => r.id === 'case0')
  matter.owner = id
  store.rows.push({
    kind: 'calendar', id: 'theme-plan', caseId: matter.id, team: matter.team, owner: id, title: '庭前证据交换',
    status: '已安排', date: day(), history: [],
    data: { person: id, type: '开庭', day: day(1), time: '10:30', endTime: '11:30', repeat: '不重复' },
  }, {
    kind: 'calendar', id: 'theme-today', team: matter.team, owner: id, title: '工作台会谈',
    status: '已安排', date: day(), history: [],
    data: { person: id, type: '会谈', day: day(), time: '09:30', endTime: '10:00', repeat: '不重复' },
  })
  const workspace = { firmName: '测试律所', store: view(store, id, []) }
  const browser = await chromium.launch(process.env.CHROME_BIN ? {executablePath:process.env.CHROME_BIN} : {channel:'chrome'})
  t.after(() => browser.close())
  const web = process.env.LEXDESK_WEB_URL || 'http://127.0.0.1:5178'
  let h5 = 'http://127.0.0.1:5180'
  if (process.env.LEXDESK_MOBILE_DIST) {
    const root = resolve(process.env.LEXDESK_MOBILE_DIST)
    const server = await preview({ root, configFile:false, build:{outDir:root}, logLevel:'error', preview:{host:'127.0.0.1',port:0} })
    t.after(() => server.close())
    h5 = 'http://127.0.0.1:' + server.httpServer.address().port
  }
  for (const mobile of [false, true]) {
    await t.test(mobile ? '手机 H5' : '电脑 Web', async subtest => {
      let mode = 'horizon'
      const page = await browser.newPage({
        viewport: { width: mobile ? 360 : 1440, height: 900 },
        isMobile: mobile, hasTouch: mobile, locale: 'zh-CN', reducedMotion: 'reduce',
      })
      const errors = []
      subtest.after(() => page.close())
      page.on('pageerror', err => errors.push(err.message))
      await page.route(url => url.pathname.startsWith('/api/'), route => {
        const request = route.request()
        switch (new URL(request.url()).pathname) {
          case '/api/auth/me': return route.fulfill({ json: { id, permissions: [], appearance: mode, displayName: '测试用户' } })
          case '/api/auth/csrf': return route.fulfill({ json: { token:'test' } })
          case '/api/auth/appearance':
            mode = request.postDataJSON().mode
            return route.fulfill({ status: 204 })
          case '/api/oa/workspace': return route.fulfill({ json: workspace })
          default: return route.abort()
        }
      })
      page.setDefaultTimeout(12000)
      const list = page.locator(mobile ? '.path-matter' : '.cl-case').filter({hasText:matter.title}).first()
      const dot = page.locator(mobile ? '.path-dot:not(.finance,.archive)' : '.cl-dot[data-kind="日程"]').first()
      const price = page.locator(mobile ? '.path-price' : '.cl-extra b').first()
      const plan = page.locator(mobile ? '.path-plan' : '.cl-next')
      const signatures = new Map()
      for (const {key,label} of themes) {
        await page.emulateMedia({colorScheme: key === 'dark' ? 'light' : 'dark'})
        if (mobile) {
          mode = key
          await page.goto(h5 + '/')
          const home = page.locator('.workday')
          await home.waitFor()
          assert.equal(await home.getByText('我的工作台', {exact:true}).count(), 1, label)
          assert.equal(await home.locator('.metric-icon').count(), 4, label)
          assert.equal(await home.locator('.workbench-row').filter({hasText:'工作台会谈'}).count(), 1, label)
          assert.ok(await home.locator('.workbench-status').filter({hasText:'待我审批'}).count(), label)
          assert.doesNotMatch(await home.innerText(), /我的日程|我的待办|我的审批|近期提醒|常用功能/, label)
          await checkMobileTabs(page, label, day())
          await page.getByText('案件时间线', {exact:true}).tap()
          await list.tap()
        } else if (!signatures.size) {
          await page.goto(web + '/#/work/caseTimeline')
          await list.click()
        } else {
          await page.getByRole('button',{name:'切换主题'}).click()
          await page.locator('.lex-theme-option:visible').filter({hasText:label}).first().click()
        }
        const dark = key === 'dark' || key === 'system'
        const material = ['system','light','dark'].includes(key) ? 'default' : key
        await page.locator(mobile ? '.theme-' + (dark ? 'dark' : key) : 'html[data-material="'+material+'"][data-theme="'+(dark?'dark':'light')+'"]').waitFor()
        await plan.waitFor()
        const active = page.locator(mobile ? '.path-name' : '.cl-track h2')
        assert.equal(await active.innerText(),matter.title)
        const accent = await dot.evaluate(el => {
          const style = getComputedStyle(el)
          return [style.backgroundColor, style.getPropertyValue(el.closest('.case-line')?'--lex-accent':'--accent').trim()]
        })
        const rgb = accent[1].match(/[\da-f]{2}/gi).map(x => parseInt(x,16))
        assert.equal(accent[0], 'rgb(' + rgb.join(', ') + ')',label)
        const amount = await price.evaluate(el => getComputedStyle(el).color)
        const background = await plan.evaluate(el => getComputedStyle(el).backgroundColor)
        assert.notEqual(background,'rgba(0, 0, 0, 0)',label)
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true,label)
        signatures.set(key, {amount,background})
        if (mobile) {
          const row = page.locator('.path-entry').filter({has:page.locator('.path-price')}).first()
          const color = await row.locator('.path-dot').evaluate(el => getComputedStyle(el).backgroundColor)
          await row.tap()
          assert.equal(await page.locator('.path-symbol').evaluate(el => getComputedStyle(el).backgroundColor),color,label)
          await page.locator('.path-return').tap()
          await plan.waitFor()
        }
      }
      assert.notEqual(signatures.get('dark').amount,signatures.get('light').amount)
      assert.deepEqual(signatures.get('dark'),signatures.get('system'))
      await page.emulateMedia({colorScheme:'light'})
      await page.locator(mobile ? '.theme-light' : 'html[data-theme="light"]').waitFor()
      assert.equal(await price.evaluate(el=>getComputedStyle(el).color),signatures.get('light').amount)
      await page.setViewportSize({width:mobile ? 320 : 390, height:760})
      await plan.waitFor()
      assert.equal(await plan.evaluate(el => el.scrollWidth <= el.clientWidth),true)
      if (!mobile) {
        await page.locator('.cl-back').click()
        await page.getByLabel('搜索案件',{exact:true}).fill('不存在的案件编号')
        await page.getByText('没有匹配的案件',{exact:true}).waitFor()
        await page.getByRole('button',{name:'清空筛选'}).click()
        await list.waitFor()
      }
      assert.deepEqual(errors,[])
    })
  }
})
