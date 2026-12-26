import { useEffect, useRef, useState, type RefObject } from 'react'
import {
  Alert,
  App,
  Button,
  Card,
  Empty,
  Form,
  Input,
  type InputRef,
  Modal,
  Select,
  Space,
  Table,
  Tag,
} from 'antd'
import {
  ArrowLeftOutlined,
  EditOutlined,
  EyeOutlined,
  FileTextOutlined,
  PlusOutlined,
} from '@ant-design/icons'
import { configApi, problem } from './api'
import { FormFields } from './FormFields'
import { DesignedFormDrawer } from './DesignedFormDrawer'
import { StudioFrame, type StudioApi } from './StudioFrame'
import { DesignerToolbar } from './DesignerToolbar'
import { DeleteButton } from '../demo/DeleteButton'
import { toCanvas, type FormComponent, type FormDesign } from './formCreateModel'
import type { NativeDesign } from '../domain/applicationForm'
import type { Store } from '../domain/catalog'
import { activeValues, dictionaries } from '../domain/dictionaries'
import { bindChoices, choiceControls, resolveChoices } from '../domain/formDictionaries'

export interface FormSummary {
  id: string
  name: string
  published: number
  revision: number
  dirty: boolean
  editions?: { version: number; name: string }[]
}
type Draft = FormSummary & FormDesign
interface Edition extends FormDesign {
  name: string
  version: number
  publishedAt: string
}
const path = 'forms'
export function FormBinding({
  id,
  version,
  disabled,
  change,
  required,
}: {
  id?: string | null
  version?: number | null
  disabled: boolean
  required: boolean
  change: (id?: string, version?: number) => void
}) {
  const [forms, setForms] = useState<FormSummary[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    configApi<FormSummary[]>(path)
      .then(setForms)
      .catch((e) => setError(problem(e)))
  }, [])
  return (
    <Form.Item label="申请表单版本" layout="vertical" required={required} help={error || undefined}>
      <Select
        aria-label="申请表单版本"
        allowClear={!required}
        showSearch
        optionFilterProp="label"
        disabled={disabled}
        value={id && version ? id + '/' + version : undefined}
        placeholder="选择已发布表单"
        notFoundContent="请先在表单设计器发布表单"
        options={forms.flatMap((f) =>
          (
            f.editions ??
            Array.from({ length: f.published }, (_, i) => ({ name: f.name, version: f.published - i }))
          ).map((v) => ({ value: f.id + '/' + v.version, label: v.name + ' · V' + v.version })),
        )}
        onChange={(value) => {
          if (!value) {
            change()
            return
          }
          const [form, v] = value.split('/')
          change(form, Number(v))
        }}
      />
    </Form.Item>
  )
}

