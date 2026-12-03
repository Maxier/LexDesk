import { FileTextOutlined, PrinterOutlined } from '@ant-design/icons'
import {
  Alert,
  Button,
  Checkbox,
  Empty,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Tabs,
  Timeline,
  Typography,
} from 'antd'
import { useEffect, useState } from 'react'
import type { OverlayMotion } from '../interaction'
import { confirmParty, partyLinks } from '../domain/model'
import { ArchiveDirectory } from './ArchiveDirectory'
import { loanFiles } from './live'
import StampDialog from './StampDialog'
import { AllocationLines } from './AllocationLines'
import { list, pages, processNames, specs, type Data, type Field, type Row } from './catalog'
import { useDemo } from './context'
import { Attachment, FieldInput, valuesOf } from './fields'
import {
  access,
  allowed,
  archiveRequired,
  canSee,
  caseMoney,
  charge,
  firstLetter,
  get,
  has,
  issues,
  label,
  of,
  remove,
  rule,
  workflowAction,
} from './model'
import { buttons, display, fieldName, Status } from './presentation'
import { amountOf, day, money } from './seed'
import { editorSections } from './editorLayout'
import { RecordHeader } from './RecordHeader'
import { RecordDrawer, RecordSections, recordTabClassNames } from './RecordLayout'
import { ApprovalProgress, DetailSection, RecordFields } from './RecordDetailSections'
function LoanMaterials({ loan }: { loan: string }) {
  const [files, setFiles] = useState<Awaited<ReturnType<typeof loanFiles>>>()
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    loanFiles(loan).then(rows => { if (active) setFiles(rows) })
      .catch(e => { if (active) setError(e.message) })
    return () => { active = false }
  }, [loan])
  if (error) return <Alert type="error" title={error} />
  if (!files) return <p>正在读取卷宗目录…</p>
  if (!files.length) return <Empty description="借阅范围内暂无电子材料" />
  return <DetailSection title="借阅卷宗">{files.map((file,index) =>
    <div key={index}>{file.documentTitle} <Attachment title={file.documentTitle}
      id={file.fileName + '~' + file.attachmentId} loan={loan} /></div>
  )}</DetailSection>
}
function Links({ rows, description }: { rows: Row[]; description?:(r:Row)=>string }) {
  const { open } = useDemo()
  return rows.length ? (
    <div className="linked-list">
      {rows.map((r) => (
        <button key={r.id} onClick={() => open(r)}>
          <span>
            <FileTextOutlined />　{r.title}
            <small>{description?.(r)}{r.id}</small>
          </span>
          <Status value={r.status} />
        </button>
      ))}
    </div>
  ) : (
    <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无关联记录" />
  )
}
import { businessForm, type Submission } from '../domain/applicationForm'
import { NativeForm } from '../config/NativeForm'
import { FormFields, LayoutFields } from '../config/FormFields'

