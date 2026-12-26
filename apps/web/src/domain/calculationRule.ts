export const calculatorNames=['律师费','诉讼费','仲裁费','工伤赔偿','交通赔偿','贷款利息']
export const parameterHelp:Record<string,string>={
  诉讼费:'财产案件费率，每行填写一档“累计上限 费率百分数”，最后一档上限填 *。起算点为 10000 元。',
  仲裁费:'商事仲裁受理费率，每行填写一档“累计上限 费率百分数”，最后一档上限填 *。起算点为 1000 元。',
  工伤赔偿:'分三行填写月数。第一行为一至十级伤残补助，第二、三行分别为五至十级医疗和就业补助。数值用空格分隔。',
  交通赔偿:'每行填写“标准年度 年度收入基数”，例如年度与金额以空格分隔。',
}
export function calculationParameters(kind:string, text=''):number[][] {
  if (!text.trim()) return []
  if (!parameterHelp[kind]) throw Error('本工具的金额和利率在测算时填写')
  const rows=text.trim().split(/\r?\n/).map(line=>line.trim().split(/[\s，,]+/).map(v=>{
    if (v==='*') return Infinity
    if (!/^\d+(\.\d+)?$/.test(v) || !Number.isFinite(Number(v))) throw Error('标准参数须为非负数')
    return Number(v)
  }))
  if (rows.length>100) throw Error('标准参数最多 100 行')
  if (kind==='工伤赔偿') {
    if (rows.length!==3 || rows.some((r,i)=>r.length!==[10,6,6][i] || r.some(n=>!Number.isFinite(n)))) throw Error(parameterHelp[kind])
  } else if (kind==='交通赔偿') {
    if (rows.some(r=>r.length!==2 || !Number.isInteger(r[0]) || r[0]<1900 || r[0]>2200 || !Number.isFinite(r[1]) || !r[1]) || new Set(rows.map(r=>r[0])).size!==rows.length) throw Error(parameterHelp[kind])
  } else if (rows.at(-1)?.[0]!==Infinity || rows.some((r,i)=>r.length!==2 || r[0]<=(i?rows[i-1][0]:kind==='诉讼费'?10000:1000) || r[1]>100)) throw Error(parameterHelp[kind])
  return rows
}
