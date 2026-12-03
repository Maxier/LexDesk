import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'

const base = process.env.LEXDESK_URL ?? 'http://127.0.0.1:5178'
test('configuration is private', async () => {
  for (const path of ['/api/config/roles', '/api/config/flows', '/api/config/people'])
    assert.equal((await fetch(base + path)).status, 401)
})

import { login } from './session.mjs'

// Uses a freshly migrated, separately seeded test database; creates version history.
test('role changes apply to an existing session and only validated drafts publish', {
  skip: !process.env.LEXDESK_CONFIG_TEST_A || !process.env.LEXDESK_CONFIG_TEST_B,
}, async () => {
  const a = await login('admin',process.env.LEXDESK_CONFIG_TEST_A)
  const b = await login('lawyer.b',process.env.LEXDESK_CONFIG_TEST_B)
  assert.equal((await b.get('/api/config/roles')).status,403)
  assert.equal((await b.get('/api/config/flows')).status,403)
  const catalog = await (await a.get('/api/config/roles')).json()
  const editor = catalog.members.find(m => m.username === 'lawyer.b')
  const admin = catalog.roles.find(r => r.permissions.includes('roles.manage'))
  const rid = randomUUID(), fid = randomUUID()
  const role = {name:'测试审查岗 '+rid, enabled:true, permissions:['flows.edit','directory.read'], directoryScope:'team', memberIds:[editor.id], revision:0}
  assert.equal((await a.get('/api/config/roles/'+rid,'PUT',role)).status,400)
  assert.equal((await a.write('/api/config/roles/'+rid,'PUT',role)).status,200)
  assert.equal((await b.get('/api/config/flows')).status,200)
  assert.deepEqual((await (await b.get('/api/config/directory')).json()).map(p=>p.username),['lawyer.b'])
  assert.equal((await a.write('/api/config/roles/'+admin.id,'PUT',{...admin,enabled:false})).status,409)
  const path='/api/config/flows/'+fid
  const node=(id,kind,roleId=null)=>({id,kind,label:id,x:0,y:0,roleId})
  const draft={name:'评审 '+fid,revision:0,graph:{nodes:[node('s','start'),node('a','approval',rid),node('e','end')],edges:[]}}
  assert.equal((await b.write(path,'PUT',draft)).status,200)
  assert.equal((await a.write(path+'/publish','POST',{revision:1})).status,400)
  draft.graph.edges=[{source:'s',target:'a',branch:''},{source:'a',target:'e',branch:''}]
  assert.equal((await b.write(path,'PUT',draft)).status,409)
  assert.equal((await b.write(path,'PUT',{...draft,revision:1})).status,200)
  assert.equal((await b.write(path+'/publish','POST',{revision:2})).status,403)
  assert.equal((await a.write(path+'/publish','POST',{revision:2})).status,200)
  assert.equal((await a.write(path+'/publish','POST',{revision:2})).status,409)
  const published=await (await a.get(path+'/versions/1')).json()
  assert.deepEqual(published.graph.edges,draft.graph.edges)
  let revision = 3
  async function editAndPublish(graph, status) {
    assert.equal((await b.write(path,'PUT',{...draft,revision,graph})).status,200)
    revision++
    assert.equal((await a.write(path+'/publish','POST',{revision})).status,status)
    if (status===200) revision++
  }
  const condition = {...node('c','condition'),field:'amount',value:'500'}
  const branched={nodes:[...draft.graph.nodes,condition],edges:[
    {source:'s',target:'c',branch:''},{source:'c',target:'a',branch:'yes'},
    {source:'c',target:'e',branch:'no'},{source:'a',target:'e',branch:''},
  ]}
  await editAndPublish({...branched,edges:branched.edges.slice(0,2)},400)
  await editAndPublish({...branched,edges:[...branched.edges.slice(0,3),{source:'a',target:'c',branch:''}]},400)
  await editAndPublish({...branched,nodes:branched.nodes.map(n=>n.kind==='approval'?{...n,roleId:null}:n)},400)
  await editAndPublish(branched,200)
  const advanced = {
    nodes: [...branched.nodes.map(n => n.kind === 'approval'
      ? { ...n, roleId: null, roleIds: [rid, rid, admin.id], approvalMode: 'all', routeRejection: true }
      : n.kind === 'condition' ? { ...n, operator: 'gt' } : n), node('reject','end')],
    edges: [...branched.edges.slice(0,3), {source:'a',target:'e',branch:'approved'}, {source:'a',target:'reject',branch:'rejected'}],
  }
  const previewPath = '/api/config/flows/preview'
  async function preview(graph, amount, rejectedNodes = []) {
    const response = await a.write(previewPath, 'POST', { graph, amount, rejectedNodes })
    assert.equal(response.status, 200)
    return response.json()
  }
  assert.equal((await a.get(previewPath, 'POST', { graph: advanced, amount: 501 })).status, 400)
  assert.deepEqual((await preview(advanced,500)).steps.map(step => step.id), ['s','c','e'])
  const rejected = await preview(advanced,501,['a'])
  assert.deepEqual(rejected.steps.map(step => step.id), ['s','c','a','reject'])
  assert.equal(rejected.steps[2].candidates,2)
  assert.equal(rejected.steps[2].approvalMode,'all')
  const scoped = { ...advanced, nodes: advanced.nodes.map(n => n.kind === 'approval'
    ? { ...n, candidateScope: 'team', excludeApplicant: true } : n) }
  const blocked = await preview(scoped,501)
  assert.equal(blocked.blocked,true)
  assert.equal(blocked.steps.at(-1).candidates,0)
  await editAndPublish({...advanced,edges:advanced.edges.slice(0,-1)},400)
  await editAndPublish(advanced,200)
  assert.deepEqual((await (await a.get(path+'/versions/1')).json()).graph,published.graph)
  const rolePath = '/api/config/roles/' + rid
  const selectedTeam = catalog.teams.find(team => team.name === '民商事团队')
  const customRole = {...role, description:'负责受案审查', directoryScope:'custom', revision:1}
  assert.equal((await a.write(rolePath,'PUT',{...customRole,directoryTeamIds:[randomUUID()]})).status,400)
  assert.equal((await a.write(rolePath,'PUT',{...customRole,directoryTeamIds:[selectedTeam.id]})).status,200)
  const savedRole = (await (await a.get('/api/config/roles')).json()).roles.find(r => r.id === rid)
  assert.equal(savedRole.description,customRole.description)
  assert.deepEqual(savedRole.directoryTeamIds,[selectedTeam.id])
  assert.deepEqual((await (await b.get('/api/config/directory')).json()).map(p=>p.username),['admin','lawyer.b'])
  assert.equal((await a.write(rolePath,'PUT',{...role,directoryScope:'firm',revision:2})).status,200)
  assert.equal((await (await b.get('/api/config/directory')).json()).length,2)
  assert.equal((await a.write(rolePath,'PUT',{...role,memberIds:[],revision:3})).status,200)
  assert.equal((await b.get('/api/config/flows')).status,403)
  assert.equal((await b.get('/api/config/directory')).status,403)
  const referencedRole = await a.write(rolePath + '?revision=4', 'DELETE')
  assert.equal(referencedRole.status,409)
  assert.match((await referencedRole.json()).message,/流程.*引用/)
})

