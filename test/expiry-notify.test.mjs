import test from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin, cliSnapshot, cliRequest, cliLogin, loadCodeBuddy, apiError, makeAccount, storageWithAccounts } from './helpers.mjs'

for (const kind of ['missing', 'expired-refresh', 'invalid_grant', '12153', 'already-expired']) test('no legacy expiry notifications or renewals: ' + kind, async () => {
  const a = makeAccount({ expires: Date.now() - 1000, ...(kind === 'missing' ? { refresh: '' } : kind === 'expired-refresh' ? { refreshExpiresAt: 1 } : kind === 'already-expired' ? { expired: true } : {}) })
  const p = loadPlugin({ storage: storageWithAccounts([a]), prefs: { registerProviders: false }, fetch: async () => apiError(401, { code: kind === '12153' ? 12153 : 1, msg: 'invalid_grant ' + a.access + ' ' + a.refresh }) })
  await p.settle()
  await Promise.all([p.sendFromPanel({ type: 'account.refresh', id: a.id }), p.sendFromPanel({ type: 'account.refresh', id: a.id })])
  await p.sendFromPanel({ type: 'account.refresh', id: a.id })
  assert.deepEqual(p.notifications, [])
  assert.deepEqual(p.requests, [])
  assert.deepEqual(p.store.get('account:' + a.id), a)
  assert.doesNotMatch(await p.exports.accounts(), /invalid_grant|expiredNotifiedAt|access-token|refresh-token/)
  await p.sendFromPanel({ type: 'account.remove', id: a.id })
  assert.equal(p.store.has('account:' + a.id), false)
})

test('notify false suppresses expiry and enabling it does not replay the same expiry', async () => {
  const a = makeAccount({ expires: 1, refresh: '' })
  const p = loadPlugin({ storage: storageWithAccounts([a]), prefs: { notify: false, registerProviders: false } })
  await p.settle()
  await p.sendFromPanel({ type: 'account.refresh', id: a.id })
  assert.equal(p.notifications.length, 0)
  const prefs = p.store.get('prefs'); p.store.set('prefs', { ...prefs, notify: true })
  await p.sendFromPanel({ type: 'account.refresh', id: a.id })
  assert.equal(p.notifications.length, 0)
})

test('CLI login never replays a previous expiry notice or clears audit timestamps', async () => {
  const a = makeAccount({ expired: true, expiredNotifiedAt: 25 })
  const p = loadCodeBuddy({ accounts: [], storage: storageWithAccounts([a]), cli: { current: a.uid } })
  await p.settle()
  assert.equal((await cliLogin(p)).accounts[0].codebuddy.enabled, true)
  assert.equal(p.store.get('account:' + a.id).expiredNotifiedAt, 25)
  assert.deepEqual(p.notifications, [])
})

test('a transient CLI error leaves login usable without expiry notices', async () => {
  const p = loadCodeBuddy({ cli: { open: () => ({ code: 'timeout' }) } })
  await p.settle()
  assert.equal((await cliRequest(p, 'timeout')).status, 504)
  assert.equal((await cliSnapshot(p)).accounts[0].codebuddy.enabled, true)
  assert.deepEqual(p.notifications, [])
  assert.deepEqual(p.requests, [])
})
