import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { theme, Button, Segmented } from 'antd'
import { use, init, type EChartsCoreOption, type EChartsType } from 'echarts/core'
import { BarChart, LineChart, PieChart } from 'echarts/charts'
import { GridComponent, TooltipComponent } from 'echarts/components'
import { SVGRenderer } from 'echarts/renderers'
import { useReducedMotion } from '../interaction'
import { useAppearance } from '../Appearance'
import type { AnalyticsResult, LawyerWork } from '../domain/analytics'
import { money } from '../domain/format'

use([BarChart, LineChart, PieChart, GridComponent, TooltipComponent, SVGRenderer])

function Chart({ option, label }: { option: EChartsCoreOption; label: string }) {
  const host = useRef<HTMLDivElement>(null)
  const instance = useRef<EChartsType | null>(null)
  useLayoutEffect(() => {
    const element = host.current!
    const chart = init(element, undefined, { renderer: 'svg' })
    instance.current = chart
    const observer = new ResizeObserver(() => chart.resize())
    observer.observe(element)
    return () => { observer.disconnect(); chart.dispose(); instance.current = null }
  }, [])
  useLayoutEffect(() => { instance.current?.setOption(option, { notMerge: true }) }, [option])
  return <div className="analytics-chart" role="img" aria-label={label} ref={host} />
}

export function FirmCharts({ data, table, onTableChange }: {
  data: AnalyticsResult; table: boolean; onTableChange: (value: boolean) => void
}) {
  const { token } = theme.useToken()
  const { dark } = useAppearance()
  const reduce = useReducedMotion()
  const accent = token.colorPrimary
  const secondary = dark ? '#70d7b4' : '#16826e'
  const text = token.colorTextSecondary
  const line = token.colorBorderSecondary
  const { months, closingsVisible, types, totals } = data
  const [mode, setMode] = useState('finance')
  const finance = mode === 'finance' || !data.casesVisible ? data.finance : null
  const primaryName = finance ? '合同应收' : '受案'
  const secondName = finance ? '律师费核销' : '结案'
  const showSecond = !!finance || closingsVisible
  const font = getComputedStyle(document.body).fontFamily
  const trend = useMemo(() => {
    const primary = finance ? finance.months.map(m => m.accrued / 100) : months.map(m => m.received)
    const second = finance ? finance.months.map(m => m.collected / 100) : months.map(m => m.closed)
    return {
      animation: !reduce, animationDuration: 300, textStyle: { fontFamily: font },
      tooltip: { trigger: 'axis', renderMode: 'richText', confine: true },
      grid: { left: 10, right: 14, top: 15, bottom: 8, containLabel: true },
      xAxis: { type: 'category', data: months.map(m => m.month),
        axisLine: { lineStyle: { color: line } }, axisTick: { show: false },
        axisLabel: { color: text, hideOverlap: true, formatter: (v: string) => Number(v.slice(5)) + '月' } },
      yAxis: { type: 'value', minInterval: finance ? 0.01 : 1, splitNumber: 4,
        max: primary.some(n => n > 0) || (showSecond && second.some(n => n > 0)) ? undefined : 4,
        splitLine: { lineStyle: { color: line, type: 'dashed' } }, axisLabel: { color: text } },
      series: [
        { type: 'bar', name: primaryName, data: primary, barMaxWidth: 38, itemStyle: { color: accent, opacity: 0.76, borderRadius: [4,4,0,0] } },
        ...(showSecond ? [{ type: 'line', name: secondName, data: second, symbol: 'circle', symbolSize: 7,
          itemStyle: { color: secondary }, lineStyle: { width: 3, color: secondary } }] : []),
      ],
    }
  }, [months, finance, showSecond, primaryName, secondName, accent, secondary, reduce, line, text, font])
  const palette = useMemo(() => [accent, secondary, dark ? '#c3acff' : '#8064b4', dark ? '#ffba74' : '#ba752f',
    dark ? '#71c9ea' : '#448da8', dark ? '#ef99b4' : '#b86283'], [accent, secondary, dark])
  const distribution = useMemo(() => ({
    color: palette, animation: !reduce, animationDuration: 300, textStyle: { fontFamily: font },
    tooltip: { trigger: 'item', renderMode: 'richText', confine: true, formatter: '{b}  {c} 件（{d}%）' },
    series: [{ type: 'pie', radius: ['67%', '87%'], center: ['50%', '50%'], padAngle: types.length > 1 ? 2 : 0,
      label: { show: false }, labelLine: { show: false }, emphasis: { scaleSize: 3 },
      data: types.map(v => ({ name: v.name, value: v.count })) }],
  }), [types, palette, reduce, font])
  return <div className="analytics-plots">
    <section className="analytics-panel">
      <header><div><h2>{finance ? '应收与律师费核销' : '委托业务量'}</h2><p>{finance ? '每月新增合同应收、当月核销的律师费（元）' : '按月统计件数'}</p></div>
        <div className="analytics-chart-controls">
        {data.finance && data.casesVisible && <Segmented aria-label="经营趋势指标" size="small" value={mode} onChange={setMode}
          options={[{value:'finance',label:'收款'},{value:'cases',label:'案件'}]} />}
        <Button size="small" aria-pressed={table} onClick={() => onTableChange(!table)}>{table ? '查看图表' : '查看数据'}</Button>
        </div>
      </header>
      {table ? <div className="analytics-scroll"><table><caption className="analytics-sr">月度经营数据</caption>
        <thead><tr><th>月份</th><th>{primaryName}</th>{showSecond && <th>{secondName}</th>}</tr></thead>
        <tbody>{months.map((m, i) => <tr key={m.month}><th scope="row">{m.month}</th><td>{finance ? money(finance.months[i].accrued / 100) : m.received}</td>{showSecond && <td>{finance ? money(finance.months[i].collected / 100) : m.closed}</td>}</tr>)}</tbody>
      </table></div> : <>
        <div className="analytics-key"><span><i className="bar" style={{ color: accent }}/>{primaryName}</span>{showSecond && <span><i style={{ color: secondary }}/>{secondName}</span>}</div>
        <Chart option={trend} label="月度经营趋势，可切换为数据表" />
      </>}
    </section>
    {data.casesVisible && <section className="analytics-panel">
      <header><div><h2>业务构成</h2><p>各案类占期间新增委托的比重</p></div></header>
      {types.length > 0 ? <div className="analytics-distribution">
        <div className="analytics-ring"><Chart option={distribution} label={'受案共 ' + totals.received + ' 件，分类明细见图例'} />
          <div className="analytics-ring-label"><strong>{totals.received}</strong><span>件受案</span></div>
        </div>
        <ul className="analytics-types">{types.map((t, index) =>
          <li key={t.name}><i style={{ backgroundColor: palette[index % palette.length] }}/><span>{t.name}</span><b>{t.count} 件 · {(t.count / totals.received).toLocaleString('zh-CN', { style: 'percent', maximumFractionDigits: 1 })}</b></li>)}</ul>
      </div> : <div className="analytics-empty">所选期间暂无受案记录</div>}
    </section>}
  </div>
}

