import assert from 'node:assert/strict'
import {after, test} from 'node:test'
import {fileURLToPath} from 'node:url'
import {createServer} from '../apps/web/node_modules/vite/dist/node/index.js'

const vite = await createServer({
  root:fileURLToPath(new URL('../apps/web/',import.meta.url)),
  configFile:false, server:{middlewareMode:true,watch:null,hmr:false}, logLevel:'error',
})
after(()=>vite.close())
const {caseTimelines,filterCases,timelineRecord,historicalForm,timelineNodes,timelineTypes} = await vite.ssrLoadModule('/src/domain/caseTimeline.ts')
const {view} = await vite.ssrLoadModule('/src/domain/workspace.ts')

const menus='cases、intake、calendar、receipts、deposits、letters、handled、initiated、files、closing、archives'
const row=(kind,id,data={},props={})=>({
  kind,id,title:id,date:'2026-01-01',status:'办理中',owner:'other',caseId:'',team:'',history:[],data,...props,
})
const event=(action,actor,at,snapshot)=>({action,actor,at:'2026-01-02 '+at,by:actor,note:'',snapshot})
function read(rows,permissions=menus,scope='本人'){
  const me=row('people','me',{roles:'lawyer'},{status:'启用'})
  const role=row('roles','lawyer',{menus:permissions,scope},{status:'启用'})
  return caseTimelines({serial:1,version:1,rows:[me,role,...rows]},me,'2026-01-05 09:00')
}

test('个人身份按申请、承办协办、实际审批区分，不依赖团队或全所可见范围',()=>{
  const rows=[
    row('intake','own',{caseNo:'A100'},{owner:'me'}),
    row('intake','assistant',{assistants:'person、me'}),
    row('intake','lead',{lawyer:'me'}),
    row('intake','other',{assistants:'me2'}),
    row('intake','deleted',{lawyer:'me'},{status:'已删除'}),
    row('intake','private',{lawyer:'me'},{status:'草稿'}),
    row('tasks','pending',{source:'other',process:'受案',candidateIds:'me',engine:'flowable'},{status:'审批中'}),
  ]
  for(const scope of ['本人','全所']){
    const lines=read(rows,menus,scope)
    assert.deepEqual(filterCases(lines,'我申请的','a100','办理中').map(c=>c.id),['own'])
    assert.deepEqual(filterCases(lines,'我参与的','','').map(c=>c.id),['assistant','lead'])
    assert.equal(filterCases(lines,'我审批过的','','').length,0)
    assert.equal(lines.length,3)
  }
  assert.deepEqual(read(rows,'home、messages'),[])
})

test('仅审批权限看不到密案的台账、押金或其他事项，也不从被裁剪的审批记录还原案件',()=>{
  const task=row('tasks','decision',{source:'secret',process:'受案'},{
    title:'审批单',history:[event('通过','me','10:00')],
  })
  const lines=read([
    row('intake','secret',{caseNo:'C100',secret:'密案',lawyer:'other'}),
    row('cashDeposits','cash',{amount:'12345'},{caseId:'secret'}),task,
  ],menus,'全所')
  assert.equal(lines.length,1)
  assert.equal(lines[0].limited,true)
  assert.equal(lines[0].number,'')
  assert.deepEqual(lines[0].relations,['我审批过的'])
  assert.deepEqual(lines[0].events.map(e=>e.rowId),['decision'])
  const past=read([{...task,caseId:'',data:{process:'受案',historical:'1'}}],'handled')
  assert.equal(past[0].limited,true)
  assert.equal(past[0].events[0].rowId,'decision')
})

test('同案多函逐份打开，押金按到账分摊或单独登记的来源显示，保留财务权限',()=>{
  const rows=[
    row('intake','case',{caseNo:'A101',lawyer:'me',approved:'2026-01-03'}),
    row('receipts','bill',{amount:'12000',day:'2026-01-02',allocations:JSON.stringify([
      {contract:'contract',date:'2026-01-04',deposit:'500',fee:'11500'},
    ])},{caseId:'case'}),
    row('cashDeposits','deposit',{amount:'300',depositType:'归档保证金'},{caseId:'case'}),
    ...['first','second'].map(id=>row('letters',id,{type:'公函'},{caseId:'case',status:'已签发'})),
  ]
  const [{events}]=read(rows)
  const deposit=events.filter(e=>e.title.includes('公函押金'))
  assert.equal(deposit.length,1)
  assert.equal(deposit[0].rowId,'bill')
  assert.match(deposit[0].amount,/^¥500/)
  assert.equal(deposit[0].date,'2026-01-04')
  assert.equal(events.find(e=>e.title.includes('归档保证金')).rowId,'deposit')
  assert.equal(events.find(e=>e.title==='受案审批通过').date,'2026-01-03')
  assert.deepEqual(events.filter(e=>e.title.includes('已签发')).map(e=>e.rowId),['first','second'])
  assert.ok(read(rows,'cases、letters')[0].events.every(e=>e.category!=='财务'))
})

