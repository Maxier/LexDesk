import { join, list, type Data, type Row, type Store } from './catalog'
import { amountOf, cents, day, stamp } from './format'

export const isTermination = (r?:Row) => r?.kind==='closing' && r.data.type==='解除委托'
export const needsConflictCheck = (r?:Row) => !!r && (['intake','opinions','seals'].includes(r.kind) || (r.kind==='letters' && r.data.type==='律师函'))
export const activeAdviser = (a:Row|undefined) => !!a && a.kind==='advisers' && !['已删除','已终止','已解除','已到期','停用'].includes(a.status) &&
  a.data.start<=day() && day()<=a.data.end
export const settlementFields = ['financeReceived','refundDue','refundPaid','refundVoucher','financeNote'] as const
export const settlementKeys = [...settlementFields,'financeCheckedBy','financeCheckedAt']
export function clearSettlement(d:Data) {
  for(const k of settlementKeys) delete d[k]
}
export function financeReview(values:Data,person:string,posted:number){
  const amounts=settlementFields.slice(0,3).map(k=>{
    const value=values[k]?.trim()
    if(!value||!/^\d{1,12}(?:\.\d{1,2})?$/.test(value))throw Error('请核对实收、应退和已退律师费，未发生请填 0')
    return cents(value)
  })
  const [received,due,paid]=amounts
  if(received<posted)throw Error('实收金额不能少于本案已核销律师费')
  if(due>received||paid!==due)throw Error('请核对退款，应退不能超过实收，实退应与应退相符')
  const refundVoucher=values.refundVoucher?.trim()||'',financeNote=values.financeNote?.trim()||''
  if(received!==posted&&!financeNote)throw Error('实收与系统核销不一致，请填写差异说明')
  if(paid&&!refundVoucher)throw Error('请先实际退款并登记退款凭证号')
  if(refundVoucher.length>160||financeNote.length>2000)throw Error('核对说明或凭证号过长')
  return {financeReceived:amountOf(received),refundDue:amountOf(due),refundPaid:amountOf(paid),
    refundVoucher,financeNote,financeCheckedBy:person,financeCheckedAt:stamp()}
}

// Resolve related subjects for the check without copying restricted matter details to the form.
export function conflictProbe(s:Store,row:Row):Row {
  if(row.kind==='intake')return row
  const find=(id:string)=>id?s.rows.find(x=>x.id===id&&x.status!=='已删除'):undefined
  const matter=find(row.caseId), d=row.data, adviser=find(d.adviserId)
  const party=(id:string)=>find(id)?.title || ''
  const names=(...values:string[])=>join(values.flatMap(v=>list(v)).map(v=>v.trim()).filter(Boolean))
  const client=names(matter?.data.client||'',party(d.client),party(adviser?.data.client||''),d.representedName,d.party)
  const other=names(matter?.data.opponent||'',d.opposingName)
  return {...row,id:matter?.id||row.id,data:{
    client,defendant:matter?.data.defendant||'', counterparty:matter?.data.counterparty||'',
    opponent:other||(!client?d.recipient:'')
  }}
}
export const financePending=(row?:Row)=>isTermination(row)&&!row?.data.financeCheckedBy
export const depositPending=(row?:Row)=>row?.kind==='letters'&&row.data.letterDeposit==='待核押'&&!row.data.depositCheckedBy
