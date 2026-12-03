import assert from 'node:assert/strict'
const base = process.env.LEXDESK_URL ?? 'http://127.0.0.1:5178'
export async function login(username, password, expectedStatus = 204) {
  const cookies = new Map()
  async function call(path, method = 'GET', body, token) {
    const headers = { Cookie: [...cookies].map(([k,v]) => k + '=' + v).join('; ') }
    if (token) headers['X-CSRF-TOKEN'] = token
    if (body && !(body instanceof FormData)) headers['Content-Type'] = 'application/json'
    const res = await fetch(base + path, {method, headers, body: body instanceof FormData ? body : body && JSON.stringify(body)})
    for (const cookie of res.headers.getSetCookie()) {
      const pair = cookie.split(';')[0], i = pair.indexOf('=')
      cookies.set(pair.slice(0,i), pair.slice(i+1))
    }
    return res
  }
  const token = async () => (await (await call('/api/auth/csrf')).json()).token
  assert.equal((await call('/api/auth/login','POST',{username,password},await token())).status,expectedStatus)
  return { get: call, write: async (p,m,b) => call(p,m,b,await token()) }
}