export default function FormDesigner({
  permissions,
  dirtyRef,
  store,
}: {
  permissions: string[]
  dirtyRef: RefObject<boolean>
  store: Store
}) {
  const { message } = App.useApp()
  const frame = useRef<StudioApi | null>(null)
  const [components, setComponents] = useState<FormComponent[]>([])
  const [catalogError, setCatalogError] = useState('')
  const [catalogAttempt, setCatalogAttempt] = useState(0)
  const [frameId, setFrameId] = useState(0)
  const [frameError, setFrameError] = useState('')
  const [ready, setReady] = useState(false)
  const [preview, setPreview] = useState(false)
  const [rows, setRows] = useState<FormSummary[]>([])
  const [draft, setDraft] = useState<Draft>()
  const nameInput = useRef<InputRef>(null)
  const [missingName, setMissingName] = useState(false)
  const [binding, setBinding] = useState<NativeDesign>()
  const sources = dictionaries(store)
  async function readDesign() {
    return bindChoices(await frame.current!.read(), draft?.designer?.dictionaryBindings)
  }
  const [edition, setEdition] = useState<Edition>()
  const [changed, setChanged] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const canEdit = permissions.includes('flows.edit'),
    canPublish = permissions.includes('flows.publish')
  async function run(fn: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (e) {
      setError(problem(e))
    } finally {
      setBusy(false)
    }
  }
  const reload = async () => setRows(await configApi<FormSummary[]>(path))
  useEffect(() => {
    void run(reload)
  }, [])
  // The palette is independent of the list and is shared only while this page
  // is mounted. A slow catalog must not block reading the list or a draft.
  useEffect(() => {
    if (!canEdit) return
    let active = true
    setCatalogError('')
    configApi<FormComponent[]>(path + '/components').then(catalog => {
      if (!catalog.length) throw Error('组件目录为空')
      if (active) setComponents(catalog)
    }).catch(e => { if (active) setCatalogError(problem(e)) })
    return () => { active = false }
  }, [canEdit, catalogAttempt])
  useEffect(() => {
    dirtyRef.current = changed
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault()
      e.returnValue = ''
    }
    if (changed) window.addEventListener('beforeunload', warn)
    return () => {
      dirtyRef.current = false
      window.removeEventListener('beforeunload', warn)
    }
  }, [changed, dirtyRef])
  const leave = () => !changed || window.confirm('放弃尚未保存的表单更改？')
  function modify(patch: Partial<Draft>) {
    if (draft) {
      setDraft({ ...draft, ...patch })
      setChanged(true)
    }
  }
  function requestSave() {
    const name = draft!.name.trim()
    if (!name) {
      setMissingName(true)
      if (!preview) nameInput.current?.focus({ cursor: 'all' })
      return
    }
    void run(() => save(name))
  }
  async function save(name: string) {
    const d = { ...draft!, name, designer:await readDesign(), layout:null }
    const { revision } = await configApi<{ revision: number }>(path + '/' + d.id, 'PUT', {
      name: d.name,
      revision: d.revision,
      fields: d.fields,
      layout: d.layout,
      designer: d.designer,
    })
    setDraft({ ...d, dirty: true, revision })
    setChanged(false)
    void message.success('表单草稿已保存')
  }
  async function publish() {
    const d = draft!
    const result = await configApi<{ revision: number; version: number }>(
      path + '/' + d.id + '/publish',
      'POST',
      { revision: d.revision },
    )
    setDraft({ ...d, dirty: false, published: result.version, revision: result.revision })
    void message.success('已发布表单 V' + result.version)
  }
  const nameError = missingName && !edition
  const alert = nameError
    ? <Alert id="form-design-name-error" type="error" showIcon
        title={preview ? '请点击“返回设计”，在左上角填写表单名称后再保存。' : '请在左上角填写表单名称后再保存。'} />
    : error && <Alert type="error" showIcon title={error} />
  const catalogAlert = catalogError && <Alert type="warning" showIcon title={catalogError}
    action={<Button size="small" onClick={() => setCatalogAttempt(n => n + 1)}>重试加载组件</Button>}/>
  function resetFrame() {
    setFrameError('')
    setReady(false)
    setFrameId(n => n + 1)
  }
  // Keep this keyed sibling in place from list to editor. A completed editing
  // session is never reused: returning to the list destroys its sandbox.
  const canvas = canEdit && (
    <div key={frameId} className="studio-editor-frame" hidden={!draft} inert={!draft || busy || preview || !!edition || undefined}>
      <StudioFrame api={frame} mode="editor" components={components}
        design={draft && components.length ? draft.designer ?? {rule:toCanvas(draft),options:{}} : undefined}
        onReady={() => setReady(true)} onChanged={() => setChanged(true)} onError={setFrameError} />
    </div>
  )
  if (!draft) {
    const list = (
      <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
        {alert}
        {catalogAlert}
        <Card
          extra={canEdit && (
            <Button
              type="primary"
              disabled={busy}
              icon={<PlusOutlined />}
              onClick={() => {
                setPreview(false)
                setDraft({
                  id: crypto.randomUUID(),
                  name: '',
                  fields: [],
                  published: 0,
                  revision: 0,
                  dirty: true,
                })
                setError('')
              }}
            >
              新建表单
            </Button>
          )}
        >
          <Table
            rowKey="id"
            loading={busy}
            dataSource={rows}
            columns={[
              { title: '表单名称', dataIndex: 'name' },
              { title: '发布版本', render: (_, r) => (r.published ? 'V' + r.published : '尚未发布') },
              {
                title: '状态',
                render: (_, r) => (
                  <Tag color={r.dirty ? 'gold' : 'green'}>{r.dirty ? '有草稿' : '已发布'}</Tag>
                ),
              },
              {
                title: '操作',
                render: (_, r) => (
                  <Space>
                  <Button
                    type="link"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        setPreview(false)
                        setDraft(await configApi<Draft>(path + '/' + r.id))
                        setEdition(undefined)
                      })
                    }
                  >
                    {canEdit ? '设计表单' : '查看表单'}
                  </Button>
                  {canEdit && <DeleteButton name={r.name} remove={async ()=>{
                    await configApi(path+'/'+r.id+'?revision='+r.revision,'DELETE')
                    setRows(current=>current.filter(f=>f.id!==r.id))
                  }}/>}
                  </Space>
                ),
              },
            ]}
          />
        </Card>
      </Space>
    )
    return <div>{list}{canvas}</div>
  }
  const displayed = edition ?? draft
  const showingPreview = !!edition || preview || !canEdit
  function closePreview() {
    if (busy) return
    setPreview(false)
    setEdition(undefined)
    if (missingName) requestAnimationFrame(() => nameInput.current?.focus({ cursor: 'all' }))
    if (!canEdit) setDraft(undefined)
  }
  const versions = draft.published > 0 && <Select aria-label="查看表单版本" value={edition?.version || 0} disabled={busy}
    options={[{value:0,label:'工作草稿'}, ...Array.from({length:draft.published},(_,i) => ({
      value:draft.published-i,label:'已发布 V'+(draft.published-i),
    }))]}
    onChange={v => void run(async () => {
      setEdition(v ? await configApi<Edition>(path + '/' + draft.id + '/versions/' + v) : undefined)
      if (!v) setPreview(false)
    })}/>
  const draftActions = !edition && <>
    {canEdit && <Button disabled={!changed || busy || !ready} onClick={requestSave}>保存草稿</Button>}
    {canPublish && <Button type="primary" disabled={busy || (canEdit && !ready) || changed || !draft.revision || !draft.dirty}
      onClick={() => void run(publish)}>发布版本</Button>}
  </>
  return (
    <div className="studio-editor">
      <DesignerToolbar className="studio-toolbar">
        <div className="studio-document">
          <Button
            type="text"
            aria-label="返回表单列表"
            title="返回表单列表"
            icon={<ArrowLeftOutlined />}
            disabled={busy}
            onClick={() => {
              if (leave()) {
                setChanged(false)
                setMissingName(false)
                resetFrame()
                setDraft(undefined)
                setEdition(undefined)
                void run(reload)
              }
            }}
          />
          <span className="studio-document-icon" aria-hidden="true"><FileTextOutlined /></span>
          <div className="studio-heading">
            <Input ref={nameInput} id="form-design-name" aria-label="表单名称" variant="borderless" placeholder="表单名称（必填）"
              aria-required={canEdit && !edition} aria-invalid={nameError}
              aria-describedby={nameError ? 'form-design-name-error' : undefined}
              maxLength={80} value={displayed.name}
              disabled={!canEdit || !!edition || busy} onChange={e => {
                if (e.target.value.trim()) setMissingName(false)
                modify({name:e.target.value})
              }} />
            {canEdit && !edition && <label title="编辑表单名称" htmlFor="form-design-name"><EditOutlined /></label>}
          </div>
          {changed && <Tag color="gold">未保存</Tag>}
        </div>
        <div className="studio-document-actions">
          {!showingPreview && (versions || <Tag>工作草稿</Tag>)}
          {canEdit && !showingPreview && <Button disabled={!ready || busy}
            onClick={() => void run(async () => setBinding(await readDesign()))}>绑定字典</Button>}
          {canEdit && !showingPreview && <Button aria-label="填写预览" icon={<EyeOutlined />} disabled={!ready || busy}
            onClick={() => void run(async () => {
              setDraft({...draft,designer:await readDesign()})
              setPreview(true)
            })}><span className="studio-preview-label">填写预览</span></Button>}
          {!showingPreview && draftActions}
        </div>
      </DesignerToolbar>
      {binding && <Modal open title="绑定字典" width={600} okText="应用" cancelText="取消"
        onCancel={() => setBinding(undefined)}
        onOk={() => {
          modify({designer:bindChoices(binding,binding.dictionaryBindings)})
          setBinding(undefined)
        }}>
        <p>新申请会读取字典中已启用的选项。清除绑定即可使用控件原有选项。</p>
        {!choiceControls(binding).length && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE}
          description="请先添加下拉、单选、多选或流程类别字段"/>}
        <Form layout="vertical">
          {choiceControls(binding).map(({key,title}) => {
            const code = binding.dictionaryBindings?.[key]
            const source = sources.find(d => d.code === code)
            return <Form.Item key={key} label={title} extra={source && activeValues(source.items).join('、')}>
              <Select aria-label={title + '关联字典'} allowClear showSearch optionFilterProp="label"
                value={code} placeholder="使用控件原有选项"
                options={sources.map(d => ({value:d.code,label:d.title + ' · ' + d.code}))}
                onChange={value => setBinding({...binding,dictionaryBindings:{...binding.dictionaryBindings,[key]:value}})}/>
            </Form.Item>
          })}
        </Form>
      </Modal>}
      {!showingPreview && alert}
      {catalogAlert}
      {canEdit && !ready && !catalogError && (frameError
        ? <Alert type="error" showIcon title={frameError} action={<Button size="small" onClick={resetFrame}>重试加载画布</Button>}/>
        : <span role="status">正在准备表单画布…</span>)}
      {canvas}
      {showingPreview && <DesignedFormDrawer name={displayed.name.trim() || '填写预览'} version={edition?.version} extra={versions}
        onClose={closePreview} footer={<><Button disabled={busy} onClick={closePreview}>{canEdit ? '返回设计' : '返回列表'}</Button>
          <Space>{draftActions}</Space></>}>
        {alert}
        {(displayed.designer || displayed.fields.length) ? <Form className={displayed.designer ? 'designed-form-sheet' : 'editor-section'} key={edition?.version ?? 'draft'} layout="vertical">
          <FormFields designer={displayed.designer && resolveChoices(store,displayed.designer)} fields={displayed.fields} layout={displayed.layout} />
        </Form> : <Empty description="添加字段后可在此试填" />}
      </DesignedFormDrawer>}
    </div>
  )
}
