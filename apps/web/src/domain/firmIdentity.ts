import { formatNumber, isNumberRule, parseNumberConfig } from './numbering'

export function hasFirmName(name?: string) {
  const clean = name?.trim()
  return !!clean && clean !== '律所'
}

// Preview the first number, not the next one. Only the database can allocate a number.
export function ruleExample(type: string, value: string, year: string, scope='全所', parameters?:string) {
  if (!isNumberRule(type)) return value
  return formatNumber(value,parseNumberConfig(type,scope,parameters),year)
}
