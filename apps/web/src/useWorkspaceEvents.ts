import { useEffect, useEffectEvent, useLayoutEffect, useRef } from 'react'
import { connectWorkspace } from './domain/realtime'

// Keep a single subscription across renders. Invalidation is a hint: always
// re-read the authenticated projection, never merge hub data into a user's view.
export function useWorkspaceEvents(
  userId: string | undefined,
  paused: boolean,
  refresh: (signal: AbortSignal) => Promise<void>,
) {
  const reload = useEffectEvent(refresh)
  const blocked = useRef(paused)
  const resume = useRef<() => void>(undefined)
  useLayoutEffect(() => {
    blocked.current = paused
    resume.current?.()
  }, [paused])
  useEffect(() => {
    if (!userId) return
    let pending = false
    let request: AbortController | undefined
    let timer: number | undefined
    let failures = 0
    let disposed = false
    const unavailable = () => blocked.current || document.hidden || !navigator.onLine
    // Coalesce a burst and allow at most one trailing refresh while busy.
    function flush() {
      if (disposed) return
      if (unavailable()) {
        if (request) {
          pending = true
          request.abort()
        }
        return
      }
      if (!pending || request || timer !== undefined) return
      timer = window.setTimeout(async () => {
        timer = undefined
        if (disposed || unavailable()) return
        pending = false
        request = new AbortController()
        try {
          await reload(request.signal)
          failures = 0
        } catch {
          // Only retry failed reads from an actual event, never poll at rest.
          if (!request.signal.aborted && failures < 3) {
            failures++
            pending = true
          }
        } finally {
          request = undefined
          flush()
        }
      }, failures ? 1000 * 2 ** (failures - 1) : 100)
    }
    function invalidate() {
      pending = true
      failures = 0
      flush()
    }
    resume.current = flush
    const disconnect = connectWorkspace({
      onWorkspaceChanged: invalidate,
      onReleaseChanged: () => window.dispatchEvent(new Event('lexdesk:release-check')),
    })
    window.addEventListener('focus', invalidate)
    window.addEventListener('hashchange', invalidate)
    window.addEventListener('online', invalidate)
    document.addEventListener('visibilitychange', invalidate)
    return () => {
      disposed = true
      resume.current = undefined
      clearTimeout(timer)
      request?.abort()
      disconnect()
      window.removeEventListener('focus', invalidate)
      window.removeEventListener('hashchange', invalidate)
      window.removeEventListener('online', invalidate)
      document.removeEventListener('visibilitychange', invalidate)
    }
  }, [userId])
}
