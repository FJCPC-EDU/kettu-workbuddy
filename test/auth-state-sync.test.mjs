import test from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin, makeAccount, storageWithAccounts, apiResponse, apiError } from './helpers.mjs'

const now = Date.parse('2027-01-02T12:00:00+08:00')
const a = makeAccount({ source: 'workbuddy', loginAt: now - 60000, expires: now + 86400000 })
const b = { ...a, id: 'other', uid: 'fixture-other', access: 'fixture-other-access', refresh: 'fixture-other-refresh' }
const good = () => apiResponse({ agents: [{ name: 'cli', models: ['fixture-model'] }] })
const challenge = () => ({ ...apiError(401, {}), headers: { 'www-authenticate': 'Bearer error="invalid_token"' } })
const fresh = () => apiResponse({ accessToken: 'fixture-new-access', refreshToken: 'fixture-new-refresh', expiresIn: 7200 })

async function boot({ accounts = [a], config = good, renew = fresh, prefs = {} } = {}) {
  const hooks = {}, reads = [], rotations = []
  const p = loadPlugin({ now, hooks, storage: storageWithAccounts(accounts),
    prefs: { registerProviders: false, autoCheckin: false, ...prefs },
    instrument: code => code + '\nObject.assign(__wbTestHooks, {catalog: wbModelCatalogAll, renew: wbEnsureFresh, settings: wbReadSettings, sync: wbSyncProviders, saveCheck: wbSaveAuthCheck, status: wbBuildStatusView})',
    fetch: async (url, init) => {
      if (url.endsWith('/token/refresh')) { rotations.push(init); return renew(init) }
      if (url.endsWith('/v3/config')) { reads.push(init); return config(init) }
      return apiResponse({})
    },
    open: async () => ({ status: 200, handle: 'fixture-chat' }),
    read: async () => ({ done: true, data: 'data: {"choices":[{"delta":{"content":"fixture"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n' }),
  })
  await p.settle()
  const account = id => p.store.get('account:' + (id || a.id))
  const snap = async () => (await p.sendFromPanel({ type: 'hello' }, m => m.type === 'snapshot')).data
  return { p, hooks, reads, rotations, account, snap }
}

for (const status of [200, 401]) test('nested confirmed revocation HTTP ' + status + ' updates only its account despite unexpired access', async () => {
  const env = { code: 0, data: { code: 12153, msg: 'refresh token revoked' } }
  const { p, hooks, account, snap, rotations } = await boot({ accounts: [a, b], config: () => apiError(status, env) })
  const before = structuredClone(p.store.get('prefs'))
  await assert.rejects(hooks.catalog(a))
  assert.equal(account().expired, true)
  assert.deepEqual(p.store.get('prefs'), before, 'authentication never changes user switches')
  assert.deepEqual(account(b.id), b)
  const view = (await snap()).accounts.find(x => x.id === a.id)
  assert.equal(view.needsLogin, true)
  assert.equal(view.authState, 'needs-login')
  assert.deepEqual(view.catalogCheck, { kind: 'revoked', at: now, httpStatus: status, code: 12153 })
  await assert.rejects(hooks.catalog(account()))
  assert.equal(rotations.length, 0, 'revoked grants never reach refresh')
})

test('background catalogue invalid_token renews the same grant once and records recovery', async () => {
  const { hooks, account, reads, rotations, snap } = await boot({
    config: init => init.headers.Authorization === 'Bearer ' + a.access ? challenge() : good(),
  })
  assert.equal((await hooks.catalog(a)).rows.length, 1)
  assert.equal(rotations.length, 1)
  assert.equal(rotations[0].headers['X-Refresh-Token'], a.refresh)
  assert.equal(reads.length, 2)
  assert.equal(account().expired, false)
  assert.equal((await snap()).accounts[0].authState, 'ready')
  assert.equal(account().catalogCheck.kind, 'ok')
})

for (const [label, renew, needsLogin] of [
  ['unusable session', () => apiError(400, { error: 'invalid_grant' }), true],
  ['revoked refresh', () => apiError(401, { code: 12153, msg: 'refresh token revoked' }), true],
  ['unknown refresh result', () => apiError(503, {}), true],
]) test('catalogue refresh handles ' + label + ' without chat or losing account preferences', async () => {
  const { p, hooks, account, rotations, snap } = await boot({ config: challenge, renew })
  const before = structuredClone(p.store.get('prefs'))
  await assert.rejects(hooks.catalog(a))
  const view = (await snap()).accounts[0]
  assert.equal(view.needsLogin, needsLogin)
  assert.equal(view.expired, true, 'a rejected bearer is never presented as usable')
  assert.notEqual(view.authState, 'ready')
  if (label === 'unknown refresh result') assert.doesNotMatch(view.expiredReason, /撤销|吊销/)
  assert.equal(rotations.length, 1)
  assert.deepEqual(p.store.get('prefs'), before)
  assert.equal(account().name, a.name)
  assert.ok(!p.requests.some(r => r.open))
})

