// kettu-workbuddy — the CodeBuddy request pipeline, ported from
// magpie-community/plugins packages/workbuddy/index.mjs (MIT).
// Only the local CodeBuddy CLI handles prompts.

'use strict'

const WB_FORWARD_MAX_BODY = 4 * 1024 * 1024
const WB_FORWARD_PART = 64 * 1024
const WB_FORWARD_DEADLINE = 25000
const WB_FORWARD_MAX_UPSTREAM = 8 * 1024 * 1024
const WB_REFUSED = /unapproved channel|illegal api invocation/i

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

// Kettu binds the random path and port to the exact listener name. Keep that
// internal key only for installations that already issued pre-0.5.20 URLs.
let wbListenerKeyTask
function wbListenerKey() {
  if (!wbListenerKeyTask) wbListenerKeyTask = (async () => {
    let legacy = await wbStoreGet('legacy-listener', null, true)
    if (legacy === null) {
      legacy = !!await wbStoreGet('boot-version', '', true)
      if (!await wbStoreSet('legacy-listener', legacy)) throw wbCliError('store')
    }
    return legacy === true ? 'WorkBuddy models' : WB_FORWARD_LISTENER_NAME
  })().catch(e => { wbListenerKeyTask = null; throw e })
  return wbListenerKeyTask
}

async function wbForwardListenFixed(port, attempts) {
  let lastError = null
  const total = Math.max(1, Number(attempts) || 1)
  for (let i = 0; i < total; i++) {
    try {
      return await kettu.call('network.listen', { name: await wbListenerKey(), port: port })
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

async function wbListenerBody(event, limit = WB_FORWARD_MAX_BODY) {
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
    error: Object.assign({ message: String(message || 'CodeBuddy forwarder error'), type: status === 401 ? 'authentication_error' : 'invalid_request_error', code: status }, extra || {}),
  })
  return { status: status, headers: { 'content-type': 'application/json' }, body: body }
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
      // A short hash suffix keeps non-text parts distinct without a Node crypto call here.
      // Very large parts (base64 images) hash only a bounded head and tail so one message
      // can never stall a QuickJS event for seconds; small parts hash exactly as before.
      let h = 2166136261
      const text = JSON.stringify(part)
      if (text.length <= 8192) {
        for (let i = 0; i < text.length; i++) {
          h ^= text.charCodeAt(i)
          h = Math.imul(h, 16777619)
        }
      } else {
        for (let i = 0; i < 4096; i++) {
          h ^= text.charCodeAt(i)
          h = Math.imul(h, 16777619)
        }
        for (let i = text.length - 4096; i < text.length; i++) {
          h ^= text.charCodeAt(i)
          h = Math.imul(h, 16777619)
        }
        h ^= text.length
        h = Math.imul(h, 16777619)
      }
      out.push('[' + type + ':' + (h >>> 0).toString(16).padStart(8, '0') + ']')
    }
  }
  return out
}

