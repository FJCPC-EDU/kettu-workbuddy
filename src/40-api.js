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
      // A security block stands for the day: automatic runs skip it (magpie checkinOf outcome "blocked").
      if (blocked) {
        await wbLog('签到被安全检查拦截，今天不再自动重试：' + message, 'warn', account)
        return await wbSaveCheckin(account, mk('blocked', { message: message }))
      }
      await wbLog('签到失败：' + message, 'error', account)
      return await wbSaveCheckin(account, mk('failed', { message: message }))
    }
  }
  return await wbSaveCheckin(account, mk('failed', { message: '签到重试后仍失败' }))
}

/** Read-only check-in status, used by the account refresh. */
async function wbCheckinStatus(account) {
  if (wbIsKeyAccount(account)) return { active: false, checked: false, credit: 0, streak: 0, at: Date.now() }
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
  // An API key's credits are unknown: WorkBuddy's own client reads none with a key.
  if (wbIsKeyAccount(account)) {
    const latestKey = (await wbLoadAccount(account.id)) || account
    latestKey.credits = null
    latestKey.updatedAt = now
    await wbStoreSet('account:' + latestKey.id, latestKey)
    return null
  }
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
    let parsed = 0
    for (const a of rows) {
      if (!a || typeof a !== 'object') continue
      const unit = (String(a.CapacityUnit || a.OriginUnit || '').trim() || '').toLowerCase()
      if (unit && unit !== 'credit' && unit !== 'credits') continue
      let left = wbMeterNum(a.CycleCapacityRemainPrecise, a.CycleCapacityRemain, a.CapacityRemainPrecise, a.CapacityRemain)
      if (left === undefined) {
        const size = wbMeterNum(a.CycleCapacitySizePrecise, a.CycleCapacitySize, a.CapacitySizePrecise, a.CapacitySize)
        const used = wbMeterNum(a.CycleCapacityUsedPrecise, a.CycleCapacityUsed, a.CapacityUsedPrecise, a.CapacityUsed)
        if (size === undefined && used === undefined) continue
        left = Math.max(0, (size || 0) - (used || 0))
      }
      parsed++
      if (!(left > 0)) continue
      const end = wbBeijingMs(a.CycleEndTime) || wbBeijingMs(a.ExpiredTime) || Number(a.DeductionEndTime) || 0
      if (end && end <= now) continue
      total += left
      if (end && end <= now + WB_FAR_FUTURE && (!soonest || end < soonest)) soonest = end
    }
    // An explicit empty package list is a real zero balance. When rows exist but none of them
    // carries a readable balance field the read failed: never overwrite a valid balance with 0.
    if (rows.length > 0 && parsed === 0) throw wbErr('积分接口返回了无法解析的套餐数据')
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
async function wbFetchStreak(account, opts) {
  // Background refreshes pass noRetry so a rate-limited account never stalls the hourly tick.
  const requestOpts = opts && opts.noRetry ? { noRetry: true } : undefined
  const s = await wbGet(account, '/activity/growth/streak', requestOpts)
  let active = false
  try {
    const heat = await wbGet(account, '/activity/growth/heatmap', requestOpts)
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

// ---- model catalogue metadata -----------------------------------------------
// /v3/config carries each model's credit multiplier (`credits: "x0.11"`), context,
// description, `tags: ["badge:new:..."]` and a `modelPromotions` list with daily or
// dated schedules. Rows keep that metadata so the panel can group models by developer
// and show live badges (新 / 限时 / 免费) the way WorkBuddy's own picker does.

// "x0.11", "0.50x", "0.34 credits", "0" are rates; "" (Auto) floats with the task.
function wbCreditsRate(credits) {
  const s = String(credits === undefined || credits === null ? '' : credits)
    .trim()
    .toLowerCase()
    .replace(/\s+credits?$/, '')
    .replace(/^x+|x+$/g, '')
  if (s === '') return null
  const n = Number(s)
  return Number.isFinite(n) && n >= 0 ? n : null
}

/** Developer key of a model, from its id or display name. */
function wbDevOf(id, name) {
  const s = (String(id || '') + ' ' + String(name || '')).toLowerCase()
  if (/deepseek/.test(s)) return 'deepseek'
  if (/qwen/.test(s)) return 'qwen'
  if (/kimi|moonshot/.test(s)) return 'moonshot'
  if (/\bglm|zhipu|chatglm/.test(s)) return 'zhipu'
  if (/minimax/.test(s)) return 'minimax'
  if (/mimo|xiaomi/.test(s)) return 'xiaomi'
  if (/\bstep[- .]?\d|stepfun/.test(s)) return 'stepfun'
  if (/^gpt|openai|\bo[134]\b/.test(s)) return 'openai'
  if (/gemini/.test(s)) return 'google'
  if (/grok/.test(s)) return 'xai'
  if (/claude/.test(s)) return 'anthropic'
  return 'other'
}

function wbNormKey(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
}

/** Friendly display title: "DeepSeek-V4.1-Flash" → "DeepSeek V4.1 Flash", "GLM-5.4" stays. */
function wbPrettyModelName(name, id) {
  let s = String(name || id || '')
  if (/^deepseek/i.test(s) || /^kimi/i.test(s) || /^qwen/i.test(s) || /^step[- ]/i.test(s)) s = s.replace(/-/g, ' ')
  else if (/^space[- ]?bunny$/i.test(s)) s = 'Space Bunny'
  return s.replace(/\s+/g, ' ').trim()
}

function wbHhmm(raw) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(raw || '').trim())
  if (!m) return ''
  const h = Number(m[1])
  const mi = Number(m[2])
  return h <= 23 && mi <= 59 ? wbPad2(h) + ':' + wbPad2(mi) : ''
}

function wbMinutesOf(clock) {
  const m = /^(\d{2}):(\d{2})$/.exec(String(clock || ''))
  return m ? Number(m[1]) * 60 + Number(m[2]) : -1
}

function wbPromoHours(daily) {
  const parts = []
  for (const range of Array.isArray(daily) ? daily : []) {
    if (!range) continue
    const start = wbHhmm(range.start)
    const end = wbHhmm(range.end)
    if (start && end) parts.push(start + '–' + end)
  }
  return parts.join('、')
}

/** True when a promotion schedule (dated range + Beijing daily windows) covers `now`. */
function wbPromoScheduleLive(schedule, now) {
  const at = now === undefined ? Date.now() : now
  const sched = schedule && typeof schedule === 'object' ? schedule : {}
  const from = sched.validFrom ? Date.parse(sched.validFrom) : NaN
  const until = sched.validUntil ? Date.parse(sched.validUntil) : NaN
  if (Number.isFinite(from) && at < from) return false
  if (Number.isFinite(until) && at >= until) return false
  const daily = Array.isArray(sched.daily) ? sched.daily : []
  if (!daily.length) return true
  const d = new Date(at + WB_BJ_MS)
  const clock = d.getUTCHours() * 60 + d.getUTCMinutes()
  for (const range of daily) {
    if (!range) continue
    const start = wbMinutesOf(wbHhmm(range.start))
    const end = wbMinutesOf(wbHhmm(range.end))
    if (start < 0 || end < 0) continue
    if (start <= end ? clock >= start && clock <= end : clock >= start || clock <= end) return true
  }
  return false
}

/** Promotion records of /v3/config keyed by model id (raw, schedules intact). */
function wbModelPromos(cfg) {
  const byModel = {}
  const list = Array.isArray(cfg && cfg.modelPromotions) ? cfg.modelPromotions : []
  for (const p of list) {
    if (!p || typeof p !== 'object' || p.enabled === false) continue
    const ids = Array.isArray(p.modelIds) ? p.modelIds : []
    if (!ids.length) continue
    const discount = p.discount && typeof p.discount === 'object' ? p.discount : null
    const factor = discount && discount.factor !== undefined && discount.factor !== null ? Number(discount.factor) : null
    const discounted = discount ? wbCreditsRate(discount.discountedCredits) : null
    const promo = {
      label: p.badge ? String(p.badge.label || p.badge.labelEn || '') : '',
      labelEn: p.badge ? String(p.badge.labelEn || '') : '',
      note: p.hover ? String(p.hover.textZh || p.hover.textEn || '').slice(0, 240) : '',
      noteEn: p.hover ? String(p.hover.textEn || '').slice(0, 240) : '',
      factor: factor !== null && Number.isFinite(factor) ? factor : null,
      discounted: discounted,
      schedule: p.schedule && typeof p.schedule === 'object' ? { validFrom: p.schedule.validFrom, validUntil: p.schedule.validUntil, daily: p.schedule.daily } : null,
    }
    for (const id of ids) {
      if (typeof id !== 'string' || !id) continue
      if (!byModel[id]) byModel[id] = []
      byModel[id].push(promo)
    }
  }
  return byModel
}

/** The promotion in effect at `now` that really discounts (not a badge-only reminder). */
function wbLivePromoOf(promos, now) {
  let best = null
  for (const p of Array.isArray(promos) ? promos : []) {
    if (!wbPromoScheduleLive(p.schedule, now)) continue
    const told = p.factor === null && p.discounted === null ? /(\d+(?:\.\d+)?)\s*折/.exec(p.note || '') : null
    const noteFactor = told ? Math.min(1, Math.max(0, Number(told[1]) / 10)) : null
    const free = p.factor === 0 || p.discounted === 0
    const discounting = p.factor !== null || p.discounted !== null || noteFactor !== null
    if (!discounting) continue
    const entry = {
      label: p.label || '',
      labelEn: p.labelEn || '',
      note: p.note || '',
      noteEn: p.noteEn || '',
      free: free,
      factor: p.factor !== null ? p.factor : noteFactor,
      hours: wbPromoHours(p.schedule && p.schedule.daily),
      until: p.schedule && p.schedule.validUntil ? Date.parse(p.schedule.validUntil) || 0 : 0,
    }
    const better =
      !best ||
      (entry.free && !best.free) ||
      (entry.factor !== null && best.factor === null)
    if (better) best = entry
  }
  return best
}

function wbCatalogRow(raw) {
  const id = String(raw.id || '')
  const name = String(raw.name || id)
  const row = {
    id: id,
    name: name,
    title: wbPrettyModelName(name, id),
    sub: '',
    dev: wbDevOf(id, name),
    rate: typeof raw.rate === 'number' && Number.isFinite(raw.rate) ? raw.rate : null,
    contextWindow: Number(raw.contextWindow) || 0,
    desc: raw.desc ? String(raw.desc).slice(0, 280) : '',
    isNew: !!raw.isNew,
    promos: Array.isArray(raw.promos) ? raw.promos : [],
  }
  if (Number(raw.maxOutputTokens) > 0) row.maxOutputTokens = Number(raw.maxOutputTokens)
  if (raw.reasoning) row.reasoning = true
  if (Array.isArray(raw.efforts) && raw.efforts.length) row.efforts = raw.efforts.slice(0, 12)
  if (typeof raw.defaultEffort === 'string' && raw.defaultEffort) row.defaultEffort = raw.defaultEffort
  if (raw.images === true) row.images = true
  if (raw.custom === true) row.custom = true
  return row
}

/** Tidy display titles: duplicate names get "(SUFFIX)" and opaque names carry their id. */
function wbFinishCatalog(rows) {
  const byTitle = {}
  for (const row of rows) {
    const key = row.title.toLowerCase()
    if (!byTitle[key]) byTitle[key] = []
    byTitle[key].push(row)
  }
  const suffixed = []
  for (const key of Object.keys(byTitle)) {
    const group = byTitle[key]
    if (group.length < 2) continue
    let base = null
    for (const row of group) {
      if (group.every((other) => other === row || other.id.indexOf(row.id + '-') === 0)) {
        base = row
        break
      }
    }
    if (!base) base = group[0]
    for (const row of group) {
      if (row === base) continue
      if (row.id.indexOf(base.id + '-') === 0) {
        row.title = base.title + ' (' + row.id.slice(base.id.length + 1).replace(/[-_]+/g, ' ').toUpperCase() + ')'
        row.sub = ''
        suffixed.push(row.id)
      }
    }
  }
  for (const row of rows) {
    if (suffixed.indexOf(row.id) >= 0) continue
    // "Hy4" / hy4std, "极致" / deep-model, "Kimi K3" / kimi-k3-1: show the id when the title does not name it.
    if (wbNormKey(row.title).indexOf(wbNormKey(row.id)) < 0) row.sub = row.id
  }
  return rows
}

// Reasoning levels a config model takes (magpie effortsOf): supportedEfforts as listed, else
// low/high/max for a reasoning model that only names its default.
const WB_EFFORT_ORDER = ['none', 'low', 'medium', 'high', 'xhigh', 'max']
const WB_OFF_TAKEN = ['deepseek-v4.1-flash', 'deepseek-v4.1-flash-sg']
function wbEffortsOf(d, siteId) {
  const r = d && d.reasoning && typeof d.reasoning === 'object' ? d.reasoning : {}
  let levels = []
  if (Array.isArray(r.supportedEfforts) && r.supportedEfforts.length) {
    levels = r.supportedEfforts.filter((x) => typeof x === 'string' && x)
    if (siteId === 'workbuddy' && /^claude-/i.test(String(d.id || '')) && levels.indexOf('max') < 0) levels.push('max')
  } else if (d && d.supportsReasoning === true) {
    levels = ['low', 'high', 'max']
    if (typeof r.effort === 'string' && WB_EFFORT_ORDER.indexOf(r.effort) >= 0) levels.push(r.effort)
  }
  if (!levels.length) return []
  const ordered = WB_EFFORT_ORDER.filter((x) => levels.indexOf(x) >= 0)
  const unsorted = levels.filter((x) => WB_EFFORT_ORDER.indexOf(x) < 0)
  return ordered.concat(unsorted).slice(0, 10)
}
function wbDefaultEffortOf(d, efforts) {
  const r = d && d.reasoning && typeof d.reasoning === 'object' ? d.reasoning : {}
  const own = typeof r.defaultEffort === 'string' ? r.defaultEffort : typeof r.effort === 'string' ? r.effort : ''
  return own && efforts.indexOf(own) >= 0 ? own : ''
}

/**
 * Reads the signed-in account's product config and returns its chat models with metadata.
 * Also appends an enterprise's own `custom:` models carried in the config (magpie liveModels).
 * `opts.custom` (from /console/enterprises/<id>/config/models) is merged when given.
 */
function wbCatalogFromConfig(cfg, opts) {
  const options = opts || {}
  const en = options.lang === 'en'
  const siteId = options.siteId || ''
  const agents = Array.isArray(cfg && cfg.agents) ? cfg.agents : []
  const cli = agents.find((a) => a && a.name === 'cli')
  const ids = cli && Array.isArray(cli.models) ? cli.models.filter((x) => typeof x === 'string' && x) : []
  const details = Array.isArray(cfg && cfg.models) ? cfg.models : []
  const promos = wbModelPromos(cfg)
  const rows = []
  const add = (id, d) => {
    if (rows.some((m) => m.id === id)) return
    const tags = Array.isArray(d.tags) ? d.tags : []
    const ctx = Number(d.maxInputTokens)
    const maxOut = Number(d.maxOutputTokens)
    const efforts = wbEffortsOf(d, siteId)
    const effortOff = !d.onlyReasoning && (d.reasoning && d.reasoning.canDisableThinking !== false || WB_OFF_TAKEN.indexOf(id) >= 0)
    const levels = efforts.length ? (effortOff && efforts.indexOf('none') < 0 ? ['none'].concat(efforts) : efforts) : []
    rows.push(
      wbCatalogRow({
        id: id,
        name: d.name || id,
        rate: wbCreditsRate(d.credits),
        contextWindow: ctx > 0 && ctx <= 100000000 ? ctx : 0,
        maxOutputTokens: maxOut > 0 && maxOut <= 100000000 ? maxOut : 0,
        reasoning: !!d.reasoning || efforts.length > 0,
        desc: en ? d.descriptionEn || d.descriptionZh || '' : d.descriptionZh || d.descriptionEn || '',
        isNew: tags.some((t) => typeof t === 'string' && t.indexOf('badge:new') === 0),
        promos: promos[id] || [],
        efforts: levels,
        defaultEffort: wbDefaultEffortOf(d, efforts),
        images: d.supportsImages === true,
        custom: id.indexOf('custom:') === 0,
      }),
    )
  }
  for (const id of ids) {
    if (rows.length >= 80) break
    add(id, details.find((m) => m && m.id === id) || {})
  }
  // Enterprise custom models the config lists itself (cli present, modelType enterprise).
  if (cli) {
    for (const d of details) {
      if (rows.length >= 90) break
      if (d && typeof d.id === 'string' && d.id.indexOf('custom:') === 0) add(d.id, d)
    }
  }
  // Enterprise custom models from the console endpoint (when supplied).
  if (Array.isArray(options.custom)) {
    for (const d of options.custom) {
      if (rows.length >= 90) break
      if (d && typeof d.id === 'string' && d.id.indexOf('custom:') === 0) {
        const detail = details.find((m) => m && m.id === d.id) || d
        add(d.id, detail)
      }
    }
  }
  return wbFinishCatalog(rows)
}

/**
 * Product-config quota alias pairs: productFeaturesConfig.ModelRateLimitCap.lines names a
 * freeId and its paidId (e.g. deepseek-v4.1-flash / -sg) that share one quota window. Upstream
 * sends no numeric per-model cap there; only the pairing is real data.
 */
function wbModelCapAliasGroups(cfg) {
  const pfc = cfg && typeof cfg === 'object' ? cfg.productFeaturesConfig : null
  if (!pfc || typeof pfc !== 'object') return []
  const cap = pfc.ModelRateLimitCap || pfc.modelRateLimitCap || pfc.model_rate_limit_cap
  const lines = Array.isArray(cap) ? cap : cap && Array.isArray(cap.lines) ? cap.lines : []
  const out = []
  for (const line of lines.slice(0, 100)) {
    if (!line || typeof line !== 'object') continue
    const ids = []
    const add = (v) => { if (typeof v === 'string' && v && ids.indexOf(v) < 0) ids.push(v) }
    add(line.freeId)
    add(line.paidId)
    if (Array.isArray(line.aliases)) for (const a of line.aliases.slice(0, 8)) add(a)
    if (ids.length >= 2) out.push(ids)
  }
  return out
}

/** Media models (image / video) from the same /v3/config payload. */


/** Panel view of one catalogue row at `now`: live 新 / 限时 / 免费 badges and the tooltip note. */
function wbModelOption(row, now) {
  if (!row || typeof row !== 'object') return null
  const promo = wbLivePromoOf(row.promos, now)
  const rate = typeof row.rate === 'number' ? row.rate : null
  const free = rate === 0 || !!(promo && promo.free)
  const tags = []
  if (row.isNew) tags.push('new')
  if (promo && !free) tags.push('promo')
  return {
    id: row.id,
    name: row.name || row.id,
    title: row.title || row.name || row.id,
    sub: row.sub || '',
    dev: row.dev || wbDevOf(row.id, row.name),
    rate: rate,
    free: free,
    contextWindow: Number(row.contextWindow) || 0,
    desc: row.desc || '',
    isNew: !!row.isNew,
    tags: tags,
    promo: promo ? { label: promo.label, note: promo.note, hours: promo.hours, free: promo.free, factor: promo.factor } : null,
    promoNote: promo ? [promo.label, promo.note].filter(Boolean).join('：') + (promo.hours ? '（' + promo.hours + '）' : '') : '',
    ...(Array.isArray(row.efforts) && row.efforts.length ? { efforts: row.efforts, defaultEffort: row.defaultEffort || '' } : {}),
    ...(row.images ? { images: true } : {}),
    ...(row.custom ? { custom: true } : {}),
  }
}

// The id/name/context shape Kettu's provider `models` field takes.
function wbProviderModelOf(row) {
  const out = { id: row.id, name: row.name || row.id }
  if (row.contextWindow > 0) out.contextWindow = row.contextWindow
  if (row.maxOutputTokens > 0) out.maxOutputTokens = row.maxOutputTokens
  if (row.reasoning) out.reasoning = true
  return out
}

/** Enterprise custom models from GET /console/enterprises/<id>/config/models; a failure yields []. */
async function wbEnterpriseCustomModels(account) {
  const id = typeof account.enterpriseId === 'string' ? account.enterpriseId.trim() : ''
  if (!id) return []
  const site = wbForwardSite(account)
  try {
    const env = await wbGet(account, '/console/enterprises/' + encodeURIComponent(id) + '/config/models', { base: site.endpoint, timeoutMs: 8000, noRetry: true })
    // wbRequest already unwraps {code, msg, data}: a data array comes back as the array, a data object stays an object.
    const list = Array.isArray(env) ? env : env && Array.isArray(env.models) ? env.models : env && Array.isArray(env.list) ? env.list : []
    return list.filter((d) => d && typeof d.id === 'string' && d.id.indexOf('custom:') === 0)
  } catch (e) {
    return []
  }
}

/** Reads the signed-in account's /v3/config and returns { rows (chat), media (image/video), raw }. */
async function wbModelCatalogAll(account) {
  const site = wbForwardSite(account)
  const cfg = await wbGet(account, '/v3/config', { base: site.endpoint })
  let custom = null
  if (account.enterpriseId) custom = await wbEnterpriseCustomModels(account)
  const rows = wbCatalogFromConfig(cfg, { lang: site.billingLanguage, siteId: site.id, custom: custom })
  const capAliases = wbModelCapAliasGroups(cfg)
  await wbRouteCatalog(account, rows, capAliases)
  return { rows: rows, media: wbMediaModelsFromConfig(cfg), raw: cfg, capAliases: capAliases }
}

async function wbModelCatalog(account) {
  return (await wbModelCatalogAll(account)).rows
}

/** What to send to /v2/report when a channel names the client that reports (see wbChannel). */
async function wbReport(account, events, via, salt) {
  if (!via) return await wbPost(account, '/v2/report', events)
  const channel = await wbChannel(via, account, salt || '')
  if (!channel) return await wbPost(account, '/v2/report', events)
  const stamped = events.map((e) => Object.assign({}, channel.stamp, e))
  return await wbPost(account, '/v2/report', stamped, { channel: via, salt: salt || '' })
}

// ---- international trial activation (HTTP 429 / code 14017) --------------------------------
// Ported from workbuddy2api-hub backend/wb_accounts.py activate_intl_trial. Only invoked lazily
// when an international account actually hits 429 / 14017; never probes healthy accounts.
const WB_INTL_REGISTER_WEB_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
const WB_INTL_REGISTER_WHITELIST = ['SG', 'HK', 'MO', 'MY', 'TH', 'PH', 'ID']
const WB_INTL_REGISTER_FALLBACK_COUNTRY = { Code: '65', EnName: 'Singapore', IOS2: 'SG' }
const wbIntlActivateAt = new Map() // uid -> last attempt time (600 s cooldown, same as hub)

async function wbIntlRegisterJson(base, path, token, method, body, extraHeaders) {
  const headers = Object.assign({
    'User-Agent': WB_INTL_REGISTER_WEB_UA,
    Accept: 'application/json, text/plain, */*',
    'Content-Type': 'application/json',
    Origin: base,
    Referer: base + '/',
    Authorization: 'Bearer ' + token,
  }, extraHeaders || {})
  const init = { method: method, headers: headers, timeoutMs: 15000 }
  if (body !== undefined && body !== null) init.body = JSON.stringify(body)
  let res
  try {
    res = await wbHttp(base + path, init)
  } catch (e) {
    return { status: 0, body: {}, error: e && e.message ? e.message : String(e) }
  }
  const raw = res && typeof res.body === 'string' ? res.body : ''
  const parsed = wbJsonParse(raw)
  const obj = parsed.ok && parsed.value && typeof parsed.value === 'object' && !Array.isArray(parsed.value) ? parsed.value : {}
  return { status: Number(res && res.status) || 0, body: obj }
}

/**
 * Activates an international account's region + one-time trial pack after 429 / 14017.
 * Flow (wb_accounts.py): GET overseas user/register?userId=uid; when it asks for a region
 * (code 500 / "region required"): POST /billing/area/get-country-code {filterForbidden:1},
 * POST /console/login/account with country attributes, GET register again (must be code 200);
 * then POST /billing/ide/trial (code 0 claimed, 14051 already claimed, failures don't block).
 */
async function wbActivateIntlTrial(account, opts) {
  const force = !!(opts && opts.force)
  const site = wbSite(account && account.site)
  const uid = String((account && account.uid) || '').trim()
  const token = String((account && account.access) || '').trim()
  if (!site.ai) return { ok: false, activated: false, reason: 'not_intl' }
  if (!uid || !token) return { ok: false, activated: false, reason: 'missing_credentials' }
  const now = Date.now()
  const last = wbIntlActivateAt.get(uid) || 0
  if (!force && now - last < WB_TRIAL_ACTIVATION_COOLDOWN_MS) return { ok: false, activated: false, reason: 'cooldown' }
  wbIntlActivateAt.set(uid, now)
  const base = String(site.billing || site.origin || 'https://www.workbuddy.ai').replace(/\/+$/, '')
  const regPath = '/auth/realms/copilot/overseas/user/register?userId=' + encodeURIComponent(uid)
  const uidHeader = { 'X-User-Id': uid }
  const first = await wbIntlRegisterJson(base, regPath, token, 'GET', null, uidHeader)
  if (first.error) return { ok: false, activated: false, reason: 'register_check_error: ' + first.error }
  const code = first.body.code
  const msg = String(first.body.msg || '')
  let countryUsed = ''
  if (Number(code) !== 200) {
    const needsRegion = Number(code) === 500 || msg.toLowerCase().indexOf('region required') >= 0
    if (!needsRegion) return { ok: false, activated: false, reason: 'register_failed(http=' + first.status + ',code=' + code + ',msg=' + msg.slice(0, 120) + ')' }
    let chosen = Object.assign({}, WB_INTL_REGISTER_FALLBACK_COUNTRY)
    const gotCountries = await wbIntlRegisterJson(base, '/billing/area/get-country-code', token, 'POST', { filterForbidden: 1 })
    if (gotCountries.status === 200 && Number(gotCountries.body.code) === 0) {
      let inner = gotCountries.body.data
      if (typeof inner === 'string') {
        const parsedInner = wbJsonParse(inner)
        inner = parsedInner.ok ? parsedInner.value : null
      }
      const list = inner && typeof inner === 'object' && inner.data && Array.isArray(inner.data.list) ? inner.data.list : null
      if (list) {
        const byIso = {}
        for (const c of list) if (c && typeof c === 'object') byIso[String(c.IOS2 || '').toUpperCase()] = c
        for (const iso of WB_INTL_REGISTER_WHITELIST) {
          const item = byIso[iso]
          if (item && item.Code && item.EnName) {
            chosen = { Code: String(item.Code), EnName: String(item.EnName), IOS2: iso }
            break
          }
        }
      }
    }
    const submitted = await wbIntlRegisterJson(base, '/console/login/account', token, 'POST', {
      attributes: { countryCode: [chosen.Code], countryFullName: [chosen.EnName], countryName: [chosen.IOS2] },
    })
    if (submitted.error) return { ok: false, activated: false, reason: 'submit_region_error: ' + submitted.error }
    const sc = submitted.body.code
    if (submitted.status !== 200 || !(sc === undefined || sc === null || Number(sc) === 0)) {
      return { ok: false, activated: false, reason: 'submit_region_failed(http=' + submitted.status + ',code=' + sc + ')' }
    }
    countryUsed = chosen.IOS2
    const again = await wbIntlRegisterJson(base, regPath, token, 'GET', null, uidHeader)
    if (again.error) return { ok: false, activated: false, reason: 'register_retry_error: ' + again.error }
    if (Number(again.body.code) !== 200) {
      return { ok: false, activated: false, reason: 'register_still_failed(http=' + again.status + ',code=' + again.body.code + ',msg=' + String(again.body.msg || '').slice(0, 120) + ')' }
    }
  }
  let trialClaimed = false, trialAlready = false
  const trial = await wbIntlRegisterJson(base, '/billing/ide/trial', token, 'POST', {}, { 'X-User-Id': uid, 'X-Domain': 'www.workbuddy.ai' })
  const tcode = trial.body.code
  if (trial.status === 200 && Number(tcode) === 0) trialClaimed = true
  else if (Number(tcode) === 14051) trialAlready = true
  return { ok: true, activated: true, country: countryUsed, trial_claimed: trialClaimed, trial_already: trialAlready }
}
