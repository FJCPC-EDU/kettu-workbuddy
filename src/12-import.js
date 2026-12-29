// kettu-workbuddy — account import: reads exported account credentials (single object,
// array, {accounts:[…]} wrapper, key=value lines or a bare token) and fills in every
// field the plugin's account schema needs. Tokens are stored only in plugin account
// storage; result messages, logs and errors never contain them.

'use strict'

const WB_IMPORT_MAX = 500
const WB_IMPORT_TEXT_MAX = 1024 * 1024
const WB_IMPORT_FILE_MAX_BYTES = 2 * 1024 * 1024
const WB_IMPORT_AUTO_MAX_FILES = 12
const WB_IMPORT_AUTO_MAX_CHARS = 1024 * 1024
const WB_EXPORT_MAX_BYTES = 512 * 1024
const WB_IMPORT_ENCRYPTED_HINT = '检测到本机 WorkBuddy 桌面客户端的凭据是加密信封（$wbEncrypted），当前无法直接读取；请用「导入账号」选择导出的 JSON 文件或粘贴明文凭证。'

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
  return ''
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
    const site = wbImportSiteOf({ site: cand.siteRaw, domain: cand.domain }, []) || wbImportSiteHint(implicitSite) || 'workbuddy'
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
  const site = wbImportSiteOf({ site: cand.siteRaw, domain: cand.domain }, claimsList) || wbImportSiteHint(implicitSite) || 'workbuddy'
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
  if (Number(accessClaims && accessClaims.iat) > 0) account.accessIssuedAt = Number(accessClaims.iat) * 1000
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

/** Merges parsed candidates into local account storage, saves, logs count only. */
async function wbImportMerge(parsed) {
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
      const changed = cand.access !== hit.access || !!(cand.refresh && cand.refresh !== hit.refresh)
      const older = cand.accessIssuedAt && hit.accessIssuedAt && cand.accessIssuedAt < Math.floor(hit.accessIssuedAt / 1000) * 1000
      if (changed && (older || (cand.expired && !hit.expired) || (hit.expired && cand.refresh && cand.refresh === hit.refresh))) {
        parsed.errors.push('已跳过旧凭据，请使用新的登录凭据')
        continue
      }
      const fields = {}
      if (changed) {
        // Keep access and refresh from one session, including their own expiry dates.
        Object.assign(fields, { refresh: cand.refresh, refreshExpiresAt: cand.refreshExpiresAt, loginAt: now, expired: cand.expired, lastError: '' })
        if (cand.access !== hit.access) Object.assign(fields, { access: cand.access, expires: cand.expires, accessIssuedAt: cand.accessIssuedAt || 0, accessLifeMs: cand.accessLifeMs || 0 })
      }
      if (cand.uid) fields.uid = cand.uid
      if (cand.name && (!hit.name || hit.name === hit.uid || hit.name === wbSite(hit.site).nameZh)) fields.name = cand.name
      if (cand.enterpriseId) fields.enterpriseId = cand.enterpriseId
      if (cand.enterpriseName) fields.enterpriseName = cand.enterpriseName
      if (cand.domain) fields.domain = cand.domain
      if (cand.tokenType) fields.tokenType = cand.tokenType
      account = await wbUpdateAccount(hit.id, (latest) => {
        if (!wbSameCredentials(latest, hit)) return false
        Object.assign(latest, fields, { updatedAt: now })
        if (!changed) return
        for (const key of ['expiredReason', 'expiredAt', 'expiredNotifiedAt', 'aheadFails', 'aheadRetryAt', 'authPauseUntil', 'authPauseReason', 'authPauseAt', 'heartbeatStopped', 'sessionState', 'nextHeartbeatAt', 'sessionReportedFp']) delete latest[key]
        if (cand.expired) latest.expiredReason = cand.expiredReason
      })
      if (!account) {
        parsed.errors.push('未能更新账号，请核对登录状态')
        continue
      }
      if (changed && !account.expired) await wbRouteSetAutoDisabled(account.id, false).catch(() => {})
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

/** Imports accounts from panel text: merges into existing accounts, saves, logs count only. */
async function wbImportAccounts(text, kind) {
  const implicit = kind === 'url' ? '' : ''
  const parsed = await wbImportParse(text, implicit)
  if (parsed.error) return { ok: false, message: parsed.error }
  return await wbImportMerge(parsed)
}

/** Imports several candidate texts (one-click scan) as one merge pass; the first candidate wins on conflicts. */
async function wbImportAccountsAuto(sources) {
  const parsed = { accounts: [], errors: [] }
  for (const src of sources || []) {
    if (!src || typeof src.text !== 'string' || !src.text.trim()) continue
    const one = await wbImportParse(src.text, wbImportSiteHint(src.site))
    if (one.error) { parsed.errors.push(one.error); continue }
    for (const account of one.accounts) parsed.accounts.push(account)
  }
  if (!parsed.accounts.length) return { ok: false, message: parsed.errors[0] || '没有识别到有效的账号凭证' }
  return await wbImportMerge({ accounts: parsed.accounts, errors: [] })
}

function wbImportEncryptedText(text) {
  return String(text || '').indexOf('$wbEncrypted') >= 0
}

function wbUtf8ByteLength(text) {
  const s = String(text === undefined || text === null ? '' : text)
  let bytes = 0
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i)
    if (code < 0x80) bytes += 1
    else if (code < 0x800) bytes += 2
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < s.length) {
      const next = s.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) { bytes += 4; i++ } else bytes += 3
    } else bytes += 3
  }
  return bytes
}

