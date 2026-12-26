import { useEffect, useState } from 'react'
import {
  AccountBookOutlined,
  BankOutlined,
  CalculatorOutlined,
  CarOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  FileExcelOutlined,
  FilePdfOutlined,
  FileWordOutlined,
  HistoryOutlined,
  InboxOutlined,
  MedicineBoxOutlined,
  RightOutlined,
  SolutionOutlined,
} from '@ant-design/icons'
import {
  Alert,
  Button,
  Card,
  Drawer,
  Form,
  InputNumber,
  List,
  Select,
  Space,
  Tag,
  Typography,
  Upload,
} from 'antd'
import { calculatorRegion, firmCalculators, regionLabels, type Calculator, type Line, type Values } from './calculators'
import { calculationParameters } from '../domain/calculationRule'
import { day } from '../domain/format'
import { useDemo } from '../demo/context'
import { csrf, request } from '../demo/live'
import './tools.css'

const icons = {
  lawyer: SolutionOutlined,
  court: BankOutlined,
  arbitration: AccountBookOutlined,
  injury: MedicineBoxOutlined,
  traffic: CarOutlined,
  loan: CalculatorOutlined,
}
const conversions = {
  pdf: {
    title: 'PDF 转 Word',
    icon: FileWordOutlined,
    hint: '自动识别扫描件中的中英文，将框线清晰的规则表格还原为可编辑的 Word 单元格，并保留空白填写栏。复杂版式及印章请对照原件核对。最多 60 页。',
  },
  docx: { title: 'Word 转 PDF', icon: FilePdfOutlined, hint: '按 Word 文档的页面设置导出 PDF。' },
  xlsx: {
    title: 'Excel 转 PDF',
    icon: FileExcelOutlined,
    hint: '按工作簿的打印区域、纸张和分页设置导出 PDF。',
  },
}
type Format = keyof typeof conversions
type HistoryRow = {
  id: string
  sourceName: string
  resultName: string
  createdAt: string
  error: string | null
}
const money = (v: number) => v.toLocaleString('zh-CN', { style: 'currency', currency: 'CNY' })
const fileUrl = (id: string) => '/api/oa/work/conversions/' + id + '/file'

function CalculatorForm({ config }: { config: Calculator }) {
  const [form] = Form.useForm<Values>()
  const values = Form.useWatch([], form) || {}
  const [lines, setLines] = useState<Line[]>()
  const initial = Object.fromEntries(
    config.fields.filter((f) => f.initial !== undefined).map((f) => [f.key, f.initial]),
  )
  return (
    <div className="tools-stack">
      <Card size="small">
        <p className="tool-scope">{config.scope}</p>
        <Form
          form={form}
          layout="vertical"
          initialValues={initial}
          onValuesChange={() => setLines(undefined)}
          onFinish={(v) => setLines(config.run(v))}
        >
          <div className="tool-inputs">
            {config.fields
              .filter((f) => !f.show || f.show({ ...initial, ...values }))
              .map((f) => (
                <Form.Item
                  key={f.key}
                  name={f.key}
                  label={f.label}
                  preserve={false}
                  rules={[
                    { required: true, message: '请填写' + f.label },
                    ...(f.options
                      ? []
                      : [
                          {
                            type: 'number' as const,
                            min: f.min,
                            max: f.max,
                            message: '请输入有效范围内的数值',
                          },
                        ]),
                  ]}
                >
                  {f.options ? (
                    <Select
                      placeholder="请选择"
                      options={f.options.map(([value, label]) => ({ value, label }))}
                    />
                  ) : (
                    <InputNumber
                      min={f.min}
                      max={f.max}
                      precision={f.precision}
                      controls={false}
                      style={{ width: '100%' }}
                    />
                  )}
                </Form.Item>
              ))}
          </div>
          <Space>
            <Button type="primary" htmlType="submit">
              计算
            </Button>
            <Button
              onClick={() => {
                form.resetFields()
                setLines(undefined)
              }}
            >
              重置
            </Button>
          </Space>
        </Form>
      </Card>
      {lines && (
        <Card size="small" title="计算明细" aria-live="polite">
          {lines.map((row) => (
            <div key={row.name} className="tool-line">
              <div>
                {row.name}
                {row.detail && <small>{row.detail}</small>}
              </div>
              <strong>{money(row.amount)}</strong>
            </div>
          ))}
          <div className="tool-total">
            {config.resultLabel}
            <strong>{money(lines.reduce((a, b) => a + b.amount, 0))}</strong>
          </div>
        </Card>
      )}
      {config.sources && (
        <div className="tool-sources">
          <span>计算依据</span>
          {config.sources.map(([name, url]) => (
            <a key={url} href={url} target="_blank" rel="noreferrer">
              {name}
            </a>
          ))}
        </div>
      )}
    </div>
  )
}

