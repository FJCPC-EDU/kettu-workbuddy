// kettu-workbuddy — WorkBuddy API operations: check-in, credits, streak, model
// catalogue. See also 40-credits.js for WorkBuddy package accounting.

'use strict'

const WB_CHECKIN_BLOCKED = /blocked for security|security reasons|安全验证|安全拦截|风控|请完成验证/i
const WB_FAR_FUTURE = 730 * 86400000

function wbMeterNum() {
  for (let i = 0; i < arguments.length; i++) {
    const v = arguments[i]
    if ((typeof v === 'number' || (typeof v === 'string' && v.trim() !== '')) && Number.isFinite(Number(v))) return Number(v)
  }
  return undefined
}

// A 200 or a shared business code is not a receipt. Inspect the wording only
// to classify it, then discard it (Hub checkin_state, v2.8.9–v2.9.6).
function wbCheckinResponse(status, code, reason) {
  if (/处理中|请勿重复操作|系统繁忙|稍后再试|\b(?:processing|pending)\b/i.test(reason)) {
    throw wbErr('签到结果待确认，请刷新', { status, checkinPending: true })
  }
  if (/失败|\bfailed\b/i.test(reason)) throw wbErr('签到未成功，请稍后刷新', { status, checkinRejected: true })
  if (code === 1001 || ((code === 0 || code === 10001) && /已签到|already checked[ -]in/i.test(reason))) {
    throw wbErr('今日已签到', { status, code: 1001, checked: true })
  }
}

async function wbSaveCheckin(account, record, rejected = false) {
  const saved = await wbUpdateAccount(account.id, (latest) => {
    if (!wbSameLogin(account, latest) || latest.expired || wbAccountDisabled(latest)) return false
    const previous = latest.checkin
    if (previous?.day > record.day || (previous?.day === record.day && ['claimed', 'done'].includes(previous.outcome) && record.outcome !== 'claimed')) return false
    if ((['claimed', 'done'].includes(record.outcome) || rejected) && latest.checkinPendingDay === record.day) delete latest.checkinPendingDay
    latest.checkin = record
    if (record.streak) latest.streak = Object.assign({}, latest.streak || {}, { days: record.streak, at: record.at })
    latest.updatedAt = Date.now()
  })
  if (saved) return record
  const current = await wbLoadAccount(account.id, true)
  if (wbSameLogin(current, account) && current.checkin?.day === record.day && ['claimed', 'done'].includes(current.checkin.outcome)) return current.checkin
  throw wbErr('账号状态已变化或无法保存签到记录，请刷新', { stopped: true })
}

/** Daily check-in for one account: read the activity status, then claim when unchecked. */
async function wbCheckin(account) {
  return wbWithTaskLock(account.id, () => wbCheckinLocked(account))
}

