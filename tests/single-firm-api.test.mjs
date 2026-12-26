import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {test} from 'node:test'
import {login} from './session.mjs'

// Run only against an isolated seed-dev database and its own attachment bucket.
const {LEXDESK_URL,LEXDESK_CONFIG_TEST_A,LEXDESK_CONFIG_TEST_B}=process.env
const isolated={skip:!(LEXDESK_URL && LEXDESK_CONFIG_TEST_A && LEXDESK_CONFIG_TEST_B)}
const submit=(session,module,command)=>session.write('/api/oa/'+module+'/commands','POST',{requestId:randomUUID(),command})

test('同时排期只接受一条同人同时段日程，另一人可正常排期',isolated,async()=>{
  const a=await login('admin',LEXDESK_CONFIG_TEST_A)
  const b=await login('lawyer.b',LEXDESK_CONFIG_TEST_B)
  const getId=async actor=>(await (await actor.get('/api/auth/me')).json()).id
  const first=await getId(a), second=await getId(b)
  const marker=randomUUID()
  const day=new Date(Date.now()+86400000*(100+Math.floor(Math.random()*5000))).toISOString().slice(0,10)
  const schedule=(actor,person,i)=>submit(actor,'work',{type:'save',kind:'calendar',values:{
    title:marker+'-'+i,day,person,time:'10:00',endTime:'11:00',type:'开庭',repeat:'不重复'
  }})
  const results=await Promise.all([...Array.from({length:4},(_,i)=>schedule(a,first,i)),schedule(b,second,4)])
  assert.equal(results.pop().status,204)
  assert.equal(results.filter(res=>res.status===204).length,1)
  for (const result of results.filter(res=>res.status!==204)){
    assert.ok([400,409,422].includes(result.status))
    assert.match(await result.text(),/重叠日程/)
  }
  const {store}=await (await a.get('/api/oa/workspace')).json()
  assert.equal(store.rows.filter(r=>r.kind==='calendar' && r.title.startsWith(marker) && r.data.person===first).length,1)
})

test('个人草稿附件不能由另一账号直接下载或绑定到另一份申请',isolated,async()=>{
  const a=await login('admin',LEXDESK_CONFIG_TEST_A)
  const b=await login('lawyer.b',LEXDESK_CONFIG_TEST_B)
  const form=new FormData(), text=randomUUID()
  form.append('file',new Blob([text],{type:'text/plain'}),'模拟材料.txt')
  const up=await a.write('/api/oa/attachments','POST',form)
  assert.equal(up.status,200)
  const {key}=await up.json()
  const draft=title=>({type:'save',kind:'intake',values:{team:'',title,contractFiles:key}})
  assert.equal((await submit(a,'cases',draft('甲方-'+text))).status,204)
  const path='/api/oa/attachments/'+key.split('~').at(-1)
  assert.equal(await (await a.get(path)).text(),text)
  assert.ok([403,404].includes((await b.get(path)).status))
  assert.equal((await submit(b,'cases',draft('乙方-'+text))).status,403)
  const mine=await (await b.get('/api/oa/workspace')).json()
  assert.ok(!mine.store.rows.some(r=>r.title.includes(text)))
})
