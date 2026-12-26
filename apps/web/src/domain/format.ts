export function day(offset = 0) {
  const d = new Date()
  d.setDate(d.getDate() + offset)
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-')
}
// 不同运行时的 sv-SE 日期与时间之间可能含逗号，固定业务时间格式。
export function stamp() {
  const d = new Date()
  const two = (v:number) => String(v).padStart(2, '0')
  return d.getFullYear()+'-'+two(d.getMonth()+1)+'-'+two(d.getDate())+' '+two(d.getHours())+':'+two(d.getMinutes())+':'+two(d.getSeconds())
}
export const localStamp = (value:string) => value.replace(/^(\d{4}-\d{2}-\d{2})(?:,\s*|T|\s+)/,'$1 ')
const moneyOptions = { minimumFractionDigits: 2, maximumFractionDigits: 2 }
const amountFormat = typeof Intl !== 'undefined' && Intl.NumberFormat ? new Intl.NumberFormat('zh-CN', moneyOptions) : undefined
export const money = (v: number | string) =>
  amountFormat?.format(Number(v || 0)) ?? Number(v || 0).toLocaleString('zh-CN', moneyOptions)
export const cents = (v: string | number = '0') => Math.round(Number(v || 0) * 100)
export const amountOf = (n: number) => (n / 100).toFixed(2)