function ConversionForm({
  kind,
  onBusy,
  showHistory,
}: {
  kind: Format
  onBusy: (v: boolean) => void
  showHistory: () => void
}) {
  const [file, setFile] = useState<File>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState<HistoryRow>()
  async function convert() {
    if (!file || busy) return
    setBusy(true)
    onBusy(true)
    setError('')
    setSaved(undefined)
    try {
      const data = new FormData()
      data.append('file', file)
      const response = await request('work/conversions', {
        method: 'POST',
        headers: { 'X-CSRF-TOKEN': await csrf() },
        body: data,
      })
      const row: HistoryRow = await response.json()
      if (row.error) setError(row.error)
      else setSaved(row)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
      onBusy(false)
    }
  }
  return (
    <Card size="small">
      <div className="tools-stack">
        <Typography.Text>{conversions[kind].hint}</Typography.Text>
        <Upload.Dragger
          accept={'.' + kind}
          multiple={false}
          maxCount={1}
          disabled={busy}
          showUploadList={false}
          beforeUpload={(f) => {
            setSaved(undefined)
            setError('')
            setFile(undefined)
            if (!f.name.toLowerCase().endsWith('.' + kind) || !f.size || f.size > 10 * 1024 * 1024)
              setError('请选择 10 MB 以内的非空 .' + kind + ' 文件')
            else setFile(f)
            return false
          }}
        >
          <p className="ant-upload-drag-icon">
            <InboxOutlined />
          </p>
          <p>{file ? file.name : '点击或拖入文件'}</p>
          <Typography.Text type="secondary">.{kind} · 最大 10 MB</Typography.Text>
        </Upload.Dragger>
        <Space>
          <Button type="primary" loading={busy} disabled={!file} onClick={convert}>
            {busy && kind === 'pdf' ? '正在识别文字和表格…' : '开始转换'}
          </Button>
          <Button type="link" disabled={busy} onClick={showHistory}>
            转换历史
          </Button>
        </Space>
        {error && <Alert type="error" showIcon title={error} />}
        {saved && (
          <Alert
            type="success"
            showIcon
            title="转换完成"
            description={
              <a href={fileUrl(saved.id)} download={saved.resultName}>
                下载 {saved.resultName}
              </a>
            }
          />
        )}
      </div>
    </Card>
  )
}