export function AgingChart({ work }: { work: LawyerWork }) {
  const { token } = theme.useToken()
  const reduce = useReducedMotion()
  const { dark } = useAppearance()
  const [table, setTable] = useState(false)
  const assistColor = dark ? '#d2b7ff' : '#8465ac'
  const option = useMemo(() => ({
    animation: !reduce, animationDuration: 260, textStyle: { fontFamily: getComputedStyle(document.body).fontFamily },
    tooltip: { trigger: 'axis', renderMode: 'richText', confine: true },
    grid: { left: 4, right: 16, top: 8, bottom: 8, containLabel: true },
    xAxis: { type: 'value', minInterval: 1, max: work.lead + work.assist ? undefined : 4,
      axisLabel: { color: token.colorTextSecondary }, splitLine: { lineStyle: { color: token.colorBorderSecondary, type: 'dashed' } } },
    yAxis: { type: 'category', inverse: true, data: work.aging.map(v => v.name),
      axisTick: { show: false }, axisLine: { show: false }, axisLabel: { color: token.colorTextSecondary } },
    series: [{ name:'主办', key:'lead', color:token.colorPrimary }, { name:'协办', key:'assist', color:assistColor }].map(series => ({
      name:series.name, type:'bar', stack:'cases', barMaxWidth:17,
      data:work.aging.map(b => series.key === 'lead' ? b.lead : b.assist), itemStyle:{color:series.color},
    })),
  }), [work, reduce, token, assistColor])
  return <section className="analytics-panel"><header><div><h2>在办案件已办理多久</h2><p>从受案日算起，按本人在案件中的职责分组</p></div>
    <Button size="small" aria-pressed={table} onClick={() => setTable(!table)}>{table ? '查看图表' : '查看数据'}</Button></header>
    {table ? <div className="analytics-scroll"><table><caption className="analytics-sr">在办案件时长明细</caption>
      <thead><tr><th>办理时长</th><th>主办</th><th>协办</th></tr></thead>
      <tbody>{work.aging.map(b => <tr key={b.name}><th scope="row">{b.name}</th><td>{b.lead}</td><td>{b.assist}</td></tr>)}</tbody>
    </table></div> : work.lead + work.assist > 0 ? <>
      <div className="analytics-key"><span><i className="bar" style={{color:token.colorPrimary}}/>主办</span><span><i className="bar" style={{color:assistColor}}/>协办</span></div>
      <Chart option={option} label="主办与协办案件的办理时长分布，可切换为数据表" /></> : <div className="analytics-empty">目前没有本人在办的案件</div>}
  </section>
}
