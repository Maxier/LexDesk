import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { after, before, test } from 'node:test'
import * as ui from './mobile-driver.mjs'
import { fixtures, archive, custom, project } from './mobile-fixtures.mjs'

let h, f, phone, reviewer, pc, desk, phones
before(async () => {
  h = await ui.start()
  f = await fixtures(h.owner)
  await f.setup()
  const applicant = ['admin', process.env.LEXDESK_CONFIG_TEST_A]
  const approver = ['lawyer.b', process.env.LEXDESK_CONFIG_TEST_B]
  phone = await h.open(true, ...applicant)
  pc = await h.open(false, ...applicant)
  reviewer = await h.open(true, ...approver)
  desk = await h.open(false, ...approver)
})
after(async () => {
  await h?.close()
  if (h) assert.deepEqual(h.errors, [])
})

async function submit(kind, title) {
  await ui.send(phone)
  return f.wait(kind, title, '审批中')
}
test('管理员和普通律师的手机首页与网页导航均显示本所简称', async () => {
  for (const page of [phone,reviewer]) await page.locator('.brand-name').filter({hasText:'远山律所'}).first().waitFor()
  for (const page of [pc,desk]) await page.locator('.nav-brand').filter({hasText:'远山律所'}).first().waitFor({state:'attached'})
})
test('实时推送只允许已登录同源连接，审批、待办、消息和已读状态跨端同步', async () => {
  const hub = process.env.LEXDESK_URL + '/api/realtime/workspace/negotiate?negotiateVersion=1'
  assert.equal((await fetch(hub,{method:'POST'})).status,401)
  assert.equal((await h.owner.get('/api/realtime/workspace/negotiate?negotiateVersion=1','POST')).status,200)
  const hostile = await pc.request.post(h.pc + '/api/realtime/workspace/negotiate?negotiateVersion=1',
    {headers:{Origin:'https://other.invalid'}})
  assert.equal(hostile.status(),403)
  const frames = []
  const capture = socket => {
    if (!socket.url().includes('/api/realtime/workspace')) return
    socket.on('framereceived', ({payload}) => {
      for (const part of String(payload).split('\x1e').filter(Boolean)) {
        const frame = JSON.parse(part)
        if (frame.type===1) frames.push(frame)
      }
    })
  }
  desk.on('websocket',capture)
  await desk.goto(h.pc+'/#/approval/pending')
  await desk.reload()
  await desk.locator('.nav-brand').first().waitFor({state:'attached'})
  await desk.getByRole('table').first().waitFor()
  const title = '实时外勤申请'
  const row = desk.getByRole('row').filter({hasText:title})
  const task = reviewer.locator('.workbench-row').filter({hasText:title})
  const red = phone.locator('[aria-label="消息中心"] .red-dot')
  const bell = pc.locator('[aria-label="消息中心"] .ant-badge-dot')
  assert.equal(await row.count(),0)
  // The applicant writes in a third session. Neither waiting page navigates or clicks.
  await f.save('office','office',{title,type:'外勤',day:'2026-12-01',team:f.team,content:'跨端实时提醒'})
  await f.wait('office',title,'审批中')
  await Promise.all([row.waitFor(),task.waitFor(),reviewer.locator('[aria-label="消息中心"] .red-dot').waitFor()])
  assert.ok(frames.some(x=>x.target==='ReleaseChanged'))
  assert.ok(frames.filter(x=>x.target==='WorkspaceChanged').length>=2)
  assert.ok(frames.every(x=>x.arguments.length===0),'Hub must not expose business data')
  desk.off('websocket',capture)
  await row.getByRole('button',{name:'通过'}).click()
  await ui.send(desk,desk.getByRole('button',{name:'确认通过'}),false)
  await f.wait('office',title,'已通过')
  await Promise.all([task.waitFor({state:'hidden'}),bell.waitFor(),red.waitFor()])
  await f.command('work',{type:'read'})
  await Promise.all([bell.waitFor({state:'hidden'}),red.waitFor({state:'hidden'})])
})
test('手机受案校验必传合同，独立上传其他附件，电脑通过后沿用编号', async () => {
  const title = '手机受案'
  await ui.intake(phone, title)
  const pending = await submit('intake', title)
  assert.match(pending.data.contractFiles, /^服务委托\.pdf~/)
  assert.match(pending.data.otherFiles, /^其他材料\.pdf~/)
  await ui.pcApprove(desk, title)
  const result = await f.wait('intake', title, '办理中')
  assert.equal(result.data.caseNo, pending.data.intakeNo)
  assert.match(result.data.caseNo, /^（\d{4}）律民代字第001号$/)
})

