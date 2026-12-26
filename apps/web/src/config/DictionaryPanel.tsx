import { useState } from 'react'
import { ArrowDownOutlined, ArrowUpOutlined, EditOutlined, PlusOutlined, SearchOutlined } from '@ant-design/icons'
import { Button, Card, Empty, Form, Input, Modal, Space, Switch, Table, Tag, Typography } from 'antd'
import { useDemo } from '../demo/context'
import { allowed } from '../domain/model'
import { activeValues, dictionaries, saveDictionary, type Dictionary, type DictionaryItem } from '../domain/dictionaries'

type Edit = { mode: 'create' | 'rename' | 'add' | 'edit'; source: Dictionary; index?: number }
const titles = { create: '新增字典', rename: '修改字典名称', add: '新增选项', edit: '修改选项' }

export default function DictionaryPanel() {
  const { s, p, commit } = useDemo()
  const writable = allowed(s, p, 'dictionaries', '配置')
  const all = dictionaries(s)
  const [code, setCode] = useState(all[0].code)
  const [query, setQuery] = useState('')
  const [edit, setEdit] = useState<Edit>()
  const [busy, setBusy] = useState(false)
  const filtered = all.filter(d => [d.title,d.code,d.usage,...d.items.map(i => i.value)]
    .some(t => t.toLowerCase().includes(query.trim().toLowerCase())))
  const current = filtered.find(d => d.code === code) ?? filtered[0]
  const custom = filtered.filter(d => !d.usage)
  const system = filtered.filter(d => d.usage)

  async function persist(d: Dictionary, create = false) {
    if (busy) return
    const values = { code: d.code.trim(), title: d.title.trim(), items: JSON.stringify(d.items) }
    const action = create ? '新增字典' : '维护字典'
    setBusy(true)
    try {
      const ok = await commit((store, actor) => saveDictionary(store, actor, values, create),
        create ? '已新增字典' : '已更新字典', { type: 'dictionary', action, values })
      if (ok) {
        if (edit) setQuery('')
        setCode(values.code)
        setEdit(undefined)
      }
    } finally { setBusy(false) }
  }
  function submit(data: { title: string; code: string; value: string }) {
    if (!edit) return
    const { source, mode, index } = edit
    const items = [...source.items]
    if (mode === 'add') items.push({ value: data.value, enabled: true })
    if (mode === 'edit' && index != null) items[index] = { ...items[index], value: data.value }
    if (mode === 'create') return persist({ ...source, code: data.code, title: data.title,
      items: [{ value: data.value, enabled: true }] }, true)
    return persist({ ...source, items, title: mode === 'rename' ? data.title : source.title })
  }
  function move(index: number, delta: number) {
    const items = [...current.items]
    const [item] = items.splice(index, 1)
    items.splice(index + delta, 0, item)
    void persist({ ...current, items })
  }
  function directory(title: string, rows: Dictionary[]) {
    if (!rows.length) return null
    return <section>
      <h3>{title} · {rows.length}</h3>
      {rows.map(d => <button key={d.code} type="button" disabled={busy}
        aria-pressed={current?.code === d.code} onClick={() => setCode(d.code)}>
        <span>{d.title}</span><small>{activeValues(d.items).length}</small>
      </button>)}
    </section>
  }
  const name = edit?.mode === 'rename' || edit?.mode === 'create'
  return <div className="settings-split dictionary-page">
    <Card className="settings-directory" title="字典目录" extra={writable &&
      <Button type="link" size="small" icon={<PlusOutlined/>} disabled={busy}
        onClick={() => setEdit({ mode: 'create', source: { code: '', title: '', usage: '', fixed: false, items: [] } })}>新增字典</Button>}>
      <Input allowClear prefix={<SearchOutlined/>} placeholder="搜索字典或选项" value={query} onChange={e => setQuery(e.target.value)}/>
      <div className="dictionary-list">
        {directory('自定义字典', custom)}
        {directory('系统字典', system)}
        {!current && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="未找到匹配的字典"/>}
      </div>
    </Card>
    {current && <Card className="settings-panel" title={<Space>
      {current.title}
      {!current.usage && writable && <Button type="text" size="small" aria-label="修改字典名称" icon={<EditOutlined/>}
        disabled={busy} onClick={() => setEdit({mode:'rename', source:current})}/>}
      <Tag>{current.usage ? '系统字典' : '自定义字典'}</Tag>
    </Space>} extra={writable && !current.fixed &&
      <Button type="primary" disabled={busy} icon={<PlusOutlined/>} onClick={() => setEdit({mode:'add',source:current})}>新增选项</Button>}>
      <div className="dictionary-meta">
        <span>字典编码　<code>{current.code}</code></span>
        <span>{current.usage ? '关联业务　' + current.usage : '可在表单设计器中绑定此字典'}</span>
      </div>
      <Table<DictionaryItem> rowKey="value" dataSource={current.items} pagination={false} size="middle"
        columns={[
          { title: '顺序', width: 72, render: (_,__,index) => index + 1 },
          { title: '选项名称', dataIndex: 'value', render: value => <span style={{overflowWrap:'anywhere'}}>{value}</span> },
          { title: '启用状态', width: 128, render: (_,item,index) =>
            <Switch aria-label={item.value + '启用状态'} checked={item.enabled} checkedChildren="启用" unCheckedChildren="停用"
              disabled={!writable || busy || (item.enabled && activeValues(current.items).length === 1)}
              onChange={enabled => void persist({ ...current,
                items: current.items.map((x,i) => i === index ? { ...x, enabled } : x) })}/> },
          { title: '操作', width: 174, hidden: !writable, render: (_,item,index) => <Space size={4}>
            <Button size="small" type="text" aria-label={'上移' + item.value} disabled={busy || index === 0}
              icon={<ArrowUpOutlined/>} onClick={() => move(index,-1)}/>
            <Button size="small" type="text" aria-label={'下移' + item.value} disabled={busy || index === current.items.length-1}
              icon={<ArrowDownOutlined/>} onClick={() => move(index,1)}/>
            {!current.fixed && <Button type="link" size="small" disabled={busy}
              onClick={() => setEdit({mode:'edit',source:current,index})}>编辑</Button>}
          </Space> },
        ]}/>
      <Typography.Paragraph type="secondary" className="dictionary-note">
        {current.fixed && '选项关联业务规则，仅可启停和排序。'}变更对新填写的表单生效，已提交的单据保留原值。
      </Typography.Paragraph>
    </Card>}
    {edit && <Modal open title={titles[edit.mode]} onCancel={() => setEdit(undefined)} maskClosable={!busy}
      okText="保存" cancelText="取消" confirmLoading={busy} okButtonProps={{htmlType:'submit',form:'dictionary-edit'}}>
      <Form id="dictionary-edit" layout="vertical" onFinish={submit}
        initialValues={{ title:edit.source.title, value: edit.index == null ? '' : edit.source.items[edit.index].value }}>
        {name && <Form.Item name="title" label="字典名称" rules={[{required:true,whitespace:true,message:'请输入字典名称'}]}>
          <Input maxLength={40} placeholder="例如 用品类别" autoFocus/>
        </Form.Item>}
        {edit.mode === 'create' && <Form.Item name="code" label="字典编码" extra="用于表单关联，保存后不可修改"
          rules={[{required:true,pattern:/^[a-z][a-z0-9_]{0,39}$/,message:'以小写字母开头，仅用小写字母、数字、下划线'}]}>
          <Input maxLength={40} placeholder="例如 supply_type"/>
        </Form.Item>}
        {edit.mode !== 'rename' && <Form.Item name="value" label={edit.mode === 'create' ? '首个选项' : '选项名称'}
          extra={edit.mode === 'edit' && '如审批条件引用了原值，请一并核对流程配置。'}
          rules={[{required:true,whitespace:true,message:'请输入选项名称'}]}>
          <Input maxLength={60} autoFocus={!name}/>
        </Form.Item>}
      </Form>
    </Modal>}
  </div>
}
