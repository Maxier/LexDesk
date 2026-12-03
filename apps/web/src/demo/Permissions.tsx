import { CheckOutlined, FileTextOutlined, FolderOutlined, MinusOutlined } from '@ant-design/icons'
import { Card, Collapse, Descriptions, Grid, Select, Space, Table, Tag } from 'antd'
import { useState } from 'react'
import { actions, groups, list, pages } from './catalog'
import { useDemo } from './context'
import { access, allowed, get, has, label, of } from './model'
import { SettingsDirectory } from './SettingsDirectory'

const menuTree = groups.map((group) => ({
  key: group.id + '-group',
  title: group.name,
  selectable: false,
  icon: <FolderOutlined />,
  children: group.pages.map((menu) => ({ key: menu.key, title: menu.title, icon: <FileTextOutlined /> })),
}))

export function Permissions() {
  const compact = Grid.useBreakpoint().sm === false
  const { s, p } = useDemo()
  const [key, setKey] = useState('intake')
  const [person, setPerson] = useState(p.id)
  const user = get(s, person) || p
  const grants = access(s, user)
  const canEnter = grants.menus.has(key)
  const operations = actions.filter((action) => allowed(s, user, key, action))
  const enabled = of(s, 'people').filter((r) => r.status === '启用')
  const roles = of(s, 'roles')
    .filter((r) => r.status === '启用' && has(r.data.menus, key))
    .map((r) => {
      const pageOps: Record<string, string[]> = JSON.parse(r.data.pageOps || '{}')
      const effective = list(r.data.actions).filter((op) => !pageOps[key] || pageOps[key].includes(op))
      return { id: r.id, name: r.title, scope: r.data.scope, effective }
    })
  return (
    <div className="settings-split">
      <SettingsDirectory
        title="权限目录"
        placeholder="搜索模块或页面"
        nodes={menuTree}
        value={key}
        onChange={setKey}
        initialExpanded={['cases-group']}
      />
      <div className="settings-detail-column">
        <Card
          className="settings-panel"
          title={
            <span className="settings-card-title">
              {pages[key]}
              <span className="settings-title-divider" />
              角色授权
            </span>
          }
        >
          <Table
            className="permission-matrix"
            size="middle"
            rowKey="id"
            pagination={false}
            dataSource={roles}
            scroll={{ x: compact ? 270 : 470 }}
            locale={{ emptyText: '此页面尚未授权给任何角色' }}
            columns={[
              {
                title: '角色',
                dataIndex: 'name',
                width: compact ? 96 : 142,
                render: (_, row) => (
                  <span>
                    {row.name}
                    {compact && <small className="role-scope">{row.scope}</small>}
                  </span>
                ),
              },
              { title: '数据范围', dataIndex: 'scope', width: 128, responsive: ['sm'] },
              ...actions.map((op) => ({
                title: op,
                key: op,
                width: compact ? 42 : 66,
                align: 'center' as const,
                render: (_: unknown, row: (typeof roles)[number]) =>
                  row.effective.includes(op) ? (
                    <span
                      className="permission-yes"
                      role="img"
                      aria-label={'允许' + op}
                      title={'允许' + op}
                    >
                      <CheckOutlined />
                    </span>
                  ) : (
                    <span
                      className="permission-no"
                      role="img"
                      aria-label={'未授予' + op}
                      title={'未授予' + op}
                    >
                      <MinusOutlined />
                    </span>
                  ),
              })),
            ]}
          />
        </Card>
        <Card
          className="settings-panel"
          title="人员权限预览"
          extra={
            <Select
              aria-label="选择预览人员"
              className="preview-person"
              showSearch={{ optionFilterProp: 'label' }}
              value={user.id}
              onChange={setPerson}
              options={enabled.map((r) => ({ value: r.id, label: r.title }))}
            />
          }
        >
          <Descriptions className="person-grants" size="small" colon={false} column={{ xs: 1, sm: 2 }}>
            <Descriptions.Item label="担任角色">
              {list(user.data.roles)
                .map((id) => label(s, id))
                .join('、') || '未分配'}
            </Descriptions.Item>
            <Descriptions.Item label="数据范围">
              {grants.all ? '全所' : grants.team ? '所在团队' : '本人及获授权案件'}
            </Descriptions.Item>
            <Descriptions.Item label="当前页面">
              <Tag color={canEnter ? 'blue' : 'default'}>{canEnter ? '已授权' : '未授权'}</Tag>
            </Descriptions.Item>
            <Descriptions.Item label="可用操作">
              {operations.length ? operations.join('、') : canEnter ? '仅查看' : '无'}
            </Descriptions.Item>
          </Descriptions>
          <Collapse
            ghost
            className="accessible-menus"
            items={[
              {
                key: 'menus',
                label: '可访问菜单（' + grants.menus.size + '）',
                children: (
                  <dl className="menus-by-module">
                    {groups.map((group) => {
                      const visible = group.pages.filter((menu) => grants.menus.has(menu.key))
                      return visible.length ? (
                        <div key={group.id}>
                          <dt>{group.name}</dt>
                          <dd>
                            <Space wrap size={[4, 4]}>
                              {visible.map((menu) => (
                                <Tag key={menu.key}>{menu.title}</Tag>
                              ))}
                            </Space>
                          </dd>
                        </div>
                      ) : null
                    })}
                  </dl>
                ),
              },
            ]}
          />
        </Card>
      </div>
    </div>
  )
}
