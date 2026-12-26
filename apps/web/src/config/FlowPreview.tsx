import { useState } from 'react'
import { Alert, Button, Form, Input, InputNumber, Modal, Select, Tag } from 'antd'
import { configApi, problem } from './api'
import { approvalLabel, branchLabel, type Branch, type Graph, type Kind } from './graph'

type Step = {
  id: string
  label: string
  kind: Kind
  branch: Branch | null
  candidates: number | null
  approvalMode: keyof typeof approvalLabel | null
}

type Result = { steps: Step[]; blocked: boolean }

export default function FlowPreview({ graph, onClose, onShow }: { graph: Graph; onClose: () => void; onShow: (steps: Step[]) => void }) {
  const [amount, setAmount] = useState<number | null>(0)
  const [letterStage,setStage]=useState('首函'), [letterDeposit,setDeposit]=useState('待核押')
  const [caseType, setCaseType] = useState('')
  const [rejectedNodes, setRejectedNodes] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<Result>()
  const conditions = graph.nodes.filter(n => n.kind === 'condition')
  const approvals = graph.nodes.filter(n => n.kind === 'approval' && n.routeRejection)

  async function run() {
    setBusy(true)
    setError('')
    setResult(undefined)
    try {
      setResult(await configApi<Result>('flows/preview', 'POST', { graph, amount: amount ?? 0, caseType, letterStage, letterDeposit, rejectedNodes }))
    } catch (error) {
      setError(problem(error))
    } finally {
      setBusy(false)
    }
  }

  return <Modal title="模拟审批路径" open onCancel={onClose} closable={!busy} mask={{ closable: !busy }} keyboard={!busy} footer={[
    <Button key="close" onClick={onClose} disabled={busy}>关闭</Button>,
    <Button key="run" type="primary" loading={busy} onClick={run}>运行模拟</Button>,
  ]}>
    <p className="config-muted">以当前账号模拟发起申请，预览经过的节点和候选人数。模拟仅供核对配置，正式待办在提交业务单据后生成。</p>
    <Form layout="vertical" disabled={busy}>
      {conditions.some(n => n.field === 'amount') && <Form.Item label="申请金额（元）" htmlFor="preview-amount">
        <InputNumber id="preview-amount" min={0} value={amount} onChange={value => { setAmount(value); setResult(undefined) }} />
      </Form.Item>}
      {conditions.some(n=>n.field==='letterStage') && <Form.Item label="开函阶段"><Select value={letterStage} options={['首函','续函','特殊开函'].map(value=>({value}))} onChange={v=>{setStage(v);setResult(undefined)}}/></Form.Item>}
      {conditions.some(n=>n.field==='letterDeposit') && <Form.Item label="首函押金"><Select value={letterDeposit} options={['待核押','已交','免交'].map(value=>({value}))} onChange={v=>{setDeposit(v);setResult(undefined)}}/></Form.Item>}
      {conditions.some(n => n.field === 'caseType') && <Form.Item label="单据类型名称" htmlFor="preview-case-type">
        <Input id="preview-case-type" value={caseType} maxLength={100}
          onChange={e => { setCaseType(e.target.value); setResult(undefined) }}/>
      </Form.Item>}
      {approvals.length > 0 && <Form.Item label="模拟驳回节点" htmlFor="preview-rejected" extra="未选择的审批节点按通过推演。">
        <Select id="preview-rejected" mode="multiple" allowClear placeholder="选择要驳回的节点"
          value={rejectedNodes} options={approvals.map(n => ({ label: n.label, value: n.id }))}
          onChange={value => { setRejectedNodes(value); setResult(undefined) }}/>
      </Form.Item>}
    </Form>
    {error && <Alert showIcon type="error" title={error}/>}
    {result && <>
      <Alert showIcon type={result.blocked ? 'warning' : 'success'}
        title={result.blocked ? '流程停在无可用候选人的审批节点' : '已到达结束节点'}/>
      <ol className="preview-steps">{result.steps.map(step => <li key={step.id}>
        <strong>{step.label}</strong>
        {step.branch && <Tag>{branchLabel[step.branch]}</Tag>}
        {step.candidates !== null && <span>{step.candidates} 位候选人 · {approvalLabel[step.approvalMode ?? 'any']}</span>}
      </li>)}</ol>
      <Button onClick={() => onShow(result.steps)}>在画布显示路径</Button>
    </>}
  </Modal>
}