async function wbCheckinLocked(account) {
  const site = wbSite(account.site)
  const day = wbDay()
  const mk = (outcome, extra) => Object.assign({ day: day, outcome: outcome, at: Date.now() }, extra || {})
  if (account.enterpriseId || !wbCanAuthorize(account)) return mk('ineligible', { message: '需要登录 WorkBuddy 个人账号' })
  if (wbTasksPaused(account)) return mk('blocked', { message: '该账号任务已暂停，请次日再试' })
  // A paused CN account (401 / 12153) makes no upstream request at all, so batch jobs
  // never hammer the session into a revocation.
  if (wbAuthPaused(account)) {
    const hint = site.ai ? '' : '，请在浏览器重新登录 WorkBuddy'
    return mk('ineligible', { message: '账号鉴权暂时失败，已暂停本次操作' + hint })
  }
  // Post-login warm-up only deprioritizes routing in the hub; it never blocks check-in.
  // Manual or scheduled check-in may run as soon as the account is signed in.
  let status
  try {
    status = await wbMeter(account, '/v2/billing/meter/checkin-activity-status', {})
  } catch (e) {
    if (e.checked) return wbSaveCheckin(account, mk('done'))
    if (e.signInGone || e.authChanged || e.renewalFailed) throw e
    const message = wbDropped(e) ? '未能读取签到状态，请重试' : wbScrubText(e.message, account)
    await wbLog('签到失败：' + message, 'error', account)
    return wbSaveCheckin(account, mk(e.blocked || e.restricted ? 'blocked' : 'failed', { message, ...(e.taskAuthRefusal ? { authRefused: true } : {}) }))
  }
  if (status?.active === false) {
    const record = await wbSaveCheckin(account, mk('inactive'))
    await wbLog('签到：当前没有签到活动', 'info', account)
    return record
  }
  if (!wbTaskOwned(status, account)) return wbSaveCheckin(account, mk('failed', { message: '签到状态无法核对，请刷新' }))
  const checked = status.today_checked_in !== undefined ? status.today_checked_in : status.todayCheckedIn
  if (checked === true) {
    const raw = Number(status.today_credit !== undefined ? status.today_credit : status.daily_credit)
    const streak = Number(status.streak_days) || 0
    const record = await wbSaveCheckin(account, mk('done', { credit: Number.isFinite(raw) && raw > 0 ? raw : 0, streak: streak }))
    await wbLog('今日已签到' + (record.credit ? '（+' + record.credit + ' 积分）' : ''), 'ok', account)
    return record
  }
  if (status.active !== true || checked !== false || !wbTaskAllowed(status) || day !== wbDay()) return wbSaveCheckin(account, mk('failed', { message: '签到状态不完整，请刷新' }))
  try {
    const latest = await wbLoadAccount(account.id, true)
    if (!wbSameLogin(latest, account) || !wbCanAuthorize(latest) || latest.enterpriseId || wbAuthPaused(latest) || wbTasksPaused(latest)) {
      return mk('ineligible', { message: '账号状态已变化，请刷新' })
    }
    if (latest.checkin && latest.checkin.day === day && ['claimed', 'done'].includes(latest.checkin.outcome)) return latest.checkin
    // An interrupted write can only be reconciled by a later status read.
    if (latest.checkinPendingDay === day) return wbSaveCheckin(latest, mk('failed', { message: '签到结果待确认，请刷新' }))
    if (!await wbUpdateAccount(account.id, a => {
      if (!wbSameLogin(a, latest) || !wbCanAuthorize(a) || wbAuthPaused(a) || wbTasksPaused(a) || a.checkinPendingDay === day ||
          (a.checkin?.day === day && ['claimed', 'done'].includes(a.checkin.outcome))) return false
      a.checkinPendingDay = day
    }) || day !== wbDay()) throw wbErr('未保存签到记录，已暂停')
    const got = await wbMeter(latest, '/v2/billing/meter/daily-checkin', {})
    if (!wbTaskOwned(got, account) || got.ok === false || got.success === false || got.today_checked_in === false ||
        (wbTaskNumber(got.credit) === null && wbTaskNumber(got.streak_days) === null && got.today_checked_in !== true)) {
      return wbSaveCheckin(latest, mk('failed', { message: '签到结果待确认，请刷新' }))
    }
    const credit = Number(got && got.credit)
    const streak = Number(got && got.streak_days)
    const record = await wbSaveCheckin(
      account,
      mk('claimed', {
        credit: Number.isFinite(credit) && credit > 0 ? credit : 0,
        streak: Number.isFinite(streak) && streak > 0 ? streak : 0,
      }),
    )
    await wbLog('签到成功' + (record.credit ? '，+' + record.credit + ' 积分' : '') + (record.streak ? '，连续 ' + record.streak + ' 天' : ''), 'ok', account)
    return record
  } catch (e) {
    const code = Number(e.code)
    if (e.signInGone || e.authChanged) throw e
    if (e.checked) return await wbSaveCheckin(account, mk('done'))
    if (e.taskAuthRefusal) return wbSaveCheckin(account, mk('failed', { message: e.message, authRefused: true }), true)
    if (e.status === 401) throw e
    const blocked = e.blocked || e.restricted
    const message = wbDropped(e) && !e.notSent ? '签到结果待确认，请刷新' : wbScrubText(e.message, account)
    // A security block stands for the day: automatic runs skip it (magpie checkinOf outcome "blocked").
    if (blocked) {
      await wbLog('签到被安全检查拦截，今天不再自动重试：' + message, 'warn', account)
      return await wbSaveCheckin(account, mk('blocked', { message: message }))
    }
    if (e.status < 500 && (code === 1002 || code === 1003)) {
      return wbSaveCheckin(account, mk(code === 1002 ? 'ineligible' : 'inactive', { message }), true)
    }
    await wbLog('签到失败：' + message, 'error', account)
    const rejected = e.notSent || e.checkinRejected || (!e.checkinPending && [400, 403, 429].includes(e.status))
    return await wbSaveCheckin(account, mk('failed', { message: message }), rejected)
  }
}

