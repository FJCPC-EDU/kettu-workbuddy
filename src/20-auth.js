// kettu-workbuddy — WorkBuddy authentication: browser sign-in, token renewal,
// and the authenticated request layer used by the API and task modules.
// Flows follow magpie-community/plugins packages/workbuddy (MIT).

'use strict'

function wbHostOf(url) {
  const m = /^https?:\/\/([^/?#]+)/i.exec(String(url || ''))
  return m ? m[1] : ''
}

// Control/read requests are bounded to a few in flight at once, so a batch refresh or
// several open panels never fire a burst of account requests at the same instant.
const WB_CONTROL_MAX_ACTIVE = 3
let wbControlActive = 0
const wbControlWaiting = []

function wbControlAcquire() {
  if (wbControlActive < WB_CONTROL_MAX_ACTIVE) {
    wbControlActive++
    return Promise.resolve()
  }
  return new Promise((resolve) => wbControlWaiting.push(resolve))
}

function wbControlRelease() {
  const next = wbControlWaiting.shift()
  if (next) next()
  else wbControlActive--
}

async function wbHttp(url, init, account) {
  const gated = !/\/v2\/plugin\/auth\//i.test(String(url))
  let held = false
  if (gated) {
    await wbControlAcquire()
    held = true
  }
  try {
    let res
    try {
      res = await kettu.call('network.fetch', url, init)
    } catch (e) {
      const msg = e && e.message ? e.message : String(e)
      throw wbErr('网络请求失败：' + msg, { network: true })
    }
    return res || { status: 0, headers: {}, body: '' }
  } finally {
    if (held) wbControlRelease()
  }
}

function wbParseEnvelope(res) {
  const parsed = wbJsonParse(res && res.body ? res.body : '')
  return parsed.ok && parsed.value && typeof parsed.value === 'object' ? parsed.value : {}
}

function wbDomainOf(account) {
  const site = wbSite(account && account.site)
  return (account && account.domain) || wbHostOf(site.endpoint)
}

function wbEnterpriseHeaders(account) {
  const id = typeof (account && account.enterpriseId) === 'string' ? account.enterpriseId.trim() : ''
  return id ? { 'X-Enterprise-Id': id, 'X-Tenant-Id': id } : {}
}

function wbCliAgent(site) {
  return 'WorkBuddy/' + site.app + ' ' + site.appName + '/' + site.app + ' CLI/' + site.cli
}

function wbCheckinAgent(site) {
  const e = site.electron
  const names = e.name.toLowerCase() === site.appName.toLowerCase() ? e.name + '/' + site.app : e.name + '/' + site.app + ' ' + site.appName + '/' + site.app
  return 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) ' + names + ' Chrome/' + e.chrome + ' Electron/' + e.version + ' Safari/537.36'
}

/** Calls the plugin API of a build (login, renewal). Answers {code, msg, data}. */
async function wbPluginApi(site, method, path, opts) {
  const options = opts || {}
  const headers = Object.assign(
    { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'WorkBuddy/' + site.app },
    options.headers || {},
  )
  const init = { method: method, headers: headers, timeoutMs: options.timeoutMs || 20000 }
  if (options.body !== undefined) init.body = JSON.stringify(options.body)
  const res = await wbHttp(site.endpoint + path, init, options.account || null)
  const env = wbParseEnvelope(res)
  const code = env.code !== undefined ? Number(env.code) : 0
  if (res.status >= 400 || (code && !Number.isNaN(code))) {
    const why = env.msg || env.message || (env.error && env.error.message) || 'HTTP ' + res.status
    const revoked = env.externalRevocation === true || (env.data && env.data.externalRevocation === true) || /refresh token revoked|refresh_token_revoked|invalid_grant/i.test(why) || undefined
    throw wbErr(site.name + ': ' + why + ' (HTTP ' + res.status + (env.code !== undefined && env.code !== 0 ? ', code ' + env.code : '') + ')', {
      status: res.status,
      code: env.code !== undefined ? env.code : undefined,
      said: why,
      headers: res.headers || {},
      revoked: revoked,
    })
  }
  return env.data !== undefined ? env.data : env
}

// ---- token freshness ---------------------------------------------------------

const wbRefreshing = new Map() // account id -> Promise<account> while a renewal is in flight

function wbSameCredentials(a, b) {
  return a.access === b.access && a.refresh === b.refresh
}

// Only a changed access token for the same principal can recover a refused request.
function wbRecoveredAccess(sent, fresh) {
  return fresh.access && fresh.access !== sent.access && fresh.id === sent.id && fresh.uid === sent.uid &&
    fresh.site === sent.site && (fresh.enterpriseId || '') === (sent.enterpriseId || '')
}

function wbSignInGone(e) {
  if (!e) return false
  if (e.signInGone === true || e.revoked === true) return true
  const said = String(e.said || '') + ' ' + String(e.message || '')
  // 12153 only says a refresh failed; it means the sign-in is gone only when the words say revoked/invalid_grant.
  // (magpie index.mjs GONE_WORDS, README "Since 0.2.89").
  if (Number(e.code) === 12153) return /invalid_grant|\brevoked\b/i.test(said)
  return /invalid_grant|refresh token revoked|refresh_token_revoked|token has been revoked/i.test(said) || (e.status === 401 && /refresh token revoked/i.test(said))
}

/** API-key accounts: an X-API-Key (ck_/pt_ or other build key) instead of an OAuth sign-in. Never renewed. */
function wbIsKeyAccount(account) {
  return !!(account && (account.source === 'key' || account.kind === 'key'))
}

/** Only ck_ / pt_ keys read /v3/config for their models (WorkBuddy CLI shouldLoadRemoteConfig). */
function wbCatalogCapable(account) {
  if (!account) return false
  if (!wbIsKeyAccount(account)) return true
  const key = String(account.key || account.access || '')
  return /^(ck_|pt_)/.test(key)
}

function wbKeyHeaders(account) {
  if (!wbIsKeyAccount(account)) return {}
  const key = String(account.key || account.access || '')
  return key ? { 'X-API-Key': key } : {}
}

async function wbMergeToken(account, got) {
  const next = Object.assign({}, account)
  const now = Date.now()
  next.access = got.accessToken
  if (got.refreshToken) next.refresh = got.refreshToken
  if (got.domain) next.domain = got.domain
  if (got.tokenType) next.tokenType = got.tokenType
  const expiresAt = wbImportTime(got.expiresAt)
  const refreshExpiresAt = wbImportTime(got.refreshExpiresAt)
  if (expiresAt) next.expires = expiresAt
  else if (Number(got.expiresIn) > 0) next.expires = now + Number(got.expiresIn) * 1000
  if (refreshExpiresAt) next.refreshExpiresAt = refreshExpiresAt
  else if (Number(got.refreshExpiresIn) > 0) next.refreshExpiresAt = now + Number(got.refreshExpiresIn) * 1000
  else if (got.refreshToken) {
    // A new refresh token whose end the answer does not name ends when its own claims say; never keep the old one's end.
    const claims = await wbJwtClaims(got.refreshToken)
    const exp = Number(claims && claims.exp)
    if (exp > 0) next.refreshExpiresAt = exp * 1000
    else delete next.refreshExpiresAt
  }
  // Remember how long the access token was minted to live, for the ahead-renewal rule (long-lived
  // browser sign-ins: renew with 10 days left, or once a day old; magpie README "Signing in").
  const claims = await wbJwtClaims(next.access)
  const iat = Number(claims && claims.iat)
  const exp = Number(claims && claims.exp)
  if (!expiresAt && !(Number(got.expiresIn) > 0)) {
    if (exp > 0) next.expires = exp * 1000
    else if (next.access !== account.access) delete next.expires
  }
  if (iat > 0 && exp > iat) next.accessLifeMs = (exp - iat) * 1000
  else if (Number(got.expiresIn) > 0) next.accessLifeMs = Number(got.expiresIn) * 1000
  else if (expiresAt > now) next.accessLifeMs = expiresAt - now
  else if (next.access !== account.access) delete next.accessLifeMs
  if (!(next.accessLifeMs > 0)) delete next.accessLifeMs
  next.accessIssuedAt = now
  delete next.aheadFails
  delete next.aheadRetryAt
  return next
}

/** A long-lived sign-in (e.g. 28-day browser token) is renewed ahead: 10 days left or a day old. */
const WB_AHEAD_MS = 10 * 86400 * 1000
const WB_LONG_MS = 2 * WB_AHEAD_MS
const WB_AGED_MS = 86400 * 1000

function wbAheadDue(account, now) {
  if (!account || !(account.accessLifeMs >= WB_LONG_MS)) return false
  if (!account.expires) return false
  if (account.expires - now <= WB_AHEAD_MS) return true
  const issued = account.accessIssuedAt || account.loginAt || account.createdAt || 0
  return !!issued && now - issued >= WB_AGED_MS
}

function wbRefreshable(account) {
  return !!account.refresh && !(account.refreshExpiresAt && Date.now() >= account.refreshExpiresAt)
}

/** True while one account's authentication pause window (CN 401 / 12153) is active. */
function wbAuthPaused(account, now) {
  const until = Number(account && account.authPauseUntil) || 0
  return until > (now === undefined ? Date.now() : now)
}

function wbAuthPausedError(account, now) {
  const until = Number(account && account.authPauseUntil) || 0
  const at = now === undefined ? Date.now() : now
  const when = until ? (wbDay(until) === wbDay(at) ? wbClock(until) : wbDay(until) + ' ' + wbClock(until)) : ''
  const hint = account && wbSite(account.site).ai ? '' : '；国内版请确认 X-Device-Token 有效后重新登录'
  return wbErr('账号鉴权暂时失败，已暂停至 ' + when + '（' + String((account && account.authPauseReason) || '401/12153') + '）' + hint, { status: 401, paused: true, code: 12153 })
}

/**
 * Pauses only this one account after an unconfirmed 401 / 12153 refusal. The routing block
 * keeps it out of new chats and every control call fails fast through wbEnsureFresh, so
 * bulk jobs never hammer the upstream. A late result from an older credential never touches
 * a fresh re-login.
 */
async function wbPauseAccountAuth(account, kind, detail) {
  if (!account || !account.id || wbIsKeyAccount(account)) return false
  const now = Date.now()
  const reason = wbScrubText(detail || kind || '401/12153', account).slice(0, 200)
  let until = 0
  const latest = await wbUpdateAccount(account.id, (current) => {
    if (!wbSameCredentials(current, account) || current.expired) return false
    if (Number(account.loginAt) && Number(current.loginAt) > Number(account.loginAt)) return false
    if (Number(current.authPauseUntil) > now) return false
    until = now + WB_AUTH_PAUSE_MS
    current.authPauseUntil = until
    current.authPauseReason = kind || 'unauthorized'
    current.authPauseAt = now
    current.lastError = reason
    current.lastErrorAt = now
    current.heartbeatStopped = true
    current.sessionState = 'paused'
    current.nextHeartbeatAt = 0
    current.updatedAt = now
  })
  if (!latest) return false
  await wbRouteBlock(latest, '*', { reason: 'authentication', until: until, scope: 'account', safe: true }, 'auth').catch(() => {})
  return true
}

const wbExpiring = new Map()

async function wbMarkExpired(account, reason) {
  if (wbExpiring.has(account.id)) return wbExpiring.get(account.id)
  const task = wbMarkExpiredOnce(account, reason).finally(() => wbExpiring.delete(account.id))
  wbExpiring.set(account.id, task)
  return task
}

async function wbMarkExpiredOnce(account, reason) {
  try {
    let notify = false
    const latest = await wbUpdateAccount(account.id, (current) => {
      if (!wbSameCredentials(current, account)) return false
      notify = !current.expiredNotifiedAt
      current.expired = true
      current.expiredAt = current.expiredAt || Date.now()
      if (!wbRevokedReason(current.expiredReason)) current.expiredReason = wbScrubText(reason || '登录已过期', account)
      current.expiredNotifiedAt = current.expiredNotifiedAt || Date.now()
      current.heartbeatStopped = true
      current.sessionState = 'revoked'
      current.nextHeartbeatAt = 0
      delete current.authPauseUntil
      delete current.authPauseReason
      delete current.authPauseAt
      current.updatedAt = Date.now()
    })
    if (!latest) return
    // A sign-in revoked upstream (invalid_grant / refresh token revoked / 12153 revoked) also
    // switches the account's chat routing off persistently, so it is not retried every request.
    if (wbRevokedReason(String(reason || '') + ' ' + String(latest.lastError || ''))) {
      await wbRouteSetAutoDisabled(latest.id, true, latest.expiredReason || reason || 'revoked').catch(() => {})
    }
    if (notify) await wbNotify('WorkBuddy 账号已过期', wbScrubText(
      (latest.name || latest.id) + '（' + wbSite(latest.site).nameZh + '，插件 ' + WB_VERSION + '）：' + latest.expiredReason, latest),
      'kettu-workbuddy-expired-' + latest.id)
  } catch (e) {
    console.error('mark expired failed: ' + (e && e.message))
  }
}

function wbTokenNear(account, now) {
  return !!account.expires && now >= account.expires - WB_EARLY_MS
}

/** Returns the account with an access token that is not about to end; renews it when needed or forced. */
async function wbEnsureFresh(account, opts) {
  const force = !!(opts && opts.force)
  // API keys are never renewed; they are sent as they are.
  if (wbIsKeyAccount(account)) {
    const stored = await wbLoadAccount(account.id)
    if (!stored) throw wbErr('账号不存在', { status: 401 })
    if (stored.expired === true) return failExpired(stored)
    return stored
  }
  // The caller's copy may be older than the stored one (another call renewed it meanwhile):
  // read the stored account first so a refresh token is never spent twice.
  const current = await wbLoadAccount(account.id)
  if (!current) throw wbErr('账号不存在', { status: 401 })
  const now = Date.now()
  if (current.expired === true) return failExpired(current)
  if (wbAuthPaused(current, now)) throw wbAuthPausedError(current, now)
  if (force && !wbSameCredentials(current, account)) return current
  const near = wbTokenNear(current, now)
  if (!force && !near) return current
  // The early renewal window is not the access token's expiry time.
  if (!force && current.access && current.expires > now && !wbRefreshable(current)) return current
  if (!current.refresh) {
    await wbMarkExpired(current, '没有续期令牌，请重新登录')
    return failExpired(current)
  }
  if (!wbRefreshable(current)) {
    if (force && current.access && current.expiredReason) {
      // Already marked expired: surface the stored refusal instead of a generic message.
      throw wbErr('登录已过期：' + String(current.expiredReason || '') + '，' + String(current.lastError || ''), { signInGone: true, status: 401, said: current.lastError || current.expiredReason })
    }
    await wbMarkExpired(current, '续期令牌已过期，请重新登录')
    return failExpired(current)
  }
  const key = current.id
  if (wbRefreshing.has(key)) {
    try {
      return await wbRefreshing.get(key)
    } catch (e) {
      // A fresh sign-in saved while the shared renewal failed wins; otherwise concurrent 401s
      // share this one attempt so a rotating refresh token is never spent twice.
      const latest = await wbLoadAccount(current.id)
      if (latest && !wbSameCredentials(latest, current) && !latest.expired) return latest
      throw e
    }
  }
  const site = wbSite(current.site)
  const task = (async () => {
    try {
      const cliCN = wbIdentityOf(current) === 'cli' && !site.ai
      const deviceToken = cliCN ? '' : await wbResolveDeviceToken(current, site)
      const headers = Object.assign(
        { 'X-Refresh-Token': current.refresh, 'X-Auth-Refresh-Source': (cliCN || site.ai) ? 'plugin' : 'workbuddy', 'X-Domain': wbDomainOf(current) || wbHostOf(site.endpoint) },
        wbEnterpriseHeaders(current),
        wbClientHeaders(site, current),
        await wbAuxTraceHeaders(),
        deviceToken ? { 'X-Device-Token': deviceToken } : {},
      )
      if (cliCN) headers['User-Agent'] = WB_CN_CLI_UA
      const got = await wbPluginApi(site, 'POST', '/v2/plugin/auth/token/refresh', {
        headers: headers,
        body: {},
        account: current,
      })
      if (!got || !got.accessToken) throw wbErr('WorkBuddy 没有返回新的访问令牌', { status: 500, bare: true })
      // Merge onto the latest stored copy so fields saved meanwhile (credits, check-in) are kept.
      const next = await wbUpdateAccount(current.id, async (latest) => {
        if (!wbSameCredentials(latest, current) || latest.expired) return false
        Object.assign(latest, await wbMergeToken(latest, got), { expired: false, lastError: '', updatedAt: Date.now() })
        for (const key of ['expiredReason', 'expiredAt', 'expiredNotifiedAt', 'aheadFails', 'aheadRetryAt', 'authPauseUntil', 'authPauseReason', 'authPauseAt']) delete latest[key]
      })
      if (!next) {
        // A fresh sign-in replaced the credential while this renewal was in flight: keep it.
        const latest = await wbLoadAccount(current.id)
        if (latest && !wbSameCredentials(latest, current) && !latest.expired) return latest
        throw wbErr('账号已移除或无法保存续期结果', { status: 401, accountWriteFailed: true })
      }
      return next
    } catch (e) {
      const latestNow = await wbLoadAccount(current.id)
      if (latestNow && !wbSameCredentials(latestNow, current) && !latestNow.expired) return latestNow
      const signal = wbAuthSignal(e.status, e.code, String(e.said || e.message || ''), e.headers)
      if (wbSignInGone(e) || (signal && signal.gone)) {
        await wbMarkExpired(current, '续期令牌被 WorkBuddy 拒绝：' + (e.said || e.message || ''))
        const refusal = String(e.said || e.message || '')
        throw wbErr('WorkBuddy 拒绝了续期令牌，请重新登录：' + (current.name || current.uid || '') + (refusal ? '（' + refusal + '）' : ''), { signInGone: true, status: 401, said: refusal })
      }
      if (signal && !site.ai) {
        await wbPauseAccountAuth(current, signal.kind, '续期失败（' + (signal.code || signal.status) + '）：' + String(e.said || e.message || ''))
      }
      // A failed renewal leaves the current access token in place while it lasts.
      if (!opts?.background && !e.accountWriteFailed && current.access && !near && !signal && latestNow) return current
      throw e
    }
  })().finally(() => wbRefreshing.delete(key))
  wbRefreshing.set(key, task)
  return task
}

async function failExpired(account) {
  await wbMarkExpired(account, account.expiredReason || '登录已过期，请重新登录')
  throw wbErr('账号登录已过期，请在 WorkBuddy 面板重新登录：' + (account.name || account.uid || ''), { signInGone: true, status: 401 })
}

/**
 * Records a failed call on the account: lastError for the panel, and marks the
 * account expired when WorkBuddy said the sign-in is gone.
 */
async function wbNoteAccountError(account, error) {
  // A task or balance endpoint can refuse access while chat still works.
  if (error && (error.taskAuthRefusal || error.billingAuthRefusal)) return
  try {
    const latest = await wbUpdateAccount(account.id, (current) => {
      if (!wbSameCredentials(current, account)) return false
      current.lastError = wbScrubText(error && error.message ? error.message : String(error), account)
      current.lastErrorAt = Date.now()
    })
    if (!latest || !error) return
    if (error.signInGone === true || wbSignInGone(error)) {
      await wbMarkExpired(account, latest.lastError)
      return
    }
    if (error.paused === true) return
    const signal = wbAuthSignal(error.status, error.code, String(error.said || error.message || ''), error.headers)
    if (signal && !signal.gone && !wbSite(account.site).ai) await wbPauseAccountAuth(account, signal.kind, latest.lastError)
  } catch (e) {
    console.error('note account error failed: ' + (e && e.message))
  }
}

// ---- browser sign-in ---------------------------------------------------------

const wbLoginBusy = new Set()

async function wbLoginStart(siteId) {
  const site = wbSite(siteId)
  if (site.id !== siteId) throw wbErr('未知的 WorkBuddy 版本：' + siteId)
  const headers = {
    ...wbClientHeaders(site),
    'X-No-Authorization': 'true',
    'X-No-User-Id': 'true',
    'X-No-Enterprise-Id': 'true',
    'X-No-Department-Info': 'true',
  }
  if (!site.ai) {
    const runState = await wbLoadState()
    const deviceId = wbIdentityUuid(await wbDevice('login-device', String(runState.salt || ''), 32))
    headers['X-Device-Id'] = deviceId
    headers['X-Channel-Device-Id'] = deviceId
    headers['X-Device-Name'] = 'WorkBuddy-Desktop'
    const deviceToken = await wbResolveDeviceToken(null, site)
    if (deviceToken) headers['X-Device-Token'] = deviceToken
  }
  const state = await wbPluginApi(site, 'POST', '/v2/plugin/auth/state?platform=' + encodeURIComponent(site.platform), {
    headers: headers,
    body: {},
  })
  if (!state || !state.state || !state.authUrl) throw wbErr(site.name + ' 没有返回登录地址')
  if (!/^https:\/\//i.test(String(state.authUrl))) throw wbErr(site.name + ' 返回的登录地址不是 https')
  const sep = String(state.authUrl).indexOf('?') >= 0 ? '&' : '?'
  const url = String(state.authUrl) + sep + 'version=' + encodeURIComponent(site.app) + '&loginSessionId=' + (await wbRandomHex(32))
  const now = Date.now()
  const login = {
    id: await wbNewId('lg_'),
    site: site.id,
    state: String(state.state),
    url: url,
    createdAt: now,
    expiresAt: now + WB_LOGIN_TTL_MS,
    status: 'pending',
  }
  await wbSaveLogin(login)
  return login
}

async function wbEnterpriseOf(site, token, who) {
  const nameOf = (x) => (x && typeof x.enterpriseName === 'string' ? x.enterpriseName.trim() : '')
  const own = who && typeof who.enterpriseId === 'string' ? who.enterpriseId.trim() : ''
  const type = String((who && who.type) || '').trim().toLowerCase()
  if (!own && (!type || type === 'personal')) return { id: '', name: '' }
  if (own && nameOf(who)) return { id: own, name: nameOf(who) }
  let list
  try {
    list = await wbPluginApi(site, 'GET', '/v2/plugin/accounts', {
      headers: { Authorization: 'Bearer ' + token.access, 'X-Domain': wbDomainOf(token) },
    })
  } catch (e) {
    return { id: own, name: '' }
  }
  const accounts = (list && list.accounts) || []
  const mine = accounts.filter((x) => x && x.uid === who.uid && typeof x.enterpriseId === 'string' && x.enterpriseId.trim())
  if (own) return { id: own, name: nameOf(mine.find((x) => x.enterpriseId.trim() === own)) }
  const same = mine.filter((x) => String(x.type || '').trim().toLowerCase() === type)
  const last = mine.filter((x) => x.lastLogin)
  const pick = same.length === 1 ? same[0] : last.length === 1 ? last[0] : mine.length === 1 ? mine[0] : null
  return pick ? { id: pick.enterpriseId.trim(), name: nameOf(pick) } : { id: '', name: '' }
}

function wbAccountName(who, ent) {
  const person = (who && (who.nickname || who.phoneNumber || who.uid)) || ''
  if (!ent || !ent.id) return person || 'WorkBuddy'
  const team = ent.name || '企业 ' + ent.id.slice(-6)
  return person ? person + ' · ' + team : team
}

/** Adds an API-key account (ck_/pt_ or other key of the build's keys page). The key stays in account storage only. */
async function wbAddKeyAccount(siteId, rawKey) {
  const site = wbSite(siteId)
  if (site.id !== siteId) throw wbErr('未知的 WorkBuddy 版本：' + siteId)
  const key = String(rawKey || '').trim()
  if (!key || key.length < 8 || key.length > 512 || /\s/.test(key)) throw wbErr('API Key 格式不正确')
  const tail = key.slice(-8)
  const existing = (await wbListAccounts()).find((x) => x.site === siteId && wbIsKeyAccount(x) && (x.key || x.access) === key)
  const now = Date.now()
  const account = Object.assign({}, existing || {}, {
    id: existing ? existing.id : await wbNewId('wb_'),
    site: siteId,
    source: 'key',
    kind: 'key',
    name: (existing && existing.name) || site.short + ' API Key …' + key.slice(-4),
    uid: 'anonymous_' + tail,
    enterpriseId: '',
    enterpriseName: '',
    domain: '',
    access: key,
    key: key,
    refresh: '',
    expires: 0,
    createdAt: existing ? existing.createdAt || now : now,
    loginAt: now,
    updatedAt: now,
    expired: false,
    identity: wbIdentityOf(existing),
    lastError: '',
  })
  await wbSaveAccount(account)
  await wbLog('已添加 ' + site.nameZh + ' API Key 账号（…' + key.slice(-4) + '）', 'ok', account)
  return account
}

/** Polls WorkBuddy once for the token of an unfinished browser sign-in. */
async function wbLoginPoll(login) {
  const site = wbSite(login.site)
  if (Date.now() > login.expiresAt) throw wbErr('登录已超时，请重新添加账号')
  const q = encodeURIComponent(login.state)
  let token
  const loginDeviceToken = site.ai ? '' : await wbResolveDeviceToken(null, site)
  try {
    token = await wbPluginApi(site, 'GET', '/v2/plugin/auth/token?state=' + q, { headers: { ...wbClientHeaders(site), ...(loginDeviceToken ? { 'X-Device-Token': loginDeviceToken } : {}) } })
  } catch (e) {
    if (Number(e.code) === 11217 || e.status === 408 || e.status === 429) return { status: 'pending' }
    throw e
  }
  if (!token || !token.accessToken) return { status: 'pending' }
  let a = await wbMergeToken({ site: login.site, uid: '' }, token)
  a.site = login.site
  const deviceExpiry = Number(token.deviceTokenExpiresAt || token.device_token_expires_at || 0)
  const gotDeviceToken = wbDeviceTokenFresh({ token: token.deviceToken || token.device_token, expiresAt: deviceExpiry }, Date.now())
  // The account behind the token (nickname, uid, enterprise).
  let who = null
  let lastErr = null
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      who = await wbPluginApi(site, 'GET', '/v2/plugin/login/account?state=' + q, {
        headers: {
          ...wbClientHeaders(site),
          ...(gotDeviceToken || loginDeviceToken ? { 'X-Device-Token': gotDeviceToken || loginDeviceToken } : {}),
          Authorization: 'Bearer ' + a.access,
          'X-Domain': wbDomainOf(a),
          'X-No-User-Id': 'true',
          'X-No-Enterprise-Id': 'true',
        },
      })
      if (who && typeof who === 'object') break
    } catch (e) {
      lastErr = e
      if (Number(e.code) === 12151 || e.status === 408 || e.status === 429) {
        await wbSleep(400)
        continue
      }
      throw e
    }
    await wbSleep(400)
  }
  if (!who) throw lastErr || wbErr(site.name + ' 没有返回账号信息')
  a.uid = who.uid || ''
  const ent = await wbEnterpriseOf(site, a, who)
  const name = wbAccountName(who, ent)
  const existing = (await wbListAccounts()).find(
    (x) => x.site === login.site && x.uid === a.uid && (x.enterpriseId || '') === (ent.id || ''),
  )
  const now = Date.now()
  const account = Object.assign({}, existing || {}, {
    id: existing ? existing.id : await wbNewId('wb_'),
    site: login.site,
    name: name,
    uid: a.uid,
    enterpriseId: ent.id || '',
    enterpriseName: ent.name || '',
    domain: a.domain || '',
    tokenType: a.tokenType || '',
    access: a.access,
    refresh: a.refresh || '',
    accessIssuedAt: a.accessIssuedAt,
    accessLifeMs: a.accessLifeMs || 0,
    expires: a.expires || 0,
    refreshExpiresAt: a.refreshExpiresAt || 0,
    createdAt: existing ? existing.createdAt || now : now,
    loginAt: now,
    updatedAt: now,
    expired: false,
    identity: wbIdentityOf(existing),
    lastError: '',
  })
  // A browser sign-in replaces the session, including its device proof and expiry.
  delete account.deviceToken
  delete account.device_token
  delete account.deviceTokenExpiresAt
  delete account.device_token_expires_at
  if (gotDeviceToken) {
    account.deviceToken = gotDeviceToken
    account.deviceTokenExpiresAt = deviceExpiry
  }
  // Post-login warm-up is opt-in (hub login_warmup_minutes defaults to 0). When enabled,
  // accounts signed in together end their warm-up at a random offset so they do not resume
  // in lockstep; an existing live window is preserved across re-login.
  const warmMs = await wbLoginWarmupMs()
  if (warmMs > 0 && !(existing && Number(existing.loginWarmupUntil) > now)) {
    account.loginStaggerMs = 150 + Math.floor(Math.random() * 850)
    account.loginWarmupUntil = now + warmMs + account.loginStaggerMs
  } else if (warmMs <= 0) {
    delete account.loginWarmupUntil
    delete account.loginStaggerMs
  }
  delete account.expiredReason
  delete account.expiredAt
  delete account.expiredNotifiedAt
  delete account.aheadFails
  delete account.aheadRetryAt
  delete account.authPauseUntil
  delete account.authPauseReason
  delete account.authPauseAt
  delete account.heartbeatStopped
  delete account.sessionState
  delete account.nextHeartbeatAt
  delete account.heartbeatFailures
  delete account.lastHeartbeatAt
  delete account.heartbeatInterval
  delete account.sessionReportedFp
  delete account.sessionReportedAt
  if (account.loginWarmupUntil) account.nextHeartbeatAt = account.loginWarmupUntil
  delete account.source
  delete account.kind
  delete account.key
  await wbSaveAccount(account)
  // A fresh CN sign-in may need a real device token; ask the companion after the account is saved.
  if (!site.ai && !gotDeviceToken && !loginDeviceToken) wbAutoDeviceTokenEnsure(false).catch(() => {})
  // Signing in again clears an automatic routing-off left by an earlier revoked sign-in.
  await wbRouteSetAutoDisabled(account.id, false).catch(() => {})
  await wbRemoveLogin(login.id)
  await wbLog('已登录账号 ' + account.name + '（' + site.nameZh + '）', 'ok', account)
  return { status: 'done', account: account }
}