async function wbIdFor(kind, key, salt) {
  const pieces = typeof key === 'string' ? [key] : key
  // crypto.sha256 and each native call accept at most one MiB. Hash long
  // anchors in bounded chunks without changing existing short session IDs.
  const hash = async data => {
    const result = await kettu.call('crypto.sha256', { data })
    if (!/^[0-9a-f]{64}$/.test(result?.hex)) throw wbCliError('store')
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

function wbInputCache(usage) {
  if (!usage || typeof usage !== 'object') return undefined
  const values = [(usage.prompt_tokens_details || {}).cached_tokens, usage.prompt_cache_hit_tokens, usage.cache_read_input_tokens, usage.cached_tokens, (usage.input_tokens_details || {}).cached_tokens, usage.cacheReadInputTokens].filter((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0)
  return values.find((n) => n > 0) ?? (values.length ? 0 : undefined)
}

function wbSseLines(state, data, done, maxRest) {
  let text = String(data || '')
  if (done) text += '\n'
  const cut = text.lastIndexOf('\n')
  if (cut < 0) {
    state.rest += text
    if (maxRest && state.rest.length > maxRest) throw wbErr('CodeBuddy 流事件过大')
    return []
  }
  const block = state.rest ? state.rest + text.slice(0, cut + 1) : text.slice(0, cut + 1)
  state.rest = text.slice(cut + 1)
  if (maxRest && state.rest.length > maxRest) throw wbErr('CodeBuddy 流事件过大')
  const lines = block.split(/\r?\n/)
  lines.pop()
  return lines
}

/** Incremental OpenAI SSE transcript join state (for stream:false requests). */
function wbJoinState() {
  return { content: '', reasoning: '', finish: 'stop', usage: null, created: 0, toolCalls: new Map() }
}

function wbJoinChunk(state, chunk) {
  if (!chunk || typeof chunk !== 'object' || Array.isArray(chunk)) return
  if (chunk.usage) state.usage = chunk.usage
  if (chunk.created) state.created = chunk.created
  for (const choice of chunk.choices || []) {
    if (choice.finish_reason) state.finish = choice.finish_reason
    const delta = choice.delta || choice.message || {}
    if (delta.content) state.content += delta.content
    if (delta.reasoning_content) state.reasoning += delta.reasoning_content
    if (delta.reasoning) state.reasoning += delta.reasoning
    for (const call of delta.tool_calls || []) {
      const index = call.index !== undefined ? call.index : 0
      const held = state.toolCalls.get(index) || { id: call.id || '', type: 'function', function: { name: '', arguments: '' } }
      if (call.id) held.id = call.id
      if (call.function) {
        if (call.function.name) held.function.name += call.function.name
        if (call.function.arguments) held.function.arguments += call.function.arguments
      }
      state.toolCalls.set(index, held)
    }
  }
}

function wbJoinFinish(state, model, ids) {
  const message = { role: 'assistant', content: state.content }
  if (state.reasoning) message.reasoning_content = state.reasoning
  if (state.toolCalls.size) {
    message.tool_calls = [...state.toolCalls.values()]
    if (!state.content) message.content = null
  }
  return {
    id: 'chatcmpl-' + String(ids && ids.messageId ? ids.messageId : ''),
    object: 'chat.completion',
    created: state.created || Math.floor(Date.now() / 1000),
    model: model,
    choices: [{ index: 0, message: message, finish_reason: state.finish }],
    ...(state.usage ? { usage: state.usage } : {}),
  }
}

/** Join an SSE transcript into one OpenAI chat.completion (for stream:false requests). */
function wbJoinSse(text, model, ids) {
  const state = wbJoinState()
  for (const line of String(text || '').split(/\r?\n/)) {
    const raw = line.trim()
    if (!raw.startsWith('data:')) continue
    const data = raw.slice(5).trim()
    if (!data || data === '[DONE]') continue
    const parsed = wbJsonParse(data)
    if (parsed.ok) wbJoinChunk(state, parsed.value)
  }
  return wbJoinFinish(state, model, ids)
}

// Validate SSE across arbitrary network.read boundaries. A clean transport EOF is
// not a successful model response unless a completion terminator was received.
function wbForwardSse(state, data, done, onChunk) {
  for (const line of wbSseLines(state, data, done, 1024 * 1024)) {
    if (!line.startsWith('data:')) continue
    const raw = line.slice(5).trim()
    if (!raw) continue
    if (raw === '[DONE]') { state.terminal = true; continue }
    const parsed = wbJsonParse(raw)
    if (!parsed.ok || !parsed.value || typeof parsed.value !== 'object') throw wbErr('CodeBuddy 返回无效的流事件')
    const chunk = parsed.value
    if (chunk.usage) {
      state.usage = state.usage || {}
      for (const key of ['prompt_tokens', 'completion_tokens', 'total_tokens']) {
        if (typeof chunk.usage[key] === 'number' && Number.isFinite(chunk.usage[key]) && chunk.usage[key] >= 0) state.usage[key] = chunk.usage[key]
      }
      const cached = wbInputCache(chunk.usage)
      if (cached !== undefined && (cached > 0 || !(state.usage.cached_tokens > 0))) state.usage.cached_tokens = cached
    }
    for (const source of [chunk, chunk.usage || {}]) {
      for (const key of ['credits_consumed', 'credits_used', 'credit_cost', 'credit', 'credits']) {
        if (typeof source[key] === 'number' && Number.isFinite(source[key]) && source[key] >= 0) state.credits = source[key]
      }
    }
    if (chunk.error || (typeof chunk.code === 'number' && chunk.code !== 0)) {
      state.refusal = wbRouteRefusal(Number(chunk.status || (chunk.error || {}).status) || 502, {}, JSON.stringify(chunk))
      throw wbErr('CodeBuddy 返回流内错误')
    }
    if (state.join) wbJoinChunk(state.join, chunk)
    if (onChunk) onChunk(chunk)
    for (const choice of chunk.choices || []) {
      state.choices = true
      if (choice.finish_reason) state.terminal = true
    }
  }
  if (done && (!state.choices || !state.terminal)) throw wbErr('CodeBuddy 回答未完成（upstream EOF）')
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
    try { await kettu.call('network.finish', id); return {} } catch (e) { return { finishError: e } }
  }
  const [wr, fr] = await Promise.allSettled([wbForwardWrite(id, parts[parts.length - 1]), kettu.call('network.finish', id)])
  return {
    ...(wr.status === 'rejected' ? { writeError: wr.reason } : {}),
    ...(fr.status === 'rejected' ? { finishError: fr.reason } : {}),
  }
}

function wbForwardHandleGone(message) {
  return /handle is unknown|what it stood for has ended|(?:other side|caller|connection|stream|handle).*(?:closed|ended|disconnected)/i.test(String(message || ''))
}

function wbForwardRespond(event, answer, account, messageId, site, model, live, responses) {
  const streaming = answer.more
  const cli = answer.cli
  const close = () => cli.close()
  // Both modes start their answer before reading the body. Aggregating a slow
  // stream inside network.request used to exceed the listener's 30 s deadline.
  const pump = async () => {
    let size = 0, success = false, disconnected = false, ended = false, terminalWritten = false, heartbeat, failure = ''
    const state = { rest: '', choices: false, terminal: false, join: streaming || responses ? null : wbJoinState() }
    // Terminal bytes are held back instead of written the moment they arrive, so
    // the final write and network.finish can be issued back to back (see
    // wbForwardWriteTailThenFinish). A caller that stops at the terminator closes
    // the handle as soon as it reads it; finishing in the same host turn keeps us
    // from calling finish on a handle the host has already forgotten.
    let tail = ''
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
        await close()
      }
      if (!ended && !disconnected && !terminalWritten) heartbeat = setTimeout(ping, 10000)
    }
    heartbeat = setTimeout(ping, 10000)
    try {
      for (;;) {
        const part = await (answer.first || cli.read())
        answer.first = null
        cli.check() // A grant may have been revoked after the first read.
        if (disconnected) throw wbErr('调用方已断开连接')
        const data = part && part.data || ''
        const done = !!(part && part.done)
        if (!part) throw wbErr('CodeBuddy 返回无效的读取结果')
        if (!streaming || responses) {
          size += wbForwardBytes(data)
          if (size > WB_FORWARD_MAX_UPSTREAM) throw wbErr('CodeBuddy 的回答过大')
        }
        let frames = ''
        wbForwardSse(state, data, done, responses ? (packet) => { frames += responses.chunk(packet) } : null)
        if (done) {
          state.created = part.created
          if (part.usage) state.usage = part.usage
          if (Number.isFinite(part.credits) && part.credits >= 0) state.credits = part.credits
        }
        if (responses && frames) {
          if (done) tail += frames
          else {
            try { await write(frames) }
            catch (e) { disconnected = true; throw e }
          }
        } else if (!responses && streaming && data) {
          if (state.terminal) {
            // Everything from the terminator on is written together with finish.
            tail += data
            terminalWritten = true
          } else {
            try { await write(data) }
            catch (e) { disconnected = true; throw e }
          }
        }
        if (done) break
      }
      if (responses || !streaming) {
        tail += responses ? responses.end(state.usage, state.created) : JSON.stringify(wbJoinFinish(state.join, model, { messageId }))
        terminalWritten = true
      }
      success = true
    } catch (e) {
      // Diagnostics contain a stage and scrubbed error, never request contents.
      e = wbCliError(e.cliCode)
      state.refusal = wbCliRefusal(e.cliCode)
      if (!disconnected && e.cliCode !== 'cancelled') wbCliStatus.set(cli.binding.revision, e.cliCode)
      wbForwardStats.lastError = wbScrubText('response: ' + (e.message || String(e)), account)
      failure = wbForwardStats.lastError
      await close()
      // No error event once the caller is gone or the terminator already arrived.
      if (!disconnected && (responses || !state.terminal)) {
        const message = 'CodeBuddy 回答中断：' + wbScrubText(e.message, account)
        const error = JSON.stringify(responses && live.kind === 'messages' ? wbMessagesError(e.status, message) : JSON.parse(wbCliFailure(e).body))
        tail = responses ? (streaming ? responses.error(message, e.status) : error) : (streaming ? 'data: ' + error + '\n\n' : error)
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
          if (success) { success = false; failure = 'CLI response write failed' }
        } else if (result.finishError && success && !wbForwardHandleGone(result.finishError.message || String(result.finishError))) {
          success = false
          failure = 'CLI response finish failed'
        }
      }
      const facts = { usage: state.usage || {}, cacheObserved: true, site: site && site.id ? site.id : (site && site.site ? site.site : undefined) }
      if (state.refusal) {
        // Remember explicit stream quota failures for future calls, never replay this answer.
        wbRouteBlock(account, model, state.refusal).catch(() => {})
        const routing = live && live.routing
        if (routing && routing.attempts.length) wbLiveUpdate(live, { routing: Object.assign({}, routing, { attempts: routing.attempts.map((a, i) => i === routing.attempts.length - 1 ? Object.assign({}, a, { reason: state.refusal.reason, until: state.refusal.until }) : a) }) }, account)
      }
      if (state.credits !== undefined) Object.assign(facts, { credits: state.credits, creditSource: 'upstream' })
      else if (success && live && !live.balanceAmbiguous && account.credits) {
        const latest = await wbLoadAccount(account.id).catch(() => null)
        const credits = wbLiveBalanceDelta(live, account, latest)
        if (credits !== undefined) Object.assign(facts, { credits: credits, creditSource: 'balance-delta' })
      }
      // End the record even if response/error logging failed.
      cli.close()
      wbLiveEnd(live, 200, success ? '' : failure || 'Response interrupted', success ? 'complete' : 'response', account, facts)
      wbRouteSpeed(account, model, live, facts.usage, success).catch(() => {})
      if (success) wbForwardStats.finished++
      else { wbForwardCountFailure(live); wbForwardStats.lastError = failure || 'Response interrupted' }

    }
  }
  // network.write waits for this handler to return.
  const start = () => pump().catch(() => console.error('forward response cleanup failed'))
  setTimeout(start, 0)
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

