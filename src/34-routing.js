// Account routing. Only bounded metadata is persisted; never prompts or credentials.
'use strict'

const WB_ROUTE_MODES = ['smart', 'order', 'drain', 'pace-drain', 'rotate', 'usage', 'pace', 'weight', 'fast', 'cheap', 'expiring', 'free-cheap', 'fit', 'free', 'manual']
// Measured per-model token windows (reference: Magpie workbuddy package CN_WINDOWS / AI_WINDOWS).
// Upstream does not expose these numeric per-model limits through /billing/meter/*.
// /v3/config ModelRateLimitCap only pairs aliases. These
// caps are therefore local estimates: CN deepseek-v4.1-flash 2e8/24h, AI deepseek-v4.1-flash
// 5e7/24h, AI kimi-k3.2-flash 25e6/5h. -sg is the paid id sharing deepseek's window.
const WB_MODEL_QUOTA_WINDOWS = [
  { site: 'workbuddy', model: 'deepseek-v4.1-flash', aliases: ['deepseek-v4.1-flash-sg'], cap: 2e8, spanMs: 24 * 3600 * 1000 },
  { site: 'workbuddy-ai', model: 'deepseek-v4.1-flash', aliases: ['deepseek-v4.1-flash-sg'], cap: 5e7, spanMs: 24 * 3600 * 1000 },
  { site: 'workbuddy-ai', model: 'kimi-k3.2-flash', aliases: [], cap: 25e6, spanMs: 5 * 3600 * 1000 },
]
const WB_MODEL_QUOTA_RESERVE = 0.95
// Every normal account keeps this many credits untouched: below it it is not routed to.
const WB_BALANCE_RESERVE = 20
const WB_QUOTA_REASONS = ['model-quota', 'model-quota-reserve']
// Persistent model-quota usage (0.4.26): per account + window bucket, independent of the
// trimmed live rows. Cleared only when its window resets, never by a manual balance refresh.
const WB_QUOTA_USAGE_KEY = 'quota-usage'
const WB_QUOTA_USAGE_MAX_BUCKETS = 48
const WB_QUOTA_USAGE_SAVE_DELAY = 1500
let wbQuotaSeedAccounts
const wbQuotaLedger = wbLedger(WB_QUOTA_USAGE_KEY, WB_QUOTA_USAGE_SAVE_DELAY, async () => {
  const saved = await wbStoreGet(WB_QUOTA_USAGE_KEY, null, true)
  if (saved && typeof saved === 'object' && saved.buckets) return { data: wbQuotaUsageClean(saved) }
  return { data: await wbQuotaUsageSeedFromLive(), seed: true }
})
let wbRouteQueue = Promise.resolve()
let wbRouteData = null
const wbRouteTurns = new Map()
const wbChatActive = new Map()
const wbChatSessions = new Map()
const WB_CHAT_AFFINITY_MS = 30 * 60000
// A pending turn holds a UID until delivery. Only salted turn/session hashes
// and their owners survive a restart, never an active process or a login check.
const wbCliTurns = new Map()
const wbCliSessions = new Map()
const wbCliSlots = new Map()
const wbCliCursors = {}
const WB_CLI_HISTORY = 'windows-cli-affinity'
let wbCliHistoryLoaded = false
// Refresh from the same account snapshot used for selection. A previous login's
// slow response must not overwrite a newer session or its gateway result.
let wbChatLogins = new Map()

async function wbLoadCliHistory() {
  if (wbCliHistoryLoaded) return
  const saved = await wbStoreGet(WB_CLI_HISTORY, {}, true)
  const restore = (rows, map) => {
    if (!Array.isArray(rows)) return
    for (const row of rows.slice(-512)) {
      if (!Array.isArray(row) || !/^(only|local)\|[0-9a-f]{32}$/.test(row[0])) continue
      const v = row[1]
      if (v && typeof v.id === 'string' && Number.isFinite(v.at) && Date.now() - v.at < WB_CHAT_AFFINITY_MS) map.set(row[0], v)
    }
  }
  restore(saved.turns, wbCliTurns)
  restore(saved.sessions, wbCliSessions)
  wbCliHistoryLoaded = true
}

function wbCliRouteReason(route) {
  const { prefix, turn, conversation, continuation, id, loginAt, revision, only } = route
  const now = Date.now()
  const recent = entry => entry && now - entry.at < WB_CHAT_AFFINITY_MS
  const matches = entry => entry.id === id && (entry.loginAt || 0) === loginAt && entry.revision === revision
  let sameTurn = false, sameSession = false
  // An ordinary first turn still uses ordinary routing. Once actual history
  // is present, dropping the optional header must not hand it to a peer.
  for (const scope of only || route.history ? ['only|', 'local|'] : ['local|']) {
    const retry = turn && wbCliTurns.get(scope + turn)
    const bound = continuation && conversation && wbCliSessions.get(scope + conversation)
    if ((recent(retry) && !matches(retry)) || (recent(bound) && !matches(bound))) return ''
    if (recent(retry)) sameTurn = true
    if (recent(bound)) sameSession = true
  }
  for (const slot of wbCliSlots.values()) {
    if (slot === route || (!only && !route.history && slot.only)) continue
    if (((turn && slot.turn === turn) || (continuation && conversation && slot.conversation === conversation)) && !matches(slot)) return ''
  }
  if (!only) return sameTurn ? 'same-turn' : sameSession ? 'same-session' : 'local'
  // Read existing claims even if the other account is now disabled, blocked
  // or no longer first in the pool. An explicit header cannot take them over.
  if (turn) for (const mode of WB_ROUTE_MODES) {
    const ordinary = wbRouteTurns.get(prefix + mode + '|' + turn)
    if (!recent(ordinary)) continue
    if (ordinary.id !== id) return ''
    sameTurn = true
  }
  const sessionKey = continuation && conversation && prefix + 'smart|' + conversation
  const session = sessionKey && wbChatSessions.get(sessionKey)
  if (sessionKey) {
    if (recent(session) && (session.id !== id || (session.loginAt || 0) !== loginAt)) return ''
    for (const slot of wbChatActive.values()) {
      if (slot.session === sessionKey && slot.id !== id) return ''
    }
  }
  if (sameTurn) return 'same-turn'
  return sameSession || recent(session) ? 'same-session' : 'cli-only'
}

function wbRememberCliRoute(map, digest, route) {
  const key = (route.only ? 'only|' : 'local|') + digest
  map.delete(key)
  map.set(key, { id: route.id, loginAt: route.loginAt, revision: route.revision, at: Date.now() })
  if (map.size > 512) map.delete(map.keys().next().value)
  wbRouteAtomic(() => {
    const recent = ([, v]) => Date.now() - v.at < WB_CHAT_AFFINITY_MS
    return wbStoreSet(WB_CLI_HISTORY, { turns: [...wbCliTurns].filter(recent), sessions: [...wbCliSessions].filter(recent) })
  }).catch(() => {})
}

function wbClaimCliTurn(live, route) {
  if (wbCliSlots.get(live) !== route || !wbCliRouteReason(route)) throw wbCliError('required')
  if (route.turn) wbRememberCliRoute(wbCliTurns, route.turn, route)
}

function wbFinishChatSlot(live, result) {
  const cli = wbCliSlots.get(live)
  if (cli) {
    wbCliSlots.delete(live)
    if (cli.conversation && result.state === 'done' && result.stage === 'complete' && result.status === 200 && wbCliRouteReason(cli)) {
      wbRememberCliRoute(wbCliSessions, cli.conversation, cli)
    }
    if (cli.only) return
  }
  const slot = wbChatActive.get(live)
  if (!slot) return
  wbChatActive.delete(live)
  if ((slot.loginAt || 0) < (wbChatLogins.get(slot.id) || 0)) return
  if (!slot.session || result.state !== 'done' || result.stage !== 'complete' || result.status !== 200) return
  wbChatSessions.delete(slot.session)
  wbChatSessions.set(slot.session, { id: slot.id, at: Date.now(), loginAt: slot.loginAt })
  if (wbChatSessions.size > 512) wbChatSessions.delete(wbChatSessions.keys().next().value)
}
const wbChatHealth = new Map()
let wbChatHealthSeeded = false
const WB_CHAT_SUCCESS_MS = 2 * 60 * 60000