/** One poll per login at a time, so the panel and the background wake never spend a sign-in twice. */
async function wbLoginPollSafe(login) {
  if (wbLoginBusy.has(login.id)) return { status: 'pending' }
  wbLoginBusy.add(login.id)
  try {
    return await wbLoginPoll(login)
  } finally {
    wbLoginBusy.delete(login.id)
  }
}

/** Called by the background wake: continues any pending sign-in even when no panel is open. */
async function wbPollPendingLogins(now) {
  const logins = await wbListLogins()
  for (const login of logins) {
    if (now - login.createdAt < 1500) continue
    if (now > login.expiresAt) {
      await wbRemoveLogin(login.id)
      await wbLog('登录等待超时，已取消：' + wbSite(login.site).nameZh, 'warn')
      continue
    }
    try {
      const got = await wbLoginPollSafe(login)
      if (got && got.status === 'done') await wbNotify('WorkBuddy 已登录', got.account.name + '（' + wbSite(got.account.site).nameZh + '）')
    } catch (e) {
      // A refused state or a broken answer ends this sign-in; retry later for transport errors.
      if (!wbDropped(e)) {
        await wbRemoveLogin(login.id)
        await wbLog('登录失败：' + (e.message || e), 'error')
      }
    }
  }
  try {
    await wbSessionHeartbeatTick(now)
  } catch (e) {
    console.error('session heartbeat: ' + (e && e.message))
  }
}

