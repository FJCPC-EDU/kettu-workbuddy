// kettu-workbuddy — LAN access (0.4.25): the user-editable OpenAI-compatible relay key,
// the keyed `/u/v1/...` route it guards, and the addresses the panel lists.
//
// Design (verified against Kettu's listener host code):
// - Kettu's `network.listen` URL is `http://127.0.0.1:<port>/<32-char secret>`; Kettu checks
//   that secret path itself before the script hears of a request, so every reachable URL
//   keeps `<secret>` as its first path segment. The name keeps port + secret across restarts,
//   so the base address is stable; the secret is never written to logs, snapshots or storage.
// - The user-editable key (`prefs.access.key`, default random, editable / regenerable in the
//   panel) guards a stable keyed route under the same listener:
//       http://<host>:<port>/<secret>/u/v1/...   +  Authorization: Bearer <userKey>
//       (also /u/<userKey>/v1/... and X-API-Key: <userKey>; /u/mcp for the MCP endpoint)
//   Every `/v1/...` path is served under it. Missing / wrong / stale keys get OpenAI's 401.
// - Loopback callers (Kettu's injected providers, the auto-registered MCP server, existing
//   `/v1/...` clients on this computer) keep working without a user key, exactly as before.
//   A request from another device (non-loopback `event.from`) needs the user key even on the
//   raw `/v1/...` path, so the listener secret alone is never a way round the key.
// - `/health` stays public. The host's "Allow from your local network" switch is the user's
//   alone: the plugin can neither read nor change it (the panel says so).
// - The full key / addresses go to the panel only in the `access` reply used by the Settings
//   page to show and copy them; the snapshot only carries `{ enabled, hasKey, keyTail, port }`.

'use strict'

const WB_ACCESS_KEY_MIN = 8
const WB_ACCESS_KEY_MAX = 64
const WB_ACCESS_KEY_RE = /^[A-Za-z0-9._-]+$/
const WB_ACCESS_KEY_PREFIX = 'wk-'
// Placeholder shown in the panel for the LAN host; the user's own LAN IP goes there.
const WB_ACCESS_LAN_HOST = '<LAN-IP>'

// The OpenAI-compatible endpoints served on the relay listener (chat and media share one port).
const WB_RELAY_ENDPOINTS = [
  { id: 'chat', method: 'POST', path: '/v1/chat/completions', zh: '聊天（OpenAI 兼容）', en: 'Chat (OpenAI compatible)' },
  { id: 'models', method: 'GET', path: '/v1/models', zh: '模型列表（聊天 + 媒体 / 语音 / 嵌入）', en: 'Model list (chat + media / speech / embedding)' },
  { id: 'responses', method: 'POST', path: '/v1/responses', zh: 'Responses 桥接', en: 'Responses bridge' },
  { id: 'messages', method: 'POST', path: '/v1/messages', zh: 'Messages（国内版 Claude 原生）', en: 'Messages (China Claude native)' },
  { id: 'images', method: 'POST', path: '/v1/images/generations', zh: '图片生成', en: 'Image generation' },
  { id: 'edits', method: 'POST', path: '/v1/images/edits', zh: '图片编辑', en: 'Image edits' },
  { id: 'videos', method: 'POST', path: '/v1/videos', zh: '视频提交（异步）', en: 'Video submit (async)' },
  { id: 'videoGet', method: 'GET', path: '/v1/videos/{id}', zh: '视频查询', en: 'Video status' },
  { id: 'videoCancel', method: 'POST', path: '/v1/videos/{id}/cancel', zh: '视频取消', en: 'Video cancel' },
  { id: 'tts', method: 'POST', path: '/v1/audio/speech', zh: '语音合成（TTS）', en: 'Text to speech (TTS)' },
  { id: 'asr', method: 'POST', path: '/v1/audio/transcriptions', zh: '语音转写（ASR）', en: 'Speech to text (ASR)' },
  { id: 'embeddings', method: 'POST', path: '/v1/embeddings', zh: '文本嵌入（Embeddings）', en: 'Embeddings' },
  { id: 'media', method: 'GET', path: '/v1/media/models', zh: '媒体模型列表', en: 'Media model list' },
  { id: 'mcp', method: 'POST', path: '/mcp', zh: 'MCP 端点（给智能体用，非 OpenAI 协议）', en: 'MCP endpoint (for agents; not OpenAI protocol)' },
]

/** Generates a fresh random user key (16 random bytes → 32 hex chars, prefixed). */
async function wbAccessKeyGenerate() {
  return WB_ACCESS_KEY_PREFIX + (await wbRandomHex(32))
}

/** Trimmed user key, or '' when the text is not a valid key. */
function wbAccessKeyClean(raw) {
  const s = String(raw === undefined || raw === null ? '' : raw).trim()
  if (s.length < WB_ACCESS_KEY_MIN || s.length > WB_ACCESS_KEY_MAX) return ''
  return WB_ACCESS_KEY_RE.test(s) ? s : ''
}

