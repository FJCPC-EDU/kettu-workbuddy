// kettu-workbuddy — WorkBuddy authentication: browser sign-in, token renewal,
// and the authenticated request layer used by the API and task modules.
// Flows follow magpie-community/plugins packages/workbuddy (MIT).

'use strict'

function wbHostOf(url) {
  const m = /^https?:\/\/([^/?#]+)/i.exec(String(url || ''))
  return m ? m[1] : ''
}

async function wbHttp(url, init) {
  let res
  try {
    res = await kettu.call('network.fetch', url, init)
  } catch (e) {
    const msg = e && e.message ? e.message : String(e)
    throw wbErr('网络请求失败：' + msg, { network: true })
  }
  return res || { status: 0, headers: {}, body: '' }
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
  const res = await wbHttp(site.endpoint + path, init)
  const env = wbParseEnvelope(res)
  const code = env.code !== undefined ? Number(env.code) : 0
  if (res.status >= 400 || (code && !Number.isNaN(code))) {
    const why = env.msg || env.message || (env.error && env.error.message) || 'HTTP ' + res.status
    throw wbErr(site.name + ': ' + why + ' (HTTP ' + res.status + (env.code !== undefined && env.code !== 0 ? ', code ' + env.code : '') + ')', {
      status: res.status,
      code: env.code !== undefined ? env.code : undefined,
      said: why,
    })
  }
  return env.data !== undefined ? env.data : env
}

// ---- token freshness ---------------------------------------------------------

const wbRefreshing = new Map() // account id -> Promise<account> while a renewal is in flight

function wbSignInGone(e) {
  if (!e) return false
  if (e.signInGone === true) return true
  const said = String(e.said || '') + ' ' + String(e.message || '')
  // 12153 only says a refresh failed; it means the sign-in is gone only when the words say revoked/invalid_grant.
  // (magpie index.mjs GONE_WORDS, README "Since 0.2.89").
  if (Number(e.code) === 12153) return /invalid_grant|\brevoked\b/i.test(said)
  return /invalid_grant/i.test(said) || (e.status === 401 && /refresh token revoked/i.test(said))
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
  if (Number(got.expiresAt) > 0) next.expires = Number(got.expiresAt)
  else if (Number(got.expiresIn) > 0) next.expires = now + Number(got.expiresIn) * 1000
  if (Number(got.refreshExpiresAt) > 0) next.refreshExpiresAt = Number(got.refreshExpiresAt)
  else if (Number(got.refreshExpiresIn) > 0) next.refreshExpiresAt = now + Number(got.refreshExpiresIn) * 1000
  else if (got.refreshToken) {
    // A new refresh token whose end the answer does not name ends when its own claims say; never keep the old one's end.
    const claims = await wbJwtClaims(got.refreshToken)
    const exp = Number(claims && claims.exp)
    if (exp > 0) next.refreshExpiresAt = exp * 1000
    else delete next.refreshExpiresAt
  }
  if (!(Number(got.expiresAt) > 0) && !(Number(got.expiresIn) > 0)) {
    const claims = await wbJwtClaims(next.access)
    const exp = Number(claims && claims.exp)
    if (exp > 0) next.expires = exp * 1000
  }
  // Remember how long the access token was minted to live, for the ahead-renewal rule (long-lived
  // browser sign-ins: renew with 10 days left, or once a day old; magpie README "Signing in").
  const claims = await wbJwtClaims(next.access)
  const iat = Number(claims && claims.iat)
  const exp = Number(claims && claims.exp)
  if (iat > 0 && exp > iat) next.accessLifeMs = (exp - iat) * 1000
  else if (Number(got.expiresIn) > 0) next.accessLifeMs = Number(got.expiresIn) * 1000
  else if (Number(got.expiresAt) > now) next.accessLifeMs = Number(got.expiresAt) - now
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

const wbExpiring = new Map()

async function wbMarkExpired(account, reason) {
  if (wbExpiring.has(account.id)) return wbExpiring.get(account.id)
  const task = wbMarkExpiredOnce(account, reason).finally(() => wbExpiring.delete(account.id))
  wbExpiring.set(account.id, task)
  return task
}

async function wbMarkExpiredOnce(account, reason) {
  try {
    const latest = await wbLoadAccount(account.id)
    if (!latest || latest.access !== account.access) return
    const notify = !latest.expiredNotifiedAt
    latest.expired = true
    latest.expiredAt = latest.expiredAt || Date.now()
    latest.expiredReason = wbScrubText(reason || '登录已过期', account)
    latest.expiredNotifiedAt = latest.expiredNotifiedAt || Date.now()
    latest.updatedAt = Date.now()
    await wbStoreSet('account:' + latest.id, latest)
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
    const stored = (await wbLoadAccount(account.id)) || account
    if (stored.expired === true) return failExpired(stored)
    return stored
  }
  // The caller's copy may be older than the stored one (another call renewed it meanwhile):
  // read the stored account first so a refresh token is never spent twice.
  let current = (await wbLoadAccount(account.id)) || account
  const now = Date.now()
  if (force && account.access && current.access && current.access !== account.access) return current
  const near = wbTokenNear(current, now)
  if (!force && !near) return current.expired === true ? failExpired(current) : current
  if (current.expired === true) return failExpired(current)
  if (!current.refresh) {
    if (current.access && !near && !force) return current
    await wbMarkExpired(current, '没有续期令牌，请重新登录')
    return failExpired(current)
  }
  if (!wbRefreshable(current)) {
    if (current.access && !near && !force) return current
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
      if (!force) throw e
      // A forced renewal (401) retries once itself instead of reusing the earlier failed one.
    }
  }
  const site = wbSite(current.site)
  const task = (async () => {
    try {
      const deviceToken = typeof current.deviceToken === 'string' ? current.deviceToken.trim() : ''
      const got = await wbPluginApi(site, 'POST', '/v2/plugin/auth/token/refresh', {
        headers: Object.assign(
          { 'X-Refresh-Token': current.refresh, 'X-Auth-Refresh-Source': site.ai ? 'plugin' : 'workbuddy', 'X-Domain': wbDomainOf(current) },
          wbEnterpriseHeaders(current),
          wbClientHeaders(site),
          await wbAuxTraceHeaders(),
          deviceToken ? { 'X-Device-Token': deviceToken } : {},
        ),
        body: {},
      })
      if (!got || !got.accessToken) throw wbErr('WorkBuddy 没有返回新的访问令牌', { status: 500, bare: true })
      // Merge onto the latest stored copy so fields saved meanwhile (credits, check-in) are kept.
      const latest = (await wbLoadAccount(current.id)) || current
      const next = await wbMergeToken(latest, got)
      next.expired = false
      delete next.expiredReason
      delete next.expiredAt
      delete next.expiredNotifiedAt
      delete next.aheadFails
      delete next.aheadRetryAt
      next.lastError = ''
      await wbSaveAccount(next)
      return next
    } catch (e) {
      if (wbSignInGone(e)) {
        const latest = (await wbLoadAccount(current.id)) || current
        // Another call may have saved a newer sign-in meanwhile: go on with it instead of marking it gone.
        if (latest.access && latest.access !== current.access) return latest
        await wbMarkExpired(current, '续期令牌被 WorkBuddy 拒绝：' + (e.said || e.message || ''))
        const refusal = String(e.said || e.message || '')
        throw wbErr('WorkBuddy 拒绝了续期令牌，请重新登录：' + (current.name || current.uid || '') + (refusal ? '（' + refusal + '）' : ''), { signInGone: true, status: 401, said: refusal })
      }
      // A failed renewal leaves the current access token in place while it lasts.
      if (current.access && !near) return current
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
  try {
    const latest = (await wbLoadAccount(account.id)) || account
    latest.lastError = wbScrubText(error && error.message ? error.message : String(error), account)
    latest.lastErrorAt = Date.now()
    await wbStoreSet('account:' + latest.id, latest)
    if (error && (error.signInGone === true || wbSignInGone(error))) await wbMarkExpired(account, latest.lastError)
  } catch (e) {
    console.error('note account error failed: ' + (e && e.message))
  }
}

// ---- browser sign-in ---------------------------------------------------------

const wbLoginBusy = new Set()

async function wbLoginStart(siteId) {
  const site = wbSite(siteId)
  if (site.id !== siteId) throw wbErr('未知的 WorkBuddy 版本：' + siteId)
  const state = await wbPluginApi(site, 'POST', '/v2/plugin/auth/state?platform=' + encodeURIComponent(site.platform), {
    headers: {
      'X-No-Authorization': 'true',
      'X-No-User-Id': 'true',
      'X-No-Enterprise-Id': 'true',
      'X-No-Department-Info': 'true',
    },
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
  try {
    token = await wbPluginApi(site, 'GET', '/v2/plugin/auth/token?state=' + q, {})
  } catch (e) {
    if (Number(e.code) === 11217 || e.status === 408 || e.status === 429) return { status: 'pending' }
    throw e
  }
  if (!token || !token.accessToken) return { status: 'pending' }
  let a = await wbMergeToken({ site: login.site, uid: '' }, token)
  a.site = login.site
  // The account behind the token (nickname, uid, enterprise).
  let who = null
  let lastErr = null
  for (let attempt = 0; attempt < 6; attempt++) {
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
    refresh: a.refresh || (existing && existing.refresh) || '',
    expires: a.expires || 0,
    refreshExpiresAt: a.refreshExpiresAt || 0,
    createdAt: existing ? existing.createdAt || now : now,
    loginAt: now,
    updatedAt: now,
    expired: false,
    identity: wbIdentityOf(existing),
    lastError: '',
  })
  delete account.expiredReason
  delete account.expiredAt
  delete account.expiredNotifiedAt
  delete account.aheadFails
  delete account.aheadRetryAt
  delete account.source
  delete account.kind
  delete account.key
  await wbSaveAccount(account)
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
}

// ---- authenticated task API --------------------------------------------------

/** Headers WorkBuddy's own web/desktop client sends on growth-center calls (plus client.mjs headers()). */
function wbTaskHeaders(site, account) {
  const headers = Object.assign(
    {
      Authorization: 'Bearer ' + account.access,
      'X-User-Id': account.uid || '',
      'Content-Type': 'application/json',
      Accept: 'application/json, text/plain, */*',
      Origin: site.origin,
      Referer: site.origin + '/profile/growth-center',
      'X-Domain': wbDomainOf(account),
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
 * Calls the growth-center / task API of a build.
 * opts: { body, base, channel ('desktop'|'web'|'mp'), extra, billing, timeoutMs, salt, method }
 * Retries HTTP 429 twice (Retry-After or 5 s / 20 s), renews once on an invalid_token 401.
 */
async function wbRequest(account, method, path, opts) {
  const options = opts || {}
  const site = wbSite(account.site)
  let a = await wbEnsureFresh(account)
  let rateLimited = 0
  let renewed = false
  for (;;) {
    let base = options.base || (options.billing ? site.billing : site.origin)
    let headers
    if (options.headers) {
      headers = Object.assign({}, options.headers, options.extra || {})
    } else if (options.channel) {
      const ch = await wbChannel(options.channel, a, options.salt || '')
      base = ch.base
      headers = Object.assign({}, ch.headers, options.extra || {})
    } else {
      headers = Object.assign({}, wbTaskHeaders(site, a), options.extra || {})
      if (path === '/v3/config') {
        headers.Accept = 'application/json'
        // liveModels(): sign() + Accept, without growth-center web headers.
        for (const key of ['Origin', 'Referer', 'Content-Type', 'X-No-Enterprise-Id']) delete headers[key]
        const identityAccount = Object.assign({}, a, { identity: options.forwardIdentity || wbIdentityOf(account) })
        if (wbIdentityOf(identityAccount) !== 'desktop') {
          headers = await wbBuildIdentityHeaders(wbForwardSite(identityAccount), identityAccount)
          delete headers['Content-Type']
        }
      }
    }
    const init = { method: method, headers: headers, timeoutMs: options.timeoutMs || 30000 }
    if (options.body !== undefined) init.body = JSON.stringify(options.body)
    const res = await wbHttp(base + path, init)
    const env = wbParseEnvelope(res)
    const code = env.code !== undefined ? Number(env.code) : 0
    if (res.status === 429) {
      if (options.noRetry || rateLimited >= 2) {
        throw wbErr(path + ': 上游限流（HTTP 429），稍后会自动重试', { status: 429, code: env.code, said: env.msg || env.message, limited: true })
      }
      await wbSleep(wbBackoffMs(res.headers, rateLimited))
      rateLimited++
      continue
    }
    if (res.status === 401 && !renewed && a.refresh && /invalid_token/i.test(String(res.headers['www-authenticate'] || ''))) {
      renewed = true
      a = await wbEnsureFresh(a, { force: true })
      continue
    }
    const refused = res.status >= 400 || (code !== 0 && !Number.isNaN(code))
    if (refused) {
      const why = env.msg || env.message || (env.error && env.error.message) || 'HTTP ' + res.status
      throw wbErr(path + ': ' + why + (res.status >= 400 ? ' (HTTP ' + res.status + (env.code ? ', code ' + env.code : '') + ')' : ''), {
        status: res.status,
        code: env.code !== undefined ? env.code : undefined,
        said: why,
        restricted: wbIsRestricted(res.status, env),
      })
    }
    return env.data !== undefined ? env.data : env
  }
}

/** Request body helper for POST calls. */
function wbPost(account, path, body, opts) {
  const options = Object.assign({}, opts || {})
  options.body = body === undefined ? {} : body
  return wbRequest(account, 'POST', path, options)
}

function wbGet(account, path, opts) {
  return wbRequest(account, 'GET', path, opts)
}

// ---- billing meter (check-in, credits) ---------------------------------------

const wbMeterResourcePaths = ['get-user-resource-summary', 'get-user-resource-paid-packages', 'get-user-resource-free-packages']

function wbMeterHeaders(site, account, path) {
  const resource = wbMeterResourcePaths.some((p) => path.indexOf(p) >= 0)
  const checkin = path === '/v2/billing/meter/checkin-activity-status' || path === '/v2/billing/meter/daily-checkin'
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
    const res = await wbHttp(site.endpoint + path, {
      method: 'POST',
      headers: wbMeterHeaders(site, a, path),
      body: JSON.stringify(body === undefined ? {} : body),
      timeoutMs: 20000,
    })
    const parsed = wbJsonParse(res.body || '')
    const env = parsed.ok && parsed.value && typeof parsed.value === 'object' ? parsed.value : {}
    if (res.status === 401 && !renewed && a.refresh && /invalid_token/i.test(String(res.headers['www-authenticate'] || ''))) {
      renewed = true
      a = await wbEnsureFresh(a, { force: true })
      continue
    }
    if (res.status >= 400 && !parsed.ok) {
      const raw = wbScrubText(String(res.body || '').replace(/<[^>]*>/g, ' '), a)
      throw wbErr(raw || 'HTTP ' + res.status, { status: res.status, code: 0 })
    }
    const code = Number.parseInt(env.code, 10) || 0
    if (res.status >= 400 || code) {
      const why = env.msg || env.message || (env.error && env.error.message) || (parsed.ok ? 'HTTP ' + res.status : 'error ' + code)
      throw wbErr(env.msg || (code ? 'error ' + code + (env.msg ? '' : '') : why), { status: res.status, code: code, said: env.msg || why, invalidToken: res.status === 401 && /invalid_token/i.test(String(res.headers['www-authenticate'] || '')) })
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
  const res = await wbHttp(base + path, {
    method: 'POST',
    headers: wbMeterHeaders(site, a, path),
    body: JSON.stringify(body === undefined ? {} : body),
    timeoutMs: 20000,
  })
  const env = wbParseEnvelope(res)
  const code = env.code !== undefined ? Number(env.code) : 0
  if (res.status >= 400 || (code !== 0 && !Number.isNaN(code))) {
    const why = env.msg || env.message || (env.error && env.error.message) || 'HTTP ' + res.status
    throw wbErr(why + ' (HTTP ' + res.status + (env.code ? ', code ' + env.code : '') + ')', { status: res.status, code: env.code, said: why })
  }
  return env.data !== undefined ? env.data : env
}