// ---- optional desktop session presence (hub v2.9.2) --------------------------
// Off unless plugin storage holds { enabled: true } under 'session-heartbeat'.
// One report per fingerprint, then heartbeat with the server's dynamic interval;
// 404/501 back off 30 minutes, 401 / 12153 stop the account until it signs in again.

async function wbSessionHeartbeatConfig() {
  const raw = await wbStoreGet('session-heartbeat', null)
  const cfg = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const clamp = (value, fallback) => {
    const n = Number(value)
    if (!Number.isFinite(n) || n <= 0) return fallback
    return Math.max(WB_SESSION_HEARTBEAT_MIN_SEC, Math.min(WB_SESSION_HEARTBEAT_MAX_SEC, Math.floor(n)))
  }
  return {
    enabled: cfg.enabled === true,
    intervalSeconds: clamp(cfg.intervalSeconds, 300),
    minInterval: clamp(cfg.minInterval, 30),
    cnOnly: cfg.cnOnly !== false,
  }
}

async function wbSessionDeviceId(account) {
  const runState = await wbLoadState()
  if (account.site === 'workbuddy' && wbIdentityOf(account) === 'desktop') return wbIdentityUuid(await wbDevice('login-device', String(runState.salt || ''), 32))
  const hex = await wbDevice(account.id || account.uid || 'account', String(runState.salt || '') + ':session-device', 32)
  return wbIdentityUuid(hex)
}

