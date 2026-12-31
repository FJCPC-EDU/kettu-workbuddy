import assert from 'node:assert/strict'
import test from 'node:test'
import { apiError, apiResponse, loadPlugin, makeAccount, storageWithAccounts } from './helpers.mjs'

const now = Date.parse('2026-12-30T12:00:00+08:00')
const midnight = Date.parse('2026-12-31T00:00:00+08:00')
const day = '2026-12-30'
const failed = { day, outcome: 'failed', at: now - 60000 }
const make = (id, fields) => makeAccount({ id, uid: 'user-' + id, access: 'fixture-secret-' + id, checkin: failed,
  loginAt: now - 7200000, expires: now + 7 * 86400000, lastRefreshAt: now, ...fields })
const a = make('one'), b = make('two', { site: 'workbuddy-ai' })
const prefs = { autoCheckin: true, autoTravel: true, checkinTime: '23:59', registerProviders: false,
  routing: { accounts: { one: { enabled: false } } } }
const origin = 'https://copilot.tencent.com'
const billing = 'https://www.codebuddy.cn'
const intl = 'https://www.workbuddy.ai'
const status = '/v2/billing/meter/checkin-activity-status', submit = '/v2/billing/meter/daily-checkin'
const growth = '/v2/activity/growth/tasks', claim = '/activity/growth/tasks/expert/claim'
const retry = 'tasks.retryFailed', sweep = 'tasks.sweepEligible'
const task = { task_code: 'expert', status: 'completed', current: 2, target: 2, reward_credit: 3 }
const row = (p, account = a) => p.store.get('account:' + account.id)

async function boot(accounts, fetch, at = now, storage) {
  const gaps = []
  const p = loadPlugin({ now: at, prefs, fetch, storage: storage || storageWithAccounts(accounts),
    hooks: { accountGap: (ms, kind) => gaps.push({ ms, kind }) } })
  await p.settle()
  return Object.assign(p, { gaps })
}
async function run(p, type, accountIds, requestId = 75) {
  const messages = await p.sendFromPanel({ type, accountIds, requestId }, null, 'batch-panel')
  assert.ok(messages.every(m => m.requestId === requestId))
  assert.equal(messages.at(-1).type, 'snapshot')
  assert.equal(messages.at(-1).saved, type)
  assert.ok(p.posted.filter(r => r.message.requestId === requestId).every(r => r.to.frame === 'batch-panel'))
  assert.doesNotMatch(JSON.stringify([messages, p.notifications, p.logs, p.store.get('log')]), /fixture-secret-|private-failure/)
  return { progress: messages.filter(m => m.type === 'tasks.progress').map(m => m.data), toast: messages.find(m => m.type === 'toast'), data: messages.at(-1).data }
}
const writes = p => p.requests.filter(r => r.init.method === 'POST' && ![
  origin + status, intl + status, billing + '/billing/meter/get-user-resource-summary',
  billing + '/v2/billing/meter/get-user-resource', intl + '/v2/billing/meter/get-user-resource',
].includes(r.url)).map(r => r.url)

test('account.tags edits only this account, trims and de-duplicates tags, never sends credentials', async () => {
  const p = await boot([a, b])
  const edit = tags => p.sendFromPanel({ type: 'account.tags', id: a.id, tags, requestId: 81 })
  const [snap] = await edit(['开发', ' 研究 ', '开发', ''])
  assert.equal(snap.saved, 'account.tags')
  assert.equal(snap.requestId, 81)
  assert.deepEqual(snap.data.accounts.map(r => r.tags), [['开发', '研究'], []])
  assert.deepEqual(row(p), { ...a, tags: ['开发', '研究'] })
  assert.deepEqual(row(p, b), b)
  for (const tags of [[b.access], [1], [a.refresh], ['x'.repeat(33)], { tag: 'wrong' }]) {
    const [error] = await edit(tags)
    assert.equal(error.type, 'error')
    assert.equal(error.requestId, 81)
    assert.deepEqual(row(p).tags, ['开发', '研究'])
  }
  assert.deepEqual((await edit([]))[0].data.accounts[0].tags, [])
  assert.ok(!JSON.stringify(p.posted).includes(b.access))
  assert.equal(p.requests.length, 0)
  assert.deepEqual(p.store.get('prefs').routing, prefs.routing)
})

