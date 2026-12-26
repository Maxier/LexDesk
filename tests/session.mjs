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
  async function prepareWrite(path,method,body) {
    const csrf = await token()
    return () => send(path,method,body,csrf)
  }
  async function write(path,method,body) {
    return (await prepareWrite(path,method,body))()
  }
  async function send(path,method,body,csrf) {
    const response=await call(path,method,body,csrf)
    if (response.status!==202 || !path.endsWith('/commands')) return response
    // A committed workflow request may still be projecting after engine replay.
    // Observe that same request, never post a replacement.
    let progress=await response.json()
    const deadline=Date.now()+45000
    while (progress.status==='pending' && Date.now()<deadline) {
      assert.equal(progress.requestId,body.requestId)
      await new Promise(resolve=>setTimeout(resolve,350))
      const status=await call(path+'/'+body.requestId)
      assert.equal(status.status,200)
      progress=await status.json()
    }
    assert.equal(progress.requestId,body.requestId)
    assert.equal(progress.status,'completed',JSON.stringify(progress))
    return new Response(null,{status:204})
  }
  return { get: call, write, prepareWrite }
}

