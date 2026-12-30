// Plugin storage. Existing account records are kept across the CLI migration.
// CodeBuddy manages its own sign-in, outside this store.

'use strict'

async function wbStoreGet(key, fallback, strict = false) {
  try {
    const value = await kettu.call('storage.get', key)
    return value === null || value === undefined ? fallback : value
  } catch (e) {
    if (strict) throw e
    console.error('storage.get failed')
    return fallback
  }
}

// Kettu caps one host call's JSON at 1 MiB of characters (PLUGIN_MESSAGE_LIMIT_CHARS).
// `forward-live` is the one hot-written value that grows with user data, so a failed write
// backs off exponentially instead of being retried on every live stage (the old 60 ms
// coalesced write loop turned one too-large value into hundreds of host log lines a minute).
const WB_STORE_RETRY_BASE_MS = 5000
const WB_STORE_RETRY_MAX_MS = 5 * 60 * 1000
// Only the hot-written live list backs off: its writes fire on every forward stage, so a
// persistent failure there (e.g. a value above the host's 1 MiB call limit) used to log
// thousands of errors. Other keys keep their old single-attempt behaviour.
const WB_STORE_RETRY_KEYS = { 'forward-live': true, 'credit-daily': true, 'quota-usage': true }
const wbStoreRetry = {}

function wbStoreBackoffActive(key) {
  const entry = wbStoreRetry[key]
  return !!(entry && entry.until > Date.now())
}

/** When a backed-off key may be retried (0 when no backoff is active). */
function wbStoreBackoffUntil(key) {
  const entry = wbStoreRetry[key]
  return entry && entry.until > Date.now() ? entry.until : 0
}

async function wbStoreSet(key, value, options) {
  const force = !!(options && options.force)
  if (!force && WB_STORE_RETRY_KEYS[key] && wbStoreBackoffActive(key)) return false
  try {
    if (await kettu.call('storage.set', key, value) === false) throw wbErr('storage write refused')
    if (WB_STORE_RETRY_KEYS[key]) delete wbStoreRetry[key]
    return true
  } catch (e) {
    console.error(WB_STORE_RETRY_KEYS[key] ? 'storage.set ' + key + ' failed' : 'storage.set failed')
    if (WB_STORE_RETRY_KEYS[key]) {
      const prev = wbStoreRetry[key]
      const fails = (prev ? prev.fails : 0) + 1
      const wait = Math.min(WB_STORE_RETRY_MAX_MS, WB_STORE_RETRY_BASE_MS * Math.pow(2, fails - 1))
      wbStoreRetry[key] = { fails: fails, until: Date.now() + wait }
    }
    return false
  }
}

// A failed ledger read is not a missing value. Keep queued additions until the real baseline loads;
// a failed write retains the merged value, not deltas that would be applied twice.
function wbLedger(key, delay, load) {
  let value, loading, timer, flushing, revision = 0, persisted = 0, failures = 0, retryAt = 0
  const pending = []
  const get = async () => {
    if (value) return value
    if (!loading) loading = load().then(({ data, seed }) => {
      value = data
      if (seed) revision++
      for (const apply of pending.splice(0)) if (apply(value) !== false) revision++
      return value
    }).finally(() => { loading = null })
    return loading
  }
  const schedule = () => {
    if (timer || failures >= 5) return
    const wait = Math.max(delay, retryAt - Date.now(), wbStoreBackoffUntil(key) - Date.now())
    timer = setTimeout(() => {
      timer = null
      if (retryAt > Date.now() || wbStoreBackoffActive(key)) return
      flush().catch(() => {})
    }, wait)
  }
  const flush = async () => {
    if (flushing) return flushing
    if (retryAt > Date.now() || wbStoreBackoffActive(key)) { schedule(); return }
    flushing = (async () => {
      try {
        const data = await get()
        const writing = revision
        if (writing === persisted) return
        if (!await wbStoreSet(key, data)) throw wbErr('ledger write failed')
        persisted = writing
        failures = 0
        retryAt = 0
      } catch (e) {
        failures++
        retryAt = Date.now() + Math.min(WB_STORE_RETRY_MAX_MS, WB_STORE_RETRY_BASE_MS * Math.pow(2, failures - 1))
      }
    })().finally(() => {
      flushing = null
      if (revision !== persisted || pending.length) schedule()
    })
    return flushing
  }
  const add = async (apply, immediate) => {
    if (value) { if (apply(value) !== false) revision++ }
    else pending.push(apply)
    if (failures >= 5 && Date.now() >= retryAt) failures = 0
    if (immediate || !value) await flush()
    else schedule()
  }
  const addDurable = async (apply) => {
    const data = await get()
    if (apply(data) !== false) revision++
    const target = revision
    if (persisted < target) await flush()
    // An in-flight write may have taken its snapshot before this mutation.
    if (persisted < target) await flush()
    return persisted >= target
  }
  return { get: get, add: add, addDurable, flush: flush, retry: () => (revision !== persisted || pending.length) && flush() }
}