for (const [label, response, kind] of [
  ['bare 401', () => apiError(401, {}), 'unauthorized'],
  ['server failure', () => apiError(503, {}), 'server'],
  ['business refusal', () => apiError(200, { code: 888, msg: 'fixture denied' }), 'business'],
  ['HTML error', () => ({ status: 401, headers: { 'content-type': 'text/html' }, body: '<h1>refresh token revoked</h1>' }), 'unauthorized'],
]) test(label + ' records account evidence without claiming revoked or refreshing', async () => {
  const { hooks, account, rotations, snap } = await boot({ config: response })
  await assert.rejects(hooks.catalog(a))
  assert.notEqual(account().expired, true)
  assert.equal((await snap()).accounts[0].needsLogin, false)
  assert.equal(account().catalogCheck.kind, kind)
  assert.equal(rotations.length, 0)
})

for (const change of [{ loginAt: now + 1, access: 'fixture-new-login' }, { credentialRevision: 8, access: 'fixture-rotated' }]) {
  test('an old refusal cannot overwrite newer ' + Object.keys(change)[0], async () => {
    let release
    const { p, hooks, account } = await boot({ config: () => new Promise(r => { release = r }) })
    const pending = hooks.catalog(a)
    await p.waitFor(() => release)
    const newer = { ...account(), ...change, catalogCheck: { kind: 'ok', at: now + 1, httpStatus: 200, code: 0 } }
    p.store.set('account:' + a.id, newer)
    release(apiError(401, { code: 12153, msg: 'refresh token revoked' }))
    await assert.rejects(pending)
    assert.deepEqual(account(), newer)
  })
}

test('manual routing off survives invalidation and healthy accounts still populate the provider', async () => {
  const { p, hooks, account, snap } = await boot({ accounts: [a, b],
    prefs: { routing: { accounts: { [a.id]: { enabled: false } } } },
    config: init => init.headers.Authorization === 'Bearer ' + a.access
      ? apiError(401, { externalRevocation: true }) : good(),
  })
  await hooks.sync({ settings: { ...await hooks.settings(), registerProviders: true }, refreshCatalog: true })
  assert.equal(account().expired, true)
  assert.equal(p.store.get('prefs').routing.accounts[a.id].enabled, false)
  assert.equal(p.store.get('prefs').routing.accounts[a.id].autoDisabled, undefined)
  assert.equal(p.providers.get('cn').models[0].id, 'fixture-model')
  const [answer] = await p.emit('network.request', { id: 'fixture-route-after-revocation', method: 'POST',
    path: '/v1/cn/chat/completions', body: JSON.stringify({ model: 'fixture-model', messages: [{ role: 'user', content: 'fixture' }] }) })
  assert.equal(answer.status, 200)
  assert.deepEqual(p.requests.filter(r => r.open).map(r => r.init.headers['X-User-Id']), [b.uid])
})

test('a confirmed bearer rejection without refresh requires login even before local expiry', async () => {
  const noRefresh = { ...a, refresh: '', refreshExpiresAt: 0 }
  const { hooks, account, rotations, snap } = await boot({ accounts: [noRefresh], config: challenge })
  await assert.rejects(hooks.catalog(noRefresh))
  assert.equal(account().expired, true)
  assert.equal((await snap()).accounts[0].needsLogin, true)
  assert.equal(rotations.length, 0)
})

test('a fully disabled account sends no checks and keeps its original data', async () => {
  const disabled = { ...a, enabled: false }
  const { hooks, account, reads, rotations } = await boot({ accounts: [disabled] })
  await assert.rejects(hooks.catalog(disabled))
  assert.deepEqual(account(), disabled)
  assert.deepEqual([reads.length, rotations.length], [0, 0])
})

test('a network error records only a safe category and leaves the valid grant available', async () => {
  const { hooks, account, snap } = await boot({ config: () => { throw new Error('fixture-private-response-value') } })
  await assert.rejects(hooks.catalog(a))
  assert.equal(account().catalogCheck.kind, 'network')
  const view = (await snap()).accounts[0]
  assert.equal(view.authState, 'ready')
  assert.equal(view.needsLogin, false)
  assert.doesNotMatch(JSON.stringify(view), /fixture-private-response-value/)
})

