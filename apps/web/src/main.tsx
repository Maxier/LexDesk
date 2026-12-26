import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { AppearanceProvider, ThemeMenu } from './Appearance'
import ReleaseNotice from './ReleaseNotice'
import { useWorkspaceEvents } from './useWorkspaceEvents'
import { WorkspaceToolbar, WorkspaceSkipLink, WorkspaceStart } from './WorkspaceToolbar'
import { Badge, Button, Card, Grid, Layout, Menu } from 'antd'
import { BankOutlined } from '@ant-design/icons'
import type { MenuProps } from 'antd'
import './style.css'
import { Session, type Profile } from './auth/Session'
const RolesPanel = lazy(() => import('./config/RolesPanel'))
const DirectoryPanel = lazy(() => import('./config/DirectoryPanel'))
const FlowPanel = lazy(() => import('./config/FlowPanel'))
const PeoplePanel = lazy(() => import('./config/PeoplePanel'))
const SettingsCatalogPanel = lazy(() => import('./config/SettingsCatalogPanel'))

type Health = { api: boolean; database: boolean | null; checkedAt: Date }

async function checkHealth(signal: AbortSignal): Promise<Health> {
  const response = await fetch('/api/health/ready', { signal, cache: 'no-store' })
  const body = await response.json()
  if ((response.status === 200 && body.database === 'connected') ||
      (response.status === 503 && body.database === 'unavailable')) {
    return { api: true, database: response.ok, checkedAt: new Date(body.checkedAt) }
  }
  throw new Error('无法读取服务状态')
}

function Workbench({ user, logout, busy }: { user: Profile; logout: (allDevices?:boolean) => Promise<void>; busy: boolean }) {
  const [page,setPage] = useState('home')
  const compact = Grid.useBreakpoint().sm === false
  const dirtyFlow = useRef(false)
  function mayLeaveFlow() {
    return !dirtyFlow.current || window.confirm('放弃尚未保存的流程更改？')
  }
  const [permissions,setPermissions] = useState<string[]>(user.permissions ?? [])
  async function refreshPermissions(signal?: AbortSignal) {
    const response = await fetch('/api/auth/me',{cache:'no-store', signal})
    if (response.status === 401) { window.location.reload(); return }
    if (response.ok) setPermissions((await response.json()).permissions ?? [])
  }
  useWorkspaceEvents(user.id, busy || page === 'flows', refreshPermissions)
  const canManageSettings = permissions.includes('roles.manage')
  const pages = [
    { key: 'home', label: '工作台' },
    ...(permissions.some(p => p.startsWith('flows.')) ? [{ key: 'flows', label: '流程设计' }] : []),
  ]
  const settingsPages = [
    ...(canManageSettings ? [
      { key: 'people', label: '人员管理' },
      { key: 'departments', label: '部门管理' },
      { key: 'roles', label: '角色管理' },
      { key: 'permissions', label: '权限管理' },
    ] : []),
    ...(permissions.includes('directory.read') ? [{ key: 'directory', label: '成员目录' }] : []),
  ]
  const active = [...pages, ...settingsPages].some(p => p.key === page) ? page : 'home'
  const menuItems: MenuProps['items'] = [
    ...pages,
    ...(settingsPages.length ? [{ key: 'settings', label: '系统设置', children: settingsPages }] : []),
  ]
  const [health, setHealth] = useState<Health | null>(null)
  const [checking, setChecking] = useState(true)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])
    checkHealth(signal)
      .then(setHealth)
      .catch(() => {
        if (!controller.signal.aborted) setHealth({ api: false, database: null, checkedAt: new Date() })
      })
      .finally(() => { if (!controller.signal.aborted) setChecking(false) })
    return () => controller.abort()
  }, [attempt])

  return <Layout className="shell">
    <WorkspaceSkipLink />
    <ReleaseNotice />
    <Layout.Sider width={compact ? '100%' : 200} className="sidebar">
      <div className="brand"><BankOutlined aria-hidden="true" />LexDesk</div>
      <nav aria-label="主导航">
        <Menu mode={compact ? 'horizontal' : 'inline'} triggerSubMenuAction="click"
          items={menuItems} selectedKeys={[active]}
          onClick={({ key }) => { if (key !== active && mayLeaveFlow()) setPage(key) }}/>
      </nav>
    </Layout.Sider>
    <Layout>
      <Layout.Content>
        <WorkspaceToolbar>
          <div className="session-user workspace-account" role="group" aria-label="个人工具"><ThemeMenu /><strong>{user.displayName}</strong>
            {user.teams.length > 0 && <span className="user-team">{user.teams.join('、')}</span>}
            <Button size="small" loading={busy} onClick={() => { if (mayLeaveFlow()) void logout() }}>退出登录</Button>
          </div>
        </WorkspaceToolbar>
      <WorkspaceStart title={[...pages, ...settingsPages].find(item => item.key === active)!.label} />
      <Suspense key={active} fallback={<p>加载中…</p>}>
      <div className="workspace-view">
      {active==='home' ? <section><h1>工作台</h1>
        <Card title="系统连接" extra={<Button loading={checking} onClick={() => {
          setChecking(true)
          setAttempt(value => value + 1)
        }}>重新检测</Button>}>
          <div aria-live="polite" aria-busy={checking}>
            <div className="row"><span>应用服务</span><Badge
              status={checking ? 'processing' : health?.api ? 'success' : 'error'}
              text={checking ? '检测中' : health?.api ? '已连接' : '连接失败'} /></div>
            <div className="row"><span>业务数据库</span><Badge
              status={checking || health?.database == null ? 'default' : health.database ? 'success' : 'error'}
              text={checking ? '检测中' : health?.database == null ? '状态未知' : health.database ? '已连接' : '连接失败'} /></div>
            {health && <p className="checked">上次检测　{health.checkedAt.toLocaleTimeString('zh-CN')}</p>}
          </div>
        </Card>
      </section> : <>
        {active === 'directory' && <DirectoryPanel/>}
        {active === 'roles' && <RolesPanel onSaved={() => void refreshPermissions().catch(() => {})}/>}
        {active === 'people' && <PeoplePanel onSaved={() => void refreshPermissions().catch(() => {})}/>}
        {(active === 'departments' || active === 'permissions') && <SettingsCatalogPanel key={active} kind={active}/>}
        {active === 'flows' && <FlowPanel permissions={permissions} dirtyRef={dirtyFlow}/>}
      </>}
      </div>
      </Suspense>
      </Layout.Content>
    </Layout>
  </Layout>
}

createRoot(document.getElementById('root')!).render(
  <AppearanceProvider>
    <Session>{(user, logout, busy) => <Workbench user={user} logout={logout} busy={busy} />}</Session>
  </AppearanceProvider>,
)
