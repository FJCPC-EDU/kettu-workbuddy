// Kettu validates its own listener secret. The /workbuddy and /u routes also
// require the local client key. Authentication does not enable remote access.
// Optional LAN health checks have no authenticated model endpoints.

'use strict'

const WB_ACCESS_KEY_MIN = 8
const WB_ACCESS_KEY_MAX = 64
const WB_ACCESS_KEY_RE = /^[A-Za-z0-9._-]+$/
const WB_ACCESS_KEY_PREFIX = 'wk-'
// Fixed route segment after Kettu's own listener secret.
const WB_ACCESS_PREFIX = '/workbuddy'
const WB_ACCESS_SCOPES = ['all', 'chat', 'media']

// Only loopback clients may use the relay, including on authenticated legacy paths.
const WB_RELAY_ENDPOINTS = [
  { id: 'chat', method: 'POST', path: '/v1/chat/completions', zh: '聊天（OpenAI 兼容）', en: 'Chat (OpenAI compatible)' },
  { id: 'models', method: 'GET', path: '/v1/models', zh: '模型列表（聊天 + 媒体 / 语音 / 嵌入）', en: 'Model list (chat + media / speech / embedding)' },
  { id: 'codexModels', method: 'GET', path: '/v1/codex/models', zh: 'Codex 聊天模型目录', en: 'Codex chat model catalogue' },
  { id: 'responses', method: 'POST', path: '/v1/responses', zh: 'Responses 桥接', en: 'Responses bridge' },
  { id: 'messages', method: 'POST', path: '/v1/messages', zh: 'Messages（国内版 Claude 原生）', en: 'Messages (China Claude native)' },
  { id: 'countTokens', method: 'POST', path: '/v1/messages/count_tokens', zh: '本地估算输入 Token', en: 'Local input token estimate' },
  { id: 'balance', method: 'GET', path: '/v1/balance-summary', zh: '本地积分余额汇总', en: 'Cached credit balance' },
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

/** Trimmed LAN IPv4 address for this computer, or '' when the text is not a usable LAN IPv4. */
function wbAccessLanIpClean(raw) {
  const s = String(raw === undefined || raw === null ? '' : raw).trim()
  if (!s) return ''
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s)
  if (!m) return ''
  const o = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])]
  if (o.some((n) => n > 255)) return ''
  if (o[0] === 0 || o[0] === 127 || o[0] >= 224) return ''
  const priv = o[0] === 10 || (o[0] === 172 && o[1] >= 16 && o[1] <= 31) || (o[0] === 192 && o[1] === 168)
  const cgnat = o[0] === 100 && o[1] >= 64 && o[1] <= 127
  const linkLocal = o[0] === 169 && o[1] === 254
  return priv || cgnat || linkLocal ? o.join('.') : ''
}

/** Normalises the LAN access preference block of prefs. */
function wbAccessPrefs(src) {
  const raw = src && typeof src === 'object' ? src : {}
  return { lan: raw.lan === true, key: wbAccessKeyClean(raw.key), lanIp: wbAccessLanIpClean(raw.lanIp),
    scope: raw.scope === undefined ? 'all' : WB_ACCESS_SCOPES.includes(raw.scope) ? raw.scope : 'chat' }
}

/**
 * The LAN IPv4 actually shown and used: the user's typed override when set, else the
 * companion's primary real LAN IPv4 (40-native.js). '' when neither is known.
 */
