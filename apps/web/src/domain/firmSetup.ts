import { rule, of } from './model'
import { list } from './catalog'
import type { Store } from './catalog'
import { hasFirmName } from './firmIdentity'

export const numbers = [
  ['案号', '非诉、顾问及其他没有受案编号的案件，审批通过时取号。'],
  ['函号', '普通函件、上传原件和用印登记签发时取号。单独设置的函类规则优先。'],
  ['档号', '卷宗完成归档时取号。'],
]
export const fees = [
  ['首函押金', '已登记案件首次开函时使用。若本所不收取，请明确填写 0 元。'],
  ['收费标准', '受案时带入的收费依据，可按本所实际情况填写。'],
]
const coreFlows = ['受案','开函','用章']
const hasRules = (s: Store, rows: string[][]) => rows.every(([key]) => !!rule(s,key).trim())

export function setupProgress(s: Store, canSeeFlows = true) {
  const missing = coreFlows.filter(business => !s.flowRoutes?.some(r => r.business === business))
  const teamOnly = coreFlows.filter(business => !missing.includes(business) &&
    !s.flowRoutes?.some(r => r.business === business && !r.team))
  const enabled = new Set(of(s,'roles').filter(role=>role.status==='启用').map(role=>role.id))
  const members = of(s,'people').filter(p => p.status === '启用' && list(p.data.roles).some(role=>enabled.has(role))).length
  const identity = !!s.firmProfile?.revision && hasFirmName(s.firmProfile.name)
  const checks = [identity, hasRules(s,numbers), true, hasRules(s,fees), canSeeFlows && members > 1 && !missing.length && !teamOnly.length]
  return { checks, missing, teamOnly, members, done:checks.filter(Boolean).length, total:checks.length }
}
