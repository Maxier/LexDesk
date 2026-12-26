import { join, list, processNames, type Row, type Store } from './catalog'
import { access, allowed, canSee, canOperate, isFinance, assignmentException, candidates, editable, get, has, mayRemove, of, plan } from './model'
import { day } from './format'
export function buttons(s: Store, p: Row, r: Row, page: string) {
  const a = access(s, p),
    write = allowed(s, p, r.kind === 'tasks' ? 'exceptions' : r.kind, '编辑'),
    config = allowed(s, p, r.kind, '配置'),
    out: string[] = []
  if (r.kind === 'tasks') {
    if (
      r.status === '审批中' &&
      candidates(s, r).some((x) => x.id === p.id) &&
      !has(r.data.signedBy, p.id)
    )
      out.push('通过', ...(plan(r).returns === '否' ? [] : ['退补']), '拒绝')
    if (r.status === '审批中' && r.owner === p.id && plan(r).withdraw !== '否') out.push('撤回')
    if (page === 'exceptions' && write && assignmentException(s,r)) out.unshift('改派')
    const source = get(s,r.data.source)
    if (page === 'initiated' && source?.kind === 'applications' && mayRemove(s,p,source)) out.push('删除')
    return out
  }
  if (page === 'directory' || ['audit', 'financial', 'business'].includes(page)) return []
  if (r.kind === 'notices' && r.status === '已发布' && !has(r.data.readers, p.id)) out.push('确认阅读')
  if (r.kind==='office' && r.data.projectId) return r.status==='审批中' && r.owner===p.id ? ['撤回'] : []
  if (r.kind==='archives' && r.owner!==p.id && r.data.archiveSettlement && allowed(s,p,'archives','编辑')) {
    if (r.status==='待行政交接' && canOperate(s,p,'admin')) out.push('确认收到纸质材料')
    if (r.status==='待档案核验' && canOperate(s,p,'archivist')) out.push('确认档案与领导签字')
    if (r.status==='待财务完结' && isFinance(s,p)) out.push('财务完结归档')
  }
  if (!write || !canSee(s,p,r,'编辑') || (r.kind === 'opinions' && r.owner !== p.id)) return out
  if (['letters', 'archives'].includes(r.kind) && !r.caseId && r.data.oldNo) out.push('关联正式案件')
  if (
    editable(r) &&
    a.menus.has(r.kind) &&
    !['历史版本'].includes(r.status) &&
    (r.kind !== 'notices' || r.owner === p.id)
  )
    out.push('编辑')
  if (processNames[r.kind] && ['草稿', '待补正', '已撤回'].includes(r.status) && r.owner===p.id) out.push('提交审批')
  if (processNames[r.kind] && r.status === '审批中' && r.owner === p.id) out.push('撤回')
  if (['flows', 'rules'].includes(r.kind) && r.status === '草稿' && config) out.push('发布版本')
  if (r.kind === 'receipts' && r.status !== '已核销') {
    if (r.status === '待认领' && isFinance(s,p)) out.push('提出认领')
    if (isFinance(s,p)) out.push('核销分摊')
  }
  if (r.kind==='invoices' && r.status==='已开票' && isFinance(s,p)) out.push('补传发票二维码','登记发票冲销')
  if (r.kind==='expenses' && r.status==='已付款' && isFinance(s,p)) out.push('登记付款冲销')
  if (r.kind === 'invoices' && r.status === '待开票' && isFinance(s,p)) out.push('登记开票')
  if (
    ['expenses', 'shares', 'deposits'].includes(r.kind) &&
    ['待付款', '付款待核'].includes(r.status) &&
    canOperate(s, p, 'finance')
  )
    out.push('登记付款', '付款失败')
  if (['letters', 'seals'].includes(r.kind) && canOperate(s, p, 'admin')) {
    if (r.status === '待签发') out.push('登记签发')
    if (r.status === '已签发') out.push('作废')
  }
  if (r.kind === 'imports' && r.status === '待核实' && config) out.push('确认补录', '退回补录')
  if (r.kind === 'imports' && r.status === '待修订' && config) out.push('重新送核')
  if (r.kind === 'loans' && r.status === '借阅中') out.push('归还')
  if (r.kind === 'calendar' && r.status === '已安排') out.push('取消日程')
  if (r.kind === 'notices' && r.status === '草稿') out.push('发布公告')
  if (mayRemove(s,p,r)) out.push('删除')
  return out
}
export function noticeRows(s: Store, p: Row) {
  const events = of(s, 'events').filter((r) => has(r.data.recipients, p.id))
  const notices = of(s, 'notices').filter(
    (r) =>
      r.status === '已发布' &&
      has(r.data.recipients, p.id) &&
      !events.some((e) => e.data.source === r.id),
  )
  const tasks = of(s, 'tasks').filter(
    (r) =>
      r.status === '审批中' &&
      candidates(s, r).some((x) => x.id === p.id) &&
      !events.some((e) => e.data.source === r.id),
  )
  const reminders: Row[] = [],
    today = day(),
    now = Date.now()
  function remind(source: Row, id: string, title: string) {
    reminders.push({
      ...source,
      id,
      kind: 'reminders',
      title,
      status: '待关注',
      date: today,
      data: { source: source.id, readers: has(p.data.reminderReads, id) ? p.id : '', recipients: p.id },
    })
  }
  for (const r of of(s, 'calendar').filter((r) => r.status === '已安排' && r.data.person === p.id)) {
    const first = new Date(r.data.day + 'T' + r.data.time + ':00'),
      time = new Date(first)
    if (r.data.repeat === '每周' && first.getTime() < now) {
      const weeks = Math.max(0, Math.floor((now - first.getTime()) / 604800000))
      time.setDate(time.getDate() + 7 * weeks)
      if (time.getTime() < now - 86400000) time.setDate(time.getDate() + 7)
    }
    const distance = time.getTime() - now
    if (distance <= Number(r.data.remind || 0) * 60000 && distance >= -86400000)
      remind(r, 'rem-' + r.id + '-' + time.getTime(), '日程提醒 · ' + r.title)
  }
  for (const r of of(s, 'loans'))
    if (r.owner === p.id && r.status === '借阅中' && r.data.due < today)
      remind(r, 'rem-loan-' + r.id, '借阅已逾期 · ' + r.title)
  for (const r of of(s,'projectWork')) {
    const assignee = r.status==='待复核' ? r.data.reviewer : r.data.assignee
    if (assignee===p.id && !['已完成','已取消'].includes(r.status) && r.data.due<=day(3))
      remind(r,'rem-project-'+r.id+'-'+r.data.due, (r.data.due<today?'项目任务已逾期 · ':'项目任务即将到期 · ')+r.title)
  }
  for (const r of tasks) if (r.data.due < today) remind(r, 'rem-due-' + r.id, '审批已逾期 · ' + r.title)
  return [...reminders, ...events, ...notices, ...tasks].sort((a, b) => b.date.localeCompare(a.date))
}
export function markRead(s: Store, p: Row, r: Row) {
  if (r.kind === 'reminders') {
    p.data.reminderReads = join([...list(p.data.reminderReads), r.id])
    return
  }
  const saved = get(s, r.id)
  if (!saved) return
  saved.data.readers = join([...list(saved.data.readers), p.id])
  if (saved.kind === 'events') {
    const source = get(s, saved.data.source)
    if (source?.kind === 'notices') source.data.readers = join([...list(source.data.readers), p.id])
  }
}
