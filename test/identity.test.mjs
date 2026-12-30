import test from 'node:test'
import assert from 'node:assert/strict'
import { loadCodeBuddy, makeAccount, cliRequest, cliRows, cliSnapshot, cliLogin, cliText, assertLocalOnly, assertRetired } from './helpers.mjs'

// These flags used to select different HTTP endpoints and authentication headers.
// The CLI must be the only transport, including on upgrades with saved flags.
const privateMarker = /private-device|fixture-agent|private-header|access-token|refresh-token|User-Agent|X-Device-Token/i
for (const site of ['workbuddy','workbuddy-ai']) for (const identity of ['desktop','vscode','cli']) for (const enterpriseId of ['', 'team']) {
  test([site, identity, enterpriseId || 'personal'].join(' ') + ' cannot revive a previous transport', async () => {
    const account = makeAccount({ site, identity, enterpriseId, userAgent: 'fixture-agent', deviceToken: 'private-device' })
    const p = loadCodeBuddy({ accounts: [account], prefs: { registerProviders: true } })
    await p.settle()
    const eligible = site === 'workbuddy' && !enterpriseId
    const answer = await cliRequest(p, 'chat', {}, { headers: { 'user-agent': 'private-header', 'x-device-token': 'private-device' } })
    assert.equal(answer.status, eligible ? 200 : 409)
    if (eligible) assert.equal((await cliRows(p))[0].localCLI, true)
    assert.equal(p.cli.sent.length, eligible ? 1 : 0)
    const view = await cliSnapshot(p)
    assert.equal(view.accounts[0].codebuddy.enabled, eligible)
    for (const key of ['windowsCLI', 'identity', 'userAgent', 'deviceToken']) assert.equal(view.accounts[0][key], undefined)
    assert.doesNotMatch(JSON.stringify([view, p.nativeSent, p.logs, await p.exports.accounts(), await p.exports.status()]), privateMarker)
    assert.deepEqual(p.store.get('account:' + account.id), account)
    assertLocalOnly(p)
  })
}

for (const identity of ['desktop','vscode','cli','unknown']) test('old identity actions cannot alter an in-flight CLI turn or its retry ' + identity, async () => {
  let release
  const p = loadCodeBuddy({ cli: { open: () => new Promise(r => { release = r }) } })
  await p.settle()
  const pending = cliRequest(p, 'first')
  await p.waitFor(() => release)
  const before = structuredClone(p.store.get('account:wb_acc1'))
  await assertRetired(p, { type: 'account.identity', identity, id: 'wb_acc1', userAgent: 'fixture-agent' })
  release()
  assert.equal((await pending).status, 200)
  await cliRows(p)
  p.cli.open = () => ({ code: 'rate' })
  assert.equal((await cliRequest(p, 'again')).status, 429)
  assert.equal(p.nativeSent.filter(f => f.type === 'cliOpen').length, 2)
  assert.deepEqual(p.store.get('account:wb_acc1'), before)
  assert.doesNotMatch(JSON.stringify(p.nativeSent), privateMarker)
  assertLocalOnly(p)
})

for (const code of ['login','mismatch','unavailable','denied','rate','quota','failed']) {
  test('CLI ' + code + ' never switches identity, tries a peer or starts OAuth', async () => {
    const accounts = [makeAccount(), makeAccount({ id: 'peer', uid: 'other' })]
    const p = loadCodeBuddy({ accounts, cli: { open: () => ({ code, raw: 'private-header' }) } })
    await p.settle()
    const res = await cliRequest(p, 'failed')
    assert.equal(res.status, ({ login: 401, mismatch: 401, unavailable: 503, denied: 403, rate: 429, quota: 429, failed: 502 })[code])
    assert.deepEqual(p.nativeSent.filter(f => f.type === 'cliOpen').map(f => f.uid), [accounts[0].uid])
    assert.equal(p.cli.sent.length, 0)
    assert.doesNotMatch(JSON.stringify([res, p.logs, p.posted]), privateMarker)
    for (const a of accounts) assert.deepEqual(p.store.get('account:' + a.id), a)
    assertLocalOnly(p)
  })
}

for (const enabled of [true,false]) for (const minInterval of [1,30,3600]) test('old session-heartbeat setting stays inert ' + enabled + '/' + minInterval, async () => {
  const settings = { enabled, minInterval, cnOnly: false }
  const p = loadCodeBuddy({ storage: { 'session-heartbeat': settings } })
  await p.settle()
  for (const ms of [0,30000,3600000]) { p.clock.now += ms; await p.emit('background.wake') }
  assert.deepEqual(p.store.get('session-heartbeat'), settings)
  assert.equal(p.calls.some(c => c.args[0] === 'session-heartbeat'), false)
  assertLocalOnly(p)
})

test('no conversation ID or recognized anchor grants a legacy identity', async () => {
  const p = loadCodeBuddy()
  await p.settle()
  for (const messages of [[{ role: 'assistant', content: 'answer' }], [], [{ role: 'system', content: 'instructions' }]]) {
    assert.equal((await cliRequest(p, 'broken', { messages })).status, 400)
  }
  assert.equal(p.cli.sent.length, 0)
  assertLocalOnly(p)
})

test('a targeted CLI sign-in retains old data verbatim, waiting requests never inherit a new login', async () => {
  const a = makeAccount({ identity: 'vscode', deviceToken: 'private-device', authPauseUntil: Date.now() + 60000 })
  const p = loadCodeBuddy({ accounts: [a] })
  await p.settle()
  const send = () => cliRequest(p, 'one', { messages: [cliText('same')] })
  assert.equal((await send()).status, 200)
  await cliRows(p)
  assert.equal((await cliLogin(p, a.id)).accounts[0].codebuddy.enabled, true)
  assert.equal((await send()).status, 409)
  assert.equal(p.cli.sent.length, 1)
  assert.deepEqual(p.store.get('account:' + a.id), a)
  assertLocalOnly(p)
})
