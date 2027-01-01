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

async function wbAccountIds(strict = false) {
  const ids = await wbStoreGet('account-index', [], strict)
  if (strict && (!Array.isArray(ids) || ids.some(id => typeof id !== 'string' || !id) || new Set(ids).size !== ids.length)) {
    throw wbErr('账号索引异常，请检查存储')
  }
  return Array.isArray(ids) ? ids.filter(id => typeof id === 'string' && id) : []
}

async function wbLoadAccount(id, strict = false) {
  if (typeof id !== 'string' || !id) return null
  const a = await wbStoreGet('account:' + id, null, strict)
  if (!a || typeof a !== 'object' || a.id !== id) return null
  return wbRestoreGrant(a)
}

// A restore can contain up to 500 profiles. Kettu allows only 256 concurrent
// host calls, including nested checks and unrelated panel or background reads.
async function wbAccountMap(items, fn) {
  const rows = []
  for (let i = 0; i < items.length; i += 24) rows.push(...await Promise.all(items.slice(i, i + 24).map(fn)))
  return rows
}

async function wbListAccounts(strict = false) {
  const ids = await wbAccountIds(strict)
  const rows = await wbAccountMap(ids, id => wbLoadAccount(id, strict))
  if (strict && rows.some(a => !a)) throw wbErr('账号记录不完整，请检查存储')
  return rows.filter(Boolean)
}

// Account-object writes and removal share one queue. Work started before removal may not recreate the row.
/** @type {Promise<unknown>} */
let wbAccountWrites = Promise.resolve()
/** @template T @param {() => T | PromiseLike<T>} work */
function wbAccountWrite(work) {
  const task = wbAccountWrites.then(work)
  wbAccountWrites = task.catch(() => {})
  return task
}

function wbUpdateAccount(id, update) {
  return wbAccountWrite(async () => {
    const latest = await wbLoadAccount(id, true)
    if (!latest || await update(latest) === false) return null
    if (!await wbStoreSet('account:' + id, latest)) return null
    wbLiveAccountChanged(latest)
    return latest
  })
}

function wbRemoveAccount(id) {
  return wbAccountWrite(async () => {
    const ids = await wbAccountIds(true)
    if (!ids.includes(id)) return
    const account = await wbLoadAccount(id, true)
    if (!account || !await wbStoreSet('account-index', ids.filter(x => x !== id))) throw wbErr('无法更新账号索引')
    if (!await wbStoreDel('account:' + id)) {
      await wbStoreSet('account-index', ids)
      throw wbErr('无法移除账号')
    }
    wbLoginAccountRemoved(account)
    await wbStoreDel('tasks:v2:' + id)
    await wbStoreDel('tasks:receipts:' + id)
    // Keep retired tokens in the in-memory redaction set for the remaining lifetime of live rows.
  })
}

function wbAccountTags(value, accounts, strict = false) {
  const out = new Set()
  if (!Array.isArray(value)) {
    if (strict) throw wbErr('账号标签格式不正确')
    return []
  }
  for (const raw of value) {
    const tag = typeof raw === 'string' ? raw.trim() : ''
    if (typeof raw !== 'string' || Array.from(tag).length > 32 || /[\x00-\x1f\x7f]/.test(tag) ||
        wbScrubText(wbLiveRedact(tag, accounts)) !== tag.replace(/\s+/g, ' ')) {
      if (strict) throw wbErr('请检查账号标签，单个标签最多 32 个字符，不能包含敏感信息')
      continue
    }
    if (tag) out.add(tag)
    if (out.size > 20) {
      if (strict) throw wbErr('每个账号最多 20 个标签')
      break
    }
  }
  return [...out].slice(0, 20)
}

/** What the panel, tools and notifications may see of an account. No tokens. */
function wbPublicAuthCheck(check) {
  if (!check || !WB_AUTH_CHECK_KINDS.includes(check.kind) || !Number.isFinite(check.at) || check.at <= 0) return null
  return { kind: check.kind, at: check.at, httpStatus: Number.isInteger(check.httpStatus) && check.httpStatus >= 100 && check.httpStatus <= 599 ? check.httpStatus : 0,
    code: Number.isSafeInteger(check.code) ? check.code : 0 }
}

function wbPublicChatAvailable(a) {
  return a.chatAvailable !== undefined ? a.chatAvailable === true :
    !a.disabled && !a.expired && !a.needsLogin && !a.authPaused && a.chatAuthorized !== false && a.routingEnabled !== false && !a.isKey
}

