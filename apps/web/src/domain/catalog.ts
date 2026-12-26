import { letterFormats } from './officeLetter'

export const groups = [
  ['work', '工作台', 'home:我的工作台 messages:消息中心 calendar:我的日程 tools:办公工具'],
  ['cases', '案件管理', 'intake:受案申请 conflicts:利益冲突审查 cases:案件台账 closing:结案与解除'],
  ['projects', '项目管理', 'projects:项目台账 projectTasks:我的项目任务 projectStats:项目统计'],
  ['clients', '客户与顾问', 'clients:客户与当事人 advisers:法律顾问台账 services:客情与服务记录'],
  ['approval', '审批中心', 'launch:发起申请 pending:待我审批 initiated:我发起的 handled:我已办理 exceptions:流程异常'],
  ['letters', '函件与用印', 'letters:开函申请 opinions:合同审查意见书 seals:用章申请 issued:签发与用印台账 sealLibrary:印章维护'],
  [
    'finance',
    '合同与财务',
    'contracts:合同与应收 receipts:到账与认领 invoices:发票管理 deposits:押金登记表 expenses:费用报销 shares:创收与分配',
  ],
  ['archives', '卷宗档案', 'files:电子卷宗 archives:归档验收 archived:档案台账 loans:借阅与归还'],
  [
    'office',
    '行政办公',
    'directory:通讯录 notices:公告通知 library:律所资料库 office:日常申请与工作日志',
  ],
  ['reports', '统计报表', 'firmAnalytics:经营分析 lawyerAnalytics:律师个人分析 business:业务统计 financial:财务统计'],
  [
    'settings',
    '系统设置',
    'people:人员管理 departments:部门管理 roles:角色管理 permissions:权限管理 flows:流程配置 forms:表单设计器 dictionaries:字典管理 rules:业务规则与模板 imports:历史台账补录 audit:操作记录',
  ],
].map(([id, name, entries]) => ({
  id,
  name,
  pages: entries.split(' ').map((pair) => {
    const [key, title] = pair.split(':')
    return { key, title }
  }),
}))
export const pages = Object.fromEntries(groups.flatMap((g) => g.pages.map((p) => [p.key, p.title])))
export type Data = Record<string, string>
export interface History {
  at: string
  actor?: string
  by: string
  action: string
  note: string
  snapshot?: Data
  after?: Data
}
export interface Row {
  id: string
  kind: string
  title: string
  status: string
  owner: string
  team: string
  date: string
  caseId: string
  data: Data
  history: History[]
}
export interface FirmProfile {
  name?: string
  shortName?: string
  numberPrefix?: string
  province?: string
  city?: string
  address?: string
  aidCourt?: string
  calculatorRegion?: 'auto' | 'general' | 'hubei' | 'yichang'
  templates?: Record<string, string>
  revision?: number
}
export interface Store {
  firmProfile?: FirmProfile
  launches?: import('./applicationForm').LaunchDefinition[]
  flowRoutes?: { business: string; team: string; releaseId?:string; name?:string; version?:number; depositBranch?:boolean }[]
  version: number
  serial: number
  intakeSerials?: Record<string, number>
  numberSerials?: Record<string, number>
  retiredIntakeNos?: string[]
  rows: Row[]
}
export interface Field {
  key: string
  label: string
  type?: string
  options?: string[]
  required?: boolean
  tip?: string
}
export interface Spec {
  noun: string
  fields: Field[]
  columns: string[]
}
export const list = (s = '') => s.split('、').filter(Boolean)
export const join = (values: string[]) => [...new Set(values.filter(Boolean))].join('、')
const t = (key: string, label: string, type = 'text', required = false, options?: string[]): Field => ({
  key,
  label,
  type,
  required,
  options,
})
const sel = (key: string, label: string, s: string, required = true) =>
  t(key, label, 'select', required, s.split('/'))
const name = (label: string) => t('title', label, 'text', true)
const memo = t('note', '备注／依据', 'textarea')
const member = t('lawyer', '承办律师', 'people', true),
  team = t('team', '所属团队', 'teams', false)
const matter = t('caseId', '关联案件', 'case'),
  amount = t('amount', '金额（元）', 'money', true),
  date = (key: string, label: string) => t(key, label, 'date', true)
