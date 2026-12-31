import test from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin, apiResponse, apiError, makeAccount, storageWithAccounts } from './helpers.mjs'

const now = Date.parse('2026-12-28T08:00:00+08:00')
const metadata = { found: [{ client: 'workbuddy', version: '5.13.2', layout: 'versioned' }], count: 1,
  nativeLoginSupported: false, deviceTokenSupported: false }
const stale = { 'device-token-desktop': { client: 'workbuddy', token: 'old-local-proof', expiresAt: now + 3600000 },
  'device-token': 'old-static-proof', 'device-tokens': { global: { token: 'old-global-proof' } } }
const pathOf = url => new URL(url).pathname
const chat = { id: 'turn', method: 'POST', path: '/v1/cn/chat/completions',
  body: JSON.stringify({ model: 'vision', stream: false, messages: [{ role: 'user', content: 'hello' }] }) }
const snapshot = p => p.sendFromPanel({ type: 'hello' }, m => m.type === 'snapshot').then(r => r.data)

async function boot(installed, opts = {}) {
  let p
  const emit = message => Promise.resolve().then(() => p.emit('native.message', { message }))
  const native = installed && {
    async start() { emit({ type: 'hello', pid: 1 }) },
    async send(frame) {
      const result = frame.type === 'workbuddyStatus' ? installed : {}
      emit({ type: 'reply', id: frame.id, ok: true, result })
    },
  }
  p = loadPlugin({ now, storage: stale, timeoutCap: 60, native, ...opts })
  await p.settle()
  return p
}

function assertNoPrivateAccess(p) {
  for (const frame of p.nativeSent) assert.ok(['info', 'workbuddyStatus'].includes(frame.type), frame.type)
  for (const frame of p.nativeSent.filter(f => f.type === 'workbuddyStatus')) assert.deepEqual(Object.keys(frame).sort(), ['id', 'type'])
  for (const { name, args } of p.calls) if (name.startsWith('storage.')) assert.doesNotMatch(String(args[0]), /^(device-token|windows-cli|codebuddy|adopt-)/i)
  for (const { url, init } of p.requests) {
    for (const key of Object.keys(init.headers)) assert.doesNotMatch(key, /^(x-device-|x-channel-device-|x-stainless-|x-client-|x-ide-|x-codebuddy|baggage)/i)
    const config = url === 'https://copilot.tencent.com/v3/config'
    const model = config || url === 'https://copilot.tencent.com/v2/chat/completions'
    const version = p.store.get('boot-version')
    assert.equal(init.headers.Origin, config ? 'https://www.codebuddy.cn' : undefined)
    assert.equal(init.headers.Referer, config ? 'https://www.codebuddy.cn/' : undefined)
    assert.equal(init.headers['User-Agent'], (model ? 'WorkBuddy/' + version + ' ' : '') + 'kettu-workbuddy/' + version)
  }
  assert.doesNotMatch(JSON.stringify([p.posted, p.logs, p.notifications, p.nativeSent, p.store.get('log')]), /old-\w+-proof|fixture-private|fixture-auth-/)
}

test('signed desktop metadata is display-only and a probe accepts no path or client override', async () => {
  const mixed = { found: [...metadata.found, { client: 'workbuddy-ai', version: '5.0.2', layout: 'flat', program: 'fixture-private' },
    { client: 'other', version: '1.2.3', layout: 'flat' }, { client: 'workbuddy', version: 'fixture-private', layout: 'flat' }], count: 4 }
  const p = await boot(mixed)
  const snap = await snapshot(p)
  assert.deepEqual(snap.workbuddyStatus, { ...metadata, count: 2, checkedAt: now, error: '',
    found: [...metadata.found, { client: 'workbuddy-ai', version: '5.0.2', layout: 'flat' }] })
  assert.deepEqual(snap.accounts, [])
  assert.equal(snap.providers.workbuddy.placeholder, 'login')
  assert.equal(snap.access.enabled, false)
  assert.equal((await p.emit('network.request', chat))[0].status, 503)
  await p.sendFromPanel({ type: 'workbuddyStatus.refresh', path: 'fixture-private', client: 'other' }, m => m.saved === 'workbuddyStatus.refresh')
  assert.equal(p.nativeSent.filter(f => f.type === 'workbuddyStatus').length, 2)
  assert.equal(p.requests.length, 0)
  assertNoPrivateAccess(p)
})