test('retry processes only unique failed personal accounts, checks upstream first, and reports each result serially', async () => {
  const old = make('old', { checkin: { ...failed, day: '2026-12-29' } })
  const list = [a, b, old, make('claimed', { checkin: { ...failed, outcome: 'claimed' } }),
    make('blocked', { checkin: { ...failed, outcome: 'blocked' } }), make('revoked', { expired: true }),
    make('disabled', { enabled: false }), make('org', { enterpriseId: 'team' }), make('extra')]
  let signed = false
  const p = await boot(list, async (url, init) => {
    if (url.endsWith(status)) return apiResponse({ active: true, today_checked_in: signed || init.headers['X-User-Id'] === b.uid })
    if (url.endsWith(submit)) { signed = true; return apiResponse({ credit: 3 }) }
    return apiResponse({ Accounts: [] })
  })
  const result = await run(p, retry, ['two', 'two', 'missing', ...list.slice(0, -1).map(a => a.id)])
  assert.deepEqual(result.progress, [
    { done: 1, total: 2, success: 1, failed: 0, accountId: 'two' },
    { done: 2, total: 2, success: 2, failed: 0, accountId: 'one' },
  ])
  assert.equal(result.toast.tone, 'ok')
  assert.equal(p.gaps.length, 1)
  assert.deepEqual(writes(p), [billing + submit])
  assert.equal(row(p).checkin.outcome, 'claimed')
  assert.equal(row(p, b).checkin.outcome, 'done')
  assert.ok(p.requests.every(r => r.init.redirect === 'manual' &&
    r.init.headers.Authorization === 'Bearer ' + (r.url.startsWith(intl) ? b : a).access))
  const count = p.requests.length
  assert.deepEqual((await run(p, retry, [a.id, b.id])).progress, [])
  assert.equal(p.requests.length, count)
  assert.equal(p.store.get('prefs').autoTravel, true)
})

test('no trial, payment, accept, simulation, duplicate or unearned submission during an eligible sweep', async () => {
  const skipped = make('skip')
  let claimed = false
  const tasks = [
    { task_code: 'ai_chat', status: 'not_accepted' }, { task_code: 'chat_5', status: 'accepted', current: 1, target: 2 },
    ...['black_cat', 'trial', 'expert_use_trial', 'wb_wechat_oa_subscribe_task'].map(task_code => ({ ...task, task_code })),
    ...[{ uid: 'wrong' }, { accountId: 'wrong' }, { disabled: true }, { requiresTrial: true }, { trial: true }, { canClaim: false }, { eligible: false }, { price: 1 },
      { cost_type: 'credits' }, { valid_end: now - 1 }, { expired: true }, { isPaid: true }, { requiresPurchase: true },
      { valid_start: now + 1 }, { claimed: true }, { accept_status: 'claimed' }]
      .map((fields, i) => ({ ...task, task_code: 'expert_use_' + i, ...fields })),
    ...[1, 2].map(() => ({ ...task, task_code: 'template_5' })),
  ]
  const p = await boot([a, b, skipped, make('disabled', { disabled: true }), make('team', { enterpriseId: 'org' })], async (url, init) => {
    if (url.endsWith(growth)) return apiResponse({ tasks: init.headers['X-User-Id'] === a.uid ? [...tasks, { ...task, claimed }] : tasks })
    if (url.endsWith(claim)) { claimed = true; return apiResponse({ claimed: true, credit: 3 }) }
    return apiResponse({ Accounts: [] })
  })
  const selected = [a.id, a.id, b.id, skipped.id, 'disabled', 'team']
  const result = await run(p, sweep, selected)
  assert.deepEqual(writes(p), [origin + claim])
  assert.deepEqual(result.progress, [
    { done: 1, total: 2, success: 1, failed: 0, accountId: 'one' },
    { done: 2, total: 2, success: 1, failed: 0, accountId: skipped.id },
  ])
  assert.ok(p.requests.every(r => ['one', 'skip'].some(id => r.init.headers['X-User-Id'] === 'user-' + id)))
  assert.ok(p.requests.filter(r => r.init.method === 'GET').every(r => r.url === origin + growth))
  assert.equal(p.requests.find(r => r.url.endsWith(claim)).init.body, '{}')
  await run(p, sweep, selected)
  assert.deepEqual(writes(p), [origin + claim])
  const count = p.requests.length
  for (const message of [{ accountIds: [] }, {}, { accountIds: [null] }, { accountIds: [a.id], dryRun: true }]) {
    assert.equal((await p.sendFromPanel({ type: sweep, ...message }))[0].type, 'error')
  }
  assert.equal(p.requests.length, count)
})

for (const kind of ['changed', 'expired', 'relogin', 'cross-day']) test('second read prevents a stale claim on ' + kind, async () => {
  let n = 0
  const p = await boot([a], async url => {
    if (!url.endsWith(growth)) return apiResponse({ claimed: true })
    if (++n === 1) return apiResponse({ tasks: [task] })
    if (kind === 'relogin') p.store.set('account:' + a.id, { ...a, loginAt: now + 10 })
    if (kind === 'cross-day') p.clock.now = midnight
    return apiResponse({ tasks: [kind === 'expired' ? { ...task, valid_end: now - 1 } : kind === 'changed' ? { ...task, eligible: false } : task] })
  })
  const { progress } = await run(p, sweep, [a.id])
  assert.equal(progress[0].success, 0)
  assert.equal(progress[0].done, 1)
  assert.deepEqual(writes(p), [])
})

