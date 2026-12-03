import { RecordDrawer, RecordSections } from '../demo/RecordLayout'
import { RecordHeader } from '../demo/RecordHeader'
import { useEffect, useState } from 'react'
import { Alert, Button, Card, Checkbox, Form, Input, Popconfirm, Select, Space, Switch, Table, Tag } from 'antd'
import { configApi, problem } from './api'

type Scope = 'self' | 'team' | 'custom' | 'firm'
type Role = {
  id: string
  name: string
  description?: string
  enabled: boolean
  permissions: string[]
  memberIds: string[]
  revision: number
  directoryScope?: Scope
  directoryTeamIds?: string[]
}
type Person = { id: string; username: string; label: string; enabled: boolean }
export type RoleCatalog = { roles: Role[]; members: Person[]; teams: { id: string; name: string }[]; operations: Record<string, string> }

const scopeLabels: Record<Scope, string> = { self: '仅本人', team: '本人及所在团队', custom: '本人及指定团队', firm: '本律所全部成员' }
const operationGroups = [
  { keys: ['roles.manage'], title: '组织与授权', detail: '可维护本所人员账号、角色及成员授权。' },
  { keys: ['flows.edit', 'flows.publish'], title: '流程配置', detail: '可分别授予草稿编辑和版本发布权限。' },
  { keys: ['directory.read'], title: '成员目录', detail: '按下方配置的数据范围显示成员。' },
]

