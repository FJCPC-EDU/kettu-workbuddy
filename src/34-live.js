// Bounded metadata only. Persistence and page delivery never block a chat.
'use strict'
const WB_LIVE_LIMIT = 200
const WB_LIVE_LIMIT_MIN = 50
const WB_LIVE_LIMIT_MAX = 2000
// The first hello snapshot carries only the newest rows; the open live page asks for all rows.
const WB_LIVE_SNAPSHOT_LIMIT = 50
const WB_LIVE_PERSIST_DELAY = 60
// Kettu caps one host call's JSON at 1 MiB (PLUGIN_MESSAGE_LIMIT_CHARS = 1048576) and
// `storage.set 'forward-live' value` travels in one host call. Keep the persisted value
// under 900,000 UTF-8 bytes (chars <= bytes), whatever prefs.liveLimit is set to.
const WB_LIVE_STORE_MAX_BYTES = 900000
// One persisted row that grows beyond this is compacted (routing detail trimmed, long
// strings clipped) so a single pathological row cannot crowd out the others.
const WB_LIVE_ROW_MAX_BYTES = 8000
// Newest rows sent with one ui.postMessage (host limit 1 MiB; room for creditUsage/usage).
const WB_LIVE_PAGE_MAX_BYTES = 900000
// Snapshot messages carry accounts, providers, logs and more beside the live rows: budget them smaller.
const WB_LIVE_SNAPSHOT_MAX_BYTES = 500000
const WB_LIVE_USAGE_MAX_BYTES = 600000
const WB_CREDIT_DAILY_KEY = 'credit-daily'
// How many Beijing days the daily usage record keeps (for the Usage tab's recent strip).
const WB_USAGE_DAY_KEEP = 14
let wbLiveRows = null
let wbLiveQueue = Promise.resolve()
let wbLiveSequence = 0
let wbLiveAccountsCache = null
let wbLiveInitialRows
let wbLiveSeedRead
let wbLiveRedactionEpoch = 0
let wbLiveRedactedEpoch = -1
let wbLiveRelayIdentity = ''
let wbLivePushTimer = null
let wbLiveRevision = 0
const wbLiveFitted = new WeakMap()
const wbLiveActiveAccounts = new Map()
const wbLiveBalanceClaims = new Map()
let wbCreditDaily = null
const wbCreditLedger = wbLedger(WB_CREDIT_DAILY_KEY, WB_LIVE_PERSIST_DELAY, async () => {
  const saved = await wbStoreGet(WB_CREDIT_DAILY_KEY, null, true)
  const now = Date.now(), day = wbDay(now)
  const current = saved && saved.day === day
  const rows = (!current || !saved.metrics) ? (await wbLiveSeedRows()).map((row) => wbLiveSafe(row, wbLiveAccountsCache)) : []
  const data = current ? wbCreditNormalize(saved, day) : wbCreditSeed(rows, day)
  if (current && !saved.metrics) data.metrics = wbCreditSeed(rows, day).metrics
  if (saved && !current) {
    const old = wbCreditNormalize(saved, saved.day)
    wbCreditArchive(old)
    Object.assign(data.days, old.days)
    data.videoCredits = old.videoCredits
    data.spend = old.spend
  }
  wbCreditPrune(data, now)
  wbCreditDaily = data
  return { data: data, seed: !current || !saved.metrics }
})
let wbLiveLimitValue = WB_LIVE_LIMIT
let wbLiveLimitLoaded = false
let wbLivePersistTimer = null
let wbLivePersistPending = false

/** Clamps the user's "records to keep" preference into a safe integer (default 200). */
function wbLiveLimitOf(value) {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return WB_LIVE_LIMIT
  return Math.max(WB_LIVE_LIMIT_MIN, Math.min(WB_LIVE_LIMIT_MAX, Math.floor(n)))
}

function wbLiveLimit() {
  return wbLiveLimitValue
}

/** Rows the pages may see right now: the newest `liveLimit` of the in-memory buffer. */
function wbLiveVisibleRows() {
  return (wbLiveRows || []).slice(0, wbLiveLimit())
}

function wbLiveNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function wbLiveAccountChanged(account) {
  if (!wbLiveAccountsCache) return
  const match = wbLiveAccountsCache.find(a => a.id === account.id && WB_LIVE_SECRETS.every(k => a[k] === account[k]))
  if (match) Object.assign(match, { name: account.name, uid: account.uid, site: account.site })
  else if (account.id) {
    const entry = { id: account.id, name: wbDisplayName(account), uid: account.uid, site: account.site }
    for (const key of WB_LIVE_SECRETS) entry[key] = account[key]
    wbLiveAccountsCache.unshift(entry)
    wbLiveRedactionEpoch++
  }
}

const WB_LIVE_SECRETS = ['access', 'refresh', 'key', 'deviceToken', 'device_token']
function wbLiveRedact(value, accounts) {
  let text = String(value || '')
  // Remove every known token before truncation, including another account's.
  for (const account of accounts) {
    for (const key of WB_LIVE_SECRETS) {
      if (typeof account[key] === 'string' && account[key]) text = text.split(account[key]).join('[token]')
    }
  }
  return text
}