export const caseTypes = '民事/刑事/行政/非诉/顾问'
const specs: Record<string, Spec> = {}
function define(key: string, noun: string, columns: string, fields: Field[]) {
  specs[key] = { noun, fields, columns: columns.split(' ') }
}
define('people', '人员', 'account department teams roles phone', [
  name('姓名'),
  t('account', '登录账号', 'text', true),
  t('department', '所属部门', 'dept', true),
  t('teams', '办案团队', 'teamsMulti'),
  t('roles', '担任角色', 'rolesMulti', true),
  t('phone', '办公电话'),
  sel('status', '账号状态', '启用/停用'),
])
define('departments', '组织', 'type parent leader members', [
  name('组织名称'),
  sel('type', '组织类型', '部门/办案团队'),
  t('parent', '上级部门', 'dept'),
  t('leader', '负责人', 'people'),
  t('members', '成员', 'peopleMulti'),
  t('transfer', '移交至部门', 'dept'),
  sel('status', '状态', '启用/停用'),
])
define('roles', '角色', 'scope members actions', [
  name('角色名称'),
  t('duty', '岗位职责', 'textarea', true),
  sel('scope', '数据范围', '本人/所在团队/全所'),
  t('menus', '可进入页面', 'menus', true),
  t('actions', '业务操作', 'actions', true),
  t('pageOps', '逐页操作权限', 'matrix'),
  t('members', '授权成员', 'peopleMulti'),
  sel('status', '状态', '启用/停用'),
])
define('flows', '流程模板', 'process reviewer fallback version', [
  name('模板名称'),
  sel('process', '适用业务', '受案/开函/解除合同/用章/合同审查意见书/开票/归档/报销/借阅/日常申请/项目审批'),
  t('teams', '适用团队（留空为全所）', 'teamsMulti'),
  t('reviewer', '首节点角色', 'role', true),
  t('nextRole', '后续复核角色', 'role'),
  t('extraStages', '追加审批节点（按顺序办理）', 'stages'),
  t('fallback', '备选角色', 'role'),
  sel('scope', '候选范围', '全所/同团队'),
  sel('mode', '审批方式', '任一人通过/全员会签'),
  sel('condition', '后续节点条件', '始终进入/金额达到阈值'),
  t('threshold', '条件金额（元）', 'money'),
  sel('returns', '允许退补', '是/否'),
  sel('withdraw', '允许撤回', '是/否'),
  memo,
])
define('rules', '规则', 'type value version effective', [
  name('规则名称'),
  sel('type', '规则类型', '案号/档号/收费标准/风险代理准入/笔录日期容差/函号/文书模板/首函押金/归档材料/办案计算'),
  t('value', '规则内容或金额', 'textarea', true),
  t('parameters','标准参数','textarea'),
  t('basis','核对依据／文号'),
  t('applies', '适用范围', 'text', false),
  date('effective', '生效日'),
  memo,
])
define('imports', '补录行', 'type oldNo amount mapping', [
  name('记录名称'),
  sel('type', '历史样表', '案件/合同/用印/公函/押金期初/档案'),
  t('oldNo', '原台账编号', 'text', true),
  t('recipient','用印去向'),
  sel('caseType', '案件类型', caseTypes, false),
  t('client', '委托方'), t('opponent', '对方当事人'),
  t('originalDate', '原受案日期', 'date'),
  sel('caseState', '原案件状态', '办理中/待归档/已归档', false),
  t('lawyer','承办律师','people'), t('team','所属团队','teams'), sel('secret','保密级别','普通/密案', false),
  matter,
  amount,
  t('expected', '原账金额（元）', 'money'),
  t('mapping', '字段映射', 'textarea', true),
  memo,
])
define('calendar', '日程', 'type day time person', [
  name('日程主题'),
  sel('type', '日程类型', '开庭/提交期限/顾问值班/律所值班/客户拜访'),
  date('day', '日期'),
  t('time', '开始时间', 'time', true),
  t('endTime', '结束时间', 'time', true),
  t('person', '责任人', 'people', true),
  sel('repeat', '重复', '不重复/每周'),
  t('remind', '提前提醒（分钟）', 'number'),
  matter,
  t('place', '地点'),
])
define('clients', '主体', 'type alias identity phone', [
  name('主体名称'),
  sel('type', '主体类型', '单位/自然人'),
  t('alias', '别名／曾用名'),
  t('groupName', '所属集团／母单位'),
  t('identity', '脱敏证件／统一信用代码'),
  t('phone', '联系电话'),
  t('contact', '联系人'),
  t('materials', '客户档案材料', 'upload'),
  team,
  memo,
])
define('advisers', '顾问合同', 'client lawyer start end', [
  name('合同名称'),
  t('client', '顾问单位', 'client', true),
  t('business', '企业类型'),
  t('subs', '关联子公司（顿号分隔）'),
  member,
  team,
  date('signed', '签约日'),
  date('start', '服务起始'),
  date('end', '服务截止'),
  amount,
  t('materials', '顾问合同附件', 'upload'),
  sel('exempt', '系列案件免押', '否/是'),
])
define('services', '服务记录', 'client type nextDate lawyer', [
  name('服务事项'),
  t('client', '客户', 'client', true),
  sel('type', '服务类型', '咨询/交付/回访/顾问值班'),
  member,
  date('day', '服务日期'),
  date('nextDate', '下次维护'),
  t('letterId', '关联函件', 'letter'),
  memo,
])
define('intake', '受案申请', 'intakeNo type client lawyer team', [
  name('案件名称'),
  sel('type', '案件类型', caseTypes),
  t('client', '委托方／委托家属', 'party', true),
  t('opponent', '对方当事人', 'party'),
  t('defendant', '被告人'),
  t('relationship', '与被告人关系'),
  t('subject', '案由或项目内容', 'textarea', true),
  t('serviceTerm', '非诉服务期间'),
  member,
  { ...team, required: false },
  t('assistants', '协办人员', 'peopleMulti'),
  sel('secret', '保密级别', '普通/密案'),
  sel('feeType', '收费方式', '固定收费/风险代理'),
  t('amount', '合同金额（元）', 'money'),
  t('ratio', '风险比例（%）', 'number'),
  t('target', '标的额（元）', 'money'),
  date('applied', '申请日期'),
  date('signed', '签约日期'),
  date('interview', '笔录日期'),
  t('contractFiles', '合同上传', 'upload', true),
  t('otherFiles', '其他附件', 'upload'),
  t('feeBasis', '适用收费依据', 'textarea', true),
])
define('closing', '结案登记', 'caseId type day settlement', [
  matter,
  sel('type', '办理类型', '正常结案/解除委托/其他特殊原因'),
  date('day', '办结日期'),
  t('contract', '原合同', 'contract'),
  t('materials', '办结证明材料', 'upload'),
  t('result', '办结结果／解除原因', 'textarea', true),
  t('settlement', '款项结算安排', 'textarea', true),
])
const sealSubjects = [
  t('adviserId','关联顾问单位','adviser'),
  t('representedName','委托方名称（利冲核查）'),
  t('opposingName','相对方名称（利冲核查）'),
]
define('letters', '开函申请', 'caseId type recipient copies', [
  name('函件事由'),
  sel('path', '开函路径', '已登记案件/历史案件/刑事临时事项'),
  matter,
  t('oldNo', '旧案号／临时事项号'),
  t('proof', '补录或特批依据'),
  date('due', '办理／补登期限'),
  sel('type', '函类', '案件公函/律师函/会见函/所函'),
  sel('documentMode', '文书来源', '模板生成/上传原件', false),
  t('letterFormat', '公函格式', 'select', false, letterFormats),
  t('materials', '函件原件', 'upload'),
  t('sealMode', '用印方式', 'select', false, ['线下用印','图片盖章']),
  t('seal', '申请印章类别', 'select', false, ['律所公章','业务专用章','其他印章','签发时选择']),
  sel('representedParty', '代理哪一方', '原告/被告', false), t('plaintiff', '原告'), t('defendingParty', '被告'),
  t('letterLawyer', '承办律师姓名'), t('lawyerPhone', '律师电话'),
  t('secondLawyer', '第二位律师姓名'), t('secondPhone', '第二位律师电话'),
  t('suspect', '犯罪嫌疑人／被告人'), t('principal', '委托人'),
  t('cause', '案由'),
  t('party', '函件当事人', 'text', true),
  t('recipient', '收件单位', 'text', true),
  t('copies', '份数', 'number', true),
  t('client', '关联客户', 'client'),
  ...sealSubjects,
  memo,
])
define('opinions', '合同审查意见书', 'recipient caseId issuedDay', [
  name('意见书名称'), t('recipient', '收件单位或个人', 'text', true), matter,
  ...sealSubjects,
  t('materials', '意见书原件', 'upload', true),
  t('placement', '盖章位置', 'opinionPosition'), memo,
])
export const sealCategories = ['律所公章','业务专用章','合同专用章','财务专用章','其他印章']
define('seals', '用章申请', 'caseId type recipient copies', [
  name('用章事由'),
  sel('type', '文书用途', '介绍信/调查专用证明/人口信息查询/律师函/法律意见书/投标报价/其他/合同'),
  matter,
  t('client', '关联客户', 'client'),
  ...sealSubjects,
  t('sealMode', '用印方式', 'select', false, ['线下用印','图片盖章']),
  t('seal', '申请印章类别', 'select', true, [...sealCategories, '签发时选择']),
  t('recipient', '去向', 'text', true),
  t('copies', '份数', 'number', true),
  t('materials', '文书样稿', 'upload', true),
  memo,
])
define('contracts', '合同', 'caseId amount due installment', [
  name('合同名称'),
  matter,
  t('client', '委托方', 'party', true),
  sel('feeType', '收费方式', '固定收费/风险代理'),
  amount,
  t('installment', '期次', 'text', true),
  date('due', '到期日'),
  t('trigger', '风险收费确认依据'),
  memo,
])
define('receipts', '到账', 'payer amount day voucher', [
  name('款项摘要'),
  t('payer', '付款方', 'text', true),
  amount,
  date('day', '到账日'),
  t('voucher', '到账凭证号', 'text', true),
  t('contract', '关联合同期次', 'contract'),
  t('otherMatter', '关联项目／顾问合同', 'otherMatter'),
  matter,
  memo,
])
define('invoices', '开票申请', 'caseId buyer amount ticket', [
  name('开票事项'),
  matter,
  t('contract','关联合同期次','contract'),
  t('otherMatter', '关联项目／顾问合同', 'otherMatter'),
  t('buyer', '发票抬头', 'text', true),
  t('taxId', '税号／身份标识', 'text', true),
  amount,
  t('installment', '开票期次', 'text', true),
  t('reason', '提前／金额或抬头差异说明', 'textarea'),
])
define('deposits', '退押申请', 'caseId amount account voucher', [
  matter,
  sel('depositType','押金类别','公函押金/归档保证金',false),
  amount,
  t('account', '收款账户（脱敏）', 'text', true),
  memo,
])
define('expenses', '报销单', 'team type amount voucher', [
  name('报销事项'),
  team,
  matter,
  sel('type', '费用类别', '差旅/诉讼垫付/办公/其他'),
  amount,
  t('materials', '费用票据', 'upload', true),
  memo,
])
define('shares', '分配单', 'caseId beneficiary amount net', [
  name('分配事由'),
  matter,
  t('beneficiary', '收款人', 'people', true),
  amount,
  t('tax', '税点或历史扣项比例（%）', 'number', true),
  t('rate', '分配比例（%）', 'number', true),
  memo,
])
define('files', '卷宗材料', 'caseId category carrier version', [
  name('材料名称'),
  matter,
  t('category', '材料分类', 'text', true),
  sel('carrier', '载体', '电子/纸质/纸电混合'),
  t('materials', '文件', 'upload'),
  t('location', '柜／盒／卷号'),
  t('handover', '移交人', 'people'),
  t('order', '目录顺序', 'number'),
])
define('archives', '归档申请', 'caseId location checklist archiveNo', [
  name('归档名称'),
  matter,
  t('location', '纸卷柜／盒／卷号', 'text', true),
  t('handover', '移交人', 'people', true),
  t('checklist', '移交材料清单', 'tags', true),
  memo,
])
define('loans', '借阅单', 'caseId due type purpose', [
  name('借阅事项'),
  matter,
  sel('type', '借阅方式', '纸卷借出/电子阅卷'),
  t('loanFiles','借阅材料','archiveMulti'),
  date('due', '归还／到期日'),
  t('purpose', '用途', 'textarea', true),
])
define('notices', '公告', 'audience published readers', [
  name('公告标题'),
  t('audience', '接收团队（留空为全所）', 'teamsMulti'),
  t('content', '公告正文', 'textarea', true),
])
define('library', '资料', 'type year purpose materials', [
  name('资料名称'),
  sel('type', '资料类别', '执业证照/简介与标识/花名册/活动/获奖'),
  t('year', '年度', 'number', true),
  sel('purpose', '用途', '年审/投标/通用'),
  t('materials', '资料文件', 'upload', true),
  memo,
])
define('office', '办公事项', 'type team day content', [
  name('事项名称'),
  sel('type', '事项类型', '请假/外勤/加班/工作日志'),
  team,
  date('day', '日期'),
  sel('leaveMode','请假单位','整天/半天/按小时',false),
  t('leaveEnd','结束日期','date'),
  sel('startSession','开始时段','上午/下午',false),
  sel('endSession','结束时段','上午/下午',false),
  t('leaveStartTime','开始时间','time'),
  t('leaveEndTime','结束时间','time'),
  matter,
  t('content', '事由／工作内容', 'textarea', true),
])
export { specs }
export const aliases: Record<string, string> = {
  cases: 'intake',
  conflicts: 'intake',
  archived: 'archives',
  directory: 'people',
}
export const processNames: Record<string, string> = {
  intake: '受案',
  closing: '解除合同',
  letters: '开函',
  seals: '用章',
  opinions: '合同审查意见书',
  invoices: '开票',
  deposits: '退押',
  archives: '归档',
  expenses: '报销',
  loans: '借阅',
  office: '日常申请',
}
export const actions = ['编辑', '审批', '导出', '配置']
export const metaLabels: Record<string, string> = {
  actual: '票面金额（元）', financeReceived:'实收律师费（元）', refundDue:'应退律师费（元）', refundPaid:'已退律师费（元）',
  refundVoucher:'退款凭证号',financeNote:'财务核对说明',financeCheckedBy:'核对人',financeCheckedAt:'财务核对时间',
  conflictFlag:'利冲结果',conflictCheckedAt:'利冲核查时间',conflictDecision:'利冲处置',adviserId:'关联顾问单位',
  postedFee:'已核销律师费（元）',depositCheckedBy:'押金核验人',closingChecklist:'归档必交材料',
  letterStage:'开函顺序',letterDeposit:'押金核验',depositDue:'首函应交（元）',verifiedDeposit:'已核押金（元）',
  id: '单据号',
  owner: '发起人',
  team: '团队',
  date: '登记日期',
  caseId: '案件',
  version: '版本',
  readers: '已确认人员',
  published: '发布日期',
  net: '应付金额',
  archiveNo: '档号',
  voucher: '凭证',
  ticket: '票号',
  intakeNo: '受案编号',
  caseNo: '所内案号',
  handler: '经办人',
  status: '状态',
  kind: '来源',
  action: '操作',
  by: '操作者',
  at: '发生时间',
  node: '当前节点',
  note: '说明',
  recipient: '接收人',
  issuedNo: '函号',
  letterNo: '公函编号', letterDate: '成文日期', letterBody: '公函正文',
  letterFirmName: '律所全称', letterAddress: '送达地址', template: '文书正文',
  currentRole: '当前经办角色',
  source: '业务单号',
  due: '到期日期',
  used: '律师费核销',
  held: '押金扣收',
  balance: '未认领',
  reserved: '在途退款',
  returned: '累计退还',
  received: '已收押金',
  available: '可申请退款',
  outstanding: '未收金额',
  billed: '已开票',
  income: '已核销',
  required: '应缴',
  stage: '案件阶段',
  amount: '金额（元）',
  type: '类型',
  check: '验收项目',
  paidDay: '支付日期',
  archivedDay: '归档日期',
  handledDay: '办理日期',
  paymentFailure: '付款失败原因',
}
