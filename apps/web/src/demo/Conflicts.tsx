import { SafetyCertificateOutlined, SearchOutlined } from '@ant-design/icons'
import { Alert, Button, Card, Form, Input, Select, Space, Table, Tag, Typography } from 'antd'
import { useRef, useState } from 'react'
import { readReview, reviewRules, type ReviewStep } from '../domain/conflictReview'
import { recordConflictCheck, visibleCheck } from '../domain/workspace'
import { join, list, type Row } from './catalog'
import { useDemo } from './context'
import { allowed, canSee, get, label, mayRemove, of } from './model'
import { RecordDrawer, RecordSections } from './RecordLayout'
import { RecordHeader } from './RecordHeader'
import './conflicts.css'

const ruleKeys = Object.keys(reviewRules) as ReviewStep['rule'][]

function CheckSteps({ record, reviewer }: { record?: Row; reviewer: boolean }) {
  const trace = readReview(record?.data.reviewTrace)
  const steps = trace?.steps ?? ruleKeys.map(rule=>({rule,status:'待检索',count:undefined,findings:[]} as const))
  return <div className="conflict-review">
    {record && <div className="conflict-subjects">
      <span>委托方 <strong>{record.data.client}</strong></span>
      {record.data.defendant && <span>刑事被告人 <strong>{record.data.defendant}</strong></span>}
      <span>对方当事人 <strong>{[...list(record.data.opponent),...list(record.data.counterparty)].join('、') || '未填写'}</strong></span>
    </div>}
    {record && !trace ? <Alert showIcon type="info" title="这条历史记录只保存了检索结论"
      description={<>{reviewer && record.data.evidence && <p>{record.data.evidence}</p>}可用相同主体重新检索，查看按现有档案生成的逐项结果。</>}/> : <>
    <Typography.Text type="secondary">名称按登记名称、别名或曾用名匹配，忽略首尾空格和大小写。</Typography.Text>
    <ol className="conflict-steps" aria-label="逐项审查结果">{steps.map((step,i)=>{
      const rule = reviewRules[step.rule]
      const count = step.count
      return <li key={step.rule}>
        <span className="conflict-step-number" aria-hidden="true">{i + 1}</span>
        <div><header><strong>{rule.title}</strong>
          <Tag color={step.status==='需复核'?'orange':step.status==='未命中'?'green':undefined}>{step.status}</Tag></header>
          <p>{rule.scope}</p>
          {step.status==='未执行' && <div className="conflict-note">本次未提供{step.rule==='affiliation' && !record?.data.client && !record?.data.defendant ? '委托方或被告人' : '对方当事人'}，跳过此项。</div>}
          {count!==undefined && <div className="conflict-note">本次比对 {count} 条{step.rule==='caseRoles'?'案件':step.rule==='adviser'?'顾问合同':step.rule==='duplicate'?'客户档案':'关联记录'}</div>}
          {step.findings.length>0 && <ul className="conflict-findings">{step.findings.map((f,j)=>
            <li key={j}>{f.note}<div>{f.records.join('、')}</div></li>)}</ul>}
          {step.status==='需复核' && !reviewer && <div className="conflict-note">具体命中依据由有审批权限的人员复核。</div>}
        </div>
      </li>
    })}</ol></>}
  </div>
}

type SearchInput = {client:string[]; opponent?:string[]; defendant?:string[]; source?:string}
function parties(c?:Row) {
  return {client:list(c?.data.client),opponent:[...list(c?.data.opponent),...list(c?.data.counterparty)],defendant:list(c?.data.defendant)}
}

