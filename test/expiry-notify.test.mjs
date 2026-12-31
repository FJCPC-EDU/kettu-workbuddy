import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loadPlugin, apiResponse, apiError, makeAccount, storageWithAccounts } from './helpers.mjs'

for (const kind of ['missing', 'expired-refresh', 'invalid_grant', '12153', 'already-expired']) test('expiry notification is once per account state: ' + kind, async () => {
  const a = makeAccount({ expires: Date.now() - 1000, ...(kind === 'missing' ? { refresh: '' } : kind === 'expired-refresh' ? { refreshExpiresAt: 1 } : kind === 'already-expired' ? { expired: true } : {}) })
  const p = loadPlugin({ storage: storageWithAccounts([a]), prefs: { registerProviders: false }, fetch: async () => apiError(401, { code: kind === '12153' ? 12153 : 1, msg: 'invalid_grant ' + a.access + ' ' + a.refresh }) })
  await p.settle()
  await Promise.all([p.sendFromPanel({ type: 'account.refresh', id: a.id }), p.sendFromPanel({ type: 'account.refresh', id: a.id })])
  await p.sendFromPanel({ type: 'account.refresh', id: a.id })
  const notices = p.notifications.filter((n) => n.title === 'WorkBuddy 账号已过期')
  assert.equal(notices.length, 1)
  assert.ok(notices[0].id.endsWith(a.id))
  assert.ok(notices[0].body.includes(a.name))
  assert.ok(notices[0].body.includes('插件 ' + JSON.parse(readFileSync(new URL('../plugin.json', import.meta.url), 'utf8')).version))
  assert.ok(!JSON.stringify(notices).includes(a.access))
  if (a.refresh) assert.ok(!JSON.stringify(notices).includes(a.refresh))
  assert.ok(p.store.get('account:' + a.id).expiredNotifiedAt)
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

test('successful browser sign-in resets expiry notification, so a later expiry notifies again', async () => {
  const a = makeAccount({ expires: 1, refresh: '', identity: 'vscode' })
  const p = loadPlugin({ storage: storageWithAccounts([a]), prefs: { registerProviders: false }, fetch: async (url) => {
    if (url.includes('/auth/state')) return apiResponse({ state: 'state', authUrl: 'https://copilot.tencent.com/login' })
    if (url.includes('/auth/token?')) return apiResponse({ accessToken: 'new-access-token', refreshToken: 'new-refresh-token', expiresIn: 3600 })
    if (url.includes('/login/account')) return apiResponse({ uid: a.uid, nickname: a.name, type: 'personal' })
    return apiResponse({})
  } })
  await p.settle()
  await p.sendFromPanel({ type: 'account.refresh', id: a.id })
  assert.equal(p.notifications.filter((n) => n.title.includes('已过期')).length, 1)
  const started = await p.sendFromPanel({ type: 'login.start', site: a.site }, (m) => m.type === 'login.started')
  await p.sendFromPanel({ type: 'login.poll', id: started.login.id })
  const fresh = p.store.get('account:' + a.id)
  assert.equal(fresh.expired, false)
  assert.equal(fresh.identity, undefined)
  assert.equal(fresh.expiredNotifiedAt, undefined)
  p.store.set('account:' + a.id, { ...fresh, expires: 1, refresh: '' })
  await p.sendFromPanel({ type: 'account.refresh', id: a.id })
  assert.equal(p.notifications.filter((n) => n.title.includes('已过期')).length, 2)
})

test('a transient refresh transport failure returns 502 without falsely expiring the account', async () => {
  const a = makeAccount({ expires: 1 })
  const p = loadPlugin({ storage: storageWithAccounts([a]), prefs: { registerProviders: false }, fetch: async (url) => { if (url.includes('/refresh')) throw new Error('offline'); return apiResponse({}) } })
  await p.settle()
  const [r] = await p.emit('network.request', { id: 'refresh-failed', method: 'POST', path: '/v1/chat/completions', body: JSON.stringify({ model: 'glm-test', messages: [{ role: 'user', content: 'hi' }] }) })
  assert.equal(r.status, 502)
  assert.equal(p.requests.filter(r => r.open).length, 0, 'no chat is sent with an unavailable token')
  assert.equal(p.store.get('account:' + a.id).expired, false)
  assert.equal(p.notifications.length, 0)
})