/** Scans local WorkBuddy desktop/CLI credentials and exports via the companion, then imports them. */
async function wbImportAuto() {
  let scan
  try {
    scan = await wbNativeScanAuto()
  } catch (e) {
    return { ok: false, found: 0, message: '无法扫描本机 WorkBuddy 凭证：' + wbScrubText(e && e.message ? e.message : String(e), null) }
  }
  const list = scan && Array.isArray(scan.candidates) ? scan.candidates : []
  const seen = new Set()
  const sources = []
  let encrypted = false
  let totalChars = 0
  for (const c of list) {
    if (sources.length >= WB_IMPORT_AUTO_MAX_FILES) break
    if (!c || typeof c !== 'object') continue
    const path = typeof c.path === 'string' ? c.path.trim() : ''
    if (!path || seen.has(path)) continue
    seen.add(path)
    if (typeof c.size === 'number' && c.size > WB_IMPORT_FILE_MAX_BYTES) continue
    let got
    try {
      got = await wbNativeRequest('importRead', { path: path, maxBytes: WB_IMPORT_FILE_MAX_BYTES }, 5000)
    } catch (e) {
      continue
    }
    const text = got && typeof got.text === 'string' ? got.text : ''
    if (!text || text.length > WB_IMPORT_TEXT_MAX) continue
    if (totalChars + text.length > WB_IMPORT_AUTO_MAX_CHARS) break
    totalChars += text.length
    if (wbImportEncryptedText(text)) encrypted = true
    sources.push({ text: text, site: typeof c.site === 'string' ? c.site : '' })
  }
  if (!sources.length) {
    return {
      ok: false,
      found: seen.size,
      message: encrypted ? WB_IMPORT_ENCRYPTED_HINT : (seen.size ? '已找到本机候选文件，但没有可读取的 UTF-8 账号内容；请用「导入账号」手动选择文件或粘贴凭证。' : '未在本机找到 WorkBuddy 的账号凭证或导出文件；请用「导入账号」手动选择文件或粘贴凭证。'),
    }
  }
  const result = await wbImportAccountsAuto(sources)
  if (!result.ok) {
    return {
      ok: false,
      found: seen.size,
      message: encrypted ? WB_IMPORT_ENCRYPTED_HINT : (result.message || '没有识别到有效的账号凭证') + '；请用「导入账号」手动选择文件或粘贴凭证。',
    }
  }
  return Object.assign(result, { found: seen.size })
}