async function wbSessionReportFingerprint(account, site, deviceId) {
  const runState = await wbLoadState()
  return await wbIdFor('session-report', [account.id || '', account.uid || '', account.enterpriseId || '', site.id, wbIdentityOf(account), site.app, deviceId], String(runState.salt || ''))
}

async function wbSessionPresenceHeaders(account, site, deviceId, includeReport) {
  const headers = Object.assign(
    {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: 'Bearer ' + account.access,
      'X-User-Id': account.uid || '',
      'User-Agent': 'WorkBuddy/' + site.app,
      'X-Domain': wbDomainOf(account) || wbHostOf(site.endpoint),
    },
    wbClientHeaders(site),
    wbEnterpriseHeaders(account),
  )
  const deviceToken = site.ai ? '' : await wbResolveDeviceToken(account, site)
  if (deviceToken) headers['X-Device-Token'] = deviceToken
  if (includeReport && deviceId) {
    headers['X-Device-Id'] = deviceId
    headers['X-Channel-Device-Id'] = deviceId
    headers['X-Device-Name'] = 'WorkBuddy-Desktop'
  }
  return headers
}

async function wbSessionSave(account, update) {
  return await wbUpdateAccount(account.id, (current) => {
    if (!wbSameCredentials(current, account) || current.expired) return false
    update(current)
    current.updatedAt = Date.now()
  })
}

