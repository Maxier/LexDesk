import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { compileFunction } from 'node:vm'
import { initPreContext, preUVueJs } from '@dcloudio/uni-cli-shared'
import { transformWithEsbuild } from 'vite'

// Run each platform's actual request code. Reopening the module drops in-memory cookies.
async function platform(name) {
  initPreContext(name)
  const source = readFileSync(new URL('../src/platform/api.ts', import.meta.url), 'utf8')
  const { code } = await transformWithEsbuild(preUVueJs(source), 'api.ts', {
    format: 'cjs', define: { 'import.meta.env.VITE_LESDESK_ANDROID': 'undefined' },
  })
  const load = compileFunction(code, ['module', 'require', 'uni'], { filename: 'api.ts' })
  return (uni, apiBase) => {
    const module = {}
    load(module, id => { assert.equal(id, './config'); return { apiBase } }, uni)
    return module.exports
  }
}

const weixin = await platform('mp-weixin')
const h5 = await platform('h5')
const ticket = 'LexDesk.RememberedLogin=protected-alice'
const session = 'LexDesk.Session=temporary-session'
const thirtyDays = 30 * 24 * 60 * 60 * 1000
const saved = (value = ticket) =>
  value + '; expires=' + new Date(Date.now() + thirtyDays).toUTCString() + '; path=/api/auth/login; secure; httponly'

function device() {
  const storage = new Map(), calls = []
  const replies = {
    '/api/auth/csrf': { data: { token: 'test-token' }, cookies: ['LexDesk.Csrf=temporary-csrf; Path=/'] },
    '/api/auth/login': { statusCode: 204, cookies: [saved(), session + '; Path=/'] },
    '/api/auth/login/remembered': { data: { username: 'alice' } },
    '/api/auth/login/forget': { statusCode: 204, cookies: ['LexDesk.RememberedLogin=; Max-Age=0; Path=/api/auth/login'] },
  }
  function record({ url, header, method, data }) {
    const path = new URL(url, 'https://example.test').pathname
    const cookie = header.Cookie || ''
    calls.push({ path, method, data, cookie })
    if (!/^\/api\/auth\/login(\/|$)/.test(path)) assert.doesNotMatch(cookie, /RememberedLogin/, path)
    if (method === 'POST') assert.equal(header['X-CSRF-TOKEN'], 'test-token')
    return path
  }
  const uni = {
    getStorageSync: key => structuredClone(storage.get(key)),
    setStorageSync: (key, value) => storage.set(key, structuredClone(value)),
    removeStorageSync: key => storage.delete(key),
    request(o) {
      const reply = replies[record(o)]
      if (reply === 'offline') return o.fail()
      o.success({ statusCode: 200, ...reply })
    },
    uploadFile(o) {
      record(o)
      o.success({ statusCode: 200, data: JSON.stringify({ key: 'sample.pdf~00000000-0000-0000-0000-000000000000' }) })
      return { onProgressUpdate() {} }
    },
    downloadFile(o) { record(o); o.success({ statusCode: 200, tempFilePath: 'sample.pdf' }) },
    openDocument(o) { o.success() },
  }
  const open = (origin = 'https://example.test') => weixin(uni, origin)
  const stored = () => JSON.stringify([...storage])
  const signIn = () => open().login('alice', 'test-password', undefined, true)
  return { open, signIn, calls, replies, stored, uni }
}

test('小程序仅持久化登录票据，重启后需主动登录，附件与业务请求不携带票据', async () => {
  const { open, signIn, calls, stored, replies } = device()
  await signIn()
  assert.equal(calls.at(-1).data.rememberPassword, true)
  assert.match(stored(), /protected-alice/)
  assert.doesNotMatch(stored(), /test-password|temporary-session|temporary-csrf|test-token/)
  const api = open()
  assert.equal(await api.rememberedLogin(), 'alice')
  assert.equal(calls.at(-1).method, 'GET')
  assert.equal(calls.at(-1).cookie, ticket)
  assert.equal(calls.filter(c => c.path === '/api/auth/login').length, 1)
  replies['/api/auth/login'].cookies = [session + '; Path=/']
  await api.login('alice', '', 'puzzle-pass', true, true)
  const { data, cookie } = calls.at(-1)
  assert.ok(cookie.includes(ticket) && cookie.includes('LexDesk.Csrf=temporary-csrf'))
  assert.deepEqual(data, { username: 'alice', rememberPassword: true, useRememberedPassword: true, puzzleTicket: 'puzzle-pass' })
  await api.profile()
  assert.ok(calls.at(-1).cookie.includes(session))
  await api.workspace()
  const key = await api.upload({ name: 'sample.pdf', path: '/tmp/sample.pdf' }, () => {})
  await api.openAttachment(key)
  await api.logout()
  assert.equal(await open().rememberedLogin(), 'alice')
})

test('小程序按服务地址隔离凭据，使用票据登录不延长原有 30 天', async t => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const { signIn, open, replies, calls, stored } = device()
  await signIn()
  assert.equal(await open('https://other.example.test').rememberedLogin(), '')
  now += thirtyDays - 60_000
  replies['/api/auth/login'].cookies = [session]
  await open().login('alice', '', undefined, true, true)
  assert.ok(calls.at(-1).cookie.includes(ticket))
  now += 61_000
  assert.equal(await open().rememberedLogin(), '')
  assert.doesNotMatch(stored(), /protected-alice/)
})