/** Whitelists and scrubs one live row. `accounts` is the account list read once by the caller. */
function wbLiveSafe(row, accounts) {
  const list = Array.isArray(accounts) ? accounts : []
  const src = row && typeof row === 'object' ? row : {}
  const out = {}
  for (const key of ['id', 'accountId', 'requestedModel', 'model', 'site', 'accountName', 'uidTail', 'path', 'state', 'stage', 'error', 'creditSource', 'kind', 'source']) {
    const value = wbLiveRedact(src[key], list)
    out[key] = wbMaskRelaySecrets(wbScrubText(value)).slice(0, key === 'error' ? 240 : 100)
  }
  for (const key of ['startedAt', 'endedAt', 'durationMs', 'status', 'messages', 'tools', 'maxTokens', 'credits', 'tPreparedMs', 'tOpenMs', 'tFirstByteMs', 'tEndMs']) {
    if (typeof src[key] === 'number' && Number.isFinite(src[key])) out[key] = src[key]
  }
  for (const key of ['outputChars', 'images', 'audioBytes', 'videoSeconds', 'embeddingCount']) {
    if (typeof src[key] === 'number' && Number.isFinite(src[key]) && src[key] >= 0) out[key] = src[key]
  }
  if (src.diagnostic === true) out.diagnostic = true
  out.stream = src.stream === true
  out.usage = {}
  for (const key of ['prompt_tokens', 'completion_tokens', 'total_tokens', 'cached_tokens']) {
    if (src.usage && typeof src.usage[key] === 'number' && Number.isFinite(src.usage[key]) && src.usage[key] >= 0) out.usage[key] = src.usage[key]
  }
  if (src.cacheObserved === true) out.cacheObserved = true
  if (src.routing && typeof src.routing === 'object') {
    const r = src.routing, safe = {}
    const clean = (v) => wbMaskRelaySecrets(wbScrubText(wbLiveRedact(v, list))).slice(0, 100)
    for (const k of ['mode', 'reason', 'note']) safe[k] = clean(r[k])
    safe.candidates = Math.max(0, Math.min(200, Number(r.candidates) || 0))
    for (const group of ['skips', 'attempts']) safe[group] = (Array.isArray(r[group]) ? r[group] : []).slice(0, 30).map((a) => {
      const v = { account: clean(a.account), reason: clean(a.reason) }
      for (const k of ['status', 'durationMs', 'until']) if (Number.isFinite(a[k]) && a[k] >= 0) v[k] = a[k]
      return v
    })
    out.routing = safe
  }
  if (src.context && typeof src.context === 'object' && !Array.isArray(src.context)) {
    const ctx = {}
    for (const key of ['system', 'tools', 'toolResults', 'conversation', 'total', 'messageCount', 'toolCount']) {
      const value = src.context[key]
      if (typeof value === 'number' && Number.isFinite(value) && value >= 0) ctx[key] = Math.floor(value)
    }
    if (Object.keys(ctx).length) {
      ctx.estimated = src.context.estimated === true
      out.context = ctx
    }
  }
  return out
}

function wbLiveRefreshRedaction() {
  const identity = wbAccessKeyCache + '\n' + wbForwardUrl
  if (wbLiveRedactedEpoch === wbLiveRedactionEpoch && identity === wbLiveRelayIdentity) return
  wbLiveRedactedEpoch = wbLiveRedactionEpoch
  wbLiveRelayIdentity = identity
  if (wbLiveRows) wbLiveRows = wbLiveRows.map((row) => wbLiveSafe(row, wbLiveAccountsCache))
  wbLiveRevision++
}

function wbLiveDiagnostic(row) {
  return !!(row && (row.diagnostic || /^\/v1\/(?:media\/(?:tasks|models)\/?$|videos\/(?!generations\/?$)[^/]+)/.test(row.path || '')))
}

function wbLiveEndedAt(row) {
  return Number(row.endedAt) || Number(row.startedAt) || 0
}

function wbUsageTokenTotal(usage) {
  const num = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0
  const u = usage || {}
  return typeof u.total_tokens === 'number' && Number.isFinite(u.total_tokens) && u.total_tokens >= 0
    ? u.total_tokens : num(u.prompt_tokens) + num(u.completion_tokens)
}

// ---- context composition (numbers only, never the text) ----------------------

// Rough token estimate: CJK characters count 1.5 per token, everything else 4 per token.
// QuickJS has no JIT: a per-character charCodeAt loop over a multi-megabyte body can take
// seconds and trip the plugin host's 2 s event limit. The regex passes below do the same
// count in compiled code (and pure ASCII skips the CJK pass entirely).
const WB_NON_ASCII_TEXT = /[^\x00-\x7f]/
const WB_CJK_TEXT = /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/g
function wbEstimateTokens(text) {
  const s = String(text === undefined || text === null ? '' : text)
  const len = s.length
  if (!len) return 0
  if (!WB_NON_ASCII_TEXT.test(s)) return Math.ceil(len / 4)
  const cjk = len - s.replace(WB_CJK_TEXT, '').length
  return Math.ceil(cjk / 1.5 + (len - cjk) / 4)
}

/** Estimates the token make-up of a chat request body. Only counts are returned. */
function wbContextStats(body) {
  if (!body || typeof body !== 'object' || !Array.isArray(body.messages) || !body.messages.length) return null
  const counts = { system: 0, tools: 0, toolResults: 0, conversation: 0 }
  const add = (key, text) => {
    if (typeof text === 'string' && text) counts[key] += wbEstimateTokens(text)
  }
  const addParts = (key, content) => {
    if (typeof content === 'string') {
      add(key, content)
      return
    }
    if (!Array.isArray(content)) return
    for (const part of content) {
      if (!part || typeof part !== 'object') continue
      const type = part.type === undefined ? 'text' : String(part.type)
      if (type === 'text' || type === 'input_text' || type === 'output_text') add(key, part.text)
      else if (type === 'tool_result' || type === 'tool-result') addParts('toolResults', part.content)
    }
  }
  addParts('system', body.system)
  for (const message of body.messages) {
    if (!message || typeof message !== 'object') continue
    const role = String(message.role || '')
    if (role === 'system' || role === 'developer') addParts('system', message.content)
    else if (role === 'tool') addParts('toolResults', message.content)
    else addParts('conversation', message.content)
  }
  let toolCount = 0
  if (Array.isArray(body.tools) && body.tools.length) {
    toolCount = body.tools.length
    try {
      counts.tools = wbEstimateTokens(JSON.stringify(body.tools))
    } catch (e) {
      counts.tools = 0
    }
  }
  return {
    system: counts.system,
    tools: counts.tools,
    toolResults: counts.toolResults,
    conversation: counts.conversation,
    total: counts.system + counts.tools + counts.toolResults + counts.conversation,
    estimated: true,
    messageCount: body.messages.length,
    toolCount: toolCount,
  }
}

// ---- daily credit usage (survives live clear and the live row window) ---------
// credit-daily holds today's used credits split by account, kind, model and source
// (http / mcp), plus call counts and token totals for every completed call (chat and
// non-chat media alike). Missing upstream credit is never invented: the call is counted
// in calls.* only and credits stay 0.

function wbCreditRound(value) {
  return Math.round((Number(value) || 0) * 1e6) / 1e6
}

/** Model key of a live row: strips the build prefix, leaves the model id. */
function wbCreditModelKey(model) {
  const s = String(model || '').replace(/^(?:workbuddy|workbuddy-ai):/, '').trim()
  return s.slice(0, 150)
}

