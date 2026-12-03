import { useEffect, useState } from 'react'
import { Alert, Button, Spin, Tag } from 'antd'
import type { ApprovalAction, ApprovalStep, ApprovalTrace, SubmissionPlan } from '../domain/approvalPlan'
import { request } from './live'
import './approvalTimeline.css'

function stepStatus(step:ApprovalStep, trace?:ApprovalTrace) {
  if (!trace) return step.people.length ? '预计办理' : '缺少审批人'
  if (trace.current===step.id && trace.state==='审批中') return '办理中'
  const activity=trace.activities.find(a=>a.node_id===step.id ||
    (!a.node_id && a.node_type==='userTask' && a.node_name===step.name && trace.plan.nodes.filter(n=>n.name===step.name).length===1))
  const actions=actionsFor(step,trace)
  const last=actions.at(-1)?.action
  if (last==='拒绝' || last==='退补' || last==='撤回') return last
  if (activity?.finished_at || actions.some(a=>a.action==='通过')) return '已办理'
  return trace.state==='审批中' ? (step.alternate?'条件分支':'待流转') : '未经过'
}

function actionsFor(step:ApprovalStep, trace:ApprovalTrace):ApprovalAction[] {
  const unique=trace.plan.nodes.filter(n=>n.name===step.name).length===1
  return trace.actions.filter(a=>{
    if (a.action==='提交') return false
    const id=a.nodeId || (a.task && trace.activities.find(activity=>activity.task_id===a.task)?.node_id)
    return id ? id===step.id : unique && a.node===step.name
  })
}

export function ApprovalTimeline({plan,trace}:{plan:SubmissionPlan;trace?:ApprovalTrace}) {
  const missing=plan.nodes.filter(n=>!n.people.length)
  return <div className="approval-timeline">
    {!trace && <div className="approval-plan-heading"><strong>{plan.name}</strong><span>V{plan.version}</span></div>}
    {!trace && missing.length>0 && <Alert type="error" showIcon title="当前申请无法发起"
      description={missing.map(n=>'「'+n.name+'」').join('、')+'没有可办理的审批人。请核对申请团队，或联系管理员调整岗位成员、回避设置及备选角色。'}/>}
    {!plan.nodes.length && <p>本次申请按条件直接结束，无需人工审批。</p>}
    <ol aria-label="审批节点与办理人">{plan.nodes.map((step,index)=>{
      const status=stepStatus(step,trace)
      const current=status==='办理中'
      const people=current && trace ? trace.pending : step.people.map(p=>p.name)
      const actions=trace ? actionsFor(step,trace) : []
      const actual=actions.length>0
      return <li key={step.id} className={current?'is-current':status==='缺少审批人'?'is-missing':''}>
        <span className="approval-marker">{index+1}</span><div className="approval-step-body">
          <div><strong>{step.name}</strong> <Tag color={current?'processing':status==='缺少审批人'?'error':status==='已办理'?'success':undefined}>{status}</Tag></div>
          <small>{step.mode==='all'?'全员会签':'任一人通过'}{step.alternate?' · 驳回分支':''}</small>
          {(current || !trace || (status!=='未经过' && !actual && (trace.state==='审批中' || !trace.forecast))) &&
            <p>{current?'待办人':trace && !trace.forecast?'发起时人选':'预计审批人'}　{people.join('、') || '暂无'}</p>}
          {actions.map((action,i)=><p key={i} className="approval-action"><b>{action.actor}</b> · {action.action}　<time>{action.at}</time>{action.note && <span>　{action.note}</span>}</p>)}
        </div>
      </li>
    })}</ol>
    {trace && <div className="approval-outcome">流程状态　<strong>{trace.state}</strong></div>}
  </div>
}

export function InstanceTimeline({instance,revision}:{instance:string;revision:string}) {
  const [trace,setTrace]=useState<ApprovalTrace>(),[error,setError]=useState(''),[retry,setRetry]=useState(0)
  useEffect(()=>{
    let active=true
    const abort=new AbortController()
    setTrace(undefined);setError('')
    request('approval/instances/'+encodeURIComponent(instance)+'/progress',{signal:abort.signal})
      .then(r=>r.json()).then(data=>{if(active)setTrace(data)})
      .catch(e=>{if(active)setError(e.message)})
    return ()=>{active=false;abort.abort()}
  },[instance,revision,retry])
  if(error)return <Alert type="warning" title={error} action={<Button size="small" onClick={()=>setRetry(retry+1)}>重试</Button>}/>
  return trace ? <ApprovalTimeline plan={trace.plan} trace={trace}/> : <Spin size="small" aria-label="加载审批节点"/>
}
