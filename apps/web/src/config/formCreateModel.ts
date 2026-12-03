import type { FieldKind, FormField, FormLayout, NativeDesign } from '../domain/applicationForm'

export interface FormDesign {
  designer?: NativeDesign | null
  fields: FormField[]
  layout?: FormLayout | null
}
export interface FormComponent {
  code: FieldKind | 'fcRow'
  label: string
  paletteGroup: 'main' | 'routing' | 'layout'
  defaultRequired: boolean
  defaultOptions: string[]
}
export const materials = {
  text: { type: 'input', icon: 'icon-input' },
  textarea: { type: 'input', icon: 'icon-textarea' },
  number: { type: 'inputNumber', icon: 'icon-number' },
  date: { type: 'datePicker', icon: 'icon-date' },
  select: { type: 'select', icon: 'icon-select' },
  amount: { type: 'inputNumber', icon: 'icon-number' },
  category: { type: 'select', icon: 'icon-select' },
} satisfies Record<FieldKind, { type: string; icon: string }>

interface CanvasRule extends Record<string,unknown> {
  type: string
  _fc_drag_tag?: string
  field?: string
  title?: string
  $required?: boolean
  options?: { label: string; value: string }[]
  props?: { type?: string; span?: number }
  children?: CanvasRule[]
}

export function fieldRule(field: FormField): CanvasRule {
  return {
    type: materials[field.kind].type, _fc_drag_tag: ({text:'input', textarea:'textarea', number:'inputNumber', date:'datePicker', select:'select', amount:'ld_amount', category:'ld_category'})[field.kind],
    field: field.key, title: field.label, $required: field.required,
    props: field.kind === 'textarea' ? { type: 'textarea' } : {},
    ...(field.options && { options: field.options.map(value => ({ label: value, value })) }),
  }
}

export function toCanvas(design: FormDesign): CanvasRule[] {
  const lookup = new Map(design.fields.map(f => [f.key, f]))
  function convert(layout: FormLayout): CanvasRule[] {
    return layout.map(item => typeof item === 'string' ? fieldRule(lookup.get(item)!) : {
      type: 'fcRow', children: item.columns.map(col => ({
        type: 'col', props: { span: col.span }, children: convert(col.items),
      })),
    })
  }
  return convert(design.layout ?? design.fields.map(f => f.key))
}