// Only completed chats establish a preference. HTML 401 stays diagnostic. Never
// infer chat health from a catalogue, task, interrupted stream or HTTP 200 alone.
function wbObserveChat(row) {
  if (!row || row.cliOnly || !row.accountId || !row.model || row.diagnostic || !String(row.path).endsWith('/chat/completions')) return
  if ((row.startedAt || 0) < (wbChatLogins.get(row.accountId) || 0)) return
  const ok = row.status === 200 && row.state === 'done' && row.stage === 'complete'
  if (!ok) return
  const until = row.endedAt + WB_CHAT_SUCCESS_MS
  if (!Number.isFinite(until) || until <= Date.now()) return
  const key = JSON.stringify([row.accountId, row.model])
  if (wbChatHealth.get(key)?.at > row.endedAt) return
  wbChatHealth.delete(key)
  wbChatHealth.set(key, { at: row.endedAt, start: row.startedAt, until })
  if (wbChatHealth.size > 512) wbChatHealth.delete(wbChatHealth.keys().next().value)
}

function wbRouteAtomic(fn) {
  const task = wbRouteQueue.then(async () => {
    if (!wbRouteData) {
      const saved = await wbStoreGet('routing-state', {})
      wbRouteData = { blocks: saved.blocks || {}, cursors: {}, catalogs: saved.catalogs || {}, speed: saved.speed || {}, capAliases: saved.capAliases || {}, quotaResets: saved.quotaResets || {} }
    }
    return fn(wbRouteData)
  })
  wbRouteQueue = task.catch(() => {})
  return task
}

function wbRoutePrefs(raw) {
  const s = raw && typeof raw === 'object' ? raw : {}
  const out = { mode: WB_ROUTE_MODES.includes(s.mode) ? s.mode : 'smart', accounts: {} }
  for (const id of Object.keys(s.accounts || {}).slice(0, 200)) {
    const a = s.accounts[id] || {}, row = {}
    row.enabled = a.enabled !== false
    row.order = Number.isFinite(a.order) ? Math.max(0, Math.min(10000, Math.floor(a.order))) : 0
    row.weight = Number.isFinite(a.weight) ? Math.max(1, Math.min(1000, Math.floor(a.weight))) : 1
    // Per-model user supplied facts (price / context / free expiry) were removed: routing and
    // the panel use only the real /v3/config catalogue rows. Old stored `models` maps are ignored.
    // Set only when routing was switched off automatically because upstream revoked the sign-in;
    // cleared when the account signs in again (a manual off switch has no flag).
    if (a.autoDisabled === true) {
      row.autoDisabled = true
      if (typeof a.autoDisabledReason === 'string' && a.autoDisabledReason) row.autoDisabledReason = a.autoDisabledReason.slice(0, 120)
      if (typeof a.autoDisabledAt === 'number' && Number.isFinite(a.autoDisabledAt)) row.autoDisabledAt = a.autoDisabledAt
    }
    out.accounts[id.slice(0, 100)] = row
  }
  out.manual = {}
  for (const site of WB_SITE_IDS) out.manual[site] = String((s.manual || {})[site] || '').slice(0, 100)
  return out
}

async function wbRoutePersist(d) {
  // Bound catalogs and measurements, without silently discarding active quota restrictions.
  for (const name of ['catalogs', 'speed']) {
    for (const key of Object.keys(d[name]).slice(0, Math.max(0, Object.keys(d[name]).length - 1000))) delete d[name][key]
  }
  while (wbForwardBytes(JSON.stringify(d.catalogs)) > 400000) delete d.catalogs[Object.keys(d.catalogs)[0]]
  // If a very large model-level block map fills storage, conservatively collapse
  // one account to an unknown-reset account block, recoverable by explicit refresh/sign-in.
  while (Object.keys(d.blocks).length > 1000) {
    const key = Object.keys(d.blocks).find((k) => !k.endsWith('|*'))
    if (!key) break
    const id = key.split('|')[0], block = d.blocks[key]
    for (const k of Object.keys(d.blocks)) if (k.split('|')[0] === id) delete d.blocks[k]
    d.blocks[id + '|*'] = Object.assign({}, block, { reason: 'quota-state-capacity', until: 0 })
  }
  const aliases = d.capAliases && typeof d.capAliases === 'object' ? d.capAliases : {}
  const resets = d.quotaResets && typeof d.quotaResets === 'object' ? d.quotaResets : {}
  for (const k of Object.keys(resets)) if (!(Number(resets[k]) > 0)) delete resets[k]
  while (Object.keys(resets).length > 500) delete resets[Object.keys(resets).sort((a, b) => resets[a] - resets[b])[0]]
  await wbStoreSet('routing-state', { blocks: d.blocks, catalogs: d.catalogs, speed: d.speed, capAliases: aliases, quotaResets: resets })
}

async function wbRouteCatalog(account, models, aliasGroups) {
  if (!account || !account.id) return
  const list = Array.isArray(models) ? models : []
  return wbRouteAtomic(async (d) => {
    let changed = false
    if (list.length) {
      d.catalogs[account.id] = { at: Date.now(), identity: wbIdentityOf(account), models: list.slice(0, 200).map((m) => ({ id: String(m.id).slice(0, 150), contextWindow: m.contextWindow || 0, rate: m.rate, promos: (m.promos || []).slice(0, 12).map((p) => ({ factor: p.factor, discounted: p.discounted, schedule: p.schedule })) })) }
      changed = true
    }
    if (Array.isArray(aliasGroups)) {
      const site = account.site || 'workbuddy'
      const map = {}
      for (const group of aliasGroups.slice(0, 100)) {
        const ids = (Array.isArray(group) ? group : []).filter((x) => typeof x === 'string' && x).slice(0, 8)
        if (ids.length < 2) continue
        for (const id of ids) map[id] = ids.slice()
      }
      d.capAliases = d.capAliases && typeof d.capAliases === 'object' ? d.capAliases : {}
      try {
        if (JSON.stringify(d.capAliases[site] || {}) !== JSON.stringify(map)) {
          d.capAliases[site] = map
          changed = true
        }
      } catch (e) {}
    }
    if (changed) await wbRoutePersist(d)
  })
}

function wbRouteHeader(headers, name) {
  const key = Object.keys(headers || {}).find((k) => k.toLowerCase() === name)
  return key ? String(headers[key]) : ''
}

function wbRouteReset(value, now) {
  if (value === undefined || value === null || value === '') return 0
  let n = Number(value)
  if (Number.isFinite(n) && n > 0) n = n < 1e12 ? n * 1000 : n
  else n = Date.parse(String(value))
  return Number.isFinite(n) && n > now ? n : 0
}

/** Decodes JSON \\uXXXX escapes so Chinese refusal wording matches inside JSON text. */
function wbRouteUnescapeText(text) {
  const s = String(text || '')
  if (s.indexOf('\\u') < 0) return s
  return s.replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
}

/** UTC offset in ms from "UTC+8", "UTC+08:00" or "GMT-5"; null when absent or out of range. */
function wbRouteUtcOffsetMs(text) {
  const m = /\b(?:UTC|GMT)\s*([+-])\s*(\d{1,2})(?::?(\d{2}))?\b/i.exec(String(text || ''))
  if (!m) return null
  const min = Number(m[2]) * 60 + Number(m[3] || 0)
  if (min > 14 * 60) return null
  return (m[1] === '-' ? -1 : 1) * min * 60000
}

/** Reset wall clock named by a 6004 body: "reset at … UTC+8" or "将在 … UTC+8 重置" (hub parser). */
function wbRouteResetFromText(text, now) {
  const s = wbRouteUnescapeText(text)
  if (!s) return 0
  const m = /(?:reset at|将在)\s*(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(s)
    || /(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})\s*(?:UTC|GMT)\s*[+-]\s*\d{1,2}(?::?\d{2})?/i.exec(s)
  if (!m) return 0
  const off = wbRouteUtcOffsetMs(s)
  if (off === null) return 0
  const at = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])) - off
  return Number.isFinite(at) && at > now && at < Date.UTC(2100, 0, 1) ? at : 0
}