function wbPublicAccount(a, accounts = [a]) {
  const clean = text => wbScrubText(wbLiveRedact(text, accounts), a)
  const fields = (src, keys) => {
    if (!src || typeof src !== 'object') return null
    const out = {}
    for (const key of keys) {
      const v = src[key]
      if (typeof v === 'string') out[key] = clean(v)
      else if (typeof v === 'boolean' || Number.isFinite(v)) out[key] = v
    }
    return out
  }
  const expired = !wbAccessValid(a)
  const needsLogin = !wbCanAuthorize(a)
  const catalogRefused = wbCatalogAuthBlocked(a)
  const authState = wbAccountDisabled(a) ? 'disabled' : needsLogin ? 'needs-login' : wbAuthPaused(a) ? 'paused' :
    expired ? 'renewing' : catalogRefused ? 'catalog-refused' : 'ready'
  const credits = fields(a.credits, ['total', 'limit', 'used', 'soonest', 'resets', 'enterprise', 'source', 'at'])
  if (credits && Number.isFinite(a.credits.resourcePointsRemain) && a.credits.resourcePointsRemain >= 0) {
    credits.resourcePointsRemain = a.credits.resourcePointsRemain
  }
  if (credits && Array.isArray(a.credits.dailySlicePackages)) {
    credits.dailySlicePackages = a.credits.dailySlicePackages.filter(p => Number.isFinite(p?.remain) && p.remain >= 0)
      .slice(0, WB_SLICE_LIMIT).map(p => ({ name: typeof p.name === 'string' ? clean(p.name).slice(0, 80) : '', remain: p.remain,
        expiresAt: Number.isFinite(p.expiresAt) && p.expiresAt > 0 ? p.expiresAt : null }))
  }
  return {
    id: a.id,
    site: a.site,
    isKey: wbIsKeyAccount(a),
    siteName: wbSite(a.site).nameZh,
    siteShort: wbSite(a.site).short,
    intl: !!wbSite(a.site).ai,
    name: wbDisplayName(a, accounts),
    tags: wbAccountTags(a.tags, accounts),
    ...(typeof a.tier?.paid === 'boolean' && !a.enterpriseId ? { tier: { paid: a.tier.paid, package: clean(a.tier.package).slice(0, 60) } } : {}),
    ...(Number.isFinite(a.loginWarmupUntil) && a.loginWarmupUntil > Date.now() && !needsLogin ? { loginWarmupUntil: a.loginWarmupUntil } : {}),
    uidTail: wbIsKeyAccount(a) ? '' : wbTail(a.uid || '', 6),
    enterprise: !!a.enterpriseId,
    disabled: wbAccountDisabled(a),
    authPaused: wbAuthPaused(a),
    taskPauseUntil: a.taskPauseUntil > Date.now() ? a.taskPauseUntil : 0,
    taskPauseAt: a.taskPauseUntil > Date.now() && Number.isFinite(a.taskPause?.at) ? a.taskPause.at : 0,
    taskPauseKind: a.taskPauseUntil > Date.now() && ['auth', 'limited', 'restricted', 'verification', 'cooldown'].includes(a.taskPause?.kind) ? a.taskPause.kind : '',
    enterpriseName: clean(a.enterpriseName),
    expired,
    needsLogin,
    authState,
    chatAuthorized: wbChatCanAuthorize(a) && !wbAuthPaused(a),
    catalogAuthFailure: wbPublicAuthCheck(a.catalogAuthFailure || (catalogRefused ? a.catalogCheck : null)),
    catalogCheck: wbPublicAuthCheck(a.catalogCheck),
    lastChat: wbLastChat(a),
    refreshCheck: wbPublicAuthCheck(a.refreshCheck),
    expiredReason: wbAccountDisabled(a) ? '账号已停用' : !expired ? '' : !needsLogin ? '等待 WorkBuddy 续期' :
      a.uncertainRefreshDigest ? WB_REFRESH_UNKNOWN :
      wbWorkBuddyGrant(a) && a.expiredReason ? wbScrubText(a.expiredReason, a) : '需要登录 WorkBuddy',
    expiresAt: Number(a.expires) || 0,
    hasRefresh: wbRefreshable(a),
    createdAt: Number(a.createdAt) || 0,
    updatedAt: Number(a.updatedAt) || 0,
    credits,
    checkinPending: a.checkinPendingDay === wbDay(),
    checkin: fields(a.checkin, ['day', 'outcome', 'credit', 'streak', 'at', 'source', 'authRefused', 'message']),
    streak: fields(a.streak, ['days', 'nextTier', 'remaining', 'makeup', 'active', 'at']),
    lastError: clean(a.lastError),
    lastErrorAt: Number(a.lastErrorAt) || 0,
    lastRefreshAt: Number(a.lastRefreshAt) || 0,
  }
}

