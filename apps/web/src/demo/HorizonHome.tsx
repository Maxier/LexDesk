import { CalendarOutlined, ClockCircleOutlined, EnvironmentOutlined, FileDoneOutlined, FileTextOutlined, FolderOpenOutlined, LeftOutlined, PlusOutlined, RightOutlined } from '@ant-design/icons'
import { Empty } from 'antd'
import { byDeadline, deadlineLabel } from '../domain/deadlines'
import { useMinute } from './useMinute'
import { useState, type ReactNode } from 'react'
import type { Data, Row } from './catalog'
import { useDemo } from './context'
import { access, allowed, label, projected } from './model'
import { day } from './seed'
import { occurs } from '../domain/ledger'

type Overview = { name: string; value: number; page: string; params?: Data; hint: string }
type Props = {
  stats: Overview[]
  items: Record<string, Row[]>
  tabs: string[]
  selected: string
  select: (tab: string) => void
  cases: Row[]
  shortcuts: ReactNode
  trend: ReactNode
  notices: ReactNode
}

function WeekAgenda({ today }: { today: string }) {
  const { s, p, go, open, edit } = useDemo()
  const [offset, setOffset] = useState(0)
  const date = day(offset)
  const start = offset - (new Date(date + 'T12:00:00').getDay() + 6) % 7
  const week = Array.from({length: 7}, (_, i) => day(start + i))
  const events = projected(s, p, 'calendar').filter(row => row.status === '已安排' && (row.owner === p.id || row.data.person === p.id))
  const entries = events.filter(r => occurs(r, date)).sort((a,b) => (a.data.time || '').localeCompare(b.data.time || ''))
  const title = new Date(date + 'T12:00:00').toLocaleDateString('zh-CN',{year:'numeric',month:'long'})
  return <section className="hz-panel hz-agenda" aria-label="我的日程">
    <header><h2>我的日程</h2>
      <button className="hz-more" onClick={() => go('calendar')}>查看日历 <RightOutlined /></button>
    </header>
    <div className="hz-month">
      <strong>{title}</strong>
      <button aria-label="上一周" onClick={() => setOffset(offset - 7)}><LeftOutlined /></button>
      <button onClick={() => setOffset(0)}>今天</button>
      <button aria-label="下一周" onClick={() => setOffset(offset + 7)}><RightOutlined /></button>
    </div>
    <div className="hz-week">{week.map((v,i) => (
      <button key={v} aria-label={v} aria-pressed={v === date} data-today={v === today}
        data-busy={events.some(r => occurs(r,v))} onClick={() => setOffset(start + i)}>
        <span>{'一二三四五六日'[i]}</span><b>{Number(v.slice(-2))}</b>
      </button>
    ))}</div>
    <div className="hz-events" aria-live="polite">
      {entries.map(r => <button key={r.id} className="hz-event" onClick={() => open(r)}
        data-type={/期限|截止/.test(r.data.type) ? 'deadline' : /拜访|外出/.test(r.data.type) ? 'visit' : 'meeting'}>
        <time>{r.data.time}<small>{r.data.endTime}</small></time>
        <span className="hz-axis" />
        <span className="hz-event-info"><strong>{r.title}</strong><small>
          {r.data.place ? <EnvironmentOutlined /> : <ClockCircleOutlined />}{r.data.place || r.data.type}
        </small></span>
      </button>)}
      {!entries.length && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当天暂无日程" />}
    </div>
    {allowed(s,p,'calendar','编辑') &&
      <button className="hz-event-new" aria-label="新增日程" onClick={() => edit('calendar', undefined, { day: date, person:p.id })}><PlusOutlined /> 新增日程</button>}
  </section>
}

const target: Record<string,string> = { 待我审批:'pending', 我发起的:'initiated', 在办案件:'cases' }
function Inbox({items, tabs, selected, select, today, now}: Pick<Props,'items'|'tabs'|'selected'|'select'> & {today:string; now:string}) {
  const { s, go, open } = useDemo()
  const rows = selected === '待我审批' ? [...items[selected]].sort(byDeadline) : items[selected]
  const cases = selected === '在办案件'
  return <section className="hz-panel hz-inbox" aria-label="业务事项">
    <header><h2>业务事项</h2>
      <button className="hz-more" onClick={() => go(target[selected], cases ? {status:'办理中'} : undefined)}>查看全部 <RightOutlined /></button>
    </header>
    <div className="hz-tabs" role="group" aria-label="事项类型">
      {tabs.map(tab => <button key={tab} aria-pressed={tab===selected} onClick={() => select(tab)}>{tab}<span>{items[tab].length}</span></button>)}
    </div>
    <div className="hz-tasks">
      {rows.slice(0,5).map(r => {
        const kind = r.data.process || r.data.type || '业务申请'
        const Icon = cases ? FolderOpenOutlined : /报销|开票/.test(kind) ? FileDoneOutlined : FileTextOutlined
        const due = selected === '待我审批' && r.data.due
        return <button key={r.id} className="hz-task" onClick={() => open(r)}>
          <span className="hz-record-icon" data-billing={Icon === FileDoneOutlined}><Icon /></span>
          <span><strong>{r.title}</strong><small>{cases ? r.data.caseNo : kind}　·　{label(s,r.owner)}</small></span>
          <span className="hz-node">{r.data.node && r.data.node.trim() !== r.status.trim() ? r.data.node : r.date.slice(0,10)}</span>
          {due ? <span className="hz-due" data-urgent={due.slice(0,10) <= today}>{deadlineLabel(due,today,now)}</span>
            : <span className="hz-state">{r.status}</span>}<RightOutlined />
        </button>
      })}
      {!rows.length && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={cases ? '暂无在办案件' : selected === '我发起的' ? '暂无发起记录' : '当前没有待处理事项'} />}
    </div>
  </section>
}

export function HorizonHome(props: Props) {
  const { s, p, go, open } = useDemo()
  const { menus } = access(s,p)
  const { today, hour, now } = useMinute()
  const greeting = hour < 6 ? '凌晨好' : hour < 12 ? '上午好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好'
  const date = new Date(today + 'T12:00:00')
  const latest = props.cases.reduce<Row | undefined>((best, row) =>
    !best || (row.data.approved || row.date) > (best.data.approved || best.date) ? row : best, undefined)
  const hasSide = menus.has('calendar') || props.shortcuts || props.notices
  const hasMain = props.tabs.length || props.trend
  return <div className="hz-home">
    <section className="hz-hero" aria-label="工作概览">
      <div className="hz-welcome">
        <h1>{greeting}，{p.title}</h1>
        <time dateTime={today}><CalendarOutlined />{date.toLocaleDateString('zh-CN',{year:'numeric',month:'long',day:'numeric'})}　{'星期'+'日一二三四五六'[date.getDay()]}</time>
      </div>
      {props.stats.length>0 && <div className="hz-stats">
        {props.stats.map(item => <button key={item.name} title={item.hint} onClick={() => go(item.page,item.params)}>
          <span>{item.name} <RightOutlined /></span><strong>{item.value.toLocaleString('zh-CN')}</strong>
        </button>)}
      </div>}
    </section>
    <div className={'hz-grid' + (hasSide && hasMain ? '' : ' is-single')}>
      {!!hasMain && <main>
        {!!props.tabs.length && <Inbox {...props} today={today} now={now}/>}
        {props.trend}
        {latest && <button className="hz-panel hz-last" onClick={() => open(latest)}><FolderOpenOutlined /> 最近受理
          <strong>{latest.title}</strong><span>{latest.data.caseNo}</span><RightOutlined /></button>}
      </main>}
      {!!hasSide && <aside>
        {menus.has('calendar') && <WeekAgenda key={today} today={today} />}
        {props.shortcuts}
        {props.notices}
      </aside>}
    </div>
  </div>
}
