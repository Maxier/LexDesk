import { list, processNames, specs, type History, type Row, type Store } from './catalog'
import { access, allocations, canSee, get, has, indexedQueryStore } from './model'
import { localStamp, money, stamp } from './format'

export const relations = ['我申请的','我参与的','我审批过的'] as const
export type Relation = typeof relations[number]
export const categories = ['受案','审批','日程','函件与用印','财务','结案与归档','其他'] as const
export type Category = typeof categories[number]
export type TimelineNode = {
  key:string; rowId:string; order?:string; category:Category; title:string; date:string; time:string
  subtitle:string; amount?:string; file?:string; note?:string; icon:string
}
export type CaseLine = {
  id:string; title:string; number:string; lawyer:string; status:string; limited:boolean
  relations:Relation[]; events:TimelineNode[]; operations?:TimelineNode[]; next?:TimelineNode
}
const decisions = new Set(['通过','退补','拒绝'])
const submissions = new Set(['提交','补正重提','提交审批'])
const transitions=new Set([...decisions,...submissions,'撤回','改派'])
const edits=new Set(['新建','保存','修改','保存草稿','暂存','编辑','自动保存'])
const closingActions=new Set(['正常结案','解除委托','其他特殊原因'])
const depositActions=new Set(['登记收押','登记减免','收取归档保证金'])
function transitionKey(source:string,h:History){
  return [source,submissions.has(h.action)?'提交':h.action,h.actor||h.by,localStamp(h.at).slice(0,19)].join('|')
}
// A workflow task can be reused on resubmission. Never join an older round to today's source.
export function timelineRecord(row:Row,key:string):Row{
  if(row.kind!=='tasks'||!key.startsWith(row.id+':history'))return row
  const index=Number(key.slice((row.id+':history').length))
  if(!row.history[index])return row
  const next=row.history.findIndex((h,i)=>i>index&&submissions.has(h.action))
  if(next<0&&row.data.historical!=='1')return row
  let start=index
  while(start>0&&!submissions.has(row.history[start].action))start--
  const history=row.history.slice(start,next<0?undefined:next)
  const process=row.data.process
  return {...row,history,caseId:'',team:'',date:history[0].at.slice(0,10),
    title:history[0].snapshot?.title||process||'审批记录',status:'已办理',data:{process,historical:'1'}}
}
export function historicalForm(row:Row):Row|undefined{
  if(row.kind!=='tasks'||row.data.historical!=='1')return
  const data=row.history.find(h=>submissions.has(h.action))?.snapshot
  const kind=Object.keys(processNames).find(k=>processNames[k]===row.data.process)
  if(data&&kind)return {...row,kind,data}
}
const types:Record<string,Category>={
  intake:'受案',calendar:'日程',letters:'函件与用印',opinions:'函件与用印',seals:'函件与用印',
  shares:'财务',receipts:'财务',cashDeposits:'财务',deposits:'财务',contracts:'财务',invoices:'财务',expenses:'财务',
  closing:'结案与归档',files:'结案与归档',archives:'结案与归档',loans:'结案与归档',office:'其他',applications:'其他',services:'其他',
}
const icons:Record<Category,string>={
  '受案':'file-plus-2','审批':'check','日程':'calendar-clock','函件与用印':'file-check-2',
  '财务':'wallet','结案与归档':'archive','其他':'file-text',
}
export function timelineAvailable(menus:Set<string>){
  return ['cases','intake','initiated','handled','pending','archived'].some(k=>menus.has(k))
}
export function timelineDate(date:string,year:string){
  const [y,m,d]=date.split('-')
  return (year===y?'':y+'年')+Number(m)+'月'+Number(d)+'日'
}
export function weekday(date:string){
  return '周'+'日一二三四五六'[new Date(date+'T12:00:00').getDay()]
}
export function filterCases(lines:CaseLine[],role:Relation,query:string,status:string){
  const keyword=query.trim().toLowerCase()
  return lines.filter(c=>c.relations.includes(role)&&(!status||c.status===status)&&
    [c.title,c.number,c.lawyer].join(' ').toLowerCase().includes(keyword))
}
// Keep technical edits searchable without replacing the latest milestone on case cards.
export function timelineTypes(line?:CaseLine):string[]{
  const types:string[]=categories.filter(k=>line?.events.some(e=>e.category===k))
  if(line?.operations?.length)types.push('表单操作')
  return types
}
export function timelineNodes(line:CaseLine|undefined,type:string){
  if(type==='表单操作')return line?.operations||[]
  const events=line?.events||[]
  return type?events.filter(e=>e.category===type):events
}
export function timelineAmount(row:Row){
  const amount=row.kind==='shares'?row.data.net:row.data.amount
  return amount && Number.isFinite(Number(amount)) ? '¥'+money(amount) : undefined
}
export function receiptBreakdown(row:Row){
  if(row.kind!=='receipts')return []
  try {
    return allocations(row).flatMap((a,index)=>[
      {title:'律师费核销',value:a.fee,date:a.date,index},
      {title:'收取公函押金',value:a.deposit,date:a.date,index}
    ]).filter(part=>Number(part.value)>0 && Number.isFinite(Number(part.value)))
  } catch { return [] }
}
const point=(e:TimelineNode)=>e.order || e.date+' '+e.time
const milestones:Record<string,string>={
  '确认收到纸质材料':'行政已接收纸质材料',
  '确认档案与领导签字':'档案与领导签字已核验',
  '归还':'借阅已归还',
  '确认创收分配':'创收已分配',
}
const handled = new Set(['登记签发','登记开票','登记付款','付款失败','登记发票冲销','登记付款冲销','作废','归档验收','财务完结归档','登记归还','确认归还','登记借出','签发',
  '补传发票二维码','关联正式案件','补充材料','确认客户关联',...closingActions,...Object.keys(milestones)])
