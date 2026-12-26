import { RecordDrawer, RecordSections } from './RecordLayout'
import { RecordHeader } from './RecordHeader'
import { PlusOutlined, SearchOutlined, UploadOutlined } from '@ant-design/icons'
import { Alert, App, Button, Card, Empty, Form, Input, Popconfirm, Select, Space, Spin, Switch, Table, Tag, Upload } from 'antd'
import { useEffect, useState } from 'react'
import { sealCategories } from '../domain/catalog'
import { allowed } from './model'
import { useDemo } from './context'
import { deleteSeal, loadSeals, saveSeal, sealImage, setOpinionSeal, type SealEntry } from './sealLibraryApi'
import { DeleteButton } from './DeleteButton'
import dayjs from 'dayjs'

function SealEditor({entry, close, saved}: {entry?:SealEntry; close:()=>void; saved:(value:SealEntry)=>void}) {
  const [form] = Form.useForm<{name:string; category:string; enabled:boolean}>()
  const [image,setImage] = useState<File>()
  const [localUrl,setLocalUrl] = useState('')
  const [busy,setBusy] = useState(false), [error,setError] = useState('')
  const [id] = useState(()=>entry?.id ?? crypto.randomUUID())
  useEffect(()=>{
    if (!image) return
    const url=URL.createObjectURL(image)
    setLocalUrl(url)
    return ()=>URL.revokeObjectURL(url)
  },[image])
  const name = Form.useWatch('name',form)
  const preview = localUrl || (entry ? sealImage(entry) : '')
  async function submit(values:{name:string;category:string;enabled:boolean}) {
    if (!entry && !image) {setError('请选择印章图片');return}
    setBusy(true);setError('')
    try {saved(await saveSeal(id,entry?.revision ?? 0,values.name,values.category,values.enabled,image))}
    catch(e) {setError((e as Error).message)} finally {setBusy(false)}
  }
  return <RecordDrawer title={entry?'编辑印章':'新增印章'} open onClose={()=>{if(!busy) close()}}
    footer={<Space style={{display:'flex',justifyContent:'flex-end'}}><Button disabled={busy} onClick={close}>取消</Button>
      <Button type="primary" loading={busy} onClick={()=>form.submit()}>保存</Button></Space>}>
    <Form form={form} layout="horizontal" colon={false} onFinish={submit} initialValues={entry ?? {category:sealCategories[0],enabled:true}}>
      <RecordHeader title={name || entry?.name || '印章资料'} status={entry ? (entry.enabled ? '启用' : '停用') : '未保存'}/>
      <RecordSections sections={[{title:'印章资料',content:<div className="record-form-grid">
        <Form.Item name="name" label="印章名称" rules={[{required:true,whitespace:true,message:'请输入印章名称'}]}>
          <Input maxLength={80} placeholder="例如：总所合同专用章"/>
        </Form.Item>
        <Form.Item name="category" label="印章类别" rules={[{required:true}]}><Select options={sealCategories.map(value=>({value}))}/></Form.Item>
        <Form.Item name="enabled" label="启用印章" valuePropName="checked"><Switch/></Form.Item>
      </div>},{title:'印章图片',content:<>
        {preview && <div style={{padding:12,marginBottom:12,textAlign:'center',background:'#fff'}}><img alt="当前印章图样" src={preview} style={{maxWidth:'100%',height:124,objectFit:'contain'}}/></div>}
        <Upload accept="image/png,image/jpeg" showUploadList={false} beforeUpload={file=>{
          if (!['image/png','image/jpeg'].includes(file.type) || file.size>2*1024*1024) setError('请选择 2 MB 以内的 PNG 或 JPG 图片')
          else {setImage(file);setError('')}
          return false
        }}><Button icon={<UploadOutlined/>}>{preview?'更换图片':'上传章图'}</Button></Upload>
        <p className="ant-typography ant-typography-secondary">PNG 或 JPG，最大 2 MB。透明底 PNG 可以保留印章下方的合同文字。</p>
      </>}]}/>
      {error && <Alert type="error" showIcon title={error} style={{marginTop:12}}/>}
    </Form>
  </RecordDrawer>
}

