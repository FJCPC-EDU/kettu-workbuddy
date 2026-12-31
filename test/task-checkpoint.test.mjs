import test from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin, apiResponse, makeAccount, storageWithAccounts } from './helpers.mjs'

const pathOf = (url) => new URL(url).pathname
const bjDay = (at) => new Date((at === undefined ? Date.now() : at) + 8 * 3600e3).toISOString().slice(0, 10)
const FAR = { expires: Date.parse('2027-06-01T00:00:00Z'), refreshExpiresAt: Date.parse('2027-07-01T00:00:00Z') }

function checkinFetch(uidOk) {
  return async (url, init) => {
    const path = pathOf(url)
    const uid = init && init.headers && init.headers['X-User-Id']
    if (uidOk && uid !== uidOk) return new Promise(() => {}) // the second account hangs, simulating a crash mid-job
    if (path === '/activity/growth/streak') return apiResponse({ streak: { days: 2 } })
    if (path === '/v2/billing/meter/checkin-activity-status') return apiResponse({ active: true, today_checked_in: true })
    return apiResponse({})
  }
}

test('B7: check-in progress is checkpointed atomically (state + job in one key) and recovered after a crash', async () => {
  const a1 = makeAccount({ ...FAR, id: 'wb_a1', uid: 'u-a1', name: '账号一', access: 'access-token-aaaa', refresh: 'refresh-token-aaaa' })
  const a2 = makeAccount({ ...FAR, id: 'wb_a2', uid: 'u-a2', name: '账号二', access: 'access-token-bbbb', refresh: 'refresh-token-bbbb' })
  const p = loadPlugin({
    storage: storageWithAccounts([a1, a2]),
    prefs: { registerProviders: false, autoCheckin: false },
    instrument: (source) => source + '\nexports.jobs = { start: wbStartJob };',
    fetch: checkinFetch('u-a1'),
  })
  await p.settle()
  const day = bjDay()
  const started = await p.exports.jobs.start({ kind: 'checkin', accountIds: [a1.id, a2.id], slot: { kind: 'checkin', day, at: '09:05' } })
  assert.equal(started.job.progress.total, 2)
  const cp = await p.waitFor(() => {
    const cur = p.store.get('task-checkpoint')
    return cur && cur.job && cur.job.results && cur.job.results.length === 1 ? cur : null
  })
  assert.equal(cp.job.state, 'running')
  assert.equal(cp.job.results[0].accountId, 'wb_a1')
  assert.equal(cp.job.progress.done, 1)
  assert.deepEqual(cp.state.slots.checkin.settled['09:05'], [a1.id], 'progress state landed in the same checkpoint record')
  // Neither canonical half has the new progress: the checkpoint is the only place it exists,
  // so a crash cannot leave state without job or job without state.
  assert.equal(p.store.get('runstate')?.slots?.checkin, undefined)
  assert.equal(p.store.get('job').results.length, 0)

  // Reload from exactly that storage snapshot: boot restores both halves and marks the job interrupted.
  const storage = Object.fromEntries(p.store)
  const q = loadPlugin({
    storage,
    prefs: { registerProviders: false, autoCheckin: false },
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
  assert.deepEqual(q.store.get('runstate').slots.checkin.settled['09:05'], [a1.id], 'check-in slot progress was restored together with the job')
  assert.equal(q.store.has('task-checkpoint'), false, 'checkpoint is consumed after recovery')
})

test('B7: a finished job clears its checkpoint and mirrors the state; a stale checkpoint never overwrites a finished job', async () => {
  const a1 = makeAccount({ ...FAR, id: 'wb_ok', uid: 'u-ok', name: '正常', access: 'access-token-aaaa', refresh: 'refresh-token-aaaa' })
  const p = loadPlugin({
    storage: storageWithAccounts([a1]),
    prefs: { registerProviders: false, autoCheckin: false },
    instrument: (source) => source + '\nexports.jobs = { start: wbStartJob };',
    fetch: checkinFetch('u-ok'),
  })
  await p.settle()
  const day = bjDay()
  const started = await p.exports.jobs.start({ kind: 'checkin', accountIds: [a1.id], slot: { kind: 'checkin', day, at: '09:05' } })
  assert.ok(started.job)
  const done = await p.waitFor(() => {
    const job = p.store.get('job')
    return job && job.state === 'done' ? job : null
  })
  assert.equal(done.results.length, 1)
  assert.equal(p.store.has('task-checkpoint'), false, 'checkpoint removed once the final job record is saved')
  assert.equal(p.store.get('runstate').slots.checkin.slots['09:05'], true, 'final state mirrored to runstate')

  // A crash between the final job save and checkpoint removal leaves a stale running checkpoint.
  const stale = {
    ...Object.fromEntries(p.store),
    'task-checkpoint': { at: Date.now() + 1, state: { salt: 'b'.repeat(32), slots: { checkin: { day: '1999-01-01' } }, restricted: {} }, job: { ...done, state: 'running', finishedAt: 0, results: [] } },
  }
  const q = loadPlugin({ storage: stale, prefs: { registerProviders: false, autoCheckin: false }, fetch: async () => apiResponse({}) })
  await q.settle()
  await q.waitFor(() => q.store.has('task-checkpoint') === false)
  assert.equal(q.store.get('job').state, 'done', 'a finished job record wins over a stale checkpoint of the same job')
  assert.equal(q.store.get('runstate').slots.checkin.slots['09:05'], true, 'stale checkpoint state was not restored')
})
