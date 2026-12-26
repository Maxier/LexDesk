import assert from 'node:assert/strict'
import { test, after } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from '../../web/node_modules/vite/dist/node/index.js'

const vite = await createServer({
  root: fileURLToPath(new URL('../../',import.meta.url)), configFile:false,
  server:{ middlewareMode:true,watch:null,hmr:false,ws:false },logLevel:'error',
})
after(()=>vite.close())
const { deadlineGroup, byDeadline, deadlineLabel } = await vite.ssrLoadModule('/web/src/domain/deadlines.ts')
const { moveMonth, workdayAgenda, caseNumber } =
  await vite.ssrLoadModule('/mobile/src/universe.ts')

test('月历切换以月为单位，遇到较短月份时停在最后一天',()=>{
  assert.equal(moveMonth('2026-12-15',1),'2027-01-15')
  assert.equal(moveMonth('2026-01-31',1),'2026-02-28')
  assert.equal(moveMonth('2024-03-31',-1),'2024-02-29')
  assert.equal(moveMonth('2026-01-15',-1),'2025-12-15')
})

test('审批期限精确到分钟，只填日期的当天不算逾期',()=>{
  const today='2026-12-15'
  assert.equal(deadlineGroup(today+' 10:00',today,'09:59'),'今日截止')
  assert.equal(deadlineGroup(today+'T10:00',today,'10:00'),'已逾期')
  assert.equal(deadlineGroup(today+'T10:00',today,'16:15'),'已逾期')
  assert.equal(deadlineGroup(today+' 17:00',today,'16:15'),'今日截止')
  assert.equal(deadlineGroup(today,today,'23:59'),'今日截止')
  assert.equal(deadlineGroup(today,'2026-12-16','00:00'),'已逾期')
  assert.equal(deadlineGroup(undefined,today,'10:30'),'未设期限')
  assert.equal(deadlineGroup('2026-12-16',today,'16:15'),'之后截止')
  assert.equal(deadlineLabel(today+' 10:00',today,'16:15'),'已逾期 · 10:00')
  assert.equal(deadlineLabel(today,today,'16:15'),'今日截止')
  const dates = [undefined,today,today+' 17:00','2026-12-16',today+'T10:00','2026-12-14']
  assert.deepEqual(dates.map(due=>({data:{due}})).sort(byDeadline).map(r=>r.data.due),
    ['2026-12-14',today+'T10:00',today+' 17:00',today,'2026-12-16',undefined])
})

test('工作日显示当前或下一场，过时的截止事项仍可见，日历原序不变',()=>{
  const rows = [['09:00','10:00','开庭'],['14:00','14:30','截止'],['16:30','17:00','会谈'],['17:30','','举证期限']]
    .map(([time,endTime,type])=>({data:{time,endTime,type}}))
  const pm=workdayAgenda(rows,'16:15')
  assert.equal(pm.next,rows[2])
  assert.deepEqual(pm.visible,[rows[2],rows[1],rows[3]])
  assert.deepEqual(pm.past,[rows[0]])
  assert.equal(workdayAgenda(rows,'16:40').next,rows[2])
  assert.deepEqual(workdayAgenda(rows,'18:00').visible,[rows[1],rows[3]])
  assert.deepEqual(workdayAgenda(rows,'08:00').visible,rows)
  assert.deepEqual(workdayAgenda([],'10:00').visible,[])
})

test('案件编号保留前导零和自定义格式',()=>{
  assert.equal(caseNumber({data:{caseNo:'（2026）民字第031号'}}),'2026  /  民字第 031 号')
  assert.equal(caseNumber({data:{caseNo:'顾问-2027-A'}}),'顾问-2027-A')
})
