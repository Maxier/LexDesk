import { Alert, Button, Form, Input, InputNumber, Select, Space } from 'antd'
import { useState } from 'react'
import type { Data } from './catalog'
import { RecordDrawer, RecordSections } from './RecordLayout'
import { RecordHeader } from './RecordHeader'
import { useDemo } from './context'
import { distribute, distributionAmounts, incomeSources, recipients } from '../domain/distributions'
import { amountOf, money } from '../domain/format'
import { label } from './model'

const emptyLine = (): Data => ({shareRole:'主办',beneficiary:'',rate:'100',tax:'0',deduction:'0'})

export function DistributionDrawer({close}:{close:()=>void}) {
  const {s,p,commit}=useDemo()
  const sources=incomeSources(s,p), [sourceId,setSourceId]=useState(''), [title,setTitle]=useState('')
  const [lines,setLines]=useState<Data[]>([emptyLine()]), [saving,setSaving]=useState(false)
  const key=(receipt:string,contract:string)=>JSON.stringify([receipt,contract])
  const source=sources.find(x=>key(x.receipt.id,x.contract.id)===sourceId)
  const missingRecipient=(contract: typeof sources[number]['contract'])=>!contract.team &&
    !recipients(s,contract,'主办').length && !recipients(s,contract,'协办').length
  const update=(index:number,values:Data)=>setLines(old=>old.map((line,i)=>i===index?{...line,...values}:line))
  let amounts: ReturnType<typeof distributionAmounts>=[], error=''
  if (source) {
    try { amounts=distributionAmounts(source.available,lines) } catch(e) { error=(e as Error).message }
  }
  async function post() {
    if (!source || saving) return
    const values={title:title.trim(),receiptId:source.receipt.id,contractId:source.contract.id,base:amountOf(source.available)}
    setSaving(true)
    try {
      if (await commit((d,u)=>distribute(d,u,values,lines),'已生成分配明细',{type:'distribute',kind:'shares',values,lines})) close()
    } finally { setSaving(false) }
  }
  return <RecordDrawer open title="新增创收分配" onClose={saving?undefined:close} footer={<Space>
    <Button onClick={close} disabled={saving}>取消</Button>
    <Button type="primary" loading={saving} disabled={!source || !title.trim() || !!error || lines.some(x=>!x.beneficiary || (Number(x.deduction)>0 && !x.deductionNote?.trim()))} onClick={()=>void post()}>确认分配</Button>
  </Space>}>
    <RecordHeader title={title || '创收分配'} owner={p.title} ownerLabel="登记人"/>
    <Form layout="vertical"><RecordSections sections={[
      {title:'创收来源',content:<>
        <Form.Item label="分配事由" required><Input value={title} maxLength={200} onChange={e=>setTitle(e.target.value)}/></Form.Item>
        <Form.Item label="已核销律师费" required><Select showSearch optionFilterProp="label" value={sourceId || undefined}
          placeholder="选择到账单与合同期次" notFoundContent="当前暂无可分配的已核销律师费"
          options={sources.map(x=>({value:key(x.receipt.id,x.contract.id),disabled:missingRecipient(x.contract),label:[missingRecipient(x.contract)?'请先补充有效主办或协办人员':'',x.contract.team?label(s,x.contract.team):'个人办理',x.receipt.title,x.receipt.id,x.contract.title,x.contract.data.installment,'可分配 ¥'+money(amountOf(x.available))].filter(Boolean).join(' · ')}))}
          onChange={v=>{setSourceId(v);setLines([emptyLine()])}}/></Form.Item>
        {source && <p>已核销 ¥{money(amountOf(source.total))}　已分配 ¥{money(amountOf(source.total-source.available))}　剩余 ¥{money(amountOf(source.available))}</p>}
      </>},
      {title:'分配明细',content:<>
        {lines.map((line,i)=><div className="record-form-grid" key={i}>
          {source && !recipients(s,source.contract,line.shareRole).length && <Alert type="warning" message="未找到对应收款人，请先核对主办或协办人员。"/>}
          <Form.Item label="分配对象"><Select value={line.shareRole} options={(source?.contract.team?['团队留存','主办','协办']:['主办','协办']).map(value=>({value}))}
            onChange={v=>update(i,{shareRole:v,beneficiary:v==='团队留存'?source?.contract.team || '':''})}/></Form.Item>
          <Form.Item label="收款人或团队" required><Select value={line.beneficiary || undefined} disabled={!source}
            options={source?recipients(s,source.contract,line.shareRole).map(r=>({value:r.id,label:r.title})):[]}
            notFoundContent="本案或项目未登记对应的团队成员" onChange={v=>update(i,{beneficiary:v})}/></Form.Item>
          {(['rate','tax'] as const).map(k=><Form.Item key={k} label={k==='rate'?'分配比例（%）':'扣项后税点（%）'}>
            <InputNumber min={0} max={100} precision={2} value={line[k]===''?null:Number(line[k])} onChange={v=>update(i,{[k]:String(v??'')})}/></Form.Item>)}
          <Form.Item label="扣项金额（元）"><InputNumber min={0} precision={2} value={Number(line.deduction||0)} onChange={v=>update(i,{deduction:String(v??0)})}/></Form.Item>
          {Number(line.deduction)>0 && <Form.Item label="扣项依据" required><Input value={line.deductionNote} onChange={e=>update(i,{deductionNote:e.target.value})}/></Form.Item>}
          <div className="field-wide"><Space>{amounts[i] && <span>分配 ¥{money(amountOf(amounts[i].gross))}　实付 ¥{money(amountOf(amounts[i].net))}</span>}
            {lines.length>1 && <Button type="link" onClick={()=>setLines(lines.filter((_,n)=>n!==i))}>移除此项</Button>}</Space></div>
        </div>)}
        <Button onClick={()=>setLines([...lines,{...emptyLine(),rate:''}])}>添加分配对象</Button>
        {error && <Alert type="warning" showIcon title={error}/>}
      </>}
    ]}/></Form>
  </RecordDrawer>
}
