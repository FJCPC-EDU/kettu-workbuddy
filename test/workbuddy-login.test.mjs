import assert from 'node:assert/strict'
import test from 'node:test'
import { apiError, apiResponse, fakeJwt, loadPlugin, makeAccount, storageWithAccounts } from './helpers.mjs'

const now = Date.parse('2026-12-30T08:00:00+08:00')
const legacy = { id: 'wb_legacy', site: 'workbuddy', uid: 'uid-legacy', name: 'CodeBuddy · legacy',
  source: 'codebuddy', createdAt: now - 90000, loginAt: now - 90000, updatedAt: now - 90000, expired: false }
const grant = { accessToken: 'fixture-browser-access', refreshToken: 'fixture-browser-renewal', expiresIn: 3600 }
const profile = { uid: legacy.uid, nickname: 'Work account', type: 'personal' }
const catalog = { agents: [{ name: 'workbuddy', models: ['vision'] }], models: [{ id: 'vision', supportsImages: true, supportsToolCall: true }] }
const snapshot = async p => (await p.sendFromPanel({ type: 'snapshot' }, m => m.type === 'snapshot')).data
const start = async (p, accountId, site = 'workbuddy') => (await p.sendFromPanel({ type: 'login.start', site,
  ...(accountId === undefined ? {} : { accountId }) }, m => m.type === 'login.started')).login
let requestId = 0
const poll = (p, id) => {
  const serial = ++requestId
  return p.sendFromPanel({ type: 'login.poll', id, requestId: serial }, m => m.requestId === serial && /^login\./.test(m.type))
}
const chat = (p, content = 'hello') => p.emit('network.request', { id: content, method: 'POST', path: '/v1/cn/chat/completions',
  body: JSON.stringify({ model: 'vision', messages: [{ role: 'user', content }] }) }).then(([r]) => r)

async function boot({ accounts = [], storage, prefs, answer } = {}) {
  let sequence = 0
  const p = loadPlugin({ now, timeoutCap: 40, prefs, storage: { ...storageWithAccounts(accounts), ...storage },
    fetch: async (url, init) => {
      const path = new URL(url).pathname
      const response = await answer?.(path, init)
      if (response) return response
      switch (path) {
        case '/v2/plugin/auth/state': return apiResponse({ state: 'private-state-' + ++sequence, authUrl: 'https://copilot.tencent.com/login' })
        case '/v2/plugin/auth/token': return apiResponse(grant)
        case '/v2/plugin/login/account': return apiResponse(profile)
        case '/v3/config': return apiResponse(catalog)
        case '/v2/billing/meter/get-user-resource': return apiResponse({ Accounts: [{ CapacityRemain: 80 }] })
        case '/v2/billing/meter/checkin-activity-status': return apiResponse({ active: true, today_checked_in: false })
        case '/v2/activity/growth/tasks': return apiResponse({ tasks: [] })
        default: return apiResponse({})
      }
    },
    open: async () => ({ status: 200, handle: 'up' }),
    read: async () => ({ data: 'data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', done: true }),
  })
  await p.settle()
  return p
}

const midnight = Date.parse('2026-12-31T00:00:00+08:00')
const pauseAccount = makeAccount({ id: legacy.id, uid: legacy.uid, source: 'workbuddy', loginAt: now - 1000,
  expires: now + 3600000, createdAt: now - 86400000, taskPauseUntil: midnight, checkin: { outcome: 'claimed', day: '2026-12-29' } })
const taskKey = 'tasks:v2:' + legacy.id
const oldFailure = { sweepAt: now - 3600000, tripAt: now - 3600000, pauseUntil: midnight,
  error: '任务鉴权失败（HTTP 401），任务已暂停至北京时间 2026-12-31 00:00' }

test('the first panel snapshot waits for the verified login migration, even on a slow task store', async () => {
  const p = loadPlugin({ now, prefs: { registerProviders: false }, storage: {
    ...storageWithAccounts([pauseAccount]), [taskKey]: oldFailure,
  } })
  const call = p.kettu.call
  p.kettu.call = async (op, key, ...args) => {
    if (op === 'storage.set' && key === taskKey) await new Promise(resolve => setTimeout(resolve, 25))
    return call(op, key, ...args)
  }
  const snap = await snapshot(p)
  assert.equal(snap.accounts[0].taskPauseUntil, 0)
  assert.equal(snap.tasks.accounts[0].error, '')
})

