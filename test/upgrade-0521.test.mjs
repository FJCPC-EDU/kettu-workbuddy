// Synthetic 0.5.20 plugin storage only. No application profile, native process or account is opened.
import assert from 'node:assert/strict'
import test from 'node:test'
import { apiResponse, loadPlugin, makeAccount, storageWithAccounts } from './helpers.mjs'

const now = Date.parse('2026-12-31T09:06:00+08:00')
const origin = 'http://127.0.0.1:61617'
const priorName = 'CodeBuddy models'
const currentName = 'WorkBuddy models'
const grantKey = 'windows-cli-chat'
const oldKeys = [grantKey, 'windows-cli-affinity', 'codebuddy-login-change', 'device-token-desktop']
const oldProfile = {
  id: 'wb_old', site: 'workbuddy', source: 'codebuddy', uid: 'person-00001234', name: 'CodeBuddy · 001234',
  createdAt: now - 300000, loginAt: now - 300000, updatedAt: now - 300000, expired: false,
}
const inactive = { ...oldProfile, uid: 'person-00005678', id: 'wb_second' }
const revision = i => i.toString(16).padStart(32, '0')
const issued = { uid: oldProfile.uid, accessToken: 'synthetic-private-access', refreshToken: 'synthetic-private-refresh', expiresIn: 7200 }
const savedModels = { workbuddy: ['vision'], 'workbuddy-ai': null }
function installation(accounts = [oldProfile, inactive]) {
  const grants = accounts.map(({ id, uid, site, createdAt, loginAt }, i) => ({ id, uid, site, createdAt, loginAt, revision: revision(i + 1), independent: i > 0 }))
  const cached = { id: 'retired-model', name: 'Previous catalogue' }
  return {
    ...storageWithAccounts(accounts),
    'boot-version': '0.5.20', 'legacy-listener': false,
    prefs: {
      registerProviders: true, statusbarPin: false, models: savedModels, liveLimit: 300, notify: false, checkinTime: '09:05',
      access: { lan: false, key: 'demo-key-kept-local', lanIp: '192.168.2.34' },
      routing: { mode: 'smart', accounts: { wb_second: { enabled: false, weight: 3, order: 4 } } },
      legacySetting: { custom: 'kept' },
    },
    [grantKey]: { grants },
    'codebuddy-login-change': { previous: grants[0], creating: false },
    'windows-cli-affinity': { turns: [], sessions: [[revision(3), { id: 'wb_old', at: now, revision: revision(1) }]] },
    'device-token-desktop': { client: 'workbuddy', token: 'synthetic-private-proof', expiresAt: now + 3600000 },
    providers: { __init: true, workbuddy: { registered: true, codebuddy: true, hasAccounts: true,
      models: 1, available: [cached], catalog: { models: [cached] }, catalogAttemptAt: now } },
    'routing-state': { blocks: {}, catalogs: { wb_old: { cliRevision: revision(1), models: [cached], at: now } } },
    'forward-live': [{ id: 'last-call', path: '/v1/cn/chat/completions', accountId: 'wb_old', startedAt: now - 6000,
      endedAt: now - 4000, site: 'workbuddy', status: 200, stage: 'complete', state: 'done', kind: 'chat', localCLI: true }],
    'credit-daily': { day: '2026-12-31', total: 3, count: 1, byAccount: { '@wb_old': 3 },
      days: { '2026-12-30': { total: 17, count: 3 } }, calls: { total: 1, byAccount: { '@wb_old': 1 } }, metrics: {} },
    'quota-usage': { buckets: { 'wb_old|vision|0': { tokens: 26, calls: 1, at: now - 30000 } } },
    'tasks:receipts:wb_old': { previous: { at: now - 180000 } },
    'tasks:v2:wb_old': { at: now - 60000, tasks: [], sections: {} },
  }
}