test('来源与审批流水去重，退补重提后打开旧节点只能看到该轮表单',()=>{
  const first={title:'原表单',client:'原委托人'}, second={title:'新表单',client:'新委托人'}
  const task=row('tasks','task',{source:'case',process:'受案',snapshot:JSON.stringify(second)},{
    history:[event('提交','other','10:00',first),event('退补','me','11:00'),
      event('补正重提','other','13:00',second),event('通过','me','15:00')],
  })
  const record=row('intake','case',{lawyer:'me',approved:'2026-01-02'},{
    history:task.history.map(h=>({...h,action:h.action==='提交'?'提交审批':h.action})),
  })
  const [{events,relations}]=read([record,task])
  assert.deepEqual(relations,['我参与的','我审批过的'])
  assert.deepEqual(events.map(e=>e.time),['15:00','13:00','11:00','10:00'])
  assert.ok(events.every(e=>e.rowId==='task'))
  const old=timelineRecord(task,events[2].key)
  assert.equal(old.history.length,2)
  assert.equal(old.data.source,undefined)
  assert.deepEqual(historicalForm(old).data,first)
  assert.doesNotMatch(JSON.stringify(old),/新委托人/)
  assert.equal(timelineRecord(task,events[0].key),task)
  assert.equal(task.history.length,4)
})

test('本机历史时间含逗号，同分钟的交接、核验、退押与归还按秒排序且不重复完结',()=>{
  const history=(action,seconds)=>({...event(action,'me',''),at:'2026-01-02, 10:36:'+seconds})
  const finish=history('财务完结归档','47')
  const rows=[
    row('intake','case',{caseNo:'A101',lawyer:'me'},{history:[finish]}),
    row('loans','loan',{}, {caseId:'case',history:[history('归还','59')]}),
    row('archives','archive',{}, {caseId:'case',status:'已归档',history:[
      history('确认收到纸质材料','09'),history('确认档案与领导签字','35'),finish]}),
    row('deposits','refund',{archiveId:'archive',amount:'500.00',depositType:'公函押金',paidDay:'2026-01-02'},
      {caseId:'case',status:'已退款',history:[history('新建','47')]}),
  ]
  const entries=read(rows,menus+'、loans')[0].events.filter(e=>e.time)
  assert.deepEqual(entries.map(e=>e.title),['借阅已归还','财务完结归档','已退还公函押金','档案与领导签字已核验','行政已接收纸质材料'])
  assert.equal(entries[1].rowId,'archive')
  assert.equal(entries[2].amount,'¥500.00')
  assert.ok(entries.every(e=>e.time==='10:36'))
  assert.ok(read(rows,'cases、archives')[0].events.every(e=>e.rowId!=='refund'))
})

test('付款失败只记录尝试，核对后重付不重复显示付款金额',()=>{
  const rows=[
    row('intake','case',{caseNo:'A101',lawyer:'me'}),
    row('expenses','cost',{amount:'60.00'},{caseId:'case',status:'已付款',
      history:[event('付款失败','me','10:40:12'),event('登记付款','me','10:40:13')]}),
  ]
  const events=read(rows,menus+'、expenses')[0].events.filter(e=>e.rowId==='cost')
  assert.deepEqual(events.map(e=>e.amount),['¥60.00',undefined])
})

test('流程通过、借阅归还在同一秒时按办理顺序倒序展示',()=>{
  const through=event('通过','me','10:40:12')
  const rows=[
    row('intake','case',{caseNo:'A101',lawyer:'me'}),
    row('tasks','task',{source:'loan',process:'借阅'},{caseId:'case',history:[event('提交','me','10:40:12'),through]}),
    row('loans','loan',{}, {caseId:'case',history:[through,event('归还','me','10:40:12')]}),
  ]
  const line=read(rows,menus+'、loans')[0]
  assert.deepEqual(line.events.filter(e=>e.time).map(e=>e.title),['借阅已归还','借阅审批通过','提交借阅申请'])
})

test('仅同案同合同的解除终审可改变合同展示，原始合同金额与状态保留',()=>{
  const me=row('people','me',{roles:'lawyer'},{status:'启用'})
  const role=row('roles','lawyer',{menus:'cases、contracts、closing',scope:'全所'},{status:'启用'})
  const contract=row('contracts','contract',{amount:'2200'},{caseId:'case',status:'履行中'})
  const termination=row('closing','close',{type:'解除委托',contract:'contract'},{caseId:'case',status:'审批中'})
  const s={serial:1,version:1,rows:[me,role,row('intake','case',{lawyer:'me',caseNo:'003'}),contract,termination]}
  const status=()=>view(s,me.id,[]).rows.find(r=>r.id===contract.id).status
  assert.equal(status(),'履行中')
  termination.status='已办结'
  assert.equal(status(),'已解除')
  assert.equal(contract.status,'履行中')
  assert.equal(contract.data.amount,'2200')
  termination.caseId='other'
  assert.equal(status(),'履行中')
})

