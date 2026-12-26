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
let wbCreditDaily = null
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

function wbLiveRedact(value, accounts) {
  let text = String(value || '')
  // Remove every known token before truncation, including another account's.
  for (const account of accounts) {
    for (const key of ['access', 'refresh']) {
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

function wbLiveSafeRows(rows, accounts) {
  const list = Array.isArray(accounts) ? accounts : []
  const out = []
  for (const row of Array.isArray(rows) ? rows : []) out.push(wbLiveSafe(row, list))
  return out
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
    if (typeof value === 'number' && Number.isFinite(value) && (positiveOnly ? value > 0 : value >= 0)) out[String(key).slice(0, 150)] = positiveOnly ? wbCreditRound(value) : value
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
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) out[String(key).slice(0, 150)] = Math.round(value)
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
    days: {},
  }
}

function wbCreditNormalize(raw, day) {
  const out = wbCreditEmpty(day)
  if (!raw || typeof raw !== 'object' || raw.day !== day) return out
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
  const keys = Object.keys(out.days).sort()
  while (keys.length > WB_USAGE_DAY_KEEP) delete out.days[keys.shift()]
  return out
}

/** Sums today's completed live rows to seed a missing or stale daily record. */
function wbCreditSeed(rows, day) {
  const out = wbCreditEmpty(day)
  const add = (map, key, value) => { if (key) map[key] = wbCreditRound((map[key] || 0) + value) }
  const inc = (map, key) => { if (key) map[key] = (map[key] || 0) + 1 }
  for (const row of rows || []) {
    if (!row || row.state !== 'done') continue
    if (wbDay(row.endedAt || row.startedAt || 0) !== day) continue
    const name = String(row.accountName || '').slice(0, 80)
    const kind = String(row.kind || 'chat').slice(0, 32)
    const model = wbCreditModelKey(row.model || row.requestedModel || '')
    const source = row.source === 'mcp' ? 'mcp' : 'http'
    const usage = row.usage || {}
    const tokens = typeof usage.total_tokens === 'number' && Number.isFinite(usage.total_tokens) && usage.total_tokens > 0 ? Math.floor(usage.total_tokens) : 0
    out.calls.total++
    inc(out.calls.byAccount, name)
    inc(out.calls.byKind, kind)
    inc(out.calls.byModel, model)
    inc(out.calls.bySource, source)
    if (tokens > 0) {
      out.tokens.total += tokens
      out.tokens.byModel[model] = (out.tokens.byModel[model] || 0) + tokens
      out.tokens.byKind[kind] = (out.tokens.byKind[kind] || 0) + tokens
    }
    if (model && kind) out.modelKind[model] = kind
    const value = wbLiveNumber(row.credits)
    if (value === undefined || value <= 0) continue
    out.total = wbCreditRound(out.total + value)
    if (row.creditSource === 'balance-delta') {
      out.estimated = wbCreditRound(out.estimated + value)
      add(out.estByAccount, name, value)
      add(out.estByModel, model, value)
    }
    out.count++
    add(out.byAccount, name, value)
    add(out.byKind, kind, value)
    add(out.byModel, model, value)
    out.bySource[source] = wbCreditRound((out.bySource[source] || 0) + value)
  }
  if (out.total > 0 || out.count > 0 || out.calls.total > 0) out.days[day] = { total: out.total, count: out.count }
  return out
}

function wbCreditDayCopy(src) {
  const day = src && typeof src === 'object' ? src : wbCreditEmpty(wbDay())
  const copyMap = (m) => { const o = {}; for (const k of Object.keys(m || {})) o[k] = m[k]; return o }
  const calls = day.calls && typeof day.calls === 'object' ? day.calls : { total: 0, byAccount: {}, byKind: {}, byModel: {}, bySource: {} }
  const tokens = day.tokens && typeof day.tokens === 'object' ? day.tokens : { total: 0, byModel: {}, byKind: {} }
  return {
    day: day.day,
    total: day.total,
    estimated: day.estimated,
    count: day.count,
    byAccount: copyMap(day.byAccount),
    byKind: copyMap(day.byKind),
    byModel: copyMap(day.byModel),
    bySource: copyMap(day.bySource),
    estByAccount: copyMap(day.estByAccount),
    estByModel: copyMap(day.estByModel),
    calls: { total: calls.total || 0, byAccount: copyMap(calls.byAccount), byKind: copyMap(calls.byKind), byModel: copyMap(calls.byModel), bySource: copyMap(calls.bySource) },
    tokens: { total: tokens.total || 0, byModel: copyMap(tokens.byModel), byKind: copyMap(tokens.byKind) },
    modelKind: copyMap(day.modelKind),
    days: copyMap(day.days),
  }
}

function wbCreditPublic() {
  const day = wbDay()
  const cur = wbCreditDaily && wbCreditDaily.day === day ? wbCreditDaily : wbCreditEmpty(day)
  const out = wbCreditDayCopy(cur)
  // A rolled-over day may still have rows from earlier today (e.g. an in-flight add not yet seeded).
  if (out.day !== day) out.day = day
  return out
}

/** Today's used credits for a lightweight reader (the composer statusbar slot): the in-memory
 *  daily record when loaded, else the saved record, else the same row seed as wbUsageCreditToday.
 *  Never starts a live init, never sends a request and never writes storage. */
async function wbCreditTodayLight() {
  const day = wbDay()
  const credit = wbCreditPublic()
  if (credit.day === day && (credit.count > 0 || credit.total > 0)) return credit
  if (!wbCreditDaily) {
    const saved = await wbStoreGet(WB_CREDIT_DAILY_KEY, null)
    if (saved && typeof saved === 'object' && saved.day === day) {
      const norm = wbCreditNormalize(saved, day)
      if (norm.count > 0 || norm.total > 0) return norm
    }
  }
  const rows = Array.isArray(wbLiveRows) ? wbLiveRows : await wbStoreGet('forward-live', [])
  return wbCreditSeed(Array.isArray(rows) ? rows : [], day)
}

/**
 * Records one completed call in today's usage record. `credits` may be undefined/0 when the
 * upstream returned none (the call is still counted; credits stay untouched). `creditOnly`
 * adds credits without counting a new call (e.g. a video task billed when it completes later).
 */
function wbCreditAdd(account, credits, estimated, kind, model, source, tokens, creditOnly) {
  const value = Number(credits)
  const hasCredits = Number.isFinite(value) && value > 0
  if (!hasCredits && creditOnly) return
  const name = String((account && (account.name || account.id)) || '').slice(0, 80)
  const k = typeof kind === 'string' && kind ? kind.slice(0, 32) : 'chat'
  const m = wbCreditModelKey(model)
  const src = source === 'mcp' ? 'mcp' : 'http'
  const tok = typeof tokens === 'number' && Number.isFinite(tokens) && tokens > 0 ? Math.floor(tokens) : 0
  wbLiveEnqueue(async () => {
    const day = wbDay()
    if (!wbCreditDaily || wbCreditDaily.day !== day) wbCreditDaily = wbCreditEmpty(day)
    const d = wbCreditDaily
    const add = (map, key, v) => { if (key) map[key] = wbCreditRound((map[key] || 0) + v) }
    const inc = (map, key) => { if (key) map[key] = (map[key] || 0) + 1 }
    if (!creditOnly) {
      d.calls.total++
      inc(d.calls.byAccount, name)
      inc(d.calls.byKind, k)
      inc(d.calls.byModel, m)
      inc(d.calls.bySource, src)
      if (m && k) d.modelKind[m] = k
      if (tok > 0) {
        d.tokens.total += tok
        d.tokens.byModel[m] = (d.tokens.byModel[m] || 0) + tok
        d.tokens.byKind[k] = (d.tokens.byKind[k] || 0) + tok
      }
    }
    if (hasCredits) {
      d.total = wbCreditRound(d.total + value)
      if (estimated) {
        d.estimated = wbCreditRound(d.estimated + value)
        add(d.estByAccount, name, value)
        add(d.estByModel, m, value)
      }
      d.count++
      add(d.byAccount, name, value)
      add(d.byKind, k, value)
      add(d.byModel, m, value)
      add(d.bySource, src, value)
    }
    if (d.total > 0 || d.count > 0 || d.calls.total > 0) d.days[day] = { total: d.total, count: d.count }
    const dayKeys = Object.keys(d.days).sort()
    while (dayKeys.length > WB_USAGE_DAY_KEEP) delete d.days[dayKeys.shift()]
    await wbStoreSet(WB_CREDIT_DAILY_KEY, d)
    if (creditOnly) await wbBroadcast({ type: 'live', rows: wbLivePageRows(wbLiveRows || []), creditUsage: wbCreditPublic(), usage: wbUsageReport(wbCreditPublic(), wbLiveAccountsCache), liveLimit: wbLiveLimit() })
  })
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
  const siteOfAccount = (name) => {
    const hit = accList.find((a) => a && (a.name || a.id) === name)
    return hit ? { site: hit.site || '', siteShort: wbSite(hit.site).short, intl: !!wbSite(hit.site).ai } : { site: '', siteShort: '', intl: false }
  }
  const accountNames = {}
  for (const k of Object.keys(c.calls.byAccount || {})) accountNames[k] = true
  for (const k of Object.keys(c.byAccount || {})) accountNames[k] = true
  const accountRows = Object.keys(accountNames).map((name) => {
    const who = siteOfAccount(name)
    return {
      name: name,
      site: who.site,
      siteShort: who.siteShort,
      intl: who.intl,
      credits: wbCreditRound((c.byAccount || {})[name] || 0),
      estimated: wbCreditRound((c.estByAccount || {})[name] || 0),
      calls: Math.max(0, (c.calls.byAccount || {})[name] || 0),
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
      media: kind !== 'chat',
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
    if (Array.isArray(wbLiveRows) && wbLiveRows.length > next) await wbStoreSet('forward-live', wbLivePersistRows(wbLiveRows.slice(0, next), WB_LIVE_STORE_MAX_BYTES), { force: true })
    await wbBroadcast({ type: 'live', rows: wbLivePageRows(wbLiveVisibleRows()), creditUsage: wbCreditPublic(), usage: wbUsageReport(wbCreditPublic(), wbLiveAccountsCache), liveLimit: next })
  })
}

async function wbLiveInit(accounts) {
  // The caller may pass an account promise; start reading rows in parallel, settle once.
  const accountsPending = Promise.resolve(accounts || null)
  const day = wbDay()
  if (!wbLiveRows) {
    const limitPending = wbLiveLoadLimit()
    const [list, saved, savedCredits] = await Promise.all([accountsPending, wbStoreGet('forward-live', []), wbStoreGet(WB_CREDIT_DAILY_KEY, null)])
    await limitPending
    wbLiveAccountsCache = list || (await wbListAccounts())
    wbLiveRows = []
    // Keep up to the hard maximum in memory; views and writes slice to the current liveLimit,
    // so raising the limit again within the stored rows works without a reload.
    for (const row of (Array.isArray(saved) ? saved : []).slice(0, WB_LIVE_LIMIT_MAX)) {
      const safe = wbLiveSafe(row, wbLiveAccountsCache)
      if (safe.state === 'running') {
        const endedAt = Date.now()
        const durationMs = Math.max(0, endedAt - (safe.startedAt || endedAt))
        Object.assign(safe, { state: 'failed', stage: 'interrupted', error: 'Plugin reloaded', endedAt: endedAt, durationMs: durationMs, tEndMs: durationMs })
      }
      wbLiveRows.push(safe)
    }
    if (!wbCreditDaily) {
      if (savedCredits && typeof savedCredits === 'object' && savedCredits.day === day) wbCreditDaily = wbCreditNormalize(savedCredits, day)
      else {
        wbCreditDaily = wbCreditSeed(wbLiveRows, day)
        await wbStoreSet(WB_CREDIT_DAILY_KEY, wbCreditDaily)
      }
    }
  } else {
    if (!wbLiveAccountsCache) wbLiveAccountsCache = (await accountsPending) || (await wbListAccounts())
    if (!wbCreditDaily) {
      const savedCredits = await wbStoreGet(WB_CREDIT_DAILY_KEY, null)
      if (savedCredits && typeof savedCredits === 'object' && savedCredits.day === day) wbCreditDaily = wbCreditNormalize(savedCredits, day)
      else {
        wbCreditDaily = wbCreditSeed(wbLiveRows, day)
        await wbStoreSet(WB_CREDIT_DAILY_KEY, wbCreditDaily)
      }
    }
  }
}

function wbLiveEnqueue(work, accounts) {
  wbLiveQueue = wbLiveQueue.then(async () => {
    await wbLiveInit(accounts)
    await work()
  }).catch(() => console.error('live metadata unavailable'))
  return wbLiveQueue
}

function wbLiveAccountList(account) {
  const list = wbLiveAccountsCache ? wbLiveAccountsCache.slice() : []
  if (account) {
    const i = list.findIndex((a) => a.id === account.id)
    if (i >= 0) list[i] = account
    else list.push(account)
  }
  return list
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
    let one = row
    let size = wbLiveJsonBytes(one)
    if (size > WB_LIVE_ROW_MAX_BYTES) {
      one = wbLiveCompactRow(row, WB_LIVE_ROW_MAX_BYTES)
      size = wbLiveJsonBytes(one)
    }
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

function wbLiveUpdate(row, patch, account) {
  if (!row || row.state !== 'running') return
  Object.assign(row, patch)
  const copy = Object.assign({}, row)
  if (account) {
    if (account.id) { row.accountId = account.id; copy.accountId = account.id }
    if (account.site && !copy.site) { row.site = account.site; copy.site = account.site }
    for (const key of ['accountName', 'error', 'model', 'requestedModel']) copy[key] = wbLiveRedact(copy[key], [account])
  }
  wbLiveEnqueue(async () => {
    const safe = wbLiveSafe(copy, wbLiveAccountList(account))
    const index = wbLiveRows.findIndex((r) => r.id === safe.id)
    if (index >= 0) wbLiveRows[index] = safe
    else if (patch.stage === 'prepare') wbLiveRows.unshift(safe)
    else return // Cleared while in flight: do not resurrect it.
    wbLiveRows = wbLiveRows.slice(0, Math.max(wbLiveLimit(), WB_LIVE_LIMIT_MAX))
    await wbBroadcast({ type: 'live', rows: wbLivePageRows(wbLiveVisibleRows()), creditUsage: wbCreditPublic(), usage: wbUsageReport(wbCreditPublic(), wbLiveAccountsCache), liveLimit: wbLiveLimit() })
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
  // Media handlers set credits on the row directly (control.live.credits); keep them in the patch too.
  const credits = typeof patch.credits === 'number' && Number.isFinite(patch.credits) ? patch.credits : typeof row.credits === 'number' && Number.isFinite(row.credits) ? row.credits : undefined
  if (credits !== undefined && patch.credits === undefined) patch.credits = credits
  if (patch.state === 'done') {
    const kind = String(patch.kind || row.kind || 'chat')
    const model = wbCreditModelKey(patch.model || row.model || row.requestedModel || '')
    const source = patch.source || row.source || 'http'
    const usage = patch.usage || row.usage || {}
    const tokens = typeof usage.total_tokens === 'number' && Number.isFinite(usage.total_tokens) && usage.total_tokens > 0 ? usage.total_tokens : 0
    // Relay paths (images / video / speech / embeddings) end their live row without an account
    // object; the row itself carries the account id and name set during routing.
    const who = account || (row.accountId || row.accountName ? { id: row.accountId || '', name: row.accountName || '' } : null)
    wbCreditAdd(who, credits, patch.creditSource === 'balance-delta', kind, model, source, tokens, false)
    // 0.4.26: per-model quota usage is persisted separately from the trimmed live rows.
    if (typeof wbQuotaUsageRecord === 'function' && tokens > 0) {
      const site = patch.site || row.site || (who && who.site) || ''
      const quotaModel = patch.model || row.model || row.requestedModel || ''
      const quotaAccount = who && who.id ? who : null
      if (quotaAccount && site) wbQuotaUsageRecord(quotaAccount, site, quotaModel, tokens, endedAt).catch(() => {})
    }
  }
  wbLiveUpdate(row, patch, account)
}

async function wbLivePublic(limit, accounts) {
  await wbLiveEnqueue(async () => {}, accounts)
  const rows = wbLiveVisibleRows()
  const picked = typeof limit === 'number' && limit > 0 ? rows.slice(0, limit) : rows
  return wbLiveSafeRows(picked, wbLiveAccountsCache || [])
}

async function wbLiveClear() {
  await wbLiveEnqueue(async () => {
    wbLivePersistCancel()
    wbLiveRows = []
    await wbStoreSet('forward-live', [], { force: true })
    await wbBroadcast({ type: 'live', rows: [], creditUsage: wbCreditPublic(), usage: wbUsageReport(wbCreditPublic(), wbLiveAccountsCache), liveLimit: wbLiveLimit() })
  })
}
