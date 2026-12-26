import assert from 'node:assert/strict'

// Exercise a newer frontend against the pre-role catalog and an incomplete detail response.
export async function checkLegacyPersonnel(page, base) {
  const person = {
    id: 'e5ced649-0ba2-491f-a427-5c2cabe11ccb', username: 'compat', displayName: '旧接口人员',
    enabled: true, revision: 1, departmentIds: [],
  }
  let saved
  const route = '**/api/config/people{,/**}'
  await page.route(route, async request => {
    if (request.request().method() === 'PUT') {
      saved = request.request().postDataJSON()
      await request.fulfill({ json: { id: person.id, revision: 2 } })
    } else if (new URL(request.request().url()).pathname.endsWith('/people')) {
      await request.fulfill({ json: { people: [person], departments: [] } })
    } else {
      await request.fulfill({ json: { ...person, roleIds: null, accountRoleIds: 'invalid' } })
    }
  })
  try {
    await page.goto(base + '/#/settings/people')
    await page.reload()
    await page.getByRole('row').filter({ hasText: person.displayName }).getByText('角色信息未提供').waitFor()
    await page.getByRole('button', { name: '编辑 ' + person.displayName }).click()
    const edit = page.getByRole('dialog', { name: '编辑人员' })
    assert.ok(await edit.getByLabel('业务角色', { exact: true }).isDisabled())
    assert.ok(await edit.getByLabel('审批与配置角色', { exact: true }).isDisabled())
    await edit.getByLabel('办公电话').fill('010-55550101')
    await edit.getByRole('button', { name: '保存人员' }).click()
    await edit.waitFor({ state: 'hidden' })
    assert.equal(saved.phone, '010-55550101')
    for (const key of ['roleIds','originalRoleIds','accountRoleIds','originalAccountRoleIds'])
      assert.equal(Object.hasOwn(saved, key), false)
  } finally {
    await page.unroute(route)
  }
}
