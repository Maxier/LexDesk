import assert from 'node:assert/strict'
import test from 'node:test'

// Run against the Vite proxy or the API directly.
const base = process.env.LEXDESK_URL ?? 'http://127.0.0.1:5178'
const databaseOnline = process.env.LEXDESK_EXPECT_DB !== 'offline'

test('the API process answers the liveness probe', async () => {
  const response = await fetch(new URL('/api/health/live', base))
  assert.equal(response.status, 200)
  assert.equal((await response.json()).status, 'up')
})

test('readiness reflects a real database round trip', async () => {
  const response = await fetch(new URL('/api/health/ready', base))
  assert.equal(response.status, databaseOnline ? 200 : 503)
  const health = await response.json()
  assert.equal(health.database, databaseOnline ? 'connected' : 'unavailable')
  assert.ok(Number.isFinite(Date.parse(health.checkedAt)))
})