async function issue(title, party, format) {
  const row = await f.wait('letters', title, '待签发')
  assert.ok(row.data.materials.includes(format + '.docx~'))
  await f.checkDoc(row, party)
  await ui.pcIssue(pc, title)
  const issued = await f.wait('letters', title, '已签发')
  assert.equal(issued.data.issuedNo, row.data.letterNo)
  assert.equal(issued.data.materials, row.data.materials)
  return issued
}
async function verifyLetterDownload(page, issued) {
  const [name, id] = issued.data.materials.split('~')
  await page.reload()
  await page.locator('[aria-label="我的账户"]').tap()
  await page.getByText('函件与用印', { exact: true }).tap()
  await page.getByText(issued.title, { exact: true }).tap()
  const [download, response] = await Promise.all([
    page.waitForEvent('download'),
    page.waitForResponse(r => r.url().endsWith('/attachments/' + id)),
    page.getByText('查看 ' + name, { exact: true }).tap(),
  ])
  assert.equal(response.status(), 200)
  assert.equal(download.suggestedFilename(), name)
  assert.deepEqual(await readFile(await download.path()), await response.body())
}
test('手机申请刑函，电脑终审，核验 Word 后登记签发', async () => {
  const title = '手机刑事公函'
  await ui.letter(phone, title, '测试当事人')
  const pending = await submit('letters', title)
  assert.ok(!pending.data.letterNo && !pending.data.materials)
  await ui.pcApprove(desk, title)
  const issued = await issue(title, '测试当事人', '刑事一般格式')
  await verifyLetterDownload(phone, issued)
})
test('手机申请普通会见函，电脑终审生成 Word 并登记签发，手机可下载同一份文件', async () => {
  const title='手机普通会见函'
  await ui.launch(phone,'开函申请')
  await ui.choose(phone,'path','历史案件')
  await ui.choose(phone,'type','会见函')
  await ui.fill(phone,{title,oldNo:'QA-见001',proof:'历史卷宗',party:'会见测试甲',recipient:'示例看守所'})
  const pending=await submit('letters',title)
  assert.ok(!pending.data.materials)
  await ui.pcApprove(desk,title)
  const ready=await f.wait('letters',title,'待签发')
  assert.match(ready.data.materials,/会见函\.docx~/)
  assert.ok(!ready.data.letterNo)
  assert.equal(ready.data.letterFirmName,'远山律师事务所')
  await f.checkDoc(ready,'会见测试甲')
  await ui.pcIssue(pc,title)
  const issued=await f.wait('letters',title,'已签发')
  assert.match(issued.data.issuedNo,/^手机函-\d{4}-\d{4}$/)
  assert.equal(issued.data.materials,ready.data.materials)
  await verifyLetterDownload(phone,issued)
})
test('电脑申请民函，手机终审，电脑登记签发', async () => {
  const title = '电脑民事公函'
  await ui.pcLetter(pc, title)
  await f.wait('letters', title, '审批中')
  await ui.approve(reviewer, title)
  await issue(title, '测试原告', '民事一般格式')
})
for (const [title, mobile] of [
  ['手机用印电脑审核', false],
  ['手机用印手机审核', true],
]) {
  test(title + '，电脑第 2 页定位签发，验证原件及盖章 PDF', async () => {
    await ui.seal(phone, title)
    const pending = await submit('seals', title)
    assert.ok(!pending.data.stampedFile)
    if (mobile) await ui.approve(reviewer, title)
    else await ui.pcApprove(desk, title)
    await f.wait('seals', title, '待签发')
    await ui.pcStamp(pc, title)
    const result = await f.wait('seals', title, '已签发')
    assert.equal(result.data.usedSealName, '手机测试章')
    await f.checkPdf(result)
  })
}
test('手机上传并定位意见书，另一手机审批自动签发', async () => {
  const title = '手机意见书'
  await ui.opinion(phone, title)
  const pending = await submit('opinions', title)
  assert.ok(!pending.data.stampedFile)
  await ui.approve(reviewer, title)
  await f.checkPdf(await f.wait('opinions', title, '已签发'))
})
test('电脑上传并定位意见书，手机终审生成盖章 PDF', async () => {
  const title = '电脑意见书'
  await ui.pcOpinion(pc, title)
  await f.wait('opinions', title, '审批中')
  await ui.approve(reviewer, title)
  await f.checkPdf(await f.wait('opinions', title, '已签发'))
})
test('手机选择刚批准的案件发起开票，手机通过', async () => {
  const title = '手机开票'
  await ui.launch(phone, '开票申请')
  await ui.choose(phone, 'caseId', /手机受案/)
  await ui.fill(phone, {
    title,
    buyer: '测试甲方',
    taxId: '测试税号',
    amount: '1200',
    installment: '一期',
    reason: '测试提前开票',
  })
  const pending = await submit('invoices', title)
  assert.equal(pending.caseId, (await f.record('intake', '手机受案')).id)
  await ui.approve(reviewer, title)
  await f.wait('invoices', title, '待开票')
})
test('手机上传报销票据，手机审批至待付款', async () => {
  const title = '手机报销'
  await ui.expense(phone, title)
  const pending = await submit('expenses', title)
  assert.match(pending.data.materials, /手机报销\.pdf~/)
  await ui.approve(reviewer, title)
  await f.wait('expenses', title, '待付款')
})
test('电脑发起请假，手机通过', async () => {
  const title = '电脑请假'
  await ui.pcOffice(pc, title)
  await f.wait('office', title, '审批中')
  await ui.approve(reviewer, title)
  await f.wait('office', title, '已通过')
})
test('手机发起日常申请，电脑通过，另一单手机驳回', async () => {
  for (const title of ['手机请假', '手机请假驳回']) {
    await ui.launch(phone, '考勤与日常申请')
    await ui.fill(phone, { title, content: '跨端测试' })
    await submit('office', title)
    if (title === '手机请假') {
      await ui.pcApprove(desk, title)
      await f.wait('office', title, '已通过')
    } else {
      await ui.approve(reviewer, title, '驳回')
      await f.wait('office', title, '已拒绝')
    }
  }
})
test('历史退押单手机退回补正，重提后再由手机审批', async () => {
  const title = '历史待补正退押'
  for (const action of ['退回补正', '通过']) {
    await f.act('finance', 'legacy-refund', '提交审批')
    await ui.approve(reviewer, title, action)
    await f.wait('deposits', title, action === '通过' ? '待付款' : '待补正')
  }
})
test('纸卷借阅手机批准，登记归还', async () => {
  const title = '手机借阅'
  await f.save('archives', 'loans', {
    title,
    caseId: 'legacy-held',
    type: '纸卷借出',
    due: '2099-01-01',
    purpose: '复查',
  })
  await ui.approve(reviewer, title)
  const loan = await f.wait('loans', title, '借阅中')
  await f.act('archives', loan.id, '归还')
  assert.equal((await f.record('loans', title)).status, '已归还')
})
test('自定义采购表单绑定已发布版本，手机审批', async () => {
  await custom(f)
  await ui.approve(reviewer, '手机采购审批')
  await f.wait('applications', '手机采购审批', '已通过')
})
test('项目立项、范围变更、成果签发、结项四次手机审批并归档', async () => {
  await project(f, (title) => ui.approve(reviewer, title))
})
test('受案结案后发起归档，手机逐项核验后转行政交接', async () => {
  await archive(f, await f.record('intake', '手机受案'))
  await ui.approve(reviewer, '手机归档')
  await f.wait('archives', '手机归档', '待行政交接')
})

