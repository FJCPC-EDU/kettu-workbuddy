// Personal resource meters. Protocol and fixtures based on niyouqianma/workbuddy2api-hub
// v2.9.5 / v2.9.6, backend/wb_accounts.py (MIT, Copyright (c) 2026).
'use strict'

const WB_SLICE_LIMIT = 24

// Meter precision is two decimals. Request usage has its own six-decimal ledger.
function wbMeterRound(n) {
  if (!Number.isFinite(n * 100)) throw wbErr('积分数值异常')
  return Math.round(n * 100) / 100
}

function wbCreditTime(value) {
  if (!value) return 0
  const s = String(value).trim()
  if (/^\d+(?:\.\d+)?$/.test(s)) return wbAuthTime(s)
  // Unzoned meter dates are Beijing wall time, including when Kettu runs abroad.
  if (/^\d{4}-\d\d-\d\d$/.test(s)) return wbBeijingMs(s + ' 00:00:00')
  return /(?:Z|[+-]\d\d:?\d\d)$/i.test(s) ? wbAuthTime(s) : wbBeijingMs(s)
}

function wbCreditUnit(row) {
  return (String(row.CapacityUnit || '').trim() || String(row.OriginUnit || '').trim()).toLowerCase()
}

function wbCreditAmount(...values) {
  let supplied = false
  for (const value of values) {
    if (value == null || value === '') continue
    supplied = true
    const n = wbMeterNum(value)
    if (n >= 0) return n
  }
  return supplied ? null : undefined
}

function wbPackageRemain(row, slice) {
  const amount = key => slice
    ? wbCreditAmount(row['SliceCapacity' + key + 'Precise'], row['SliceCapacity' + key], row[(key === 'Size' ? 'Total' : key) + 'Capacity'], row['Capacity' + key])
    : wbCreditAmount(row['CycleCapacity' + key + 'Precise'], row['CycleCapacity' + key], row['Capacity' + key + 'Precise'], row['Capacity' + key], row['Cycle' + (key === 'Size' ? 'Total' : key) + 'Capacity'])
  const left = amount('Remain')
  if (left !== undefined) return left ?? 0
  const size = amount('Size'), used = amount('Used')
  // An invalid usage observation cannot imply that the entire size is free.
  if (size === null || used === null) return 0
  return size !== undefined && used !== undefined ? Math.max(0, size - used) : undefined
}

function wbCurrentSlice(row, now) {
  if (!Array.isArray(row.SlicePeriodUsageDetails)) return null
  for (const period of row.SlicePeriodUsageDetails) {
    if (!period || typeof period !== 'object') continue
    const start = wbCreditTime(period.SliceStartTime || period.BeginTime || period.StartTime)
    const end = wbCreditTime(period.SliceEndTime || period.EndTime || period.SliceExpireTime)
    if (start > now || (end && end <= now)) continue
    return { remain: wbPackageRemain(period, true), end }
  }
  return null
}

function wbCreditPackageRows(rows) {
  const seen = new Set()
  return rows.filter(row => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw wbErr('积分接口返回了无法解析的套餐数据')
    const id = row.AccountId == null ? '' : String(row.AccountId).trim()
    // Two instances may share a PackageCode. Never deduplicate by name or code.
    if (!id) return true
    if (seen.has(id)) return false
    seen.add(id)
    return true
  })
}

function wbPackageEnd(row) {
  return wbCreditTime(row.DeductionEndTime) || wbCreditTime(row.CycleEndTime) || wbCreditTime(row.ExpiredTime)
}

function wbActivePackage(row, end, now) {
  return (!end || end > now) && (row.Status == null || Number(row.Status) === 0) && !row.IsExpired &&
    wbCreditTime(row.DeductionStartTime || row.CycleStartTime) <= now
}

