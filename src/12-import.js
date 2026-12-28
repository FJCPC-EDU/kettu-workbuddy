// kettu-workbuddy — account import: reads exported account credentials (single object,
// array, {accounts:[…]} wrapper, key=value lines or a bare token) and fills in every
// field the plugin's account schema needs. Tokens are stored only in plugin account
// storage; result messages, logs and errors never contain them.

'use strict'

const WB_IMPORT_MAX = 50
const WB_IMPORT_TEXT_MAX = 1024 * 1024

function wbImportLooksToken(value) {
  const s = String(value || '')
  if (s.length < 8 || s.length > 8192) return false
  if (/\s/.test(s)) return false
  if (/^eyJ[\w-]+\.[\w-]+\.[\w-]*$/.test(s)) return true
  if (/^(ck_|pt_|sk-)/.test(s)) return true
  return s.length >= 16 && /^[\w.+/=-]+$/.test(s)
}

function wbImportText(obj, keys) {
  if (!obj || typeof obj !== 'object') return ''
  for (const key of keys) {
    const v = obj[key]
    if (typeof v === 'string' && v.trim()) return v.trim()
    if (typeof v === 'number' && Number.isFinite(v) && v > 0 && key.toLowerCase().indexOf('time') < 0 && key.toLowerCase().indexOf('expire') < 0) return String(v)
  }
  return ''
}

