import { ArrowRightOutlined } from '@ant-design/icons'
import { Button, Drawer, Select, Steps } from 'antd'
import { useState } from 'react'
import { pages } from './catalog'
import { useDemo } from './context'
import { access, get, label } from './model'
const scenarios = [
  {
    name: '组织与授权',
    steps: [
      ['p8', 'departments', '创建办案团队，设置负责人。'],
      ['p8', 'roles', '新增专案协办角色，勾选页面、操作和数据范围。'],
      ['p8', 'people', '新增人员并分配角色。通过右上角头像切换到该人员核对菜单。'],
    ],
  },
  {
    name: '受案与退补',
    steps: [
      ['p2', 'intake', '新增民事受案，填写主体、收费、签约日期，点击“使用演示附件”提交。'],
      ['p1', 'pending', '打开待办，写明缺项并退补。'],
      ['p2', 'initiated', '从任务详情打开原申请，修改后重提。'],
      ['p1', 'pending', '依次完成利冲和收费复核，通过后查所内案号。'],
    ],
  },
  {
    name: '利冲与回避',
    steps: [
      ['p3', 'conflicts', '以新客户为委托方，输入“远舟供应链有限公司”作为对方，查看受限结论。'],
      ['p2', 'conflicts', '以审查员身份展开检索记录，核对顾问子公司命中依据。'],
      ['p2', 'pending', '核对待办范围，本人申请由其他审查员办理。'],
    ],
  },
  {
    name: '合同与四本账',
    steps: [
      ['p2', 'cases', '查看青禾科技技术服务合同纠纷的“合同与款项”。'],
      ['p5', 'receipts', '打开青禾首笔到账，核对 12,000 元中 11,500 元核销律师费、500 元转押金。'],
      ['p5', 'invoices', '查看提前开票 15,000 元的票号和依据。'],
      ['p5', 'financial', '点击统计指标下钻到款项明细。'],
    ],
  },
  {
    name: '开函与用印',
    steps: [
      [
        'p2',
        'letters',
        '选择已登记案件，给青禾案的另一位当事人再次开函。刑事首函可改选“刑事临时事项”。',
      ],
      ['p6', 'pending', '核对函件用途、去向、份数并审批。'],
      ['p6', 'issued', '打开已批准的申请，核对首函押金并登记签发，在文书预览中打印。'],
    ],
  },
  {
    name: '结案归档与退押',
    steps: [
      ['p2', 'closing', '选择青禾案，记录正常结案和结算安排。'],
      ['p2', 'archives', '为同案提交归档清单。演示库中已有该案的合同和办结报告。'],
      ['p7', 'pending', '打开归档任务逐项验收，或写明缺件退补。'],
      ['p2', 'deposits', '在已归档案件余额行申请退还 500 元，提交审批。'],
      ['p5', 'pending', '核对收款账户和在途金额，通过退押。'],
      ['p5', 'deposits', '登记付款凭证，核对押金余额与实退流水。'],
    ],
  },
  {
    name: '移动审批与消息',
    steps: [
      ['p7', 'messages', '从“远舟物流卷宗调阅”通知进入审批。'],
      ['p7', 'pending', '核对借阅用途和归还日并通过。'],
      ['p4', 'loans', '查看同一借阅单已进入借阅中，使用后登记归还。'],
    ],
  },
]
export function Walkthrough({
  close,
  launch,
}: {
  close: () => void
  launch: (user: string, page: string) => void
}) {
  const { s } = useDemo(),
    [index, setIndex] = useState(0)
  return (
    <Drawer open onClose={close} title="业务演练" size="min(500px, 100vw)">
      <div className="drawer-stack">
      <section className="drawer-section"><h3><label htmlFor="walkthrough-scenario">演练场景</label></h3>
      <Select
        id="walkthrough-scenario"
        style={{ width: '100%' }}
        value={index}
        onChange={setIndex}
        options={scenarios.map((x, i) => ({ value: i, label: i + 1 + '　' + x.name }))}
      />
      <p className="table-note">按步骤切换经办岗位，所有岗位共用当前浏览器的业务记录。</p>
      </section>
      <section className="drawer-section"><h3>办理步骤</h3>
      <Steps
        direction="vertical"
        current={-1}
        items={scenarios[index].steps.map(([user, key, text]) => {
          const u = get(s, user)
          return {
            title: label(s, user) + ' · ' + pages[key],
            description: (
              <>
                <p>{text}</p>
                <Button
                  size="small"
                  disabled={u?.status !== '启用' || !access(s, u).menus.has(key)}
                  onClick={() => launch(user, key)}
                >
                  进入办理 <ArrowRightOutlined />
                </Button>
              </>
            ),
          }
        })}
      />
      </section></div>
    </Drawer>
  )
}
