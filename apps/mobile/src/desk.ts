import type { Row } from '../../web/src/domain/catalog'
import { occursOn } from './office'

export const glyph = (key: string) => '/static/oa/' + key + '.png'
export const officeGlyph = (key: string) => '/static/office/' + (key === 'seals' ? 'launch' : key === 'opinions' ? 'projects' : key) + '.png'
export const shortDay = (date: string) => Number(date.slice(5, 7)) + '月' + Number(date.slice(8, 10)) + '日'
export const caseTitle = (r: Row) => r.data.secret === '密案' ? '保密案件' : r.title

export function shiftDay(date: string, count: number) {
  const d = new Date(date + 'T12:00:00')
  d.setDate(d.getDate() + count)
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')
}

export function weekOf(date: string) {
  const offset = (new Date(date + 'T12:00:00').getDay() + 6) % 7
  return Array.from('一二三四五六日', (weekday, i) => ({ weekday, date: shiftDay(date, i - offset) }))
}

export function firstOfMonth(date: string, offset = 0) {
  const [year, month] = date.split('-').map(Number)
  const first = new Date(year,month-1+offset,1,12)
  return first.getFullYear()+'-'+String(first.getMonth()+1).padStart(2,'0')+'-01'
}

export function weeksOfMonth(date: string) {
  const end = firstOfMonth(date,1)
  const weeks = []
  let week = weekOf(firstOfMonth(date))
  while (week[0].date < end) {
    weeks.push(week)
    week = weekOf(shiftDay(week[0].date,7))
  }
  return weeks
}

export function appointments(rows: Row[], date: string) {
  return rows.filter(r => r.status === '已安排' && occursOn(r, date)).sort((a,b) => (a.data.time || '').localeCompare(b.data.time || ''))
}

export function conflicts(rows: Row[]) {
  const pairs: {first: Row; second: Row}[] = []
  for (let i = 0; i < rows.length; i++) {
    for (const second of rows.slice(i+1)) {
      const first = rows[i]
      if (!first.data.time || !first.data.endTime || !second.data.time || !second.data.endTime) continue
      if (second.data.time >= first.data.endTime) break
      if (second.data.endTime > first.data.time) pairs.push({ first, second })
    }
  }
  return pairs
}