function visiblePage(row:Row,menus:Set<string>){
  if(row.kind==='tasks')return ['pending','initiated','handled'].some(k=>menus.has(k))
  if(row.kind==='cashDeposits')return menus.has('deposits')
  if(row.kind==='intake'&&row.data.caseNo&&menus.has('cases'))return true
  if(row.kind==='archives'&&row.status==='已归档'&&menus.has('archived'))return true
  if(['letters','seals'].includes(row.kind)&&['已签发','待签发','已作废'].includes(row.status)&&menus.has('issued'))return true
  return menus.has(row.kind)
}
function attachment(r:Row){
  const fields=specs[r.kind]?.fields.filter(f=>f.type==='upload').map(f=>f.key)||[]
  const key=['stampedFile',...fields,'materials','formMaterials'].flatMap(k=>list(r.data[k])).find(v=>v.includes('~'))
  return key?.split('~')[0]
}
function scheduleDay(r:Row,now:string){
  const start=r.data.day
  if(!start||r.data.repeat!=='每周'||start+' '+r.data.time>=now)return start
  const delta=Date.parse(now.slice(0,10))-Date.parse(start)
  const weeks=Math.ceil(delta/604800000)
  const date=new Date(Date.parse(start)+weeks*604800000)
  if(!Number.isFinite(date.getTime()))return start
  if(date.toISOString().slice(0,10)+' '+r.data.time<now)date.setUTCDate(date.getUTCDate()+7)
  return date.toISOString().slice(0,10)
}

