import { useTableDensity } from '../TableDensity'
import { FilterBar } from '../FilterBar'
import { RecordDrawer, RecordSections } from '../demo/RecordLayout'
import { RecordHeader } from '../demo/RecordHeader'
import { useEffect, useState } from 'react'
import { Alert, Button, Form, Grid, Input, Popconfirm, Select, Space, Switch, Tag } from 'antd'
import { ProTable } from '@ant-design/pro-components'
import { PlusOutlined, SearchOutlined, UserOutlined } from '@ant-design/icons'
import './settings.css'
import { configApi, problem } from './api'
import { reconcileRoleSelection } from '../domain/roleMembership'

type Person = {
  id: string
  username: string
  displayName: string
  enabled: boolean
  revision: number
  departmentIds: string[]
  phone?: string
  roleIds?: string[] | null
  excludedRoleIds?: string[]
  accountRoleIds?: string[] | null
}

type EditPerson = Person & { password: string; originalRoleIds?: string[]; originalExcludedRoleIds?: string[]; originalAccountRoleIds?: string[] }
type RoleOption = { id: string; name: string; enabled: boolean }
export type PersonnelCatalog = { people: Person[]; departments: { id: string; name: string }[];
  roles?: RoleOption[]; accountRoles?: (RoleOption & { businessRoles: string[] })[] }

function roleIds(value: unknown): string[] | undefined {
  return Array.isArray(value) && value.every(id => typeof id === 'string') ? value : undefined
}

function normalizePerson(person: Person): Person {
  return { ...person, roleIds: roleIds(person.roleIds), excludedRoleIds: roleIds(person.excludedRoleIds), accountRoleIds: roleIds(person.accountRoleIds) }
}

