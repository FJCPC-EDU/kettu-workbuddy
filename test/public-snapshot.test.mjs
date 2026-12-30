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
  assert.deepEqual(Object.keys(p.exports).sort(), ['accounts', 'status'])
  for (const type of ['tasks.list', 'tasks.run']) {
    const error = await p.sendFromPanel({ type, id: a.id }, (m) => m.type === 'error')
    assert.match(error.message, /停用/)
    assert.doesNotMatch(JSON.stringify(error), /Fixture retired task cache/)
  }
  const snap = await p.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(snap.data.job, undefined)
  assert.equal(snap.data.taskList, undefined)
  assert.equal(snap.data.settings.autoTasks, undefined)
  await p.emit('background.wake', {})
  assert.equal(p.store.get('job').id, retired.id, 'wake never starts a replacement activity job')
  assert.deepEqual(p.requests, [])
  assert.deepEqual(p.store.get('tasks-live'), [{ accountName: 'Fixture retired task cache' }])
  assert.deepEqual(p.store.get('task-checkpoint').job, retired)
})

test('unactivated international trials do not trigger a model request or trial claim', async () => {
  const p = loadPlugin({ storage: storageWithAccounts([a]), now })
  await p.settle()
  const [result] = await p.emit('network.request', { id: 'x', from: '127.0.0.1', path: '/v1/intl/chat/completions', method: 'POST',
    body: JSON.stringify({ model: 'workbuddy-ai:fixture', messages: [{ role: 'user', content: 'trial' }] }) })
  assert.equal(result.status, 409)
  assert.equal(p.requests.length + p.nativeSent.length, 0)
  assert.deepEqual(p.store.get('account:' + a.id), a)
})
