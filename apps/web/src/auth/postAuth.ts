export async function postAuth(path: 'login' | 'login/forget' | 'logout' | 'logout?allDevices=true' | 'puzzle' | 'puzzle/verify' | 'appearance', body?: object, signal?: AbortSignal) {
  const csrf = await fetch('/api/auth/csrf', { cache: 'no-store', signal })
  if (!csrf.ok) throw new Error('获取登录凭据失败，请重试。')
  const { token } = await csrf.json()
  return fetch('/api/auth/' + path, {
    method: 'POST', signal,
    headers: { 'X-CSRF-TOKEN': token, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  })
}
