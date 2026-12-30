// kettu-workbuddy — the plugin's own storage: accounts, pending logins, run state,
// job record and the user-facing run log. Tokens live only here (plugin storage),
// never in a view, a log line, a tool result or a notification.

'use strict'

async function wbStoreGet(key, fallback, strict = false) {
  try {
    const value = await kettu.call('storage.get', key)
    return value === null || value === undefined ? fallback : value
  } catch (e) {
    if (strict) throw e
    console.error('storage.get ' + key + ' failed: ' + (e && e.message))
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
    console.error('storage.set ' + key + ' failed: ' + (e && e.message))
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
    await kettu.call('storage.delete', key)
    return true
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

/**
 * When this install has no accounts (a new plugin id from a new install path), adopt the
 * account records of the previous kettu-workbuddy install once. Only account keys are copied;
 * settings and logs are left alone, and nothing is written when an account already exists.
 */
async function wbAdoptAccountsOnce() {
  if ((await wbAccountIds()).length) return 0
  const done = await wbStoreGet('adopt-done', null)
  if (done && done.at) return 0
  const res = await wbNativeStateAdopt().catch(() => null)
  const values = res && res.found && res.values && typeof res.values === 'object' ? res.values : null
  const ids = values && Array.isArray(values['account-index']) ? values['account-index'].filter((id) => typeof id === 'string' && id) : []
  if (!ids.length) return 0
  let copied = 0
  for (const id of ids) {
    const account = values['account:' + id]
    if (!account || typeof account !== 'object') continue
    if (!await wbStoreSet('account:' + id, account)) continue
    copied++
  }
  if (!copied) return 0
  if (!await wbStoreSet('account-index', ids)) return 0
  await wbStoreSet('adopt-done', { at: Date.now(), from: String(res.from || ''), count: copied })
  await wbLog('已从上一个安装恢复 ' + copied + ' 个账号', 'ok', null)
  return copied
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

function wbSaveAccount(account) {
  return wbAccountWrite(async () => {
    account.identity = wbIdentityOf(account)
    account.updatedAt = Date.now()
    const ids = await wbAccountIds()
    if (!ids.includes(account.id) && !await wbStoreSet('account-index', ids.concat(account.id))) throw wbErr('无法保存账号索引')
    if (!await wbStoreSet('account:' + account.id, account)) throw wbErr('无法保存账号')
    wbCliAccountChanged(account.id, account)
    wbLiveAccountChanged(account)
    return account
  })
}

function wbUpdateAccount(id, update) {
  return wbAccountWrite(async () => {
    const latest = await wbLoadAccount(id)
    if (!latest || await update(latest) === false) return null
    if (!await wbStoreSet('account:' + id, latest)) return null
    wbCliAccountChanged(id, latest)
    wbLiveAccountChanged(latest)
    return latest
  })
}

function wbRemoveAccount(id) {
  return wbAccountWrite(async () => {
    await wbCliRevoke(id, true)
    await wbStoreDel('account:' + id)
    await wbStoreDel('tasks:v2:' + id)
    await wbStoreDel('tasks:receipts:' + id)
    const ids = (await wbAccountIds()).filter((x) => x !== id)
    await wbStoreSet('account-index', ids)
    // Keep retired tokens in the in-memory redaction set for the remaining lifetime of live rows.
  })
}

/** What the panel, tools and notifications may see of an account. No tokens. */
function wbPublicAccount(a) {
  return {
    id: a.id,
    site: a.site,
    isKey: wbIsKeyAccount(a),
    keyKind: wbIsKeyAccount(a) ? (/^(ck_|pt_)/.test(String(a.key || a.access || '')) ? String(a.key || a.access).slice(0, 2) + '…' : 'key') : '',
    identity: wbIdentityOf(a),
    siteName: wbSite(a.site).nameZh,
    siteShort: wbSite(a.site).short,
    intl: !!wbSite(a.site).ai,
    name: a.name || a.uid || 'WorkBuddy',
    uidTail: wbTail(a.uid || '', 6),
    keyTail: wbIsKeyAccount(a) ? String(a.key || a.access || '').slice(-4) : '',
    enterprise: !!a.enterpriseId,
    authPaused: wbAuthPaused(a),
    enterpriseName: a.enterpriseName || '',
    expired: !!a.expired,
    expiredReason: a.expired ? String(a.expiredReason || '登录已过期') : '',
    expiresAt: Number(a.expires) || 0,
    hasRefresh: !!a.refresh,
    createdAt: Number(a.createdAt) || 0,
    updatedAt: Number(a.updatedAt) || 0,
    credits: a.credits || null,
    checkin: a.checkin || null,
    streak: a.streak || null,
    lastError: a.lastError ? String(a.lastError) : '',
    lastErrorAt: Number(a.lastErrorAt) || 0,
    lastRefreshAt: Number(a.lastRefreshAt) || 0,
  }
}

// ---- run state ---------------------------------------------------------------

const WB_STATE_DEFAULT = { salt: '', slots: {}, restricted: {} }
let wbInitialSalt

async function wbLoadState() {
  const saved = await wbStoreGet('runstate', null)
  const state = Object.assign({}, WB_STATE_DEFAULT)
  if (saved && typeof saved === 'object') {
    for (const key of Object.keys(WB_STATE_DEFAULT)) {
      const value = saved[key]
      if (WB_STATE_DEFAULT[key] && typeof WB_STATE_DEFAULT[key] === 'object' && !Array.isArray(WB_STATE_DEFAULT[key]) && typeof WB_STATE_DEFAULT[key] !== 'string') {
        state[key] = value && typeof value === 'object' && !Array.isArray(value) ? value : {}
      } else if (typeof value === typeof WB_STATE_DEFAULT[key]) {
        state[key] = value
      }
    }
  }
  state.slots = state.slots.checkin ? { checkin: state.slots.checkin } : {}
  if (!/^[0-9a-f]{32}$/.test(state.salt)) {
    // Two first turns on a fresh install must hash their histories with
    // the same salt, even before the first state write has completed.
    if (!wbInitialSalt) wbInitialSalt = wbRandomHex(32).catch(e => { wbInitialSalt = null; throw e })
    state.salt = await wbInitialSalt
    await wbSaveState(state)
  }
  return state
}

async function wbSaveState(state) {
  await wbStoreSet('runstate', { salt: state.salt, slots: { checkin: state.slots && state.slots.checkin }, restricted: state.restricted || {} })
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

// ---- pending logins ----------------------------------------------------------

async function wbLoginIds() {
  const ids = await wbStoreGet('login-index', [])
  return Array.isArray(ids) ? ids.filter((x) => typeof x === 'string') : []
}

async function wbSaveLogin(login) {
  const ids = await wbLoginIds()
  if (ids.indexOf(login.id) < 0) {
    ids.push(login.id)
    await wbStoreSet('login-index', ids)
  }
  await wbStoreSet('login:' + login.id, login)
}

async function wbLoadLogin(id) {
  if (typeof id !== 'string' || !id) return null
  const login = await wbStoreGet('login:' + id, null)
  return login && typeof login === 'object' && login.id ? login : null
}

async function wbListLogins() {
  const ids = await wbLoginIds()
  const out = []
  for (const id of ids) {
    const login = await wbLoadLogin(id)
    if (login) out.push(login)
  }
  return out
}

async function wbRemoveLogin(id) {
  await wbStoreDel('login:' + id)
  const ids = (await wbLoginIds()).filter((x) => x !== id)
  await wbStoreSet('login-index', ids)
}

// ---- job record --------------------------------------------------------------

// ---- atomic task checkpoint ----------------------------------------------------
// schedule state and the job record are written together in ONE
// storage.set under task-checkpoint. A crash or reload can never leave one half updated
// without the other; wbBootJob restores the newer pair and marks the job interrupted.
const WB_TASK_CHECKPOINT_KEY = 'task-checkpoint'

function wbSlimJob(job) {
  return {
    id: job.id,
    kind: job.kind,
    state: job.state,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt || 0,
    message: wbHead(wbScrubText(job.message || ''), 300),
    progress: job.progress || { done: 0, total: 0 },
    results: (job.results || []).slice(-WB_RESULT_LIMIT).map((r) => ({
      accountId: r.accountId,
      accountName: r.accountName,
      siteShort: r.siteShort || '',
      ok: !!r.ok,
      ...(r.partial ? { partial: true } : {}),
      text: wbHead(wbScrubText(r.text || ''), 300),
      at: r.at || 0,
    })),
  }
}

/** Atomically writes the task progress checkpoint: run state + slim job in a single storage.set. */
async function wbSaveTaskCheckpoint(state, job) {
  await wbStoreSet(WB_TASK_CHECKPOINT_KEY, { at: Date.now(), state: state, job: wbSlimJob(job) })
}

async function wbReadTaskCheckpoint() {
  const cp = await wbStoreGet(WB_TASK_CHECKPOINT_KEY, null)
  return cp && cp.job && cp.job.id && (cp.job.kind === 'checkin' || cp.job.kind === 'refresh') ? cp : null
}

async function wbDelTaskCheckpoint() {
  return await wbStoreDel(WB_TASK_CHECKPOINT_KEY)
}

async function wbSaveJob(job) {
  if (!job) {
    await wbStoreDel('job')
    return
  }
  const slim = wbSlimJob(job)
  return await wbStoreSet('job', slim) ? slim : null
}

async function wbReadJob() {
  const job = await wbStoreGet('job', null)
  return job && (job.kind === 'checkin' || job.kind === 'refresh') ? job : null
}
