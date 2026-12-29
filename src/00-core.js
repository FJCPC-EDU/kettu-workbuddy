// kettu-workbuddy — core constants and helpers shared by every module.
// Runs inside Kettu's QuickJS sandbox: no Node APIs, no fetch, no URL, no crypto.
// Everything the script needs from Kettu goes through `kettu.call(...)`.

'use strict'

// User-editable relay key cache (39-access.js keeps it current) so scrubbing can mask it.
let wbAccessKeyCache = ''
const WB_VERSION = '0.5.12'
const WB_IDENTITIES = ['desktop', 'vscode', 'cli']
const WB_CN_CLI_RISK = '国内版使用独立 CLI 身份存在被上游风控/强制重新登录的风险'

function wbIdentityOf(account) {
  return account && WB_IDENTITIES.indexOf(account.identity) >= 0 ? account.identity : 'desktop'
}

function wbIdentityRisk(account) {
  return !!account && account.site === 'workbuddy' && wbIdentityOf(account) === 'cli'
}
const WB_FORWARD_LISTENER = 'WorkBuddy models'
// Pinned so the relay origin (which Kettu's url setting allows once, by hand) never moves.
const WB_RELAY_DEFAULT_PORT = 57675
const WB_MODEL_PLACEHOLDER_LOGIN = 'workbuddy-login'
const WB_MODEL_PLACEHOLDER_NONE = 'workbuddy-no-model'
const WB_MODEL_PLACEHOLDER_ERROR = 'workbuddy-catalog-error'
// Scheduling and "today" use Beijing time (UTC+8), the day boundary of both WorkBuddy builds.
const WB_BJ_MS = 8 * 3600 * 1000
const WB_EARLY_MS = 60 * 1000 // refresh an access token this close to its end
const WB_LOGIN_TTL_MS = 5 * 60 * 1000 // a browser sign-in waits this long
const WB_DAY_MS = 24 * 3600 * 1000
const WB_LOG_LIMIT = 150
const WB_RESULT_LIMIT = 60

// The two builds. Hosts listed here are the only ones the manifest asks network permission for.
const WB_SITES = {
  workbuddy: {
    id: 'workbuddy',
    name: 'WorkBuddy',
    nameZh: 'WorkBuddy 国内版',
    short: '国内版',
    endpoint: 'https://copilot.tencent.com',
    origin: 'https://www.workbuddy.cn',
    billing: 'https://www.codebuddy.cn',
    chatBase: 'https://copilot.tencent.com/v2',
    platform: 'workbuddy',
    app: '5.13.2',
    cli: '2.185.0',
    appName: 'WorkBuddy',
    ai: false,
    keysUrl: 'https://www.workbuddy.cn/profile/keys',
    billingLanguage: 'zh',
    electron: { name: 'WorkBuddy', chrome: '138.0.7204.251', version: '37.10.3' },
    providerId: 'cn',
    providerName: 'WorkBuddy (国内版)',
    keySetting: 'api_key_cn',
  },
  'workbuddy-ai': {
    id: 'workbuddy-ai',
    name: 'WorkBuddy AI',
    nameZh: 'WorkBuddy AI 国际版',
    short: '国际版',
    endpoint: 'https://www.workbuddy.ai',
    origin: 'https://www.workbuddy.ai',
    billing: 'https://www.workbuddy.ai',
    chatBase: 'https://www.workbuddy.ai/v2',
    platform: 'workbuddy-ai',
    app: '5.13.4',
    cli: '2.185.0',
    appName: 'workbuddy-ai',
    ai: true,
    keysUrl: 'https://www.workbuddy.ai/profile/keys',
    billingLanguage: 'en',
    electron: { name: 'WorkBuddyAI', chrome: '138.0.7204.251', version: '37.10.3' },
    providerId: 'ai',
    providerName: 'WorkBuddy AI (国际版)',
    keySetting: 'api_key_ai',
  },
}

const WB_SITE_IDS = ['workbuddy', 'workbuddy-ai']

function wbSite(id) {
  return WB_SITES[id] || WB_SITES.workbuddy
}

