// kettu-workbuddy — the WorkBuddy request pipeline, ported from
// magpie-community/plugins packages/workbuddy/index.mjs (MIT).
// The relay preserves user text, declared tools, inline images and account-
// scoped conversation IDs. Channel and device refusals are final.

'use strict'

const WB_FORWARD_LISTENER_NAME = 'WorkBuddy models'
const WB_FORWARD_MAX_BODY = 4 * 1024 * 1024
const WB_FORWARD_PART = 64 * 1024
const WB_FORWARD_DEADLINE = 25000
const WB_FORWARD_MAX_UPSTREAM = 8 * 1024 * 1024
const WB_DEFAULT_SYSTEM = 'You are a helpful assistant.'
const WB_CALL_TEXT = ' '
const WB_REFUSED = /unapproved channel|illegal api invocation/i
const WB_OFFLINE_TEXT = /model \[([^\]\s]{1,200})\] is offline since ([^\s()]{1,40})(?:\s*\(replacement:\s*([^\s()]{1,200})\))?/i

const WB_TYPES = ['string', 'number', 'integer', 'boolean', 'object', 'array', 'null']
const WB_SUB_ONE = ['items', 'additionalItems', 'unevaluatedItems', 'contains', 'not', 'if', 'then', 'else', 'propertyNames', 'additionalProperties', 'unevaluatedProperties']
const WB_SUB_LIST = ['anyOf', 'oneOf', 'allOf', 'prefixItems']
const WB_SUB_MAP = ['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas']
const WB_BOOL_OK = ['additionalProperties', 'unevaluatedProperties']
const WB_NAME_OK = /^[A-Za-z0-9_-]{1,64}$/
const WB_SCHEMA_NUMBERS = ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf', 'minLength', 'maxLength', 'minItems', 'maxItems', 'minProperties', 'maxProperties']
const WB_SCHEMA_FLAGS = ['uniqueItems', 'deprecated', 'readOnly', 'writeOnly', 'additionalProperties']
const WB_SCHEMA_TYPES = { str: 'string', int: 'integer', bool: 'boolean', list: 'array', dict: 'object', float: 'number' }

let wbForwardHandle = null
let wbForwardUrl = ''
let wbForwardStarting = null
let wbForwardListenerUrl = ''
let wbForwardPreferred = ''
let wbForwardLoopProxy = false
let wbForwardDegraded = false
let wbForwardConflict = ''
const wbForwardStats = { started: 0, finished: 0, failed: 0, lastAt: 0, lastAccount: '', lastModel: '', lastError: '' }

const WB_RELAY_START_ATTEMPTS = 10
const WB_RELAY_START_RETRY_MS = 400

// ---- helpers ----------------------------------------------------------------

/** The origin (scheme + host + port) of a URL, without its path. */
function wbForwardOriginOf(url) {
  const m = /^https?:\/\/([^/]+)/.exec(String(url || ''))
  return m ? 'http://' + m[1] : ''
}

/** The relay's origin (scheme + host + port), without its secret path. */
function wbForwardOrigin() {
  return wbForwardOriginOf(wbForwardUrl)
}

function wbForwardPortOf(value) {
  const m = /^http:\/\/127\.0\.0\.1:(\d{1,5})(?:\/.*)?$/i.exec(String(value || '').trim())
  if (!m) return 0
  const port = Number(m[1])
  return port >= 1024 && port <= 65535 ? port : 0
}

function wbForwardSecretOf(url) {
  const m = /^https?:\/\/[^/]+(\/.*)$/.exec(String(url || ''))
  return m ? m[1].replace(/^\/+|\/+$/g, '') : ''
}

function wbForwardPortBusy(e) {
  const text = String((e && (e.message || e)) || '')
  return /EADDRINUSE|address already in use|port\s+\d+\s+is in use|is in use on this computer|port.*taken/i.test(text)
}

function wbForwardPreferredText() {
  return wbForwardPreferred || ('http://127.0.0.1:' + WB_RELAY_DEFAULT_PORT)
}

function wbForwardBlockedMessage() {
  return '本机转发端口 ' + wbForwardPreferredText() + ' 被其他程序占用，模型供应商暂时无法注入；关闭占用端口的程序后会自动重试，无需修改插件设置。'
}

function wbForwardBlocked() {
  return wbForwardDegraded
}

function wbForwardConflictText() {
  return wbForwardDegraded ? (wbForwardConflict || wbForwardBlockedMessage()) : ''
}

async function wbForwardPreferredOrigin() {
  let raw = ''
  try {
    raw = await kettu.call('settings.get', 'relay_origin')
  } catch (e) {
    raw = ''
  }
  const port = wbForwardPortOf(raw)
  return 'http://127.0.0.1:' + (port || WB_RELAY_DEFAULT_PORT)
}

// Kettu stores the listener's port and random path under its exact name.
// Only a fresh 0.5.20 install used the alternate key. Older upgrades saved
// true in legacy-listener and already have the WorkBuddy address.
let wbListenerKeyTask
function wbListenerKey() {
  if (!wbListenerKeyTask) wbListenerKeyTask = (async () => {
    const legacy = await wbStoreGet('legacy-listener', null, true)
    const alternate = legacy === false || (legacy === null && await wbStoreGet('boot-version', '', true) === '0.5.20')
    if (alternate && legacy === null && !await wbStoreSet('legacy-listener', false)) throw wbErr('无法保存原监听地址')
    return alternate ? 'CodeBuddy models' : WB_FORWARD_LISTENER_NAME
  })().catch(e => { wbListenerKeyTask = null; throw e })
  return wbListenerKeyTask
}

async function wbForwardListenFixed(port, attempts) {
  let lastError = null
  const total = Math.max(1, Number(attempts) || 1)
  for (let i = 0; i < total; i++) {
    try {
      return await kettu.call('network.listen', { name: await wbListenerKey(), port })
    } catch (e) {
      lastError = e
      if (!wbForwardPortBusy(e) || i >= total - 1) throw e
      await wbSleep(WB_RELAY_START_RETRY_MS)
    }
  }
  throw lastError || wbErr('network.listen 没有返回地址')
}

async function wbForwardTryLoop(listenerUrl) {
  if (typeof wbLoopReverseEnsure !== 'function') return false
  const secret = wbForwardSecretOf(listenerUrl)
  const upstream = wbForwardOriginOf(listenerUrl)
  const port = wbForwardPortOf(wbForwardPreferredText())
  if (!secret || !upstream || !port) return false
  try {
    return await wbLoopReverseEnsure('127.0.0.1:' + port, upstream, secret)
  } catch (e) {
    return false
  }
}

function wbForwardLoopActive() {
  return typeof wbLoopReverseActive === 'function' && wbLoopReverseActive()
}

async function wbForwardAfterAddressChange(previousUrl) {
  if (!wbForwardUrl || !previousUrl || previousUrl === wbForwardUrl) return
  try {
    if (typeof wbEnsureProviders === 'function') await wbEnsureProviders(false)
  } catch (e) {
    console.error('provider re-register: ' + (e && e.message))
  }
  try {
    if (typeof wbMcpEnsureRegistered === 'function') await wbMcpEnsureRegistered()
  } catch (e) {}
  try {
    if (typeof wbReverseSync === 'function') await wbReverseSync()
  } catch (e) {}
}

function wbForwardStart() {
  if (wbForwardStarting) return wbForwardStarting
  const task = (async () => {
    try {
      const started = !!(wbForwardHandle && wbForwardUrl)
      const loopActive = wbForwardLoopActive()
      const preferred = await wbForwardPreferredOrigin()
      if (started && !wbForwardDegraded && (!wbForwardLoopProxy || loopActive) && preferred === wbForwardPreferred) {
        return { url: wbForwardUrl, handle: wbForwardHandle }
      }
      const previousUrl = wbForwardUrl
      const previousPreferred = wbForwardPreferred
      wbForwardPreferred = preferred
      const port = wbForwardPortOf(preferred) || WB_RELAY_DEFAULT_PORT

      if (wbForwardLoopProxy && !wbForwardDegraded && previousPreferred === preferred) {
        if (wbForwardListenerUrl && await wbForwardTryLoop(wbForwardListenerUrl)) {
          return { url: wbForwardUrl, handle: wbForwardHandle }
        }
        wbForwardLoopProxy = false
        wbForwardDegraded = true
        wbForwardConflict = wbForwardBlockedMessage()
        if (wbForwardListenerUrl) wbForwardUrl = wbForwardListenerUrl
        if (previousUrl && previousUrl !== wbForwardUrl) await wbForwardAfterAddressChange(previousUrl)
        return { url: wbForwardUrl, handle: wbForwardHandle }
      }

      let listener = null
      let listenError = null
      let mayRetry = true
      let attempts = WB_RELAY_START_ATTEMPTS
      if (wbForwardDegraded && wbForwardListenerUrl) {
        if (typeof wbNativeProbePort === 'function') {
          const probe = await wbNativeProbePort('127.0.0.1', port, 800)
          if (probe && probe.ok) mayRetry = false
          else attempts = 1
        } else {
          attempts = 1
        }
      }
      if (mayRetry) {
        try {
          listener = await wbForwardListenFixed(port, attempts)
        } catch (e) {
          listenError = e
        }
      }

      if (listener && listener.url) {
        if (wbForwardLoopProxy && typeof wbLoopReverseStop === 'function') await wbLoopReverseStop()
        wbForwardHandle = listener.handle || ''
        wbForwardListenerUrl = String(listener.url)
        wbForwardUrl = wbForwardListenerUrl
        wbForwardLoopProxy = false
        wbForwardDegraded = false
        wbForwardConflict = ''
        if (previousUrl && previousUrl !== wbForwardUrl) await wbForwardAfterAddressChange(previousUrl)
        return { url: wbForwardUrl, handle: wbForwardHandle }
      }

      if (!wbForwardListenerUrl) {
        const random = await kettu.call('network.listen', { name: await wbListenerKey() })
        if (!random || !String(random.url || '')) throw wbErr('network.listen 没有返回地址')
        wbForwardHandle = random.handle || ''
        wbForwardListenerUrl = String(random.url)
      } else if (mayRetry) {
        try {
          const random = await kettu.call('network.listen', { name: await wbListenerKey() })
          if (random && String(random.url || '')) {
            wbForwardHandle = random.handle || ''
            wbForwardListenerUrl = String(random.url)
          }
        } catch (e) {}
      }

      let publicUrl = wbForwardListenerUrl
      let looped = false
      if (wbForwardListenerUrl) {
        looped = await wbForwardTryLoop(wbForwardListenerUrl)
        if (looped) publicUrl = preferred + '/' + wbForwardSecretOf(wbForwardListenerUrl)
      }
      wbForwardUrl = publicUrl
      wbForwardLoopProxy = looped
      wbForwardDegraded = !looped
      wbForwardConflict = looped ? '' : (listenError && !wbForwardPortBusy(listenError) ? wbScrubText(listenError.message || String(listenError), null) : wbForwardBlockedMessage())
      if (previousUrl && previousUrl !== wbForwardUrl) await wbForwardAfterAddressChange(previousUrl)
      return { url: wbForwardUrl, handle: wbForwardHandle }
    } finally {
      wbForwardStarting = null
    }
  })()
  wbForwardStarting = task
  return task
}

async function wbListenerBody(event, limit = WB_FORWARD_MAX_BODY, control) {
  const tooLarge = () => wbErr('请求体过大（最多 ' + limit + ' 字节）', { status: 413 })
  let text
  if (typeof event.body === 'string') {
    if (event.encoding === 'base64') {
      const decoded = await kettu.call('encoding.base64Decode', { data: event.body, output: 'utf8' })
      text = decoded && decoded.text !== undefined ? decoded.text : ''
    } else text = event.body
    if (wbTextOverLimit(text, limit)) throw tooLarge()
    return text
  }
  if (!event.bodyHandle) return ''
  const parts = []
  let size = 0
  try {
    for (;;) {
      wbForwardCheck(control)
      const part = await kettu.call('network.read', event.bodyHandle)
      if (!part) throw wbErr('无法读取请求体')
      if (part.data) {
        size += wbForwardBytes(part.data)
        if (size > limit) throw tooLarge()
        parts.push(part.data)
      }
      if (part.done) break
    }
  } catch (e) {
    await kettu.call('network.close', event.bodyHandle).catch(() => {})
    throw e
  }
  return parts.join('')
}