export default function PeoplePanel({
  onSaved,
  embedded = false,
}: {
  onSaved: () => void
  embedded?: boolean
}) {
  const density = useTableDensity()
  const [data, setData] = useState<PersonnelCatalog>()
  const [edit, setEdit] = useState<EditPerson>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [query, setQuery] = useState('')
  const [department, setDepartment] = useState<string>()
  const [status, setStatus] = useState('all')
  const [role, setRole] = useState<string>()
  const [resetPassword, setResetPassword] = useState(false)

  async function load() {
    const catalog = await configApi<PersonnelCatalog>('people')
    setData({ ...catalog, people: catalog.people.map(normalizePerson) })
  }
  useEffect(() => {
    void load().catch((error) => setError(problem(error)))
  }, [])

  async function action(operation: () => Promise<void>) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await operation()
    } catch (error) {
      setError(problem(error))
    } finally {
      setBusy(false)
    }
  }

  function create() {
    setResetPassword(false)
    setError('')
    setNotice('')
    setEdit({
      id: crypto.randomUUID(),
      username: '',
      displayName: '',
      password: '',
      enabled: true,
      revision: 0,
      departmentIds: [],
      roleIds: Array.isArray(data?.roles) ? [] : undefined,
      excludedRoleIds: Array.isArray(data?.roles) ? [] : undefined,
      accountRoleIds: Array.isArray(data?.accountRoles) ? [] : undefined,
    })
  }

  async function open(id: string) {
    await action(async () => {
      const person = normalizePerson(await configApi<Person>('people/' + id))
      const business = Array.isArray(data?.roles) ? person.roleIds ?? undefined : undefined
      const accounts = Array.isArray(data?.accountRoles) ? person.accountRoleIds ?? undefined : undefined
      setEdit({ ...person, roleIds: business, accountRoleIds: accounts, originalRoleIds: business,
        originalExcludedRoleIds: person.excludedRoleIds, originalAccountRoleIds: accounts, password: '' })
      setResetPassword(false)
    })
  }

  async function save() {
    if (!edit) return
    await action(async () => {
      const { id, ...values } = edit
      await configApi('people/' + id, 'PUT', values)
      setEdit(undefined)
      setNotice('人员资料已保存。')
      onSaved()
      await load()
    })
  }

  async function remove(person: Person) {
    await action(async () => {
      await configApi('people/' + person.id + '?revision=' + person.revision, 'DELETE')
      setNotice('人员已删除。')
      onSaved()
      await load()
    })
  }

  const compact = Grid.useBreakpoint().sm === false
  const departments = data?.departments ?? []
  const people = data?.people ?? []
  const departmentOptions = departments.map((item) => ({ value: item.id, label: item.name }))
  const departmentNames = new Map(departments.map((item) => [item.id, item.name]))
  const roles = Array.isArray(data?.roles) ? data.roles : []
  const accountRoles = Array.isArray(data?.accountRoles) ? data.accountRoles : []
  const hasCatalog = Array.isArray(data?.roles) && Array.isArray(data?.accountRoles)
  const inherited = (person: Person) => accountRoles.filter(r => r.enabled && person.accountRoleIds?.includes(r.id)).flatMap(r => r.businessRoles)
  function selectedRoles(person: Person) {
    const defaults = new Set(inherited(person).filter(id => !person.excludedRoleIds?.includes(id)))
    return roles.filter(r => person.roleIds?.includes(r.id) || (r.enabled && defaults.has(r.id)))
  }
  const search = query.trim().toLowerCase()
  const filtered = people.filter(
    (person) =>
      (person.username.toLowerCase().includes(search) ||
        person.displayName.toLowerCase().includes(search)) &&
      (!department || person.departmentIds.includes(department)) &&
      (!role || selectedRoles(person).some(r => r.id === role)) &&
      (status === 'all' || person.enabled === (status === 'enabled')),
  )
  const errorBox = error && <Alert type="error" title={error} showIcon />
  const invalidPassword =
    edit && (!edit.revision || !!edit.password) && (edit.password.length < 8 || !edit.password.trim())

  const activeFilterCount = [department, role, status !== 'all'].filter(Boolean).length
  const filters = (
    <FilterBar activeCount={activeFilterCount} search={
      <Input
        className="settings-search"
        prefix={<SearchOutlined />}
        aria-label="搜索人员"
        placeholder="搜索姓名或账号"
        value={query}
        allowClear
        onChange={(e) => setQuery(e.target.value)}
      />}>
      <Select
        aria-label="按部门筛选"
        placeholder="全部部门"
        allowClear
        value={department}
        options={departmentOptions}
        onChange={setDepartment}
      />
      <Select aria-label="按角色筛选" placeholder="全部角色" disabled={!hasCatalog} allowClear value={role}
        options={roles.filter(r=>r.enabled).map(r => ({value:r.id,label:r.name}))} onChange={setRole} />
      <Select
        aria-label="按人员状态筛选"
        value={status}
        onChange={setStatus}
        options={[
          { value: 'all', label: '全部状态' },
          { value: 'enabled', label: '已启用' },
          { value: 'disabled', label: '已停用' },
        ]}
      />
      <Button
        type="link"
        disabled={!query && !department && !role && status === 'all'}
        onClick={() => {
          setQuery('')
          setDepartment(undefined)
          setRole(undefined)
          setStatus('all')
        }}
      >
        重置
      </Button>
    </FilterBar>
  )

  return (
    <section className="personnel-panel">
      {!embedded && <h1>人员管理</h1>}
      {!edit && errorBox}
      {!edit && data && !hasCatalog && <Alert type="info" showIcon title="当前服务未提供完整角色信息，请更新 API 后分配角色。" />}
      {notice && <Alert type="success" title={notice} showIcon closable onClose={() => setNotice('')} />}
      <ProTable<Person>
        className="settings-table"
        rowKey="id"
        search={false}
        size={density.size}
        headerTitle={
          <span className="settings-card-title">
            人员列表<small>{filtered.length} 人</small>
          </span>
        }
        toolBarRender={() => [
          <Button
            key="add"
            type="primary"
            icon={<PlusOutlined />}
            onClick={create}
            disabled={!data || busy}
          >
            新增人员
          </Button>,
          density.control,
        ]}
        options={false}
        toolbar={{ multipleLine: true, filter: filters }}
        dataSource={filtered}
        loading={!data && !error}
        scroll={compact ? undefined : { x: 590 }}
        pagination={{ defaultPageSize: 12, hideOnSinglePage: true, showSizeChanger: false }}
        columns={[
          {
            title: '姓名',
            dataIndex: 'displayName',
            render: (_, person) => (
              <span className="person-name">
                <span className="person-symbol">
                  <UserOutlined />
                </span>
                <span>
                  {person.displayName}
                  {compact && (
                    <small>
                      {[
                        person.username,
                        ...person.departmentIds.map((id) => departmentNames.get(id)).filter(Boolean),
                      ].join(' · ')}
                    </small>
                  )}
                </span>
              </span>
            ),
          },
          {
            title: '登录账号',
            dataIndex: 'username',
            responsive: ['sm'],
            render: (_, person) => <span className="account-name">{person.username}</span>,
          },
          {
            title: '部门 / 团队',
            key: 'departments',
            responsive: ['sm'],
            render: (_, person) =>
              person.departmentIds
                .map((id) => departmentNames.get(id))
                .filter(Boolean)
                .join('、') || '未分配',
          },
          {
            title: '办公电话', dataIndex: 'phone', responsive: ['lg'],
            render: (_,person) => person.phone ? <a href={'tel:' + person.phone}>{person.phone}</a> : '—',
          },
          {
            title: '担任角色', key: 'roles', responsive: ['md'],
            render: (_,person) => hasCatalog && person.roleIds && person.accountRoleIds ? selectedRoles(person).filter(r => r.enabled).map(r=>r.name).join('、') || '未分配' : '角色信息未提供',
          },
          {
            title: '状态',
            dataIndex: 'enabled',
            width: compact ? 54 : 88,
            render: (_, person) => (
              <Tag color={person.enabled ? 'green' : 'default'}>{person.enabled ? '启用' : '停用'}</Tag>
            ),
          },
          {
            title: '操作',
            key: 'actions',
            width: compact ? 84 : 114,
            render: (_, person) => (
              <Space size={12} className="person-actions">
                <Button
                  type="link"
                  size="small"
                  disabled={busy}
                  aria-label={'编辑 ' + person.displayName}
                  onClick={() => open(person.id)}
                >
                  编辑
                </Button>
                <Popconfirm
                  title={'删除「' + person.displayName + '」？'}
                  description="该账号将无法继续登录，已登录会话也会失效。"
                  okText="删除"
                  okButtonProps={{ danger: true }}
                  cancelText="取消"
                  onConfirm={() => remove(person)}
                >
                  <Button
                    type="link"
                    danger
                    size="small"
                    disabled={busy}
                    aria-label={'删除 ' + person.displayName}
                  >
                    删除
                  </Button>
                </Popconfirm>
              </Space>
            ),
          },
        ]}
      />
      <RecordDrawer
        title={edit?.revision ? '编辑人员' : '新增人员'}
        open={!!edit}
        onClose={() => {
          if (!busy) setEdit(undefined)
        }}
        mask={{ closable: !busy }}
        footer={
          <div className="person-drawer-footer">
            <Button disabled={busy} onClick={() => setEdit(undefined)}>
              取消
            </Button>
            <Button
              type="primary"
              loading={busy}
              disabled={!edit?.username.trim() || !edit.displayName.trim() || invalidPassword}
              onClick={save}
            >
              保存人员
            </Button>
          </div>
        }
      >
        {edit && (
          <Form layout="horizontal" colon={false} disabled={busy}>
            <RecordHeader title={edit.displayName || '人员资料'} status={edit.revision ? (edit.enabled ? '启用' : '停用') : '未保存'} ownerLabel="登录账号" owner={edit.username}/>
            {errorBox}
            <RecordSections sections={[{title:'人员与组织',content:<div className="record-form-grid">
                <Form.Item label="姓名" htmlFor="person-name" required>
                  <Input id="person-name" maxLength={80} value={edit.displayName}
                    onChange={e => setEdit({ ...edit, displayName: e.target.value })}/>
                </Form.Item>
                <Form.Item label="办公电话" htmlFor="person-phone">
                  <Input id="person-phone" type="tel" maxLength={48} value={edit.phone || ''}
                    onChange={e => setEdit({ ...edit, phone: e.target.value })}/>
                </Form.Item>
                <Form.Item className="field-wide" label="部门 / 办案团队" htmlFor="person-departments">
                  <Select id="person-departments" mode="multiple" allowClear showSearch optionFilterProp="label"
                    placeholder="请选择部门" options={departmentOptions} value={edit.departmentIds}
                    onChange={departmentIds => setEdit({ ...edit, departmentIds })}/>
                </Form.Item>
                <Form.Item className="field-wide" label="业务角色" htmlFor="person-roles">
                  <Select id="person-roles" mode="multiple" allowClear showSearch optionFilterProp="label"
                    disabled={busy || !edit.roleIds} placeholder={edit.roleIds ? "选择业务角色，可多选" : "当前接口未返回业务角色"} value={edit.roleIds && selectedRoles(edit).map(r => r.id)}
                    options={roles.filter(r => r.enabled || edit.roleIds?.includes(r.id)).map(r => ({
                      value: r.id, label: r.name,
                    }))}
                    onChange={selected => {
                      const enabledIds = new Set(roles.filter(r => r.enabled).map(r => r.id))
                      const next = reconcileRoleSelection(selected, edit.roleIds ?? [], inherited(edit).filter(id => enabledIds.has(id)), edit.excludedRoleIds ?? [])
                      setEdit({ ...edit, roleIds: next.direct, excludedRoleIds: next.excluded })
                    }}/>
                </Form.Item>
              </div>},{title:'登录与安全',content:<div className="record-form-grid">
                <Form.Item className="field-wide" label="审批与配置角色" htmlFor="person-account-roles">
                  <Select id="person-account-roles" mode="multiple" allowClear showSearch optionFilterProp="label"
                    disabled={busy || !edit.accountRoleIds} placeholder={edit.accountRoleIds ? "选择审批与配置角色，可多选" : "当前接口未返回审批与配置角色"} value={edit.accountRoleIds}
                    options={accountRoles.filter(r => r.enabled || edit.accountRoleIds?.includes(r.id))
                      .map(r => ({ value: r.id, label: r.name }))}
                    onChange={accountRoleIds => setEdit({ ...edit, accountRoleIds })}/>
                </Form.Item>
                <Form.Item label="登录账号" htmlFor="person-username" required>
                  <Input id="person-username" maxLength={128} value={edit.username}
                    onChange={e => setEdit({ ...edit, username: e.target.value })}/>
                </Form.Item>
                <Form.Item label="账号状态" htmlFor="person-enabled">
                  <Space><Switch id="person-enabled" aria-label="启用账号" checked={edit.enabled}
                    onChange={enabled => setEdit({ ...edit, enabled })}/>{edit.enabled ? '启用' : '停用'}</Space>
                </Form.Item>
                {!!edit.revision && <div className="password-command field-wide">
                  <Button type="link" aria-expanded={resetPassword} onClick={() => {
                    setResetPassword(!resetPassword)
                    if (resetPassword) setEdit({ ...edit, password: '' })
                  }}>{resetPassword ? '取消重设密码' : '重设登录密码'}</Button>
                </div>}
                {(!edit.revision || resetPassword) && <Form.Item className="field-wide"
                  label={edit.revision ? '新登录密码' : '初始登录密码'} htmlFor="person-password"
                  required={!edit.revision} extra="至少输入 8 个字符。"
                  validateStatus={edit.password && invalidPassword ? 'error' : undefined}>
                  <Input.Password id="person-password" autoComplete="new-password" maxLength={1024}
                    value={edit.password} onChange={e => setEdit({ ...edit, password: e.target.value })}/>
                </Form.Item>}
              </div>}]}/>
          </Form>
        )}
      </RecordDrawer>
    </section>
  )
}
