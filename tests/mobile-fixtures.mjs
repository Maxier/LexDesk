import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { unzipSync, strFromU8 } from '../apps/web/node_modules/fflate/esm/index.mjs'
import { sampleContract } from './pdf-fixture.mjs'

export async function fixtures(admin) {
  assert.equal(process.env.LEXDESK_URL, 'http://127.0.0.8:5177')
  async function check(res, code = 200) {
    const text = await res.text()
    assert.equal(res.status, code, text.slice(0, 300))
    return text ? JSON.parse(text) : undefined
  }
  const get = async (path) => check(await admin.get(path))
  const post = async (path, data, method = 'POST', code) => check(await admin.write(path, method, data), code)
  const command = (mod, command) =>
    post('/api/oa/' + mod + '/commands', { requestId: randomUUID(), command }, 'POST', 204)
  const save = (mod, kind, values, send = true) => command(mod, { type: 'save', kind, values, send })
  const act = (mod, id, action, values = {}) => command(mod, { type: 'action', id, action, values })
  const workspace = async () => (await get('/api/oa/workspace')).store
  const rows = async () => (await workspace()).rows
  const record = async (kind, title) => (await rows()).find((r) => r.kind === kind && r.title === title)
  async function wait(kind, title, status) {
    let item
    for (let i = 0; i < 80; i++) {
      item = await record(kind, title)
      if (item && (!status || item.status === status)) return item
      await new Promise((r) => setTimeout(r, 250))
    }
    assert.fail([kind, title, status, item?.status].join(' '))
  }
  const staff = await get('/api/config/people')
  const me = staff.people.find((p) => p.username === 'admin').id
  const reviewer = staff.people.find((p) => p.username === 'lawyer.b').id
  const team = (await rows()).find((r) => r.id === me).data.teams.split('、')[0]
  const actors = []
  const roleId = randomUUID()
  async function publish(business, options = {}, node = {}) {
    const path = '/api/config/flows/' + randomUUID()
    const nodes = [
      { id: 'start', kind: 'start', label: '提交', x: 0, y: 0 },
      {
        id: 'review',
        kind: 'approval',
        label: business + '审核',
        x: 200,
        y: 0,
        roleId,
        candidateScope: 'firm',
        approvalMode: 'any',
        excludeApplicant: true,
        ...node,
      },
      { id: 'end', kind: 'end', label: '完成', x: 400, y: 0 },
    ]
    const edges = [
      { source: 'start', target: 'review', branch: '' },
      { source: 'review', target: 'end', branch: '' },
    ]
    const graph = { business, nodes, edges, ...options }
    const draft = await post(path, { name: business + '手机验证' + path.slice(-6), graph, revision: 0 }, 'PUT')
    await post(path + '/publish', { revision: draft.revision, activate: true })
  }
  async function setup() {
    const profile = new FormData()
    for (const [key,value] of Object.entries({revision:0, name:'远山律师事务所', shortName:'远山律所', numberPrefix:'律', calculatorRegion:'auto'}))
      profile.append(key,value)
    await post('/api/oa/settings/firm-profile',profile)
    for (let i = 0; i < 10; i++) {
      const id = randomUUID(),
        username = 'phone.0' + i,
        password = randomUUID()
      await post(
        '/api/config/people/' + id,
        {
          username,
          password,
          displayName: '移动经办人' + i,
          enabled: true,
          revision: 0,
          departmentIds: [staff.departments[0].id],
          roleIds: ['lawyer', 'reviewer', 'admin', 'finance'],
          accountRoleIds: [],
        },
        'PUT',
      )
      actors.push({ id, username, password })
    }
    await post(
      '/api/config/roles/' + roleId,
      {
        name: '手机审批岗',
        enabled: true,
        permissions: [],
        directoryScope: 'firm',
        memberIds: [reviewer, ...actors.map((p) => p.id)],
        revision: 0,
      },
      'PUT',
    )
    for (const business of [
      '受案',
      '开函',
      '用章',
      '合同审查意见书',
      '开票',
      '退押',
      '归档',
      '报销',
      '借阅',
      '日常申请',
      '项目审批',
    ])
      await publish(business)
    const formId = randomUUID(),
      path = '/api/config/forms/' + formId
    await post(
      path,
      {
        name: '采购单',
        revision: 0,
        fields: [{ key: 'reason', kind: 'textarea', label: '采购事由', required: true }],
        layout: [{ columns: [{ span: 24, items: ['reason'] }] }],
      },
      'PUT',
    )
    await post(path + '/publish', { revision: 1 })
    await publish('自定义申请', { formId, formVersion: 1 })
    for (const [type, value] of [
      ['函号', '手机函'],
      ['档号', '手机档'],
      ['归档材料', '委托合同'],
      ['文书模板', '手机文书'],
    ]) {
      const title = '手机规则' + type
      await save(
        'settings',
        'rules',
        { title, type, value, applies: type === '归档材料' ? '民事' : '全所', effective: '2000-01-01' },
        false,
      )
      await act('settings', (await record('rules', title)).id, '发布版本')
    }
    const library = '/api/oa/letters/seal-library/' + randomUUID()
    const form = new FormData()
    for (const [k, v] of Object.entries({ revision: 0, name: '手机测试章', category: '律所公章', enabled: true }))
      form.append(k, String(v))
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAABAAAAAMCAYAAABr5z2BAAAAIklEQVR4nGO8w8VxgoECwESJ5lEDIICJgULANGoAA8VhAABaRwHOSPT30gAAAABJRU5ErkJggg==',
      'base64',
    )
    form.append('image', new Blob([png], { type: 'image/png' }), '图形.png')
    const seal = await post(library, form, 'PUT')
    await post(library + '/opinion', { revision: seal.revision, selected: true }, 'PUT', 204)
  }
  async function attachment(key) {
    const res = await admin.get('/api/oa/attachments/' + key.split('~')[1])
    assert.equal(res.status, 200)
    return Buffer.from(await res.arrayBuffer())
  }
  async function checkDoc(row, who) {
    const xml = strFromU8(unzipSync(await attachment(row.data.materials))['word/document.xml'])
    const identity = row.data.letterFormat ? row.data.letterNo : row.data.letterFirmName
    for (const token of [identity, who]) assert.ok(token && xml.includes(token), token)
    assert.doesNotMatch(xml, /\{\{/)
  }
  async function checkPdf(row) {
    assert.deepEqual(await attachment(row.data.materials), sampleContract())
    assert.match(row.data.stampedFile, /已盖章\.pdf~/)
    const pdf = (await attachment(row.data.stampedFile)).toString('latin1')
    assert.match(pdf, /^%PDF-/)
    assert.match(pdf, /\/Subtype\s*\/Image/)
  }
  async function createGroup() {
    const group = randomUUID()
    await post(
      '/api/config/roles/' + group,
      {
        name: '十人手机会签岗',
        enabled: true,
        permissions: [],
        directoryScope: 'firm',
        memberIds: actors.map((p) => p.id),
        revision: 0,
      },
      'PUT',
    )
    return group
  }
  return {
    setup,
    actors,
    command,
    save,
    act,
    workspace,
    rows,
    record,
    wait,
    me,
    team,
    checkDoc,
    checkPdf,
    publish,
    createGroup,
  }
}
export async function archive(f, intake) {
  const caseId = intake.id,
    category = '委托合同'
  await f.save(
    'cases',
    'closing',
    {
      caseId,
      type: '正常结案',
      day: new Date().toLocaleDateString('sv-SE'),
      result: '调解结案',
      settlement: '费用已结',
    },
    false,
  )
  await f.save(
    'archives',
    'files',
    {
      caseId,
      category,
      title: category,
      carrier: '纸电混合',
      materials: intake.data.contractFiles,
      location: 'A-01',
    },
    false,
  )
  await f.save('archives', 'archives', {
    title: '手机归档',
    caseId,
    location: 'A-01',
    handover: f.me,
    checklist: category,
  })
}
export async function custom(f) {
  const def = (await f.workspace()).launches.find((x) => x.business === '自定义申请')
  await f.command('approval', {
    type: 'launch',
    kind: def.releaseId,
    values: { $title: '手机采购审批', $team: f.team, reason: '更换设备' },
  })
}
export async function project(f, approve) {
  const day = new Date().toLocaleDateString('sv-SE')
  const run = (action, id, values = {}) => f.command('projects', { type: 'project', id, action, values })
  const title = '移动端项目'
  await run('建立项目', undefined, {
    title,
    type: '专项服务',
    secret: '密件',
    client: '项目测试客户',
    scope: '审查',
    budget: '2500',
    team: f.team,
    start: day,
    due: day,
    lead: f.me,
  })
  const project = (await f.rows()).find((r) => r.title === title)
  const byId = async (id) => (await f.rows()).find((r) => r.id === id)
  const check = async (id) => {
    const request = await byId((await byId(id)).data.approvalId)
    console.log('项目审批', request.title)
    await approve(request.title)
    assert.equal((await byId(request.id)).status, '已通过')
  }
  await run('提交立项', project.id)
  await check(project.id)
  await run('确认立项', project.id)
  const linked = async (kind) => (await f.rows()).filter((r) => r.data.projectId === project.id && r.kind === kind)
  await run('申请变更', project.id, {
    title: '扩大核对范围',
    content: '新增一份合同',
    newScope: '两份合同',
    newDue: day,
    newBudget: '2800',
  })
  const change = (await linked('projectNotes')).find((r) => r.data.category === '范围变更')
  await check(change.id)
  await run('执行变更', change.id)
  assert.equal((await byId(project.id)).data.scope, '两份合同')
  const stages = (await linked('projectStages')).sort((a, b) => Number(a.data.sequence) - Number(b.data.sequence))
  await run('新增材料', project.id, {
    title: '项目法律意见书',
    category: '交付成果',
    required: '是',
    stageId: stages[0].id,
  })
  const doc = (await linked('projectDocs'))[0]
  const materials = (await f.record('intake', '手机受案')).data.contractFiles
  await run('上传版本', doc.id, { edition: '定稿', materials })
  await run('申请签发', doc.id)
  await check(doc.id)
  await run('登记交付', doc.id, { recipient: '客户代表', delivered: day })
  for (const stage of stages) await run('完成阶段', stage.id)
  await run('申请结项', project.id, { note: '按期完成' })
  await check(project.id)
  await run('确认结项', project.id)
  await run('项目归档', project.id, { location: '项目档案 A-01', handover: f.me })
  assert.equal((await byId(project.id)).status, '已归档')
}