function History() {
  const [offset, setOffset] = useState(0)
  const [rows, setRows] = useState<HistoryRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError('')
    setRows([])
    request('work/conversions?offset=' + offset, { signal: controller.signal })
      .then((r) => r.json())
      .then((items) => {
        if (!controller.signal.aborted) setRows(items)
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message)
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [offset])
  return (
    <Card size="small">
      <Typography.Paragraph type="secondary">
        历史文件保留转换时的版本。要使用最新的识别效果，请重新上传原文件并转换。
      </Typography.Paragraph>
      {error && <Alert type="error" title={error} />}
      <List
        loading={loading}
        dataSource={rows.slice(0, 20)}
        locale={{ emptyText: '暂无转换记录' }}
        renderItem={(r) => (
          <List.Item
            extra={
              !r.error && (
                <a href={fileUrl(r.id)} download={r.resultName}>
                  下载
                </a>
              )
            }
          >
            <List.Item.Meta
              avatar={r.error ? <ClockCircleOutlined /> : <CheckCircleOutlined />}
              title={r.sourceName}
              description={
                <>
                  {new Date(r.createdAt).toLocaleString('zh-CN')}
                  <br />
                  {r.error || r.resultName}
                </>
              }
            />
          </List.Item>
        )}
      />
      {(offset > 0 || rows.length > 20) && (
        <Space>
          <Button disabled={loading || !offset} onClick={() => setOffset(offset - 20)}>
            上一页
          </Button>
          <Button disabled={loading || rows.length <= 20} onClick={() => setOffset(offset + 20)}>
            下一页
          </Button>
        </Space>
      )}
    </Card>
  )
}

export default function OfficeTools() {
  const { live, s } = useDemo()
  const [active, setActive] = useState('')
  const [busy, setBusy] = useState(false)
  const region = calculatorRegion(s.firmProfile)
  const today = day()
  const policies = new Map<string, (typeof s.rows)[number]>()
  for (const row of s.rows) {
    const { applies, effective, version, type } = row.data
    if (row.kind !== 'rules' || type !== '办案计算' || !['已生效', '历史版本'].includes(row.status) || effective > today) continue
    const prior = policies.get(applies)
    if (!prior || Number(version) > Number(prior.data.version)) policies.set(applies, row)
  }
  const parameters = Object.fromEntries(
    Array.from(policies, ([name, row]) => [name, calculationParameters(name, row.data.parameters)]),
  )
  const calculators = firmCalculators(region, parameters)
  const calc = calculators[active]
  const policy = policies.get(calc?.name)
  const conversion = conversions[active as Format]
  const tile = (key: string, label: string, Icon: typeof FileWordOutlined) => (
    <button className="tool-tile" key={key} aria-label={label} onClick={() => setActive(key)}>
      <span className="tool-icon">
        <Icon />
      </span>
      <strong>{label}</strong>
      <RightOutlined className="tool-arrow" />
    </button>
  )
  return (
    <div className="tools-stack">
      <Card title="办案计算" extra={<Tag color="blue">{regionLabels[region]}</Tag>}>
        <div className="tool-grid">
          {Object.entries(icons).map(([id, Icon]) => calculators[id] && tile(id, calculators[id].name, Icon))}
        </div>
      </Card>
      <Card title="文件转换">
        <div className="tool-grid">
          {Object.entries(conversions).map(([id, item]) => tile(id, item.title, item.icon))}
          {tile('history', '我的转换历史', HistoryOutlined)}
        </div>
      </Card>
      <Drawer
        open={!!calc || !!conversion || active === 'history'}
        title={calc?.name || conversion?.title || '我的转换历史'}
        size="min(600px, 100vw)"
        onClose={() => {
          if (!busy) setActive('')
        }}
        closable={!busy}
        keyboard={!busy}
        mask={{ closable: !busy }}
        destroyOnHidden
      >
        {calc ? (
          <>{policy && <Alert showIcon type={policy.data.value==='暂停'?'warning':'info'} title={(policy.data.value==='暂停'?'暂停测算 · ':'')+policy.data.basis} description={'规则 V'+policy.data.version+' · 生效日 '+policy.data.effective}/>}
          {policy?.data.value!=='暂停' && <CalculatorForm key={region+'-'+active+'-'+(policy?.data.version || 'builtin')} config={calc}/>}</>
        ) : !live ? (
          <Alert
            type="info"
            title="请登录律所工作区使用文件转换"
            description="转换服务和个人历史需要登录账号。"
          />
        ) : conversion ? (
          <ConversionForm
            key={active}
            kind={active as Format}
            onBusy={setBusy}
            showHistory={() => setActive('history')}
          />
        ) : (
          active === 'history' && <History />
        )}
      </Drawer>
    </div>
  )
}
