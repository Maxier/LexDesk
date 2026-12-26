import {
  AppstoreOutlined,
  BellOutlined,
  CalendarOutlined,
  ContainerOutlined,
  DollarOutlined,
  FileAddOutlined,
  FileProtectOutlined,
  FileSearchOutlined,
  FileTextOutlined,
  FolderOpenOutlined,
  FormOutlined,
  RightOutlined,
  ScheduleOutlined,
  UsergroupAddOutlined,
} from '@ant-design/icons'
import { ProCard } from '@ant-design/pro-components'
import { Button, Card, Empty, Segmented, Space } from 'antd'
import { useState } from 'react'
import { useAppearance } from '../Appearance'
import type { Row } from './catalog'
import { useDemo } from './context'
import { access, allowed, canOperate, label, projected } from './model'
import { HorizonHome } from './HorizonHome'
import { Status } from './presentation'
import { day } from './seed'
const shortcuts = [
  ['intake', '受案登记', FileAddOutlined],
  ['conflicts', '利冲检索', FileSearchOutlined],
  ['letters', '开函申请', FormOutlined],
  ['invoices', '开票申请', FileTextOutlined],
  ['archives', '提交归档', FolderOpenOutlined],
  ['people', '人员管理', UsergroupAddOutlined],
  ['calendar', '新增日程', CalendarOutlined],
  ['contracts', '合同登记', ContainerOutlined],
] as const
function More({ onClick, label = '查看全部' }: { onClick: () => void; label?: string }) {
  return (
    <Button type="link" size="small" onClick={onClick}>
      {label} <RightOutlined style={{ fontSize: 10 }} />
    </Button>
  )
}
function CaseOverview({ cases, active }: { cases: Row[]; active: number }) {
  const { go, open } = useDemo()
  const latest = cases.reduce<Row | undefined>((found, row) => {
    if (!found) return row
    return (row.data.approved || row.date) > (found.data.approved || found.date) ? row : found
  }, undefined)
  const share = cases.length ? Math.round(active / cases.length * 100) : 0
  return (
    <section className="case-overview" aria-label="案件概览">
      <header><h2><FolderOpenOutlined /> 案件概览</h2><More label="案件台账" onClick={() => go('cases')} /></header>
      <div className="case-overview-body">
        <div className="case-volume">
          <span>已受理案件</span>
          <div className="case-volume-total">{cases.length}<small>件</small></div>
          <div className="case-meter" aria-hidden="true"><i style={{ width: share + '%' }} /></div>
          <div className="case-meter-caption"><span>在办占比</span><strong>{cases.length ? share + '%' : '—'}</strong></div>
        </div>
        {latest ? (
          <button className="case-file" onClick={() => open(latest)}>
            <span className="case-file-label"><FileTextOutlined /> 最近受理</span>
            <strong>{latest.title}</strong>
            <span className="case-file-number">{latest.data.caseNo}<RightOutlined /></span>
          </button>
        ) : <span className="case-file-empty">暂无已受理案件</span>}
      </div>
    </section>
  )
}
export function Home() {
  const { s, p, go, edit, open } = useDemo(),
    a = access(s, p),
    [tab, setTab] = useState(''),
    [period, setPeriod] = useState('近 7 天'),
    [expandEmptyTrend, setExpandEmptyTrend] = useState(false)
  const cases = projected(s, p, 'cases'),
    tasks = projected(s, p, 'pending'),
    mine = projected(s, p, 'initiated'),
    scheduled = projected(s, p, 'calendar')
      .filter(
        (r) =>
          r.status === '已安排' && (r.data.person === p.id || r.owner === p.id) && r.data.day >= day(),
      )
      .sort((a, b) => (a.data.day + a.data.time).localeCompare(b.data.day + b.data.time))
  const files = cases.filter((r) => r.status === '待归档'),
    working = cases.filter((r) => r.status === '办理中')
  const short = shortcuts.filter(([key]) => a.menus.has(key)).slice(0, 6)
  const availableTabs = [
    ...(a.menus.has('pending') ? ['待我审批'] : []),
    ...(a.menus.has('initiated') ? ['我发起的'] : []),
    ...(a.menus.has('cases') ? ['在办案件'] : []),
  ]
  const { material } = useAppearance()
  const cockpit = material === 'cockpit'
  const horizon = material === 'horizon'
  const tabItems: Record<string, Row[]> = { 待我审批: tasks, 我发起的: mine, 在办案件: working }
  const firstWithItems = (cockpit || horizon) && availableTabs.find(name => tabItems[name].length)
  const chosen = availableTabs.includes(tab) ? tab : firstWithItems || availableTabs[0]
  const items = tabItems[chosen] ?? []
  const notices = a.menus.has('notices') ? projected(s, p, 'notices').filter(row => row.status === '已发布').slice(0, 3) : []
  const stats = [
    {
      name: '在办案件',
      value: working.length,
      unit: '件',
      icon: FolderOpenOutlined,
      page: 'cases',
      params: { status: '办理中' },
      hint: '已受案，正在办理',
      color: 'blue',
    },
    {
      name: '待我审批',
      value: tasks.length,
      unit: '项',
      icon: ScheduleOutlined,
      page: 'pending',
      hint: '当前身份可办理',
      color: 'amber',
    },
    canOperate(s, p, 'finance') && a.menus.has('receipts')
      ? {
          name: '待认领到账',
          value: projected(s, p, 'receipts').filter((r) => r.status === '待认领').length,
          unit: '笔',
          icon: DollarOutlined,
          page: 'receipts',
          params: { status: '待认领' },
          hint: '等待分配至合同',
          color: 'teal',
        }
      : {
          name: '我的日程',
          value: scheduled.length,
          unit: '项',
          icon: CalendarOutlined,
          page: 'calendar',
          params: { person: p.id, status: '已安排', from: day() },
          hint: '今日及后续安排',
          color: 'teal',
        },
    {
      name: '待归档案件',
      value: files.length,
      unit: '件',
      icon: FileProtectOutlined,
      page: 'cases',
      params: { status: '待归档' },
      hint: '已办结，待档案验收',
      color: 'violet',
    },
  ].filter((x) => a.menus.has(x.page))
  const closing = projected(s, p, 'closing')
  const span = period === '近 7 天' ? 7 : 30,
    interval = span === 7 ? 1 : 5,
    bins = Array.from({ length: span / interval }, (_, i) => {
      const end = day(-(span - 1) + i * interval + interval - 1),
        start = day(-(span - 1) + i * interval)
      return {
        label: end.slice(5),
        new: cases.filter((c) => c.data.approved >= start && c.data.approved <= end).length,
        done: closing.filter((c) => c.data.day >= start && c.data.day <= end).length,
      }
    })
  const max = Math.max(2, ...bins.flatMap((x) => [x.new, x.done]))
  const workPanel = (
    <Card
      className="dashboard-card"
      title={
        <Space>
          <ScheduleOutlined />
          {cockpit ? '业务事项' : '业务待办'}
        </Space>
      }
      extra={
        <More
          onClick={() =>
            go(chosen === '在办案件' ? 'cases' : chosen === '我发起的' ? 'initiated' : 'pending')
          }
        />
      }
    >
      {availableTabs.length > 0 && (
        <Segmented
          className="task-tabs"
          shape="round"
          value={chosen}
          options={availableTabs}
          onChange={(v) => setTab(String(v))}
        />
      )}
      <div className="work-list" key={chosen}>
        {items.slice(0, 5).map((r) => (
          <button key={r.id} onClick={() => open(r)}>
            <span className={'work-icon ' + (r.data.process === '报销' ? 'teal' : 'blue')}>
              <FileTextOutlined />
            </span>
            <span className="item-name">
              <strong>{r.title}</strong>
              <small>
                {r.data.process || r.data.type || '业务申请'}　·　{label(s, r.owner)}　·　
                {r.data.node || r.date}
              </small>
            </span>
            <Status value={r.status} />
            <RightOutlined className="muted" />
          </button>
        ))}
        {!items.length && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={
          chosen === '在办案件' ? '暂无在办案件' : chosen === '我发起的' ? '暂无发起记录' : '当前没有待处理事项'
        } />}
      </div>
    </Card>
  )
  const emptyTrend = horizon && bins.every(bin => !bin.new && !bin.done)
  const chartPanel = a.menus.has('cases') && (
    <Card
      className="dashboard-card"
      title={
        <Space>
          <ContainerOutlined />
          案件动态
        </Space>
      }
      extra={
        <Segmented
          shape="round"
          options={['近 7 天', '近 30 天']}
          value={period}
          onChange={(x) => {setPeriod(String(x)); setExpandEmptyTrend(false)}}
        />
      }
    >
      {emptyTrend && <div className="hz-trend-empty">
        <span>{period}无新增受案或结案</span>
        <button type="button" aria-expanded={expandEmptyTrend} onClick={() => setExpandEmptyTrend(v => !v)}>
          {expandEmptyTrend ? '收起图表' : '展开图表'}
        </button>
      </div>}
      {(!emptyTrend || expandEmptyTrend) && <>
      <div className="chart-legend">
        <span>
          <i />
          受案
        </span>
        <span>
          <i />
          结案
        </span>
        <small>单位：件</small>
      </div>
      <div className="chart" role="img" aria-label={period + '案件动态。' + bins.map(b =>
        b.label + '，受案 ' + b.new + ' 件，结案 ' + b.done + ' 件').join('。')}>
        <div className="chart-labels">
          <span>{max}</span>
          <span>{max / 2}</span>
          <span>0</span>
        </div>
        <div className="chart-bars" key={period}>
          {bins.map((b) => (
            <div
              className="bar-group"
              key={b.label}
              title={b.label + ' 受案 ' + b.new + ' 件，结案 ' + b.done + ' 件'}
            >
              <div>
                <i style={{ height: (b.new / max) * 100 + '%' }} />
                <i style={{ height: (b.done / max) * 100 + '%' }} />
              </div>
              <small>{b.label}</small>
            </div>
          ))}
        </div>
      </div>
      </>}
    </Card>
  )
  const shortcutPanel = (
    <ProCard
      variant="outlined"
      className="dashboard-card"
      title={
        <Space>
          <AppstoreOutlined />
          快捷入口
        </Space>
      }
    >
      <div className="shortcuts">
        {short.map(([key, title, Icon], i) => (
          <button
            key={key}
            onClick={() =>
              ['people', 'conflicts'].includes(key) || !allowed(s,p,key,'编辑') ? go(key) : edit(key)
            }
          >
            <span className={'shortcut-icon tone' + i}>
              <Icon />
            </span>
            <span>{title}</span>
          </button>
        ))}
      </div>
    </ProCard>
  )
  const agendaPanel = (
    <Card
      className="dashboard-card"
      title={
        <Space>
          <CalendarOutlined />
          我的日程
        </Space>
      }
      extra={a.menus.has('calendar') ? <More onClick={() => go('calendar')} label="日历" /> : null}
    >
      {scheduled.slice(0, 3).map((r) => (
        <button className="agenda" key={r.id} onClick={() => open(r)}>
          <span className="agenda-time">
            {r.data.time}
            <small>{r.data.day === day() ? '今天' : r.data.day.slice(5)}</small>
          </span>
          <span>
            <strong>{r.title}</strong>
            <small>{r.data.place || r.data.type}</small>
          </span>
        </button>
      ))}
      {!scheduled.length && (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="近期暂无日程" />
      )}
    </Card>
  )
  const noticePanel = a.menus.has('notices') && (
    <Card
      className="dashboard-card"
      title={
        <Space>
          <BellOutlined />
          律所公告
        </Space>
      }
      extra={<More onClick={() => go('notices')} />}
    >
      {notices.map((r) => (
        <button key={r.id} className="bullet-row" onClick={() => open(r)}>
          <span>{r.title}</span>
          <small>{r.date.slice(5)}</small>
        </button>
      ))}
      {!notices.length && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无已发布公告" />}
    </Card>
  )
  if (horizon) return <HorizonHome
    stats={stats.map(item => ({...item, params:item.params as Record<string,string> | undefined}))}
    items={tabItems} tabs={availableTabs} selected={chosen} select={setTab}
    cases={a.menus.has('cases') ? cases : []} shortcuts={short.length > 0 && shortcutPanel} trend={chartPanel} notices={noticePanel} />
  return (
    <div className="home-page">
      <div className="home-overview">
        {a.menus.has('cases') && <CaseOverview cases={cases} active={working.length} />}
        <div className="metrics">
          {stats.map((x) => (
            <button
              className={'metric ' + x.color}
              key={x.name}
              onClick={() => go(x.page, x.params as Record<string, string>)}
            >
              <div className="metric-top">
                <span>{x.name}</span>
                <span className="metric-icon">
                  <x.icon />
                </span>
              </div>
              <strong>
                {x.value}
                <small>{x.unit}</small>
              </strong>
              <div className="metric-foot">
                {x.hint}
                <RightOutlined />
              </div>
            </button>
          ))}
        </div>
      </div>
      {cockpit ? (
        <div className="cockpit-widgets">
          {workPanel}
          {shortcutPanel}
          {chartPanel}
          {agendaPanel}
          {noticePanel}
        </div>
      ) : (
        <div className="dashboard-columns">
          <main>{workPanel}{chartPanel}</main>
          <aside>{shortcutPanel}{agendaPanel}{noticePanel}</aside>
        </div>
      )}
    </div>
  )
}
