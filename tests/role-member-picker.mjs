import assert from 'node:assert/strict'

export async function checkLargeRoleMembership(page, base) {
  const workspace = '**/api/oa/workspace'
  const save = '**/api/oa/settings/commands'
  const actor = await (await page.request.get(base + '/api/auth/me')).json()
  const staff = Array.from({ length: 99 }, (_, i) => {
    const number = String(i + 1).padStart(3, '0')
    return { id: 'test-member-' + number, kind: 'people', title: i < 2 ? '同名成员' : '成员' + number,
      status: '启用', data: { account: 'staff.' + number }, history: [] }
  })
  let saved = [staff[0].id]
  await page.route(workspace, async route => {
    const view = await (await route.fetch()).json()
    view.store.rows = view.store.rows.filter(r => r.kind !== 'people' || r.id === actor.id).concat(staff)
    view.store.rows.find(r => r.id === 'reviewer').data.members = saved.join('、')
    await route.fulfill({ json: view })
  })
  await page.route(save, async route => {
    const { command } = route.request().postDataJSON()
    assert.equal(command.id, 'reviewer')
    saved = command.values.members.split('、')
    await route.fulfill({ status: 204 })
  })
  const viewport = page.viewportSize()
  try {
    await page.goto(base + '/#/settings/roles')
    await page.reload()
    await page.getByLabel('搜索记录').fill('受案审查员')
    const row = page.getByRole('row').filter({ has: page.getByRole('button', { name: '受案审查员', exact: true }) })
    await row.getByRole('button', { name: '编辑', exact: true }).click()
    const editor = page.getByRole('dialog', { name: '编辑角色', exact: true })
    const choose = editor.getByRole('button', { name: '选择成员' })
    await choose.click()
    const picker = page.getByRole('dialog', { name: '选择授权成员' })
    const search = picker.getByRole('textbox', { name: '搜索成员' })
    const onlySelected = picker.getByRole('checkbox', { name: /只看已选/ })
    const member = account => picker.getByRole('checkbox', { name: new RegExp(' · staff\\.' + account + '$') })
    assert.ok(await member('001').isChecked())
    assert.equal(await picker.locator('tbody tr[data-row-key]').count(), 10)
    await picker.getByText('共 100 人', { exact: true }).waitFor()
    await picker.locator('.ant-pagination-next button').click()
    const selectPage = picker.getByRole('checkbox', { name: '全选本页成员' })
    await selectPage.check()
    await picker.getByRole('checkbox', { name: '只看已选（11）' }).waitFor()
    await selectPage.uncheck()
    await member('019').check()
    await search.fill('STAFF.099')
    await member('099').check()
    await search.fill('同名成员')
    assert.ok(await member('001').isChecked())
    assert.equal(await member('002').isChecked(), false)
    await search.fill('')
    await page.setViewportSize({ width: 390, height: 844 })
    assert.ok(await picker.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    await onlySelected.check()
    assert.equal(await picker.locator('tbody tr[data-row-key]').count(), 3)
    await member('001').click()
    await member('001').waitFor({ state: 'hidden' })
    await picker.getByRole('button', { name: /确\s*定/ }).click()
    await picker.waitFor({ state: 'hidden' })
    await choose.click()
    await onlySelected.check()
    assert.ok(await member('019').isChecked())
    assert.ok(await member('099').isChecked())
    await member('019').click()
    await member('019').waitFor({ state: 'hidden' })
    await picker.getByRole('button', { name: /取\s*消/ }).click()
    await picker.waitFor({ state: 'hidden' })
    await editor.getByRole('button', { name: /保\s*存/ }).click()
    await editor.waitFor({ state: 'hidden' })
    assert.deepEqual(saved.sort(), [staff[18].id, staff[98].id].sort())
  } finally {
    await page.unroute(save)
    await page.unroute(workspace)
    if (viewport) await page.setViewportSize(viewport)
    await page.reload()
  }
}