function wbAccessResolvedLanIp(settings) {
  const typed = wbAccessLanIpClean(settings && settings.access && settings.access.lanIp)
  if (typed) return typed
  if (typeof wbNativeLanIps === 'function') {
    const det = wbNativeLanIps()
    if (det && det.primary) return wbAccessLanIpClean(det.primary)
  }
  return ''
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

/** Keep the same direct loopback boundary on raw, keyed and old addresses. */
function wbAccessFromLoopback(from) {
  return typeof from === 'string' && /^(?:127\.0\.0\.1|::ffff:127\.0\.0\.1|::1|0:0:0:0:0:0:0:1)$/i.test(from)
}

function wbAccessLocal(event) {
  if (!wbAccessFromLoopback(event.from)) return false
  const proxied = Object.keys(event.headers || {}).some(k => /^(?:x-wb-relay-secret|x-real-ip|x-forwarded-for|forwarded)$/i.test(k))
  return !proxied || (wbLoopReverseActive() && wbAccessFromLoopback(wbReverseRealFrom(event)))
}

// Hub v2.9.3 accepts aliases for this same local key. Every supplied value
// must agree, including the legacy path. No caller-selected routing ID.
function wbAccessHeaderKey(event, pathKey = '') {
  let found = pathKey
  for (const [name, value] of Object.entries(event?.headers || {})) {
    if (!/^(?:authorization|x-api-key|api-key|x-auth-token)$/i.test(name)) continue
    if (typeof value !== 'string') return ''
    const raw = /^authorization$/i.test(name) ? value.trim().replace(/^Bearer[ \t]+/i, '') : value.trim()
    const key = wbAccessKeyClean(raw.replace(/^(["'])(.*)\1$/, '$2'))
    if (!key || (found && !wbAccessKeyEqual(key, found))) return ''
    found = key
  }
  return found
}

/** OpenAI-shaped 401 for a missing / wrong relay key. */
function wbAccessUnauthorized() {
  const answer = wbErrorResponse(401, 'Invalid or missing relay access key. Send "Authorization: Bearer <key>" (the key in WorkBuddy panel → Settings) to /workbuddy/v1/... (or the legacy /u/v1/... / path key /u/<key>/v1/...)', { code: 'invalid_api_key' })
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
 * Only a validated client key earns the non-secret routing ID 'local'.
 * - `/health` is public.
 * - `/workbuddy/v1/...`, `/workbuddy/mcp` (the fixed path after Kettu's listener secret): the
 *   user key is always required (header: Authorization: Bearer / X-API-Key), even on loopback;
 *   the `/workbuddy` prefix is stripped for routing. Unknown `/workbuddy/...` paths answer 404.
 * - `/u/v1/...`, `/u/mcp` (or `/u/<key>/v1/...`, `/u/<key>/mcp`): legacy keyed route, key
 *   required (header, or the path key); the `/u[/<key>]` prefix is stripped for routing.
 * - `/v1/...` and `/mcp`: loopback callers pass as before (listener secret already checked by
 *   Kettu). Only health checks accept remote clients, even with a valid key.
 * - Anything else passes through unchanged (handlers answer 404).
 */
async function wbAccessResolve(event, rawPath) {
  const path = String(rawPath || '/')
  // A request forwarded by the native fixed-address proxy carries the listener secret
  // header: attribute it to the real client address (41-lan.js) so the loopback-only
  // exemption cannot be abused from another machine.
  if (event && typeof wbReverseRealFrom === 'function') {
    const realFrom = wbReverseRealFrom(event)
    if (realFrom && realFrom !== event.from) event = Object.assign({}, event, { from: realFrom })
  }
  if (path === '/health' || path === '/health/' || path === '/v1/health' || path === '/v1/health/') return { ok: true, path: path }
  if (path === WB_ACCESS_PREFIX || path.indexOf(WB_ACCESS_PREFIX + '/') === 0) {
    let rest = path.slice(WB_ACCESS_PREFIX.length) || '/'
    if (rest === '' || rest === '/') rest = '/v1'
    else if (rest.charAt(0) !== '/') return { ok: true, path: '/v1/not-found' }
    if (rest !== '/v1' && rest.indexOf('/v1/') !== 0 && rest !== '/mcp' && rest.indexOf('/mcp/') !== 0) return { ok: true, path: '/v1/not-found' }
    const key = await wbAccessKey()
    const presented = wbAccessHeaderKey(event)
    if (!key || !presented || !wbAccessKeyEqual(presented, key)) return { ok: false, answer: wbAccessUnauthorized() }
    return { ok: true, path: rest, keyId: 'local' }
  }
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
  const presented = wbAccessHeaderKey(event, pathKey)
  if (!key || !presented || !wbAccessKeyEqual(presented, key)) return { ok: false, answer: wbAccessUnauthorized() }
  return { ok: true, path: rest, keyId: 'local' }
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
  const acc = settings && settings.access ? settings.access : {}
  const key = wbAccessKeyClean(acc.key)
  const typedIp = wbAccessLanIpClean(acc.lanIp)
  const lanIp = wbAccessResolvedLanIp(settings)
  const lan = acc.lan === true
  const detected = typeof wbNativeLanIps === 'function' ? wbNativeLanIps() : { primary: '', list: [] }
  return {
    running: !!String(wbForwardUrl || ''),
    enabled: lan,
    hasKey: !!key,
    scope: wbAccessPrefs(acc).scope,
    keyTail: key ? key.slice(-4) : '',
    port: port,
    loopbackOrigin: 'http://127.0.0.1:' + port,
    lanIp: lanIp,
    lanIps: detected.list.map((row) => row.ip),
    lanIpSource: typedIp ? 'manual' : lanIp ? 'native' : '',
    lanOrigin: lanIp ? 'http://' + lanIp + ':' + port : '',
    // The native fixed-address proxy binds the LAN IPv4 when LAN access is on; the classic
    // listener URLs remain available under /<listener path>/workbuddy/....
    lanMode: lan ? (typeof wbReversePlan === 'function' && wbReversePlan(settings) ? 'fixed' : 'listener') : 'off',
    listenerName: WB_FORWARD_LISTENER_NAME,
    native: typeof wbNativePublic === 'function' ? wbNativePublic() : null,
    reverse: typeof wbReversePublic === 'function' ? wbReversePublic() : null,
    // Fixed-address LAN URL (no random segment) when the native proxy is listening; secret-free.
    fixedPort: typeof wbReversePublic === 'function' && wbReversePublic().port ? wbReversePublic().port : port,
    fixedActive: !!(typeof wbReversePublic === 'function' && wbReversePublic().active),
    fixedLanOrigin: typeof wbReversePublic === 'function' && wbReversePublic().active && lanIp ? 'http://' + lanIp + ':' + (wbReversePublic().port || port) : '',
  }
}

// Only explicit settings and clipboard actions receive client access details.
function wbAccessInfo(settings) {
  const summary = wbAccessSummary(settings)
  const key = wbAccessKeyClean(settings && settings.access && settings.access.key)
  const keyPart = key || '<key>'
  const suffix = wbAccessSecretPath()
  const loopRoot = summary.running && suffix ? summary.loopbackOrigin + suffix : ''
  const reverse = summary.reverse
  const fixedLanOrigin = reverse?.active && summary.lanIp ? 'http://' + summary.lanIp + ':' + (reverse.port || summary.port) : ''
  const endpoints = WB_RELAY_ENDPOINTS.map(ep => {
    const path = WB_ACCESS_PREFIX + ep.path
    return { ...ep, path, url: loopRoot ? loopRoot + path : '' }
  })
  return Object.assign({}, summary, {
    key: key,
    keyValid: !!key,
    prefix: WB_ACCESS_PREFIX,
    keyPath: key ? '/u/' + key + '/v1' : '/u/' + keyPart + '/v1',
    authHeader: 'Authorization: Bearer ' + keyPart,
    base: {
      loopback: loopRoot ? loopRoot + WB_ACCESS_PREFIX + '/v1' : '',
      lan: '',
      loopbackOrigin: summary.loopbackOrigin,
      lanOrigin: summary.lanOrigin,
    },
    // The optional LAN binding only exposes health checks. Never copy a model URL for it.
    fixed: {
      active: !!(reverse && reverse.active),
      port: reverse && reverse.port ? reverse.port : 0,
      loopback: '',
      lan: fixedLanOrigin ? fixedLanOrigin + '/health' : '',
      loopbackOrigin: '',
      lanOrigin: fixedLanOrigin,
      error: reverse && reverse.error ? reverse.error : '',
    },
    endpoints: { loopback: endpoints, lan: [] },
    fixedEndpoints: { loopback: [], lan: [] },
    listenerSecretInBase: !!suffix,
    noteZh: 'WorkBuddy 模型和目录仅限本机。请使用回环地址并保护好地址和密钥。',
    noteEn: 'WorkBuddy models and the catalogue are local only. Keep the loopback URL and key private.',
  })
}

/** Builds the clipboard text for an access.copy request server-side (the page never sends secrets back). */
function wbAccessCopyText(info, msg) {
  if (!info) return ''
  const kind = String((msg && msg.kind) || '')
  const host = (msg && msg.host) === 'lan' ? 'lan' : 'loopback'
  if (kind === 'key') return info.key || ''
  if (kind === 'auth') return info.key ? info.authHeader : ''
  if (kind === 'base') {
    // 'fixed' prefers the fixed-address (no random segment) base when the proxy is active.
    const which = String((msg && msg.host) || '')
    if (which === 'fixed') return (info.fixed && info.fixed.lan) || ''
    return info.base[host] || ''
  }
  if (kind === 'endpoint') {
    if (msg && msg.fixed === true) {
      const fixedRows = (info.fixedEndpoints && info.fixedEndpoints[host]) || []
      const fixedRow = fixedRows.find((r) => r.id === String((msg && msg.id) || ''))
      return fixedRow ? fixedRow.url : ''
    }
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
