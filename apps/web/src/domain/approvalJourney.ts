import { list, processNames, type History, type Row, type Store } from './catalog'
import { candidates, canSee, get, legacyApprovalPlan } from './model'
import type { ApprovalAction, ApprovalStep, ApprovalTrace, SubmissionPlan } from './approvalPlan'

const submitted = new Set(['提交','提交审批','补正重提'])
const decisions = new Set(['通过','退补','拒绝','撤回','改派'])
const outcomes = new Set(['已通过','待补正','已拒绝','已撤回','已办理'])
const linkedKinds = new Set(['projects','projectDocs','projectNotes'])

// Look up an exact application, never another approval on the same case or project.
export function approvalRecord(s:Store, p:Row, row:Row):Row | undefined {
  if (row.status==='已删除' || (row.status==='草稿' && !row.data.instanceId && !row.data.engineError)) return
  if (linkedKinds.has(row.kind)) {
    const request = row.data.approvalId && get(s,row.data.approvalId)
    if (!request || request.kind!=='office' || !canSee(s,p,request)) return
    return approvalRecord(s,p,request)
  }
  const d=row.data
  if (row.kind==='tasks') {
    if (d.historical==='1') return row.history.length ? row : undefined
    return row.status!=='草稿' || d.instanceId || d.engineError ? row : undefined
  }
  if (!processNames[row.kind] && row.kind!=='applications') return
  if (d.instanceId || row.status==='流转中' || d.engineError) return row
  if (row.status==='草稿' || (row.kind==='office' && d.type==='工作日志') ||
    (row.kind==='closing' && d.type!=='解除委托')) return
  // Without an instance, only bind a visible, local approval. A resubmission may
  // have retained an engine task from a different round.
  const task=s.rows.find(t=>t.kind==='tasks' && t.data.source===row.id && t.status!=='已删除' &&
    !t.data.instanceId && t.data.engine!=='flowable' && canSee(s,p,t))
  if (task) return task
  if (d.approvalNode || d.intakeNode || row.history.some(h=>submitted.has(h.action))) return row
}

export function approvalInstance(row:Row) {
  return row.data.historical==='1' || row.status==='流转中' ? '' : row.data.instanceId || ''
}

export function approvalCaption(row:Row) {
  if (row.data.historical==='1') return '我办理的轮次'
  if (row.status==='流转中') return '流程流转中'
  if (row.data.engineError) return '流程处理异常'
  const node=row.data.approvalNode || row.data.intakeNode || row.data.node
  if (row.status==='审批中') return node ? '当前节点 · '+node : '审批中'
  const state=outcomes.has(node) ? node : row.status
  if (outcomes.has(state)) {
    const last=row.history.slice().reverse().find(h=>decisions.has(h.action))
    if (last) return [last.at?.slice(5,16),last.by,last.action].filter(Boolean).join(' · ')
  }
  return state==='已通过' ? '审批已通过' : state==='已拒绝' ? '审批已拒绝' : outcomes.has(state) ? state : '审批记录'
}

export type JourneyItem = {
  nodeId?:string; title:string; result:string; tone:'done'|'returned'|'current'|'future'|'neutral'
  detail?:string; at?:string; note?:string; round?:number; snapshot?:History['snapshot']
}
function eventTime(at:string) {
  return at?.replace(/^(\d{4}-\d\d-\d\d)(?:,? |T)(\d\d:\d\d):\d\d$/, '$1 $2')
}
function actionItem(a:ApprovalAction):JourneyItem {
  const launch=submitted.has(a.action)
  const returned=['退补','拒绝','撤回'].includes(a.action)
  return {
    title:launch ? '发起申请' : a.node || '审批办理',
    result:launch ? '提交' : a.action,
    tone:returned ? 'returned' : a.action==='改派' ? 'neutral' : 'done',
    detail:a.actor, at:eventTime(a.at), note:a.note,
  }
}
function historyItem(h:History):JourneyItem {
  const launch=submitted.has(h.action)
  const [node,...rest]=(h.note || '').split(' · ')
  const withNode=!launch && rest.length>0
  return actionItem({action:h.action, actor:h.by, at:h.at, node:withNode ? node : '',
    note:launch ? '' : withNode ? rest.join(' · ') : h.note})
}