async function boot(storage, expected = priorName) {
  const p = loadPlugin({
    now, storage: structuredClone(storage), settings: { relay_origin: origin + '/' }, timeoutCap: 100,
    listen: async ({ name, port }) => ({ url: origin + (name === expected ? '/fixture-path' : '/wrong'), handle: 'local', port }),
    fetch: async url => {
      switch (new URL(url).pathname) {
        case '/v2/plugin/auth/state': return apiResponse({ state: 'synthetic-private-state', authUrl: 'https://copilot.tencent.com/login' })
        case '/v2/plugin/auth/token': return apiResponse(issued)
        case '/v2/plugin/login/account': return apiResponse({ uid: oldProfile.uid, nickname: 'Work account', type: 'personal' })
        case '/v3/config': return apiResponse({ agents: [{ name: 'cli', models: ['vision'] }], models: [{ id: 'vision', supportsImages: true, supportsToolCall: true }] })
        case '/billing/meter/get-user-resource': return apiResponse({ Accounts: [{ CapacityRemain: 90 }] })
        case '/v2/billing/meter/checkin-activity-status': return apiResponse({ active: true, today_checked_in: false })
        case '/v2/billing/meter/daily-checkin': return apiResponse({ credit: 2 })
        case '/v2/activity/growth/tasks': return apiResponse({ tasks: [] })
        default: return apiResponse({})
      }
    },
    open: async () => ({ status: 200, handle: 'out' }),
    read: async () => ({ data: 'data: {"choices":[{"delta":{"content":"complete"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', done: true }),
  })
  await p.waitFor(() => p.providers.has('cn') && p.providers.has('ai'))
  await p.settle()
  assert.deepEqual([...p.listeners.keys()], [expected])
  assert.ok(p.calls.filter(c => c.name === 'network.listen').every(c => c.args[0].port === 61617))
  for (const [site, path] of [['cn', 'cn'], ['ai', 'intl']]) assert.equal(p.providers.get(site).baseUrl, origin + '/fixture-path/v1/' + path)
  return p
}
const snap = p => p.sendFromPanel({ type: 'hello' }, m => m.type === 'snapshot').then(r => r.data)
const chat = (p, fields = {}) => p.emit('network.request', { id: 'request', path: '/v1/cn/chat/completions', method: 'POST',
  body: JSON.stringify({ model: 'vision', stream: false, messages: [{ role: 'user', content: 'synthetic-private-prompt' }] }), ...fields }).then(([r]) => r)
function unchanged(p, before) {
  for (const k of [...oldKeys, 'prefs', 'account-index', 'tasks:receipts:wb_old', 'account:wb_second']) assert.deepEqual(p.store.get(k), before[k], k)
  assert.equal(p.calls.some(c => c.name.startsWith('storage.') && oldKeys.includes(c.args[0])), false)
  assert.deepEqual(p.nativeSent, [])
  assert.doesNotMatch(JSON.stringify([p.posted, p.logs, p.notifications, p.store.get('log')]), /synthetic-private-|demo-key-kept-local|fixture-path/)
}

for (const [reason, previous, name] of [
  ['fresh install', {}, currentName],
  ['pre-0.5.20', { 'boot-version': '0.5.19' }, currentName],
  ['earlier upgrade', { 'boot-version': '0.5.20', 'legacy-listener': true }, currentName],
  ['0.5.20', { 'boot-version': '0.5.20', 'legacy-listener': false }, priorName],
  ['0.5.20 missing listener flag', { 'boot-version': '0.5.20' }, priorName],
]) test('listener keeps port and random URL across two restarts for ' + reason, async () => {
  let storage = previous
  for (let i = 0; i < 3; i++) {
    const p = await boot(storage, name)
    const s = await snap(p)
    assert.equal(s.access.listenerName, currentName)
    assert.equal(s.relay.origin, origin)
    assert.doesNotMatch(JSON.stringify(s), /fixture-path|CodeBuddy/)
    storage = Object.fromEntries(p.store)
    assert.equal(storage['boot-version'], '0.5.29')
  }
})

