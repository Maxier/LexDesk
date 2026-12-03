import { RecordDrawer, RecordSections } from './RecordLayout'
import { RecordHeader } from './RecordHeader'
import { useEffect, useState } from 'react'
import { Alert, App, Button, Select, Space, Table, Tag, Upload } from 'antd'
import { DownloadOutlined, UploadOutlined } from '@ant-design/icons'
import {
  confirmLedger,
  getImportBatch,
  previewLedger,
  recentImports,
  type ImportBatch,
  type ImportBatchSummary,
} from './live'

export function LedgerImportModal({ close, refresh }: { close: () => void; refresh: () => Promise<void> }) {
  const { message } = App.useApp()
  const [batch, setBatch] = useState<ImportBatch>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [history, setHistory] = useState<ImportBatchSummary[]>([])
  useEffect(() => {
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
  }, [batch?.id])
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
      setBatch(await previewLedger(file))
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
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <RecordDrawer open title="导入历史台账" onClose={busy ? undefined : close} mask={{closable:!busy}} keyboard={!busy}
      footer={<Space><Button disabled={busy} onClick={close}>取消</Button>
        <Button type="primary" disabled={!batch || !!batch.committedAt || invalid>0} loading={busy} onClick={submit}>
          {batch?.committedAt ? '已加入待核列表' : '加入待核列表'}</Button></Space>}>
      <RecordHeader title={batch?.fileName || '历史台账导入'} status={batch ? (batch.committedAt ? '已提交' : invalid ? '需修正' : '待提交') : undefined}/>
      <RecordSections sections={[{title:'导入文件',content:
      <Space direction="vertical" size="middle" style={{ width: '100%' }}>
        <p>
          按模板填写，每次最多 500 行。合同和押金期初须填写已立案的案件编号。加入待核列表后，可逐条确认入账。
        </p>
        <Space wrap>
          <Button icon={<DownloadOutlined />} href="/api/oa/settings/import-batches/template" download>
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
              scroll={{ x: 740 }}
              pagination={{ pageSize: 8, showSizeChanger: false }}
              dataSource={batch.rows}
              columns={[
                { title: 'Excel 行', dataIndex: 'rowNo', width: 72 },
                { title: '类型', dataIndex: 'entryType', width: 84 },
                { title: '原台账编号', dataIndex: 'originalNo' },
                { title: '记录名称', dataIndex: 'title' },
                { title: '金额（元）', dataIndex: 'amount', width: 96, align: 'right' },
                { title: '案件编号', dataIndex: 'caseReference' },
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
