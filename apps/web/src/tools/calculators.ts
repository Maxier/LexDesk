export type Values = Record<string, number | undefined>
type Option = [number, string]
interface Field {
  key: string
  label: string
  options?: Option[]
  initial?: number
  min?: number
  max?: number
  precision?: number
  show?: (v: Values) => boolean
}
export interface Line {
  name: string
  amount: number
  detail?: string
}
export interface Calculator {
  name: string
  scope: string
  fields: Field[]
  sources?: [string, string][]
  resultLabel: string
  run: (v: Values) => Line[]
}
function number(key: string, label: string, attrs: Partial<Field> = {}): Field {
  return { key, label, min: 0, max: 10_000_000_000, precision: 2, ...attrs }
}
function choice(key: string, label: string, options: Option[], initial?: number): Field {
  return { key, label, options, initial }
}
const amount = number('amount', '计费金额（元）', { min: 0.01 })
const round = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100
const line = (name: string, amount: number, detail?: string): Line => ({
  name,
  amount: round(amount),
  detail,
})
type Band = [number, number]
function progressive(amount: number, floor: number, base: number, bands: Band[]) {
  let fee = base
  let lower = floor
  for (const [upper, rate] of bands) {
    if (amount <= lower) break
    fee += ((Math.min(amount, upper) - lower) * rate) / 100
    lower = upper
  }
  return round(fee)
}
const courtBands: Band[] = [
  [100000, 2.5],
  [200000, 2],
  [500000, 1.5],
  [1000000, 1],
  [2000000, 0.9],
  [5000000, 0.8],
  [10000000, 0.7],
  [20000000, 0.6],
  [Infinity, 0.5],
]
const arbitrationBands: Band[] = [
  [50000, 4.5],
  [100000, 3.5],
  [200000, 2.5],
  [500000, 1.5],
  [1000000, 1],
  [Infinity, 0.5],
]
const disabilityMonths = [27, 25, 23, 21, 18, 16, 13, 11, 9, 7]
const medicalMonths = [22, 18, 12, 10, 8, 6]
const employmentMonths = [34, 28, 20, 16, 12, 8]
const separation = (v: Values) => (v.grade ?? 0) >= 5 && v.separation === 1

export const regionLabels = { general: '通用', hubei: '湖北', yichang: '湖北 · 宜昌' }
type Region = keyof typeof regionLabels
const regionalSources = (enabled: boolean, ...links: [string, string][]) => enabled ? links : []

export function calculatorRegion(profile?: { calculatorRegion?: string; province?: string; city?: string }): Region {
  const selected = profile?.calculatorRegion || 'auto'
  if (selected === 'hubei' || selected === 'yichang') return selected
  if (selected !== 'auto' || !/^湖北省?$/.test(profile?.province?.trim() || '')) return 'general'
  return /^宜昌市?$/.test(profile?.city?.trim() || '') ? 'yichang' : 'hubei'
}

