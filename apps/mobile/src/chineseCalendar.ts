import solarLunar from 'solarlunar'

// 国务院办公厅年度放假安排。仅标记正式通知列出的放假和补班日期。
// 2026: https://www.beijing.gov.cn/zhengce/zhengcefagui/202511/t20251104_4258873.html
// 2027: https://www.forestry.gov.cn/lyj/1/szxx/20261105/695102.html
const breaks: [string, string, string][] = [
  ['2026-01-01','2026-01-03','元旦'], ['2026-02-15','2026-02-23','春节'],
  ['2026-04-04','2026-04-06','清明'], ['2026-05-01','2026-05-05','劳动节'],
  ['2026-06-19','2026-06-21','端午'], ['2026-09-25','2026-09-27','中秋'],
  ['2026-10-01','2026-10-07','国庆'],
  ['2027-01-01','2027-01-03','元旦'], ['2027-02-05','2027-02-13','春节'],
  ['2027-04-03','2027-04-05','清明'], ['2027-05-01','2027-05-05','劳动节'],
  ['2027-06-09','2027-06-09','端午'], ['2027-09-15','2027-09-15','中秋'],
  ['2027-10-01','2027-10-07','国庆'],
]
const workdays = new Set([
  '2026-01-04','2026-02-14','2026-02-28','2026-05-09','2026-09-20','2026-10-10',
  '2027-01-31','2027-02-14','2027-05-08','2027-09-26','2027-10-09',
])
const fixedFestivals: Record<string,string> = {'01-01':'元旦','05-01':'劳动节','10-01':'国庆节'}
const lunarFestivals: Record<string,string> = {
  '1-1':'春节','1-15':'元宵节','5-5':'端午节','7-7':'七夕','8-15':'中秋节','9-9':'重阳节','12-8':'腊八节',
}

export function chineseDate(date: string) {
  const [year, month, day] = date.split('-').map(Number)
  const lunar = solarLunar.solar2lunar(year,month,day)
  const holiday = breaks.find(([start,end]) => date >= start && date <= end)
  const duty = holiday ? '休' : workdays.has(date) ? '班' : ''
  const dutyLabel = holiday ? holiday[2]+'假期' : duty ? '调休补班' : ''
  const festivals = [fixedFestivals[date.slice(5)]]
  if (lunar !== -1) {
    if (!lunar.isLeap) festivals.push(lunarFestivals[lunar.lMonth+'-'+lunar.lDay])
    if (lunar.lMonth === 12 && lunar.lDay >= 29) {
      const tomorrow = new Date(year,month-1,day+1,12)
      const next = solarLunar.solar2lunar(tomorrow.getFullYear(),tomorrow.getMonth()+1,tomorrow.getDate())
      if (next !== -1 && next.lYear !== lunar.lYear) festivals.push('除夕')
    }
    if (lunar.isTerm) festivals.push(lunar.term)
  }
  const names = festivals.filter(Boolean)
  const fullLunar = lunar === -1 ? '' : '农历'+lunar.monthCn+lunar.dayCn
  const caption = names[0] || (lunar === -1 ? '' : lunar.lDay === 1 ? lunar.monthCn : lunar.dayCn)
  return { caption, fullLunar, festivals:names, duty, dutyLabel }
}
