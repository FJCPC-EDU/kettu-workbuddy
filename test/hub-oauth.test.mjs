// Rotation and login fault cases adapted from niyouqianma/workbuddy2api-hub
// v2.9.6 tests/_test_refresh_coordination.py (MIT, Copyright (c) 2026).
import assert from 'node:assert/strict'
import test from 'node:test'
import { apiError, apiResponse, fakeJwt, loadPlugin, makeAccount, storageWithAccounts } from './helpers.mjs'

const now = Date.parse('2026-12-30T12:00:00+08:00')
const minute = 60000
const account = makeAccount({ expires: now + 5 * minute, refreshExpiresAt: now + 24 * 3600000, loginAt: now - 1000 })
const rotated = { accessToken: 'new-synthetic-access', refreshToken: 'new-synthetic-renewal', expiresIn: 7200 }
const row = (p, a = account) => p.store.get('account:' + a.id)
const restart = p => Object.fromEntries(p.store)
const options = { force: true, background: true }

async function boot(fetch, storage = storageWithAccounts([account]), at = now) {
  const hooks = {}
  const p = loadPlugin({ now: at, prefs: { registerProviders: false, checkinTime: '23:59' }, storage, fetch, hooks,
    instrument: code => code + '\nObject.assign(__wbTestHooks, { wbEnsureFresh, wbAutoRenewNear, wbLoadAccount, wbMarkExpired });' })
  await p.settle()
  return Object.assign(p, hooks)
}

async function visible(p) {
  const snap = await p.sendFromPanel({ type: 'hello' }, m => m.type === 'snapshot')
  const text = JSON.stringify([p.logs, p.posted, p.notifications, p.store.get('log'), p.store.get('job')])
  for (const secret of [account.access, account.refresh, 'private-fixture', row(p)?.uncertainRefreshDigest]) {
    if (secret) assert.ok(!text.includes(secret))
  }
  return snap.data.accounts[0]
}

for (const [kind, fail] of [
  ['response lost', () => { throw Error('private-fixture') }],
  ['explicitly sent', () => { throw Object.assign(Error('ECONNREFUSED'), { requestSent: true }) }],
  ['503', () => apiError(503, { msg: 'private-fixture' })],
  ['gateway failure body', () => apiError(502, { error: 'invalid_grant', externalRevocation: true })],
  ['redirect', () => ({ status: 307, headers: { location: 'https://www.workbuddy.ai/private-fixture' }, body: '' })],
  ['truncated', () => ({ status: 200, headers: {}, body: '{"code":0,"data":' })],
  ['invalid rotation', () => apiResponse({ ...rotated, refreshToken: 31 })],
  ['missing access', () => apiResponse({})],
]) test('one rotation across concurrent triggers and reboot after ' + kind, async () => {
  let calls = 0
  const fetch = async () => { calls++; return fail() }
  const p = await boot(fetch)
  const results = await Promise.allSettled([p.wbEnsureFresh(account, options), p.wbEnsureFresh(account, options), p.wbAutoRenewNear(now)])
  assert.equal(results[0].status, 'rejected')
  assert.equal(calls, 1)
  assert.equal(p.requests[0].init.redirect, 'manual')
  assert.match(p.requests[0].url, /^https:\/\/copilot\.tencent\.com\/v2\/plugin\/auth\/token\/refresh$/)
  assert.equal(row(p).expired, false)
  assert.equal(row(p).access, account.access)
  assert.equal(row(p).refresh, account.refresh)
  assert.match(row(p).uncertainRefreshDigest, /^[a-f0-9]{64}$/)
  assert.equal((await visible(p)).hasRefresh, false)
  const q = await boot(fetch, restart(p), now + minute)
  await q.wbAutoRenewNear(q.clock.now)
  await assert.rejects(q.wbEnsureFresh(account, options), /结果未知/)
  assert.equal((await q.wbEnsureFresh(account)).access, account.access)
  q.clock.now += 6 * minute
  await assert.rejects(q.wbEnsureFresh(account), /结果未知/)
  assert.equal((await visible(q)).needsLogin, true)
  assert.equal(calls, 1)
})

test('a rejected access token stays unusable on lost renewal, including a restart during dispatch', async () => {
  let release, calls = 0
  const fetch = () => { calls++; return new Promise(resolve => { release = resolve }) }
  const p = await boot(fetch)
  const pending = p.wbEnsureFresh(account, { force: true })
  await p.waitFor(() => release)
  assert.ok(row(p).uncertainRefreshDigest)
  const q = await boot(fetch, restart(p))
  await assert.rejects(q.wbEnsureFresh(account), /结果未知/)
  release(apiError(503, {}))
  await assert.rejects(pending, /结果未知/)
  assert.equal((await visible(p)).needsLogin, true)
  assert.equal(row(p).expired, false)
  assert.equal(calls, 1)
})

