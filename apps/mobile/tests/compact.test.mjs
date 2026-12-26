import assert from 'node:assert/strict'
import { test, after } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from '../../web/node_modules/vite/dist/node/index.js'

const vite = await createServer({
  root: fileURLToPath(new URL('../../', import.meta.url)),
  configFile: false, server: { middlewareMode:true, watch:null, hmr:false,ws:false }, logLevel:'error',
})
after(() => vite.close())
const { nextEvents, appointmentDate, countdown, approvalInfo } = await vite.ssrLoadModule('/mobile/src/compact.ts')
const event = (day,time,repeat='') => ({status:'已安排', data:{day,time,repeat}})

test('首页按下一次实际发生时间排序，跳过过期或已取消的日程', () => {
  const rows = [
    event('2026-12-24','09:00','每周'), event('2026-12-31','09:30'),
    event('2026-12-31','09:00'), event('2027-01-01','08:30'),
    {...event('2026-12-31','09:26'),status:'已取消'},
  ]
  assert.deepEqual(nextEvents(rows,'2026-12-31','09:25').map(x=>x.at),
    ['2026-12-31 09:30','2027-01-01 08:30','2027-01-07 09:00'])
  assert.equal(appointmentDate('2027-01-01','2026-12-31'),'明天')
  assert.equal(countdown('10:30','09:41'),'49 分钟后')
  assert.equal(countdown('10:30','10:30'),'现在')
})

test('审批摘要读取提交时的印章及份数，仅待办提示到期状态', () => {
  const task = { kind:'tasks', date:'2026-12-14', owner:'p', data:{
    source:'a', process:'用印申请', due:'2026-12-14 10:00',
    snapshot:JSON.stringify({seal:'公章',copies:'2'}),
  }}
  const s = { rows:[{kind:'people',id:'p',title:'张律师'},{id:'a',kind:'seals',data:{seal:'其他',copies:'4'}}] }
  const view = approvalInfo(s,task,'2026-12-15',true,'09:00')
  assert.equal(view.applicant,'张律师')
  assert.equal(view.summary,'公章 · 2 份')
  assert.equal(view.time,'已逾期 · 12/14 10:00')
  assert.ok(view.urgent)
  assert.equal(approvalInfo(s,task,'2026-12-15',false,'09:00').time,'昨天')
})