// ---- main chat pipeline -----------------------------------------------------

async function wbForwardChat(event, body, control) {
  if (!control.cliLocal) return wbCliFailure(wbCliError('required'))
  if (!body || !Array.isArray(body.messages) || !body.messages.length) return wbErrorResponse(400, 'messages must be a non-empty list')
  let picked
  try { picked = await wbForwardPick(body, event.path || '') }
  catch (e) { return wbErrorResponse(e.status || 400, e.message) }
  if (!picked.model) return wbErrorResponse(400, 'model is required')
  if (picked.siteId === 'workbuddy-ai') return wbCliFailure(wbCliError('required'))
  wbForwardStats.started++
  wbForwardStats.lastAt = Date.now()
  const { live } = control
  const fail = code => {
    wbForwardCountFailure(live)
    return wbCliFailure(wbCliError(code))
  }
  control.plan = {}
  try { control.payload = wbCliText(body, picked.model, control.plan) }
  catch (e) { return fail(e.cliCode || 'invalid') }
  wbForwardStats.lastModel = picked.model
  wbLiveUpdate(live, { cliOnly: true, stage: 'route' })
  const session = typeof body.conversation_id === 'string' ? body.conversation_id : ''
  const parts = wbTurnParts(body)
  const conversationParts = wbConversationParts(body, session)
  const salt = (await wbLoadState()).salt
  const turn = parts.length ? await wbIdFor('route-turn', conversationParts.concat(['|'], parts), salt) : ''
  const conversation = conversationParts.length ? await wbIdFor('route-session', conversationParts, salt) : ''
  const continuation = !!session || body.messages.some(m => m?.role === 'assistant' || m?.role === 'tool')
  const context = wbContextStats(body)
  let target
  try {
    wbForwardCheck(control)
    target = await wbRouteSelect(body, event.path, new Set(), turn, { chat: true, context, conversation, continuation, live })
  } catch (e) { return fail(control.cancelled ? 'timeout' : e.cliCode || 'store') }
  wbForwardCheck(control)
  const { trace, account, model, siteId } = target
  wbLiveUpdate(live, { routing: trace, site: siteId, model })
  if (target.cliConflict || (account && (!target.cliBinding || !target.cliRoute))) return fail('required')
  if (!account) {
    const restricted = trace.skips.some(s => ['rate-limit', 'trial-not-activated', 'balance-exhausted', 'balance-empty', 'balance-reserve', 'model-quota', 'model-quota-reserve'].includes(s.reason))
    const answer = wbErrorResponse(restricted ? 429 : 503, target.error)
    if (target.retryAfter) answer.headers['retry-after'] = String(target.retryAfter)
    wbForwardCountFailure(live)
    return answer
  }
  const at = Date.now()
  wbLiveUpdate(live, { requestedModel: body.model, accountName: account.name, uidTail: wbTail(account.uid, 6),
    messages: body.messages.length, tools: Array.isArray(body.tools) ? body.tools.length : 0, stream: body.stream === true,
    maxTokens: Number(body.max_tokens || body.max_completion_tokens) || 0, context }, account)
  // A prompt is sent exactly once, through the selected verified CLI login.
  const answer = await wbCliChat(event, body, control, target)
  const refusal = control.cliRefusal
  const attempt = { account: account.name, status: answer.status, durationMs: Date.now() - at,
    reason: refusal ? refusal.reason : answer.more ? 'accepted' : 'stopped', until: refusal?.until || 0 }
  wbLiveUpdate(live, { routing: { ...trace, attempts: [attempt] } }, account)
  if (refusal) wbRouteBlock(account, model, refusal).catch(() => {})
  if (answer.more) wbForwardStats.lastError = ''
  else wbForwardCountFailure(live)
  return answer
}

