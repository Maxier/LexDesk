import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Alert, Button, Pagination, Segmented, Skeleton } from 'antd'
import dayjs from 'dayjs'
import { ArrowRightOutlined, CalendarOutlined, FieldTimeOutlined, FileTextOutlined, FundOutlined,
  FileAddOutlined, FolderOpenOutlined, TeamOutlined, WalletOutlined } from '@ant-design/icons'
import { money } from '../domain/format'
import { analytics, type AnalyticsPage, type AnalyticsPeriod, type AnalyticsResult } from '../domain/analytics'
import { indexedQueryStore } from '../domain/model'
import { useDemo } from './context'
import { request } from './live'
import { AgingChart, FirmCharts } from './AnalyticsCharts'
import './analytics.css'

const periodOptions = [3, 6, 12].map(value => ({ label: '近 ' + value + ' 个月', value }))

function Metric({ label, value, unit, hint, icon }: {
  label: string; value: string | number; unit: string; hint: string; icon: ReactNode
}) {
  return <div className="analytics-metric"><div className="analytics-metric-title">{icon}<span>{label}</span></div>
    <div className="analytics-value"><strong>{typeof value === 'number' ? value.toLocaleString('zh-CN') : value}</strong><span>{unit}</span></div>
    <small>{hint}</small></div>
}

function FirmAnalysis({ data }: { data: AnalyticsResult }) {
  const [monthlyTable, setMonthlyTable] = useState(false)
  return <>
    <div className="analytics-metrics">
      {data.casesVisible && <Metric label="新增委托" value={data.totals.received} unit="件" hint="期间内获批受理的案件" icon={<FileAddOutlined />} />}
      {data.closingsVisible && <Metric label="受结案净增" value={data.totals.received - data.totals.closed} unit="件" hint="期间受案数减去办结数" icon={<FundOutlined />} />}
      {data.finance && data.fees !== null ? <>
        <Metric label="新增合同应收" value={money(data.finance.accrued / 100)} unit="元" hint="按合同期次登记日计入" icon={<FileTextOutlined />} />
        <Metric label="律师费核销" value={money(data.fees / 100)} unit="元" hint="按核销日期汇总律师费" icon={<WalletOutlined />} />
      </> : data.casesVisible && <>
        <Metric label="在办案件总量" value={data.totals.active} unit="件" hint="当前可见范围，含往期受案" icon={<FolderOpenOutlined />} />
        <Metric label="在办团队" value={data.teams.filter(t => t.id && t.active > 0).length} unit="个" hint="当前有在办案件的团队" icon={<TeamOutlined />} />
      </>}
    </div>
    {(data.casesVisible || data.finance) && <FirmCharts data={data} table={monthlyTable} onTableChange={setMonthlyTable} />}
    {data.casesVisible ? <section className="analytics-panel">
      <header><div><h2>案件办理情况</h2><p>按当前在办件数排序，个人办理的案件单独汇总</p></div></header>
      {data.teams.length ? <div className="analytics-scroll"><table><thead><tr><th>案件归属</th><th>期间受案</th>
        {data.closingsVisible && <th>期间结案</th>}<th>当前在办</th></tr></thead><tbody>
        {data.teams.map(team => <tr key={team.id}><th scope="row">{team.name}</th><td>{team.received}</td>
          {data.closingsVisible && <td>{team.closed}</td>}<td>{team.active}</td></tr>)}
      </tbody></table></div> : <div className="analytics-empty compact">当前范围暂无办案记录</div>}
    </section> : <Alert type="info" showIcon title="当前角色未获案件台账的查看权限" />}
  </>
}