async function wbSessionStop(account, kind, detail) {
  const reason = wbScrubText(detail || kind || '会话失效', account).slice(0, 200)
  if (!wbSite(account.site).ai) await wbPauseAccountAuth(account, kind || 'unauthorized', reason)
  await wbSessionSave(account, (current) => {
    current.heartbeatStopped = true
    current.sessionState = 'revoked'
    current.nextHeartbeatAt = 0
    current.lastProbeAt = Date.now()
    current.lastProbeDetail = reason
  })
  return { ok: false, state: 'revoked', httpStatus: 401, reported: false, nextHeartbeatSeconds: 0 }
}

async function wbSessionHeartbeat(account, opts) {
  const options = opts || {}
  const now = Date.now()
  const site = wbSite(account.site)
  const deviceId = await wbSessionDeviceId(account)
  const fp = await wbSessionReportFingerprint(account, site, deviceId)
  let reported = !!account.sessionReportedFp && account.sessionReportedFp === fp
  if (!reported) {
    const headers = await wbSessionPresenceHeaders(account, site, deviceId, true)
    let rep
    try {
      rep = await wbHttp(site.endpoint + '/v2/plugin/auth/sessions/report', { method: 'POST', headers: headers, body: '{}', timeoutMs: 15000 }, account)
    } catch (e) {
      return { ok: false, state: 'error', httpStatus: 0, reported: false, nextHeartbeatSeconds: WB_SESSION_HEARTBEAT_TRANSIENT_BASE_SEC }
    }
    const repEnv = wbParseEnvelope(rep)
    const repSignal = wbAuthSignal(rep.status, repEnv.code, repEnv.msg || repEnv.message || '', rep.headers)
    if (rep.status === 401 || String(repEnv.code === undefined ? '' : repEnv.code).trim() === '12153' || (repSignal && repSignal.gone)) {
      return Object.assign(await wbSessionStop(account, repSignal ? repSignal.kind : 'unauthorized', '会话上报返回 HTTP ' + (rep.status || 401)), { httpStatus: rep.status || 401 })
    }
    if (rep.status < 400 && !(repEnv.code !== undefined && Number(repEnv.code) !== 0)) {
      reported = true
      await wbSessionSave(account, (current) => {
        current.sessionReportedFp = fp
        current.sessionReportedAt = now
      })
    }
  }
  const headers = await wbSessionPresenceHeaders(account, site, deviceId, false)
  let res
  try {
    res = await wbHttp(site.endpoint + '/v2/plugin/auth/sessions/heartbeat', { method: 'POST', headers: headers, body: '{}', timeoutMs: 15000 }, account)
  } catch (e) {
    res = { status: 0, headers: {}, body: '' }
  }
  const env = wbParseEnvelope(res)
  const envCode = env.code !== undefined ? Number(env.code) : 0
  const signal = wbAuthSignal(res.status, env.code, env.msg || env.message || '', res.headers)
  if (res.status === 401 || String(env.code === undefined ? '' : env.code).trim() === '12153' || (signal && signal.gone)) {
    return Object.assign(await wbSessionStop(account, signal ? signal.kind : 'unauthorized', '会话心跳返回 HTTP ' + (res.status || 401)), { httpStatus: res.status || 401, reported: reported })
  }
  if (res.status === 404 || res.status === 501) {
    await wbSessionSave(account, (current) => {
      current.sessionState = 'unsupported'
      current.nextHeartbeatAt = now + WB_SESSION_HEARTBEAT_UNSUPPORTED_BACKOFF_SEC * 1000
      current.lastProbeAt = now
      current.lastProbeDetail = '上游返回 HTTP ' + res.status + '（暂不支持心跳接口）'
    })
    return { ok: false, state: 'unsupported', httpStatus: res.status, reported: reported, nextHeartbeatSeconds: WB_SESSION_HEARTBEAT_UNSUPPORTED_BACKOFF_SEC }
  }
  if (res.status >= 400 || (envCode && !Number.isNaN(envCode)) || res.status === 0) {
    const fails = (Number(account.heartbeatFailures) || 0) + 1
    const backoff = Math.min(WB_SESSION_HEARTBEAT_TRANSIENT_MAX_SEC, WB_SESSION_HEARTBEAT_TRANSIENT_BASE_SEC * Math.pow(2, Math.min(4, fails - 1)))
    await wbSessionSave(account, (current) => {
      current.sessionState = 'error'
      current.heartbeatFailures = fails
      current.nextHeartbeatAt = now + backoff * 1000
      current.lastProbeAt = now
      current.lastProbeDetail = '会话心跳失败（HTTP ' + (res.status || 0) + '）'
    })
    return { ok: false, state: 'error', httpStatus: res.status || 0, reported: reported, nextHeartbeatSeconds: backoff }
  }
  let serverSec = 0
  const rawNext = env.next_heartbeat_seconds !== undefined ? env.next_heartbeat_seconds : env.data && env.data.next_heartbeat_seconds
  if (Number.isFinite(Number(rawNext)) && Number(rawNext) > 0) serverSec = Math.max(WB_SESSION_HEARTBEAT_MIN_SEC, Math.min(WB_SESSION_HEARTBEAT_MAX_SEC, Math.floor(Number(rawNext))))
  const floorSec = Math.max(WB_SESSION_HEARTBEAT_MIN_SEC, Math.min(WB_SESSION_HEARTBEAT_MAX_SEC, Math.floor(Number(options.minInterval) || 30)))
  const fallback = Math.max(WB_SESSION_HEARTBEAT_MIN_SEC, Math.min(WB_SESSION_HEARTBEAT_MAX_SEC, Math.floor(Number(options.intervalSeconds) || 300)))
  const delay = serverSec ? Math.max(floorSec, serverSec) : Math.max(floorSec, fallback)
  await wbSessionSave(account, (current) => {
    current.heartbeatFailures = 0
    current.heartbeatStopped = false
    current.sessionState = 'active'
    current.lastHeartbeatAt = now
    current.nextHeartbeatAt = now + delay * 1000
    current.heartbeatInterval = delay
    current.lastProbeAt = now
    current.lastProbeDetail = '会话正常（下次心跳 ' + delay + 's）'
  })
  return { ok: true, state: 'active', httpStatus: res.status, reported: reported, nextHeartbeatSeconds: delay }
}