function wbPad2(n) {
  return (n < 10 ? '0' : '') + n
}

/** Beijing calendar day of an instant, as YYYY-MM-DD. */
function wbDay(at) {
  return new Date((at === undefined ? Date.now() : at) + WB_BJ_MS).toISOString().slice(0, 10)
}

/** Beijing clock of an instant, as HH:MM. */
function wbClock(at) {
  const d = new Date((at === undefined ? Date.now() : at) + WB_BJ_MS)
  return wbPad2(d.getUTCHours()) + ':' + wbPad2(d.getUTCMinutes())
}

/** Beijing hour (0-23) of an instant. */
function wbHour(at) {
  return new Date((at === undefined ? Date.now() : at) + WB_BJ_MS).getUTCHours()
}

/** Beijing instant of a YYYY-MM-DD HH:MM:SS stamp, in ms (0 when unreadable). */
function wbBeijingMs(text) {
  const s = String(text || '').trim()
  if (!s) return 0
  const t = Date.parse(s.replace(' ', 'T') + '+08:00')
  return Number.isFinite(t) ? t : 0
}

/** Parses "09:15, 21:15" into sorted unique HH:MM list, at most two entries. */
function wbParseTimes(text) {
  const out = []
  const parts = String(text || '').split(/[,，;；\s]+/)
  for (const raw of parts) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(raw.trim())
    if (!m) continue
    const h = Number(m[1])
    const mi = Number(m[2])
    if (h > 23 || mi > 59) continue
    const value = wbPad2(h) + ':' + wbPad2(mi)
    if (out.indexOf(value) < 0) out.push(value)
  }
  return out.sort().slice(0, 2)
}

/** The HH:MM whose time has come on `day`, or '' when none is due yet. */
function wbDueSlot(times, now) {
  const clock = wbClock(now)
  let due = ''
  for (const t of times) if (t <= clock) due = t
  return due
}

// Upstream HTTP 429 / code 14017: an international account has not finished its
// region + trial activation yet (hub wb_accounts.py TRIAL_NOT_ACTIVATED_CODE).
const WB_TRIAL_NOT_ACTIVATED_CODE = 14017
const WB_TRIAL_REFUSAL_COOLDOWN_MS = 600000

/** The numeric/string code of a JSON response envelope: top-level, error.code, error.data.code or data.code. */
function wbResponseCode(env) {
  if (!env || typeof env !== 'object') return ''
  const pick = (o) => (o && typeof o === 'object' && o.code !== undefined && o.code !== null ? String(o.code) : '')
  const top = pick(env)
  if (top) return top
  if (env.error && typeof env.error === 'object') {
    const ec = pick(env.error)
    if (ec) return ec
    if (env.error.data) { const edc = pick(env.error.data); if (edc) return edc }
  }
  if (env.data) return pick(env.data)
  return ''
}

/** True when a 429 body says an international trial account is not activated (14017 or its wording). */
function wbTrialNotActivated(text, code) {
  if (String(code === undefined ? '' : code) === String(WB_TRIAL_NOT_ACTIVATED_CODE)) return true
  return /trial version is not yet activated/i.test(String(text || ''))
}

function wbJsonParse(text) {
  try {
    return { ok: true, value: JSON.parse(text) }
  } catch (e) {
    return { ok: false, value: null }
  }
}

/** Builds an Error with extra fields (status, code, said, network, limited, restricted, signInGone). */
function wbErr(message, meta) {
  const e = new Error(String(message || 'WorkBuddy error'))
  if (meta) {
    for (const k of Object.keys(meta)) if (meta[k] !== undefined) e[k] = meta[k]
  }
  return e
}

function wbSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** True when e came from the transport (no HTTP answer). */
function wbDropped(e) {
  return !!e && (e.network === true || e.status === undefined || e.status === null || typeof e.status !== 'number')
}