test('upgrade after a completed browser sign-in clears only a provably older task 401 for that login', async () => {
  const untouched = [
    { ...oldFailure, tripAt: now }, { ...oldFailure, restrictedDay: '2026-12-30' },
    { ...oldFailure, error: '上游限流（HTTP 429）' }, { ...oldFailure, error: '' }, { ...oldFailure, pauseUntil: midnight + 300000 },
    { ...oldFailure, at: now - 10000, sweepAt: 0, tripAt: 0 },
  ]
  const others = untouched.map((row, i) => ({ ...pauseAccount, uid: 'owner' + i, id: 'another' + i, taskPauseUntil: row.pauseUntil }))
  const pending = [{ action: 'draw', chances: 1 }]
  const p = await boot({ accounts: [pauseAccount, ...others], prefs: { registerProviders: false }, storage: {
    [taskKey]: { ...oldFailure, sections: { streak: { pending } } },
    ...Object.fromEntries(others.map((a, i) => ['tasks:v2:' + a.id, untouched[i]])),
  } })
  const snap = await snapshot(p)
  assert.equal(snap.accounts[0].taskPauseUntil, 0)
  assert.deepEqual(snap.accounts[0].checkin, pauseAccount.checkin)
  assert.equal(snap.tasks.accounts[0].error, '')
  assert.deepEqual(p.store.get(taskKey).sections.streak.pending, pending)
  assert.ok(!p.store.get(taskKey).pauseUntil)
  assert.equal(p.requests.length, 0)
  for (const [i, a] of others.entries()) {
    assert.deepEqual(p.store.get('account:' + a.id), a)
    assert.deepEqual(p.store.get('tasks:v2:' + a.id), untouched[i])
  }
})

for (const [name, status, body, retry, until] of [
  ['ordinary 401', 401, {}, 0, 0], ['refused grant', 200, { code: 12153 }, 0, 0],
  ['auth with Retry-After', 401, {}, 600, now + 600000], ['rate limit', 429, {}, 0, midnight],
  ['service cooldown', 503, {}, 900, now + 900000], ['business rate limit', 200, { code: 429 }, 0, midnight],
  ['security', 401, { msg: '账号受限' }, 0, midnight], ['verification', 401, { msg: 'device verification' }, 0, midnight],
]) test('browser re-login respects the task pause source, ' + name, async () => {
  const account = { ...pauseAccount, taskPauseUntil: 0 }
  let refused = false
  const p = await boot({ accounts: [account], prefs: { routing: { accounts: { [account.id]: { enabled: false } } } },
    answer(path) {
      if (!refused && path.endsWith('/checkin-activity-status')) {
        refused = true
        return { ...apiError(status, body), headers: retry ? { 'retry-after': String(retry) } : {} }
      }
    } })
  await p.sendFromPanel({ type: 'tasks.quickCheckin', accountIds: [account.id] })
  const before = (await snapshot(p)).accounts[0]
  assert.equal(before.taskPauseUntil, status === 503 ? until : midnight)
  assert.equal(before.chatAuthorized, true)
  assert.equal(before.taskPauseAt, now)
  p.clock.now += 100
  assert.equal((await poll(p, (await start(p, account.id)).id)).type, 'login.done')
  const current = (await snapshot(p)).accounts[0]
  assert.equal(current.taskPauseUntil, until)
  assert.equal(current.routingEnabled, false)
  if (until !== midnight) assert.ok(!current.checkin?.authRefused)
  assert.equal(p.requests.filter(r => r.url.endsWith('/daily-checkin')).length, 0)
  assert.equal(p.requests.filter(r => r.url.endsWith('/checkin-activity-status')).length, until ? 1 : 2)
})

test('a browser grant retains its WorkBuddy domain across login, catalogue, chat and renewal', async () => {
  const domain = 'www.workbuddy.cn'
  const p = await boot({ answer: async path => {
    if (path.endsWith('/auth/token')) return apiResponse({ ...grant, domain })
    if (path.endsWith('/auth/token/refresh')) return apiResponse({ accessToken: 'renewed-grant', expiresIn: 3600 })
  } })
  const done = await poll(p, (await start(p)).id)
  assert.equal(done.type, 'login.done')
  const key = 'account:' + done.account.id
  assert.equal(p.store.get(key).domain, domain)
  await p.waitFor(() => p.providers.get('cn')?.models[0]?.id === 'vision')
  await p.settle()
  p.store.set(key, { ...p.store.get(key), expires: now + 1000 })
  assert.equal((await chat(p)).status, 200)
  assert.equal(p.store.get(key).domain, domain)
  const requests = p.requests.filter(r => /login\/account|\/v3\/config|token\/refresh|chat\/completions/.test(r.url))
  for (const { url, init } of requests) {
    assert.equal(new URL(url).origin, 'https://copilot.tencent.com')
    assert.equal(init.headers['X-Domain'], domain)
  }
  assert.equal(requests.filter(r => r.url.endsWith('/token/refresh')).length, 1)
  assert.equal(requests.find(r => r.open).init.headers.Authorization, 'Bearer renewed-grant')
  assert.equal(p.opened.length, 1)
})

