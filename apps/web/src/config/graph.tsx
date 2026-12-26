import { createContext, useContext, useEffect } from 'react'
import { ApartmentOutlined, CheckCircleOutlined, PlayCircleOutlined, UserOutlined } from '@ant-design/icons'
import { Handle, Position, MarkerType, useUpdateNodeInternals, type NodeProps, type Node, type Edge, type BuiltInEdge } from '@xyflow/react'

export type Kind = 'start' | 'approval' | 'condition' | 'end'
export type Branch = '' | 'yes' | 'no' | 'approved' | 'rejected'
export const kindLabel: Record<Kind, string> = { start: '开始', approval: '人工审批', condition: '条件判断', end: '结束' }
export const branchLabel: Record<Branch, string> = { '': '下一节点', yes: '是', no: '否', approved: '通过', rejected: '驳回' }
export const approvalLabel = { any: '任一人通过', all: '全员通过' }

export type NodeData = {
  kind: Kind
  label: string
  roleId?: string | null
  fallbackRoleId?: string | null
  roleIds?: string[] | null
  candidateScope?: 'firm' | 'team' | null
  approvalMode?: keyof typeof approvalLabel | null
  excludeApplicant?: boolean
  routeRejection?: boolean
  field?: 'amount' | 'caseType' | 'letterStage' | 'letterDeposit' | null
  operator?: string | null
  value?: string | null
}

export type DiagramNode = Node<NodeData, 'step'>
export type GraphSettings = {formId?:string|null; formVersion?:number|null; business?: string | null; originId?: string | null; teams?: string | null; allowReturn?: boolean; allowWithdraw?: boolean}
export type Graph = GraphSettings & {
  nodes: (NodeData & { id: string; x: number; y: number })[]
  edges: { source: string; target: string; branch: Branch | null }[]
}

export function outgoing(data: NodeData): Branch[] {
  if (data.kind === 'end') return []
  if (data.kind === 'condition') return ['yes', 'no']
  if (data.kind === 'approval' && data.routeRejection) return ['approved', 'rejected']
  return ['']
}

export function candidateRoles(data: NodeData) {
  return data.roleIds ?? (data.roleId ? [data.roleId] : [])
}

export const operators = {
  amount: [
    { value: 'gte', label: '大于或等于' }, { value: 'gt', label: '大于' },
    { value: 'lte', label: '小于或等于' }, { value: 'lt', label: '小于' },
    { value: 'eq', label: '等于' }, { value: 'ne', label: '不等于' },
  ],
  caseType: [{ value: 'eq', label: '等于' }, { value: 'ne', label: '不等于' }],
  letterStage: [{ value: 'eq', label: '等于' }, { value: 'ne', label: '不等于' }],
  letterDeposit: [{ value: 'eq', label: '等于' }, { value: 'ne', label: '不等于' }],
}

const kindIcons = {start:PlayCircleOutlined, approval:UserOutlined, condition:ApartmentOutlined, end:CheckCircleOutlined}
export const FlowRoles = createContext<readonly {id:string;name:string}[]>([])

function StepNode({ id, data, selected }: NodeProps<DiagramNode>) {
  const update = useUpdateNodeInternals()
  useEffect(() => { update(id) }, [id, data.routeRejection, update])
  const exits = outgoing(data)
  const field = data.field ?? 'amount'
  const Icon = kindIcons[data.kind]
  const roles = useContext(FlowRoles)
  const assignees = candidateRoles(data).map(id => roles.find(role => role.id === id)?.name || '不可用的角色')
  return <div className={'flow-node ' + data.kind + (selected ? ' chosen' : '')}>
    {data.kind !== 'start' && <Handle type="target" position={Position.Left}/>}
    <span className="node-icon" title={kindLabel[data.kind]}><Icon/></span>
    <div className="node-text">
      <strong>{data.label || '未命名节点'}</strong>
      {(data.kind === 'start' || data.kind === 'end') && data.label !== kindLabel[data.kind] && <span className="node-detail">{kindLabel[data.kind]}</span>}
      {data.kind === 'approval' && <span className="node-detail node-assignees" title={assignees.length ? assignees.join('、') + ' · ' + approvalLabel[data.approvalMode ?? 'any'] : undefined}>
        {assignees.join('、') || '待配置候选角色'}
      </span>}
      {data.kind === 'condition' && <span className="node-detail">
        <span>{({amount:'金额（元）',caseType:'单据类型',letterStage:'开函阶段',letterDeposit:'首函押金'}[field])} </span>
        {operators[field].find(op => op.value === (data.operator ?? (field !== 'amount' ? 'eq' : 'gte')))?.label} {data.value || '…'}
      </span>}
    </div>
    {exits.map((branch, index) => <Handle key={branch} type="source" id={branch || undefined}
      aria-label={branchLabel[branch]} position={Position.Right} className={branch}
      style={{ top: exits.length === 1 ? '50%' : index === 0 ? '30%' : '70%' }}/>)}
  </div>
}

export const nodeTypes = { step: StepNode }

export function edge(source: string, target: string, branch: Branch | null = ''): BuiltInEdge {
  const handle = branch || ''
  return { id: JSON.stringify([source, handle, target]), source, target, sourceHandle: handle || undefined,
    label: handle ? branchLabel[handle] : undefined, markerEnd: { type: MarkerType.ArrowClosed },
    labelBgPadding: [6, 4], labelBgBorderRadius: 5, className: handle, type: 'smoothstep', pathOptions:{offset:8,borderRadius:7} }
}

export function diagram(graph: Graph) {
  return { nodes: graph.nodes.map(({ id, x, y, ...data }): DiagramNode => ({ id, type: 'step', position: {x, y}, data })),
    edges: graph.edges.map(e => edge(e.source, e.target, e.branch)) }
}

export function serialize(nodes: DiagramNode[], edges: Edge[]): Graph {
  return { nodes: nodes.map(n => ({ ...n.data, id: n.id, x: n.position.x, y: n.position.y })),
    edges: edges.map(e => ({ source: e.source, target: e.target, branch: (e.sourceHandle || '') as Branch })) }
}

export function template(tiered = false): Graph {
  const nodes: Graph['nodes'] = [
    { id: 'start', kind: 'start', label: '提交申请', x: 0, y: 160 },
    { id: 'review', kind: 'approval', label: tiered ? '初审' : '业务审批', x: 225, y: 160, routeRejection: tiered },
    { id: 'end', kind: 'end', label: tiered ? '审批通过' : '结束', x: tiered ? 880 : 450, y: 160 },
  ]
  if (!tiered) return { nodes, edges: [
    { source: 'start', target: 'review', branch: '' }, { source: 'review', target: 'end', branch: '' },
  ] }
  return { nodes: [...nodes,
    { id: 'amount', kind: 'condition', label: '金额分流', field: 'amount', operator: 'gte', value: '100000', x: 450, y: 100 },
    { id: 'review2', kind: 'approval', label: '复核', x: 665, y: 8 },
    { id: 'rejected', kind: 'end', label: '申请驳回', x: 450, y: 275 },
  ], edges: [
    { source: 'start', target: 'review', branch: '' },
    { source: 'review', target: 'amount', branch: 'approved' }, { source: 'review', target: 'rejected', branch: 'rejected' },
    { source: 'amount', target: 'review2', branch: 'yes' }, { source: 'amount', target: 'end', branch: 'no' },
    { source: 'review2', target: 'end', branch: '' },
  ] }
}