/** Read-only check-in status, used by the account refresh. */
async function wbCheckinStatus(account) {
  if (!wbCanAuthorize(account) || account.enterpriseId || wbTasksPaused(account)) return { active: false, checked: false, credit: 0, streak: 0, at: Date.now() }
  const s = await wbMeter(account, '/v2/billing/meter/checkin-activity-status', {})
  const checked = s && (s.today_checked_in !== undefined ? s.today_checked_in : s.todayCheckedIn)
  return {
    active: !!(s && s.active === true),
    checked: checked === true && wbTaskOwned(s, account),
    credit: Number(s && s.today_credit) || 0,
    streak: Number(s && s.streak_days) || 0,
    at: Date.now(),
  }
}

// Status refreshes and task readbacks can overlap. Publish one observation per
// login, never a partial page or a result belonging to an earlier browser login.
const wbCreditReads = new Map()
function wbFetchCredits(account) {
  if (!wbCanAuthorize(account)) return Promise.resolve(null)
  const key = wbLoginKey(account)
  if (wbCreditReads.has(key)) return wbCreditReads.get(key)
  const task = wbReadCredits(account).finally(() => wbCreditReads.delete(key))
  wbCreditReads.set(key, task)
  return task
}

async function wbReadCredits(account) {
  const site = wbSite(account.site)
  const now = Date.now()
  let credits, tier
  if (account.enterpriseId) {
    const u = await wbBillingRequest(account, site.billing, '/billing/meter/get-enterprise-user-usage', {})
    const limit = wbMeterNum(u && u.limitNum), used = wbMeterNum(u && u.credit)
    if (!(limit >= 0 && used >= 0)) throw wbErr('企业积分接口缺少额度或用量')
    credits = {
      total: wbMeterRound(Math.max(0, limit - used)),
      limit: wbMeterRound(limit),
      used: wbMeterRound(used),
      resets: wbCreditTime(u.cycleResetTime || u.cycleEndTime),
      enterprise: true,
      source: 'enterprise-usage',
      at: now,
    }
  } else {
    const reading = await wbPersonalCredits(account, site, now)
    credits = reading.credits
    tier = reading.tier
  }
  const saved = await wbUpdateAccount(account.id, (latest) => {
    if (!wbSameLogin(latest, account) || !wbCanAuthorize(latest) || latest.credits?.at > now) return false
    latest.credits = credits
    if (tier) latest.tier = tier
    latest.updatedAt = Date.now()
    if (!latest.uncertainRefreshDigest && !latest.aheadFails) latest.lastError = ''
  })
  if (!saved) throw wbErr('账号已变化或无法保存积分，请刷新', { authChanged: true })
  return credits
}

/** Login streak and today's activity, as the growth center shows them. */
async function wbFetchStreak(account, opts) {
  if (!wbTaskEligible(account)) return null
  const requestOpts = { noRetry: !!opts?.noRetry, taskAuth: true }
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
  await wbUpdateAccount(account.id, latest => {
    if (!wbSameLogin(latest, account) || latest.expired) return false
    latest.streak = streak
  })
  return streak
}

// ---- model catalogue metadata -----------------------------------------------
// /v3/config carries each model's credit multiplier (`credits: "x0.11"`), context,
// description, `tags: ["badge:new:..."]` and a `modelPromotions` list with daily or
// dated schedules. Rows keep that metadata so the panel can group models by developer
// and show live badges (新 / 限时 / 免费) the way WorkBuddy's own picker does.

