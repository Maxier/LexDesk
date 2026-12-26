const sha = /^[0-9a-f]{40}$/
function pageVersion(page: Document) {
  return page.querySelector<HTMLMetaElement>('meta[name="lexdesk-commit"]')?.content ?? ''
}

async function serverVersion(signal: AbortSignal) {
  try {
    const response = await fetch('/version.json', {
      cache: 'no-store', credentials: 'omit', redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
    })
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) return
    const version = (await response.json())?.commit
    if (!signal.aborted && typeof version === 'string' && sha.test(version)) return version
  } catch {
    // Offline, switching releases, or an HTML fallback. Keep the current page usable.
  }
}

// A fresh connection to a new API can also follow a rollback. Only offer to
// reload when both the public entry point and the revision agree.
export async function checkReload(signal: AbortSignal) {
  const latest = await serverVersion(signal)
  if (!latest) return 'offline'
  if (latest === pageVersion(document)) return 'current'
  try {
    const response = await fetch(window.location.href, {
      cache: 'reload', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
    })
    if (response.ok && pageVersion(new DOMParser().parseFromString(await response.text(), 'text/html')) === latest)
      return 'ready'
  } catch {}
  return 'offline'
}

export function watchReleases(changed: (latest: string | null) => void) {
  const loaded = pageVersion(document)
  if (!sha.test(loaded)) return
  const controller = new AbortController()
  let seen = loaded
  let checking = false
  let pending = false
  async function check(): Promise<void> {
    if (controller.signal.aborted) return
    pending = true
    if (checking || document.hidden || !navigator.onLine) return
    pending = false
    checking = true
    const latest = await serverVersion(controller.signal)
    checking = false
    if (pending) return check()
    if (!latest || latest === seen || controller.signal.aborted) return
    seen = latest
    changed(latest === loaded ? null : latest)
  }
  // SignalR sends ReleaseChanged on every connection, including after a deployment.
  const resume = () => { if (pending) void check() }
  window.addEventListener('lexdesk:release-check', check)
  window.addEventListener('online', resume)
  document.addEventListener('visibilitychange', resume)
  return () => {
    controller.abort()
    window.removeEventListener('lexdesk:release-check', check)
    window.removeEventListener('online', resume)
    document.removeEventListener('visibilitychange', resume)
  }
}
