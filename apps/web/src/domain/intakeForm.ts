import { join, list, specs, type Data, type Field } from './catalog'
import type { Submission } from './applicationForm'

export const personalIntakeLabel = '个人办理'
// Only filters need a distinct key. Stored cases and approval tasks use an empty team.
export const personalIntakeFilter = { value: '@personal', label: personalIntakeLabel }

export function intakeFieldShown(key: string, type: string, feeType: string) {
  if (key === 'opponent') return type !== '刑事'
  if (key === 'defendant' || key === 'relationship') return type === '刑事'
  if (key === 'serviceTerm') return type === '非诉' || type === '顾问'
  if (key === 'amount') return feeType !== '风险代理'
  if (key === 'ratio') return feeType === '风险代理'
  return true
}

export function intakeFieldRequired(field: Field, type: string, feeType: string) {
  if (!intakeFieldShown(field.key, type, feeType)) return false
  if (field.key === 'opponent') return type === '民事' || type === '行政'
  if (field.key === 'serviceTerm') return type === '非诉'
  return !!field.required || ['defendant', 'relationship', 'amount', 'ratio'].includes(field.key)
}

// Keep hidden values while switching types in the editor, but clear them on the saved record.
export function clearHiddenIntakeFields(values: Data) {
  for (const { key } of specs.intake.fields)
    if (!intakeFieldShown(key, values.type, values.feeType)) values[key] = ''
}

export function missingIntakeDetails(data: Data) {
  const keys = ['subject', 'client', 'lawyer', 'feeBasis', 'applied', 'signed', 'interview']
  return specs.intake.fields.filter(f => keys.includes(f.key) && !data[f.key]?.trim())
}

// Only interpret filenames on stored records from before the two upload fields existed.
export function intakeFiles(data: Data) {
  if ('contractFiles' in data || 'otherFiles' in data || !data.materials)
    return { contractFiles: data.contractFiles || '', otherFiles: data.otherFiles || '' }
  const submission: Submission | undefined = data.applicationForm ? JSON.parse(data.applicationForm) : undefined
  const answer = submission?.answers?.contractFiles
  const classified = new Set(Array.isArray(answer) ? answer.map(file => file?.lexdeskAttachment) : [])
  const contracts: string[] = [], others: string[] = []
  for (const file of list(data.materials)) {
    if (classified.has(file) || file.split('~')[0].includes('合同')) contracts.push(file)
    else others.push(file)
  }
  return { contractFiles: join(contracts), otherFiles: join(others) }
}

export function intakeMaterialRequirement(data: Data): string | undefined {
  if (!list(data.contractFiles).some(file => file.trim())) return '请上传合同附件'
}
