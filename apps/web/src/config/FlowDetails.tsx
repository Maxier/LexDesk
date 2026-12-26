import { RecordDrawer, RecordSections, type RecordSection } from '../demo/RecordLayout'
import { RecordHeader } from '../demo/RecordHeader'
import { Alert, Button, Descriptions, Select, Space, Spin, Table, Tag, Timeline, Typography } from 'antd'
import { useEffect, useState } from 'react'
import type { History } from '../domain/catalog'
import { configApi, problem } from './api'
import type { RoleOption } from './FlowProperties'
import { approvalLabel, branchLabel, candidateRoles, kindLabel, operators, type Graph } from './flowModel'

type Snapshot = { name: string; graph: Graph; publishedAt?: string }
export type FlowEdition = { label: string } & ({ path: string } | { snapshot: Snapshot; history: History[] })

// Only immutable releases can be reused. Discard all entries with the current
// signed-in user's catalog. Drafts always come from the API.
function versionReader<T>(fetchVersion: (path:string) => Promise<T>) {
  const entries = new Map<string, { request: Promise<T>; data?: T; until: number }>()
  function peek(path: string) {
    const entry = entries.get(path)
    return entry && entry.until > Date.now() ? entry : undefined
  }
  function load(path: string) {
    if (!/\/versions\/\d+$/.test(path)) return fetchVersion(path)
    const hit = peek(path)
    if (hit) return hit.request
    const entry = { request: fetchVersion(path), until: Date.now() + 30_000, data: undefined as T | undefined }
    if (entries.size >= 32) entries.delete(entries.keys().next().value!)
    entries.set(path, entry)
    entry.request.then(value => { entry.data = value }, () => {
      if (entries.get(path) === entry) entries.delete(path)
    })
    return entry.request
  }
  return { load, peek }
}

export function createFlowReader() {
  return {
    flows: versionReader(path => configApi<Snapshot>(path)),
    // The edition also contains the full canvas. Keep only the label in memory.
    forms: versionReader(async path => (await configApi<{name:string}>(path)).name),
  }
}
type Props = {
  business: string
  editions: FlowEdition[]
  reader: ReturnType<typeof createFlowReader>
  roles: RoleOption[]
  teamNames: (teams?: string) => string
  close: () => void
}

function orderedNodes(graph: Graph) {
  const remaining = new Map(graph.nodes.map(node => [node.id, node]))
  const ordered: Graph['nodes'] = []
  while (remaining.size) {
    const next = [...remaining.values()].find(node =>
      !graph.edges.some(edge => edge.target === node.id && remaining.has(edge.source)))
    // An unfinished draft may still contain a cycle. Keep those nodes visible.
    if (!next) return [...ordered, ...remaining.values()]
    ordered.push(next)
    remaining.delete(next.id)
  }
  return ordered
}

