import { type Store, type Row } from './catalog'
import { get, of, canSee, allocations, label, archiveCompletionDay } from './model'
import { cents } from './format'
import { personalIntakeFilter, personalIntakeLabel } from './intakeForm'
export interface Line {
  r: Row
  value: number
  date: string
  team?: string
  caseId?: string
}
export function reportGroup(s: Store, entry: Line, group: string) {
  const matter = entry.r.kind === 'intake' ? entry.r : get(s,entry.caseId ?? entry.r.caseId)
  if (group === '团队') {
    const team = entry.team ?? entry.r.team
    return !team && matter?.kind === 'intake' ? personalIntakeLabel : label(s,team)
  }
  return matter?.data.type || ((entry.caseId ?? entry.r.caseId) ? '案类未显示' : '未关联案件')
}
export function reportLines(
  s: Store,
  p: Row,
  isFin: boolean,
  range: string[],
  team: string,
  type: string,
) {
  const start = range[0] || '0000',
    end = range[1] || '9999',
    within = (date: string) => date >= start && date <= end
  const matchesTeam = (matter: Row | undefined, fallback = '') => {
    if (team === personalIntakeFilter.value) return matter?.kind === 'intake' && !matter.team
    return !team || (matter?.team ?? fallback) === team
  }
  const scope = of(s, 'intake').filter(
      (c) =>
        c.data.caseNo && canSee(s, p, c) && matchesTeam(c) && (!type || c.data.type === type),
    ),
    ids = new Set(scope.map((c) => c.id)),
    line = (r: Row, value = 1, date = r.date, source = r): Line => ({
      r, value, date, caseId:source.caseId, team:get(s,source.caseId)?.team ?? source.team,
    })
  const docs = (kind: string) => of(s, kind).filter((r) => ids.has(r.caseId) && canSee(s, p, r))
  const approved = scope.filter((c) => within(c.data.approved || c.date)),
    closed = docs('closing').filter((r) => within(r.data.day || r.date)),
    arch = docs('archives').filter(r=>r.status==='已归档')
      .map(r=>line(r,1,archiveCompletionDay(r))).filter(x=>within(x.date))
  const financialDocs = (kind: string) => of(s,kind).filter(r => {
    const matter = get(s,r.caseId)
    return canSee(s,p,r) && matchesTeam(matter, r.team) && (!type || matter?.data.type === type)
  })
  const receiptScope = financialDocs('receipts')
  const contracts = financialDocs('contracts')
  const byId = new Map(contracts.map(r => [r.id,r]))
  const allAlloc = of(s,'receipts').filter(r => canSee(s,p,r)).flatMap(r => allocations(r).flatMap(x => {
    const contract = byId.get(x.contract)
    return contract ? [{r, contract, fee:x.fee, deposit:x.deposit, date:x.date}] : []
  }))
  const depositMoves = [
    ...financialDocs('cashDeposits')
      .filter((x) => x.status === '已收押')
      .map((x) => line(x, cents(x.data.amount))),
    ...allAlloc.filter((x) => cents(x.deposit) > 0).map((x) => line(x.r, cents(x.deposit), x.date, x.contract)),
    ...financialDocs('imports')
      .filter((x) => x.status === '已确认' && x.data.type === '押金期初')
      .map((x) => line(x, cents(x.data.amount), x.data.confirmed || x.date)),
    ...financialDocs('deposits')
      .filter((x) => x.status === '已退款')
      .map((x) => line(x, -cents(x.data.amount), x.data.paidDay)),
  ]
  const data: Record<string, Line[]> = isFin
    ? {
        合同应收: contracts
          .filter((x) => within(x.date) && (x.data.feeType !== '风险代理' || x.data.trigger))
          .map((x) => line(x, cents(x.data.amount))),
        律师费核销: allAlloc
          .filter((x) => within(x.date) && cents(x.fee) > 0)
          .map((x) => line(x.r, cents(x.fee), x.date, x.contract)),
        未认领余额: receiptScope
          .filter((x) => x.data.day <= end)
          .map((x) =>
            line(
              x,
              cents(x.data.amount) -
                allocations(x)
                  .filter((a) => a.date <= end)
                  .reduce((n, a) => n + cents(a.fee) + cents(a.deposit), 0),
              x.data.day,
            ),
          )
          .filter((x) => x.value > 0),
        已开票额: financialDocs('invoices')
          .filter((x) => x.status === '已开票' && within(x.data.issuedDay || x.date))
          .map((x) => line(x, cents(x.data.actual || x.data.amount), x.data.issuedDay || x.date)),
        押金期初: depositMoves.filter((x) => x.date < start),
        期间收押: depositMoves.filter((x) => within(x.date) && x.value > 0),
        期间退押: depositMoves
          .filter((x) => within(x.date) && x.value < 0)
          .map((x) => ({ ...x, value: -x.value })),
        押金期末: depositMoves.filter((x) => x.date <= end),
        其中归档保证金余额: depositMoves.filter(x => x.date <= end && x.r.data.depositType === '归档保证金'),
      }
    : {
        受案量: approved.map((x) => line(x, 1, x.data.approved || x.date)),
        在办案件: scope
          .filter((x) => x.status === '办理中' && within(x.data.approved || x.date))
          .map((x) => line(x, 1, x.data.approved || x.date)),
        结案量: closed.map((x) => line(x, 1, x.data.day)),
        待归档: scope
          .filter((x) => x.status === '待归档' && closed.some((r) => r.caseId === x.id))
          .map((x) => line(x, 1, closed.find((r) => r.caseId === x.id)!.data.day)),
        已归档: arch,
        已签发函件: [...docs('letters'), ...docs('seals')]
          .filter((x) => x.status === '已签发' && within(x.data.issuedDay || x.date))
          .map((x) => line(x, 1, x.data.issuedDay || x.date)),
      }
  return data
}
