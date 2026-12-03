import { RecordDrawer, RecordSections } from './RecordLayout'
import { DistributionDrawer } from './DistributionDrawer'
import { managesShares } from '../domain/model'
import { ArchiveDirectoryPicker } from './ArchiveDirectory'
import { RecordHeader } from './RecordHeader'
import {
  BankOutlined,
  DownloadOutlined,
  FolderOutlined,
  PlusOutlined,
  SearchOutlined,
  TeamOutlined,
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
  Grid,
  Input,
  Modal,
  Segmented,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
} from 'antd'
import dayjs from 'dayjs'
import { useState } from 'react'
import { aliases, groups, list, metaLabels, pages, specs, type Data, type Row } from './catalog'
import { SettingsDirectory, type DirectoryNode } from './SettingsDirectory'
import { csv, useDemo } from './context'
import { LedgerImportModal } from './LedgerImportModal'
import { contractSummary, filterLedger, ledgerRows, occurs } from '../domain/ledger'
import { useLedgerPage, exportLedger } from './ledgerQuery'
import { useResultEntrance } from '../interaction'
import {
  access,

  allowed,

  canOperate,
  canSee,
  caseMoney,
  exempt,
  get,
  has,
  issues,
  label,
  of,

  rule,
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
import { amountOf, cents, money } from './seed'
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
    [mode, setMode] = useState('列表'),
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
  const base = ledgerRows(s, p, page)
  const cat = (r: Row) => page === 'contracts' ? r.data.matterType || '' : r.data.process || r.data.type || ''
  const criteria = { word, status, type, from, to, team, person, dep, role, rangeDay, scope,year,purpose,fund,
    dateField: query.get('dateField') || '', caseId: query.get('caseId') || '' }
  const result = useLedgerPage(liveMode, page, criteria, s)
  const ledgerContent = useResultEntrance<HTMLDivElement>(
    JSON.stringify([scope, type, dep, mode, result.current, result.pageSize]), result.ready)
  const rows = liveMode ? result.rows : filterLedger(s, p, page, base, criteria)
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
  const organization = page === 'departments'
  const compactOrg = organization && smallScreen
  const settings = groups.find((g) => g.id === 'settings')!.pages.some((item) => item.key === page)
  const keys = columnsFor(page)
  const organizationWidths: Record<string, number> = { type: 92, parent: 106, leader: 86 }
  const columns: ProColumns<Row>[] = [
    {
      title:
        page === 'people' || page === 'directory'
          ? '姓名'
          : organization
            ? '组织名称'
            : page === 'roles'
              ? '角色名称'
              : '名称 / 单据',
      dataIndex: 'title',
      width: compactOrg ? undefined : organization ? 146 : 210,
      render: (_, r) => (
        <button className="record-link" onClick={() => show(r)}>
          {r.title}
          {compactOrg && (
            <small>
              {r.data.type} · {list(r.data.members).length} 位成员
            </small>
          )}
          {(!settings || page === 'audit') && (
            <small>{page === 'directory' ? label(s, r.data.department) : r.id}</small>
          )}
        </button>
      ),
    },
    ...(compactOrg ? [] : keys).map((k) => ({
      title: fieldName(kind, k),
      dataIndex: k,
      ellipsis: true,
      width: organization ? organizationWidths[k] : k === 'note' ? 220 : 132,
      render: (_: unknown, r: Row) =>
        k === 'phone' && page === 'directory' ? (
          r.data.phone ? <a href={'tel:' + r.data.phone}>{r.data.phone}</a> : '未登记'
        ) : (
          display(s, r, k)
        ),
    })),
    {
      title: '状态',
      dataIndex: 'status',
      width: compactOrg ? 54 : organization ? 70 : 100,
      render: (_, r) => <Status value={r.status} />,
    },
    {
      title: '操作',
      key: 'operate',
      width: compactOrg ? 142 : 178,
      fixed: compactOrg ? undefined : 'right',
      render: (_, r) => (
        <Space size={8}>
          <Button type="link" size="small" onClick={() => show(r)}>
            详情
          </Button>
          {page==='contracts' && allowed(s,p,'invoices','编辑') && <Button type="link" size="small" onClick={()=>edit('invoices',undefined,{contract:r.id,caseId:r.caseId,buyer:r.data.client,installment:r.data.installment})}>申请开票</Button>}
          {buttons(s, p, r, page)
            .filter((b,i) => i===0 || b==='删除')
            .map((b) => (
              <Button key={b} size="small" type="link" danger={b==='删除'} onClick={() => act(r, b)}>
                {b === '登记签发' && r.data.sealMode === '图片盖章' ? '合同盖章' : b}
              </Button>
            ))}
        </Space>
      ),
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
      {page === 'files' && <Button icon={<FolderOutlined/>} onClick={()=>setShowDirectory(true)}>分类归档目录</Button>}
      {page === 'issued' && <Segmented aria-label="签发记录范围" value={scope}
        options={[{label:'全部签发记录',value:'授权范围'},{label:'待盖章',value:'待盖章'}]}
        onChange={value=>{setScope(value);setStatus('')}}/>}
      {page==='expenses' && <Segmented value={scope} options={['我的报销','授权范围']} onChange={v=>setScope(String(v))}/>}
      {page === 'calendar' && (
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
      {(page!=='shares' || list(p.data.teams).some(t=>managesShares(s,p,t))) && specs[page] && !readonlyPages.includes(page) && allowed(s, p, page, '编辑') && (
        <Button
          type="primary"
          icon={<PlusOutlined />}
          onClick={() => page==='shares' ? setShowDistribution(true) : edit(page, undefined, { ...(rangeDay ? {day:rangeDay} : {}), ...(['office','calendar'].includes(page) && type ? {type} : {}) })}
        >
          新增{page==='office' && type ? type : page==='calendar' && type==='开庭' ? '开庭日程' : specs[page].noun}
        </Button>
      )}
      {page === 'cases' && a.menus.has('intake') && a.ops.has('编辑') && (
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
  const filters = (
    <div className="settings-filters">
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
      />
      <Select
        allowClear
        placeholder="全部状态"
        value={status || undefined}
        options={choices(base.map((r) => r.status))}
        onChange={(v) => setStatus(v || '')}
      />
      {page!=='office' && (base.some((r) => cat(r)) || page==='calendar') && (
        <Select
          allowClear
          placeholder="全部类型"
          value={type || undefined}
          options={choices(page==='calendar' ? specs.calendar.fields.find(f=>f.key==='type')!.options! : base.map(cat))}
          onChange={(v) => setType(v || '')}
        />
      )}
      {(!organization || extraFilters) && (
        <Select
          allowClear
          placeholder="全部团队"
          value={team || undefined}
          options={orgs
            .filter((r) => r.data.type === '办案团队')
            .map((r) => ({ value: r.id, label: r.title }))}
          onChange={(v) => setTeam(v || '')}
        />
      )}
      {page==='library' && <>
        <Select allowClear aria-label="资料年度" placeholder="全部年度" value={year || undefined} options={choices(base.map(r=>r.data.year).sort().reverse())} onChange={v=>setYear(v || '')}/>
        <Select allowClear aria-label="资料用途" placeholder="全部用途" value={purpose || undefined} options={choices(specs.library.fields.find(f=>f.key==='purpose')!.options!)} onChange={v=>setPurpose(v || '')}/>
      </>}
      {['people', 'directory'].includes(page) && (
        <>
          <Select
            allowClear
            placeholder="全部部门"
            value={dep || undefined}
            options={orgs
              .filter((r) => r.data.type === '部门')
              .map((r) => ({ value: r.id, label: r.title }))}
            onChange={(v) => setDep(v || '')}
          />
          <Select
            allowClear
            placeholder="全部角色"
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
    </div>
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
      toolbar={settings ? { multipleLine: true, filter: filters } : undefined}
      rowKey="id"
      loading={liveMode && result.loading}
      search={false}
      headerTitle={
        <span className={settings ? 'settings-card-title' : undefined}>
          {sectionNames[page] || pages[page]}{' '}
          <small className={settings ? undefined : 'count'}>
            {total}
            {settings ? ' 条' : ''}
          </small>
        </span>
      }
      toolBarRender={() => [<span key="tools">{toolbar}</span>]}
      options={compactOrg ? false : { density: true, setting: true, reload: false }}
      columns={columns}
      dataSource={rows}
      scroll={compactOrg ? undefined : { x: organization ? 730 : 'max-content' }}
      pagination={{
        hideOnSinglePage: organization,
        defaultPageSize: 8,
        ...(liveMode ? { current: result.current, pageSize: result.pageSize, total,
          onChange: result.paginate } : {}),
        showSizeChanger: true,
        showTotal: (n) => '共 ' + n + ' 条',
      }}
      defaultSize="middle"
    />
    </div>
  )
  return (
    <div className="ledger-page">
      {liveMode && result.error && <Alert showIcon type="error" title={result.error} />}
      {!settings && (
        <Card className="filter-card" size="small">
          {filters}
        </Card>
      )}
      {page === 'office' && <Segmented aria-label="办公事项类型" value={type || '全部事项'}
        options={['全部事项','请假','工作日志','外勤','加班',...(type && !specs.office.fields.find(f=>f.key==='type')!.options!.includes(type)?[type]:[])]}
        onChange={v=>setType(v==='全部事项'?'':String(v))}/>}
      {page === 'cases' && (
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
          {page === 'deposits' && <Deposits fund={fund} setFund={setFund} balances={liveMode ? (result.fund===fund ? result.fundBalances || {} : {}) : undefined}/>}
          {page === 'calendar' && mode === '月历' && (
            <Card className="schedule-calendar">
              <Calendar
                fullscreen={!smallScreen}
                onSelect={(date) => setRangeDay(date.format('YYYY-MM-DD'))}
                cellRender={(date, info) => {
                  if (info.type !== 'date') return null
                  const day = date.format('YYYY-MM-DD')
                  const event = base.find(r => r.status !== '已取消' && occurs(r, day))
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
      {liveMode && showImport && <LedgerImportModal close={() => setShowImport(false)} refresh={refresh} />}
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
        <p>五类样表按原编号去重，加入后逐行核实。</p>
      </Modal>
    </div>
  )
}
function Deposits({fund,setFund,balances}:{fund:string;setFund:(v:string)=>void;balances?:ReturnType<typeof useLedgerPage>['fundBalances']}) {
  const { s, p, edit, act } = useDemo(),
    rows = of(s, 'intake')
      .filter((r) => r.data.caseNo && canSee(s, p, r))
      .filter(r=>!balances || !!balances[r.id])
      .map((r) => ({ r, m: balances?.[r.id] || caseMoney(s, r.id,'','9999',fund) }))
  return (
    <Card title="案件押金余额" extra={<Segmented options={['公函押金','归档保证金']} value={fund} onChange={v=>setFund(String(v))}/>}>
      <Table
        rowKey={(x) => x.r.id}
        dataSource={rows}
        size="small"
        pagination={{ pageSize: 4 }}
        scroll={{ x: 720 }}
        columns={[
          { title: '案件', render: (_, x) => x.r.title },
          ...(fund==='公函押金' ? [{
            title: '首函政策',
            render: (_:unknown, x:(typeof rows)[number]) =>
              exempt(s, x.r.id) ? '已免押' : '应缴 ¥' + money(rule(s, '首函押金', '500')),
          }] : []),
          ...(
            [
              ['held', '已收押金'],
              ['paid', '已退'],
              ['reserved', '在途退款'],
              ['available', '可再申请'],
            ] as const
          ).map(([k, title]) => ({
            title,
            render: (_: unknown, x: (typeof rows)[number]) => '¥' + money(amountOf(x.m[k])),
          })),
          {
            title: '操作',
            render: (_, x) => (
              <Space size={2}>
                {canOperate(s, p, 'finance') && (
                  <>
                    <Button type="link" onClick={() => act(x.r, fund==='归档保证金'?'收取归档保证金':'登记收押')}>
                      收押
                    </Button>
                    {fund==='公函押金' && <Button type="link" disabled={exempt(s, x.r.id)} onClick={() => act(x.r, '登记减免')}>
                      减免
                    </Button>}
                  </>
                )}
                <Button
                  type="link"
                  disabled={
                    x.r.status !== '已归档' || x.m.available <= 0 || !access(s, p).ops.has('编辑')
                  }
                  onClick={() =>
                    edit('deposits', undefined, { caseId: x.r.id, depositType:fund, amount: amountOf(x.m.available) })
                  }
                >
                  申请退押
                </Button>
              </Space>
            ),
          },
        ]}
      />
      <h4>{fund}收款流水</h4>
      <Table
        size="small"
        rowKey="id"
        dataSource={of(s, 'cashDeposits').filter((x) => canSee(s, p, x) && (x.data.depositType || '公函押金')===fund)}
        pagination={{ pageSize: 4 }}
        columns={[
          { title: '案件', render: (_, r) => label(s, r.caseId) },
          { title: '类型', dataIndex: 'status' },
          { title: '金额', render: (_, r) => money(r.data.amount) },
          { title: '凭证／批件', render: (_, r) => r.data.voucher },
        ]}
      />
    </Card>
  )
}
