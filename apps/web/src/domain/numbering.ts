import type { Store } from './catalog'

export type NumberConfig = {
  code: string
  yearFormat: 'YYYY' | 'YY'
  width: number
  start: number
  reset: 'yearly' | 'continuous'
  pattern: string
}

export const intakeScopes = ['民事受案', '刑事受案', '行政受案']
export const letterScopes = ['民事公函', '刑事公函']
export const isNumberRule = (type:string) => ['案号', '函号', '档号'].includes(type)
export const isSpecialNumber = (type:string, scope:string) =>
  (type === '案号' && intakeScopes.includes(scope)) || (type === '函号' && letterScopes.includes(scope))

export function defaultNumberConfig(type:string, scope = '全所'): NumberConfig {
  const special = isSpecialNumber(type, scope)
  const code = special ? scope[0] + (type === '案号' ? '代' : '') : ''
  const pattern = type === '案号'
    ? '（{年份}）{律所前缀}' + (special ? '{业务代字}' : '') + '字第{流水号}号'
    : special ? '{律所前缀}{业务代字}字（{年份}）第{流水号}号' : '{律所前缀}-{年份}-{流水号}'
  return { code, yearFormat:'YYYY', width:special ? 3 : 4, start:1, reset:'yearly', pattern }
}

const unsafe = /[\x00-\x1f\\/:*?"<>|]/
const token = /\{(年份|律所前缀|业务代字|流水号)\}/g
export function numberRuleError(prefix:string, config:NumberConfig): string {
  if (!prefix?.trim() || prefix.trim().length > 48 || unsafe.test(prefix) || /[{}]/.test(prefix))
    return '编号前缀须为 1 至 48 个字符，不可包含占位符或文件名非法字符'
  if (!config || typeof config.code !== 'string' || !/^[\u4e00-\u9fffA-Za-z0-9]{0,24}$/.test(config.code))
    return '编号业务代字最多 24 个汉字、英文字母或数字'
  if (!['YYYY','YY'].includes(config.yearFormat) || !['yearly','continuous'].includes(config.reset))
    return '请选择编号年份格式和重置周期'
  if (!Number.isInteger(config.width) || config.width < 1 || config.width > 10) return '流水号位数须为 1 至 10 的整数'
  if (!Number.isInteger(config.start) || config.start < 1 || config.start > 999999999) return '起始流水号须为 1 至 999999999 的整数'
  const { pattern } = config
  if (typeof pattern !== 'string' || !pattern || pattern !== pattern.trim() || pattern.length > 96 || unsafe.test(pattern))
    return '编号格式须为 1 至 96 个字符，不可有首尾空格或文件名非法字符'
  if (/[{}]/.test(pattern.replace(token,''))) return '编号格式含有不支持的占位符'
  for (const [key, required] of [['律所前缀',true],['流水号',true],['年份',config.reset==='yearly'],['业务代字',!!config.code]] as const) {
    const count = pattern.split('{'+key+'}').length-1
    if (required && !count) return '编号格式需要包含 {' + key + '}'
    if (count > 1) return '编号格式中的 {' + key + '} 只能出现一次'
  }
  return ''
}

export function parseNumberConfig(type:string, scope:string, parameters?:string): NumberConfig {
  if (!parameters?.trim()) return defaultNumberConfig(type,scope)
  let config: NumberConfig
  try { config = JSON.parse(parameters) } catch { throw Error('编号设置无效，请重新配置') }
  const error = numberRuleError('律',config)
  if (error) throw Error(error)
  return config
}

export function formatNumber(prefix:string, config:NumberConfig, year:string, serial = config.start): string {
  const parts: Record<string,string> = {
    '律所前缀':prefix.trim(), '业务代字':config.code, '年份':config.yearFormat==='YY' ? year.slice(-2) : year,
    '流水号':String(serial).padStart(config.width,'0'),
  }
  return config.pattern.replace(token, (_, key:string) => parts[key])
}

// Local demo only. In live workspaces PostgreSQL reserves the final string in the issuing transaction.
export function demoNumber(s: Store, category:string, prefix:string, config:NumberConfig, year:string) {
  const series = category.startsWith('intake:') ? (s.intakeSerials ||= {}) : (s.numberSerials ||= {})
  const period = config.reset === 'yearly' ? year : '*'
  const key = category + ':' + period
  const used = new Set(s.retiredIntakeNos)
  let last = Math.max(series[key] || 0, config.start - 1)
  const [before,after] = config.pattern.split('{流水号}').map(pattern=>formatNumber(prefix,{...config,pattern},year))
  for (const row of s.rows) {
    const d = row.data
    for (const value of [d.intakeNo,d.caseNo,d.letterNo,d.issuedNo,d.archiveNo,d.oldNo]) {
      if (!value) continue
      used.add(value)
      // Recover counters for old demo data that predates configurable series.
      if (series[key] === undefined && value.startsWith(before) && value.endsWith(after)) {
        const digits = value.slice(before.length,value.length-after.length)
        if (/^\d{1,12}$/.test(digits)) last = Math.max(last,Number(digits))
      }
    }
  }
  if (category.startsWith('intake:') && period !== '*') {
    const legacy = '（' + year + '）'
    for (const [oldKey,n] of Object.entries(s.intakeSerials || {}))
      if (oldKey === legacy+category.slice(7) || (oldKey.startsWith(legacy) && oldKey.endsWith(category.slice(7)+'字第')))
        last = Math.max(last,n)
  }
  let result: string
  do { result = formatNumber(prefix,config,year,++last) } while (used.has(result))
  series[key] = last
  return result
}
