export function day(offset = 0) {
  const d = new Date()
  d.setDate(d.getDate() + offset)
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-')
}
export const stamp = () => new Date().toLocaleString('sv-SE')
export const money = (v: number | string) =>
  Number(v || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const cents = (v: string | number = '0') => Math.round(Number(v || 0) * 100)
export const amountOf = (n: number) => (n / 100).toFixed(2)
