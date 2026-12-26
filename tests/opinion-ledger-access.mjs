import assert from 'node:assert/strict'

// Reproduce a stale menu after the server has denied access to the ledger.
export async function checkOpinionLedgerAccess(page) {
  const ledger = page.getByRole('region', { name: '合同审查意见书', exact: true })
  const add = ledger.getByRole('button', { name: /新增合同审查意见书/ })
  const path = '/api/oa/letters/pages/opinions/list'
  await add.waitFor()
  assert.equal(await ledger.getByText('无权访问此页面', { exact: true }).count(), 0)
  const deny = async route => {
    await route.fulfill({ status: 403, json: { message: '无权访问此页面' } })
  }
  const pattern = '**' + path + '?*'
  await page.route(pattern, deny)
  try {
    await page.reload()
    await ledger.getByText('当前账号无权访问此页面', { exact: true }).waitFor()
    assert.equal(await add.count(), 0)
    assert.equal(await ledger.getByRole('button', { name: /导出/ }).count(), 0)
    assert.equal(await ledger.locator('.ant-table, .filter-card').count(), 0)
  } finally {
    await page.unroute(pattern, deny)
  }
  const response = page.waitForResponse(r => new URL(r.url()).pathname === path)
  await page.reload()
  assert.equal((await response).status(), 200)
  await add.waitFor()
}