function localTrace(s:Store, row:Row):ApprovalTrace | undefined {
  const d=row.data
  if (row.kind!=='tasks' || d.historical==='1' || d.engine==='flowable' || d.instanceId ||
    !(d.approvalPlan || d.stagePlan || d.plan)) return
  try {
    const plan:SubmissionPlan=d.approvalPlan ? JSON.parse(d.approvalPlan) : legacyApprovalPlan(s,row)
    const actions:ApprovalAction[]=JSON.parse(d.approvalActions || '[]')
    const pending=row.status==='审批中' ? candidates(s,row).filter(user=>!list(d.signedBy).includes(user.id)).map(user=>user.title) : []
    return {plan,forecast:!d.approvalPlan,pending,actions,state:row.status,current:d.step,activities:[]}
  } catch {
    // Earlier records can have only a partial snapshot. Keep their recorded decisions visible.
    return
  }
}

function mode(step?:ApprovalStep) {
  return !step ? '' : step.mode==='all' ? '全员会签' : '任一人通过'
}

// Engine actions are chronological. Plans describe possible steps, not proof that they ran.
export function approvalJourney(s:Store, row:Row, remote?:ApprovalTrace) {
  const d=row.data
  const historical=d.historical==='1'
  const queue=!historical && row.status==='流转中'
  const trace=historical || queue ? undefined : remote || localTrace(s,row)
  const steps=trace?.plan.nodes || []
  const current=steps.find(step=>step.id===trace?.current)
  const node=d.approvalNode || d.intakeNode || d.node || ''
  const state=historical ? '已办理' : queue ? '流转中' : trace?.state ||
    (outcomes.has(node) ? node : outcomes.has(row.status) || row.status==='审批中' ? row.status : '审批记录')
  const active=state==='审批中'
  const currentName=active ? current?.name || trace?.activities.find(a=>a.node_type==='userTask' && !a.finished_at &&
    (!trace.current || a.node_id===trace.current))?.node_name || node || '等待分配' : ''
  const pending=active ? trace?.pending ?? list(d.candidateIds).map(id=>get(s,id)?.title).filter((x):x is string=>!!x) : []
  const items:JourneyItem[]=[]
  const history=row.history.filter(h=>submitted.has(h.action) || decisions.has(h.action))
  const starts=history.flatMap((h,i)=>submitted.has(h.action) ? [i] : [])
  const lastStart=starts.at(-1) ?? 0
  const engine=(trace?.actions || []).filter(a=>submitted.has(a.action)||decisions.has(a.action)).map(action=>{
    const item=actionItem(action)
    // Only group signatures from this instance. Older rounds can reuse the same step IDs.
    if (!submitted.has(action.action)) {
      const matches=steps.filter(step=>step.name===action.node)
      item.nodeId=action.nodeId || (action.task && trace?.activities.find(a=>a.task_id===action.task)?.node_id)
        || (matches.length===1 ? matches[0].id : undefined)
    }
    return item
  })
  let round=0, cursor=0
  const append=(item:JourneyItem)=>{
    if (item.result==='提交') item.round=++round
    items.push(item)
  }
  // Match each occurrence once. Multiple signers may have the same action, and
  // a reassignment may only be recorded by the engine.
  for (const [i,h] of history.entries()) {
    const saved=historyItem(h)
    const match=i<lastStart ? -1 : engine.findIndex((a,j)=>j>=cursor && a.result===saved.result)
    if (match>=0) {
      while(cursor<match) append(engine[cursor++])
    }
    const item=match>=0 ? engine[cursor++] : saved
    if (h.snapshot) item.snapshot=h.snapshot
    append(item)
  }
  while(cursor<engine.length) append(engine[cursor++])
  if (round<2) for (const item of items) delete item.round
  if (queue) items.push({title:'流程引擎处理中',result:'流转中',tone:'current'})
  if (active) {
    items.push({title:currentName,result:'办理中',tone:'current',detail:mode(current),nodeId:current?.id})
    if (current && !current.alternate) {
      for (const next of steps.slice(steps.indexOf(current)+1)) {
        if (next.alternate || trace?.activities.some(a=>a.node_id===next.id && a.finished_at)) continue
        const people=next.people.map(p=>p.name).join('、')
        items.push({title:next.name,result:'预计办理',tone:'future',
          detail:[mode(next),people && '预计审核人　'+people].filter(Boolean).join(' · ')})
      }
    }
  }
  const title=trace?.plan.name || d.process || (row.kind==='office' && d.projectId ? '项目审批' : processNames[row.kind]) || '审批流程'
  const version=historical ? '' : trace?.plan.version || d.approvalVersion || d.intakeVersion || (row.kind==='tasks' && d.version) || ''
  return {title,version,state,currentName,pending,items,historical,issue:historical ? '' : d.engineError}
}