function wbCreditCleanMap(raw, maxKey, positiveOnly) {
  const out = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const key of Object.keys(raw).slice(0, maxKey)) {
    const value = raw[key]
    if (typeof value === 'number' && Number.isFinite(value) && (positiveOnly ? value > 0 : value >= 0)) Object.defineProperty(out, String(key).slice(0, 150), { value: positiveOnly ? wbCreditRound(value) : value, enumerable: true, configurable: true, writable: true })
  }
  return out
}

function wbCreditCleanCounts(raw) {
  const out = { total: 0, byAccount: {}, byKind: {}, byModel: {}, bySource: {} }
  if (!raw || typeof raw !== 'object') return out
  out.total = typeof raw.total === 'number' && Number.isFinite(raw.total) && raw.total > 0 ? Math.floor(raw.total) : 0
  for (const key of ['byAccount', 'byKind', 'byModel', 'bySource']) out[key] = wbCreditCleanMap(raw[key], 200, false)
  return out
}

function wbCreditCleanNumberMap(raw) {
  const out = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const key of Object.keys(raw).slice(0, 200)) {
    const value = raw[key]
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) Object.defineProperty(out, String(key).slice(0, 150), { value: Math.round(value), enumerable: true, configurable: true, writable: true })
  }
  return out
}

function wbCreditEmpty(day) {
  return {
    day: day,
    total: 0,
    estimated: 0,
    count: 0,
    byAccount: {},
    byKind: {},
    byModel: {},
    bySource: {},
    estByAccount: {},
    estByModel: {},
    calls: { total: 0, byAccount: {}, byKind: {}, byModel: {}, bySource: {} },
    tokens: { total: 0, byModel: {}, byKind: {} },
    modelKind: {},
    accountLabels: {},
    spend: {},
    metrics: wbCreditMetrics(),
    days: {},
    videoCredits: [],
  }
}

function wbCreditNormalize(raw, day) {
  const out = wbCreditEmpty(day)
  if (!raw || typeof raw !== 'object' || raw.day !== day) return out
  for (const [key, item] of Object.entries(raw.spend || {}).slice(-500)) {
    if (key.startsWith('@') && key.length <= 101 && Number.isFinite(item?.at) && item.at > 0 &&
        Number.isFinite(item.loginAt) && Number.isFinite(item.amount) && item.amount > 0) {
      out.spend[key] = { at: item.at, loginAt: item.loginAt, amount: wbCreditRound(item.amount) }
    }
  }
  if (Array.isArray(raw.videoCredits)) out.videoCredits = [...new Set(raw.videoCredits.filter((id) => typeof id === 'string' && id.length && id.length <= 128))].slice(0, WB_MEDIA_MAX_TASKS)
  out.total = wbCreditRound(typeof raw.total === 'number' && Number.isFinite(raw.total) && raw.total > 0 ? raw.total : 0)
  out.estimated = wbCreditRound(typeof raw.estimated === 'number' && Number.isFinite(raw.estimated) && raw.estimated > 0 ? raw.estimated : 0)
  out.count = typeof raw.count === 'number' && Number.isFinite(raw.count) && raw.count > 0 ? Math.floor(raw.count) : 0
  out.byAccount = wbCreditCleanMap(raw.byAccount, 100, true)
  out.byKind = wbCreditCleanMap(raw.byKind, 40, true)
  out.byModel = wbCreditCleanMap(raw.byModel, 120, true)
  out.bySource = wbCreditCleanMap(raw.bySource, 10, true)
  out.estByAccount = wbCreditCleanMap(raw.estByAccount, 100, true)
  out.estByModel = wbCreditCleanMap(raw.estByModel, 120, true)
  out.calls = wbCreditCleanCounts(raw.calls)
  const tokens = raw.tokens && typeof raw.tokens === 'object' ? raw.tokens : {}
  out.tokens = {
    total: typeof tokens.total === 'number' && Number.isFinite(tokens.total) && tokens.total > 0 ? Math.floor(tokens.total) : 0,
    byModel: wbCreditCleanNumberMap(tokens.byModel),
    byKind: wbCreditCleanNumberMap(tokens.byKind),
  }
  if (raw.modelKind && typeof raw.modelKind === 'object' && !Array.isArray(raw.modelKind)) {
    for (const key of Object.keys(raw.modelKind).slice(0, 120)) {
      const v = String(raw.modelKind[key] || '').slice(0, 32)
      if (v) out.modelKind[String(key).slice(0, 150)] = v
    }
  }
  if (raw.days && typeof raw.days === 'object' && !Array.isArray(raw.days)) {
    for (const key of Object.keys(raw.days)) {
      const row = raw.days[key]
      if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || !row || typeof row !== 'object') continue
      const total = typeof row.total === 'number' && Number.isFinite(row.total) && row.total > 0 ? wbCreditRound(row.total) : 0
      const count = typeof row.count === 'number' && Number.isFinite(row.count) && row.count > 0 ? Math.floor(row.count) : 0
      if (total > 0 || count > 0) out.days[key] = { total: total, count: count }
    }
  }
  if (raw.accountLabels && typeof raw.accountLabels === 'object') {
    for (const k of Object.keys(raw.accountLabels).slice(0, 200)) if (k.startsWith('@')) out.accountLabels[k] = String(raw.accountLabels[k] || '').slice(0, 100)
  }
  // Metrics are numeric summaries written by the current ledger, never upstream response data.
  const metrics = raw.metrics
  if (metrics && Array.isArray(metrics.hourly) && metrics.hourly.length === 24) {
    const positive = (n) => Math.max(0, wbLiveNumber(n) || 0)
    const item = (r) => ({ calls: positive(r && r.calls), ok: positive(r && r.ok), failed: positive(r && r.failed), credits: positive(r && r.credits), tokens: positive(r && r.tokens) })
    for (const key of ['done', 'failed', 'timed', 'duration']) out.metrics[key] = positive(metrics[key])
    for (const key of Object.keys(out.metrics.tokens)) out.metrics.tokens[key] = positive(metrics.tokens && metrics.tokens[key])
    for (const key of ['models', 'accounts', 'kinds']) for (const name of Object.keys(metrics[key] || {}).slice(0, 200)) Object.defineProperty(out.metrics[key], name.slice(0, 150), { value: item(metrics[key][name]), enumerable: true, configurable: true })
    out.metrics.hourly = metrics.hourly.map((r, hour) => Object.assign({ hour: hour }, item(r)))
  }
  const keys = Object.keys(out.days).sort()
  while (keys.length > WB_USAGE_DAY_KEEP) delete out.days[keys.shift()]
  return out
}