/** Reset instant carried by JSON fields (top level, error, error.data, data, extra). */
function wbRoutePickReset(env, now) {
  const out = []
  const add = (o) => {
    if (!o || typeof o !== 'object') return
    out.push(o.reset_at, o.resetAt)
    if (o.extra && typeof o.extra === 'object') out.push(o.extra.reset_at, o.extra.resetAt)
  }
  add(env)
  if (env && env.error && typeof env.error === 'object') add(env.error)
  if (env && env.data && typeof env.data === 'object') add(env.data)
  for (const v of out) {
    const at = wbRouteReset(v, now)
    if (at) return at
  }
  return 0
}

/** Next Beijing midnight: the default reset when a 6004 body names no usable reset instant. */
function wbRouteNextBeijingMidnight(now) {
  const dayStart = Math.floor((now + WB_BJ_MS) / 86400000) * 86400000 - WB_BJ_MS
  const next = dayStart + 86400000
  return next > now ? next : next + 86400000
}

function wbRouteRefusal(status, headers, text) {
  const parsed = wbJsonParse(text || ''), env = parsed.ok && parsed.value || {}
  const e = env.error && typeof env.error === 'object' ? env.error : env
  let code = wbResponseCode(parsed.ok ? parsed.value : null) || String(e.code === undefined ? env.code || '' : e.code)
  if (!code) {
    const m = /\b(?:code|errcode|err_code)\b["']?\s*[:=]\s*["']?(\d{2,6})/i.exec(String(text || ''))
    if (m) code = m[1]
  }
  const now = Date.now(), retry = wbRouteHeader(headers, 'retry-after')
  const reset = wbRoutePickReset(parsed.ok ? parsed.value : null, now) || wbRouteResetFromText(text || '', now)
  const until = (retry && Number.isFinite(Number(retry)) ? now + Math.max(0, Number(retry)) * 1000 : wbRouteReset(retry, now)) || reset
  if (status === 401) {
    if (wbRevokedResponse(headers, text)) return { reason: 'revoked', until: 0, scope: 'account', safe: false, revoked: true }
    if (retry && until > now) return { reason: 'rate-limit', until, scope: 'model', safe: false }
    if (wbCanRenewChallenge(headers, text)) return { reason: 'authentication', until: until || now + 60000, scope: 'account', safe: false }
    return null
  }
  if (status === 403 || WB_REFUSED.test(text || '') || wbIsRestricted(400, { code, msg: e.message || env.msg || '' })) return { reason: 'restricted', until: 0, scope: 'account', safe: false }
  if (String(code) === '14018') return { reason: 'balance-exhausted', until: reset, scope: 'account', safe: true }
  if (String(code) === '6004') {
    // 6004 is per account × model only. Its reset is the upstream instant in the body, or the
    // next Beijing daily window when the body names none — never a permanent block or a short
    // Retry-After timer.
    return { reason: 'model-quota', until: reset || wbRouteNextBeijingMidnight(now), scope: 'model', safe: true, resetSource: reset ? 'upstream' : 'window' }
  }
  // A model WorkBuddy says is offline (11166) rests alone and never replays (magpie offlineSaid).
  if (String(code) === '11166' || /model \[[^\]\s]{1,200}\] is offline/i.test(text || '')) return { reason: 'model-offline', until: now + 7 * 86400000, scope: 'model', safe: true }
  // A channel / risk rejection stops this request; it never triggers identity changes or replay.
  if (status === 429) {
    if (wbTrialNotActivated(text, code)) return { reason: 'trial-not-activated', until: until || now + WB_TRIAL_REFUSAL_COOLDOWN_MS, scope: 'account', safe: true }
    return { reason: 'rate-limit', until: until || now + 60000, scope: 'account', safe: true }
  }
  return null
}

// ---- per-model quota windows (estimated, local usage, 5% reserve) --------------------------

function wbQuotaModelBase(model) {
  const s = String(model || '')
  const i = s.lastIndexOf('@')
  return i > 0 ? s.slice(0, i) : s
}

function wbQuotaWindowFor(site, model, capAliases) {
  const base = wbQuotaModelBase(model)
  if (!base) return null
  for (const win of WB_MODEL_QUOTA_WINDOWS) {
    if (win.site !== site) continue
    if (base === win.model || (win.aliases || []).indexOf(base) >= 0) return win
  }
  const map = capAliases && typeof capAliases === 'object' ? capAliases[site] : null
  if (map && typeof map === 'object') {
    const raw = String(model || '')
    for (const id of Object.keys(map)) {
      const group = Array.isArray(map[id]) ? map[id] : []
      if (id !== base && id !== raw && !group.includes(base) && !group.includes(raw)) continue
      for (const win of WB_MODEL_QUOTA_WINDOWS) {
        if (win.site !== site) continue
        const ids = [win.model, ...(win.aliases || [])]
        if (ids.includes(id) || group.some((member) => ids.includes(member))) return win
      }
    }
  }
  return null
}

function wbQuotaWindowIds(win, site, capAliases) {
  const out = []
  const add = (v) => { if (typeof v === 'string' && v && out.indexOf(v) < 0) out.push(v) }
  if (win) {
    add(win.model)
    for (const a of win.aliases || []) add(a)
  }
  const map = capAliases && typeof capAliases === 'object' ? capAliases[site] : null
  if (map && typeof map === 'object') {
    for (const k of Object.keys(map)) {
      const group = Array.isArray(map[k]) ? map[k] : []
      const hit = (v) => !!(win && (v === win.model || (win.aliases || []).indexOf(v) >= 0))
      if (hit(k) || group.some(hit)) {
        add(k)
        for (const id of group) add(id)
      }
    }
  }
  return out
}

/** All model ids sharing a quota window or product-config alias group (for block lookups). */
function wbQuotaModelKeys(account, model, capAliases) {
  const site = account && account.site
  const out = []
  const add = (v) => { if (typeof v === 'string' && v && out.indexOf(v) < 0) out.push(v) }
  add(String(model || ''))
  const win = wbQuotaWindowFor(site, model, capAliases)
  if (win) {
    add(win.model)
    for (const a of win.aliases || []) add(a)
  }
  const map = capAliases && typeof capAliases === 'object' ? capAliases[site] : null
  const base = wbQuotaModelBase(model)
  if (map && typeof map === 'object') {
    for (const k of Object.keys(map)) {
      const group = Array.isArray(map[k]) ? map[k] : []
      if (k === model || k === base || group.indexOf(model) >= 0 || group.indexOf(base) >= 0) {
        add(k)
        for (const id of group) add(id)
      }
    }
  }
  return out
}

/** Canonical block key: a quota block on any alias covers the whole window/alias group. */
function wbRouteScopeModel(account, model, refusal, capAliases) {
  if (!refusal || refusal.scope !== 'model' || refusal.reason !== 'model-quota') return model
  const site = account && account.site
  const win = wbQuotaWindowFor(site, model, capAliases)
  if (win) return win.model
  const map = capAliases && typeof capAliases === 'object' ? capAliases[site] : null
  const base = wbQuotaModelBase(model)
  if (map && typeof map === 'object') {
    for (const k of Object.keys(map)) {
      const group = Array.isArray(map[k]) ? map[k] : []
      if (k === model || k === base || group.indexOf(model) >= 0 || group.indexOf(base) >= 0) return group[0] || k
    }
  }
  return model
}

/**
 * Tokens counted against a model quota window. WorkBuddy's prompt_tokens already includes
 * cached_tokens (real rows: total_tokens = prompt_tokens + completion_tokens and cached <= prompt),
 * so Magpie's measured "in + cache_read + out" equals prompt + completion here; adding
 * cached_tokens again would double-count it.
 */
function wbQuotaReason(reason) {
  return WB_QUOTA_REASONS.indexOf(String(reason || '')) >= 0
}

