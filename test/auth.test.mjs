import test from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin, apiResponse, apiError, fakeJwt, makeAccount, storageWithAccounts } from './helpers.mjs'

const json = (status, body, headers = {}) => ({ status, headers: Object.assign({ 'content-type': 'application/json' }, headers), body: JSON.stringify(body) })

test('manifest declares the panel, sidebar entry, pane, tools and background schedule', async () => {
  const { readFileSync, existsSync } = await import('node:fs')
  const manifest = JSON.parse(readFileSync(new URL('../plugin.json', import.meta.url), 'utf8'))
  assert.equal(manifest.name, 'kettu-workbuddy')
  const ext = manifest.extensions['sh.kettu']
  assert.equal(ext.api, 1)
  assert.equal(ext.background.every, '1m')
  // The full panel is the left sidebar page; the session side pane is its own dedicated view.
  const panel = ext.views.find((v) => v.id === 'panel')
  assert.equal(panel.kind, 'custom')
  assert.equal(panel.pane, true, 'open action can target the sidebar panel')
  assert.equal(panel.page, undefined)
  assert.ok(existsSync(new URL('../' + panel.entry.replace('./', ''), import.meta.url)))
  const pane = ext.views.find((v) => v.id === 'live-usage' && v.pane === true)
  assert.ok(pane, 'a pane view exists for the session side panel')
  assert.equal(pane.id, 'live-usage')
  assert.equal(pane.kind, 'custom')
  assert.equal(pane.page, undefined)
  assert.ok(existsSync(new URL('../' + pane.entry.replace('./', ''), import.meta.url)))
  const fallback = ext.views.find((v) => v.id === pane.fallback)
  assert.ok(fallback && fallback.kind !== 'custom')
  const sidebar = ext.slots.find((s) => s.slot === 'sidebar.page')
  assert.equal(sidebar.view, 'panel')
  // Status page is a native Kettu detail view; the custom HTML panel stays in the left sidebar slot.
  assert.ok(ext.views.some((v) => v.page === true && v.kind === 'detail' && v.id === 'status' && v.icon === 'sparkles'))
  assert.ok(!ext.views.some((v) => v.id === 'page' || (v.page === true && v.kind === 'custom')), 'no custom plugin page remains')
  assert.ok(ext.views.some((v) => v.id === 'panel' && v.kind === 'custom' && !v.page), 'panel custom view kept for sidebar/pane')
  assert.ok(ext.views.some((v) => v.id === 'live-usage' && v.kind === 'custom' && v.pane === true))
  assert.ok(ext.views.some((v) => v.id === 'overview' && v.kind === 'list'))
  assert.ok(ext.views.some((v) => v.id === 'live-usage-overview' && v.kind === 'list'))
  assert.equal(sidebar.id, 'workbuddy')
  assert.deepEqual(ext.tools.map((t) => t.name).sort(), ['accounts', 'checkin', 'status'])
  for (const host of ['copilot.tencent.com', 'www.workbuddy.ai', 'www.codebuddy.cn']) {
    assert.ok(ext.permissions.includes('network:' + host), 'missing network permission for ' + host)
  }
  assert.ok(ext.permissions.includes('providers.register'))
  assert.ok(ext.permissions.includes('background'))
  assert.ok(ext.permissions.includes('tools'))
  assert.ok(ext.permissions.includes('network.listen'))
  assert.ok(ext.permissions.includes('network.custom'))
  assert.ok(!ext.permissions.includes('network:*') && !ext.permissions.includes('network:www.workbuddy.cn'))
  assert.equal(ext.background.start, true)
  // The relay origin stays a visible url setting: Kettu allows the loopback provider only
  // after the user saves it once, and a visible pre-filled field makes that a single click.
  assert.deepEqual(ext.settings.map((s) => s.key), ['relay_origin'])
  assert.equal(ext.settings[0].type, 'url')
  assert.equal(ext.settings[0].default, 'http://127.0.0.1:57675')
  assert.equal(ext.settings[0].showWhen, undefined)
})

