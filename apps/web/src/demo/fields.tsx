import { FileOutlined, InboxOutlined } from '@ant-design/icons'
import { DrawerForm } from '@ant-design/pro-components'
import {
  Alert,
  App,
  AutoComplete,
  Button,
  Checkbox,
  Empty,
  Form,
  Input,
  InputNumber,
  Select,
  Space,
  Upload,
} from 'antd'
import { useEffect, useRef, useState } from 'react'
import type { OverlayMotion } from '../interaction'
import { DateField } from '../DateField'
import {
  actions,
  join,
  list,
  specs,
  type Data,
  type Field,
  type Row,
  type Store,
} from './catalog'
import { FormFields } from '../config/FormFields'
import { designedFormWidth } from '../config/DesignedFormDrawer'
import { businessForm, type Submission } from '../domain/applicationForm'
import { processNames } from './catalog'
import { editorRows, editorSections } from './editorLayout'
import { RecordHeader } from './RecordHeader'
import { RecordDrawer, RecordSections, type RecordSection } from './RecordLayout'
import RolePagePermissions from './RolePagePermissions'
import { useDemo } from './context'
import { archiveCategories, archiveRequired, partyLinks, access, canSee, label, of, rule, save, submit } from './model'
import { leaveDetails, leaveFieldShown } from '../domain/leave'
import { day } from './seed'
import { downloadFile, uploadFile } from './live'
const names: Record<string, string> = {
  people: 'people',
  peopleMulti: 'people',
  role: 'roles',
  rolesMulti: 'roles',
  dept: 'departments',
  teams: 'departments',
  teamsMulti: 'departments',
  client: 'clients', party:'clients',
  case: 'intake',
  letter: 'letters',
  contract: 'contracts',
}
export const displayFile = (v: string) => v.split('~')[0]
let database: Promise<IDBDatabase> | undefined
function filesDB() {
  return (database ??= new Promise<IDBDatabase>((yes, no) => {
    const r = indexedDB.open('lexdesk-demo-files', 1)
    r.onupgradeneeded = () => r.result.createObjectStore('files')
    r.onsuccess = () => yes(r.result)
    r.onerror = () => {
      database = undefined
      no(r.error)
    }
  }))
}
export async function clearDemoFiles() {
  const db = await filesDB()
  await new Promise<void>((yes, no) => {
    const tx = db.transaction('files', 'readwrite')
    tx.objectStore('files').clear()
    tx.oncomplete = () => yes()
    tx.onerror = () => no(tx.error)
    tx.onabort = () => no(tx.error)
  })
}
async function keepFile(key: string, file: File) {
  const db = await filesDB()
  await new Promise<void>((resolve, reject) => {
    const t = db.transaction('files', 'readwrite')
    t.objectStore('files').put(file, key)
    t.oncomplete = () => resolve()
    t.onerror = () => reject(t.error)
    t.onabort = () => reject(t.error)
  })
}
export function UploadField({ value = [], onChange }: { value?: string[]; onChange?: (v: string[]) => void }) {
  const { live } = useDemo()
  const { message } = App.useApp()
  const [queue, setQueue] = useState<{ file: File; error: boolean }[]>([])
  const [busy, setBusy] = useState(false)
  async function add(files: File[]) {
    setBusy(true)
    const result = [...value],
      failed: File[] = []
    for (const file of files) {
      if (result.some((v) => displayFile(v) === file.name)) {
        void message.warning('重复文件：' + file.name)
        continue
      }
      try {
        const key = file.name.replace(/、|~/g, '_') + '~' + crypto.randomUUID()
        if (live) result.push(await uploadFile(file))
        else {
          await keepFile(key, file)
          result.push(key)
        }
      } catch {
        failed.push(file)
      }
    }
    onChange?.(result)
    setQueue(failed.map((file) => ({ file, error: true })))
    setBusy(false)
  }
  return (
    <>
      <Upload.Dragger
        disabled={busy}
        multiple
        showUploadList={false}
        beforeUpload={(file, files) => {
          if (file === files[0]) void add(files)
          return false
        }}
      >
        <InboxOutlined style={{ fontSize: 26, color: '#1677ff' }} />
        <div>{busy ? '正在保存附件…' : '点击或拖入文件，支持多选'}</div>
      </Upload.Dragger>
      <Space wrap>
        {value.map((v) => (
          <Button key={v} size="small" onClick={() => onChange?.(value.filter((x) => x !== v))}>
            {displayFile(v)} ×
          </Button>
        ))}
      </Space>
      {queue.length > 0 && (
        <Button danger onClick={() => void add(queue.map((f) => f.file))}>
          重试 {queue.length} 个失败文件
        </Button>
      )}
      {!live && (
        <Button
          type="link"
          size="small"
          onClick={() =>
            onChange?.([...new Set([...value, '示例委托合同.pdf', '示例笔录.pdf', '示例风险告知书.pdf'])])
          }
        >
          使用演示附件
        </Button>
      )}
    </>
  )
}
export function Attachment({ id, title, loan }: { id: string; title: string; loan?: string }) {
  const { live } = useDemo()
  const [open, setOpen] = useState(false),
    [url, setUrl] = useState(''),
    [mime, setMime] = useState(''),
    [error, setError] = useState('')
  useEffect(() => {
    if (!open || !id.includes('~')) return
    let active = true,
      link = ''
    if (live) {
      void downloadFile(id, loan)
        .then((blob) => {
          if (!active) return
          link = URL.createObjectURL(blob)
          setUrl(link)
          setMime(blob.type)
        })
        .catch(() => setError('附件不可用或未获授权'))
    } else
      void filesDB()
        .then((db) => {
          const req = db.transaction('files').objectStore('files').get(id)
          req.onsuccess = () => {
            if (!active) return
            const blob = req.result as File | undefined
            if (blob) {
              link = URL.createObjectURL(blob)
              setUrl(link)
              setMime(blob.type)
            } else setError('此浏览器中找不到该附件')
          }
          req.onerror = () => setError('读取失败')
        })
        .catch(() => setError('读取失败'))
    return () => {
      active = false
      if (link) URL.revokeObjectURL(link)
      setUrl('')
    }
  }, [open, id, live, loan])
  return (
    <>
      <Button type="link" icon={<FileOutlined />} onClick={() => setOpen(true)}>
        {displayFile(id)}
      </Button>
      <RecordDrawer open={open} onClose={() => setOpen(false)} title="附件详情"
        footer={url && !error ? <Button type="primary" href={url} download={displayFile(id)}>下载附件</Button> : undefined}>
        <RecordHeader title={displayFile(id)} />
        <RecordSections sections={[{title:'文件预览',content:<div className="drawer-preview">
        {error ? (
          <Alert type="warning" title={error} />
        ) : id.includes('~') ? (
          url ? (
            <>
              {mime.startsWith('image/') ? (
                <img alt={displayFile(id)} src={url} />
              ) : mime === 'application/pdf' ? (
                <iframe title="文件预览" src={url} />
              ) : (
                <Empty description="此格式可下载查看" />
              )}
            </>
          ) : (
            <p>读取附件中…</p>
          )
        ) : (
          <div className="paper">
            <small>明衡律师事务所 · 演示样本</small>
            <h2>{displayFile(id).replace(/\.pdf$/, '')}</h2>
            <p>所属业务　{title}</p>
            <p>本页用于核对材料类型、所属事项和版本。</p>
          </div>
        )}
        </div>}]}/>
      </RecordDrawer>
    </>
  )
}
export function optionsFor(s: Store, p: Row, f: Field) {
  if (f.type === 'actions') return actions.map((value) => ({ value, label: value }))
  if (f.options) return f.options.map((value) => ({ value, label: value }))
  const kind = names[f.type || '']
  if (!kind || (kind==='clients' && !access(s,p).menus.has('clients'))) return []
  return of(s, kind)
    .filter(
      (r) =>
        !['已删除', '停用'].includes(r.status) &&
        canSee(s, p, r) &&
        (f.type !== 'case' || !!r.data.caseNo) &&
        (f.type !== 'dept' || r.data.type === '部门') &&
        (!f.type?.startsWith('teams') || r.data.type === '办案团队'),
    )
    .map((r) => ({ value: f.type==='party' ? '@client:'+r.id : r.id, label: kind==='clients' ? [r.title,r.id,r.data.identity].filter(Boolean).join(' · ') : r.title }))
}
const multi = (f: Field) =>
  f.type?.endsWith('Multi') || ['menus', 'actions', 'tags', 'party', 'upload'].includes(f.type || '')