async function wbSessionHeartbeatTick(now) {
  const cfg = await wbSessionHeartbeatConfig()
  if (!cfg.enabled) return 0
  const at = now === undefined ? Date.now() : now
  const accounts = await wbListAccounts()
  const due = accounts.filter((a) => a && !a.expired && !wbIsKeyAccount(a) && wbIdentityOf(a) === 'desktop' &&
    !a.heartbeatStopped && a.sessionState !== 'revoked' && !wbAuthPaused(a, at) &&
    !(cfg.cnOnly && wbSite(a.site).ai) && !(Number(a.nextHeartbeatAt) > at))
  let done = 0
  for (const acct of due.slice(0, 3)) {
    if (done > 0) await wbSleep(1000)
    try {
      await wbSessionHeartbeat(acct, cfg)
    } catch (e) {
      console.error('session heartbeat failed: ' + wbScrubText(e && e.message ? e.message : String(e), acct))
    }
    done++
  }
  return done
}

// ---- authenticated reads --------------------------------------------------

/** Headers WorkBuddy's own web/desktop client sends on growth-center calls (plus client.mjs headers()). */
function wbAccountReadHeaders(site, account) {
  const headers = Object.assign(
    {
      Authorization: 'Bearer ' + account.access,
      'X-User-Id': account.uid || '',
      'Content-Type': 'application/json',
      Accept: 'application/json, text/plain, */*',
      Origin: site.origin,
      Referer: site.origin + '/profile/growth-center',
      'X-Domain': wbHostOf(site.endpoint),
      'X-Product': 'SaaS',
      'X-IDE-Type': 'WorkBuddy',
      'X-IDE-Name': 'WorkBuddy',
      'X-IDE-Version': site.app,
      'X-Requested-With': 'XMLHttpRequest',
      'X-Agent-Intent': 'craft',
      'X-Agent-Purpose': 'conversation',
      'User-Agent': wbCliAgent(site),
    },
    wbKeyHeaders(account),
    account.enterpriseId
      ? { 'X-Enterprise-Id': account.enterpriseId, 'X-Tenant-Id': account.enterpriseId }
      : { 'X-No-Enterprise-Id': '1' },
  )
  if (wbIsKeyAccount(account)) delete headers['X-Domain']
  return headers
}

