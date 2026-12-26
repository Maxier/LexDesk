import { useTableDensity } from '../TableDensity'
import { RecordDrawer, RecordSections } from './RecordLayout'
import { RecordHeader } from './RecordHeader'
import { DeleteButton } from './DeleteButton'
import { DownloadOutlined, PlusOutlined, SearchOutlined } from '@ant-design/icons'
import { ProTable, type ProColumns } from '@ant-design/pro-components'
import { Alert, App, Button, Form, Input, Radio, Select, Space, Tag } from 'antd'
import { lazy, useEffect, useMemo, useState, type RefObject } from 'react'
import type { FlowCatalog, FlowTarget, FlowDraft } from '../config/FlowPanel'
import FlowDetails, { createFlowReader, type FlowEdition } from '../config/FlowDetails'
import { configApi, problem } from '../config/api'
import { list, processNames, specs, type Row } from './catalog'
import { useDemo } from './context'
import { exportLedger } from './ledgerQuery'
import { access, allowed, label, projected } from './model'
import { businessDiagram } from '../config/businessDiagram'
import { buttons } from '../domain/operations'

const loadEditor = () => import('../config/FlowPanel')
const FlowPanel = lazy(loadEditor)
function prepareEditor() { void loadEditor().catch(() => {}) }
const customBusiness = '自定义申请'

type CatalogRow = {
  key: string
  name: string
  business: string
  teams: string
  version: number
  active: number
  draft: boolean
  historical: boolean
} & ({ graph: true; id: string; graphActive: number; source?: Row } | { graph: false; template: Row })

