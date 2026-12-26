import { RecordDrawer, RecordSections } from './RecordLayout'
import { RecordHeader } from './RecordHeader'
import { useEffect, useState } from 'react'
import { Alert, App, Button, Select, Space, Table, Tag, Upload } from 'antd'
import { DownloadOutlined, UploadOutlined } from '@ant-design/icons'
import { useDemo } from './context'
import { label } from '../domain/model'
import {
  confirmLedger,
  getImportBatch,
  previewLedger,
  recentImports,
  type ImportBatch,
  type ImportBatchSummary,
} from './live'

export function LedgerImportModal({ close, refresh, casesOnly = false, onImported }: {
  close: () => void; refresh: () => Promise<void>; casesOnly?: boolean; onImported?: () => void
}) {
  const { message } = App.useApp()
  const { s } = useDemo()
  const [batch, setBatch] = useState<ImportBatch>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [history, setHistory] = useState<ImportBatchSummary[]>([])
  useEffect(() => {
    if (casesOnly) return
    let active = true
    recentImports()
      .then((list) => {
        if (active) setHistory(list)
      })
      .catch((e) => {
        if (active) setError(e.message)
      })
    return () => {
      active = false
    }
  }, [batch?.id, casesOnly])
  async function restore(id: string) {
    setBusy(true)
    setError('')
    try {
      setBatch(await getImportBatch(id))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const invalid = batch?.rows.filter((row) => row.error).length ?? 0
  async function upload(file: File) {
    setError('')
    setBatch(undefined)
    setBusy(true)
    try {
      setBatch(await previewLedger(file, casesOnly))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  async function submit() {
    if (!batch || invalid || busy) return
    setBusy(true)
    setError('')
    try {
      const result = await confirmLedger(batch.id)
      setBatch(result)
      await refresh()
      message.success(result.rows.length + ' 条记录已加入待核列表')
      close()
      onImported?.()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <RecordDrawer open title={casesOnly ? '导入历史案件' : '导入历史台账'} onClose={busy ? undefined : close} mask={{closable:!busy}} keyboard={!busy}
      footer={<Space><Button disabled={busy} onClick={close}>取消</Button>
        <Button type="primary" disabled={!batch || !!batch.committedAt || invalid>0} loading={busy} onClick={submit}>
          {batch?.committedAt ? '已加入待核列表' : '加入待核列表'}</Button></Space>}>
      <RecordHeader title={batch?.fileName || (casesOnly ? '历史案件台账' : '历史台账导入')} status={batch ? (batch.committedAt ? '已提交' : invalid ? '需修正' : '待提交') : undefined}/>
      <RecordSections sections={[{title:'导入文件',content:
      <Space direction="vertical" size="middle" style={{ width: '100%' }}>
        <p>
          {casesOnly ? '必填原案号、案件名称、案件类型、委托方和原受案日期。可指定承办律师账号、办案团队和保密级别。律师留空时使用确认人，状态留空按办理中处理。每次最多 500 行，确认补录后进入案件台账。'
            : '合同可按民事、刑事、行政、顾问、非诉分类，线下用印可登记原编号和去向。每次最多 500 行。合同和押金期初须填写已立案的案件编号。加入待核列表后，可逐条确认入账。'}
        </p>
        <Space wrap>
          <Button icon={<DownloadOutlined />} href={'/api/oa/settings/import-batches/template' + (casesOnly ? '?casesOnly=true' : '')} download>
            下载 Excel 模板
          </Button>
          <Upload
            accept=".xlsx"
            showUploadList={false}
            disabled={busy}
            beforeUpload={(file) => {
              void upload(file)
              return false
            }}
          >
            <Button icon={<UploadOutlined />} disabled={busy}>
              {batch ? '重新上传' : '选择 Excel 文件'}
            </Button>
          </Upload>
        </Space>
        {history.length > 0 && (
          <Select
            aria-label="最近导入批次"
            placeholder="查看最近 20 个批次"
            style={{ width: '100%' }}
            disabled={busy}
            value={history.some((h) => h.id === batch?.id) ? batch?.id : undefined}
            onChange={restore}
            options={history.map((h) => ({
              value: h.id,
              label: `${new Date(h.createdAt).toLocaleString()}　${h.fileName} · ${h.rowCount} 行 · ${h.committedAt ? '已提交' : h.errorCount ? '需修正' : '待提交'}`,
            }))}
          />
        )}
        {error && <Alert type="error" showIcon title={error} />}
      </Space>},...(batch ? [{title:'核验明细',content:<Space direction="vertical" size="middle" style={{width:'100%'}}>
            <Alert
              type={invalid ? 'warning' : 'success'}
              showIcon
              title={batch.fileName}
              description={`共 ${batch.rows.length} 行，通过 ${batch.rows.length - invalid} 行，需修正 ${invalid} 行。`}
            />
            <Button type="link" href={'/api/oa/settings/import-batches/' + batch.id + '/source'} download>
              下载本批次原文件
            </Button>
            <Table
              rowKey="rowNo"
              size="small"
              scroll={{ x: casesOnly ? 1400 : 740 }}
              pagination={{ pageSize: 8, showSizeChanger: false }}
              dataSource={batch.rows}
              columns={[
                { title: 'Excel 行', dataIndex: 'rowNo', width: 72 },
                { title: '类型', dataIndex: 'entryType', width: 84 },
                { title: '原台账编号', dataIndex: 'originalNo' },
                { title: '记录名称', dataIndex: 'title' },
                ...(casesOnly ? [
                  { title:'案件类型', dataIndex:['caseFields','caseType'] },
                  { title:'委托方', dataIndex:['caseFields','client'] },
                  { title:'对方当事人', dataIndex:['caseFields','opponent'] },
                  { title:'原受案日期', dataIndex:['caseFields','originalDate'] },
                  { title:'案件状态', render: (_: unknown,row: typeof batch.rows[number]) => row.caseFields?.caseState || '办理中' },
                  { title:'承办律师', dataIndex:['caseFields','lawyer'], render:(id?: string) => id ? label(s,id) : '确认人' },
                  { title:'所属团队', dataIndex:['caseFields','team'], render:(id?: string) => id ? label(s,id) : '默认团队' },
                  { title:'保密级别', dataIndex:['caseFields','secret'], render:(value?: string) => value || '普通' },
                ] : [
                  { title: '金额（元）', dataIndex: 'amount', width: 96, align: 'right' as const },
                  { title: '案件编号', dataIndex: 'caseReference' },
                ]),
                {
                  title: '核验结果',
                  dataIndex: 'error',
                  width: 216,
                  render: (value) => value || <Tag color="green">通过</Tag>,
                },
              ]}
            />
        </Space>}] : [])]}/>
    </RecordDrawer>
  )
}
