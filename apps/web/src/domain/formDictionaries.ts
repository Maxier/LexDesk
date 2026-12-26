import type { Store } from './catalog'
import type { NativeDesign, LaunchDefinition } from './applicationForm'
import { dictionaryOptions } from './dictionaries'

type Rule = Record<string, unknown>
type Control = { key: string; title: string; rule: Rule; multiple: boolean }

// Follow the same nested rows and conditional branches as the FormCreate service.
export function choiceControls(design: NativeDesign) {
  const controls: Control[] = []
  function visit(rules: unknown) {
    if (!Array.isArray(rules)) return
    for (const rule of rules) {
      if (!rule || typeof rule !== 'object') continue
      const tag = rule._fc_drag_tag ?? rule.type
      if (typeof rule.field === 'string' && rule.field && ['select','ld_category','checkbox','radio'].includes(tag)) {
        controls.push({ key: rule.field, title: String(rule.title || rule.field), rule,
          multiple: tag === 'checkbox' || (tag === 'select' && ['multiple','tags'].includes(rule.props?.mode)) })
      }
      visit(rule.children)
      if (Array.isArray(rule.control)) for (const branch of rule.control) visit(branch?.rule)
    }
  }
  visit(design.rule)
  return controls
}

export function bindChoices(design: NativeDesign, bindings: Record<string,string> = {}): NativeDesign {
  const pairs = choiceControls(design).flatMap(c =>
    Object.hasOwn(bindings, c.key) && bindings[c.key] ? [[c.key, bindings[c.key]]] : [])
  const { dictionaryBindings: _, ...native } = design
  return pairs.length ? { ...native, dictionaryBindings: Object.fromEntries(pairs) } : native
}

// Resolve on new launches, never on a stored application/approval snapshot.
export function resolveChoices(store: Store, design: NativeDesign) {
  if (!design.dictionaryBindings) return design
  const result: NativeDesign = JSON.parse(JSON.stringify(design))
  for (const { key, rule } of choiceControls(result)) {
    if (!Object.hasOwn(design.dictionaryBindings,key)) continue
    const values = dictionaryOptions(store, design.dictionaryBindings[key])
    rule.options = values.map(value => ({ label:value, value }))
    if (rule.effect && typeof rule.effect === 'object' && 'fetch' in rule.effect) delete rule.effect.fetch
    if (rule.value != null && !(Array.isArray(rule.value) ? rule.value : [rule.value]).every(v => values.includes(v)))
      delete rule.value
  }
  return result
}

export function resolveLaunch(store: Store, launch: LaunchDefinition): LaunchDefinition {
  if (!launch.designer?.dictionaryBindings) return launch
  const designer = resolveChoices(store,launch.designer)
  const controls = new Map(choiceControls(designer).map(c => [c.key,c]))
  const fields = launch.fields.map(f => {
    const control = controls.get(f.key)
    if (!control || !Object.hasOwn(designer.dictionaryBindings!, f.key)) return f
    const options = (control.rule.options as {value:string}[]).map(o => o.value)
    return { ...f, options, dictionaryMultiple:control.multiple }
  })
  return { ...launch, designer, fields }
}