export default function FlowCatalogPage({ permissions, dirtyRef }: { permissions: string[]; dirtyRef: RefObject<boolean> }) {
  const density = useTableDensity()
  const { s, p, go, act, refresh, query } = useDemo()
  const { message } = App.useApp()
  const canDesign = permissions.includes('flows.edit')
  const canReadGraphs = canDesign || permissions.includes('flows.publish')
  const [catalog, setCatalog] = useState<FlowCatalog>({ flows: [], roles: [], builtInBusinesses: [] })
  const reader = useMemo(createFlowReader, [catalog, s, p.id, canReadGraphs])
  const [target, setTarget] = useState<FlowTarget>()
  const [loading, setLoading] = useState(canReadGraphs)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [word, setWord] = useState(query.get('q') || '')
  const [business, setBusiness] = useState<string>()
  const [creating, setCreating] = useState(false)
  const [newBusiness, setNewBusiness] = useState('')
  const [tiered, setTiered] = useState(false)
  const [details, setDetails] = useState<{business:string; editions:FlowEdition[]}>()

  useEffect(() => {
    if (target || !canReadGraphs) return
    let active = true
    setLoading(true)
    setError('')
    configApi<FlowCatalog>('flows')
      .then(data => { if (active) setCatalog(data) })
      .catch(e => { if (active) setError(problem(e)) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [target, canReadGraphs, retry])

  if (target) return <FlowPanel permissions={permissions} dirtyRef={dirtyRef} onSaved={refresh}
    workspace={{ catalog, target, teams:s.rows.filter(r => r.kind === 'departments' && r.status === '启用' && r.data.type === '办案团队')
      .map(r => ({value:r.id,label:r.title})), back: () => setTarget(undefined) }} />

  const legacy = projected(s,p,'flows').filter(r => r.data.process !== '受案')
  const teamNames = (keys?: string) => list(keys || '').map(id => label(s,id)).join('、') || '全所'
  function legacyVersion(r: Row) {
    const teams = list(r.data.teams || '')
    const covered = (team:string) => s.flowRoutes?.some(route => route.business === r.data.process && route.team === team)
    const replaced = teams.length ? teams.every(covered) : covered('')
    return r.status === '已发布' && !replaced ? Number(r.data.version) : 0
  }
  const graphs: CatalogRow[] = canReadGraphs ? catalog.flows.map(f => {
    const source = legacy.find(r => r.id === f.originId)
    return {key:'graph-'+f.id,graph:true,id:f.id,graphActive:f.activeVersion || 0,source,name:f.name,business:f.business || '受案',teams:teamNames(f.teams),
      version:f.published,active:f.activeVersion || (source ? legacyVersion(source) : 0),draft:f.dirty,historical:false}
  }) : []
  const templates: CatalogRow[] = legacy.filter(r => !canReadGraphs || !catalog.flows.some(f => f.originId === r.id)).map(r => ({
    key:r.id,graph:false,template:r,name:r.title,business:r.data.process,teams:teamNames(r.data.teams),
    version:Number(r.data.version || 0),active:legacyVersion(r),draft:r.status === '草稿',
    historical:r.status === '历史版本' || (r.status === '已发布' && !legacyVersion(r)),
  }))
  const rows = [...graphs, ...templates]
  const matches = rows.filter(r => (!business || r.business === business) &&
    (r.name + r.business + r.teams).toLowerCase().includes(word.trim().toLowerCase()))
  const builtInBusinesses = catalog.builtInBusinesses ?? [
    ...new Set([...(specs.flows.fields.find(f => f.key === 'process')?.options ?? []), processNames.deposits, processNames.opinions]),
  ]
  const types = [...builtInBusinesses, customBusiness]

  const detailRoles = catalog.roles.length ? catalog.roles : s.rows.filter(r => r.kind === 'roles')
    .map(r => ({id:r.id, businessKey:r.id, name:r.title}))
  function prepareDetails(row: CatalogRow) {
    if (!row.graph || !canReadGraphs) return
    const version = row.graphActive || (!row.draft && !row.active ? row.version : 0)
    if (version) void reader.flows.load('flows/' + row.id + '/versions/' + version).catch(() => {})
  }
  function showDetails(row: CatalogRow) {
    const editions: FlowEdition[] = []
    const original = row.graph ? row.source : row.template
    if (original && (!row.graph || (!row.graphActive && row.active))) {
      const label = row.active ? '生效版本 V' + row.active : original.status === '草稿' ? '工作草稿' : '历史版本 V' + original.data.version
      editions.push({label, snapshot:{name:original.title, graph:businessDiagram(original,detailRoles)}, history:original.history})
    }
    if (row.graph) {
      const path = 'flows/' + row.id
      if (row.graphActive) editions.push({label:'生效版本 V' + row.graphActive, path:path + '/versions/' + row.graphActive})
      if (row.draft) editions.push({label:'工作草稿',path})
      if (row.version && row.version !== row.graphActive)
        editions.push({label:'已发布 V' + row.version,path:path + '/versions/' + row.version})
    }
    prepareDetails(row)
    setDetails({business:row.business, editions})
  }
  function design(row: CatalogRow) {
    if (row.graph) {
      // Start the current draft and editor module in parallel. Let FlowPanel
      // display any error, even if the request settles before the module loads.
      const draft = configApi<FlowDraft>('flows/' + row.id)
      void draft.catch(() => {})
      setTarget({kind: 'existing', id: row.id, draft})
    }
    else if (canDesign && !row.historical) setTarget({kind:'new',business:row.business,
      initial:{name:row.name,graph:businessDiagram(row.template,catalog.roles)}})
  }
  function create({name}: {name?: string}) {
    setCreating(false)
    setTarget({kind:'new',business:newBusiness,tiered,name:name?.trim()})
  }
  const columns: ProColumns<CatalogRow>[] = [
    { title: '流程名称', dataIndex: 'name', render: (_, r) =>
      <button className="record-link" onPointerEnter={() => prepareDetails(r)} onFocus={() => prepareDetails(r)}
        onClick={() => showDetails(r)}>{r.name}</button> },
    { title: '适用业务', dataIndex: 'business', width: 110 },
    { title: '流程类型', key: 'type', width: 105, render: (_, r) => r.business === customBusiness ? '自定义' : '系统内置' },
    { title: '适用团队', dataIndex: 'teams', ellipsis: true },
    { title: '生效版本', key: 'version', width: 110, render: (_, r) => r.active ? 'V' + r.active : '—' },
    { title: '状态', key: 'status', width: 160, render: (_, r) => <Space size={4} wrap>
      {r.active > 0 && <Tag color="green">生效中</Tag>}
      {r.draft && <Tag color="gold">{r.active ? '有新草稿' : '草稿'}</Tag>}
      {r.historical && <Tag>历史版本 V{r.version}</Tag>}
      {!r.active && !r.historical && r.version > 0 && r.graph && <Tag>已发布 V{r.version}</Tag>}
    </Space> },
    { title: '操作', key: 'actions', width: 190, render: (_, r) => <Space size={4} wrap>
        {(r.graph || (canDesign && !r.historical)) && <Button type="link" size="small"
          disabled={loading || !!error} onPointerEnter={prepareEditor} onFocus={prepareEditor}
          onClick={() => design(r)}>{canDesign ? '设计流程' : '查看流程'}</Button>}
        <Button type="link" size="small" onPointerEnter={() => prepareDetails(r)} onFocus={() => prepareDetails(r)}
          onClick={() => showDetails(r)}>详情</Button>
        {r.graph && canDesign && ((!r.version && !catalog.flows.find(f=>f.id===r.id)?.originId) || permissions.includes('flows.publish')) && <DeleteButton name={r.name} description={r.active ? '删除后将停止从此流程发起新申请，已发起的审批保留原版本。' : undefined}
          remove={async ()=>{
            const item=catalog.flows.find(f=>f.id===r.id)!
            await configApi('flows/'+r.id+'?revision='+item.revision,'DELETE')
            await refresh()
            setRetry(n=>n+1)
          }}/>}
        {!r.graph && buttons(s, p, r.template, 'flows').filter(action => !canDesign || action !== '编辑').map(action => <Button type="link" size="small" key={action}
          onClick={() => act(r.template, action)}>{action}</Button>)}
      </Space> },
  ]
  return <>
    {error && <Alert type="error" showIcon title={'流程图加载失败：' + error}
      action={<Button size="small" onClick={() => setRetry(n => n + 1)}>重试</Button>}/>}
    <ProTable<CatalogRow> size={density.size} rowKey="key" headerTitle="流程列表" dataSource={matches} loading={loading}
      columns={columns} search={false} options={false} scroll={{x: 885}} pagination={{defaultPageSize: 10, showSizeChanger: true}}
      toolbar={{ filter: <Space wrap>
        <Input allowClear aria-label="搜索流程" placeholder="搜索流程名称或团队" prefix={<SearchOutlined />}
          value={word} onChange={e => setWord(e.target.value)} />
        <Select allowClear aria-label="筛选适用业务" placeholder="全部业务" style={{width: 140}} value={business}
          options={[...new Set(rows.map(r => r.business))].map(value => ({value,label:value}))} onChange={setBusiness}/>
      </Space> }}
      toolBarRender={() => [
        density.control,
        allowed(s, p, 'flows', '导出') && <Button key="export" icon={<DownloadOutlined />} onClick={() =>
          void exportLedger('flows', {word,type:business || ''}).catch(e => message.error(problem(e)))}>导出业务模板</Button>,
        canReadGraphs && access(s,p).menus.has('forms') && <Button key="forms" onClick={()=>go('forms')}>表单设计器</Button>,
        canDesign && <Button key="new" type="primary" aria-label="新建流程" icon={<PlusOutlined />} disabled={loading || !!error || !builtInBusinesses.length} onClick={() => {
          setNewBusiness(business && types.includes(business) ? business : types[0])
          setTiered(false)
          setCreating(true)
        }}>新建流程</Button>,
      ]}/>
    <RecordDrawer open={creating} title="新建流程" destroyOnHidden onClose={()=>setCreating(false)}
      footer={<Space><Button onClick={()=>setCreating(false)}>取消</Button><Button type="primary"
        htmlType="submit" form="new-flow">下一步</Button></Space>}>
      <RecordHeader title={newBusiness === customBusiness ? '自定义流程' : newBusiness + '审批流程'} status="未保存"/>
      <RecordSections sections={[{title:'流程设置',content:<Form id="new-flow" className="record-form-grid" layout="horizontal"
        colon={false} onFinish={create}>
        <Form.Item label="适用业务" htmlFor="new-flow-business">
          <Select id="new-flow-business" virtual={false} listHeight={400} value={newBusiness} options={[
            {label:'系统内置',options:builtInBusinesses.map(value => ({value,label:value}))},
            {value:customBusiness,label:customBusiness},
          ]} onChange={setNewBusiness}/>
        </Form.Item>
        {newBusiness === customBusiness && <Form.Item label="自定义流程名称" name="name" preserve={false} rules={[
          {required:true,whitespace:true,message:'请输入自定义流程名称'},
          {max:80,transform:value => value?.trim(),message:'流程名称最多 80 个字符'},
        ]}>
          <Input maxLength={80} placeholder="请输入流程名称"/>
        </Form.Item>}
        <Form.Item label="初始审批结构">
          <Radio.Group value={tiered} onChange={e => setTiered(e.target.value)} options={[
            {value:false,label:'单级审批'}, {value:true,label:'按金额分级审批'},
          ]}/>
        </Form.Item>
      </Form>}]}/>
    </RecordDrawer>
    {details && <FlowDetails {...details} reader={reader} roles={detailRoles} teamNames={teamNames} close={() => setDetails(undefined)}/>}
  </>
}
