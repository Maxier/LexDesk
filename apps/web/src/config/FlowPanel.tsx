import { useEffect, useRef, useState, type RefObject } from 'react'
import { Alert, Button, Dropdown, Empty, Form, Input, Popover, Select, Switch, Tag, Tooltip } from 'antd'
import { ArrowLeftOutlined, ControlOutlined, DeleteOutlined, DownOutlined, EditOutlined, NodeIndexOutlined, PlayCircleOutlined, PlusOutlined, SearchOutlined } from '@ant-design/icons'
import { Background, Controls, ReactFlow, useEdgesState, useNodesState, type Edge, type ReactFlowInstance } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import './flow.css'
import { configApi, problem } from './api'
import FlowPreview from './FlowPreview'
import FlowProperties, { type RoleOption } from './FlowProperties'
import { FormBinding } from './FormDesigner'
import { DesignerToolbar } from './DesignerToolbar'
import { useReducedMotion } from '../interaction'
import { branchLabel, diagram, edge, FlowRoles, kindLabel, nodeTypes, serialize, template, type Branch, type DiagramNode, type Graph, type GraphSettings, type Kind, type NodeData } from './graph'

type Template = { id: string; name: string; revision: number; published: number; dirty: boolean; intakeVersion?: number; business?: string; originId?: string; teams?: string; activeVersion?: number }
export type FlowCatalog = { flows: Template[]; roles: RoleOption[]; builtInBusinesses: string[] }
export type FlowTarget = { kind: 'existing'; id: string; draft: Promise<FlowDraft> } | { kind: 'new'; business: string; name?: string; tiered?: boolean; initial?: {name:string;graph:Graph} }
export type FlowDraft = Template & { graph: Graph }
type Highlight = { nodeIds: string[]; edgeIds: string[] }
const fitOptions = { padding: 0.15, maxZoom: 1.1 }
const canvasOptions = { hideAttribution: true }

function fitCanvas(view: ReactFlowInstance<DiagramNode, Edge>, width: number) {
  if (width < 480) {
    const start = view.getNodes().find(n => n.data.kind === 'start')
    if (start) {
      const next = view.getEdges().find(e => e.source === start.id)
      void view.fitView({...fitOptions,minZoom:0.8,nodes:next ? [start,{id:next.target}] : [start]})
      return
    }
  }
  void view.fitView(fitOptions)
}

type Props = {
  permissions: string[]
  dirtyRef: RefObject<boolean>
  workspace?: { target: FlowTarget; catalog: FlowCatalog; teams: {value:string;label:string}[]; back: () => void }
  onSaved?: () => Promise<void>
}

