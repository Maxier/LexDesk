import { useTableDensity } from '../TableDensity'
import { useAppearance } from '../Appearance'
import { day } from '../domain/format'
import { FilterBar } from '../FilterBar'
import { RecordDrawer, RecordSections } from './RecordLayout'
import { approvalCaption, approvalRecord } from '../domain/approvalJourney'
import { DistributionDrawer } from './DistributionDrawer'
import { managesShares } from '../domain/model'
import { ArchiveDirectoryPicker } from './ArchiveDirectory'
import { RecordHeader } from './RecordHeader'
import {
  BankOutlined,
  DownloadOutlined,
  FolderOutlined,
  MoreOutlined,
  PlusOutlined,
  SearchOutlined,
  TeamOutlined,
  UploadOutlined,
} from '@ant-design/icons'
import { ProTable, type ProColumns } from '@ant-design/pro-components'
import {
  Alert,
  App as AntApp,
  Button,
  Calendar,
  Card,
  DatePicker,
  Empty,
  Dropdown,
  Grid,
  Input,
  Modal,
  Result,
  Segmented,
  Select,
  Skeleton,
  Space,
  Statistic,
  Tag,
} from 'antd'
import dayjs from 'dayjs'
import { useState, useLayoutEffect } from 'react'
import { useMinute } from './useMinute'
import { deadlineGroup } from '../domain/deadlines'
import { personalIntakeFilter } from '../domain/intakeForm'
import { aliases, groups, list, metaLabels, pages, specs, type Data, type Row } from './catalog'
import { dictionaryOptions } from '../domain/dictionaries'
import { SettingsDirectory, type DirectoryNode } from './SettingsDirectory'
import { csv, useDemo } from './context'
import { LedgerImportModal } from './LedgerImportModal'
import { contractSummary, filterLedger, ledgerRows, occurs } from '../domain/ledger'
import { useLedgerPage, exportLedger } from './ledgerQuery'
import { useResultEntrance } from '../interaction'
import {
  access,

  allowed,

  canOperate, isFinance,
  canSee,
  get,
  has,
  issues,
  label,
  recordNumber,
  of,

  save,
} from './model'
import {
  buttons,
  columnsFor,
  display,
  fieldName,
  markRead,
  noticeRows,
  readonlyPages,
  Status,
} from './presentation'
export function Messages() {
  const { s, p, open, commit } = useDemo(),
    [filter, setFilter] = useState('全部'),
    [type, setType] = useState('')
  const all = noticeRows(s, p),
    rows = all.filter(
      (x) =>
        (filter === '全部' || (filter === '已读') === has(x.data.readers, p.id)) &&
        (!type || x.kind === type),
    )
  function read(r: Row) {
    commit((d, u) => markRead(d, u, r), '', { type: 'read', id: r.id })
  }
  return (
    <Card
      title="站内消息"
      extra={
        <Button
          onClick={() =>
            commit(
              (d, u) => {
                all.forEach((r) => markRead(d, u, r))
              },
              '消息已标为已读',
              { type: 'read' },
            )
          }
        >
          全部标为已读
        </Button>
      }
    >
      <Space wrap>
        <Segmented
          options={['全部', '未读', '已读']}
          value={filter}
          onChange={(x) => setFilter(String(x))}
        />
        <Select
          allowClear
          placeholder="消息类型"
          options={[
            { value: 'tasks', label: '审批任务' },
            { value: 'events', label: '业务通知' },
            { value: 'notices', label: '律所公告' },
            { value: 'reminders', label: '到期提醒' },
          ]}
          onChange={(x) => setType(x || '')}
        />
      </Space>
      <div className="linked-list">
        {rows.map((r) => (
          <button
            key={r.id}
            onClick={() => {
              read(r)
              const source = get(s, r.data.source)
              open(source && canSee(s, p, source) ? source : r)
            }}
          >
            <span>
              {r.title}
              <small>
                {r.date}　
                {r.kind === 'notices' ? '律所公告' : r.kind === 'tasks' ? '审批任务' : '业务通知'}
              </small>
            </span>
            <Tag color={has(r.data.readers, p.id) ? undefined : 'blue'}>
              {has(r.data.readers, p.id) ? '已读' : '未读'}
            </Tag>
          </button>
        ))}
      </div>
      {!rows.length && <Empty description="暂无对应消息" />}
    </Card>
  )
}
export function Ledger() {
  const density = useTableDensity()
  const horizon = useAppearance().material === 'horizon'
  const { live: liveMode, firmName, refresh } = useDemo()
  const { s, p, page, query, go, open, edit, act, commit } = useDemo(),
    a = access(s, p)
  const [word, setWord] = useState(query.get('q') || ''),
    [status, setStatus] = useState(query.get('status') || ''),
    [team, setTeam] = useState(query.get('team') || ''),
    [type, setType] = useState(query.get('type') || ''),
    [person, setPerson] = useState(query.get('person') || ''),
    [fund,setFund]=useState('公函押金'), [year,setYear]=useState(''), [purpose,setPurpose]=useState(''),
    [scope, setScope] = useState(page==='expenses' ? '我的报销' : '授权范围'),
    [dep, setDep] = useState(''),
    [role, setRole] = useState(''),
    [mode, setMode] = useState(horizon && page === 'calendar' && !query.toString() ? '月历' : '列表'),
    [from, setFrom] = useState(query.get('from') || ''),
    [to, setTo] = useState(query.get('to') || ''),
    [audit, setAudit] = useState<Row>(),
    [showImport, setShowImport] = useState(false),
    [showDistribution,setShowDistribution] = useState(false),
    [showDirectory,setShowDirectory] = useState(false),
    [rangeDay, setRangeDay] = useState(''),
    [extraFilters, setExtraFilters] = useState(false)
  const orgs = of(s, 'departments').filter((r) => r.status === '启用'),
    kind = aliases[page] || page
  const base = ledgerRows(s,p,page,fund)
  const cat = (r: Row) => page === 'contracts' ? r.data.matterType || '' : r.data.process || r.data.type || ''
  const criteria = { word, status, type, from, to, team, person, dep, role, rangeDay, scope,year,purpose,fund,
    dateField: query.get('dateField') || '', caseId: query.get('caseId') || '' }
  const result = useLedgerPage(liveMode, page, criteria, s)
  const ledgerContent = useResultEntrance<HTMLDivElement>(
    JSON.stringify([scope, type, dep, mode, result.current, result.pageSize]), result.ready)
  const rows = liveMode ? result.rows : filterLedger(s, p, page, base, criteria)
  const monthEvents = horizon && page === 'calendar' && mode === '月历'
    ? filterLedger(s, p, page, base, { ...criteria, rangeDay: '' }) : base
  const total = liveMode ? result.total : rows.length
  const summary = page==='contracts' ? (liveMode ? result.summary : contractSummary(s,p,rows)) : undefined
  const { message } = AntApp.useApp()
  async function exportRows(summary = false) {
    try {
      if (liveMode) await exportLedger(page, criteria, summary ? 'summary' : 'list')
      else if (summary && page==='contracts') csv('合同汇总',[['指标','金额（元）'],...contractSummary(s,p,rows).map(m=>[m.label,String(m.value)])])
      else csv(pages[page] + (summary ? '汇总' : ''), summary
        ? [['日期', '事项', '内容'], ...rows.map(r => [r.data.day || r.date, r.title, r.data.content || r.data.note || ''])]
        : [['名称', ...keys.map(k => fieldName(kind, k)), '状态'], ...rows.map(r => [r.title, ...keys.map(k => display(s,r,k)), r.status])])
    } catch (error) { message.error((error as Error).message) }
  }
  const before: Data = JSON.parse(audit?.data.before || '{}')
  const after: Data = JSON.parse(audit?.data.after || '{}')
  const show = (r: Row) => (page === 'audit' ? setAudit(r) : open(r))
  const smallScreen = Grid.useBreakpoint().sm === false
  const caseDesk = horizon && page === 'cases'
  const caseOwnership = page === 'cases' || page === 'intake'
  const inboxDesk = horizon && ['pending','initiated','handled'].includes(page)
  const desk = caseDesk || inboxDesk
  const organization = page === 'departments'
  const compactOrg = organization && smallScreen
  const settings = groups.find((g) => g.id === 'settings')!.pages.some((item) => item.key === page)
  const keys = columnsFor(page)
  const { today, now } = useMinute(horizon && page === 'pending')
  const [caseWidth, setCaseWidth] = useState(0)
  useLayoutEffect(() => {
    const region = ledgerContent.current
    if (!caseDesk || !region) return
    const table = region.querySelector('.ant-table-wrapper') ?? region
    const measure = () => setCaseWidth(table.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(table)
    return () => observer.disconnect()
  }, [caseDesk, ledgerContent, result.checkingAccess, result.forbidden])
  if (result.checkingAccess) return <Skeleton active />
  if (liveMode && result.forbidden) {
    return <Result status="403" title="当前账号无权访问此页面"
      extra={<Button onClick={() => go('home')}>返回工作台</Button>} />
  }
  const deskWidths: Record<string,number> = { type:80, parties:192, lawyer:98, team:106, depositState:100, cashReceived:126, owner:92, process:108, due:128 }
  const actionWidth = smallScreen ? 54 : caseDesk ? 108 : inboxDesk ? 136 : 178
  const folded: string[] = []
  let caseMinWidth = 224 + 86 + actionWidth
  if (caseDesk) {
    for (const key of keys) if (key !== 'caseNo') caseMinWidth += deskWidths[key]
    for (const key of ['team','depositState','type','parties','lawyer','cashReceived']) {
      if (caseMinWidth <= caseWidth) break
      if (!folded.length) caseMinWidth += 48 // expand button
      folded.push(key)
      caseMinWidth -= deskWidths[key]
    }
  }
  const viewKeys = caseDesk ? keys.filter(k => k !== 'caseNo' && !folded.includes(k)) : keys.filter(k => k !== 'intakeNo')
  function currentNode(row:Row) {
    if (page==='deposits' || viewKeys.includes('node')) return null
    const record=approvalRecord(s,p,row)
    return record?.status==='审批中' ? <small className="workflow-current">{approvalCaption(record)}</small> : null
  }
  const organizationWidths: Record<string, number> = { type: 92, parent: 106, leader: 86 }
  const columns: ProColumns<Row>[] = [
    {
      title:
        caseDesk ? '案件名称 / 所内案号' : page === 'intake' ? '案件名称 / 受案编号' : inboxDesk ? '申请事项 / 单号' : page === 'people' || page === 'directory'
          ? '姓名'
          : organization
            ? '组织名称'
            : page === 'roles'
              ? '角色名称'
              : '名称 / 单据',
      dataIndex: 'title',
      width: compactOrg ? undefined : organization ? 146 : desk ? 224 : 210,
      render: (_, r) => (
        <button className="record-link" disabled={page==='deposits' && !get(s,r.id)} onClick={() => show(page==='deposits'?get(s,r.id)!:r)}>
          {r.title}
          {compactOrg && (
            <small>
              {r.data.type} · {list(r.data.members).length} 位成员
            </small>
          )}
          {(!settings || page === 'audit') && (
            <small title={r.kind === 'intake' ? recordNumber(s,r) : undefined}>{caseDesk ? r.data.caseNo : page === 'directory' ? label(s, r.data.department) : recordNumber(s,r)}</small>
          )}
          {currentNode(r)}
        </button>
      ),
    },
    ...(compactOrg ? [] : viewKeys).map((k) => ({
      title: fieldName(kind, k),
      dataIndex: k,
      align: caseDesk && k === 'cashReceived' ? 'right' as const : undefined,
      ellipsis: !(caseDesk && k === 'cashReceived'),
      className: caseDesk && k === 'cashReceived' ? 'hz-amount' : undefined,
      width: organization ? organizationWidths[k] : k === 'note' ? 220 : desk ? deskWidths[k] ?? 132 : 132,
      render: (_: unknown, r: Row) =>
        inboxDesk && page === 'pending' && k === 'due' && deadlineGroup(r.data.due, today, now) === '已逾期' ?
          <span className="hz-overdue">{display(s,r,k)}<small>已逾期</small></span> :
        k === 'phone' && page === 'directory' ? (
          r.data.phone ? <a href={'tel:' + r.data.phone}>{r.data.phone}</a> : '未登记'
        ) : (
          display(s, r, k)
        ),
    })),
    {
      title: '状态',
      dataIndex: 'status',
      width: compactOrg ? 54 : organization ? 70 : desk ? 86 : 100,
      render: (_, r) => <Status value={r.status} />,
    },
    {
      title: '操作',
      key: 'operate',
      width: actionWidth,
      fixed: compactOrg || (caseDesk && caseWidth < caseMinWidth) ? undefined : 'right',
      render: (_, r) => {
        if (page==='deposits') {
          const c=get(s,r.id)
          const oldRefunds=of(s,'deposits').filter(x=>x.caseId===r.id && (x.data.depositType || '公函押金')===fund && ['待付款','付款待核'].includes(x.status))
          if(c && r.status==='已归档' && isFinance(s,p) && allowed(s,p,page,'编辑')) return <Space>{oldRefunds.map(x=><Button key={x.id} type="link" onClick={()=>open(x)}>处理在途退款</Button>)}{!oldRefunds.length && Number(r.data.fundBalance)>0 && <Button type="link" onClick={()=>act(c,'结清历史押金')}>登记退款</Button>}</Space>
          return c && r.status!=='已归档' && canOperate(s,p,'finance') && allowed(s,p,page,'编辑') ? <Space><Button type="link" onClick={()=>act(c,fund==='归档保证金'?'收取归档保证金':'登记收押')}>收押</Button>{fund==='公函押金' && <Button type="link" disabled={r.data.depositState==='免交'} onClick={()=>act(c,'登记减免')}>减免</Button>}</Space> : '—'
        }
        const actions = [
          { key: 'detail', label: '详情', run: () => show(r), danger: false },
          ...(page==='closing' && r.data.archiveId && allowed(s,p,'archives','编辑') && get(s,r.data.archiveId)?.status==='草稿' ? [{key:'archive',label:'办理归档',danger:false,run:()=>edit('archives',get(s,r.data.archiveId))}]:[]),
          ...(page === 'contracts' && allowed(s, p, 'invoices', '编辑') ? [{
            key: 'invoice', label: '申请开票', danger: false,
            run: () => edit('invoices', undefined, { contract: r.id, caseId: r.caseId, buyer: r.data.client, installment: r.data.installment }),
          }] : []),
          ...buttons(s, p, r, page).filter((b, i) => (i === 0 || b === '删除') &&
            !(r.kind==='tasks' && r.data.process==='合同审查意见书' && b==='通过')).map(b => ({
            key: b, label: b === '登记签发' && r.data.sealMode === '图片盖章' ? '文书盖章' : b,
            danger: b === '删除', run: () => act(r, b),
          })),
        ]
        if (smallScreen || caseDesk) {
          const extra = smallScreen ? actions : actions.slice(1)
          return <Space size={0}>
            {!smallScreen && <Button type="link" size="small" onClick={() => show(r)}>详情</Button>}
            {!!extra.length && <Dropdown trigger={['click']} placement="bottomRight" menu={{
              items: extra.map(({ key, label, danger, run }) => ({ key, label, danger, onClick: run })),
            }}><Button className="row-action-trigger" type="text" aria-label={r.title + '的操作'} icon={<MoreOutlined />} /></Dropdown>}
          </Space>
        }
        return <Space size={4} wrap>{actions.map(action =>
          <Button key={action.key} type="link" size="small" danger={action.danger} onClick={action.run}>{action.label}</Button>
        )}</Space>
      },
    },
  ]
  if (page === 'conflicts')
    columns.splice(1, 0, {
      title: '检索结论',
      width: 110,
      render: (_, r) => (
        <Tag color={issues(s, r).length ? 'orange' : 'green'}>
          {issues(s, r).length ? '需复核' : '未命中'}
        </Tag>
      ),
    })
  const toolbar = (
    <Space wrap>
      {page==='deposits' && <Segmented options={['公函押金','归档保证金']} value={fund} onChange={v=>setFund(String(v))}/>}
      {page === 'files' && <Button icon={<FolderOutlined/>} onClick={()=>setShowDirectory(true)}>分类归档目录</Button>}
      {page === 'issued' && <Segmented aria-label="签发记录范围" value={scope}
        options={[{label:'全部签发记录',value:'授权范围'},{label:'待盖章',value:'待盖章'}]}
        onChange={value=>{setScope(value);setStatus('')}}/>}
      {page==='expenses' && <Segmented value={scope} options={['我的报销','授权范围']} onChange={v=>setScope(String(v))}/>}
      {page === 'calendar' && !horizon && (
        <Segmented options={['列表', '月历']} value={mode} onChange={(v) => setMode(String(v))} />
      )}
      {allowed(s, p, page, '导出') && (
        <Button
          icon={<DownloadOutlined />}
          onClick={() => void exportRows()}
        >
          导出
        </Button>
      )}
      {page === 'imports' && allowed(s,p,page,'配置') && allowed(s,p,page,'编辑') && (
        <Button onClick={() => setShowImport(true)}>{liveMode ? '导入台账' : '预览样表'}</Button>
      )}
      {liveMode && page === 'cases' && allowed(s,p,'imports','配置') && allowed(s,p,'imports','编辑') && (
        <Button icon={<UploadOutlined />} onClick={() => setShowImport(true)}>导入历史案件</Button>
      )}
      {!(horizon && page === 'calendar' && mode === '月历') && (page!=='receipts' || isFinance(s,p)) && (page!=='shares' || managesShares(s,p,'') || list(p.data.teams).some(t=>managesShares(s,p,t))) && page!=='deposits' && specs[page] && !readonlyPages.includes(page) && allowed(s, p, page, '编辑') && (
        <Button
          type="primary"
          icon={<PlusOutlined />}
          onClick={() => page==='shares' ? setShowDistribution(true) : edit(page, undefined, { ...(rangeDay ? {day:rangeDay} : {}), ...(['office','calendar'].includes(page) && type ? {type} : {}) })}
        >
          新增{page==='office' && type ? type : page==='calendar' && type==='开庭' ? '开庭日程' : specs[page].noun}
        </Button>
      )}
      {page === 'cases' && allowed(s,p,'intake','编辑') && (
        <Button type="primary" icon={<PlusOutlined />} onClick={() => edit('intake')}>
          新增受案
        </Button>
      )}
    </Space>
  )
  const choices = (s: string[]) =>
    [...new Set(s.filter(Boolean))].map((value) => ({ value, label: value }))
  function reset() {
    setWord('')
    setStatus('')
    setTeam('')
    setType('')
    setFrom('')
    setTo('')
    setPerson('')
    setDep('')
    setRole('')
    setYear('');setPurpose('')
    setRangeDay('')
    setScope(page==='expenses' ? '我的报销' : '授权范围')
    if (query.size) go(page)
  }
  const activeFilterCount = [status, team, type, person, dep, role, year, purpose, from || to].filter(Boolean).length
  const filters = (
    <FilterBar activeCount={activeFilterCount} search={
      <Input
        allowClear
        prefix={<SearchOutlined />}
        value={word}
        className="settings-search"
        aria-label={organization ? '搜索组织' : '搜索记录'}
        onChange={(e) => setWord(e.target.value)}
        placeholder={
          organization
            ? '搜索组织名称或成员'
            : page === 'people'
              ? '搜索姓名 / 账号'
              : '搜索名称、单号或关键字'
        }
      />}>
      <Select
        allowClear
        aria-label="按状态筛选" placeholder="全部状态"
        value={status || undefined}
        options={choices(base.map((r) => r.status))}
        onChange={(v) => setStatus(v || '')}
      />
      {page!=='office' && (base.some((r) => cat(r)) || page==='calendar') && (
        <Select
          allowClear
          aria-label="按类型筛选" placeholder="全部类型"
          value={type || undefined}
          options={choices(page==='calendar' ? [...dictionaryOptions(s,'calendar.type'), ...base.map(cat)] : base.map(cat))}
          onChange={(v) => setType(v || '')}
        />
      )}
      {(!organization || extraFilters) && (
        <Select
          allowClear
          aria-label={caseOwnership ? '按案件归属筛选' : '按团队筛选'} placeholder={caseOwnership ? '全部归属' : '全部团队'}
          value={team || undefined}
          options={[
            ...(caseOwnership ? [personalIntakeFilter] : []),
            ...orgs.filter(r => r.data.type === '办案团队').map(r => ({ value:r.id, label:r.title })),
          ]}
          onChange={(v) => setTeam(v || '')}
        />
      )}
      {page==='library' && <>
        <Select allowClear aria-label="资料年度" placeholder="全部年度" value={year || undefined} options={choices(base.map(r=>r.data.year).sort().reverse())} onChange={v=>setYear(v || '')}/>
        <Select allowClear aria-label="资料用途" placeholder="全部用途" value={purpose || undefined} options={choices([...dictionaryOptions(s,'library.purpose'),...base.map(r=>r.data.purpose)])} onChange={v=>setPurpose(v || '')}/>
      </>}
      {['people', 'directory'].includes(page) && (
        <>
          <Select
            allowClear
            aria-label="按部门筛选" placeholder="全部部门"
            value={dep || undefined}
            options={orgs
              .filter((r) => r.data.type === '部门')
              .map((r) => ({ value: r.id, label: r.title }))}
            onChange={(v) => setDep(v || '')}
          />
          <Select
            allowClear
            aria-label="按角色筛选" placeholder="全部角色"
            value={role || undefined}
            options={of(s, 'roles')
              .filter((x) => x.status === '启用')
              .map((r) => ({ value: r.id, label: r.title }))}
            onChange={(v) => setRole(v || '')}
          />
        </>
      )}
      {(!organization || extraFilters) && (
        <DatePicker.RangePicker
          size="middle"
          value={[from ? dayjs(from) : null, to ? dayjs(to) : null]}
          onChange={(_, v) => {
            setFrom(v[0])
            setTo(v[1])
          }}
          allowEmpty={[true, true]}
          placeholder={(criteria.dateField || (page === 'pending' ? 'due' : '')) === 'due' ? ['到期起日', '到期止日'] : ['开始日期', '结束日期']}
        />
      )}
      {organization && (
        <Button type="link" onClick={() => setExtraFilters((v) => !v)}>
          {extraFilters ? '收起筛选' : '更多筛选'}
        </Button>
      )}
      <Button type="link" onClick={reset}>
        重置
      </Button>
    </FilterBar>
  )
  function departments(parent: string): DirectoryNode[] {
    return orgs
      .filter((r) => r.data.type === '部门' && (r.data.parent || '') === parent)
      .map((r) => ({ key: r.id, title: r.title, icon: <FolderOutlined />, children: departments(r.id) }))
  }
  const organizationTree = organization
    ? [
        {
          key: 'root',
          title: firmName,
          icon: <BankOutlined />,
          children: [
            ...departments(''),
            {
              key: 'teams',
              title: '办案团队',
              icon: <TeamOutlined />,
              children: orgs
                .filter((r) => r.data.type === '办案团队')
                .map((r) => ({ key: r.id, title: r.title, icon: <TeamOutlined /> })),
            },
          ],
        },
      ]
    : []
  const sectionNames: Record<string, string> = {
    people: '人员列表',
    departments: '组织列表',
    roles: '角色列表',
    flows: '流程模板',
    rules: '业务规则',
    imports: '补录记录',
    audit: '操作记录',
  }
  const ledger = (
    <div ref={ledgerContent}>
    <ProTable<Row>
      className={settings ? 'settings-table' : undefined}
      toolbar={settings || desk ? { multipleLine: true, filter: filters } : undefined}
      rowKey="id"
      loading={liveMode && result.loading}
      search={false}
      headerTitle={
        <span className={settings ? 'settings-card-title' : undefined}>
          {caseDesk ? '案件列表' : sectionNames[page] || pages[page]}{' '}
          <small className={settings ? undefined : 'count'}>
            {total}
            {settings ? ' 条' : ''}
          </small>
        </span>
      }
      toolBarRender={() => [<span key="tools">{toolbar}</span>, !compactOrg && density.control]}
      options={compactOrg ? false : { density: false, setting: true, reload: false }}
      columns={columns}
      expandable={folded.length ? {
        columnWidth: 48,
        expandedRowRender: row => <div className="hz-folded-fields">
          {folded.map(k => <span key={k}><b>{fieldName(kind,k)}</b>{display(s,row,k)}</span>)}
        </div>
      } : undefined}
      dataSource={rows}
      locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE}
        description={word || activeFilterCount ? '没有符合筛选条件的记录' : '暂无记录'}>
        {!!(word || activeFilterCount) && <Button onClick={reset}>清除筛选</Button>}
      </Empty> }}
      scroll={compactOrg ? undefined : { x: organization ? 730 : caseDesk ? caseMinWidth : desk ? 1050 : 'max-content' }}
      pagination={{
        hideOnSinglePage: organization,
        defaultPageSize: 8,
        ...(liveMode ? { current: result.current, pageSize: result.pageSize, total,
          onChange: result.paginate } : {}),
        showSizeChanger: true,
        showTotal: (n) => '共 ' + n + ' 条',
      }}
      size={density.size}
    />
    </div>
  )
  return (
    <div className={desk ? 'ledger-page hz-ledger' : 'ledger-page'}>
      {horizon && page === 'calendar' && <header className="hz-section-heading">
        <h1>我的日程</h1>
        <Segmented aria-label="日程视图" options={['月历', '列表']} value={mode} onChange={v => setMode(String(v))} />
        {allowed(s, p, page, '编辑') && mode === '月历' && <Button type="primary" aria-label="新增日程" icon={<PlusOutlined />}
          onClick={() => edit('calendar', undefined, { day:rangeDay || day(), person:p.id, ...(type ? {type} : {}) })}>新增日程</Button>}
      </header>}
      {desk && <header className="hz-section-heading">
        <h1>{caseDesk ? '案件台账' : '审批中心'}</h1>
        {caseDesk ? <Segmented aria-label="案件范围" options={['授权范围','我主办','我协办','我的团队']}
          value={scope} onChange={x => setScope(String(x))} /> :
          <nav aria-label="审批视图">{['pending','initiated','handled'].filter(key => a.menus.has(key)).map(key =>
            <button type="button" key={key} aria-current={page === key ? 'page' : undefined}
              onClick={() => go(key)}>{pages[key]}</button>)}</nav>}
      </header>}
      {liveMode && result.error && <Alert showIcon type="error" title={result.error} />}
      {!settings && !desk && (
        <Card className="filter-card" size="small">
          {filters}
        </Card>
      )}
      {page === 'office' && <Segmented aria-label="办公事项类型" value={type || '全部事项'}
        options={['全部事项','请假','工作日志','外勤','加班',...(type && !specs.office.fields.find(f=>f.key==='type')!.options!.includes(type)?[type]:[])]}
        onChange={v=>setType(v==='全部事项'?'':String(v))}/>}
      {page === 'cases' && !caseDesk && (
        <Segmented
          options={['授权范围', '我主办', '我协办', '我的团队']}
          value={scope}
          onChange={(x) => setScope(String(x))}
        />
      )}
      {organization ? (
        <div className="settings-split">
          <SettingsDirectory
            title="组织架构"
            placeholder="查找部门或团队"
            nodes={organizationTree}
            value={dep || (type === '办案团队' ? 'teams' : 'root')}
            initialExpanded={[
              'root',
              'teams',
              ...orgs.filter((r) => r.data.type === '部门').map((r) => r.id),
            ]}
            onChange={(key) => {
              setDep(key === 'root' || key === 'teams' ? '' : key)
              setType(key === 'teams' ? '办案团队' : '')
            }}
          />
          <div>{ledger}</div>
        </div>
      ) : (
        <>
          {page==='contracts' && <Card title="合同汇总" loading={liveMode && result.loading} extra={allowed(s,p,page,'导出') ?
            <Button icon={<DownloadOutlined/>} onClick={()=>void exportRows(true)}>导出汇总</Button> : undefined}>
            <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(135px,1fr))',gap:16}}>
              {summary?.map(m=><Statistic key={m.label} title={m.label} value={m.value} prefix="¥" precision={2}/>)}
            </div>
          </Card>}
          {page === 'calendar' && mode === '月历' && (
            <Card className="schedule-calendar">
              <Calendar
                fullscreen={!smallScreen}
                onSelect={(date) => setRangeDay(date.format('YYYY-MM-DD'))}
                cellRender={(date, info) => {
                  if (info.type !== 'date') return null
                  const day = date.format('YYYY-MM-DD')
                  const events = monthEvents.filter(r => r.status !== '已取消' && occurs(r, day))
                  const event = events[0]
                  if (horizon && events.length > 1)
                    return <span className="calendar-mark" title={events.map(r=>r.title).join('、')}>{events.length} 项日程 · {event.title}</span>
                  return event ? <span className="calendar-mark" title={event.title}>{event.title}</span> : null
                }}
              />
              {rangeDay && (
                <Tag closable onClose={() => setRangeDay('')}>
                  {rangeDay}
                </Tag>
              )}
            </Card>
          )}
          {ledger}
        </>
      )}
      {(page==='services' || (page==='office' && type==='工作日志')) && (
        <Card title={page === 'services' ? '顾问年度服务汇总' : '期间工作报告'}>
          <p>当前筛选范围共 {total} 条记录。</p>
          {allowed(s, p, page, '导出') && <Button onClick={() => void exportRows(true)}>生成并下载汇总</Button>}
        </Card>
      )}
      {audit && (
        <RecordDrawer open title="操作记录" onClose={() => setAudit(undefined)}>
          <RecordHeader title={audit.title} ownerLabel="操作人" owner={audit.data.by}/>
          <RecordSections sections={[{title:'操作信息',content:<dl className="drawer-fields">
            {['source','by','at','note'].map(k=><div key={k} className={k==='note'?'field-wide':undefined}>
              <dt>{metaLabels[k]}</dt><dd>{audit.data[k] || '—'}</dd>
            </div>)}</dl>},
            ...(audit.data.before || audit.data.after ? [{title:audit.data.before && audit.data.after ? '变更前后' : '办理时快照',content:<>
              {[...new Set([...Object.keys(before),...Object.keys(after)])].map(k => (
                <p key={k}>
                  {fieldName(get(s, audit.data.source)?.kind || '', k)}　{before[k] ?? after[k] ?? '空'}
                  {audit.data.before && audit.data.after && after[k] !== before[k] && (
                    <strong> → {after[k] || '空'}</strong>
                  )}
                </p>
              ))}
            </>}] : [])]}/>
        </RecordDrawer>
      )}
      {showDistribution && <DistributionDrawer close={()=>setShowDistribution(false)}/>}
      {showDirectory && <ArchiveDirectoryPicker initialCase={query.get('caseId') || undefined} close={()=>setShowDirectory(false)}/>}
      {liveMode && showImport && <LedgerImportModal casesOnly={page === 'cases'} close={() => setShowImport(false)} refresh={refresh}
        onImported={page === 'cases' ? () => go('imports', { type: '案件', status: '待核实' }) : undefined} />}
      <Modal
        open={!liveMode && showImport}
        onCancel={() => setShowImport(false)}
        title="历史台账样表预览"
        okText="加入待核列表"
        onOk={async () => {
          const lines: Data[] = [
                ['案件', '旧案补登', 'H-021'],
                ['合同', '历史服务合同', 'H-022'],
                ['公函', '历史代理函', 'H-023'],
                ['押金期初', '待核押金', 'H-024'],
                ['档案', '纸卷目录', 'H-025'],
              ].map(([type, title, oldNo]) => ({
                type,
                title,
                oldNo,
                amount: type === '押金期初' ? '500' : '0',
                caseId: 'case2',
                mapping: '原台账编号映射',
              }))
          if (
            await commit(
              (d, u) => {
                for (const line of lines)
                  if (!of(d, 'imports').some((r) => r.data.oldNo === line.oldNo))
                    save(d, u, 'imports', line)
              },
              '已加入待核列表',
              { type: 'import', lines },
            )
          )
            setShowImport(false)
        }}
      >
        <p>案件、公函、用印和档案共用编号，合同和押金期初分别查重。加入后请逐行核实。</p>
      </Modal>
    </div>
  )
}