/**
 * Reads the catalogue or account status for a build.
 * opts: { base, forwardIdentity, timeoutMs, noRetry, optionalCatalog }
 * Retries HTTP 429 twice (Retry-After or 5 s / 20 s), renews once on an invalid_token 401.
 */
async function wbRequest(account, method, path, opts) {
  const options = opts || {}
  const site = wbSite(account.site)
  let a = await wbEnsureFresh(account)
  let rateLimited = 0
  let renewed = false
  for (;;) {
    const identityAccount = Object.assign({}, a, { identity: options.forwardIdentity || wbIdentityOf(account) })
    const requestSite = wbForwardSite(identityAccount)
    const base = options.base || requestSite.endpoint
    let headers
    if (options.headers) {
      headers = Object.assign({}, options.headers, options.extra || {})
    } else if (wbIdentityOf(identityAccount) !== 'desktop') {
      headers = await wbBuildIdentityHeaders(requestSite, identityAccount)
      if (path === '/v3/config') headers.Accept = 'application/json'
      delete headers['Content-Type']
    } else {
      headers = Object.assign({}, wbAccountReadHeaders(requestSite, a), options.extra || {})
      if (path === '/v3/config') {
        headers.Accept = 'application/json'
        // liveModels(): sign() + Accept, without growth-center web headers.
        for (const key of ['Origin', 'Referer', 'Content-Type', 'X-No-Enterprise-Id']) delete headers[key]
      }
    }
    if (!options.headers) await wbAttachDeviceToken(headers, requestSite, path === '/v3/config' ? identityAccount : a)
    const init = { method: method, headers: headers, timeoutMs: options.timeoutMs || 30000 }
    if (options.body !== undefined) init.body = JSON.stringify(options.body)
    const res = await wbHttp(base + path, init, a)
    const env = wbParseEnvelope(res)
    const code = env.code !== undefined ? Number(env.code) : 0
    // A provider refresh may try every account. A catalogue challenge must not rotate them all.
    if ((path === '/v3/config' && (res.status === 401 || code === 12153)) ||
        (options.optionalCatalog && (res.status >= 400 || code))) {
      const why = env.msg || env.message || (env.error && env.error.message) || ''
      const signal = wbAuthSignal(res.status, env.code, why, res.headers)
      if (env.externalRevocation === true || (env.data && env.data.externalRevocation === true)) await wbMarkExpired(a, 'externalRevocation')
      else if (!wbGatewayHtml(res.headers, res.body) && (env.error === 'invalid_grant' || env.error?.code === 'invalid_grant')) await wbMarkExpired(a, 'invalid_grant')
      else if ((signal && signal.gone) || /invalid_grant/i.test(why)) await wbMarkExpired(a, why)
      throw wbErr('模型目录不可用（HTTP ' + res.status + (code ? '，code ' + code : '') + '）', { status: res.status, code: env.code })
    }
    if (res.status === 429) {
      if (options.noRetry || rateLimited >= 2) {
        throw wbErr(path + ': 上游限流（HTTP 429），稍后会自动重试', { status: 429, code: env.code, said: env.msg || env.message, limited: true })
      }
      await wbSleep(wbBackoffMs(res.headers, rateLimited))
      rateLimited++
      continue
    }
    if (!options.taskAuth && res.status === 401 && !renewed && a.refresh && wbCanRenewChallenge(res.headers, res.body)) {
      renewed = true
      a = await wbEnsureFresh(a, { force: true })
      if (options.noReplay) throw wbErr('登录已续期，请刷新核对领取状态', { status: 401 })
      continue
    }
    const refused = res.status >= 400 || (code !== 0 && !Number.isNaN(code))
    if (refused) {
      const why = env.msg || env.message || (env.error && env.error.message) || 'HTTP ' + res.status
      const signal = wbAuthSignal(res.status, env.code, why, res.headers)
      let taskRevocation = ''
      if (options.taskAuth && !wbGatewayHtml(res.headers, res.body)) {
        if (env.externalRevocation === true || env.data?.externalRevocation === true) taskRevocation = 'externalRevocation'
        else if (/\binvalid_grant\b/i.test(why) || env.error === 'invalid_grant' || env.error?.code === 'invalid_grant') taskRevocation = 'invalid_grant'
        else if (signal && signal.gone) taskRevocation = why
      }
      if (taskRevocation) await wbMarkExpired(a, taskRevocation)
      if (!options.taskAuth && signal && !signal.gone && !site.ai) await wbPauseAccountAuth(a, signal.kind, path + ': ' + why).catch(() => {})
      throw wbErr(path + ': ' + why + (res.status >= 400 ? ' (HTTP ' + res.status + (env.code ? ', code ' + env.code : '') + ')' : ''), {
        status: res.status,
        code: env.code !== undefined ? env.code : undefined,
        said: why,
        headers: res.headers || {},
        restricted: wbIsRestricted(res.status, env),
        ...((options.taskAuth ? taskRevocation : signal && signal.gone) ? { signInGone: true } : {}),
        ...(options.taskAuth && signal && !taskRevocation ? { taskAuthRefusal: true } : {}),
      })
    }
    return env.data !== undefined ? env.data : env
  }
}