export default function SealLibrary() {
  const {s,p,live}=useDemo(), {message}=App.useApp()
  const canEdit=allowed(s,p,'sealLibrary','编辑')
  const [rows,setRows]=useState<SealEntry[]>([]), [loading,setLoading]=useState(true), [error,setError]=useState('')
  const [word,setWord]=useState(''), [status,setStatus]=useState<boolean>(), [reload,setReload]=useState(0)
  const [editing,setEditing]=useState<SealEntry|'new'>(), [changing,setChanging]=useState('')
  useEffect(()=>{
    if (!live) return
    const controller=new AbortController()
    setLoading(true);setError('')
    loadSeals(undefined,controller.signal).then(setRows).catch(e=>{if (!controller.signal.aborted) setError(e.message)})
      .finally(()=>{if(!controller.signal.aborted) setLoading(false)})
    return ()=>controller.abort()
  },[live,reload])
  function updated() {setReload(n=>n+1);setEditing(undefined);void message.success('印章已保存')}
  async function toggle(row:SealEntry, opinion=false) {
    setChanging(row.id)
    try {
      if (opinion) await setOpinionSeal(row)
      else await saveSeal(row.id,row.revision,row.name,row.category,!row.enabled)
      updated()
    }
    catch(e) {void message.error((e as Error).message);setReload(n=>n+1)} finally {setChanging('')}
  }
  if (!live) return <Empty description="请登录律所工作台维护印章"/>
  const visible=rows.filter(r=>(status===undefined || r.enabled===status) && (r.name+r.category).includes(word.trim()))
  return <Card title="印章列表" extra={canEdit && <Button type="primary" icon={<PlusOutlined/>} onClick={()=>setEditing('new')}>新增印章</Button>}>
    <Space wrap style={{marginBottom:16}}>
      <Input allowClear aria-label="搜索印章" placeholder="搜索印章名称或类别" prefix={<SearchOutlined/>} value={word} onChange={e=>setWord(e.target.value)}/>
      <Select aria-label="印章状态" allowClear placeholder="全部状态" style={{width:120}} value={status===undefined?undefined:String(status)}
        onChange={v=>setStatus(v===undefined?undefined:v==='true')} options={[{label:'启用',value:'true'},{label:'停用',value:'false'}]}/>
    </Space>
    {error ? <Alert type="error" title={error} action={<Button onClick={()=>setReload(n=>n+1)}>重试</Button>}/> :
    <Spin spinning={loading}><Table<SealEntry> rowKey="id" scroll={{x:640}} dataSource={visible}
      locale={{emptyText:word||status!==undefined?'没有匹配的印章':'尚未维护印章'}}
      pagination={{pageSize:10,hideOnSinglePage:true}} columns={[
        {title:'印章名称',dataIndex:'name',render:(name:string,r)=><Space size={14}><img src={sealImage(r)} alt="" loading="lazy" style={{width:48,height:48,padding:3,objectFit:'contain',background:'white',border:'1px solid #e7ebf1',borderRadius:6}}/>{name}</Space>},
        {title:'印章类别',dataIndex:'category'},
        {title:'状态',render:(_,r)=><Space wrap><Tag color={r.enabled?'success':'default'}>{r.enabled?'启用':'停用'}</Tag>
          {r.opinionDefault && <Tag color="blue">意见书用章</Tag>}</Space>},
        {title:'更新时间',render:(_,r)=>dayjs(r.updatedAt).format('YYYY-MM-DD HH:mm')},
        ...(canEdit?[{title:'操作',key:'actions',render:(_:unknown,r:SealEntry)=><Space>
          <Button type="link" size="small" onClick={()=>setEditing(r)}>编辑</Button>
          {r.enabled && <Popconfirm title={r.opinionDefault?'取消意见书用章？':'指定「'+r.name+'」作为全所合同审查意见书用章？'}
            description="更换或取消后，使用原章的待审意见书需退补并重新定位。" onConfirm={()=>toggle(r,true)} okText="确认" cancelText="取消">
            <Button type="link" size="small" loading={changing===r.id}>{r.opinionDefault?'取消指定':'设为意见书用章'}</Button>
          </Popconfirm>}
          <Popconfirm title={r.enabled?'停用这枚印章？':'重新启用这枚印章？'} onConfirm={()=>toggle(r)} okText="确认" cancelText="取消">
            <Button type="link" size="small" loading={changing===r.id}>{r.enabled?'停用':'启用'}</Button>
          </Popconfirm>
          <DeleteButton name={r.name} remove={async()=>{await deleteSeal(r);setReload(n=>n+1)}}/></Space>}]:[]),
      ]}/></Spin>}
    {editing && <SealEditor entry={editing==='new'?undefined:editing} close={()=>setEditing(undefined)} saved={updated}/>}
  </Card>
}
