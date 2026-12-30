import test from 'node:test'
import assert from 'node:assert/strict'
import { checkRetiredJobs, makeAccount } from './helpers.mjs'

for (const kind of ['checkin','refresh']) for (const count of [1,2,4]) {
  test(kind + ' with ' + count + ' accounts never starts an inter-account wait or a job', async () => {
    const accounts = Array.from({ length: count }, (_, i) => makeAccount({ id: 'id-' + i, uid: 'uid-' + i }))
    const p = await checkRetiredJobs({ accounts, messages: [{ type: kind + '.run', ids: accounts.map(a => a.id) }, { type: 'account.' + kind, id: accounts[0].id }] })
    assert.equal(p.timeouts.some(t => t >= 60000), false)
    assert.equal(p.posted.some(v => v.message.type === 'job'), false)
    assert.equal(p.store.has('task-checkpoint'), false)
    assert.equal(p.store.has('job'), false)
  })
}