/** A quota window bucket key: account + canonical window model + window start + reset. */
function wbQuotaBucketKey(accountId, win, bounds) {
  return String(accountId || '').slice(0, 60) + '|' + win.model + '|' + Math.floor(Number(bounds.start) || 0) + '|' + Math.floor(Number(bounds.end) || 0)
}

function wbQuotaUsageClean(raw) {
  const out = { buckets: {} }
  const src = raw && typeof raw === 'object' && raw.buckets && typeof raw.buckets === 'object' ? raw.buckets : {}
  const keys = Object.keys(src).slice(0, WB_QUOTA_USAGE_MAX_BUCKETS)
  for (const k of keys) {
    const b = src[k]
    if (!b || typeof b !== 'object') continue
    const tokens = Number(b.tokens), calls = Number(b.calls)
    if (!Number.isFinite(tokens) || tokens < 0 || !Number.isFinite(calls) || calls < 0) continue
    out.buckets[String(k).slice(0, 200)] = { tokens: Math.floor(tokens), calls: Math.floor(calls), at: Number(b.at) || 0 }
  }
  return out
}

/** One-time seed from the existing live rows (0.4.25 and older had no persistent store). */
async function wbQuotaUsageSeedFromLive() {
  const out = { buckets: {} }
  const [rows, d, accounts] = await Promise.all([
    wbLiveSeedRows(),
    wbStoreGet('routing-state', {}, true),
    wbQuotaSeedAccounts || wbListAccounts(),
  ])
  const byId = new Map(accounts.map((a) => [a.id, a]))
  const now = Date.now()
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || row.state !== 'done' || wbLiveDiagnostic(row)) continue
    let account = byId.get(row.accountId)
    if (!row.accountId && row.accountName && row.uidTail) {
      const matches = accounts.filter((a) => a.site === row.site && (a.name || a.uid || a.id) === row.accountName && String(a.uid || '').slice(-6) === row.uidTail)
      if (matches.length === 1) account = matches[0]
    }
    if (!account || (row.site && account.site !== row.site)) continue
    const at = wbLiveEndedAt(row), tokens = wbUsageTokenTotal(row.usage)
    if (at && tokens > 0) wbQuotaUsageAddSync(out, account, account.site, row.model || row.requestedModel, tokens, at, d, now)
  }
  return out
}

function wbQuotaUsageAddSync(data, account, site, model, tokens, at, d, now) {
  if (!data || !account || !account.id) return false
  const aliases = d && d.capAliases && typeof d.capAliases === 'object' ? d.capAliases : {}
  const win = wbQuotaWindowFor(site, model, aliases)
  if (!win || win.site !== account.site) return false
  // API-key accounts have no personal quota window; their calls are not counted here.
  if (typeof wbIsKeyAccount === 'function' && wbIsKeyAccount(account)) return false
  const when = Number(at) || now
  const bounds = wbQuotaBounds(account, win, d, when)
  if (now >= bounds.end) return false
  const key = wbQuotaBucketKey(account.id, win, bounds)
  const prev = data.buckets[key] || { tokens: 0, calls: 0, at: 0 }
  prev.tokens += Math.max(0, Math.floor(Number(tokens) || 0))
  prev.calls += 1
  prev.at = when
  data.buckets[key] = prev
  // Drop buckets whose window has already reset (never by a manual refresh).
  wbQuotaPrune(data, now)
  const left = Object.keys(data.buckets)
  if (left.length > WB_QUOTA_USAGE_MAX_BUCKETS) {
    left.sort((a, b) => (Number(data.buckets[a].at) || 0) - (Number(data.buckets[b].at) || 0))
    while (left.length > WB_QUOTA_USAGE_MAX_BUCKETS) delete data.buckets[left.shift()]
  }
  return true
}

function wbQuotaPrune(data, now) {
  let dropped = false
  for (const key of Object.keys(data.buckets)) {
    const end = Number(key.slice(key.lastIndexOf('|') + 1))
    if (end && now >= end) { delete data.buckets[key]; dropped = true }
  }
  return dropped
}

/** Records token usage for the quota window before/at the live row ends (batched, never per token). */
function wbQuotaUsageRecord(account, site, model, tokens, at) {
  if (!account || !account.id || tokens <= 0 || !wbQuotaWindowFor(site, model, wbRouteData && wbRouteData.capAliases)) return Promise.resolve()
  return wbQuotaLedger.add((data) => wbQuotaUsageAddSync(data, account, site, model, tokens, at, wbRouteData, Date.now()))
}

/** Sums the persistent buckets of one account window, dropping the ones already reset. */
function wbQuotaPersistedUsed(data, account, win, bounds, now) {
  if (!data || !data.buckets || !account || !account.id) return { tokens: 0, calls: 0 }
  const prefix = String(account.id).slice(0, 60) + '|' + win.model + '|'
  let tokens = 0, calls = 0
  for (const k of Object.keys(data.buckets)) {
    if (k.indexOf(prefix) !== 0) continue
    const parts = k.split('|')
    const start = Number(parts[parts.length - 2]) || 0, end = Number(parts[parts.length - 1]) || 0
    if (end && now >= end) continue
    const b = data.buckets[k]
    if (start >= bounds.end || (start < bounds.start && !(end === bounds.end && b.at >= bounds.start && b.at < bounds.end))) continue
    tokens += Number(b.tokens) || 0
    calls += Number(b.calls) || 0
  }
  return { tokens: tokens, calls: calls }
}

function wbQuotaActiveBlockFor(d, account, ids, now) {
  if (!account || !d || !d.blocks || typeof d.blocks !== 'object') return null
  let best = null
  for (const id of ids) {
    const b = d.blocks[account.id + '|' + id]
    if (!b || typeof b !== 'object' || !wbQuotaReason(b.reason)) continue
    if ((account.loginAt || 0) > (Number(b.loginAt) || 0)) continue
    if (!b.until || now >= Number(b.until)) continue
    if (!best || Number(b.until) > Number(best.until)) best = b
  }
  return best
}

function wbQuotaNaturalWindow(now, spanMs) {
  const dayStart = Math.floor((now + WB_BJ_MS) / 86400000) * 86400000 - WB_BJ_MS
  const dayEnd = dayStart + 86400000
  const span = Number(spanMs) > 0 && Number(spanMs) < 86400000 ? Number(spanMs) : 86400000
  if (span >= 86400000) return { start: dayStart, end: dayEnd, spanMs: 86400000 }
  const slot = Math.floor((now - dayStart) / span)
  const start = dayStart + slot * span
  return { start: start, end: Math.min(start + span, dayEnd), spanMs: span }
}

function wbQuotaBounds(account, win, d, at) {
  const aliases = d && d.capAliases || {}
  const block = wbQuotaActiveBlockFor(d, account, wbQuotaWindowIds(win, account.site, aliases), at)
  if (block && block.reason === 'model-quota') {
    const end = Number(block.until), start = Math.max(0, Number(block.windowStart) || end - win.spanMs)
    if (at >= start) return { start: start, end: end, spanMs: win.spanMs }
  }
  const bounds = wbQuotaNaturalWindow(at, win.spanMs)
  const anchor = Number(d && d.quotaResets && d.quotaResets[account.id + '|' + win.model]) || 0
  if (anchor > bounds.start && anchor <= at && anchor < bounds.end) bounds.start = anchor
  return bounds
}

function wbQuotaAccountState(account, win, usage, d, now) {
  if (!account || !win) return null
  const aliases = d && d.capAliases || {}
  const ids = wbQuotaWindowIds(win, account.site, aliases)
  const block = wbQuotaActiveBlockFor(d, account, ids, now)
  const bounds = wbQuotaBounds(account, win, d, now)
  const resetSource = block && block.resetSource === 'upstream' ? 'upstream' : 'window'
  const { tokens: used, calls } = wbQuotaPersistedUsed(usage, account, win, bounds, now)
  const quota = win.cap
  const reserveAt = Math.ceil(quota * WB_MODEL_QUOTA_RESERVE)
  // Upstream said the quota is reached while local usage is lower: show the bar as full.
  const upstreamLimited = !!(block && block.reason === 'model-quota')
  const shownUsed = upstreamLimited && used < quota ? quota : used
  const percent = quota > 0 ? Math.min(100, Math.round((shownUsed / quota) * 1000) / 10) : 0
  return {
    win: win,
    ids: ids,
    quota: quota,
    used: shownUsed,
    rawUsed: used,
    calls: calls,
    percent: percent,
    windowStart: bounds.start,
    resetAt: bounds.end,
    spanMs: win.spanMs,
    resetSource: resetSource,
    reserveAt: reserveAt,
    reserveReached: used >= reserveAt,
    blocked: !!block,
    upstreamLimited: upstreamLimited,
    reserveBlocked: !!(block && block.reason === 'model-quota-reserve'),
    blockReason: block ? String(block.reason || '') : '',
    estimated: true,
  }
}