for (const installed of [metadata, { ...metadata, found: [], count: 0 }, null]) {
  test('one browser grant serves catalogue, balance, tasks and a delivered chat, desktop count ' + (installed?.count ?? 'unavailable'), async () => {
    const p = await boot(installed, {
      fetch: async url => {
        const path = pathOf(url)
        if (path === '/v2/plugin/auth/state') return apiResponse({ state: 'fixture-private-state', authUrl: 'https://copilot.tencent.com/login' })
        if (path === '/v2/plugin/auth/token') return apiResponse({ accessToken: 'fixture-auth-one', refreshToken: 'fixture-auth-renew', expiresIn: 7200 })
        if (path === '/v2/plugin/login/account') return apiResponse({ uid: 'u-one', nickname: 'One', type: 'personal' })
        if (path === '/v3/config') return apiResponse({ agents: [{ name: 'workbuddy', models: ['vision'] }], models: [{ id: 'vision', supportsImages: true, supportsToolCall: true }] })
        if (path === '/v2/billing/meter/get-user-resource') return apiResponse({ Accounts: [{ CapacityRemain: 88 }] })
        if (path === '/v2/billing/meter/checkin-activity-status') return apiResponse({ active: true, today_checked_in: true, today_credit: 4 })
        if (path === '/v2/activity/growth/tasks') return apiResponse({ tasks: [{ task_code: 'ai_chat', status: 'completed', title: 'Eligible' }] })
        if (path.endsWith('/travel/status')) return apiResponse({ state: 'traveling' })
        if (path.endsWith('/streak')) return apiResponse({ streak: { days: 3 } })
        return apiResponse({})
      },
      open: async () => ({ status: 200, handle: 'answer' }),
      read: async () => ({ data: 'data: {"choices":[{"delta":{"content":"Hello"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', done: true }),
    })
    const initial = await snapshot(p)
    assert.equal(initial.workbuddyStatus.nativeLoginSupported, false)
    assert.equal(initial.workbuddyStatus.deviceTokenSupported, false)
    assert.equal(initial.workbuddyStatus.count, installed?.count || 0)
    assert.equal(!!initial.workbuddyStatus.error, !installed)
    const start = await p.sendFromPanel({ type: 'login.start', site: 'workbuddy' }, m => m.type === 'login.started')
    const done = await p.sendFromPanel({ type: 'login.poll', id: start.login.id }, m => m.type === 'login.done')
    assert.equal(done.account.expired, false)
    assert.equal(done.account.needsLogin, false)
    assert.equal(p.opened.length, 1)
    await p.waitFor(() => p.store.get('tasks:v2:' + done.account.id)?.tasks?.length)
    const snap = await snapshot(p)
    assert.equal(snap.accounts[0].credits.total, 88)
    assert.equal(snap.accounts[0].streak.days, 3)
    assert.equal(snap.accounts[0].checkin.outcome, 'done')
    assert.equal(snap.tasks.accounts[0].open[0].action, 'claim')
    assert.equal(snap.tasks.accounts[0].sections.travel.items.find(i => i.type === 'travel').state, 'traveling')
    assert.equal(p.providers.get('cn').models[0].id, 'vision')
    assert.equal((await p.emit('network.request', chat))[0].status, 200)
    await p.waitFor(() => p.store.get('forward-live')?.[0]?.state === 'done')
    assert.equal(JSON.parse(p.writes.filter(w => w.handle === chat.id).map(w => w.data).join('')).choices[0].message.content, 'Hello')
    assert.equal(p.store.get('forward-live')[0].accountId, done.account.id)
    assert.equal(p.requests.filter(r => pathOf(r.url) === '/v2/plugin/auth/token').length, 1)
    for (const { url, init } of p.requests) {
      const path = pathOf(url)
      if (path.startsWith('/v2/plugin/auth/')) { assert.equal(init.headers.Authorization, undefined); continue }
      assert.equal(init.headers.Authorization, 'Bearer fixture-auth-one')
      if (path !== '/v2/plugin/login/account') assert.equal(init.headers['X-User-Id'], 'u-one')
      if (init.method !== 'GET') {
        assert.equal(init.method, 'POST')
        assert.ok(['https://www.codebuddy.cn/billing/meter/get-user-resource-summary',
          'https://www.codebuddy.cn/v2/billing/meter/get-user-resource',
          'https://copilot.tencent.com/v2/billing/meter/checkin-activity-status',
          'https://copilot.tencent.com/v2/chat/completions'].includes(url), path)
        if (path.endsWith('get-user-resource-summary')) assert.deepEqual(JSON.parse(init.body), {})
      }
    }
    assertNoPrivateAccess(p)
  })
}

