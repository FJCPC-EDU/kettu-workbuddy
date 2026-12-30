// kettu-workbuddy — core constants and helpers shared by every module.
// Runs inside Kettu's QuickJS sandbox: no Node APIs, no fetch, no URL, no crypto.
// Everything the script needs from Kettu goes through `kettu.call(...)`.

'use strict'

// User-editable relay key cache (39-access.js keeps it current) so scrubbing can mask it.
let wbAccessKeyCache = ''
const WB_VERSION = '0.5.20'
const WB_FORWARD_LISTENER_NAME = 'CodeBuddy models'
// Pinned so the relay origin (which Kettu's url setting allows once, by hand) never moves.
const WB_RELAY_DEFAULT_PORT = 57675
const WB_MODEL_PLACEHOLDER_LOGIN = 'workbuddy-login'
const WB_MODEL_PLACEHOLDER_NONE = 'workbuddy-no-model'
const WB_MODEL_PLACEHOLDER_ERROR = 'workbuddy-catalog-error'
// Daily usage and quota windows follow Beijing time.
const WB_BJ_MS = 8 * 3600 * 1000
const WB_DAY_MS = 24 * 3600 * 1000
const WB_LOG_LIMIT = 150

// Historical storage, provider IDs and the listener name are part of the local API.
const WB_SITES = {
  workbuddy: { id: 'workbuddy', name: 'CodeBuddy', nameZh: 'CodeBuddy 国内版', short: '国内版', ai: false, providerId: 'cn', providerName: 'CodeBuddy' },
  'workbuddy-ai': { id: 'workbuddy-ai', name: 'CodeBuddy', nameZh: '国际版历史账号', short: '国际版', ai: true, providerId: 'ai', providerName: 'CodeBuddy (unavailable)' },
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
  const e = new Error(String(message || 'CodeBuddy error'))
  if (meta) {
    for (const k of Object.keys(meta)) if (meta[k] !== undefined) e[k] = meta[k]
  }
  return e
}

function wbSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Masks token-shaped text and any token of `account` in a message meant for storage, UI or logs. */
function wbScrubText(text, account) {
  let s = String(text === undefined || text === null ? '' : text)
  if (account) {
    for (const key of ['access', 'refresh', 'key', 'deviceToken', 'device_token']) {
      const value = account[key]
      if (typeof value === 'string' && value.length >= 8) s = s.split(value).join('[token]')
    }
  }
  s = s.replace(/\beyJ[\w-]{6,}\.[\w-]{6,}\.[\w-]*/g, '[token]')
  s = s.replace(/\b(bearer)\s+[^\s"',;]+/gi, '$1 [token]')
  // The user's LAN relay key (39-access.js) and any /u/<key> path never appear in logs or errors.
  s = wbAccessScrub(s)
  s = s.replace(/\/u\/[A-Za-z0-9._-]{8,64}\//g, '/u/[key]/')
  s = s.replace(/\s+/g, ' ').trim()
  if (s.length > 260) s = s.slice(0, 257) + '...'
  return s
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

function wbTail(text, n) {
  const s = String(text || '')
  return s.length <= n ? s : s.slice(s.length - n)
}

function wbHead(text, n) {
  const s = String(text || '')
  return s.length <= n ? s : s.slice(0, n)
}