export function detailRecords(s:Store, p:Row, row:Row) {
  const flow=approvalRecord(s,p,row)
  const label=flow ? '流程记录' : row.status==='草稿' ? '' : row.kind==='flows' ? '配置记录' : '办理记录'
  return {flow,label}
}

// The workspace projection already scopes the source and task to this user.
// Never join a historical decision to a later submission or to a different case record.
function businessSource(s:Store,record:Row) {
  if (record.data.historical==='1') return
  if (record.kind!=='tasks') return record
  const source=get(s,record.data.source)
  if (!source || source.status==='已删除' || source.data.instanceId!==record.data.instanceId) return
  return source
}

export function flowSummary(s:Store,record?:Row) {
  if (!record || record.data.historical==='1' || record.status!=='审批中') return
  const d=record.data
  const local=localTrace(s,record)
  const node=d.approvalNode || d.intakeNode || d.node || '等待分配'
  const pending=local?.pending ?? list(d.candidateIds).map(id=>get(s,id)?.title).filter(Boolean)
  return {node,pending:pending.join('、') || '暂无可办理人员'}
}

export function handlingItem(h:History):JourneyItem {
  const note=h.note?.split(' · ').map(part=>part.trim()).filter(Boolean).join(' · ')
  return {title:h.action,result:'业务办理',tone:'neutral',detail:h.by,at:eventTime(h.at),note,snapshot:h.snapshot}
}

// Some tasks retain only the latest submission. Restore earlier rounds of
// this application while keeping the task's own submitted form snapshots.
export function recordJourney(s:Store,record:Row,remote?:ApprovalTrace) {
  const source=businessSource(s,record)
  if (source && source!==record) {
    const starts=source.history.flatMap((h,i)=>submitted.has(h.action)?[i]:[])
    const rounds=record.history.filter(h=>submitted.has(h.action)).length
    if (starts.length>rounds) {
      const history=rounds ? [...source.history.slice(0,starts[starts.length-rounds]),...record.history] : source.history
      return approvalJourney(s,{...record,history},remote)
    }
  }
  return approvalJourney(s,record,remote)
}

const decisionLabels:Record<string,string>={提交:'已提交',通过:'已通过',拒绝:'已拒绝',退补:'已退回',撤回:'已撤回',改派:'已改派'}
const stateLabels:Record<string,string>={已通过:'审批已通过',已拒绝:'审批已拒绝',已撤回:'申请已撤回',待补正:'已退回，待补正'}
export type JourneyStep=JourneyItem & {label:string; entries:JourneyItem[]}

export function journeyActor(step:JourneyStep,entry:JourneyItem) {
  if (!entry.detail) return ''
  const role=step.entries.length>1 || step.tone==='current' ? decisionLabels[entry.result] || entry.result :
    step.result==='提交' ? '发起人' :
    step.result==='撤回' || step.result==='改派' ? '操作人' : '审核人'
  return role+'　'+entry.detail
}

// A co-signing node remains active until the engine completes it.
export function journeyDisplay(view:ReturnType<typeof recordJourney>) {
  const steps:JourneyStep[]=[]
  const waiting=view.pending.filter(name=>name.trim())
  const reviewerLabel=waiting.length>1 && view.items.some(i=>i.tone==='current' && i.detail==='任一人通过')
    ? '可审核人' : '待审核人'
  for (const item of view.items) {
    const label=item.tone==='future' ? '未开始'
      : item.tone==='current' ? (view.currentName ? '审核中' : '流转中')
      : decisionLabels[item.result] || item.result
    const previous=steps.at(-1)
    if (previous && item.nodeId && previous.nodeId===item.nodeId &&
        (previous.result==='通过' || previous.result==='改派')) {
      const entries=previous.entries
      if (item.tone!=='current') entries.push(item)
      steps[steps.length-1]={...item,label,entries}
    } else {
      steps.push({...item,label,entries:item.tone==='current'||item.tone==='future' ? [] : [item]})
    }
  }
  const state=view.historical ? '我办理的轮次' : stateLabels[view.state] || view.state
  const pending=waiting.join('、') || '暂无待审核人'
  return {steps,state,reviewerLabel,pending}
}