test('开庭安排不等同于实际出庭，取消日程不会占用下一项提醒',()=>{
  const rows=[row('intake','case',{lawyer:'me'}),
    ...['08:00','09:30','11:00','16:00'].map((time,i)=>row('calendar',time,
      {person:'me',day:'2026-01-05',time,type:'开庭'},{caseId:'case',status:i===1?'已取消':'已安排'}))]
  const [line]=read(rows)
  assert.equal(line.next.time,'11:00')
  assert.ok(line.events.some(e=>e.title.includes('已取消')))
  assert.ok(line.events.every(e=>!e.title.includes('已出庭')))
})

test('使用后端工作区裁剪后的数据，上一轮审批人只能读取自己的审批轮次',()=>{
  const me=row('people','me',{roles:'reviewer'},{status:'启用'})
  const role=row('roles','reviewer',{menus:'handled',scope:'本人'},{status:'启用'})
  const original=row('intake','secret',{caseNo:'内部案号',secret:'密案'},{title:'重提后的标题'})
  const task=row('tasks','review',{source:'secret',process:'受案',engine:'flowable'},{
    caseId:'secret',status:'已通过',history:[
      event('提交','other','08:00',{title:'第一轮',client:'第一轮委托人'}),
      event('退补','me','09:00'),
      event('提交','other','10:00',{title:'重提后的标题'}),
      event('通过','another','11:00'),
    ],
  })
  const scoped=view({serial:1,version:1,rows:[me,role,original,task]},me.id,[])
  const [line]=caseTimelines(scoped,me)
  assert.deepEqual(line.relations,['我审批过的'])
  assert.equal(line.limited,true)
  assert.deepEqual(line.events.map(e=>e.time),['09:00','08:00'])
  const detail=timelineRecord(scoped.rows.find(r=>r.id==='review'),line.events[0].key)
  assert.equal(historicalForm(detail).data.client,'第一轮委托人')
  assert.doesNotMatch(JSON.stringify({line,detail}),/内部案号|重提后的标题/)
})

test('受案撤回重提、首函核验、两次签发和收押按单据还原，表单操作单独筛选',()=>{
  const h=(a,t,actor='me')=>event(a,actor,'11:31:'+t)
  const approval=[h('提交','15'),h('撤回','20'),h('提交','21'),h('改派','22'),h('通过','28','审核人')]
  const cash=h('登记收押','37','财务')
  const rows=[
    row('intake','case',{lawyer:'me',caseNo:'006'},{history:[h('新建','01'),h('保存','02'),...approval,cash]}),
    row('tasks','task',{source:'case',process:'受案'},{history:[h('新建','15'),...approval]}),
    row('cashDeposits','cash',{depositType:'公函押金',amount:'500'},{caseId:'case',history:[cash]}),
    row('letters','first',{type:'公函'},{caseId:'case',history:[h('提交','34'),{...h('通过','38'),note:'财务核验首函押金 · 已核对'},h('登记签发','45')]}),
    row('letters','second',{type:'公函'},{caseId:'case',history:[h('提交','46'),h('登记签发','55')]}),
  ]
  const [line]=read(rows)
  assert.deepEqual(timelineNodes(line,'').map(e=>e.title),[
    '公函已签发','提交开函申请','公函已签发','首函押金核验通过','已收公函押金','提交开函申请',
    '受案审批通过','受案审批改派','提交受案申请','受案审批撤回','提交受案申请'])
  assert.deepEqual(timelineNodes(line,'表单操作').map(e=>e.title),['保存受案申请','新建受案申请'])
  assert(timelineTypes(line).includes('表单操作'))
  assert.deepEqual(timelineNodes(line,'财务').map(e=>e.rowId),['cash'])
  assert.deepEqual(timelineNodes(read(rows,'cases、letters')[0],'财务'),[])
  assert.deepEqual(timelineNodes(read(rows.filter(r=>r.id!=='cash'))[0],'财务').map(e=>e.title),['登记收押'])
})
test('解除终审和解除委托分别显示，结案业务优先打开对应表单，缺表单时只展示可见案件事件',()=>{
  for(const type of ['解除委托','正常结案','其他特殊原因']){
    const record=row('intake','case',{lawyer:'me',caseNo:'A100'},{history:[event(type,'me','13:02:01')]})
    const history=type==='解除委托'?[event('提交','me','13:00:00'),{...event('通过','me','13:02:01'),note:'解除合同终审 · 同意'}]:[]
    const form=row('closing','end',{type},{caseId:'case',status:'已办结',history})
    const [line]=read([record,form])
    assert.deepEqual(timelineNodes(line,'结案与归档').map(e=>[e.title,e.rowId,e.time]),[[type,'end','13:02']])
    if(history.length)assert.deepEqual(line.events.slice(0,2).map(e=>e.title),[type,'解除合同终审通过'])
    assert.deepEqual(timelineNodes(read([record,form],'cases')[0],'结案与归档').map(e=>e.rowId),['case'])
  }
})
