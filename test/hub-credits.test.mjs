// Synthetic equivalents of niyouqianma/workbuddy2api-hub v2.9.5
// tests/_test_credit_unit_and_slice_packages.py (MIT, Copyright (c) 2026).
import test from 'node:test'
import assert from 'node:assert/strict'
import { apiError, apiResponse, fakeJwt, loadPlugin, makeAccount, storageWithAccounts } from './helpers.mjs'

const now = Date.parse('2026-12-30T11:00:00+08:00')
const cn = makeAccount({ expires: now + 7200000, refreshExpiresAt: now + 86400000 })
const ai = { ...cn, site: 'workbuddy-ai' }
const billing = 'https://www.codebuddy.cn'
const chat = 'https://copilot.tencent.com'
const intl = 'https://www.workbuddy.ai'
const summaryPath = '/billing/meter/get-user-resource-summary'
const freePath = '/billing/meter/get-user-resource-free-packages'
const paidPath = '/billing/meter/get-user-resource-paid-packages'
const meter = '/v2/billing/meter/get-user-resource'
const summary = [
  { PackageCode: 'BASE', CapacityUnit: 'credits', CycleTotalCapacity: 500, CycleUsedCapacity: 376, CycleRemainCapacity: 124 },
  { PackageCode: 'POINT', CapacityUnit: 'point', CycleTotalCapacity: 15000, CycleUsedCapacity: 0, CycleRemainCapacity: 15000 },
  { PackageCode: 'SLICE', CapacityUnit: 'credit', CycleTotalCapacity: 100, CycleUsedCapacity: 60, CycleRemainCapacity: 40 },
]
const [base, point, daily] = [
  { AccountId: 'private-meter-id', PackageCode: 'BASE', CapacityUnit: 'CREDITS', CapacityType: 1,
    CycleCapacitySize: 500, CycleCapacityRemain: 124, CycleCapacityUsed: 376,
    CycleEndTime: '2026-12-31 23:59:59', DeductionEndTime: now + 3600000 },
  { AccountId: 'b', PackageCode: 'POINT', CapacityUnit: 'point', OriginUnit: 'point', CapacityType: 4,
    CapacitySize: 15000, CapacityRemain: 15000, CapacityUsed: 0, CycleEndTime: '2026-12-30 11:05:00' },
  { AccountId: 'c', PackageName: '分日额度包', PackageCode: 'SLICE', CapacityUnit: 'credits', CapacityType: 4,
    CycleCapacitySize: 100, CycleCapacityRemain: 40, CycleCapacityUsed: 60, CycleEndTime: '2026-12-31 23:59:59',
    SlicePeriodUsageDetails: [
      { SliceStartTime: '2026-12-29 00:00:00', SliceEndTime: '2026-12-29 23:59:59', SliceCapacityRemain: 100 },
      { SliceStartTime: '2026-12-30 00:00:00', SliceEndTime: '2026-12-30 12:30:00', SliceCapacityRemain: 40,
        SliceCapacityUsed: 60, SliceCapacitySize: 100, other: 'private-meter-text' },
    ] },
]
const rows = (...Accounts) => apiResponse({ Accounts, TotalCount: Accounts.length })

async function boot(account, fetch) {
  const hooks = {}
  const p = loadPlugin({ now, storage: storageWithAccounts([account]), fetch, prefs: { registerProviders: false }, hooks,
    instrument: code => code + '\nObject.assign(__wbTestHooks, { wbFetchCredits, wbLoadAccount, wbPackageCredits });' })
  await p.settle()
  return Object.assign(p, hooks)
}
const snapshot = async p => (await p.sendFromPanel({ type: 'hello' }, m => m.type === 'snapshot')).data.accounts[0]

