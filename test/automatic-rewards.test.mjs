import assert from 'node:assert/strict'
import test from 'node:test'
import { loadPlugin, apiResponse, apiError, makeAccount, storageWithAccounts } from './helpers.mjs'

const now = Date.parse('2026-12-24T07:00:00+08:00')
const account = makeAccount({ expires: now + 7 * 86400000, lastRefreshAt: now })
const prefs = { autoCheckin: false, autoTravel: false, registerProviders: false, checkinTime: '09:05' }
const wake = p => p.emit('background.wake', {})

test('a paused account catches up after restart without replaying the settled account', async () => {
  const at = now + 3 * 3600000
  const storage = storageWithAccounts([{ ...account, lastRefreshAt: at },
    { ...account, id: 'paused', uid: 'paused', lastRefreshAt: at, authPauseUntil: at + 120000 }])
  let claims = 0
  const fetch = async url => {
    if (url.endsWith('/checkin-activity-status')) return apiResponse({ active: true, today_checked_in: false })
    if (url.endsWith('/daily-checkin')) { claims++; return apiResponse({ credit: 1 }) }
    return apiResponse({})
  }
  const p = loadPlugin({ storage, prefs: { ...prefs, checkinTime: '' }, now: at, fetch })
  await p.settle()
  await wake(p)
  await p.waitFor(() => p.store.get('job')?.state === 'done')
  assert.equal(claims, 1)
  const resumed = await boot(fetch, at + 180000, p)
  await wake(resumed)
  await resumed.waitFor(() => resumed.store.get('runstate')?.slots.checkin.slots['09:05'])
  assert.equal(claims, 2)
  assert.deepEqual(resumed.store.get('job').results.map(r => r.accountId), ['paused'])
})

