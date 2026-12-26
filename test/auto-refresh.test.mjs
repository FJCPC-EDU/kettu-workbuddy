import test from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin, apiResponse, apiError, makeAccount, storageWithAccounts } from './helpers.mjs'

const pathOf = (url) => new URL(url).pathname
const FAR = { expires: Date.parse('2027-06-01T00:00:00Z'), refreshExpiresAt: Date.parse('2027-07-01T00:00:00Z') }
const CDN = (total) => ({
  Response: {
    Data: {
      Accounts: [{ PackageName: '赠送', CapacityUnit: 'credit', CapacityRemainPrecise: total, CycleEndTime: '2099-01-01 00:00:00' }],
    },
  },
})
const isCredits = (path) => path === '/billing/meter/get-user-resource' || path === '/v2/billing/meter/get-user-resource'
const sse = 'data: ' + JSON.stringify({ choices: [{ delta: { content: 'OK' }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n'

/** Standard status endpoints; `credits` picks the package payload for credit reads. */
function statusFetch(options = {}) {
  const state = { creditCalls: [], creditError: null, total: 100, checkin: null, streak: 5, onCredits: null, openCalls: [] }
  const fetch = async (url, init) => {
    const path = pathOf(url)
    if (isCredits(path)) {
      state.creditCalls.push({ url, headers: (init && init.headers) || {} })
      if (state.onCredits) await state.onCredits()
      if (state.creditError) return state.creditError
      return apiResponse(CDN(state.total))
    }
    if (path === '/v2/billing/meter/checkin-activity-status') {
      if (options.checkin) return options.checkin(url, init)
      return apiResponse({ active: true, today_checked_in: false })
    }
    if (path === '/v2/billing/meter/daily-checkin') return apiResponse({ credit: 30, streak_days: 2 })
    if (path === '/activity/growth/streak') return apiResponse({ streak: { days: state.streak } })
    if (path === '/activity/growth/heatmap') return apiResponse({ today: { is_active: true } })
    if (path === '/v2/report') return apiResponse({})
    return apiResponse({})
  }
  fetch.state = state
  return fetch
}

test('hourly refresh runs once per account per hour, persists lastRefreshAt across restarts, and is silent', async () => {
  const start = Date.parse('2026-12-24T10:00:00+08:00')
  const fetch = statusFetch()
  fetch.state.total = 120
  const expired = makeAccount({ ...FAR, id: 'wb_expired', uid: 'u-exp', expired: true, expires: start - 1000 })
  const key = makeAccount({ ...FAR, id: 'wb_key', uid: 'u-key', source: 'key', kind: 'key', key: 'ck_secret_key_12345678', access: 'ck_secret_key_12345678', refresh: '' })
  const cn = makeAccount({ ...FAR, id: 'wb_cn', uid: 'u-cn', name: '国内号' })
  const plugin = loadPlugin({
    now: start,
    storage: storageWithAccounts([cn, expired, key]),
    prefs: { autoCheckin: false, autoTasks: false, registerProviders: false },
    fetch,
  })
  await plugin.settle()
  await plugin.emit('background.wake', { name: 'default' })
  assert.equal(fetch.state.creditCalls.length, 1, 'only the usable sign-in account is refreshed')
  assert.ok(!JSON.stringify(fetch.state.creditCalls).includes('expired-token'))
  assert.ok(!JSON.stringify(fetch.state.creditCalls).includes('ck_secret_key_12345678'))
  let stored = plugin.store.get('account:wb_cn')
  assert.equal(stored.credits.total, 120)
  assert.equal(stored.lastRefreshAt, start)
  assert.equal(plugin.store.get('account:wb_expired').credits, undefined)
  assert.equal(plugin.store.get('account:wb_key').credits, undefined)
  assert.equal(plugin.notifications.length, 0, 'hourly refresh is silent')
  const pushed = [...plugin.posted].reverse().map((p) => p.message).find((m) => m.type === 'snapshot' && m.data.accounts.find((a) => a.id === 'wb_cn').credits.total === 120)
  assert.ok(pushed, 'the refreshed balance is pushed to open panels')

  // Every minute inside the hour: no extra request.
  plugin.clock.now = start + 59 * 60000
  await plugin.emit('background.wake', { name: 'default' })
  assert.equal(fetch.state.creditCalls.length, 1)
  // At 60 minutes the next refresh runs once.
  fetch.state.total = 200
  plugin.clock.now = start + 60 * 60000
  await plugin.emit('background.wake', { name: 'default' })
  assert.equal(fetch.state.creditCalls.length, 2)
  stored = plugin.store.get('account:wb_cn')
  assert.equal(stored.credits.total, 200)
  assert.equal(stored.lastRefreshAt, start + 60 * 60000)
  assert.equal(plugin.notifications.length, 0)

  // Restart: lastRefreshAt persisted, so the new instance neither repeats nor drifts.
  const fetch2 = statusFetch()
  fetch2.state.total = 333
  const restarted = loadPlugin({
    now: start + 119 * 60000,
    storage: Object.fromEntries(plugin.store),
    prefs: plugin.store.get('prefs'),
    fetch: fetch2,
  })
  await restarted.settle()
  await restarted.emit('background.wake', { name: 'default' })
  assert.equal(fetch2.state.creditCalls.length, 0, 'restart inside the hour does not refresh again')
  restarted.clock.now = start + 120 * 60000
  await restarted.emit('background.wake', { name: 'default' })
  assert.equal(fetch2.state.creditCalls.length, 1, 'the hour after the persisted attempt refreshes once')
  assert.equal(restarted.store.get('account:wb_cn').credits.total, 333)
  assert.equal(restarted.store.get('account:wb_cn').lastRefreshAt, start + 120 * 60000)
})

test('hourly refresh handles several accounts sequentially and one failure never stops the rest', async () => {
  const start = Date.parse('2026-12-24T10:00:00+08:00')
  const a = makeAccount({ ...FAR, id: 'wb_a', uid: 'u-a', name: 'A', access: 'access-a-token', refresh: 'refresh-a-token' })
  const b = makeAccount({ ...FAR, id: 'wb_b', uid: 'u-b', name: 'B', access: 'access-b-token', refresh: 'refresh-b-token' })
  let inFlight = 0
  let maxInFlight = 0
  let calls = 0
  const fetch = async (url, init) => {
    const path = pathOf(url)
    if (isCredits(path)) {
      calls++
      const isA = String(init.headers.Authorization).endsWith('access-a-token')
      if (isA) return apiError(500, { code: 5000, msg: 'upstream error' })
      inFlight++
      maxInFlight = Math.max(maxInFlight, inFlight)
      await new Promise((resolve) => setTimeout(resolve, 5))
      inFlight--
      return apiResponse(CDN(56))
    }
    if (path === '/v2/billing/meter/checkin-activity-status') return apiResponse({ active: false })
    if (path === '/activity/growth/streak') return apiResponse({ streak: { days: 4 } })
    if (path === '/activity/growth/heatmap') return apiResponse({ today: { is_active: true } })
    return apiResponse({})
  }
  const plugin = loadPlugin({
    now: start,
    storage: storageWithAccounts([a, b]),
    prefs: { autoCheckin: false, autoTasks: false, registerProviders: false },
    fetch,
  })
  await plugin.settle()
  await plugin.emit('background.wake', { name: 'default' })
  // The failed account tries both resource hosts; the healthy account is still refreshed once.
  assert.equal(calls, 3, 'both accounts were attempted')
  assert.equal(maxInFlight, 1, 'refreshes are sequential, not a burst')
  assert.equal(plugin.store.get('account:wb_b').credits.total, 56, 'the other account still refreshed')
  assert.equal(plugin.store.get('account:wb_a').credits, undefined, 'the failed account has no fake zero balance')
  assert.ok(plugin.store.get('account:wb_a').lastError, 'the failure is recorded')
  assert.equal(plugin.store.get('account:wb_a').lastRefreshAt, start, 'the failed attempt is still throttled')
})

test('opening the accounts page returns the cached snapshot at once and refreshes in the background, throttled to a minute', async () => {
  const start = Date.parse('2026-12-24T10:00:00+08:00')
  const account = makeAccount({ ...FAR, id: 'wb_cn', uid: 'u-cn', credits: { total: 10, at: start - 3600000 }, lastRefreshAt: start - 3600000 })
  let release = null
  let total = 99
  let creditCalls = 0
  const fetch = async (url) => {
    const path = pathOf(url)
    if (isCredits(path)) {
      creditCalls++
      if (release === null) await new Promise((resolve) => { release = resolve })
      return apiResponse(CDN(total))
    }
    if (path === '/v2/billing/meter/checkin-activity-status') return apiResponse({ active: false })
    if (path === '/activity/growth/streak') return apiResponse({ streak: { days: 3 } })
    if (path === '/activity/growth/heatmap') return apiResponse({ today: { is_active: true } })
    return apiResponse({})
  }
  const plugin = loadPlugin({
    now: start,
    storage: storageWithAccounts([account]),
    prefs: { autoCheckin: false, autoTasks: false, registerProviders: false },
    fetch,
  })
  await plugin.settle()
  const before = plugin.posted.length
  await plugin.emit('ui.message', { view: 'panel', message: { type: 'accounts.autoRefresh' }, frame: 'frame-1' })
  const replies = plugin.posted.slice(before).map((p) => p)
  const first = replies.find((p) => p.message.type === 'snapshot')
  assert.ok(first, 'cached snapshot replied immediately')
  assert.deepEqual(first.to, { frame: 'frame-1' })
  assert.equal(first.message.data.accounts[0].credits.total, 10, 'reply uses cached data without waiting for the network')
  await plugin.waitFor(() => creditCalls === 1)
  assert.equal(replies.filter((p) => p.message.type === 'snapshot').length, 1, 'no second snapshot before the refresh completes')
  release()
  const pushed = await plugin.waitFor(() => plugin.posted.slice(before).map((p) => p.message).find((m) => m.type === 'snapshot' && m.data.accounts[0].credits.total === 99))
  assert.ok(pushed, 'the refreshed snapshot is pushed')
  const broadcast = plugin.posted.slice(before).filter((p) => p.message === pushed)[0]
  assert.equal(broadcast.to, undefined, 'background push is broadcast to open panels')
  assert.equal(plugin.store.get('account:wb_cn').lastRefreshAt, start)

  // A second page open inside 60 s answers from cache and does not start another refresh.
  await plugin.emit('ui.message', { view: 'panel', message: { type: 'accounts.autoRefresh' }, frame: 'frame-1' })
  assert.equal(creditCalls, 1)
  // After 60 s it refreshes again.
  plugin.clock.now = start + 61000
  total = 150
  await plugin.emit('ui.message', { view: 'panel', message: { type: 'accounts.autoRefresh' }, frame: 'frame-1' })
  await plugin.waitFor(() => plugin.posted.some((p) => p.message.type === 'snapshot' && p.message.data.accounts[0].credits.total === 150))
  assert.equal(plugin.store.get('account:wb_cn').credits.total, 150)
})

test('check-in job refreshes the account balance and streak and persists them', async () => {
  const start = Date.parse('2026-12-24T09:10:00+08:00')
  let checked = false
  const fetch = async (url) => {
    const path = pathOf(url)
    if (path === '/v2/billing/meter/checkin-activity-status') return apiResponse({ active: true, today_checked_in: checked })
    if (path === '/v2/billing/meter/daily-checkin') {
      checked = true
      return apiResponse({ credit: 30, streak_days: 2 })
    }
    if (path === '/billing/meter/get-user-resource' || path === '/v2/billing/meter/get-user-resource') return apiResponse(CDN(130))
    if (path === '/activity/growth/streak') return apiResponse({ streak: { days: 3 } })
    if (path === '/activity/growth/heatmap') return apiResponse({ today: { is_active: true } })
    return apiResponse({})
  }
  const account = makeAccount({ ...FAR, id: 'wb_cn', uid: 'u-cn', name: '签到号' })
  const plugin = loadPlugin({
    now: start,
    storage: storageWithAccounts([account]),
    prefs: { autoCheckin: false, autoTasks: false, registerProviders: false },
    fetch,
  })
  await plugin.settle()
  await plugin.sendFromPanel({ type: 'checkin.run' }, (m) => m.type === 'job.started')
  await plugin.waitFor(() => {
    const job = plugin.store.get('job')
    return job && job.state === 'done' && job.finishedAt ? job : null
  })
  const stored = plugin.store.get('account:wb_cn')
  assert.equal(stored.checkin.outcome, 'claimed')
  assert.equal(stored.credits.total, 130, 'the check-in credential increase is reflected in the balance')
  assert.equal(stored.credits.at, start)
  assert.equal(stored.streak.days, 3, 'streak is refreshed too')
  assert.equal(stored.lastRefreshAt, start)
  assert.equal(plugin.notifications.length, 1, 'only the existing check-in notification is sent')
  const snap = [...plugin.posted].reverse().map((p) => p.message).find((m) => m.type === 'snapshot' && m.data.job && m.data.job.state === 'done')
  assert.equal(snap.data.accounts[0].credits.total, 130)

  // The agent tool check-in path refreshes and persists the same way.
  let checked2 = false
  const fetch2 = async (url) => {
    const path = pathOf(url)
    if (path === '/v2/billing/meter/checkin-activity-status') return apiResponse({ active: true, today_checked_in: checked2 })
    if (path === '/v2/billing/meter/daily-checkin') { checked2 = true; return apiResponse({ credit: 10, streak_days: 1 }) }
    if (isCredits(path)) return apiResponse(CDN(88))
    if (path === '/activity/growth/streak') return apiResponse({ streak: { days: 1 } })
    return apiResponse({})
  }
  const p2 = loadPlugin({ now: start, storage: storageWithAccounts([makeAccount({ ...FAR, id: 'wb_tool', uid: 'u-tool' })]), prefs: { autoCheckin: false, registerProviders: false }, fetch: fetch2 })
  await p2.settle()
  const text = await p2.exports.checkin({})
  assert.ok(text.includes('签到成功，+10 积分'), text)
  assert.equal(p2.store.get('account:wb_tool').credits.total, 88)
})

test('task jobs refresh the affected account balance after the action', async () => {
  const start = Date.parse('2026-12-24T10:00:00+08:00')
  const fetch = statusFetch()
  fetch.state.total = 77
  const account = makeAccount({ ...FAR, id: 'wb_cn', uid: 'u-cn' })
  const plugin = loadPlugin({
    now: start,
    storage: storageWithAccounts([account]),
    prefs: { autoCheckin: false, autoTasks: false, registerProviders: false },
    fetch,
  })
  await plugin.settle()
  await plugin.exports.run_tasks({ action: 'activity' })
  await plugin.waitFor(() => {
    const job = plugin.store.get('job')
    return job && job.state === 'done' && job.finishedAt ? job : null
  })
  const stored = plugin.store.get('account:wb_cn')
  assert.equal(stored.credits.total, 77)
  assert.equal(stored.lastRefreshAt, start)
  assert.equal(fetch.state.creditCalls.length, 1)
})

test('a failed or unparseable balance read never overwrites a valid balance or shows a fake zero', async () => {
  const start = Date.parse('2026-12-24T10:00:00+08:00')
  const oldAt = start - 3600000
  const keep = makeAccount({ ...FAR, id: 'wb_keep', uid: 'u-keep', name: '旧余额', credits: { total: 88, at: oldAt } })
  const fresh = makeAccount({ ...FAR, id: 'wb_fresh', uid: 'u-fresh', name: '未读', lastRefreshAt: start - 30000 })
  const malformed = async (url) => {
    const path = pathOf(url)
    if (isCredits(path)) return apiResponse({ Response: { Data: { Accounts: [{ PackageName: '赠送', CapacityUnit: 'credit' }] } } })
    if (path === '/v2/billing/meter/checkin-activity-status') return apiResponse({ active: false })
    if (path === '/activity/growth/streak') return apiResponse({ streak: { days: 0 } })
    return apiResponse({})
  }
  const plugin = loadPlugin({ now: start, storage: storageWithAccounts([keep, fresh]), prefs: { autoCheckin: false, registerProviders: false }, fetch: malformed })
  await plugin.settle()
  const toast = await plugin.sendFromPanel({ type: 'account.refresh', id: keep.id }, (m) => m.type === 'toast')
  assert.equal(toast.tone, 'error')
  assert.ok(toast.message.includes('积分读取失败'), toast.message)
  const stored = plugin.store.get('account:wb_keep')
  assert.equal(stored.credits.total, 88, 'the previous valid balance stays')
  assert.equal(stored.credits.at, oldAt, 'the previous success time stays')
  assert.ok(stored.lastError, 'the failure is shown as an error')
  const snap = await plugin.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(snap.data.accounts.find((a) => a.id === keep.id).credits.total, 88)
  assert.equal(snap.data.accounts.find((a) => a.id === fresh.id).credits, null, 'never read is null, not a real zero')

  const [slot] = await plugin.emit('slot.item', { slot: 'statusbar.item', id: 'credits-summary', locale: 'zh-CN' })
  assert.equal(slot.text, '剩余 88', 'unknown account does not turn the total into a fake zero')
  assert.equal(slot.value, '今日已用 0')
  assert.equal(slot.tone, 'success')
  assert.ok(!('detail' in slot), 'no hover detail for the credits row')

  // HTTP 429 (limited) is a failed read too and leaves the old value untouched.
  const limited = async (url) => (isCredits(pathOf(url)) ? apiError(429, { code: 429, msg: 'too many requests' }) : apiResponse({}))
  const p2 = loadPlugin({ now: start, storage: storageWithAccounts([{ ...keep, lastRefreshAt: start - 70000 }]), prefs: { autoCheckin: false, registerProviders: false }, fetch: limited })
  await p2.settle()
  await p2.sendFromPanel({ type: 'account.refresh', id: keep.id }, (m) => m.type === 'toast')
  assert.equal(p2.store.get('account:wb_keep').credits.total, 88)
  assert.equal(p2.store.get('account:wb_keep').credits.at, oldAt)

  // An explicit empty package list is a real zero balance and is stored as such.
  const zero = async (url) => {
    const path = pathOf(url)
    if (isCredits(path)) return apiResponse({ Response: { Data: { Accounts: [] } } })
    if (path === '/v2/billing/meter/checkin-activity-status') return apiResponse({ active: false })
    return apiResponse({})
  }
  const p3 = loadPlugin({ now: start, storage: storageWithAccounts([keep]), prefs: { autoCheckin: false, registerProviders: false }, fetch: zero })
  await p3.settle()
  const okToast = await p3.sendFromPanel({ type: 'account.refresh', id: keep.id }, (m) => m.type === 'toast')
  assert.equal(okToast.tone, 'ok')
  assert.equal(p3.store.get('account:wb_keep').credits.total, 0)
  assert.equal(p3.store.get('account:wb_keep').credits.at, start)
  assert.equal(p3.store.get('account:wb_keep').lastError, '')
})

test('a successful refresh recovers balance-exhausted and unknown quota blocks but keeps active cooldowns', async () => {
  const start = Date.parse('2026-12-24T10:00:00+08:00')
  const a = makeAccount({ ...FAR, id: 'wb_a', uid: 'u-a', name: 'A号', credits: { total: 0, at: start - 10000 } })
  const b = makeAccount({ ...FAR, id: 'wb_b', uid: 'u-b', name: 'B号', credits: { total: 50, at: start } })
  const routingState = {
    blocks: {
      'wb_a|*': { reason: 'balance-exhausted', until: 0, at: start - 5000, balanceAt: start - 10000, loginAt: 0 },
      'wb_a|glm-5.3': { reason: 'model-quota', until: 0, at: start - 5000, balanceAt: 0, loginAt: 0 },
      'wb_a|model-offline': { reason: 'model-offline', until: start + 7 * 86400000, at: start - 5000, balanceAt: 0, loginAt: 0 },
      'wb_b|*': { reason: 'rate-limit', until: start + 90000, at: start - 1000, balanceAt: 0, loginAt: 0 },
    },
  }
  const fetch = statusFetch()
  fetch.state.total = 66
  const plugin = loadPlugin({
    now: start,
    storage: { ...storageWithAccounts([a, b]), 'routing-state': routingState },
    prefs: { autoCheckin: false, autoTasks: false, registerProviders: false, routing: { mode: 'order' } },
    fetch,
    open: async () => ({ status: 200, headers: { 'content-type': 'text/event-stream' }, handle: 'up' }),
    read: async () => ({ data: sse, done: true }),
  })
  await plugin.settle()
  await plugin.emit('ui.message', { view: 'panel', message: { type: 'accounts.autoRefresh' }, frame: 'frame-1' })
  await plugin.waitFor(() => plugin.store.get('account:wb_a').credits.total === 66)
  const blocks = plugin.store.get('routing-state').blocks
  assert.equal(blocks['wb_a|*'], undefined, 'the positive fresh balance lifts the balance-exhausted block')
  assert.equal(blocks['wb_a|glm-5.3'], undefined, 'unknown model quota block is cleared by a successful refresh')
  assert.ok(blocks['wb_a|model-offline'], 'a known future cooldown is not cleared early')
  assert.ok(blocks['wb_b|*'], 'other accounts keep their blocks')
  // The recovered account is routable again for the previously blocked model.
  const [answer] = await plugin.emit('network.request', { id: 'after-recover', method: 'POST', path: '/v1/cn/chat/completions', body: JSON.stringify({ model: 'glm-5.3', messages: [{ role: 'user', content: 'hi' }] }) })
  assert.equal(answer.status, 200)
  const opened = plugin.requests.filter((r) => r.open)
  assert.equal(opened.at(-1).init.headers['X-User-Id'], 'u-a')
})

test('account.toggle switch-on attempts route recovery and refreshes the account; identity switch also refreshes', async () => {
  const start = Date.parse('2026-12-24T10:00:00+08:00')
  const account = makeAccount({ ...FAR, id: 'wb_a', uid: 'u-a', name: 'A号', credits: { total: 0, at: start - 9000 } })
  const routingState = { blocks: { 'wb_a|glm-5.3': { reason: 'model-quota', until: 0, at: start - 8000, balanceAt: 0, loginAt: 0 } } }
  const fetch = statusFetch()
  fetch.state.total = 55
  const plugin = loadPlugin({
    now: start,
    storage: { ...storageWithAccounts([account]), 'routing-state': routingState },
    prefs: { autoCheckin: false, autoTasks: false, registerProviders: false, routing: { mode: 'smart', accounts: { wb_a: { enabled: false } } } },
    fetch,
  })
  await plugin.settle()
  const onSnap = await plugin.sendFromPanel({ type: 'account.toggle', id: 'wb_a', enabled: true }, (m) => m.type === 'snapshot')
  assert.equal(onSnap.data.accounts[0].routingEnabled, true)
  assert.equal(plugin.store.get('routing-state').blocks['wb_a|glm-5.3'], undefined, 'switch-on recovers the unknown block')
  assert.equal(plugin.store.get('account:wb_a').credits.total, 55)
  assert.equal(plugin.store.get('account:wb_a').lastRefreshAt, start)

  // Identity switch refreshes the account state as well (here fetching a newer balance).
  fetch.state.total = 77
  plugin.clock.now = start + 61000
  const switchSnap = await plugin.sendFromPanel({ type: 'account.identity', id: 'wb_a', identity: 'vscode' }, (m) => m.type === 'snapshot')
  assert.equal(switchSnap.data.accounts[0].identity, 'vscode')
  assert.equal(plugin.store.get('account:wb_a').credits.total, 77)
  assert.equal(plugin.store.get('account:wb_a').lastRefreshAt, start + 61000)
})

test('auto refresh requested while a job is running does not error and runs after the job', async () => {
  const start = Date.parse('2026-12-24T09:10:00+08:00')
  let releaseCheckin = null
  let checked = false
  let creditCalls = 0
  const fetch = async (url) => {
    const path = pathOf(url)
    if (path === '/v2/billing/meter/checkin-activity-status') {
      if (!checked && releaseCheckin === null) await new Promise((resolve) => { releaseCheckin = resolve })
      return apiResponse({ active: true, today_checked_in: checked })
    }
    if (path === '/v2/billing/meter/daily-checkin') {
      checked = true
      return apiResponse({ credit: 30, streak_days: 2 })
    }
    if (isCredits(path)) {
      creditCalls++
      return apiResponse(CDN(45))
    }
    if (path === '/activity/growth/streak') return apiResponse({ streak: { days: 2 } })
    return apiResponse({})
  }
  const plugin = loadPlugin({
    now: start,
    storage: storageWithAccounts([makeAccount({ ...FAR, id: 'wb_cn', uid: 'u-cn' })]),
    prefs: { autoCheckin: false, autoTasks: false, registerProviders: false },
    fetch,
  })
  await plugin.settle()
  await plugin.sendFromPanel({ type: 'checkin.run' }, (m) => m.type === 'job.started')
  await plugin.waitFor(() => plugin.store.get('job') && plugin.store.get('job').state === 'running')
  while (!releaseCheckin) await new Promise((resolve) => setTimeout(resolve, 2))
  const before = plugin.posted.length
  await plugin.emit('ui.message', { view: 'panel', message: { type: 'accounts.autoRefresh' }, frame: 'frame-1' })
  const reply = plugin.posted.slice(before).map((p) => p.message).find((m) => m.type === 'snapshot')
  assert.ok(reply, 'cached snapshot still replies while the job runs')
  assert.equal(plugin.posted.slice(before).filter((p) => p.message.type === 'error').length, 0, 'no error is reported')
  assert.equal(creditCalls, 0, 'auto refresh does not run concurrently with the job')
  releaseCheckin()
  await plugin.waitFor(() => {
    const job = plugin.store.get('job')
    return job && job.state === 'done' && job.finishedAt ? job : null
  })
  await plugin.waitFor(() => plugin.store.get('account:wb_cn').credits && plugin.store.get('account:wb_cn').credits.total === 45)
  assert.equal(plugin.posted.some((p) => p.message.type === 'error'), false)
  assert.equal(plugin.store.get('account:wb_cn').checkin.outcome, 'claimed')
})