// QuickJS has no TextEncoder. Count the UTF-8 bytes the host will send.
// The regex passes run in compiled code: a char-by-char loop over several megabytes takes
// seconds in QuickJS and would trip the plugin host's 2 s event limit.
const WB_NON_ASCII = /[^\x00-\x7f]/
const WB_UTF8_TWO = /[\u0080-\u07ff]/g
const WB_UTF8_THREE = /[\u0800-\ud7ff\ue000-\uffff]/g
const WB_UTF8_SURROGATE = /[\ud800-\udfff]/g
const WB_UTF8_PAIR = /[\ud800-\udbff][\udc00-\udfff]/g
function wbForwardBytes(text) {
  const s = String(text === undefined || text === null ? '' : text)
  const len = s.length
  if (!len || !WB_NON_ASCII.test(s)) return len
  let bytes = len // one byte per UTF-16 unit so far (covers ASCII)
  bytes += len - s.replace(WB_UTF8_TWO, '').length // 0x80-0x7ff: one more byte each
  bytes += (len - s.replace(WB_UTF8_THREE, '').length) * 2 // other BMP chars: two more bytes each
  // Surrogates: a valid pair is 4 bytes (2 base + 2), a lone unit 3 bytes (1 base + 2).
  const units = len - s.replace(WB_UTF8_SURROGATE, '').length
  if (units) bytes += units * 2 - (len - s.replace(WB_UTF8_PAIR, '').length)
  return bytes
}

// UTF-8 bytes are never fewer than the UTF-16 length and never more than 3 per unit
// (surrogate pairs are 4 bytes for 2 units). Only count when the bounds do not decide.
function wbTextOverLimit(text, max) {
  const len = String(text || '').length
  if (len > max) return true
  if (len * 3 <= max) return false
  return wbForwardBytes(text) > max
}

function wbErrorResponse(status, message, extra) {
  const body = JSON.stringify({
    error: Object.assign({ message: String(message || 'WorkBuddy forwarder error'), type: status === 401 ? 'authentication_error' : 'invalid_request_error', code: status }, extra || {}),
  })
  return { status: status, headers: { 'content-type': 'application/json' }, body: body }
}

function wbChatErrorCode(env, text) {
  const code = wbResponseCode(env?.error) || wbResponseCode(env)
  if (code) return code === '11-128' ? '11128' : code
  const message = env?.error?.message || env?.msg || env?.message || (typeof env?.error === 'string' ? env.error : '') || text
  const bare = /(?:^|[^\d-])(11-?128|11153)(?!\d)/.exec(String(message || ''))
  return bare ? bare[1].replace('-', '') : ''
}

function wbUpstreamError(status, headers, text) {
  const env = wbJsonParse(text || '').value || {}
  const code = wbChatErrorCode(env, text)
  const refusal = wbRouteRefusal(status, headers, text)
  const html = wbGatewayHtml(headers, text)
  const hint = status === 400 && (code === '11128' ? '拒绝当前调用渠道' : code === '11153' ? '要求工具结果后保留用户消息' : '')
  const reason = wbVerificationError(env) || hint || (refusal ? wbRouteReasonLabel(refusal.reason) : status === 401 ? '鉴权被拒绝' : '请求被拒绝')
  const numeric = /^\d{1,6}$/.test(code)
  const message = 'WorkBuddy ' + reason + '（HTTP ' + status + (html ? ' HTML' : '') + (numeric ? '，code ' + code : '') + '）'
  const now = Date.now(), until = refusal?.until
  const retry = (status === 429 || (status === 401 && wbRouteHeader(headers, 'retry-after'))) &&
    until > now && until < Date.UTC(2100, 0, 1) ? Math.ceil((until - now) / 1000) : 0
  // A frequency timer and an estimated daily window are not upstream reset timestamps.
  const reset = status === 429 && retry && (wbRoutePickReset(env, now) || wbRouteResetFromText(text, now)) === until ? until : 0
  const answer = wbErrorResponse(status >= 400 && status <= 599 ? status : 502, message, {
    type: status === 401 ? 'authentication_error' : status === 429 ? 'rate_limit_error' : 'upstream_error',
    code: numeric ? code : status,
    ...(status === 429 && retry ? { retry_after: retry } : {}),
    ...(reset ? { reset_at: reset / 1000 } : {}),
  })
  if (retry) answer.headers['retry-after'] = String(retry)
  if (reset) {
    answer.headers['x-ratelimit-reset'] = String(Math.ceil(reset / 1000))
    answer.headers['x-ratelimit-reset-at'] = new Date(Math.ceil(reset / 1000) * 1000).toISOString().replace('.000Z', 'Z')
  }
  if (!html && refusal?.reason !== 'channel-rejected' && wbInvalidBearer(headers)) answer.headers['www-authenticate'] = 'Bearer error="invalid_token"'
  return answer
}

async function wbReadChatPart(handle) {
  try { return await kettu.call('network.read', handle) }
  catch (e) {
    // Only a fixed transport category may reach the wire and request log.
    if (/ECONNRESET|connection reset/i.test(e?.message)) throw wbErr('upstream connection reset')
    if (/\bEOF\b/i.test(e?.message)) throw wbErr('upstream EOF')
    throw wbErr('WorkBuddy 响应读取失败')
  }
}

async function wbForwardReadAll(handle, maxBytes) {
  const parts = []
  let size = 0
  for (;;) {
    const part = await wbReadChatPart(handle)
    if (part && part.data) {
      size += part.data.length
      if (size > (maxBytes || WB_FORWARD_MAX_UPSTREAM)) {
        await kettu.call('network.close', handle).catch(() => {})
        throw wbErr('WorkBuddy 的回答过大')
      }
      parts.push(part.data)
    }
    if (!part || part.done) break
  }
  return parts.join('')
}

async function wbForwardPick(body, path) {
  const model = String((body && body.model) || '')
  const m = /^(workbuddy|workbuddy-ai):(.+)$/.exec(model)
  const pathSite = String(path || '').includes('/intl/') ? 'workbuddy-ai' : String(path || '').includes('/cn/') ? 'workbuddy' : ''
  if (m && pathSite && m[1] !== pathSite) throw wbErr('模型前缀与请求路径的版本不一致 / Model prefix conflicts with the requested build', { status: 400 })
  if (m) return { siteId: m[1] === 'workbuddy' ? 'workbuddy' : 'workbuddy-ai', model: m[2], explicit: true }
  if (String(path || '').indexOf('/intl/') >= 0) return { siteId: 'workbuddy-ai', model: model, explicit: false }
  if (String(path || '').indexOf('/cn/') >= 0) return { siteId: 'workbuddy', model: model, explicit: false }
  return { siteId: '', model: model, explicit: false }
}

// ---- stable IDs (idFor / signatureParts / turnParts / conversationParts) ----

function wbSignatureParts(content) {
  if (typeof content === 'string') return content ? [content] : []
  if (!Array.isArray(content)) return []
  const out = []
  for (const part of content) {
    if (!part || typeof part !== 'object') continue
    const type = part.type === undefined ? '' : String(part.type)
    if (type === '' || type === 'text') {
      if (typeof part.text === 'string' && part.text) out.push(part.text)
    } else if (type !== 'tool_result' && type !== 'tool-result') {
      // Hash all image bytes in bounded host calls. Similar images can share
      // the same first and last kilobytes.
      out.push(JSON.stringify(part))
    }
  }
  return out
}

async function wbIdFor(kind, key, salt) {
  const pieces = typeof key === 'string' ? [key] : key
  // crypto.sha256 and each host call accept at most one MiB. Hash long
  // anchors in bounded chunks without changing existing short session IDs.
  const hash = async data => {
    const result = await kettu.call('crypto.sha256', { data })
    if (!/^[0-9a-f]{64}$/.test(result?.hex)) throw wbErr('无法生成会话标识')
    return result.hex
  }
  let value = salt + '|' + kind + '|' + pieces.join('')
  if (wbTextOverLimit(JSON.stringify(value), 1000000)) {
    const digests = []
    for (const part of wbForwardSplitParts(value)) digests.push(await hash(part))
    value = salt + '|chunks|' + kind + '|' + digests.join('')
  }
  return (await hash(value)).slice(0, 32)
}

function wbHasBlock(m, type) {
  return !!(m && Array.isArray(m.content) && m.content.some((p) => p && p.type === type))
}

function wbAnsweredBefore(msgs, i) {
  if (wbHasBlock(msgs[i], 'tool_result')) return true
  let j = i - 1
  while (j >= 0 && msgs[j] && msgs[j].role === 'system') j--
  const prev = msgs[j]
  if (!prev || typeof prev !== 'object') return false
  if (prev.role === 'tool') return true
  if (prev.role === 'user' && wbHasBlock(prev, 'tool_result')) return true
  if (prev.role !== 'assistant') return false
  if (Array.isArray(prev.tool_calls) && prev.tool_calls.length > 0) return true
  return wbHasBlock(prev, 'tool_use')
}

function wbTurnParts(chat) {
  const msgs = Array.isArray(chat && chat.messages) ? chat.messages : []
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (!msgs[i] || msgs[i].role !== 'user' || wbAnsweredBefore(msgs, i)) continue
    const sig = wbSignatureParts(msgs[i].content)
    return sig.length ? ['u' + i + ':', ...sig] : []
  }
  return []
}

function wbConversationParts(chat, session) {
  if (session) return ['session:' + session]
  const msgs = Array.isArray(chat && chat.messages) ? chat.messages : []
  for (const m of msgs) {
    if (!m || m.role !== 'user') continue
    const sig = wbSignatureParts(m.content)
    if (sig.length) return ['first:', ...sig]
  }
  return []
}

function wbChatUnsupported(model, route) {
  return !!model && ((route.images && model.supportsImages === false) || (route.tools && model.supportsToolCall === false))
}

async function wbChatRoute(body, live, messagesApi = false) {
  const capabilities = wbChatContent(body, messagesApi)
  const salt = (await wbLoadState()).salt
  const session = typeof body.conversation_id === 'string' ? body.conversation_id : ''
  const first = wbConversationParts(body, session)
  const parts = wbTurnParts(body)
  const conversation = first.length ? await wbIdFor('route-session', first, salt) : ''
  const turn = parts.length ? await wbIdFor('route-turn', [conversation, '|', ...parts], salt) : ''
  const continuation = !!session || body.messages.some(m => m?.role === 'assistant' || m?.role === 'tool' || wbHasBlock(m, 'tool_result'))
  return { chat: true, live, salt, turn, conversation, continuation, ...capabilities, context: wbContextStats(body) }
}

async function wbChatIds(account, route) {
  const message = await wbRandomHex(32)
  const own = (kind, base) => wbIdFor(kind, [wbLoginKey(account), '|', base], route.salt)
  return {
    message,
    turn: route.turn ? await own('turn', route.turn) : message,
    conv: route.conversation ? await own('conversation', route.conversation) : message,
  }
}

// ---- headers (sign + chatHeaders) -------------------------------------------

function wbCustomModel(model) {
  return typeof model === 'string' && /^custom(-local)?:/.test(model)
}

async function wbForwardChatHeaders(site, account, ids, model, kind = 'chat') {
  const headers = {
    ...(kind === 'chat' ? wbModelHeaders(site, account) : wbSignedHeaders(site, account)),
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'X-Agent-Purpose': 'conversation',
    ...(!wbCustomModel(model) ? { 'X-Private-Data': 'true', 'X-Agent-Intent': 'craft' } : {}),
    'X-Conversation-ID': ids.conv,
    'X-Conversation-Request-ID': ids.turn,
    'X-Root-Request-ID': ids.turn,
    'X-Conversation-Message-ID': ids.message,
    'X-Request-ID': ids.message,
    ...await wbIdentityTrace(),
  }
  wbAttachDeviceToken(headers, account)
  return headers
}

// ---- request body and content parts ----

function wbBase64ByteLength(b64) {
  const s = String(b64 || '').replace(/^data:[^,]*,/, '').replace(/=+$/, '')
  return Math.floor(s.length * 3 / 4)
}

function wbFormatByteSize(bytes) {
  if (bytes < 1024) return bytes + ' B'
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB'
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB'
}

function wbIsTextFile(mime, name) {
  const n = String(name || '').toLowerCase()
  return /^text\//.test(String(mime || '')) || /\.(txt|md|markdown|json|jsonl|ndjson|yaml|yml|toml|xml|html|htm|css|csv|tsv|ini|cfg|conf|env|log|sql|sh|bash|zsh|fish|ps1|bat|cmd|py|js|mjs|cjs|ts|mts|cts|tsx|jsx|go|rs|java|kt|kts|c|h|cc|cpp|cxx|hpp|cs|rb|php|swift|scala|lua|r|pl|ex|exs|erl|hs|ml|clj|dart|zig|nim|vue|svelte|proto|graphql|gql|tf|hcl|diff|patch|gitignore|dockerfile|makefile)$/.test(n) || ['makefile', 'dockerfile', 'readme', 'license'].indexOf(n.split('/').pop()) >= 0
}