function wbImportIsoTime(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? new Date(n).toISOString() : ''
}

function wbImportExportAccount(a) {
  if (!a || typeof a !== 'object') return null
  const key = wbIsKeyAccount(a)
  const row = {
    site: a.site || 'workbuddy',
    uid: a.uid || '',
    name: a.name || '',
    enterpriseId: a.enterpriseId || '',
    enterpriseName: a.enterpriseName || '',
    domain: a.domain || '',
    tokenType: a.tokenType || 'Bearer',
    access: String(a.access || (key ? a.key || '' : '') || ''),
    refresh: String(a.refresh || ''),
    expired: !!a.expired,
    identity: wbIdentityOf(a),
  }
  const expires = wbImportIsoTime(a.expires)
  const refreshExpiresAt = wbImportIsoTime(a.refreshExpiresAt)
  const createdAt = wbImportIsoTime(a.createdAt)
  const loginAt = wbImportIsoTime(a.loginAt)
  if (expires) row.expires = expires
  if (refreshExpiresAt) row.refreshExpiresAt = refreshExpiresAt
  if (createdAt) row.createdAt = createdAt
  if (loginAt) row.loginAt = loginAt
  if (key) {
    row.source = 'key'
    row.kind = 'key'
    row.key = String(a.key || a.access || '')
  }
  if (Number(a.accessLifeMs) > 0) row.accessLifeMs = Number(a.accessLifeMs)
  if (a.expired && a.expiredReason) row.expiredReason = String(a.expiredReason)
  return row
}

/** Portable backup document with full credentials, readable by this plugin's importer. */
function wbImportExportDocument(accounts, now) {
  const rows = (Array.isArray(accounts) ? accounts : []).map(wbImportExportAccount).filter(Boolean)
  return {
    format: 'workbuddy-accounts',
    version: 1,
    exportedAt: new Date(now === undefined ? Date.now() : now).toISOString(),
    count: rows.length,
    accounts: rows,
  }
}

function wbExportStamp(now) {
  const d = new Date((now === undefined ? Date.now() : now) + WB_BJ_MS)
  return '' + d.getUTCFullYear() + wbPad2(d.getUTCMonth() + 1) + wbPad2(d.getUTCDate()) + '-' + wbPad2(d.getUTCHours()) + wbPad2(d.getUTCMinutes()) + wbPad2(d.getUTCSeconds())
}

/** Exports every stored account (with credentials) to Downloads via the companion; never logs tokens. */
async function wbExportAccounts() {
  const accounts = await wbListAccounts()
  if (!accounts.length) return { ok: false, message: '没有可导出的账号' }
  const now = Date.now()
  const doc = wbImportExportDocument(accounts, now)
  const text = JSON.stringify(doc) + '\n'
  if (wbUtf8ByteLength(text) > WB_EXPORT_MAX_BYTES) return { ok: false, message: '账号凭据体积超过单次导出上限（最多 512 KB），请减少账号后重试' }
  const name = 'workbuddy-accounts-' + wbExportStamp(now) + '.json'
  let got
  try {
    got = await wbNativeExportWrite(name, text, WB_EXPORT_MAX_BYTES)
  } catch (e) {
    return { ok: false, message: '导出失败：' + wbScrubText(e && e.message ? e.message : String(e), null) }
  }
  const path = got && typeof got.path === 'string' ? got.path.trim() : ''
  if (!path) return { ok: false, message: '导出失败：原生伴随程序没有返回文件路径' }
  await wbLog('导出账号：' + doc.count + ' 个', 'ok').catch(() => {})
  return { ok: true, count: doc.count, path: path, bytes: wbUtf8ByteLength(text), message: '已导出 ' + doc.count + ' 个账号到 ' + path }
}
