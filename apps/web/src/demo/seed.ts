import { join, type Data, type Row, type Store } from './catalog'
import { day } from '../domain/format'
export * from '../domain/format'
import { installDefaults } from '../domain/defaults'
import { assignDemoIntakeNumber } from '../domain/model'
export { homePages } from '../domain/defaults'
export function seed(): Store {
  const rows: Row[] = []
  const store: Store = { version: 5, serial: 100, rows, flowRoutes:[{business:'受案',team:''}] }
  function add(
    kind: string,
    id: string,
    title: string,
    status: string,
    data: Data = {},
    owner = 'p1',
    team = 't1',
    caseId = '',
    offset = 0,
  ): Row {
    const row = {
      kind,
      id,
      title,
      status,
      owner,
      team,
      caseId,
      date: day(offset),
      data,
      history: [
        { at: day(offset) + ' 09:00:00', by: '系统初始化', action: '登记', note: '演示期初记录' },
      ],
    }
    rows.push(row)
    return row
  }
  for (const [id, n] of [
    ['d1', '业务部'],
    ['d2', '综合管理部'],
    ['d3', '财务部'],
    ['t1', '争议解决团队'],
    ['t2', '公司业务团队'],
  ])
    add('departments', id, n, '启用', {
      type: id[0] === 't' ? '办案团队' : '部门',
      leader: id === 't2' ? 'p4' : 'p1',
    })
  installDefaults(add,true)
  const people = [
    ['p1', '林知远', 'director、reviewer、lead', 'd1', 't1'],
    ['p2', '陈思宁', 'lawyer、reviewer', 'd1', 't1'],
    ['p3', '周明川', 'lawyer', 'd1', 't1'],
    ['p4', '沈嘉禾', 'lead、reviewer', 'd1', 't2'],
    ['p5', '叶澜', 'finance', 'd3', 't1、t2'],
    ['p6', '许安', 'admin', 'd2', 't1、t2'],
    ['p7', '宋以文', 'archivist', 'd2', 't1、t2'],
    ['p8', '顾言', 'system', 'd2', 't1'],
    ['p9', '方桐', 'assistant', 'd1', 't1'],
    ['p10', '唐晗', 'auditrole', 'd2', 't2'],
  ]
  for (const [i, [id, n, rs, d, ts]] of people.entries())
    add(
      'people',
      id,
      n,
      '启用',
      {
        account: 'demo.' + id,
        roles: rs,
        department: d,
        teams: ts,
        phone: '010-5550-' + String(1001 + i),
      },
      id,
      ts.split('、')[0],
    )
  const clients = [
    '青禾科技有限公司',
    '远舟物流有限公司',
    '澜岳实业有限公司',
    '云帆文化有限公司',
    '江屿新材有限公司',
    '启辰设备有限公司',
    '星桥贸易有限公司',
    '顾子衡',
  ]
  clients.forEach((n, i) =>
    add(
      'clients',
      'cl' + i,
      n,
      '有效',
      {
        type: i === 7 ? '自然人' : '单位',
        identity: 'DEMO****' + (1050 + i),
        contact: ['赵清', '江海', '钱舒'][i % 3],
        phone: '010-5550-' + (2500 + i),
        alias: i === 0 ? '青禾科技' : '',
      },
      i % 2 ? 'p4' : 'p2',
      i % 2 ? 't2' : 't1',
    ),
  )
  add(
    'advisers',
    'adv1',
    '远舟物流常年法律顾问合同',
    '服务中',
    {
      client: 'cl1',
      business: '有限责任公司',
      subs: '远舟供应链有限公司',
      lawyer: 'p4',
      amount: '60000',
      signed: day(-70),
      start: day(-65),
      end: day(300),
      exempt: '是',
    },
    'p4',
    't2',
  )
  add(
    'clients',
    'cl8',
    '顾子衡',
    '有效',
    { type: '自然人', identity: 'DEMO****9902', phone: '010-5550-6602' },
    'p4',
    't2',
  )
  add(
    'services',
    'svc1',
    '顾问合同风险清单交付',
    '已记录',
    {
      client: 'cl1',
      type: '交付',
      lawyer: 'p4',
      day: day(-2),
      nextDate: day(6),
      note: '与法务负责人核对季度交付清单。',
    },
    'p4',
    't2',
  )
  const titles = [
    '青禾科技技术服务合同纠纷',
    '江屿新材供应链专项顾问',
    '澜岳实业劳动争议',
    '云帆文化商标许可项目',
    '启辰设备买卖合同纠纷',
    '远舟物流仓储合同审查',
    '星桥贸易执行异议',
    '顾子衡刑事辩护',
    '青禾科技股权投资尽调',
    '远舟物流运输合同纠纷',
    '澜岳实业行政复议',
    '云帆文化著作权争议',
  ]
  titles.forEach((n, i) => {
    const owner = ['p2', 'p4', 'p3', 'p1'][i % 4],
      team = owner === 'p4' ? 't2' : 't1'
    const client = clients[[0, 4, 2, 3, 5, 1, 6, 7, 0, 1, 2, 3][i]]
    const type = [
      '民事',
      '顾问',
      '民事',
      '非诉',
      '民事',
      '非诉',
      '民事',
      '刑事',
      '非诉',
      '民事',
      '行政',
      '民事',
    ][i]
    const status =
      i === 2
        ? '待归档'
        : i === 5
          ? '已归档'
          : i === 8 || i === 9
            ? '审批中'
            : i === 10
              ? '待补正'
              : i === 11
                ? '草稿'
                : '办理中'
    const data: Data = {
      type,
      client,
      opponent: type === '刑事' ? '' : '衡川商贸有限公司',
      subject: n,
      lawyer: owner,
      assistants: i === 0 ? 'p9、p1' : '',
      secret: i === 9 ? '密案' : '普通',
      feeType: '固定收费',
      amount: i === 0 ? '30000' : String((i + 2) * 6500),
      target: '160000',
      applied: day(-18 + i),
      signed: day(-19 + i),
      interview: day(-18 + i),
      contractFiles: '示例委托合同.pdf',
      otherFiles: '示例笔录.pdf、示例风险告知书.pdf',
      materials: '示例委托合同.pdf、示例笔录.pdf、示例风险告知书.pdf',
      feeBasis: '试点收费指引 V1',
      approved: day(-7 + i),
    }
    const application = add('intake', 'case' + i, n, status, data, owner, team, '', -16 + i)
    assignDemoIntakeNumber(store, application)
    if (!['审批中', '待补正', '草稿'].includes(status))
      data.caseNo = data.intakeNo || '（' + day().slice(0, 4) + '）明律字第' + String(31 + i).padStart(3, '0') + '号'
  })
  function task(
    id: string,
    kind: string,
    source: string,
    role: string,
    owner: string,
    team: string,
    status = '审批中',
  ) {
    const r = rows.find((x) => x.id === source)!
    const f = rows.find(
      (x) => x.kind === 'flows' && x.data.reviewer === role && x.data.process === kind,
    )!
    const data: Data = {
      source,
      process: kind,
      currentRole: role,
      flowId: f?.id || '',
      version: '1',
      node: kind === '受案' ? '利益冲突复核' : kind + '审核',
      step: '0',
      plan: JSON.stringify(f?.data ?? {}),
      snapshot: JSON.stringify({ ...r.data, title: r.title }),
      due: day(2),
    }
    return add(
      'tasks',
      id,
      r.title,
      status,
      data,
      owner,
      team,
      r.kind === 'intake' ? source : r.caseId,
      -1,
    )
  }
  add(
    'checks',
    'check1',
    '青禾科技 · 主体预检',
    '未命中',
    { client: clients[0], opponent: '安弘有限公司', evidence: '' },
    'p2',
    't1',
  )
  add(
    'checks',
    'check2',
    '顾问关联企业预检',
    '需复核',
    {
      client: '演示商贸有限公司',
      opponent: '远舟供应链有限公司',
      evidence: '命中有效顾问单位或子公司 · adv1',
    },
    'p3',
    't1',
  )
  task('task1', '受案', 'case8', 'reviewer', 'p2', 't1')
  task('task2', '受案', 'case9', 'reviewer', 'p4', 't2').data.due = day(-1)
  task('task3', '受案', 'case10', 'reviewer', 'p3', 't1', '待补正')
  for (const i of [0, 1, 2, 3, 4, 5, 6, 7]) {
    const c = rows.find((r) => r.id === 'case' + i)!
    add(
      'contracts',
      'ct' + i,
      c.data.client + '委托合同',
      '履行中',
      {
        client: c.data.client,
        amount: c.data.amount,
        installment: '第 1 期',
        feeType: '固定收费',
        due: day(i - 3),
      },
      c.owner,
      c.team,
      c.id,
      -12 + i,
    )
  }
  add(
    'receipts',
    'rc1',
    '青禾科技首期到账',
    '已核销',
    {
      payer: clients[0],
      amount: '12000',
      used: '11500',
      held: '500',
      voucher: 'DEMO-R001',
      day: day(-3),
      allocations: JSON.stringify([{ contract: 'ct0', fee: '11500', deposit: '500', date: day(-3) }]),
    },
    'p5',
    't1',
    'case0',
    -3,
  )
  add(
    'receipts',
    'rc2',
    '云帆文化项目预付款',
    '待认领',
    { payer: clients[3], amount: '8500', used: '0', held: '0', day: day(), voucher: 'DEMO-R002' },
    'p5',
    't1',
    'case3',
  )
  add(
    'invoices',
    'iv1',
    '青禾科技首期开票',
    '已开票',
    {
      buyer: clients[0],
      taxId: 'DEMO****1208',
      amount: '15000',
      ticket: 'DEMO-F001',
      reason: '合同约定提前开票',
      installment: '第 1 期',
    },
    'p2',
    't1',
    'case0',
    -2,
  )
  add(
    'letters',
    'lt1',
    '青禾科技代理公函',
    '已签发',
    {
      type: '代理公函',
      party: clients[0],
      path: '已登记案件',
      copies: '1',
      recipient: '示例区人民法院',
      issuedNo: '明函〔演〕018号',
      due: day(),
      issuedDay: day(-2),
    },
    'p2',
    't1',
    'case0',
    -2,
  )
  add(
    'seals',
    'sl1',
    '项目法律意见书用印',
    '审批中',
    { type: '法律意见书', copies: '2', recipient: '云帆文化法务部', materials: '示例意见书.pdf' },
    'p3',
    't1',
    'case3',
  )
  task('task4', '用章', 'sl1', 'admin', 'p3', 't1')
  for (const i of [0, 2, 5])
    for (const [j, category] of ['委托合同', '办结报告'].entries())
      add(
        'files',
        'file' + i + j,
        category + '（' + clients[i] + '）',
        '已入卷',
        {
          category,
          carrier: '纸电混合',
          materials: category + '示例.pdf',
          location: 'A柜 / 03盒 / ' + (i + 1) + '卷',
          version: '1',
          order: String(j + 1),
        },
        'p7',
        't1',
        'case' + i,
        -3,
      )
  add(
    'archives',
    'ar1',
    '远舟物流历史归档卷',
    '已归档',
    {
      archiveNo: '明档-006',
      location: 'B柜 / 01盒 / 06卷',
      checklist: '委托合同、办结报告',
      handover: 'p4',
    },
    'p4',
    't2',
    'case5',
    -1,
  )
  const priorArchive = rows.find((r) => r.id === 'ar1')!
  priorArchive.data.frozen = JSON.stringify(
    rows.filter((r) => r.kind === 'files' && r.caseId === 'case5').map((r) => [r.title, r.data.version]),
  )
  rows.filter((r) => r.kind === 'files' && r.caseId === 'case5').forEach((r) => (r.status = '已冻结'))
  add(
    'closing',
    'close1',
    '澜岳实业劳动争议办结',
    '已办结',
    { type: '正常结案', result: '双方达成和解', settlement: '按合同结算', day: day(-1) },
    'p3',
    't1',
    'case2',
    -1,
  )
  add(
    'loans',
    'loan1',
    '远舟物流卷宗调阅',
    '审批中',
    { type: '电子阅卷', due: day(3), purpose: '年度服务报告复核' },
    'p4',
    't2',
    'case5',
  )
  task('task5', '借阅', 'loan1', 'archivist', 'p4', 't2')
  add(
    'expenses',
    'ex1',
    '调查取证交通费',
    '审批中',
    { type: '差旅', amount: '368', materials: '示例车票.pdf' },
    'p3',
    't1',
    'case4',
  )
  task('task6', '报销', 'ex1', 'lead', 'p3', 't1')
  add(
    'shares',
    'share1',
    '首期律师费分配',
    '待付款',
    { beneficiary: 'p2', amount: '11500', tax: '5', rate: '70', net: '7647.50' },
    'p5',
    't1',
    'case0',
  )
  for (const [i, [n, type, time, person]] of [
    ['青禾科技 · 庭前会议', '开庭', '09:30', 'p1'],
    ['提交代理意见', '提交期限', '14:00', 'p1'],
    ['顾问单位回访', '客户拜访', '16:30', 'p1'],
    ['卷宗移交核对', '提交期限', '10:30', 'p7'],
  ].entries())
    add(
      'calendar',
      'cal' + i,
      n,
      '已安排',
      {
        type,
        day: day(),
        time,
        endTime: time.slice(0, 2) + ':55',
        person,
        remind: '30',
        repeat: '不重复',
        place: i === 0 ? '一号会议室' : '律所',
      },
      person,
      't1',
      'case0',
    )
  for (const [i, n] of ['本月业务例会安排', '归档材料清单更新', '季度案件质量复核通知'].entries())
    add(
      'notices',
      'notice' + i,
      n,
      '已发布',
      {
        content: [
          '本周业务例会请各团队携带在办案件清单及待协调事项。',
          '新增纸质卷宗移交登记，请核对柜盒位置。',
          '请各承办律师在本月底前核对案件登记信息。',
        ][i],
        readers: 'p6',
        published: day(-i),
        recipients: people.map((p) => p[0]).join('、'),
      },
      'p6',
      't1',
      '',
      -i,
    )
  add(
    'library',
    'lib1',
    '律所年度执业资料汇编',
    '有效',
    { type: '执业证照', year: day().slice(0, 4), purpose: '年审', materials: '示例资料汇编.pdf' },
    'p6',
  )
  add(
    'office',
    'office1',
    '庭前证据交换工作记录',
    '已记录',
    { type: '工作日志', day: day(), content: '整理证据目录并核对送达地址。' },
    'p2',
    't1',
    'case0',
  )
  add(
    'imports',
    'import1',
    '历史押金期初核对',
    '待核实',
    {
      type: '押金期初',
      oldNo: 'LS-018',
      amount: '500',
      mapping: '旧案号 → 历史编号，金额 → 押金期初',
      note: '等待财务确认来源',
    },
    'p8',
    't1',
    'case2',
  )
  const finished = task('task7', '开票', 'iv1', 'finance', 'p2', 't1', '已通过')
  finished.history.push({
    at: day(-2) + ' 15:30:00',
    by: '叶澜',
    actor: 'p5',
    action: '通过',
    note: '已核合同提前开票约定。',
  })
  for (const r of rows.filter((r) => r.kind === 'roles'))
    r.data.members = join(
      rows
        .filter((x) => x.kind === 'people' && x.data.roles.split('、').includes(r.id))
        .map((x) => x.id),
    )
  for (const r of rows.filter((r) => r.kind === 'departments'))
    r.data.members = join(
      rows
        .filter(
          (x) =>
            x.kind === 'people' &&
            (x.data.department === r.id || x.data.teams.split('、').includes(r.id)),
        )
        .map((x) => x.id),
    )
  return store
}
