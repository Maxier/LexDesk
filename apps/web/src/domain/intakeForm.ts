import { list, type Data } from './catalog'
import type { LaunchDefinition, Submission } from './applicationForm'

const materialSlots = { contractFiles: '合同', interviewFiles: '笔录', riskNoticeFiles: '风险告知' }

function classifiedMaterials(definition: LaunchDefinition) {
  return Object.keys(materialSlots).every(key =>
    definition.fields.some(field => field.key === key && String(field.kind) === 'fc:upload'))
}

function attachments(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.map(file => {
    if (!file || typeof file.lexdeskAttachment !== 'string') throw Error('受案材料无效，请重新上传')
    return file.lexdeskAttachment as string
  })
}

export function intakeMaterialRequirement(data: Data): string | undefined {
  const submission: Submission | undefined = data.applicationForm && JSON.parse(data.applicationForm)
  const prior = submission && classifiedMaterials(submission.definition) ? submission.answers : undefined
  const files = list(data.materials)
  for (const [key,label] of Object.entries(materialSlots)) {
    const classified = attachments(prior?.[key])
    if (!files.some(file => classified.includes(file) || file.split('~')[0].includes(label)))
      return '缺少' + label + '附件，请按材料类型命名'
  }
}