async function team() {
  if (!phones) {
    phones = await Promise.all(f.actors.map((p) => h.open(true, p.username, p.password)))
    const users = await Promise.all(
      phones.map(async (p) => (await (await p.request.get(h.h5 + '/api/auth/me')).json()).id),
    )
    assert.deepEqual(
      users,
      f.actors.map((p) => p.id),
    )
    assert.equal(new Set(users).size, 10)
  }
  return phones
}
async function tenSubmissions(kind, prefix, prepare, finalStatus) {
  const pages = await team()
  const titles = pages.map((p, i) => prefix + i)
  await Promise.all(pages.map((p, i) => prepare(p, titles[i], i)))
  await ui.batch('十人提交' + prefix, pages, pages.map(ui.primary))
  const records = async (status) => {
    const result = await Promise.all(titles.map((t) => f.wait(kind, t, status)))
    assert.equal((await f.rows()).filter((r) => r.kind === kind && r.title.startsWith(prefix)).length, 10)
    assert.deepEqual(
      result.map((r) => r.owner),
      f.actors.map((p) => p.id),
    )
    return result
  }
  const pending = await records('审批中')
  assert.ok(pending.every((r) => !r.data.stampedFile && !r.data.letterNo))
  const buttons = await Promise.all(pages.map((p, i) => ui.review(p, titles[(i + 1) % 10])))
  await ui.batch('十人交叉审批' + prefix, pages, buttons)
  await Promise.all(pages.map((p) => p.getByText('审批已通过', { exact: true }).waitFor({ timeout: 40000 })))
  return records(finalStatus)
}
test('十个手机账号同时提交十份刑函、互审，每份 Word 的号码及当事人正确', async () => {
  const items = await tenSubmissions(
    'letters',
    '十人开函',
    (p, title, i) => ui.letter(p, title, '申请人' + i),
    '待签发',
  )
  assert.equal(new Set(items.map((r) => r.data.letterNo)).size, 10)
  assert.equal(new Set(items.map((r) => r.data.materials)).size, 10)
  for (const [i, row] of items.entries()) await f.checkDoc(row, '申请人' + i + '涉嫌盗窃罪')
})
test('十个手机账号上传、预览、定位、同时提交意见书及交叉终审，生成十份 PDF', async () => {
  const items = await tenSubmissions('opinions', '联审意见书', ui.opinion, '已签发')
  assert.equal(new Set(items.map((r) => r.data.stampedFile)).size, 10)
  for (const [i, row] of items.entries()) {
    assert.equal(row.data.reviewedBy, f.actors[(i + 9) % 10].id)
    assert.ok(row.data.materials.startsWith(row.title + '.pdf~'))
    await f.checkPdf(row)
  }
})
test('十人手机抢同一份意见书，只有胜出者触发盖章', async () => {
  const pages = await team()
  const title = '十人争审'
  await ui.opinion(phone, title)
  await submit('opinions', title)
  const buttons = await Promise.all(pages.map((p) => ui.review(p, title)))
  const [winner] = await ui.batch('十手机抢审意见书', pages, buttons, 1)
  const issued = await f.wait('opinions', title, '已签发')
  assert.equal(issued.data.reviewedBy, f.actors[winner.i].id)
  await f.checkPdf(issued)
  await Promise.all(
    pages.map((p, i) =>
      i === winner.i
        ? p.getByText('审批已通过', { exact: true }).waitFor()
        : p.locator('.confirm-page .error-banner').waitFor(),
    ),
  )
})
test('五个手机和五个电脑同时抢办法律帮助公函，只生成一份 Word', async () => {
  const title = '跨端抢办'
  await ui.letter(phone, title, '法律帮助被告人', '法律帮助固定格式')
  await ui.fill(phone, { recipient: '测试区人民法院' })
  await submit('letters', title)
  await ui.mixedReview(h, await team(), title)
  await issue(title, '法律帮助被告人', '法律帮助固定格式')
})