export default function RolesPanel({ onSaved }: { onSaved: () => void }) {
  const [data, setData] = useState<RoleCatalog>()
  const [edit, setEdit] = useState<Role>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('all')
  const [memberQuery, setMemberQuery] = useState('')
  const [onlySelected, setOnlySelected] = useState(false)

  async function load() { setData(await configApi<RoleCatalog>('roles')) }
  useEffect(() => { void load().catch(e => setError(problem(e))) }, [])

  async function save() {
    if (!edit) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await configApi('roles/' + edit.id, 'PUT', edit)
      setEdit(undefined)
      setNotice('角色已保存。')
      onSaved()
      await load()
    } catch (error) {
      setError(problem(error))
    } finally {
      setBusy(false)
    }
  }

  async function openExisting(id: string) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      open(await configApi<Role>('roles/' + id))
    } catch (error) {
      setError(problem(error))
    } finally {
      setBusy(false)
    }
  }

  async function remove(role: Role) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await configApi('roles/' + role.id + '?revision=' + role.revision, 'DELETE')
      setNotice('角色已删除。')
      onSaved()
      await load()
    } catch (error) {
      setError(problem(error))
    } finally {
      setBusy(false)
    }
  }

  function open(role: Role) {
    setError('')
    setNotice('')
    setMemberQuery('')
    setOnlySelected(false)
    setEdit(role)
  }

  const members = data?.members ?? []
  const teams = data?.teams ?? []
  const roles = data?.roles ?? []
  const enabled = roles.filter(r => r.enabled).length
  const search = query.trim().toLowerCase()
  const filtered = roles.filter(role => (status === 'all' || (status === 'enabled') === role.enabled) &&
    (role.name.toLowerCase().includes(search) || role.description?.toLowerCase().includes(search)))
  const memberSearch = memberQuery.trim().toLowerCase()
  const filteredMembers = members.filter(m => (!onlySelected || edit?.memberIds.includes(m.id)) &&
    (m.label.toLowerCase().includes(memberSearch) || m.username.includes(memberSearch)))
  const errorBox = error && <Alert type="error" title={error} showIcon/>
  const customScopeMissing = edit?.directoryScope === 'custom' && !edit.directoryTeamIds?.length

  return <section className="config-page roles-page">
    <div className="page-title">
      <div><h1>角色管理</h1><p>管理岗位成员、操作权限和目录可见范围。</p></div>
      <Button type="primary" disabled={!data || busy} onClick={() => open({
        id: crypto.randomUUID(), name: '', description: '', enabled: true, permissions: [], memberIds: [],
        revision: 0, directoryScope: 'self', directoryTeamIds: [],
      })}>新增角色</Button>
    </div>
    {!edit && errorBox}
    {notice && <Alert type="success" title={notice} showIcon closable onClose={() => setNotice('')}/>}
    <Card className="roles-table-card" styles={{ body: { padding: 0 } }}>
      <div className="roles-toolbar">
        <div><h2>角色列表</h2><span>{roles.length} 个角色 · {enabled} 个启用</span></div>
        <div className="roles-filters">
          <Input aria-label="搜索角色" placeholder="搜索角色名称或说明" allowClear value={query} onChange={e => setQuery(e.target.value)}/>
          <Select aria-label="按角色状态筛选" value={status} onChange={setStatus} options={[
            { value: 'all', label: '全部状态' }, { value: 'enabled', label: '已启用' }, { value: 'disabled', label: '已停用' },
          ]}/>
        </div>
      </div>
      <Table<Role> rowKey="id" loading={!data && !error} pagination={{ pageSize: 12, hideOnSinglePage: true, showSizeChanger: false }}
        dataSource={filtered} columns={[
          { title: '角色', render: (_, r) => <div className="role-name"><strong>{r.name}</strong>
            {r.description && <span>{r.description}</span>}</div> },
          { title: '操作授权', width: '18%', responsive: ['md'], render: (_, r) => r.permissions.length ? r.permissions.length + ' 项权限' : '业务岗位' },
          { title: '目录范围', width: '20%', responsive: ['md'], render: (_, r) => r.permissions.includes('directory.read')
            ? scopeLabels[r.directoryScope ?? 'self'] : '—' },
          { title: '成员', width: '12%', responsive: ['sm'], render: (_, r) => r.memberIds.length + ' 人' },
          { title: '状态', width: 74, render: (_, r) => <Tag color={r.enabled ? 'green' : 'default'}>{r.enabled ? '启用' : '停用'}</Tag> },
          { title: '操作', width: 114, render: (_, r) => <div className="settings-row-actions">
            <Button type="link" size="small" disabled={busy} aria-label={'编辑 ' + r.name} onClick={() => openExisting(r.id)}>编辑</Button>
            <Popconfirm title={'删除「' + r.name + '」？'} description="删除后，该角色授予的权限立即失效。"
              okText="删除" okButtonProps={{ danger: true }} cancelText="取消" onConfirm={() => remove(r)}>
              <Button type="link" danger size="small" disabled={busy} aria-label={'删除 ' + r.name}>删除</Button>
            </Popconfirm>
          </div> },
        ]}/>
    </Card>
    <RecordDrawer title={edit?.revision ? '编辑角色 · ' + (roles.find(r => r.id === edit.id)?.name ?? edit.name) : '新增角色'}
      open={!!edit} onClose={() => { if (!busy) setEdit(undefined) }} mask={{ closable: !busy }}
      footer={<div className="role-drawer-footer"><Button disabled={busy} onClick={() => setEdit(undefined)}>取消</Button>
        <Button type="primary" loading={busy} disabled={!edit?.name.trim() || customScopeMissing} onClick={save}>保存角色</Button></div>}>
      {edit && data && <>
        <RecordHeader title={edit.name || '审批角色'} status={edit.revision ? (edit.enabled ? '启用' : '停用') : '未保存'}/>
        {errorBox}
        <Form layout="horizontal" colon={false} disabled={busy}>
          <RecordSections sections={[
            {title:'基本信息',content:<><div className="record-form-grid">
            <Form.Item label="角色名称" htmlFor="role-name" required>
              <Input id="role-name" maxLength={80} placeholder="例如：受案审查员" value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })}/>
            </Form.Item>
            <Form.Item className="field-wide" label="职责说明" htmlFor="role-description">
              <Input.TextArea id="role-description" rows={4} maxLength={300} showCount placeholder="填写岗位职责和授权用途"
                value={edit.description ?? ''} onChange={e => setEdit({ ...edit, description: e.target.value })}/>
            </Form.Item>
            </div>
            <div className="switch-row role-status">
              <div><label htmlFor="role-enabled">启用角色</label><p>停用后，成员失去由此角色授予的权限与审批候选资格。</p></div>
              <Switch id="role-enabled" checked={edit.enabled} onChange={enabled => setEdit({ ...edit, enabled })}/>
            </div>
            </>},
            {title:'权限与范围',content:<>
            <Checkbox.Group className="permission-groups" value={edit.permissions}
              onChange={permissions => setEdit({
                ...edit, permissions: permissions as string[],
                ...(permissions.includes('directory.read') ? {} : { directoryScope: 'self', directoryTeamIds: [] }),
              })}>
              {operationGroups.map(group => <div className="role-permission-group" key={group.title}>
                <strong>{group.title}</strong><p>{group.detail}</p>
                <Space orientation="vertical">{group.keys.filter(key => data.operations[key]).map(key =>
                  <Checkbox key={key} value={key}>{data.operations[key]}</Checkbox>)}</Space>
              </div>)}
            </Checkbox.Group>
            {edit.permissions.includes('directory.read') && <div className="role-scope"><div className="record-form-grid">
              <Form.Item label="成员目录可见范围" htmlFor="role-directory-scope">
                <Select id="role-directory-scope" value={edit.directoryScope ?? 'self'} options={Object.entries(scopeLabels).map(([value, label]) => ({ value, label }))}
                  onChange={directoryScope => setEdit({ ...edit, directoryScope, directoryTeamIds: [] })}/>
              </Form.Item>
              {edit.directoryScope === 'custom' && <Form.Item required label="可见团队" htmlFor="role-directory-teams" extra="至少选择一个团队。">
                <Select id="role-directory-teams" mode="multiple" allowClear showSearch optionFilterProp="label" placeholder="请选择团队"
                  value={edit.directoryTeamIds ?? []} options={teams.map(team => ({ value: team.id, label: team.name }))}
                  onChange={directoryTeamIds => setEdit({ ...edit, directoryTeamIds })}/>
              </Form.Item>}
            </div></div>}
            </>},
            {title:'授权成员',content:<>
            <div className="role-member-tools">
              <Input aria-label="搜索成员" placeholder="按姓名或账号搜索" value={memberQuery} allowClear
                onChange={e => setMemberQuery(e.target.value)}/>
              <Checkbox checked={onlySelected} onChange={e => setOnlySelected(e.target.checked)}>只看已授权（{edit.memberIds.length}）</Checkbox>
            </div>
            <Table<Person> size="small" rowKey="id" scroll={{x:320}} pagination={{ pageSize: 8, hideOnSinglePage: true, showSizeChanger: false }}
              dataSource={filteredMembers} rowSelection={{ selectedRowKeys: edit.memberIds, preserveSelectedRowKeys: true,
                getCheckboxProps: () => ({ disabled: busy }),
                onChange: keys => setEdit({ ...edit, memberIds: keys.map(String) }) }}
              columns={[{ title: '姓名', render: (_, m) => <Space>{m.label}{!m.enabled && <Tag>停用</Tag>}</Space> },
                { title: '账号', dataIndex: 'username' }]}/>
            </>},
          ]}/>
        </Form>
      </>}
    </RecordDrawer>
  </section>
}
