// kettu-workbuddy — core constants and helpers shared by every module.
// Runs inside Kettu's QuickJS sandbox: no Node APIs, no fetch, no URL, no crypto.
// Everything the script needs from Kettu goes through `kettu.call(...)`.

'use strict'

const WB_VERSION = '0.4.0'
const WB_FORWARD_LISTENER = 'WorkBuddy models'
// Pinned so the relay origin (which Kettu's url setting allows once, by hand) never moves.
const WB_RELAY_DEFAULT_PORT = 57675
const WB_MODEL_PLACEHOLDER_LOGIN = 'workbuddy-login'
const WB_MODEL_PLACEHOLDER_NONE = 'workbuddy-no-model'
// Scheduling and "today" use Beijing time (UTC+8), the day boundary of both WorkBuddy builds.
const WB_BJ_MS = 8 * 3600 * 1000
const WB_EARLY_MS = 60 * 1000 // refresh an access token this close to its end
const WB_LOGIN_TTL_MS = 5 * 60 * 1000 // a browser sign-in waits this long
const WB_DAY_MS = 24 * 3600 * 1000
const WB_LOG_LIMIT = 150
const WB_RESULT_LIMIT = 60

// Model lists used when no signed-in account's /v3/config catalogue is available.
// [id, display name, context window, max output tokens?] — taken from the official
// magpie-community WorkBuddy plugin (packages/workbuddy/index.mjs, CN_MODELS / AI_MODELS).
const WB_CN_MODELS = [
  ['auto', 'Auto', 168000],
  ['hy4-preview-f', 'Hy4 preview', 1000000],
  ['hy3', 'Hy3', 192000],
  ['hy3-x', 'Hy3-X', 192000],
  ['deepseek-v4.1-flash', 'Deepseek-V4.1-Flash', 1000000, 128000],
  ['glm-5.3', 'GLM-5.3', 1000000],
  ['glm-5.3-flash', 'GLM-5.3-Flash', 1000000, 131072],
  ['glm-5.2', 'GLM-5.2', 1000000],
  ['glm-5.1', 'GLM-5.1', 200000],
  ['glm-5v-turbo', 'GLM-5v-Turbo', 200000],
  ['minimax-m3', 'MiniMax-M3', 512000],
  ['kimi-k3.1-pro', 'Kimi-K3.1-Pro', 1000000, 32000],
  ['kimi-k3.1-pro-highspeed', 'Kimi-K3.1-Pro-Highspeed', 1000000, 32000],
  ['kimi-k3-1', 'Kimi-K3', 1000000],
  ['kimi-k2.7', 'Kimi-K2.7-Code', 256000],
  ['kimi-k2.6', 'Kimi-K2.6', 256000],
  ['deepseek-v4-pro', 'Deepseek-V4-Pro', 1000000, 128000],
]

const WB_AI_MODELS = [
  ['default-model', 'Default', 176000, 24000],
  ['fast-model', 'Fast', 200000, 32000],
  ['balanced-model', 'Balanced', 256000],
  ['primary-model', 'Primary', 272000, 72000],
  ['deep-model', 'Deep', 176000],
  ['gpt-5.5', 'GPT-5.5', 1000000],
  ['gpt-5.4', 'GPT-5.4', 272000],
  ['gpt-5.3-codex', 'GPT-5.3-Codex', 272000],
  ['gemini-3.1-pro', 'Gemini-3.1-Pro', 400000],
  ['gemini-3.5-flash', 'Gemini-3.5-Flash', 1000000, 65536],
  ['glm-5.3', 'GLM-5.3', 1000000],
  ['glm-5.2', 'GLM-5.2', 1000000, 48000],
  ['hy3', 'Hy3', 192000, 64000],
  ['kimi-k3', 'Kimi-K3', 1000000, 32000],
  ['kimi-k2.6', 'Kimi-K2.6', 256000],
  ['minimax-m3', 'MiniMax-M3', 512000],
]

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
    build: {
      app: '5.13.2',
      commit: '396a5079cb16c7d9d49ab5d5883f41eebff8c92c',
      releaseDate: 1798038537000,
      dates: { 'win32-x64': '2026-12-16T13:08:03.995Z' },
    },
    ai: false,
    keysUrl: 'https://www.workbuddy.cn/profile/keys',
    billingLanguage: 'zh',
    electron: { name: 'WorkBuddy', chrome: '138.0.7204.251', version: '37.10.3' },
    models: WB_CN_MODELS,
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
    app: '5.12.5',
    cli: '2.181.0',
    appName: 'workbuddy-ai',
    build: {
      app: '5.12.5',
      commit: 'fa32a818e8923b79bf4e17240ef9391f9ed128cb',
      releaseDate: 1797242457000,
      dates: { 'win32-x64': '2026-12-14T16:40:20.316Z' },
    },
    ai: true,
    keysUrl: 'https://www.workbuddy.ai/profile/keys',
    billingLanguage: 'en',
    electron: { name: 'WorkBuddyAI', chrome: '138.0.7204.251', version: '37.10.3' },
    models: WB_AI_MODELS,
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

/** Parses "09:15, 21:15" into sorted unique HH:MM list, at most 12 entries. */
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
  return out.sort().slice(0, 12)
}

/** The HH:MM whose time has come on `day`, or '' when none is due yet. */
function wbDueSlot(times, now) {
  const clock = wbClock(now)
  let due = ''
  for (const t of times) if (t <= clock) due = t
  return due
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
    for (const key of ['access', 'refresh']) {
      const value = account[key]
      if (typeof value === 'string' && value.length >= 8) s = s.split(value).join('[token]')
    }
  }
  s = s.replace(/\beyJ[\w-]{6,}\.[\w-]{6,}\.[\w-]*/g, '[token]')
  s = s.replace(/\b(bearer)\s+[^\s"',;]+/gi, '$1 [token]')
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
