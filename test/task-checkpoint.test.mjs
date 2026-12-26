import test from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin, apiResponse, makeAccount, storageWithAccounts } from './helpers.mjs'

const pathOf = (url) => new URL(url).pathname
const bjDay = (at) => new Date((at === undefined ? Date.now() : at) + 8 * 3600e3).toISOString().slice(0, 10)
const FAR = { expires: Date.parse('2027-06-01T00:00:00Z'), refreshExpiresAt: Date.parse('2027-07-01T00:00:00Z') }

function activityFetch(uidOk) {
  return async (url, init) => {
    const path = pathOf(url)
    const uid = init && init.headers && init.headers['X-User-Id']
    if (uidOk && uid !== uidOk) return new Promise(() => {}) // the second account hangs, simulating a crash mid-job
    if (path === '/activity/growth/streak') return apiResponse({ streak: { days: 2 } })
    if (path === '/v2/report') return apiResponse({})
    return apiResponse({})
  }
}

test('B7: task progress is checkpointed atomically (state + job in one key) and recovered after a crash', async () => {
  const a1 = makeAccount({ ...FAR, id: 'wb_a1', uid: 'u-a1', name: '账号一', access: 'access-token-aaaa', refresh: 'refresh-token-aaaa' })
  const a2 = makeAccount({ ...FAR, id: 'wb_a2', uid: 'u-a2', name: '账号二', access: 'access-token-bbbb', refresh: 'refresh-token-bbbb' })
  const p = loadPlugin({
    storage: storageWithAccounts([a1, a2]),
    prefs: { registerProviders: false, autoCheckin: false, autoTasks: false },
    fetch: activityFetch('u-a1'),
  })
  await p.settle()
  const started = await p.exports.run_tasks({ action: 'activity' })
  assert.ok(started.includes('已开始'), started)
  const day = bjDay()
  const cp = await p.waitFor(() => {
    const cur = p.store.get('task-checkpoint')
    return cur && cur.job && cur.job.results && cur.job.results.length === 1 ? cur : null
  })
  assert.equal(cp.job.state, 'running')
  assert.equal(cp.job.results[0].accountId, 'wb_a1')
  assert.equal(cp.job.progress.done, 1)
  assert.equal(cp.state.daily['wb_a1:activity'], day, 'progress state landed in the same checkpoint record')
  // Neither canonical half has the new progress: the checkpoint is the only place it exists,
  // so a crash cannot leave state without job or job without state.
  assert.equal(((p.store.get('runstate') || {}).daily || {})['wb_a1:activity'], undefined)
  assert.equal(p.store.get('job').results.length, 0)

  // Reload from exactly that storage snapshot: boot restores both halves and marks the job interrupted.
  const storage = Object.fromEntries(p.store)
  const q = loadPlugin({
    storage,
    prefs: { registerProviders: false, autoCheckin: false, autoTasks: false },
    fetch: async () => apiResponse({}),
  })
  await q.settle()
  const restoredJob = await q.waitFor(() => {
    const job = q.store.get('job')
    return job && job.state === 'interrupted' ? job : null
  })
  assert.equal(restoredJob.results.length, 1, 'job results from the checkpoint survived the reload')
  assert.equal(restoredJob.results[0].accountId, 'wb_a1')
  assert.equal(restoredJob.progress.done, 1)
  assert.equal(q.store.get('runstate').daily['wb_a1:activity'], day, 'daily progress state was restored together with the job')
  assert.equal(q.store.has('task-checkpoint'), false, 'checkpoint is consumed after recovery')
})

test('B7: a finished job clears its checkpoint and mirrors the state; a stale checkpoint never overwrites a finished job', async () => {
  const a1 = makeAccount({ ...FAR, id: 'wb_ok', uid: 'u-ok', name: '正常', access: 'access-token-aaaa', refresh: 'refresh-token-aaaa' })
  const p = loadPlugin({
    storage: storageWithAccounts([a1]),
    prefs: { registerProviders: false, autoCheckin: false, autoTasks: false },
    fetch: activityFetch('u-ok'),
  })
  await p.settle()
  await p.exports.run_tasks({ action: 'activity' })
  const done = await p.waitFor(() => {
    const job = p.store.get('job')
    return job && job.state === 'done' ? job : null
  })
  assert.equal(done.results.length, 1)
  assert.equal(p.store.has('task-checkpoint'), false, 'checkpoint removed once the final job record is saved')
  assert.equal(p.store.get('runstate').daily['wb_ok:activity'], bjDay(), 'final state mirrored to runstate')

  // A crash between the final job save and checkpoint removal leaves a stale running checkpoint.
  const stale = {
    ...Object.fromEntries(p.store),
    'task-checkpoint': { at: Date.now() + 1, state: { salt: 'b'.repeat(32), daily: { 'wb_ok:activity': '1999-01-01' }, reports: {}, taskStops: {}, shares: {}, slots: {}, restricted: {} }, job: { ...done, state: 'running', finishedAt: 0, results: [] } },
  }
  const q = loadPlugin({ storage: stale, prefs: { registerProviders: false, autoCheckin: false, autoTasks: false }, fetch: async () => apiResponse({}) })
  await q.settle()
  await q.waitFor(() => q.store.has('task-checkpoint') === false)
  assert.equal(q.store.get('job').state, 'done', 'a finished job record wins over a stale checkpoint of the same job')
  assert.equal(q.store.get('runstate').daily['wb_ok:activity'], bjDay(), 'stale checkpoint state was not restored')
})