/** Normalises the LAN access preference block of prefs. */
function wbAccessPrefs(src) {
  const raw = src && typeof src === 'object' ? src : {}
  return { lan: raw.lan === true, key: wbAccessKeyClean(raw.key) }
}

/** Length-safe constant-time comparison of a presented key and the stored one. */
function wbAccessKeyEqual(presented, stored) {
  const a = String(presented || '')
  const b = String(stored || '')
  if (!b || !a || a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

/** True when the caller address is this computer: loopback, IPv6 loopback, or unknown (tests/fixtures). */
function wbAccessFromLoopback(from) {
  const f = String(from === undefined || from === null ? '' : from).trim().toLowerCase()
  if (!f) return true
  if (f === '::1' || f === 'localhost' || f === '0:0:0:0:0:0:0:1') return true
  return /^(?:::ffff:)?127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(f)
}

/** Header-presented user key: Authorization: Bearer <key> (or any scheme with the key), else X-API-Key. */
function wbAccessHeaderKey(event) {
  const h = (event && event.headers) || {}
  const auth = String(h.authorization || h.Authorization || '').trim()
  if (auth) {
    const m = /^Bearer\s+(.+)$/i.exec(auth)
    return (m ? m[1] : auth).trim()
  }
  return String(h['x-api-key'] || h['X-API-Key'] || '').trim()
}

/** OpenAI-shaped 401 for a missing / wrong relay key. */
function wbAccessUnauthorized() {
  const answer = wbErrorResponse(401, 'Invalid or missing relay access key. Send "Authorization: Bearer <key>" (the key in WorkBuddy panel → Settings → LAN access), or put the key in the path: /u/<key>/v1/...', { code: 'invalid_api_key' })
  if (answer.headers) answer.headers['www-authenticate'] = 'Bearer realm="workbuddy-relay"'
  return answer
}

/** The stored user key (cached for scrubbing); null when none is stored yet. */
function wbAccessStoredKey() {
  return typeof wbAccessKeyCache === 'string' && wbAccessKeyCache ? wbAccessKeyCache : null
}
async function wbAccessKey() {
  const cached = wbAccessStoredKey()
  if (cached) return cached
  const prefs = await wbLoadPrefs()
  const key = wbAccessKeyClean(prefs.access && prefs.access.key)
  if (key) wbAccessKeyCache = key
  return key || null
}

/**
 * Resolves the incoming listener path into the internal path + auth decision.
 * Returns { ok: true, path } or { ok: false, answer }.
 * - `/health` is public.
 * - `/u/v1/...`, `/u/mcp` (or `/u/<key>/v1/...`, `/u/<key>/mcp`): the user key is required
 *   (header, or the path key); the `/u[/<key>]` prefix is stripped for routing.
 * - `/v1/...` and `/mcp`: loopback callers pass as before (listener secret already checked by
 *   Kettu); other callers must present the user key.
 * - Anything else passes through unchanged (handlers answer 404).
 */
async function wbAccessResolve(event, rawPath) {
  const path = String(rawPath || '/')
  if (path === '/health' || path === '/health/' || path === '/v1/health' || path === '/v1/health/') return { ok: true, path: path }
  const isUserRoute = path === '/u' || path.indexOf('/u/') === 0
  if (!isUserRoute) {
    if (!/^\/(v1(\/|$)|mcp(\/|$))/.test(path)) return { ok: true, path: path }
    if (wbAccessFromLoopback(event && event.from)) return { ok: true, path: path }
    const key = await wbAccessKey()
    const presented = wbAccessHeaderKey(event)
    if (!key || !presented || !wbAccessKeyEqual(presented, key)) return { ok: false, answer: wbAccessUnauthorized() }
    return { ok: true, path: path }
  }
  // /u/v1/... (header key), /u/<key>/v1/... (path key), /u/mcp, /u/<key>/mcp
  let rest = path.slice(2) // starts with '/' or is ''
  if (rest === '' || rest === '/') return { ok: true, path: '/v1' }
  let pathKey = ''
  const isHeaderRoute = rest === '/v1' || rest.indexOf('/v1/') === 0 || rest === '/mcp' || rest.indexOf('/mcp/') === 0
  if (!isHeaderRoute) {
    const keyed = /^\/([A-Za-z0-9._-]{8,64})(\/(?:v1(?:\/|$)|mcp(?:\/|$)).*)?$/.exec(rest)
    if (!keyed) return { ok: true, path: '/v1/not-found' }
    pathKey = keyed[1]
    rest = keyed[2] || '/'
  }
  if (rest !== '/v1' && rest.indexOf('/v1/') !== 0 && rest !== '/mcp' && rest.indexOf('/mcp/') !== 0) return { ok: true, path: '/v1/not-found' }
  const key = await wbAccessKey()
  const headerKey = wbAccessHeaderKey(event)
  const presented = headerKey || pathKey
  if (!key || !presented || !wbAccessKeyEqual(presented, key)) return { ok: false, answer: wbAccessUnauthorized() }
  return { ok: true, path: rest }
}

/** The listener's secret path ('/secret...') from its local URL, or '' when not up. */
function wbAccessSecretPath() {
  const m = /^https?:\/\/[^/]+(\/.*)$/.exec(String(wbForwardUrl || ''))
  return m ? m[1].replace(/\/+$/, '') : ''
}

/** The public, secret-free LAN access summary for snapshots (no key, no listener secret). */
function wbAccessSummary(settings) {
  const origin = wbForwardOrigin() || ('http://127.0.0.1:' + WB_RELAY_DEFAULT_PORT)
  const port = Number(origin.split(':').pop()) || WB_RELAY_DEFAULT_PORT
  const key = wbAccessKeyClean(settings && settings.access && settings.access.key)
  const lan = !!(settings && settings.access && settings.access.lan)
  return {
    running: !!String(wbForwardUrl || ''),
    enabled: lan,
    hasKey: !!key,
    keyTail: key ? key.slice(-4) : '',
    port: port,
    loopbackOrigin: 'http://127.0.0.1:' + port,
    lanOrigin: 'http://' + WB_ACCESS_LAN_HOST + ':' + port,
    listenerName: WB_FORWARD_LISTENER_NAME,
  }
}

/**
 * The full LAN-access view for the Settings page (sent only in the `access` reply / built for
 * clipboard copies): key, stable base URLs and each endpoint URL on loopback and LAN hosts.
 */
function wbAccessInfo(settings) {
  const summary = wbAccessSummary(settings)
  const key = wbAccessKeyClean(settings && settings.access && settings.access.key)
  const keyPart = key || '<key>'
  const suffix = wbAccessSecretPath()
  const root = (host) => host + suffix // http://host:port/<listener secret>
  const loopRoot = root(summary.loopbackOrigin)
  const lanRoot = root(summary.lanOrigin)
  const endpointsFor = (hostRoot) => {
    const rows = []
    for (const ep of WB_RELAY_ENDPOINTS) {
      let url = ''
      if (ep.path === '/mcp') url = hostRoot + '/u/mcp'
      else if (ep.path.indexOf('/v1/') === 0) url = hostRoot + '/u' + ep.path
      rows.push({ id: ep.id, method: ep.method, path: ep.path === '/mcp' ? '/u/mcp' : '/u' + ep.path, url: url, zh: ep.zh, en: ep.en })
    }
    return rows
  }
  return Object.assign({}, summary, {
    key: key,
    keyValid: !!key,
    keyPath: key ? '/u/' + key + '/v1' : '/u/' + keyPart + '/v1',
    authHeader: 'Authorization: Bearer ' + keyPart,
    base: {
      loopback: loopRoot + '/u/v1',
      lan: lanRoot + '/u/v1',
      loopbackOrigin: summary.loopbackOrigin,
      lanOrigin: summary.lanOrigin,
    },
    endpoints: { loopback: endpointsFor(loopRoot), lan: endpointsFor(lanRoot) },
    listenerSecretInBase: !!suffix,
    noteZh: '局域网设备需要：1) 在本插件页「它自己能做什么 / What it may do on its own」打开「允许局域网访问 / Allow from your local network」；2) 把地址里的 <LAN-IP> 换成这台电脑的局域网 IP（Kettu 插件页「接收请求 / Receives requests」里显示局域网地址）；3) 请求带上 Authorization: Bearer <密钥>。地址里的随机路径是 Kettu 监听器路径（跨重启不变），不会写入日志或快照。',
    noteEn: 'For LAN devices: 1) turn on "Allow from your local network" on this plugin\'s page (What it may do on its own); 2) replace <LAN-IP> with this computer\'s LAN IP (the plugin page shows the LAN address under "Receives requests"); 3) send Authorization: Bearer <key>. The random path in the address is Kettu\'s listener path (stable across restarts) and is never written to logs or snapshots.',
  })
}

/** Builds the clipboard text for an access.copy request server-side (the page never sends secrets back). */
function wbAccessCopyText(info, msg) {
  if (!info) return ''
  const kind = String((msg && msg.kind) || '')
  const host = (msg && msg.host) === 'lan' ? 'lan' : 'loopback'
  if (kind === 'key') return info.key || ''
  if (kind === 'auth') return info.key ? info.authHeader : ''
  if (kind === 'base') return info.base[host] || ''
  if (kind === 'endpoint') {
    const rows = info.endpoints[host] || []
    const row = rows.find((r) => r.id === String((msg && msg.id) || ''))
    return row ? row.url : ''
  }
  return ''
}

/** Replaces any occurrence of the user relay key and the listener secret in text destined for logs/UI. */
function wbAccessScrub(text) {
  let s = String(text === undefined || text === null ? '' : text)
  if (typeof wbAccessKeyCache === 'string' && wbAccessKeyCache) s = s.split(wbAccessKeyCache).join('[key]')
  const secret = wbAccessSecretPath().replace(/^\//, '')
  if (secret && s.indexOf(secret) >= 0) s = s.split(secret).join('[relay]')
  return s
}
