// Read-only flow details share the graph vocabulary without loading the canvas library.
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
