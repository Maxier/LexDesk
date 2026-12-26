import assert from 'node:assert/strict'
import { after, afterEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from '../../web/node_modules/vite/dist/node/index.js'

const vite = await createServer({
  root: fileURLToPath(new URL('../../', import.meta.url)), configFile: false,
  server: { middlewareMode: true, watch: null, hmr:false,ws:false }, logLevel: 'error',
})
after(() => vite.close())
afterEach(() => { delete globalThis.uni })
const { seed } = await vite.ssrLoadModule('/web/src/demo/seed.ts')
const { useWorkspace } = await vite.ssrLoadModule('/mobile/src/useWorkspace.ts')
const { draftValues } = await vite.ssrLoadModule('/mobile/src/office.ts')
const { execute } = await vite.ssrLoadModule('/web/src/domain/workspace.ts')
const materials = ['合同', '笔录', '风险告知'].map((name, i) =>
  name + '-1.jpg~00000000-0000-4000-8000-00000000000' + i).join('、')
const [contractFiles, ...others] = materials.split('、')
const otherFiles = others.join('、')

async function setup(replies = ['ok']) {
  const store = seed()
  const actor = store.rows.find(row => row.id === 'p2')
  const command = {
    type: 'save', kind: 'intake', send: true,
    values: { ...draftValues(store, actor, 'intake'), title: '移动端送审测试', client: '甲方',
      opponent: '乙方', subject: '借款纠纷', amount: '1200', contractFiles, otherFiles },
  }
  const latest = structuredClone(store)
  const submissions = [], errors = []
  let reads = 0
  const profile = { id: actor.id }
  globalThis.uni = {
    request({ url, data, success, fail }) {
      const path = new URL(url, 'http://localhost').pathname
      const ok = data => success({ statusCode: 200, data })
      if (path === '/api/auth/me') return ok({ ...profile })
      if (path === '/api/auth/csrf') return ok({ token: 'test' })
      if (path === '/api/oa/workspace') {
        reads++
        return ok({ firmName: '测试律所', store: reads === 1 ? store : latest })
      }
      assert.match(path, /^\/api\/oa\/(cases|approval)\/commands$/)
      submissions.push(structuredClone(data))
      const reply = replies.shift()
      if (reply === 'offline') return fail()
      if (reply === 'ok') return success({ statusCode: 204 })
      success({ statusCode: 409, data: { message: reply } })
    },
  }
  const desk = useWorkspace()
  await desk.start()
  assert.equal(desk.me.value.id, actor.id)
  const submit = () => desk.write('cases', command, message => errors.push(message))
  return { desk, latest, profile, command, submissions, submit, errors }
}

test('旧接口明确已入队时不要求重复送审', async () => {
  const { submit, submissions, errors } = await setup(['审批请求已入队，正在等待审批服务处理。请刷新查看进度。'])
  assert.equal(await submit(), true)
  assert.equal(submissions.length, 1)
  assert.deepEqual(errors, [])
})

test('全所其他记录有变动时，首次受案只提交一次，保留三份附件', async () => {
  const { latest, submit, submissions, errors } = await setup()
  latest.rows.find(r => r.id === 'case11').title += '其他人修改'
  assert.equal(await submit(), true)
  assert.deepEqual(errors, [])
  assert.equal(submissions.length, 1)
  const [request] = submissions
  assert.ok(request.requestId)
  assert.deepEqual(Object.keys(request).sort(), ['command', 'requestId'])
  assert.equal(request.command.values.contractFiles, contractFiles)
  assert.equal(request.command.values.otherFiles, otherFiles)
  execute(latest, 'p2', 'cases', request.command)
  const row = latest.rows.find(r => r.title === request.command.values.title && r.kind === 'intake')
  assert.equal(row.data.materials, materials)
  assert.equal(latest.rows.filter(r => r.kind === 'tasks' && r.data.source === row.id).length, 1)
})

test('已有受案补正也只提交指定的记录编号和表单', async () => {
  const { command, submit, submissions } = await setup()
  command.id = 'case11'
  assert.equal(await submit(), true)
  assert.equal(submissions[0].command.id, 'case11')
  assert.equal(Object.hasOwn(submissions[0], 'revision'), false)
})

test('真实的业务冲突直接提示，不自动重发，也不丢失已上传材料', async () => {
  const message = '同一请求编号不能用于不同操作'
  const { command, submit, submissions, errors } = await setup([message])
  assert.equal(await submit(), false)
  assert.equal(submissions.length, 1)
  assert.deepEqual(errors, [message])
  assert.equal(command.values.contractFiles, contractFiles)
  assert.equal(command.values.otherFiles, otherFiles)
})

test('网络故障后手动继续沿用请求编号，修改内容后改用新编号', async () => {
  const { command, submit, submissions } = await setup(['offline', 'offline', 'ok'])
  assert.equal(await submit(), false)
  assert.equal(await submit(), false)
  assert.deepEqual(submissions[1], submissions[0])
  command.values.title += '修订'
  assert.equal(await submit(), true)
  assert.notEqual(submissions[2].requestId, submissions[1].requestId)
})

test('同一申请连续点击只发出一次提交', async () => {
  const { submit, submissions } = await setup()
  assert.deepEqual(await Promise.all([submit(), submit()]), [true, false])
  assert.equal(submissions.length, 1)
})

test('处理审批不传全所版本号，任务冲突不重发', async () => {
  const { desk, submissions } = await setup(['审批任务已处理'])
  assert.equal(await desk.write('approval', { type: 'action', action: '通过', id: 'task' }), false)
  assert.equal(submissions.length, 1)
  assert.equal(Object.hasOwn(submissions[0], 'revision'), false)
  assert.equal(desk.error.value, '审批任务已处理')
})