function StageFields({ value = '[]', onChange }: { value?: string; onChange?: (v: string) => void }) {
  const { s } = useDemo(),
    rows: Data[] = JSON.parse(value || '[]'),
    roles = of(s, 'roles').filter((r) => r.status === '启用' && list(r.data.actions).includes('审批'))
  const update = (id: string, key: string, v: string) =>
    onChange?.(JSON.stringify(rows.map((row) => (row.id === id ? { ...row, [key]: v } : row))))
  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      {rows.map((r, i) => (
        <div key={r.id} className="stage-editor">
          <Input
            aria-label="节点名称"
            placeholder="节点名称"
            value={r.name}
            onChange={(e) => update(r.id, 'name', e.target.value)}
          />
          <Select
            style={{ minWidth: 130 }}
            placeholder="审批岗位"
            value={r.role || undefined}
            options={roles.map((x) => ({ value: x.id, label: x.title }))}
            onChange={(v) => update(r.id, 'role', v)}
          />
          <InputNumber
            aria-label="触发节点的最低金额"
            addonBefore="金额 ≥"
            min={0}
            value={Number(r.threshold || 0)}
            onChange={(v) => update(r.id, 'threshold', String(v || 0))}
          />
          <Space>
            <Button
              size="small"
              disabled={!i}
              onClick={() => {
                const copy = [...rows]
                ;[copy[i - 1], copy[i]] = [copy[i], copy[i - 1]]
                onChange?.(JSON.stringify(copy))
              }}
            >
              上移
            </Button>
            <Button
              size="small"
              onClick={() => onChange?.(JSON.stringify(rows.filter((x) => x.id !== r.id)))}
            >
              移除
            </Button>
          </Space>
        </div>
      ))}
      <Button
        onClick={() =>
          onChange?.(
            JSON.stringify([...rows, { id: crypto.randomUUID(), name: '', role: '', threshold: '0' }]),
          )
        }
      >
        添加审批节点
      </Button>
    </Space>
  )
}
export function FieldInput({ f }: { f: Field }) {
  const { s, p } = useDemo()
  let control
  if (f.type === 'stages') control = <StageFields />
  else if (f.type === 'archiveMulti') control = <Select mode="multiple" allowClear placeholder="整卷借阅，或选择指定材料" options={f.options?.map(id=>({value:id,label:label(s,id)}))}/>
  else if (f.type === 'categoryName') control = <AutoComplete allowClear options={optionsFor(s,p,f)}
    filterOption={(input,option)=>String(option?.label || '').includes(input)} placeholder="选择目录分类或输入其他分类"/>
  else if (f.type === 'upload') control = <UploadField />
  else if (f.type === 'actions') control = <Checkbox.Group options={actions} />
  else if (f.type === 'tags' || f.options || names[f.type || ''])
    control = (
      <Select
        allowClear
        showSearch={true}
        optionFilterProp="label"
        mode={f.type === 'tags' || f.type==='party' ? 'tags' : multi(f) ? 'multiple' : undefined}
        options={optionsFor(s, p, f)}
        tokenSeparators={['、', '，']}
        placeholder={'请选择或填写' + f.label}
      />
    )
  else if (f.type === 'money' || f.type === 'number')
    control = (
      <InputNumber min={0} precision={f.type === 'money' ? 2 : undefined} style={{ width: '100%' }} />
    )
  else if (f.type === 'textarea') control = <Input.TextArea rows={3} />
  else if (f.type === 'date') control = <DateField />
  else control = <Input type={f.type === 'time' ? 'time' : 'text'} allowClear />
  return (
    <Form.Item
      name={f.key}
      label={f.label}
      rules={f.required ? [{ required: true, message: '请填写' + f.label }] : []}
      extra={f.tip}
    >
      {control}
    </Form.Item>
  )
}
export function valuesOf(obj: Record<string, unknown>, fields: Field[]): Data {
  return Object.fromEntries(
    fields.map((f) => [
      f.key,
      Array.isArray(obj[f.key]) ? join(obj[f.key] as string[]) : String(obj[f.key] ?? '').trim(),
    ]),
  )
}
export interface EditorState {
  kind: string
  row?: Row
  defaults?: Data
}
export function Editor({ state, open, afterOpenChange, close }: { state: EditorState; close: () => void } & OverlayMotion) {
  const { s, p, live, commit } = useDemo(),
    [form] = Form.useForm(),
    [error, setError] = useState('')
  const { kind, row } = state,
    fields = live && kind === 'flows' ? specs.flows.fields.map(f => f.key === 'process'
      ? { ...f, options: f.options?.filter(type => type !== '受案') } : f) : specs[kind].fields,
    intake = kind === 'intake'
  const initial: Record<string, unknown> = {}
  for (const f of fields) {
    const existing: Data = row
      ? { ...row.data, title: row.title, team: row.team, caseId: row.caseId, status: row.status }
      : {}
    let v = existing[f.key] ?? state.defaults?.[f.key]
    if (!v && !row)
      v =
        (
          {
            team: list(p.data.teams)[0],
            lawyer: p.id,
            person: p.id,
            handover: p.id,
            copies: '1',
            feeBasis: rule(s, '收费标准'),
            due: day(7),
            end: day(365),
            year: day().slice(0, 4),
            leaveStartTime:'09:00', leaveEndTime:'18:00', endSession:'下午',
            checklist: join(archiveRequired(s,state.defaults?.caseId || '')),
            time: '09:00',
            endTime: '10:00',
            remind: '30',
            version: '1',
          } as Data
        )[f.key] || (f.type === 'date' ? day() : f.options?.[0] || '')
    if (row && kind === 'office' && row.data.type === '请假' && !v) v = ({leaveEnd:row.data.day,leaveMode:'整天'} as Data)[f.key]
    if (row && f.type==='party') v=join(partyLinks(row,f.key as 'client'|'opponent').map(link=>link.id ? '@client:'+link.id : link.name))
    initial[f.key] = multi(f)
      ? list(v)
      : f.type === 'money' || f.type === 'number'
        ? v
          ? Number(v)
          : undefined
        : v || undefined
  }
  const [leaveMode,setLeaveMode] = useState(String(initial.leaveMode || '整天'))
  const [formTeam,setFormTeam] = useState(String(initial.team || row?.team || list(p.data.teams)[0] || ''))
  const [businessType,setBusinessType] = useState(initial.type)
  const [caseId,setCaseId] = useState(String(initial.caseId || ''))
  const definition = live && !(kind === 'office' && businessType === '工作日志') ? businessForm(s,kind,formTeam,row) : undefined
  const savedForm:Submission|undefined = definition && row?.data.applicationForm ? JSON.parse(row.data.applicationForm) : undefined
  const initialAnswers = savedForm && savedForm.definition.releaseId === definition?.releaseId ? savedForm.answers : {}
  const answerKey = 'form_' + definition?.releaseId
  if (definition) initial[answerKey] = initialAnswers
  const extension = definition && <section className={definition.designer ? 'designed-form-sheet' : 'editor-section'} key={answerKey}>
    <h3>{definition.formName} · V{definition.formVersion}</h3>
    <FormFields designer={definition.designer} group={answerKey} fields={definition.fields} layout={definition.layout}/></section>
  function track(changes:Partial<Data>) {
    if ('team' in changes || ('caseId' in changes && !fields.some(f=>f.key==='team')))
      setFormTeam(changes.team || s.rows.find(r=>r.id===changes.caseId)?.team || row?.team || list(p.data.teams)[0] || '')
    if ('caseId' in changes) {
      setCaseId(changes.caseId || '')
      if (kind==='loans') form.setFieldValue('loanFiles',[])
      if (kind === 'archives') form.setFieldValue('checklist',archiveRequired(s,changes.caseId || ''))
    }
    if (kind==='office' && 'day' in changes && (!form.getFieldValue('leaveEnd') || form.getFieldValue('leaveEnd') < changes.day!)) form.setFieldValue('leaveEnd',changes.day)
    if ('leaveMode' in changes) setLeaveMode(changes.leaveMode || '整天')
    if ('type' in changes) {
      setBusinessType(changes.type)
      if (kind==='loans') form.setFieldValue('loanFiles',[])
    }
    if (intake && 'feeType' in changes) setFeeType(changes.feeType)
  }
  const [saving, setSaving] = useState(false)
  const pending = useRef(false)
  const submitForApproval = useRef(false)
  const [feeType, setFeeType] = useState(initial.feeType)
  const shown = (f: Field) =>
    kind === 'office' ? leaveFieldShown(f.key,String(businessType),leaveMode) : !intake ||
    (!(f.key === 'opponent' && businessType === '刑事') &&
      (!['defendant', 'relationship'].includes(f.key) || businessType === '刑事') &&
      (f.key !== 'serviceTerm' || businessType === '非诉' || businessType === '顾问') &&
      (f.key !== 'amount' || feeType !== '风险代理') &&
      (f.key !== 'ratio' || feeType === '风险代理'))
  function ruleField(f: Field): Field {
    if (kind === 'office' && businessType === '请假') {
      if (f.key === 'leaveMode') return {...f,tip:'整天和半天按自然日计算，按小时按起止时间计算。'}
      if (f.key === 'day') return {...f,label:'开始日期'}
      if (['leaveEnd','startSession','endSession','leaveStartTime','leaveEndTime'].includes(f.key)) return {...f,required:true}
    }
    if (intake && f.key === 'materials') return { ...f, tip:'请上传委托合同、笔录和风险告知书，文件名中注明材料类型。' }
    if (kind === 'files' && f.key === 'category')
      return {...f,type:'categoryName',options:archiveCategories(s,caseId)}
    if (kind==='loans' && f.key==='loanFiles') return {...f,options:of(s,'files').filter(x=>x.caseId===caseId && x.status==='已冻结' && (businessType!=='电子阅卷' || !!x.data.materials) && canSee(s,p,x)).map(x=>x.id)}
    if (kind === 'archives' && f.key === 'checklist')
      return {...f,options:archiveCategories(s,caseId,row?.caseId===caseId ? row : undefined)}
    if (kind !== 'rules') return f
    if (businessType === '归档材料' && f.key === 'value')
      return {...f,label:'必交材料分类',tip:'多个分类用顿号分隔，所选案类的清单在提交归档时生效。'}
    if (f.key === 'applies' && businessType === '风险代理准入')
      return {...f,type:'text',label:'适用案件类型或案由关键词（多个用顿号分隔）'}
    if (f.key === 'value' && businessType === '风险代理准入')
      return {...f,type:'select',options:['允许','禁止'],label:'是否允许风险代理'}
    if (f.key === 'value' && businessType === '笔录日期容差') return {...f,type:'number',label:'笔录与签约日期最大间隔（天）'}
    if (f.key === 'applies' && ['归档材料','风险代理准入','笔录日期容差','文书模板','函号'].includes(String(businessType))) {
      const scopes = ['文书模板','函号'].includes(String(businessType)) ? [...new Set([...specs.letters.fields.find(x=>x.key==='type')!.options!,...specs.seals.fields.find(x=>x.key==='type')!.options!])] : specs.intake.fields.find(x=>x.key==='type')!.options!
      const available = businessType === '函号' ? scopes.filter(type => !['介绍信','调查专用证明'].includes(type)) : scopes
      return {...f,type:'select',options:['全所',...available]}
    }
    return f
  }
  const grid = (items: Field[]) => (
    <div className="form-grid">
      {editorRows(items.filter(shown)).flatMap(row => row.map(f =>
        <div key={f.key} className={row.length === 1 ? 'wide' : undefined}><FieldInput f={ruleField(f)}/></div>
      ))}
    </div>
  )
  async function persist(raw: Record<string, unknown>, send: boolean) {
    const all = valuesOf({ ...initial, ...raw }, fields)
    if (intake) {
      if (!all.title) all.title = '未命名受案草稿'
      if (all.type === '刑事') all.opponent = ''
      else {
        all.defendant = ''
        all.relationship = ''
      }
      if (!['非诉','顾问'].includes(all.type)) all.serviceTerm = ''
      if (all.feeType === '风险代理') all.amount = ''
      else all.ratio = ''
    }
    const done = await commit(
      (draft, user) => {
        try {
          const r = save(draft, user, kind, all, row?.id)
          if (send) submit(draft, user, r)
        } catch (e) {
          const msg = (e as Error).message
          setError(msg)
          if (msg.includes('账号已存在')) form.setFields([{ name: 'account', errors: [msg] }])
          throw e
        }
      },
      send ? '已提交审批' : '已保存',
      { type: 'save', kind, id: row?.id, values: all, send,
        form:definition ? {releaseId:definition.releaseId,answers:(raw[answerKey] || initialAnswers) as Data} : undefined },
    )
    if (done) close()
    return done
  }
  const title = (row ? '编辑' : '新增') + specs[kind].noun
  const visibleFields = fields.filter(shown).map(ruleField)
  const canSubmit = !!(live && processNames[kind] && !(kind === 'office' && businessType === '工作日志'))
  const nativeGrid = (items: Field[]) => <div className="record-form-grid">
    {items.map(f => <div key={f.key} className={['textarea','upload','actions','stages'].includes(f.type || '') ? 'field-wide' : undefined}>
      <FieldInput f={f}/>
    </div>)}
  </div>
  const sections: RecordSection[] = editorSections(kind, kind === 'roles' ? visibleFields.filter(f => !['menus','actions','pageOps'].includes(f.key)) : visibleFields)
    .map(section => ({title:section.title,content:nativeGrid(section.fields)}))
  // A business form bound to the form designer keeps its published layout.
  if (!intake && definition?.designer) return (
    <DrawerForm open={open} form={form} title={title} size={designedFormWidth} initialValues={initial}
      onValuesChange={track} onOpenChange={opened => { if (!opened) close() }}
      drawerProps={{afterOpenChange,destroyOnHidden:true,className:'editor-drawer designed-form-drawer'}}
      scrollToFirstError={{block:'center',focus:true}}
      submitter={{searchConfig:{submitText:'保存',resetText:'取消'}, render:(_,buttons) => canSubmit ?
        [...buttons,<Button key="send" type="primary" onClick={()=>void form.validateFields().then(v=>persist(v,true),()=>{})}>提交申请</Button>] : buttons}}
      onFinish={values => persist(values,false)}>
      {error && <Alert title={error} type="error" />}
      <div className="editor-sections">{editorSections(kind,fields).map(section =>
        <section key={section.title} className="editor-section"><h3>{section.title}</h3>{grid(section.fields)}</section>)}</div>
      {extension}
    </DrawerForm>
  )
  if (kind === 'office' && businessType === '请假') sections.push({title:'请假时长',content:
    <Form.Item noStyle shouldUpdate>{() => {
      try { return <strong>{leaveDetails(form.getFieldsValue(true)).leaveDuration}</strong> }
      catch (e) { return <span>{(e as Error).message}</span> }
    }}</Form.Item>})
  if (kind === 'roles') sections.push(
    { title:'角色默认操作', content:nativeGrid(visibleFields.filter(f=>f.key==='actions')) },
    { title:'页面授权', content:<>
      <Form.Item name="pageOps" hidden><Input/></Form.Item>
      <Form.Item name="menus" rules={[{required:true,type:'array',min:1,message:'请至少选择一个可进入的页面'}]}>
        <RolePagePermissions editing={!!row}/>
      </Form.Item>
    </> },
  )
  if (definition && !intake) sections.push({title:definition.formName + ' · V' + definition.formVersion,content:
    <FormFields group={answerKey} fields={definition.fields} layout={definition.layout}/>})
  async function saveNative(values: Record<string,unknown>, send: boolean) {
    if (pending.current) return
    pending.current = true
    setSaving(true)
    try { await persist(values,send) } finally { pending.current = false; setSaving(false) }
  }
  const submitNative = (send: boolean) => { submitForApproval.current = send; form.submit() }
  return <RecordDrawer open={open} afterOpenChange={afterOpenChange} onClose={saving ? undefined : close} title={title} destroyOnHidden
    footer={<Space wrap>
      <Button disabled={saving} onClick={close}>取消</Button>
      {intake ? <Button disabled={saving} onClick={()=>void saveNative(form.getFieldsValue(true),false)}>保存草稿</Button> :
        <Button type={canSubmit?'default':'primary'} disabled={saving} onClick={()=>submitNative(false)}>保存</Button>}
      {(intake || canSubmit) && <Button type="primary" disabled={saving} onClick={()=>submitNative(true)}>{intake?'提交受案审批':'提交申请'}</Button>}
    </Space>}>
    <Form form={form} layout="horizontal" colon={false} initialValues={initial} onValuesChange={track}
      onFinish={values=>saveNative(values,intake || submitForApproval.current)}
      scrollToFirstError={{block:'center',focus:true}}>
      <Form.Item noStyle shouldUpdate={(before,after)=>before.title !== after.title}>
        {() => <RecordHeader title={form.getFieldValue('title') || row?.title || (intake ? '案件受理申请' : specs[kind].noun)}
          status={row?.status || '未保存'} id={row?.id} owner={row ? label(s,row.owner) : p.title}
          ownerLabel={processNames[kind] ? '申请人' : '登记人'} date={row?.date}/>}
      </Form.Item>
      {error && <Alert type="error" title={error} closable/>}
      <RecordSections label={intake ? '受案表单目录' : specs[kind].noun + '表单目录'} sections={sections}/>
    </Form>
  </RecordDrawer>
}
