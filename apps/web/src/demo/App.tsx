import {
  ApartmentOutlined,
  AuditOutlined,
  BankOutlined,
  BarChartOutlined,
  BellOutlined,
  BookOutlined,
  CheckOutlined,
  DashboardOutlined,
  DownOutlined,
  FileProtectOutlined,
  FolderOpenOutlined,
  MenuOutlined,
  ReloadOutlined,
  SearchOutlined,
  SettingOutlined,
  SolutionOutlined,
  TeamOutlined,
  WalletOutlined,
} from '@ant-design/icons'
import { PageContainer, ProLayout } from '@ant-design/pro-components'
import {
  App as AntApp,
  Avatar,
  Badge,
  Button,
  theme,
  Empty,
  Grid,
  Input,
  type InputRef,
  Modal,
  Result,
  Skeleton,
  Tooltip,
  Tabs,
} from 'antd'
import dayjs from 'dayjs'
import 'dayjs/locale/zh-cn'
import { lazy, Suspense, useCallback, useEffect, useState, useRef } from 'react'
import { groups, list, pages, type Data, type Row, type Store } from './catalog'
import { DemoContext } from './context'
import './demo.css'
import { AppearanceProvider, ThemeMenu, useAppearance } from '../Appearance'
import { WorkspaceToolbar } from '../WorkspaceToolbar'
import { OverlayPresence } from '../interaction'
import { DesignerLayout } from '../config/DesignerToolbar'
import '../config/settings.css'
import type { EditorState } from './fields'
import { Home } from './Home'
import { access, allowed, canSee, get, label, of, UnstaffedApproval } from './model'
import { noticeRows } from './presentation'
import { seed } from './seed'
import { Walkthrough } from './Walkthrough'
import { Session } from '../auth/Session'
import { ApiError, fetchWorkspace, postCommand, previewApproval, type LiveView } from './live'
import { ApprovalTimeline } from './ApprovalTimeline'
import type { SubmissionPlan } from '../domain/approvalPlan'
import type { Command } from '../domain/workspace'
const RolesPanel = lazy(() => import('../config/RolesPanel'))
const LaunchPage = lazy(() => import('./LaunchPage'))
const OfficeTools = lazy(() => import('../tools/OfficeTools'))
const ProjectWorkspace = lazy(() => import('./ProjectWorkspace'))
const SealLibrary = lazy(() => import('./SealLibrary'))
const FormDesigner = lazy(() => import('../config/FormDesigner'))
const FlowCatalogPage = lazy(() => import('./FlowCatalogPage'))
const PeoplePanel = lazy(() => import('../config/PeoplePanel'))
const Conflicts = lazy(() => import('./Conflicts').then((m) => ({ default: m.Conflicts })))
const Detail = lazy(() => import('./Detail').then((m) => ({ default: m.Detail })))
const ActionDialog = lazy(() => import('./Detail').then((m) => ({ default: m.ActionDialog })))
const Editor = lazy(() => import('./fields').then((m) => ({ default: m.Editor })))
const Ledger = lazy(() => import('./Ledger').then((m) => ({ default: m.Ledger })))
const Messages = lazy(() => import('./Ledger').then((m) => ({ default: m.Messages })))
const Permissions = lazy(() => import('./Permissions').then((m) => ({ default: m.Permissions })))
const Reports = lazy(() => import('./Reports').then((m) => ({ default: m.Reports })))
dayjs.locale('zh-cn')
const KEY = 'lexdesk.pro.demo.v1',
  IDENTITY = 'lexdesk.pro.user'
