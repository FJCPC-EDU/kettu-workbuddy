import test from 'node:test'
import assert from 'node:assert/strict'
import { loadCodeBuddy, makeAccount, cliRequest, cliRows, cliSnapshot, assertLocalOnly, assertRetired } from './helpers.mjs'

for (const proof of ['private-proof', 'a'.repeat(131072), 'b'.repeat(131073), 'invalid\nproof']) {
  test('old proof is dormant and absent from all CLI messages, size ' + proof.length, async () => {
    const accounts = [makeAccount({ deviceToken: proof }), makeAccount({ id: 'other', uid: 'peer', device_token: proof })]
    const storage = { 'device-token': proof, 'device-tokens': { global: proof, accounts: { [accounts[0].uid]: proof } },
      'device-token-desktop': { at: Date.now(), token: proof }, 'device-token-status': { source: 'private-sdk' } }
    const p = loadCodeBuddy({ accounts, storage })
    await p.settle()
    await assertRetired(p, 'deviceToken.refresh')
    const replies = await Promise.all([cliRequest(p, 'a'),cliRequest(p, 'b')])
    assert.deepEqual(replies.map(r => r.status), [200,200])
    await cliRows(p, 2)
    p.clock.now += 900000
    await p.emit('background.wake')
    const snapshot = await cliSnapshot(p)
    assert.equal(snapshot.deviceToken, undefined)
    for (const [key,value] of Object.entries(storage)) {
      assert.deepEqual(p.store.get(key), value)
      assert.equal(p.calls.some(c => c.args[0] === key), false)
    }
    const output = JSON.stringify([p.nativeSent, p.posted, p.logs, p.statuses, p.notifications])
    assert.ok(!output.includes(JSON.stringify(proof).slice(1,-1)))
    assert.doesNotMatch(output,/private-sdk|deviceToken|device_token|X-Device-Token/)
    assertLocalOnly(p)
  })
}
