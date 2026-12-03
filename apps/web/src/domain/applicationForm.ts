import { list, processNames, type Data, type Row, type Store } from './catalog'
import { access, allowed, check, get, insert, requestIntake } from './model'
import { day } from './format'

export type FieldKind = 'text' | 'textarea' | 'number' | 'date' | 'select' | 'amount' | 'category'
export interface FormField {
  key: string
  label: string
  kind: FieldKind
  required: boolean
  options?: string[]
}
export type FormLayout = Array<string | { columns: { span: number; items: FormLayout }[] }>
export interface NativeDesign {
  rule: Record<string, unknown>[]
  options: Record<string, unknown>
}
export type Answers = Record<string, unknown>
export interface LaunchDefinition {
  business: string
  flowId: string
  releaseId: string
  name: string
  flowVersion: number
  formId: string
  formVersion: number
  formName: string
  designer?: NativeDesign | null
  layout?: FormLayout | null
  fields: FormField[]
  teams: string[]
}
export interface Submission {
  definition: LaunchDefinition
  answers: Answers
}

export function visibleLaunches(s: Store, p: Row) {
  const teams = list(p.data.teams)
  const all = access(s, p).all
  return (s.launches || []).filter((d) => {
    if (d.business === '受案') return false
    const custom = d.business === '自定义申请'
    const page = custom ? 'launch' : Object.keys(processNames).find((k) => processNames[k] === d.business)
    return (
      page &&
      allowed(s, p, page, '编辑') &&
      (d.teams.some((t) => !t || teams.includes(t)) || (!custom && all))
    )
  })
}

export type FormInput = { releaseId: string; answers: Answers }

