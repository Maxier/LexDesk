import { useId, useRef, useState } from 'react'
import { Button, Checkbox, Input, type InputRef, Modal, Space, Table, Tag } from 'antd'

export type RoleMember = { id: string; label: string; username: string; enabled: boolean }
type Props = {
  id?: string
  members: RoleMember[]
  value?: string[]
  onChange?: (ids: string[]) => void
  disabled?: boolean
}
const pageSize = 10

export default function RoleMemberPicker({ id, members, value = [], onChange, disabled }: Props) {
  const summaryId = useId()
  const searchRef = useRef<InputRef>(null)
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<string[]>([])
  const [query, setQuery] = useState('')
  const [selectedOnly, setSelectedOnly] = useState(false)
  const [page, setPage] = useState(1)
  const byId = new Map(members.map(member => [member.id, member]))
  const preview = value.slice(0, 2).map(key => byId.get(key)?.label).filter(Boolean).join('、')
  const selected = new Set(draft)
  const search = query.trim().toLowerCase()
  const filtered = members.filter(member => (!selectedOnly || selected.has(member.id)) &&
    (member.label.toLowerCase().includes(search) || member.username.toLowerCase().includes(search)))

  function start() {
    setDraft(value)
    setPage(1)
    setQuery('')
    setSelectedOnly(false)
    setOpen(true)
  }

  return <>
    <div className="role-member-field">
      <span id={summaryId} aria-live="polite">{value.length === 0 ? '未选择成员' : preview || '已选成员'}
        {value.length > 2 && ' 等 ' + value.length + ' 人'}</span>
      <Button id={id} aria-label="选择成员" aria-haspopup="dialog" aria-describedby={summaryId} disabled={disabled} onClick={start}>选择成员</Button>
    </div>
    <Modal title="选择授权成员" open={open} destroyOnHidden centered width={560} className="role-member-dialog"
      afterOpenChange={visible => { if (visible) searchRef.current?.focus() }}
      okText="确定" cancelText="取消" onCancel={() => setOpen(false)}
      onOk={() => { onChange?.(draft); setOpen(false) }}>
      <div className="role-member-tools">
        <Input ref={searchRef} aria-label="搜索成员" placeholder="搜索姓名或登录账号" allowClear value={query}
          onChange={event => { setQuery(event.target.value); setPage(1) }}/>
        <Checkbox checked={selectedOnly} onChange={event => { setSelectedOnly(event.target.checked); setPage(1) }}>
          只看已选（{draft.length}）
        </Checkbox>
      </div>
      <Table<RoleMember> size="small" rowKey="id" tableLayout="fixed" dataSource={filtered}
        scroll={{ y: 'min(42dvh, 360px)' }}
        locale={{ emptyText: search ? '没有找到匹配的成员' : selectedOnly ? '尚未选择成员' : '暂无成员' }}
        pagination={{ current: Math.min(page, Math.max(1, Math.ceil(filtered.length / pageSize))), pageSize,
          onChange: setPage, size: 'small', showLessItems: true, showSizeChanger: false, hideOnSinglePage: true,
          showTotal: total => '共 ' + total + ' 人' }}
        rowSelection={{ selectedRowKeys: draft, preserveSelectedRowKeys: true,
          getCheckboxProps: member => ({ 'aria-label': [member.label, member.username].filter(Boolean).join(' · ') }),
          getTitleCheckboxProps: () => ({ 'aria-label': '全选本页成员', title: '全选本页成员' }),
          onChange: keys => setDraft(keys.map(String)) }}
        columns={[
          { title: '姓名', dataIndex: 'label', render: (label, member) => <Space wrap>{label}{!member.enabled && <Tag>停用</Tag>}</Space> },
          { title: '登录账号', dataIndex: 'username' },
        ]}/>
    </Modal>
  </>
}
