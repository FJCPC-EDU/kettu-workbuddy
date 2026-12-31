import assert from 'node:assert/strict'
import test from 'node:test'
import { apiResponse, loadPlugin, makeAccount, storageWithAccounts } from './helpers.mjs'

const now = Date.parse('2027-01-10T09:10:00+08:00')
const a = makeAccount({ site: 'workbuddy-ai', expires: now + 7 * 86400e3 })

test('W19: old activity tools, panel actions, schedule and cached jobs stay unavailable', async () => {
  const retired = { id: 'fixture-old-job', kind: 'tasks', state: 'running', results: [] }
  const p = loadPlugin({
    now,
    prefs: { registerProviders: false, autoCheckin: false, checkinTime: '23:59', autoTasks: true, taskTimes: '09:05' },
    storage: {
      ...storageWithAccounts([a]), job: retired,
      'task-checkpoint': { at: now, state: { salt: 'f'.repeat(32) }, job: retired },
      'tasks-live': [{ accountName: 'Fixture retired task cache' }],
    },
    fetch: async () => apiResponse({ Response: { Data: { Accounts: [] } } }),
  })
  await p.settle()
  assert.deepEqual(Object.keys(p.exports).sort(), ['accounts', 'checkin', 'status'])
  for (const type of ['tasks.list', 'tasks.run']) {
    const error = await p.sendFromPanel({ type, id: a.id }, (m) => m.type === 'error')
    assert.match(error.message, /未知操作/)
    assert.doesNotMatch(JSON.stringify(error), /Fixture retired task cache/)
  }
  const snap = await p.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(snap.data.job, null)
  assert.equal(snap.data.taskList, undefined)
  assert.equal(snap.data.settings.autoTasks, undefined)
  await p.emit('background.wake', {})
  assert.equal(p.store.get('job').id, retired.id, 'wake never starts a replacement activity job')
  const reads = new Set(['POST https://www.workbuddy.ai/v2/billing/meter/get-user-resource',
    'POST https://www.workbuddy.ai/v2/billing/meter/checkin-activity-status',
    'GET https://www.workbuddy.ai/activity/growth/streak', 'GET https://www.workbuddy.ai/activity/growth/heatmap'])
  assert.ok(p.requests.length > 0, 'the normal background refresh still runs')
  assert.ok(p.requests.every(r => reads.has(r.init.method + ' ' + r.url)))
})

test('an unactivated trial gets a cooldown, with no enrollment or trial claim', async () => {
  const p = loadPlugin({
    now,
    prefs: { registerProviders: false, autoCheckin: false },
    storage: storageWithAccounts([a]),
    fetch: async () => apiResponse({}),
    open: async () => ({ status: 429, headers: {}, handle: 'fixture-upstream' }),
    read: async () => ({ data: JSON.stringify({ error: { code: 14017, message: 'trial version is not yet activated' } }), done: true }),
  })
  await p.settle()
  const [answer] = await p.emit('network.request', {
    id: 'fixture-request', listener: 'WorkBuddy models', method: 'POST', path: '/v1/intl/chat/completions',
    body: JSON.stringify({ model: 'fixture-model', messages: [{ role: 'user', content: 'Fixture message' }] }),
  })
  assert.equal(answer.status, 429)
  assert.equal(p.requests.filter((r) => r.open).length, 1)
  assert.ok(p.requests.every((r) => ['/v3/config', '/v2/chat/completions'].includes(new URL(r.url).pathname)))
  const snap = await p.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  const block = snap.data.accounts[0].routingBlocks.find((r) => r.reason === 'trial-not-activated')
  assert.ok(block)
  assert.equal(block.until, now + 600000)
})