test('failed intent storage stops dispatch, failed commit storage retains the original protected pair', async () => {
  let calls = 0
  const p = await boot(async () => { calls++; return apiResponse(rotated) })
  const call = p.kettu.call
  let failStart = true
  p.kettu.call = async (name, key, value, ...rest) => {
    if (name === 'storage.set' && key === 'account:' + account.id && (failStart || value.access === rotated.accessToken)) throw Error('private-fixture')
    return call(name, key, value, ...rest)
  }
  await assert.rejects(p.wbEnsureFresh(account, options), /未提交/)
  assert.equal(calls, 0)
  failStart = false
  await assert.rejects(p.wbEnsureFresh(account, options), /结果未知/)
  assert.equal(row(p).access, account.access)
  assert.equal(row(p).refresh, account.refresh)
  assert.ok(row(p).uncertainRefreshDigest)
  await assert.rejects(p.wbEnsureFresh(account, options), /结果未知/)
  assert.equal(calls, 1)
  await visible(p)
})

test('confirmed pre-send errors and recoverable denials back off, then reset after rotation', async () => {
  let calls = 0
  const fetch = async () => {
    if (++calls < 3) throw Object.assign(Error('private-fixture'), { code: 'ENOTFOUND' })
    if (calls === 3) return { ...apiError(429, {}), headers: { 'retry-after': '185' } }
    return apiResponse(rotated)
  }
  let p = await boot(fetch)
  for (const delay of [60000, 120000, 185000]) {
    await assert.rejects(p.wbEnsureFresh(account, options), /重试/)
    const resume = p.clock.now + delay
    assert.equal(row(p).aheadRetryAt, resume)
    assert.equal(row(p).uncertainRefreshDigest, undefined)
    assert.equal(row(p).expired, false)
    p = await boot(fetch, restart(p), resume - 1)
    await assert.rejects(p.wbEnsureFresh(account, options), /暂缓/)
    p.clock.now++
  }
  assert.equal((await p.wbEnsureFresh(account, options)).refresh, rotated.refreshToken)
  assert.equal(calls, 4)
  assert.equal(row(p).aheadRetryAt, undefined)
  assert.equal(row(p).refreshFailureTotal, undefined)
})

for (const same of [true, false]) test('non-revocation failures stop at ' + (same ? 'six identical' : 'twelve mixed') + ' denials', async () => {
  let calls = 0
  const p = await boot(async () => apiError(++calls % 2 || same ? 400 : 429, { code: 4000 }))
  const limit = same ? 6 : 12
  for (let i = 0; i < limit; i++) {
    await assert.rejects(p.wbEnsureFresh(account, options))
    assert.equal(row(p).aheadRetryAt - p.clock.now, minute * (same ? Math.min(16, 2 ** i) : 1))
    p.clock.now = row(p).aheadRetryAt
  }
  await assert.rejects(p.wbEnsureFresh(account, options), /暂停/)
  assert.equal(calls, limit)
  assert.equal(row(p).expired, false)
  assert.equal(p.store.get('prefs').routing?.accounts?.[account.id], undefined)
})

test('explicit invalidation, subject mismatch and revocation are terminal, only revocation disables routing', async () => {
  for (const [answer, revoked] of [
    [apiError(401, { error: 'invalid_grant' }), false],
    [apiError(400, { code: 12153, msg: 'session expired' }), false],
    [apiResponse({ ...rotated, accessToken: fakeJwt({ sub: 'someone-else' }) }), false],
    [apiResponse({ ...rotated, accessToken: fakeJwt({ enterprise_id: 'different' }) }), false],
    [apiResponse({ ...rotated, domain: 'www.workbuddy.ai' }), false],
    [apiError(401, { externalRevocation: true }), true],
  ]) {
    const p = await boot(async () => answer)
    await assert.rejects(p.wbEnsureFresh(account, options))
    assert.equal(row(p).expired, true)
    assert.equal(row(p).access, account.access)
    assert.equal(row(p).uncertainRefreshDigest, undefined)
    assert.equal(!!p.store.get('prefs').routing?.accounts?.[account.id]?.autoDisabled, revoked)
    await p.wbAutoRenewNear(now)
    assert.equal(p.requests.length, 1)
  }
})

test('urgent renewal order and full disable stay separate from the routing switch', async () => {
  const list = [{ id: 'long', expires: now + 27 * 86400000, accessLifeMs: 28 * 86400000, accessIssuedAt: now - 86400000 },
    { id: 'stopped', enabled: false }, { id: 'near', routingEnabled: false, expires: now + 45 * minute },
    { id: 'banned', accountBanned: true }, { id: 'urgent', authFailed401: true, expires: now + 2 * 3600000 }]
    .map(a => ({ ...account, ...a, uid: a.id, refresh: 'renew-' + a.id }))
  const p = await boot(async () => apiResponse(rotated), storageWithAccounts(list))
  await p.wbAutoRenewNear(now)
  assert.deepEqual(p.requests.map(r => r.init.headers['X-Refresh-Token']), ['renew-urgent', 'renew-near', 'renew-long'])
  await p.sendFromPanel({ type: 'account.refresh', id: 'stopped' })
  assert.equal(p.requests.length, 3)
  assert.equal(row(p, list[1]).expired, false)
})

