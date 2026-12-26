import { Form, Input, Select, Switch } from 'antd'
import { approvalLabel, branchLabel, candidateRoles, operators, outgoing, type Branch, type DiagramNode, type NodeData } from './graph'

export type RoleOption = { id: string; name: string; businessKey?: string; enabled?: boolean }

type Props = {
  node: DiagramNode
  roles: RoleOption[]
  targets: { label: string; value: string }[]
  connections: Partial<Record<Branch, string>>
  intake?: boolean
  editable: boolean
  onChange: (changes: Partial<NodeData>) => void
  onConnect: (branch: Branch, target?: string) => void
}

export default function FlowProperties({ node, roles, targets, connections, editable, onChange, onConnect, intake }: Props) {
  const { data } = node
  const selectedRoles = candidateRoles(data)
  const roleOptions = roles.filter(r => r.enabled !== false || selectedRoles.includes(r.id))
    .map(r => ({ value: r.id, label: r.name + (r.enabled === false ? '（已停用）' : '') }))
  const options = [...roleOptions, ...selectedRoles.filter(id => !roles.some(r => id === r.id))
    .map(id => ({ value: id, label: '不可用的角色' }))]
  const field = data.field ?? 'amount'
  const branches = outgoing(data)
  return <Form layout="vertical" disabled={!editable} requiredMark={false} className="property-form">
    <Form.Item label="节点名称" htmlFor="flow-node-name">
      <Input id="flow-node-name" value={data.label} maxLength={80} onChange={e => onChange({ label: e.target.value })}/>
    </Form.Item>
    {data.kind === 'approval' && <>
      <Form.Item label="候选角色" htmlFor="flow-candidate-roles">
        <Select id="flow-candidate-roles" mode="multiple" allowClear maxCount={20} placeholder="选择启用的角色"
          value={selectedRoles} options={options} optionFilterProp="label" onChange={roleIds => onChange({ roleId: null, roleIds })}/>
      </Form.Item>
      <div className="property-pair">
        <Form.Item label="候选人范围" htmlFor="flow-candidate-scope"
          tooltip="本所候选人从全所具有所选角色的人中选取。同团队只从这张申请所属团队中选取，备选角色也遵守此范围。">
          <Select id="flow-candidate-scope" value={data.candidateScope ?? 'firm'} options={[
            { value: 'firm', label: '本所候选人' }, { value: 'team', label: '与发起人同团队' },
          ]} onChange={candidateScope => onChange({ candidateScope })}/>
        </Form.Item>
        <Form.Item label="通过规则" htmlFor="flow-approval-mode">
          <Select id="flow-approval-mode" value={data.approvalMode ?? 'any'} options={[
            { value: 'any', label: approvalLabel.any }, { value: 'all', label: approvalLabel.all },
          ]} onChange={approvalMode => onChange({ approvalMode })}/>
        </Form.Item>
      </div>
      <details className="approval-options">
        <summary>备选角色与回避规则</summary>
        <Form.Item label="备选角色" htmlFor="flow-fallback-role">
          <Select id="flow-fallback-role" allowClear placeholder="候选人均不可办时使用" value={data.fallbackRoleId ?? undefined}
            options={options} onChange={value => onChange({fallbackRoleId:value ?? null})}/>
        </Form.Item>
        <div className="switch-row">
          <label htmlFor="flow-exclude-applicant">{intake ? '申请人及承办人回避' : '发起人回避'}</label>
          <Switch id="flow-exclude-applicant" size="small" disabled={intake} checked={intake || (data.excludeApplicant ?? false)} onChange={excludeApplicant => onChange({ excludeApplicant })}/>
        </div>
      </details>
    </>}
    {data.kind === 'condition' && <>
      <Form.Item label="判断字段" htmlFor="flow-condition-field">
        <Select<keyof typeof operators> id="flow-condition-field" value={field} options={[
          { value: 'amount', label: '金额' }, { value: 'caseType', label: '单据类型' },
          {value:'letterStage',label:'开函阶段（仅开函）'}, {value:'letterDeposit',label:'首函押金（仅开函）'},
        ]} onChange={next => onChange({ field: next, operator: next === 'amount' ? 'gte' : 'eq', value: '' })}/>
      </Form.Item>
      <Form.Item label="比较方式" htmlFor="flow-condition-operator">
        <Select id="flow-condition-operator" value={data.operator ?? (field === 'amount' ? 'gte' : 'eq')}
          options={operators[field]} onChange={operator => onChange({ operator })}/>
      </Form.Item>
      <Form.Item label={({amount:'金额（元）',caseType:'单据类型',letterStage:'开函阶段',letterDeposit:'首函押金'}[field])} htmlFor="flow-condition-value">
        {field==='letterStage'||field==='letterDeposit' ? <Select id="flow-condition-value" value={data.value || undefined}
          options={(field==='letterStage'?['首函','续函','特殊开函']:['待核押','已交','免交']).map(value=>({value,label:value}))}
          onChange={value=>onChange({value})}/> : <Input id="flow-condition-value" inputMode={field === 'amount' ? 'decimal' : 'text'} maxLength={100}
          value={data.value ?? ''} onChange={e => onChange({ value: e.target.value })}/>}
      </Form.Item>
    </>}
    {branches.length > 0 && <div className="property-routing">
      <h4>流转去向</h4>
      {data.kind === 'approval' && <div className="switch-row">
        <label htmlFor="flow-rejection-route">配置驳回去向</label>
        <Switch id="flow-rejection-route" size="small" checked={data.routeRejection ?? false} onChange={routeRejection => onChange({ routeRejection })}/>
      </div>}
      {branches.map(branch => <Form.Item key={branch} label={branch ? branchLabel[branch] + ' →' : branchLabel[branch]} htmlFor={'flow-route-' + branch}>
        <Select id={'flow-route-' + branch} allowClear showSearch optionFilterProp="label" placeholder="选择目标节点"
          options={targets} value={connections[branch]} onChange={target => onConnect(branch, target)}/>
      </Form.Item>)}
    </div>}
  </Form>
}