test('browser sign-in: state, pending poll, token, account and credits', async () => {
  const now = Math.floor(Date.now() / 1000)
  const token = fakeJwt({ iat: now, exp: now + 3600 })
  let tokenPolls = 0
  const fetch = async (url, init) => {
    const path = new URL(url).pathname
    if (path === '/v2/plugin/auth/state') {
      assert.equal(init.method, 'POST')
      assert.equal(new URL(url).searchParams.get('platform'), 'workbuddy')
      return apiResponse({ state: 'st-1', authUrl: 'https://copilot.tencent.com/login?from=test' })
    }
    if (path === '/v2/plugin/auth/token') {
      tokenPolls++
      if (tokenPolls === 1) return apiError(200, { code: 11217, msg: 'not yet' })
      return apiResponse({ accessToken: token, refreshToken: 'refresh-1', expiresIn: 3600, refreshExpiresIn: 2592000, domain: 'copilot.tencent.com', tokenType: 'Bearer' })
    }
    if (path === '/v2/plugin/login/account') {
      assert.equal(init.headers.Authorization, 'Bearer ' + token)
      return apiResponse({ uid: 'u-1', nickname: '小明', type: 'personal' })
    }
    if (path === '/v2/billing/meter/get-user-resource') {
      return apiResponse({ Response: { Data: { Accounts: [{ PackageName: '赠送', CapacityUnit: 'credit', CapacityRemain: 12.5, CycleEndTime: '2099-01-01 00:00:00' }] } } })
    }
    if (path === '/v2/billing/meter/checkin-activity-status') return apiResponse({ active: true, today_checked_in: false })
    if (path === '/activity/growth/streak') return apiResponse({ streak: { days: 3 } })
    if (path === '/activity/growth/heatmap') return apiResponse({ today: { is_active: true } })
    return apiResponse({})
  }
  const plugin = loadPlugin({ fetch })
  await plugin.settle()

  const started = await plugin.sendFromPanel({ type: 'login.start', site: 'workbuddy' }, (m) => m.type === 'login.started')
  assert.equal(started.login.url, 'https://copilot.tencent.com/login?from=test')
  assert.equal(started.copied, true)
  assert.deepEqual(plugin.clipboard, [started.login.url])
  assert.equal(plugin.snapshot().logins[0].url, undefined)
  assert.equal(started.opened, true)
  assert.equal(plugin.opened.length, 1)
  assert.equal(plugin.opened[0], 'https://copilot.tencent.com/login?from=test')

  const pending = await plugin.sendFromPanel({ type: 'login.poll', id: started.login.id }, (m) => m.type === 'login.pending')
  assert.equal(pending.type, 'login.pending')

  const done = await plugin.sendFromPanel({ type: 'login.poll', id: started.login.id }, (m) => m.type === 'login.done')
  assert.equal(done.account.name, '小明')
  assert.equal(done.account.site, 'workbuddy')
  assert.ok(done.refresh.includes('积分 12.5'))

  const snap = plugin.snapshot()
  assert.equal(snap.accounts.length, 1)
  assert.equal(snap.accounts[0].credits.total, 12.5)
  assert.equal(snap.accounts[0].expired, false)
  assert.equal(snap.logins.length, 0)
  assert.equal(plugin.clipboard.length, 1)

  const stored = plugin.store.get('account:' + snap.accounts[0].id)
  assert.equal(stored.access, token)
  assert.equal(stored.refresh, 'refresh-1')
  assert.equal(stored.uid, 'u-1')
  assert.equal(stored.source, 'workbuddy')
  assert.equal(stored.identity, undefined)
  // Nothing shown to the panel contains a token.
  const postedText = JSON.stringify(plugin.posted.map((p) => p.message))
  assert.ok(!postedText.includes(token))
  assert.ok(!postedText.includes('refresh-1'))
})

test('browser sign-in keeps an enterprise account apart from the personal one', async () => {
  let phase = 0
  const fetch = async (url) => {
    const path = new URL(url).pathname
    if (path === '/v2/plugin/auth/state') return apiResponse({ state: 'st-' + ++phase, authUrl: 'https://copilot.tencent.com/login' })
    if (path === '/v2/plugin/auth/token') return apiResponse({ accessToken: 'access-' + phase, refreshToken: 'refresh-' + phase, expiresIn: 3600 })
    if (path === '/v2/plugin/login/account') {
      return apiResponse(phase === 1 ? { uid: 'u-9', nickname: '阿华', type: 'personal' } : { uid: 'u-9', nickname: '阿华', type: 'enterprise', enterpriseId: 'ent-123456' })
    }
    if (path === '/v2/plugin/accounts') return apiResponse({ accounts: [{ uid: 'u-9', enterpriseId: 'ent-123456', type: 'enterprise', enterpriseName: '示例团队', lastLogin: true }] })
    if (path === '/v2/billing/meter/checkin-activity-status') return apiResponse({ active: false })
    return apiResponse({})
  }
  const plugin = loadPlugin({ fetch })
  await plugin.settle()
  const login = async () => {
    const started = await plugin.sendFromPanel({ type: 'login.start', site: 'workbuddy' }, (m) => m.type === 'login.started')
    return await plugin.sendFromPanel({ type: 'login.poll', id: started.login.id }, (m) => m.type === 'login.done' || m.type === 'login.error')
  }
  const personal = await login()
  const team = await login()
  assert.equal(personal.account.name, '阿华')
  assert.equal(team.account.name, '阿华 · 示例团队')
  assert.equal(team.account.enterprise, true)
  assert.notEqual(personal.account.id, team.account.id)
  assert.equal(plugin.snapshot().accounts.length, 2)

  // Signing in again to the personal account replaces it instead of adding a second one.
  phase = 0
  const again = await login()
  assert.equal(again.account.id, personal.account.id)
  assert.equal(plugin.snapshot().accounts.length, 2)
})