function wbGet(account, path, opts) {
  return wbRequest(account, 'GET', path, opts)
}

// ---- billing meter (check-in, credits) ---------------------------------------

const wbMeterResourcePaths = ['get-user-resource-summary', 'get-user-resource-paid-packages', 'get-user-resource-free-packages']

function wbCheckinPath(path) {
  return path === '/v2/billing/meter/checkin-activity-status' || path === '/v2/billing/meter/daily-checkin'
}

function wbMeterHeaders(site, account, path) {
  const resource = wbMeterResourcePaths.some((p) => path.indexOf(p) >= 0)
  const checkin = wbCheckinPath(path)
  const headers = Object.assign(
    {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': checkin ? wbCheckinAgent(site) : 'WorkBuddy/' + site.app,
      Authorization: 'Bearer ' + account.access,
      'X-User-Id': account.uid || '',
      'X-Domain': wbDomainOf(account),
      'X-Product': 'SaaS',
      'X-IDE-Type': 'WorkBuddy',
    },
    wbKeyHeaders(account),
    resource && site.billingLanguage ? { 'Accept-Language': site.billingLanguage } : {},
    wbEnterpriseHeaders(account),
  )
  if (wbIsKeyAccount(account)) delete headers['X-Domain']
  return headers
}

/** POSTs a billing meter path on the build's API endpoint (the official plugin's meter()); errors carry status/code. */
async function wbMeter(account, path, body) {
  const site = wbSite(account.site)
  let a = await wbEnsureFresh(account)
  let renewed = false
  for (;;) {
    const headers = wbMeterHeaders(site, a, path)
    const devTok = wbIdentityOf(a) === 'cli' && !site.ai ? '' : await wbResolveDeviceToken(a, site)
    if (devTok) headers['X-Device-Token'] = devTok
    const res = await wbHttp(site.endpoint + path, {
      method: 'POST',
      headers: headers,
      body: JSON.stringify(body === undefined ? {} : body),
      timeoutMs: 20000,
    }, a)
    const parsed = wbJsonParse(res.body || '')
    const env = parsed.ok && parsed.value && typeof parsed.value === 'object' ? parsed.value : {}
    // Check-in uses a separate app session. Its gateway can refuse every account
    // while the same accounts still complete chat requests.
    const checkin = wbCheckinPath(path)
    const gone = checkin && !wbGatewayHtml(res.headers, res.body) && (env.externalRevocation === true || env.data?.externalRevocation === true || env.error === 'invalid_grant' || env.error?.code === 'invalid_grant' ||
      ((res.status >= 400 || Number(env.code)) && wbRevokedResponse(res.headers, res.body)))
    if (checkin && (res.status === 401 || Number(env.code) === 12153 || gone)) {
      if (gone) await wbMarkExpired(a, 'refresh token revoked')
      throw wbErr(gone ? '登录已被撤销，请重新登录' : '签到鉴权失败（' + (Number(env.code) === 12153 ? '12153' : 'HTTP 401') + '）', {
        status: res.status, code: env.code, signInGone: gone, taskAuthRefusal: !gone,
      })
    }
    if (res.status === 401 && !renewed && a.refresh && wbCanRenewChallenge(res.headers, res.body)) {
      renewed = true
      a = await wbEnsureFresh(a, { force: true })
      continue
    }
    if (res.status >= 400 && !parsed.ok) {
      const raw = wbScrubText(String(res.body || '').replace(/<[^>]*>/g, ' '), a)
      const signal = wbAuthSignal(res.status, 0, raw, res.headers)
      if (signal && !signal.gone && !site.ai) await wbPauseAccountAuth(a, signal.kind, path + ': ' + raw).catch(() => {})
      throw wbErr(raw || 'HTTP ' + res.status, { status: res.status, code: 0, said: raw, headers: res.headers || {}, ...(signal && signal.gone ? { signInGone: true } : {}) })
    }
    const code = Number.parseInt(env.code, 10) || 0
    if (res.status >= 400 || code) {
      const why = env.msg || env.message || (env.error && env.error.message) || (parsed.ok ? 'HTTP ' + res.status : 'error ' + code)
      const said = env.msg || why
      const signal = wbAuthSignal(res.status, env.code !== undefined ? env.code : code, said, res.headers)
      if (signal && !signal.gone && !site.ai) await wbPauseAccountAuth(a, signal.kind, path + ': ' + why).catch(() => {})
      throw wbErr(said, { status: res.status, code: code, said: said, invalidToken: res.status === 401 && wbCanRenewChallenge(res.headers, res.body), headers: res.headers || {}, ...(signal && signal.gone ? { signInGone: true } : {}) })
    }
    if (!parsed.ok && res.ok && String(res.body || '').trim() !== '') {
      throw wbErr('无法解析 WorkBuddy 的回答', { status: res.status, code: 0, unreadable: true })
    }
    return env.data !== undefined ? env.data : null
  }
}

/** POSTs a billing path on an explicit base host. */
async function wbBillingRequest(account, base, path, body) {
  const site = wbSite(account.site)
  const a = await wbEnsureFresh(account)
  const headers = wbMeterHeaders(site, a, path)
  const devTok = wbIdentityOf(a) === 'cli' && !site.ai ? '' : await wbResolveDeviceToken(a, site)
  if (devTok) headers['X-Device-Token'] = devTok
  const res = await wbHttp(base + path, {
    method: 'POST',
    headers: headers,
    body: JSON.stringify(body === undefined ? {} : body),
    timeoutMs: 20000,
  }, a)
  const env = wbParseEnvelope(res)
  const code = env.code !== undefined ? Number(env.code) : 0
  // A read-only balance failure is not a chat challenge. Stop this read before
  // trying another billing host, keeping both the last balance and the refusal.
  if (res.status >= 400 || (code !== 0 && !Number.isNaN(code)) || env.externalRevocation === true || env.data?.externalRevocation === true || env.error === 'invalid_grant' || env.error?.code === 'invalid_grant') {
    if (wbRevokedResponse(res.headers, res.body)) {
      await wbMarkExpired(a, 'refresh token revoked')
      throw wbErr('登录已被撤销，请重新登录', { status: res.status, signInGone: true })
    }
    if (res.status === 401 || code === 12153) {
      throw wbErr('余额查询鉴权失败（' + (code === 12153 ? '12153' : 'HTTP 401') + '）', { status: res.status, code, billingAuthRefusal: true })
    }
    const why = env.msg || env.message || (env.error && env.error.message) || 'HTTP ' + res.status
    throw wbErr(why + ' (HTTP ' + res.status + (env.code ? ', code ' + env.code : '') + ')', { status: res.status, code: env.code, said: why, headers: res.headers || {} })
  }
  return env.data !== undefined ? env.data : env
}