test('十个手机账号独立上传受案材料、同时取号并互审，十案编号唯一', async () => {
  const rows = await tenSubmissions('intake', '十人受案', (p, t, i) => ui.intake(p, t, String(i)), '办理中')
  assert.equal(new Set(rows.map((row) => row.data.contractFiles)).size, 10)
  assert.equal(new Set(rows.map((row) => row.data.otherFiles)).size, 10)
  assert.equal(new Set(rows.map((row) => row.data.caseNo)).size, 10)
  for (const [i, row] of rows.entries()) {
    assert.equal(row.data.intakeNo, row.data.caseNo)
    assert.match(row.data.caseNo, /^（\d{4}）律民代字第\d{3}号$/)
    assert.ok(row.data.contractFiles.startsWith('服务委托' + i + '.pdf~'))
    assert.ok(row.data.otherFiles.startsWith('其他材料' + i + '.pdf~'))
  }
})
test('电脑申请、手机退回补正、申请人在手机修改重提，电脑通过', async () => {
  const title = '跨端请假补正'
  await ui.pcOffice(pc, title)
  const original = await f.wait('office', title, '审批中')
  await ui.approve(reviewer, title, '退回补正')
  await f.wait('office', title, '待补正')
  await phone.reload()
  await phone.locator('.tab-bar').getByText('审批', { exact: true }).tap()
  await phone.getByText('我发起的', { exact: true }).first().tap()
  const application = phone.locator('.approval-item').filter({ hasText: title }).first()
  await application.waitFor()
  assert.equal(await phone.getByText('查看流程', { exact: true }).count(), 0)
  await application.tap()
  await phone.getByText('流程记录', { exact: true }).waitFor()
  await phone.getByText('补正并重新提交', { exact: true }).tap()
  await ui.fill(phone, { content: '补正后的说明' })
  const updated = await submit('office', title)
  assert.equal(updated.id, original.id)
  assert.equal(updated.data.content, '补正后的说明')
  await ui.pcApprove(desk, title)
  await f.wait('office', title, '已通过')
})
test('电脑发起全员会签，十个手机账号同时签署，每人只计一次', async () => {
  const pages = await team()
  const roleId = await f.createGroup()
  await f.publish('日常申请', {}, { roleId, approvalMode: 'all' })
  const title = '手机十人会签'
  await ui.pcOffice(pc, title)
  await f.wait('office', title, '审批中')
  const buttons = await Promise.all(pages.map((p) => ui.review(p, title)))
  await ui.batch('十人会签', pages, buttons)
  await f.wait('office', title, '已通过')
  await Promise.all(pages.map((p) => p.getByText('审批已通过', { exact: true }).waitFor({ timeout: 35000 })))
})
