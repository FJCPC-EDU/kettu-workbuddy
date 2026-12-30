import test from 'node:test'
import assert from 'node:assert/strict'
import { loadCodeBuddy, makeAccount, cliSnapshot, assertRetiredService, assertLocalOnly } from './helpers.mjs'

const beforeMidnight = Date.parse('2026-06-15T15:59:55Z')
const nextDay = beforeMidnight + 11000
const day = '2026-06-15'
const firstId = 'video_fixture_one'
const secondId = 'video_fixture_two'

function queuedVideo(id, account, credit) {
  return { id, upstreamId: String(credit), accountId: account.id, accountName: account.name,
    model: 'fixture-video', source: 'http', status: 'queued' }
}

for (const status of ['queued','completed','cancelled','lost']) {
  test('archived ' + status + ' videos keep credit once across midnight and restart', async () => {
    const account = makeAccount()
    const tasks = [queuedVideo(firstId, account, 4), { ...queuedVideo(secondId, account, 7), status }]
    const ledger = { day, total: 4, count: 1, videoCredits: [firstId], calls: { total: 0 }, byKind: { video: 4 } }
    const p = loadCodeBuddy({ now: beforeMidnight, accounts: [account], storage: { 'media-tasks': tasks, 'credit-daily': ledger } })
    await p.settle()
    const before = await cliSnapshot(p)
    assert.equal(before.usage.total, 4)
    assert.equal(before.usage.mediaCredits, 4)
    assert.equal(before.usage.callsTotal, 0)
    for (const id of [firstId,secondId]) await assertRetiredService(p, '/v1/videos/' + id, {}, { method: 'GET' })
    p.clock.now = nextDay
    await p.emit('background.wake')
    const q = loadCodeBuddy({ now: nextDay, storage: Object.fromEntries(p.store) })
    await q.settle()
    const after = await cliSnapshot(q)
    assert.equal(after.usage.total, 0)
    assert.deepEqual(after.usage.history, [{ day, total: 4, count: 1 }])
    assert.deepEqual(q.store.get('media-tasks'), tasks)
    assert.equal(q.calls.some(c => c.args[0] === 'media-tasks'), false)
    assertLocalOnly(q)
  })
}
