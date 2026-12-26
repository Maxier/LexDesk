import { HubConnectionBuilder, HubConnectionState, LogLevel } from '@microsoft/signalr'
import { invalidateApprovalProgress } from './approvalProgress'

type WorkspaceEvents = {
  onWorkspaceChanged: () => void
  onReleaseChanged: () => void
}

// One same-origin connection per signed-in client. The server invalidates both
// snapshots on each handshake, including after a deployment or a network outage.
export function connectWorkspace({ onWorkspaceChanged, onReleaseChanged }: WorkspaceEvents) {
  const hub = new HubConnectionBuilder()
    .withUrl('/api/realtime/workspace')
    .configureLogging(LogLevel.None)
    .build()
  let disposed = false
  let failures = 0
  let retry: number | undefined

  function schedule(error?: Error) {
    if (disposed || retry !== undefined || !navigator.onLine) return
    // The browser can still be serving an old API during rollout. Don't hammer
    // it, and stop retrying an expired login until the user returns.
    if (/Status code '(401|403)'/.test(error?.message ?? '')) return
    const delay = /Status code '404'/.test(error?.message ?? '') ? 60000 : Math.min(30000, 1000 * 2 ** failures++)
    retry = window.setTimeout(start, delay + Math.random() * 500)
  }
  function start() {
    clearTimeout(retry)
    retry = undefined
    if (disposed || !navigator.onLine || hub.state !== HubConnectionState.Disconnected) return
    void hub.start().then(() => { failures = 0 }, schedule)
  }
  function resume() {
    if (!document.hidden) start()
  }
  function workspaceChanged() {
    invalidateApprovalProgress()
    onWorkspaceChanged()
  }
  hub.on('WorkspaceChanged', workspaceChanged)
  hub.on('ReleaseChanged', onReleaseChanged)
  // Handle initial negotiate failures, graceful server shutdown and dropped
  // connections through the same retry path, with no limit on outage duration.
  hub.onclose(schedule)
  window.addEventListener('online', start)
  document.addEventListener('visibilitychange', resume)
  start()
  return () => {
    disposed = true
    clearTimeout(retry)
    window.removeEventListener('online', start)
    document.removeEventListener('visibilitychange', resume)
    hub.off('WorkspaceChanged', workspaceChanged)
    hub.off('ReleaseChanged', onReleaseChanged)
    void hub.stop().catch(() => {})
  }
}
