import { RecordDrawer, RecordSections } from './RecordLayout'
import { RecordHeader } from './RecordHeader'
import { DownloadOutlined } from '@ant-design/icons'
import { App, Button, Card, DatePicker, Select, Space, Statistic, Table } from 'antd'
import { exportLedger } from './ledgerQuery'
import { useEffect, useState } from 'react'
import { csv, useDemo } from './context'
import { allowed, of } from './model'
import { amountOf, money } from './seed'
import { reportLines, reportGroup, type Line } from '../domain/reports'
import { personalIntakeFilter } from '../domain/intakeForm'
import { fetchReport } from './live'
export function Reports() {
  const { s, p, page, open } = useDemo(),
    [range, setRange] = useState<[string, string]>(['', '']),
    [team, setTeam] = useState(''),
    [type, setType] = useState(''),
    [drill, setDrill] = useState(''),
    [group, setGroup] = useState('团队'),
    isFin = page === 'financial'
  const { live } = useDemo()
  const { message } = App.useApp()
  const [remote, setRemote] = useState<Record<string, Line[]>>({})
  const [error, setError] = useState('')
  useEffect(() => {
    if (!live) return
    let active = true
    setRemote({})
    setError('')
    fetchReport(page, range, team, type)
      .then((data) => {
        if (active) setRemote(data)
      })
      .catch((e) => {
        if (active) setError(e.message)
      })
    return () => {
      active = false
    }
  }, [live, s, page, range, team, type])
  const data = live ? remote : reportLines(s, p, isFin, range, team, type)
  const keys = Object.keys(data),
    sum = (lines: Line[]) => lines.reduce((n, x) => n + x.value, 0)
  const groupKey = (l: Line) => reportGroup(s,l,group)
  const labels = [...new Set(Object.values(data).flat().map(groupKey))],
    display = (v: number) => (isFin ? money(amountOf(v)) : String(v))
  const rows = labels.map((n) =>
    Object.fromEntries([
      ['name', n],
      ...keys.map((k) => [k, display(sum(data[k].filter((x) => groupKey(x) === n)))]),
    ]),
  )
  return (
    <div className="ledger-page">
      {error && <p role="alert">{error}</p>}
      <Card className="filter-card" size="small">
        <Space wrap>
          <DatePicker.RangePicker onChange={(_, str) => setRange(str as [string, string])} />
          <Select
            allowClear
            aria-label="按案件归属筛选" placeholder="全部归属"
            options={[personalIntakeFilter, ...of(s, 'departments')
              .filter(r => r.data.type === '办案团队')
              .map(r => ({ value: r.id, label: r.title }))]}
            onChange={(v) => setTeam(v || '')}
          />
          <Select
            allowClear
            placeholder="全部案类"
            options={['民事', '行政', '刑事', '非诉', '顾问'].map((value) => ({ value, label: value }))}
            onChange={(v) => setType(v || '')}
          />
        </Space>
      </Card>
      <div className="report-grid">
        {keys.map((k) => (
          <button key={k} onClick={() => setDrill(k)}>
            <Statistic
              title={k}
              value={isFin ? sum(data[k]) / 100 : sum(data[k])}
              precision={isFin ? 2 : 0}
              prefix={isFin ? '¥' : undefined}
              suffix={isFin ? undefined : '件'}
            />
          </button>
        ))}
      </div>
      <Card
        title={isFin ? '财务核对明细' : '业务分类汇总'}
        extra={
          <Space>
            <Select
              value={group}
              options={['团队', '案类'].map((value) => ({ value, label: '按' + value }))}
              onChange={setGroup}
            />
            {allowed(s, p, page, '导出') && (
              <Button
                icon={<DownloadOutlined />}
                onClick={() => live
                  ? void exportLedger(page,{ from:range[0], to:range[1], team, type, group }).catch(e => message.error(e.message))
                  : csv(page === 'financial' ? '财务统计' : '业务统计', [
                    [group, ...keys],
                    ...rows.map((x) => [x.name, ...keys.map((k) => x[k])]),
                  ])
                }
              >
                导出
              </Button>
            )}
          </Space>
        }
      >
        <Table
          pagination={false}
          rowKey="name"
          dataSource={rows}
          scroll={{ x: 'max-content' }}
          columns={[
            { title: group, dataIndex: 'name' },
            ...keys.map((k) => ({ title: k, dataIndex: k })),
          ]}
        />
        <p className="table-note">
          {isFin
            ? '期间收退按确认日期计算。押金期末 = 期初 + 期间收押 − 期间退押。未认领余额按所选期末计算。'
            : '受案以批准日、结案以办结日、归档以完成日计。在办为所选期间批准且当前仍在办理的案件。点击指标查看纳入统计的记录。'}
        </p>
      </Card>
      <RecordDrawer open={!!drill} onClose={() => setDrill('')} title={drill + ' · 明细'}>
        <RecordHeader title={drill} ownerLabel="纳入统计" owner={(data[drill]?.length || 0) + ' 条记录'}/>
        <RecordSections sections={[{title:'业务明细',content:
        <Table
          rowKey={(_, i) => String(i)}
          scroll={{ x: 440 }}
          size="small"
          dataSource={data[drill] || []}
          columns={[
            {
              title: '业务单据',
              render: (_, l) => (
                <Button
                  type="link"
                  onClick={() => {
                    setDrill('')
                    open(l.r)
                  }}
                >
                  {l.r.title}
                </Button>
              ),
            },
            { title: '日期', dataIndex: 'date' },
            { title: isFin ? '金额（元）' : '数量', render: (_, l) => display(l.value) },
          ]}
          summary={() => (
            <Table.Summary.Row>
              <Table.Summary.Cell index={0}>合计</Table.Summary.Cell>
              <Table.Summary.Cell index={1} />
              <Table.Summary.Cell index={2}>{display(sum(data[drill] || []))}</Table.Summary.Cell>
            </Table.Summary.Row>
          )}
        />
        }]}/>
      </RecordDrawer>
    </div>
  )
}
