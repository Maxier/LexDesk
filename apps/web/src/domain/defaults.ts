import { actions, groups, join, pages, type Data } from './catalog'
import { day } from './format'
import { opinionReviewer, opinionRole } from './opinion'
export const homePages = [
  'home',
  'messages',
  'calendar',
  'tools',
  'pending',
  'initiated',
  'launch',
  'handled',
  'directory',
  'notices',
  'office',
]
export const intakeRules = [
  ['intake-risk-criminal','风险代理准入','刑事','禁止'],
  ['intake-risk-administrative','风险代理准入','行政','禁止'],
  ['intake-risk-family','风险代理准入','婚姻、离婚、继承','禁止'],
  ['intake-risk-benefits','风险代理准入','社会保险待遇、最低生活保障、赡养费、抚养费、扶养费、抚恤金、救济金','禁止'],
  ['intake-risk-workers','风险代理准入','工伤赔偿、劳动报酬、农民工','禁止'],
  ['intake-risk-state','风险代理准入','国家赔偿','禁止'],
  ['intake-risk-group','风险代理准入','群体性诉讼、集团诉讼','禁止'],
  ['intake-risk-default','风险代理准入','全所','允许'],
  ['interview-days','笔录日期容差','全所','2'],
  ['letter-intro','文书模板','介绍信','兹介绍本所承办律师前往贵单位办理本函所列事项，请予接洽。'],
  ['letter-proof','文书模板','调查专用证明','兹证明本所承办律师因办理本函所列案件，需向贵单位调查相关材料，请予协助。'],
  ['letter-visit','文书模板','刑事会见函','本所承办律师受委托办理本函所列刑事案件，现申请会见当事人。'],
  ['letter-attorney','文书模板','律师函','本所接受委托，就下列事项向贵单位致函。'],
  ['letter-population','文书模板','人口信息查询','因办理所列案件，本所承办律师申请查询相关人口登记信息。'],
  ['letter-opinion','文书模板','法律意见书','本所接受委托，就下列事项出具法律意见。'],
  ['letter-bid','文书模板','投标报价','本所就所列项目提交法律服务报价。'],
]
export function installDefaults(
  add: (kind: string, id: string, title: string, status: string, data: Data) => void,
  demo=false,
) {
  const groupPages = (ids: string[]) =>
    groups.filter((g) => ids.includes(g.id)).flatMap((g) => g.pages.map((p) => p.key))
  const lawyer = [
    ...homePages,
    'lawyerAnalytics',
    ...groupPages(['cases', 'projects', 'clients', 'letters', 'archives']).filter(key => key !== 'sealLibrary'),
    'contracts',
    'invoices',
    'deposits',
    'expenses',
    'receipts',
    'shares',
    'library',
  ]
  const roles: [string, string, string[], string[], string][] = [
    ['director', '主任', Object.keys(pages), actions, '全所'],
    ['lawyer', '承办律师', lawyer, ['编辑'], '本人'],
    [opinionRole, opinionReviewer, ['home','messages','pending','handled','opinions'], ['审批'], '本人'],
    ['reviewer', '受案审查员', [...lawyer, 'exceptions'], ['编辑', '审批'], '所在团队'],
    ['lead', '团队负责人', [...lawyer, 'firmAnalytics'], ['编辑', '审批', '导出'], '所在团队'],
    [
      'finance',
      '财务经办',
      [...homePages, ...groupPages(['finance']), 'business', 'financial', 'cases', 'archived','archives','advisers'],
      ['编辑', '审批', '导出'],
      '全所',
    ],
    [
      'admin',
      '行政经办',
      [...homePages, ...groupPages(['letters', 'office']), 'cases', 'clients','archives'],
      ['编辑', '审批'],
      '全所',
    ],
    [
      'archivist',
      '档案员',
      [...homePages, ...groupPages(['archives']), 'cases', 'closing'],
      ['编辑', '审批'],
      '全所',
    ],
    [
      'system',
      '系统管理员',
      [...homePages, ...groupPages(['settings']), 'exceptions','deposits'],
      ['编辑', '配置','导出'],
      '全所',
    ],
    ['assistant', '律师助理', [...homePages, 'cases', 'projects', 'projectTasks', 'projectStats', 'intake', 'files', 'clients'], ['编辑'], '本人'],
    ['auditrole', '审计员', [...homePages, 'audit', 'business'], ['导出'], '全所'],
  ]
  for (const [id, title, menus, ops, scope] of roles) {
    const readOnly: Record<string, string[]> = {}
    if (id !== 'director')
      for (const key of menus) {
        if (
          (['notices', 'library'].includes(key) && id !== 'admin') ||
          (['shares', 'receipts'].includes(key) && id !== 'finance')
        )
          readOnly[key] = ops.filter((a) => a !== '编辑')
      }
    if (id==='finance') readOnly.advisers=[]
    if (id==='system') {
      for (const key of menus) readOnly[key]=key==='deposits'? ['导出'] : (readOnly[key] || ops).filter(a=>a!=='导出')
    }
    add('roles', id, title, '启用', {
      menus: join(menus),
      actions: join(ops),
      scope,
      duty: title + '岗位授权',
      pageOps: JSON.stringify(readOnly),
    })
  }
  for (const [id,type,applies,value] of intakeRules)
    add('rules',id,applies+' · '+type,'已生效',{type,applies,value,version:'1',effective:'2000-01-01'})
  if (!demo) {
    add('rules','rule5','归档材料规则','已生效',{type:'归档材料',value:'委托合同、办结报告',version:'1',effective:day(),applies:'全所'})
    return
  }
  const flowList = [
    ['受案', 'reviewer', 'reviewer'],
    ['开函', 'admin', ''],
    ['用章', 'admin', ''],
    ['开票', 'finance', ''],
    ['退押', 'finance', ''],
    ['归档', 'admin', ''],
    ['报销', 'lead', 'finance'],
    ['借阅', 'archivist', ''],
    ['日常申请', 'lead', ''],
    ['解除合同', 'finance', 'director'],
    ['合同审查意见书', opinionRole, ''],
  ]
  for (const [i, [process, reviewer, nextRole]] of flowList.entries()) {
    // 保留既有流程编号，历史退押单可继续办理。
    if (process === '退押') continue
    add('flows', 'flow' + i, process + '审批流程', '已发布', {
      process,
      reviewer,
      nextRole,
      fallback: '',
      scope: process === '报销' || process === '日常申请' ? '同团队' : '全所',
      mode: '任一人通过',
      condition: '始终进入',
      returns: '是',
      withdraw: '是',
      version: '1',
    })
  }
  for (const [i, [type, value]] of [
    ['案号', '明律'],
    ['收费标准', '试点收费指引 V1'],
    ['函号', '明函'],
    ['文书模板', '兹指派本所承办律师办理相关委托事项。'],
    ['首函押金', '500'],
    ['归档材料', '委托合同、办结报告'],
    ['档号','明档'],
  ].entries())
    add('rules', 'rule' + i, type + '规则', '已生效', {
      type,
      value,
      version: '1',
      effective: day(-365),
      applies: '全所',
    })
}