export function firmCalculators(region: Region, rules: Record<string, number[][]> = {}): Record<string, Calculator> {
  const hubei = region === 'hubei' || region === 'yichang'
  const yichang = region === 'yichang'
  const bands = (name: string, fallback: Band[]) => rules[name]?.length ? rules[name] as Band[] : fallback
  const injury = rules['工伤赔偿']?.length ? rules['工伤赔偿'] : [disabilityMonths,medicalMonths,employmentMonths]
  const yearly = new Map<number,number>(hubei ? [[2025,46987],[2026,49164]] : [])
  for (const [year,base] of rules['交通赔偿'] || []) yearly.set(year,base)
  const result: Record<string, Calculator> = {
  lawyer: {
    name: '律师费',
    scope: '按本所适用的收费标准和委托约定测算常规服务报价。',
    resultLabel: '预计服务费',
    sources: [
      [
        '律师服务收费意见',
        'https://www.moj.gov.cn/pub/sfbgwapp/zwgk/tzggApp/202203/t20220324_451433.html',
      ],
    ],
    fields: [
      choice(
        'mode',
        '计费方式',
        [
          [0, '固定收费'],
          [1, '计时收费'],
          [2, '按标的额固定比例'],
        ],
        0,
      ),
      number('fixed', '约定费用（元）', { show: (v) => v.mode === 0 }),
      number('hours', '计费工时（小时）', { show: (v) => v.mode === 1, min: 0.01 }),
      number('hourly', '每小时费用（元）', { show: (v) => v.mode === 1 }),
      { ...amount, show: (v) => v.mode === 2 },
      number('rate', '约定费率（%）', { show: (v) => v.mode === 2, max: 100, precision: 4 }),
    ],
    run: (v) =>
      v.mode === 0
        ? [line('固定服务费', v.fixed!)]
        : v.mode === 1
          ? [line('计时服务费', v.hours! * v.hourly!, v.hours + ' 小时 × ' + v.hourly + ' 元')]
          : [line('按比例服务费', (v.amount! * v.rate!) / 100, v.amount + ' 元 × ' + v.rate + '%')],
  },
  court: {
    name: '诉讼费',
    scope: '财产案件受理费按争议金额分段累计。财产保全申请费单独计算。',
    resultLabel: '预计交纳',
    sources: [
      [
        '诉讼费用交纳办法（第十三至十六条）',
        'https://hnlsxfy.hncourt.gov.cn/upload/file/20251209/20251209172523_53506.pdf',
      ],
    ],
    fields: [
      choice(
        'mode',
        '费用项目',
        [
          [0, '财产案件受理费'],
          [1, '财产保全申请费'],
          [2, '劳动争议案件受理费'],
        ],
        0,
      ),
      { ...amount, show: (v) => v.mode !== 2 },
      {
        ...choice(
          'half',
          '受理费计收方式',
          [
            [0, '全额'],
            [1, '依法减半'],
          ],
          0,
        ),
        show: (v) => v.mode !== 1,
      },
    ],
    run: (v) => {
      if (v.mode === 1)
        return [
          line(
            '保全申请费',
            Math.min(
              5000,
              progressive(v.amount!, 1000, 30, [
                [100000, 1],
                [Infinity, 0.5],
              ]),
            ),
            '分段累计，最高 5,000 元',
          ),
        ]
      const full = v.mode === 2 ? 10 : progressive(v.amount!, 10000, 50, bands('诉讼费',courtBands))
      return [
        line('案件受理费', full / (v.half ? 2 : 1), v.half ? '全额 ' + full + ' 元 × 50%' : '全额计收'),
      ]
    },
  },
  arbitration: {
    name: '仲裁费',
    scope: !yichang
      ? '按本所设置的商事仲裁费率分段累计。请填写适用的首 1,000 元受理费及案件处理费。'
      : rules['仲裁费']?.length
        ? '按本所设置的费率计算受理费，起算费用、程序和处理费沿用宜昌仲裁标准。'
        : '宜昌仲裁委员会 2026 年 10 月 1 日起执行的标准，适用于一般单宗金钱请求。金融借款或担保、立案前和解、批量案件另有收费规定。',
    resultLabel: '预计预交',
    sources: [
      ...regionalSources(yichang, ['宜昌仲裁委员会收费办法', 'https://yczc.yichang.gov.cn/content-55598-969520-1.html']),
      [
        '劳动争议调解仲裁法（第五十三条）',
        'https://rsj.sh.gov.cn/tgjfl_17254/20200617/t0035_1388236.html',
      ],
    ],
    fields: [
      choice(
        'mode',
        '案件类别',
        [
          [0, '一般商事仲裁'],
          [1, '劳动争议仲裁'],
        ],
        0,
      ),
      { ...amount, label: '争议金额（元）', show: (v) => v.mode === 0 },
      ...(yichang ? [{
        ...choice(
          'procedure',
          '适用程序',
          [
            [0, '按规则适用程序'],
            [1, '简易程序改选普通程序'],
          ],
          0,
        ),
        show: (v: Values) => v.mode === 0 && (v.amount ?? 0) < 1000000,
      }] : [
        number('baseFee', '首 1,000 元受理费（元）', { show: (v) => v.mode === 0 }),
        number('handling', '案件处理费（元）', { show: (v) => v.mode === 0 }),
      ]),
    ],
    run: (v) => {
      if (v.mode === 1) return [line('劳动争议仲裁费', 0, '依法免费')]
      const base = yichang && v.procedure === 1 ? Math.max(1000000, v.amount!) : v.amount!
      const fee = progressive(base, 1000, yichang ? 70 : v.baseFee!, bands('仲裁费',arbitrationBands))
      if (!yichang) return [line('案件受理费', fee, '按本所分段费率'), line('案件处理费', v.handling!)]
      const handling = base < 200000 ? 500 : base < 500000 ? 1000 : Math.min(50000, round(fee * 0.1))
      return [
        line('案件受理费', fee, '计费标的 ' + base.toLocaleString('zh-CN') + ' 元'),
        line(
          '案件处理费',
          handling,
          base < 500000 ? '按争议金额对应档次收取' : '受理费 × 10%，最高 5 万元',
        ),
      ]
    },
  },
  injury: {
    name: '工伤赔偿',
    scope: rules['工伤赔偿']?.length
      ? '按本所设置的补助月数测算。月工资基数和离职补助折算比例请按适用标准核定。'
      : '按湖北 2026 年 6 月 1 日起施行的办法测算一次性伤残待遇。月工资基数请按经办机构核定口径填写。医疗支出、停工留薪和按月待遇另计。',
    resultLabel: '一次性补助合计',
    sources: [
      ...regionalSources(hubei, [
        '湖北省工伤保险实施办法（第三十九条）',
        'https://rst.hubei.gov.cn/bmdt/rsyw/202603/t20260320_5896169.shtml',
      ]),
      [
        '工伤保险条例（第三十五至三十七条、第六十四条）',
        'https://rsj.sh.gov.cn/tgwyxzfgwj_17255/20200617/t0035_1388264.html',
      ],
    ],
    fields: [
      choice(
        'grade',
        '鉴定伤残等级',
        disabilityMonths.map((_, i) => [i + 1, i + 1 + ' 级']),
      ),
      number('wage', '受伤前 12 个月平均月缴费工资（元）', { min: 0.01 }),
      number('base', '核定本人工资上下限的统筹地区月平均工资（元）', { min: 0.01 }),
      {
        ...choice(
          'separation',
          '解除或终止劳动关系待遇',
          [
            [0, '仅算一次性伤残补助金'],
            [1, hubei ? '符合第三十九条并计入两项离职补助' : '符合条件并计入两项离职补助'],
          ],
          0,
        ),
        show: (v) => (v.grade ?? 0) >= 5,
      },
      number('exitBase', '离职补助适用的上年度职工月平均工资（元）', { min: 0.01, show: separation }),
      hubei ? {
        ...choice('factor', '距法定退休年龄', [
          [100, '5 年及以上'],
          [80, '4 年至不足 5 年'],
          [60, '3 年至不足 4 年'],
          [40, '2 年至不足 3 年'],
          [20, '1 年至不足 2 年'],
          [10, '不足 1 年'],
        ]),
        show: separation,
      } : number('factor', '就业补助折算比例（%）', { max: 100, show: separation }),
    ],
    run: (v) => {
      const grade = v.grade!,
        base = v.base!,
        wage = Math.min(3 * base, Math.max(v.wage!, 0.6 * base))
      const months = injury[0][grade - 1]
      const rows = [
        line('一次性伤残补助金', wage * months, wage.toFixed(2) + ' 元 × ' + months + ' 个月'),
      ]
      if (separation(v)) {
        const exitBase = v.exitBase!
        rows.push(
          line(
            '一次性工伤医疗补助金',
            exitBase * injury[1][grade - 5],
            exitBase + ' 元 × ' + injury[1][grade - 5] + ' 个月',
          ),
          line(
            '一次性伤残就业补助金',
            (exitBase * injury[2][grade - 5] * v.factor!) / 100,
            exitBase + ' 元 × ' + injury[2][grade - 5] + ' 个月 × ' + v.factor + '%',
          ),
        )
      }
      return rows
    },
  },
  traffic: {
    name: '交通赔偿',
    scope: !hubei
      ? '按本所设置的年度收入基数试算人身损害项目。责任分担、保险赔付及垫付款另计。'
      : '湖北人身损害项目试算。结果为责任分担前列入本次计算的损失，交强险、商业险及已垫付款需另行结算。',
    resultLabel: '所选项目损失合计',
    sources: [
      ...regionalSources(hubei,
        ['湖北 2026 年度基础数据', 'https://tjj.hubei.gov.cn/hdjl/lxgs/202605/t20260519_5938887.shtml'],
        ['湖北 2025 年度基础数据', 'https://sfj.xianning.gov.cn/zwdt/tzgg/202505/t20250529_3994663.shtml'],
      ),
      ['最高法关于人身损害赔偿的解释', 'https://www.court.gov.cn/zixun/xiangqing/357071.html'],
    ],
    fields: [
      choice(
        'mode',
        '赔偿项目',
        [
          [0, '受伤（无伤残赔偿金）'],
          [1, '伤残'],
          [2, '死亡'],
        ],
        0,
      ),
      {
        ...choice(
          'year',
          '适用标准年度',
          [...yearly.keys()].sort((a,b)=>b-a).map(year=>[year,year+' 年（'+(year-1)+' 年统计数据）']),
          Math.max(...yearly.keys()),
        ),
        show: (v) => v.mode !== 0,
      },
      number('age', '定残或死亡时周岁', { min: 0, max: 125, precision: 0, show: (v) => v.mode !== 0 }),
      number('factor', '经确认的伤残赔偿系数（%）', { min: 0.01, max: 100, show: (v) => v.mode === 1 }),
      number('medical', '医疗费（元）', { initial: 0 }),
      number('lost', '误工费（元）', { initial: 0 }),
      number('care', '护理费（元）', { initial: 0 }),
      number('other', '其他已核定损失（元）', { initial: 0 }),
    ],
    run: (v) => {
      const rows: Line[] = []
      if (v.mode !== 0) {
        const base = yearly.get(v.year!)!
        const years = Math.min(20, Math.max(5, 80 - v.age!))
        const pct = v.mode === 1 ? v.factor! : 100
        rows.push(
          line(
            v.mode === 1 ? '残疾赔偿金' : '死亡赔偿金',
            (base * years * pct) / 100,
            base + ' 元 × ' + years + ' 年 × ' + pct + '%',
          ),
        )
      }
      for (const [name, value] of [
        ['医疗费', v.medical],
        ['误工费', v.lost],
        ['护理费', v.care],
        ['其他已核定损失', v.other],
      ] as const)
        if (value) rows.push(line(name, value))
      return rows
    },
  },
  loan: {
    name: '贷款利息',
    scope: '按约定年利率计算一段本金固定期间的单利。分段还款、复利和逾期罚息另计。',
    resultLabel: '期间利息',
    fields: [
      number('principal', '未还本金（元）', { min: 0.01 }),
      number('rate', '约定年利率（%）', { precision: 4 }),
      number('days', '实际计息天数', { max: 36500, precision: 0, min: 1 }),
      choice(
        'basis',
        '合同年计息基数',
        [
          [365, '365 天'],
          [360, '360 天'],
          [366, '366 天'],
        ],
        365,
      ),
    ],
    run: (v) => [
      line(
        '单利',
        (((v.principal! * v.rate!) / 100) * v.days!) / v.basis!,
        v.principal + ' 元 × ' + v.rate + '% × ' + v.days + ' ÷ ' + v.basis,
      ),
    ],
  },
  }
  if (!yichang && !rules['仲裁费']?.length) delete result.arbitration
  if (!hubei && !rules['工伤赔偿']?.length) delete result.injury
  if (!yearly.size) delete result.traffic
  return result
}

export function configuredCalculators(kind = '', parameters: number[][] = []) {
  return firmCalculators('general', { [kind]: parameters })
}
export const calculators = firmCalculators('general')
