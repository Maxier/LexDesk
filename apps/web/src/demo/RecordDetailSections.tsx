import { CheckCircleFilled, RightOutlined } from '@ant-design/icons'
import { Typography } from 'antd'
import type { ReactNode } from 'react'
import { list, specs, type Row } from './catalog'
import { useDemo } from './context'
import { Attachment } from './fields'
import { candidates, get, label, legacyApprovalPlan } from './model'
import { display, fieldName } from './presentation'
import { ApprovalTimeline, InstanceTimeline } from './ApprovalTimeline'
import type { ApprovalAction, ApprovalTrace, SubmissionPlan } from '../domain/approvalPlan'

export function DetailSection({ title, children }: { title:string; children:ReactNode }) {
  return <section className="drawer-section"><h3>{title}</h3>{children}</section>
}

export function RecordFields({ row, keys, phoneLink = false }: { row:Row; keys:string[]; phoneLink?:boolean }) {
  const { s } = useDemo()
  const fields = specs[row.kind]?.fields || []
  return <dl className="drawer-fields">{keys.map(key => {
    const text = display(s,row,key)
    const type = fields.find(f => f.key === key)?.type
    const wide = type === 'textarea' || type === 'upload' || text.length > 45
    return <div key={key} className={wide ? 'field-wide' : undefined}>
      <dt>{fieldName(row.kind,key)}</dt>
      <dd>{type === 'upload' ? <div className="drawer-files">{list(row.data[key]).map(id =>
        <Attachment key={id} id={id} title={row.title}/>)}</div> :
        phoneLink && key === 'phone' ? <a href={'tel:' + row.data.phone}>{text}</a> : text}</dd>
    </div>
  })}</dl>
}

export function ApprovalProgress({ row, task }: { row:Row; task?:Row }) {
  const { s, live } = useDemo()
  const progress = row.data.instanceId ? row : task
  if (!progress) return null
  const d = progress.data
  const version = d.approvalVersion || d.intakeVersion || d.version
  const path: {name:string; finished:boolean}[] = JSON.parse(d.enginePath || '[]')
  const legacy = progress.kind === 'tasks' && d.engine !== 'flowable'
  const pending = legacy
    ? (progress.status === '审批中' ? candidates(s,progress).filter(p => !list(d.signedBy).includes(p.id)).map(p => p.title) : [])
    : list(d.candidateIds).map(id => label(s,id))
  const node = legacy && progress.status !== '审批中' ? progress.status : d.approvalNode || d.intakeNode || d.node || progress.status
  return <section className="drawer-section approval-progress">
    <header><h3>审批进度</h3><div className="progress-meta">
      {version && <span>流程版本 V{version}</span>}
      {d.instanceId && <Typography.Text type="secondary" copyable={{text:d.instanceId}}>实例 {d.instanceId}</Typography.Text>}
    </div></header>
    <dl className="drawer-fields">
      <div><dt>当前节点</dt><dd><strong>{node}</strong></dd></div>
      <div><dt>待办人</dt><dd>{pending.join('、') || '无'}</dd></div>
      {legacy && d.currentRole && <div><dt>当前经办岗</dt><dd>{label(s,d.currentRole)}</dd></div>}
    </dl>
    {live && d.instanceId && <InstanceTimeline instance={d.instanceId} revision={JSON.stringify([node,progress.history.length,d.candidateIds])}/>}
    {legacy && (d.approvalPlan || d.stagePlan || d.plan) && (() => {
      const plan:SubmissionPlan=d.approvalPlan ? JSON.parse(d.approvalPlan) : legacyApprovalPlan(s,progress)
      let actions:ApprovalAction[]=JSON.parse(d.approvalActions || '[]')
      if (!d.approvalPlan) {
        const history=get(s,d.source)?.history || []
        const lastSubmission=history.map(h=>h.action).lastIndexOf('提交审批')
        const recorded=history.slice(lastSubmission+1).flatMap(h=>{
          if (!['通过','退补','拒绝'].includes(h.action)) return []
          const matches=plan.nodes.filter(n=>h.note===n.name || h.note.startsWith(n.name+' '))
          if (matches.length!==1) return []
          const n=matches[0]
          return [{nodeId:n.id,node:n.name,actor:h.by,action:h.action,at:h.at,note:h.note.slice(n.name.length).trim()}]
        })
        actions=[...recorded,...actions.filter(a=>!['通过','退补','拒绝'].includes(a.action))]
      }
      const trace:ApprovalTrace={state:progress.status,current:d.step,plan,forecast:!d.approvalPlan,
        activities:[],pending,actions}
      return <ApprovalTimeline plan={plan} trace={trace}/>
    })()}
    {path.length > 0 && <ol className="approval-path" aria-label="实际流转路径">
      {path.map((step,i) => <li key={i} aria-current={step.finished ? undefined : 'step'}>
        {i > 0 && <RightOutlined className="path-arrow"/>}
        {step.finished ? <CheckCircleFilled/> : <span className="path-current"/>}
        <span>{step.name}</span>
      </li>)}
    </ol>}
  </section>
}
