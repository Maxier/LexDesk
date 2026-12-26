import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from '../../web/node_modules/vite/dist/node/index.js'

const vite = await createServer({
  root: fileURLToPath(new URL('../../', import.meta.url)), configFile: false,
  server: { middlewareMode: true, watch: null, hmr:false,ws:false }, logLevel: 'error',
})
after(() => vite.close())
const { seed } = await vite.ssrLoadModule('/web/src/demo/seed.ts')
const { specs } = await vite.ssrLoadModule('/web/src/domain/catalog.ts')
const { execute } = await vite.ssrLoadModule('/web/src/domain/workspace.ts')
const { intakeFieldRequired, intakeFieldShown, clearHiddenIntakeFields } = await vite.ssrLoadModule('/web/src/domain/intakeForm.ts')
const { choices, draftValues, intakeFieldError } = await vite.ssrLoadModule('/mobile/src/office.ts')

function form(id = 'p2') {
  const s = seed(), person = s.rows.find(r => r.id === id)
  const values = { ...draftValues(s, person, 'intake'), title:'民间借贷测试', client:'甲方', opponent:'乙方',
    subject:'借款纠纷', amount:'1200', contractFiles:'扫描件-1.jpg' }
  function field(key) {
    const f = specs.intake.fields.find(x => x.key === key)
    return { ...f, required:intakeFieldRequired(f,values.type,values.feeType), choices:choices(s,person,f,values,'intake') }
  }
  return { s, person, values, field, error:key => intakeFieldError(field(key),values) }
}

test('受案必填项在手机和服务端逐项提示，全部填写可提交', () => {
  for (const key of ['subject','client','lawyer','feeBasis','applied','signed','interview']) {
    const {s,person,values,field,error} = form()
    values[key] = key === 'subject' ? '   ' : ''
    assert.ok(error(key))
    assert.throws(() => execute(s,person.id,'cases',{type:'save',kind:'intake',values,send:true}),
      {message:'请补齐「'+field(key).label+'」'})
  }
  const {s,person,values,error} = form()
  for (const f of specs.intake.fields.filter(f=>intakeFieldShown(f.key,values.type,values.feeType)))
    assert.equal(error(f.key),'',f.label)
  execute(s,person.id,'cases',{type:'save',kind:'intake',values,send:true})
  const intake = s.rows.find(r => r.kind === 'intake' && r.title === values.title)
  assert.equal(intake.status,'流转中')
  assert.ok(s.rows.some(r => r.kind === 'tasks' && r.data.source === intake.id && r.data.engineAction === '提交'))
})

test('新受案默认个人办理，已有团队归属只在仍有权限时保留', () => {
  const {s,person,values} = form()
  assert.equal(person.data.teams, 't1')
  assert.equal(values.team, '')
  assert.equal(draftValues(s,person,'expenses').team, '')
  const draft = { ...values, team:'t1' }
  assert.equal(draftValues(s,person,'intake',undefined,draft).team,'t1')
  const existing = { ...s.rows.find(r=>r.id==='case11'),team:'t1' }
  assert.equal(draftValues(s,person,'intake',existing).team,'t1')
  person.data.teams = ''
  assert.equal(draftValues(s,person,'intake',existing).team,'')
  assert.equal(draftValues(s,person,'intake',undefined,draft).team,'')
  assert.equal(existing.team,'t1')
})

test('无团队账号、主动清空团队和未传团队字段均可只带合同提交，审批单不回填团队', () => {
  for (const mode of ['unassigned','clear','omitted']) {
    const {s,person,values,field,error} = form()
    if (mode === 'unassigned') {
      person.data.teams = ''
      assert.equal(draftValues(s,person,'intake').team,'')
      assert.deepEqual(field('team').choices,[])
    }
    if (mode === 'omitted') delete values.team
    else values.team = ''
    assert.equal(field('team').required,false)
    assert.equal(error('team'),'')
    assert.equal(error('contractFiles'),'')
    execute(s,person.id,'cases',{type:'save',kind:'intake',values,send:true})
    const intake = s.rows.find(r=>r.kind==='intake' && r.title===values.title)
    const task = s.rows.find(r=>r.kind==='tasks' && r.data.source===intake.id)
    assert.equal(intake.team,'')
    assert.equal(task.team,'')
    assert.equal(task.data.engineAction,'提交')
  }
  assert.equal(specs.expenses.fields.find(f=>f.key==='team').required,false)
})

