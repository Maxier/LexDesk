import assert from 'node:assert/strict'
import { test, after } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from '../../web/node_modules/vite/dist/node/index.js'

const vite = await createServer({
  root:fileURLToPath(new URL('../../',import.meta.url)),configFile:false,
  server:{middlewareMode:true,watch:null,hmr:false,ws:false},logLevel:'error',
})
after(()=>vite.close())
const { seed } = await vite.ssrLoadModule('/web/src/demo/seed.ts')
const { personalTasks, personalApprovals, workbenchFeed } = await vite.ssrLoadModule('/mobile/src/workbench.ts')

test('工作台只列当前用户可办理的任务，区分办理、复核和补正',()=>{
  const s=seed(), p=s.rows.find(r=>r.id==='p1')
  const add=(kind,id,status,data)=>s.rows.push({kind,id,title:id,status,data,owner:p.id,history:[],date:'2026-12-01'})
  add('projects','pr','进行中',{lead:p.id})
  add('projectStages','stage','进行中',{projectId:'pr'})
  const task={projectId:'pr',stageId:'stage',assignee:p.id,reviewer:'p2'}
  add('projectWork','mine','待办理',task)
  add('projectWork','other','待复核',task)
  add('projectWork','review','待复核',{...task,assignee:'p2',reviewer:p.id})
  add('projectWork','done','已完成',task)
  const correction={id:'fix',title:'开函',status:'待补正',data:{process:'开函'}}
  const rows=personalTasks(s,p,[correction])
  assert.deepEqual(rows.filter(r=>r.row.kind==='projectWork').map(r=>r.row.id).sort(),['mine','review'])
  assert.equal(rows.find(r=>r.row.id==='fix').page,'initiated')
  s.rows.find(r=>r.id==='pr').status='已结项'
  assert.equal(personalTasks(s,p,[]).some(r=>r.row.kind==='projectWork'),false)
})

test('我的审批按期限列出待审任务，追加本人在审申请，排除重复、补正及已结束的申请',()=>{
  const row=(id,status,due)=>({id,status,data:{due}})
  const early=row('a','审批中','2026-12-20'), late=row('b','审批中','2026-12-23')
  const mine=row('c','审批中','2026-12-19')
  const pending=[late,early]
  const entries=personalApprovals(pending,[early,mine,row('d','待补正'),row('e','已通过')])
  assert.deepEqual(entries.map(x=>[x.row.id,x.page]),[['a','pending'],['b','pending'],['c','initiated']])
  assert.deepEqual(pending,[late,early])
})

test('工作台直接混排日程、待办与审批，保留每项的详情入口和已过时段的日程',()=>{
  const today='2026-12-23'
  const event=(id,time,endTime,type)=>({id,kind:'calendar',data:{time,endTime,type,place:'第一法庭'}})
  const agenda=[event('past','08:00','08:30','会议'),event('court','09:30','11:00','开庭'),event('visit','16:00','17:00','客户拜访')]
  const review={page:'pending',label:'待我审批',row:{id:'review',data:{due:today+' 14:00'}}}
  const task={page:'projectTasks',office:'projects',row:{id:'task',data:{due:today}}}
  const feed=workbenchFeed([task],[review],agenda,today,'10:30')
  assert.deepEqual(feed.map(e=>e.item.row.id),['court','review','visit','task','past'])
  assert.deepEqual(feed.map(e=>e.item.page),['calendar','pending','calendar','projectTasks','calendar'])
  assert.match(feed[0].detail,/09:30.*11:00.*第一法庭/)
  assert.equal(feed[0].item.label,'进行中')
  assert.equal(feed[3].item.office,'projects')
  assert.equal(feed[4].item.label,'已过时段')
  assert.deepEqual(workbenchFeed([],[],[],today,'10:30'),[])
})