export default function FlowPanel({ permissions, dirtyRef, workspace, onSaved }: Props) {
  const reduceMotion = useReducedMotion()
  const [settings, setSettings] = useState<GraphSettings>({})
  const business = settings.business || '受案'
  const custom = business === '自定义申请'
  const hasLegacyFormBinding = !custom && !!settings.formId
  const [catalog, setCatalog] = useState<FlowCatalog>(workspace?.catalog ?? { flows: [], roles: [], builtInBusinesses: [] })
  const [item, setItem] = useState<Template>()
  const [nodes, setNodes, onNodesChange] = useNodesState<DiagramNode>([])
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([])
  const [version, setVersion] = useState(0)
  const [local, setLocal] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ error: boolean; text: string }>()
  const [preview, setPreview] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [highlight, setHighlight] = useState<Highlight>()
  const reconnecting = useRef<string | null>(null)
  const canvas = useRef<HTMLDivElement>(null)
  const viewer = useRef<ReactFlowInstance<DiagramNode, Edge>>(null)
  const addedNode = useRef('')
  const canEdit = permissions.includes('flows.edit')
  const canPublish = permissions.includes('flows.publish')
  const editable = canEdit && !version && !busy
  const node = nodes.find(n => n.selected)
  const selectedEdge = edges.find(e => e.selected)
  const title = (id: string) => nodes.find(n => n.id === id)?.data.label || '未命名节点'

  function display(info: Template, graph: Graph, versionNumber = 0) {
    addedNode.current = ''
    const {nodes: _nodes, edges: _edges, ...policy} = graph
    setSettings(policy)
    const view = diagram(graph)
    setItem(info)
    setVersion(versionNumber)
    setRenaming(false)
    setNodes(view.nodes)
    setEdges(view.edges)
    setLocal(false)
    setHighlight(undefined)
  }

  async function open(id: string, draft?: Promise<FlowDraft>) {
    const { graph, ...info } = await (draft ?? configApi<FlowDraft>('flows/' + id))
    display(info, graph)
  }

  async function action(fn: () => Promise<void>) {
    setBusy(true)
    setNotice(undefined)
    try { await fn() }
    catch (error) { setNotice({ error: true, text: problem(error) }) }
    finally { setBusy(false) }
  }

  useEffect(() => {
    void action(async () => {
      if (workspace) {
        if (workspace.target.kind === 'new') create(workspace.target.tiered)
        else await open(workspace.target.id, workspace.target.draft)
        return
      }
      const data = await configApi<FlowCatalog>('flows')
      setCatalog(data)
      if (data.flows.length) await open(data.flows[0].id)
    })
  }, [])

  useEffect(() => {
    dirtyRef.current = local
    function warn(e: BeforeUnloadEvent) { e.preventDefault(); e.returnValue = '' }
    if (local) window.addEventListener('beforeunload', warn)
    return () => { window.removeEventListener('beforeunload', warn); dirtyRef.current = false }
  }, [local, dirtyRef])

  const currentId = item?.id
  useEffect(() => {
    if (!canvas.current) return
    let width = canvas.current.clientWidth
    const observe = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width === width) return
      width = entry.contentRect.width
      if (viewer.current) fitCanvas(viewer.current, width)
    })
    observe.observe(canvas.current)
    return () => observe.disconnect()
  }, [currentId])

  function discard() { return !local || window.confirm('放弃尚未保存的流程更改？') }

  function changed() {
    setLocal(true)
    setHighlight(undefined)
  }

  function create(tiered = false) {
    if (!discard()) return
    const target = workspace?.target.kind === 'new' ? workspace.target : undefined
    const initial = target?.initial
    const name = initial?.name || target?.name || (target ? target.business + '审批' : '新流程')
    const graph = initial?.graph || { ...template(tiered), business:target?.business }
    display({ id: crypto.randomUUID(), name, revision: 0, published: 0, dirty: true }, graph)
    setLocal(!initial)
    setNotice(undefined)
  }

  function updateNode(changes: Partial<NodeData>) {
    if (!node) return
    if (changes.routeRejection !== undefined) {
      setEdges(list => list.flatMap(link => {
        if (link.source !== node.id) return [link]
        if (changes.routeRejection && !link.sourceHandle) return [edge(link.source, link.target, 'approved')]
        if (!changes.routeRejection && link.sourceHandle === 'approved') return [edge(link.source, link.target)]
        return link.sourceHandle === 'rejected' ? [] : [link]
      }))
    }
    setNodes(list => list.map(n => n.id === node.id ? { ...n, data: { ...n.data, ...changes } } : n))
    changed()
  }

  function append(kind: Kind) {
    const id = crypto.randomUUID()
    addedNode.current = id
    const origin = node?.position ?? { x: 0, y: 0 }
    const position = { x: origin.x, y: origin.y + 132 }
    while (nodes.some(n => Math.abs(n.position.x - position.x) < 185 && Math.abs(n.position.y - position.y) < 110)) {
      position.y += 132
    }
    setNodes(list => [...list.map(n => ({ ...n, selected: false })), {
      id, type: 'step', position, selected: true,
      data: { kind, label: kindLabel[kind], ...(kind === 'condition' ? { field: 'amount', operator: 'gte', value: '' } : {}) },
    }])
    setEdges(list => list.map(link => ({ ...link, selected: false })))
    changed()
  }

  useEffect(() => {
    const view = viewer.current, bounds = canvas.current?.getBoundingClientRect()
    if (!addedNode.current || !view || !bounds) return
    const target = nodes.find(n => n.id === addedNode.current)
    if (!target?.measured?.width || !target.measured.height) return
    addedNode.current = ''
    const { x, y } = target.position
    const { width, height } = target.measured
    const start = view.flowToScreenPosition({x, y})
    const end = view.flowToScreenPosition({x:x+width, y:y+height})
    if (start.x >= bounds.left+8 && start.y >= bounds.top+8 && end.x <= bounds.right-8 && end.y <= bounds.bottom-8) return
    void view.setCenter(x+width/2, y+height/2, { zoom:view.getZoom(), duration:reduceMotion ? 0 : 180 })
  }, [nodes, reduceMotion])

  function connect(source: string, branch: Branch, target?: string) {
    setEdges(list => [
      ...list.filter(link => link.source !== source || (link.sourceHandle || '') !== branch),
      ...(target ? [{...edge(source, target, branch), selected:selectedEdge?.source === source && (selectedEdge.sourceHandle || '') === branch}] : []),
    ])
    changed()
  }

  function selectNode(id?: string) {
    setNodes(list => list.map(n => ({ ...n, selected: n.id === id })))
    setEdges(list => list.map(link => ({ ...link, selected: false })))
  }

  function remove() {
    if (node && node.data.kind !== 'start') {
      setNodes(list => list.filter(n => n.id !== node.id))
      setEdges(list => list.filter(link => link.source !== node.id && link.target !== node.id))
    } else if (selectedEdge) {
      setEdges(list => list.filter(link => link.id !== selectedEdge.id))
    }
    changed()
  }

  function updateSummary(info: Template) {
    setItem(info)
    setCatalog(previous => ({ ...previous, flows: [...previous.flows.filter(flow => flow.id !== info.id), info]
      .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN')) }))
  }

  async function save() {
    if (!item) return
    const name = item.name.trim()
    const policy = custom ? settings : {...settings, formId:undefined, formVersion:undefined}
    const { revision } = await configApi<{ revision: number }>('flows/' + item.id, 'PUT', { name, revision: item.revision, graph: { ...policy, ...serialize(nodes, edges) } })
    setSettings(policy)
    updateSummary({ ...item, name, revision, dirty: true })
    setLocal(false)
    await onSaved?.()
    setNotice({ error: false, text: '草稿已保存。' })
  }

  async function publish() {
    if (!item) return
    const published = await configApi<{ version: number; revision: number }>('flows/' + item.id + '/publish', 'POST', { revision: item.revision, activate: !!workspace })
    updateSummary({ ...item, published: published.version, revision: published.revision, dirty: false })
    if (workspace) setCatalog(await configApi<FlowCatalog>('flows'))
    await onSaved?.()
    const prefix = workspace ? '「' + item.name + '」' : ''
    const suffix = workspace && business !== '退押' && business !== '项目审批' ? '，可在审批中心的「发起申请」中找到。' : '。'
    setNotice({ error: false, text: prefix + '已发布 V' + published.version + suffix })
  }

  async function switchVersion(value: number) {
    if (!item) return
    if (!value) { await open(item.id); return }
    const old = await configApi<{ name: string; graph: Graph }>('flows/' + item.id + '/versions/' + value)
    display({ ...item, name: old.name }, old.graph, value)
  }

  const connections = Object.fromEntries(edges.filter(link => link.source === node?.id).map(link => [link.sourceHandle || '', link.target]))
  const state = version ? '历史版本 · 只读' : local ? '未保存' : !item?.revision ? '待存为草稿' :
    item.dirty ? '待发布' : '已发布 V' + item.published

  const canSave = editable && !!item?.name.trim() && (local || !item.revision || hasLegacyFormBinding)
  const readyToPublish = !!item?.revision && item.dirty && !local && !hasLegacyFormBinding
  const panelTitle = node ? '节点属性' : selectedEdge ? '连线属性' : '流程设置'
  const nodeKinds = (Object.keys(kindLabel) as Kind[]).filter(kind => kind !== 'start' || !nodes.some(n => n.data.kind === 'start'))

  return <section className="config-page flow-page">
    <DesignerToolbar className="flow-heading">
      <div className="flow-identity">
        {workspace && <Tooltip title="返回流程列表"><Button type="text" aria-label="返回流程列表" icon={<ArrowLeftOutlined/>}
          disabled={busy} onClick={() => { if (discard()) workspace.back() }}/></Tooltip>}
        <h1 title={item?.name}>{item?.name || '流程设计'}</h1>
        {item && editable && <Popover trigger="click" open={renaming} onOpenChange={setRenaming} destroyOnHidden
          content={<Form layout="vertical" className="flow-rename" onFinish={() => setRenaming(false)}>
            <Form.Item label="流程名称" htmlFor="flow-name"><Input id="flow-name" autoFocus maxLength={80}
              value={item.name} onChange={e => {setItem({...item,name:e.target.value}); changed()}}
              onKeyDown={e => {if (e.key === 'Escape') setRenaming(false)}}/></Form.Item>
          </Form>}>
          <Button type="text" size="small" aria-label="修改流程名称" title="修改流程名称" icon={<EditOutlined/>}/>
        </Popover>}
        {item && <Tag color={version ? 'blue' : local || item.dirty ? 'gold' : 'green'}>{state}</Tag>}
      </div>
      <div className="flow-actions">
        {!workspace && <>
          <Select aria-label="选择流程" placeholder="选择流程" value={item?.id} disabled={busy} showSearch optionFilterProp="label"
            options={[...catalog.flows, ...(item && !item.revision ? [item] : [])].map(f => ({label:f.name || '未命名流程',value:f.id}))}
            onChange={id => { if (discard()) void action(() => open(id)) }}/>
          {canEdit && <Dropdown disabled={busy} trigger={['click']} menu={{
            items:[{key:'basic',label:'单级审批'},{key:'amount',label:'按金额分级审批'}],
            onClick:({key}) => create(key === 'amount'),
          }}><Button icon={<PlusOutlined/>}>新建流程</Button></Dropdown>}
        </>}
        {item && <>
          <Button type="text" icon={<PlayCircleOutlined/>} disabled={busy} onClick={() => setPreview(true)}>模拟审批路径</Button>
          {canEdit && !version && <Button type={canSave ? 'primary' : 'default'} disabled={!canSave}
            onClick={() => action(save)}>保存草稿</Button>}
          {canPublish && !version && <Button type={readyToPublish ? 'primary' : 'default'} disabled={!readyToPublish || busy}
            onClick={() => action(publish)}>{workspace ? '发布为' + business + '流程' : '校验并发布'}</Button>}
        </>}
      </div>
    </DesignerToolbar>
    {notice && <Alert showIcon type={notice.error ? 'error' : 'success'} title={notice.text} closable onClose={() => setNotice(undefined)}/>}
    <div className="editor">
      {!item ? <Empty className="config-empty" description={busy ? '正在加载流程' : '尚无流程模板'}/> : <>
        <div className="flow-workspace">
          <div className="canvas-wrap" role="region" aria-label="流程画布">
            <div className="graph-tools" role="group" aria-label="画板工具">
              {editable && <Dropdown trigger={['click']} disabled={nodes.length >= 100} menu={{
                items:nodeKinds.map(kind => ({key:kind,label:kindLabel[kind]})),
                onClick:({key}) => append(key as Kind),
              }}><Button variant="filled" color="primary" icon={<PlusOutlined/>}>添加节点 <DownOutlined className="flow-chevron"/></Button></Dropdown>}
              <Select<string> aria-label="选择画布节点" placeholder="定位节点" prefix={<SearchOutlined/>}
                showSearch optionFilterProp="label" popupMatchSelectWidth={200} value={node?.id ?? null}
                options={nodes.map(n => ({label:title(n.id), value:n.id}))}
                onChange={id => {selectNode(id); void viewer.current?.fitView({...fitOptions,nodes:[{id}],duration:reduceMotion ? 0 : 180})}}/>
              <span className="graph-count">{nodes.length} 个节点 · {edges.length} 条连线</span>
            </div>
            <FlowRoles.Provider value={catalog.roles}>
              <div className="canvas" ref={canvas}><ReactFlow key={item.id + '-' + version} nodeTypes={nodeTypes} proOptions={canvasOptions} fitView
                onInit={instance => {
                  viewer.current = instance
                  if (canvas.current && canvas.current.clientWidth < 480) fitCanvas(instance, canvas.current.clientWidth)
                }}
                nodes={highlight ? nodes.map(n => ({ ...n, className: highlight.nodeIds.includes(n.id) ? 'preview-node' : undefined })) : nodes}
                edges={highlight ? edges.map(link => ({ ...link, animated: highlight.edgeIds.includes(link.id) })) : edges}
                className={highlight ? 'preview-path' : undefined}
                fitViewOptions={fitOptions} minZoom={0.15}
                nodesDraggable={editable} nodesConnectable={editable} deleteKeyCode={editable ? ['Backspace', 'Delete'] : null}
                onBeforeDelete={async ({ nodes: removed }) => !removed.some(n => n.data.kind === 'start')}
                onNodesChange={changes => { onNodesChange(changes); if (editable && changes.some(c => c.type === 'position' || c.type === 'remove')) changed() }}
                onEdgesChange={changes => { onEdgesChange(changes); if (editable && changes.some(c => c.type === 'remove')) changed() }}
                isValidConnection={link => editable && link.source !== link.target &&
                  !edges.some(current => current.id !== reconnecting.current && current.source === link.source && (current.sourceHandle || '') === (link.sourceHandle || ''))}
                edgesReconnectable={editable}
                onReconnectStart={(_, old) => { reconnecting.current = old.id }}
                onReconnectEnd={() => { reconnecting.current = null }}
                onReconnect={(old, link) => {
                  if (!editable) return
                  setEdges(list => [...list.filter(e => e.id !== old.id), edge(link.source, link.target, (link.sourceHandle || '') as Branch)])
                  changed()
                }}
                onConnect={link => connect(link.source, (link.sourceHandle || '') as Branch, link.target)}>
                <Background gap={22} size={1} color="color-mix(in srgb, var(--lex-secondary) 30%, transparent)"/><Controls showInteractive={false} orientation="horizontal"/>
              </ReactFlow></div>
            </FlowRoles.Provider>
            {highlight && <div className="flow-path" aria-live="polite">
              <span>{highlight.nodeIds.map(title).join(' → ')}</span>
              <Button size="small" type="link" onClick={() => setHighlight(undefined)}>清除模拟路径</Button>
            </div>}
          </div>
          <aside className="properties" aria-label="流程属性">
            <div className="property-heading">
              <h2>{node || selectedEdge ? <NodeIndexOutlined/> : <ControlOutlined/>}{panelTitle}
                {node && <small>{kindLabel[node.data.kind]}</small>}
              </h2>
              {(node || selectedEdge) && <Button type="link" size="small" onClick={() => selectNode()}>流程设置</Button>}
            </div>
            <div className="property-body" key={node?.id || selectedEdge?.id || 'settings'}>
              {!node && !selectedEdge && <>
                <dl className="flow-facts">
                  {workspace && <><dt>适用业务</dt><dd>{business}</dd></>}
                  {workspace && business === '受案' && <><dt>适用团队</dt><dd>全所</dd></>}
                </dl>
                {workspace && business !== '受案' && <Form.Item label="适用团队" layout="vertical" htmlFor="flow-teams">
                  <Select id="flow-teams" aria-label="适用团队" mode="multiple" allowClear disabled={!editable}
                    placeholder="全所适用" options={workspace.teams}
                    value={settings.teams?.split('、').filter(Boolean) || []} maxTagCount="responsive"
                    onChange={keys => {setSettings({...settings,teams:keys.join('、')});changed()}}/>
                </Form.Item>}
                {custom ? <FormBinding required id={settings.formId} version={settings.formVersion} disabled={!editable}
                  change={(formId,formVersion)=>{setSettings({...settings,formId,formVersion});changed()}}/>
                  : <Form.Item label="申请表单版本" layout="vertical"
                    extra={hasLegacyFormBinding && !version ? '重新保存草稿后即可发布系统内置表单。' : undefined}>
                    <span>系统内置</span>
                  </Form.Item>}
                {item.published > 0 && <Form.Item label="流程版本" layout="vertical" htmlFor="flow-version">
                  <Select id="flow-version" aria-label="查看流程版本" value={version} disabled={busy}
                    options={[{label:'工作草稿',value:0}, ...Array.from({length:item.published}, (_,i) => ({
                      label:'已发布 V' + (item.published-i),value:item.published-i,
                    }))]} onChange={value => {if (discard()) void action(() => switchVersion(value))}}/>
                </Form.Item>}
                {workspace && <div className="policy-rules">
                  <h3>办理规则</h3>
                  <div className="switch-row"><label htmlFor="flow-allow-return">允许退补</label>
                    <Switch id="flow-allow-return" size="small" disabled={!editable} checked={settings.allowReturn !== false}
                      onChange={allowReturn => {setSettings({...settings,allowReturn}); changed()}}/></div>
                  <div className="switch-row"><label htmlFor="flow-allow-withdraw">允许撤回</label>
                    <Switch id="flow-allow-withdraw" size="small" disabled={!editable} checked={settings.allowWithdraw !== false}
                      onChange={allowWithdraw => {setSettings({...settings,allowWithdraw}); changed()}}/></div>
                </div>}
                {!workspace && !item.published && <p className="property-kind">选择画布节点可编辑审批规则。</p>}
              </>}
              {node && <FlowProperties intake={!!workspace} node={node} roles={catalog.roles} connections={connections} editable={editable}
                targets={nodes.filter(n => n.id !== node.id && n.data.kind !== 'start').map(n => ({
                  label: title(n.id) + ' · ' + kindLabel[n.data.kind], value: n.id,
                }))}
                onChange={updateNode} onConnect={(branch, target) => connect(node.id, branch, target)}/>}
              {!node && selectedEdge && <div className="edge-details">
                <dl className="flow-facts"><dt>起点</dt><dd>{title(selectedEdge.source)}</dd>
                  <dt>流转条件</dt><dd>{branchLabel[(selectedEdge.sourceHandle || '') as Branch]}</dd></dl>
                <Form.Item label="目标节点" layout="vertical" htmlFor="flow-edge-target">
                  <Select id="flow-edge-target" aria-label="连线目标" disabled={!editable} value={selectedEdge.target}
                  options={nodes.filter(n => n.id !== selectedEdge.source && n.data.kind !== 'start').map(n => ({label: title(n.id), value:n.id}))}
                  onChange={target => connect(selectedEdge.source, (selectedEdge.sourceHandle || '') as Branch, target)} /></Form.Item>
              </div>}
            </div>
            {editable && (node ? node.data.kind !== 'start' : !!selectedEdge) && <div className="property-footer">
              <Button danger type="text" size="small" icon={<DeleteOutlined/>} onClick={remove}>{node ? '删除节点' : '删除连线'}</Button>
            </div>}
          </aside>
        </div>
      </>}
    </div>
    {preview && <FlowPreview graph={{...settings, ...serialize(workspace ? nodes.map(n => n.data.kind === 'approval' ? {...n,data:{...n.data,excludeApplicant:true}} : n) : nodes, edges)}} onClose={() => setPreview(false)}
      onShow={path => {
        setHighlight({ nodeIds: path.map(step => step.id), edgeIds: path.slice(0, -1).map((step, index) =>
          edge(step.id, path[index + 1].id, step.branch).id) })
        setPreview(false)
      }}/>}
  </section>
}