function DataList({ values, kind }: { values: Data; kind: string }) {
  const { s } = useDemo()
  if (kind === 'applications') {
    const {definition,answers} = values as unknown as Submission
    if (definition && answers) return <>
      <p>{definition.formName} · 表单 V{definition.formVersion} · 流程 V{definition.flowVersion}</p>
      {definition.designer ? <NativeForm design={definition.designer} value={answers} readonly /> :
      <div className="form-snapshot"><LayoutFields fields={definition.fields} layout={definition.layout} render={f => <dl>
        <dt>{f.label}</dt><dd style={{whiteSpace:'pre-wrap'}}>{String(answers[f.key] ?? '—')}</dd></dl>} /></div>}
    </>
  }
  return (
    <dl className="drawer-fields snapshot-fields">{Object.entries(values)
        .filter(([k, v]) => v && !['snapshot', 'plan', 'allocations','applicationForm','formMaterials','clientLinks','opponentLinks'].includes(k))
        .map(([k,v]) => {
          const type = specs[kind]?.fields.find(f => f.key === k)?.type
          return <div key={k} className={type === 'upload' || type === 'textarea' || v.length > 45 ? 'field-wide' : undefined}>
            <dt>{k === 'title' ? '名称' : fieldName(kind,k)}</dt>
            <dd>{type === 'upload' ? <div className="drawer-files">{list(v).map(file =>
              <Attachment key={file} id={file} title={values.title || '提交材料'}/>)}</div>
              : list(v).map(id => s.rows.find(r => r.id === id)?.title || id.split('~')[0]).join('、')}</dd>
          </div>
        })}</dl>
  )
}
export function Detail({ row: r, close, ...motion }: { row: Row; close: () => void } & OverlayMotion) {
  const { s, p, page, go, act, open, edit, live, firmName, commit } = useDemo(),
    a = access(s, p),
    [tab, setTab] = useState('info')
  const c = r.kind === 'intake' ? r : get(s, r.caseId),
    isTask = r.kind === 'tasks',
    source = isTask ? get(s, r.data.source) : undefined
  const dataSource = source || r
  const application = isTask || r.kind === 'applications' || (!!processNames[r.kind] && !(r.kind === 'office' && r.data.type === '工作日志'))
  const task = isTask ? r : application && !r.data.instanceId
    ? of(s, 'tasks').find(t => t.data.source === r.id && canSee(s,p,t))
    : undefined
  const conflicts = dataSource.kind === 'intake' ? issues(s,dataSource) : []
  const searchConflict = dataSource.kind === 'intake' && a.menus.has('conflicts') && canSee(s,p,dataSource) ?
    <Button onClick={()=>go('conflicts',{source:dataSource.id})}>带入本案主体检索</Button> : undefined
  const limited = page === 'directory' && r.kind === 'people'
  const fields = limited
    ? ['department', 'teams', 'roles', 'phone']
    : specs[r.kind]?.fields
        .map((f) => f.key)
        .filter((k) => !['title', 'status', 'transfer'].includes(k)) || []
  const extras = [
    'caseNo', 'leaveDuration','grossShare','deduction','deductionNote','taxAmount','shareRole','receiptId','contractId','batchId',
    'issuedNo',
    'actual',
    'archiveNo',
    'ticket',
    'voucher',
    'paidDay',
    'used',
    'held',
    'net',
    'confirmed',
    'issuedDay',
    'version',
    'readers',
    'previous',
  ].filter((k) => r.data[k] && !fields.includes(k) && !(k === 'version' && r.data.instanceId))
  const keys = (isTask ? ['source','due','signedBy'] : [...fields,...extras]).filter(k => display(s,r,k) !== '—')
  const uploadKeys = keys.filter(k => specs[r.kind]?.fields.some(f => f.key === k && f.type === 'upload'))
  const feeKeys = r.kind === 'intake' ? keys.filter(k => ['feeType','amount','ratio','target','feeBasis'].includes(k)) : []
  const mainKeys = keys.filter(k => !uploadKeys.includes(k) && !feeKeys.includes(k))
  const fieldGroups = !limited && !application && specs[r.kind]
    ? editorSections(r.kind,mainKeys.map(key => specs[r.kind].fields.find(f=>f.key===key) || {key,label:fieldName(r.kind,key)}))
    : [{title:application ? (isTask ? '任务信息':'申请信息') : '基本资料',fields:mainKeys.map(key=>({key}))}]
  const related = s.rows.filter(
    (x) =>
      (x.caseId === c?.id || x.data.source === r.id) &&
      canSee(s, p, x) &&
      a.menus.has(x.kind === 'tasks' ? 'pending' : x.kind),
  )
  const details = (
    <>
      {r.kind==='intake' && r.data.caseNo && a.menus.has('projects') && <DetailSection title="关联项目">
        {of(s,'projects').find(x=>x.caseId===r.id) ? <Button onClick={()=>go('projects',{id:of(s,'projects').find(x=>x.caseId===r.id)!.id})}>查看项目</Button> : r.status==='办理中' && allowed(s,p,'projects','编辑') ? <Button onClick={()=>go('projects',{caseId:r.id})}>从此案件建立项目</Button> : '暂无关联项目'}
      </DetailSection>}
      {dataSource.kind==='office' && dataSource.data.reviewVersion && <DetailSection title="待签发定稿">
        {list(get(s,dataSource.data.reviewVersion)?.data.materials).map(id=><Attachment key={id} id={id} title={id.split('~')[0]}/>)}
      </DetailSection>}
      {dataSource.data.stampedFile && <DetailSection title="盖章件">
        {dataSource.data.usedSealName && <p>实际使用印章　{dataSource.data.usedSealName}</p>}
        <Attachment title="已盖章合同" id={dataSource.data.stampedFile}/>
      </DetailSection>}
      {r.data.engineError && <Alert type="error" showIcon title={r.data.engineError}/>}
      {application && <ApprovalProgress row={r} task={task}/>}
      {dataSource.kind !== 'applications' && (isTask ? JSON.parse(r.data.snapshot || '{}').applicationForm : r.data.applicationForm) &&
        <DetailSection title={dataSource.kind === 'intake' ? '原受案表单快照' : '流程申请表单'}><DataList kind="applications" values={JSON.parse(isTask ? JSON.parse(r.data.snapshot).applicationForm : r.data.applicationForm)}/></DetailSection>}
      {fieldGroups.filter(g=>g.fields.length).map(g=><DetailSection key={g.title} title={g.title}>
        <RecordFields row={r} keys={g.fields.map(f=>f.key)} phoneLink={limited}/>
      </DetailSection>)}
      {r.kind==='intake' && allowed(s,p,'intake','编辑') && a.menus.has('clients') &&
        (['client','opponent'] as const).flatMap(role=>partyLinks(r,role).filter(link=>!link.id).map(link=>{
          const choices=of(s,'clients').filter(x=>canSee(s,p,x) && [x.title,...list(x.data.alias)].includes(link.name))
          return choices.length>0 && <DetailSection key={role+link.name} title={'确认客户档案 · '+link.name}>
            <Select aria-label={'关联客户 '+link.name} placeholder="选择对应的客户档案" style={{width:'100%'}}
              options={choices.map(x=>({value:x.id,label:[x.title,x.id,x.data.identity].filter(Boolean).join(' · ')}))}
              onChange={clientId=>{const values={role,name:link.name,clientId};void commit((d,u)=>confirmParty(d,u,get(d,r.id)!,values),'已关联客户档案',{type:'party',id:r.id,values})}}/>
          </DetailSection>
        }))}
      {r.kind === 'intake' && <DetailSection title="利冲与收费复核">
        <Alert showIcon type={conflicts.length ? 'warning' : 'success'}
          title={conflicts.length ? '需复核' : '未发现已知冲突'}
          description={a.ops.has('审批') && conflicts.length ? conflicts.join('。') : undefined}/>
        {searchConflict}
        {feeKeys.length > 0 && <RecordFields row={r} keys={feeKeys}/>}
      </DetailSection>}
      {uploadKeys.length > 0 && <DetailSection title="附件材料"><RecordFields row={r} keys={uploadKeys}/></DetailSection>}
      {isTask && source && <DetailSection title="提交时的表单">
        <DataList values={JSON.parse(r.data.snapshot || '{}')} kind={source.kind}/>
        {source.kind === 'intake' && <Alert showIcon type={conflicts.length ? 'warning' : 'success'}
          title={conflicts.length ? '利益冲突需要人工复核' : '利冲检索未发现命中'}
          description={a.ops.has('审批') && conflicts.length ? conflicts.join('。') : undefined}/>}
        {searchConflict}
        {canSee(s,p,source) && a.menus.has(source.kind) && <Button onClick={() => open(source)}>打开业务单据</Button>}
      </DetailSection>}
      {r.kind === 'letters' && (
        <Alert
          type="info"
          title={firstLetter(s, r) ? '再次开函，引用 ' + firstLetter(s, r)!.id : '首函押金核验'}
          description={
            '按当前政策应核押金 ¥' +
            money(amountOf(charge(s, r))) +
            (r.caseId
              ? '，本案押金余额 ¥' + money(amountOf(caseMoney(s, r.caseId).balance))
              : '。历史或临时事项按特批依据核验。')
          }
        />
      )}
      {r.kind === 'receipts' && r.data.allocations && (
        <DetailSection title="已登记分摊">
          {(JSON.parse(r.data.allocations) as Data[]).map((v, i) => (
            <p key={i}>
              {label(s, v.contract)}　律师费 ¥{money(v.fee)}　押金 ¥{money(v.deposit)}
            </p>
          ))}
        </DetailSection>
      )}
      {dataSource.kind==='archives' && c && a.menus.has('files') && <DetailSection title="分类归档目录">
        <ArchiveDirectory matter={c} request={dataSource}/>
      </DetailSection>}
      {r.kind === 'archives' && r.data.frozen && !(c && a.menus.has('files')) && (
        <DetailSection title="验收时的材料版本">
          {(JSON.parse(r.data.frozen) as string[][]).map(([name, ver], i) => (
            <p key={i}>
              {name} · V{ver}
            </p>
          ))}
        </DetailSection>
      )}
      {r.kind === 'roles' && r.data.pageOps && (
        <DetailSection title="页面权限">
          {Object.entries(JSON.parse(r.data.pageOps) as Record<string, string[]>).map(([key, ops]) => (
            <p key={key}>
              {pages[key]}　{ops.join('、') || '仅查看'}
            </p>
          ))}
        </DetailSection>
      )}
      {r.kind === 'imports' && r.data.posted && (
        <Button onClick={() => open(get(s, r.data.posted)!)}>打开补录生成的业务记录</Button>
      )}
      {r.kind === 'imports' && (
        <Alert
          type="info"
          title="字段映射预览"
          description={
            r.data.mapping +
            '　' +
            (r.data.expected
              ? '与原账差额 ¥' + money(Number(r.data.amount) - Number(r.data.expected)) + '　'
              : '') +
            (of(s, 'imports').some((x) => x.id !== r.id && x.data.type === r.data.type && x.data.oldNo === r.data.oldNo)
              ? '发现重复旧编号，请核对'
              : '旧号未重复')
          }
        />
      )}
      {r.kind === 'shares' && (
        <Alert
          type="info"
          title={'分配结果 ¥' + money(r.data.net)}
          description={r.data.grossShare ? '分配金额 ¥'+money(r.data.grossShare)+'，扣项 ¥'+money(r.data.deduction)+'，税额 ¥'+money(r.data.taxAmount) : '历史分配基数 ¥'+money(r.data.amount)+'，分配比例 '+r.data.rate+'%，扣项 '+r.data.tax+'%'}
        />
      )}
      {r.kind === 'notices' && r.owner === p.id && (
        <p>
          待确认　
          {list(r.data.recipients)
            .filter((x) => !has(r.data.readers, x))
            .map((x) => label(s, x))
            .join('、') || '全部已确认'}
        </p>
      )}
      {live && r.kind === 'loans' && r.owner === p.id && r.data.type === '电子阅卷' && r.status === '借阅中' && r.data.due >= day() &&
        <LoanMaterials key={r.id} loan={r.id} />}
      {r.kind === 'loans' && r.status === '借阅中' && r.data.due < day() && (
        <Alert type="warning" title="借阅已到期，请登记归还" />
      )}
      {r.kind === 'rules' && (
        <Alert
          type="info"
          title="应用样例"
          description={
            r.data.type === '首函押金'
              ? '首次开函 ¥' + money(r.data.value) + '，同案再次开函 ¥0.00'
              : r.data.type === '案号' || r.data.type === '函号'
                ? r.data.value + '-001'
                : r.data.value
          }
        />
      )}
    </>
  )
  const tabs = [{ key: 'info', label: isTask ? '审批详情' : '基本信息', children: details }]
  if (r.kind === 'intake' && r.data.caseNo) {
    const m = caseMoney(s, r.id)
    if (a.menus.has('contracts'))
      tabs.push({
        key: 'money',
        label: '合同与款项',
        children: (
          <>
            <div className="balance-grid">
              {[
                ['合同应收', m.due],
                ['律师费核销', m.fee],
                ['已开票', m.billed],
                ['押金余额', m.balance],
              ].map(([n, v]) => (
                <div key={n}>
                  <small>{n}</small>
                  <strong>¥{money(amountOf(Number(v)))}</strong>
                </div>
              ))}
            </div>
            <Links
              rows={related.filter((x) =>
                ['contracts', 'receipts', 'invoices', 'deposits'].includes(x.kind),
              )}
            />
          </>
        ),
      })
    tabs.push({
      key: 'documents',
      label: '函件与卷宗',
      children: (
        <>
          {a.menus.has('files') && <DetailSection title="分类归档目录"><ArchiveDirectory matter={r}/></DetailSection>}
          <Links rows={related.filter(x=>['letters','seals','archives','closing'].includes(x.kind))}/>
        </>
      ),
    })
  }
  if (['clients', 'advisers', 'services'].includes(r.kind)) {
    const customerId = r.kind === 'clients' ? r.id : r.data.client
    const matters = new Set(of(s,'intake').filter(x => canSee(s,p,x) && (['client','opponent'] as const).some(role => partyLinks(x,role).some(link=>link.id===customerId))).map(x=>x.id))
    tabs.push({
      key: 'related',
      label: '关联业务',
      children: (
        <Links description={x=>x.kind==='intake' ? (['client','opponent'] as const).filter(role=>partyLinks(x,role).some(link=>link.id===customerId)).map(role=>role==='client'?'委托方':'对方当事人').join('／')+' · ' : ''}
          rows={s.rows.filter(
            (x) =>
              x.id !== r.id &&
              canSee(s, p, x) &&
              (a.menus.has(x.kind) || (x.kind==='intake' && x.data.caseNo && a.menus.has('cases'))) &&
              (matters.has(x.id) || (['services','letters','advisers','seals'].includes(x.kind) && x.data.client===customerId) || (['contracts','projects'].includes(x.kind) && partyLinks(x,'client').some(link=>link.id===customerId))),
          )}
        />
      ),
    })
  }
  if (['letters', 'seals'].includes(r.kind) && r.data.sealMode !== '图片盖章')
    tabs.push({
      key: 'print',
      label: '文书预览',
      children: (
        <>
          <div className="paper" id="print-document">
            <small>{firmName}</small>
            <h2>{r.data.type || '业务公函'}</h2>
            <p>{r.data.issuedNo || '待签发编号'}</p>
            <p>{r.data.recipient}：</p>
            <p>{r.data.template || rule(s, '文书模板', '', r.data.type)}</p>
            <p>事项　{r.title}</p>
            <p>当事人　{r.data.party || label(s, r.data.client)}</p>
            <p>登记日期　{r.data.issuedDay || r.date}</p>
          </div>
          <Button icon={<PrinterOutlined />} onClick={() => window.print()}>
            打印预览
          </Button>
        </>
      ),
    })
  if (!limited)
    tabs.push({
      key: 'history',
      label: r.kind === 'flows' ? '配置记录' : '办理记录',
      children: r.history.length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无记录"/> : (
        <Timeline
          className="drawer-history"
          items={[...r.history].reverse().map((h) => ({
            color: h.action === '退补' ? 'orange' : 'blue',
            content: (
              <>
                <header><strong>{h.action}</strong><time>{h.at}</time></header>
                <span>{h.by}</span>
                {h.note && <p>{h.note}</p>}
                {h.snapshot && (
                  <details>
                    <summary>查看记录快照</summary>
                    <DataList values={h.snapshot} kind={dataSource.kind} />
                  </details>
                )}
              </>
            ),
          }))}
        />
      ),
    })
  const next: Record<string, string> = {
    intake: 'letters',
    contracts: 'invoices',
    closing: 'archives',
    archived: 'deposits',
    archives: 'deposits',
    letters: 'letters',
    seals: 'seals',
  }
  const nextKind = next[r.kind],
    canNext =
      nextKind &&
      a.ops.has('编辑') &&
      a.menus.has(nextKind) &&
      (r.kind === 'intake'
        ? !!r.data.caseNo
        : r.kind === 'archives'
          ? r.status === '已归档'
          : r.kind === 'letters' || r.kind === 'seals'
            ? ['已作废', '已签发'].includes(r.status)
            : true)
  const canResume = source?.kind === 'applications' && r.owner === p.id && ['待补正','草稿'].includes(r.status) && allowed(s,p,'launch','编辑')
  const actions = buttons(s,p,r,page)
  return (
    <RecordDrawer
      {...motion}
      onClose={close}
      title={limited ? '通讯录详情' : isTask ? '审批任务详情' : (pages[r.kind] || '业务单据') + '详情'}
      footer={(actions.length > 0 || canNext || canResume) &&
        <Space wrap>
          {canResume && <Button type="primary" onClick={()=>go('launch',{task:r.id})}>继续填写</Button>}
          {actions.map((b) => (
            <Button
              key={b}
              danger={['删除', '拒绝', '作废'].includes(b)}
              type={['通过', '提交审批', '登记付款', '登记签发'].includes(b) ? 'primary' : 'default'}
              onClick={() => act(r, b)}
            >
              {b === '登记签发' && r.data.sealMode === '图片盖章' ? '合同盖章' : b}
            </Button>
          ))}
          {canNext && (
            <Button
              onClick={() =>
                edit(nextKind, undefined, {
                  ...(['letters', 'seals'].includes(r.kind) ? r.data : {}),
                  previous: r.id,
                  caseId: c?.id || '',
                  buyer: c?.data.client || r.data.client || '',
                  ...(r.kind==='contracts' ? {contract:r.id,installment:r.data.installment} : {}),
                  title: nextKind === r.kind ? r.title : '',
                })
              }
            >
              {
                (
                  {
                    letters: r.kind === 'letters' ? '再次开函' : '申请开函',
                    seals: '重新申请',
                    invoices: '申请开票',
                    archives: '发起归档',
                    deposits: '申请退押',
                  } as Data
                )[nextKind]
              }
            </Button>
          )}
        </Space>
      }
    >
      <RecordHeader title={r.title} status={r.status} id={r.id} owner={r.owner && label(s,r.owner)}
        ownerLabel={application ? '申请人' : '登记人'} date={r.date} />
      <Tabs activeKey={tab} onChange={setTab} items={tabs}
        classNames={recordTabClassNames} />
    </RecordDrawer>
  )
}
export function ActionDialog({ row, action, close, ...motion }: { row: Row; action: string; close: () => void } & OverlayMotion) {
  const { s, commit } = useDemo(),
    [form] = Form.useForm(),
    src = get(s, row.data.source),
    [error, setError] = useState(''),
    [lines, setLines] = useState<Data[]>([]),
    [busy,setBusy] = useState(false)
  if (row.kind === 'seals' && row.data.sealMode === '图片盖章' && action === '登记签发') return <StampDialog row={row} close={close} {...motion}/>
  const definition = action === '提交审批' ? businessForm(s,row.kind,row.team,row) : undefined
  const savedForm:Submission|undefined = row.data.applicationForm ? JSON.parse(row.data.applicationForm) : undefined
  const fields: Field[] =
    action === '核销分摊'
      ? [
          { key: 'contract', label: '应收合同期次', type: 'contract', required: true },
          { key: 'fee', label: '核销律师费（元）', type: 'money', required: true },
          { key: 'deposit', label: '转押金（元）', type: 'money', required: true },
        ]
      : action === '改派'
        ? [
            { key: 'person', label: '接手人员', type: 'people', required: true },
            { key: 'note', label: '改派原因', required: true },
          ]
        : ['登记付款', '付款失败', '登记开票'].includes(action)
          ? [
              {
                key: 'voucher',
                label: action === '登记开票' ? '票号' : action === '付款失败' ? '失败原因' : '付款凭证号',
                required: true,
              },
            ]
          : ['通过', '退补', '拒绝', '作废', '退回补录'].includes(action)
            ? [
                {
                  key: 'note',
                  label: '办理意见',
                  type: 'textarea',
                  required: action !== '通过' || (src?.kind === 'intake' && issues(s, src).length > 0),
                },
              ]
            : []
  if (['登记收押', '登记减免','收取归档保证金'].includes(action))
    fields.push(
      { key: 'amount', label: '金额（元）', type: 'money', required: true },
      { key: 'voucher', label: action === '登记减免' ? '减免批件及依据' : '收款凭证', required: true },
    )
  if (action === '登记开票')
    fields.push(
      { key: 'actual', label: '票面金额（元）', type: 'money', required: true },
      { key: 'note', label: '差异说明', type: 'textarea' },
    )
  const reassignment = action === '改派' && row.data.engine === 'flowable'
  const seats = list(row.data.pendingSeats)
  const replaceOne = reassignment && row.data.assignmentMode === 'all'
  if (replaceOne) fields.unshift({key:'from',label:'原办理人',required:true})
  const archiveCheck = action === '通过' && src?.kind === 'archives'
  if (action === '关联正式案件')
    fields.push({ key: 'caseId', label: '正式案件', type: 'case', required: true })
  if (action === '通过' && src?.kind === 'intake' && issues(s, src).length)
    fields.unshift({
      key: 'disposition',
      label: '利冲处置结论',
      options: ['排除同名或误判', '确认冲突', '经授权例外放行'],
      required: true,
    })
  const asRecord = !definition && (fields.length > 0 || archiveCheck)
  async function confirmAction() {
    if (busy) return
    setBusy(true)
    try {
      const vals = await form.validateFields()
      const v = valuesOf(vals, fields)
      if (archiveCheck) v.check = (vals.check || []).join('、')
      const done = await commit(
        (d, p) => {
          const r = get(d, row.id)!
          try {
            if (action === '删除') remove(d, p, r)
            else {
              workflowAction(d, p, r, action, v)
              if (action === '核销分摊')
                for (const line of lines) workflowAction(d, p, r, action, line)
            }
          } catch (e) {
            setError((e as Error).message)
            throw e
          }
        },
        '已' + action,
        { type: 'action', id: row.id, action, values: v, lines,
          form:definition ? {releaseId:definition.releaseId,answers:vals.extension || {}} : undefined },
      )
      if (done) close()
    } catch {
      // Field validation displays its own errors.
    } finally { setBusy(false) }
  }
  const content = <>
      {action === '删除' && <Alert title="确认后将从列表移除，数据库保留原始记录和删除记录。" type="warning" />}
      {action === '核销分摊' && (
        <Alert
          title={
            '可分配余额 ¥' +
            money(Number(row.data.amount) - Number(row.data.used || 0) - Number(row.data.held || 0))
          }
          type="info"
        />
      )}
      {error && <Alert title={error} type="error" />}
      <Form
        form={form}
        className={asRecord ? 'record-form-grid' : undefined} layout={asRecord ? 'horizontal' : 'vertical'} colon={!asRecord}
        initialValues={{
          extension:savedForm && savedForm.definition.releaseId === definition?.releaseId ? savedForm.answers : {},
          from: replaceOne && seats.length === 1 ? seats[0] : undefined,
          fee: 0,
          deposit: 0,
          amount: action==='收取归档保证金' ? undefined : Number(rule(s, '首函押金', '500')),
          actual: Number(row.data.amount || 0),
          contract: of(s, 'contracts').find((x) => x.caseId === row.caseId)?.id,
        }}
      >
        {definition && <><h3>{definition.formName} · V{definition.formVersion}</h3><FormFields designer={definition.designer} group="extension" fields={definition.fields} layout={definition.layout}/></>}
        {fields.map(f => {
          if (reassignment && (f.key === 'person' || f.key === 'from')) {
            const ids = f.key === 'from' ? seats : list(row.data.replacementUsers).filter(id =>
              !(replaceOne || seats.length === 1) || !seats.includes(id))
            return <Form.Item key={f.key} name={f.key} label={f.label} rules={[{required:true,message:'请选择' + f.label}]}>
              <Select showSearch optionFilterProp="label" placeholder={'选择' + f.label}
                notFoundContent="暂无符合节点规则的人员" options={ids.map(value=>({value,label:label(s,value)}))}/>
            </Form.Item>
          }
          return <div key={f.key} className={f.type==='textarea' ? 'field-wide' : undefined}><FieldInput f={f}/></div>
        })}
        {archiveCheck && (
          <Form.Item name="check" label="逐项验收">
            <Checkbox.Group options={archiveRequired(s,src!.caseId,src)} />
          </Form.Item>
        )}
      </Form>
      {action === '核销分摊' && <AllocationLines receipt={row} lines={lines} onChange={setLines} />}
  </>
  const okText = action === '删除' ? '确认删除' : '确认' + action
  const danger = ['删除','拒绝','作废'].includes(action)
  if (asRecord) return <RecordDrawer {...motion} title={action} onClose={busy ? undefined : close}
    footer={<Space><Button disabled={busy} onClick={close}>取消</Button>
      <Button type="primary" danger={danger} loading={busy} onClick={confirmAction}>{okText}</Button></Space>}>
    <RecordHeader title={row.title} status={row.status} id={row.id} owner={row.owner && label(s,row.owner)} date={row.date}/>
    <RecordSections sections={[{title:'办理信息',content}]}/>
  </RecordDrawer>
  return <Modal {...motion} title={action} onCancel={close} okText={okText} okButtonProps={{danger}} confirmLoading={busy} onOk={confirmAction}>
    <p><Typography.Text strong>{row.title}</Typography.Text>　<Status value={row.status}/></p>
    {content}
  </Modal>
}
