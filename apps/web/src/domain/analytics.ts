import type { Row, Store } from './catalog'
import { access, allocations, has, label, pageScope, projected } from './model'
import { cents, day } from './format'
import { occurs } from './ledger'
import { personalIntakeLabel } from './intakeForm'

export type AnalyticsPage = 'firmAnalytics' | 'lawyerAnalytics'
export type AnalyticsPeriod = 3 | 6 | 12
export interface Counts { received: number; closed: number; active: number }
export interface LawyerWork {
  lead: number
  assist: number
  aging: { name: string; lead: number; assist: number }[]
  completed: { id: string; title: string; closed: string; days: number | null }[]
  medianDays: number | null
}
export interface FeeTrend {
  accrued: number
  months: { month: string; accrued: number; collected: number }[]
}
export interface AnalyticsResult {
  start: string
  end: string
  scope: string
  casesVisible: boolean
  closingsVisible: boolean
  totals: Counts
  months: { month: string; received: number; closed: number }[]
  types: { name: string; count: number }[]
  teams: (Counts & { id: string; name: string })[]
  fees: number | null
  finance: FeeTrend | null
  work: LawyerWork | null
  pending: number | null
  scheduled: { id: string; title: string; date: string; time: string; type: string }[] | null
}

const counts = (): Counts => ({ received: 0, closed: 0, active: 0 })

function elapsedDays(start: string, end: string) {
  const days = (Date.parse(end) - Date.parse(start)) / 86_400_000
  return Number.isInteger(days) && days >= 0 ? days : null
}

function personalWork(cases: Row[], closures: Row[], person: Row, start: string, today: string): LawyerWork {
  const aging = ['30 天以内', '31–90 天', '91–180 天', '180 天以上', '日期待核对'].map(name => ({ name, lead: 0, assist: 0 }))
  const matters = new Map(cases.map(c => [c.id, c]))
  const work: LawyerWork = { lead: 0, assist: 0, aging, completed: [], medianDays: null }
  for (const c of cases.filter(c => c.status === '办理中')) {
    const role = (c.data.lawyer || c.owner) === person.id ? 'lead' : 'assist'
    const days = elapsedDays(c.data.approved || c.date, today)
    const index = days === null ? 4 : days <= 30 ? 0 : days <= 90 ? 1 : days <= 180 ? 2 : 3
    work[role]++
    aging[index][role]++
  }
  if (!aging[4].lead && !aging[4].assist) aging.pop()
  for (const closure of closures) {
    const c = matters.get(closure.caseId)
    const closed = closure.data.day || closure.date
    if (!c || closure.status !== '已办结' || closed < start || closed > today) continue
    work.completed.push({ id: c.id, title: c.title, closed, days: elapsedDays(c.data.approved || c.date, closed) })
  }
  work.completed.sort((a, b) => b.closed.localeCompare(a.closed) || a.title.localeCompare(b.title))
  const durations = work.completed.map(c => c.days).filter((n): n is number => n !== null).sort((a, b) => a - b)
  if (durations.length) {
    const mid = Math.floor(durations.length / 2)
    work.medianDays = (durations[mid] + durations[Math.floor((durations.length - 1) / 2)]) / 2
  }
  return work
}

