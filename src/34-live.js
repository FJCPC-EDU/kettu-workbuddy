// Bounded metadata only. Persistence and page delivery never block a chat.
'use strict'
const WB_LIVE_LIMIT = 200
// The first hello snapshot carries only the newest rows; the open live page asks for all 200.
const WB_LIVE_SNAPSHOT_LIMIT = 50
const WB_LIVE_PERSIST_DELAY = 60
const WB_CREDIT_DAILY_KEY = 'credit-daily'
let wbLiveRows = null
let wbLiveQueue = Promise.resolve()
let wbLiveSequence = 0
let wbLiveAccountsCache = null
let wbCreditDaily = null
let wbLivePersistTimer = null
let wbLivePersistPending = false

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
  for (const key of ['id', 'accountId', 'requestedModel', 'model', 'site', 'accountName', 'uidTail', 'path', 'state', 'stage', 'error', 'creditSource', 'kind']) {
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

// ---- daily credit usage (survives live clear and the 200-row window) ---------

function wbCreditRound(value) {
  return Math.round((Number(value) || 0) * 1e6) / 1e6
}

function wbCreditEmpty(day) {
  return { day: day, total: 0, estimated: 0, count: 0, byAccount: {}, byKind: {} }
}

function wbCreditNormalize(raw, day) {
  const out = wbCreditEmpty(day)
  if (!raw || typeof raw !== 'object' || raw.day !== day) return out
  out.total = wbCreditRound(typeof raw.total === 'number' && Number.isFinite(raw.total) && raw.total > 0 ? raw.total : 0)
  out.estimated = wbCreditRound(typeof raw.estimated === 'number' && Number.isFinite(raw.estimated) && raw.estimated > 0 ? raw.estimated : 0)
  out.count = typeof raw.count === 'number' && Number.isFinite(raw.count) && raw.count > 0 ? Math.floor(raw.count) : 0
  if (raw.byAccount && typeof raw.byAccount === 'object' && !Array.isArray(raw.byAccount)) {
    for (const key of Object.keys(raw.byAccount)) {
      const value = raw.byAccount[key]
      if (typeof value === 'number' && Number.isFinite(value) && value > 0) out.byAccount[String(key).slice(0, 80)] = wbCreditRound(value)
    }
  }
  if (raw.byKind && typeof raw.byKind === 'object' && !Array.isArray(raw.byKind)) {
    for (const key of Object.keys(raw.byKind)) {
      const value = raw.byKind[key]
      if (typeof value === 'number' && Number.isFinite(value) && value > 0) out.byKind[String(key).slice(0, 32)] = wbCreditRound(value)
    }
  }
  return out
}

/** Sums today's completed live rows to seed a missing or stale daily record. */
function wbCreditSeed(rows, day) {
  const out = wbCreditEmpty(day)
  for (const row of rows || []) {
    if (!row || row.state !== 'done') continue
    const value = wbLiveNumber(row.credits)
    if (value === undefined || value <= 0) continue
    if (wbDay(row.endedAt || row.startedAt || 0) !== day) continue
    out.total = wbCreditRound(out.total + value)
    if (row.creditSource === 'balance-delta') out.estimated = wbCreditRound(out.estimated + value)
    out.count++
    const name = String(row.accountName || '').slice(0, 80)
    if (name) out.byAccount[name] = wbCreditRound((out.byAccount[name] || 0) + value)
    const kind = String(row.kind || 'chat').slice(0, 32)
    if (!out.byKind) out.byKind = {}
    out.byKind[kind] = wbCreditRound((out.byKind[kind] || 0) + value)
  }
  return out
}

function wbCreditPublic() {
  const day = wbDay()
  const cur = wbCreditDaily && wbCreditDaily.day === day ? wbCreditDaily : wbCreditEmpty(day)
  const byAccount = {}
  for (const key of Object.keys(cur.byAccount || {})) byAccount[key] = cur.byAccount[key]
  const byKind = {}
  for (const key of Object.keys(cur.byKind || {})) {
    const v = cur.byKind[key]
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) byKind[String(key).slice(0, 32)] = v
  }
  return { day: day, total: cur.total, estimated: cur.estimated, count: cur.count, byAccount: byAccount, byKind: byKind }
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

function wbCreditAdd(account, credits, estimated, kind) {
  const value = Number(credits)
  if (!Number.isFinite(value) || value <= 0) return
  const name = String((account && (account.name || account.id)) || '').slice(0, 80)
  const k = typeof kind === 'string' && kind ? kind : 'chat'
  wbLiveEnqueue(async () => {
    const day = wbDay()
    if (!wbCreditDaily || wbCreditDaily.day !== day) wbCreditDaily = wbCreditEmpty(day)
    wbCreditDaily.total = wbCreditRound(wbCreditDaily.total + value)
    if (estimated) wbCreditDaily.estimated = wbCreditRound(wbCreditDaily.estimated + value)
    wbCreditDaily.count++
    if (name) wbCreditDaily.byAccount[name] = wbCreditRound((wbCreditDaily.byAccount[name] || 0) + value)
    // Per-kind daily split (chat / messages / image / video / tts / asr / embedding …).
    wbCreditDaily.byKind = wbCreditDaily.byKind && typeof wbCreditDaily.byKind === 'object' ? wbCreditDaily.byKind : {}
    wbCreditDaily.byKind[k] = wbCreditRound((wbCreditDaily.byKind[k] || 0) + value)
    await wbStoreSet(WB_CREDIT_DAILY_KEY, wbCreditDaily)
  })
}

// ---- live queue and persistence ---------------------------------------------

async function wbLiveInit(accounts) {
  // The caller may pass an account promise; start reading rows in parallel, settle once.
  const accountsPending = Promise.resolve(accounts || null)
  const day = wbDay()
  if (!wbLiveRows) {
    const [list, saved, savedCredits] = await Promise.all([accountsPending, wbStoreGet('forward-live', []), wbStoreGet(WB_CREDIT_DAILY_KEY, null)])
    wbLiveAccountsCache = list || (await wbListAccounts())
    wbLiveRows = []
    for (const row of (Array.isArray(saved) ? saved : []).slice(0, WB_LIVE_LIMIT)) {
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

async function wbLivePersistWrite() {
  wbLivePersistCancel()
  await wbStoreSet('forward-live', wbLiveRows || [])
}

// Intermediate stages (route / open / response) are coalesced into one small write.
function wbLivePersistLater() {
  wbLivePersistPending = true
  if (wbLivePersistTimer) return
  wbLivePersistTimer = setTimeout(() => {
    wbLivePersistTimer = null
    wbLiveEnqueue(async () => {
      if (!wbLivePersistPending) return
      wbLivePersistPending = false
      await wbStoreSet('forward-live', wbLiveRows || [])
    })
  }, WB_LIVE_PERSIST_DELAY)
}

function wbLiveUpdate(row, patch, account) {
  if (!row || row.state !== 'running') return
  Object.assign(row, patch)
  const copy = Object.assign({}, row)
  if (account) {
    if (account.id) { row.accountId = account.id; copy.accountId = account.id }
    for (const key of ['accountName', 'error', 'model', 'requestedModel']) copy[key] = wbLiveRedact(copy[key], [account])
  }
  wbLiveEnqueue(async () => {
    const safe = wbLiveSafe(copy, wbLiveAccountList(account))
    const index = wbLiveRows.findIndex((r) => r.id === safe.id)
    if (index >= 0) wbLiveRows[index] = safe
    else if (patch.stage === 'prepare') wbLiveRows.unshift(safe)
    else return // Cleared while in flight: do not resurrect it.
    wbLiveRows = wbLiveRows.slice(0, WB_LIVE_LIMIT)
    await wbBroadcast({ type: 'live', rows: wbLiveRows, creditUsage: wbCreditPublic() })
    if (safe.state !== 'running' || patch.stage === 'prepare') await wbLivePersistWrite()
    else wbLivePersistLater()
  })
}

function wbLiveElapsedMs(row) {
  return row && typeof row.startedAt === 'number' && Number.isFinite(row.startedAt) ? Math.max(0, Date.now() - row.startedAt) : 0
}

function wbLiveStart(event) {
  const row = { id: 'live-' + Date.now() + '-' + (++wbLiveSequence), startedAt: Date.now(), path: String(event.path || '').split('?')[0], state: 'running' }
  wbLiveUpdate(row, { stage: 'prepare' })
  return row
}

function wbLiveEnd(row, status, error, stage, account, facts) {
  if (!row || row.state !== 'running') return
  const endedAt = Date.now()
  const durationMs = Math.max(0, endedAt - row.startedAt)
  const patch = Object.assign({ state: error || status >= 400 ? 'failed' : 'done', status: status, error: error || '', stage: stage, endedAt: endedAt, durationMs: durationMs, tEndMs: durationMs }, facts || {})
  if (patch.state === 'done' && typeof patch.credits === 'number' && Number.isFinite(patch.credits)) wbCreditAdd(account, patch.credits, patch.creditSource === 'balance-delta', patch.kind)
  wbLiveUpdate(row, patch, account)
}

async function wbLivePublic(limit, accounts) {
  await wbLiveEnqueue(async () => {}, accounts)
  const rows = wbLiveRows || []
  const picked = typeof limit === 'number' && limit > 0 ? rows.slice(0, limit) : rows
  return wbLiveSafeRows(picked, wbLiveAccountsCache || [])
}

async function wbLiveClear() {
  await wbLiveEnqueue(async () => {
    wbLivePersistCancel()
    wbLiveRows = []
    await wbStoreSet('forward-live', [])
    await wbBroadcast({ type: 'live', rows: [], creditUsage: wbCreditPublic() })
  })
}
