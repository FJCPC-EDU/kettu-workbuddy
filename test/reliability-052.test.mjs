import test from 'node:test'
import assert from 'node:assert/strict'
import { apiResponse, loadPlugin, makeAccount, storageWithAccounts } from './helpers.mjs'

const now = Date.parse('2026-12-27T10:01:00+08:00')
const day = '2026-12-27'
const midnight = Date.parse(day + 'T00:00:00+08:00')
const hour = 3600000
const model = 'deepseek-v4.1-flash'
const cn = makeAccount({ id: 'fixture-cn', uid: 'uid-fixture-cn', name: 'Same Name', access: 'fixture-access-only-cn', refresh: 'fixture-refresh-only-cn', expires: now + 60 * hour })
const intl = makeAccount({ ...cn, id: 'fixture-intl', uid: 'uid-fixture-intl', site: 'workbuddy-ai', access: 'fixture-access-only-intl', refresh: 'fixture-refresh-only-intl' })
const prefs = { checkinTime: '23:59', notify: false, registerProviders: false }
const controls = '\nexports.test = { wbLiveStart, wbLiveEnd, wbLiveUpdate, wbLivePublic, wbCreditLedger, wbQuotaLedger, wbQuotaUsageRecord, wbRouteAtomic, wbStartJob, wbNoteSlot, wbSlotEntry, wbLoadState, wbRemoveAccount, wbRefreshAccount, wbLiveBalanceDelta };'
const boot = async ({ storage = {}, accounts = [cn], ...opts } = {}) => {
  const p = loadPlugin({ now, prefs, storage: { ...storageWithAccounts(accounts), ...storage }, instrument: (code) => code + controls, ...opts })
  await p.settle()
  return p
}
const summary = (p) => p.sendFromPanel({ type: 'usage.poll' }, (m) => m.type === 'usage')
const snapshot = async (p) => (await p.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')).data
const deferred = () => { let resolve; const promise = new Promise((ready) => { resolve = ready }); return { promise, resolve } }
const stage = (p, account = cn) => {
  const a = p.exports.test
  const row = a.wbLiveStart({ path: '/v1/chat/completions' })
  a.wbLiveUpdate(row, { stage: 'response', model, accountName: account.name }, account)
  return row
}
const finish = (p, row, account, patch = {}) => p.exports.test.wbLiveEnd(row, 200, '', 'complete', account, patch)

test('W05 transient ledger reads preserve stored totals; failed writes retry latest totals without duplicate additions', async () => {
  const quotaKey = cn.id + '|' + model + '|' + midnight + '|' + (midnight + 24 * hour)
  const p = await boot({ storage: { 'credit-daily': { day, total: 40, count: 20 }, 'quota-usage': { buckets: { [quotaKey]: { tokens: 2000, calls: 10, at: now - 1 } } } } })
  const call = p.kettu.call
  const keys = new Set(['credit-daily', 'quota-usage'])
  let getFails = true, setFails = true
  const attempts = []
  p.kettu.call = async (name, ...args) => {
    if (keys.has(args[0])) {
      if (name === 'storage.get' && getFails) throw Error('fixture temporary read failure')
      if (name === 'storage.set') { attempts.push(args[0]); if (setFails) throw Error('fixture temporary write failure') }
    }
    return call(name, ...args)
  }
  const row = stage(p)
  finish(p, row, cn, { credits: 2, usage: { prompt_tokens: 100, completion_tokens: 20 } })
  await p.exports.test.wbLivePublic()
  assert.deepEqual(attempts, [])
  assert.equal(p.store.get('credit-daily').total, 40)
  assert.equal(p.store.get('quota-usage').buckets[quotaKey].tokens, 2000)
  getFails = false
  p.clock.now += 6000
  await p.exports.test.wbCreditLedger.flush()
  await p.exports.test.wbQuotaLedger.flush()
  assert.deepEqual(attempts.sort(), ['credit-daily', 'quota-usage'])
  const next = stage(p)
  finish(p, next, cn, { credits: 3, usage: { prompt_tokens: 10, completion_tokens: 2 } })
  await p.exports.test.wbLivePublic()
  assert.equal(attempts.length, 2, 'backoff does not repeat either host write')
  setFails = false
  p.clock.now += 11000
  await p.exports.test.wbCreditLedger.flush()
  await p.exports.test.wbQuotaLedger.flush()
  assert.equal(p.store.get('credit-daily').total, 45)
  assert.equal(p.store.get('credit-daily').count, 22)
  assert.equal(p.store.get('quota-usage').buckets[quotaKey].tokens, 2132)
  assert.equal(p.store.get('quota-usage').buckets[quotaKey].calls, 12)
})

test('W07/W08 quota backfill and completion use endedAt, aliases, reset anchors and split token fields', async () => {
  const anchor = now - 5000
  const alias = 'fixture-paid'
  const usage = { prompt_tokens: 100, completion_tokens: 15, cached_tokens: 75 }
  const base = { state: 'done', site: cn.site, accountId: cn.id, accountName: cn.name, model: alias, usage }
  const p = await boot({ storage: {
    'routing-state': { capAliases: { workbuddy: { [model]: [model, alias] } }, quotaResets: { [cn.id + '|' + model]: anchor } },
    'forward-live': [
      { ...base, id: 'before', startedAt: anchor - 3000, endedAt: anchor - 1000 },
      { ...base, id: 'after', startedAt: anchor - 1000, endedAt: anchor + 1000 },
    ],
  } })
  assert.equal((await snapshot(p)).accounts[0].modelLimits[0].used, 115)
  await p.exports.test.wbRouteAtomic(() => {})
  const row = stage(p)
  p.exports.test.wbLiveUpdate(row, { model: alias }, cn)
  finish(p, row, cn, { usage })
  const snap = await snapshot(p)
  assert.equal(snap.accounts[0].modelLimits[0].used, 230)
  assert.equal(snap.accounts[0].modelLimits[0].calls, 2)
  assert.equal(snap.usage.tokensTotal, 345, 'daily tokens include all three calls without double counting cache')
})

test('W09 incomplete package or enterprise balances retain the last credible source and reserve', async () => {
  const enterprise = { ...intl, enterpriseId: 'fixture-team', credits: { total: 17, at: now - 1, enterprise: true, source: 'enterprise-usage' } }
  const personal = { ...cn, credits: { total: 12, at: now - 1, source: 'personal-packages' } }
  const p = await boot({ accounts: [enterprise, personal], fetch: async (url) => {
    if (url.endsWith('get-enterprise-user-usage')) return apiResponse({ limitNum: 100 })
    if (url.endsWith('get-user-resource')) return apiResponse({ Accounts: [{ CapacitySize: 100 }, { CapacityRemain: 30 }] })
    return apiResponse({})
  } })
  for (const account of [enterprise, personal]) {
    const result = await p.exports.test.wbRefreshAccount(account)
    assert.equal(result.ok, false)
    assert.deepEqual(p.store.get('account:' + account.id).credits, account.credits)
  }
  assert.equal(p.requests.filter((r) => r.url.endsWith('get-user-resource')).length, 1, 'enterprise did not fall through to personal packages')
  const accounts = (await snapshot(p)).accounts
  assert.ok(accounts.every((a) => a.credits.total < 20))
})

test('W10/W11/W20 daily usage retains history across clear, midnight and restart, with stable account IDs', async () => {
  const p = await boot({ accounts: [cn, intl], storage: { 'credit-daily': { day, total: 5, count: 1, byAccount: { [cn.name]: 5 }, days: { '2026-12-13': { total: 100, count: 4 }, '2026-12-26': { total: 80, count: 8 } } } } })
  await summary(p)
  for (const account of [cn, intl]) finish(p, stage(p, account), account, { credits: 2, usage: { prompt_tokens: 8, completion_tokens: 4, cached_tokens: 2 } })
  const bad = stage(p, intl)
  p.exports.test.wbLiveEnd(bad, 502, 'fixture failed', 'response', intl, { usage: { total_tokens: 800 } })
  p.store.set('account:' + cn.id, { ...cn, name: 'Renamed' })
  await p.sendFromPanel({ type: 'live.clear' })
  const usage = await summary(p)
  assert.equal(usage.rows.length, 0)
  assert.deepEqual([usage.live.calls, usage.live.done, usage.live.failed, usage.live.tokens.total], [3, 2, 1, 24])
  assert.equal(usage.byAccount.find((a) => a.accountId === cn.id).account, 'Renamed')
  assert.equal(usage.byAccount.find((a) => a.accountId === intl.id).calls, 2)
  assert.equal(usage.byAccount.find((a) => !a.accountId && a.account === cn.name).credits, 5, 'legacy name totals are not assigned to a matching current account')
  p.clock.now += 24 * hour
  const rolled = await snapshot(p)
  assert.equal(rolled.creditUsage.total, 0)
  assert.deepEqual(rolled.usage.history.map((d) => [d.day, d.total]), [['2026-12-26', 80], ['2026-12-27', 9]])
  const q = await boot({ storage: Object.fromEntries(p.store), now: p.clock.now })
  assert.deepEqual((await snapshot(q)).usage.history, rolled.usage.history)
  assert.equal((await summary(q)).live.calls, 0)
})

test('W12 an overlapping or already used balance observation cannot be attributed again', async () => {
  const p = await boot()
  const a = { ...cn, credits: { total: 80, at: now - 100, source: 'personal-packages' } }
  const b = { ...cn, credits: { total: 75, at: now, source: 'personal-packages' } }
  const r1 = stage(p, a), r2 = stage(p, a)
  const delta = p.exports.test.wbLiveBalanceDelta
  assert.equal(delta(r1, a, b), undefined)
  assert.equal(delta(r2, a, b), undefined)
  finish(p, r1, a)
  finish(p, r2, a)
  const sole = stage(p, a)
  assert.equal(delta(sole, a, b), 5)
  finish(p, sole, a)
  const again = stage(p, a)
  assert.equal(delta(again, a, b), undefined)
  finish(p, again, a)
})

test('W06/W17 lock covers the first await and final checkpoint cleanup; a removed queued account is never used', async () => {
  const gap = deferred(), cleanup = deferred(), bootRead = deferred()
  let reading = false, clearing = false
  const p = await boot({ accounts: [cn, intl], hooks: { accountGap: () => gap.promise }, fetch: async (url) => url.endsWith('checkin-activity-status') ? apiResponse({ active: true, today_checked_in: true }) : apiResponse({ Accounts: [] }) })
  const call = p.kettu.call
  p.kettu.call = async (name, ...args) => {
    if (!reading && name === 'storage.get' && args[0] === 'account:' + cn.id) {
      reading = true
      await bootRead.promise
    }
    if (name === 'storage.delete' && args[0] === 'task-checkpoint') { clearing = true; await cleanup.promise }
    return call(name, ...args)
  }
  const api = p.exports.test
  const first = api.wbStartJob({ kind: 'checkin', accountIds: [cn.id, intl.id] })
  assert.ok(reading)
  assert.match((await api.wbStartJob({ kind: 'refresh', accountIds: [cn.id] })).error, /正在运行/)
  bootRead.resolve()
  const started = (await first).job
  await p.waitFor(() => p.store.get('task-checkpoint')?.job?.progress?.done === 1)
  await api.wbRemoveAccount(intl.id)
  gap.resolve()
  await p.waitFor(() => clearing)
  assert.match((await api.wbStartJob({ kind: 'refresh', accountIds: [cn.id] })).error, /正在运行/)
  assert.match(await p.exports.checkin({ account: cn.id }), /正在运行/)
  cleanup.resolve()
  await p.waitFor(() => !p.store.has('task-checkpoint'))
  assert.equal(p.store.get('job').id, started.id)
  assert.equal(p.store.get('job').state, 'partial')
  assert.match(p.store.get('job').results[1].text, /未执行/)
  assert.equal(p.store.has('account:' + intl.id), false)
  assert.ok(p.requests.every((r) => r.init.headers?.['X-User-Id'] !== intl.uid))
})

test('W16 failed slot counts are independent and completed/partial accounts are not eligible to replay', async () => {
  const p = await boot()
  const api = p.exports.test
  const first = { kind: 'checkin', day, at: '09:00' }
  const second = { ...first, at: '10:00' }
  await api.wbNoteSlot(first, false, [{ accountId: cn.id, ok: true }, { accountId: intl.id, partial: true }])
  await api.wbNoteSlot(first, false)
  await api.wbNoteSlot(second, false)
  const state = await api.wbLoadState()
  assert.deepEqual(api.wbSlotEntry(state, first).attempts, { '09:00': 2, '10:00': 1 })
  assert.deepEqual(api.wbSlotEntry(state, first).settled['09:00'], [cn.id, intl.id])
  assert.deepEqual(api.wbSlotEntry(state, second).settled['10:00'], [])
  assert.deepEqual(api.wbSlotEntry(state, { ...first, day: '2026-12-28' }).attempts, {})
})

test('W18 API Key accounts cannot enter personal jobs or refresh via the panel/tool', async () => {
  const key = makeAccount({ source: 'key', access: 'fixture-key-not-a-real-credential', refresh: '' })
  const p = await boot({ accounts: [key] })
  const before = p.requests.length
  assert.match(await p.exports.checkin({ account: key.id }), /没有可签到/)
  const r = await p.sendFromPanel({ type: 'account.refresh', id: key.id }, (m) => m.type === 'toast')
  assert.match(r.message, /不支持个人状态刷新/)
  assert.equal(p.requests.length, before)
})

test('W06 a failed terminal checkpoint delete leaves the guard engaged until wake retries it', async () => {
  const p = await boot({ fetch: async () => apiResponse({ Accounts: [] }) })
  const api = p.exports.test
  const invoke = p.kettu.call
  let attempts = 0
  p.kettu.call = async (name, ...args) => {
    if (name === 'storage.delete' && args[0] === 'task-checkpoint' && ++attempts === 1) throw Error('fixture temporary deletion failure')
    return invoke(name, ...args)
  }
  assert.ok((await api.wbStartJob({ kind: 'refresh', accountIds: [cn.id] })).job)
  await p.waitFor(() => attempts === 1)
  assert.ok(p.store.has('task-checkpoint'))
  assert.match((await api.wbStartJob({ kind: 'refresh', accountIds: [cn.id] })).error, /正在运行/)
  await p.emit('background.wake', {})
  assert.equal(attempts, 2)
  assert.equal(p.store.has('task-checkpoint'), false)
  assert.ok((await api.wbStartJob({ kind: 'refresh', accountIds: [cn.id] })).job)
})