test('合同单独必传，其他附件即使文件名包含合同也不能替代', () => {
  for (const otherFiles of ['', '笔录-1.pdf、风险告知-1.jpg', '委托合同.pdf']) {
    const {s,person,values,error} = form()
    values.contractFiles = ''
    values.otherFiles = otherFiles
    assert.match(error('contractFiles'),/合同/)
    assert.equal(error('otherFiles'),'')
    assert.throws(()=>execute(s,person.id,'cases',{type:'save',kind:'intake',values,send:true}),/合同附件/)
  }
  const {s,person,values,error} = form()
  values.otherFiles = '笔录.jpg、风险告知书.pdf、其他.png'
  assert.equal(error('contractFiles'),'')
  execute(s,person.id,'cases',{type:'save',kind:'intake',values,send:true})
  const row = s.rows.find(r=>r.kind==='intake' && r.title===values.title)
  assert.equal(row.data.materials,values.contractFiles+'、'+values.otherFiles)
  const snapshot = JSON.parse(s.rows.find(r=>r.kind==='tasks' && r.data.source===row.id).data.snapshot)
  assert.equal(snapshot.contractFiles,values.contractFiles)
  assert.equal(snapshot.otherFiles,values.otherFiles)
})

test('办案团队遵守账号范围，全所权限可以选择其他在用团队，部门不可选', () => {
  const {s,person,field,error,values} = form()
  assert.deepEqual(field('team').choices.map(c=>c.value), ['t1'])
  values.team = 't2'
  assert.match(error('team'), /重新选择所属团队/)
  person.data.teams = ''
  assert.match(error('team'), /重新选择所属团队/)
  assert.equal(draftValues(s,person,'intake',undefined,values).team,'')
  const all = form('p1')
  all.person.data.teams = ''
  assert.deepEqual(all.field('team').choices.map(c=>c.value).sort(), ['t1','t2'])
  all.s.rows.find(r=>r.id==='t1').status = '停用'
  assert.deepEqual(all.field('team').choices.map(c=>c.value), ['t2'])
})

test('旧草稿保留材料、自填收费依据、实际日期和已清空的团队，缺失的收费依据采用可用缺省值', () => {
  const {s,person,values} = form()
  const draft = {...values,team:'',feeBasis:'',signed:'2026-10-01',materials:'委托合同.pdf、笔录.jpg'}
  delete draft.contractFiles
  delete draft.otherFiles
  const restored = draftValues(s,person,'intake',undefined,draft)
  assert.equal(restored.team,'')
  assert.equal(restored.feeBasis,values.feeBasis)
  assert.equal(restored.contractFiles,'委托合同.pdf')
  assert.equal(restored.otherFiles,'笔录.jpg')
  assert.ok(!('materials' in restored))
  assert.equal(restored.signed,draft.signed)
  draft.feeBasis = '经双方确认的收费约定'
  assert.equal(draftValues(s,person,'intake',undefined,draft).feeBasis,draft.feeBasis)
  s.rows = s.rows.filter(r=>r.data.type !== '收费标准')
  assert.equal(draftValues(s,person,'intake').feeBasis,'')
})

test('案件类型和收费方式决定可见、必填以及提交的字段', () => {
  const {values,field,error} = form()
  assert.ok(field('opponent').required)
  assert.equal(intakeFieldShown('defendant',values.type,values.feeType),false)
  values.type = '刑事'
  assert.ok(field('defendant').required && field('relationship').required)
  assert.match(error('defendant'),/被告人/)
  clearHiddenIntakeFields(values)
  assert.equal(values.opponent,'')
  values.type = '非诉'
  values.feeType = '风险代理'
  assert.ok(field('serviceTerm').required && field('ratio').required)
  assert.match(error('ratio'),/风险比例/)
  clearHiddenIntakeFields(values)
  assert.equal(values.amount,'')
  values.type = '顾问'
  assert.equal(field('serviceTerm').required,false)
  values.otherFiles = '笔录-1.jpg'
  assert.equal(error('otherFiles'),'')
})