test('0.5.20 history and empty, expired, or mismatched grants never authorize a call', async () => {
  const rows = [legacy, { ...legacy, id: 'wb_other', uid: 'other', access: 'ignored-other', expires: now + 3600000 },
    makeAccount({ id: 'blank', uid: 'blank', access: '   ' }), makeAccount({ id: 'absent', uid: 'none', access: '' }),
    makeAccount({ id: 'old', uid: 'old', expires: now, refreshExpiresAt: now }),
    makeAccount({ id: 'mismatch', uid: 'foreign', domain: 'www.workbuddy.ai', expires: now + 3600000 }),
    makeAccount({ id: 'expired', uid: 'expired', expired: true }), makeAccount({ id: 'no-uid', uid: '' }),
    makeAccount({ id: 'no-access', access: undefined, uid: 'invalid' })]
  const storage = { 'windows-cli-affinity': { sessions: [['legacy', {}]] },
    'codebuddy-login-change': { creating: true }, providers: { workbuddy: { catalog: { models: [{ id: 'stale', dev: 'other' }] }, catalogAttemptAt: now } } }
  const p = await boot({ accounts: rows, storage })
  await p.emit('background.wake')
  const snap = await snapshot(p)
  assert.equal(snap.accounts.length, rows.length)
  for (const a of snap.accounts) {
    assert.ok(a.expired && a.needsLogin)
    assert.match(a.expiredReason, /WorkBuddy/)
    assert.equal(a.hasRefresh, false)
  }
  assert.equal(snap.providers.workbuddy.placeholder, 'login')
  assert.deepEqual(snap.providers.workbuddy.available, [])
  assert.deepEqual(snap.tasks.accounts, [])
  assert.match(await p.exports.accounts({}), /需要登录 WorkBuddy/)
  assert.match(await p.exports.checkin({}), /没有可签到/)
  assert.equal((await chat(p)).status, 503)
  assert.equal(p.requests.length, 0)
  assert.deepEqual(p.store.get('account-index'), rows.map(a => a.id))
  for (const row of rows) assert.deepEqual(p.store.get('account:' + row.id), row)
  for (const key of ['windows-cli-affinity', 'codebuddy-login-change']) {
    assert.deepEqual(p.store.get(key), storage[key])
    assert.equal(p.calls.some(c => c.args[0] === key), false)
  }
})

test('an unexpired 0.5.15 WorkBuddy login remains usable without a browser, import or second binding', async () => {
  const a = makeAccount({ identity: 'cli', deviceToken: 'ignored-old', userAgent: 'unused-profile', expires: now + 3600000 })
  const p = await boot({ accounts: [legacy, a] })
  const snap = await snapshot(p)
  assert.ok(snap.accounts[0].expired && !snap.accounts[1].expired)
  assert.equal((await chat(p)).status, 200)
  await p.sendFromPanel({ type: 'tasks.refresh', accountIds: [a.id], force: true })
  assert.ok(p.requests.some(r => r.url.endsWith('/activity/growth/tasks')))
  for (const r of p.requests) {
    assert.equal(r.init.headers['X-User-Id'], a.uid)
    assert.equal(r.init.headers.Authorization, 'Bearer ' + a.access)
    assert.equal(r.init.headers['X-Device-Token'], undefined)
  }
  assert.deepEqual(p.opened, [])
  assert.equal(p.nativeSent.length, 0)
  assert.doesNotMatch(JSON.stringify(p.requests), /ignored-old|unused-profile/)
})

