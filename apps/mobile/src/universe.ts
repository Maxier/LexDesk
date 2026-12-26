import type { Row } from './business'
import { firstOfMonth, shiftDay } from './desk'

export const weekdayOf = (date:string) => '星期'+'日一二三四五六'[new Date(date+'T12:00:00').getDay()]
export const businessIcons: Record<string,string> = {
  closing:'file-check-2',files:'file-plus-2',documents:'stamp',intake:'file-plus-2',seals:'stamp',opinions:'file-pen-line',letters:'send',invoices:'receipt-text',expenses:'wallet',
  office:'calendar-check',calendar:'calendar-plus',hours:'timer',settings:'user-round',security:'shield-check',
  initiated:'clipboard-list',messages:'bell',theme:'palette',archives:'folders',loans:'book-user',reminders:'calendar-clock',
  directory:'book-user',clients:'contact',projects:'briefcase-business',finance:'wallet',
}
export function eventStyle(type:string) {
  if (/期限|截止|到期|举证/.test(type)) return {icon:'clock-3',tone:'rust'}
  if (/会谈|会议|会见/.test(type)) return {icon:'video',tone:'teal'}
  if (/拜访|外出|出差/.test(type)) return {icon:'map-pin',tone:'violet'}
  return {icon:type==='开庭'?'gavel':'calendar-clock',tone:'blue'}
}
export function moveMonth(date:string,direction:number) {
  const first=firstOfMonth(date,direction)
  const end=shiftDay(firstOfMonth(first,1),-1)
  return first.slice(0,8)+(date.slice(8)>end.slice(8)?end.slice(8):date.slice(8))
}
export function caseNumber(row:Row) {
  return row.data.caseNo?.replace(/^[（(](\d{4})[）)](.+?字第)(\d+)号$/, '$1  /  $2 $3 号') || row.data.type || ''
}
// Keep elapsed deadlines visible until the user can check them. A past
// appointment time is not evidence that a filing was completed.
export function workdayAgenda(agenda: Row[], now: string) {
  const past: Row[] = [], deadlines: Row[] = [], upcoming: Row[] = []
  for (const row of agenda) {
    const { time, endTime, type } = row.data
    const elapsed = endTime ? endTime <= now : time && time < now
    if (!elapsed) upcoming.push(row)
    else if (eventStyle(type).tone === 'rust') deadlines.push(row)
    else past.push(row)
  }
  const next = upcoming.find(row => row.data.time)
  const visible = next ? [next, ...deadlines, ...upcoming.filter(r => r !== next)] : [...deadlines, ...upcoming]
  return { next, past, visible, deadlines }
}
export interface Receipt { title:string; subject:string; action:string; time:string; reference?:string; local?:boolean; draftId?:string }