export default function FlowDetails({ business, editions, reader, roles, teamNames, close }: Props) {
  const [index, setIndex] = useState(0)
  const [retry, setRetry] = useState(0)
  const [result, setResult] = useState<{path:string; data?:Snapshot; error?:string}>()
  const edition = editions[index]
  const path = 'path' in edition ? edition.path : undefined
  useEffect(() => {
    if (!path) return
    let current = true
    reader.flows.load(path)
      .then(data => { if (current) setResult({path, data}) })
      .catch(error => { if (current) setResult({path, error:problem(error)}) })
    return () => { current = false }
  }, [path, retry, reader])
  const remote = result?.path === path ? result : undefined
  const snapshot = 'snapshot' in edition ? edition.snapshot : remote?.data ?? reader.flows.peek(edition.path)?.data
  const graph = snapshot?.graph
  const formPath = business !== '受案' && graph?.formId && graph.formVersion
    ? 'flows/forms/'+graph.formId+'/versions/'+graph.formVersion : ''
  const [form, setForm] = useState<{path:string; name:string}>()
  const formName = form?.path === formPath ? form.name : reader.forms.peek(formPath)?.data
  useEffect(() => {
    if (!formPath) return
    let current = true
    reader.forms.load(formPath)
      .then(name => { if (current) setForm({path:formPath, name}) })
      .catch(e => { if (current) setForm({path:formPath, name:problem(e)}) })
    return () => { current = false }
  }, [formPath, reader])
  const roleName = (id: string) => roles.find(role => role.id === id)?.name || '不可用的角色'

  const sections: RecordSection[] = snapshot && graph ? [
    {title:'流程信息',content:<>
      {editions.length > 1 && versionPicker()}
        <Descriptions size="small" column={{xs:1, sm:2}} items={[
          {key:'business',label:'适用业务',children:graph.business || business},
          {key:'teams',label:'适用团队',children:teamNames(graph.teams || '')},
          ...(business === '受案' || graph.formId ? [{key:'form',label:'申请表单',children:business === '受案' ? '受案专用表单' : (formName || '表单')+' · V'+graph.formVersion}] : []),
          {key:'version',label:'配置版本',children:edition.label},
          ...(snapshot.publishedAt ? [{key:'published',label:'发布时间',children:new Date(snapshot.publishedAt).toLocaleString('zh-CN')}] : []),
          {key:'returns',label:'允许退补',children:graph.allowReturn === false ? '否' : '是'},
          {key:'withdraw',label:'允许撤回',children:graph.allowWithdraw === false ? '否' : '是'},
        ]}/>
    </>},
    {title:'节点配置',content:
        <Table<Graph['nodes'][number]> rowKey="id" size="small" pagination={false} scroll={{x:550}} dataSource={orderedNodes(graph)}
          columns={[
            {title:'节点',key:'node',render:(_, node) => <Space direction="vertical" size={2}>
              <strong>{node.label}</strong><Tag>{kindLabel[node.kind]}</Tag></Space>},
            {title:'审批规则',key:'rule',render:(_, node) => {
              if (node.kind === 'condition') {
                const field = node.field ?? 'amount'
                const operator = operators[field].find(op => op.value === (node.operator ?? (field === 'amount' ? 'gte' : 'eq')))
                return [{amount:'金额（元）',caseType:'单据类型',letterStage:'开函阶段',letterDeposit:'首函押金'}[field],operator?.label,node.value].join(' ')
              }
              if (node.kind !== 'approval') return '—'
              return <Space direction="vertical" size={2}>
                <span>{candidateRoles(node).map(roleName).join('、') || '待配置候选角色'}</span>
                {node.fallbackRoleId && <span>备选角色　{roleName(node.fallbackRoleId)}</span>}
                <Typography.Text type="secondary">{node.candidateScope === 'team' ? '同团队' : '全所'} · {approvalLabel[node.approvalMode ?? 'any']}</Typography.Text>
              </Space>
            }},
            {title:'下一节点',key:'next',render:(_, node) => {
              const exits = graph.edges.filter(edge => edge.source === node.id)
              return exits.length ? <Space direction="vertical" size={2}>{exits.map((edge, i) =>
                <span key={i}>{edge.branch && branchLabel[edge.branch] + ' → '}{graph.nodes.find(n => n.id === edge.target)?.label || '目标节点缺失'}</span>)}</Space> : '—'
            }},
          ]}/>
    },
  ] : []
  if ('history' in edition && edition.history.length) sections.push({title:'配置记录',content:
    <Timeline items={[...edition.history].reverse().map(h => ({content:
      <><strong>{h.action}</strong>　{h.by}　{h.at}{h.note && <div>{h.note}</div>}</>}))}/>
  })
  function versionPicker() {
    return <Select className="record-version-picker" aria-label="查看配置版本" value={index}
      onChange={value => { setResult(undefined); setIndex(value) }}
      options={editions.map((v,i)=>({value:i,label:v.label}))}/>
  }
  return <RecordDrawer open onClose={close} title="流程配置详情">
    <RecordHeader title={snapshot?.name || business + '流程'} status={edition.label}/>
    {snapshot && graph ? <RecordSections sections={sections}/> : <div className="record-cards">
      {editions.length > 1 && versionPicker()}
      {remote?.error ? <Alert type="error" showIcon title={remote.error} action={<Button size="small"
        onClick={()=>{setResult(undefined);setRetry(n=>n+1)}}>重试</Button>}/> : <Spin delay={180} aria-label="正在加载流程配置"/>}
    </div>}
  </RecordDrawer>
}