test('微信只返回 Cookie 名值时仍可记住，服务端指定更短有效期时提前失效', async t => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const { signIn, open, replies } = device()
  replies['/api/auth/login'].cookies = [ticket, session]
  await signIn()
  assert.equal(await open().rememberedLogin(), 'alice')
  now += thirtyDays
  assert.equal(await open().rememberedLogin(), '')
  replies['/api/auth/login'].cookies = [ticket + '; Max-Age=10', session]
  await signIn()
  assert.equal(await open().rememberedLogin(), 'alice')
  now += 10_000
  assert.equal(await open().rememberedLogin(), '')
})

test('未勾选记住密码时没有持久化数据，手动换账号后清除前一个账号的票据', async () => {
  const { signIn, open, calls, stored } = device()
  await open().login('alice', 'test-password')
  assert.equal(calls.at(-1).data.rememberPassword, false)
  assert.equal(stored(), '[]')
  await signIn()
  await open().login('bob', 'other-password')
  assert.equal(calls.at(-1).data.useRememberedPassword, false)
  assert.ok(calls.at(-1).cookie.includes(ticket)) // Lets the server revoke the previous ticket.
  assert.equal(stored(), '[]')
})

test('拼图挑战保留票据，服务端确认已撤销后清除凭据', async () => {
  const { signIn, open, replies, stored } = device()
  await signIn()
  replies['/api/auth/login'] = { statusCode: 403, data: { code: 'puzzle_required' } }
  await assert.rejects(open().login('alice', '', undefined, true, true), { detail: { code: 'puzzle_required' } })
  assert.equal(await open().rememberedLogin(), 'alice')
  replies['/api/auth/login/remembered'].data.username = null
  assert.equal(await open().rememberedLogin(), '')
  assert.doesNotMatch(stored(), /protected-alice/)
})

test('取消记住需要成功撤销票据，断网失败可重试', async () => {
  const { signIn, open, calls, replies, stored } = device()
  await signIn()
  const forget = '/api/auth/login/forget'
  const success = replies[forget]
  replies[forget] = 'offline'
  await assert.rejects(open().forgetLogin())
  assert.equal(await open().rememberedLogin(), 'alice')
  replies[forget] = success
  await open().forgetLogin()
  assert.equal(calls.at(-1).method, 'POST')
  assert.ok(calls.at(-1).cookie.includes(ticket))
  assert.equal(await open().rememberedLogin(), '')
  assert.doesNotMatch(stored(), /protected-alice/)
})

test('换账号使用新密码，能解析含 Expires 逗号的合并响应头；服务端拒绝后清除旧票据', async () => {
  const { signIn, open, calls, replies, stored } = device()
  await signIn()
  const other = 'LexDesk.RememberedLogin=protected-bob'
  replies['/api/auth/login'] = {
    statusCode: 204, cookies: [other, session],
    header: { 'Set-Cookie': saved(other) + ', ' + session + '; Path=/' },
  }
  await open().login('bob', 'new-password', undefined, true)
  assert.equal(calls.at(-1).data.useRememberedPassword, false)
  assert.doesNotMatch(stored(), /protected-alice|new-password|temporary-session/)
  replies['/api/auth/login/remembered'].data.username = 'bob'
  assert.equal(await open().rememberedLogin(), 'bob')
  assert.equal(calls.at(-1).cookie, other)
  replies['/api/auth/login'] = { statusCode: 401, data: { code: 'remembered_expired' } }
  await assert.rejects(open().login('bob', '', undefined, true, true), { status: 401 })
  assert.equal(await open().rememberedLogin(), '')
  assert.doesNotMatch(stored(), /protected-bob/)
})

test('修改密码或退出所有设备后，不再复用已记住的票据', async () => {
  for (const action of [api => api.changePassword('test-password', 'new-password'), api => api.logout(true)]) {
    const { signIn, open, stored } = device()
    await signIn()
    await action(open())
    assert.equal(await open().rememberedLogin(), '')
    assert.doesNotMatch(stored(), /protected-alice/)
  }
})

test('本地存储不可用时正常密码登录仍可建立会话', async () => {
  const { open, uni, calls } = device()
  uni.getStorageSync = uni.setStorageSync = uni.removeStorageSync = () => { throw new Error('storage unavailable') }
  const api = open()
  assert.equal(await api.rememberedLogin(), '')
  await api.login('alice', 'test-password', undefined, true)
  await api.profile()
  assert.ok(calls.at(-1).cookie.includes(session))
  assert.equal(await open().rememberedLogin(), '')
})

test('手机 H5 由浏览器管理 Cookie，无需手工附加或写入 uni 存储', async () => {
  const { uni, stored, calls } = device()
  const api = h5(uni, '')
  await api.login('alice', 'test-password', undefined, true)
  assert.equal(await h5(uni, '').rememberedLogin(), 'alice')
  await api.forgetLogin()
  assert.equal(stored(), '[]')
  assert.ok(calls.every(c => !c.cookie))
})
