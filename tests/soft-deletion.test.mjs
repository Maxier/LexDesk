import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { login } from './session.mjs'

async function result(response, status = 200) {
  const text = await response.text()
  assert.equal(response.status, status, text.slice(0, 400))
  return text ? JSON.parse(text) : undefined
}

test('客户删除后从台账隐藏，保留审计记录并拒绝旧编辑', async () => {
  const api = await login('admin', process.env.LEXDESK_CONFIG_TEST_A)
  const workspace = async () => result(await api.get('/api/oa/workspace'))
  const write = async command => api.write('/api/oa/clients/commands', 'POST', {
    requestId: randomUUID(), revision: (await workspace()).revision, command,
  })
  const title = '删除验收客户 ' + randomUUID().slice(0,8)
  const me = await result(await api.get('/api/auth/me'))
  const team = (await workspace()).store.rows.find(r => r.id === me.id).data.teams.split('、')[0]
  const values = { title, type: '单位', team }
  const url = '/api/oa/clients/pages/clients/list?word=' + encodeURIComponent(title)
  await result(await write({ type: 'save', kind: 'clients', values }), 204)
  const before = await result(await api.get(url))
  assert.equal(before.total, 1)
  const id = before.rows[0].id
  await result(await write({ type: 'action', id, action: '删除' }), 204)
  assert.equal((await result(await api.get(url))).total, 0)
  assert.ok(!(await workspace()).store.rows.some(r => r.id === id))
  const audit = await result(await api.get('/api/oa/settings/pages/audit/list?word=' + encodeURIComponent(title)))
  assert.ok(audit.rows.some(r => r.data.source === id && r.status === '删除'))
  assert.ok(!(await write({ type: 'save', kind: 'clients', id, values })).ok)
})

test('撤下流程后保留流程和表单版本，表单绑定和并发版本受保护', async () => {
  const api = await login('admin', process.env.LEXDESK_CONFIG_TEST_A)
  const form = randomUUID(), flow = randomUUID()
  const formPath = '/api/config/forms/' + form, flowPath = '/api/config/flows/' + flow
  const fields = [{ key:'reason', kind:'textarea', label:'申请事由', required:true }]
  const role = (await result(await api.get('/api/config/flows'))).roles.find(r => !r.businessKey && r.name === '受案审查员')
  const graph = {
    business:'自定义申请', formId:form, formVersion:1,
    nodes:[{id:'start', kind:'start', x:0, y:0, label:'提交'}, {id:'review', kind:'approval', x:230, y:0, label:'审批', roleId:role.id}, {id:'end', kind:'end', x:460, y:0, label:'办结'}],
    edges:[{source:'start', target:'review'},{source:'review', target:'end'}],
  }
  const name = '删除验收 ' + flow.slice(0,8)
  await result(await api.write(formPath, 'PUT', { name, revision:0, fields }))
  await result(await api.write(formPath + '/publish', 'POST', { revision:1 }))
  await result(await api.write(flowPath, 'PUT', { name, revision:0, graph }))
  await result(await api.write(flowPath + '/publish', 'POST', { revision:1, activate:true }))
  const launches = async () => (await result(await api.get('/api/oa/workspace'))).store.launches
  assert.ok((await launches()).some(d => d.flowId === flow))
  await result(await api.write(formPath + '?revision=2', 'DELETE'), 409)
  await result(await api.write(flowPath + '?revision=1', 'DELETE'), 409)
  await result(await api.write(flowPath + '?revision=2', 'DELETE'))
  assert.ok(!(await launches()).some(d => d.flowId === flow))
  assert.ok(!(await result(await api.get('/api/config/flows'))).flows.some(d => d.id === flow))
  await result(await api.get(flowPath), 404)
  await result(await api.get(flowPath + '/versions/1'))
  await result(await api.write(formPath + '?revision=2', 'DELETE'))
  assert.ok(!(await result(await api.get('/api/config/forms'))).some(d => d.id === form))
  await result(await api.get(formPath), 404)
  assert.equal((await result(await api.get(formPath + '/versions/1'))).fields[0].key, 'reason')
  await result(await api.write(formPath, 'PUT', { name, revision:3, fields }), 409)
})

test('印章删除后不能再选择，原版本的过期请求不会覆盖删除', async () => {
  const api = await login('admin', process.env.LEXDESK_CONFIG_TEST_A)
  const library = '/api/oa/letters/seal-library', id = randomUUID(), path = library + '/' + id
  const form = new FormData()
  for (const [k,v] of Object.entries({revision:'0',name:'删除验收章 '+id.slice(0,8),category:'律所公章',enabled:'true'})) form.append(k,v)
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAMCAYAAABr5z2BAAAAIklEQVR4nGO8w8VxgoECwESJ5lEDIICJgULANGoAA8VhAABaRwHOSPT30gAAAABJRU5ErkJggg==','base64')
  form.append('image',new Blob([png],{type:'image/png'}),'样章.png')
  await result(await api.write(path,'PUT',form))
  await result(await api.write(path+'?revision=0','DELETE'),409)
  await result(await api.write(path+'?revision=1','DELETE'),204)
  assert.ok(!(await result(await api.get(library))).some(s=>s.id===id))
  const stale = await api.write(path,'PUT',form)
  assert.equal(stale.status,409)
})

test('删除项目和利冲检索会更新范围内的明细列表', async () => {
  const api = await login('admin', process.env.LEXDESK_CONFIG_TEST_A)
  const workspace = async () => result(await api.get('/api/oa/workspace'))
  const command = async (module, command) => result(await api.write('/api/oa/' + module + '/commands','POST',{
    requestId:randomUUID(), revision:(await workspace()).revision, command,
  }),204)
  const actor = await result(await api.get('/api/auth/me'))
  const team = (await workspace()).store.rows.find(r=>r.id===actor.id).data.teams.split('、')[0]
  const title = '删除验收项目 ' + randomUUID().slice(0,8)
  const date = new Date().toISOString().slice(0,10)
  await command('projects',{type:'project',action:'建立项目',values:{
    title, type:'专项服务', client:'项目验收', scope:'项目验收', lead:actor.id, team, start:date, due:date,
  }})
  const before = (await workspace()).store.rows
  const project = before.find(r => r.kind==='projects' && r.title===title)
  const stages = before.filter(r => r.kind==='projectStages' && r.data.projectId===project.id)
  assert.ok(stages.length>1)
  await command('projects',{type:'project',action:'删除',id:stages[0].id})
  assert.ok(!(await workspace()).store.rows.some(r=>r.id===stages[0].id))
  await command('projects',{type:'project',action:'删除',id:project.id})
  assert.ok(!(await workspace()).store.rows.some(r=>r.id===project.id || r.data.projectId===project.id))
  const searchKey = randomUUID()
  await command('cases',{type:'check',values:{client:title,searchKey}})
  const check = (await workspace()).store.rows.find(r=>r.kind==='checks' && r.data.searchKey===searchKey)
  assert.ok(check)
  await command('cases',{type:'action',action:'删除',id:check.id})
  assert.ok(!(await workspace()).store.rows.some(r=>r.id===check.id))
})
