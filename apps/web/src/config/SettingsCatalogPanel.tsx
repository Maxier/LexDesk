import { useEffect, useState } from 'react'
import { Alert, Card, Table } from 'antd'
import { configApi, problem } from './api'
import type { PersonnelCatalog } from './PeoplePanel'
import type { RoleCatalog } from './RolesPanel'

type CatalogRow = { id: string; name: string; code?: string; count: number }

export default function SettingsCatalogPanel({ kind }: { kind: 'departments' | 'permissions' }) {
  const [rows, setRows] = useState<CatalogRow[]>()
  const [error, setError] = useState('')
  const departments = kind === 'departments'
  const title = departments ? '部门管理' : '权限管理'

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const result = departments
          ? await configApi<PersonnelCatalog>('people').then(({ people, departments }) =>
            departments.map(department => ({ ...department, count: people.filter(person => person.departmentIds.includes(department.id)).length })))
          : await configApi<RoleCatalog>('roles').then(({ roles, operations }) =>
            Object.entries(operations).map(([code, name]) => ({ id: code, name, code, count: roles.filter(role => role.permissions.includes(code)).length })))
        if (!cancelled) setRows(result)
      } catch (error) {
        if (!cancelled) setError(problem(error))
      }
    }
    void load()
    return () => { cancelled = true }
  }, [departments])

  return <section className="config-page">
    <div className="page-title"><div><h1>{title}</h1>
      <p>{departments ? '查看本所部门及人员分布。' : '查看系统权限及已授权的角色数量。'}</p></div></div>
    {error && <Alert type="error" title={error} showIcon/>}
    <Card className="roles-table-card" styles={{ body: { padding: 0 } }}>
      <Table<CatalogRow> rowKey="id" dataSource={rows} loading={!rows && !error}
        pagination={{ pageSize: 12, hideOnSinglePage: true, showSizeChanger: false }} columns={[
          { title: departments ? '部门名称' : '权限名称', render: (_, row) => <div className="role-name">
            <strong>{row.name}</strong>{row.code && <span>{row.code}</span>}
          </div> },
          { title: departments ? '人员数' : '已授权角色数', dataIndex: 'count', width: 145 },
        ]}/>
    </Card>
  </section>
}
