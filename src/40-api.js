// kettu-workbuddy — WorkBuddy API operations: check-in, credits, streak, model
// catalogue and report helper. Check-in follows the official magpie-community
// WorkBuddy plugin (checkinOf); credits follow magpie-workbuddy-plus board.mjs.

'use strict'

const WB_CHECKIN_BLOCKED = /blocked for security/i
const WB_FAR_FUTURE = 730 * 86400000

function wbMeterNum() {
  for (let i = 0; i < arguments.length; i++) {
    const v = arguments[i]
    if ((typeof v === 'number' || (typeof v === 'string' && v.trim() !== '')) && Number.isFinite(Number(v))) return Number(v)
  }
  return undefined
}

async function wbSaveCheckin(account, record) {
  const latest = (await wbLoadAccount(account.id)) || account
  latest.checkin = record
  if (record.streak) latest.streak = Object.assign({}, latest.streak || {}, { days: record.streak, at: record.at })
  latest.updatedAt = Date.now()
  await wbStoreSet('account:' + latest.id, latest)
  return record
}

/** Daily check-in for one account: read the activity status, then claim when unchecked. */
async function wbCheckin(account) {
  const site = wbSite(account.site)
  const day = wbDay()
  const mk = (outcome, extra) => Object.assign({ day: day, outcome: outcome, at: Date.now() }, extra || {})
  let status
  try {
    status = await wbMeter(account, '/v2/billing/meter/checkin-activity-status', {})
  } catch (e) {
    if (Number(e.code) === 1001) return await wbSaveCheckin(account, mk('done'))
    if (!wbDropped(e)) {
      const message = wbScrubText(e.message || String(e), account)
      await wbLog('签到失败：' + message, 'error', account)
      return await wbSaveCheckin(account, mk('failed', { message: message }))
    }
    throw e
  }
  if (!status || status.active !== true) {
    const record = await wbSaveCheckin(account, mk('inactive'))
    await wbLog('签到：当前没有签到活动', 'info', account)
    return record
  }
  const checked = status.today_checked_in !== undefined ? status.today_checked_in : status.todayCheckedIn
  if (checked === true) {
    const raw = Number(status.today_credit !== undefined ? status.today_credit : status.daily_credit)
    const streak = Number(status.streak_days) || 0
    const record = await wbSaveCheckin(account, mk('done', { credit: Number.isFinite(raw) && raw > 0 ? raw : 0, streak: streak }))
    await wbLog('今日已签到' + (record.credit ? '（+' + record.credit + ' 积分）' : ''), 'ok', account)
    return record
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const got = await wbMeter(account, '/v2/billing/meter/daily-checkin', {})
      const credit = Number(got && got.credit)
      const streak = Number(got && got.streak_days)
      const record = await wbSaveCheckin(
        account,
        mk('claimed', {
          credit: Number.isFinite(credit) && credit > 0 ? credit : 0,
          streak: Number.isFinite(streak) && streak > 0 ? streak : 0,
          message: got && got.message ? wbScrubText(got.message, account) : '',
        }),
      )
      await wbLog('签到成功' + (record.credit ? '，+' + record.credit + ' 积分' : '') + (record.streak ? '，连续 ' + record.streak + ' 天' : ''), 'ok', account)
      return record
    } catch (e) {
      const code = Number(e.code)
      if (code === 1001) return await wbSaveCheckin(account, mk('done'))
      if (code === 1002) return await wbSaveCheckin(account, mk('ineligible', { message: wbScrubText(e.message || '', account) }))
      if (code === 1003) return await wbSaveCheckin(account, mk('inactive', { message: wbScrubText(e.message || '', account) }))
      if (e.status === 401) {
        // The check-in takes the app's own session; a refusal here is not a failure of the sign-in.
        let usable = false
        try {
          await wbMeter(account, '/billing/meter/get-user-resource-summary', {})
          usable = true
        } catch (err) {
          usable = false
        }
        if (usable) return await wbSaveCheckin(account, mk('ineligible', { message: site.name + ' 的签到需要在官方客户端内完成' }))
        throw e
      }
      const said = String(e.said || e.message || '')
      const blocked = WB_CHECKIN_BLOCKED.test(said)
      const transient = (e.status >= 500 || code === 10000) && !blocked && !e.network
      if (transient && attempt < 2) {
        await wbSleep(attempt === 0 ? 1000 : 2000)
        continue
      }
      if (e.network || wbDropped(e)) throw e
      const message = wbScrubText(e.message || said, account)
      await wbLog('签到失败：' + message, 'error', account)
      return await wbSaveCheckin(account, mk('failed', { message: message }))
    }
  }
  return await wbSaveCheckin(account, mk('failed', { message: '签到重试后仍失败' }))
}

/** Read-only check-in status, used by the account refresh. */
async function wbCheckinStatus(account) {
  const s = await wbMeter(account, '/v2/billing/meter/checkin-activity-status', {})
  const checked = s && (s.today_checked_in !== undefined ? s.today_checked_in : s.todayCheckedIn)
  return {
    active: !!(s && s.active === true),
    checked: checked === true,
    credit: Number(s && s.today_credit) || 0,
    streak: Number(s && s.streak_days) || 0,
    at: Date.now(),
  }
}