function wbCreditAccountKey(row) {
  if (row.accountId) return '@' + String(row.accountId).slice(0, 100)
  const name = String(row.accountName || '').slice(0, 80)
  return name.startsWith('@') ? 'legacy:' + name : name
}

function wbCreditAccountLabel(key, accounts, names) {
  const current = key.startsWith('@') && (accounts || []).find((a) => a.id === key.slice(1))
  const name = current ? wbDisplayName(current) : names[key] || key
  return { id: key.startsWith('@') ? key.slice(1) : '', name: wbScrubText(wbLiveRedact(name, accounts || []), current), site: current ? current.site : '' }
}

function wbCreditArchive(data) {
  if (data.total || data.count || data.calls.total) data.days[data.day] = { total: data.total, count: data.count }
}

function wbCreditPrune(data, now) {
  const oldest = wbDay(now - (WB_USAGE_DAY_KEEP - 1) * WB_DAY_MS)
  const today = wbDay(now)
  for (const day of Object.keys(data.days)) if (day < oldest || day > today) delete data.days[day]
}

function wbCreditMetrics() {
  return { done: 0, failed: 0, timed: 0, duration: 0, tokens: { prompt: 0, completion: 0, cached: 0, total: 0 }, models: {}, accounts: {}, kinds: {}, hourly: Array.from({ length: 24 }, (_, hour) => ({ hour: hour, calls: 0, ok: 0, credits: 0, tokens: 0 })) }
}

function wbCreditBump(map, key, value) {
  if (key && (Object.prototype.hasOwnProperty.call(map, key) || Object.keys(map).length < 200)) {
    Object.defineProperty(map, key, { value: wbCreditRound((Object.prototype.hasOwnProperty.call(map, key) ? map[key] : 0) + value), enumerable: true, writable: true, configurable: true })
  }
}

function wbCreditMetricAdd(metrics, row, name, model, kind, credits, tokens, at) {
  const done = row.state === 'done'
  if (done) metrics.done++
  else metrics.failed++
  if (Number.isFinite(row.durationMs)) { metrics.timed++; metrics.duration += row.durationMs }
  const u = row.usage || {}
  if (done) {
    metrics.tokens.prompt += wbLiveNumber(u.prompt_tokens) || 0
    metrics.tokens.completion += wbLiveNumber(u.completion_tokens) || 0
    metrics.tokens.cached += wbLiveNumber(u.cached_tokens) || 0
    metrics.tokens.total += tokens
  }
  const add = (map, key) => {
    if (!key) return
    if (!Object.prototype.hasOwnProperty.call(map, key)) {
      if (Object.keys(map).length >= 200) return
      Object.defineProperty(map, key, { value: { calls: 0, ok: 0, failed: 0, credits: 0, tokens: 0 }, enumerable: true })
    }
    const m = map[key]
    m.calls++
    if (done) { m.ok++; m.credits = wbCreditRound(m.credits + credits); m.tokens += tokens }
    else m.failed++
  }
  add(metrics.accounts, name)
  add(metrics.kinds, kind)
  if (done) add(metrics.models, model)
  const hour = metrics.hourly[wbHour(at)]
  hour.calls++
  if (done) { hour.ok++; hour.credits = wbCreditRound(hour.credits + credits); hour.tokens += tokens }
}

function wbCreditAccumulate(data, row, creditOnly) {
  const done = row.state === 'done', at = wbLiveEndedAt(row)
  const name = wbCreditAccountKey(row), kind = row.kind || 'chat', model = wbCreditModelKey(row.model || row.requestedModel)
  const source = row.source === 'mcp' ? 'mcp' : 'http'
  const tok = done ? wbUsageTokenTotal(row.usage) : 0
  const credits = done && Number.isFinite(row.credits) && row.credits > 0 ? row.credits : 0
  if (name.startsWith('@') && row.accountName && (data.accountLabels[name] || Object.keys(data.accountLabels).length < 200)) data.accountLabels[name] = row.accountName
  if (!creditOnly) wbCreditMetricAdd(data.metrics, row, name, model, kind, credits, tok, at)
  else if (credits) {
    const hour = data.metrics.hourly[wbHour(at)]
    hour.credits = wbCreditRound(hour.credits + credits)
  }
  if (!done) return
  if (!creditOnly) {
    data.calls.total++
    for (const [dict, key] of [[data.calls.byAccount, name], [data.calls.byKind, kind], [data.calls.byModel, model], [data.calls.bySource, source]]) wbCreditBump(dict, key, 1)
    data.tokens.total += tok
    if (tok) { wbCreditBump(data.tokens.byModel, model, tok); wbCreditBump(data.tokens.byKind, kind, tok) }
  }
  if (model && (Object.prototype.hasOwnProperty.call(data.modelKind, model) || Object.keys(data.modelKind).length < 200)) Object.defineProperty(data.modelKind, model, { value: kind, enumerable: true, configurable: true })
  if (credits) {
    data.total = wbCreditRound(data.total + credits)
    data.count++
    for (const [dict, key] of [[data.byAccount, name], [data.byKind, kind], [data.byModel, model], [data.bySource, source]]) wbCreditBump(dict, key, credits)
    if (row.creditSource === 'balance-delta') {
      data.estimated = wbCreditRound(data.estimated + credits)
      wbCreditBump(data.estByAccount, name, credits)
      wbCreditBump(data.estByModel, model, credits)
    }
  }
}

function wbCreditSeed(rows, day) {
  const out = wbCreditEmpty(day)
  for (const row of rows || []) {
    if (!row || (row.state !== 'done' && row.state !== 'failed' && row.state !== 'running') || wbLiveDiagnostic(row)) continue
    if (wbDay(wbLiveEndedAt(row)) !== day) continue
    wbCreditAccumulate(out, row.state === 'running' ? Object.assign({}, row, { state: 'failed' }) : row, false)
  }
  wbCreditArchive(out)
  return out
}

function wbCreditCurrent() {
  const day = wbDay()
  if (!wbCreditDaily) return wbCreditEmpty(day)
  if (wbCreditDaily.day === day) return wbCreditDaily
  const cur = wbCreditEmpty(day)
  cur.days = Object.assign({}, wbCreditDaily.days)
  if (wbCreditDaily.total || wbCreditDaily.count) cur.days[wbCreditDaily.day] = { total: wbCreditDaily.total, count: wbCreditDaily.count }
  wbCreditPrune(cur, Date.now())
  return cur
}

