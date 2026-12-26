// Approval due dates use the same local calendar and wall clock as the forms.
// A date without a time stays valid for that entire day.
export const deadlineGroups = ['已逾期', '今日截止', '之后截止', '未设期限'] as const

function deadlineKey(due?: string) {
  if (!due) return ''
  const time = due.slice(11, 16)
  return due.slice(0, 10) + ' ' + (time || '24:00')
}

export function deadlineGroup(due: string | undefined, today: string, now: string) {
  const end = deadlineKey(due)
  if (!end) return '未设期限'
  if (end <= today + ' ' + now) return '已逾期'
  return end.startsWith(today) ? '今日截止' : '之后截止'
}

export function byDeadline(a: {data: Record<string,string>}, b: {data: Record<string,string>}) {
  const left = deadlineKey(a.data.due)
  const right = deadlineKey(b.data.due)
  if (!left || !right) return Number(!left) - Number(!right)
  return left < right ? -1 : left > right ? 1 : 0
}

export function deadlineLabel(due: string, today: string, now: string, grouped = false) {
  const group = deadlineGroup(due, today, now)
  const time = due.slice(11, 16)
  const date = due.startsWith(today) ? '' : due.slice(due.slice(0, 4) === today.slice(0, 4) ? 5 : 0, 10).replace(/-/g, '/')
  const when = [date, time].filter(Boolean).join(' ')
  if (group === '已逾期') return grouped ? when : '已逾期 · ' + when
  return when ? when + ' 截止' : group
}
