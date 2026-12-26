import type { Store, Row, Data } from './catalog'
import { list } from './catalog'
import { amountOf, cents } from './format'
import { recordSequence, access, allocations, allowed, canSee, check, get, has, history, insert, managesShares, of } from './model'

export function incomeSources(s: Store, p: Row) {
  const menus=access(s,p).menus
  if (!allowed(s,p,'shares','编辑') || !menus.has('receipts') || !menus.has('contracts')) return []
  const shares=of(s,'shares')
  return of(s,'receipts').filter(r=>canSee(s,p,r)).flatMap(receipt=>{
    const fees=new Map<string,number>()
    for (const item of allocations(receipt)) fees.set(item.contract,(fees.get(item.contract)||0)+cents(item.fee))
    return [...fees].flatMap(([id,total])=>{
      const contract=get(s,id)
      if (!contract || !managesShares(s,p,contract.team) || !canSee(s,p,contract)) return []
      const used=shares.filter(r=>r.data.receiptId===receipt.id && r.data.contractId===id)
        .reduce((sum,r)=>sum+cents(r.data.grossShare),0)
      return total>used ? [{receipt,contract,total,available:total-used}] : []
    })
  })
}

export function recipients(s: Store,contract: Row,role: string) {
  if (role==='团队留存') return of(s,'departments').filter(r=>r.id===contract.team && r.status==='启用')
  const project=get(s,contract.data.projectId), matter=get(s,contract.caseId) || get(s,contract.data.adviserId)
  const ids=role==='主办' ? [project?.data.lead || matter?.data.lawyer] :
    role==='协办' ? list(project ? project.data.members : matter?.data.assistants) : []
  return of(s,'people').filter(r=>r.status==='启用' && (!contract.team || has(r.data.teams,contract.team)) && ids.includes(r.id))
}

function portion(cents:number,basisPoints:number) {
  return Math.floor(cents/10000)*basisPoints + Math.round((cents%10000)*basisPoints/10000)
}
const percent=(v:string) => /^\d{1,3}(\.\d{1,2})?$/.test(v) && Number(v)<=100
export function distributionAmounts(base:number,lines:Data[]) {
  let rateTotal=0,posted=0
  return lines.map(line=>{
    check(percent(line.rate) && Number(line.rate)>0 && percent(line.tax),'分配比例须大于零，扣项比例须为 0 至 100，最多两位小数')
    rateTotal+=Math.round(Number(line.rate)*100)
    check(rateTotal<=10000,'本次分配比例合计超过 100%')
    const subtotal=portion(base,rateTotal)
    const gross=subtotal-posted
    posted=subtotal
    check(gross>0,'每项分配金额至少为一分钱')
    const deduction = line.deduction || '0'
    check(/^\d{1,12}(?:\.\d{1,2})?$/.test(deduction) && cents(deduction)<=gross,'扣项金额不能超过本项分配额')
    const taxable = gross-cents(deduction)
    const taxAmount=portion(taxable,Math.round(Number(line.tax)*100))
    return {gross,taxAmount,net:taxable-taxAmount}
  })
}
export function distribute(s:Store,p:Row,v:Data,lines:Data[]) {
  const source=incomeSources(s,p).find(x=>x.receipt.id===v.receiptId && x.contract.id===v.contractId)
  if (!source) throw Error('该笔已核销律师费不在可分配范围')
  check(v.base===amountOf(source.available),'来源余额已变化，请重新选择')
  check(v.title?.trim() && v.title.length<=200 && lines.length>0 && lines.length<=100,'请填写分配事由和分配明细')
  const amounts=distributionAmounts(source.available,lines),seen=new Set<string>()
  for (const line of lines) {
    check(!cents(line.deduction) || line.deductionNote?.trim(),'请填写扣项依据')
    check(recipients(s,source.contract,line.shareRole).some(x=>x.id===line.beneficiary),'收款对象与该团队、案件或项目分工不符')
    check(!seen.has(line.shareRole+':'+line.beneficiary),'本次分配明细重复')
    seen.add(line.shareRole+':'+line.beneficiary)
  }
  const batch='DIST-'+recordSequence(s)
  lines.forEach((line,index)=>{
    const r=insert(s,'shares',v.title.trim(),'待付款',p,{
      batchId:batch,receiptId:source.receipt.id,contractId:source.contract.id,shareRole:line.shareRole,
      beneficiary:line.beneficiary,amount:v.base,rate:line.rate,tax:line.tax,grossShare:amountOf(amounts[index].gross),
      deduction:line.deduction || '0',deductionNote:line.deductionNote || '',taxAmount:amountOf(amounts[index].taxAmount),
      net:amountOf(amounts[index].net),note:v.note || '',
    },source.contract.caseId,source.contract.team)
    history(r,p,'确认创收分配',batch+' · '+source.receipt.id,{...r.data})
  })
}
