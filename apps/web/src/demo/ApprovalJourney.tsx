import { useEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react'
import { Alert, Button, Skeleton, Typography } from 'antd'
import { ReloadOutlined } from '@ant-design/icons'
import { approvalInstance, recordJourney, journeyActor, journeyDisplay, type JourneyItem } from '../domain/approvalJourney'
import type { ApprovalTrace } from '../domain/approvalPlan'
import { progressFor } from '../domain/approvalProgress'
import type { Row } from './catalog'
import { useDemo } from './context'
import { request } from './live'
import './approvalTimeline.css'

const inactive = () => () => {}
const noTrace = () => undefined
async function loadTrace(instance:string):Promise<ApprovalTrace> {
  return (await request('approval/instances/'+encodeURIComponent(instance)+'/progress')).json()
}

// Start when an authorized detail opens, without waiting for a tab click.
export function useProgress(record?:Row) {
  const {s,p,live}=useDemo()
  const instance=live && record ? approvalInstance(record) : ''
  const progress=useMemo(()=>instance ? progressFor(s,p.id,instance,loadTrace) : undefined,[s,p.id,instance])
  useEffect(()=>{void progress?.read()},[progress])
  return progress
}

export function Journey({record,progress,renderSnapshot}:{
  record:Row;progress:ReturnType<typeof useProgress>;renderSnapshot:(values:Row['data'])=>ReactNode
}) {
  const current=useRef<HTMLLIElement>(null)
  const { s, live }=useDemo()
  const instance=live ? approvalInstance(record) : ''
  const ready=useSyncExternalStore(progress?.observe ?? inactive,progress?.snapshot ?? noTrace)
  const reload=()=>{ void progress?.read(true) }
  function locateCurrent() {
    const el=current.current
    const body=el?.closest<HTMLElement>('.lex-drawer-body')
    if (!el || !body) return
    const offset=el.getBoundingClientRect().top-body.getBoundingClientRect().top
    body.scrollTop+=offset-Math.max(60,body.clientHeight/3)
    el.focus({preventScroll:true})
  }
  if (ready?.error) return <Alert type="warning" showIcon title={ready.error} action={<Button onClick={reload}>重试</Button>}/>
  if (instance && !ready?.trace) return <div role="status" aria-label="正在读取流程记录"><Skeleton active paragraph={{rows:3}}/></div>
  const view=recordJourney(s,record,ready?.trace)
  const {steps,state,reviewerLabel,pending}=journeyDisplay(view)
  const longPath=steps.findIndex(step=>step.tone==='current')>2
  function snapshot(entry:JourneyItem) {
    return entry.snapshot && <details className="journey-snapshot">
      <summary>查看记录快照</summary>{renderSnapshot(entry.snapshot)}
    </details>
  }
  return <div className="approval-journey drawer-section">
    <div className="journey-heading">
      <span>{view.title}{view.version && ' · V'+view.version}</span>
      {!view.currentName && <strong className={view.state==='已通过'?'journey-success':''}>{state}</strong>}
      {instance && <Button type="text" size="small" icon={<ReloadOutlined/>} onClick={reload}>刷新</Button>}
    </div>
    {view.historical && <p>仅显示您参与的审批轮次。</p>}
    {view.issue && <Alert type="warning" showIcon title={view.issue}/>}
    {view.currentName && <div className="journey-focus" aria-live="polite">
      <div><span>当前节点</span><strong>{view.currentName}</strong></div>
      <div><span>{reviewerLabel}</span><strong>{pending}</strong></div>
      {longPath && <Button type="link" onClick={locateCurrent}>定位当前节点</Button>}
    </div>}
    <ol className="journey-steps" aria-label="流程记录">{steps.map((step,i)=>{
      const active=step.tone==='current'
      const grouped=step.entries.length>1 || active
      return <li key={i} ref={active?current:undefined} tabIndex={active?-1:undefined}
        className={'journey-'+step.tone} aria-current={active?'step':undefined}>
        <span className="journey-status">{step.label}</span>
        <div className="journey-content">
          <div className="journey-event">
            {step.round && <small>第 {step.round} 轮</small>}
            <strong>{step.title}</strong>
            {active && step.detail && <span>{step.detail}</span>}
            {!grouped && step.at && <time>{step.at}</time>}
          </div>
          {active && view.currentName && <div className="journey-assignees">{reviewerLabel}　{pending}</div>}
          {step.tone==='future' && <div className="journey-detail">预计节点{step.detail && ' · '+step.detail}</div>}
          {step.entries.map((entry,index)=><div className="journey-entry" key={index}>
            <div className="journey-detail">
              {entry.detail && <span>{journeyActor(step,entry)}</span>}
              {grouped && entry.at && <time>{entry.at}</time>}
            </div>
            {entry.note && <p>{entry.note}</p>}
            {snapshot(entry)}
          </div>)}
        </div>
      </li>
    })}</ol>
    {!steps.length && <p>暂无可查看的审批记录</p>}
    {instance && <Typography.Text className="journey-id" type="secondary" copyable={{text:instance}}>流程实例　{instance}</Typography.Text>}
  </div>
}
