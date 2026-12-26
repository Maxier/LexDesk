import type { Row, Store } from './business'
import { access, get, projected } from '../../web/src/domain/model'
import { buttons } from '../../web/src/domain/operations'
import { projectMembers } from '../../web/src/domain/projects'
import { byDeadline, deadlineGroup, deadlineLabel } from '../../web/src/domain/deadlines'
import { launches, records, taskActions } from './office'
import { eventStyle, workdayAgenda } from './universe'
import { countdown } from './compact'

export type DeskItem = {
  row:Row
  page:string
  office?:'projects' | 'documents' | 'archives' | 'finance'
  label:string
  description:string
  icon:string
}

// Only include work the current user can complete in the corresponding mobile detail view.
const followUps = [
  {page:'letters',office:'documents',actions:['登记签发'],icon:'send'},
  {page:'seals',office:'documents',actions:['登记签发'],icon:'stamp'},
  {page:'invoices',office:'finance',actions:['登记开票'],icon:'receipt-text'},
  {page:'expenses',office:'finance',actions:['登记付款'],icon:'wallet'},
  {page:'archives',office:'archives',actions:['确认收到纸质材料','确认档案与领导签字','财务完结归档'],icon:'archive'},
] as const

export function personalTasks(s:Store, person:Row, corrections:Row[]):DeskItem[] {
  const items:DeskItem[] = corrections.map(row=>({
    row,page:'initiated',label:'待补正',icon:'file-pen-line',description:row.data.process || '申请补正',
  }))
  const menus=access(s,person).menus
  if(menus.has('projects') || menus.has('projectTasks')){
    for(const row of projected(s,person,'projectTasks').sort(byDeadline)){
      const project=get(s,row.data.projectId)
      if(project?.status!=='进行中' || !projectMembers(project).includes(person.id) || !taskActions(s,person,row).length)continue
      items.push({row,page:'projectTasks',office:'projects',label:row.status,icon:'briefcase-business',description:project.title})
    }
  }
  for(const {page,office,actions,icon} of followUps){
    if(!menus.has(page))continue
    for(const row of records(s,person,page)){
      if(!/^(待|付款待)/.test(row.status))continue
      const available=buttons(s,person,row,page)
      if(actions.some(action=>available.includes(action))){
        items.push({row,page,office,label:row.status,icon,description:launches[page]})
      }
    }
  }
  return items
}

export function personalApprovals(pending:Row[], initiated:Row[]):DeskItem[] {
  const waiting=new Set(pending.map(row=>row.id))
  const mine=initiated.filter(row=>row.status==='审批中' && !waiting.has(row.id))
  return [
    ...[...pending].sort(byDeadline).map(row=>({row,page:'pending',label:'待我审批',icon:'clipboard-check',description:row.data.node})),
    ...mine.map(row=>({row,page:'initiated',label:'我发起的',icon:'send',description:row.data.node})),
  ]
}

// The calendar has already resolved recurring appointments to today's occurrences.
export function workbenchFeed(tasks:DeskItem[], reviews:DeskItem[], agenda:Row[], today:string, now:string) {
  const entries=[...tasks,...reviews].map(item=>{
    const due=item.row.data.due
    const group=deadlineGroup(due,today,now)
    const correction=item.label==='待补正'
    const detail=[item.description,due && deadlineLabel(due,today,now)].filter(Boolean).join(' · ')
    const urgent=group==='已逾期' || group==='今日截止' || correction
    const at=due ? due.slice(0,10)+' '+(due.slice(11,16)||'24:00') : ''
    return {item,detail:detail || item.row.status,tone:urgent?'rust':item.page==='initiated'?'teal':'blue',
      rank:group==='已逾期'||correction?1:due?2:3,at}
  })
  const {next,past,deadlines}=workdayAgenda(agenda,now)
  for(const row of agenda){
    const {time,endTime,type,place,note}=row.data
    const {icon,tone}=eventStyle(type)
    const elapsed=past.includes(row)
    const expired=deadlines.includes(row)
    const ongoing=row===next && time<now
    const label=expired?'已到期':elapsed?'已过时段':ongoing?'进行中':row===next?countdown(time,now):type
    const detail=[[time,endTime].filter(Boolean).join('–'),label!==type && type,place || note].filter(Boolean).join(' · ')
    entries.push({item:{row,page:'calendar',label,description:detail,icon},detail,tone:elapsed?'muted':tone,
      rank:elapsed?4:ongoing?0:expired?1:2,at:today+' '+(time||'24:00')})
  }
  return entries.sort((a,b)=>a.rank-b.rank || a.at.localeCompare(b.at))
}