function LawyerAnalysis({ data, periods, refreshing }: { data: AnalyticsResult; periods: ReactNode; refreshing: boolean }) {
  const { s, p, go, open } = useDemo()
  const [agendaType, setAgendaType] = useState('全部')
  const [selectedDate, setSelectedDate] = useState('')
  const [reviewPage, setReviewPage] = useState(1)
  const { work, scheduled } = data
  if (!work) return <Alert type="error" showIcon title="个人分析数据未加载，请刷新重试" />
  const matching = scheduled?.filter(item => agendaType === '全部' || agendaType === item.type) ?? []
  const days = Array.from({ length: 7 }, (_, i) => dayjs(data.end).add(i, 'day'))
  const agenda = selectedDate ? matching.filter(item => item.date === selectedDate) : matching
  const pageSize = 6
  const current = Math.min(reviewPage, Math.max(1, Math.ceil(work.completed.length / pageSize)))
  function openRecord(id: string, fallback: 'calendar' | 'cases') {
    const r = s.rows.find(row => row.id === id)
    if (r) open(r)
    else go(fallback)
  }
  return <>
    <div className="analytics-metrics">
      {data.casesVisible && <>
        <Metric label="主办在办" value={work.lead} unit="件" hint="由我负责推进的案件" icon={<FolderOpenOutlined />} />
        <Metric label="协办在办" value={work.assist} unit="件" hint="我参与协助的案件" icon={<TeamOutlined />} />
      </>}
      {scheduled && <>
        <Metric label="未来七天开庭" value={scheduled.filter(d => d.type === '开庭').length} unit="场" hint="含今天，由我负责的开庭安排" icon={<CalendarOutlined />} />
        <Metric label="未来七天提交期限" value={scheduled.filter(d => d.type === '提交期限').length} unit="项" hint="来自我的提交期限日程" icon={<FieldTimeOutlined />} />
      </>}
    </div>
    <div className="analytics-plots lawyer-plots">
      {data.casesVisible && <AgingChart work={work} />}
      {scheduled && <section className="analytics-panel"><header><div><h2>未来七天日程</h2><p>含今天，共 {scheduled.length} 项安排</p></div>
        <Button type="link" onClick={() => go('calendar', { person: p.id })}>我的日程 <ArrowRightOutlined /></Button></header>
        <Segmented className="analytics-agenda-filter" aria-label="日程类型" size="small" value={agendaType} onChange={setAgendaType} options={['全部','开庭','提交期限']} />
        <div className="analytics-week" role="group" aria-label="按日期筛选日程">{days.map((date, i) => {
          const key = date.format('YYYY-MM-DD')
          const count = matching.filter(item => item.date === key).length
          return <button type="button" key={key} aria-pressed={selectedDate === key} aria-label={key + '，' + count + ' 项'}
            onClick={() => setSelectedDate(selectedDate === key ? '' : key)}>
            <span>{i === 0 ? '今天' : date.format('ddd')}</span><b>{date.format('D')}</b><small>{count} 项</small>
          </button>
        })}</div>
        {agenda.length ? <ul className="analytics-agenda">{agenda.map(item => <li key={item.id}>
          <button onClick={() => openRecord(item.id, 'calendar')}><time>{item.date.slice(5)} {item.time}</time>
            <strong>{item.title}</strong><span>{item.type}</span><ArrowRightOutlined /></button>
        </li>)}</ul> : <div className="analytics-empty compact">{selectedDate ? '当天暂无符合条件的日程' : agendaType === '全部' ? '未来七天暂无已安排的日程' : '未来七天暂无' + agendaType + '安排'}</div>}
      </section>}
    </div>
    {data.pending !== null && data.pending > 0 && <Button className="analytics-pending" onClick={() => go('pending')}>处理待我审批（{data.pending}） <ArrowRightOutlined /></Button>}
    {data.closingsVisible && <section className="analytics-panel" aria-busy={refreshing}><header><div><h2>我的办结复盘</h2>
      <p>{data.start} 至 {data.end} · 本人主办或协办</p></div>{periods}</header>
      {refreshing ? <Skeleton active paragraph={{rows:2}} /> : work.completed.length ? <>
        <div className="analytics-review-summary"><span>期间办结 <b>{work.completed.length} 件</b></span>
          {work.medianDays !== null && <span>办理用时中位数 <b>{work.medianDays} 天</b></span>}</div>
        <div className="analytics-scroll"><table><thead><tr><th>案件</th><th>办结日期</th><th>受案至办结</th></tr></thead><tbody>
          {work.completed.slice((current - 1) * pageSize, current * pageSize).map(item =>
            <tr key={item.id}><th scope="row"><Button type="link" onClick={() => openRecord(item.id, 'cases')}>{item.title}</Button></th>
              <td>{item.closed}</td><td>{item.days === null ? '日期待核对' : item.days + ' 天'}</td></tr>)}
        </tbody></table></div>
        {work.completed.length > pageSize && <Pagination align="end" size="small" current={current} total={work.completed.length} pageSize={pageSize} showSizeChanger={false} onChange={setReviewPage} />}
      </> : <div className="analytics-empty compact">所选期间没有已办结的案件</div>}
    </section>}
    {!data.casesVisible && <Alert type="info" showIcon title="当前角色未获案件台账的查看权限" />}
  </>
}

export default function Analytics({ page }: { page: AnalyticsPage }) {
  const { s, p, live, firmName } = useDemo()
  const personal = page === 'lawyerAnalytics'
  const [period, setPeriod] = useState<AnalyticsPeriod>(6)
  const [retry, setRetry] = useState(0)
  const [response, setResponse] = useState<{ data?: AnalyticsResult; error?: string; period: number }>()
  const demo = useMemo(() => live ? undefined : analytics(indexedQueryStore(s), p, page, period), [live, s, p, page, period])
  useEffect(() => {
    if (!live) return
    const controller = new AbortController()
    request('reports/pages/' + page + '?months=' + period, { signal: controller.signal })
      .then(r => r.json() as Promise<AnalyticsResult>)
      .then(data => { if (!controller.signal.aborted) setResponse({ data, period }) })
      .catch(error => { if (!controller.signal.aborted) setResponse({ error: error.message, period }) })
    return () => controller.abort()
  }, [live, s, page, period, retry])
  const data = live ? response?.data : demo
  const refreshing = live && response?.period !== period
  const error = live && response?.period === period && response.error
  const periods = <Segmented aria-label="统计期间" value={period} options={periodOptions} onChange={value => setPeriod(value as AnalyticsPeriod)} />

  return <article className="lex-analytics">
    <div className="analytics-heading"><div><h1>{personal ? '律师个人分析' : '经营分析'}</h1>
      {data && <p>{personal ? data.scope : [firmName, data.scope].filter(Boolean).join(' · ')}<span> / </span>{personal ? '截至 ' + data.end : data.start + ' 至 ' + data.end}</p>}
    </div>{!personal && periods}</div>
    {error ? <Alert type="error" showIcon title={error} action={<Button onClick={() => setRetry(n => n + 1)}>重试</Button>} /> :
      !data ? <Skeleton active paragraph={{ rows: 6 }} /> : personal
        ? <LawyerAnalysis data={data} periods={periods} refreshing={refreshing} />
        : <div className="analytics-firm" aria-busy={refreshing}><FirmAnalysis data={data} /></div>}
  </article>
}