test('browser approval upgrades the matching site and UID in place while keeping manual routing, settings and history', async () => {
  const previous = { ...legacy, custom: { note: 'unchanged' }, checkin: { day: '2026-12-29', outcome: 'done' },
    refresh: 'ignored-old', device_token: 'ignored-old', authPauseUntil: now + 300000, identity: 'cli',
    catalogCheck: { kind: 'revoked', at: now - 1000, httpStatus: 401, code: 12153 },
    catalogAuthFailure: { kind: 'unauthorized', at: now - 1000, httpStatus: 401, code: 0 },
    refreshCheck: { kind: 'unusable', at: now - 1000, httpStatus: 400, code: 12153 } }
  const other = makeAccount({ id: 'intl', uid: previous.uid, site: 'workbuddy-ai', expires: now + 3600000 })
  const route = { enabled: false, order: 3, weight: 7, custom: 'keep' }
  const prefs = { routing: { mode: 'weight', accounts: { [previous.id]: route } }, access: { lan: false, key: 'fixture-local-account-key' },
    checkinTime: '13:05', retained: 'keep', models: { workbuddy: ['vision'] } }
  const receipts = { previous: { at: now - 30000 } }
  const p = await boot({ accounts: [previous, other], prefs, storage: { ['tasks:receipts:' + previous.id]: receipts } })
  const originalPrefs = structuredClone(p.store.get('prefs'))
  const first = await start(p)
  const done = await poll(p, first.id)
  assert.equal(done.type, 'login.done')
  assert.equal(done.account.id, previous.id)
  assert.equal(done.account.needsLogin, false)
  const record = p.store.get('account:' + previous.id)
  assert.equal(record.source, 'workbuddy')
  assert.equal(record.access, grant.accessToken)
  assert.equal(record.refresh, grant.refreshToken)
  assert.equal(record.createdAt, previous.createdAt)
  assert.deepEqual(record.checkin, previous.checkin)
  assert.deepEqual(record.custom, previous.custom)
  assert.equal(record.refreshCheck, undefined)
  assert.equal(record.catalogAuthFailure, undefined)
  assert.notEqual(record.catalogCheck?.kind, 'revoked')
  for (const key of ['identity', 'device_token', 'authPauseUntil']) assert.equal(record[key], undefined)
  assert.deepEqual(p.store.get('account-index'), [previous.id, other.id])
  const { catalogCheck, ...otherSaved } = p.store.get('account:intl')
  assert.deepEqual(otherSaved, other)
  assert.equal(catalogCheck.kind, 'ok')
  assert.deepEqual(p.store.get('prefs'), originalPrefs)
  await p.waitFor(() => p.store.get('tasks:v2:' + previous.id)?.tasks)
  assert.deepEqual(p.store.get('tasks:receipts:' + previous.id), receipts)
  assert.equal((await snapshot(p)).accounts[0].routingEnabled, false)
  assert.equal((await chat(p)).status, 503)
  assert.equal(p.requests.some(r => r.open), false)
  assert.equal(p.requests.some(r => r.url.includes('/auth/token/refresh')), false)
  assert.equal(p.requests.some(r => r.url.endsWith('/daily-checkin')), false)
  assert.doesNotMatch(JSON.stringify([p.posted, p.logs, p.notifications, p.store.get('log')]), /fixture-browser-|ignored-old|private-state-|fixture-local-account-key/)
})

test('cancelling during approval discards the late result, and immediate retry can commit exactly once', async () => {
  let release
  const p = await boot({ accounts: [legacy], answer: path => {
    if (path === '/v2/plugin/login/account' && !release) return new Promise(resolve => { release = resolve })
  } })
  const first = await start(p, legacy.id)
  const late = poll(p, first.id)
  await p.waitFor(() => release)
  assert.equal((await poll(p, first.id)).type, 'login.pending')
  await p.sendFromPanel({ type: 'login.cancel', id: first.id })
  release(apiResponse(profile))
  assert.equal((await late).type, 'login.gone')
  assert.deepEqual(p.store.get('account:' + legacy.id), legacy)
  const retry = await start(p, legacy.id)
  assert.notEqual(retry.id, first.id)
  p.clock.now += 2000
  await Promise.all([poll(p, retry.id), p.emit('background.wake')])
  assert.equal(p.store.get('account:' + legacy.id).source, 'workbuddy')
  assert.equal(p.requests.filter(r => r.url.includes('/auth/token?')).length, 2)
  assert.deepEqual(p.store.get('login-index'), [])
  assert.deepEqual(p.store.get('account-index'), [legacy.id])
})

