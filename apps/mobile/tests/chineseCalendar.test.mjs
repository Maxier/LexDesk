import assert from 'node:assert/strict'
import test from 'node:test'
import { chineseDate } from '../src/chineseCalendar.ts'

test('农历节日、月首和节气使用对应的公历日期', () => {
  assert.equal(chineseDate('2026-12-10').fullLunar, '农历冬月初二')
  assert.equal(chineseDate('2026-12-09').caption, '冬月')
  assert.equal(chineseDate('2026-12-07').caption, '大雪')
  assert.equal(chineseDate('2026-02-16').caption, '除夕')
  assert.equal(chineseDate('2026-02-17').caption, '春节')
  assert.equal(chineseDate('2027-06-09').caption, '端午节')
  assert.equal(chineseDate('2026-09-25').caption, '中秋节')
  assert.equal(chineseDate('2009-06-27').fullLunar, '农历闰五月初五')
  assert.deepEqual(chineseDate('2009-06-27').festivals, [])
})

test('调休补班和放假根据年度通知，普通周末及未收录年份没有班休标记', () => {
  assert.equal(chineseDate('2026-10-10').duty, '班')
  assert.equal(chineseDate('2027-02-14').dutyLabel, '调休补班')
  assert.equal(chineseDate('2027-02-13').duty, '休')
  assert.equal(chineseDate('2026-12-12').duty, '')
  assert.equal(chineseDate('2028-10-01').duty, '')
  assert.equal(chineseDate('2028-10-01').caption, '国庆节')
})
