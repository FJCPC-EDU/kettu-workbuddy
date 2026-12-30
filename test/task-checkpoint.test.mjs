import test from 'node:test'
import assert from 'node:assert/strict'
import { checkRetiredJobs } from './helpers.mjs'

for (const kind of ['checkin','refresh']) for (const status of ['running','done','failed','interrupted']) {
  test(kind + ' checkpoint is archival on restart even when ' + status, async () => {
    const job = { id: 'legacy', kind, state: status, progress: { done: 1, total: 2 }, results: [{ accountId: 'a', text: 'private-job-detail' }] }
    const state = { salt: 'e'.repeat(32), slots: { checkin: { day: '2026-12-28', slots: { '09:05': true } } } }
    const storage = { job, 'task-checkpoint': { at: Date.now(), state, job }, runstate: { ...state, slots: {} } }
    const p = await checkRetiredJobs({ storage })
    assert.doesNotMatch(JSON.stringify(p.posted), /private-job-detail/)
    assert.equal(p.calls.some(c => c.name === 'storage.get' && ['task-checkpoint','job'].includes(c.args[0])), false)
  })
}