for (const [mode, token, user] of [
  ['missing UID', grant, { ...profile, uid: '' }],
  ['wrong UID', grant, { ...profile, uid: 'someone-else' }],
  ['expired access', { ...grant, expiresAt: now - 1 }, profile],
  ['blank access', { ...grant, accessToken: '  ' }, profile],
  ['unverified enterprise', grant, { ...profile, type: 'enterprise' }],
]) test('targeted login refuses ' + mode + ' without overwriting history', async () => {
  const p = await boot({ accounts: [legacy], answer: path => path === '/v2/plugin/auth/token' ? apiResponse(token)
    : path === '/v2/plugin/login/account' ? apiResponse(user) : null })
  const login = await start(p, legacy.id)
  const result = await poll(p, login.id)
  assert.equal(result.type, 'login.error')
  assert.deepEqual(p.store.get('account:' + legacy.id), legacy)
  assert.deepEqual(p.store.get('account-index'), [legacy.id])
  assert.deepEqual(p.store.get('login-index'), [])
  assert.equal(p.requests.some(r => r.url.includes('/billing/') || r.url.includes('/v3/config')), false)
})

test('a failed account index read cannot turn a returning user into a duplicate', async () => {
  const p = await boot({ accounts: [legacy] })
  const login = await start(p)
  const call = p.kettu.call
  p.kettu.call = async (name, ...args) => {
    if (name === 'storage.get' && args[0] === 'account-index') throw Error('fixture-private storage error')
    return call(name, ...args)
  }
  assert.equal((await poll(p, login.id)).type, 'login.error')
  assert.deepEqual(p.store.get('account-index'), [legacy.id])
  assert.deepEqual(p.store.get('account:' + legacy.id), legacy)
  assert.doesNotMatch(JSON.stringify([p.posted, p.logs]), /fixture-private/)
})

test('two concurrent starts share one browser approval and cancel during storage restores the previous row', async () => {
  const p = await boot({ accounts: [legacy] })
  const [a, b] = await Promise.all([start(p), start(p)])
  assert.equal(a.id, b.id)
  assert.equal(p.opened.length, 1)
  assert.equal(p.requests.filter(r => r.url.includes('/auth/state')).length, 1)
  const call = p.kettu.call
  let release
  p.kettu.call = async (name, ...args) => {
    if (name === 'storage.set' && args[0] === 'account:' + legacy.id && !release) await new Promise(resolve => { release = resolve })
    return call(name, ...args)
  }
  const late = poll(p, a.id)
  await p.waitFor(() => release)
  const cancelled = p.sendFromPanel({ type: 'login.cancel', id: a.id })
  release()
  await cancelled
  assert.equal((await late).type, 'login.gone')
  assert.deepEqual(p.store.get('account:' + legacy.id), legacy)
  assert.deepEqual(p.store.get('account-index'), [legacy.id])
  assert.equal(p.requests.some(r => r.url.includes('/billing/') || r.url.includes('/v3/config')), false)
})

test('a stale browser access token is renewed once before the first model or task call', async () => {
  const old = makeAccount({ expires: now - 1, refreshExpiresAt: now + 86400000 })
  const p = await boot({ accounts: [old], prefs: { registerProviders: false }, answer: path =>
    path === '/v2/plugin/auth/token/refresh' ? apiResponse(grant) : null })
  const before = (await snapshot(p)).accounts[0]
  assert.equal(before.expired, true)
  assert.equal(before.needsLogin, false)
  assert.match(before.expiredReason, /续期/)
  const [reply] = await Promise.all([chat(p), p.sendFromPanel({ type: 'tasks.refresh', accountIds: [old.id], force: true })])
  assert.equal(reply.status, 200)
  const renewals = p.requests.filter(r => r.url.includes('/token/refresh'))
  assert.equal(renewals.length, 1)
  assert.equal(renewals[0].init.headers['X-Refresh-Token'], old.refresh)
  for (const request of p.requests.filter(r => r !== renewals[0])) assert.equal(request.init.headers.Authorization, 'Bearer ' + grant.accessToken)
  assert.ok(p.requests.some(r => r.url.endsWith('/activity/growth/tasks')))
  assert.equal((await snapshot(p)).accounts[0].expired, false)
})

test('a stale one-hour HTML gateway block is ignored while an explicit Retry-After remains in effect', async () => {
  const account = makeAccount({ expires: now + 3600000 })
  const block = { until: now + 3600000, at: now - 1000, loginAt: 0 }
  const p = await boot({ accounts: [account], storage: { 'routing-state': { blocks: {
    [account.id + '|vision']: { ...block, reason: 'chat-gateway' },
    [account.id + '|other']: { ...block, reason: 'rate-limit' },
  } } } })
  const snap = await snapshot(p)
  assert.deepEqual(snap.accounts[0].routingBlocks.map(b => b.reason), ['rate-limit'])
  assert.equal((await chat(p)).status, 200)
  assert.equal(p.store.get('routing-state').blocks[account.id + '|other'].until, block.until)
})

