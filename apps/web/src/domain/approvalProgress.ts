import type { ApprovalTrace } from './approvalPlan'
import type { Store } from './catalog'

type Result = { trace?: ApprovalTrace; error?: string }
type Listener = () => void
type Loader = (instance: string) => Promise<ApprovalTrace>
const empty: Result = {}
const freshFor = 15_000
const sessions = new WeakMap<Store, Map<string, ReturnType<typeof resource>>>()
const openTabs = new Set<Listener>()
let revision = 0

// An authorized projection is replaced on a new login or permission change.
// Nothing is persisted to browser storage or shared with a different projection.
export function progressFor(scope: Store, user: string, instance: string, load: Loader) {
  let entries = sessions.get(scope)
  if (!entries) sessions.set(scope, entries = new Map())
  const key = JSON.stringify([user, instance])
  const previous = entries.get(key)
  if (previous) return previous
  if (entries.size >= 24) entries.delete(entries.keys().next().value!)
  const entry = resource(() => load(instance))
  entries.set(key, entry)
  return entry
}

// SignalR intentionally sends no business data. Refresh only open progress tabs.
export function invalidateApprovalProgress() {
  revision++
  for (const refresh of openTabs) refresh()
}

function resource(load: () => Promise<ApprovalTrace>) {
  const listeners = new Set<Listener>()
  let result: Result = empty
  let expires = 0
  let received = -1
  let request: { revision: number; promise: Promise<void> } | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  const visible = () => typeof document === 'undefined' || !document.hidden

  function read(force = false) {
    if (!visible()) return
    if (request?.revision === revision) return request.promise
    if (!force && received === revision && result.trace && Date.now() < expires) return
    const started = revision
    async function fetchTrace() {
      let next: Result
      try { next = {trace:await load()} }
      catch (error) { next = {error:(error as Error)?.message || '暂时无法读取流程记录'} }
      if (started !== revision) return
      request = undefined
      received = started
      result = next
      expires = Date.now() + freshFor
      for (const update of listeners) update()
    }
    request = { revision:started, promise:fetchTrace() }
    return request.promise
  }
  function refresh() {
    if (timer !== undefined || !visible()) return
    timer = setTimeout(() => { timer = undefined; void read() }, 150)
  }
  function observe(update: Listener) {
    if (!listeners.size && (received !== revision || Date.now() >= expires)) result = empty
    listeners.add(update)
    openTabs.add(refresh)
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange',refresh)
    void read()
    return () => {
      listeners.delete(update)
      if (listeners.size) return
      clearTimeout(timer)
      timer = undefined
      openTabs.delete(refresh)
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange',refresh)
    }
  }
  // A new viewer must not see old data after an invalidation. A tab that was
  // already open can keep its content while the refreshed response is in flight.
  const snapshot = () => listeners.size || (received === revision && Date.now() < expires) ? result : empty
  return {snapshot, read, observe}
}
