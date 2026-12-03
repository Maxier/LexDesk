export async function configApi<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const headers: Record<string, string> = {}
  if (method !== 'GET') {
    const csrf = await fetch('/api/auth/csrf', {cache: 'no-store'})
    if (!csrf.ok) throw new Error('无法取得操作凭据，请刷新。')
    headers['X-CSRF-TOKEN'] = (await csrf.json()).token
    headers['Content-Type'] = 'application/json'
  }
  const response = await fetch('/api/config/' + path, {
    method, headers, cache: 'no-store', body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!response.ok) {
    const error = await response.json().catch(() => ({}))
    throw new Error(error.message ?? (response.status === 403 ? '当前账号无权访问。' : '操作失败，请刷新后重试。'))
  }
  return response.json()
}

export function problem(error: unknown) {
  return error instanceof Error ? error.message : '操作未完成。'
}