// Exercise the real ui.message listener and its frame-scoped ui.postMessage
// replies using the exact shapes emitted by the shipped account card.
async function panel(p, message, frame = 'account-panel') {
  const id = ++requestId
  const from = p.posted.length
  await p.emit('ui.message', { view: 'panel', frame, message: { ...message, requestId: id } })
  const replies = p.posted.slice(from).filter(item => item.message.requestId === id)
  assert.ok(replies.length, message.type + ' reply must echo requestId')
  assert.ok(replies.every(item => item.to?.frame === frame))
  assert.doesNotMatch(JSON.stringify(replies), /private-state-|fixture-browser-|"expected":/)
  for (const { message: m } of replies) {
    if (m.type === 'login.started') assert.equal(m.login.url, 'https://copilot.tencent.com/login')
    else assert.doesNotMatch(JSON.stringify(m), /copilot\.tencent\.com\/login/)
  }
  return replies.map(item => item.message)
}

const card = { type: 'login.start', accountId: legacy.id, site: legacy.site }
const businessCalls = p => p.requests.filter(r => !new URL(r.url).pathname.startsWith('/v2/plugin/'))

function noSideEffects(p, expected = [legacy]) {
  assert.deepEqual(p.store.get('account-index'), expected.map(a => a.id))
  for (const a of expected) assert.deepEqual(p.store.get('account:' + a.id), a)
  assert.deepEqual(businessCalls(p), [])
  assert.equal(p.store.get('job'), undefined)
  assert.equal(p.store.get('task-checkpoint'), undefined)
  assert.equal(p.store.get('tasks:v2:' + legacy.id), undefined)
  assert.equal(p.posted.some(r => r.message.type === 'login.done' || r.message.type === 'job.started'), false)
}

test('panel login.start rejects invalid, conflicting, missing or cross-site account targets before browser launch', async () => {
  const p = await boot({ accounts: [legacy] })
  const invalid = ['', ' ', null, undefined, false, 0, 12, [], {}, '../other', 'bad\nvalue', 'missing']
  for (const fields of [...invalid.flatMap(value => [{ accountId: value }, { id: value }, { accountId: value, id: legacy.id },
    { accountId: legacy.id, id: value }]), { accountId: legacy.id, site: 'workbuddy-ai' }, { accountId: legacy.id, site: ['workbuddy'] }]) {
    const replies = await panel(p, { type: 'login.start', site: legacy.site, ...fields })
    assert.deepEqual(replies.map(m => m.type), ['error'])
  }
  assert.deepEqual(p.opened, [])
  assert.deepEqual(p.requests, [])
  assert.equal(p.store.has('login-index'), false)
  noSideEffects(p)
})

test('panel login request IDs distinguish start, reopen, pending, cancellation, expiry and late polls', async () => {
  const p = await boot({ accounts: [legacy], answer: path => path === '/v2/plugin/auth/token' ? apiResponse({}, { code: 11217 }) : null })
  for (const target of [{ accountId: legacy.id }, { id: legacy.id }, { accountId: legacy.id, id: legacy.id }]) {
    const [started, snap] = await panel(p, { type: 'login.start', site: legacy.site, ...target })
    assert.equal(started.type, 'login.started')
    assert.equal(started.opened, true)
    const { id, accountId } = started.login
    assert.equal(accountId, legacy.id)
    assert.notEqual(id, legacy.id)
    assert.equal(snap.data.logins[0].accountId, legacy.id)
    const { url, ...safe } = started.login
    assert.equal(url, p.clipboard.at(-1))
    assert.deepEqual(snap.data.logins[0], safe)
    assert.equal((await panel(p, { type: 'login.open', id }))[0].type, 'toast')
    const [pending] = await panel(p, { type: 'login.poll', id })
    assert.equal(pending.type, 'login.pending')
    assert.equal(pending.id, id)
    const [cancelled] = await panel(p, { type: 'login.cancel', id })
    assert.equal(cancelled.type, 'snapshot')
    assert.deepEqual(cancelled.data.logins, [])
    assert.equal((await panel(p, { type: 'login.poll', id }))[0].type, 'login.gone')
  }
  const [limited] = await panel(p, card)
  assert.equal(limited.type, 'error')
  assert.match(limited.message, /30 分钟/)
  assert.equal(p.opened.length, 6)
  p.clock.now += 30 * 60000
  const [started] = await panel(p, card)
  p.clock.now = started.login.expiresAt
  const [expired, snap] = await panel(p, { type: 'login.poll', id: started.login.id })
  assert.equal(expired.type, 'login.expired')
  assert.deepEqual(snap.data.logins, [])
  assert.equal(p.opened.length, 7)
  noSideEffects(p)
})

