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

test('repeated failures require a server-issued puzzle across clients', async () => {
  const username = 'puzzle-qa-' + crypto.randomUUID()
  const credentials = { username, password: 'invalid' }
  async function client() {
    const response = await fetch(base + '/api/auth/csrf')
    const token = (await response.json()).token
    const cookie = response.headers.getSetCookie().map(line => line.split(';', 1)[0]).join('; ')
    return (path, body) => fetch(base + '/api/auth/' + path, {
      method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json', 'X-CSRF-TOKEN': token },
      body: JSON.stringify(body),
    })
  }
  const first = await client(), second = await client()
  for (let attempt = 1; attempt <= 3; attempt++) {
    const denied = await first('login', credentials)
    assert.equal(denied.status, 401)
    assert.equal((await denied.json()).puzzleRequired, attempt === 3)
  }
  const denied = await second('login', credentials)
  assert.equal(denied.status, 403)
  assert.equal((await denied.json()).code, 'puzzle_required')
  const image = await first('puzzle', { username })
  assert.equal(image.status, 200)
  const puzzle = await image.json()
  for (const png of [puzzle.background, puzzle.piece]) assert.match(png, /^data:image\/png;base64,iVBORw0KGgo/)
  const wrong = await second('login', { ...credentials, puzzle: { challengeId: puzzle.challengeId, x: -1 } })
  assert.equal(wrong.status, 403)
  assert.equal((await wrong.json()).code, 'puzzle_invalid')
  const verification = await second('puzzle/verify', { username, challengeId: puzzle.challengeId, x: 0 })
  assert.equal(verification.status, 403)
  assert.equal((await verification.json()).code, 'puzzle_invalid')
  const invalidTicket = await first('login', { ...credentials, puzzleTicket: crypto.randomUUID() })
  assert.equal(invalidTicket.status, 403)
  assert.equal((await invalidTicket.json()).code, 'puzzle_invalid')
})

function authClient() {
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
  const post = async (path, body) => request(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': await token() },
    body: JSON.stringify(body),
  })
  return { cookies, request, post }
}

test('signed-in lawyer sees assigned teams and can sign out', { skip: !credentials }, async () => {
  const { cookies, request, post } = authClient()
  const username = process.env.LEXDESK_TEST_USER ?? 'admin'
  const denied = await post('login', { username, password: 'invalid' })
  assert.equal(denied.status, 401)
  const login = await post('login', { username, password: credentials })
  assert.equal(login.status, 204)
  assert.ok(!cookies.has('LexDesk.RememberedLogin'))
  const me = await request('me')
  assert.equal(me.status, 200)
  const profile = await me.json()
  assert.deepEqual(profile.teams, [process.env.LEXDESK_TEST_TEAM ?? '民商事团队'])
  assert.equal(profile.passwordHash, undefined)
  const priorTicket = cookies.get('LexDesk.Session')
  assert.ok(priorTicket)
  const logout = await post('logout')
  assert.equal(logout.status, 204)
  assert.equal((await request('me')).status, 401)
  cookies.set('LexDesk.Session', priorTicket)
  assert.equal((await request('me')).status, 401)
})

test('remembered login requires an explicit sign-in and can be forgotten on this browser', { skip: !credentials }, async () => {
  const { cookies, request, post } = authClient()
  const username = process.env.LEXDESK_TEST_USER ?? 'admin'
  const saved = { username, rememberPassword: true, useRememberedPassword: true }
  const cookieName = 'LexDesk.RememberedLogin'
  const login = await post('login', { username, password: credentials, rememberPassword: true })
  assert.equal(login.status, 204)
  const cookie = login.headers.getSetCookie().find(c => c.startsWith(cookieName + '='))
  assert.ok(cookie && /httponly/i.test(cookie) && /samesite=strict/i.test(cookie) && /expires=/i.test(cookie))
  const ticket = cookies.get(cookieName)
  assert.equal((await post('logout')).status, 204)
  assert.equal((await request('me')).status, 401)
  assert.deepEqual(await (await request('login/remembered')).json(), { username: username.trim().toLowerCase() })
  assert.equal((await post('login', { ...saved, username: 'other-' + crypto.randomUUID() })).status, 401)
  assert.equal((await post('login', saved)).status, 204)
  assert.equal((await request('me')).status, 200)
  assert.equal((await post('logout')).status, 204)
  assert.equal((await request('login/forget', { method: 'POST' })).status, 400)
  assert.equal((await post('login/forget')).status, 204)
  assert.ok(!cookies.get(cookieName))
  cookies.set(cookieName, ticket)
  assert.equal((await post('login', saved)).status, 401)
})
