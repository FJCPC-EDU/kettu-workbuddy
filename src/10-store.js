// kettu-workbuddy — the plugin's own storage: accounts, pending logins, run state,
// job record and the user-facing run log. Tokens live only here (plugin storage),
// never in a view, a log line, a tool result or a notification.

'use strict'

async function wbStoreGet(key, fallback) {
  try {
    const value = await kettu.call('storage.get', key)
    return value === null || value === undefined ? fallback : value
  } catch (e) {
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
const WB_STORE_RETRY_KEYS = { 'forward-live': true }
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
    await kettu.call('storage.set', key, value)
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

async function wbLoadAccount(id) {
  if (typeof id !== 'string' || !id) return null
  const a = await wbStoreGet('account:' + id, null)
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

async function wbSaveAccount(account) {
  account.identity = wbIdentityOf(account)
  account.updatedAt = Date.now()
  const ids = await wbAccountIds()
  if (ids.indexOf(account.id) < 0) {
    ids.push(account.id)
    await wbStoreSet('account-index', ids)
  }
  await wbStoreSet('account:' + account.id, account)
  return account
}

async function wbRemoveAccount(id) {
  await wbStoreDel('account:' + id)
  const ids = (await wbAccountIds()).filter((x) => x !== id)
  await wbStoreSet('account-index', ids)
}

/** Finds an account by id, or by exact name (first match). */
async function wbFindAccount(ref) {
  const wanted = String(ref || '').trim()
  if (!wanted) return null
  const accounts = await wbListAccounts()
  return accounts.find((a) => a.id === wanted) || accounts.find((a) => a.name === wanted) || null
}

function wbMaskKey(key, label) {
  const s = String(key || '')
  if (s.length <= 4) return label + 'API Key'
  const kind = /^(ck_|pt_)/.test(s) ? s.slice(0, 2) + '…' : ''
  return label + 'API Key ' + kind + '…' + s.slice(-4)
}

/** What the panel, tools and notifications may see of an account. No tokens. */
function wbPublicAccount(a) {
  return {
    id: a.id,
    site: a.site,
    isKey: wbIsKeyAccount(a),
    keyKind: wbIsKeyAccount(a) ? (/^(ck_|pt_)/.test(String(a.key || a.access || '')) ? String(a.key || a.access).slice(0, 2) + '…' : 'key') : '',
    identity: wbIdentityOf(a),
    identityRisk: wbIdentityRisk(a),
    identityWarning: wbIdentityRisk(a) ? WB_CN_CLI_RISK : '',
    siteName: wbSite(a.site).nameZh,
    siteShort: wbSite(a.site).short,
    intl: !!wbSite(a.site).ai,
    name: a.name || a.uid || 'WorkBuddy',
    uidTail: wbTail(a.uid || '', 6),
    keyTail: wbIsKeyAccount(a) ? String(a.key || a.access || '').slice(-4) : '',
    enterprise: !!a.enterpriseId,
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
    tasksAt: Number(a.tasksAt) || 0,
  }
}

// ---- run state ---------------------------------------------------------------

const WB_STATE_DEFAULT = { salt: '', daily: {}, reports: {}, taskStops: {}, shares: {}, slots: {}, restricted: {} }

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
  if (!/^[0-9a-f]{32}$/.test(state.salt)) {
    state.salt = await wbRandomHex(32)
    await wbSaveState(state)
  }
  return state
}

async function wbSaveState(state) {
  await wbStoreSet('runstate', state)
}

/** Drops state entries older than a few days so storage stays small. `state` is modified in place. */
function wbPruneState(state, now) {
  const today = wbDay(now)
  const oldDay = wbDay(now - 8 * WB_DAY_MS)
  const keepKeys = (obj, max) => {
    const keys = Object.keys(obj)
    if (keys.length <= max) return
    for (const key of keys.slice(0, keys.length - max)) delete obj[key]
  }
  for (const map of [state.daily, state.shares, state.reports]) {
    for (const key of Object.keys(map)) {
      const value = map[key]
      const day = typeof value === 'string' ? value : String((value && value.day) || '')
      if (day && day < oldDay) delete map[key]
    }
  }
  for (const kind of Object.keys(state.slots)) {
    const entry = state.slots[kind]
    if (entry && entry.day && entry.day < today) delete state.slots[kind]
  }
  for (const key of Object.keys(state.restricted)) {
    if (String(state.restricted[key] || '') < today) delete state.restricted[key]
  }
  for (const key of Object.keys(state.taskStops)) {
    const stop = state.taskStops[key]
    if (stop && stop.last && stop.last < oldDay) delete state.taskStops[key]
  }
  keepKeys(state.daily, 400)
  keepKeys(state.reports, 400)
  keepKeys(state.shares, 200)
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
// state (daily/reports/shares/restricted) and the job record are written together in ONE
// storage.set under task-checkpoint. A crash or reload can never leave one half updated
// without the other; wbBootJob restores the newer pair and marks the job interrupted.
const WB_TASK_CHECKPOINT_KEY = 'task-checkpoint'

function wbSlimJob(job) {
  return {
    id: job.id,
    kind: job.kind,
    action: job.action || '',
    task: job.task || '',
    campaign: job.campaign || '',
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
  return cp && typeof cp === 'object' && cp.job && cp.job.id ? cp : null
}

async function wbDelTaskCheckpoint() {
  await wbStoreDel(WB_TASK_CHECKPOINT_KEY)
}

async function wbSaveJob(job) {
  if (!job) {
    await wbStoreDel('job')
    return
  }
  const slim = wbSlimJob(job)
  await wbStoreSet('job', slim)
  return slim
}

async function wbReadJob() {
  const job = await wbStoreGet('job', null)
  return job && typeof job === 'object' ? job : null
}