function load() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null')
    if ([1,2,3].includes(v?.version) && Array.isArray(v.rows)) {
      const store = v as Store
      if (store.version === 1) {
        for (const role of store.rows.filter(r => r.kind === 'roles')) {
          const menus = list(role.data.menus)
          if (menus.includes('home') && !menus.includes('tools')) role.data.menus = [...menus, 'tools'].join('、')
        }
        store.version = 2
      }
      if(store.version===2){
        for(const role of store.rows.filter(r=>r.kind==='roles' && ['director','lawyer','lead','reviewer','assistant'].includes(r.id))){
          const keys=list(role.data.menus)
          if(!keys.includes('cases'))continue
          role.data.menus=[...new Set([...keys,'projects','projectTasks','projectStats'])].join('、')
          const matrix=JSON.parse(role.data.pageOps || '{}');if(matrix.cases)for(const key of ['projects','projectTasks','projectStats'])matrix[key] ||= matrix.cases
          role.data.pageOps=JSON.stringify(matrix)
        }
        store.version=3
      }
      return store
    }
  } catch {}
  return seed()
}
const icons = {
  work: DashboardOutlined,
  cases: FolderOpenOutlined,
  projects: ApartmentOutlined,
  clients: TeamOutlined,
  approval: AuditOutlined,
  letters: FileProtectOutlined,
  finance: WalletOutlined,
  archives: BookOutlined,
  office: ApartmentOutlined,
  reports: BarChartOutlined,
  settings: SettingOutlined,
}
function path(page: string, params?: Data) {
  const g = groups.find((g) => g.pages.some((p) => p.key === page))
  const qs = new URLSearchParams(params).toString()
  return '/' + (g?.id || 'work') + '/' + page + (qs ? '?' + qs : '')
}
type LiveSession = { initial: LiveView; id: string; logout: () => Promise<void>; accounts: boolean; permissions: string[] }
function Shell({ live }: { live?: LiveSession }) {
  const { dark, material } = useAppearance()
  const { token } = theme.useToken()
  const [remote, setRemote] = useState(live?.initial)
  const dirtyFlow = useRef(false)
  const searchField = useRef<InputRef>(null)
  const resultList = useRef<HTMLDivElement>(null)
  const writing = useRef(false)
  const pending = useRef<{ signature: string; id: string } | undefined>(undefined)
  async function refresh() {
    const updated = await fetchWorkspace()
    setRemote(updated)
    setStore(updated.store)
  }
  const { message, modal } = AntApp.useApp(),
    screens = Grid.useBreakpoint(),
    mobile = screens.md === false
  const [toolbarHost, setToolbarHost] = useState<HTMLDivElement | null>(null)
  const [navCollapsed, setNavCollapsed] = useState(() => window.matchMedia('(max-width: 991px)').matches)
  const [cockpitCollapsed, setCockpitCollapsed] = useState(true)
  const [editorNavCollapsed, setEditorNavCollapsed] = useState<boolean | null>(null)
  const editingLayout = editorNavCollapsed !== null
  const setEditingLayout = useCallback((open: boolean) => setEditorNavCollapsed(open ? true : null), [])
  const menuCollapsed = editorNavCollapsed ?? (material === 'cockpit' ? cockpitCollapsed : navCollapsed)
  const setMenuCollapsed = editingLayout ? setEditorNavCollapsed : material === 'cockpit' ? setCockpitCollapsed : setNavCollapsed
  const [s, setStore] = useState(() => live?.initial.store ?? load()),
    [pid, setPerson] = useState(() => live?.id || localStorage.getItem(IDENTITY) || 'p1'),
    [hash, setHash] = useState(window.location.hash),
    [editor, setEditor] = useState<EditorState & { session: number }>(),
    [detail, setDetail] = useState(''),
    [action, setAction] = useState<{ id: string; name: string }>(),
    [identity, setIdentity] = useState(false),
    [guide, setGuide] = useState(false),
    [search, setSearch] = useState(false),
    [word, setWord] = useState(''),
    [resultIndex, setResultIndex] = useState(-1),
    [identityQ, setIdentityQ] = useState('')
  const editorSession = useRef(0)
  const p =
      get(s, pid)?.status === '启用' ? get(s, pid)! : of(s, 'people').find((x) => x.status === '启用')!,
    auth = access(s, p)
  const [location, qs] = hash.replace(/^#/, '').split('?'),
    page = location?.split('/').filter(Boolean).at(-1) || 'home',
    query = new URLSearchParams(qs),
    group = groups.find((g) => g.pages.some((x) => x.key === page))
  const people = of(s, 'people').filter((x) => x.status === '启用')
  useEffect(() => {
    const nav = () => {
      setHash(window.location.hash)
      setEditor(undefined)
      setDetail('')
      setAction(undefined)
    }
    const sync = (e: StorageEvent) => {
      if (!live && e.key === KEY) setStore(load())
    }
    window.addEventListener('hashchange', nav)
    window.addEventListener('storage', sync)
    const shortcut = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        if (e.repeat) return
        setWord('')
        setResultIndex(-1)
        setSearch((v) => !v)
      }
    }
    window.addEventListener('keydown', shortcut)
    if (!live && !localStorage.getItem(KEY))
      try {
        localStorage.setItem(KEY, JSON.stringify(s))
      } catch {
        void message.error('浏览器存储不可用，无法保存演示进度')
      }
    return () => {
      window.removeEventListener('hashchange', nav)
      window.removeEventListener('storage', sync)
      window.removeEventListener('keydown', shortcut)
    }
  }, [])
  useEffect(() => {
    if (!live || editor || action) return
    let active = true
    async function poll() {
      if (document.hidden || writing.current) return
      try {
        const update = await fetchWorkspace()
        if (active && !writing.current && update.revision !== remote?.revision) {
          setRemote(update)
          setStore(update.store)
        }
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) window.location.reload()
      }
    }
    const interval = window.setInterval(poll, 15000)
    return () => {
      active = false
      window.clearInterval(interval)
    }
  }, [live, editor, action, detail, remote])
  function go(key: string, params?: Data) {
    if (dirtyFlow.current && !window.confirm('放弃尚未保存的更改？')) return
    window.location.hash = path(key, params)
    setSearch(false)
    setDetail('')
    setEditor(undefined)
    setAction(undefined)
  }
  async function commit(fn: (draft: Store, user: Row) => void, success: string, command: Command) {
    async function confirmPlan(plan:SubmissionPlan) {
      const blocked=plan.nodes.some(step=>!step.people.length)
      const options={title:'发起前核对审批流程',width:560,
        styles:{body:{maxHeight:'65vh',overflowY:'auto' as const}},
        content:<ApprovalTimeline plan={plan}/>}
      if (blocked) {
        await modal.error({...options,okText:'返回修改'})
        return false
      }
      return await modal.confirm({...options,icon:null,okText:'确认发起',cancelText:'返回修改'})
    }
    if (live && remote) {
      if (writing.current) return false
      writing.current = true
      try {
        const recordKind = get(s, command.id || '')?.kind
        const moduleFor = (kind?: string) => groups.find((g) => g.pages.some((q) => q.key === kind))?.id
        let dest = moduleFor(recordKind) || group?.id
        if (command.type === 'read') dest = 'work'
        if (command.type === 'project') dest = 'projects'
        if (command.type === 'check' || recordKind === 'checks') dest = 'cases'
        if (recordKind === 'applications') dest = 'approval'
        if (command.type === 'save') dest = moduleFor(command.kind)
        if (recordKind === 'tasks') dest = 'approval'
        if (['登记收押', '登记减免','收取归档保证金'].includes(command.action || '')) dest = 'finance'
        const signature = JSON.stringify([dest, command])
        if (pending.current?.signature !== signature) {
          if (command.send || command.type==='launch' || command.action==='提交审批' ||
            (command.type==='project' && ['提交立项','申请签发','申请变更','重提变更','新增报销','申请结项'].includes(command.action || ''))) {
            const plan=await previewApproval(dest || '',command)
            if (plan && !await confirmPlan(plan)) return false
          }
          pending.current = { signature, id: crypto.randomUUID() }
        }
        await postCommand(dest || '', remote.revision, pending.current.id, command)
        await refresh()
        pending.current = undefined
        if (success) void message.success(success)
        return true
      } catch (e) {
        if (e instanceof ApiError) {
          pending.current = undefined
          if (e.status === 409) await refresh()
        }
        void message.error((e as Error).message)
        return false
      } finally {
        writing.current = false
      }
    }
    try {
      const draft = structuredClone(load()),
        user = get(draft, p.id)
      if (!user || user.status !== '启用') throw Error('当前人员已停用，请切换身份')
      fn(draft, user)
      const submitted=of(draft,'tasks').find(t=>t.data.approvalPlan &&
        ['提交','补正重提'].includes(t.history.at(-1)?.action || '') &&
        t.history.length!==(get(s,t.id)?.history.length || 0))
      if (submitted && !await confirmPlan(JSON.parse(submitted.data.approvalPlan))) return false
      localStorage.setItem(KEY, JSON.stringify(draft))
      setStore(draft)
      if (success) void message.success(success)
      return true
    } catch (e) {
      if (e instanceof UnstaffedApproval) await confirmPlan(e.approvalPlan)
      else void message.error((e as Error).message || '保存失败，输入已保留')
      return false
    }
  }
  async function syncListedRecord(r: Row) {
    const cached = get(s,r.id)
    if (!live || (cached && cached.status === r.status && cached.history.length === r.history.length)) return s
    const location = window.location.hash
    try {
      const updated = await fetchWorkspace()
      if (window.location.hash !== location) return
      setRemote(updated)
      setStore(updated.store)
      if (get(updated.store,r.id)) return updated.store
      void message.warning('该记录已更新或已移出当前权限范围')
    } catch (error) { void message.error((error as Error).message) }
  }
  async function open(r: Row) {
    const store = await syncListedRecord(r)
    if (!store) return
    if (!canSee(store, get(store,p.id) || p, get(store,r.id) || r) && !(r.kind === 'tasks' && auth.menus.has('exceptions'))) {
      void message.warning('当前身份未获该记录授权')
      return
    }
    if (r.kind.startsWith('project')) { go(auth.menus.has('projects') ? 'projects' : auth.menus.has('projectTasks') ? 'projectTasks' : 'projectStats',{id:r.data.projectId || r.id}); return }
    setDetail(r.id)
    setSearch(false)
  }
  function edit(kind: string, row?: Row, defaults?: Data) {
    if (!allowed(s, p, kind, '编辑')) {
      void message.warning('当前身份没有编辑权限')
      return
    }
    setEditor({ kind, row, defaults, session: ++editorSession.current })
  }
  async function act(r: Row, name: string) {
    const store = await syncListedRecord(r)
    if (!store) return
    r = get(store,r.id) || r
    if (name === '删除' && r.kind === 'tasks' && get(store,r.data.source)?.kind === 'applications') r = get(store,r.data.source)!
    if (name === '编辑' || (live && name === '提交审批' && r.kind === 'intake')) edit(r.kind, r)
    else setAction({ id: r.id, name })
  }
  function switchTo(id: string) {
    setPerson(id)
    localStorage.setItem(IDENTITY, id)
    setIdentity(false)
    setDetail('')
    setEditor(undefined)
    setAction(undefined)
    go('home')
    void message.success('已切换至' + label(s, id))
  }
  function reset() {
    modal.confirm({
      title: '重置本浏览器的演示数据？',
      content: '本轮新增及修改的演示记录将清除，恢复初始样本。',
      okText: '重置演示',
      cancelText: '取消',
      onOk: async () => {
        const { clearDemoFiles } = await import('./fields')
        await clearDemoFiles()
        const fresh = seed()
        localStorage.setItem(KEY, JSON.stringify(fresh))
        setStore(fresh)
        setPerson('p1')
        localStorage.setItem(IDENTITY, 'p1')
        setIdentity(false)
        go('home')
        void message.success('已恢复示例数据')
      },
    })
  }
  const routes = groups
    .map((g) => {
      const Icon = icons[g.id as keyof typeof icons]
      return {
        path: '/' + g.id,
        name: g.name,
        icon: <Icon />,
        children: g.pages
          .filter((page) => auth.menus.has(page.key))
          .map((q) => ({ path: path(q.key), name: q.title })),
      }
    })
    .filter((g) => g.children.length)
  const unread = noticeRows(s, p).filter((x) => !list(x.data.readers).includes(p.id)).length
  const navSearch = Object.entries(pages)
    .filter(([k, v]) => auth.menus.has(k) && v.includes(word))
    .slice(0, 8)
  const recordSearch = word
    ? s.rows
        .filter(
          (x) =>
            auth.menus.has(x.kind) &&
            canSee(s, p, x) &&
            x.status !== '已删除' &&
            (x.title + x.id).includes(word),
        )
        .slice(0, 8)
    : []
  const results = [
    ...navSearch.map(([key,title]) => ({ key: 'page-' + key, title, meta: '菜单', select: () => go(key) })),
    ...recordSearch.map(r => ({ key: 'record-' + r.id, title: r.title, meta: r.id, select: () => open(r) })),
  ]
  const highlighted = Math.min(resultIndex, results.length - 1)
  const home = page === 'home',
    title = pages[page] || '页面未找到'
  const firmName = remote?.firmName || '明衡律师事务所'
  return (
    <DemoContext.Provider
      value={{ firmName, live: !!live, s, p, page, query, go, open, edit, act, commit, refresh }}
    >
      <ProLayout
        className="lex-workbench"
        title="LexDesk"
        logo={
          <span className="brand-symbol">
            <BankOutlined />
          </span>
        }
        layout="side"
        headerRender={false}
        navTheme={dark ? 'realDark' : 'light'}
        breakpoint={material === 'cockpit' ? false : 'lg'}
        fixSiderbar
        collapsed={menuCollapsed}
        onCollapse={setMenuCollapsed}
        siderWidth={218}
        route={{ routes }}
        location={{ pathname: group ? path(page) : '/work/home' }}
        menu={{ locale: false }}
        menuItemRender={(item, dom) => <a href={'#' + item.path}>{dom}</a>}
        menuHeaderRender={logo => (
          <button className="nav-brand" aria-label="LexDesk 工作台" onClick={() => {
            if (mobile) setMenuCollapsed(true)
            go('home')
          }}>
            {logo}<span>LexDesk</span>
          </button>
        )}
        breadcrumbRender={false}
        contentStyle={{ padding: 0 }}
        bgLayoutImgList={[]}
        token={{
          header: { colorBgHeader: 'transparent' },
          sider: {
            colorMenuBackground: 'transparent',
            colorBgMenuItemSelected: token.colorPrimaryBg,
            colorTextMenu: token.colorText,
            colorTextMenuSecondary: token.colorTextSecondary,
            colorTextMenuSelected: token.colorLink,
          },
        }}
      >
        <PageContainer
          pageHeaderRender={false}
          title={false}
          breadcrumbRender={false}
          childrenContentStyle={{ padding: 0 }}
        >
          <DesignerLayout.Provider value={{toolbarHost, setEditing: setEditingLayout}}>
          <div className={editingLayout ? 'workspace workspace-editing' : 'workspace'}>
            <WorkspaceToolbar>
              {mobile && <Button className="workspace-menu-trigger" type="text" aria-label="打开导航菜单"
                aria-expanded={!menuCollapsed} icon={<MenuOutlined />} onClick={() => setMenuCollapsed(false)} />}
              {editingLayout && screens.xl && <div className="designer-toolbar-host" ref={setToolbarHost} />}
              <div className="workspace-account" role="group" aria-label="个人工具">
                <ThemeMenu />
                {!live && (
                  <Tooltip title="业务演练">
                    <Button
                      type="text"
                      aria-label="业务演练"
                      icon={<SolutionOutlined />}
                      onClick={() => setGuide(true)}
                    >
                      {mobile ? '' : '业务演练'}
                    </Button>
                  </Tooltip>
                )}
                <Tooltip title="搜索菜单和业务记录（Ctrl K）">
                  <Button
                    type="text"
                    aria-label="全局搜索"
                    icon={<SearchOutlined />}
                    onClick={() => {
                      setWord('')
                      setResultIndex(-1)
                      setSearch(true)
                    }}
                  />
                </Tooltip>
                <Tooltip title="消息中心">
                  <Button
                    aria-label="消息中心"
                    type="text"
                    icon={
                      <Badge dot={unread > 0}>
                        <BellOutlined style={{ fontSize: 18 }} />
                      </Badge>
                    }
                    onClick={() => go('messages')}
                  />
                </Tooltip>
                <button
                  className="profile"
                  aria-label={live ? '退出登录' : '切换演示身份'}
                  onClick={() => {
                    if (live) {
                      modal.confirm({ title: '退出登录？', okText: '退出', onOk: live.logout })
                      return
                    }
                    setIdentityQ('')
                    setIdentity(true)
                  }}
                >
                  <Avatar size={30}>{p.title.slice(-2, -1)}</Avatar>
                  <span>{p.title}</span>
                  <DownOutlined />
                </button>
              </div>
            </WorkspaceToolbar>
            <Suspense key={page} fallback={<Skeleton active />}>
              <div className="workspace-view" role="region" aria-label={title}>
              {!pages[page] ? (
                <Result
                  status="404"
                  title="页面不存在"
                  extra={<Button onClick={() => go('home')}>返回工作台</Button>}
                />
              ) : !auth.menus.has(page) ? (
                <Result
                  status="403"
                  title="当前岗位无权访问"
                  extra={<Button onClick={() => go('home')}>返回工作台</Button>}
                />
              ) : live && page === 'people' && p.data.accountManager === '是' ? (
                <PeoplePanel
                  workspace={s}
                  embedded
                  onSaved={() => {
                    void refresh()
                  }}
                />
              ) : live && page === 'people' ? (
                <Result status="403" title="人员账号管理需要人员管理授权" />
              ) : home ? (
                <Home />
              ) : page === 'tools' ? (
                <OfficeTools key={p.id}/>
              ) : ['projects','projectStats','projectTasks'].includes(page) ? (
                <ProjectWorkspace key={p.id + page}/>
              ) : page === 'sealLibrary' ? (
                <SealLibrary />
              ) : page === 'conflicts' ? (
                <Conflicts key={p.id + hash} />
              ) : live?.accounts && page === 'roles' ? (
                <Tabs items={[
                  {key:'business',label:'业务权限角色',children:<Ledger key={p.id + hash} />},
                  {key:'routing',label:'审批角色与成员',children:<RolesPanel onSaved={() => void refresh()} />},
                ]}/>
              ) : page === 'forms' ? (
                live && live.permissions.some(p => ['flows.edit','flows.publish'].includes(p))
                  ? <FormDesigner permissions={live.permissions} dirtyRef={dirtyFlow}/>
                  : <Result status="403" title="表单设计需要流程配置授权" />
              ) : live && page === 'flows' ? (
                <FlowCatalogPage permissions={live.permissions} dirtyRef={dirtyFlow} />
              ) : page === 'launch' ? (
                <LaunchPage key={hash}/>
              ) : page === 'permissions' ? (
                <Permissions />
              ) : page === 'messages' ? (
                <Messages />
              ) : page === 'business' || page === 'financial' ? (
                <Reports key={page} />
              ) : (
                <Ledger key={p.id + hash} />
              )}
              </div>
            </Suspense>
          </div>
          </DesignerLayout.Provider>
        </PageContainer>
      </ProLayout>
      {guide && (
        <Walkthrough
          close={() => setGuide(false)}
          launch={(id, key) => {
            switchTo(id)
            setGuide(false)
            go(key)
          }}
        />
      )}
      <Suspense fallback={null}>
        <OverlayPresence key={'detail-' + p.id + page} value={detail || undefined}>{(id, motion) => {
          const row = get(s, id)
          return row && row.status !== '已删除' && <Detail key={id} row={row} {...motion} close={() => setDetail('')} />
        }}</OverlayPresence>
        <OverlayPresence key={'edit-' + p.id + page} value={editor}>{(state, motion) => (
          <Editor key={state.session} state={state} {...motion} close={() => setEditor(undefined)} />
        )}</OverlayPresence>
        <OverlayPresence key={'action-' + p.id + page} value={action}>{(request, motion) => {
          const target = get(s, request.id)
          return target && <ActionDialog key={request.id + request.name} row={target} action={request.name}
            {...motion} close={() => setAction(undefined)} />
        }}</OverlayPresence>
      </Suspense>
      <Modal
        open={identity}
        title="切换演示身份"
        onCancel={() => setIdentity(false)}
        footer={
          <Button icon={<ReloadOutlined />} onClick={reset}>
            重置示例数据
          </Button>
        }
      >
        <Input
          allowClear
          prefix={<SearchOutlined />}
          placeholder="搜索姓名、岗位"
          value={identityQ}
          onChange={(e) => setIdentityQ(e.target.value)}
        />
        <div className="identity-list">
          {people
            .filter((x) =>
              (
                x.title +
                list(x.data.roles)
                  .map((id) => label(s, id))
                  .join('')
              ).includes(identityQ),
            )
            .map((x) => (
              <button key={x.id} onClick={() => switchTo(x.id)}>
                <Avatar>{x.title.slice(-2, -1)}</Avatar>
                <span>
                  <strong>{x.title}</strong>
                  <small>
                    {list(x.data.roles)
                      .map((id) => label(s, id))
                      .join(' / ')}
                    　·　{label(s, x.data.department)}
                  </small>
                </span>
                {x.id === p.id && <CheckOutlined />}
              </button>
            ))}
        </div>
      </Modal>
      <Modal open={search} title="全局搜索" onCancel={() => setSearch(false)} footer={null}
        afterOpenChange={visible => { if (visible) searchField.current?.focus() }}>
        <Input
          ref={searchField} role="combobox" aria-label="搜索菜单和业务记录" aria-autocomplete="list"
          aria-expanded={search} aria-controls="workspace-search-results"
          aria-activedescendant={highlighted >= 0 ? 'workspace-result-' + highlighted : undefined}
          autoFocus
          allowClear
          prefix={<SearchOutlined />}
          placeholder="搜索菜单、业务名称或单据号"
          value={word}
          onChange={e => {setWord(e.target.value); setResultIndex(-1); resultList.current?.scrollTo(0, 0)}}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229 || !results.length) return
            if (e.key === 'Enter') {
              e.preventDefault()
              results[Math.max(0, highlighted)].select()
            }
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
            e.preventDefault()
            const next = e.key === 'ArrowDown' ? (highlighted + 1) % results.length :
              (highlighted <= 0 ? results.length - 1 : highlighted - 1)
            setResultIndex(next)
            resultList.current?.children[next]?.scrollIntoView({block:'nearest'})
          }}
        />
        <div className="linked-list workspace-results" role="listbox" aria-label="搜索结果" id="workspace-search-results" ref={resultList}>
          {results.map((result, i) => (
            <button key={result.key} type="button" tabIndex={-1} role="option" id={'workspace-result-' + i}
              aria-selected={i === highlighted} onClick={result.select}>
              {result.title}<small>{result.meta}</small>
            </button>
          ))}
        </div>
        {!results.length && <div role="status"><Empty description="没有匹配项" /></div>}
        {!!results.length && <div className="search-key-hint"><kbd>↑</kbd><kbd>↓</kbd> 选择 <kbd>Enter</kbd> 打开</div>}
      </Modal>
    </DemoContext.Provider>
  )
}
function Connected({
  id,
  logout,
  accounts, permissions,
}: {
  id: string
  logout: () => Promise<void>
  accounts: boolean
  permissions: string[]
}) {
  const [data, setData] = useState<LiveView>(),
    [error, setError] = useState(''),
    [retry, setRetry] = useState(0)
  useEffect(() => {
    let active = true
    fetchWorkspace()
      .then((x) => {
        if (active) setData(x)
      })
      .catch((e) => {
        if (active) setError(e.message)
      })
    return () => {
      active = false
    }
  }, [id, retry])
  if (!data)
    return error ? (
      <Result
        status="error"
        title={error}
        extra={
          <Button
            onClick={() => {
              setError('')
              setRetry(retry + 1)
            }}
          >
            重试
          </Button>
        }
      />
    ) : (
      <Skeleton active />
    )
  return <Shell live={{ initial: data, id, logout, accounts, permissions }} />
}
export default function DemoApp({ live = false }: { live?: boolean }) {
  return (
    <AppearanceProvider>
      <AntApp>
        {live ? (
          <Session>
            {(p, logout) => (
              <Connected
                key={p.id}
                id={p.id}
                logout={logout}
                permissions={p.permissions}
                accounts={p.permissions.includes('roles.manage')}
              />
            )}
          </Session>
        ) : (
          <Shell />
        )}
      </AntApp>
    </AppearanceProvider>
  )
}