export function Conflicts() {
  const {s,p,commit,live,query,act} = useDemo()
  const [form] = Form.useForm<SearchInput>()
  const [searchKey,setSearchKey] = useState('')
  const pendingSearch = useRef('')
  const [busy,setBusy] = useState(false)
  const [search,setSearch] = useState('')
  const [detailId,setDetailId] = useState('')
  const reviewer = allowed(s,p,'conflicts','审批')
  const prior = of(s,'checks').filter(r=>canSee(s,p,r))
  const cases = of(s,'intake').filter(r=>canSee(s,p,r))
  const initialCase = cases.find(c=>c.id===query.get('source'))
  const options = of(s,'clients').filter(c=>canSee(s,p,c)).map(c=>({value:c.title,label:c.title}))
  const forDisplay = (r?:Row) => r && (live ? r : visibleCheck(s,p,r))
  const current = forDisplay(searchKey ? prior.find(r=>r.owner===p.id && r.data.searchKey===searchKey) : undefined)
  const historical = forDisplay(prior.find(r=>r.id===detailId))
  async function run(v:SearchInput) {
    if (busy) return
    const key = pendingSearch.current || crypto.randomUUID()
    pendingSearch.current = key
    const values = {client:join(v.client || []),opponent:join(v.opponent || []),defendant:join(v.defendant || []),
      source:v.source || '',searchKey:key}
    setBusy(true)
    try {
      const ok = await commit((draft,user)=>{recordConflictCheck(draft,user,values)},'',{type:'check',values})
      if (ok) {setSearchKey(key);pendingSearch.current=''}
    } finally {setBusy(false)}
  }
  return <div className="ledger-page">
    <Card title={<Space><SafetyCertificateOutlined/>受案前主体检索</Space>}>
      <p>律师可在提交前自主检索。提交受案审批时，系统会按申请中的当事人自动复查。</p>
      <Form form={form} layout="vertical" disabled={busy} initialValues={{...parties(initialCase),source:initialCase?.id}}
        onValuesChange={()=>{setSearchKey('');pendingSearch.current=''}} onFinish={run}>
        <div className="form-grid">
          <Form.Item name="source" label="从我的案件带入">
            <Select allowClear showSearch optionFilterProp="label" placeholder="可直接填写主体"
              options={cases.map(c=>({value:c.id,label:c.title}))} onChange={id=>form.setFieldsValue(parties(get(s,id)))}/>
          </Form.Item>
          <Form.Item name="defendant" label="刑事被告人"><Select mode="tags" tokenSeparators={['、','，']} options={options}/></Form.Item>
          <Form.Item name="client" label="委托方" rules={[{required:true,message:'请输入委托方名称'}]}>
            <Select mode="tags" tokenSeparators={['、','，']} options={options} placeholder="可录入多个主体"/>
          </Form.Item>
          <Form.Item name="opponent" label="对方当事人"><Select mode="tags" tokenSeparators={['、','，']} options={options} placeholder="可录入多个主体"/></Form.Item>
        </div>
        <Space><Button type="primary" htmlType="submit" loading={busy} icon={<SearchOutlined/>}>全所检索</Button>
          <Button onClick={()=>{form.setFieldsValue({...parties(),source:undefined});setSearchKey('');pendingSearch.current=''}}>清空</Button></Space>
      </Form>
    </Card>
    <Card title="审查步骤" extra={current && <Space wrap><Typography.Text type="secondary">{current.id}</Typography.Text>
      <Tag color={current.status==='需复核'?'orange':'green'}>{current.status}</Tag></Space>}>
      <CheckSteps record={current} reviewer={reviewer}/>
    </Card>
    <Card title="检索记录" extra={<Input allowClear prefix={<SearchOutlined/>} placeholder="搜索主体或检索号"
      value={search} onChange={e=>setSearch(e.target.value)}/>}>
      <Table<Row> rowKey="id" size="middle" pagination={{pageSize:6}} scroll={{x:760}}
        dataSource={prior.filter(r=>[r.id,r.data.client,r.data.opponent,r.data.defendant,r.data.counterparty].some(t=>t?.includes(search)))}
        columns={[
          {title:'检索号',dataIndex:'id'},{title:'委托方',render:(_,r)=>r.data.client},
          {title:'被告人',render:(_,r)=>r.data.defendant || '—'},{title:'对方当事人',render:(_,r)=>r.data.opponent || r.data.counterparty || '—'},
          {title:'结论',render:(_,r)=><Tag color={r.status==='需复核'?'orange':'green'}>{r.status}</Tag>},
          {title:'申请人',render:(_,r)=>label(s,r.owner)},
          {title:'操作',render:(_,r)=><Space size={4}><Button type="link" size="small" onClick={()=>setDetailId(r.id)}>查看步骤</Button>
            {mayRemove(s,p,r) && <Button type="link" size="small" danger onClick={()=>act(r,'删除')}>删除</Button>}</Space>},
        ]}/>
    </Card>
    {historical && <RecordDrawer open title="利益冲突审查详情" onClose={()=>setDetailId('')}>
      <RecordHeader title={historical.title} status={historical.status} id={historical.id} ownerLabel="检索人"
        owner={label(s,historical.owner)} date={historical.history[0]?.at || historical.date}/>
      <RecordSections sections={[{title:'本次审查',content:<CheckSteps record={historical} reviewer={reviewer}/>} ]}/>
    </RecordDrawer>}
  </div>
}