/** An instant in ms from seconds, milliseconds, numeric text or an ISO date; 0 if unreadable. */
function wbImportTime(value) {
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

function wbImportSiteHint(value) {
  const s = String(value === undefined || value === null ? '' : value).trim().toLowerCase()
  if (!s) return ''
  if (s === 'workbuddy-ai' || s === 'workbuddy_ai' || s === 'workbuddyai' || s === 'ai' || s === 'intl' || s === 'international' || s === '国际版' || s === 'workbuddy.ai') return 'workbuddy-ai'
  if (s === 'workbuddy' || s === 'cn' || s === 'china' || s === '国内版' || s === 'tencent' || s === 'copilot' || s === 'workbuddy.cn') return 'workbuddy'
  return ''
}

function wbImportSiteOf(cand, claimsList) {
  const direct = wbImportSiteHint(cand.site) || wbImportSiteHint(cand.build) || wbImportSiteHint(cand.provider) || wbImportSiteHint(cand.platform) || wbImportSiteHint(cand.siteId) || wbImportSiteHint(cand.providerId)
  if (direct) return direct
  const host = String(cand.domain || cand.endpoint || cand.baseUrl || cand.host || '')
  if (/workbuddy\.ai/i.test(host)) return 'workbuddy-ai'
  if (/workbuddy\.cn|copilot\.tencent\.com/i.test(host)) return 'workbuddy'
  for (const claims of claimsList) {
    if (!claims || typeof claims !== 'object') continue
    const blob = JSON.stringify(claims).toLowerCase()
    if (blob.indexOf('workbuddy.ai') >= 0) return 'workbuddy-ai'
    if (blob.indexOf('workbuddy.cn') >= 0 || blob.indexOf('copilot.tencent.com') >= 0) return 'workbuddy'
  }
  return 'workbuddy'
}

function wbImportClaim(claimsList, keys) {
  for (const claims of claimsList) {
    if (!claims || typeof claims !== 'object') continue
    for (const key of keys) {
      const v = claims[key]
      if (typeof v === 'string' && v.trim()) return v.trim()
      if (typeof v === 'number' && Number.isFinite(v) && v > 0) return String(v)
    }
  }
  return ''
}

/** Collects raw candidate objects from an account payload (single, array, wrappers, key=value text). */
function wbImportCollect(value) {
  const out = []
  const walk = (v, depth) => {
    if (depth > 4 || v === null || v === undefined) return
    if (Array.isArray(v)) {
      for (const item of v) walk(item, depth + 1)
      return
    }
    if (typeof v !== 'object') return
    // Wrapper objects: { accounts: [...] }, { data: [...] }, { data: { accounts: [...] } }, { list: [...] } …
    let descended = false
    for (const key of ['accounts', 'accountList', 'account_list', 'list', 'items', 'records', 'data', 'result']) {
      const inner = v[key]
      if (Array.isArray(inner) && inner.some((x) => x && typeof x === 'object')) {
        walk(inner, depth + 1)
        descended = true
      } else if (inner && typeof inner === 'object' && depth < 2) {
        const looksLikeAccount = /access|refresh|token|uid|key/i.test(JSON.stringify(Object.keys(inner)))
        if (looksLikeAccount) {
          walk(inner, depth + 1)
          descended = true
        } else if (Array.isArray(inner.accounts)) {
          walk(inner.accounts, depth + 1)
          descended = true
        }
      }
    }
    if (!descended) out.push(v)
  }
  walk(value, 0)
  return out
}

/** Parses "access=…\nrefresh=…" / "access: …" blocks into candidate objects. */
function wbImportKeyValueBlocks(text) {
  const blocks = []
  let cur = null
  const keys = ['access', 'accesstoken', 'access_token', 'refresh', 'refreshtoken', 'refresh_token', 'uid', 'user_id', 'userid', 'name', 'nickname', 'site', 'build', 'platform', 'domain', 'enterprise_id', 'enterpriseid', 'expires', 'expires_at', 'expiresat', 'refresh_expires_at']
  const commit = () => { if (cur && Object.keys(cur).length) blocks.push(cur); cur = null }
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#') || line.startsWith('//')) { commit(); continue }
    const m = /^["']?([A-Za-z0-9_-]+)["']?\s*[:=]\s*(.*)$/.exec(line)
    if (!m) continue
    let key = m[1].toLowerCase()
    let val = m[2].trim().replace(/^["']|["']$/g, '').replace(/,$/, '').trim()
    if (!val) continue
    if (cur && (key === 'access' || key === 'accesstoken' || key === 'access_token') && (cur.access || cur.accessToken || cur.access_token)) commit()
    if (!cur) cur = {}
    if (keys.indexOf(key) >= 0) key = key.replace(/_/g, '')
    cur[key] = val
  }
  commit()
  return blocks
}

function wbImportObjectAccount(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const nest = [raw, raw.tokens, raw.credentials, raw.credential, raw.auth, raw.token && typeof raw.token === 'object' ? raw.token : null, raw.account, raw.user, raw.profile].filter((x) => x && typeof x === 'object')
  const pick = (keys) => {
    for (const obj of nest) {
      const v = wbImportText(obj, keys)
      if (v) return v
    }
    return ''
  }
  const keyField = pick(['key', 'apiKey', 'api_key'])
  const accessRaw = pick(['access', 'accessToken', 'access_token', 'access-token', 'bearerToken', 'bearer_token', 'oauthAccessToken', 'token', 'tokenValue'])
  const refreshRaw = pick(['refresh', 'refreshToken', 'refresh_token', 'refresh-token', 'oauthRefreshToken'])
  const explicitKey = raw.source === 'key' || raw.kind === 'key' || keyField.length > 0
  const isKey = explicitKey || /^(ck_|pt_)/.test(accessRaw)
  return {
    access: accessRaw,
    refresh: refreshRaw,
    key: keyField,
    isKey: isKey,
    sourceKind: raw.source || raw.kind || '',
    uid: pick(['uid', 'userId', 'user_id', 'userid', 'openId', 'open_id', 'accountId']),
    name: pick(['name', 'nickname', 'displayName', 'display_name', 'accountName', 'account_name', 'userName', 'username', 'phoneNumber', 'phone_number', 'phone', 'mobile', 'email']),
    enterpriseId: pick(['enterpriseId', 'enterprise_id', 'tenantId', 'tenant_id']),
    enterpriseName: pick(['enterpriseName', 'enterprise_name', 'tenantName', 'tenant_name']),
    domain: pick(['domain', 'host']),
    tokenType: pick(['tokenType', 'token_type']),
    siteRaw: pick(['site', 'build', 'provider', 'platform', 'siteId', 'providerId']),
    expires: pick(['expires', 'expiresAt', 'expires_at', 'expireAt', 'expire_at', 'expiry', 'expiration', 'expiresAtMs']),
    expiresIn: pick(['expiresIn', 'expires_in']),
    refreshExpiresAt: pick(['refreshExpiresAt', 'refresh_expires_at', 'refreshExpireAt', 'refreshTokenExpiresAt', 'refresh_expires']),
    identity: pick(['identity', 'client', 'clientType']),
    loginAt: pick(['loginAt', 'login_at']),
    createdAt: pick(['createdAt', 'created_at', 'addedAt', 'added_at']),
  }
}

/** Validates one collected object and builds the complete stored account, or { error }. */
async function wbImportBuild(raw, now, implicitSite) {
  const cand = wbImportObjectAccount(raw)
  if (!cand) return null
  const access = String(cand.access || '').trim()
  const refresh = String(cand.refresh || '').trim()
  const keyVal = String(cand.key || '').trim()
  const keyLike = cand.isKey && (keyVal || access)
  if (keyLike) {
    const key = (keyVal || access).trim()
    if (!key || key.length < 8 || key.length > 512 || /\s/.test(key)) return { error: 'API Key 格式不正确' }
    const site = wbImportSiteOf({ site: cand.siteRaw, domain: cand.domain }, [])
    const tail = key.slice(-8)
    return {
      account: {
        site: site,
        source: 'key',
        kind: 'key',
        name: cand.name || wbSite(site).short + ' API Key …' + key.slice(-4),
        uid: cand.uid || 'anonymous_' + tail,
        enterpriseId: '',
        enterpriseName: '',
        domain: '',
        tokenType: 'Bearer',
        access: key,
        key: key,
        refresh: '',
        expires: 0,
        refreshExpiresAt: 0,
        createdAt: wbImportTime(cand.createdAt) || now,
        loginAt: now,
        expired: false,
        identity: WB_IDENTITIES.indexOf(cand.identity) >= 0 ? cand.identity : 'desktop',
        lastError: '',
      },
    }
  }
  if (!access || access.length < 8 || access.length > 8192 || /\s/.test(access)) return { error: '缺少可用的访问令牌（access / accessToken / access_token）' }
  if (refresh && (refresh.length > 8192 || /\s/.test(refresh))) return { error: '刷新令牌格式不正确' }
  const accessClaims = await wbJwtClaims(access)
  const refreshClaims = refresh ? await wbJwtClaims(refresh) : null
  const claimsList = [accessClaims, refreshClaims].filter(Boolean)
  const site = implicitSite || wbImportSiteOf({ site: cand.siteRaw, domain: cand.domain }, claimsList)
  const uid = cand.uid || wbImportClaim(claimsList, ['uid', 'user_id', 'userId', 'openId', 'sub'])
  const jwtExp = Number(accessClaims && accessClaims.exp) > 0 ? Number(accessClaims.exp) * 1000 : 0
  const jwtRefreshExp = Number(refreshClaims && refreshClaims.exp) > 0 ? Number(refreshClaims.exp) * 1000 : 0
  let expires = wbImportTime(cand.expires) || jwtExp
  if (!expires && cand.expiresIn && Number.isFinite(Number(cand.expiresIn))) expires = now + Number(cand.expiresIn) * 1000
  let refreshExpiresAt = wbImportTime(cand.refreshExpiresAt) || jwtRefreshExp
  if (!refreshExpiresAt && refreshClaims && Number(refreshClaims.iat) > 0 && Number(refreshClaims.exp) > Number(refreshClaims.iat)) refreshExpiresAt = Number(refreshClaims.exp) * 1000
  const accessExpired = !!expires && expires <= now
  const refreshUsable = !!refresh && !(refreshExpiresAt && refreshExpiresAt <= now)
  const expired = accessExpired && !refreshUsable
  const name = cand.name || uid || wbSite(site).nameZh
  const accessLifeMs = accessClaims && Number(accessClaims.exp) > 0 && Number(accessClaims.iat) > 0 && Number(accessClaims.exp) > Number(accessClaims.iat) ? (Number(accessClaims.exp) - Number(accessClaims.iat)) * 1000 : 0
  const account = {
    site: site,
    name: name.slice(0, 80),
    uid: uid,
    enterpriseId: cand.enterpriseId || '',
    enterpriseName: cand.enterpriseName || '',
    domain: cand.domain || '',
    tokenType: cand.tokenType || 'Bearer',
    access: access,
    refresh: refresh,
    expires: expires,
    refreshExpiresAt: refreshExpiresAt,
    createdAt: wbImportTime(cand.createdAt) || now,
    loginAt: now,
    expired: expired,
    identity: WB_IDENTITIES.indexOf(cand.identity) >= 0 ? cand.identity : 'desktop',
    lastError: '',
  }
  if (accessLifeMs > 0) account.accessLifeMs = accessLifeMs
  if (accessExpired && refreshUsable) account.expires = expires // wbEnsureFresh renews near/expired tokens with a refresh token
  if (expired) account.expiredReason = '导入的访问令牌已过期'
  return { account: account }
}

/** Parses account text into candidate accounts: JSON (object/array/wrappers), key=value lines or a bare token. */
async function wbImportParse(text, implicitSite) {
  const raw = String(text === undefined || text === null ? '' : text).trim()
  if (!raw) return { error: '没有可导入的内容' }
  if (raw.length > WB_IMPORT_TEXT_MAX) return { error: '导入内容过大（最多 1 MB）' }
  const now = Date.now()
  let candidates = []
  let stripped = raw
  if (stripped.charCodeAt(0) === 0xfeff) stripped = stripped.slice(1)
  const parsed = wbJsonParse(stripped)
  if (parsed.ok) {
    if (typeof parsed.value === 'string') candidates = [{ access: parsed.value.trim() }]
    else candidates = wbImportCollect(parsed.value)
  } else if (/^[A-Za-z0-9_.+/=-]+$/.test(stripped) && wbImportLooksToken(stripped)) {
    candidates = [{ access: stripped }]
  } else {
    const blocks = wbImportKeyValueBlocks(stripped)
    if (!blocks.length) return { error: '无法识别导入文件：请提供账号 JSON（单个对象、数组或 {accounts:[…]} 导出）或 access=… 形式的凭证文本' }
    candidates = blocks
  }
  candidates = candidates.filter((c) => c && typeof c === 'object' && !Array.isArray(c))
  if (!candidates.length) return { error: '导入内容里没有账号对象' }
  const out = []
  const errors = []
  for (const rawItem of candidates.slice(0, WB_IMPORT_MAX + 1)) {
    if (out.length >= WB_IMPORT_MAX) { errors.push('一次最多导入 ' + WB_IMPORT_MAX + ' 个账号，多余的已忽略'); break }
    const got = await wbImportBuild(rawItem, now, implicitSite)
    if (!got) continue
    if (got.error) { errors.push(got.error); continue }
    out.push(got.account)
  }
  if (!out.length) return { error: '没有识别到有效的账号凭证' + (errors.length ? '：' + errors[0] : '（需要 access / accessToken / access_token 或 API Key）') }
  return { accounts: out, errors: errors }
}

/** Imports accounts from panel text: merges into existing accounts, saves, logs count only. */
async function wbImportAccounts(text, kind) {
  const implicit = kind === 'url' ? '' : ''
  const parsed = await wbImportParse(text, implicit)
  if (parsed.error) return { ok: false, message: parsed.error }
  const existing = await wbListAccounts()
  const created = []
  const updated = []
  const seen = new Set()
  for (const cand of parsed.accounts) {
    const isKey = cand.source === 'key'
    let hit = null
    if (!isKey && cand.uid) hit = existing.find((a) => a.site === cand.site && a.uid === cand.uid && (a.enterpriseId || '') === (cand.enterpriseId || '') && !wbIsKeyAccount(a)) || null
    if (!hit) hit = existing.find((a) => a.access === cand.access || (cand.refresh && a.refresh === cand.refresh)) || null
    if (hit && seen.has(hit.id)) continue
    const now = Date.now()
    let account
    if (hit) {
      account = Object.assign({}, hit)
      // Keep local facts (credits, check-in, streak, identity, id, createdAt); refresh credentials from the file.
      if (cand.access) account.access = cand.access
      if (cand.refresh) account.refresh = cand.refresh
      if (cand.expires) account.expires = cand.expires
      if (cand.refreshExpiresAt) account.refreshExpiresAt = cand.refreshExpiresAt
      if (cand.uid) account.uid = cand.uid
      if (cand.name && (!hit.name || hit.name === hit.uid || hit.name === wbSite(hit.site).nameZh)) account.name = cand.name
      if (cand.enterpriseId) account.enterpriseId = cand.enterpriseId
      if (cand.enterpriseName) account.enterpriseName = cand.enterpriseName
      if (cand.domain) account.domain = cand.domain
      if (cand.tokenType) account.tokenType = cand.tokenType
      if (cand.accessLifeMs) account.accessLifeMs = cand.accessLifeMs
      account.loginAt = now
      account.expired = cand.expired === true
      if (cand.expired === true) account.expiredReason = cand.expiredReason || '导入的访问令牌已过期'
      else { delete account.expiredReason; delete account.expiredAt; delete account.expiredNotifiedAt }
      account.lastError = ''
      delete account.aheadFails
      delete account.aheadRetryAt
      await wbSaveAccount(account)
      await wbRouteSetAutoDisabled(account.id, false).catch(() => {})
      seen.add(account.id)
      updated.push(account)
    } else {
      account = Object.assign({ id: await wbNewId('wb_') }, cand, { updatedAt: now })
      await wbSaveAccount(account)
      seen.add(account.id)
      created.push(account)
    }
    if (!existing.some((a) => a.id === account.id)) existing.push(account)
    else { const i = existing.findIndex((a) => a.id === account.id); existing[i] = account }
  }
  const safeNames = created.concat(updated).map((a) => (a.source === 'key' ? a.name : a.name || wbSite(a.site).nameZh)).slice(0, 8).join('、')
  await wbLog('导入账号：新建 ' + created.length + ' 个，更新 ' + updated.length + ' 个' + (safeNames ? '（' + safeNames + '）' : ''), 'ok')
  const message = '已导入 ' + created.length + ' 个账号' + (updated.length ? '，更新 ' + updated.length + ' 个' : '') + (parsed.errors.length ? '；' + parsed.errors[0] : '')
  return { ok: true, created: created.length, updated: updated.length, accounts: created.concat(updated).map(wbPublicAccount), message: message }
}