test('an access token near its end is renewed and saved before a request', async () => {
  const old = makeAccount({ expires: Date.now() + 10_000 })
  const fetch = async (url, init) => {
    const path = new URL(url).pathname
    if (path === '/v2/plugin/auth/token/refresh') {
      assert.equal(init.headers['X-Refresh-Token'], old.refresh)
      assert.equal(init.headers['X-Auth-Refresh-Source'], 'plugin')
      assert.equal(init.headers['X-Domain'], 'copilot.tencent.com')
      for (const field of ['X-Client-Version', 'X-Client-Platform', 'X-Client-Product']) assert.equal(init.headers[field], undefined)
      assert.match(init.headers['User-Agent'], /^kettu-workbuddy\//)
      assert.match(init.headers['X-Trace-ID'], /^[a-f0-9]{32}$/)
      assert.equal(init.headers['X-B3-TraceId'], init.headers['X-Trace-ID'])
      assert.match(init.headers['X-B3-SpanId'], /^[a-f0-9]{16}$/)
      assert.equal(init.headers.b3, init.headers['X-Trace-ID'] + '-' + init.headers['X-B3-SpanId'] + '-1')
      assert.equal(init.headers.traceparent, '00-' + init.headers['X-Trace-ID'] + '-' + init.headers['X-B3-SpanId'] + '-01')
      assert.equal(init.headers['X-B3-ParentSpanId'], undefined, 'refresh link headers carry no parent span')
      assert.equal(init.headers['X-Device-Token'], undefined, 'no device token is invented when the account has none')
      return apiResponse({ accessToken: 'new-access-bbbb', refreshToken: 'new-refresh-bbbb', expiresIn: 3600, refreshExpiresIn: 2592000 })
    }
    if (path === '/v2/billing/meter/checkin-activity-status') {
      assert.equal(init.headers.Authorization, 'Bearer new-access-bbbb')
      return apiResponse({ active: true, today_checked_in: true, today_credit: 20, streak_days: 4 })
    }
    return apiResponse({})
  }
  const plugin = loadPlugin({ storage: storageWithAccounts([old]), fetch })
  await plugin.settle()
  const text = await plugin.exports.checkin({})
  assert.ok(text.includes('今日已签到，+20 积分'))
  const stored = plugin.store.get('account:' + old.id)
  assert.equal(stored.access, 'new-access-bbbb')
  assert.equal(stored.refresh, 'new-refresh-bbbb')
  const refreshes = plugin.requests.filter((r) => r.url.endsWith('/v2/plugin/auth/token/refresh'))
  assert.equal(refreshes.length, 1)
})

test('two requests with the same stale account copy refresh only once', async () => {
  const old = makeAccount({ expires: Date.now() + 10_000 })
  let refreshes = 0
  let claims = 0
  const fetch = async (url) => {
    const path = new URL(url).pathname
    if (path === '/v2/plugin/auth/token/refresh') {
      refreshes++
      return apiResponse({ accessToken: 'fresh-access-dddd', refreshToken: 'fresh-refresh-dddd', expiresIn: 3600 })
    }
    if (path === '/v2/billing/meter/checkin-activity-status') return apiResponse({ active: true, today_checked_in: false })
    if (path === '/v2/billing/meter/daily-checkin') {
      claims++
      return apiResponse({ credit: 10 })
    }
    return apiResponse({})
  }
  const plugin = loadPlugin({ storage: storageWithAccounts([old]), fetch })
  await plugin.settle()
  const text = await plugin.exports.checkin({})
  assert.ok(text.includes('签到成功，+10 积分'), text)
  assert.equal(refreshes, 1)
  assert.equal(claims, 1)
})

test('a revoked refresh token marks the account expired without retrying again', async () => {
  const old = makeAccount({ expires: Date.now() - 1000 })
  const fetch = async (url) => {
    const path = new URL(url).pathname
    if (path === '/v2/plugin/auth/token/refresh') return json(401, { code: 12153, msg: 'refresh token revoked' })
    return apiResponse({})
  }
  const plugin = loadPlugin({ storage: storageWithAccounts([old]), fetch })
  await plugin.settle()
  const text = await plugin.exports.checkin({})
  assert.ok(text.includes('没有可签到的') || text.includes('签到失败'), text)
  const stored = plugin.store.get('account:' + old.id)
  assert.equal(stored.expired, true)
  assert.ok(String(stored.expiredReason).length > 0)
  const refreshes = plugin.requests.filter((r) => r.url.endsWith('/v2/plugin/auth/token/refresh'))
  assert.equal(refreshes.length, 1)
  // An expired account is skipped from then on, so the dead refresh token is never spent again.
  const again = await plugin.exports.checkin({})
  assert.ok(again.includes('没有可签到的'))
  assert.equal(plugin.requests.filter((r) => r.url.endsWith('/v2/plugin/auth/token/refresh')).length, 1)
})

test('a streak 401 on manual refresh never rotates the chat grant', async () => {
  const account = makeAccount({ expires: Date.now() + 3600 * 1000 })
  let streakCalls = 0
  const fetch = async (url, init) => {
    const path = new URL(url).pathname
    if (path === '/v2/plugin/auth/token/refresh') {
      return apiResponse({ accessToken: 'renewed-access-cccc', refreshToken: 'renewed-refresh-cccc', expiresIn: 3600 })
    }
    if (path === '/activity/growth/streak') {
      streakCalls++
      if (streakCalls === 1) return json(401, { msg: 'invalid token' }, { 'www-authenticate': 'Bearer realm="copilot", error="invalid_token"' })
      assert.equal(init.headers.Authorization, 'Bearer renewed-access-cccc')
      return apiResponse({ streak: { days: 5 } })
    }
    return apiResponse({})
  }
  const plugin = loadPlugin({ storage: storageWithAccounts([account]), fetch })
  await plugin.settle()
  const snap = await plugin.sendFromPanel({ type: 'account.refresh', id: account.id }, (m) => m.type === 'snapshot')
  assert.equal(snap.data.accounts[0].streak, null)
  assert.equal(streakCalls, 1)
  assert.equal(plugin.requests.filter((r) => r.url.endsWith('/v2/plugin/auth/token/refresh')).length, 0)
  assert.equal(plugin.store.get('account:' + account.id).authPauseUntil, undefined)
})

test('accounts tool lists accounts without tokens', async () => {
  const account = makeAccount({ credits: { total: 42, at: Date.now() }, streak: { days: 6, at: Date.now() }, checkin: { day: new Date().toISOString().slice(0, 10), outcome: 'claimed', credit: 10 } })
  const plugin = loadPlugin({ storage: storageWithAccounts([account]) })
  await plugin.settle()
  const text = await plugin.exports.accounts({})
  assert.ok(text.includes('测试账号'))
  assert.ok(text.includes('积分 42'))
  assert.ok(text.includes('连登 6 天'))
  assert.ok(!text.includes(account.access))
  assert.ok(!text.includes(account.refresh))
})

test('accounts only labels a check-in as today until Beijing midnight', async () => {
  const now = Date.parse('2026-12-31T23:59:59+08:00')
  const account = makeAccount({ expires: now + 3600000, checkin: { day: '2026-12-31', outcome: 'claimed', credit: 10 } })
  const plugin = loadPlugin({ now, storage: storageWithAccounts([account]), prefs: { registerProviders: false } })
  await plugin.settle()
  assert.match(await plugin.exports.accounts(), /今日：签到成功，\+10 积分/)
  plugin.clock.now += 1000
  assert.doesNotMatch(await plugin.exports.accounts(), /签到成功/)
  assert.deepEqual(plugin.store.get('account:' + account.id).checkin, account.checkin)
})

test('long-lived sign-ins renew after a day, backing off on a confirmed pre-send failure', async () => {
  const now = Math.floor(Date.now() / 1000) * 1000
  const day = 86400000
  const account = makeAccount({ accessIssuedAt: now - day, accessLifeMs: 28 * day, expires: now + 27 * day })
  let calls = 0
  const p = loadPlugin({ now, storage: storageWithAccounts([account]), prefs: { registerProviders: false, autoCheckin: false },
    fetch: async url => {
      if (!url.endsWith('/auth/token/refresh')) return apiResponse({})
      if (++calls === 1) throw Object.assign(new Error('connection refused'), { code: 'ECONNREFUSED' })
      return apiResponse({ accessToken: 'new-access', refreshToken: 'rotated',
        expiresAt: (now + 28 * day) / 1000, refreshExpiresAt: (now + 30 * day) / 1000 })
    } })
  await p.settle()
  const stored = () => p.store.get('account:' + account.id)
  await p.emit('background.wake')
  assert.equal(calls, 1)
  assert.equal(stored().aheadRetryAt, now + 60000)
  assert.equal(stored().expired, false)
  assert.equal(stored().refresh, account.refresh)
  await p.emit('background.wake')
  assert.equal(calls, 1)
  p.clock.now += 60000
  await p.emit('background.wake')
  assert.equal(stored().refresh, 'rotated')
  assert.equal(stored().expires, now + 28 * day)
  assert.equal(stored().refreshExpiresAt, now + 30 * day)
  assert.equal(stored().aheadRetryAt, undefined)
  await p.emit('background.wake')
  assert.equal(calls, 2)
})

test('access-only accounts remain usable until actual expiry', async () => {
  const now = Date.now()
  const a = makeAccount({ expires: now + 30000, refresh: '' })
  const p = loadPlugin({ now, storage: storageWithAccounts([a]), prefs: { registerProviders: false }, fetch: async () => apiResponse({}) })
  await p.settle()
  await p.sendFromPanel({ type: 'account.refresh', id: a.id })
  assert.equal(p.store.get('account:' + a.id).expired, false)
  p.clock.now += 31000
  await p.sendFromPanel({ type: 'account.refresh', id: a.id })
  assert.equal(p.store.get('account:' + a.id).expired, true)
})

test('wbTick silently renews near-expiry tokens even for routing-disabled accounts with autoCheckin off', async () => {
  const now = Date.now()
  const nearDisabled = makeAccount({
    id: 'wb_disabled_near',
    name: '停用待续签',
    access: 'old-access-disabled',
    refresh: 'old-refresh-disabled',
    expires: now + 15 * 60 * 1000, // 15 min left (< 30 min window, > 60s WB_EARLY_MS)
  })
  const farAccount = makeAccount({
    id: 'wb_far',
    name: '远期账号',
    access: 'far-access',
    refresh: 'far-refresh',
    expires: now + 4 * 3600 * 1000, // 4 hours left -> should not refresh
  })
  const expiredAccount = makeAccount({
    id: 'wb_expired',
    name: '已过期账号',
    expired: true,
    expires: now - 1000,
  })
  let refreshes = []
  const fetch = async (url, init) => {
    const path = new URL(url).pathname
    if (path === '/v2/plugin/auth/token/refresh') {
      refreshes.push(init.headers['X-Refresh-Token'])
      return apiResponse({ accessToken: 'fresh-access-disabled', refreshToken: 'fresh-refresh-disabled', expiresIn: 7200 })
    }
    return apiResponse({})
  }
  const plugin = loadPlugin({
    now,
    storage: storageWithAccounts([nearDisabled, farAccount, expiredAccount, makeAccount({ id: 'just-issued', accessIssuedAt: now, accessLifeMs: 1800000, expires: now + 1800000, refresh: 'short-lived' })]),
    prefs: {
      registerProviders: false,
      autoCheckin: false,
      routing: { mode: 'smart', accounts: { wb_disabled_near: { enabled: false } }, manual: {} },
    },
    fetch,
  })
  await plugin.settle()
  // Trigger background wake (wbTick)
  await plugin.emit('background.wake')
  assert.deepEqual(refreshes, ['old-refresh-disabled'])
  const renewed = plugin.store.get('account:wb_disabled_near')
  assert.equal(renewed.access, 'fresh-access-disabled')
  assert.equal(renewed.refresh, 'fresh-refresh-disabled')
  assert.ok(renewed.expires >= now + 7000 * 1000)
  // A second tick immediately after does not re-refresh because expires is now far out.
  await plugin.emit('background.wake')
  assert.equal(refreshes.length, 1)
  // Far account and expired account were untouched.
  assert.equal(plugin.store.get('account:wb_far').access, 'far-access')
  assert.equal(plugin.store.get('account:wb_expired').expired, true)
})