// Only publish scalars and bounded slice labels. Neither raw packages nor their
// account IDs, attributes or usage histories are persisted alongside a balance.
function wbPackageCredits(account, rows, summary, now) {
  const details = wbCreditPackageRows(rows)
  const groups = wbCreditPackageRows(summary)
  const units = new Map()
  for (const row of groups.concat(details)) {
    const unit = wbCreditUnit(row)
    if (row.PackageCode && unit) units.set(row.PackageCode, unit)
  }
  let total = 0, soonest = 0, points = 0, hasPoints = false
  let summaryComplete = true, summarySize = 0, summaryRemain = 0
  const summarized = new Set(groups.map(row => row.PackageCode))
  const daily = []
  for (const row of details) {
    const unit = wbCreditUnit(row) || units.get(row.PackageCode) || 'credits'
    const point = /^points?$/.test(unit)
    if (!point && !/^credits?$/.test(unit)) continue
    const end = wbPackageEnd(row)
    if (!wbActivePackage(row, end, now)) {
      if (!point && wbPackageRemain(row) > 0) summaryComplete = false
      continue
    }
    const sliced = Number(row.CapacityType) === 4
    const slice = sliced ? wbCurrentSlice(row, now) : null
    let remain = wbPackageRemain(row)
    if (sliced && !slice && row.SlicePeriodUsageDetails?.length && !remain) continue
    // Some daily packs have zero cycle counters and expose all quantities on
    // the current slice. Its balance substitutes for those empty counters.
    if (slice?.remain !== undefined && (remain === undefined || (!remain && !(wbMeterNum(row.CycleCapacitySize, row.CapacitySize) > 0)))) {
      remain = slice.remain
    }
    if (remain === undefined) {
      if (point) continue
      throw wbErr('积分接口返回了无法解析的套餐数据（缺少额度或用量）')
    }
    if (point) {
      hasPoints = true
      points += remain
      continue
    }
    if (remain && row.PackageCode && !summarized.has(row.PackageCode)) summaryComplete = false
    total += remain
    const expiry = end || slice?.end
    if (remain > 0 && expiry && expiry <= now + WB_FAR_FUTURE && (!soonest || expiry < soonest)) soonest = expiry
    if (sliced) {
      const name = typeof row.PackageName === 'string' ? wbTaskText(row.PackageName, account).slice(0, 80) : ''
      daily.push({ name, remain: wbMeterRound(slice?.remain ?? remain), expiresAt: slice?.end || end || null })
    }
  }
  // The official cycle balance can cover instances missing from the lists. It
  // replaces their sum only when complete and never adds a second observation.
  for (const row of groups) {
    const unit = wbCreditUnit(row) || units.get(row.PackageCode) || 'credits'
    if (!/^credits?$/.test(unit) || !wbActivePackage(row, wbPackageEnd(row), now)) continue
    const size = wbMeterNum(row.CycleTotalCapacity), remain = wbMeterNum(row.CycleRemainCapacity)
    if (!(size >= 0 && remain >= 0 && remain <= size)) { summaryComplete = false; break }
    summarySize += size
    summaryRemain += remain
  }
  if (summaryComplete && summarySize > 0) total = summaryRemain
  const credits = { total: wbMeterRound(total), soonest: total > 0 ? soonest : 0, source: 'personal-packages', at: now }
  if (hasPoints) credits.resourcePointsRemain = wbMeterRound(points)
  if (daily.length) credits.dailySlicePackages = daily.sort((a, b) => (a.expiresAt || Infinity) - (b.expiresAt || Infinity)).slice(0, WB_SLICE_LIMIT)
  return credits
}

async function wbPackagePages(account, path, params, pageSize) {
  const rows = []
  for (let page = 1; page <= 10; page++) {
    const raw = await wbBillingRequest(account, wbSite(account.site).billing, path, { ...params, PageNumber: page, PageSize: pageSize })
    const data = raw?.Response?.Data || raw
    const batch = Array.isArray(data?.Accounts) ? data.Accounts : data?.TotalCount === 0 ? [] : null
    if (!batch) throw wbErr('积分接口缺少 Accounts 列表', { missingPackages: true })
    rows.push(...batch)
    const count = wbMeterNum(data.TotalCount)
    if (count === undefined ? batch.length < pageSize : rows.length >= count) return rows
    if (!batch.length) break
  }
  throw wbErr('积分包列表不完整，请稍后刷新')
}

async function wbPersonalCredits(account, site, now) {
  let tier
  if (!site.ai) {
    try {
      const raw = await wbBillingRequest(account, site.billing, '/billing/meter/get-user-resource-summary', {})
      const data = raw?.Response?.Data || raw
      // Do not infer a subscription from a balance, a model name or a trial.
      if (typeof data?.IsPaidUser === 'boolean') {
        tier = { paid: data.IsPaidUser, package: wbCatalogLabel(data.SubscriptionPackageName, account).trim().slice(0, 60) }
      }
      const summary = Array.isArray(data?.Packages) ? data.Packages : []
      const codes = [...new Set(summary.map(p => p?.PackageCode).filter(c => typeof c === 'string' && c))]
      if (codes.length) {
        const free = await wbPackagePages(account, '/billing/meter/get-user-resource-free-packages', { PackageCodes: codes, Status: [0, 1, 2, 3] }, 200)
        const paid = await wbPackagePages(account, '/billing/meter/get-user-resource-paid-packages', { PackageCodes: codes, Status: [0, 3], NeedRenewInfo: true }, 200)
        return { credits: wbPackageCredits(account, free.concat(paid), summary, now), tier }
      }
    } catch (e) {
      // A billing refusal or rate limit must not trigger a second endpoint.
      if (e.billingAuthRefusal || e.signInGone || e.renewalFailed || e.notSent || e.network || e.redirect || e.restricted) throw e
      if (!e.missingPackages && ![404, 405, 500, 502, 503, 504].includes(e.status)) throw e
    }
  }
  const body = {
    ProductCode: 'p_tcaca', Status: [0, 3],
    PackageEndTimeRangeBegin: new Date(now + WB_BJ_MS).toISOString().slice(0, 19).replace('T', ' '),
    PackageEndTimeRangeEnd: '2036-01-01 00:00:00',
  }
  const rows = await wbPackagePages(account, '/v2/billing/meter/get-user-resource', body, 100)
  return { credits: wbPackageCredits(account, rows, [], now), tier }
}
