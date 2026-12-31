import test from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin, apiResponse, apiError, makeAccount, storageWithAccounts } from './helpers.mjs'

const sse = 'data: ' + JSON.stringify({ choices: [{ delta: { content: 'OK' }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n'
const chatEvent = (model = 'glm-identity') => ({ id: 'identity-request', method: 'POST', path: '/v1/chat/completions', body: JSON.stringify({ model, stream: false, messages: [{ role: 'system', content: 'A test system.' }, { role: 'user', content: 'hello' }] }) })
async function boot(account, opts = {}) {
  const p = loadPlugin({ storage: storageWithAccounts([account]), fetch: async () => apiResponse({}), open: async () => ({ status: 200, handle: 'up' }), read: async () => ({ data: sse, done: true }), ...opts })
  await p.settle()
  return p
}

for (const site of ['workbuddy', 'workbuddy-ai']) for (const identity of [undefined, 'desktop', 'vscode', 'cli']) {
  test('legacy preference cannot alter a WorkBuddy browser grant on ' + site + ' (' + identity + ')', async () => {
    const a = makeAccount({ site, identity, domain: 'old.invalid', userAgent: 'unused-agent' })
    const p = await boot(a)
    const [reply] = await p.emit('network.request', chatEvent())
    assert.equal(reply.status, 200)
    const expected = site === 'workbuddy' ? 'copilot.tencent.com' : 'www.workbuddy.ai'
    for (const { url, init } of p.requests) {
      assert.equal(new URL(url).host, expected)
      assert.equal(init.headers.Authorization, 'Bearer ' + a.access)
      assert.equal(init.headers['X-Domain'], expected)
      const version = p.store.get('boot-version')
      assert.equal(init.headers['User-Agent'], (site === 'workbuddy' ? 'WorkBuddy/' + version + ' ' : '') + 'kettu-workbuddy/' + version)
      assert.doesNotMatch(JSON.stringify(init.headers), /unused-agent|old\.invalid|X-Client-Platform|X-Codebuddy|X-Stainless|VSCode|agent-cli/i)
    }
    const snap = await p.sendFromPanel({ type: 'hello' }, m => m.type === 'snapshot')
    assert.equal(snap.data.accounts[0].identity, undefined)
    assert.equal(snap.data.accounts[0].userAgent, undefined)
    assert.equal(snap.data.accounts[0].needsLogin, false)
  })
}

test('conversation and turn stay stable across tool steps and renew on the next user send', async () => {
  const a = makeAccount()
  const p = await boot(a)
  const first = chatEvent(), body = JSON.parse(first.body)
  await p.emit('network.request', first)
  body.messages.push({ role: 'assistant', content: '', tool_calls: [{ id: 'call', type: 'function', function: { name: 'test', arguments: '{}' } }] }, { role: 'tool', tool_call_id: 'call', content: 'ok' })
  await p.emit('network.request', { ...first, body: JSON.stringify(body) })
  body.messages.push({ role: 'assistant', content: 'done' }, { role: 'user', content: 'next turn' })
  await p.emit('network.request', { ...first, body: JSON.stringify(body) })
  const headers = p.requests.filter((r) => r.open).map((r) => r.init.headers)
  assert.equal(headers[0]['X-Conversation-ID'], headers[1]['X-Conversation-ID'])
  assert.equal(headers[1]['X-Conversation-ID'], headers[2]['X-Conversation-ID'])
  assert.equal(headers[0]['X-Root-Request-ID'], headers[1]['X-Root-Request-ID'])
  assert.notEqual(headers[1]['X-Root-Request-ID'], headers[2]['X-Root-Request-ID'])
  assert.notEqual(headers[0]['X-Request-ID'], headers[1]['X-Request-ID'])
})

test('concurrent CN 401 invalid_token shares one renewal without replaying either chat', async () => {
  const a = makeAccount({ id: 'wb_shared', uid: 'u-shared', expires: Date.now() + 3600 * 1000 })
  let refreshes = 0
  const auths = []
  const p = await boot(a, {
    fetch: async (url) => {
      if (url.endsWith('/v2/plugin/auth/token/refresh')) {
        refreshes++
        return apiResponse({ accessToken: 'shared-fresh-token', refreshToken: 'shared-fresh-refresh', expiresIn: 3600 })
      }
      return apiResponse({})
    },
    open: async (url, init) => {
      auths.push(init.headers.Authorization)
      if (init.headers.Authorization === 'Bearer ' + a.access) return { status: 401, headers: { 'www-authenticate': 'Bearer realm="copilot", error="invalid_token"' }, handle: 'shared-401-' + auths.length }
      return { status: 200, headers: { 'content-type': 'text/event-stream' }, handle: 'shared-ok-' + auths.length }
    },
    read: async (h) => ({ data: String(h).startsWith('shared-401') ? JSON.stringify({ msg: 'invalid token' }) : sse, done: true }),
  })
  const event = (id) => ({ id, listener: 'WorkBuddy models', method: 'POST', path: '/v1/chat/completions', body: JSON.stringify({ model: 'glm-identity', stream: false, messages: [{ role: 'user', content: 'hi ' + id }] }) })
  const answers = await Promise.all([p.emit('network.request', event('one')), p.emit('network.request', event('two'))])
  assert.deepEqual(answers.map((x) => x[0].status), [401, 401])
  assert.equal(refreshes, 1, 'the rotating refresh token is only spent once')
  assert.equal(auths.filter((v) => v === 'Bearer ' + a.access).length, 2)
  assert.equal(auths.length, 2)
  assert.equal((await p.emit('network.request', event('three')))[0].status, 200)
  assert.equal(auths.at(-1), 'Bearer shared-fresh-token')
  const stored = p.store.get('account:wb_shared')
  assert.equal(stored.expired, false)
  assert.equal(stored.authPauseUntil, undefined)
})

test('a transient CN 12153 shares one renewal, pauses only that account, and batch check-in makes no further request', async () => {
  const now = Date.now()
  const bad = makeAccount({ id: 'wb_bad', uid: 'u-bad', name: '坏号', expires: now + 10_000 })
  const good = makeAccount({ id: 'wb_good', uid: 'u-good', name: '好号' })
  let refreshes = 0
  let statusCalls = 0
  const p = await boot(bad, {
    storage: storageWithAccounts([bad, good]),
    prefs: { registerProviders: false, autoCheckin: false },
    fetch: async (url) => {
      if (url.endsWith('/v2/plugin/auth/token/refresh')) {
        refreshes++
        return apiError(401, { code: 12153, msg: 'refresh failed temporarily' })
      }
      if (url.endsWith('/v2/billing/meter/checkin-activity-status')) {
        statusCalls++
        return apiResponse({ active: true, today_checked_in: true, today_credit: 5, streak_days: 2 })
      }
      if (url.endsWith('/activity/growth/streak')) return apiResponse({ streak: { days: 2 } })
      return apiResponse({})
    },
  })
  const first = await p.exports.checkin({})
  assert.ok(first.includes('坏号') && first.includes('好号'), first)
  assert.equal(refreshes, 1, 'the transient 12153 is not retried in a loop')
  const storedBad = p.store.get('account:wb_bad')
  const storedGood = p.store.get('account:wb_good')
  assert.equal(storedBad.expired, false, '12153 without revocation wording pauses instead of expiring')
  assert.ok(storedBad.authPauseUntil > Date.now())
  assert.equal(storedBad.authPauseReason, 'refresh_failed')
  assert.equal(storedGood.expired, false)
  assert.equal(storedGood.authPauseUntil, undefined)
  const requestsBefore = p.requests.length
  const statusBefore = statusCalls
  const second = await p.exports.checkin({})
  assert.ok(second.includes('好号'), second)
  assert.equal(p.requests.slice(requestsBefore).filter((r) => r.url.includes('/token/refresh')).length, 0, 'the paused account never retries renewal')
  assert.ok(statusCalls > statusBefore, 'the healthy account still checks in')
})

test('a CN chat refused after preflight renewal pauses without another renewal or replay', async () => {
  const a = makeAccount({ id: 'wb_401', uid: 'u-401', expires: Date.now() + 10000 })
  let opens = 0
  let refreshes = 0
  const p = await boot(a, {
    prefs: { registerProviders: false },
    fetch: async (url) => {
      if (url.endsWith('/v2/plugin/auth/token/refresh')) {
        refreshes++
        return apiResponse({ accessToken: 'still-refused-token', refreshToken: 'still-refused-refresh', expiresIn: 3600 })
      }
      return apiResponse({})
    },
    open: async () => {
      opens++
      return { status: 401, headers: { 'www-authenticate': 'Bearer realm="copilot", error="invalid_token"' }, handle: 'still-401-' + opens }
    },
    read: async () => ({ data: JSON.stringify({ msg: 'invalid token' }), done: true }),
  })
  const event = (id) => ({ id, listener: 'WorkBuddy models', method: 'POST', path: '/v1/chat/completions', body: JSON.stringify({ model: 'glm-identity', messages: [{ role: 'user', content: 'hi ' + id }] }) })
  const [answer] = await p.emit('network.request', event('x'))
  assert.equal(answer.status, 401)
  assert.equal(refreshes, 1, 'one shared renewal for the rejected access token')
  assert.equal(opens, 1, 'no automatic replay')
  const stored = p.store.get('account:wb_401')
  assert.equal(stored.expired, false, 'an unconfirmed invalid_token pauses instead of expiring')
  assert.ok(stored.authPauseUntil > Date.now())
  assert.equal(stored.authPauseReason, 'invalid_token')
  const opensBefore = opens
  const [again] = await p.emit('network.request', event('y'))
  assert.notEqual(again.status, 200)
  assert.equal(opens, opensBefore, 'the paused account makes no further upstream chat call')
})

for (const mode of ['success', 'revoked']) test('a late renewal (' + mode + ') never overwrites or disables a fresh re-login', async () => {
  const old = makeAccount({ id: 'wb_race', uid: 'u-race', name: '旧登录', access: 'old-access-token', refresh: 'old-refresh-token', expires: Date.now() + 10_000 })
  let releaseRefresh = null
  let refreshStarted = null
  const started = new Promise((resolve) => { refreshStarted = resolve })
  const p = loadPlugin({
    storage: storageWithAccounts([old]),
    prefs: { registerProviders: false, autoCheckin: false },
    fetch: async (url) => {
      if (url.endsWith('/v2/plugin/auth/token/refresh')) {
        refreshStarted()
        await new Promise((resolve) => { releaseRefresh = resolve })
        return mode === 'success'
          ? apiResponse({ accessToken: 'stale-refreshed-access', refreshToken: 'stale-refreshed-refresh', expiresIn: 3600 })
          : apiError(401, { code: 12153, msg: 'refresh token revoked' })
      }
      if (url.includes('/v2/plugin/auth/state')) return apiResponse({ state: 'st-race', authUrl: 'https://copilot.tencent.com/login' })
      if (url.includes('/v2/plugin/auth/token?')) return apiResponse({ accessToken: 'new-login-access', refreshToken: 'new-login-refresh', expiresIn: 3600 })
      if (url.includes('/v2/plugin/login/account')) return apiResponse({ uid: 'u-race', nickname: '重登账号', type: 'personal' })
      if (url.endsWith('/v2/billing/meter/checkin-activity-status')) return apiResponse({ active: false })
      return apiResponse({})
    },
  })
  await p.settle()
  const renewal = p.exports.checkin({})
  await started
  const startedLogin = await p.sendFromPanel({ type: 'login.start', site: 'workbuddy' }, (m) => m.type === 'login.started')
  const done = await p.sendFromPanel({ type: 'login.poll', id: startedLogin.login.id }, (m) => m.type === 'login.done' || m.type === 'login.error')
  assert.equal(done.type, 'login.done')
  assert.equal(p.store.get('account:wb_race').access, 'new-login-access')
  releaseRefresh()
  await renewal
  const stored = p.store.get('account:wb_race')
  assert.equal(stored.access, 'new-login-access', 'the old renewal must not overwrite the new sign-in')
  assert.equal(stored.refresh, 'new-login-refresh')
  assert.equal(stored.expired, false, 'a late revoked reply must not expire the new sign-in')
  assert.equal(stored.authPauseUntil, undefined)
  const opt = p.store.get('prefs').routing?.accounts?.wb_race
  assert.notEqual(opt && opt.autoDisabled, true)
})

test('browser re-login replaces the whole grant and never sends old device material', async () => {
  const a = makeAccount({ deviceToken: 'stale-device', device_token: 'legacy', accessLifeMs: 28 * 86400000 })
  const seen = []
  const p = await boot(a, {
    fetch: async (url, init) => {
      if (url.includes('/v2/plugin/auth/') || url.includes('/v2/plugin/login/account')) seen.push(init.headers)
      if (url.includes('/auth/state')) return apiResponse({ state: 'desktop', authUrl: 'https://copilot.tencent.com/login' })
      if (url.includes('/auth/token?')) return apiResponse({ accessToken: 'new-access', expiresIn: 3600 })
      if (url.includes('/login/account')) return apiResponse({ uid: a.uid, type: 'personal' })
      return apiResponse({})
    },
    open: async (url, init) => { seen.push(init.headers); return { status: 200, handle: 'chat' } },
  })
  const start = await p.sendFromPanel({ type: 'login.start', site: 'workbuddy' }, m => m.type === 'login.started')
  await p.sendFromPanel({ type: 'login.poll', id: start.login.id }, m => m.type === 'login.done')
  const stored = p.store.get('account:' + a.id)
  assert.equal(stored.refresh, '')
  assert.equal(stored.accessLifeMs, 3600000)
  await p.emit('network.request', chatEvent())
  assert.equal(seen.length, 4)
  for (const h of seen) {
    assert.equal(h['X-Client-Product'], undefined)
    assert.equal(h['X-Client-Platform'], undefined)
    assert.equal(h['X-Client-Version'], undefined)
    assert.equal(h['X-Device-Token'], undefined)
  }
})

test('login warm-up is opt-in: default off, never blocks check-in, and clears auth pause', async () => {
  const now = Date.now()
  const a = makeAccount({ id: 'wb_warm', uid: 'u-warm', name: '预热号', expired: true, expiredReason: '401', authPauseUntil: now + 60000, authPauseReason: 'invalid_token', heartbeatStopped: true })
  let statusCalls = 0
  const p = await boot(a, {
    prefs: { registerProviders: false, autoCheckin: false, loginWarmupMinutes: 5 },
    fetch: async (url) => {
      if (url.includes('/v2/plugin/auth/state')) return apiResponse({ state: 'st-warm', authUrl: 'https://copilot.tencent.com/login' })
      if (url.includes('/v2/plugin/auth/token?')) return apiResponse({ accessToken: 'warm-access', refreshToken: 'warm-refresh', expiresIn: 3600, domain: 'copilot.tencent.com' })
      if (url.includes('/v2/plugin/login/account')) return apiResponse({ uid: 'u-warm', nickname: '预热号', type: 'personal' })
      if (url.endsWith('/activity/growth/tasks')) return apiResponse({ tasks: [] })
      if (url.endsWith('/v2/billing/meter/checkin-activity-status')) { statusCalls++; return apiResponse({ active: true, today_checked_in: false }) }
      return apiResponse({})
    },
  })
  const startedLogin = await p.sendFromPanel({ type: 'login.start', site: 'workbuddy' }, (m) => m.type === 'login.started')
  const done = await p.sendFromPanel({ type: 'login.poll', id: startedLogin.login.id }, (m) => m.type === 'login.done' || m.type === 'login.error')
  assert.equal(done.type, 'login.done')
  const stored = p.store.get('account:wb_warm')
  assert.equal(stored.expired, false)
  assert.equal(stored.authPauseUntil, undefined, 're-login clears the old pause')
  assert.equal(stored.heartbeatStopped, undefined)
  assert.ok(stored.loginWarmupUntil > now, 'opt-in warm-up window is set')
  assert.ok(stored.loginStaggerMs >= 150 && stored.loginStaggerMs <= 1000)
  assert.equal(stored.nextHeartbeatAt, undefined)
  await p.waitFor(() => p.store.get('tasks:v2:wb_warm')?.tasks)
  const claimsBefore = p.requests.filter((r) => r.url.endsWith('/daily-checkin')).length
  const text = await p.exports.checkin({})
  assert.ok(!text.includes('预热中'), text)
  assert.ok(p.requests.filter((r) => r.url.endsWith('/daily-checkin')).length > claimsBefore, 'warm-up never blocks check-in')
})

test('retired heartbeat settings never start a desktop session', async () => {
  const a = makeAccount()
  const p = await boot(a, { storage: { ...storageWithAccounts([a]), 'session-heartbeat': { enabled: true } } })
  await p.emit('background.wake')
  assert.equal(p.requests.some(r => r.url.includes('/sessions/')), false)
  assert.deepEqual(p.store.get('session-heartbeat'), { enabled: true })
})