function wbCreditPublic() {
  const { metrics, videoCredits, spend, ...credit } = wbCreditCurrent()
  return credit
}

/** Today's used credits for a lightweight reader (the composer statusbar slot): the in-memory
 *  daily record when loaded, else the saved record, else the same row seed as wbUsageCreditToday.
 *  Never starts a live init, never sends a request and never writes storage. */
async function wbCreditTodayLight() {
  const day = wbDay()
  const credit = wbCreditPublic()
  if (wbCreditDaily) return credit
  if (!wbCreditDaily) {
    const saved = await wbStoreGet(WB_CREDIT_DAILY_KEY, null, true).catch(() => undefined)
    if (saved === undefined) return credit
    if (saved && typeof saved === 'object' && saved.day === day) {
      const { videoCredits, spend, ...norm } = wbCreditNormalize(saved, day)
      return norm
    }
  }
  const rows = Array.isArray(wbLiveRows) ? wbLiveRows : await wbStoreGet('forward-live', [])
  const { videoCredits, spend, ...seed } = wbCreditSeed(Array.isArray(rows) ? rows : [], day)
  return seed
}

// Keep confirmed charges since a particular meter reading independently of
// the live list and midnight. Never subtract an estimated balance delta again.
function wbCreditApply(data, safe, creditOnly, meter) {
  const day = wbDay(wbLiveEndedAt(safe))
  if (meter && meter.at > 0 && safe.accountId && safe.state === 'done' && safe.creditSource === 'upstream' &&
      safe.credits > 0 && wbLiveEndedAt(safe) > meter.at) {
    const key = wbCreditAccountKey(safe)
    const prev = data.spend[key]
    if (!prev || prev.at <= meter.at) {
      const base = prev?.at === meter.at && prev.loginAt === meter.loginAt ? prev.amount : 0
      delete data.spend[key]
      data.spend[key] = { ...meter, amount: wbCreditRound(base + safe.credits) }
      if (Object.keys(data.spend).length > 500) delete data.spend[Object.keys(data.spend)[0]]
    }
  }
  if (data.day < day) {
    wbCreditArchive(data)
    Object.assign(data, wbCreditEmpty(day), { days: data.days, videoCredits: data.videoCredits, spend: data.spend })
  }
  if (data.day === day) {
    wbCreditAccumulate(data, safe, creditOnly)
    wbCreditArchive(data)
  } else if (safe.state === 'done' && safe.credits > 0) {
    const history = data.days[day] || { total: 0, count: 0 }
    data.days[day] = { total: wbCreditRound(history.total + safe.credits), count: history.count + 1 }
  }
  wbCreditPrune(data, Date.now())
  return day <= wbDay()
}

function wbCreditRecord(row) {
  wbLiveEnqueue(async () => {
    const safe = wbLiveSafe(row, wbLiveAccountsCache)
    await wbCreditLedger.add((data) => wbCreditApply(data, safe, false, row.meter), true)
  })
}

async function wbCreditVideoOnce(task, completion) {
  const account = await wbLoadAccount(task.accountId).catch(() => null)
  const meter = wbCreditObservation(account)
  const safe = wbLiveSafe({ accountId: task.accountId, accountName: task.accountName || task.accountId,
    model: task.model, source: task.source, kind: 'video', state: 'done', creditSource: 'upstream',
    credits: completion.credit, endedAt: completion.completed_at * 1000 }, wbLiveAccountsCache)
  let marked = false
  const saved = await wbCreditLedger.addDurable((data) => {
    if (data.videoCredits.includes(task.id)) { marked = true; return false }
    // Prune only after the task table confirms the row no longer needs recovery.
    const recoverable = data.videoCredits.filter((id) => wbMediaDurableCompletions.has(id))
    if (recoverable.length >= WB_MEDIA_MAX_TASKS) return false
    wbCreditApply(data, safe, true, meter)
    data.videoCredits = [...recoverable, task.id]
    marked = true
    return true
  })
  if (saved && marked) wbLiveBroadcastLater()
  return saved && marked
}

// ---- usage report (panel "用量" tab): today's credits by account and by model ----
// Numbers only; every field comes from the persisted daily record (or the live-row seed
// when today has no record yet). Calls without an upstream credit stay in `calls` and show
// credits as 0, never an invented value. Non-chat kinds (image / video / tts / asr /
// embedding) are included the same way as chat models.

function wbUsageReport(credit, accounts) {
  const day = wbDay()
  const c = credit && typeof credit === 'object' && credit.day === day ? credit : wbCreditPublic()
  const accList = Array.isArray(accounts) ? accounts : []
  const accountKeys = new Set([...Object.keys(c.calls.byAccount || {}), ...Object.keys(c.byAccount || {})])
  const accountRows = [...accountKeys].map((key) => {
    const who = wbCreditAccountLabel(key, accList, c.accountLabels || {})
    return {
      id: who.id,
      name: who.name,
      site: who.site,
      siteShort: who.site ? wbSite(who.site).short : '',
      intl: !!who.site && !!wbSite(who.site).ai,
      credits: wbCreditRound((c.byAccount || {})[key] || 0),
      estimated: wbCreditRound((c.estByAccount || {})[key] || 0),
      calls: Math.max(0, (c.calls.byAccount || {})[key] || 0),
    }
  }).sort((a, b) => b.credits - a.credits || b.calls - a.calls || a.name.localeCompare(b.name))
  const modelIds = {}
  for (const k of Object.keys(c.calls.byModel || {})) modelIds[k] = true
  for (const k of Object.keys(c.byModel || {})) modelIds[k] = true
  const modelRows = Object.keys(modelIds).map((id) => {
    const kind = String((c.modelKind || {})[id] || 'chat')
    return {
      model: id || '—',
      kind: kind,
      media: !['chat', 'messages', 'responses'].includes(kind),
      credits: wbCreditRound((c.byModel || {})[id] || 0),
      estimated: wbCreditRound((c.estByModel || {})[id] || 0),
      calls: Math.max(0, (c.calls.byModel || {})[id] || 0),
      tokens: Math.max(0, (c.tokens && c.tokens.byModel && c.tokens.byModel[id]) || 0),
    }
  }).sort((a, b) => b.credits - a.credits || b.calls - a.calls || a.model.localeCompare(b.model))
  const kindIds = {}
  for (const k of Object.keys(c.calls.byKind || {})) kindIds[k] = true
  for (const k of Object.keys(c.byKind || {})) kindIds[k] = true
  const kindRows = Object.keys(kindIds).map((kind) => ({
    kind: kind,
    credits: wbCreditRound((c.byKind || {})[kind] || 0),
    calls: Math.max(0, (c.calls.byKind || {})[kind] || 0),
    tokens: Math.max(0, (c.tokens && c.tokens.byKind && c.tokens.byKind[kind]) || 0),
  })).sort((a, b) => b.credits - a.credits || b.calls - a.calls || a.kind.localeCompare(b.kind))
  const src = (key) => ({ credits: wbCreditRound((c.bySource || {})[key] || 0), calls: Math.max(0, ((c.calls && c.calls.bySource) || {})[key] || 0) })
  const history = Object.keys(c.days || {}).sort().map((d) => ({ day: d, total: wbCreditRound(c.days[d].total || 0), count: Math.max(0, c.days[d].count || 0) }))
  const mediaCalls = kindRows.filter((k) => ['image', 'video', 'tts', 'asr', 'embedding'].indexOf(k.kind) >= 0).reduce((s, k) => s + k.calls, 0)
  const mediaCredits = kindRows.filter((k) => ['image', 'video', 'tts', 'asr', 'embedding'].indexOf(k.kind) >= 0).reduce((s, k) => s + k.credits, 0)
  return {
    day: day,
    total: wbCreditRound(c.total || 0),
    estimated: wbCreditRound(c.estimated || 0),
    count: Math.max(0, c.count || 0),
    callsTotal: Math.max(0, (c.calls && c.calls.total) || 0),
    tokensTotal: Math.max(0, (c.tokens && c.tokens.total) || 0),
    mediaCalls: mediaCalls,
    mediaCredits: wbCreditRound(mediaCredits),
    accounts: accountRows,
    models: modelRows,
    kinds: kindRows,
    sources: { http: src('http'), mcp: src('mcp') },
    history: history,
  }
}