for (const [label, who, token] of [
  ['other UID', { ...profile, uid: 'different' }, grant],
  ['other site', { ...profile, site: 'workbuddy-ai' }, grant],
  ['other token site', profile, { ...grant, site: 'workbuddy-ai' }],
  ['other token domain', profile, { ...grant, domain: 'WWW.WorkBuddy.AI' }],
  ['other enterprise', { ...profile, type: 'enterprise', enterpriseId: 'different', enterpriseName: 'Other' }, grant],
  ['expired grant', profile, { ...grant, expiresAt: now }],
]) test('panel card target cannot be converted into a new account on ' + label, async () => {
  const p = await boot({ accounts: [legacy], answer: path => path === '/v2/plugin/login/account' ? apiResponse(who) :
    path === '/v2/plugin/auth/token' ? apiResponse(token) : null })
  const [started] = await panel(p, card)
  const [error, snap] = await panel(p, { type: 'login.poll', id: started.login.id })
  assert.equal(error.type, 'login.error')
  assert.equal(error.id, started.login.id)
  assert.equal(error.retryable, false)
  assert.deepEqual(snap.data.logins, [])
  noSideEffects(p)
})

for (const action of ['cancel', 'expire', 'remove', 'relogin', 'change-site', 'change-enterprise']) {
  test('panel delayed verification cannot commit or start tasks after ' + action, async () => {
    let release
    const p = await boot({ accounts: [legacy], answer: path => {
      if (path === '/v2/plugin/login/account') return new Promise(resolve => { release = resolve })
    } })
    const [started] = await panel(p, card)
    const id = started.login.id
    const approval = panel(p, { type: 'login.poll', id })
    await p.waitFor(() => release)
    let expected = [legacy]
    if (action === 'cancel') {
      const [cancelled] = await panel(p, { type: 'login.cancel', id })
      assert.deepEqual(cancelled.data.logins, [])
    } else if (action === 'expire') p.clock.now = started.login.expiresAt
    else if (action === 'remove') {
      await panel(p, { type: 'account.remove', id: legacy.id }, 'other-panel')
      expected = []
    } else {
      // A different frame has just replaced the indexed row while the
      // browser account lookup was outstanding. The UID can stay unchanged.
      const change = action === 'relogin' ? { loginAt: now, source: 'workbuddy', access: 'newer-login', expires: now + 3600000 }
        : action === 'change-site' ? { site: 'workbuddy-ai' } : { enterpriseId: 'other' }
      expected = [{ ...legacy, ...change }]
      p.store.set('account:' + legacy.id, expected[0])
    }
    release(apiResponse(profile))
    const [result, snap] = await approval
    assert.equal(result.type, action === 'expire' ? 'login.expired' : action === 'cancel' ? 'login.gone' : 'login.error')
    assert.deepEqual(snap.data.logins, [])
    noSideEffects(p, expected)
    if (!expected.length) assert.equal(p.store.has('account:' + legacy.id), false)
  })
}

test('panel retains the target after an unsent request and confirms the correct account on retry', async () => {
  let attempts = 0
  const p = await boot({ accounts: [legacy], answer: path => {
    if (path === '/v2/plugin/auth/token' && !attempts++) throw Object.assign(Error('private-state-hidden'), { code: 'ENOTFOUND' })
  } })
  const [started] = await panel(p, card)
  const pollRequest = { type: 'login.poll', id: started.login.id }
  const [error, retained] = await panel(p, pollRequest)
  assert.equal(error.type, 'login.error')
  assert.equal(error.retryable, true)
  const { url, ...safe } = started.login
  assert.equal(url, p.clipboard[0])
  assert.deepEqual(retained.data.logins, [safe])
  const [done, snap] = await panel(p, pollRequest)
  assert.equal(done.type, 'login.done')
  assert.equal(done.id, started.login.id)
  assert.equal(done.account.id, legacy.id)
  assert.equal(done.account.site, legacy.site)
  assert.equal(done.account.expired, false)
  assert.deepEqual(snap.data.logins, [])
  assert.deepEqual(p.store.get('account-index'), [legacy.id])
  assert.equal(p.opened.length, 1)
})