/** Creates a model-quota-reserve block when local usage reached 95% of the window. */
async function wbRouteApplyQuotaReserves(d, accounts, site, model, now, seedAccounts = accounts) {
  const aliases = d && d.capAliases && typeof d.capAliases === 'object' ? d.capAliases : {}
  const win = wbQuotaWindowFor(site, model, aliases)
  if (!win) return false
  const usage = await wbQuotaUsageSnapshot(seedAccounts, true)
  let changed = false
  for (const a of accounts || []) {
    if (!a || a.site !== win.site || a.expired) continue
    if (typeof wbIsKeyAccount === 'function' && wbIsKeyAccount(a)) continue
    const ids = wbQuotaWindowIds(win, a.site, aliases)
    if (wbQuotaActiveBlockFor(d, a, ids, now)) continue
    // Never overwrite another active model block (e.g. model-offline) with the reserve.
    let occupied = false
    for (const id of ids.concat([win.model])) {
      const existing = d.blocks && d.blocks[a.id + '|' + id]
      if (existing && typeof existing === 'object' && (!existing.until || Number(existing.until) > now) && (a.loginAt || 0) <= (Number(existing.loginAt) || 0)) { occupied = true; break }
    }
    if (occupied) continue
    const state = wbQuotaAccountState(a, win, usage, d, now)
    if (!state || !state.reserveReached || !(state.resetAt > now)) continue
    d.blocks[a.id + '|' + win.model] = {
      reason: 'model-quota-reserve',
      until: state.resetAt,
      at: now,
      balanceAt: Number((a.credits || {}).at) || 0,
      loginAt: a.loginAt || 0,
      windowStart: state.windowStart,
      resetSource: state.resetSource,
      estimated: true,
    }
    changed = true
  }
  return changed
}

/** Per-account limited-model rows for the account card: numbers only, estimated/local marked. */
function wbQuotaModelLimits(account, usage, routingState, now, names) {
  if (!account || !account.site) return []
  const d = routingState && typeof routingState === 'object' ? routingState : {}
  const out = []
  const seen = {}
  for (const win of WB_MODEL_QUOTA_WINDOWS) {
    if (win.site !== account.site || seen[win.model]) continue
    seen[win.model] = true
    const state = wbQuotaAccountState(account, win, usage, d, now)
    if (!state) continue
    if (!(state.used > 0 || state.blocked)) continue
    let name = ''
    if (names && typeof names === 'object') {
      name = names[win.model] || ''
      if (!name) for (const a of win.aliases || []) { if (names[a]) { name = names[a]; break } }
    }
    out.push({
      model: win.model,
      name: String(name || win.model).slice(0, 120),
      aliases: (win.aliases || []).slice(),
      quota: state.quota,
      used: state.used,
      calls: state.calls,
      percent: state.percent,
      estimated: true,
      quotaSource: 'estimated',
      usedSource: 'local',
      spanMs: state.spanMs,
      windowStart: state.windowStart,
      resetAt: state.resetAt,
      resetSource: state.resetSource,
      reservePercent: 5,
      reserveAt: state.reserveAt,
      blocked: state.blocked,
      blockReason: state.blockReason,
      upstreamLimited: state.upstreamLimited,
    })
  }
  // Also show active per-model routing blocks that are not in the fixed quota window list yet
  // (e.g. hy4.1-flash). Each blocked model gets its own card instead of only deepseek.
  const blocks = d && d.blocks && typeof d.blocks === 'object' ? d.blocks : {}
  for (const key of Object.keys(blocks)) {
    const cut = key.indexOf('|')
    if (cut < 0 || key.slice(0, cut) !== account.id) continue
    const model = key.slice(cut + 1)
    if (!model || model === '*' || seen[model]) continue
    const b = blocks[key]
    if (!b || typeof b !== 'object') continue
    if (b.until && now >= b.until) continue
    if ((account.loginAt || 0) > (b.loginAt || 0)) continue
    const reason = String(b.reason || '')
    if (!['model-quota', 'model-quota-reserve', 'model-offline'].includes(reason)) continue
    seen[model] = true
    let name = ''
    if (names && typeof names === 'object') {
      name = names[model] || ''
      if (!name) {
        for (const win of WB_MODEL_QUOTA_WINDOWS) {
          if (win.site !== account.site || !(win.aliases || []).includes(model)) continue
          name = names[win.model] || ''
          if (name) break
        }
      }
    }
    out.push({
      model: model,
      name: String(name || model).slice(0, 120),
      aliases: [],
      quota: 0,
      used: 0,
      calls: 0,
      percent: 0,
      estimated: false,
      quotaSource: 'upstream',
      usedSource: 'upstream',
      spanMs: 0,
      windowStart: 0,
      resetAt: Number(b.until) || 0,
      resetSource: b.resetSource || 'upstream',
      reservePercent: 5,
      reserveAt: 0,
      blocked: true,
      blockReason: reason,
      upstreamLimited: reason === 'model-quota',
    })
  }
  return out
}

/** Reads the persistent quota usage for the snapshot (never throws, never writes). */
async function wbQuotaUsageSnapshot(accounts, required) {
  if (accounts) wbQuotaSeedAccounts = accounts
  try {
    const data = await wbQuotaLedger.get()
    await wbQuotaLedger.add((current) => wbQuotaPrune(current, Date.now()), true)
    return data
  } catch (e) {
    if (required) throw e
    return { buckets: {} }
  } finally { wbQuotaSeedAccounts = null }
}

async function wbRouteBlock(account, model, refusal, kind) {
  if (!refusal) return
  // A revoked sign-in stays off for routing (persisted in prefs) until the user signs in again.
  if (refusal.reason === 'revoked' && account && account.id) {
    await wbRouteSetAutoDisabled(account.id, true, 'revoked')
    await wbNoteAccountError(account, wbErr('登录被 WorkBuddy 撤销', { status: 401, signInGone: true })).catch(() => {})
  }
  return wbRouteAtomic(async (d) => {
    const aliases = d.capAliases && typeof d.capAliases === 'object' ? d.capAliases : {}
    const keyModel = refusal.scope === 'model' ? wbRouteScopeModel(account, model, refusal, aliases) : '*'
    const block = { reason: refusal.reason, until: refusal.until || 0, at: Date.now(), balanceAt: Number((account.credits || {}).at) || 0, loginAt: account.loginAt || 0 }
    if (refusal.resetSource) block.resetSource = refusal.resetSource
    if (kind) block.kind = String(kind).slice(0, 32)
    if (refusal.scope === 'model' && refusal.reason === 'model-quota' && block.until) {
      const win = wbQuotaWindowFor(account.site, model, aliases)
      if (win) {
        block.windowStart = Math.max(0, block.until - win.spanMs)
        // Remember the upstream reset instant so once the block expires local usage before
        // that instant is not counted again in the new window.
        d.quotaResets = d.quotaResets && typeof d.quotaResets === 'object' ? d.quotaResets : {}
        d.quotaResets[account.id + '|' + keyModel] = block.until
      }
    }
    d.blocks[account.id + '|' + keyModel] = block
    await wbRoutePersist(d)
  })
}

/** Words that mean WorkBuddy revoked the sign-in (refresh token revoked / invalid_grant / 12153 revoked). */
function wbRevokedReason(text) {
  const s = String(text || '').toLowerCase()
  if (!s) return false
  if (/invalid_grant|refresh[ _-]?token[ _-]?revoked|refresh token revoked|token has been revoked|externalrevocation/.test(s)) return true
  return /revoked|撤销|吊销/.test(s) && /refresh|grant|token|续期|登录|会话/.test(s)
}