test('revoking during rotation prevents a late success from restoring the grant', async () => {
  let release
  const p = await boot(() => new Promise(resolve => { release = resolve }))
  const work = p.wbEnsureFresh(account, options)
  await p.waitFor(() => release)
  await p.wbMarkExpired(account, '登录已被 WorkBuddy 撤销')
  release(apiResponse(rotated))
  await assert.rejects(work)
  assert.equal(row(p).expired, true)
  assert.equal(row(p).access, account.access)
  assert.equal(row(p).refresh, account.refresh)
})

const start = async p => (await p.sendFromPanel({ type: 'login.start', site: 'workbuddy' }))[0]
const poll = (p, id) => p.sendFromPanel({ type: 'login.poll', id, requestId: 42 }, m => m.requestId === 42)
for (const fault of ['exchange', 'profile', 'redirect']) test('never repeat a login after a lost or redirected ' + fault, async () => {
  const p = await boot(async url => {
    if (url.includes('/auth/state?')) return apiResponse({ state: 'private-fixture', authUrl: 'https://copilot.tencent.com/login' })
    if (url.includes('/auth/token?') && fault === 'profile') return apiResponse(rotated)
    if (fault === 'redirect') return { status: 302, headers: { location: 'https://www.codebuddy.cn/private-fixture' }, body: '' }
    throw Error('private-fixture')
  })
  const id = (await start(p)).login.id
  const first = await poll(p, id)
  assert.equal(first.type, 'login.error')
  assert.equal(first.retryable, false)
  assert.equal((await poll(p, id)).type, 'login.gone')
  assert.deepEqual(p.store.get('login-index'), [])
  assert.equal(p.store.has('login:' + id), false)
  assert.equal(p.requests.filter(r => r.url.includes('/auth/token?')).length, 1)
  assert.ok(p.requests.every(r => r.init.redirect === 'manual' && new URL(r.url).host === 'copilot.tencent.com'))
  assert.ok(p.requests.every(r => !Object.keys(r.init.headers).some(k => /device/i.test(k))))
  await visible(p)
})

test('login attempts share a rolling minute limit and pending approvals do not spend a second slot', async () => {
  let calls = 0
  const p = await boot(async () => apiResponse({ state: 'private-fixture-' + ++calls, authUrl: 'https://copilot.tencent.com/login' }))
  for (let i = 0; i < 8; i++) {
    const { login } = await start(p)
    assert.equal((await start(p)).login.id, login.id)
    await p.sendFromPanel({ type: 'login.cancel', id: login.id })
  }
  assert.equal((await start(p)).type, 'error')
  assert.equal(calls, 8)
  p.clock.now += minute
  assert.equal((await start(p)).type, 'login.started')
  assert.equal(calls, 9)
})

for (const changed of ['neither', 'accessToken', 'refreshToken']) test('uncertain renewal follows an identical credential pair only, changed ' + changed, async () => {
  const original = await boot(async () => apiError(503, {}))
  await assert.rejects(original.wbEnsureFresh(account, options))
  const current = { accessToken: account.access, refreshToken: account.refresh, expiresIn: 7200 }
  if (changed !== 'neither') current[changed] = rotated[changed]
  const p = await boot(async url => {
    if (url.includes('/auth/state?')) return apiResponse({ state: 'private-fixture', authUrl: 'https://copilot.tencent.com/login' })
    if (url.includes('/auth/token?')) return apiResponse(current)
    if (url.includes('/login/account?')) return apiResponse({ uid: account.uid, type: 'personal' })
    if (url.endsWith('/token/refresh')) return apiResponse({ data: { ...rotated, expiresIn: 3600 } })
    return apiResponse({ Accounts: [] })
  }, restart(original))
  const { login } = await start(p)
  assert.equal((await poll(p, login.id)).type, 'login.done')
  assert.equal(!!row(p).uncertainRefreshDigest, changed === 'neither')
  if (changed === 'neither') await assert.rejects(p.wbEnsureFresh(row(p), options), /结果未知/)
  else assert.equal((await p.wbEnsureFresh(row(p), options)).expires, now + 3600000)
  assert.equal(p.requests.filter(r => r.url.endsWith('/token/refresh')).length, changed === 'neither' ? 0 : 1)
  await visible(p)
})

test('a reload during token exchange cannot issue another exchange even before the first answer arrives', async () => {
  let release, calls = 0
  const fetch = async url => {
    if (url.includes('/auth/state?')) return apiResponse({ state: 'private-fixture', authUrl: 'https://copilot.tencent.com/login' })
    if (url.includes('/auth/token?')) { calls++; return new Promise(resolve => { release = resolve }) }
    return apiResponse({})
  }
  const p = await boot(fetch)
  const { login } = await start(p)
  const pending = poll(p, login.id)
  await p.waitFor(() => release)
  const q = await boot(fetch, restart(p))
  assert.equal((await poll(q, login.id)).type, 'login.error')
  assert.equal((await poll(q, login.id)).type, 'login.gone')
  assert.equal(calls, 1)
  await p.sendFromPanel({ type: 'login.cancel', id: login.id })
  release(apiResponse(rotated))
  assert.equal((await pending).type, 'login.gone')
  assert.deepEqual(row(q), account)
})