// ---- live queue and persistence ---------------------------------------------

async function wbLiveLoadLimit() {
  if (wbLiveLimitLoaded) return wbLiveLimitValue
  const prefs = await wbStoreGet('prefs', null)
  wbLiveLimitValue = wbLiveLimitOf(prefs && typeof prefs === 'object' ? prefs.liveLimit : undefined)
  wbLiveLimitLoaded = true
  return wbLiveLimitValue
}

/** Applies a new kept-rows limit at once: trims memory, persists and broadcasts. */
async function wbLiveApplyLimit(limit) {
  const next = wbLiveLimitOf(limit)
  wbLiveLimitValue = next
  wbLiveLimitLoaded = true
  await wbLiveEnqueue(async () => {
    wbLiveRefreshRedaction()
    if (Array.isArray(wbLiveRows) && wbLiveRows.length > next && !await wbLivePersistWrite(true)) wbLivePersistLater()
    wbLiveRevision++
    await wbLiveBroadcast()
  })
}

function wbLiveSeedRows() {
  if (wbLiveInitialRows) return Promise.resolve(wbLiveInitialRows)
  if (!wbLiveSeedRead) wbLiveSeedRead = wbStoreGet('forward-live', [], true).then((rows) => {
    wbLiveInitialRows = Array.isArray(rows) ? rows : []
    return wbLiveInitialRows
  }).finally(() => { wbLiveSeedRead = null })
  return wbLiveSeedRead
}

async function wbLiveInit(accounts) {
  if (!wbLiveRows) {
    const [list, saved] = await Promise.all([accounts || wbListAccounts(), wbLiveSeedRows(), wbLiveLoadLimit()])
    wbLiveAccountsCache = []
    for (const a of list) wbLiveAccountChanged(a)
    wbLiveRows = saved.slice(0, WB_LIVE_LIMIT_MAX).map((row) => {
      const safe = wbLiveSafe(row, wbLiveAccountsCache)
      if (safe.state === 'running') {
        const endedAt = Date.now()
        const durationMs = Math.max(0, endedAt - (safe.startedAt || endedAt))
        Object.assign(safe, { state: 'failed', stage: 'interrupted', error: 'Plugin reloaded', endedAt: endedAt, durationMs: durationMs, tEndMs: durationMs })
      }
      return safe
    })
    wbLiveRedactedEpoch = wbLiveRedactionEpoch
    wbLiveRelayIdentity = wbAccessKeyCache + '\n' + wbForwardUrl
    await wbCreditLedger.flush()
  }
}

function wbLiveEnqueue(work, accounts) {
  wbLiveQueue = wbLiveQueue.then(async () => {
    await wbLiveInit(accounts)
    await work()
  }).catch(() => console.error('live metadata unavailable'))
  return wbLiveQueue
}

function wbLivePersistCancel() {
  wbLivePersistPending = false
  if (wbLivePersistTimer) {
    clearTimeout(wbLivePersistTimer)
    wbLivePersistTimer = null
  }
}

// ---- forward-live persistence: always fits the host's 1 MB host-call limit -------------
// Kettu sends every `kettu.call` as one JSON array to the host and rejects anything above
// 1 MiB of characters ("The arguments are too large"). `forward-live` is the only value
// that grows with normal use (a real row is ~1.3 KB, so 790 rows already crossed the
// limit when liveLimit was raised to 2000), so every write trims it first.

/** UTF-8 bytes of a value's JSON text (never less than its JSON character count). */
function wbLiveJsonBytes(value) {
  const text = JSON.stringify(value)
  if (text === undefined) return 0
  if (typeof wbForwardBytes === 'function') return wbForwardBytes(text)
  return text.length * 3 // conservative fallback: any UTF-16 unit is at most 3 UTF-8 bytes
}