// ---- run state ---------------------------------------------------------------

const WB_STATE_DEFAULT = { salt: '', slots: {}, restricted: {} }
let wbInitialSalt

async function wbLoadState() {
  const saved = await wbStoreGet('runstate', null, true)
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
    // Concurrent first turns must use the same salt, including across a restart.
    if (!wbInitialSalt) wbInitialSalt = wbRandomHex(32).catch(e => { wbInitialSalt = null; throw e })
    state.salt = await wbInitialSalt
    if (!/^[0-9a-f]{32}$/.test(state.salt) || !await wbSaveState(state)) throw wbErr('无法保存会话标识')
  }
  return state
}

async function wbSaveState(state) {
  return await wbStoreSet('runstate', { salt: state.salt, slots: { checkin: state.slots && state.slots.checkin }, restricted: state.restricted || {} })
}

// ---- run log -----------------------------------------------------------------

async function wbLog(text, level, account) {
  const entry = { at: Date.now(), level: level || 'info', text: wbScrubText(text, account) }
  if (account) {
    entry.accountId = account.id
    entry.accountName = wbDisplayName(account)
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

async function wbLoginIds(strict = false) {
  const ids = await wbStoreGet('login-index', [], strict)
  if (strict && !Array.isArray(ids)) throw wbErr('登录索引异常，请重试')
  return Array.isArray(ids) ? ids.filter(id => typeof id === 'string' && id) : []
}

function wbSaveLogin(login) {
  return wbAccountWrite(async () => {
    await wbCheckLoginAccount(login)
    const ids = await wbLoginIds(true)
    if (ids.includes(login.id) || await wbStoreGet('login:' + login.id, null, true)) throw wbErr('请重新开始登录')
    for (const id of ids) {
      const pending = await wbLoadLogin(id, true)
      if (pending?.state === login.state && pending.site === login.site) throw wbErr('此授权已在处理中，请勿重复登录')
    }
    if (!await wbStoreSet('login:' + login.id, login)) throw wbErr('无法保存登录请求')
    if (!await wbStoreSet('login-index', ids.concat(login.id))) {
      await wbStoreDel('login:' + login.id)
      throw wbErr('无法保存登录索引')
    }
  })
}

// A restart during an exchange must not spend the state again. Only a definite
// pending answer or an unsent request can return the state to the poll queue.
function wbSetLoginPolling(login, polling, retryAt = 0) {
  return wbAccountWrite(async () => {
    const current = await wbLoadLogin(login.id, true)
    if (!current || current.state !== login.state || current.site !== login.site || current.createdAt !== login.createdAt) {
      throw wbErr('登录已取消', { status: 410, cancelled: true })
    }
    if (polling && current.status === 'exchanging') throw wbErr('登录确认已中断，请重新登录', { status: 409 })
    current.status = polling ? 'exchanging' : 'pending'
    if (retryAt) current.retryAt = retryAt
    else delete current.retryAt
    if (!await wbStoreSet('login:' + login.id, current)) throw wbErr('无法保存登录状态，请重新登录', { status: 500 })
  })
}

async function wbLoadLogin(id, strict = false) {
  if (typeof id !== 'string' || !id) return null
  const login = await wbStoreGet('login:' + id, null, strict)
  return login && login.id === id && WB_SITE_IDS.includes(login.site) && wbCredential(login.state) &&
    Number.isFinite(login.createdAt) && Number.isFinite(login.expiresAt) && login.expiresAt > login.createdAt &&
    login.expiresAt <= login.createdAt + WB_LOGIN_TTL_MS && wbLoginUrlAllowed(login.url, login.site) ? login : null
}

async function wbListLogins() {
  const ids = await wbLoginIds()
  return (await Promise.all(ids.map(id => wbLoadLogin(id)))).filter(Boolean)
}

async function wbRemoveLoginLocked(id) {
  wbCancelLoginLinks(id)
  const ids = await wbLoginIds(true)
  if (!ids.includes(id)) return
  if (!await wbStoreDel('login:' + id) || !await wbStoreSet('login-index', ids.filter(x => x !== id))) throw wbErr('无法清除登录请求')
}

function wbRemoveLogin(id) {
  wbClosingLogins.add(id)
  wbCancelLoginLinks(id)
  const job = wbLoginBusy.get(id)
  if (job && !job.committed) job.cancelled = true
  return wbAccountWrite(() => wbRemoveLoginLocked(id)).finally(() => wbClosingLogins.delete(id))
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