/** Masks token-shaped text and any token of `account` in a message meant for storage, UI or logs. */
function wbScrubText(text, account) {
  let s = String(text === undefined || text === null ? '' : text)
  if (account) {
    for (const key of ['access', 'refresh', 'deviceToken', 'device_token']) {
      const value = account[key]
      if (typeof value === 'string' && value.length >= 8) s = s.split(value).join('[token]')
    }
  }
  s = s.replace(/\beyJ[\w-]{6,}\.[\w-]{6,}\.[\w-]*/g, '[token]')
  s = s.replace(/\b(bearer)\s+[^\s"',;]+/gi, '$1 [token]')
  // The user's LAN relay key (39-access.js) and any /u/<key> path never appear in logs or errors.
  if (wbAccessKeyCache && s.indexOf(wbAccessKeyCache) >= 0) s = s.split(wbAccessKeyCache).join('[key]')
  s = s.replace(/\/u\/[A-Za-z0-9._-]{8,64}\//g, '/u/[key]/')
  s = s.replace(/\s+/g, ' ').trim()
  if (s.length > 260) s = s.slice(0, 257) + '...'
  return s
}

/** Parses Retry-After (seconds or HTTP date) or falls back to 5 s then 20 s. */
function wbBackoffMs(headers, attempt) {
  const raw = headers && (headers['retry-after'] || headers['Retry-After'])
  let seconds = NaN
  if (raw !== undefined && raw !== null) {
    const text = String(raw).trim()
    if (/^\d+$/.test(text)) seconds = Number(text)
    else {
      const at = Date.parse(text)
      if (Number.isFinite(at)) seconds = (at - Date.now()) / 1000
    }
  }
  const fallback = [5000, 20000][attempt] === undefined ? 20000 : [5000, 20000][attempt]
  return Math.min(60000, Math.max(1000, Number.isFinite(seconds) ? seconds * 1000 : fallback))
}

/** WorkBuddy codes/messages that mean the account is blocked: stop automatic runs for the day. */
function wbIsRestricted(status, payload) {
  if (status === 429) return false
  const code = String((payload && payload.code) !== undefined ? payload.code : '')
  const message = String((payload && (payload.msg || payload.message)) || '')
  if (code === '11-128' || /(?:\b11-128\b|\bunapproved channel\b)/i.test(message)) return true
  if (/(?:\baccount (?:is |has been )?(?:restricted|blocked|suspended|banned)\b|账号(?:存在异常行为|受限|已被限制|已被封禁))/.test(message)) return true
  return code.trim() === '11140' && /\b(?:request illegal|unusual activity)\b/i.test(message)
}

/** Upper bound of a valid X-Device-Token (hub v2.9.2: 128 KiB, single-line visible ASCII). */
const WB_DEVICE_TOKEN_MAX_BYTES = 131072
/** One-account pause after an unconfirmed 401 / 12153 refusal (never a batch expiry). */
const WB_AUTH_PAUSE_MS = 5 * 60 * 1000
/** New browser sign-ins start in an optional low-priority warm-up window (hub default: off). */
const WB_LOGIN_WARMUP_MAX_MINUTES = 10080
/** Optional official desktop session presence (/sessions/report + /heartbeat), off by default. */
const WB_SESSION_HEARTBEAT_MIN_SEC = 10
const WB_SESSION_HEARTBEAT_MAX_SEC = 3600
const WB_SESSION_HEARTBEAT_UNSUPPORTED_BACKOFF_SEC = 1800
const WB_SESSION_HEARTBEAT_TRANSIENT_BASE_SEC = 30
const WB_SESSION_HEARTBEAT_TRANSIENT_MAX_SEC = 300

/** Validates an X-Device-Token: trimmed, at most 128 KiB, single-line visible ASCII. */
function wbCleanDeviceToken(raw) {
  if (typeof raw !== 'string') return ''
  const token = raw.trim()
  if (!token || token.length > WB_DEVICE_TOKEN_MAX_BYTES) return ''
  for (let i = 0; i < token.length; i++) {
    const code = token.charCodeAt(i)
    if (code < 0x21 || code > 0x7e) return ''
  }
  return token
}

// Parse one Bearer challenge. A quoted description may itself contain commas.
function wbInvalidBearer(headers) {
  const value = wbRouteHeader(headers, 'www-authenticate').trim()
  const scheme = /^Bearer[ \t]+/i.exec(value)
  if (!scheme) return false
  const param = /([\w.-]+)\s*=\s*("(?:[^"\\]|\\.)*"|[\w.-]+)\s*(?:,\s*|$)/y
  param.lastIndex = scheme[0].length
  let found = false
  while (param.lastIndex < value.length) {
    const match = param.exec(value)
    if (!match) return false
    if (match[1].toLowerCase() === 'error') {
      if (found || !/^(?:"invalid_token"|invalid_token)$/i.test(match[2])) return false
      found = true
    }
  }
  return found
}

function wbGatewayHtml(headers, body) {
  return /text\/html/i.test(wbRouteHeader(headers, 'content-type')) || /^\s*</.test(String(body || ''))
}

function wbRevokedResponse(headers, body) {
  if (wbGatewayHtml(headers, body)) return false
  const env = wbJsonParse(body || '').value || {}
  const signal = wbAuthSignal(401, env.code || (env.error && env.error.code), body, headers)
  return signal.gone || /\binvalid_grant\b/i.test(body)
}

function wbCanRenewChallenge(headers, body) {
  return wbInvalidBearer(headers) && !wbGatewayHtml(headers, body) && !wbRevokedResponse(headers, body)
}

/**
 * Classifies an upstream authentication refusal. Only explicit revocation wording means the
 * sign-in is gone; a bare 401 or 12153 pauses the one affected account instead of expiring it.
 */
function wbAuthSignal(status, code, text, headers) {
  const numeric = Number(status) || 0
  const c = String(code === undefined || code === null ? '' : code).trim()
  const said = String(text || '')
  const external = /externalRevocation/i.test(said) && !/externalRevocation["']?\s*[:=]\s*(?:false|0)\b/i.test(said)
  if ((c === '12153' && /invalid_grant|\brevoked\b|refresh token revoked/i.test(said)) ||
      /refresh[ _-]?token[ _-]?revoked|refresh_token_revoked|token has been revoked/i.test(said) ||
      external) {
    return { kind: 'revoked', gone: true, status: numeric || 401, code: c }
  }
  if (numeric === 401 && wbInvalidBearer(headers)) return { kind: 'invalid_token', gone: false, status: 401, code: c }
  if (c === '12153') return { kind: 'refresh_failed', gone: false, status: numeric || 401, code: c }
  if (numeric === 401) return { kind: 'unauthorized', gone: false, status: 401, code: c }
  return null
}

/** A stable id such as "wb_3f9a..." from Kettu's random bytes. */
async function wbNewId(prefix) {
  const hex = await kettu.call('random.bytes', 6)
  return prefix + String(hex || '').slice(0, 12)
}

async function wbRandomHex(chars) {
  const hex = await kettu.call('random.bytes', Math.ceil(chars / 2))
  return String(hex || '').slice(0, chars)
}

/** Decodes the claims of a JWT without checking its signature. null when it is not a JWT. */
async function wbJwtClaims(token) {
  const seg = String(token || '').split('.')[1]
  if (!seg) return null
  try {
    const decoded = await kettu.call('encoding.base64Decode', { data: seg, output: 'utf8' })
    const parsed = wbJsonParse(decoded && decoded.text !== undefined ? decoded.text : '')
    return parsed.ok && parsed.value && typeof parsed.value === 'object' ? parsed.value : null
  } catch (e) {
    return null
  }
}

/** How long an access token was minted to live (seconds from claims), in ms; 0 if unknown. */
async function wbLifeOf(account) {
  const claims = await wbJwtClaims(account && account.access)
  const iat = Number(claims && claims.iat)
  const exp = Number(claims && claims.exp)
  return iat > 0 && exp > iat ? (exp - iat) * 1000 : 0
}

function wbTail(text, n) {
  const s = String(text || '')
  return s.length <= n ? s : s.slice(s.length - n)
}

function wbHead(text, n) {
  const s = String(text || '')
  return s.length <= n ? s : s.slice(0, n)
}