/** Credit balance of an account (personal packages, or the enterprise monthly allowance). */
async function wbFetchCredits(account) {
  const site = wbSite(account.site)
  const now = Date.now()
  let credits = null
  if (account.enterpriseId) {
    try {
      const u = await wbBillingRequest(account, site.billing, '/billing/meter/get-enterprise-user-usage', {})
      const limit = Number(u && u.limitNum) || 0
      if (limit > 0) {
        const used = Number(u && u.credit) || 0
        credits = {
          total: Math.round(Math.max(0, limit - used) * 100) / 100,
          limit: Math.round(limit * 100) / 100,
          used: Math.round(used * 100) / 100,
          resets: wbBeijingMs(u && u.cycleResetTime),
          enterprise: true,
          at: now,
        }
      }
    } catch (e) {
      // Fall through to the personal packages read.
    }
  }
  if (!credits) {
    let data = null
    let lastErr = null
    const attempts = [
      { base: site.billing, path: '/billing/meter/get-user-resource' },
      { base: site.endpoint, path: '/v2/billing/meter/get-user-resource' },
    ]
    for (const attempt of attempts) {
      try {
        data = await wbBillingRequest(account, attempt.base, attempt.path, {})
        lastErr = null
        break
      } catch (e) {
        lastErr = e
        if (wbDropped(e)) break
      }
    }
    if (lastErr) throw lastErr
    const found = (data && data.Response && data.Response.Data) || data || {}
    const rows = Array.isArray(found.Accounts) ? found.Accounts : found.TotalCount === 0 ? [] : null
    if (!rows) throw wbErr('积分接口缺少 Accounts 列表')
    let total = 0
    let soonest = 0
    for (const a of rows) {
      if (!a || typeof a !== 'object') continue
      const unit = (String(a.CapacityUnit || a.OriginUnit || '').trim() || '').toLowerCase()
      if (unit && unit !== 'credit' && unit !== 'credits') continue
      let left = wbMeterNum(a.CycleCapacityRemainPrecise, a.CycleCapacityRemain, a.CapacityRemainPrecise, a.CapacityRemain)
      if (left === undefined) {
        const size = wbMeterNum(a.CycleCapacitySizePrecise, a.CycleCapacitySize, a.CapacitySizePrecise, a.CapacitySize) || 0
        const used = wbMeterNum(a.CycleCapacityUsedPrecise, a.CycleCapacityUsed, a.CapacityUsedPrecise, a.CapacityUsed) || 0
        left = Math.max(0, size - used)
      }
      if (!(left > 0)) continue
      const end = wbBeijingMs(a.CycleEndTime) || wbBeijingMs(a.ExpiredTime) || Number(a.DeductionEndTime) || 0
      if (end && end <= now) continue
      total += left
      if (end && end <= now + WB_FAR_FUTURE && (!soonest || end < soonest)) soonest = end
    }
    credits = { total: Math.round(total * 100) / 100, soonest: soonest, at: now }
  }
  const latest = (await wbLoadAccount(account.id)) || account
  latest.credits = credits
  latest.updatedAt = now
  latest.lastError = ''
  await wbStoreSet('account:' + latest.id, latest)
  return credits
}

/** Login streak and today's activity, as the growth center shows them. */
async function wbFetchStreak(account) {
  const s = await wbGet(account, '/activity/growth/streak')
  let active = false
  try {
    const heat = await wbGet(account, '/activity/growth/heatmap')
    active = !!(heat && heat.today && heat.today.is_active)
  } catch (e) {
    // The streak alone is still useful.
  }
  const streak = {
    days: Number(s && s.streak && s.streak.days) || 0,
    nextTier: s && s.streak ? String(s.streak.next_tier || '') : '',
    remaining: Number(s && s.streak && s.streak.next_tier_remaining) || 0,
    makeup: Number(s && s.makeup_cards && s.makeup_cards.balance) || 0,
    active: active,
    at: Date.now(),
  }
  const latest = (await wbLoadAccount(account.id)) || account
  latest.streak = streak
  await wbStoreSet('account:' + latest.id, latest)
  return streak
}

/** Reads the signed-in account's product config and returns the CLI agent's models for Kettu's provider. */
function wbCatalogFromConfig(cfg) {
  const agents = Array.isArray(cfg && cfg.agents) ? cfg.agents : []
  const cli = agents.find((a) => a && a.name === 'cli')
  const ids = cli && Array.isArray(cli.models) ? cli.models.filter((x) => typeof x === 'string' && x) : []
  const details = Array.isArray(cfg && cfg.models) ? cfg.models : []
  const out = []
  for (const id of ids) {
    if (out.some((m) => m.id === id)) continue
    const d = details.find((m) => m && m.id === id) || {}
    const row = { id: id }
    if (d.name) row.name = String(d.name).slice(0, 120)
    const ctx = Number(d.maxInputTokens)
    if (ctx > 0 && ctx <= 100000000) row.contextWindow = ctx
    const maxOut = Number(d.maxOutputTokens)
    if (maxOut > 0 && maxOut <= 100000000) row.maxOutputTokens = maxOut
    if (d.reasoning) row.reasoning = true
    out.push(row)
    if (out.length >= 80) break
  }
  return out
}

async function wbModelCatalog(account) {
  const site = wbSite(account.site)
  const cfg = await wbGet(account, '/v3/config', { base: site.endpoint })
  return wbCatalogFromConfig(cfg)
}

/** What to send to /v2/report when a channel names the client that reports (see wbChannel). */
async function wbReport(account, events, via, salt) {
  if (!via) return await wbPost(account, '/v2/report', events)
  const channel = await wbChannel(via, account, salt || '')
  if (!channel) return await wbPost(account, '/v2/report', events)
  const stamped = events.map((e) => Object.assign({}, channel.stamp, e))
  return await wbPost(account, '/v2/report', stamped, { channel: via, salt: salt || '' })
}
