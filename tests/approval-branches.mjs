import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

// Walk a second request through the unsuccessful exits before testing the happy path.
// Read the actual source and the other person's inbox after each transition.
export async function exerciseBranches(owner, reviewer, id, resubmit, check = () => {}) {
  const pending = async () => {
    const response = await reviewer.get('/api/oa/approval/pages/pending')
    assert.equal(response.status, 200)
    return (await response.json()).filter(row => row.data.source === id)
  }
  const instances = new Set()
  for (const [action, status] of [['撤回','已撤回'],['退补','待补正'],['拒绝','已拒绝']]) {
    const tasks = await pending()
    assert.equal(tasks.length, 1, action + '前应有唯一待办')
    const [task] = tasks
    assert.equal(task.data.engine, 'flowable')
    assert.ok(task.data.instanceId && !instances.has(task.data.instanceId), '重提应创建独立的流程实例')
    instances.add(task.data.instanceId)
    const decide = (user, action) => user.write('/api/oa/approval/commands', 'POST', {
      requestId: randomUUID(), command: {type:'action',id:task.id,action,values:{note:'测试'+action}},
    })
    const response = await decide(action === '撤回' ? owner : reviewer, action)
    assert.equal(response.status, 204, action + ' ' + (await response.text()).slice(0,250))
    assert.equal((await pending()).length, 0, action + '后待办应消失')
    const stale = await decide(reviewer, '通过')
    assert.ok([400,403,404,409].includes(stale.status), action + '后旧待办不能通过 ' + stale.status)
    const source = (await (await owner.get('/api/oa/workspace')).json()).store.rows.find(r=>r.id===id)
    assert.equal(source?.status, status)
    assert.ok(!source.data.letterNo && !source.data.issuedNo && !source.data.stampedFile)
    await check(source, action)
    if (action !== '拒绝') await resubmit(task)
  }
}