/** Compacts one scrubbed row until its JSON fits `maxBytes`; keeps id/state/times intact. */
function wbLiveCompactRow(row, maxBytes) {
  if (!row || typeof row !== 'object') return row
  const out = Object.assign({}, row)
  // 1) keep only the first/last few routing trace entries (candidates count is kept).
  if (out.routing && typeof out.routing === 'object') {
    const r = out.routing
    out.routing = Object.assign({}, r, {
      skips: (Array.isArray(r.skips) ? r.skips : []).slice(0, 5),
      attempts: (Array.isArray(r.attempts) ? r.attempts : []).slice(-5),
    })
  }
  if (wbLiveJsonBytes(out) <= maxBytes) return out
  // 2) clip the row's free-text metadata to short lengths.
  for (const key of ['error', 'requestedModel', 'model', 'accountName', 'path', 'uidTail']) {
    if (typeof out[key] === 'string' && out[key].length > 60) out[key] = out[key].slice(0, 60)
  }
  if (wbLiveJsonBytes(out) <= maxBytes) return out
  // 3) routing summary only (no per-account trace).
  if (out.routing && typeof out.routing === 'object') {
    const r = out.routing
    const clean = (v, n) => String(v === undefined || v === null ? '' : v).slice(0, n)
    out.routing = { mode: clean(r.mode, 32), reason: clean(r.reason, 32), note: clean(r.note, 32), candidates: Math.max(0, Math.min(200, Number(r.candidates) || 0)), skips: [], attempts: [] }
  }
  if (wbLiveJsonBytes(out) <= maxBytes) return out
  // 4) last resort: drop the optional detail objects; keep identity, state, timing and usage.
  delete out.routing
  delete out.context
  return out
}

/**
 * Rows to persist (newest first) that fit the storage budget: each row is compacted when
 * oversized (WB_LIVE_ROW_MAX_BYTES) and the oldest rows are dropped until the serialized
 * array fits `maxBytes`. The input is never mutated.
 */
function wbLivePersistRows(rows, maxBytes) {
  const budget = typeof maxBytes === 'number' && maxBytes > 0 ? maxBytes : WB_LIVE_STORE_MAX_BYTES
  const list = Array.isArray(rows) ? rows : []
  const out = []
  // ["forward-live",[...]] / ["ui.postMessage",...] wrapper: 24 bytes (under the exact 24/25).
  let total = 24
  for (const row of list) {
    let fitted = wbLiveFitted.get(row)
    if (!fitted) {
      let one = row, size = wbLiveJsonBytes(row)
      if (size > WB_LIVE_ROW_MAX_BYTES) {
        one = wbLiveCompactRow(row, WB_LIVE_ROW_MAX_BYTES)
        size = wbLiveJsonBytes(one)
      }
      fitted = { row: one, size: size }
      wbLiveFitted.set(row, fitted)
    }
    const { row: one, size } = fitted
    const cost = size + (out.length ? 1 : 0)
    if (total + cost > budget) break // rows are newest first: this row and all older ones are dropped
    out.push(one)
    total += cost
  }
  return out
}

/** Newest rows of a set that fit one ui.postMessage (host limit 1 MiB of JSON). */
function wbLivePageRows(rows, maxBytes) {
  return wbLivePersistRows(rows, maxBytes || WB_LIVE_PAGE_MAX_BYTES)
}

/** The fitted payload for `storage.set 'forward-live'`: visible rows within the byte budget. */
function wbLivePersistPayload() {
  wbLiveRefreshRedaction()
  return wbLivePersistRows(wbLiveVisibleRows(), WB_LIVE_STORE_MAX_BYTES)
}

/** Writes the fitted live rows once. A failure starts the store backoff and arms one retry
 *  for when the backoff ends (never a per-stage retry storm). */
async function wbLivePersistFlush() {
  wbLivePersistPending = false
  const ok = await wbStoreSet('forward-live', wbLivePersistPayload())
  if (!ok && wbStoreBackoffActive('forward-live')) wbLivePersistLater()
  return ok
}

/** Immediate persist (start / end of a request). During a failed-write backoff the write is
 *  skipped and one retry is armed for when the backoff ends. */
async function wbLivePersistWrite(force) {
  wbLivePersistCancel()
  if (!force && wbStoreBackoffActive('forward-live')) {
    wbLivePersistLater()
    return false
  }
  const ok = await wbStoreSet('forward-live', wbLivePersistPayload(), force ? { force: true } : undefined)
  if (!ok && wbStoreBackoffActive('forward-live')) wbLivePersistLater()
  return ok
}

// Intermediate stages (route / open / response) are coalesced into one small write.
function wbLivePersistLater() {
  wbLivePersistPending = true
  if (wbLivePersistTimer) return
  const until = wbStoreBackoffUntil('forward-live')
  // While a failed write is in backoff the retry waits for it to end (no 60 ms retry storm).
  const wait = until ? Math.max(WB_LIVE_PERSIST_DELAY, until - Date.now()) : WB_LIVE_PERSIST_DELAY
  wbLivePersistTimer = setTimeout(() => {
    wbLivePersistTimer = null
    wbLiveEnqueue(async () => {
      // Fired before the backoff ended (the real clock cannot do this; compressed test
      // timers can): let the next live change re-arm the retry instead of spinning.
      if (wbStoreBackoffActive('forward-live')) return
      if (!wbLivePersistPending) return
      await wbLivePersistFlush()
    })
  }, wait)
}

function wbLiveBroadcastLater() {
  if (wbLivePushTimer) return
  wbLivePushTimer = setTimeout(() => {
    wbLivePushTimer = null
    wbLiveEnqueue(wbLiveBroadcast)
  }, WB_LIVE_PERSIST_DELAY)
}

async function wbLiveBroadcast() {
  wbLiveRefreshRedaction()
  const credit = wbCreditPublic()
  await wbBroadcast({ type: 'live', rows: wbLivePageRows(wbLiveVisibleRows()), revision: wbLiveRevision, creditUsage: credit, usage: wbUsageReport(credit, wbLiveAccountsCache), liveLimit: wbLiveLimit() })
}

function wbCreditObservation(account) {
  const at = account?.credits?.at, loginAt = account?.loginAt || 0
  return Number.isFinite(at) && at > 0 && at >= loginAt ? { at, loginAt } : null
}

function wbLiveTrackAccount(row, account) {
  if (row.activeAccountId === account.id) return
  wbLiveUntrackAccount(row)
  row.activeAccountId = account.id
  row.meter = wbCreditObservation(account)
  const active = wbLiveActiveAccounts.get(account.id) || new Set()
  if (active.size) {
    row.balanceAmbiguous = true
    for (const other of active) other.balanceAmbiguous = true
  }
  active.add(row)
  wbLiveActiveAccounts.set(account.id, active)
}

function wbLiveUntrackAccount(row) {
  const active = wbLiveActiveAccounts.get(row.activeAccountId)
  if (!active) return
  active.delete(row)
  if (!active.size) wbLiveActiveAccounts.delete(row.activeAccountId)
}