test('campaign vouchers are GET only and paid overrides never authorize writes', async () => {
  const p = await boot(async url => {
    const op = new URL(url).pathname.split('/').pop()
    return apiResponse({
      config: { in_period: true }, vouchers: { items: [{ prize_code: 'coupon', claimable: true, unused: 1 }] },
      streak: { redemption_status: { tiers: [
        { days: 7, status: 'available', currencyType: 'credits' },
        { days: 14, status: 'available', voucher_cost: 2, voucher_balance: 1 },
        { days: 28, status: 'available', requiresPurchase: true },
      ] } },
      tasks: { tasks: [] }, 'compensation-status': { active: true, claimed: false, deductCredits: 1 },
    }[op] || {})
  })
  await wake(p)
  const vouchers = p.requests.filter(r => r.url.includes('/vouchers'))
  assert.equal(vouchers.length, 2)
  assert.ok(vouchers.every(r => r.init.method === 'GET'))
  assert.ok(!p.requests.some(r => /redeem|claim-compensation|vouchers\//.test(r.url)))
  const items = p.store.get('tasks:v2:' + account.id).sections.benefits.items
  assert.equal(items.filter(i => i.type === 'voucher' && !i.action).length, 2)
})
async function boot(fetch, at = now, previous) {
  const storage = previous ? Object.fromEntries(previous.store) : storageWithAccounts([account])
  const p = loadPlugin({ storage, prefs, now: at, fetch })
  await p.settle()
  return p
}

test('legacy false: arrival wakes early after restart, opens within quota then departs once', async () => {
  let state = 'traveling', balance = 24
  const writes = []
  const fetch = async url => {
    const op = new URL(url).pathname.split('/').pop()
    if (op === 'claim') { writes.push(op); state = 'idle' }
    if (op === 'open') { writes.push(op); balance -= 8 }
    if (op === 'depart') { writes.push(op); state = 'traveling' }
    return apiResponse({
      tasks: { tasks: [] }, info: { name: 'Cat' }, status: { state, arrive_at: now + 120000, daily_limit_reached: false },
      config: { locations: [{ id: 1, name: 'City' }] }, energy: { balance }, quota: { energy_cost: 8, affordable: 3, max_open_count: 2 },
    }[op] || {})
  }
  const p = await boot(fetch)
  const snap = await p.sendFromPanel({ type: 'hello' }, m => m.type === 'snapshot')
  assert.equal(snap.data.settings.autoCheckin, true)
  assert.equal(snap.data.settings.autoTravel, true)
  await wake(p)
  state = 'arrived'
  p.clock.now += 60000
  await wake(p)
  assert.deepEqual(writes, [])
  const restarted = await boot(fetch, now + 120000, p)
  await Promise.all([wake(restarted), wake(restarted)])
  assert.deepEqual(writes, ['claim', 'open', 'open', 'depart'])
  assert.equal(restarted.store.get('job'), undefined)
})

test('makeup unlocks redemption and draws, completed login and campaign are claimed without simulating activity', async () => {
  const writes = []
  let chances = 0
  const p = await boot(async url => {
    const u = new URL(url), path = u.pathname, op = path.split('/').pop()
    if (path.endsWith('/growth/tasks')) return apiResponse({ tasks: [
      { task_code: 'Sequential_Tasks_login', status: writes.includes('login') ? 'claimed' : 'completed' },
      { task_code: 'Buddy_App', status: 'accepted' }, { task_code: 'expert', status: 'completed', credit_cost: 1 },
    ] })
    if (op === 'claim') writes.push(path.includes('Sequential') ? 'login' : 'campaign')
    if (op === 'use') writes.push(op)
    if (op === 'redeem') { writes.push(op); chances = 2 }
    if (op === 'draw') { writes.push(op); chances-- }
    if (op === 'claim-gift') writes.push(op)
    return apiResponse({
      status: { state: 'idle', daily_limit_reached: true }, energy: { balance: 50 },
      quota: { energy_cost: 1, cost_type: 'credits', affordable: 2, max_open_count: 1 },
      streak: { makeup_cards: { balance: 1 }, redemption_status: { tiers: [
        { days: 7, cost_type: 'voucher', voucher_cost: 1, voucher_balance: 1, status: writes.includes('redeem') ? 'redeemed' : writes.includes('use') ? 'available' : 'locked' },
        { days: 14, status: 'available', cost: null }, { days: 28, status: 'available', price: 10 },
      ] } }, heatmap: { cells: [{ date: '2026-12-23', score: writes.includes('use') ? 1 : 0 }] },
      summary: { module: { enabled: true }, chances }, config: { in_period: u.search.includes('starbucks') },
      tasks: { tasks: [{ task_code: 'daily', progress: 1, target_count: 1, claimed_at: writes.includes('campaign') ? 123 : null }] },
      'get-user-resource': { can_claim_gift: true, gift_claimed: writes.includes('claim-gift') },
      'compensation-status': { active: true, claimed: false, cooldown_seconds: 60 },
    }[op] || { claimed: true })
  })
  await wake(p)
  assert.deepEqual(writes, ['login', 'use', 'redeem', 'draw', 'draw', 'claim-gift', 'campaign'])
  assert.ok(!p.requests.some(r => /open$|claim-compensation|report$|viewed$|purchase/.test(r.url)))
})

test('unconfirmed consumption survives restart and midnight, a 429 pauses all task reads', async () => {
  let opens = 0, reads = 0
  const fetch = async url => {
    const op = new URL(url).pathname.split('/').pop()
    if (op === 'tasks' && ++reads === 1) return apiError(429, { code: 429 })
    if (op === 'open') { opens++; throw Error('timeout') }
    return apiResponse({ tasks: { tasks: [] }, status: { state: 'idle', daily_limit_reached: true }, energy: { balance: 10 },
      quota: { affordable: 2, max_open_count: 2, energy_cost: 5 } }[op] || {})
  }
  const p = await boot(fetch)
  await wake(p)
  p.clock.now += 300000
  await wake(p)
  assert.equal(reads, 1)
  assert.equal(opens, 0)
  p.clock.now += 600000
  await wake(p)
  assert.equal(reads, 1, 'a task refusal now pauses this account through the Beijing day')
  assert.equal(opens, 0)
  const midnight = Date.parse('2026-12-25T00:00:00+08:00')
  assert.equal(p.store.get('tasks:v2:' + account.id).pauseUntil, midnight)
  const resumed = await boot(fetch, midnight, p)
  await wake(resumed)
  assert.equal(opens, 1)
  await wake(await boot(fetch, midnight + 86400000, resumed))
  assert.equal(opens, 1)
})

for (const kind of ['12153', 'invalid_token', 'revoked']) test('task auth refusal stops the sweep without blocking other requests unless revoked: ' + kind, async () => {
  const calls = []
  const hooks = {}
  const p = loadPlugin({ storage: storageWithAccounts([account]), prefs, now, hooks,
    instrument: code => code + '\nObject.assign(__wbTestHooks, { wbEnsureFresh, wbGet });',
    fetch: async url => {
      const path = new URL(url).pathname
      calls.push(path)
      if (path !== '/v2/activity/growth/tasks') return apiResponse({})
      if (kind === 'invalid_token') return {
        ...apiError(401, { msg: 'invalid token' }),
        headers: { 'www-authenticate': 'Bearer realm="copilot", error="invalid_token"' },
      }
      return apiError(401, kind === 'revoked' ? { externalRevocation: true } : { code: 12153 })
    },
  })
  await p.settle()
  await wake(p)
  p.clock.now += 60000
  await wake(p)
  assert.deepEqual(calls, ['/v2/activity/growth/tasks'])
  assert.ok(p.store.get('tasks:v2:' + account.id).pauseUntil > now)
  const saved = p.store.get('account:' + account.id)
  if (kind === 'revoked') {
    assert.equal(saved.expired, true)
    assert.equal(p.store.get('prefs').routing.accounts[account.id].autoDisabled, true)
    await assert.rejects(hooks.wbEnsureFresh(account), { signInGone: true })
  } else {
    assert.equal(saved.authPauseUntil, undefined)
    assert.equal(saved.expired, false)
    assert.equal((await hooks.wbEnsureFresh(account)).access, account.access)
    await hooks.wbGet(account, '/activity/growth/streak')
    assert.deepEqual(calls, ['/v2/activity/growth/tasks', '/activity/growth/streak'])
  }
})

test('daily check-in timeout is reconciled by status only across restart', async () => {
  let posts = 0
  const fetch = async url => {
    if (url.endsWith('/checkin-activity-status')) return apiResponse({ active: true, today_checked_in: false })
    if (url.endsWith('/daily-checkin')) { posts++; throw Error('timeout') }
    return apiResponse({})
  }
  const p = await boot(fetch)
  await p.exports.checkin({})
  const restarted = await boot(fetch, now + 60000, p)
  await restarted.exports.checkin({})
  assert.equal(posts, 1)
  assert.ok(restarted.requests.some(r => r.url.endsWith('/checkin-activity-status')))
})