async function wbStoreDel(key) {
  try {
    return await kettu.call('storage.delete', key) !== false
  } catch (e) {
    return false
  }
}

// ---- accounts ----------------------------------------------------------------

async function wbAccountIds() {
  const ids = await wbStoreGet('account-index', [])
  return Array.isArray(ids) ? ids.filter((x) => typeof x === 'string') : []
}

async function wbLoadAccount(id, strict = false) {
  if (typeof id !== 'string' || !id) return null
  const a = await wbStoreGet('account:' + id, null, strict)
  return a && typeof a === 'object' && a.id ? a : null
}

async function wbListAccounts() {
  const ids = await wbAccountIds()
  const out = []
  for (const id of ids) {
    const a = await wbLoadAccount(id)
    if (a) out.push(a)
  }
  return out
}

// Account-object writes and removal share one queue. Work started before removal may not recreate the row.
let wbAccountWrites = Promise.resolve()
function wbAccountWrite(work) {
  const task = wbAccountWrites.then(work)
  wbAccountWrites = task.catch(() => {})
  return task
}

// Migrated API key and enterprise records remain available for history only.
function wbIsKeyAccount(account) {
  return !!(account && (account.source === 'key' || account.kind === 'key'))
}

function wbRemoveAccount(id) {
  return wbAccountWrite(async () => {
    const ids = await wbStoreGet('account-index', [], true)
    if (!Array.isArray(ids) || !ids.includes(id)) throw wbCliError('changed')
    const account = await wbLoadAccount(id, true)
    if (!account || account.id !== id) throw wbCliError('changed')
    wbCodeBuddyRemoving(account)
    await wbCliRevoke(id, true)
    if (!await wbStoreSet('account-index', ids.filter(x => x !== id))) throw wbCliError('store')
    if (!await wbStoreDel('account:' + id)) {
      await wbStoreSet('account-index', ids)
      throw wbCliError('store')
    }
    // Keep retired tokens in the in-memory redaction set for the remaining lifetime of live rows.
  })
}

/** What the panel, tools and notifications may see of an account. No tokens. */
function wbPublicAccount(a, grants = [], accounts) {
  const codebuddy = wbCodeBuddyStatus(a, grants, accounts)
  const grant = grants?.find(g => g.id === a.id)
  const current = codebuddy.enabled ? wbCliRouteAccount(a, grant) : null
  return {
    id: a.id,
    site: a.site,
    isKey: wbIsKeyAccount(a),
    codebuddy,
    siteName: wbSite(a.site).nameZh,
    siteShort: wbSite(a.site).short,
    intl: !!wbSite(a.site).ai,
    name: wbScrubText(wbLiveRedact(a.name || 'CodeBuddy', accounts || [a]), a),
    uidTail: wbIsKeyAccount(a) ? '' : wbTail(a.uid || '', 6),
    enterprise: !!a.enterpriseId,
    expired: !codebuddy.enabled,
    createdAt: Number(a.createdAt) || 0,
    updatedAt: Number(a.updatedAt) || 0,
    credits: current?.credits ? { total: current.credits.total, at: Number(current.credits.at) || 0 } : null,
  }
}

// ---- run state ---------------------------------------------------------------

let wbInitialSalt
async function wbLoadState() {
  const state = await wbStoreGet('runstate', {}, true)
  if (/^[0-9a-f]{32}$/.test(state.salt)) return state
  // Concurrent first turns must derive the same session ID. Preserve all older
  // scheduler checkpoints verbatim, without resuming their work.
  if (!wbInitialSalt) wbInitialSalt = wbRandomHex(32).catch(e => { wbInitialSalt = null; throw e })
  state.salt = await wbInitialSalt
  if (!await wbStoreSet('runstate', state)) throw wbCliError('store')
  return state
}

// ---- run log -----------------------------------------------------------------

async function wbLog(text, level, account) {
  const entry = { at: Date.now(), level: level || 'info', text: wbScrubText(text, account) }
  if (account) {
    entry.accountId = account.id
    entry.accountName = account.name || wbSite(account.site).nameZh
  }
  const log = await wbStoreGet('log', [])
  const list = Array.isArray(log) ? log : []
  list.unshift(entry)
  await wbStoreSet('log', list.slice(0, WB_LOG_LIMIT))
  return entry
}

async function wbReadLog(limit) {
  const log = await wbStoreGet('log', [])
  return (Array.isArray(log) ? log : []).slice(0, limit || WB_LOG_LIMIT)
}

async function wbClearLog() {
  await wbStoreSet('log', [])
}
