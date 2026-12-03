import type { Data } from './catalog'

export const leaveFields = ['leaveMode','leaveEnd','startSession','endSession','leaveStartTime','leaveEndTime'] as const

export function leaveFieldShown(key: string, type: string, mode: string) {
  if (!leaveFields.some(field => field === key)) return true
  if (type !== '请假') return false
  if (key === 'startSession' || key === 'endSession') return mode === '半天'
  if (key === 'leaveStartTime' || key === 'leaveEndTime') return mode === '按小时'
  return true
}

export function leaveDetails(d: Data) {
  const mode = d.leaveMode || '整天'
  const end = d.leaveEnd || d.day
  const days = (Date.parse(end) - Date.parse(d.day)) / 86400000
  if (!Number.isInteger(days) || days < 0) throw Error('请假结束日期不能早于开始日期')
  let count = days + 1
  if (mode === '半天') {
    if (![d.startSession,d.endSession].every(v => ['上午','下午'].includes(v))) throw Error('请选择起止时段')
    count = days + ((d.endSession === '下午' ? 2 : 1) - (d.startSession === '下午' ? 1 : 0)) / 2
  } else if (mode === '按小时') {
    if (![d.leaveStartTime,d.leaveEndTime].every(v => /^([01]\d|2[0-3]):[0-5]\d$/.test(v))) throw Error('请填写起止时间')
    const minutes = (v: string) => Number(v.slice(0,2))*60 + Number(v.slice(3))
    count = (days*1440 + minutes(d.leaveEndTime) - minutes(d.leaveStartTime))/60
  } else if (mode !== '整天') throw Error('请假单位无效')
  if (count <= 0) throw Error('请假结束时段须晚于开始时段')
  return {leaveMode:mode, leaveEnd:end, leaveDuration: Number(count.toFixed(2)) + (mode === '按小时' ? ' 小时' : ' 天')}
}
