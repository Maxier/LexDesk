import { specs, type Store, type Row, type Field, type Data } from './catalog'
import { allowed, check, history, insert } from './model'

export type DictionaryItem = { value: string; enabled: boolean }
export type Dictionary = {
  code: string
  title: string
  usage: string
  fixed: boolean
  items: DictionaryItem[]
}

// Codes identify shared sources. Values remain the original strings stored on business records.
const sources = new Map<string, Dictionary>()
const fieldCodes = new Map<string, string>()
function register(code: string, usage: string, fixed = false, aliases: string[] = []) {
  const [kind, key] = code.split('.')
  const field = specs[kind].fields.find(f => f.key === key)!
  const items = field.options!.map(value => ({ value, enabled: true }))
  sources.set(code, { code, usage, title: field.label, fixed, items })
  for (const ref of [code, ...aliases]) fieldCodes.set(ref, code)
}
register('expenses.type', '费用报销、项目报销')
register('calendar.type', '我的日程')
register('services.type', '客情与服务记录')
register('letters.type', '开函申请')
register('seals.type', '用章申请')
register('library.type', '律所资料库')
register('library.purpose', '律所资料库')
sources.set('projectDocs.category', {
  code: 'projectDocs.category', title: '材料类别', usage: '项目材料', fixed: false,
  items: ['客户材料','证据','工作底稿','交付成果'].map(value => ({ value, enabled: true })),
})
// These values select code paths. Allow ordering and availability, never introduce unknown branches.
register('intake.type', '受案申请、历史台账补录', true, ['imports.caseType'])
register('intake.feeType', '受案申请、合同与应收', true, ['contracts.feeType'])
register('clients.type', '客户与当事人', true)
register('closing.type', '结案与解除', true)
register('letters.path', '开函申请', true)
register('letters.documentMode', '开函申请', true)
register('letters.sealMode', '开函申请、用章申请', true, ['seals.sealMode'])
register('files.carrier', '电子卷宗', true)
register('loans.type', '借阅与归还', true)
register('office.type', '日常申请与工作日志', true)
register('office.leaveMode', '请假申请', true)

export function dictionaries(s: Store) {
  const result = new Map(sources)
  for (const r of s.rows) {
    if (r.kind !== 'dictionaries' || r.status !== '启用') continue
    const code = r.data.code
    const base = sources.get(code)
    result.set(code, {
      code, title: base?.title ?? r.title, usage: base?.usage ?? '', fixed: !!base?.fixed,
      items: JSON.parse(r.data.items),
    })
  }
  return [...result.values()]
}

export function activeValues(items: DictionaryItem[]) {
  return items.filter(i => i.enabled).map(i => i.value)
}

export function dictionaryOptions(s: Store, code: string) {
  const row = s.rows.find(r => r.kind === 'dictionaries' && r.status === '启用' && r.data.code === code)
  return activeValues(row ? JSON.parse(row.data.items) : sources.get(code)?.items ?? [])
}

export function formField(s: Store, kind: string, field: Field, existing?: Row): Field {
  const code = fieldCodes.get(kind + '.' + field.key)
  if (!code) return field
  const options = dictionaryOptions(s, code)
  const previous = existing?.data[field.key]
  if (previous && !options.includes(previous)) options.push(previous)
  return { ...field, options }
}

export function saveDictionary(s: Store, p: Row, v: Data, create: boolean) {
  check(allowed(s, p, 'dictionaries', '配置'), '没有字典配置权限')
  const code = v.code?.trim(), title = v.title?.trim()
  const all = dictionaries(s)
  const prev = all.find(d => d.code === code)
  check(create ? !prev : !!prev, create ? '字典编码已存在' : '字典不存在，请刷新')
  check(prev || /^[a-z][a-z0-9_]{0,39}$/.test(code || ''), '字典编码须以小写字母开头，只能使用小写字母、数字、下划线，最多 40 位')
  check(title && title.length <= 40 && !/[\r\n]/.test(title), '请填写 40 字以内的字典名称')
  check(!all.some(d => d.code !== code && d.title === title), '字典名称已存在')
  check(!prev?.usage || title === prev.title, '系统字典名称不可更改')
  check(v.items && v.items.length <= 24000, '字典选项内容无效')
  const raw = JSON.parse(v.items)
  check(Array.isArray(raw) && raw.length > 0 && raw.length <= 200, '每个字典应包含 1 至 200 个选项')
  const items: DictionaryItem[] = raw.map((i: DictionaryItem) => {
    check(typeof i?.enabled === 'boolean' && typeof i.value === 'string' && !!i.value.trim() &&
      i.value.trim().length <= 60 && !/[\r\n、]/.test(i.value), '选项不能为空或含顿号、换行，最多 60 字')
    return { value: i.value.trim(), enabled: i.enabled }
  })
  const values = new Set(items.map(i => i.value))
  check(values.size === items.length, '同一字典中不能有重名选项')
  check(items.some(i => i.enabled), '请至少保留一个启用的选项')
  if (prev?.fixed) check(items.length === prev.items.length && prev.items.every(i => values.has(i.value)),
    '该字典关联业务规则，只允许启停和排序')
  const current = s.rows.find(r => r.kind === 'dictionaries' && r.data.code === code)
  const record = current ?? insert(s, 'dictionaries', title, '启用', p)
  record.team = ''
  record.title = title
  record.data = { code, items: JSON.stringify(items) }
  history(record, p, create ? '新增字典' : '维护字典', title, { title, ...record.data })
}
