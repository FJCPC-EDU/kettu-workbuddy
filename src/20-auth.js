// kettu-workbuddy — WorkBuddy authentication: browser sign-in, token renewal,
// and the authenticated request layer used by the API and task modules.
// Flows follow magpie-community/plugins packages/workbuddy (MIT).
// OAuth coordination also follows niyouqianma/workbuddy2api-hub v2.9.4–v2.9.6
// (backend/wb_accounts.py, MIT, Copyright (c) 2026).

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

async function wbHttp(url, init, account, taskDay) {
  const gated = !/\/v2\/plugin\/auth\//i.test(String(url))
  let held = false
  if (gated) {
    await wbControlAcquire()
    held = true
  }
  try {
    // A queued control request may outlive its login or a token rotation.
    if (account) {
      const latest = await wbLoadAccount(account.id, true).catch(() => {
        throw wbErr('无法核对登录状态，未发送请求', { status: 503, notSent: true })
      })
      if (taskDay && (taskDay !== wbDay() || wbTasksPaused(latest))) throw wbErr('任务已暂停或跨日，请刷新', { status: 409, stopped: true, notSent: true })
      if (!wbSameCredentials(account, latest) || wbAuthPaused(latest) || !(gated ? wbAccessValid(latest) : wbRefreshable(latest))) {
        throw wbErr('WorkBuddy 登录已变化，请刷新后重试', { status: 409, authChanged: true, notSent: true })
      }
    }
    let res
    try {
      // Kettu protects some standard headers on a redirect. WorkBuddy also has
      // custom authorization headers, so never let the host follow a Location.
      res = await kettu.call('network.fetch', url, { ...init, redirect: 'manual' })
    } catch (e) {
      // Transport errors can include the login URL or headers.
      const notSent = e?.requestSent !== true && e?.sent !== true && (e?.notSent === true || e?.requestSent === false || e?.sent === false ||
        /^(?:ECONNREFUSED|ENOTFOUND|EAI_AGAIN)$/.test(e?.code) || /^(?:connect |getaddrinfo )?(?:ECONNREFUSED|ENOTFOUND|EAI_AGAIN)\b/i.test(e?.message || ''))
      throw wbErr('WorkBuddy 网络请求失败，请重试', { status: 502, network: true, notSent })
    }
    if ((res?.status >= 300 && res.status < 400) || (res?.url && res.url !== url)) {
      throw wbErr('WorkBuddy 返回重定向，已停止请求', { status: 502, redirect: true, upstreamStatus: res.status })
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
  // AuthenticationHttpInterceptor uses the grant's domain. It can differ
  // from the API host and must never choose the destination of a request.
  const host = typeof account?.domain === 'string' ? account.domain.toLowerCase() : ''
  return site.loginHosts.includes(host) ? host : wbHostOf(site.endpoint)
}

function wbOtherSiteDomain(site, domain) {
  return typeof domain === 'string' && WB_SITE_IDS.some(id => id !== site && wbSite(id).loginHosts.includes(domain.toLowerCase()))
}

function wbEnterpriseHeaders(account) {
  const id = typeof (account && account.enterpriseId) === 'string' ? account.enterpriseId.trim() : ''
  return id ? { 'X-Enterprise-Id': id, 'X-Tenant-Id': id } : {}
}

// The caller selects a WorkBuddy build through its official authorization path.
// Identify the plugin honestly. Never manufacture device or application metadata.
/** @returns {Record<string, string>} */
function wbSignedHeaders(site, account) {
  return {
    Authorization: 'Bearer ' + account.access,
    'X-User-Id': account.uid,
    'X-Domain': wbHostOf(site.endpoint),
    'X-Product': 'SaaS',
    'User-Agent': WB_USER_AGENT,
    ...wbEnterpriseHeaders(account),
  }
}

/** Calls the plugin API of a build (login, renewal). Answers {code, msg, data}. */
async function wbPluginApi(site, method, path, opts) {
  const options = opts || {}
  const headers = Object.assign(
    { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': WB_USER_AGENT },
    options.headers || {},
  )
  const init = { method: method, headers: headers, timeoutMs: options.timeoutMs || 20000 }
  if (options.body !== undefined) init.body = JSON.stringify(options.body)
  const res = await wbHttp(site.endpoint + path, init, options.account || null)
  if (res.status >= 500 || res.status === 408 || !(res.status >= 200)) {
    throw wbErr('WorkBuddy 授权响应异常', { status: res.status || 502 })
  }
  const env = wbParseEnvelope(res)
  const business = wbResponseCode(env)
  const code = /^-?\d{1,8}$/.test(business) ? Number(business) : 0
  const revoked = wbRevokedResponse(res.headers, res.body)
  if (res.status >= 300 || (business && business !== '0') || env.error || env.success === false || env.ok === false || revoked) {
    const why = revoked ? '登录已被撤销，请重新登录' : wbVerificationError(env) || '授权失败，请重试'
    const invalid = options.account && !wbGatewayHtml(res.headers, res.body) && /(?:invalid_grant|invalid[ _]session|session (?:expired|not found|inactive)|refresh[ _]token[ _]expired|token is not active)/i.test(res.body)
    const unusable = !!invalid && !/(?:\brevoked\b|refresh_token_revoked|externalRevocation["']?\s*:\s*true)/i.test(res.body)
    throw wbErr(site.name + ' ' + why + '（HTTP ' + res.status + (code ? '，code ' + code : '') + '）', {
      status: res.status, code, revoked: revoked && !unusable, unusable, refused: true,
      rejectedBearer: wbInvalidBearer(res.headers), retryAt: wbRetryAfterAt(res.headers),
    })
  }
  if (options.account && env.data?.data && typeof env.data.data === 'object') return env.data.data
  return env.data !== undefined ? env.data : env
}

// ---- token freshness ---------------------------------------------------------

const wbRefreshing = new Map()

function wbLoginKey(a) {
  return JSON.stringify([a.id, a.site, a.uid, a.enterpriseId || '', a.createdAt || 0, a.loginAt || 0])
}

function wbSameLogin(a, b) {
  return !!a && !!b && wbLoginKey(a) === wbLoginKey(b)
}

function wbSameCredentials(a, b) {
  return wbSameLogin(a, b) && a.access === b.access && a.refresh === b.refresh && wbDomainOf(a) === wbDomainOf(b) &&
    (a.credentialRevision || 0) === (b.credentialRevision || 0) && (a.accessIssuedAt || 0) === (b.accessIssuedAt || 0)
}

// A renewal may recover a refused request. A different browser login may not.
function wbRecoveredAccess(sent, fresh) {
  return wbSameLogin(sent, fresh) && wbAccessValid(fresh) && fresh.access !== sent.access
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

// Keep historical records in place. Older browser logins have no source field.
function wbIsKeyAccount(a) {
  return !!a && (a.source === 'key' || a.kind === 'key' || !!a.key)
}

function wbCredential(value) {
  return typeof value === 'string' && /^[\x21-\x7e]+$/.test(value)
}

function wbWorkBuddyGrant(a) {
  return !!a && WB_SITE_IDS.includes(a.site) && !wbIsKeyAccount(a) && !wbOtherSiteDomain(a.site, a.domain) &&
    (!a.source || a.source === 'workbuddy' || a.source === 'browser') &&
    (!a.kind || a.kind === 'browser' || a.kind === 'workbuddy') && (!a.tokenType || /^bearer$/i.test(a.tokenType)) &&
    wbCredential(a.uid) && wbCredential(a.access) && !/^(ck_|pt_|sk-)/.test(a.access)
}

// Routing preferences are separate. Switching off routing must never stop the
// user's approved background work, or turn a stopped account back on.
function wbAccountDisabled(a) {
  return !!a && (a.enabled === false || a.disabled === true || a.accountBanned === true)
}

function wbAccessValid(a) {
  return wbWorkBuddyGrant(a) && !wbAccountDisabled(a) && !a.expired && !a.refreshRevocationConfirmed && !a.authFailed401 &&
    Number.isFinite(Number(a.expires)) && Number(a.expires) > Date.now()
}

// An elapsed access token may only reach the renewal endpoint. Every business
// request calls wbEnsureFresh before constructing its authorization header.
function wbCanAuthorize(a) {
  return wbAccessValid(a) || wbRefreshable(a)
}

// Catalogue authentication is independent of token expiry and business tasks.
// Recognize 0.5.27's existing per-login records immediately after upgrade.
function wbCatalogAuthBlocked(a) {
  return !!a && (!!a.catalogAuthFailure || ['unauthorized', 'verification', 'denied', 'challenge'].includes(a.catalogCheck?.kind))
}

function wbChatCanAuthorize(a) {
  return wbCanAuthorize(a) && !wbCatalogAuthBlocked(a)
}

function wbDisplayName(a, accounts) {
  if (!wbWorkBuddyGrant(a) && a.source && !wbIsKeyAccount(a)) return 'WorkBuddy · ' + wbTail(a.uid || a.id, 6)
  return wbScrubText(wbLiveRedact(a.name || 'WorkBuddy', accounts || wbLiveAccountsCache || [a]), a)
}

/** An instant in ms from seconds, milliseconds, numeric text or an ISO date; 0 if unreadable. */
function wbAuthTime(value) {
  if (value === undefined || value === null || value === '') return 0
  let n = NaN
  if (typeof value === 'number') n = value
  else {
    const s = String(value).trim()
    if (/^\d+(?:\.\d+)?$/.test(s)) n = Number(s)
    else {
      const at = Date.parse(s)
      return Number.isFinite(at) && at > 0 ? at : 0
    }
  }
  if (!Number.isFinite(n) || n <= 0) return 0
  return Math.floor(n < 1e12 ? n * 1000 : n)
}

async function wbMergeToken(account, got) {
  if (!wbCredential(got.accessToken) || /^(ck_|pt_|sk-)/.test(got.accessToken) ||
      (got.refreshToken != null && !wbCredential(got.refreshToken)) || (got.tokenType && !/^bearer$/i.test(got.tokenType))) {
    throw wbErr('WorkBuddy 授权信息不完整，请重新登录', { status: 502 })
  }
  const claims = await wbJwtClaims(got.accessToken)
  if ((got.site != null && got.site !== account.site) || (got.uid != null && account.uid && String(got.uid) !== account.uid) ||
      wbOtherSiteDomain(account.site, got.domain) ||
      (account.uid && claims?.sub && String(claims.sub) !== account.uid) ||
      (account.id && claims?.enterprise_id && String(claims.enterprise_id) !== account.enterpriseId) ||
      (account.id && got.enterpriseId != null && got.enterpriseId !== (account.enterpriseId || ''))) {
    throw wbErr('WorkBuddy 授权账号不匹配，请重新登录', { status: 502, identityMismatch: true })
  }
  const next = Object.assign({}, account)
  const now = Date.now()
  next.access = got.accessToken
  if (got.refreshToken) next.refresh = got.refreshToken
  if (got.domain) next.domain = wbDomainOf({ site: account.site, domain: got.domain })
  if (got.tokenType) next.tokenType = got.tokenType
  // A device proof is optional and belongs to the issuing browser grant.
  // Never derive a device identifier from an installation, account or salt.
  if (got.deviceToken !== undefined || got.device_token !== undefined) {
    next.deviceToken = wbCleanDeviceToken(got.deviceToken || got.device_token)
    next.deviceTokenExpiresAt = wbAuthTime(got.deviceTokenExpiresAt || got.device_token_expires_at)
    if (!next.deviceToken || next.deviceTokenExpiresAt <= now) {
      delete next.deviceToken
      delete next.deviceTokenExpiresAt
    }
  }
  const expiresAt = wbAuthTime(got.expiresAt)
  const refreshExpiresAt = wbAuthTime(got.refreshExpiresAt)
  if (expiresAt) next.expires = expiresAt
  else if (Number(got.expiresIn) > 0) next.expires = now + Number(got.expiresIn) * 1000
  if (refreshExpiresAt) next.refreshExpiresAt = refreshExpiresAt
  else if (Number(got.refreshExpiresIn) > 0) next.refreshExpiresAt = now + Number(got.refreshExpiresIn) * 1000
  else if (got.refreshToken) delete next.refreshExpiresAt
  if (got.refreshToken) {
    const exp = Number((await wbJwtClaims(got.refreshToken))?.exp)
    if (exp > 0) next.refreshExpiresAt = Math.min(next.refreshExpiresAt || Infinity, exp * 1000)
  }
  // Remember how long the access token was minted to live, for the ahead-renewal rule (long-lived
  // browser sign-ins: renew with 10 days left, or once a day old; magpie README "Signing in").
  const iat = Number(claims && claims.iat)
  const exp = Number(claims && claims.exp)
  if (!expiresAt && !(Number(got.expiresIn) > 0)) {
    if (exp > 0) next.expires = exp * 1000
    else if (next.access !== account.access) delete next.expires
  }
  // An earlier access-token expiry wins. A refresh token has its own lifetime.
  if (exp > 0) next.expires = Math.min(next.expires, exp * 1000)
  if (!(next.expires > now) || !Number.isFinite(next.expires)) throw wbErr('WorkBuddy 未返回有效登录期限，请重新登录', { status: 502 })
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
  return wbWorkBuddyGrant(account) && !wbAccountDisabled(account) && !account.expired && !account.refreshRevocationConfirmed && !account.refreshExhausted &&
    (!account.uncertainRefreshDigest || wbRefreshing.has(wbLoginKey(account))) && wbCredential(account.refresh) &&
    (!account.refreshExpiresAt || Number(account.refreshExpiresAt) > Date.now())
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
  const hint = account && wbSite(account.site).ai ? '' : '，请在浏览器重新登录 WorkBuddy'
  return wbErr('账号鉴权暂时失败，已暂停至 ' + when + '（' + String((account && account.authPauseReason) || '401/12153') + '）' + hint, { status: 401, paused: true, code: 12153 })
}

/**
 * Pauses only this one account after an unconfirmed 401 / 12153 refusal. The routing block
 * keeps it out of new chats and every control call fails fast through wbEnsureFresh, so
 * bulk jobs never hammer the upstream. A late result from an older credential never touches
 * a fresh re-login.
 */
async function wbPauseAccountAuth(account, kind, detail, retryAt) {
  if (!wbWorkBuddyGrant(account) || !account.id) return false
  const now = Date.now()
  const reason = wbScrubText(detail || kind || '401/12153', account).slice(0, 200)
  let until = 0
  const latest = await wbUpdateAccount(account.id, (current) => {
    if (!wbSameCredentials(current, account) || current.expired) return false
    if (Number(account.loginAt) && Number(current.loginAt) > Number(account.loginAt)) return false
    if (Number(current.authPauseUntil) > now) return false
    until = retryAt > now ? retryAt : now + WB_AUTH_PAUSE_MS
    current.authPauseUntil = until
    current.authPauseReason = kind || 'unauthorized'
    current.authPauseAt = now
    current.lastError = reason
    current.lastErrorAt = now
    current.updatedAt = now
  })
  if (!latest) return false
  await wbRouteBlock(latest, '*', { reason: 'authentication', until: until, scope: 'account', safe: true }, 'auth').catch(() => {})
  return true
}

const wbExpiring = new Map()

// Fixed categories only: no upstream text, identity or grant is persisted here.
// The credential comparison makes late responses harmless after renewal/re-login.
const WB_AUTH_CHECK_KINDS = ['ok', 'empty', 'revoked', 'unusable', 'challenge', 'unauthorized', 'verification', 'denied', 'server', 'business', 'format', 'network', 'failed']
async function wbSaveAuthCheck(account, source, kind, status, code, at = Date.now()) {
  if (!WB_AUTH_CHECK_KINDS.includes(kind) || !['catalog', 'refresh'].includes(source)) return false
  return wbUpdateAccount(account.id, latest => {
    const key = source === 'catalog' ? 'catalogCheck' : 'refreshCheck'
    if (!wbSameCredentials(account, latest) || latest[key]?.at > at ||
        latest.expired && !['revoked', 'unusable'].includes(kind)) return false
    if (source === 'catalog') {
      const denied = ['unauthorized', 'verification', 'denied', 'challenge'].includes(kind)
      const previous = latest.catalogAuthFailure || (wbCatalogAuthBlocked(latest) ? latest.catalogCheck : null)
      if (kind === 'ok' && previous && at <= previous.at) return false
      if (denied) latest.catalogAuthFailure = { kind, at, httpStatus: status, code: Number.isSafeInteger(code) ? code : 0 }
      else if (kind === 'ok') delete latest.catalogAuthFailure
      else if (previous) latest.catalogAuthFailure = previous
    }
    latest[key] = { kind, at, httpStatus: Number.isInteger(status) && status >= 100 && status <= 599 ? status : 0,
      code: Number.isSafeInteger(code) ? code : 0 }
  })
}

async function wbMarkExpired(account, reason) {
  if (!wbWorkBuddyGrant(account)) return
  const key = wbLoginKey(account)
  if (wbExpiring.has(key)) return wbExpiring.get(key)
  const task = wbMarkExpiredOnce(account, reason).finally(() => wbExpiring.delete(key))
  wbExpiring.set(key, task)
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
      delete current.uncertainRefreshDigest
      delete current.authPauseUntil
      delete current.authPauseReason
      delete current.authPauseAt
      current.updatedAt = Date.now()
    })
    if (!latest) return
    // expired excludes this login from routing. User switches remain preferences.
    if (notify) await wbNotify('WorkBuddy 账号已过期', wbScrubText(
      (latest.name || latest.id) + '（' + wbSite(latest.site).nameZh + '，插件 ' + WB_VERSION + '）：' + latest.expiredReason, latest),
      'kettu-workbuddy-expired-' + latest.id)
  } catch (e) {
    console.error('mark expired failed: ' + (e && e.message))
  }
}

function wbTokenNear(account, now) {
  return !account.expires || now >= account.expires - WB_EARLY_MS
}

/** Returns the account with an access token that is not about to end; renews it when needed or forced. */
async function wbEnsureFresh(account, opts) {
  const force = !!(opts && opts.force)
  const rejected = force && !opts.background
  // Re-read before renewal. A request pinned to a prior login ends here.
  const current = await wbLoadAccount(account.id, true)
  if (!wbWorkBuddyGrant(current)) throw wbErr('需要登录 WorkBuddy', { status: 401, needsLogin: true })
  if (!wbSameLogin(current, account)) throw wbErr('WorkBuddy 登录已变化，请重新发起请求', { status: 409, authChanged: true })
  if (wbAccountDisabled(current)) throw wbErr('WorkBuddy 账号已停用', { status: 403, stopped: true })
  const now = Date.now()
  if (current.expired) return failExpired(current)
  if (wbAuthPaused(current, now)) throw wbAuthPausedError(current, now)
  if (wbAccessValid(current) && ((!force && !wbTokenNear(current, now)) || !wbSameCredentials(current, account))) return current
  const key = wbLoginKey(current)
  const running = wbRefreshing.get(key)
  if (running) {
    if (rejected) await wbRejectAccess(current)
    return running
  }
  const hold = wbRenewalHold(current)
  if (hold || current.aheadRetryAt > now) {
    if (rejected) await wbRejectAccess(current)
    if (!force && wbAccessValid(current)) return current
    throw wbErr(hold || 'WorkBuddy 续期暂缓，请稍后重试', { status: hold ? 401 : 429, renewalFailed: true })
  }
  if (!wbRefreshable(current)) {
    if (wbAccessValid(current)) return current
    return failExpired(current)
  }
  const site = wbSite(current.site)
  const task = (async () => {
    let digest
    try {
      const deviceToken = wbBrowserDeviceToken(current)
      const headers = {
        'X-Refresh-Token': current.refresh,
        'X-Auth-Refresh-Source': 'plugin',
        'X-Domain': wbDomainOf(current),
        ...wbEnterpriseHeaders(current),
        ...await wbAuxTraceHeaders(),
        ...(deviceToken ? { 'X-Device-Token': deviceToken } : {}),
      }
      digest = await wbBeginRenewal(current, rejected)
      const got = await wbPluginApi(site, 'POST', '/v2/plugin/auth/token/refresh', {
        headers: headers,
        body: {},
        account: current,
      })
      if (!got || !got.accessToken) throw wbErr('WorkBuddy 没有返回新的访问令牌', { status: 500, bare: true })
      // Merge onto the latest stored copy so fields saved meanwhile (credits, check-in) are kept.
      const next = await wbUpdateAccount(current.id, async (latest) => {
        if (!wbSameCredentials(latest, current) || latest.expired || wbAccountDisabled(latest) || latest.uncertainRefreshDigest !== digest) return false
        const merged = await wbMergeToken(latest, got)
        // A successful renewal can upgrade an old browser login. Never promote
        // a previously cached desktop proof along with it.
        if (latest.source !== 'workbuddy' && got.deviceToken === undefined && got.device_token === undefined) {
          delete merged.deviceToken
          delete merged.deviceTokenExpiresAt
        }
        for (const key of ['refreshExpiresAt', 'accessLifeMs', 'deviceToken', 'deviceTokenExpiresAt']) {
          if (!(key in merged)) delete latest[key]
        }
        Object.assign(latest, merged, { source: 'workbuddy', expired: false, lastError: '', updatedAt: Date.now() })
        latest.credentialRevision = (Number(latest.credentialRevision) || 0) + 1
        // A renewed token still needs its own successful catalogue verification.
        if (wbCatalogAuthBlocked(latest) && !latest.catalogAuthFailure) latest.catalogAuthFailure = latest.catalogCheck
        for (const key of [...WB_RENEWAL_FIELDS, 'expiredReason', 'expiredAt', 'expiredNotifiedAt', 'authPauseUntil', 'authPauseReason', 'authPauseAt', 'catalogCheck']) delete latest[key]
        latest.refreshCheck = { kind: 'ok', at: Date.now(), httpStatus: 200, code: 0 }
      })
      if (!next) throw wbErr('账号已移除或无法保存续期结果', { status: 502, accountWriteFailed: true })
      return next
    } catch (e) {
      const latestNow = await wbLoadAccount(current.id, true)
      if (!wbSameLogin(latestNow, current)) throw wbErr('WorkBuddy 登录已变化，请重新发起请求', { status: 409, authChanged: true })
      if (wbAccessValid(latestNow) && !wbSameCredentials(latestNow, current)) return latestNow
      if (latestNow.expired) return failExpired(latestNow)
      if (!digest) throw wbErr('无法保存续期记录，未提交续期', { status: 503, notSent: true, renewalFailed: true })
      await wbSaveAuthCheck(current, 'refresh', e.revoked ? 'revoked' : e.unusable || e.identityMismatch ? 'unusable' :
        e.network ? 'network' : e.status >= 500 ? 'server' : 'failed', e.status, e.code)
      if (e.revoked) {
        await wbMarkExpired(current, '登录已被 WorkBuddy 撤销，请重新登录')
        throw wbErr('WorkBuddy 拒绝了续期令牌，请重新登录', { signInGone: true, status: 401 })
      }
      const failed = await wbRenewalFailure(current, digest, e)
      if (failed && !failed.expired && !site.ai && (e.code === 12153 || e.rejectedBearer)) {
        await wbPauseAccountAuth(current, e.rejectedBearer ? 'invalid_token' : 'refresh_failed', failed.lastError, failed.aheadRetryAt)
      }
      throw wbErr(failed?.lastError || WB_REFRESH_UNKNOWN, { status: e.status >= 400 ? e.status : 502, renewalFailed: true, code: e.code })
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
  if (!wbWorkBuddyGrant(account) || error?.renewalFailed || error?.taskAuthRefusal || error?.billingAuthRefusal || error?.catalogAuthRefusal || error?.authChanged || error?.needsLogin) return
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
    if (signal && !signal.gone && signal.kind !== 'unauthorized' && !wbSite(account.site).ai) await wbPauseAccountAuth(account, signal.kind, latest.lastError)
  } catch (e) {
    console.error('note account error failed: ' + (e && e.message))
  }
}

// ---- browser sign-in ---------------------------------------------------------

const wbLoginBusy = new Map()
const wbLoginStarts = new Map()
let wbLoginAttempts = []

// Match the Hub login limits. Only new approvals take a slot. Reopening a
// browser or polling an existing state never issues another authorization.
function wbLimitLogin(uid, start) {
  const now = Date.now()
  wbLoginAttempts = wbLoginAttempts.filter(e => now - e.at < 1800000)
  if (start && wbLoginAttempts.filter(e => e.start && now - e.at < 60000).length >= 8) {
    throw wbErr('一分钟内已发起 8 次登录，请稍后再试', { status: 429 })
  }
  if (uid && wbLoginAttempts.filter(e => e.uid === uid).length >= 3) {
    throw wbErr('同一账号 30 分钟内已发起 3 次登录，请稍后再试', { status: 429 })
  }
  wbLoginAttempts.push({ at: now, start, uid })
}

function wbVerificationError(env) {
  const why = [env.msg, env.message, env.error_description, env.error?.message, env.error?.code,
    typeof env.error === 'string' ? env.error : ''].filter(Boolean).join(' ')
  return /device[ _-]?(token|proof|verification|check)|设备(校验|验证|令牌)/i.test(why)
    ? '需要 WorkBuddy 官方设备验证，插件无法代办，请在官方客户端完成' : ''
}

function wbLoginAccountRemoved(account) {
  for (const job of wbLoginBusy.values()) if (job.site === account.site) job.removed.add(account.uid)
}

function wbLoginStart(siteId, target, frame) {
  if (!WB_SITE_IDS.includes(siteId)) throw wbErr('未知的 WorkBuddy 版本')
  // Double clicks and multiple panels share the pending approval for this build.
  const key = JSON.stringify([siteId, target || ''])
  const previous = wbLoginStarts.get(key)
  if (previous && !previous.cancelled && (!previous.login || previous.login.expiresAt > Date.now())) return previous.promise
  const launch = { action: ++wbLoginAction }
  launch.promise = wbBeginLogin(wbSite(siteId), target, frame).then(async ({ login, created }) => {
    launch.id = login.id
    launch.login = login
    if (!await wbLoginForPanel(login.id, login) || launch.cancelled) return { login: null }
    if (login.frame !== frame) return { login }
    let opened = false
    if (launch.action === wbLoginAction) {
      try { opened = await kettu.call('system.open', login.url) !== false } catch (e) {}
    }
    // A later click owns the clipboard. Reusing an existing pending login or
    // opening its link again must not repeat an automatic copy attempt.
    const copied = created && !launch.cancelled && launch.action === wbLoginAction && await wbCopyLoginLink(login.id, launch)
    if (launch.cancelled || login.expiresAt <= Date.now()) return { login: null }
    await wbLog('开始登录 ' + wbSite(login.site).nameZh + (opened ? '（已在浏览器打开登录页）' : '（请重试打开登录页）'), 'info')
    return { login, opened, copied }
  }).finally(() => {
    if (wbLoginStarts.get(key) === launch) wbLoginStarts.delete(key)
  })
  wbLoginStarts.set(key, launch)
  return launch.promise
}

// Re-read the indexed row before opening, polling, and finally committing.
// Refresh rotations do not change the login key. Re-login and replacement do.
async function wbCheckLoginAccount(login) {
  if (login.accountId === undefined && login.expected === undefined) return null
  const id = login.accountId
  const a = typeof id === 'string' && id && (await wbAccountIds(true)).includes(id) && await wbLoadAccount(id, true)
  if (!a || a.site !== login.site || wbIsKeyAccount(a) || !wbCredential(a.uid) ||
      (a.enterpriseId && !wbCredential(a.enterpriseId)) || (login.expected !== undefined && login.expected !== wbLoginKey(a)) ||
      (login.wasExpired === false && a.expired) || wbAccountDisabled(a)) {
    throw wbErr('重新登录的目标账号不匹配、已变化或已移除，请重新选择', { status: 409 })
  }
  return a
}

async function wbBeginLogin(site, accountId, frame) {
  const expected = await wbCheckLoginAccount({ site: site.id, accountId })
  const logins = await wbListLogins()
  for (const l of logins) if (l.expiresAt <= Date.now()) await wbRemoveLogin(l.id)
  const pending = logins.find(l => l.site === site.id && l.expiresAt > Date.now() && l.accountId === accountId)
  if (pending) {
    await wbCheckLoginAccount(pending)
    if (pending.status !== 'exchanging' || wbLoginBusy.has(pending.id)) return { login: pending, created: false }
    await wbRemoveLogin(pending.id)
  }
  wbLimitLogin(expected?.uid, true)
  const headers = {
    'X-No-Authorization': 'true',
    'X-No-User-Id': 'true',
    'X-No-Enterprise-Id': 'true',
    'X-No-Department-Info': 'true',
  }
  const state = await wbPluginApi(site, 'POST', '/v2/plugin/auth/state?platform=' + encodeURIComponent(site.platform), {
    headers: headers,
    body: {},
  })
  if (!state || !wbCredential(state.state) || !wbLoginUrlAllowed(state.authUrl, site.id)) throw wbErr(site.name + ' 未返回有效的官方 HTTPS 登录地址')
  const now = Date.now()
  const login = {
    id: await wbNewId('lg_'),
    frame,
    site: site.id,
    state: state.state,
    url: state.authUrl,
    ...(expected ? { accountId, expected: wbLoginKey(expected), wasExpired: !!expected.expired } : {}),
    createdAt: now,
    expiresAt: now + WB_LOGIN_TTL_MS,
    status: 'pending',
  }
  await wbSaveLogin(login)
  return { login, created: true }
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
    if (!own || wbSignInGone(e)) throw e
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
  const person = who.nickname || 'WorkBuddy · ' + wbTail(who.uid, 6)
  if (!ent || !ent.id) return person || 'WorkBuddy'
  const team = ent.name || '企业 ' + ent.id.slice(-6)
  return person ? person + ' · ' + team : team
}

/** Polls WorkBuddy once for the token of an unfinished browser sign-in. */
async function wbLoginPoll(login, job) {
  const site = wbSite(login.site)
  function check() {
    if (job.cancelled) throw wbErr('登录已取消', { status: 410, cancelled: true })
    if (Date.now() >= login.expiresAt) throw wbErr('登录已超时，请重新登录', { status: 410, loginExpired: true })
  }
  check()
  const target = await wbCheckLoginAccount(login)
  if (login.retryAt > Date.now()) return { status: 'pending' }
  const q = encodeURIComponent(login.state)
  let token
  await wbSetLoginPolling(login, true)
  check()
  try {
    token = await wbPluginApi(site, 'GET', '/v2/plugin/auth/token?state=' + q)
  } catch (e) {
    check()
    const pending = Number(e.code) === 11217 || e.status === 429
    if (pending || e.notSent) {
      await wbSetLoginPolling(login, false, e.retryAt || (e.status === 429 ? Date.now() + 60000 : 0))
      if (pending) return { status: 'pending' }
      throw e
    }
    if (e.network) throw wbErr('登录确认结果未知，请重新发起 WorkBuddy 登录', { status: 502 })
    throw e
  }
  check()
  if (!token || token.accessToken === undefined) throw wbErr('登录确认信息不完整，请重新登录', { status: 502 })
  if (token.site != null && token.site !== login.site) throw wbErr('授权站点不匹配，请重新登录', { status: 409 })
  const a = await wbMergeToken({ site: login.site, source: 'workbuddy' }, token)
  const claims = await wbJwtClaims(a.access)
  if (target && ((token.uid != null && String(token.uid) !== target.uid) || (claims?.sub && String(claims.sub) !== target.uid))) {
    throw wbErr('授权账号不匹配，请重新登录', { status: 409 })
  }
  const gotDeviceToken = wbBrowserDeviceToken(a)
  // The account behind the token (nickname, uid, enterprise).
  let who = null
  let lastErr = null
  for (let attempt = 0; attempt < 6; attempt++) {
    check()
    if (a.expires <= Date.now()) throw wbErr('WorkBuddy 登录已到期，请重新登录', { status: 401 })
    try {
      who = await wbPluginApi(site, 'GET', '/v2/plugin/login/account?state=' + q, {
        headers: {
          Authorization: 'Bearer ' + a.access,
          'X-Domain': wbDomainOf(a),
          'X-No-User-Id': 'true',
          'X-No-Enterprise-Id': 'true',
        },
      })
      if (who && typeof who === 'object') break
    } catch (e) {
      lastErr = e
      if (Number(e.code) === 12151 && !e.retryAt && e.status !== 429) {
        await wbSleep(400)
        continue
      }
      throw e
    }
    await wbSleep(400)
  }
  check()
  if (!who) throw lastErr || wbErr(site.name + ' 没有返回账号信息', { status: 502 })
  a.uid = typeof who.uid === 'string' || Number.isSafeInteger(who.uid) ? String(who.uid) : ''
  if (!wbAccessValid(a) || (token.uid != null && String(token.uid) !== a.uid) || (target && target.uid !== a.uid) ||
      (claims?.sub && String(claims.sub) !== a.uid) ||
      (who.site != null && who.site !== login.site) || (who.enterpriseId != null && typeof who.enterpriseId !== 'string')) {
    throw wbErr('WorkBuddy 账号信息不完整或不匹配，请重新登录', { status: 409 })
  }
  if (!target) wbLimitLogin(a.uid, false)
  const claimedEnt = claims?.enterprise_id ? String(claims.enterprise_id) : ''
  const ent = claimedEnt && !who.enterpriseId ? { id: claimedEnt, name: '' } : await wbEnterpriseOf(site, a, who)
  if ((who.type && String(who.type).toLowerCase() !== 'personal' && !ent.id) || (ent.id && !wbCredential(ent.id)) ||
      (claimedEnt && claimedEnt !== ent.id) || (target && (target.enterpriseId || '') !== ent.id) || (token.enterpriseId != null && token.enterpriseId !== ent.id)) {
    throw wbErr('无法确认 WorkBuddy 企业账号，请重新登录', { status: 401 })
  }
  const name = wbScrubText(wbAccountName(who, ent), { ...a, deviceToken: gotDeviceToken })
  const warmMs = await wbLoginWarmupMs()
  const account = await wbAccountWrite(async () => {
    const current = await wbLoadLogin(login.id, true)
    if (!current || current.state !== login.state || current.site !== login.site || current.accountId !== login.accountId ||
        current.expected !== login.expected) throw wbErr('登录已结束', { status: 410, cancelled: true })
    const accounts = await wbListAccounts(true)
    const matches = accounts.filter(x => !wbIsKeyAccount(x) && x.site === login.site && String(x.uid) === a.uid && (x.enterpriseId || '') === ent.id)
    const existing = matches[0]
    if (matches.length > 1 || job.removed.has(a.uid) || wbAccountDisabled(existing) ||
        (target && (!existing || existing.id !== login.accountId || login.expected !== wbLoginKey(existing) || (login.wasExpired === false && existing.expired))) ||
        (!target && existing?.expiredAt > login.createdAt) ||
        (!target && existing?.loginAt > login.createdAt && existing.source === 'workbuddy')) {
      throw wbErr('账号与本次登录不匹配或已变化，请重新登录', { status: 409 })
    }
    const id = existing ? existing.id : await wbNewId('wb_')
    if (!existing && await wbStoreGet('account:' + id, null, true)) throw wbErr('请重新开始登录', { status: 409 })
    const now = Date.now()
    const next = {
      ...existing, ...a, id, name, source: 'workbuddy',
      enterpriseId: ent.id, enterpriseName: ent.name, tokenType: a.tokenType || 'Bearer',
      domain: wbDomainOf(a), refresh: a.refresh || '', refreshExpiresAt: a.refreshExpiresAt || 0,
      accessLifeMs: a.accessLifeMs || 0, createdAt: existing?.createdAt || now,
      loginAt: Math.max(now, (Number(existing?.loginAt) || 0) + 1), updatedAt: now,
      expired: false, lastError: '', lastErrorAt: 0,
    }
    // Replace the entire grant, without carrying a proof, pause, or renewal
    // schedule over from the old login. Keep account preferences and history.
    for (const field of [...WB_RENEWAL_FIELDS, 'credentialRevision', 'refreshRevocationConfirmed', 'identity', 'kind', 'deviceToken', 'device_token', 'deviceTokenExpiresAt', 'device_token_expires_at',
      'expiredReason', 'expiredAt', 'expiredNotifiedAt', 'catalogCheck', 'catalogAuthFailure', 'refreshCheck', 'authPauseUntil', 'authPauseReason',
      'authPauseAt', 'heartbeatStopped', 'sessionState', 'nextHeartbeatAt', 'heartbeatFailures', 'lastHeartbeatAt',
      'heartbeatInterval', 'sessionReportedFp', 'sessionReportedAt', 'loginWarmupUntil', 'loginStaggerMs']) delete next[field]
    if (existing?.uncertainRefreshDigest && existing.access === next.access && existing.refresh === next.refresh) {
      next.uncertainRefreshDigest = existing.uncertainRefreshDigest
      next.lastError = WB_REFRESH_UNKNOWN
      if (existing.authFailed401) next.authFailed401 = true
    }
    if (gotDeviceToken) {
      next.deviceToken = gotDeviceToken
      next.deviceTokenExpiresAt = a.deviceTokenExpiresAt
    }
    if (warmMs > 0) {
      next.loginStaggerMs = 150 + Math.floor(Math.random() * 850)
      next.loginWarmupUntil = now + warmMs + next.loginStaggerMs
    }
    check()
    if (!wbAccessValid(next)) throw wbErr('WorkBuddy 登录已到期，请重新登录', { status: 401 })
    await wbRemoveLoginLocked(login.id)
    check()
    const rowKey = 'account:' + id
    if (!await wbStoreSet(rowKey, next)) throw wbErr('无法保存账号，请重试登录', { status: 500 })
    const ids = accounts.map(x => x.id)
    if (!existing && !await wbStoreSet('account-index', ids.concat(id))) {
      await wbStoreDel(rowKey)
      throw wbErr('无法保存账号索引，请重试登录', { status: 500 })
    }
    // Cancellation can arrive while the host acknowledges the final write.
    if (job.cancelled || Date.now() >= login.expiresAt) {
      const restored = existing ? await wbStoreSet(rowKey, existing) : await wbStoreSet('account-index', ids) && await wbStoreDel(rowKey)
      if (!restored) throw wbErr('取消登录时存储异常，请检查账号状态', { status: 500, restoreFailed: true })
      check()
    }
    job.committed = true
    wbLiveAccountChanged(next)
    wbChatLogins.set(id, next.loginAt)
    return next
  })
  await wbRouteSetAutoDisabled(account.id, false, '', account)
  await wbLog('已登录账号 ' + account.name + '（' + site.nameZh + '）', 'ok', account)
  return { status: 'done', account }
}

/** One poll per login at a time, so the panel and the background wake never spend a sign-in twice. */
async function wbLoginPollSafe(login) {
  for (const busy of wbLoginBusy.values()) {
    if (busy.site === login.site && busy.state === login.state) return { status: 'pending' }
  }
  const job = { site: login.site, state: login.state, removed: new Set() }
  wbLoginBusy.set(login.id, job)
  try {
    const current = await wbLoadLogin(login.id, true)
    if (!current || current.state !== login.state || current.site !== login.site || current.createdAt !== login.createdAt) return { status: 'gone' }
    const result = await wbLoginPoll(current, job)
    if (result.status === 'done') {
      await wbResumeLoginTasks(result.account, true).catch(() => console.error('任务暂停状态核对失败'))
      if (!wbSameLogin(result.account, await wbLoadAccount(result.account.id, true))) return { status: 'gone' }
      result.refresh = await wbRefreshLogin(result.account)
      const stored = await wbLoadAccount(result.account.id, true)
      if (!wbSameLogin(stored, result.account)) return { status: 'gone' }
      if (!wbAccessValid(stored)) throw wbErr('WorkBuddy 授权已失效，请重新登录', { status: 401 })
      result.account = stored
    }
    return result
  } catch (e) {
    if (!e.restoreFailed && (e.cancelled || job.cancelled)) return { status: 'gone' }
    // After an exchange, even a failed account lookup must not cause a second
    // token request. Clean up before dropping the per-state in-flight guard.
    const pending = await wbLoadLogin(login.id, true)
    const retryable = e.notSent && pending?.status === 'pending'
    if (!retryable && pending && pending.state === login.state && pending.createdAt === login.createdAt) {
      await wbAccountWrite(() => wbRemoveLoginLocked(login.id))
    }
    if (e.loginExpired) return { status: 'expired' }
    if (e.network && !retryable) throw wbErr('登录确认已中断，请重新发起 WorkBuddy 登录', { status: 502 })
    if (typeof e.status !== 'number') throw wbErr('无法读取或保存 WorkBuddy 登录，请重试', { status: 500 })
    throw e
  } finally {
    wbLoginBusy.delete(login.id)
  }
}

// Panel and background approvals use exactly the same read-only initialization.
async function wbRefreshLogin(account) {
  let refresh
  const work = Promise.all([
    wbRefreshAccount(account, { auto: true }).then(r => { refresh = r }).catch(() => null),
    wbEnsureProviders(true, account.site, account.id).catch(() => null),
    wbTaskEligible(account) && wbTasksBatch({ type: 'tasks.refresh', accountIds: [account.id], force: true, includeTravel: true }).catch(() => null),
  ])
  let timer
  const early = new Promise(resolve => { timer = setTimeout(() => resolve(null), 1500) })
  try {
    const result = await Promise.race([work, early])
    if (!result) work.then(() => wbPushSnapshot()).catch(() => {})
    return refresh
  } finally { clearTimeout(timer) }
}

/** A pending browser sign-in can finish while no panel is open. */
async function wbPollPendingLogins(now) {
  const logins = await wbListLogins()
  let completed = false
  for (const login of logins) {
    if (now - login.createdAt < 1500) continue
    if (now >= login.expiresAt) {
      await wbRemoveLogin(login.id)
      await wbLog('登录等待超时，已取消：' + wbSite(login.site).nameZh, 'warn')
      continue
    }
    try {
      const got = await wbLoginPollSafe(login)
      if (got.status === 'done') {
        completed = true
        await wbNotify('WorkBuddy 已登录', got.account.name + '（' + wbSite(got.account.site).nameZh + '）')
      }
    } catch (e) {
      // Only a definite pre-send failure leaves a state eligible for polling.
      if (!wbDropped(e)) {
        await wbLog('登录失败：' + (e.message || e), 'error')
      }
    }
  }
  if (completed) await wbPushSnapshot()
  return completed
}

// ---- authenticated reads --------------------------------------------------

// A top-level 401 must not override a more specific refusal or a different owner.
function wbModelChallengeAllowed(env, account) {
  return [env, env?.error, env?.data, env?.data?.error, env?.error?.data].every(part => {
    if (!part || typeof part !== 'object') return true
    const code = String(part.code ?? '')
    return (!code || /^(?:0|401|invalid_token|token_expired|expired_token)$/i.test(code)) &&
      !(part.status >= 400 && Number(part.status) !== 401) && !wbVerificationError(part) &&
      !wbIsRestricted(401, part) && wbCatalogAllowed(part, account)
  })
}

// A confirmed catalogue bearer challenge may renew this login once.
// This never replays a chat, task or an ambiguous gateway refusal.
async function wbRequest(account, method, path, options = {}) {
  const site = wbSite(account.site)
  const base = options.base || site.endpoint
  if (base !== site.endpoint && base !== site.billing) throw wbErr('未知的 WorkBuddy 服务地址')
  const productConfig = path === '/v3/config'
  const catalog = productConfig || options.optionalCatalog
  const billing = options.billingAuth
  const checkin = path === '/v2/billing/meter/checkin-activity-status' || path === '/v2/billing/meter/daily-checkin'
  const taskDay = options.taskAuth ? options.taskDay || wbDay() : ''
  for (let attempt = 0; ; attempt++) {
    const a = await wbEnsureFresh(account)
    if (taskDay && wbTasksPaused(a)) throw wbErr('该账号任务已暂停，请次日再试', { status: 409, stopped: true, notSent: true })
    if (options.taskAuth && (a.enterpriseId || (site.ai && !checkin))) throw wbErr('该账号不支持这项任务', { status: 403 })
    const headers = catalog ? wbModelHeaders(site, a) : wbSignedHeaders(site, a)
    headers.Accept = 'application/json'
    // Hub v2.9.6/7 remote_config_headers, CN realm. Only the product config
    // uses this origin. The signed request still goes to the fixed API host.
    if (productConfig && !site.ai) {
      headers.Accept = 'application/json, text/plain, */*'
      headers.Origin = site.billing
      headers.Referer = site.billing + '/'
    }
    if (options.body !== undefined) headers['Content-Type'] = 'application/json'
    if (options.taskAuth && !checkin) headers['X-No-Enterprise-Id'] = '1'
    wbAttachDeviceToken(headers, a)
    const init = { method, headers, timeoutMs: options.timeoutMs || 30000 }
    if (options.body !== undefined) init.body = JSON.stringify(options.body)
    let res
    const checkAt = Math.max(Date.now(), wbCatalogAuthBlocked(a) ? (a.catalogAuthFailure?.at || a.catalogCheck?.at || 0) + 1 : 0)
    try {
      res = await wbHttp(base + path, init, a, taskDay)
    } catch (e) {
      if (productConfig && e.network) await wbSaveAuthCheck(a, 'catalog', 'network', e.status, e.code, checkAt)
      throw e
    }
    const doc = productConfig ? wbCatalogDocument(res) : null
    const env = doc ? doc.env || {} : wbParseEnvelope(res)
    const topCode = wbResponseCode(env)
    const business = catalog ? [topCode, wbResponseCode(env.error), wbResponseCode(env.data), wbResponseCode(env.data?.error)]
      .find(value => value && value !== '0') || topCode : topCode
    const code = /^-?\d{1,8}$/.test(business) ? Number(business) : 0
    const status = res.status
    const revoked = status < 500 && wbRevokedResponse(res.headers, doc?.body || res.body)
    const verification = wbVerificationError(env) || (catalog && env.data && wbVerificationError(env.data))
    // The official AuthenticationHttpInterceptor recognizes a JSON 401.
    // A bare gateway status, HTML, device check or explicit hold is final.
    const bearerChallenge = productConfig && !site.ai && status === 401 &&
      !revoked && wbModelChallengeAllowed(env, a) &&
      !wbRouteHeader(res.headers, 'retry-after') && !wbGatewayHtml(res.headers, res.body) &&
      (wbInvalidBearer(res.headers) || (env.code === 401 && !wbRouteHeader(res.headers, 'www-authenticate')))
    const challenge = bearerChallenge && attempt === 0
    if (catalog) {
      const latest = await wbLoadAccount(a.id, true)
      // A parallel renewal may have finished while the old GET was in flight.
      if (challenge && wbRecoveredAccess(a, latest) && latest.credentialRevision > (a.credentialRevision || 0)) continue
      if (!wbSameCredentials(a, latest) || !wbAccessValid(latest)) throw wbErr('WorkBuddy 授权已变化，请重新读取目录', { status: 409, authChanged: true })
    }
    if (productConfig) {
      const failed = business && business !== '0' || env.error || env.success === false || env.ok === false ||
        env.data?.error || env.data?.success === false || env.data?.ok === false
      const kind = revoked ? 'revoked' : bearerChallenge ? 'challenge' : verification ? 'verification' :
        status === 401 ? 'unauthorized' : status === 403 ? 'denied' : status >= 500 ? 'server' :
        status < 200 || status >= 300 || failed ? 'business' : doc.reason ? 'format' : 'ok'
      if (kind !== 'ok') await wbSaveAuthCheck(a, 'catalog', kind, status, code, checkAt)
    }
    if (revoked) {
      const reason = /invalid_grant/i.test(res.body) ? 'invalid_grant' : '登录已被 WorkBuddy 撤销'
      await wbMarkExpired(a, reason)
      throw wbErr('登录已被撤销，请重新登录', { status: 401, upstreamStatus: status, code, signInGone: true })
    }
    const reason = [env.msg, env.message, env.error?.message, env.data?.message].filter(x => typeof x === 'string').join(' ')
    if (challenge && wbSameCredentials(account, a) && wbRefreshable(a)) {
      // Hub v2.9.7 fetch_remote_product_config. Only retry this read, with a
      // verified new grant on the same login, before any prompt is submitted.
      await wbClearLoginCatalog(a, Date.now())
      const fresh = await wbEnsureFresh(a, { force: true })
      if (wbRecoveredAccess(a, fresh)) continue
    }
    if (bearerChallenge) {
      await wbRejectAccess(a)
      if (!wbRefreshable(a)) return failExpired(a)
      await wbPauseAccountAuth(a, 'invalid_token', '目录拒绝访问令牌，等待续期核验', wbRetryAfterAt(res.headers))
    }
    if (taskDay && status < 500 && (WB_CHECKIN_BLOCKED.test(reason) || code === 11140 || wbIsRestricted(status, env))) {
      return wbTaskRefusal(a, wbErr('任务被安全检查拦截', { status, code, blocked: true, restricted: true, retryAt: wbRetryAfterAt(res.headers) }))
    }
    if (status === 401 || code === 12153 || (verification && (status >= 400 || code || env.error))) {
      const label = verification || (catalog ? '模型目录不可用' : billing ? '余额查询鉴权失败' : checkin ? '签到鉴权失败' : '任务鉴权失败')
      const error = wbErr(label + '（HTTP ' + status + (code ? '，code ' + code : '') + '）', {
        status, code, verification: !!verification, taskAuthRefusal: !catalog && !billing, billingAuthRefusal: !!billing, catalogAuthRefusal: !!catalog,
        retryAt: wbRetryAfterAt(res.headers),
      })
      if (taskDay) return wbTaskRefusal(a, error)
      throw error
    }
    if (checkin && (status === 400 || status >= 200 && status < 300)) wbCheckinResponse(status, code, reason)
    if (!taskDay && status === 429 && method === 'GET' && !options.noRetry && attempt < 2) {
      await wbSleep(wbBackoffMs(res.headers, attempt))
      continue
    }
    const envelopeFailed = env.error || env.ok === false || env.success === false ||
      (catalog && (env.data?.error || env.data?.ok === false || env.data?.success === false))
    if (status < 200 || status >= 300 || (business && business !== '0') || envelopeFailed) {
      const restricted = wbIsRestricted(status, env)
      const why = wbVerificationError(env) || (restricted ? '账号受限' : status === 429 ? '上游限流' : catalog ? '模型目录不可用' : 'WorkBuddy 请求失败')
      const codeLabel = code ? '，code ' + code : business && business !== '0' ? '，业务码异常' : ''
      const error = wbErr(why + '（HTTP ' + status + codeLabel + '）', {
        status, code, restricted, businessError: !!business && business !== '0', catalogFailure: catalog && !!envelopeFailed,
        limited: status === 429, retryAt: wbRetryAfterAt(res.headers),
      })
      if (taskDay) return wbTaskRefusal(a, error)
      throw error
    }
    if (productConfig) {
      if (doc.reason) throw wbErr(doc.reason, { status, catalogFormat: true })
      // Root and data can hold different parts of one config. Do not unwrap
      // one at the expense of the other, including for optional chat metadata.
      const custom = a.enterpriseId && wbCatalogAllowed(env, a) && (!env.data || wbCatalogAllowed(env.data, a))
        ? await wbEnterpriseCustomModels(a) : null
      const cfg = wbProductConfig(env, { account: a, custom })
      if (!site.ai && cfg.agent?.models.length) cfg.grant = await wbChatCatalogGrant(a)
      cfg.httpStatus = status
      cfg.businessCode = business
      await wbSaveAuthCheck(a, 'catalog', cfg.agent?.models.length ? 'ok' : cfg.reason === '聊天模型列表为空' ? 'empty' : 'format', status, code, checkAt)
      return cfg
    }
    // Check ownership before unwrapping the enterprise console's data array.
    if (options.optionalCatalog && (!wbCatalogAllowed(env, a) || (env.data != null && !wbCatalogAllowed(env.data, a)))) return []
    return env.data !== undefined ? env.data : env
  }
}

function wbGet(account, path, opts) {
  return wbRequest(account, 'GET', path, opts)
}

function wbMeter(account, path, body) {
  const site = wbSite(account.site)
  const base = path === '/v2/billing/meter/daily-checkin' ? site.billing : site.endpoint
  return wbRequest(account, 'POST', path, { base, taskAuth: true, body, timeoutMs: 20000 })
}

function wbBillingRequest(account, base, path, body) {
  return wbRequest(account, 'POST', path, { billingAuth: true, base, body, timeoutMs: 20000 })
}