test('system settings manage personnel and roles without removing the last administrator', {
  skip: !process.env.LEXDESK_CONFIG_TEST_A || !process.env.LEXDESK_CONFIG_TEST_B,
}, async () => {
  const admin = await login('admin', process.env.LEXDESK_CONFIG_TEST_A)
  const ordinary = await login('lawyer.b', process.env.LEXDESK_CONFIG_TEST_B)
  const people = '/api/config/people'
  const roles = '/api/config/roles'
  assert.equal((await ordinary.get(people)).status, 403)

  const staff = await (await admin.get(people)).json()
  const account = staff.people.find(person => person.username === 'admin')
  assert.ok(account)
  assert.ok(staff.departments.length >= 2)
  assert.equal((await admin.write(people + '/' + account.id + '?revision=' + account.revision, 'DELETE')).status, 409)
  assert.equal((await admin.write(people + '/' + account.id, 'PUT', { ...account, enabled: false })).status, 409)

  const id = randomUUID()
  const username = 'qa.' + id.slice(0,8)
  const path = people + '/' + id
  const initialPassword = randomUUID()
  const newPassword = randomUUID()
  const profile = {
    username: ' ' + username.toUpperCase() + ' ',
    displayName: '测试人员',
    enabled: true,
    revision: 0,
    departmentIds: [staff.departments[0].id],
    password: initialPassword,
  }
  assert.equal((await admin.write(path, 'PUT', { ...profile, departmentIds: [randomUUID()] })).status, 400)
  assert.equal((await admin.write(path, 'PUT', { ...profile, password: '' })).status, 400)
  assert.equal((await admin.write(path, 'PUT', profile)).status, 200)
  assert.equal((await admin.write(people + '/' + randomUUID(), 'PUT', profile)).status, 409)
  const created = await (await admin.get(path)).json()
  assert.deepEqual(created, { id, username, displayName: '测试人员', enabled: true, revision: 1, departmentIds: profile.departmentIds })

  const user = await login(username, initialPassword)
  const userProfile = await (await user.get('/api/auth/me')).json()
  assert.deepEqual(userProfile.teams, [staff.departments[0].name])
  assert.equal((await admin.write(path, 'PUT', profile)).status, 409)
  assert.equal((await admin.write(path, 'PUT', {
    ...created, displayName: '编辑后姓名', phone: '010-55550102', departmentIds: [staff.departments[1].id], password: newPassword,
  })).status, 200)
  assert.equal((await user.get('/api/auth/me')).status, 401)
  await login(username, initialPassword, 401)
  const activeUser = await login(username, newPassword)
  assert.deepEqual((await (await activeUser.get('/api/auth/me')).json()).teams, [staff.departments[1].name])
  const updated = await (await admin.get(path)).json()
  assert.equal(updated.phone, '010-55550102')
  const audit = await admin.get('/api/oa/settings/pages/audit/list?word=' + encodeURIComponent('010-55550102'))
  assert.equal(audit.status,200)
  const audited = (await audit.json()).rows.find(r=>r.data.source===id)
  assert.ok(audited)
  assert.equal(JSON.parse(audited.data.after)['办公电话'],'010-55550102')
  assert.ok(!JSON.stringify(audited).includes(newPassword))
  assert.equal(updated.displayName, '编辑后姓名')

  const roleCatalog = await (await admin.get(roles)).json()
  const manager = roleCatalog.roles.find(role => role.permissions.includes('roles.manage'))
  const workflowRole = roleCatalog.roles.find(role => role.name === '受案审查员')
  assert.equal((await admin.write(roles + '/' + manager.id + '?revision=' + manager.revision, 'DELETE')).status, 409)
  assert.equal((await admin.write(roles + '/' + workflowRole.id + '?revision=' + workflowRole.revision, 'DELETE')).status, 409)
  const rolePath = roles + '/' + randomUUID()
  const role = { name: '目录测试角色 ' + id, enabled: true, revision: 0, permissions: ['directory.read'], memberIds: [id] }
  assert.equal((await admin.write(rolePath, 'PUT', role)).status, 200)
  assert.equal((await activeUser.get('/api/config/directory')).status, 200)
  const savedRole = await (await admin.get(rolePath)).json()
  assert.deepEqual(savedRole.memberIds, [id])
  assert.equal((await admin.write(rolePath, 'PUT', { ...savedRole, description: '角色编辑测试' })).status, 200)
  assert.equal((await admin.write(rolePath + '?revision=1', 'DELETE')).status, 409)
  assert.equal((await admin.get(rolePath + '?revision=2', 'DELETE')).status, 400)
  assert.equal((await admin.write(rolePath + '?revision=2', 'DELETE')).status, 200)
  assert.equal((await admin.get(rolePath)).status, 404)
  assert.equal((await activeUser.get('/api/config/directory')).status, 403)
  assert.equal((await admin.write(roles + '/' + randomUUID(), 'PUT', { ...role, memberIds: [] })).status, 200)

  assert.equal((await admin.write(path + '?revision=1', 'DELETE')).status, 409)
  assert.equal((await admin.get(path + '?revision=2', 'DELETE')).status, 400)
  assert.equal((await admin.write(path + '?revision=2', 'DELETE')).status, 200)
  assert.equal((await admin.get(path)).status, 404)
  assert.equal((await activeUser.get('/api/auth/me')).status, 401)
  assert.ok(!(await (await admin.get(people)).json()).people.some(person => person.id === id))
  assert.ok(!(await (await admin.get(roles)).json()).members.some(person => person.id === id))
})