// Derive the personal view from the existing scoped workspace, never from global case totals.
// Approval-only access permits opening that task, not reading its underlying case or related records.
export function caseTimelines(source:Store,user:Row,at=stamp()):CaseLine[]{
  const s=indexedQueryStore(source), menus=access(s,user).menus, now=localStamp(at).slice(0,16)
  if(!timelineAvailable(menus)||user.status!=='启用')return []
  const buckets=new Map<string,Row[]>()
  const name=(id:string)=>get(s,id)?.title||''
  for(const r of s.rows){
    if(r.kind!=='tasks'&&!types[r.kind])continue
    if(!visiblePage(r,menus)||!canSee(s,user,r))continue
    const src=r.kind==='tasks'?get(s,r.data.source):undefined
    const id=r.kind==='intake'?r.id:r.caseId||(src?.kind==='intake'?src.id:src?.caseId)||
      (r.kind==='tasks'&&r.data.process==='受案'&&(r.data.source||'historical:'+r.id))
    if(!id)continue
    const rows=buckets.get(id)||[]
    rows.push(r)
    buckets.set(id,rows)
  }
  const result:CaseLine[]=[]
  for(const [id,rows] of buckets){
    const c=rows.find(r=>r.kind==='intake')
    const ownDecision=(r:Row)=>r.kind==='tasks'&&r.history.some(h=>h.actor===user.id&&decisions.has(h.action))
    const reviewed=rows.find(ownDecision)
    const submitted=rows.find(r=>r.kind==='tasks'&&r.data.source===id&&r.owner===user.id)
    if(!c&&!reviewed&&!submitted)continue
    const roles:Relation[]=[]
    if(c?.owner===user.id||submitted)roles.push('我申请的')
    if(c&&(c.data.lawyer===user.id||has(c.data.assistants,user.id)||
       rows.some(r=>r.kind!=='tasks'&&r!==c&&(r.owner===user.id||r.data.person===user.id||
         r.history.some(h=>h.actor===user.id&&!decisions.has(h.action))))))roles.push('我参与的')
    if(reviewed)roles.push('我审批过的')
    if(!roles.length)continue
    const limited=!c
    const task=reviewed||submitted
    const line:CaseLine={id,limited,relations:roles,events:[],title:c?.title||task!.title,
      status:c?.status||'仅审批记录',number:c?.data.caseNo||c?.data.intakeNo||'',
      lawyer:c?name(c.data.lawyer):''}
    const events=line.events
    const sequence=new Map<TimelineNode,number>()
    const taskActions=new Map<string,number>(), submittedSources=new Set<string>()
    const closing=rows.find(r=>r.kind==='closing'&&r.status==='已办结')
    const depositCopies=new Map<string,number>()
    for(const entry of rows.filter(r=>r.kind==='cashDeposits')){
      const h=entry.history.find(e=>depositActions.has(e.action))
      const action=h?.action || (entry.status==='已减免'?'登记减免':entry.data.depositType==='归档保证金'?'收取归档保证金':'登记收押')
      const key=action+'|'+(h?.at||entry.date).slice(0,10)
      depositCopies.set(key,(depositCopies.get(key)||0)+1)
    }
    const hasArchive=rows.some(r=>r.kind==='archives'&&r.status==='已归档')
    // Match the workflow copy of a transition with the source's audit entry.
    for(const t of rows.filter(r=>r.kind==='tasks')){
      if(limited&&!ownDecision(t)&&t!==submitted)continue
      for(const h of t.history)if(transitions.has(h.action)){
        if(submissions.has(h.action))submittedSources.add(t.data.source)
        const key=transitionKey(t.data.source,h)
        taskActions.set(key,(taskActions.get(key)||0)+1)
      }
    }
    for(const r of rows){
      const {data:d,kind:k,history}=r
      const isTask=k==='tasks'
      if(limited&&(!isTask||(!ownDecision(r)&&r!==submitted)))continue
      const group=isTask?'审批':types[k]
      const process=isTask?d.process||'申请':processNames[k]||specs[k]?.noun||'事项'
      const file=isTask?undefined:attachment(r)
      const add=(key:string,title:string,when:string,options:Partial<TimelineNode>={},h?:History)=>{
        const order=localStamp(when||r.date).slice(0,19)
        const date=order.slice(0,10)
        if(!/^\d{4}-\d{2}-\d{2}$/.test(date))return
        const node:TimelineNode={key:r.id+':'+key,rowId:r.id,title,category:group,date,
          time:order.slice(11,16),order,icon:icons[group],subtitle:h?.by||name(r.owner),note:h?.note,file,...options}
        if(k==='calendar'&&r.status==='已安排'&&point(node)>=now){
          if(!line.next||point(node)<point(line.next))line.next=node
        }else {
          // 同一秒内，归还、签发等后续办理晚于审批，审批晚于提交。
          const phase=key==='issue'||(h&&handled.has(h.action))?3:key.startsWith('allocation')?1:
            h&&decisions.has(h.action)?2:h&&submissions.has(h.action)?1:0
          const offset=key.startsWith('history')?Number(key.slice(7))/(history.length+1):key.startsWith('edit')?Number(key.slice(4)):0
          sequence.set(node,phase+offset)
          if(key.startsWith('edit')) (line.operations??=[]).push(node)
          else events.push(node)
        }
      }
      const creation=history.find(h=>['新建','登记','保存','历史补录'].includes(h.action))
      const recordDate=(v:string)=>!v||creation?.at.startsWith(v)?creation?.at||v||r.date:v
      if(k==='calendar'){
        const date=scheduleDay(r,now)||r.date
        add('plan',(r.status==='已取消'?'已取消 · ':'')+(d.type||'日程')+' · '+r.title,date+' '+(d.time||''),{
          subtitle:[d.place,name(d.person)].filter(Boolean).join(' · '),icon:d.type==='开庭'?'landmark':'calendar-clock'})
        continue
      }
      if(k==='cashDeposits'){
        const h=history.find(x=>depositActions.has(x.action))
        add('cash',(r.status==='已减免'?'已减免':'已收')+(d.depositType||'公函押金'),h?.at||recordDate(r.date),{amount:timelineAmount(r)},h)
        continue
      }
      if(k==='deposits' && r.status==='已退款' && (d.archiveId || (d.paidDay && !history.some(h=>h.action==='登记付款'||submissions.has(h.action))))){
        add('refund','已退还'+(d.depositType||'公函押金'),recordDate(d.paidDay),{amount:timelineAmount(r)})
        continue
      }
      if(k==='closing'&&d.financeCheckedAt&&d.financeCheckedBy){
        add('fee-review','律师费收退已核对',d.financeCheckedAt,{category:'财务',icon:'wallet',subtitle:name(d.financeCheckedBy),
          amount:Number(d.refundPaid)>0?'已退 ¥'+money(d.refundPaid):undefined})
      }
      if(k==='receipts'){
        add('receipt',r.status==='已冲销'?'到账已冲销':'款项到账',recordDate(d.day),{amount:timelineAmount(r),subtitle:d.payer||name(r.owner),icon:'receipt-text'})
        history.forEach((h,i)=>{
          if(h.action==='提出认领')add('history'+i,h.action,h.at,{},h)
        })
        const splits=history.filter(h=>h.action==='核销分摊')
        const parts=receiptBreakdown(r)
        parts.forEach((part,i)=>{
          const h=splits[part.index]
          add('allocation'+i,part.title,h?.at||part.date||r.date,{amount:'¥'+money(part.value)},h)
        })
        continue
      }
      const start=events.length
      // The case carries the effective closing time even when the form only has approval actions.
      if(r===closing){
        const h=c?.history.find(e=>e.action===d.type&&closingActions.has(e.action))
        if(h)add('closing',h.action,h.at,{},h)
      }
      const application=!isTask && (processNames[k]||k==='applications') &&
        (d.instanceId||submittedSources.has(r.id)||history.some(h=>submissions.has(h.action)))
      history.forEach((h,i)=>{
        const action=h.action,submit=submissions.has(action),decision=decisions.has(action)
        if(k==='intake' && hasArchive && (action==='归档验收'||action==='财务完结归档'))return
        if(k==='intake'&&closingActions.has(action)){
          if(closing?.data.type!==action)add('history'+i,action,h.at,{category:'结案与归档',icon:'archive',note:'',file:undefined},h)
          return
        }
        if(k==='intake'&&depositActions.has(action)){
          // Prefer the permitted ledger entry. Some older cases only have the case action.
          if(!menus.has('deposits')||!canSee(s,user,r,undefined,'deposits'))return
          const key=action+'|'+h.at.slice(0,10), copies=depositCopies.get(key)||0
          if(copies){depositCopies.set(key,copies-1);return}
          add('history'+i,action,h.at,{category:'财务',icon:'wallet',note:'',file:undefined},h)
          return
        }
        if(application&&edits.has(action)){
          add('edit'+i,action+process+'申请',h.at,{file:undefined,icon:'file-text'},h)
          return
        }
        if(transitions.has(action)){
          if(!isTask){
            const key=transitionKey(r.id,h), copies=taskActions.get(key)||0
            if(copies){taskActions.set(key,copies-1);return}
          }
          const stage=action==='通过' && h.note?.split(' · ')[0]
          const title=stage==='财务核验首函押金'?'首函押金核验通过':stage==='解除合同终审'?'解除合同终审通过':
            stage==='核对收款与退款'?'解除合同财务审核通过':submit?(action==='补正重提'?'补正重提':'提交')+process+'申请':process+'审批'+action
          const category=submit&&process==='受案'?'受案':'审批'
          add('history'+i,title,h.at,{category,icon:submit?'file-plus-2':'check',subtitle:
            (decision?'审批人　':'经办人　')+(h.by||name(h.actor||'')),note:submit?'':h.note},h)
        }else if(!isTask&&handled.has(action)){
          const payout=k==='shares' && (action==='确认创收分配'||action==='登记付款') ?
            (d.shareRole||'创收')+(action==='确认创收分配'?'分配确认':'分配已付款') : ''
          add('history'+i,payout || (action.includes('签发')?(d.type||process)+'已签发':action==='作废'?process+'已作废':milestones[action]||action),h.at,
            {amount:group==='财务'&&action!=='付款失败'?timelineAmount(r):undefined},h)
        }
      })
      if(isTask)continue
      if(k==='intake'){
        if(!submittedSources.has(r.id)&&!history.some(h=>submissions.has(h.action))){
          add('intake',r.status==='草稿'?'受案草稿':'受案登记',recordDate(r.date))
        }
        if(d.caseNo&&d.approved&&d.approved.slice(0,10)<=now.slice(0,10)&&!history.some(h=>h.action==='通过')&&
          !rows.some(t=>t.kind==='tasks'&&t.data.source===r.id&&t.history.some(h=>h.action==='通过')))
          add('approved','受案审批通过',d.approved,{category:'审批',icon:'check',subtitle:''})
        continue
      }
      if(['letters','seals','opinions'].includes(k)&&r.status==='已签发'&&!history.some(h=>h.action.includes('签发'))){
        const approved=history.slice().reverse().find(h=>h.action==='通过')
        const issued=d.issuedDay||d.letterDate
        const issuedAt=approved&&(!issued||approved.at.startsWith(issued))?approved.at:issued
        add('issue',(d.type||process)+'已签发',issuedAt||r.date,{},approved)
      }else if(k==='archives'&&r.status==='已归档'&&!history.some(h=>h.action.includes('归档'))){
        add('archive','已完成归档',recordDate(d.archivedDay))
      }else if(start===events.length&&!submittedSources.has(r.id)){
        const title=k==='closing'?d.type||'结案登记':k==='files'?'归卷 · '+r.title:
          (specs[k]?.noun||process)+' · '+(k==='contracts'?r.title:r.status)
        add('record',title,recordDate(d.day||r.date),{amount:group==='财务'?timelineAmount(r):undefined})
      }
    }
    const newest=(a:TimelineNode,b:TimelineNode)=>point(b).localeCompare(point(a))||sequence.get(b)!-sequence.get(a)!
    events.sort(newest)
    line.operations?.sort(newest)
    if(events.length||line.next)result.push(line)
  }
  return result.sort((a,b)=>(b.events.length?point(b.events[0]):'').localeCompare(a.events.length?point(a.events[0]):'')||a.id.localeCompare(b.id))
}