async function wbNormalizeParts(messages) {
  let changed = false
  for (const m of messages) {
    if (!m || !Array.isArray(m.content)) continue
    let here = false
    for (const p of m.content) {
      if (!p || typeof p !== 'object' || (p.type !== 'text' && (p.type !== 'image_url' || typeof p.image_url !== 'object'))) {
        here = true
        break
      }
    }
    if (here) {
      const out = []
      for (const p of m.content) {
        const n = await wbNormalizePartAsync(p)
        if (n) out.push(n)
      }
      m.content = out.length ? out : [{ type: 'text', text: ' ' }]
      changed = true
    }
    // WorkBuddy rejects empty text blocks (11151). Literal strings remain caller data.
    for (const p of m.content) {
      if (p.type === 'text' && (p.text == null || p.text === '')) {
        p.text = ' '
        changed = true
      }
    }
  }
  return changed
}

async function wbNormalizePartAsync(p) {
  if (typeof p === 'string') return { type: 'text', text: p }
  if (!p || typeof p !== 'object') return null
  if (p.type === 'text') return p
  if (p.type === 'input_text' || p.type === 'output_text') return { type: 'text', text: typeof p.text === 'string' ? p.text : '' }
  if (['input_image', 'image_url', 'image'].includes(p.type)) return wbInlineImage(p)
  if (p.type === 'file' || p.type === 'input_file' || p.type === 'document') {
    const file = p.file && typeof p.file === 'object' ? p.file : p
    const name = String(file.filename || file.name || '')
    const mime = String(file.media_type || file.mime_type || file.type || '')
    const meta = []
    if (name) meta.push(name)
    if (mime) meta.push(mime)
    const raw = typeof file.file_data === 'string' ? file.file_data : typeof file.data === 'string' && /^data:/.test(file.data) ? file.data : ''
    if (raw && wbIsTextFile(mime, name)) {
      const b64 = raw.indexOf(',') >= 0 ? raw.slice(raw.indexOf(',') + 1) : raw
      meta.push(wbFormatByteSize(wbBase64ByteLength(b64)))
      try {
        const decoded = await kettu.call('encoding.base64Decode', { data: b64, output: 'utf8' })
        const text = decoded && decoded.text !== undefined ? decoded.text : ''
        return { type: 'text', text: '[attachment: ' + meta.join(', ') + ']\n' + text.slice(0, 65536) }
      } catch (e) {
        return { type: 'text', text: '[attachment: ' + meta.join(', ') + ']' }
      }
    }
    if (raw) meta.push(wbFormatByteSize(wbBase64ByteLength(raw)))
    if (file.file_id) meta.push('file_id=' + file.file_id)
    if (file.url) meta.push(String(file.url))
    if (!meta.length) meta.push(String(p.type || 'file'))
    return { type: 'text', text: '[attachment: ' + meta.join(', ') + ']' }
  }
  if (p.type === 'input_audio' || p.type === 'audio') {
    const a = p.input_audio && typeof p.input_audio === 'object' ? p.input_audio : p.audio && typeof p.audio === 'object' ? p.audio : p
    const meta = ['audio']
    if (typeof a.format === 'string' && a.format.trim()) meta.push(a.format.trim())
    if (typeof a.data === 'string' && a.data) meta.push(wbFormatByteSize(wbBase64ByteLength(a.data)))
    return { type: 'text', text: '[attachment: ' + meta.join(', ') + ']' }
  }
  return { type: 'text', text: '[unsupported content: ' + (typeof p.type === 'string' && p.type ? p.type : 'unknown') + ']' }
}

function wbReasoningOf(m) {
  if (typeof m.reasoning_content === 'string' && m.reasoning_content) return m.reasoning_content
  if (Array.isArray(m.reasoning_details)) {
    const text = m.reasoning_details.map((d) => (d && typeof d.text === 'string' ? d.text : d && typeof d.summary === 'string' ? d.summary : '')).join('')
    if (text) return text
  }
  return ''
}

/** @param {Record<string, any>} chat */
function wbThinkingDisabled(chat) {
  return chat.reasoning_effort === 'none' || chat.reasoning?.effort === 'none' || chat.enable_thinking === false || chat.thinking?.type === 'disabled'
}

/** @param {{model: string, messages: Record<string, any>[]} & Record<string, any>} chat */
function wbAsReasoning(chat) {
  const { messages } = chat
  const deepseek = /^deepseek/i.test(chat.model)
  const disabled = wbThinkingDisabled(chat)
  // Pair a known, active effort with its switch. Never invent a reasoning level.
  if (deepseek && !disabled && chat.thinking === undefined && WB_EFFORT_ORDER.includes(chat.reasoning_effort ?? chat.reasoning?.effort)) {
    chat.thinking = { type: 'enabled' }
  }
  // Hub's DeepSeek history rule (11155) also applies to traces from earlier turns.
  const backfill = deepseek && (!disabled || messages.some(m =>
    m.role === 'assistant' && (m.reasoning_content !== undefined || (typeof m.reasoning === 'string' && m.reasoning) || wbReasoningOf(m))))
  for (const m of messages) {
    if (m.role !== 'assistant') continue
    const text = wbReasoningOf(m)
    const legacy = typeof m.reasoning === 'string' ? m.reasoning : ''
    if (backfill) {
      if (typeof m.reasoning_content !== 'string') m.reasoning_content = text || legacy
      if (!legacy) m.reasoning = text || ' '
    } else {
      if (text && !legacy) m.reasoning = text
      delete m.reasoning_content
    }
    delete m.reasoning_details
  }
}

function wbCallTextModel(id) {
  return /^kimi-k3\.1-pro(?:-|$)/i.test(String(id === undefined ? '' : id))
}

function wbEmptyContent(c) {
  if (c === null || c === undefined || c === '') return true
  return Array.isArray(c) && c.every((p) => p && p.type === 'text' && !p.text)
}

function wbCallText(b) {
  if (!wbCallTextModel(b.model)) return false
  let changed = false
  for (const m of b.messages || []) {
    if (!m || m.role !== 'assistant' || !Array.isArray(m.tool_calls) || !m.tool_calls.length || !wbEmptyContent(m.content)) continue
    m.content = WB_CALL_TEXT
    changed = true
  }
  return changed
}

// Hub's 11153 repair applies only to tool → user. Learn from an explicit
// refusal and wait for the caller's next request on the same login and model.
const wbAfterTools = new Set()
function wbAfterToolsBoundary(chat, account, refused) {
  const messages = chat.messages
  let i = messages.length
  while (i && messages[i - 1].role === 'user') i--
  if (i === messages.length || messages[i - 1]?.role !== 'tool') return
  const key = wbLoginKey(account) + '|' + chat.model
  if (refused) {
    wbAfterTools.add(key)
    if (wbAfterTools.size > 256) wbAfterTools.delete(wbAfterTools.values().next().value)
  } else if (wbAfterTools.has(key)) messages.splice(i, 0, { role: 'assistant', content: '' })
}

async function wbSystemOn(b) {
  if (!Array.isArray(b.messages) || !b.messages.length) return false
  let changed = await wbNormalizeParts(b.messages)
  if (b.stop !== undefined) {
    const stops = (Array.isArray(b.stop) ? b.stop : [b.stop]).filter(Boolean)
    if (stops.length) b.stop = stops
    else delete b.stop
    changed = true
  }
  if (b.max_completion_tokens !== undefined) {
    if (b.max_tokens === undefined) b.max_tokens = b.max_completion_tokens
    delete b.max_completion_tokens
    changed = true
  }
  for (const m of b.messages) {
    if (m && m.role === 'developer') {
      m.role = 'system'
      changed = true
    }
  }
  if (wbCallText(b)) changed = true
  if (b.messages[0] && b.messages[0].role === 'system') return changed
  b.messages.unshift({ role: 'system', content: WB_DEFAULT_SYSTEM })
  return true
}

// Hub v2.9.8 CodexIntroFingerprintTests. Only the fixed opening of leading
// instructions qualifies, including developer messages already mapped to system.
/** @param {{role: string, content: string | {type: string, text?: string}[] | null}[]} messages */
function wbNormalizeCodexIntro(messages) {
  const intro = /^(\s*)(?:You are a helpful AI assistant\.\s+)?(?:You are a coding agent running in the Codex CLI(?: tool)?, a terminal-based coding assistant\.(\s+|$))+/
  for (const m of messages) {
    if (m.role !== 'system') break
    const part = Array.isArray(m.content) && m.content.find(p => p.type === 'text' && typeof p.text === 'string' && p.text.trim())
    const text = part ? part.text : m.content
    if (typeof text !== 'string') continue
    const normalized = text.replace(intro, '$1You are a helpful AI assistant.$2')
    if (part) part.text = normalized
    else m.content = normalized
  }
}

// ---- tool schema fitting (fitSchema / fitShape / objectRoot / typeUnions / fitTools) ----