test('a device refusal never creates an account or gets retried under another client', async () => {
  const p = await boot(metadata, { fetch: async url => {
    if (url.includes('/auth/state')) return apiResponse({ state: 'fixture-private-state', authUrl: 'https://copilot.tencent.com/login' })
    return apiError(403, { code: 403, msg: 'fixture-private-device-refusal' })
  } })
  const start = await p.sendFromPanel({ type: 'login.start', site: 'workbuddy' }, m => m.type === 'login.started')
  const failure = await p.sendFromPanel({ type: 'login.poll', id: start.login.id }, m => m.type === 'login.error')
  assert.match(failure.message, /403/)
  assert.equal(failure.retryable, false)
  assert.equal(p.store.has('account-index'), false)
  assert.equal(p.requests.length, 2)
  await p.sendFromPanel({ type: 'login.start', site: 'workbuddy' }, m => m.type === 'login.started')
  assert.equal(p.opened.length, 2)
  assertNoPrivateAccess(p)
})

test('a WorkBuddy browser proof stays with its issuing login and expires without a local fallback', async () => {
  const a = makeAccount({ source: 'workbuddy', deviceToken: 'fixture-private-proof', deviceTokenExpiresAt: now + 1000, expires: now + 3600000 })
  const p = await boot(metadata, { storage: { ...stale, ...storageWithAccounts([a]) }, prefs: { registerProviders: false },
    open: async () => ({ status: 403, handle: 'refused' }), read: async () => ({ data: '{}', done: true }) })
  await p.emit('network.request', chat)
  assert.equal(p.requests.find(r => r.open).init.headers['X-Device-Token'], a.deviceToken)
  p.clock.now += 2000
  const before = p.requests.length
  await p.sendFromPanel({ type: 'account.refresh', id: a.id })
  assert.ok(p.requests.length > before)
  for (const r of p.requests.slice(before)) assert.equal(r.init.headers['X-Device-Token'], undefined)
  assert.doesNotMatch(JSON.stringify([p.posted, p.logs, p.notifications, p.nativeSent]), /fixture-private-proof|old-\w+-proof/)
})

for (const status of [401, 429]) test('device checks stop a turn without a refresh or alternate account on HTTP ' + status, async () => {
  const accounts = [1, 2].map(i => makeAccount({ id: 'a' + i, uid: 'uid' + i, expires: now + 3600000 }))
  const p = await boot(metadata, { storage: storageWithAccounts(accounts), prefs: { registerProviders: false },
    open: async () => ({ status, handle: 'check', headers: { 'www-authenticate': 'Bearer error="invalid_token"' } }),
    read: async () => ({ data: JSON.stringify({ error: { code: 'device_verification_required', message: 'fixture-private-refusal' } }), done: true }) })
  const [answer] = await p.emit('network.request', chat)
  assert.equal(answer.status, status)
  assert.match(answer.body, /设备验证/)
  assert.doesNotMatch(answer.body, /fixture-private-/)
  assert.equal(p.requests.filter(r => r.open).length, 1)
  assert.equal(p.requests.some(r => r.url.includes('/token/refresh')), false)
  assertNoPrivateAccess(p)
})