test('saved plain catalogue 401 excludes one login immediately, survives transport errors and recovers only on a new successful read', async () => {
  const denied = { ...a, catalogCheck: { kind: 'unauthorized', at: now - 1000, httpStatus: 401, code: 0 } }
  let fail = true
  const { p, hooks, account, snap } = await boot({ accounts: [denied, b], config: () => {
    if (fail) throw new Error('fixture network failure')
    return good()
  } })
  const before = structuredClone(p.store.get('prefs'))
  let view = await snap()
  assert.equal(view.accounts[0].chatAuthorized, false)
  assert.equal(view.accounts[1].chatAuthorized, true)
  assert.equal(view.accounts[0].needsLogin, false)
  assert.match(await p.exports.status(), /可用 1 个/)
  await assert.rejects(hooks.catalog(account()))
  assert.equal((await snap()).accounts[0].chatAuthorized, false, 'network errors never erase a confirmed denial')
  const [blocked] = await p.emit('network.request', { id: 'denied-login', method: 'POST', path: '/v1/cn/chat/completions',
    body: JSON.stringify({ model: 'fixture-model', messages: [{ role: 'user', content: 'fixture' }] }) })
  assert.equal(blocked.status, 200, 'a healthy unrelated login remains routable')
  assert.deepEqual(p.requests.filter(r => r.open).map(r => r.init.headers['X-User-Id']), [b.uid])
  assert.equal(p.requests.some(r => r.open && r.init.headers['X-User-Id'] === a.uid), false)
  fail = false
  p.clock.now += 1000
  await hooks.catalog(account())
  assert.equal((await snap()).accounts[0].chatAuthorized, true)
  assert.match(await p.exports.status(), /可用 2 个/)
  assert.deepEqual(p.store.get('prefs'), before)
})

test('three enabled logins with one saved plain 401 count two available, with site and manual switches independent', async () => {
  const denied = { ...a, catalogCheck: { kind: 'unauthorized', at: now - 1000, httpStatus: 401, code: 0 } }
  const intl = { ...b, id: 'international', site: 'workbuddy-ai', uid: 'fixture-international' }
  const { p, hooks, snap } = await boot({ accounts: [denied, b, intl] })
  let snapshot = await snap()
  let fields = Object.fromEntries(hooks.status(snapshot, 'zh-CN').fields.map(x => [x.label, x.value]))
  assert.equal(fields['可用账号'], '2')
  assert.equal(fields['已启用路由账号'], '3')
  assert.deepEqual(snapshot.accounts.map(x => x.chatAvailable), [false, true, true])
  const before = structuredClone(p.store.get('prefs'))
  p.store.set('prefs', { ...before, routing: { ...before.routing, accounts: { [b.id]: { enabled: false } } } })
  snapshot = await snap()
  fields = Object.fromEntries(hooks.status(snapshot, 'en').fields.map(x => [x.label, x.value]))
  assert.equal(fields['Usable accounts'], '1')
  assert.equal(snapshot.accounts[1].chatAuthorized, true, 'manual off never falsifies login status')
  assert.equal(snapshot.accounts[1].chatAvailable, false)
  assert.equal(snapshot.accounts[2].chatAvailable, true)
})

test('a late success cannot wash out a newer same-grant 401, and a late denial cannot touch a new login', async () => {
  const { p, hooks, account, snap } = await boot()
  await hooks.saveCheck(a, 'catalog', 'unauthorized', 401, 0, now + 2000)
  await hooks.saveCheck(a, 'catalog', 'ok', 200, 0, now + 1000)
  assert.equal((await snap()).accounts[0].chatAuthorized, false)
  p.store.set('account:' + a.id, { ...account(), loginAt: now + 3000, access: 'fixture-relogin', catalogCheck: undefined, catalogAuthFailure: undefined })
  await hooks.saveCheck(a, 'catalog', 'unauthorized', 401, 0, now + 4000)
  assert.equal((await snap()).accounts[0].chatAuthorized, true)
})

test('an already running successful read cannot restore a login after a newer catalogue denial', async () => {
  let release
  const { p, hooks, account, snap } = await boot({ config: () => new Promise(r => { release = r }) })
  const pending = hooks.catalog(a)
  await p.waitFor(() => release)
  p.clock.now += 1000
  await hooks.saveCheck(a, 'catalog', 'unauthorized', 401, 0)
  release(good())
  await assert.rejects(pending)
  assert.equal((await snap()).accounts[0].chatAuthorized, false)
  assert.equal(account().catalogCheck.kind, 'unauthorized')
})
