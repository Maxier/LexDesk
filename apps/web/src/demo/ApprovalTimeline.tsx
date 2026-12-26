import { Alert, Tag } from 'antd'
import type { SubmissionPlan } from '../domain/approvalPlan'
import './approvalTimeline.css'

// Pre-submission preview only. Actual instances use the chronological Journey.
export function ApprovalTimeline({plan}:{plan:SubmissionPlan}) {
  const missing=plan.nodes.filter(n=>!n.people.length)
  return <div className="approval-timeline">
    <div className="approval-plan-heading"><strong>{plan.name}</strong><span>V{plan.version}</span></div>
    {missing.length>0 && <Alert type="error" showIcon title="当前申请无法发起"
      description={missing.map(n=>'「'+n.name+'」').join('、')+'没有可办理的审批人。请核对申请团队，或联系管理员调整岗位成员、回避设置及备选角色。'}/>}
    {!plan.nodes.length && <p>本次申请按条件直接结束，无需人工审批。</p>}
    <ol aria-label="审批节点与办理人">{plan.nodes.map((step,index)=>
      <li key={step.id} className={step.people.length?'':'is-missing'}>
        <span className="approval-marker">{index+1}</span><div className="approval-step-body">
          <div><strong>{step.name}</strong> <Tag color={step.people.length?undefined:'error'}>{step.people.length?'预计办理':'缺少审批人'}</Tag></div>
          <small>{step.mode==='all'?'全员会签':'任一人通过'}{step.alternate?' · 驳回分支':''}</small>
          <p>预计审批人　{step.people.map(p=>p.name).join('、') || '暂无'}</p>
        </div>
      </li>)}</ol>
  </div>
}