test('unknown claim outcome is reported as failure, its receipt prevents replay after restart', async () => {
  let attempts = 0
  const fetch = async url => {
    if (url.endsWith(growth)) return apiResponse({ tasks: [task] })
    if (url.endsWith(claim)) { attempts++; throw Error('private-failure') }
    return apiResponse({})
  }
  const p = await boot([a], fetch)
  const result = await run(p, sweep, [a.id])
  assert.equal(result.toast.tone, 'error')
  assert.equal(result.progress[0].failed, 1)
  assert.equal(result.progress[0].success, 0)
  await run(await boot([a], fetch, now + 10000, Object.fromEntries(p.store)), sweep, [a.id])
  assert.equal(attempts, 1)
})

test('batch actions reject concurrent starts and do not capture a changed target', async () => {
  let release
  const p = await boot([a], url => url.endsWith(status) ? new Promise(resolve => { release = resolve }) : apiResponse({}))
  const pending = p.sendFromPanel({ type: retry, accountIds: [a.id], requestId: 94 })
  await p.waitFor(() => release)
  const [busy] = await p.sendFromPanel({ type: sweep, accountIds: [a.id], requestId: 95 })
  assert.equal(busy.type, 'error')
  assert.equal(busy.requestId, 95)
  p.store.set('account:' + a.id, { ...a, loginAt: now, uid: 'new' })
  release(apiResponse({ active: true, today_checked_in: false }))
  await pending
  assert.deepEqual(writes(p), [])
  assert.equal(p.requests.length, 1)
})

for (const refusal of [
  apiError(401, { code: 12153, msg: 'private-failure' }),
  apiError(403, { code: 11140 }), apiError(429, { code: 429 }),
  apiError(200, { code: 10000, msg: '请完成验证，安全拦截 private-failure' }),
]) test('task refusal pauses only personal operations until Beijing midnight across restart ' + refusal.status, async () => {
  let refused = false
  const fetch = async url => {
    if (url.endsWith(status)) return apiResponse({ active: true, today_checked_in: false })
    if (url.endsWith(submit) && !refused) { refused = true; return refusal }
    if (url.endsWith(growth)) return apiResponse({ tasks: [] })
    return apiResponse({ credit: 3 })
  }
  const p = await boot([a], fetch)
  const first = await run(p, retry, [a.id])
  assert.equal(first.progress[0].failed, 1)
  assert.equal(row(p).taskPauseUntil, midnight)
  assert.equal(row(p).authPauseUntil, undefined)
  assert.equal(row(p).expired, false)
  assert.equal(first.toast.tone, 'error')
  assert.deepEqual(writes(p), [billing + submit])
  const q = await boot([a], fetch, midnight - 1000, Object.fromEntries(p.store))
  await run(q, sweep, [a.id])
  await run(q, retry, [a.id])
  await q.exports.checkin({})
  await q.sendFromPanel({ type: 'tasks.refresh', accountIds: [a.id] })
  assert.equal(q.requests.length, 0)
  q.clock.now = midnight
  await q.exports.checkin({})
  assert.deepEqual(writes(q), [billing + submit])
  assert.equal(row(q).checkin.outcome, 'claimed')
})

for (const [label, receipt, outcome] of [
  ['processing', apiError(200, { code: 10001, msg: '请求处理中，请勿重复操作' }), 'failed'],
  ['failure text with success code', apiResponse({ credit: 50 }, { msg: '签到失败，已签到天数不足' }), 'failed'],
  ['already checked', apiError(400, { code: 10001, msg: '今天已签到' }), 'done'],
  ['redirect', { status: 307, headers: { location: intl + submit }, body: '' }, 'failed'],
  ['503', apiError(503, {}), 'failed'],
]) test('classify daily check-in receipt without crediting it twice: ' + label, async () => {
  const p = await boot([a], async url => {
    if (url.endsWith(status)) return apiResponse({ active: true, today_checked_in: false })
    if (url.endsWith(submit)) return receipt
    return apiResponse({ Accounts: [] })
  })
  await run(p, retry, [a.id])
  assert.equal(row(p).checkin.outcome, outcome)
  assert.equal(row(p).checkin.credit, undefined)
  if (label !== 'failure text with success code') await run(p, retry, [a.id])
  assert.deepEqual(writes(p), [billing + submit])
  assert.ok(p.requests.every(r => r.init.redirect === 'manual'))
})

test('midnight during the receipt write cancels the submission before dispatch', async () => {
  const p = await boot([a], async url => url.endsWith(growth) ? apiResponse({ tasks: [task] }) : apiResponse({ claimed: true }), midnight - 1)
  const call = p.kettu.call
  p.kettu.call = async (op, key, value, ...args) => {
    const result = await call(op, key, value, ...args)
    if (op === 'storage.set' && key === 'tasks:receipts:one' && Object.keys(value).length) p.clock.now = midnight
    return result
  }
  const { progress } = await run(p, sweep, [a.id])
  assert.equal(p.clock.now, midnight)
  assert.equal(progress[0].failed, 1)
  assert.deepEqual(writes(p), [])
  assert.deepEqual(p.store.get('tasks:receipts:one'), {})
})