/**
 * Persists routing on/off for a revoked account. `disabled = true` switches chat routing off
 * with an `autoDisabled` flag; `disabled = false` restores routing only when that flag is set
 * (a manual off switch is never turned back on by signing in).
 */
async function wbRouteSetAutoDisabled(accountId, disabled, reason) {
  if (!accountId) return false
  let changed = false
  await wbSavePrefs((current) => {
    const routing = wbRoutePrefs(current.routing)
    const prev = routing.accounts[accountId] || { enabled: true, order: 0, weight: 1 }
    if (disabled) {
      // Already off (either auto-disabled earlier or manually switched off): leave the flag as it is.
      if (prev.enabled === false) return { routing: routing }
      routing.accounts[accountId] = Object.assign({}, prev, { enabled: false, autoDisabled: true, autoDisabledReason: String(reason || 'revoked').slice(0, 120), autoDisabledAt: Date.now() })
      changed = true
    } else {
      if (prev.autoDisabled !== true) return { routing: routing }
      const next = Object.assign({}, prev, { enabled: true })
      delete next.autoDisabled
      delete next.autoDisabledReason
      delete next.autoDisabledAt
      routing.accounts[accountId] = next
      changed = true
    }
    return { routing: routing }
  })
  return changed
}

const WB_ROUTE_REASON_LABELS = {
  'rate-limit': '上游限流',
  'balance-exhausted': '积分耗尽',
  'balance-empty': '积分不足',
  'balance-reserve': '预留 20 积分（余额低于 20）',
  'model-quota': '模型额度用满',
  'model-quota-reserve': '模型额度预留（剩 5%）',
  'model-offline': '模型已下线',
  authentication: '登录凭证失效',
  'chat-gateway': '聊天网关暂时拒绝此模型',
  'cli-busy': '本机 CLI 账号正在处理其他会话',
  'cli-login': '本机 CLI 登录需重新核验',
  revoked: '会话已吊销',
  restricted: '账号受限',
  'quota-state-capacity': '额度状态容量上限',
  'trial-not-activated': '试用未激活',
}

function wbRouteReasonLabel(reason) {
  return WB_ROUTE_REASON_LABELS[String(reason || '')] || String(reason || '限制')
}

/** Active routing blocks per account id from the routing-state record (expired / recovered ones left out). */
function wbRouteActiveBlocks(routingState, accounts, now) {
  const out = {}
  const blocks = routingState && routingState.blocks && typeof routingState.blocks === 'object' ? routingState.blocks : {}
  for (const a of accounts || []) {
    if (!a || !a.id) continue
    const list = []
    for (const key of Object.keys(blocks)) {
      const cut = key.indexOf('|')
      if (cut < 0 || key.slice(0, cut) !== a.id) continue
      const b = blocks[key]
      if (!b || typeof b !== 'object') continue
      const model = key.slice(cut + 1)
      if (b.until && now >= b.until) continue
      if ((a.loginAt || 0) > (b.loginAt || 0)) continue
      const bal = a.credits || {}
      if (b.reason === 'balance-exhausted' && bal.at > b.balanceAt && bal.at >= b.at && bal.total > 0) continue
        // kind tags the record (e.g. 'image' / 'video') so the panel can show only the real catalogue models.
      list.push({ model: model === '*' ? '' : model, reason: String(b.reason || ''), label: wbRouteReasonLabel(b.reason), until: Number(b.until) || 0, at: Number(b.at) || 0, ...(b.kind ? { kind: String(b.kind).slice(0, 32) } : {}) })
    }
    list.sort((x, y) => (y.until || Infinity) - (x.until || Infinity) || x.model.localeCompare(y.model))
    if (list.length) out[a.id] = list
  }
  return out
}

/** "MM-DD HH:MM" when not today, else "HH:MM" (Beijing time), for cooldown summaries. */
function wbRouteWhenText(until, now) {
  const at = Number(until) || 0
  if (!at) return ''
  return wbDay(at) === wbDay(now) ? wbClock(at) : wbDay(at) + ' ' + wbClock(at)
}

/** One-line cooldown / reset summary of an account's active routing blocks, for status views and tools. */
function wbRouteBlocksText(blocks, now) {
  const at = now === undefined ? Date.now() : now
  const parts = []
  for (const b of Array.isArray(blocks) ? blocks : []) {
    const kindLabel = b.kind === 'image' ? '图片模型 ' : b.kind === 'video' ? '视频模型 ' : ''
    const who = b.model ? (kindLabel ? kindLabel + b.model : '模型 ' + b.model) : '账号'
    if (b.until && b.until > at) parts.push(who + ' 冷却至 ' + wbRouteWhenText(b.until, at) + '（' + wbRouteReasonLabel(b.reason) + '）')
    else parts.push(who + ' 已暂停路由（' + wbRouteReasonLabel(b.reason) + '，重新登录或手动启用后恢复）')
  }
  return parts.join('；')
}

function wbRouteCheckBlocked(d, a, model, now) {
  const aliases = d && d.capAliases && typeof d.capAliases === 'object' ? d.capAliases : {}
  const keys = [a.id + '|*']
  for (const k of wbQuotaModelKeys(a, model, aliases)) keys.push(a.id + '|' + k)
  let changed = false
  for (const key of keys) {
    const b = d.blocks[key]
    if (!b) continue
    const balance = a.credits || {}
    const recovered = b.reason === 'balance-exhausted' && balance.at > b.balanceAt && balance.at >= b.at && balance.total > 0
    if ((b.until && now >= b.until) || recovered || (a.loginAt || 0) > (b.loginAt || 0)) { delete d.blocks[key]; changed = true; continue }
    return { block: b, changed: changed }
  }
  return { block: null, changed: changed }
}

function wbRouteBlocked(d, a, model, now) {
  return wbRouteCheckBlocked(d, a, model, now).block
}

async function wbRouteRecover(id) {
  if (!id) return
  const account = await wbLoadAccount(id)
  const balance = account && account.credits ? account.credits : null
  // A successful refresh clears unknown model/channel restrictions and any cooldown that has
  // already elapsed; a balance-exhausted block lifts only when the fresh balance is positive.
  return wbRouteAtomic(async (d) => {
    const now = Date.now()
    let changed = false
    for (const k of Object.keys(d.blocks)) {
      if (k.split('|')[0] !== id) continue
      const b = d.blocks[k]
      if (!b || typeof b !== 'object') {
        delete d.blocks[k]
        changed = true
        continue
      }
      if (!b.until) {
        if (b.reason === 'balance-exhausted') {
          const total = Number(balance && balance.total)
          const at = Number(balance && balance.at) || 0
          if (Number.isFinite(total) && total > 0 && at > (Number(b.balanceAt) || 0) && at >= (Number(b.at) || 0)) {
            delete d.blocks[k]
            changed = true
          }
        } else {
          delete d.blocks[k]
          changed = true
        }
      } else if (now >= Number(b.until)) {
        delete d.blocks[k]
        changed = true
      }
    }
    if (changed) await wbRoutePersist(d)
  })
}

function wbRouteAccountEnabled(routing, id) {
  const opt = routing && routing.accounts && routing.accounts[id]
  return !opt || opt.enabled !== false
}

/** Boot normalization: accounts whose sign-in was revoked upstream get persistent routing off. */
async function wbNormalizeRevokedAccounts() {
  try {
    const accounts = await wbListAccounts()
    for (const a of accounts) {
      if (!a || !a.expired) continue
      if (!wbRevokedReason(String(a.expiredReason || '') + ' ' + String(a.lastError || ''))) continue
      const prefs = await wbLoadPrefs()
      const opt = prefs.routing && prefs.routing.accounts ? prefs.routing.accounts[a.id] : null
      if (opt && opt.enabled === false && opt.autoDisabled === true) continue
      await wbRouteSetAutoDisabled(a.id, true, a.expiredReason || a.lastError || 'revoked')
    }
  } catch (e) {
    console.error('normalize revoked accounts: ' + (e && e.message))
  }
}



