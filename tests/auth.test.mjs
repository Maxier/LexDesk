import assert from 'node:assert/strict'
import test from 'node:test'

const base = process.env.LEXDESK_URL ?? 'http://127.0.0.1:5178'
const credentials = process.env.LEXDESK_TEST_PASSWORD

test('current membership requires a session', async () => {
  assert.equal((await fetch(base + '/api/auth/me')).status, 401)
})

test('login requires a valid antiforgery token', async () => {
  const result = await fetch(base + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'invalid' }),
  })
  assert.equal(result.status, 400)
})

test('signed-in lawyer sees assigned teams and can sign out', { skip: !credentials }, async () => {
  const cookies = new Map()
  async function request(path, options = {}) {
    const cookie = [...cookies].map(([k, v]) => k + '=' + v).join('; ')
    const response = await fetch(base + '/api/auth/' + path, {
      ...options, headers: { Cookie: cookie, ...options.headers },
    })
    for (const line of response.headers.getSetCookie()) {
      const pair = line.split(';', 1)[0]
      const separator = pair.indexOf('=')
      cookies.set(pair.slice(0, separator), pair.slice(separator + 1))
    }
    return response
  }
  const token = async () => (await (await request('csrf')).json()).token
  const denied = await request('login', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': await token() },
    body: JSON.stringify({ username: process.env.LEXDESK_TEST_USER ?? 'admin', password: 'invalid' }),
  })
  assert.equal(denied.status, 401)
  const login = await request('login', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': await token() },
    body: JSON.stringify({ username: process.env.LEXDESK_TEST_USER ?? 'admin', password: credentials }),
  })
  assert.equal(login.status, 204)
  const me = await request('me')
  assert.equal(me.status, 200)
  const profile = await me.json()
  assert.deepEqual(profile.teams, [process.env.LEXDESK_TEST_TEAM ?? '民商事团队'])
  assert.equal(profile.passwordHash, undefined)
  const priorTicket = cookies.get('LexDesk.Session')
  assert.ok(priorTicket)
  const logout = await request('logout', { method: 'POST', headers: { 'X-CSRF-TOKEN': await token() } })
  assert.equal(logout.status, 204)
  assert.equal((await request('me')).status, 401)
  cookies.set('LexDesk.Session', priorTicket)
  assert.equal((await request('me')).status, 401)
})