// A nested detail row can contain attachments just like a top-level form field.
function formMaterials(answers: Answers) {
  const keys = new Set<string>()
  function collect(value: unknown) {
    if (!value || typeof value !== 'object') return
    if ('lexdeskAttachment' in value) {
      const key = value.lexdeskAttachment
      if (typeof key !== 'string' || !/^[^~、]{1,200}~[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(key)) {
        throw Error('附件引用无效，请重新上传')
      }
      keys.add(key)
    } else Object.values(value).forEach(collect)
  }
  collect(answers)
  return [...keys].join('、')
}

export function businessForm(s: Store, kind: string, team: string, row?: Row) {
  const business = processNames[kind]
  if (!business || kind === 'intake') return undefined
  const prior =
    row &&
    s.rows.find(
      (t) => t.kind === 'tasks' && t.data.source === row.id && ['草稿', '待补正'].includes(t.status),
    )
  if (prior) {
    const saved = JSON.parse(prior.data.snapshot || '{}').applicationForm
    return saved ? (JSON.parse(saved) as Submission).definition : undefined
  }
  const routes = s.flowRoutes?.filter((r) => r.business === business)
  const route = routes?.find((r) => r.team && r.team === team) || routes?.find((r) => !r.team)
  if (!route?.releaseId) return undefined
  if (
    !route.team &&
    s.rows.some(
      (r) =>
        r.kind === 'flows' &&
        r.status === '已发布' &&
        r.data.process === business &&
        list(r.data.teams).includes(team),
    )
  )
    return undefined
  return s.launches?.find((d) => d.releaseId === route.releaseId)
}

export function bindBusinessAnswers(s: Store, row: Row, input: FormInput | undefined, final: boolean) {
  if (row.kind === 'intake') {
    check(!input, '受案申请已切换为专用表单，请重新打开申请')
    return
  }
  if (!processNames[row.kind] || (row.kind === 'office' && row.data.type === '工作日志')) return
  const definition = businessForm(s, row.kind, row.team, row)
  if (!definition) {
    check(!input, '适用流程已变更，请刷新申请')
    delete row.data.applicationForm
    delete row.data.formMaterials
    return
  }
  const saved: Submission | undefined = row.data.applicationForm
    ? JSON.parse(row.data.applicationForm)
    : undefined
  if (input) check(input.releaseId === definition.releaseId, '表单版本已变更，请刷新后重新填写')
  else if (!final) return
  const answers =
    input?.answers ?? (saved?.definition.releaseId === definition.releaseId ? saved.answers : undefined)
  if (!answers) throw Error('请先填写绑定的申请表单')
  row.data.formMaterials = formMaterials(answers)
  row.data.applicationForm = JSON.stringify({
    definition,
    answers: validateAnswers(definition, answers, final).answers,
  } satisfies Submission)
}

export function launchApplication(
  s: Store,
  p: Row,
  release: string,
  values: Data,
  prior?: Row,
  priorId?: string,
  form?: FormInput,
) {
  let source: Row | undefined
  let definition: LaunchDefinition | undefined
  if (priorId) {
    check(
      prior?.kind === 'tasks' && prior.owner === p.id && ['草稿', '待补正'].includes(prior.status),
      '当前申请无法补交',
    )
    source = get(s, prior!.data.source)
    check(source?.kind === 'applications', '申请单不存在')
    definition = (JSON.parse(source!.data.snapshot) as Submission).definition
  } else
    definition = visibleLaunches(s, p).find((d) => d.business === '自定义申请' && d.releaseId === release)
  if (!definition || definition.releaseId !== release) throw Error('流程已变更，请刷新申请入口')
  const team = source?.team ?? (values.$team || '')
  check(!team || list(p.data.teams).includes(team), '请选择本人所属团队')
  check(definition.teams.includes('') || definition.teams.includes(team), '当前团队不适用此流程')
  const title = values.$title?.trim()
  check(typeof title === 'string' && title.length > 0 && title.length <= 160, '请填写 160 字以内的申请标题')
  const { $team, $title, ...input } = values
  if (form) check(form.releaseId === release, '表单版本已变更')
  const { answers, amount, type } = validateAnswers(definition, form?.answers ?? input, true)
  const snapshot = JSON.stringify({ definition, answers } satisfies Submission)
  const attachments = formMaterials(answers)
  source ||= insert(s, 'applications', title, '草稿', p, {}, '', team)
  source.title = title
  Object.assign(source.data, {
    releaseId: release,
    formId: definition.formId,
    formVersion: String(definition.formVersion),
    snapshot,
    formMaterials: attachments,
    amount,
    type,
  })
  const task = prior || insert(s, 'tasks', title, '草稿', p, {}, '', source.team)
  task.title = title
  Object.assign(task.data, {
    source: source.id,
    process: '自定义申请',
    engine: 'flowable',
    routeKey: 'custom:' + definition.flowId,
    releaseId: release,
    snapshot,
    formMaterials: attachments,
    due: day(2),
  })
  requestIntake(task, source, '提交')
}

function validateAnswers(definition: LaunchDefinition, values: Answers, final: boolean) {
  if (definition.designer) {
    check(values && typeof values === 'object' && !Array.isArray(values), '表单填写值无效')
    let amount = '', type = ''
    for (const field of definition.fields) {
      const value = values[field.key]
      if (final && field.required) check(value != null && value !== '' && !(Array.isArray(value) && !value.length), '请填写' + field.label)
      if (value == null || value === '') continue
      if (field.kind === 'amount') {
        amount = String(value)
        check(/^\d{1,12}(\.\d{1,2})?$/.test(amount), '流程金额无效')
      } else if (field.kind === 'category') {
        type = String(value)
        if (field.options?.length) check(field.options.includes(type), '流程类别无效')
      }
    }
    return {answers:values, amount, type}
  }
  const keys = new Set(definition.fields.map((f) => f.key))
  check(
    Object.keys(values).every((k) => keys.has(k)),
    '申请中含有未定义的字段',
  )
  const answers: Answers = {}
  let amount = '',
    type = ''
  for (const f of definition.fields) {
    const v = Object.hasOwn(values, f.key) ? values[f.key] as string : ''
    check(
      typeof v === 'string' && v.length <= (f.kind === 'textarea' ? 8000 : 500),
      '字段内容无效：' + f.label,
    )
    check(!final || !f.required || !!v.trim(), '请填写' + f.label)
    if (v) {
      if (f.kind === 'select' || f.kind === 'category') check(f.options?.includes(v), '选项无效：' + f.label)
      if (f.kind === 'number') check(/^-?\d{1,15}(\.\d{1,8})?$/.test(v), '数值无效：' + f.label)
      if (f.kind === 'amount') check(/^\d{1,12}(\.\d{1,2})?$/.test(v), '金额最多支持十二位整数及两位小数')
      if (f.kind === 'date') {
        const date = new Date(v)
        check(
          /^\d{4}-\d{2}-\d{2}$/.test(v) &&
            Number(v.slice(0, 4)) > 0 &&
            !isNaN(date.getTime()) &&
            date.toISOString().slice(0, 10) === v,
          '日期无效：' + f.label,
        )
      }
    }
    answers[f.key] = v
    if (f.kind === 'amount') amount = v
    if (f.kind === 'category') type = v
  }
  return { answers, amount, type }
}