function wbModelListRow(id, name, kind, extra) {
  const row = { id: id, object: 'model', created: 0, owned_by: 'workbuddy', type: kind || 'chat', capabilities: [kind || 'chat'] }
  if (name) row.display_name = name
  if (extra && extra.contextWindow > 0) row.context_window = extra.contextWindow
  if (extra && extra.maxOutputTokens > 0) row.max_output_tokens = extra.maxOutputTokens
  return row
}

// Keep the historical scoped and prefixed IDs. Only the official CLI supplies
// model metadata, even if Kettu provider registration is turned off.
async function wbForwardModels(siteOnly) {
  if (siteOnly === 'workbuddy-ai') return { object: 'list', data: [] }
  const { models } = await wbCodeBuddyCatalog(await wbCodeBuddyPool(await wbReadSettings()), false)
  const data = models.map(model => {
    const row = wbModelListRow((siteOnly ? '' : 'workbuddy:') + model.id, model.name, 'chat', model)
    if (model.supportsImages) row.capabilities.push('images')
    if (model.supportsToolCall) row.capabilities.push('tools')
    if (model.supportsReasoning) row.capabilities.push('reasoning')
    return row
  })
  return { object: 'list', data }
}

async function wbForwardRequest(event) {
  const method = String(event.method || 'GET').toUpperCase()
  if (method === 'OPTIONS') return { status: 204, headers: { 'access-control-allow-origin': 'null' } }
  // LAN access (0.4.25): public /health, the user-key route /u[/<key>]/v1/... and /u[/<key>]/mcp,
  // and a user-key requirement for non-loopback callers on raw /v1/... and /mcp.
  const rawPath = String(event.path || '/')
  const access = await wbAccessResolve(event, rawPath)
  if (!access.ok) return access.answer
  const path = access.path
  const reqEvent = path === rawPath ? event : Object.assign({}, event, { path: path })
  // Legacy CLI-only headers remain optional and cannot select a login.
  const cliHeaders = Object.keys(event.headers || {}).filter(k => k.toLowerCase() === 'x-workbuddy-cli-only')
  const chatPath = /^\/v1\/(?:cn\/|intl\/)?(chat\/completions|responses|messages)\/?$/.exec(path)
  const format = chatPath?.[1] === 'chat/completions' ? 'chat' : chatPath?.[1]
  if (cliHeaders.length && (cliHeaders.length !== 1 || event.headers[cliHeaders[0]] !== '1' || !chatPath)) return wbCliFailure(wbCliError('required'))
  if (path === '/health' || path === '/health/' || path === '/v1/health') {
    const accounts = await wbListAccounts()
    return { status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ok: true, accounts: accounts.length, version: WB_VERSION }) }
  }
  const modelSite = /^\/v1\/(cn|intl)\/models\/?$/.exec(path)
  if (path === '/v1/models' || path === '/v1/models/' || modelSite) {
    if (method !== 'GET') return wbErrorResponse(405, modelSite ? 'Use GET for /v1/' + modelSite[1] + '/models' : 'Use GET for /v1/models')
    const wanted = modelSite ? (modelSite[1] === 'intl' ? 'workbuddy-ai' : 'workbuddy') : (reqEvent.query?.site === 'workbuddy-ai' ? 'workbuddy-ai' : reqEvent.query?.site === 'workbuddy' ? 'workbuddy' : '')
    if (!wbCliLocal(reqEvent)) return wbCliFailure(wbCliError('required'))
    try {
      return { status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify(await wbForwardModels(wanted)) }
    } catch (e) {
      return wbCliFailure(wbCliError(e.cliCode || 'store'))
    }
  }
  if (/^\/(?:mcp|v1\/(?:cn\/|intl\/)?(?:media|audio|images|videos|embeddings))(?:\/|$)/.test(path)) {
    return wbErrorResponse(410, 'CodeBuddy CLI does not provide this media service. No task was submitted.', { code: 'service_unavailable' })
  }
  if (!chatPath) return wbErrorResponse(404, 'Use POST /v1/chat/completions, /v1/responses, /v1/messages or GET /v1/models')
  if (!wbCliLocal(reqEvent, cliHeaders.length > 0)) return wbCliFailure(wbCliError('required'))
  event = reqEvent
  if (method !== 'POST') return wbErrorResponse(405, 'Use POST for ' + path)
  const live = wbLiveStart(reqEvent)
  wbLiveUpdate(live, { kind: format })
  const errorFormat = answer => {
    if (format !== 'messages') return answer
    const message = wbJsonParse(answer.body).value?.error?.message || 'CodeBuddy request failed'
    return { ...answer, body: JSON.stringify(wbMessagesError(answer.status, message)) }
  }
  const control = { cancelled: false, live, cliLocal: true, format }
  const run = async () => {
    let text
    try { text = await wbListenerBody(event) }
    catch (e) { return wbErrorResponse(e.status || 400, e.status === 413 ? e.message : 'Unable to read request body') }
    if (control.cancelled) return wbCliFailure(wbCliError('timeout'))
    const parsed = wbJsonParse(text)
    if (!parsed.ok || !wbCliObject(parsed.value)) return wbErrorResponse(400, 'Send a JSON object')
    let body = parsed.value
    if (typeof body.model === 'string' && /^(?:workbuddy(?:-ai)?:)?[a-z0-9][a-z0-9._-]{0,127}$/i.test(body.model)) {
      wbLiveUpdate(live, { requestedModel: body.model })
    }
    try {
      if (format === 'messages') body = wbMessagesToChat(body)
      if (format === 'responses') body = wbResponsesToChat(body)
    } catch (e) {
      if (e.cliCode) return wbCliFailure(wbCliError(e.cliCode))
      return wbErrorResponse(400, e.status === 400 ? e.message : 'Invalid content')
    }
    return wbForwardChat(event, body, control)
  }
  let timer
  // Leave five seconds for the plugin-host's answer to cross back to the
  // listener. Late opens are explicitly closed once their headers arrive.
  const deadline = new Promise((resolve) => {
    timer = setTimeout(() => {
      // Once the CLI accepted the input, preserve slow replies past the header
      // budget. Its in-flight read stays owned by the deferred response pump.
      if (control.releaseCliHeaders) { control.releaseCliHeaders(); return }
      control.cancelled = true
      if (control.cliJob) control.cliJob.close()
      if (event.bodyHandle && !control.plan) kettu.call('network.close', event.bodyHandle).catch(() => {})
      wbForwardCountFailure(control.live)
      wbForwardStats.lastError = 'headers: CodeBuddy 响应头等待超时'
      resolve(wbErrorResponse(504, 'CodeBuddy 响应头等待超时', { stage: 'headers' }))
    }, WB_FORWARD_DEADLINE)
  })
  try {
    const answer = await Promise.race([run(), deadline])
    if (!answer.more) {
      const parsedError = wbJsonParse(answer.body || '')
      const err = parsedError.ok && parsedError.value && parsedError.value.error
      wbLiveEnd(control.live, answer.status, err && err.message || 'Request failed', control.cancelled ? 'headers' : control.live.stage)
    }
    return answer.more ? answer : errorFormat(answer)
  } catch (e) {
    wbForwardCountFailure(control.live)
    const error = wbCliError(e.cliCode || 'failed')
    wbLiveEnd(control.live, error.status, error.message, control.live.stage)
    return errorFormat(wbCliFailure(error))
  } finally {
    clearTimeout(timer)
  }
}

function wbForwardPublic(accounts = []) {
  const full = String(wbForwardUrl || '')
  const m = /^https?:\/\/([^/]+)(\/.*)$/.exec(full)
  const host = m ? m[1] : ''
  return {
    running: !!full,
    address: host ? 'http://' + host : '',
    port: Number(host.split(':').pop()) || 0,
    defaultOrigin: 'http://127.0.0.1:' + WB_RELAY_DEFAULT_PORT,
    stats: { ...wbForwardStats,
      lastAccount: wbLiveRedact(wbForwardStats.lastAccount, accounts),
      lastModel: wbLiveRedact(wbForwardStats.lastModel, accounts),
      lastError: wbLiveRedact(wbForwardStats.lastError, accounts),
    },
  }
}
