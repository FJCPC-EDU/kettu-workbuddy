import test from 'node:test'
import assert from 'node:assert/strict'
import { assertRetired, loadPlugin, makeAccount, storageWithAccounts } from './helpers.mjs'

const now = Date.parse('2026-12-27T10:01:00+08:00')
const day = '2026-12-27'
const midnight = Date.parse(day + 'T00:00:00+08:00')
const hour = 3600000
const model = 'deepseek-v4.1-flash'
const cn = makeAccount({ id: 'fixture-cn', uid: 'uid-fixture-cn', name: 'Same Name', access: 'fixture-access-only-cn', refresh: 'fixture-refresh-only-cn', expires: now + 60 * hour })
const intl = makeAccount({ ...cn, id: 'fixture-intl', uid: 'uid-fixture-intl', site: 'workbuddy-ai', access: 'fixture-access-only-intl', refresh: 'fixture-refresh-only-intl' })
const prefs = { checkinTime: '23:59', notify: false, registerProviders: false }
const controls = '\nexports.test = { wbLiveStart, wbLiveEnd, wbLiveUpdate, wbLivePublic, wbCreditLedger, wbQuotaLedger, wbQuotaUsageRecord, wbRouteAtomic, wbLoadState, wbRemoveAccount, wbLiveBalanceDelta };'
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
  const p = await boot({ accounts: [enterprise, personal] })
  for (const account of [enterprise, personal]) {
    await assertRetired(p, { type: 'account.refresh', id: account.id })
    assert.deepEqual(p.store.get('account:' + account.id).credits, account.credits)
  }
  const accounts = (await snapshot(p)).accounts
  assert.ok(accounts.every(a => a.credits === null && !a.codebuddy.enabled))
  assert.deepEqual(p.requests, [])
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

test('W06/W17 an old queued job cannot recreate an account removed during a wake', async () => {
  const job = { kind: 'refresh', state: 'running', accountIds: [cn.id] }
  const p = await boot({ storage: { job } })
  await Promise.all([p.exports.test.wbRemoveAccount(cn.id), p.emit('background.wake')])
  assert.deepEqual(p.store.get('account-index'), [])
  assert.equal(p.store.has('account:' + cn.id), false)
  assert.deepEqual(p.store.get('job'), job)
  assert.deepEqual(p.requests, [])
})

test('W16 missing runstate salt is initialized once without changing legacy slots and restrictions', async () => {
  const state = { restricted: { [cn.id]: day }, slots: { checkin: { attempts: { '09:05': 2 }, settled: { '09:05': [cn.id] } }, travel: {} } }
  const p = await boot({ storage: { runstate: state } })
  const [a,b] = await Promise.all([p.exports.test.wbLoadState(), p.exports.test.wbLoadState()])
  assert.match(a.salt, /^[a-f0-9]{32}$/)
  assert.deepEqual(a, b)
  assert.deepEqual(p.store.get('runstate'), { ...state, salt: a.salt })
})

test('W18 API key accounts cannot enter personal jobs or refresh via the panel/tool', async () => {
  const p = await boot({ accounts: [{ ...cn, source: 'key', key: 'synthetic-key' }] })
  for (const type of ['checkin.run','account.refresh','refresh.run']) await assertRetired(p, { type, id: cn.id })
  assert.equal(p.exports.checkin, undefined)
  assert.doesNotMatch(await p.exports.accounts(), /synthetic-key/)
})

test('W06 a pending terminal checkpoint never schedules another write or deletion on wake', async () => {
  const cp = { state: { slots: {} }, job: { kind: 'checkin', state: 'done', id: 'existing' } }
  const p = await boot({ storage: { 'task-checkpoint': cp } })
  await p.emit('background.wake')
  assert.equal(p.calls.filter(c => c.args[0] === 'task-checkpoint').length, 0)
  assert.deepEqual(p.store.get('task-checkpoint'), cp)
})