for (const [label, replacement] of [
  ['different UID', { uid: 'unrelated-principal' }],
  ['different site', { site: 'workbuddy-ai' }],
  ['different organization', { enterpriseId: 'another-team' }],
  ['API key', { accessToken: 'ck_fixture_only' }],
]) test('renewal rejects a ' + label + ' before any business call', async () => {
  const a = makeAccount({ uid: 'fixture-person', source: 'workbuddy', expires: now - 1, refreshExpiresAt: now + 60000 })
  const p = await boot({ accounts: [a], prefs: { registerProviders: false }, answer: path =>
    path.endsWith('/token/refresh') ? apiResponse({ ...grant, ...replacement }) : null })
  assert.equal((await chat(p)).status, 502)
  assert.equal(p.requests.length, 1)
  assert.ok(p.requests[0].url.endsWith('/token/refresh'))
  assert.equal(p.store.get('account:' + a.id).access, a.access)
  assert.equal(p.store.get('account:' + a.id).refresh, a.refresh)
  assert.doesNotMatch(JSON.stringify([p.posted, p.logs, p.store.get('log')]), /fixture-browser-|unrelated-principal|another-team|ck_fixture_only/)
})

test('renewal uses the earlier access and refresh expiry separately and retires stale proof', async () => {
  const a = makeAccount({ uid: 'fixture-person', expires: now - 1, refreshExpiresAt: now + 60000,
    deviceToken: 'legacy-synthetic-proof', deviceTokenExpiresAt: now + 3600000 })
  const token = { accessToken: fakeJwt({ exp: now / 1000 + 1800 }), expiresIn: 7200,
    refreshToken: fakeJwt({ exp: now / 1000 + 900 }), refreshExpiresIn: 86400 }
  const p = await boot({ accounts: [a], prefs: { registerProviders: false }, answer: path =>
    path.endsWith('/token/refresh') ? apiResponse(token) : null })
  assert.equal((await chat(p)).status, 200)
  const fresh = p.store.get('account:' + a.id)
  assert.equal(fresh.expires, now + 1800000)
  assert.equal(fresh.refreshExpiresAt, now + 900000)
  assert.equal(fresh.deviceToken, undefined)
  assert.ok(p.requests.every(r => r.init.headers['X-Device-Token'] === undefined))
  assert.equal(p.requests.filter(r => r.url.endsWith('/token/refresh')).length, 1)
})

test('old identity preferences and device metadata alone cannot sign in or start jobs', async () => {
  const rows = ['desktop', 'cli'].map((identity, i) => ({ id: 'unverified' + i, uid: 'fixture-' + i, site: 'workbuddy', identity,
    deviceToken: 'fixture-private-device', deviceTokenExpiresAt: now + 7200000, expires: now + 3600000, expired: false }))
  const p = await boot({ accounts: rows })
  p.clock.now += 66 * 60000
  await p.emit('background.wake')
  await p.sendFromPanel({ type: 'tasks.sweep', mode: 'acceptAndClaim' })
  assert.equal((await chat(p)).status, 503)
  assert.ok((await snapshot(p)).accounts.every(a => a.needsLogin && !a.hasRefresh))
  assert.deepEqual(p.requests, [])
  for (const a of rows) assert.deepEqual(p.store.get('account:' + a.id), a)
})

test('account names, saved logs, relay status and task summaries cannot expose another login', async () => {
  const first = makeAccount({ id: 'fixture-1', uid: 'fixture-1', access: 'private-foreign-access', deviceToken: 'private-foreign-proof' })
  const second = makeAccount({ id: 'fixture-2', uid: 'fixture-2', name: first.access + ' ' + first.deviceToken,
    access: 'another-access', credits: { total: 70, at: now, token: first.access } })
  const p = await boot({ accounts: [second, first], storage: { log: [{ at: now, level: 'info', text: first.access,
    accountName: first.deviceToken, raw: 'private-foreign-response' }] } })
  await chat(p)
  await p.waitFor(() => p.finishes.length)
  const s = await snapshot(p)
  const usage = await p.sendFromPanel({ type: 'usage.poll' }, m => m.type === 'usage')
  assert.ok(s.log.some(l => l.at === now))
  assert.doesNotMatch(JSON.stringify([s, usage, await p.exports.accounts(), await p.exports.status(), p.store.get('forward-live')]), /private-foreign-/)
})