function wbLiveBalanceDelta(row, account, latest) {
  const before = account.credits, after = latest && latest.credits
  if (!row || row.balanceAmbiguous || !wbSameLogin(account, latest) || !before || !after || !Number.isFinite(before.at) || !Number.isFinite(after.at) ||
      after.at <= before.at || after.at < row.startedAt || before.source !== after.source || before.enterprise !== after.enterprise ||
      !Number.isFinite(before.total) || !Number.isFinite(after.total) || before.total < after.total || (wbLiveBalanceClaims.get(account.id) || 0) >= after.at) return undefined
  wbLiveBalanceClaims.set(account.id, after.at)
  return before.total - after.total
}

function wbLiveUpdate(row, patch, account) {
  if (!row || row.state !== 'running') return
  Object.assign(row, patch)
  if (account) {
    wbLiveAccountChanged(account)
    if (row.state === 'running') wbLiveTrackAccount(row, account)
  }
  const copy = Object.assign({}, row)
  if (account) {
    if (account.id) { row.accountId = account.id; copy.accountId = account.id }
    if (account.site && !copy.site) { row.site = account.site; copy.site = account.site }
    for (const key of ['accountName', 'error', 'model', 'requestedModel']) copy[key] = wbLiveRedact(copy[key], [account])
  }
  wbLiveEnqueue(async () => {
    if (account) wbLiveAccountChanged(account)
    wbLiveRefreshRedaction()
    const safe = wbLiveSafe(copy, wbLiveAccountsCache)
    const index = wbLiveRows.findIndex((r) => r.id === safe.id)
    if (index >= 0) wbLiveRows[index] = safe
    else if (patch.stage === 'prepare') wbLiveRows.unshift(safe)
    else return // Cleared while in flight: do not resurrect it.
    if (wbLiveRows.length > WB_LIVE_LIMIT_MAX) wbLiveRows.length = WB_LIVE_LIMIT_MAX
    wbLiveRevision++
    wbLiveBroadcastLater()
    if (safe.state !== 'running' || patch.stage === 'prepare') await wbLivePersistWrite()
    else wbLivePersistLater()
  })
}

function wbLiveElapsedMs(row) {
  return row && typeof row.startedAt === 'number' && Number.isFinite(row.startedAt) ? Math.max(0, Date.now() - row.startedAt) : 0
}

function wbLiveStart(event) {
  const source = event && event.source === 'mcp' ? 'mcp' : 'http'
  const row = { id: 'live-' + Date.now() + '-' + (++wbLiveSequence), startedAt: Date.now(), path: String(event.path || '').split('?')[0], state: 'running', source: source }
  wbLiveUpdate(row, { stage: 'prepare', source: source })
  return row
}

function wbLiveEnd(row, status, error, stage, account, facts) {
  if (!row || row.state !== 'running') return
  const endedAt = Date.now()
  const durationMs = Math.max(0, endedAt - row.startedAt)
  const patch = Object.assign({ state: error || status >= 400 ? 'failed' : 'done', status: status, error: error || '', stage: stage, endedAt: endedAt, durationMs: durationMs, tEndMs: durationMs }, facts || {})
  wbFinishChatSlot(row, patch)
  // Media handlers set credits on the row directly (control.live.credits); keep them in the patch too.
  const credits = typeof patch.credits === 'number' && Number.isFinite(patch.credits) ? patch.credits : typeof row.credits === 'number' && Number.isFinite(row.credits) ? row.credits : undefined
  if (credits !== undefined && patch.credits === undefined) patch.credits = credits
  wbLiveUntrackAccount(row)
  if (!wbLiveDiagnostic(row)) {
    const final = Object.assign({}, row, patch)
    if (account) final.accountId = account.id
    wbObserveChat(final)
    wbCreditRecord(final)
    if (patch.state === 'done') {
      const tokens = wbUsageTokenTotal(final.usage)
      const site = final.site || (account && account.site) || ''
      const who = account || (final.accountId && { id: final.accountId, site: site })
      if (tokens > 0 && who && site) wbQuotaUsageRecord(who, site, final.model || final.requestedModel, tokens, endedAt).catch(() => {})
    }
  }
  wbLiveUpdate(row, patch, account)
}

async function wbLivePublic(limit, accounts) {
  await wbLiveEnqueue(async () => {}, accounts)
  for (const a of await Promise.resolve(accounts || [])) wbLiveAccountChanged(a)
  if (!wbCreditDaily) await wbLiveEnqueue(() => wbCreditLedger.flush())
  wbLiveRefreshRedaction()
  const rows = wbLiveVisibleRows()
  return typeof limit === 'number' && limit > 0 ? rows.slice(0, limit) : rows
}

// Historical observations only; never turn a catalogue or HTTP 200 into chat success.
/** @param {{id:string, loginAt?:number}} account */
function wbLastChat(account) {
  let last = null
  for (const row of wbLiveVisibleRows()) {
    if (row.accountId !== account.id || row.startedAt < (account.loginAt || 0) || wbLiveDiagnostic(row) ||
        !/(?:chat\/completions|responses|messages)\/?$/.test(row.path) || !['done', 'failed'].includes(row.state)) continue
    if (!last || row.endedAt > last.endedAt) last = row
  }
  if (!last) return null
  const kind = last.state === 'done' && last.status === 200 && last.stage === 'complete' ? 'delivered' :
    [200, 400].includes(last.status) && (last.routing?.attempts?.at(-1)?.reason === 'channel-rejected' ||
      wbChatErrorCode({}, last.error) === '11128') ? 'channel-rejected' : 'failed'
  return { kind, model: last.model || last.requestedModel || '', at: last.endedAt, httpStatus: last.status, tools: last.tools || 0 }
}

/** @param {{kind:string, model:string, at:number, httpStatus:number, tools:number} | null} chat */
function wbLastChatText(chat) {
  if (!chat) return '聊天：保留记录中暂无本次登录的结果（目录成功不代表聊天通过）'
  const result = chat.kind === 'delivered' ? '已交付' : chat.kind === 'channel-rejected' ? '调用渠道被拒绝 · 11128 · 未重试' : '失败'
  return '最近聊天：' + result + ' · ' + chat.model + ' · HTTP ' + chat.httpStatus + ' · 工具 ' + chat.tools + ' · ' + wbDay(chat.at) + ' ' + wbClock(chat.at)
}

async function wbLiveClear() {
  await wbLiveEnqueue(async () => {
    wbLivePersistCancel()
    wbLiveRows = []
    wbLiveRevision++
    const ok = await wbStoreSet('forward-live', [], { force: true })
    if (!ok) wbLivePersistLater()
    await wbLiveBroadcast()
  })
}