for (const [name, a] of [['detail', cn], ['fallback', cn], ['international', ai]]) test('unit-safe balance and minimal daily summary via ' + name, async () => {
  const detail = name === 'detail'
  const p = await boot(a, async url => {
    if (url.endsWith(summaryPath)) return detail ? apiResponse({ Packages: summary }) : apiError(404, {})
    if (url.endsWith(freePath)) return rows(base, point, daily)
    if (url.endsWith(paidPath)) return rows(base, daily, point)
    if (url.endsWith(meter)) return apiResponse({ Response: { Data: { Accounts: [base, point, daily, base, point, daily] } } })
    throw Error('unexpected request')
  })
  const [first, second] = await Promise.all([p.wbFetchCredits(a), p.wbFetchCredits(a)])
  assert.deepEqual(first, second)
  const credits = (await snapshot(p)).credits
  assert.equal(credits.total, 164)
  assert.equal(credits.soonest, now + 3600000)
  assert.equal(credits.resourcePointsRemain, 15000)
  assert.deepEqual(credits.dailySlicePackages, [{ name: '分日额度包', remain: 40, expiresAt: now + 5400000 }])
  assert.deepEqual(first, credits)
  assert.deepEqual(p.store.get('account:' + a.id).credits, credits)
  assert.doesNotMatch(JSON.stringify([credits, p.posted, p.logs]), /private-meter-|SlicePeriodUsageDetails|AccountId/)
  const origin = a === ai ? intl : billing
  assert.deepEqual(p.requests.map(r => r.url), (detail ? [summaryPath, freePath, paidPath] : a === ai ? [meter] : [summaryPath, meter]).map(path => origin + path))
  for (const { init } of p.requests) {
    assert.equal(init.redirect, 'manual')
    assert.equal(init.method, 'POST')
    assert.equal(init.headers.Authorization, 'Bearer ' + a.access)
    assert.equal(init.headers['X-User-Id'], a.uid)
  }
  if (detail) {
    assert.deepEqual(JSON.parse(p.requests[0].init.body), {})
    assert.deepEqual(JSON.parse(p.requests[1].init.body), { PackageCodes: ['BASE', 'POINT', 'SLICE'], Status: [0, 1, 2, 3], PageNumber: 1, PageSize: 200 })
    assert.deepEqual(JSON.parse(p.requests[2].init.body), { PackageCodes: ['BASE', 'POINT', 'SLICE'], Status: [0, 3], NeedRenewInfo: true, PageNumber: 1, PageSize: 200 })
  }
})

test('clean invalid units, dates and quantities without counting two instances as one package', async () => {
  const p = await boot(cn, async () => apiResponse({}))
  const entries = [
    { ...base, DeductionEndTime: (now - 1000) / 1000 },
    { CapacityRemain: 900, ExpiredTime: '2026-12-30T03:00:00Z' },
    { CapacityRemain: 900, Status: 3 },
    { CapacityRemain: 123, OriginUnit: 'tokens' },
    { CapacityRemain: 234, CapacityUnit: 'calls' },
    { CapacityRemain: NaN }, { CapacityRemain: Infinity }, { CapacityRemain: -50 },
    { CapacityRemain: 'NaN' }, { CapacityRemain: 'Infinity' }, { CapacitySize: 80, CapacityUsed: NaN },
    { CapacitySize: 80, CapacityUsed: -50 }, { CapacityRemain: 300, DeductionStartTime: now + 60000 },
    { PackageCode: 'a', CapacityUnit: 'CREDIT', CapacityRemainPrecise: '8.01' },
    { PackageCode: 'a', CapacitySize: 10, CapacityUsed: 8 },
    { PackageCode: 'a', AccountId: 22, CapacityRemain: 5 }, { AccountId: '22', CapacityRemain: 5 },
    { OriginUnit: 'Point', CapacityRemain: 120, DeductionEndTime: now - 1 },
    { CapacityType: '4', CycleCapacitySize: 0, CycleCapacityRemain: 0, SlicePeriodUsageDetails: [{ SliceCapacityRemainPrecise: '3.11', SliceEndTime: '2026-12-30 12:00:00' }] },
    { CapacityType: 4, SlicePeriodUsageDetails: [{ SliceCapacityRemain: 10, SliceEndTime: now - 1 }] },
  ]
  const c = p.wbPackageCredits(cn, entries, [], now)
  assert.equal(c.total, 18.12)
  assert.equal(c.soonest, now + 3600000)
  assert.equal(c.resourcePointsRemain, undefined)
  assert.deepEqual(c.dailySlicePackages, [{ name: '', remain: 3.11, expiresAt: now + 3600000 }])
  assert.throws(() => p.wbPackageCredits(cn, [{ CapacitySize: 8 }], [], now), /套餐数据/)
})

test('international same-code expiry batches retain separate grant instances', async () => {
  const p = await boot(ai, async () => apiResponse({}))
  const batch = { PackageCode: 'same-code', CapacityUnit: 'credits', DeductionEndTime: now + 3600000, CapacityRemain: 31 }
  const first = { ...batch, AccountId: 'grant-a', DeductionStartTime: now - 3600000 }
  const second = { ...batch, AccountId: 'grant-b', DeductionStartTime: now - 1800000, CapacityRemain: 17 }
  const result = p.wbPackageCredits(ai, [first, second, first], [], now)
  assert.equal(result.total, 48)
  assert.equal(result.soonest, now + 3600000)
  assert.doesNotMatch(JSON.stringify(result), /grant-a|grant-b|DeductionStartTime/)
})