// "x0.11", "0.50x", "0.34 credits", "0" are rates; "" (Auto) floats with the task.
function wbCreditsRate(credits) {
  if (typeof credits !== 'number' && typeof credits !== 'string') return null
  const s = String(credits === undefined || credits === null ? '' : credits)
    .trim()
    .toLowerCase()
    .replace(/\s+credits?$/, '')
    .replace(/^x+|x+$/g, '')
  if (!/^\d+(?:\.\d+)?$/.test(s)) return null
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

/** Keep only the display text, discount and clock ranges of each promotion. */
function wbModelPromos(cfg, account = {}) {
  const byModel = Object.create(null)
  const list = Array.isArray(cfg && cfg.modelPromotions) ? cfg.modelPromotions : []
  for (const p of list) {
    if (!p || typeof p !== 'object' || p.enabled === false) continue
    const ids = Array.isArray(p.modelIds) ? p.modelIds : []
    if (!ids.length) continue
    const discount = p.discount && typeof p.discount === 'object' ? p.discount : null
    const factor = wbMeterNum(discount?.factor) ?? null
    const discounted = discount ? wbCreditsRate(discount.discountedCredits) : null
    const schedule = p.schedule && typeof p.schedule === 'object' ? p.schedule : null
    const date = s => typeof s === 'string' && Number.isFinite(Date.parse(s)) ? s : undefined
    if ((p.schedule != null && (!schedule || Array.isArray(schedule))) ||
        (schedule?.validFrom && !date(schedule.validFrom)) || (schedule?.validUntil && !date(schedule.validUntil)) ||
        (schedule?.daily != null && !Array.isArray(schedule.daily))) continue
    const promo = {
      label: wbCatalogLabel(p.badge?.label || p.badge?.labelEn, account),
      labelEn: wbCatalogLabel(p.badge?.labelEn, account),
      note: wbCatalogLabel(p.hover?.textZh || p.hover?.textEn, account).slice(0, 240),
      noteEn: wbCatalogLabel(p.hover?.textEn, account).slice(0, 240),
      factor: factor !== null && Number.isFinite(factor) ? factor : null,
      discounted: discounted,
      schedule: schedule ? { validFrom: date(schedule.validFrom), validUntil: date(schedule.validUntil),
        daily: Array.isArray(schedule.daily) ? schedule.daily.slice(0, 24).map(t => ({ start: wbHhmm(t?.start), end: wbHhmm(t?.end) })) : [] } : null,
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
  for (const key of ['supportsToolCall', 'supportsImages', 'supportsReasoning']) {
    if (typeof raw[key] === 'boolean') row[key] = raw[key]
  }
  if (raw.images === true) row.images = true
  if (raw.custom === true) row.custom = true
  return row
}

/** Tidy display titles: duplicate names get "(SUFFIX)" and opaque names carry their id. */
function wbFinishCatalog(rows) {
  const byTitle = Object.create(null)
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

// Keep the chat request path and provider injection on the same active list.
function wbConfigAgent(cfg, siteId) {
  return wbProductConfig(cfg, { siteId }).agent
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
  cfg = wbProductConfig(cfg, options)
  const agent = wbConfigAgent(cfg, siteId)
  const ids = agent?.models || []
  const details = new Map(cfg.models.map(m => [m.id.toLowerCase(), m]))
  const promos = cfg.promos
  const rows = []
  const add = (id, d) => {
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
        supportsImages: d.supportsImages, supportsToolCall: d.supportsToolCall, supportsReasoning: d.supportsReasoning,
        custom: id.indexOf('custom:') === 0,
      }),
    )
  }
  for (const id of ids) {
    if (rows.length >= 200) break
    add(id, details.get(id.toLowerCase()) || {})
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
    ...(typeof row.supportsImages === 'boolean' ? { supportsImages: row.supportsImages } : {}),
    ...(typeof row.supportsToolCall === 'boolean' ? { supportsToolCall: row.supportsToolCall } : {}),
    ...(typeof row.supportsReasoning === 'boolean' ? { supportsReasoning: row.supportsReasoning } : {}),
    ...(row.maxOutputTokens ? { maxOutputTokens: row.maxOutputTokens } : {}),
    ...(row.custom ? { custom: true } : {}),
  }
}

// The id/name/context shape Kettu's provider `models` field takes.
function wbProviderModelOf(row) {
  const out = { id: row.id, name: row.name || row.id }
  if (row.contextWindow > 0) out.contextWindow = row.contextWindow
  if (row.maxOutputTokens > 0) out.maxOutputTokens = row.maxOutputTokens
  if (row.reasoning) out.reasoning = true
  // Kettu accepts a display name but has no image or function capability keys.
  const labels = []
  if (row.supportsImages) labels.push('图片')
  if (row.supportsToolCall) labels.push('工具')
  if (labels.length) out.name += ' · ' + labels.join(' / ')
  return out
}

/** Enterprise custom models from GET /console/enterprises/<id>/config/models; a failure yields []. */
async function wbEnterpriseCustomModels(account) {
  const id = typeof account.enterpriseId === 'string' ? account.enterpriseId.trim() : ''
  if (!id) return []
  const site = wbSite(account.site)
  try {
    const env = await wbGet(account, '/console/enterprises/' + encodeURIComponent(id) + '/config/models', { base: site.endpoint, timeoutMs: 8000, noRetry: true, optionalCatalog: true })
    // wbRequest already unwraps {code, msg, data}: a data array comes back as the array, a data object stays an object.
    const list = Array.isArray(env) ? env : env && Array.isArray(env.models) ? env.models : env && Array.isArray(env.list) ? env.list : []
    return list.filter((d) => d && typeof d.id === 'string' && d.id.trim().indexOf('custom:') === 0)
  } catch (e) {
    if (e.signInGone || e.authChanged || e.renewalFailed) throw e
    return []
  }
}

const wbCatalogReads = new Map()
// A failed lookup is different from a login that hasn't been checked yet.
// Remember only the expiry, never a rejected document or an empty model cache.
const wbCatalogMissUntil = new Map()

function wbModelCatalogAll(account) {
  const key = wbLoginKey(account)
  if (!wbCatalogReads.has(key)) {
    const task = wbReadCatalog(account).finally(() => wbCatalogReads.delete(key))
    wbCatalogReads.set(key, task)
  }
  return wbCatalogReads.get(key)
}

async function wbClearLoginCatalog(account, startedAt) {
  const key = wbLoginKey(account)
  if (wbMediaCatalogs.get(key)?.at <= startedAt) wbMediaCatalogs.delete(key)
  await wbRouteAtomic(async state => {
    const cached = state.catalogs[account.id]
    if (cached?.at > startedAt || !wbSameLogin(account, await wbLoadAccount(account.id, true))) return
    wbCatalogMissUntil.delete(key)
    wbCatalogMissUntil.set(key, Date.now() + WB_CATALOG_TTL_MS)
    if (wbCatalogMissUntil.size > 500) wbCatalogMissUntil.delete(wbCatalogMissUntil.keys().next().value)
    if (!cached) return
    delete state.catalogs[account.id]
    await wbRoutePersist(state)
  })
}

async function wbReadCatalog(account, chatCatalog = false) {
  const site = wbSite(account.site)
  const startedAt = Date.now()
  wbChatCatalogChecks.delete(wbRouteData?.catalogs[account.id])
  let cfg
  try {
    cfg = await wbGet(account, '/v3/config', { base: site.endpoint, noRetry: true, chatCatalog })
  } catch (e) {
    if (e.catalogAuthRefusal || e.signInGone || e.redirect || e.catalogFormat || e.restricted ||
        (!e.network && !e.notSent && !e.authChanged && !(e.status >= 500))) {
      await wbClearLoginCatalog(account, startedAt)
    }
    throw e
  }
  const rows = wbCatalogFromConfig(cfg, { lang: site.billingLanguage, siteId: site.id })
  const capAliases = wbModelCapAliasGroups(cfg)
  const entry = rows.length && await wbRouteCatalog(account, rows, capAliases, cfg.policy, cfg.grant, cfg.counts)
  if (!rows.length) await wbClearLoginCatalog(account, startedAt)
  else if (!entry) throw wbErr('WorkBuddy 登录已变化，请刷新模型目录', { authChanged: true })
  const media = wbMediaModelsFromConfig(cfg)
  const key = wbLoginKey(account)
  if (rows.length) wbCatalogMissUntil.delete(key)
  wbMediaCatalogs.delete(key)
  wbMediaCatalogs.set(key, { at: Date.now(), media })
  if (wbMediaCatalogs.size > 500) wbMediaCatalogs.delete(wbMediaCatalogs.keys().next().value)
  const reason = media.length && cfg.reason === '聊天模型列表为空' ? '仅返回媒体模型，聊天模型列表为空' : cfg.reason
  const catalogError = rows.length ? '' : reason + '（HTTP ' + cfg.httpStatus + (cfg.businessCode ? '，code ' + cfg.businessCode : '') + '）'
  return { rows, media, capAliases, catalogError, policy: cfg.policy,
    ...(entry && cfg.grant ? { check: { entry, grant: cfg.grant, at: startedAt, validUntil: cfg.validUntil } } : {}) }
}

async function wbModelCatalog(account) {
  return (await wbModelCatalogAll(account)).rows
}