/** Whether a model id looks like a chat model rather than a media/speech/embedding service name. */
function wbChatModelLike(model) {
  const m = String(model || '')
  if (!m || m === 'workbuddy-tts' || m === 'workbuddy-transcribe' || /^bge-/.test(m)) return false
  if (/^(hunyuan-image|kling-video|minimax-video|video-|image-)/.test(m)) return false
  return true
}

function wbRouteDefaultSite(all, p) {
  return all.some((a) => a.site === 'workbuddy' && !a.expired && wbRouteAccountEnabled(p, a.id)) ? 'workbuddy' : all.some((a) => a.site === 'workbuddy-ai' && !a.expired && wbRouteAccountEnabled(p, a.id)) ? 'workbuddy-ai' : all.some((a) => a.site === 'workbuddy' && !a.expired) ? 'workbuddy' : 'workbuddy-ai'
}

async function wbRouteSelect(body, path, tried, turnKey, opts) {
  const options = opts || {}
  const cli = options.cliOnly
  const picked = await wbForwardPick(body, path)
  // Media / speech / embedding identifiers (workbuddy:hunyuan-image-alpha, workbuddy:bge-m3,
  // plain video model ids) are not chat models: they skip the chat catalogue checks.
  const synthetic = options.ignoreCatalog === true || !wbChatModelLike(picked.model)
  return wbRouteAtomic(async (d) => {
    const [all, prefs] = await Promise.all([wbListAccounts(), wbLoadPrefs()])
    if (options.chat && !cli) {
      wbChatLogins = new Map(all.map(a => [a.id, a.loginAt || 0]))
      if (!wbChatHealthSeeded) {
        const rows = await wbLiveSeedRows().catch(() => [])
        for (let i = rows.length - 1; i >= 0; i--) wbObserveChat(rows[i])
        wbChatHealthSeeded = true
      }
    }
    const p = prefs.routing, now = Date.now()
    // An unqualified model resolves its build once; subsequent attempts pass an explicit build.
    const site = picked.siteId || wbRouteDefaultSite(all, p)
    const model = picked.model, candidates = [], skips = []
    let pool = all.filter(a => a.site === site)
    const routes = new Map()
    if (cli || (options.cliGrants && options.chat && site === 'workbuddy')) {
      const conflict = { siteId: site, model, cliConflict: true, trace: { mode: p.mode, reason: 'cli-conflict', candidates: 0, skips, attempts: [] } }
      if (!options.chat || site !== 'workbuddy' || (cli && synthetic)) return conflict
      await wbLoadCliHistory()
      const grants = new Map(options.cliGrants.map(g => [g.id, g]))
      const counts = new Map()
      for (const a of pool) counts.set(a.uid, (counts.get(a.uid) || 0) + 1)
      const original = pool
      pool = pool.filter(a => {
        const binding = grants.get(a.id)
        if (cli && (!binding || (p.mode === 'manual' && p.manual[site] !== a.id))) return false
        if (binding && (counts.get(a.uid) !== 1 || !wbCliMatches(binding, a))) return false
        const route = { prefix: site + '|' + model + '|', only: !!cli, turn: turnKey, conversation: options.conversation,
          continuation: options.continuation || !!body.conversation_id, history: options.continuation,
          id: a.id, loginAt: a.loginAt || 0, revision: binding?.revision }
        const reason = wbCliRouteReason(route)
        if (!reason) return false
        if (binding) routes.set(a.id, { binding, route, reason })
        return true
      })
      if (!pool.length && (cli || original.length)) return conflict
    }
    const smartChat = options.chat && !cli && p.mode === 'smart'
    const busy = new Map()
    if (smartChat) {
      // Re-selection after a safe quota refusal releases only this request's slot.
      wbChatActive.delete(options.live)
      for (const slot of wbChatActive.values()) busy.set(slot.id, (busy.get(slot.id) || 0) + 1)
    }
    let next = 0, routeDirty = false
    // Per-model quota reserve: if local usage reached 95% of a measured model window, keep the
    // last 5% by resting that model on that account until the window resets (persisted block).
    if (await wbRouteApplyQuotaReserves(d, pool, site, model, now, options.cliGrants ? all : pool)) routeDirty = true
    // Shared context stats when the caller already counted them (never scan a big body twice).
    const ctx = synthetic ? null : options.context !== undefined ? options.context : wbContextStats(body), needed = (ctx ? ctx.total : 0) + Math.max(0, Number(body.max_tokens || body.max_completion_tokens) || 0)
    const cliBusy = routes.size && new Set([...wbCliSlots.values()].map(slot => slot.id))
    for (const a of pool) {
      const opt = p.accounts[a.id] || { enabled: true, order: 0, weight: 1 }
      const cat = d.catalogs[a.id]
      const known = !synthetic && cat && cat.identity === wbIdentityOf(a) && now - cat.at < WB_CATALOG_TTL_MS ? cat.models : null
      const row = known && known.find((m) => m.id === model)
      // Only real catalogue facts: context window from /v3/config; no user supplied values.
      const capacity = synthetic ? 0 : (row && row.contextWindow) || 0
      const checked = wbRouteCheckBlocked(d, a, model, now)
      if (checked.changed) routeDirty = true
      const block = checked.block
      const balance = a.credits && Number.isFinite(a.credits.total) ? a.credits.total : null
      // API-key accounts have no known balance and no chat catalogue.
      const keyAccount = wbIsKeyAccount(a)
      // An explicit reset lifts a quota block even when the previous balance snapshot was zero.
      const reason = a.expired ? 'expired' : !opt.enabled ? 'disabled' : block ? block.reason : tried.has(a.id) ? 'already-attempted' : !synthetic && !keyAccount && balance !== null && balance <= 0 ? 'balance-empty' : balance !== null && balance < WB_BALANCE_RESERVE ? 'balance-reserve' : !synthetic && known && !row ? 'model-unavailable' : capacity && capacity < needed ? 'context-too-small' : p.mode === 'manual' && a.id !== p.manual[site] ? 'manual-other' : ''
      if (reason || (routes.has(a.id) && cliBusy.has(a.id))) {
        skips.push({ account: a.name || a.id, reason: reason || 'cli-busy', until: block ? block.until : 0 })
        if (block && block.until && (!next || block.until < next)) next = block.until
        continue
      }
      const expiry = a.credits && (a.credits.soonest > now ? a.credits.soonest : a.credits.resets > now ? a.credits.resets : 0) || 0
      const recent = smartChat && wbChatHealth.get(JSON.stringify([a.id, model]))
      const health = recent && recent.until > now && recent.start >= (a.loginAt || 0) ? recent : null
      const speed = d.speed[a.id + '|' + model]
      const promo = row ? wbLivePromoOf(row.promos, now) : null
      // Official catalogue facts only: credit multiplier (`rate`) as the price proxy,
      // free when the rate is 0 or a live promotion is free, expiry from that promotion.
      const price = row && typeof row.rate === 'number' && Number.isFinite(row.rate) ? row.rate : row ? null : undefined
      const free = !!(row && (row.rate === 0 || (promo && promo.free)))
      // Free tier expiry: a free live promotion's end; a permanently free model counts as free without an end.
      const freeUntil = promo && promo.free && promo.until > now ? promo.until : 0
      candidates.push({ a, opt, balance, expiry, healthy: !!health, capacity, price: price, free: free, hasFree: free, freeUntil: freeUntil, pace: balance !== null && expiry ? balance / Math.max((expiry - now) / 3600000, 1 / 60) : null, speed: speed && now - speed.at < 86400000 ? speed : null })
    }
    if (routeDirty) await wbRoutePersist(d)
    // Keep a failed login available for a later check on its own conversation.
    // Prefer a working CLI for unrelated chats without retrying a refused one.
    if (routes.size > 1) {
      const failed = c => ['login', 'mismatch'].includes(wbCliStatus.get(routes.get(c.a.id)?.binding.revision))
      if (candidates.some(c => routes.has(c.a.id) && !failed(c))) {
        for (let i = candidates.length - 1; i >= 0; i--) {
          if (!failed(candidates[i])) continue
          const { a } = candidates.splice(i, 1)[0]
          skips.push({ account: a.name || a.id, reason: 'cli-login', until: 0 })
        }
      }
    }
    const trace = { mode: p.mode, reason: '', candidates: candidates.length, skips: skips.slice(0, 30), attempts: [] }
    if (cli && !candidates.length) {
      trace.reason = skips[0]?.reason || 'no-candidates'
      const label = { disabled: '账号已禁用', 'model-unavailable': '模型不可用', 'context-too-small': '上下文超过模型限制' }[trace.reason] || wbRouteReasonLabel(trace.reason)
      return { siteId: site, model, trace, error: '本机 CLI 绑定账号暂不可用（' + label + '），未发送聊天。', retryAfter: next ? Math.max(1, Math.ceil((next - now) / 1000)) : 0 }
    }
    if (!candidates.length) return { siteId: site, model, trace, error: '没有可用账号，请登录或刷新受限账号 / No available account; sign in or refresh restricted accounts', retryAfter: next ? Math.max(1, Math.ceil((next - now) / 1000)) : 0 }
    const scope = options.scopeModel || model
    const key = site + '|' + scope + '|' + p.mode
    const cursors = cli ? wbCliCursors : d.cursors
    if (!cursors[key]) cursors[key] = { index: 0, current: '', weights: {}, count: 0 }
    const cursor = cursors[key]
    const asc = (x, y) => (x === null || x === undefined || !Number.isFinite(x) ? Infinity : x) - (y === null || y === undefined || !Number.isFinite(y) ? Infinity : y)
    const order = (a, b) => a.opt.order - b.opt.order || pool.indexOf(a.a) - pool.indexOf(b.a)
    const smart = (a, b) => asc(a.expiry || null, b.expiry || null) || order(a, b)
    candidates.sort(order)
    for (const [k, v] of wbRouteTurns) if (now - v.at > WB_CHAT_AFFINITY_MS) wbRouteTurns.delete(k)
    const stickyKey = key + '|' + turnKey
    const sticky = !cli && turnKey && wbRouteTurns.get(stickyKey)
    const session = smartChat && options.conversation && key + '|' + options.conversation
    const bound = session && options.continuation && wbChatSessions.get(session)
    // A client's retry of the refused turn must not transfer its payload to a peer.
    let chosen = sticky && candidates.find((c) => c.a.id === sticky.id)
    if (chosen) trace.reason = 'same-turn'
    if (!chosen && bound && now - bound.at < WB_CHAT_AFFINITY_MS) {
      chosen = candidates.find(c => c.a.id === bound.id && c.a.loginAt === bound.loginAt)
      if (chosen) trace.reason = 'same-session'
    }
    if (!chosen && ['drain', 'pace-drain'].includes(p.mode)) chosen = candidates.find((c) => c.a.id === cursor.current)
    if (chosen && !trace.reason) trace.reason = 'continue-until-unavailable'
    if (!chosen) {
      switch (p.mode) {
        case 'smart': candidates.sort((a, b) => (busy.get(a.a.id) || 0) - (busy.get(b.a.id) || 0) || Number(b.healthy) - Number(a.healthy) || smart(a, b)); break
        case 'drain': candidates.sort(smart); break
        case 'usage': candidates.sort((a, b) => asc(a.balance === null ? null : -a.balance, b.balance === null ? null : -b.balance) || order(a, b)); break
        case 'pace': case 'pace-drain': candidates.sort((a, b) => asc(a.pace === null ? null : -a.pace, b.pace === null ? null : -b.pace) || smart(a, b)); break
        case 'cheap': candidates.sort((a, b) => asc(a.price, b.price) || smart(a, b)); break
        case 'fit': candidates.sort((a, b) => asc(a.capacity || null, b.capacity || null) || smart(a, b)); break
        case 'free': case 'free-cheap': case 'expiring': candidates.sort((a, b) => Number(b.free) - Number(a.free) || (p.mode === 'expiring' && a.free && b.free ? asc(a.freeUntil || null, b.freeUntil || null) : 0) || (p.mode === 'free-cheap' ? asc(a.price, b.price) : 0) || smart(a, b)); break
        case 'rotate': { const i = cursor.index++ % candidates.length; chosen = candidates[i]; break }
        case 'weight': {
          let total = 0
          for (const c of candidates) { total += c.opt.weight; cursor.weights[c.a.id] = (cursor.weights[c.a.id] || 0) + c.opt.weight }
          chosen = candidates.reduce((a, b) => cursor.weights[a.a.id] >= cursor.weights[b.a.id] ? a : b)
          cursor.weights[chosen.a.id] -= total
          break
        }
        case 'fast': {
          const unknown = candidates.filter((c) => !c.speed)
          candidates.sort((a, b) => asc(a.speed ? a.speed.score : null, b.speed ? b.speed.score : null) || order(a, b))
          if (unknown.length && cursor.count++ % 5 === 0) chosen = unknown[cursor.index++ % unknown.length]
          if (!chosen && candidates.some((c) => c.speed)) {
            const measured = candidates.filter((c) => c.speed)
            const fastest = Math.max(1, measured[0].speed.score)
            let total = 0
            for (const c of measured) { const weight = Math.max(1, Math.round(100 * fastest / Math.max(1, c.speed.score))); total += weight; cursor.weights[c.a.id] = (cursor.weights[c.a.id] || 0) + weight }
            chosen = measured.reduce((a, b) => cursor.weights[a.a.id] >= cursor.weights[b.a.id] ? a : b)
            cursor.weights[chosen.a.id] -= total
          }
          break
        }
      }
      chosen = chosen || candidates[0]
      trace.reason = p.mode
    }
    const dimensions = { smart: 'expiry', drain: 'expiry', usage: 'balance', pace: 'pace', 'pace-drain': 'pace', cheap: 'price', fit: 'capacity', expiring: 'freeUntil', 'free-cheap': 'price', free: 'free', fast: 'speed' }
    const dimension = dimensions[p.mode]
    if (dimension && candidates.every((c) => c[dimension] === null || c[dimension] === undefined || (['expiry', 'capacity', 'freeUntil'].includes(dimension) && !c[dimension]) || (dimension === 'free' && !c.hasFree))) trace.note = 'insufficient-data'
    else if (dimension && candidates.length > 1 && candidates.every((c) => c[dimension] === candidates[0][dimension])) trace.note = 'same-model-no-difference'
    cursor.current = chosen.a.id
    const local = routes.get(chosen.a.id)
    if (local) {
      if (local.reason !== 'local') trace.reason = local.reason
      if (!tried.size && options.live?.state === 'running') wbCliSlots.set(options.live, local.route)
    }
    if (smartChat && options.live?.state === 'running') wbChatActive.set(options.live, { id: chosen.a.id, session, loginAt: chosen.a.loginAt })
    if (!cli && turnKey) { wbRouteTurns.delete(stickyKey); wbRouteTurns.set(stickyKey, { id: chosen.a.id, at: now }); while (wbRouteTurns.size > 512) wbRouteTurns.delete(wbRouteTurns.keys().next().value) }
    while (Object.keys(cursors).length > 256) delete cursors[Object.keys(cursors)[0]]
    return { account: chosen.a, siteId: site, model, trace, ...(local ? { cliRoute: local.route, cliBinding: local.binding } : {}) }
  })
}

async function wbRouteSpeed(account, model, live, usage, success) {
  if (!success || !live || live.cliOnly || !live.stream || !(usage.completion_tokens > 0)) return
  if (!(live.tFirstByteMs >= 0) || !(typeof live.tPreparedMs === 'number') || !(typeof live.durationMs === 'number')) return
  return wbRouteAtomic(async (d) => {
    const key = account.id + '|' + model
    const score = Math.max(0, live.tFirstByteMs - (live.tPreparedMs || 0)) + Math.max(0, live.durationMs - live.tFirstByteMs) / usage.completion_tokens
    const old = d.speed[key]
    d.speed[key] = { score: old ? old.score * 0.7 + score * 0.3 : score, at: Date.now() }
    await wbRoutePersist(d)
  })
}