test('complete cycle summary takes precedence over the visible list, pages cannot duplicate an instance', async () => {
  const p = await boot(cn, async (url, init) => {
    if (url.endsWith(summaryPath)) return apiResponse({ Packages: [{ ...summary[0], CycleTotalCapacity: '8863', CycleRemainCapacity: '397.79' }] })
    if (url.endsWith(paidPath)) return rows()
    const page = JSON.parse(init.body).PageNumber
    return apiResponse({ Accounts: page === 1 ? Array(200).fill(base) : [point, point], TotalCount: 202 })
  })
  const c = await p.wbFetchCredits(cn)
  assert.equal(c.total, 397.79)
  assert.equal(c.resourcePointsRemain, 15000)
  assert.equal(c.dailySlicePackages, undefined)
  assert.deepEqual(p.requests.filter(r => r.url.endsWith(freePath)).map(r => JSON.parse(r.init.body).PageNumber), [1, 2])
})

test('only an explicit personal billing flag sets the tier. A missing field never implies the free tier', async () => {
  let tier = { IsPaidUser: true, SubscriptionPackageName: 'Pro' }
  const p = await boot(cn, async url => url.endsWith(summaryPath) ? apiResponse({ Packages: summary, ...tier }) : rows(base, daily))
  await p.wbFetchCredits(cn)
  assert.deepEqual((await snapshot(p)).tier, { paid: true, package: 'Pro' })
  tier = { SubscriptionPackageName: 'Free' }
  await p.wbFetchCredits(cn)
  assert.deepEqual((await snapshot(p)).tier, { paid: true, package: 'Pro' })
  tier = { IsPaidUser: false, SubscriptionPackageName: 'Free' }
  await p.wbFetchCredits(cn)
  assert.deepEqual((await snapshot(p)).tier, { paid: false, package: 'Free' })
})

for (const status of [307, 401, 403, 429]) test('billing ' + status + ' never leaks a credential to another origin or replaces a balance', async () => {
  const a = { ...cn, credits: { total: 85, at: now - 1000 } }
  const p = await boot(a, async () => ({ ...apiError(status, { msg: 'private-meter-text' }), headers: { location: intl + meter } }))
  await assert.rejects(p.wbFetchCredits(a))
  assert.deepEqual(p.requests.map(r => r.url), [billing + summaryPath])
  assert.equal(p.requests[0].init.redirect, 'manual')
  assert.deepEqual((await snapshot(p)).credits, a.credits)
  assert.doesNotMatch(JSON.stringify([p.posted, p.logs]), /private-meter-/)
})

for (const a of [cn, ai]) test('check-in status, submission and balance stay on their designated hosts for ' + a.site, async () => {
  let done = false
  const p = await boot(a, async url => {
    if (url.endsWith('/checkin-activity-status')) return apiResponse({ active: true, today_checked_in: done })
    if (url.endsWith('/daily-checkin')) { done = true; return apiResponse({ credit: 3 }) }
    if (url.endsWith(meter)) return rows(base)
    return apiResponse({})
  })
  await p.exports.checkin({})
  const read = (a === cn ? chat : intl) + '/v2/billing/meter/checkin-activity-status'
  const write = (a === cn ? billing : intl) + '/v2/billing/meter/daily-checkin'
  assert.deepEqual(p.requests.slice(0, 2).map(r => [r.url, r.init.method, r.init.body]), [[read, 'POST', '{}'], [write, 'POST', '{}']])
  assert.equal(p.requests.filter(r => r.url === write).length, 1)
  assert.ok(p.requests.some(r => r.url === (a === cn ? billing : intl) + meter))
  assert.ok(p.requests.every(r => r.init.redirect === 'manual'))
  assert.equal((await snapshot(p)).checkin.outcome, 'claimed')
})

test('an enterprise ID present only in the issued JWT precludes all personal tasks', async () => {
  const a = { ...cn, access: fakeJwt({ sub: cn.uid, enterprise_id: 'sandbox-enterprise' }) }
  const p = await boot(a, async () => apiResponse({ limitNum: 1000, credit: 200 }))
  await p.sendFromPanel({ type: 'account.refresh', id: a.id })
  await p.exports.checkin({})
  assert.deepEqual(p.requests.map(r => r.url), [billing + '/billing/meter/get-enterprise-user-usage'])
  assert.equal(p.requests[0].init.headers['X-Enterprise-Id'], 'sandbox-enterprise')
  assert.equal((await snapshot(p)).credits.total, 800)
})
