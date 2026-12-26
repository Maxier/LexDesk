import { editBase, editChanges } from '../domain/editBase'
import { formatsForLetter, letterChange, letterFieldShown, letterRecipientState, requiredLetterField } from '../domain/officeLetter'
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
import { FeeRuleEditor, NumberRuleEditor } from '../config/NumberRuleEditor'
import { intakeScopes, isNumberRule, isSpecialNumber, letterScopes, parseNumberConfig, type NumberConfig } from '../domain/numbering'
import { designedFormWidth } from '../config/DesignedFormDrawer'
import { businessForm, type Submission } from '../domain/applicationForm'
import { clearHiddenIntakeFields, intakeFieldRequired, intakeFieldShown, personalIntakeLabel } from '../domain/intakeForm'
import { processNames } from './catalog'
import { dictionaryOptions, formField } from '../domain/dictionaries'
import { editorRows, editorSections } from './editorLayout'
import { RecordHeader } from './RecordHeader'
import { RecordDrawer, RecordSections, type RecordSection } from './RecordLayout'
import RolePagePermissions from './RolePagePermissions'
import RoleMemberPicker from '../config/RoleMemberPicker'
import { useDemo } from './context'
import { archiveCategories, archiveRequired, partyLinks, access, activeRule, assignableTeams, canSee, label, of, recordNumber, rule, save, submit } from './model'
import { leaveDetails, leaveFieldShown } from '../domain/leave'
import { calculatorNames, parameterHelp } from '../domain/calculationRule'
import { day } from './seed'
import { downloadFile, uploadFile } from './live'
import { OpinionField } from './OpinionPlacement'
import { opinionFile, readPosition } from '../domain/opinion'
import {activeAdviser} from '../domain/matterFlow'
const names: Record<string, string> = {
  adviser:'advisers',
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
export function UploadField({ value = [], onChange, opinion }: { value?: string[]; onChange?: (v: string[]) => void; opinion?:boolean }) {
  const { live } = useDemo()
  const { message } = App.useApp()
  const [queue, setQueue] = useState<{ file: File; error: boolean }[]>([])
  const [busy, setBusy] = useState(false)
  async function add(files: File[]) {
    if (opinion && (value.length || files.length!==1 || !opinionFile.test(files[0].name) || files[0].size>128*1024*1024)) {
      void message.warning('请选择一份 128 MB 以内的 PDF、DOC 或 DOCX 原件')
      return
    }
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
        disabled={busy || !!(opinion && value.length)}
        multiple={!opinion}
        accept={opinion ? '.pdf,.doc,.docx' : undefined}
        showUploadList={false}
        beforeUpload={(file, files) => {
          if (file === files[0]) void add(files)
          return false
        }}
      >
        <InboxOutlined style={{ fontSize: 26, color: '#1677ff' }} />
        <div>{busy ? '正在保存附件…' : opinion ? '上传一份 PDF 或 Word 原件，最大 128 MB' : '点击或拖入文件，支持多选'}</div>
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
      {!live && !opinion && (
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
  const { live, firmName } = useDemo()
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
        ) : live ? (
          <Empty description="未关联可预览的原件" />
        ) : (
          <div className="paper">
            <small>{firmName} · 演示样本</small>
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
  if (f.key === 'team' && f.type === 'teams')
    return (f.options ? of(s,'departments').filter(t=>f.options!.includes(t.id)) : assignableTeams(s, p)).map(team => ({ value: team.id, label: team.title }))
  if (f.type === 'otherMatter') return s.rows.filter(r=>['projects','advisers'].includes(r.kind) && r.status!=='已删除' && canSee(s,p,r) && access(s,p).menus.has(r.kind)).map(r=>({value:r.id,label:[r.kind==='projects'?'项目':'顾问合同',r.title,r.id].join(' · ')}))
  if (f.type === 'actions') return actions.map((value) => ({ value, label: value }))
  if (f.options) return f.options.map((value) => ({ value, label: value }))
  const kind = names[f.type || '']
  if (!kind || (kind==='clients' && !access(s,p).menus.has('clients'))) return []
  return of(s, kind)
    .filter(
      (r) =>
        !['已删除', '停用'].includes(r.status) &&
        canSee(s, p, r) &&
        (f.type !== 'adviser' || (activeAdviser(r)&&access(s,p).menus.has('advisers'))) &&
        (f.type !== 'case' || !!r.data.caseNo) &&
        (f.type !== 'dept' || r.data.type === '部门') &&
        (!f.type?.startsWith('teams') || r.data.type === '办案团队'),
    )
    .map((r) => ({ value: f.type==='party' ? '@client:'+r.id : r.id, label: f.type==='case' || f.type==='contract' ? [r.title,r.data.caseNo || r.id,label(s,r.data.lawyer || r.owner)].join(' · ') : kind==='advisers' ? [label(s,r.data.client),r.title].filter(Boolean).join(' · ') : kind==='clients' ? [r.title,r.id,r.data.identity].filter(Boolean).join(' · ') : r.title }))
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
export function FieldInput({ f, opinion, intake }: { f: Field; opinion?:boolean; intake?:boolean }) {
  const { s, p } = useDemo()
  let control
  if (f.key === 'team') {
    const options = optionsFor(s, p, f)
    if (!options.length) return <Form.Item label={f.label} extra={f.tip}>
      <span>{personalIntakeLabel}</span>
    </Form.Item>
    control = <Select showSearch optionFilterProp="label"
      options={[{ value: '', label: personalIntakeLabel }, ...options]} />
  }
  else if (f.type === 'stages') control = <StageFields />
  else if (f.type === 'archiveMulti') control = <Select mode="multiple" allowClear placeholder="整卷借阅，或选择指定材料" options={f.options?.map(id=>({value:id,label:label(s,id)}))}/>
  else if (f.type === 'categoryName') control = <AutoComplete allowClear options={optionsFor(s,p,f)}
    filterOption={(input,option)=>String(option?.label || '').includes(input)} placeholder="选择目录分类或输入其他分类"/>
  else if (f.type === 'upload') control = <UploadField opinion={opinion}/>
  else if (f.type === 'opinionPosition') control = <OpinionField/>
  else if (f.type === 'actions') control = <Checkbox.Group options={actions} />
  else if (f.type === 'tags' || f.type==='otherMatter' || f.options || names[f.type || ''])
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
      rules={f.required ? [intake && f.key === 'contractFiles'
        ? { type:'array', required:true, min:1, message:'请上传合同附件' }
        : { required: true, message: '请填写' + f.label }] : []}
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
const isFeeRule = (type: string) => type === '首函押金' || type === '收费标准'

function ruleFields(s: Store, type: string, scope: string, source?: Data) {
  const data = source ?? activeRule(s, type, scope, true)?.data
  if (isFeeRule(type)) return { value: data?.value }
  return {
    value: data?.value || (isSpecialNumber(type, scope) ? s.firmProfile?.numberPrefix || '律' : ''),
    numberConfig: parseNumberConfig(type, scope, data?.parameters),
  }
}

export function Editor({ state, open, afterOpenChange, close }: { state: EditorState; close: () => void } & OverlayMotion) {
  const { s, p, live, firmName, commit } = useDemo(),
    [form] = Form.useForm(),
    [error, setError] = useState('')
  const { kind, row } = state,
    fields = live && kind === 'flows' ? specs.flows.fields.map(f => f.key === 'process'
      ? { ...f, options: f.options?.filter(type => type !== '受案') } : f) : specs[kind].fields.map(f => formField(s,kind,f,row)),
    intake = kind === 'intake'
  const [original] = useState(()=>row ? editBase(row) : undefined)
  const teamIds = new Set(fields.some(f => f.key === 'team') ? assignableTeams(s, p,kind).map(t => t.id) : [])
  const defaultTeam = ''
  const previousTeam = row ? row.team : state.defaults?.team
  const unavailableTeam = !!previousTeam && !teamIds.has(previousTeam)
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
            team: defaultTeam,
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
    if (f.key === 'team' && unavailableTeam) v = row ? '' : defaultTeam || ''
    if (row && kind === 'office' && row.data.type === '请假' && !v) v = ({leaveEnd:row.data.day,leaveMode:'整天'} as Data)[f.key]
    if (row && f.type==='party') v=join(partyLinks(row,f.key as 'client'|'opponent').map(link=>link.id ? '@client:'+link.id : link.name))
    initial[f.key] = multi(f)
      ? list(v)
      : f.type === 'money' || f.type === 'number'
        ? v
          ? Number(v)
          : undefined
        : f.key === 'team' ? v || '' : v || undefined
  }
  if (kind === 'rules') {
    const type = String(initial.type)
    if (isNumberRule(type) || isFeeRule(type)) {
      initial.applies ||= '全所'
      Object.assign(initial, ruleFields(s, type, String(initial.applies), row?.data ?? state.defaults))
    }
  }
  const ruleDrafts = useRef(new Map<string, {value: string; numberConfig?: NumberConfig}>())
  const ruleScope = useRef(String(initial.applies || '全所'))
  if (kind==='letters') {
    initial.documentMode ||= '模板生成'
    if (!row && !state.defaults?.letterFormat) {
      initial.representedParty=undefined
      initial.letterFormat=undefined
      if (initial.caseId) Object.assign(initial,letterChange(s,initial as Data,'caseId'))
    } else if (!initial.letterFormat) Object.assign(initial,letterChange(s,initial as Data,'type'))
    if (!row && initial.documentMode==='模板生成') initial.materials=[]
  }
  const recipientState=useRef(letterRecipientState(s,initial as Data))
  const [leaveMode,setLeaveMode] = useState(String(initial.leaveMode || '整天'))
  const [formTeam,setFormTeam] = useState(String('team' in initial ? initial.team || '' : row?.team || ''))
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
    if (kind==='opinions' && 'materials' in changes) form.setFieldValue('placement','')
    if ('team' in changes) setFormTeam(changes.team || '')
    else if ('caseId' in changes && !fields.some(f=>f.key==='team'))
      setFormTeam(s.rows.find(r=>r.id===changes.caseId)?.team || row?.team || '')
    if ('caseId' in changes) {
      setCaseId(changes.caseId || '')
      if (kind==='loans') form.setFieldValue('loanFiles',[])
      if (kind === 'archives') form.setFieldValue('checklist',archiveRequired(s,changes.caseId || ''))
    }
    if (kind==='office' && 'day' in changes && (!form.getFieldValue('leaveEnd') || form.getFieldValue('leaveEnd') < changes.day!)) form.setFieldValue('leaveEnd',changes.day)
    if (kind === 'rules' && ('type' in changes || 'applies' in changes)) {
      const oldType = String(businessType || '')
      const nextType = 'type' in changes ? changes.type || '' : oldType
      if (isNumberRule(oldType) || isFeeRule(oldType)) {
        // Preserve unfinished formats if the administrator switches between series.
        ruleDrafts.current.set(oldType + ':' + ruleScope.current, {
          value: form.getFieldValue('value'), numberConfig: isNumberRule(oldType) ? form.getFieldValue('numberConfig') : undefined,
        })
      }
      if ('type' in changes) {
        const applies = isNumberRule(nextType) || isFeeRule(nextType) ? '全所' : undefined
        form.setFieldsValue({ value: undefined, applies, parameters: '', basis: '' })
      } else form.setFieldValue('parameters', '')
      const scope = form.getFieldValue('applies') || '全所'
      const oldTitle = isSpecialNumber(oldType, ruleScope.current) ? ruleScope.current : oldType
      if (nextType && [oldTitle + '规则', oldType + '规则'].includes(form.getFieldValue('title')))
        form.setFieldValue('title', (isSpecialNumber(nextType, scope) ? scope : nextType) + '规则')
      ruleScope.current = scope
      if (isNumberRule(nextType) || isFeeRule(nextType)) {
        form.setFieldsValue(ruleDrafts.current.get(nextType + ':' + scope) ?? ruleFields(s, nextType, scope))
      }
    }
    if ('documentMode' in changes) setDocumentMode(changes.documentMode)
    if (kind==='letters') {
      if ('recipient' in changes) recipientState.current.automatic=''
      const key=['caseId','type','documentMode','letterFormat','representedParty'].find(k=>k in changes)
      if (key) {
        form.setFieldsValue(letterChange(s,form.getFieldsValue(true),key,recipientState.current))
        setLetterFormat(form.getFieldValue('letterFormat') || '')
      }
    }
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
  const caseImportFields = ['caseType','client','opponent','originalDate','caseState','lawyer','team','secret']
  const [documentMode,setDocumentMode] = useState(initial.documentMode)
  const [letterFormat,setLetterFormat] = useState(String(initial.letterFormat || ''))
  const letterCase = s.rows.find(r=>r.id===caseId)
  const formats = formatsForLetter(String(businessType),letterCase?.data.type)
  const calculatorKind=Form.useWatch('applies',form) as string
  const shown = (f: Field) =>
    kind==='letters' && ['adviserId','representedName','opposingName'].includes(f.key) ? businessType==='律师函' :
    kind==='rules' && ['basis','parameters'].includes(f.key) ? businessType==='办案计算' && (f.key==='basis' || !!parameterHelp[calculatorKind]) :
    kind==='letters' ? letterFieldShown(f.key,letterFormat,documentMode==='上传原件',formats.length>0) :
    kind==='imports' && f.key==='recipient' ? businessType==='用印' :
    kind==='imports' && f.key==='caseType' ? ['案件','合同'].includes(String(businessType)) :
    kind === 'imports' ? businessType === '案件' || !caseImportFields.includes(f.key) :
    kind === 'office' ? leaveFieldShown(f.key,String(businessType),leaveMode) :
    !intake || intakeFieldShown(f.key, String(businessType), String(feeType))
  function ruleField(f: Field): Field {
    if(kind==='seals' && f.key==='caseId') return {...f,required:businessType==='人口信息查询',tip:businessType==='人口信息查询'?'人口信息查询须关联已立案案件':'可关联案件或顾问单位。未关联时请填写利冲核查主体。'}
    if(kind==='closing' && f.key==='settlement' && businessType==='解除委托')return {...f,tip:'财务核对实收和退款后，由终审人确认解除。审批通过前案件保持办理中。'}
    if (f.key === 'team') return {
      ...f, label: intake ? '案件归属' : '业务归属', options:assignableTeams(s,p,kind).map(t=>t.id),
      tip: unavailableTeam && !formTeam ? '原所属团队已不可用，保存后将按个人办理。' : undefined,
    }
    if (kind==='closing' && f.key==='materials' && businessType!=='正常结案') return {...f,label:businessType==='解除委托'?'解除合同附件':'特殊办结证明材料',required:true}
    if (kind==='letters' && f.key==='type' && row?.data.type && !f.options?.includes(row.data.type)) return {...f,options:[...(f.options || []),row.data.type]}
    if (kind==='letters' && f.key==='letterFormat') return {...f,required:true,options:formats,tip:'审批通过后自动生成 Word 公函'}
    if (kind==='letters' && f.key==='cause' && letterFormat && letterCase?.data.type==='刑事')
      return {...f,required:true,label:'涉嫌罪名',tip:'请核对案件中带入的罪名，例如“盗窃罪”。'}
    if (kind==='letters' && (f.key==='materials' || requiredLetterField(f.key))) return {...f,required:true}
    if (kind==='imports' && f.key==='caseType' && businessType==='合同') return {...f,label:'合同类别',required:true}
    if (kind === 'office' && businessType === '请假') {
      if (f.key === 'leaveMode') return {...f,tip:'整天和半天按自然日计算，按小时按起止时间计算。'}
      if (f.key === 'day') return {...f,label:'开始日期'}
      if (['leaveEnd','startSession','endSession','leaveStartTime','leaveEndTime'].includes(f.key)) return {...f,required:true}
    }
    if (intake) return { ...f, required: intakeFieldRequired(f, String(businessType), String(feeType)) }
    if (kind === 'files' && f.key === 'category')
      return {...f,type:'categoryName',options:archiveCategories(s,caseId)}
    if (kind==='loans' && f.key==='loanFiles') return {...f,options:of(s,'files').filter(x=>x.caseId===caseId && x.status==='已冻结' && (businessType!=='电子阅卷' || !!x.data.materials) && canSee(s,p,x)).map(x=>x.id)}
    if (kind === 'archives' && f.key === 'checklist')
      return {...f,options:archiveCategories(s,caseId,row?.caseId===caseId ? row : undefined)}
    if (kind !== 'rules') return f
    if (f.key === 'applies' && (isNumberRule(String(businessType)) || isFeeRule(String(businessType)))) {
      const scopes = businessType === '案号' ? intakeScopes : businessType === '函号'
        ? [...letterScopes, ...dictionaryOptions(s,'letters.type'), ...dictionaryOptions(s,'seals.type')]
            .filter(type => !['介绍信','调查专用证明'].includes(type))
        : []
      const tip = businessType === '案号' && calculatorKind === '全所' ? '用于非诉、顾问等未分配受案编号的案件。'
        : businessType === '函号' && calculatorKind === '刑事公函' ? '刑事公函与法律帮助共用此号段。'
        : businessType === '函号' && calculatorKind === '全所' ? '用于普通函件和用印，指定函类的规则优先。' : undefined
      return { ...f, type: 'select', required: true, options: [...new Set(['全所', ...scopes])], tip }
    }
    if (businessType==='办案计算') {
      if (f.key==='applies') return {...f,type:'select',label:'计算工具',options:calculatorNames,required:true}
      if (f.key==='value') return {...f,type:'select',label:'使用状态',options:['启用','暂停']}
      if (f.key==='basis') return {...f,required:true}
      if (f.key==='parameters') return {...f,tip:parameterHelp[calculatorKind]+' 留空沿用本所地区的内置标准，未提供该地区标准时需填写参数。'}
    }
    if (businessType === '归档材料' && f.key === 'value')
      return {...f,label:'必交材料分类',tip:'多个分类用顿号分隔，所选案类的清单在提交归档时生效。'}
    if (f.key === 'applies' && businessType === '风险代理准入')
      return {...f,type:'text',label:'适用案件类型或案由关键词（多个用顿号分隔）'}
    if (f.key === 'value' && businessType === '风险代理准入')
      return {...f,type:'select',options:['允许','禁止'],label:'是否允许风险代理'}
    if (f.key === 'value' && businessType === '笔录日期容差') return {...f,type:'number',label:'笔录与签约日期最大间隔（天）'}
    if (f.key === 'applies' && ['归档材料','笔录日期容差','文书模板'].includes(String(businessType))) {
      const scopes = businessType === '文书模板' ? [...new Set([...dictionaryOptions(s,'letters.type'),...dictionaryOptions(s,'seals.type')])] : dictionaryOptions(s,'intake.type')
      return {...f,type:'select',options:['全所',...scopes]}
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
    if (kind === 'rules') {
      if (all.type !== initial.type) {
        all.basis = String(raw.basis || '').trim()
        all.parameters = String(raw.parameters || '').trim()
      }
      if (isNumberRule(all.type)) all.parameters = JSON.stringify(raw.numberConfig)
    }
    if (all.team && !teamIds.has(all.team)) {
      form.setFieldValue('team', intake ? '' : undefined)
      setFormTeam('')
      form.setFields([{ name: 'team', errors: [intake ? '团队授权已变更，请确认案件归属后重试' : '团队授权已变更，请重新选择'] }])
      form.scrollToField('team', { block: 'center' })
      return false
    }
    if (kind==='opinions' && send && !readPosition(all.placement,all.materials)) {
      form.setFields([{name:'placement',errors:['请预览意见书并确认盖章位置']}])
      form.scrollToField('materials',{block:'center'})
      return false
    }
    // The production approval worker generates the original for both clients.
    if (!live && kind==='letters' && all.documentMode==='模板生成' && !formats.length) {
      try {
        const {letterDocument}=await import('./letterDocument')
        const file=letterDocument(all,rule(s,'文书模板','',all.type),firmName,letterCase?.data.type==='刑事')
        all.materials=file.name+'~'+crypto.randomUUID()
        await keepFile(all.materials,file)
      } catch {setError('生成或保存函件原件失败，请重试。');return false}
    }
    if (kind === 'imports' && all.type !== '案件')
      for (const key of caseImportFields) if (key!=='caseType' || all.type!=='合同') delete all[key]
    if (intake) {
      if (!all.title) all.title = '未命名受案草稿'
      clearHiddenIntakeFields(all)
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
      { type: 'save', kind, id: row?.id, values: editChanges(kind,all,original), original, send,
        form:definition ? {releaseId:definition.releaseId,answers:(raw[answerKey] || initialAnswers) as Data} : undefined },
    )
    if (done) close()
    return done
  }
  const title = (row ? '编辑' : '新增') + specs[kind].noun
  const visibleFields = fields.filter(shown).map(ruleField)
  const canSubmit = !!(live && processNames[kind] && (kind!=='closing' || businessType==='解除委托') && !(kind === 'office' && businessType === '工作日志'))
  const nativeGrid = (items: Field[]) => <div className="record-form-grid">
    {items.map(f => kind === 'rules' && f.key === 'value' && isNumberRule(String(businessType)) ?
      <NumberRuleEditor key={f.key} type={String(businessType)} scope={calculatorKind || '全所'} />
      : kind === 'rules' && f.key === 'value' && isFeeRule(String(businessType)) ?
      <FeeRuleEditor key={f.key} type={String(businessType)} />
      : kind === 'roles' && f.key === 'members' ?
      <Form.Item className="field-wide" key={f.key} name={f.key} label={f.label}>
        <RoleMemberPicker members={of(s, 'people').filter(person => canSee(s, p, person)).map(person => ({
          id: person.id, label: person.title, username: person.data.account || '', enabled: person.status === '启用',
        }))}/>
      </Form.Item> : <div key={f.key} className={['textarea','upload','actions','stages','opinionPosition'].includes(f.type || '') ? 'field-wide' : undefined}>
      <FieldInput f={f} opinion={kind==='opinions'} intake={intake}/>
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
      <Form.Item noStyle shouldUpdate={(before,after)=>before.title !== after.title || before.type !== after.type}>
        {() => <RecordHeader title={form.getFieldValue('title') || row?.title || (intake ? '案件受理申请' : specs[kind].noun)}
          status={row?.status || '未保存'} id={row && (intake && form.getFieldValue('type') !== row.data.type ? '保存后重新分配' : recordNumber(s,row))} owner={row ? label(s,row.owner) : p.title}
          ownerLabel={processNames[kind] ? '申请人' : '登记人'} date={row?.date}/>}
      </Form.Item>
      {error && <Alert type="error" title={error} closable/>}
      <RecordSections label={intake ? '受案表单目录' : specs[kind].noun + '表单目录'} sections={sections}/>
    </Form>
  </RecordDrawer>
}
