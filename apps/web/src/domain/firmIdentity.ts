export function hasFirmName(name?: string) {
  const clean = name?.trim()
  return !!clean && clean !== '律所'
}

// Preview the first number, not the next one. Only the database can allocate a number.
export function ruleExample(type: string, value: string, year: string) {
  const prefix = value.trim()
  switch (type) {
    case '案号': return '（' + year + '）' + prefix + '字第0001号'
    case '档号':
    case '函号': return prefix + '-' + year + '-0001'
    default: return value
  }
}
