import { EditableProTable } from '@ant-design/pro-components'
import { useState } from 'react'
import type { Data, Row } from './catalog'
import { useDemo } from './context'
import { canSee, of } from './model'
export function AllocationLines({
  receipt,
  lines,
  onChange,
}: {
  receipt: Row
  lines: Data[]
  onChange: (rows: Data[]) => void
}) {
  const { s, p } = useDemo(),
    [editing, setEditing] = useState<React.Key[]>([])
  const contracts = of(s, 'contracts').filter(
    (r) => canSee(s, p, r) && (!receipt.caseId || receipt.caseId === r.caseId),
  )
  return (
    <EditableProTable<Data>
      rowKey="key"
      headerTitle="其他应收期次"
      value={lines}
      onChange={(v) => onChange([...v])}
      editable={{
        type: 'multiple',
        editableKeys: editing,
        onChange: setEditing,
        onValuesChange: (_, v) => onChange(v),
        actionRender: (r) => [
          <a key="delete" onClick={() => onChange(lines.filter((x) => x.key !== r.key))}>
            移除
          </a>,
        ],
      }}
      recordCreatorProps={{
        creatorButtonText: '添加分摊行',
        record: () => ({ key: crypto.randomUUID(), contract: '', fee: '0', deposit: '0' }),
        newRecordType: 'dataSource',
      }}
      columns={[
        {
          title: '应收期次',
          dataIndex: 'contract',
          valueType: 'select',
          valueEnum: Object.fromEntries(
            contracts.map((r) => [r.id, { text: r.title + ' · ' + r.data.installment }]),
          ),
        },
        { title: '律师费', dataIndex: 'fee', valueType: 'digit', fieldProps: { min: 0, precision: 2 } },
        {
          title: '押金',
          dataIndex: 'deposit',
          valueType: 'digit',
          fieldProps: { min: 0, precision: 2 },
        },
        {
          title: '操作',
          valueType: 'option',
          render: (_, r) => [
            <a key="edit" onClick={() => setEditing([...editing, r.key])}>
              编辑
            </a>,
          ],
        },
      ]}
      size="small"
    />
  )
}