// WorkBuddy's Go validator uses RE2. Leave quoted literals and escaped
// backslashes alone, and never run a caller-supplied regexp in QuickJS.
function wbSchemaPattern(pattern) {
  if (typeof pattern !== 'string') return undefined
  let unsupported = false, inClass = false
  const tokens = /\\Q[\s\S]*?(?:\\E|$)|\\u[dD][89aAbB][\da-fA-F]{2}\\u[dD][c-fC-F][\da-fA-F]{2}|\\u[\da-fA-F]{4}|\\0(?!\d)|\\[\s\S]|[\ud800-\udbff][\udc00-\udfff]|[\ud800-\udfff]|\[\^?\]?|\]|\(\?(?:[=!>(#x]|<[=!]|P=)/g
  const normalized = pattern.replace(tokens, (part, i) => {
    if (part.startsWith('\\Q')) return part
    if (part[0] === '[') inClass = true
    else if (part === ']') inClass = false
    else if (!inClass && (part[0] === '(' || /^\\[1-9GZRhK]/.test(part) || (part === '\\k' && pattern[i + 2] === '<'))) unsupported = true
    if (part === '\\0' && !/\d/.test(pattern[i + 2])) return '\\u0000'
    if (part.startsWith('\\u') && part.length === 6) return '\\x{' + part.slice(2) + '}'
    if (part.startsWith('\\u') && part.length === 12) {
      const point = 0x10000 + (parseInt(part.slice(2, 6), 16) - 0xd800) * 1024 + parseInt(part.slice(8), 16) - 0xdc00
      return '\\x{' + point.toString(16).toUpperCase() + '}'
    }
    if (part.length === 1 && part.charCodeAt(0) >= 0xd800) return '\\x{' + part.charCodeAt(0).toString(16).toUpperCase() + '}'
    return part
  })
  return unsupported ? undefined : normalized
}

function wbFitSchema(s, depth) {
  let changed = false
  if (s.pattern !== undefined) {
    const pattern = !depth && s.pattern === '^[^\\uD800-\\uDFFF]*$' ? undefined : wbSchemaPattern(s.pattern)
    if (pattern !== s.pattern) {
      if (pattern == null) delete s.pattern
      else s.pattern = pattern
      changed = true
    }
  }
  if (Array.isArray(s.items)) {
    const list = s.items.filter(wbMessagesObject)
    s.items = list.length === 0 ? {} : list.length === 1 ? list[0] : { anyOf: list }
    delete s.additionalItems
    changed = true
  }
  for (const k of WB_SCHEMA_NUMBERS) {
    if (s[k] === undefined || Number.isFinite(s[k])) continue
    if (typeof s[k] === 'string' && s[k].trim() && Number.isFinite(Number(s[k]))) s[k] = Number(s[k])
    else delete s[k]
    changed = true
  }
  for (const k of WB_SCHEMA_FLAGS) {
    const v = s[k]
    if (v === undefined || typeof v === 'boolean' || (k === 'additionalProperties' && wbMessagesObject(v))) continue
    if (typeof v === 'string' && /^(?:true|false)$/i.test(v.trim())) s[k] = v.trim().toLowerCase() === 'true'
    else delete s[k]
    changed = true
  }
  for (const key of ['description', 'title', 'format', 'items']) {
    if (s[key] === null) { delete s[key]; changed = true }
  }
  return changed
}

function wbValueType(v) {
  if (v === null) return 'null'
  if (Array.isArray(v)) return 'array'
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number'
  return typeof v
}

function wbFitEnum(s) {
  if (!Object.prototype.hasOwnProperty.call(s, 'enum')) return false
  if (!Array.isArray(s.enum) || s.enum.length === 0) {
    delete s.enum
    return true
  }
  const listed = Array.isArray(s.type) ? s.type : typeof s.type === 'string' ? [s.type] : []
  if (listed.filter((t) => t !== 'null').length === 1) return false
  const byType = new Map()
  for (const v of s.enum) {
    const t = wbValueType(v)
    if (!byType.has(t)) byType.set(t, [])
    byType.get(t).push(v)
  }
  if (byType.has('integer') && byType.has('number')) {
    byType.get('number').push.apply(byType.get('number'), byType.get('integer'))
    byType.delete('integer')
  }
  const hasNull = byType.delete('null')
  if (byType.size <= 1) {
    const t = byType.size ? [...byType.keys()][0] : undefined
    const want = t === undefined ? 'null' : hasNull ? [t, 'null'] : t
    if (JSON.stringify(want) === JSON.stringify(s.type)) return false
    s.type = want
    return true
  }
  const split = [...byType].map(([t, vs]) => ({ type: t, enum: vs }))
  if (hasNull) split.push({ type: 'null' })
  delete s.enum
  delete s.type
  if (Array.isArray(s.anyOf)) s.allOf = (Array.isArray(s.allOf) ? s.allOf : []).concat([{ anyOf: split }])
  else s.anyOf = split
  return true
}

function wbSubSchema(v, key) {
  if (typeof v !== 'boolean') return v
  if (WB_BOOL_OK.indexOf(key) >= 0) return v
  return v ? {} : { not: {} }
}

function wbFitShape(s, depth = 0) {
  if (!s || typeof s !== 'object' || Array.isArray(s) || depth > 64) return false
  for (const key of ['$ref', '$dynamicRef', '$recursiveRef']) {
    if (s[key] != null && (typeof s[key] !== 'string' || !s[key].startsWith('#'))) wbInvalidContent('Only local tool schema references are supported')
  }
  let changed = wbFitSchema(s, depth)
  if (Object.prototype.hasOwnProperty.call(s, 'type')) {
    const list = (Array.isArray(s.type) ? s.type : [s.type]).map(t => typeof t === 'string' ? t.toLowerCase() : '').map(t => WB_SCHEMA_TYPES[t] || t).filter(t => WB_TYPES.includes(t))
    const uniq = [...new Set(list)]
    const want = uniq.length === 0 ? undefined : uniq.length === 1 ? uniq[0] : uniq
    // Same comparison as JSON.stringify(want) !== JSON.stringify(s.type) without building
    // two strings for every schema node (tool schemas can hold thousands of them).
    const cur = s.type
    const same =
      want === undefined
        ? cur === undefined
        : typeof want === 'string'
          ? cur === want
          : Array.isArray(cur) && cur.length === want.length && want.every((t, i) => cur[i] === t)
    if (!same) {
      if (want === undefined) delete s.type
      else s.type = want
      changed = true
    }
  }
  if (Object.prototype.hasOwnProperty.call(s, 'required') && !Array.isArray(s.required)) {
    delete s.required
    changed = true
  } else if (Array.isArray(s.required) && s.required.some((k) => typeof k !== 'string')) {
    s.required = s.required.filter((k) => typeof k === 'string')
    changed = true
  }
  if (wbFitEnum(s)) changed = true
  for (const k of WB_SUB_ONE) {
    if (!Object.prototype.hasOwnProperty.call(s, k)) continue
    const v = wbSubSchema(s[k], k)
    if (v !== s[k]) {
      s[k] = v
      changed = true
    }
    if (wbFitShape(v, depth + 1)) changed = true
  }
  for (const k of WB_SUB_LIST) {
    if (!Array.isArray(s[k])) continue
    s[k].forEach((v0, i) => {
      const v = wbSubSchema(v0, k)
      if (v !== v0) {
        s[k][i] = v
        changed = true
      }
      if (wbFitShape(v, depth + 1)) changed = true
    })
  }
  for (const k of WB_SUB_MAP) {
    const m = s[k]
    if (!m || typeof m !== 'object' || Array.isArray(m)) continue
    for (const name of Object.keys(m)) {
      const v0 = m[name]
      const v = wbSubSchema(v0, k)
      if (v !== v0) {
        m[name] = v
        changed = true
      }
      if (wbFitShape(v, depth + 1)) changed = true
    }
  }
  return changed
}

function wbLocalRef(root, s) {
  const ref = s && s.$ref
  if (typeof ref !== 'string' || ref.indexOf('#/') !== 0) return s
  let at = root
  for (const raw of ref.slice(2).split('/')) {
    const k = raw.replace(/~1/g, '/').replace(/~0/g, '~')
    at = at && typeof at === 'object' && Object.prototype.hasOwnProperty.call(at, k) ? at[k] : undefined
  }
  return at && typeof at === 'object' && !Array.isArray(at) ? at : s
}

// Expand only schema positions, never examples or parameter values. Keep
// unresolved or recursive schemas intact so no constraints silently vanish.
function wbInlineToolSchema(root, budget) {
  const active = new Set(), costs = new Map()
  let incomplete = false
  function visit(node, depth) {
    if (incomplete || !wbMessagesObject(node)) return node
    if (depth > 32 || --budget.nodes < 0 || active.has(node)) { incomplete = true; return node }
    active.add(node)
    const out = { ...node }
    if (!depth) { delete out.$defs; delete out.definitions }
    for (const k of WB_SUB_ONE) if (wbMessagesObject(out[k])) out[k] = visit(out[k], depth + 1)
    for (const k of WB_SUB_LIST) if (Array.isArray(out[k])) out[k] = out[k].map(v => visit(v, depth + 1))
    for (const k of WB_SUB_MAP) {
      if (!wbMessagesObject(out[k])) continue
      out[k] = { ...out[k] }
      for (const key of Object.keys(out[k])) out[k][key] = visit(out[k][key], depth + 1)
    }
    let result = out
    if (node.$ref != null) {
      const target = wbLocalRef(root, node)
      if (!costs.has(target)) costs.set(target, wbForwardBytes(JSON.stringify(target)))
      budget.bytes -= costs.get(target)
      if (target === node || budget.bytes < 0) incomplete = true
      else {
        delete out.$ref
        result = { ...visit(target, depth + 1), ...out }
      }
    }
    active.delete(node)
    return result
  }
  const expanded = visit(root, 0)
  return incomplete ? root : expanded
}

function wbObjectRoot(ps, root, depth) {
  const d = depth === undefined ? 0 : depth
  const r = root === undefined ? ps : root
  const unions = ['allOf', 'anyOf', 'oneOf'].filter((k) => Array.isArray(ps[k]))
  if (ps.type === 'object' && !unions.length) return false
  const props = ps.properties && typeof ps.properties === 'object' && !Array.isArray(ps.properties) ? ps.properties : {}
  const required = Array.isArray(ps.required) ? [...ps.required] : []
  for (const b0 of ps.allOf || []) {
    const b = wbLocalRef(r, b0)
    if (!b || typeof b !== 'object') continue
    if (d < 8 && ['allOf', 'anyOf', 'oneOf'].some((k) => Array.isArray(b[k]))) wbObjectRoot(b, r, d + 1)
    for (const [k, v] of Object.entries(b.properties || {})) if (!(k in props)) props[k] = v
    if (Array.isArray(b.required)) required.push.apply(required, b.required)
  }
  const branches = []
  for (const key of ['anyOf', 'oneOf']) {
    for (const b0 of ps[key] || []) {
      const b = wbLocalRef(r, b0)
      if (!b || typeof b !== 'object') continue
      if (d < 8 && ['allOf', 'anyOf', 'oneOf'].some((k) => Array.isArray(b[k]))) wbObjectRoot(b, r, d + 1)
      if (b.type !== 'object' && !b.properties) continue
      branches.push(b)
    }
  }
  const from = new Map()
  for (const b of branches) {
    for (const [k, v] of Object.entries(b.properties || {})) {
      if (k in props) continue
      const seen = from.get(k) || []
      if (!seen.some((x) => JSON.stringify(x) === JSON.stringify(v))) seen.push(v)
      from.set(k, seen)
    }
  }
  for (const [k, list] of from) props[k] = list.length === 1 ? list[0] : { anyOf: list }
  if (branches.length) {
    for (const k of Object.keys(branches[0].properties || {})) {
      if (branches.every((b) => Array.isArray(b.required) && b.required.indexOf(k) >= 0)) required.push(k)
    }
  }
  for (const k of unions) delete ps[k]
  ps.type = 'object'
  ps.properties = props
  const req = [...new Set(required)].filter((k) => typeof k === 'string' && k in props)
  if (req.length) ps.required = req
  else delete ps.required
  return true
}

function wbObjectBranch(root, b, seen) {
  const s = seen || []
  if (!b || typeof b !== 'object' || Array.isArray(b)) return false
  if (Object.prototype.hasOwnProperty.call(b, 'type')) return b.type === 'object'
  if (typeof b.$ref !== 'string' || s.indexOf(b.$ref) >= 0 || s.length > 16) return false
  const t = wbLocalRef(root, b)
  return t !== b && wbObjectBranch(root, t, s.concat([b.$ref]))
}

function wbTypeUnions(s, root, depth) {
  const d = depth === undefined ? 0 : depth
  const r = root === undefined ? s : root
  if (!s || typeof s !== 'object' || Array.isArray(s) || d > 64) return false
  let changed = false
  if (!Object.prototype.hasOwnProperty.call(s, 'type') && Array.isArray(s.oneOf) && s.oneOf.length && s.oneOf.every((b) => wbObjectBranch(r, b))) {
    s.type = 'object'
    changed = true
  }
  for (const k of WB_SUB_ONE) if (wbTypeUnions(s[k], r, d + 1)) changed = true
  for (const k of WB_SUB_LIST) for (const v of Array.isArray(s[k]) ? s[k] : []) if (wbTypeUnions(v, r, d + 1)) changed = true
  for (const k of WB_SUB_MAP) {
    const m = s[k]
    if (!m || typeof m !== 'object' || Array.isArray(m)) continue
    for (const v of Object.values(m)) if (wbTypeUnions(v, r, d + 1)) changed = true
  }
  return changed
}

function wbSafeName(name, taken) {
  const base = String(name || 'tool').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64) || 'tool'
  let candidate = base
  let i = taken.get(base) || 1
  while (taken.has(candidate)) {
    const suffix = '_' + i++
    candidate = base.slice(0, 64 - suffix.length) + suffix
  }
  taken.set(base, i)
  if (candidate !== base) taken.set(candidate, 1)
  return candidate
}

function wbFitTools(b) {
  const names = new Map()
  if (!Array.isArray(b.tools) || !b.tools.length) return { changed: false, names: names }
  let changed = false
  const taken = new Map()
  for (const t of b.tools) {
    const n = t && t.function && t.function.name
    if (typeof n === 'string' && WB_NAME_OK.test(n)) taken.set(n, 1)
  }
  const theirs = new Map()
  const choice = b.tool_choice?.function
  let budget
  for (const t of b.tools) {
    const fn = t && (t.type === 'function' || t.function) ? t.function : null
    if (!fn || typeof fn !== 'object') continue
    // A named choice must stay distinct from the three string modes on the wire.
    const reserved = fn.name === choice?.name && /^(auto|none|required)$/i.test(fn.name)
    if (typeof fn.name === 'string' && (reserved || !WB_NAME_OK.test(fn.name))) {
      const safe = wbSafeName(fn.name, taken)
      names.set(safe, fn.name)
      theirs.set(fn.name, safe)
      fn.name = safe
      changed = true
    }
    if (!wbMessagesObject(fn.parameters)) {
      fn.parameters = { type: 'object', properties: {} }
      changed = true
      continue
    }
    if (fn.parameters.$defs || fn.parameters.definitions || JSON.stringify(fn.parameters).includes('"$ref"')) {
      if (!budget) budget = { nodes: 10000, bytes: WB_FORWARD_MAX_BODY - wbForwardBytes(JSON.stringify(b)) }
      const expanded = wbInlineToolSchema(fn.parameters, budget)
      if (expanded !== fn.parameters) { fn.parameters = expanded; changed = true }
    }
    if (wbFitShape(fn.parameters)) changed = true
    if (wbTypeUnions(fn.parameters)) changed = true
    if (wbObjectRoot(fn.parameters)) changed = true
  }
  if (theirs.size && Array.isArray(b.messages)) {
    for (const m of b.messages) {
      if (!m || typeof m !== 'object') continue
      for (const c of Array.isArray(m.tool_calls) ? m.tool_calls : []) {
        if (c && c.function && theirs.has(c.function.name)) c.function.name = theirs.get(c.function.name)
      }
      if (m.role === 'tool' && theirs.has(m.name)) m.name = theirs.get(m.name)
    }
  }
  if (choice && theirs.has(choice.name)) choice.name = theirs.get(choice.name)
  return { changed: changed, names: names }
}

// ---- default reasoning effort ----

function wbNamesEffort(chat) {
  return !!(chat && typeof chat === 'object' && (chat.reasoning_effort !== undefined || (chat.reasoning && typeof chat.reasoning === 'object' && chat.reasoning.effort)))
}

// A chat whose output budget is 1024 tokens or less gets no default effort: short asks
// (titles, classifications) would otherwise spend the whole budget on reasoning (magpie SMALL_BUDGET).
const WB_SMALL_BUDGET = 1024

function wbWithDefaultEffort(chat, catalog) {
  if (!catalog || !Array.isArray(catalog) || !chat || typeof chat.model !== 'string') return false
  if (wbNamesEffort(chat) || wbThinkingDisabled(chat)) return false
  const limit = chat.max_tokens !== undefined ? chat.max_tokens : chat.max_completion_tokens
  if (typeof limit === 'number' && limit > 0 && limit <= WB_SMALL_BUDGET) return false
  const item = catalog.find((m) => m && m.id === chat.model)
  if (!item || !item.reasoning || !item.defaultEffort) return false
  chat.reasoning_effort = item.defaultEffort
  return true
}

function wbInputCache(usage) {
  if (!usage || typeof usage !== 'object') return undefined
  const values = [(usage.prompt_tokens_details || {}).cached_tokens, usage.prompt_cache_hit_tokens, usage.cache_read_input_tokens, usage.cached_tokens, (usage.input_tokens_details || {}).cached_tokens, usage.cacheReadInputTokens].filter((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0)
  return values.find((n) => n > 0) ?? (values.length ? 0 : undefined)
}

function wbSseLines(state, data, done, maxRest) {
  let text = String(data || '')
  if (text) {
    if (!state.started && text[0] === '\ufeff') text = text.slice(1)
    state.started = true
    if (state.cr && text[0] === '\n') text = text.slice(1)
    state.cr = text.endsWith('\r')
    if (text.includes('\r')) text = text.replace(/\r\n?/g, '\n')
  }
  if (done && (text || state.rest) && !text.endsWith('\n')) text += '\n'
  const cut = text.lastIndexOf('\n')
  if (cut < 0) {
    state.rest += text
    if (maxRest && state.rest.length > maxRest) throw wbErr('WorkBuddy 流事件过大')
    return []
  }
  const block = state.rest ? state.rest + text.slice(0, cut + 1) : text.slice(0, cut + 1)
  state.rest = text.slice(cut + 1)
  if (maxRest && state.rest.length > maxRest) throw wbErr('WorkBuddy 流事件过大')
  const lines = block.split('\n')
  lines.pop()
  return lines
}

/** Incremental OpenAI SSE transcript join state (for stream:false requests). */
function wbJoinState() {
  return { content: '', reasoning: '', finish: '', usage: null, created: 0, toolCalls: new Map() }
}

function wbJoinChunk(state, chunk) {
  if (!chunk || typeof chunk !== 'object' || Array.isArray(chunk)) return
  if (chunk.created) state.created = chunk.created
  for (const choice of chunk.choices || []) {
    if (choice.finish_reason) state.finish = choice.finish_reason
    const delta = choice.delta || choice.message || {}
    if (delta.content) state.content += delta.content
    if (delta.reasoning_content) state.reasoning += delta.reasoning_content
    if (delta.refusal) state.refusal = (state.refusal || '') + delta.refusal
  }
}

function wbJoinFinish(state, model, ids) {
  const message = { role: 'assistant', content: state.content }
  if (state.reasoning) message.reasoning_content = state.reasoning
  if (state.refusal) message.refusal = state.refusal
  if (state.toolCalls.size) message.tool_calls = [...state.toolCalls.entries()].sort((a, b) => a[0] - b[0]).map(([, call]) => call)
  return {
    id: 'chatcmpl-' + String(ids && ids.messageId ? ids.messageId : ''),
    object: 'chat.completion',
    created: state.created || Math.floor(Date.now() / 1000),
    model: model,
    choices: [{ index: 0, message: message, finish_reason: state.finish }],
    ...(state.usage ? { usage: state.usage } : {}),
  }
}

// Parse complete SSE events. The host decodes UTF-8, but reads can split
// CRLF, JSON escapes, tool arguments and even the final [DONE] marker.
function* wbChatEvents(state, data, done) {
  const max = 1024 * 1024
  const lines = wbSseLines(state, data, done, max)
  if (done) lines.push('')
  for (const line of lines) {
    if (!line) {
      const payload = (state.payload || '').trim(), error = state.event === 'error'
      state.payload = state.event = ''
      if (wbTextOverLimit(payload, max)) throw wbErr('WorkBuddy 流事件过大')
      if (payload || error) yield { payload, error }
    } else if (line.startsWith('event:')) state.event = line.slice(6).trim()
    else if (line.startsWith('data:')) {
      state.payload = (state.payload ? state.payload + '\n' : '') + line.slice(5)
      if (state.payload.length > max) throw wbErr('WorkBuddy 流事件过大')
    }
  }
}

// Counters are cumulative snapshots, including the optional usage-only tail.
function wbChatUsage(state, chunk) {
  if (wbMessagesObject(chunk.usage)) {
    const usage = state.usage || (state.usage = {})
    for (const key of ['prompt_tokens', 'completion_tokens', 'total_tokens', 'prompt_cache_write_tokens']) {
      const n = chunk.usage[key]
      if (Number.isSafeInteger(n) && n >= 0) usage[key] = Math.max(usage[key] || 0, n)
    }
    const cached = wbInputCache(chunk.usage)
    if (cached !== undefined) usage.cached_tokens = Math.max(usage.cached_tokens || 0, cached)
  }
  wbStreamCredits(state, chunk)
}

function wbStreamCredits(state, chunk) {
  for (const source of [chunk, chunk.usage || {}]) {
    for (const key of ['credits_consumed', 'credits_used', 'credit_cost', 'credit', 'credits']) {
      const n = source[key]
      if (Number.isFinite(n) && n >= 0) state.credits = Math.max(state.credits || 0, n)
    }
  }
}

function wbStreamFailed(chunk) {
  const code = wbResponseCode(chunk)
  return chunk?.error || chunk?.type === 'error' || (code && code !== '0') || (chunk?.status >= 400 && chunk?.status < 600)
}

function wbStreamError(state, chunk) {
  const code = wbChatErrorCode(chunk)
  const reported = Number(chunk?.error?.status || chunk?.status)
  const status = reported >= 400 && reported < 600 ? reported : ['429', '6004', '14017', '14018'].includes(code) ? 429
    : code === '11128' ? 400 : code === '11140' ? 403 : code === '12153' || wbRevokedResponse({}, JSON.stringify(chunk)) ? 401 : 502
  if (status >= 400 && status < 500) {
    const retry = chunk.retry_after ?? chunk.error?.retry_after
    const headers = Number.isSafeInteger(retry) && retry > 0 ? { 'retry-after': String(retry) } : {}
    state.refusal = wbRouteRefusal(status, headers, JSON.stringify({ ...chunk, code }))
  }
  const numeric = /^\d{3,6}$/.test(code)
  const streamCode = numeric ? code : status === 429 ? '429' : 'upstream_error'
  throw wbErr('WorkBuddy 返回流内错误' + (streamCode === 'upstream_error' ? '' : '（code ' + streamCode + '）'), { streamCode })
}

async function wbStreamRefusal(refusal, account, model, live) {
  if (!refusal) return
  if (refusal.scope !== 'request') await wbRouteBlock(account, model, refusal).catch(() => {})
  const routing = live?.routing
  if (routing) {
    const attempts = (routing.attempts || []).slice()
    if (!attempts.length) attempts.push({ account: account.name || account.id, status: 200, durationMs: wbLiveElapsedMs(live) })
    const last = attempts.length - 1
    attempts[last] = { ...attempts[last], reason: refusal.reason, until: refusal.until }
    wbLiveUpdate(live, { routing: { ...routing, attempts } }, account)
  }
}

// Keep the public Chat envelope. Never relay unrelated upstream metadata,
// private messages, or an unchecked second copy of a tool call.
function wbChatWireChunk(chunk, choice, delta, inlineUsage) {
  const { id, object, created, model } = chunk
  const out = { id, object, created, model, choices: [{ index: choice.index, delta, finish_reason: choice.finish_reason }] }
  if (inlineUsage && wbMessagesObject(chunk.usage)) {
    out.usage = {}
    for (const [key, value] of Object.entries(chunk.usage)) {
      if (['prompt_tokens', 'completion_tokens', 'total_tokens', 'cached_tokens', 'prompt_cache_hit_tokens', 'prompt_cache_write_tokens'].includes(key) &&
          Number.isSafeInteger(value) && value >= 0) out.usage[key] = value
      if (key === 'prompt_tokens_details' && Number.isSafeInteger(value?.cached_tokens)) out.usage[key] = { cached_tokens: value.cached_tokens }
    }
  }
  return 'data: ' + JSON.stringify(out) + '\n\n'
}

function wbForwardSse(state, data, done, packets) {
  let wire = ''
  const tools = state.tools
  for (const { payload, error } of wbChatEvents(state, data, done)) {
    if (state.done) throw wbErr('WorkBuddy 流终止后仍有数据')
    if (payload === '[DONE]' && !error) {
      state.done = true
      state.terminal = true
      continue
    }
    const chunk = wbJsonParse(payload).value
    if (error && !wbMessagesObject(chunk)) wbStreamError(state, {})
    if (!wbMessagesObject(chunk)) throw wbErr('WorkBuddy 返回无效的流事件')
    wbChatUsage(state, chunk)
    if (error || wbStreamFailed(chunk)) wbStreamError(state, chunk)
    if (chunk.choices != null && !Array.isArray(chunk.choices)) throw wbErr('WorkBuddy 返回无效的回答')
    if (!state.id && (tools.includeUsage || chunk.id)) state.id = tools.includeUsage || !wbCredential(chunk.id) ? 'chatcmpl-' + tools.messageId : chunk.id
    if (state.id) chunk.id = state.id
    if (chunk.model !== undefined) chunk.model = state.model
    if (chunk.object !== undefined) chunk.object = 'chat.completion.chunk'
    if (!Number.isSafeInteger(chunk.created)) delete chunk.created
    if (chunk.choices?.length > 1) throw wbErr('WorkBuddy 返回多个回答')
    const choice = chunk.choices?.[0]
    if (chunk.choices?.length && (!wbMessagesObject(choice) || (choice.index ?? 0) !== 0)) throw wbErr('WorkBuddy 返回无效的回答序号')
    const delta = choice?.delta ?? choice?.message ?? {}
    if (!wbMessagesObject(delta) || (delta.role != null && delta.role !== 'assistant') ||
        (delta.content != null && typeof delta.content !== 'string') ||
        (delta.refusal != null && typeof delta.refusal !== 'string')) throw wbErr('WorkBuddy 返回无效的回答内容')
    const finish = choice?.finish_reason
    if (finish != null && !['', 'stop', 'length', 'content_filter', 'function_call', 'tool_calls'].includes(finish)) {
      const reason = typeof finish === 'string' && finish.trim().toLowerCase()
      const known = ['abort', 'aborted', 'error', 'network_error'].includes(reason)
      throw wbErr('WorkBuddy 流异常结束' + (known ? ' (' + reason + ')' : ''), { streamCode: known ? reason : 'upstream_error' })
    }
    // A usage tail can carry the same empty placeholders as regular deltas.
    if (chunk.usage && !finish) {
      for (const key of ['content', 'reasoning_content', 'refusal']) if (delta[key] == null || delta[key] === '') delete delta[key]
      if (Array.isArray(delta.tool_calls) && !delta.tool_calls.length) delete delta.tool_calls
      if (wbMessagesObject(delta.function_call) && !delta.function_call.name && !delta.function_call.arguments) delete delta.function_call
    }
    if (!finish && !Object.keys(delta).length) {
      if (chunk.usage) state.usageTail = true
      continue
    }
    if (state.finish) throw wbErr('WorkBuddy 流结束后仍有回答')
    wbReplyContent(state, delta, finish)
    wbReplyToolDeltas(tools, delta)
    for (const key of Object.keys(delta)) {
      if (!['role', 'content', 'tool_calls', 'refusal', 'reasoning_content'].includes(key)) delete delta[key]
    }
    if (delta.content || delta.refusal) state.text = true
    if (finish) {
      if (finish === 'function_call' && !tools.legacy) throw wbErr('WorkBuddy 未返回工具调用')
      if (tools.calls.size && ['stop', 'function_call'].includes(finish)) choice.finish_reason = 'tool_calls'
      if ((choice.finish_reason === 'tool_calls') !== !!tools.calls.size) throw wbErr('WorkBuddy 工具调用未正常结束')
      state.finish = choice.finish_reason
      state.terminal = true
    } else if (finish === '') choice.finish_reason = null
    if (!finish && !Object.keys(delta).length) continue
    if (state.join) wbJoinChunk(state.join, chunk)
    if (packets) packets.push(chunk)
    if (state.streaming) {
      // A finish may also contain counters that the next frame repeats.
      // Preserve a lone in-band snapshot only for existing pass-through clients.
      if (chunk.usage && !finish) state.usageTail = true
      if (finish) state.finalChunk = { chunk, choice, delta }
      else wire += wbChatWireChunk(chunk, choice, delta, false)
    }
  }
  if (!done) return wire
  if (!state.finish || !state.done || (!state.text && state.finish === 'stop')) throw wbErr('WorkBuddy 回答未完成（upstream EOF）')
  wbCompleteToolCalls(tools)
  if (state.streaming) {
    const { chunk, choice, delta } = state.finalChunk
    wire += wbChatWireChunk(chunk, choice, delta, tools.includeUsage == null && !state.usageTail)
  }
  const usage = state.usage
  if (usage) {
    if (usage.prompt_tokens != null && usage.completion_tokens != null) usage.total_tokens = Math.max(usage.total_tokens || 0, usage.prompt_tokens + usage.completion_tokens)
    if (usage.cached_tokens !== undefined) usage.prompt_tokens_details = { cached_tokens: usage.cached_tokens }
    if (state.join) state.join.usage = usage
    if (state.streaming && (tools.includeUsage || (state.usageTail && tools.includeUsage !== false))) {
      wire += 'data: ' + JSON.stringify({ id: state.id, object: 'chat.completion.chunk', created: state.finalChunk.chunk.created || Math.floor(Date.now() / 1000), model: state.model,
        choices: [{ index: 0, delta: {}, finish_reason: null }], usage }) + '\n\n'
    }
  }
  return state.streaming ? wire + 'data: [DONE]\n\n' : wire
}

// Split text into host-safe parts (<= 64 KB) without cutting a surrogate pair.
function wbForwardSplitParts(text) {
  const out = []
  for (let offset = 0; offset < text.length;) {
    let end = Math.min(text.length, offset + WB_FORWARD_PART)
    const last = text.charCodeAt(end - 1)
    if (end < text.length && last >= 0xd800 && last <= 0xdbff) end--
    out.push(text.slice(offset, end))
    offset = end
  }
  return out
}

async function wbForwardWrite(id, text) {
  // Leave room for JSON escaping in the host IPC limit, including tool arguments.
  for (const part of wbForwardSplitParts(text)) {
    if (await kettu.call('network.write', id, part) === false) throw wbErr('Response write refused')
  }
}

// Write the held final bytes and end the answer. The last write and network.finish
// are issued back to back (no awaited round trip between): the host writes the
// tail and ends the response in one turn, so a caller that stops at the terminator
// cannot close the handle before the finish is processed. The host forgets the
// response handle on close, and network.finish on a forgotten handle is logged as
// an error, so this window is exactly what we must avoid.
// Returns { writeError?, finishError? } so the caller can tell a missing delivery
// (write failed) from an ended finish handle (finish failed after delivery).
async function wbForwardWriteTailThenFinish(id, tail) {
  const parts = wbForwardSplitParts(tail || '')
  for (let i = 0; i < parts.length - 1; i++) {
    try { await wbForwardWrite(id, parts[i]) } catch (e) { return { writeError: e } }
  }
  if (!parts.length) {
    try {
      return await kettu.call('network.finish', id) === false ? { finishError: wbErr('Response finish refused') } : {}
    } catch (e) { return { finishError: e } }
  }
  const [wr, fr] = await Promise.allSettled([kettu.call('network.write', id, parts[parts.length - 1]), kettu.call('network.finish', id)])
  return {
    ...(wr.status === 'rejected' || wr.value === false ? { writeError: wr.reason || wbErr('Response write refused') } : {}),
    ...(fr.status === 'rejected' || fr.value === false ? { finishError: fr.reason || wbErr('Response finish refused') } : {}),
  }
}

function wbForwardHandleGone(message) {
  return /handle is unknown|what it stood for has ended|(?:other side|caller|connection|stream|handle).*(?:closed|ended|disconnected)/i.test(String(message || ''))
}

function wbForwardRespond(event, answer, account, messageId, site, model, live, bridge, tools) {
  const streaming = answer.more
  // Both modes start their answer before reading the body. Aggregating a slow
  // stream inside network.request used to exceed the listener's 30 s deadline.
  const pump = async () => {
    let size = 0, success = false, disconnected = false, ended = false, terminalWritten = false, heartbeat, failure = ''
    let firstByte = false
    const state = { rest: '', model, terminal: false, tools, streaming: streaming && !bridge,
      join: streaming || bridge ? null : wbJoinState() }
    if (state.join) state.join.toolCalls = tools.calls
    // Terminal bytes are held back instead of written the moment they arrive, so
    // the final write and network.finish can be issued back to back (see
    // wbForwardWriteTailThenFinish). A caller that stops at the terminator closes
    // the handle as soon as it reads it; finishing in the same host turn keeps us
    // from calling finish on a handle the host has already forgotten.
    let tail = ''
    const packets = bridge && []
    let writing = Promise.resolve()
    const write = (text) => {
      const sent = writing.then(() => wbForwardWrite(event.id, text))
      writing = sent.catch(() => {})
      return sent
    }
    // No disconnect event exists in this API. A write detects it even while an
    // upstream read waits. SSE comments / JSON whitespace do not change content.
    // A heartbeat write that fails after the terminator is held means the caller
    // already took the answer; that is not a failure and must not close upstream.
    const ping = async () => {
      if (ended || terminalWritten) return
      try {
        await write(streaming ? ': keep-alive\n\n' : ' ')
      } catch (e) {
        if (terminalWritten || success) return
        disconnected = true
        await kettu.call('network.close', answer.upstreamHandle).catch(() => {})
      }
      if (!ended && !disconnected && !terminalWritten) heartbeat = setTimeout(ping, 10000)
    }
    heartbeat = setTimeout(ping, 10000)
    try {
      for (;;) {
        const part = await wbReadChatPart(answer.upstreamHandle)
        if (disconnected) throw wbErr('调用方已断开连接')
        let data = part && part.data || ''
        const done = !!(part && part.done)
        if (!part) throw wbErr('WorkBuddy 返回无效的读取结果')
        if (!firstByte && data) {
          firstByte = true
          // First upstream bytes: tFirstByteMs is elapsed ms from the live row's startedAt.
          wbLiveUpdate(live, { tFirstByteMs: wbLiveElapsedMs(live) })
        }
        if (!streaming || bridge) {
          size += wbForwardBytes(data)
          if (size > WB_FORWARD_MAX_UPSTREAM) throw wbErr('WorkBuddy 的回答过大')
        }
        // An invalid batch must not advance the bridge's client-visible sequence.
        data = wbForwardSse(state, data, done, packets)
        if (state.streaming && state.terminal) terminalWritten = true
        let frames = ''
        if (bridge && (done || !state.terminal)) {
          for (const packet of packets) frames += bridge.chunk(packet)
          packets.length = 0
        }
        if (bridge && frames) {
          if (done) tail += frames
          else {
            try { await write(frames) }
            catch (e) { disconnected = true; throw e }
          }
        } else if (!bridge && streaming && data) {
          if (state.terminal || state.tools.calls.size) {
            // Never send an executable argument set or success terminator before
            // all its deltas have been validated.
            tail += data
            if (tail.length > WB_FORWARD_MAX_UPSTREAM) throw wbErr('WorkBuddy 工具响应过大')
          } else {
            try { await write(data) }
            catch (e) { disconnected = true; throw e }
          }
        }
        if (done) break
      }
      if (bridge || !streaming) {
        tail += bridge ? bridge.end(state.usage) : JSON.stringify(wbJoinFinish(state.join, model, { messageId: messageId }))
        terminalWritten = true
      }
      success = true
    } catch (e) {
      // Diagnostics contain a stage and scrubbed error, never request contents.
      wbForwardStats.lastError = disconnected ? 'response: Response write failed' : wbScrubText('response: ' + (e.message || String(e)), account)
      failure = wbForwardStats.lastError
      await kettu.call('network.close', answer.upstreamHandle).catch(() => {})
      // The held success terminator must never follow a validation failure.
      if (!disconnected) {
        const message = 'WorkBuddy 回答中断：' + wbScrubText(e.message, account)
        const error = wbErrorResponse(502, message, { type: 'upstream_error', code: e.streamCode || 502 }).body
        tail = bridge?.error(message, e.streamCode) || (streaming ? 'data: ' + error + '\n\n' : error)
      }
      await wbLog('模型转发中断（response）：' + wbForwardStats.lastError, 'error', account).catch(() => {})
    } finally {
      ended = true
      clearTimeout(heartbeat)
      await writing
      // A disconnected caller has already closed the response handle; the host has
      // forgotten it, so any network.finish on it would fail and be logged. Skip it.
      // Otherwise write the held tail and finish in one host turn.
      if (!disconnected) {
        const result = await wbForwardWriteTailThenFinish(event.id, tail)
        // A failed write means the answer was not delivered, so it is a failure even
        // though the upstream read finished. A failed finish after delivery (the host
        // already forgot the handle) must not turn a delivered answer into a failure.
        if (result.writeError) {
          if (success) { success = false; failure = 'response: Response write failed' }
        } else if (result.finishError && success && !wbForwardHandleGone(result.finishError.message || String(result.finishError))) {
          success = false
          failure = 'caller: Response finish failed'
        }
      }
      const facts = { usage: state.usage || {}, cacheObserved: true, site: site && site.id ? site.id : (site && site.site ? site.site : undefined) }
      await wbStreamRefusal(state.refusal, account, model, live)
      if (state.credits !== undefined) Object.assign(facts, { credits: state.credits, creditSource: 'upstream' })
      else if (success && live && !live.balanceAmbiguous && account.credits) {
        const latest = await wbLoadAccount(account.id).catch(() => null)
        const credits = wbLiveBalanceDelta(live, account, latest)
        if (credits !== undefined) Object.assign(facts, { credits: credits, creditSource: 'balance-delta' })
      }
      // End the record even if response/error logging failed.
      wbLiveEnd(live, 200, success ? '' : failure || 'Response interrupted', success ? 'complete' : 'response', account, facts)
      wbRouteSpeed(account, model, live, facts.usage, success).catch(() => {})
      if (success) wbForwardStats.finished++
      else { wbForwardCountFailure(live); wbForwardStats.lastError = failure || 'Response interrupted' }

    }
  }
  // network.write waits for this handler to return.
  setTimeout(() => pump().catch(() => console.error('forward response cleanup failed')), 0)
  return { status: 200, headers: { 'content-type': streaming ? 'text/event-stream' : 'application/json', 'cache-control': 'no-cache' }, more: true }
}

function wbForwardCountFailure(live) {
  if (live && live.failureCounted) return
  if (live) live.failureCounted = true
  wbForwardStats.failed++
}

function wbForwardCheck(control) {
  if (control && control.cancelled) throw wbErr('转发请求已超时', { status: 504 })
}

async function wbForwardOpen(url, headers, payload, control) {
  wbForwardCheck(control)
  let res, uploading
  try {
    // network.open has a single-call JSON limit; a large tool history must be
    // uploaded in parts rather than falling back to the smaller network.fetch.
    // payload.length is a lower bound of its JSON-escaped length, so a multi-megabyte
    // body skips the whole-string stringify and byte count.
    if (payload.length > 900000 || JSON.stringify(payload).length > 900000 || wbForwardBytes(payload) > 900000) {
      const opened = await kettu.call('network.start', url, { method: 'POST', headers: headers })
      uploading = opened.handle
      if (control) control.handle = uploading
      wbForwardCheck(control)
      await wbForwardWrite(uploading, payload)
      wbForwardCheck(control)
      res = await kettu.call('network.finish', uploading, { timeoutMs: 58000 })
    } else res = await kettu.call('network.open', url, { method: 'POST', headers: headers, body: payload, timeoutMs: 58000 })
    if (!res || !res.handle) throw wbErr('WorkBuddy 没有返回响应句柄')
    if (control) control.handle = res.handle
    if (control && control.cancelled) {
      await kettu.call('network.close', res.handle).catch(() => {})
      wbForwardCheck(control)
    }
    // tOpenMs: elapsed ms from startedAt when upstream headers arrived.
    if (control && control.live) wbLiveUpdate(control.live, { tOpenMs: wbLiveElapsedMs(control.live) })
    return res
  } catch (e) {
    // Record how long the failed connection waited before throwing.
    if (control && control.live) wbLiveUpdate(control.live, { tOpenMs: wbLiveElapsedMs(control.live) })
    if (uploading) await kettu.call('network.close', uploading).catch(() => {})
    wbForwardCheck(control)
    throw wbErr(/\bEOF\b/i.test(e?.message) ? 'WorkBuddy 连接中断（EOF）' : 'WorkBuddy 网络连接失败')
  }
}

// ---- main chat pipeline -----------------------------------------------------

async function wbForwardChat(event, body, control) {
  if (!body || !Array.isArray(body.messages) || !body.messages.length) return wbErrorResponse(400, 'messages must be a non-empty list')
  let picked
  try { picked = await wbForwardPick(body, event.path || '') }
  catch (e) { return wbErrorResponse(e.status || 400, e.message) }
  if (!picked.model) return wbErrorResponse(400, 'model is required')
  wbForwardStats.started++
  wbForwardStats.lastAt = Date.now()
  wbForwardStats.lastModel = picked.model
  let route
  try { route = await wbChatRoute(body, control.live) }
  catch (e) { return wbErrorResponse(e.status || 503, e.status === 400 ? e.message : '无法确认 WorkBuddy 会话') }
  route.control = control
  route.keyId = control.keyId
  const tried = new Set(), attempts = []
  let fixedBody = body, finalAnswer, initialTrace
  for (let n = 0; n < 8; n++) {
    wbForwardCheck(control)
    const target = await wbRouteSelect(fixedBody, event.path || '', tried, route.turn, route)
    wbForwardCheck(control)
    if (!initialTrace) initialTrace = target.trace
    const trace = Object.assign({}, initialTrace, { reason: target.trace.reason || (finalAnswer ? 'pool-exhausted' : 'no-candidates'), note: target.trace.note || initialTrace.note || '', attempts: attempts })
    wbLiveUpdate(control.live, { routing: trace, site: target.siteId, model: target.model, ...(target.account ? { stage: 'route' } : {}) })
    if (!target.account) {
      wbForwardCountFailure(control.live)
      return finalAnswer || wbRouteUnavailable(target)
    }
    const a = target.account, at = Date.now()
    tried.add(a.id)
    fixedBody = Object.assign({}, body, { model: target.siteId + ':' + target.model })
    const answer = await wbForwardChatAttempt(event, body, control, target, route)
    const parsed = wbJsonParse(answer.body || ''), error = parsed.ok && parsed.value && parsed.value.error
    // Only a local catalogue check before submission may eliminate a candidate.
    const preflight = !target.backup && wbChatActive.get(control.live)?.sent === false &&
      ['model-unavailable', 'context-too-small', 'unsupported-content'].includes(error?.code)
    const refusal = preflight ? { reason: error.code, scope: error.code === 'model-unavailable' ? 'model' : 'request', until: 0 } : route.refusal
    attempts.push({ account: a.name || a.id, status: answer.status, durationMs: Date.now() - at, reason: refusal ? refusal.reason : answer.more ? 'accepted' : 'stopped', until: refusal ? refusal.until : 0 })
    wbLiveUpdate(control.live, { routing: Object.assign({}, trace, { attempts: attempts }), accountName: a.name || a.id, uidTail: String(a.uid || '').slice(-6) }, a)
    if (refusal) await wbChatRefused(a, target.model, refusal, answer)
    if (!preflight) {
      if (answer.more) wbForwardStats.lastError = ''
      else wbForwardCountFailure(control.live)
      return answer
    }
    finalAnswer = answer
  }
  wbForwardCountFailure(control.live)
  return finalAnswer || wbErrorResponse(503, 'Routing attempt limit reached')
}

// A chat POST may already have reached the model. A definite invalid_token
// can refresh the login for the next request, never resubmit this one.
async function wbChatRefusalAnswer(account, original, res, control) {
  const text = await wbForwardReadAll(res.handle, 256 * 1024).catch(() => null)
  const refusal = wbRouteRefusal(res.status, res.headers || {}, text || '')
  if (refusal?.revoked) await wbMarkExpired(account, '登录已被 WorkBuddy 撤销')
  else if (text !== null && !control.cancelled && res.status === 401 && refusal?.reason === 'authentication' &&
      wbModelChallengeAllowed(wbJsonParse(text).value, account)) {
    if (wbSameCredentials(account, original) && wbRefreshable(account)) {
      try {
        await wbEnsureFresh(account, { force: true })
      } catch (e) {
        if (wbSignInGone(e)) return { refusal, answer: wbErrorResponse(401, 'WorkBuddy 拒绝了续期授权，请重新登录', { code: 12153 }) }
      }
    } else if (!wbSite(account.site).ai) {
      await wbPauseAccountAuth(account, 'invalid_token', '上游拒绝访问令牌（HTTP 401 invalid_token）').catch(() => {})
    }
  }
  return { refusal, answer: wbUpstreamError(res.status, res.headers || {}, text || '') }
}

async function wbForwardChatAttempt(event, body, control, target, route) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return wbErrorResponse(400, 'Send a JSON object such as {"model": "...", "messages": [...]}')
  if (!Array.isArray(body.messages) || !body.messages.length) return wbErrorResponse(400, 'messages must be a non-empty list')
  if (!target.model) return wbErrorResponse(400, 'model is required (use "<model id>", or "workbuddy:<id>" / "workbuddy-ai:<id>" to pick the build)')
  const site = wbSite(target.account.site)
  // Counts only: wbContextStats returns token estimates per category, never message text.
  const context = route.context
  wbLiveUpdate(control.live, { requestedModel: String(body.model || ''), model: target.model, site: site.id, accountName: target.account.name || target.account.id, uidTail: String(target.account.uid || '').slice(-6), messages: body.messages.length, tools: Array.isArray(body.tools) ? body.tools.length : 0, stream: body.stream === true, maxTokens: Number(body.max_tokens || body.max_completion_tokens) || 0, stage: 'route', ...(context ? { context: context } : {}) }, target.account)
  const chat = JSON.parse(JSON.stringify(body))
  // Omit client-only hints and private extensions from the outgoing Chat copy.
  delete chat.extra_vars
  delete chat.conversation_id
  delete chat.store
  delete chat.prompt_cache_retention
  chat.model = target.model
  chat.stream = true // WorkBuddy only serves streamed chats
  // Request actual usage for the ledger even if the client opts out of the frame.
  chat.stream_options = { ...chat.stream_options, include_usage: true }

  await wbSystemOn(chat)
  if (!site.ai) wbNormalizeCodexIntro(chat.messages)
  wbAfterToolsBoundary(chat, target.account, false)
  // Fit function names consistently in declarations, choices and history.
  const toolNames = wbFitTools(chat).names
  // Finish the read-only permission check before committing the chat.
  let catalog = null
  try {
    const { rows, denied } = await wbRouteChatCatalog(target, route, body)
    if (denied) return denied
    catalog = rows
  } catch (e) {
    const status = e.status >= 400 && e.status <= 599 ? e.status : 502
    if (e.verification || e.renewalFailed || e.authChanged || wbSignInGone(e)) return wbErrorResponse(status, wbScrubText(e.message, target.account))
    if (target.backup || target.unlisted || target.requireListed || e.catalogAuthRefusal || e.restricted || e.status === 403 || e.catalogFailure || e.businessError) {
      return wbErrorResponse(status, '无法核对 WorkBuddy 模型权限')
    }
    // A catalogue can be unavailable while chat is still authorized.
  }
  wbForwardCheck(control)
  wbWithDefaultEffort(chat, catalog)
  wbAsReasoning(chat)
  // WorkBuddy takes a string (11101). Keep the structured choice for reply validation.
  const payload = JSON.stringify({ ...chat, tool_choice: chat.tool_choice?.function?.name ?? chat.tool_choice })
  if (wbTextOverLimit(payload, WB_FORWARD_MAX_BODY)) return wbErrorResponse(413, '转换后的聊天请求超过 4 MiB')
  // tPreparedMs: routing + body preparation finished, elapsed ms from startedAt.
  wbLiveUpdate(control.live, { tPreparedMs: wbLiveElapsedMs(control.live) }, target.account)

  let account = target.account
  let res
  const wantStream = body.stream === true
  try {
    account = await wbEnsureFresh(account)
  } catch (e) {
    wbForwardStats.lastError = wbScrubText(e.message || String(e), account)
    await wbNoteAccountError(account, e)
    return wbErrorResponse(wbSignInGone(e) ? 401 : e.status || 502, wbForwardStats.lastError, wbSignInGone(e) ? { code: 12153 } : {})
  }
  wbForwardStats.lastAccount = account.name || account.id
  wbForwardCheck(control)
  const ids = await wbChatIds(account, route)
  const headers = await wbForwardChatHeaders(site, account, ids, chat.model)
  try { await wbClaimChat(control.live, account) }
  catch (e) { return wbErrorResponse(e.status || 503, 'WorkBuddy 登录或路由已变化，请刷新后重试') }
  try {
    wbLiveUpdate(control.live, { stage: 'open' }, account)
    res = await wbForwardOpen(site.endpoint + '/v2/chat/completions', headers, payload, control)
  } catch (e) {
    if (control && control.cancelled) return wbErrorResponse(504, 'WorkBuddy 响应头等待超时')
    wbForwardStats.lastError = wbScrubText('open: ' + (e.message || String(e)), account)
    await wbLog('模型转发失败（open，' + target.model + '）：' + wbForwardStats.lastError, 'error', account)
    return wbErrorResponse(502, 'WorkBuddy 连接失败：' + wbScrubText(e.message, account), { type: 'upstream_error', stage: 'open' })
  }
  if (res.status >= 400) {
    const { refusal, answer: rejected } = await wbChatRefusalAnswer(account, target.account, res, control)
    route.refusal = refusal
    const error = wbJsonParse(rejected.body).value.error
    if (res.status === 400 && error.code === '11153' && !refusal) wbAfterToolsBoundary(chat, account, true)
    wbForwardStats.lastError = error.message
    await wbLog('模型转发被拒（' + target.model + '，HTTP ' + res.status + '）', 'warn', account)
    return rejected
  }
  wbForwardCheck(control)
  wbLiveUpdate(control.live, { stage: 'response', status: res.status }, account)
  const messageId = headers['X-Conversation-Message-ID']
  const tools = wbReplyTools(chat, toolNames, messageId, body.stream_options?.include_usage)
  const bridge = control.responses ? wbResponsesOutput(chat.model, messageId, wantStream)
    : control.messages ? wbMessagesOutput(chat.model, messageId, wantStream, tools) : null
  return wbForwardRespond(event, { more: wantStream, upstreamHandle: res.handle }, account, messageId, site, chat.model, control.live, bridge, tools)
}

/** OpenAI `/v1/models` entry for one catalogue row (chat) or media / fixed-service model. */
function wbModelListRow(id, name, kind, extra) {
  const row = { id: id, object: 'model', created: 0, owned_by: 'workbuddy', type: kind || 'chat', capabilities: [kind || 'chat'] }
  if (name) row.display_name = name
  if (Number.isFinite(extra?.contextWindow) && extra.contextWindow > 0) {
    row.context_window = row.context_length = row.maxInputTokens = extra.contextWindow
  }
  if (Number.isFinite(extra?.maxOutputTokens) && extra.maxOutputTokens > 0) row.max_output_tokens = row.maxOutputTokens = extra.maxOutputTokens
  return row
}

/** Media kind of a catalogue media row: 'image' (text-to-image / image-to-image) or 'video'. */
function wbMediaKindOf(row) {
  const tags = Array.isArray(row && row.tags) ? row.tags : []
  if (tags.indexOf('text-to-video') >= 0 || tags.indexOf('image-to-video') >= 0) return 'video'
  return 'image'
}

/**
 * GET /v1/models (and the build-scoped /v1/cn/models, /v1/intl/models that Kettu's "fetch models"
 * probe reads for each injected provider).
 * - site: '' (all builds, prefixed ids `workbuddy:<id>` as before), 'workbuddy' or 'workbuddy-ai'
 *   (that build only, bare ids so they line up with the provider's injected model ids).
 * - Chat models come only from the real /v3/config catalogue (no static fallback list).
 * - With the "list media / speech / embedding models in /v1/models" preference on (default), the
 *   list also carries the catalogue's image / edit / video models and the fixed services
 *   (workbuddy-tts, workbuddy-transcribe, bge-m3), each tagged with `type` + `capabilities`.
 *   With it off, only chat models are listed (the old behaviour).
 */
async function wbForwardModels(siteOnly, scope = 'all') {
  const settings = await wbReadSettings()
  const withMedia = scope !== 'chat' && (scope === 'media' || !(settings.media && settings.media.models === false))
  const sites = siteOnly === 'workbuddy' || siteOnly === 'workbuddy-ai' ? [siteOnly] : WB_SITE_IDS
  const route = settings.routing
  const accounts = (await wbListAccounts()).filter(a => wbCanAuthorize(a) && wbRouteAccountEnabled(route, a.id) &&
    (route.mode !== 'manual' || route.manual[a.site] === a.id))
  const out = []
  const push = (row) => {
    if (row.id.includes('*')) return
    if (!out.some((x) => x.id === row.id)) out.push(row)
  }
  for (const siteId of sites) {
    const site = wbSite(siteId)
    const prefix = siteOnly ? '' : site.id + ':'
    const catalogAccounts = accounts.filter(a => a.site === siteId)
    const models = new Map()
    const media = []
    const seenMedia = {}
    const addMedia = (list) => {
      for (const m of Array.isArray(list) ? list : []) {
        if (!m || !m.id || seenMedia[m.id]) continue
        seenMedia[m.id] = true
        media.push(m)
      }
    }
    for (const account of catalogAccounts) {
      try {
        const full = await wbModelCatalogAll(account)
        if (scope !== 'media') wbMergeModelRows(models, full.rows.filter(row => wbRouteAllowsModel(settings, account, row.id)))
        if (withMedia) addMedia(full.media)
      } catch (e) {
        // No static fallback: a failed catalogue read lists no models for this build.
      }
    }
    for (const m of scope === 'media' ? [] : models.values()) {
      const row = wbModelListRow(prefix + m.id, m.name, 'chat', m)
      if (m.supportsImages) row.capabilities.push('images')
      if (m.supportsToolCall) row.capabilities.push('tools')
      if (m.supportsReasoning) row.capabilities.push('reasoning')
      push(row)
    }
    if (withMedia && catalogAccounts.length) {
      for (const m of media) push(wbModelListRow(prefix + m.id, m.name || m.title || m.id, wbMediaKindOf(m)))
      for (const s of wbSpeechCatalogRows(siteId)) {
        const kind = s.kind === 'embedding' ? 'embedding' : s.kind
        push(wbModelListRow(prefix + s.id, s.title, kind))
      }
    }
  }
  return { object: 'list', data: out }
}

// Codex uses its own catalogue shape. Project the same authorized chat rows.
function wbCodexModels(listed) {
  return { models: listed.data.filter(row => row.type === 'chat').map((row, priority) => ({
    slug: row.id, display_name: row.display_name || row.id,
    supported_reasoning_levels: [], shell_type: 'shell_command', visibility: 'list',
    supported_in_api: true, priority, support_verbosity: false,
    truncation_policy: { mode: 'tokens', limit: 10000 }, experimental_supported_tools: [],
    input_modalities: row.capabilities.includes('images') ? ['text', 'image'] : ['text'],
    base_instructions: 'Help the user with their coding tasks.',
    supports_reasoning_summaries: false, supports_parallel_tool_calls: false,
    ...(row.context_window > 0 ? { context_window: row.context_window } : {}),
  })) }
}

async function wbForwardRequest(event) {
  const method = String(event.method || 'GET').toUpperCase()
  if (method === 'OPTIONS') return { status: 204, headers: { 'access-control-allow-origin': 'null' } }
  // Check keyed routes before enforcing the source restriction.
  const rawPath = String(event.path || '/')
  const access = await wbAccessResolve(event, rawPath)
  if (!access.ok) return access.answer
  const path = access.path
  const reqEvent = path === rawPath ? event : Object.assign({}, event, { path: path })
  if (/^\/(?:v1\/)?health\/?$/.test(path)) {
    const health = { ok: true, version: WB_VERSION }
    if (wbAccessLocal(event)) health.accounts = (await wbListAccounts()).filter(wbAccessValid).length
    return { status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify(health) }
  }
  if (path !== '/v1/not-found' && !wbAccessLocal(event)) return wbErrorResponse(403, 'WorkBuddy requests require a local connection')
  const scope = access.keyId === 'local' ? (await wbLoadPrefs(true)).access.scope : 'all'
  const chatPath = /^\/v1\/(?:cn\/|intl\/)?(?:chat\/completions|responses|messages(?:\/count_tokens)?)\/?$/.test(path)
  const mediaPath = /^\/v1\/(?:images\/|videos(?:\/|$)|media\/|audio\/|embeddings\/?$)|^\/mcp\/?$/.test(path)
  if ((scope === 'media' && chatPath) || (scope === 'chat' && mediaPath)) {
    return wbErrorResponse(403, 'This endpoint is outside the local access key scope', { code: 'access_scope_denied' })
  }
  if (path === '/mcp' || path === '/mcp/') return await wbMcpRequest(reqEvent)
  if (/^\/v1\/(?:cn\/|intl\/)?messages\/count_tokens\/?$/.test(path)) return wbMessagesCount(reqEvent)
  const balance = /^\/v1\/(?:((?:cn|intl))\/)?balance-summary\/?$/.exec(path)
  if (balance) {
    if (method !== 'GET') return wbErrorResponse(405, 'Use GET for /v1/balance-summary')
    try {
      return wbMediaJson(200, await wbBalanceSummary(wbReadRealm(reqEvent, balance[1])), { 'cache-control': 'no-store' })
    } catch (e) { return wbErrorResponse(e.status || 503, e.status === 400 ? e.message : 'Credit snapshot unavailable') }
  }
  const modelSite = /^\/v1\/(cn|intl)\/(?:codex\/)?models\/?$/.exec(path)
  const codexModels = /^\/v1\/(?:cn\/|intl\/)?codex\/models\/?$/.test(path)
  if (path === '/v1/models' || path === '/v1/models/' || modelSite || codexModels) {
    if (method !== 'GET') return wbErrorResponse(405, modelSite ? 'Use GET for /v1/' + modelSite[1] + '/models' : 'Use GET for /v1/models')
    try {
      const realm = wbReadRealm(reqEvent, modelSite?.[1])
      const site = realm === 'cn' ? 'workbuddy' : realm === 'intl' ? 'workbuddy-ai' : ''
      if (codexModels && scope === 'media') return wbMediaJson(200, { models: [] })
      const listed = await wbForwardModels(site, codexModels ? 'chat' : scope)
      if (codexModels) return wbMediaJson(200, wbCodexModels(listed))
      if (realm) listed.realm = realm
      return wbMediaJson(200, listed)
    } catch (e) {
      return wbErrorResponse(e.status || 502, e.status === 400 ? e.message : 'Model catalogue unavailable')
    }
  }
  const protocol = /^\/v1\/(?:cn\/|intl\/)?(chat\/completions|responses|messages)\/?$/.exec(path)
  if (protocol) return wbChatRequest(reqEvent, protocol[1] === 'chat/completions' ? 'chat' : protocol[1], access.keyId)
  const extra = /^\/v1\/(?:images\/|videos|media\/|audio\/|embeddings)/.test(path)
  if (!extra) return wbErrorResponse(404, 'Use POST /v1/chat/completions or GET /v1/models')
  const liveExtra = wbLiveStart(reqEvent)
  try {
    const relayed = await wbRelayDispatch(reqEvent, path, method, { cancelled: false, handle: '', live: liveExtra })
    if (!relayed) { wbLiveEnd(liveExtra, 404, 'not found', 'prepare'); return wbErrorResponse(404, 'Use POST /v1/chat/completions or GET /v1/models') }
    // Streaming / deferred answers end their own live record when the body finishes.
    if (relayed.more) return relayed
    const parsedError = wbJsonParse(relayed.body && typeof relayed.body === 'string' ? relayed.body : typeof relayed.body === 'object' && relayed.body && typeof relayed.body.base64 !== 'string' ? JSON.stringify(relayed.body) : '')
    const err = parsedError.ok && parsedError.value && (parsedError.value.error || parsedError.value.message)
    const errMsg = err && typeof err === 'object' ? err.message || '' : typeof err === 'string' ? err : ''
    wbLiveEnd(liveExtra, relayed.status, relayed.status >= 400 ? errMsg || 'Request failed' : '', liveExtra.stage === 'prepare' ? (relayed.status >= 400 ? 'prepare' : 'complete') : liveExtra.stage)
    return relayed
  } catch (e) {
    wbLiveEnd(liveExtra, e.status || 502, e.message || String(e), liveExtra.stage)
    throw e
  }
}

// One header budget includes reading the request, authorization, catalogue
// lookup, uploads and every attempt. The response pump owns the body afterwards.
async function wbChatRequest(event, format, keyId) {
  const messages = format === 'messages'
  const responses = format === 'responses'
  const error = (status, message) => messages ? wbAnthropicError(status, message) : wbErrorResponse(status, message)
  if (String(event.method || '').toUpperCase() !== 'POST') return error(405, 'Use POST for ' + event.path)
  const live = wbLiveStart(event)
  wbLiveUpdate(live, { kind: format })
  const control = { cancelled: false, handle: event.bodyHandle || '', live, keyId }
  const run = async () => {
    let text
    try { text = await wbListenerBody(event, WB_FORWARD_MAX_BODY, control) }
    catch (e) { return error(e.status || 400, e.status === 413 ? e.message : 'Unable to read request body') }
    control.handle = ''
    wbForwardCheck(control)
    const parsed = wbJsonParse(text)
    if (!parsed.ok || !parsed.value || typeof parsed.value !== 'object' || Array.isArray(parsed.value)) return error(400, 'Invalid JSON body')
    const body = parsed.value
    if (typeof body.model !== 'string' || !body.model.trim() || body.model.length > 256) return error(400, 'model is required')
    control.bodyChars = text.length
    wbLiveUpdate(live, { requestedModel: body.model, stream: body.stream === true })
    if (messages) return wbRelayMessages(event, body, control)
    if (responses) control.responses = wbResponsesToChat(body)
    return wbForwardChat(event, control.responses || body, control)
  }
  const job = run().catch(e => {
    wbForwardCountFailure(live)
    return error(e.status >= 400 && e.status <= 599 ? e.status : 502, e.status === 400 ? e.message : 'WorkBuddy 请求失败')
  })
  const wait = async ms => {
    let timer
    const deadline = new Promise(resolve => { timer = setTimeout(() => resolve(null), ms) })
    try { return await Promise.race([job, deadline]) }
    finally { clearTimeout(timer) }
  }
  const finish = answer => {
    if (!answer) {
      control.cancelled = true
      if (control.handle) kettu.call('network.close', control.handle).catch(() => {})
      wbForwardCountFailure(live)
      wbForwardStats.lastError = 'headers: WorkBuddy 响应头等待超时'
      answer = messages ? error(504, 'WorkBuddy 响应头等待超时') : wbErrorResponse(504, 'WorkBuddy 响应头等待超时', { stage: 'headers' })
    }
    if (control.responses?.stream && answer.status >= 400) {
      return { ...answer, headers: { ...answer.headers, ...WB_RESPONSES_SSE }, body: wbResponsesFailure(answer) }
    }
    return answer
  }
  let answer = await wait(responses ? WB_RELAY_DEADLINE_MS : WB_FORWARD_DEADLINE)
  if (!answer && responses) {
    // Preserve the Responses continuation contract without extending the
    // 25-second upstream limit or submitting another request.
    const remainder = wait(WB_FORWARD_DEADLINE - WB_RELAY_DEADLINE_MS)
    if (control.responses) {
      const headers = control.responses.stream ? WB_RESPONSES_SSE : { 'content-type': 'application/json' }
      setTimeout(() => remainder.then(result => wbRelayLate(event, finish(result), live))
        .catch(() => console.error('response cleanup failed')), 0)
      return { status: 200, headers, more: true, __deferred: true }
    }
    answer = await remainder
  }
  answer = finish(answer)
  if (!answer.more) wbLiveEnd(live, answer.status, wbRelayAnswerError(answer), control.cancelled ? 'headers' : live.stage)
  return answer
}

function wbForwardPublic(accounts = []) {
  const clean = value => wbScrubText(wbAccessScrub(wbLiveRedact(value, accounts)))
  const full = String(wbForwardUrl || '')
  const m = /^https?:\/\/([^/]+)(\/.*)$/.exec(full)
  const host = m ? m[1] : ''
  return {
    running: !!full,
    address: host ? 'http://' + host : '',
    port: Number(host.split(':').pop()) || 0,
    defaultOrigin: 'http://127.0.0.1:' + WB_RELAY_DEFAULT_PORT,
    stats: { ...wbForwardStats,
      lastAccount: clean(wbForwardStats.lastAccount),
      lastModel: clean(wbForwardStats.lastModel),
      lastError: clean(wbForwardStats.lastError),
    },
  }
}