test('0.5.20 upgrade: two bindings without grants stay inactive through wake, then one approval serves models and tasks', async () => {
  const before = installation()
  const p = await boot(before)
  const initial = await snap(p)
  assert.ok(initial.accounts.every(a => a.expired && a.needsLogin && !a.hasRefresh))
  assert.equal(initial.accounts[1].routingEnabled, false)
  assert.equal(initial.access.enabled, false)
  assert.equal(initial.settings.statusbarPin, false)
  assert.equal(initial.providers.workbuddy.placeholder, 'login')
  assert.deepEqual(initial.providers.workbuddy.available, [])
  assert.deepEqual(initial.tasks.accounts, [])
  assert.equal(initial.live[0].id, 'last-call')
  assert.equal(initial.usage.total, 3)
  assert.equal(initial.usage.history.find(row => row.day === '2026-12-30').total, 17)
  assert.doesNotMatch(JSON.stringify(initial), /CodeBuddy|retired-model|localCLI|cliRevision/)
  await p.emit('background.wake')
  await p.sendFromPanel({ type: 'accounts.autoRefresh' })
  await p.sendFromPanel({ type: 'tasks.refresh', accountIds: ['wb_old'], force: true })
  assert.match(await p.exports.checkin({}), /没有可签到/)
  assert.equal((await chat(p)).status, 503)
  assert.equal(p.requests.length, 0)
  assert.deepEqual(p.store.get('account:wb_old'), oldProfile)
  assert.deepEqual(p.store.get('tasks:v2:wb_old'), before['tasks:v2:wb_old'])
  assert.deepEqual(p.store.get('quota-usage'), before['quota-usage'])
  unchanged(p, before)
  const started = await p.sendFromPanel({ type: 'login.start', site: 'workbuddy', accountId: oldProfile.id, requestId: 11 }, m => m.requestId === 11)
  assert.equal(started.login.accountId, oldProfile.id)
  const done = await p.sendFromPanel({ type: 'login.poll', id: started.login.id, requestId: 12 }, m => m.type === 'login.done')
  assert.equal(done.account.id, oldProfile.id)
  assert.equal(done.account.needsLogin, false)
  assert.equal(p.opened.length, 1)
  assert.ok(!p.requests.some(r => r.url.endsWith('/daily-checkin')))
  assert.equal((await chat(p)).status, 200)
  await p.waitFor(() => p.finishes.some(f => f.handle === 'request'))
  // The first snapshot can precede the read-only travel and growth initialization.
  await p.waitFor(() => p.store.get('tasks:v2:wb_old')?.at === now)
  assert.ok(p.requests.some(r => r.url.endsWith('/activity/growth/tasks')))
  assert.equal(p.requests.filter(r => r.open).length, 1)
  await p.exports.checkin({ account: oldProfile.id })
  await p.exports.checkin({ account: oldProfile.id })
  assert.equal(p.requests.filter(r => r.url.endsWith('/daily-checkin')).length, 1)
  for (const r of p.requests.filter(r => !r.url.includes('/v2/plugin/'))) {
    assert.equal(r.init.headers['X-User-Id'], oldProfile.uid)
    assert.equal(r.init.headers.Authorization, 'Bearer ' + issued.accessToken)
    assert.equal(r.init.headers['X-Device-Token'], undefined)
  }
  unchanged(p, before)
  const restart = await boot(Object.fromEntries(p.store))
  const upgraded = await snap(restart)
  assert.deepEqual(upgraded.accounts.map(a => [a.id, a.needsLogin, a.routingEnabled]), [[oldProfile.id, false, true], [inactive.id, true, false]])
  assert.ok(upgraded.providers.workbuddy.available.some(m => m.id === 'vision'))
  assert.ok(upgraded.live.some(r => r.id === 'last-call'))
  assert.equal(upgraded.usage.history.find(row => row.day === '2026-12-30').total, 17)
  assert.deepEqual(restart.opened, [])
  unchanged(restart, before)
})

test('0.5.20 upgrade: valid retained browser grant stays separate from stale profiles, device preferences and keys', async () => {
  const browser = makeAccount({ ...oldProfile, source: undefined, identity: 'cli', name: 'Browser login', deviceToken: 'synthetic-private-old',
    userAgent: 'synthetic-private-agent', deviceTokenExpiresAt: now + 3600000, expires: now + 3600000 })
  const before = installation([browser, inactive])
  const p = await boot(before)
  assert.deepEqual((await snap(p)).accounts.map(a => a.needsLogin), [false, true])
  assert.equal((await chat(p)).status, 200)
  assert.ok(p.requests.every(r => r.init.headers.Authorization === 'Bearer ' + browser.access && r.init.headers['X-User-Id'] === browser.uid))
  assert.doesNotMatch(JSON.stringify(p.requests), /synthetic-private-(old|agent|proof)/)
  assert.deepEqual(p.opened, [])
  const { catalogCheck, ...savedBrowser } = p.store.get('account:wb_old')
  assert.deepEqual(savedBrowser, JSON.parse(JSON.stringify(browser)))
  assert.equal(catalogCheck.kind, 'ok')
  unchanged(p, before)
})
