import type { Row, Store } from './business'
import { businessLabel, label, sourceFor, submittedSource } from './business'
import { deadlineGroup, deadlineLabel } from '../../web/src/domain/deadlines'
import { money } from '../../web/src/domain/format'
import { shiftDay, shortDay } from './desk'

export const art = (name:string) => '/static/compact/'+name+'.png'

const symbols: Record<string,string> = {
  closing:'iris-file-pen-line', files:'iris-folders', documents:'coral-stamp', intake:'sky-briefcase-business', seals:'coral-stamp', letters:'sky-send', opinions:'iris-file-pen-line',
  expenses:'amber-wallet', invoices:'teal-receipt-text', office:'teal-calendar-check-2',
  launch:'sky-file-plus-2', clients:'iris-contact', finance:'amber-wallet', directory:'sky-book-user',
  projects:'teal-briefcase-business', archives:'iris-folders', hours:'teal-timer', reminders:'amber-alarm-clock',
  settings:'sky-user-round', theme:'iris-moon', security:'teal-shield-check', messages:'amber-bell',
  initiated:'sky-clipboard-list', more:'slate-layout-grid', cases:'sky-briefcase-business',
}
export const symbol = (kind:string) => symbols[kind] || 'sky-file-text'
export function eventColor(type:string) {
  if (/期限|截止|到期|举证/.test(type)) return 'coral'
  if (/会谈|会议|会见/.test(type)) return 'iris'
  if (/拜访|外出|出差/.test(type)) return 'teal'
  return 'sky'
}

export function appointmentDate(date:string,today:string){
  return date===today?'今天':date===shiftDay(today,1)?'明天':date.startsWith(today.slice(0,4))?shortDay(date):date
}

// Occurrences use the local calendar day, even for weekly entries crossing a year boundary.
export function nextEvents(rows:Row[],today:string,now:string) {
  const slots:{row:Row;date:string;at:string}[]=[]
  for (const row of rows) {
    const { day, time, repeat }=row.data
    if (row.status!=='已安排' || !day || !time) continue
    let date=day
    if (repeat==='每周' && date<=today) {
      const days=(Date.parse(today)-Date.parse(day))/86400000
      date=shiftDay(day,7*Math.ceil(days/7))
      if(date===today && time<now) date=shiftDay(date,7)
    }
    if(date>today || (date===today && time>=now)) slots.push({row,date,at:date+' '+time})
  }
  return slots.sort((a,b)=>a.at.localeCompare(b.at))
}

export function countdown(time:string,now:string){
  const mins=(t:string)=>Number(t.slice(0,2))*60+Number(t.slice(3,5))
  const diff=mins(time)-mins(now)
  if(diff<=0) return '现在'
  if(diff<60) return diff+' 分钟后'
  return Math.floor(diff/60)+' 小时'+(diff%60?' '+diff%60+' 分钟':'')+'后'
}
export function approvalInfo(s:Store,r:Row,today:string,pending:boolean,now:string,grouped=false) {
  const original=sourceFor(s,r)
  const src=original && submittedSource(r,original)
  const kind=src?.kind || ''
  const img=symbol(kind)
  const d=src?.data
  const type=businessLabel(r,src) || '审批'
  const due=pending ? r.data.due || '' : ''
  const group = deadlineGroup(due,today,now)
  const time=r.date.startsWith(today) && r.date.length>=16 ? r.date.slice(11,16)
    : r.date.startsWith(shiftDay(today,-1)) ? '昨天' : appointmentDate(r.date.slice(0,10),today)
  const applicant=label(s,r.owner || original?.owner || '')
  const amount=d?.amount && Number.isFinite(Number(d.amount))?'¥ '+money(d.amount):''
  const summary=kind==='seals' ? [d?.seal || d?.type,d?.copies?d.copies+' 份':''].filter(Boolean).join(' · ')
    : amount || (original?.team ? label(s,original.team) : d?.type)
  return { row:r, type, kind, applicant, img, tone:img.split('-')[0], summary,
    time:due ? deadlineLabel(due,today,now,grouped) : pending ? time+'发起' : time, urgent:group==='今日截止' || group==='已逾期' }
}
