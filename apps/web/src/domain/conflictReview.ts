import { list, type Row, type Store } from './catalog'
import { day } from './format'

export const reviewRules = {
  affiliation: {title:'集团及顾问关联', scope:'核对双方是否同属登记集团，或同属有效顾问合同所列的关联单位。'},
  caseRoles: {title:'既有案件身份交叉', scope:'在已取得案号的其他案件中，查找本次委托方或被告人曾作为对方、或本次对方曾作为委托方或被告人的记录。'},
  adviser: {title:'有效顾问单位及子公司', scope:'将本次对方与检索日处于服务期内的顾问单位及合同登记的子公司比对。'},
  duplicate: {title:'同名主体', scope:'检查输入名称及登记的别名、曾用名是否对应多份客户档案。'},
} as const
type Rule = keyof typeof reviewRules
type Finding = { note: string; records: string[] }
export type ReviewStep = { rule: Rule; status: '未执行' | '未命中' | '需复核'; count?: number; findings: Finding[] }
export type ConflictReview = { version: 1; date: string; steps: ReviewStep[] }

const represented = (r: Row) => [...list(r.data.client), ...list(r.data.defendant)]
const opposing = (r: Row) => [...list(r.data.opponent), ...list(r.data.counterparty)]
const normalize = (name: string) => name.trim().toLowerCase()

export function examineConflicts(s: Store, probe: Row, date = day()): ConflictReview {
  const active = s.rows.filter(r=>r.status!=='已删除')
  const clients = active.filter(r=>r.kind==='clients')
  const cases = active.filter(r=>r.kind==='intake' && r.id!==probe.id && r.data.caseNo)
  const advisers = active.filter(r=>r.kind==='advisers' && r.data.start<=date && r.data.end>=date)
  const byId = new Map(s.rows.map(r=>[r.id,r.title]))
  const aliases = new Map<string, Set<string>>()
  for (const r of clients) {
    const names = [r.title,...list(r.data.alias)].map(normalize)
    for (const name of names) {
      const related = aliases.get(name) ?? new Set<string>()
      for (const alias of names) related.add(alias)
      aliases.set(name,related)
    }
  }
  const same = (a: string,b: string) => normalize(a)===normalize(b) || !!aliases.get(normalize(a))?.has(normalize(b))
  const ourSide = represented(probe), theirSide = opposing(probe)
  const names = [...new Set([...ourSide,...theirSide])]
  const adviserNames = (r: Row) => [byId.get(r.data.client) || r.data.client || '—',...list(r.data.subs)]
  const affiliations = [
    ...clients.filter(r=>r.data.groupName).map(r=>({id:r.id,names:[r.data.groupName,r.title,...list(r.data.alias)]})),
    ...advisers.map(r=>({id:r.id,names:adviserNames(r)})),
  ]
  const steps: ReviewStep[] = []
  function check(rule: Rule, applicable: boolean, count: number, find: () => Finding[]) {
    const findings = applicable ? find() : []
    steps.push({ rule, status: !applicable ? '未执行' : findings.length ? '需复核' : '未命中',
      count: applicable ? count : undefined, findings })
  }
  check('affiliation', !!ourSide.length && !!theirSide.length, affiliations.length, () => {
    const matches = (input: string[]) => affiliations.flatMap(group =>
      input.filter(n=>group.names.some(member=>same(n,member))).map(subject=>({group,subject})))
    const others = matches(theirSide)
    const findings = new Map<string,Set<string>>()
    for (const a of matches(ourSide)) for (const b of others) {
      if (!same(a.group.names[0],b.group.names[0])) continue
      const note = `「${a.subject}」与「${b.subject}」关联到同一集团或顾问单位`
      const records = findings.get(note) ?? new Set<string>()
      records.add(a.group.id).add(b.group.id)
      findings.set(note,records)
    }
    return [...findings].map(([note,ids])=>({note,records:[...ids]}))
  })
  check('caseRoles', !!names.length, cases.length, () => cases.flatMap(r=>{
    const overlap = (input: string[], existing: string[], role: string) =>
      input.filter(n=>existing.some(x=>same(n,x))).map(n=>`「${n}」匹配既有案件的${role}`)
    const reasons = [...overlap(ourSide,list(r.data.opponent),'对方当事人'),...overlap(ourSide,list(r.data.counterparty),'项目相对方'),
      ...overlap(theirSide,list(r.data.client),'委托方'),...overlap(theirSide,list(r.data.defendant),'刑事被告人')]
    return reasons.length ? [{note:reasons.join('；'),records:[r.id]}] : []
  }))
  check('adviser', !!theirSide.length, advisers.length, () => advisers.flatMap(r=>{
    const [unit,...subs] = adviserNames(r)
    return theirSide.flatMap(n=>{
      const roles = [same(n,unit) ? '顾问单位' : '',subs.some(x=>same(n,x)) ? '登记子公司' : ''].filter(Boolean)
      return roles.length ? [{note:`对方「${n}」匹配该有效顾问合同的${roles.join('及')}`,records:[r.id]}] : []
    })
  }))
  check('duplicate', !!names.length, clients.length, () => names.flatMap(n=>{
    const records = clients.filter(r=>same(r.title,n)).map(r=>r.id)
    return records.length>1 ? [{note:`「${n}」匹配多份客户档案，同名主体待核`,records}] : []
  }))
  return {version:1,date,steps}
}

export function reviewEvidence(trace: ConflictReview) {
  return trace.steps.flatMap(step=>step.findings.map(f=>f.note + ' · ' + f.records.join('、')))
}

// Apply the reader's current access when returning a saved review, including after role changes.
export function visibleReview(trace: ConflictReview, reviewer: boolean, showTotals: boolean, visible: (id:string)=>boolean): ConflictReview {
  return {...trace,steps:trace.steps.map(step=>({...step,count:showTotals ? step.count : undefined,
    findings:reviewer ? step.findings.map(f=>({...f,records:[...new Set(f.records.map(id=>visible(id) ? id : '受限记录'))]})) : [],
  }))}
}

export function readReview(value?: string): ConflictReview | undefined {
  if (!value) return
  try {
    const trace = JSON.parse(value) as ConflictReview
    if (trace?.version===1 && Array.isArray(trace.steps) && trace.steps.every(step=>
      step && Object.hasOwn(reviewRules,step.rule) && Array.isArray(step.findings))) return trace
  } catch { return undefined }
}