export function analytics(s: Store, p: Row, page: AnalyticsPage, period: AnalyticsPeriod, today = day()): AnalyticsResult {
  const rights = access(s, p)
  if (!rights.menus.has(page)) throw Error('无权访问此页面')
  const personal = page === 'lawyerAnalytics'
  const caseScope = pageScope(s,p,'cases')
  const [year, month, date] = today.split('-').map(Number)
  const months = Array.from({ length: period }, (_, i) => ({
    month: new Date(Date.UTC(year, month - period + i, 1)).toISOString().slice(0, 7),
    received: 0, closed: 0,
  }))
  const start = months[0].month + '-01'
  const inPeriod = (value: string) => value >= start && value <= today
  const byMonth = new Map(months.map(m => [m.month, m]))
  const totals = counts()
  const byTeam = new Map<string, Counts>()
  const byType = new Map<string, number>()
  const cases = projected(s, p, 'cases').filter(r => !personal ||
    (r.data.lawyer || r.owner) === p.id || has(r.data.assistants, p.id))
  const byId = new Map(cases.map(r => [r.id, r]))

  function count(r: Row, key: keyof Counts) {
    totals[key]++
    if (personal) return
    const team = byTeam.get(r.team) || counts()
    team[key]++
    byTeam.set(r.team, team)
  }
  for (const r of cases) {
    const accepted = r.data.approved || r.date
    if (r.status === '办理中') count(r, 'active')
    if (!inPeriod(accepted)) continue
    const bucket = byMonth.get(accepted.slice(0, 7))
    if (!bucket) continue
    count(r, 'received')
    bucket.received++
    const type = r.data.type || '未分类'
    byType.set(type, (byType.get(type) || 0) + 1)
  }
  const closures = projected(s, p, 'closing')
  for (const r of closures) {
    const matter = byId.get(r.caseId)
    const closed = r.data.day || r.date
    if (!matter || r.status !== '已办结' || !inPeriod(closed)) continue
    const bucket = byMonth.get(closed.slice(0, 7))
    if (!bucket) continue
    count(matter, 'closed')
    bucket.closed++
  }
  let fees: number | null = null
  let finance: FeeTrend | null = null
  if (!personal && ['financial', 'receipts', 'contracts'].every(key => rights.menus.has(key))) {
    const contracts = projected(s, p, 'contracts')
    const visibleIds = new Set(contracts.map(r => r.id))
    const series = months.map(({ month }) => ({ month, accrued: 0, collected: 0 }))
    const buckets = new Map(series.map(m => [m.month, m]))
    for (const r of contracts) {
      if (!inPeriod(r.date) || (r.data.feeType === '风险代理' && !r.data.trigger)) continue
      const bucket = buckets.get(r.date.slice(0, 7))
      if (bucket) bucket.accrued += cents(r.data.amount)
    }
    for (const a of projected(s, p, 'receipts').flatMap(allocations)) {
      if (!visibleIds.has(a.contract) || !inPeriod(a.date) || cents(a.fee) <= 0) continue
      const bucket = buckets.get(a.date.slice(0, 7))
      if (bucket) bucket.collected += cents(a.fee)
    }
    fees = series.reduce((sum, m) => sum + m.collected, 0)
    finance = { accrued: series.reduce((sum, m) => sum + m.accrued, 0), months: series }
  }
  const week = Array.from({ length: 7 }, (_, i) => new Date(Date.UTC(year, month - 1, date + i)).toISOString().slice(0, 10))
  const scheduled = personal && rights.menus.has('calendar') ? projected(s, p, 'calendar')
    .filter(r => r.status === '已安排' && (r.data.person || r.owner) === p.id)
    .flatMap(r => week.filter(d => occurs(r, d)).map(date => ({
      id: r.id, title: r.title, date, time: r.data.time || '', type: r.data.type || '日程',
    })))
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)) : null
  return {
    start, end: today, scope: personal ? p.title : caseScope.all ? '全所可见案件' : caseScope.team ? '团队可见案件' : '本人可见案件',
    casesVisible: rights.menus.has('cases'), closingsVisible: rights.menus.has('cases') && rights.menus.has('closing'),
    totals, months, fees, finance, scheduled,
    work: personal ? personalWork(cases, closures, p, start, today) : null,
    pending: personal && rights.menus.has('pending') ? projected(s, p, 'pending').length : null,
    types: [...byType].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    teams: [...byTeam].map(([id, values]) => ({ id, name: id ? label(s, id) : personalIntakeLabel, ...values }))
      .sort((a, b) => b.active - a.active || b.received - a.received || a.name.localeCompare(b.name)),
  }
}
