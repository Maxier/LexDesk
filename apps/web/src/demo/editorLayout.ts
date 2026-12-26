import type { Field } from './catalog'

type Section = [title: string, keys: string]
type Layout = [title: string, ...sections: Section[]]

// The first section takes the remaining fields, including newly added catalog fields.
const layouts: Record<string, Layout> = {
  intake: ['申请信息',
    ['收费约定', 'feeType amount ratio target feeBasis'],
    ['附件材料', 'contractFiles otherFiles'],
  ],
  people: ['人员资料', ['组织与授权', 'department teams roles status']],
  departments: ['组织资料', ['人员与归属', 'parent leader members transfer']],
  roles: ['岗位信息', ['成员与数据范围', 'scope status members']],
  flows: ['适用范围', ['审批节点', 'reviewer nextRole fallback extraStages'], ['流转规则', 'scope mode condition threshold returns withdraw note']],
  rules: ['规则信息', ['规则内容', 'value parameters basis note']],
  imports: ['台账来源', ['金额与映射', 'amount expected mapping note']],
  calendar: ['日程信息', ['时间与提醒', 'day time endTime repeat remind']],
  clients: ['主体资料', ['联系与归属', 'contact phone team note'], ['档案材料','materials']],
  advisers: ['顾问信息', ['承办与服务期限', 'lawyer team signed start end'], ['合同费用', 'amount exempt'], ['合同附件','materials']],
  services: ['服务事项', ['经办与跟进', 'lawyer day nextDate note']],
  closing: ['结案信息', ['办结与结算', 'result settlement materials']],
  letters: ['申请与案源', ['函件信息', 'type documentMode letterFormat recipient representedParty plaintiff defendingParty party suspect principal cause copies client note'],['承办律师','letterLawyer lawyerPhone secondLawyer secondPhone'],['文书与用印','materials sealMode seal']],
  seals: ['申请与案源', ['用印与文书', 'seal recipient copies materials note']],
  opinions: ['申请信息', ['意见书与盖章位置', 'materials placement']],
  contracts: ['合同信息', ['收费与应收', 'feeType amount installment due trigger note']],
  receipts: ['款项来源', ['到账登记', 'amount day voucher note']],
  invoices: ['开票事项', ['发票与金额', 'buyer taxId amount installment reason']],
  deposits: ['退押申请', ['收款信息', 'account note']],
  expenses: ['报销事项', ['金额与票据', 'amount materials note']],
  shares: ['分配事项', ['金额与比例', 'amount tax rate note']],
  files: ['卷宗材料', ['保管与移交', 'location handover order']],
  archives: ['归档信息', ['移交与清单', 'handover checklist note']],
  loans: ['借阅事项', ['期限与用途', 'due purpose']],
  notices: ['发布范围', ['公告内容', 'content']],
  library: ['资料信息', ['文件与备注', 'materials note']],
  office: ['事项信息', ['请假期间', 'leaveMode day leaveEnd startSession endSession leaveStartTime leaveEndTime leaveDuration'], ['办理内容', 'caseId content']],
}

function sections(fields: Field[], [first, ...groups]: Layout) {
  const assigned = new Set(groups.flatMap(([, keys]) => keys.split(' ')))
  return [
    { title: first, fields: fields.filter(field => !assigned.has(field.key)) },
    ...groups.map(([title, keys]) => ({
      title, fields: keys.split(' ').flatMap(key => fields.filter(field => field.key === key)),
    })),
  ].filter(group => group.fields.length > 0)
}

export function editorSections(kind: string, fields: Field[]) {
  return sections(fields, layouts[kind] || ['基本资料'])
}

const needsFullRow = (field: Field) => field.type?.endsWith('Multi') ||
  ['textarea', 'upload', 'opinionPosition', 'actions', 'tags', 'stages'].includes(field.type || '')

export function editorRows(fields: Field[]) {
  const rows: Field[][] = []
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i]
    const next = fields[i + 1]
    if (next && !needsFullRow(field) && !needsFullRow(next)) {
      rows.push([field, next])
      i++
    } else {
      rows.push([field])
    }
  }
  return rows
}
