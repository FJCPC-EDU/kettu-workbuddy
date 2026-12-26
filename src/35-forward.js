// kettu-workbuddy — the WorkBuddy request pipeline, ported from
// magpie-community/plugins packages/workbuddy/index.mjs (MIT).
// Every request the client sends through the local relay is shaped exactly the
// way WorkBuddy's own desktop CLI sends it: headers, stable
// conversation/turn IDs, FLAGGED channel checks, growth events, tool schema
// fitting, and post-reply /v2/report activity reporting.

'use strict'

const WB_FORWARD_LISTENER_NAME = 'WorkBuddy models'
const WB_FORWARD_MAX_BODY = 4 * 1024 * 1024
const WB_FORWARD_PART = 64 * 1024
const WB_FORWARD_DEADLINE = 25000
const WB_FORWARD_MAX_UPSTREAM = 8 * 1024 * 1024
const WB_FORWARD_TAIL = 16384
const WB_DEFAULT_SYSTEM = 'You are a helpful assistant.'
const WB_INSTRUCTIONS = ['<instructions>\n', '\n</instructions>']
const WB_CALL_TEXT = ' '
const WB_GROWTH_SEND = 'chat_request_send'
const WB_OPENAI_SDK = '7.39.0'
const WB_SDK_NODE = 'v22.21.1'
const WB_SDK_OS = 'Windows'
const WB_SDK_ARCH = 'x64'

// WorkBuddy's refused "unapproved channel" lines (FLAGGED in the official plugin), rewritten
// in one pass (one QuickJS regex scan instead of five over a multi-megabyte conversation).
const WB_FLAGGED = /You are Claude Code, Anthropic['’]s official CLI for Claude|Main branch \(you will usually use this for PRs\)|(?<!the )Codex CLI is an open source project led by OpenAI\.|You are an AI agent, powered by DeepSeek Harness\.?|Web GUI whose URL the runtime context names\.\s+When the user refers/gi
const WB_REFUSED = /unapproved channel|illegal api invocation/i
const WB_BAD_SIGNATURE = /thinking_signature_invalid|invalid\s+`?signature`?\s+in\s+`?thinking|block is bound to a differen/i
const WB_AFTER_TOOLS_REFUSED = /must end with a user message|["']code["']\s*:\s*["']?11153(?![\d.])/i
const WB_OFFLINE_TEXT = /model \[([^\]\s]{1,200})\] is offline since ([^\s()]{1,40})(?:\s*\(replacement:\s*([^\s()]{1,200})\))?/i
const WB_FILTER_SAYS = ["Sorry, I can't respond to this question."]

const WB_TYPES = ['string', 'number', 'integer', 'boolean', 'object', 'array', 'null']
const WB_SUB_ONE = ['items', 'additionalItems', 'unevaluatedItems', 'contains', 'not', 'if', 'then', 'else', 'propertyNames', 'additionalProperties', 'unevaluatedProperties']
const WB_SUB_LIST = ['anyOf', 'oneOf', 'allOf', 'prefixItems']
const WB_SUB_MAP = ['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas']
const WB_BOOL_OK = ['additionalProperties', 'unevaluatedProperties']
const WB_NAME_OK = /^[A-Za-z0-9_-]+$/
const WB_NUL_ESCAPE = /\\\\|\\0(?![0-9])/g

let wbForwardHandle = null
let wbForwardUrl = ''
let wbForwardStarting = null
const wbForwardStats = { started: 0, finished: 0, failed: 0, reports: 0, lastAt: 0, lastAccount: '', lastModel: '', lastError: '' }

// ---- helpers ----------------------------------------------------------------

/** The relay's origin (scheme + host + port), without its secret path. */
function wbForwardOrigin() {
  const full = String(wbForwardUrl || '')
  const m = /^https?:\/\/([^/]+)/.exec(full)
  return m ? 'http://' + m[1] : ''
}

async function wbForwardStart() {
  if (wbForwardHandle && wbForwardUrl) return { url: wbForwardUrl, handle: wbForwardHandle }
  if (wbForwardStarting) return wbForwardStarting
  wbForwardStarting = (async () => {
    try {
      // The relay's origin is allowed once in the plugin's url setting (prefilled to
      // http://127.0.0.1:57675): pin that port so the allowed origin never moves.
      // When the port is taken, Kettu picks a free one and the panel shows the new origin.
      let listener
      try {
        listener = await kettu.call('network.listen', { name: WB_FORWARD_LISTENER_NAME, port: WB_RELAY_DEFAULT_PORT })
      } catch (e) {
        listener = await kettu.call('network.listen', { name: WB_FORWARD_LISTENER_NAME })
      }
      wbForwardHandle = listener && listener.handle ? listener.handle : ''
      wbForwardUrl = String((listener && listener.url) || '')
      if (!wbForwardUrl) throw wbErr('network.listen 没有返回地址')
      return { url: wbForwardUrl, handle: wbForwardHandle }
    } finally {
      wbForwardStarting = null
    }
  })()
  return wbForwardStarting
}

async function wbListenerBody(event) {
  let text
  if (typeof event.body === 'string') {
    if (event.encoding === 'base64') {
      const decoded = await kettu.call('encoding.base64Decode', { data: event.body, output: 'utf8' })
      text = decoded && decoded.text !== undefined ? decoded.text : ''
    } else text = event.body
    if (wbTextOverLimit(text, WB_FORWARD_MAX_BODY)) throw wbErr('请求体过大（最多 4 MB）', { status: 413 })
    return text
  }
  if (!event.bodyHandle) return ''
  const parts = []
  let size = 0
  for (;;) {
    const part = await kettu.call('network.read', event.bodyHandle)
    if (part && part.data) {
      size += wbForwardBytes(part.data)
      if (size > WB_FORWARD_MAX_BODY) {
        await kettu.call('network.close', event.bodyHandle).catch(() => {})
        throw wbErr('请求体过大（最多 4 MB）', { status: 413 })
      }
      parts.push(part.data)
    }
    if (!part || part.done) break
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

function wbUpstreamError(status, headers, text, account) {
  const parsed = wbJsonParse(text || '')
  const env = parsed.ok && parsed.value && typeof parsed.value === 'object' ? parsed.value : {}
  const why = env.msg || env.message || (env.error && env.error.message) || wbScrubText(text, account) || 'HTTP ' + status
  const now = Date.now()
  // Keep the upstream reset instant (top-level, error/data/extra, or 6004 wall-clock text)
  // on the rewritten error body so routing still parses it after the message is scrubbed.
  const reset = env.reset_at || env.resetAt || (env.data || {}).reset_at || (env.data || {}).resetAt || wbRoutePickReset(env, now) || wbRouteResetFromText(text || '', now)
  return {
    status: status >= 400 && status <= 599 ? status : 502,
    headers: { 'content-type': 'application/json', ...(wbRouteHeader(headers, 'www-authenticate') ? { 'www-authenticate': wbRouteHeader(headers, 'www-authenticate') } : {}), ...(wbRouteHeader(headers, 'retry-after') ? { 'retry-after': wbRouteHeader(headers, 'retry-after') } : {}) },
    body: JSON.stringify({
      error: {
        message: wbScrubText(why, account),
        type: status === 401 ? 'authentication_error' : 'upstream_error',
        code: wbResponseCode(env) || (env.code !== undefined ? env.code : status),
        ...(reset ? { reset_at: reset } : {}),
        ...(env.requestId || env.request_id ? { request_id: env.requestId || env.request_id } : {}),
      },
    }),
  }
}

async function wbForwardReadAll(handle, maxBytes) {
  const parts = []
  let size = 0
  for (;;) {
    const part = await kettu.call('network.read', handle)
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
  const digest = await kettu.call('crypto.sha256', { data: salt + '|' + kind + '|' + pieces.join('') })
  return String(digest && digest.hex ? digest.hex : '').slice(0, 32) || (await wbRandomHex(32))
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

function wbScopeOf(account) {
  return String(account && account.uid || '') + '|' + String(account && account.enterpriseId || '') + '|'
}

async function wbAttendChat(headers, chat, session, who, salt) {
  const conv = wbConversationParts(chat, session)
  const turn = wbTurnParts(chat)
  const turnBase = turn.length ? await wbIdFor('turn', conv.concat(['|'], turn), salt) : ''
  const convBase = conv.length ? await wbIdFor('conversation', conv, salt) : ''
  const msg = await wbRandomHex(32)
  headers['X-Conversation-Message-ID'] = msg
  headers['X-Request-ID'] = msg
  const own = async (kind, base) => (who ? await wbIdFor(kind, ['account:' + who, '|', base], salt) : base)
  if (!headers['X-Conversation-Request-ID']) headers['X-Conversation-Request-ID'] = turnBase ? await own('turn', turnBase) : msg
  if (convBase && !headers['X-Conversation-ID']) headers['X-Conversation-ID'] = await own('conversation', convBase)
  return { message: msg, turn: headers['X-Conversation-Request-ID'], conv: headers['X-Conversation-ID'] || '' }
}

// ---- headers (sign + chatHeaders) -------------------------------------------

function wbCustomModel(model) {
  return typeof model === 'string' && /^custom(-local)?:/.test(model)
}

async function wbForwardChatHeaders(site, account, ids, model) {
  if (wbIdentityOf(account) !== 'desktop') return await wbBuildIdentityHeaders(site, account, ids, model)
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    Authorization: 'Bearer ' + account.access,
    'X-User-Id': account.uid || '',
    'X-Domain': wbDomainOf(account),
    'X-Product': 'SaaS',
    'X-IDE-Type': 'WorkBuddy',
    'User-Agent': wbCliAgent(site),
    'X-Requested-With': 'XMLHttpRequest',
    'X-Agent-Intent': 'craft',
    'X-Agent-Purpose': 'conversation',
    'X-IDE-Name': 'WorkBuddy',
    'X-IDE-Version': site.app,
  }
  if (account.enterpriseId) {
    headers['X-Enterprise-Id'] = account.enterpriseId
    headers['X-Tenant-Id'] = account.enterpriseId
  }
  if (wbCustomModel(model)) {
    delete headers['X-Private-Data']
    delete headers['X-Agent-Intent']
  } else headers['X-Private-Data'] = 'true'
  headers['X-Agent-Type'] = 'main'
  headers['X-Agent-Runtime'] = 'local-agent' // site.runtime on both builds
  headers['X-Stainless-Retry-Count'] = '0'
  headers['X-Stainless-Timeout'] = '1200'
  headers['X-Stainless-Lang'] = 'js'
  headers['X-Stainless-Package-Version'] = WB_OPENAI_SDK
  headers['X-Stainless-OS'] = WB_SDK_OS
  headers['X-Stainless-Arch'] = WB_SDK_ARCH
  headers['X-Stainless-Runtime'] = 'node'
  headers['X-Stainless-Runtime-Version'] = WB_SDK_NODE
  headers['X-Conversation-ID'] = ids.conv
  headers['X-Conversation-Request-ID'] = ids.turn
  headers['X-Root-Request-ID'] = ids.turn
  headers['X-Conversation-Message-ID'] = ids.message
  headers['X-Request-ID'] = ids.message
  // Desktop chat compat (hub wb_identity.py desktop_chat_compat): client trio, agent core, link
  // headers and baggage matching the built-in CLI child process that sends chat requests.
  headers['X-Agent-Core'] = 'agent-cli'
  Object.assign(headers, wbClientHeaders(site), await wbIdentityTrace(false))
  headers.baggage = 'buddyId=,buddyName=,codebuddy.session_id=' + ids.conv + ',codebuddy.conversation_request_id=' + ids.turn
  return headers
}

// ---- body shaping: systemOn / normalizeParts / unflag / asReasoning / callText ----

function wbUnflaggedText(match) {
  const head = match.charAt(0).toLowerCase()
  if (head === 'm') return 'Main branch (usually the base for PRs)'
  if (head === 'c') return 'The Codex CLI is an open source project led by OpenAI.'
  if (head === 'w') return 'Web GUI whose URL the runtime context names. The interface, when the user refers'
  if (match.slice(0, 12).toLowerCase() === 'you are clau') return "You are Claude Code, Anthropic's CLI for Claude"
  return 'You are an AI agent, powered by DeepSeek Harness.'
}
function wbUnflagged(text) {
  return text.replace(WB_FLAGGED, wbUnflaggedText)
}

function wbUnflag(messages) {
  let changed = false
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (typeof m.content === 'string') {
      const t = wbUnflagged(m.content)
      if (t === m.content) continue
      changed = true
      if (t.trim() || m.role !== 'system') m.content = t
      else messages.splice(i, 1)
    } else if (Array.isArray(m.content)) {
      const parts = []
      let here = false
      for (const p of m.content) {
        const t = p && typeof p.text === 'string' ? wbUnflagged(p.text) : null
        if (t === null || t === p.text) {
          parts.push(p)
          continue
        }
        here = true
        if (t.trim()) parts.push(Object.assign({}, p, { text: t }))
      }
      if (!here) continue
      changed = true
      if (parts.length || m.role !== 'system') m.content = parts
      else messages.splice(i, 1)
    }
  }
  return changed
}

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

function wbNormalizePart(p) {
  if (typeof p === 'string') return { type: 'text', text: p }
  if (!p || typeof p !== 'object') return null
  if (p.type === 'text' || p.type === 'image_url') return p
  if (p.type === 'input_text' || p.type === 'output_text') return { type: 'text', text: typeof p.text === 'string' ? p.text : '' }
  if (p.type === 'input_image') {
    const urlObj = p.image_url && typeof p.image_url === 'object' ? p.image_url : null
    const url = typeof p.image_url === 'string' && p.image_url ? p.image_url : urlObj && typeof urlObj.url === 'string' && urlObj.url ? urlObj.url : typeof p.url === 'string' && p.url ? p.url : ''
    const detail = (urlObj && urlObj.detail) || p.detail
    if (!url) return { type: 'text', text: '[attachment: image' + (p.file_id ? ', file_id=' + p.file_id : '') + ']' }
    return { type: 'image_url', image_url: { url: url, ...(detail ? { detail: detail } : {}) } }
  }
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
      const decoded = kettu.call('encoding.base64Decode', { data: b64, output: 'utf8' }).then((r) => (r && r.text) || '').catch(() => '')
      // Synchronous shape: decode in a pre-pass for text files (see wbNormalizePartsAsync).
      meta.push(wbFormatByteSize(wbBase64ByteLength(b64)))
      return { type: 'text', text: '[attachment: ' + meta.join(', ') + ']' }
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

async function wbNormalizeParts(messages) {
  let changed = false
  for (const m of messages) {
    if (!m || !Array.isArray(m.content)) continue
    let here = false
    for (const p of m.content) {
      if (!p || typeof p !== 'object' || (p.type !== 'text' && p.type !== 'image_url')) {
        here = true
        break
      }
    }
    if (!here) continue
    const out = []
    for (const p of m.content) {
      const n = await wbNormalizePartAsync(p)
      if (n) out.push(n)
    }
    m.content = out.length ? out : [{ type: 'text', text: '' }]
    changed = true
  }
  return changed
}

async function wbNormalizePartAsync(p) {
  if (typeof p === 'string') return { type: 'text', text: p }
  if (!p || typeof p !== 'object') return null
  if (p.type === 'text' || p.type === 'image_url') return p
  if (p.type === 'input_text' || p.type === 'output_text') return { type: 'text', text: typeof p.text === 'string' ? p.text : '' }
  if (p.type === 'input_image') {
    const urlObj = p.image_url && typeof p.image_url === 'object' ? p.image_url : null
    const url = typeof p.image_url === 'string' && p.image_url ? p.image_url : urlObj && typeof urlObj.url === 'string' && urlObj.url ? urlObj.url : typeof p.url === 'string' && p.url ? p.url : ''
    const detail = (urlObj && urlObj.detail) || p.detail
    if (!url) return { type: 'text', text: '[attachment: image' + (p.file_id ? ', file_id=' + p.file_id : '') + ']' }
    return { type: 'image_url', image_url: { url: url, ...(detail ? { detail: detail } : {}) } }
  }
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

function wbAsReasoning(messages) {
  let changed = false
  for (const m of messages) {
    if (!m || m.role !== 'assistant' || (m.reasoning_content === undefined && m.reasoning_details === undefined)) continue
    const text = wbReasoningOf(m)
    if (text && !(typeof m.reasoning === 'string' && m.reasoning)) m.reasoning = text
    delete m.reasoning_content
    delete m.reasoning_details
    changed = true
  }
  return changed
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

async function wbSystemOn(b) {
  if (!Array.isArray(b.messages) || !b.messages.length) return false
  let changed = await wbNormalizeParts(b.messages)
  if (wbUnflag(b.messages)) changed = true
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
  if (wbAsReasoning(b.messages)) changed = true
  if (wbCallText(b)) changed = true
  if (b.messages[0] && b.messages[0].role === 'system') return changed
  b.messages.unshift({ role: 'system', content: WB_DEFAULT_SYSTEM })
  return true
}

function wbTextOf(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.map((p) => (p && typeof p.text === 'string' ? p.text : '')).filter(Boolean).join('\n')
}

function wbSystemKey(chat) {
  const msgs = chat && chat.messages
  if (!Array.isArray(msgs)) return ''
  const key = msgs.filter((m) => m && m.role === 'system').map((m) => wbTextOf(m.content)).join('\n')
  return key.trim() === WB_DEFAULT_SYSTEM ? '' : key
}

function wbSystemAsUserOn(b) {
  const msgs = b && b.messages
  if (!Array.isArray(msgs)) return false
  let i = 0
  const lead = []
  for (; i < msgs.length && msgs[i] && msgs[i].role === 'system'; i++) lead.push(wbTextOf(msgs[i].content))
  const said = lead.join('\n\n').trim()
  const rest = msgs.slice(i).map((m) => (m && m.role === 'system' ? Object.assign({}, m, { role: 'user' }) : m))
  const moved = said && said !== WB_DEFAULT_SYSTEM
  if (!moved && rest.every((m, k) => m === msgs[i + k])) return false
  if (moved) {
    const text = WB_INSTRUCTIONS[0] + said + WB_INSTRUCTIONS[1]
    const u = rest.findIndex((m) => m && m.role === 'user')
    if (u < 0) rest.unshift({ role: 'user', content: text })
    else if (typeof rest[u].content === 'string') rest[u] = Object.assign({}, rest[u], { content: text + '\n\n' + rest[u].content })
    else if (Array.isArray(rest[u].content)) rest[u] = Object.assign({}, rest[u], { content: [{ type: 'text', text: text }].concat(rest[u].content) })
    else rest[u] = Object.assign({}, rest[u], { content: text })
  }
  b.messages = [{ role: 'system', content: WB_DEFAULT_SYSTEM }].concat(rest)
  return true
}

function wbCommaPausedOn(body, roles) {
  let changed = false
  for (const m of body.messages || []) {
    if (!m || (m.role !== 'system' && m.role !== 'assistant')) continue
    if (typeof m.content === 'string') {
      const t = wbUnflagged(m.content)
      if (t !== m.content) {
        m.content = t
        changed = true
        roles.add(m.role)
      }
    }
  }
  return changed
}

function wbReplyAfterToolsOn(body) {
  const msgs = body && body.messages
  if (!Array.isArray(msgs)) return false
  for (let i = msgs.length - 2; i >= 0; i--) {
    const m = msgs[i]
    if (!m) continue
    if (m.role === 'tool' || (m.role === 'user' && wbHasBlock(m, 'tool_result'))) {
      msgs.splice(i + 1, 0, { role: 'assistant', content: '' })
      return true
    }
  }
  return false
}

// ---- tool schema fitting (fitSchema / fitShape / objectRoot / typeUnions / fitTools) ----

function wbFitSchema(s, depth) {
  if (!s || typeof s !== 'object' || depth > 64) return false
  let changed = false
  if (Array.isArray(s)) {
    for (const v of s) if (wbFitSchema(v, depth + 1)) changed = true
    return changed
  }
  if (typeof s.pattern === 'string' && s.pattern.indexOf('\\0') >= 0) {
    const p = s.pattern.replace(WB_NUL_ESCAPE, (m) => (m === '\\\\' ? m : '\\u0000'))
    if (p !== s.pattern) {
      s.pattern = p
      changed = true
    }
  }
  if (s.pattern === '^[^\\uD800-\\uDFFF]*$') {
    delete s.pattern
    changed = true
  }
  if (Array.isArray(s.items)) {
    const list = s.items.filter((v) => v && typeof v === 'object')
    s.items = list.length === 0 ? {} : list.length === 1 ? list[0] : { anyOf: list }
    delete s.additionalItems
    changed = true
  }
  for (const v of Object.values(s)) if (wbFitSchema(v, depth + 1)) changed = true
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

function wbFitShape(s, depth) {
  if (!s || typeof s !== 'object' || Array.isArray(s) || depth > 64) return false
  let changed = false
  if (Object.prototype.hasOwnProperty.call(s, 'type')) {
    const list = (Array.isArray(s.type) ? s.type : [s.type]).map((t) => (typeof t === 'string' ? t.toLowerCase() : t)).filter((t) => WB_TYPES.indexOf(t) >= 0)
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
    at = at && typeof at === 'object' ? at[k] : undefined
  }
  return at && typeof at === 'object' && !Array.isArray(at) ? at : s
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
  let i = 1
  while (taken.has(candidate)) candidate = base + '_' + i++
  taken.add(candidate)
  return candidate
}

function wbFitTools(b) {
  const names = new Map()
  if (!Array.isArray(b.tools) || !b.tools.length) return { changed: false, names: names }
  let changed = false
  const taken = new Set()
  for (const t of b.tools) {
    const n = t && t.function && t.function.name
    if (typeof n === 'string' && WB_NAME_OK.test(n)) taken.add(n)
  }
  const theirs = new Map()
  for (const t of b.tools) {
    const fn = t && (t.type === 'function' || t.function) ? t.function : null
    if (!fn || typeof fn !== 'object') continue
    if (typeof fn.name === 'string' && !WB_NAME_OK.test(fn.name)) {
      const safe = wbSafeName(fn.name, taken)
      names.set(safe, fn.name)
      theirs.set(fn.name, safe)
      fn.name = safe
      changed = true
    }
    if (fn.parameters !== undefined) {
      if (!fn.parameters || typeof fn.parameters !== 'object' || Array.isArray(fn.parameters)) {
        fn.parameters = { type: 'object', properties: {} }
        changed = true
      } else {
        if (wbFitSchema(fn.parameters)) changed = true
        if (wbFitShape(fn.parameters)) changed = true
        if (wbTypeUnions(fn.parameters)) changed = true
        if (wbObjectRoot(fn.parameters)) changed = true
      }
    }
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
  const choice = b.tool_choice && b.tool_choice.function
  if (choice && theirs.has(choice.name)) choice.name = theirs.get(choice.name)
  return { changed: changed, names: names }
}

function wbFitToolChoice(body) {
  if (body.tool_choice && typeof body.tool_choice === 'object' && !Array.isArray(body.tool_choice) && body.tool_choice.function) {
    body.tool_choice = 'auto'
    return true
  }
  return false
}

// ---- default effort / withGrowth / stepOf / inputLengthOf ----

function wbNamesEffort(chat) {
  return !!(chat && typeof chat === 'object' && (chat.reasoning_effort !== undefined || (chat.reasoning && typeof chat.reasoning === 'object' && chat.reasoning.effort)))
}

// A chat whose output budget is 1024 tokens or less gets no default effort: short asks
// (titles, classifications) would otherwise spend the whole budget on reasoning (magpie SMALL_BUDGET).
const WB_SMALL_BUDGET = 1024

function wbWithDefaultEffort(chat, catalog) {
  if (!catalog || !Array.isArray(catalog) || !chat || typeof chat.model !== 'string') return false
  if (wbNamesEffort(chat)) return false
  const limit = chat.max_tokens !== undefined ? chat.max_tokens : chat.max_completion_tokens
  if (typeof limit === 'number' && limit > 0 && limit <= WB_SMALL_BUDGET) return false
  const item = catalog.find((m) => m && m.id === chat.model)
  if (!item || !item.reasoning || !item.defaultEffort) return false
  chat.reasoning_effort = item.defaultEffort
  return true
}

/** Display name of a model from the account's real catalogue; the id when it is not there. */
function wbCatalogModelName(catalog, id) {
  const model = String(id || '')
  if (Array.isArray(catalog)) {
    const hit = catalog.find((m) => m && m.id === model)
    if (hit && hit.name) return String(hit.name)
  }
  return model
}

function wbInputLengthOf(msgs) {
  for (let i = (msgs || []).length - 1; i >= 0; i--) {
    if (!msgs[i] || msgs[i].role !== 'user' || wbAnsweredBefore(msgs, i)) continue
    const c = msgs[i].content
    if (typeof c === 'string') return c.length
    if (!Array.isArray(c)) return 0
    return c.reduce((n, p) => n + (p && (p.type === undefined || p.type === 'text') && typeof p.text === 'string' ? p.text.length : 0), 0)
  }
  return 0
}

function wbWithGrowth(site, chat, conv, was, catalog) {
  if (!site.ai || !conv || !chat || !Array.isArray(chat.messages)) return false
  const vars = chat.extra_vars && typeof chat.extra_vars === 'object' && !Array.isArray(chat.extra_vars) ? Object.assign({}, chat.extra_vars) : {}
  let events = []
  if (typeof vars.growthEvent === 'string' && vars.growthEvent.trim()) {
    const parsed = wbJsonParse(vars.growthEvent)
    if (parsed.ok) events = Array.isArray(parsed.value) ? parsed.value : [parsed.value]
  }
  if (was) events = events.filter((e) => !(e && e.eventCode === WB_GROWTH_SEND && e.id === was))
  const model = typeof chat.model === 'string' ? chat.model : ''
  if (!events.some((e) => e && e.eventCode === WB_GROWTH_SEND && e.id === conv)) {
    events.push({
      eventCode: WB_GROWTH_SEND,
      id: conv,
      extra: { inputLength: wbInputLengthOf(chat.messages), requestModelId: model, requestModelName: wbCatalogModelName(catalog, model), mode: 'craft', command: '' },
    })
  }
  chat.extra_vars = Object.assign({}, vars, { growthEvent: JSON.stringify(events), initiator: vars.initiator === undefined ? 'user' : vars.initiator })
  return true
}

function wbWithVars(body, vars) {
  if (typeof body !== 'string') return body
  const i = body.lastIndexOf('}')
  if (i < 0) return body
  const open = /\{\s*$/.test(body.slice(0, i))
  return body.slice(0, i) + (open ? '' : ',') + '"extra_vars":' + JSON.stringify(vars) + '}' + body.slice(i + 1)
}

function wbStepOf(chat) {
  const msgs = chat.messages || []
  let step = 1
  let toolCalls = 0
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i]
    if (m && m.role === 'user') break
    if (m && m.role === 'assistant') {
      step++
      toolCalls += Array.isArray(m.tool_calls) ? m.tool_calls.length : 0
    }
  }
  return {
    model: typeof chat.model === 'string' ? chat.model : '',
    input: wbInputLengthOf(msgs),
    userSend: !!(msgs.length && msgs[msgs.length - 1] && msgs[msgs.length - 1].role === 'user'),
    step: step,
    toolCalls: toolCalls,
    history: msgs.filter((m) => m && (m.role === 'user' || m.role === 'assistant')).length,
  }
}

// ---- reply post-processing / activity reports -------------------------------

function wbFilterSaid(text) {
  return WB_FILTER_SAYS.some((line) => text.indexOf(line) >= 0)
}

function wbUnsaid(text) {
  if (!wbFilterSaid(text)) return text
  const out = []
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (!WB_FILTER_SAYS.some((said) => trimmed === said || trimmed === '\n' + said + '\n' || trimmed === said + '\n')) out.push(line)
  }
  return out.join('\n')
}

function wbInputCache(usage) {
  if (!usage || typeof usage !== 'object') return undefined
  const values = [(usage.prompt_tokens_details || {}).cached_tokens, usage.prompt_cache_hit_tokens, usage.cache_read_input_tokens, usage.cached_tokens, (usage.input_tokens_details || {}).cached_tokens, usage.cacheReadInputTokens].filter((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0)
  return values.find((n) => n > 0) ?? (values.length ? 0 : undefined)
}

function wbReplyFacts(tail) {
  const out = { finish: '', input: 0, output: 0, total: 0, cached: 0 }
  const reasons = [...tail.matchAll(/"finish_reason"\s*:\s*"([^"]+)"/g)]
  if (reasons.length) out.finish = reasons[reasons.length - 1][1]
  const num = (k) => {
    const m = [...tail.matchAll(new RegExp('"' + k + '"\\s*:\\s*(\\d+)', 'g'))]
    return m.length ? Number(m[m.length - 1][1]) : 0
  }
  out.input = num('prompt_tokens')
  out.output = num('completion_tokens')
  out.total = num('total_tokens') || out.input + out.output
  for (const line of tail.split(/\r?\n/)) {
    const parsed = wbJsonParse(line.replace(/^data:\s*/, ''))
    const cached = parsed.ok && parsed.value ? wbInputCache(parsed.value.usage) : undefined
    if (cached !== undefined && (cached > 0 || !out.cached)) out.cached = cached
  }
  return out
}

async function wbReportBase(site, account, code, salt) {
  return {
    eventCode: code,
    buddyId: '',
    buddyName: '',
    timezone: 'Asia/Shanghai',
    userId: account.uid || '',
    userNickname: account.name || '',
    product: 'SaaS',
    commit: site.build.commit,
    ideName: 'WorkBuddy',
    ideType: 'WorkBuddy',
    ideVersion: site.app,
    machineId: await wbDevice(account.uid || '', salt || '', 36),
    sessionId: await wbDevice(account.uid || '', String(salt || '') + ':session', 36),
    extName: 'workbuddy-desktop',
    extVersion: site.app,
    os: 'win32',
    arch: 'x64',
    osVersion: '10.0.19044',
    cpuModel: '11th Gen Intel(R) Core(TM) i5-11320H @ 3.20GHz',
    timestamp: Date.now(),
    reportDelay: 0,
    releaseDate: Date.parse(site.build.dates['win32-x64']),
    cpuCores: 8,
    memorySize: 16,
  }
}

async function wbReportEvents(site, account, step, facts, start, end, salt) {
  const base = (code) => wbReportBase(site, account, code, salt)
  const modelName = step.modelName || step.model
  const ids = {
    conversationId: step.conv,
    requestId: step.turn,
    traceId: step.message,
    rootRequestId: step.turn,
    parentConversationId: '',
    agentName: '',
    agentType: 'main',
    'codebuddy.session_id': step.conv,
    'codebuddy.conversation_request_id': step.turn,
  }
  const model = { requestModelId: step.model, requestModelName: modelName }
  const tokens = {
    inputToken: facts.input,
    outputToken: facts.output,
    totalToken: facts.total,
    cachedTokens: facts.cached,
    cachedWriteTokens: 0,
    cachedMissTokens: Math.max(0, facts.input - facts.cached),
  }
  const last = facts.finish !== 'tool_calls'
  const ok = { isSuccessful: true, messageErrorCode: '', finishReason: facts.finish || 'stop' }
  const first = [Object.assign(await base('chat_message_send'), ids, { messageId: step.message, ...model, historyCount: step.history, currentStepCount: step.step, totalStepCount: step.step, compactionCount: 0, presentAt: start, isContextTruncated: false })]
  const second = []
  if (step.userSend) {
    second.push(Object.assign(await base('chat_request_send'), { mode: 'craft', source: 'work', command: '', ...ids, ...model, inputLength: step.input, mentionContextCount: 0, presentAt: start, isPlan: false, isAutoExecuteTerminal: false, isAutoModify: false, codebaseEnable: false, isMaxMode: true, mentionContexts: [], knowledgeId: [], knowledgeName: [], codebaseId: '', inputAttemptId: '', recommendId: '', skillId: '', vcsType: '', vcsRepo: '', vcsBranchName: '', vcsRevId: '' }))
  }
  second.push(Object.assign(await base('chat_message_response'), ids, { messageId: step.message, ...model, responseModelId: step.model, totalStepCount: step.step, ...tokens, firstTokenAt: start, presentAt: end, ...ok }))
  second.push(Object.assign(await base('chat_message_status'), ids, { messageId: step.message, ...model, messageErrorCode: '0' }))
  const third = []
  if (last) {
    const noTrace = Object.assign({}, ids)
    delete noTrace.traceId
    second.push(Object.assign(await base('chat_request_response'), { mode: 'craft', ...noTrace, ...model, toolCallCount: step.toolCalls, ...tokens, presentAt: end, ...ok }))
    third.push(Object.assign(await base('agent_task_completed'), { mode: 'LOCAL', task_id: step.turn, duration_ms: Math.max(0, end - start), total_steps: step.step }))
    third.push(Object.assign(await base('chat_response_complete'), { conversationId: step.conv, requestId: step.turn, artifactType: '', source: 'work' }))
  }
  return [first, second, third].filter((e) => e.length)
}

async function wbSendReports(site, account, bodies, chatHeaders) {
  for (const body of bodies) {
    try {
      let identityHeaders = null
      if (wbIdentityOf(account) !== 'desktop') identityHeaders = await wbBuildIdentityHeaders(site, account, chatHeaders ? { conv: chatHeaders['X-Conversation-ID'], turn: chatHeaders['X-Conversation-Request-ID'] } : undefined)
      await wbHttp(site.endpoint + '/v2/report', {
        method: 'POST',
        headers: identityHeaders ? Object.assign(identityHeaders, { Accept: 'application/json, text/plain, */*' }) : {
          Accept: 'application/json, text/plain, */*',
          'Content-Type': 'application/json',
          'User-Agent': wbCliAgent(site),
          'X-Request-ID': await wbRandomHex(32),
          'X-Product': 'SaaS',
          Authorization: 'Bearer ' + account.access,
          'X-User-Id': account.uid || '',
          'X-Domain': wbDomainOf(account),
          'X-Requested-With': 'XMLHttpRequest',
          ...wbEnterpriseHeaders(account),
        },
        body: JSON.stringify(body),
        timeoutMs: 15000,
      })
      wbForwardStats.reports++
    } catch (e) {
      // Reports are best effort; a refusal never changes the answer sent to the caller.
    }
  }
}

// Incremental SSE line splitting: each chunk scans only itself plus the unfinished line tail
// it carries, never a re-split of a growing rest (QuickJS has no JIT and would pay O(n²)).
// Returns the complete lines of this chunk without their line endings.
function wbSseLines(state, data, done, maxRest) {
  let text = String(data || '')
  if (done) text += '\n'
  const cut = text.lastIndexOf('\n')
  if (cut < 0) {
    state.rest += text
    if (maxRest && state.rest.length > maxRest) throw wbErr('WorkBuddy 流事件过大')
    return []
  }
  const block = state.rest ? state.rest + text.slice(0, cut + 1) : text.slice(0, cut + 1)
  state.rest = text.slice(cut + 1)
  if (maxRest && state.rest.length > maxRest) throw wbErr('WorkBuddy 流事件过大')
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
  const message = { role: 'assistant', content: wbUnsaid(state.content) }
  if (state.reasoning) message.reasoning_content = state.reasoning
  if (state.toolCalls.size) message.tool_calls = [...state.toolCalls.values()]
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
function wbForwardSse(state, data, done) {
  for (const line of wbSseLines(state, data, done, 1024 * 1024)) {
    if (!line.startsWith('data:')) continue
    const raw = line.slice(5).trim()
    if (!raw) continue
    if (raw === '[DONE]') { state.terminal = true; continue }
    const parsed = wbJsonParse(raw)
    if (!parsed.ok || !parsed.value || typeof parsed.value !== 'object') throw wbErr('WorkBuddy 返回无效的流事件')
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
      throw wbErr('WorkBuddy 返回流内错误')
    }
    if (state.join) wbJoinChunk(state.join, chunk)
    for (const choice of chunk.choices || []) {
      state.choices = true
      if (choice.finish_reason) state.terminal = true
    }
  }
  if (done && (!state.choices || !state.terminal)) throw wbErr('WorkBuddy 回答未完成（upstream EOF）')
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
  for (const part of wbForwardSplitParts(text)) await kettu.call('network.write', id, part)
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
    try { await kettu.call('network.write', id, parts[i]) } catch (e) { return { writeError: e } }
  }
  if (!parts.length) {
    try { await kettu.call('network.finish', id); return {} } catch (e) { return { finishError: e } }
  }
  const [wr, fr] = await Promise.allSettled([kettu.call('network.write', id, parts[parts.length - 1]), kettu.call('network.finish', id)])
  return {
    ...(wr.status === 'rejected' ? { writeError: wr.reason } : {}),
    ...(fr.status === 'rejected' ? { finishError: fr.reason } : {}),
  }
}

function wbForwardHandleGone(message) {
  return /handle is unknown|what it stood for has ended|(?:other side|caller|connection|stream|handle).*(?:closed|ended|disconnected)/i.test(String(message || ''))
}

function wbForwardRespond(event, answer, account, start, step, salt, site, model, live, chatHeaders) {
  const streaming = answer.more
  // Both modes start their answer before reading the body. Aggregating a slow
  // stream inside network.request used to exceed the listener's 30 s deadline.
  const pump = async () => {
    let seen = '', size = 0, success = false, disconnected = false, ended = false, terminalWritten = false, heartbeat, failure = ''
    let firstByte = false, whole = null
    const state = { rest: '', choices: false, terminal: false, join: streaming ? null : wbJoinState() }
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
        await kettu.call('network.close', answer.upstreamHandle).catch(() => {})
      }
      if (!ended && !disconnected && !terminalWritten) heartbeat = setTimeout(ping, 10000)
    }
    heartbeat = setTimeout(ping, 10000)
    try {
      for (;;) {
        const part = await kettu.call('network.read', answer.upstreamHandle)
        if (disconnected) throw wbErr('调用方已断开连接')
        const data = part && part.data || ''
        const done = !!(part && part.done)
        if (!part) throw wbErr('WorkBuddy 返回无效的读取结果')
        if (!firstByte && data) {
          firstByte = true
          // First upstream bytes: tFirstByteMs is elapsed ms from the live row's startedAt.
          wbLiveUpdate(live, { tFirstByteMs: wbLiveElapsedMs(live) })
        }
        wbForwardSse(state, data, done)
        seen = (seen + data).slice(-WB_FORWARD_TAIL)
        if (streaming && data) {
          if (state.terminal) {
            // Everything from the terminator on is written together with finish.
            tail += data
            terminalWritten = true
          } else {
            try { await write(data) }
            catch (e) { disconnected = true; throw e }
          }
        }
        if (!streaming) {
          size += wbForwardBytes(data)
          if (size > WB_FORWARD_MAX_UPSTREAM) throw wbErr('WorkBuddy 的回答过大')
        }
        if (done) break
      }
      if (!streaming) {
        whole = wbJoinFinish(state.join, model, { messageId: step && step.message })
        tail = JSON.stringify(whole)
        terminalWritten = true
      }
      success = true
    } catch (e) {
      // Diagnostics contain a stage and scrubbed error, never request contents.
      wbForwardStats.lastError = wbScrubText('response: ' + (e.message || String(e)), account)
      failure = wbForwardStats.lastError
      await kettu.call('network.close', answer.upstreamHandle).catch(() => {})
      // No error event once the caller is gone or the terminator already arrived.
      if (!disconnected && !state.terminal) {
        const error = wbErrorResponse(502, 'WorkBuddy 回答中断：' + wbScrubText(e.message, account), { type: 'upstream_error' }).body
        tail += streaming ? 'data: ' + error + '\n\n' : error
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
          if (success) { success = false; failure = 'response: ' + wbScrubText(result.writeError.message || String(result.writeError), account) }
        } else if (result.finishError && success && !wbForwardHandleGone(result.finishError.message || String(result.finishError))) {
          success = false
          failure = 'caller: ' + wbScrubText(result.finishError.message || String(result.finishError), account)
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
      else {
        const latest = await wbLoadAccount(account.id).catch(() => null)
        const before = account.credits, after = latest && latest.credits
        if (before && after && after.at > before.at && Number.isFinite(before.total) && Number.isFinite(after.total) && before.total >= after.total) {
          Object.assign(facts, { credits: before.total - after.total, creditSource: 'balance-delta' })
        }
      }
      // End the record even if response/error logging failed. Reports follow
      // this finally block and can never leave the live row running.
      wbLiveEnd(live, 200, success ? '' : failure || 'Response interrupted', success ? 'complete' : 'response', account, facts)
      wbRouteSpeed(account, model, live, facts.usage, success).catch(() => {})
      if (success) wbForwardStats.finished++
      else { wbForwardCountFailure(live); wbForwardStats.lastError = failure || 'Response interrupted' }
      if (live && live.capture) {
        try { live.capture.resolve({ ok: success, output: success && whole ? JSON.stringify(whole) : '', messageId: (step && step.message) || '', error: failure }) } catch (e) {}
      }
    }
    if (success) {
      if (step) {
        try {
          const bodies = await wbReportEvents(site, account, step, wbReplyFacts(seen), start, Date.now(), salt)
          await wbSendReports(site, account, bodies, chatHeaders)
        } catch (e) { /* Activity reports are best effort after delivery. */ }
      }
    }
  }
  // network.write waits for this handler to return.
  pump().catch(() => console.error('forward response cleanup failed'))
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
    throw e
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
  const parts = wbTurnParts(body)
  const turnKey = parts.length ? await wbIdFor('route-turn', wbConversationParts(body, '').concat(['|'], parts), (await wbLoadState()).salt || '') : ''
  const tried = new Set(), attempts = []
  const trialTried = new Set()
  let pinAccount = '', fixedBody = body, finalAnswer, initialTrace
  // Counted once per request (a multi-megabyte body is slow to scan in QuickJS) and shared
  // by routing and the attempt below.
  const contextStats = wbContextStats(body)
  for (let n = 0; n < 8; n++) {
    wbForwardCheck(control)
    const selectOpts = control && control.live && control.live.capture ? { ignoreCatalog: true, context: contextStats, pinAccountId: pinAccount } : { context: contextStats, pinAccountId: pinAccount }
    pinAccount = ''
    const target = await wbRouteSelect(fixedBody, event.path || '', tried, turnKey, selectOpts)
    if (!initialTrace) initialTrace = target.trace
    const trace = Object.assign({}, initialTrace, { reason: target.trace.reason || (finalAnswer ? 'pool-exhausted' : 'no-candidates'), note: target.trace.note || initialTrace.note || '', attempts: attempts })
    wbLiveUpdate(control.live, { routing: trace, site: target.siteId, model: target.model, ...(target.account ? { stage: 'route' } : {}) })
    if (!target.account) {
      const answer = finalAnswer || wbErrorResponse(target.trace.skips.some((a) => ['rate-limit', 'trial-not-activated', 'balance-exhausted', 'balance-empty', 'balance-reserve', 'model-quota', 'model-quota-reserve'].includes(a.reason)) ? 429 : 503, target.error)
      wbForwardCountFailure(control.live)
      if (target.retryAfter) answer.headers['retry-after'] = String(target.retryAfter)
      return answer
    }
    const a = target.account, at = Date.now()
    tried.add(a.id)
    fixedBody = Object.assign({}, body, { model: target.siteId + ':' + target.model })
    const answer = await wbForwardChatAttempt(event, body, control, target, contextStats)
    const parsed = wbJsonParse(answer.body || ''), error = parsed.ok && parsed.value && parsed.value.error
    let refusal = !answer.more && wbRouteRefusal(answer.status, answer.headers || {}, answer.body || '')
    if (error && error.code === 'model-unavailable') refusal = { reason: 'model-unavailable', scope: 'model', until: 0, safe: true }
    if (error && error.code === 'context-too-small') refusal = { reason: 'context-too-small', scope: 'request', until: 0, safe: true }
    attempts.push({ account: a.name || a.id, status: answer.status, durationMs: Date.now() - at, reason: refusal ? refusal.reason : answer.more ? 'accepted' : 'stopped', until: refusal ? refusal.until : 0 })
    wbLiveUpdate(control.live, { routing: Object.assign({}, trace, { attempts: attempts }), accountName: a.name || a.id, uidTail: String(a.uid || '').slice(-6) }, a)
    // HTTP 429 / 14017 on an international account: activate the trial once, then retry the same account.
    if (refusal && refusal.trial && wbSite(a.site).ai && !trialTried.has(String(a.uid || a.id))) {
      trialTried.add(String(a.uid || a.id))
      const act = await wbActivateIntlTrial(a)
      if (act && act.activated) {
        await wbLog('国际版账号 ' + (a.name || a.id) + ' 已自动激活试用（地区 ' + (act.country || '-') + '，' + (act.trial_claimed ? '已领试用包' : act.trial_already ? '试用包已领过' : '未领试用包') + '），重试请求', 'ok', a)
        attempts[attempts.length - 1].reason = 'trial-activated'
        await wbRouteClearTrialBlock(a.id).catch(() => {})
        tried.delete(a.id)
        pinAccount = a.id
        n--
        continue
      }
      await wbLog('国际版账号 ' + (a.name || a.id) + ' 试用激活未完成（' + ((act && act.reason) || 'unknown') + '）', 'warn', a)
    }
    if (refusal) {
      if (['balance-exhausted', 'model-quota'].includes(refusal.reason)) {
        if (refusal.until) answer.headers['retry-after'] = String(Math.max(1, Math.ceil((refusal.until - Date.now()) / 1000)))
        else delete answer.headers['retry-after']
      }
      if (refusal.scope !== 'request') await wbRouteBlock(a, target.model, refusal)
    }
    if (answer.more || !refusal || !refusal.safe) { if (!answer.more) wbForwardCountFailure(control.live); else wbForwardStats.lastError = ''; return answer }
    finalAnswer = answer
  }
  wbForwardCountFailure(control.live)
  return finalAnswer || wbErrorResponse(503, 'Routing attempt limit reached')
}

async function wbForwardChatAttempt(event, body, control, target, sharedContext) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return wbErrorResponse(400, 'Send a JSON object such as {"model": "...", "messages": [...]}')
  if (!Array.isArray(body.messages) || !body.messages.length) return wbErrorResponse(400, 'messages must be a non-empty list')
  if (!target.model) return wbErrorResponse(400, 'model is required (use "<model id>", or "workbuddy:<id>" / "workbuddy-ai:<id>" to pick the build)')
  const requestIdentity = wbIdentityOf(target.account)
  const site = wbForwardSite(target.account)
  // Counts only: wbContextStats returns token estimates per category, never message text.
  const context = sharedContext !== undefined ? sharedContext : wbContextStats(body)
  wbLiveUpdate(control.live, { requestedModel: String(body.model || ''), model: target.model, site: site.id, accountName: target.account.name || target.account.id, uidTail: String(target.account.uid || '').slice(-6), messages: body.messages.length, tools: Array.isArray(body.tools) ? body.tools.length : 0, stream: body.stream !== false, maxTokens: Number(body.max_tokens || body.max_completion_tokens) || 0, stage: 'route', ...(context ? { context: context } : {}) }, target.account)
  const state = await wbLoadState()
  const salt = state.salt || ''
  const chat = JSON.parse(JSON.stringify(body))
  chat.model = target.model
  chat.stream = true // WorkBuddy only serves streamed chats

  // prepared(): systemOn → fitTools → toolChoiceOn, in the official plugin's order.
  await wbSystemOn(chat)
  wbFitTools(chat)
  wbFitToolChoice(chat)
  // Default reasoning effort from the signed-in account's /v3/config catalogue, as the CLI asks.
  let catalog = null
  try {
    const cfg = await wbGet(target.account, '/v3/config', { base: site.endpoint, forwardIdentity: requestIdentity, noRetry: true })
    const rows = wbCatalogFromConfig(cfg, { lang: site.billingLanguage })
    await wbRouteCatalog(target.account, rows, wbModelCapAliasGroups(cfg))
    const cli = (cfg && cfg.agents || []).find((a) => a && a.name === 'cli')
    if (cli && Array.isArray(cli.models) && !cli.models.includes(target.model)) return wbErrorResponse(409, 'Model unavailable for this account', { code: 'model-unavailable' })
    const row = rows.find((m) => m.id === target.model)
    if (row && row.contextWindow > 0 && (context ? context.total : 0) + Math.max(0, Number(body.max_tokens || body.max_completion_tokens) || 0) > row.contextWindow) return wbErrorResponse(409, 'Known model context is too small', { code: 'context-too-small' })
    // Read default efforts and real display names off the config when present.
    const models = (cfg && cfg.models) || []
    const ids = (cfg && cfg.agents || []).find((a) => a && a.name === 'cli')
    if (ids && Array.isArray(ids.models)) {
      catalog = ids.models.map((id) => {
        const d = models.find((m) => m && m.id === id) || {}
        const r = d.reasoning || {}
        const efforts = Array.isArray(r.supportedEfforts) ? r.supportedEfforts : r.effort ? [r.effort] : []
        return { id: id, name: d.name || id, reasoning: efforts.length > 0, defaultEffort: r.defaultEffort || (efforts.length ? efforts[0] : '') }
      })
    }
  } catch (e) {
    // No catalogue: the chat goes as it came, just as the official plugin does, and steps
    // fall back to the model id for display names (there is no static model table).
  }
  wbForwardCheck(control)
  if (!wbNamesEffort(chat)) wbWithDefaultEffort(chat, catalog)
  // Prompt-cache hint of the built-in CLI / desktop compat profile (vscode keeps its body as sent).
  if (requestIdentity !== 'vscode' && chat.cache_retention === undefined) chat.cache_retention = 'long'
  // tPreparedMs: routing + body preparation finished, elapsed ms from startedAt.
  wbLiveUpdate(control.live, { tPreparedMs: wbLiveElapsedMs(control.live) }, target.account)

  let account = target.account
  let res
  let renewed = false
  let headers = {}
  let identityIds
  // A Responses-bridge call always aggregates upstream (chat.completions joined to JSON).
  const wantStream = control && control.live && control.live.capture ? false : body.stream !== false
  const start = Date.now()
  for (;;) {
    try {
      account = Object.assign({}, await wbEnsureFresh(account), { identity: requestIdentity })
    } catch (e) {
      wbForwardStats.lastError = wbScrubText(e.message || String(e), account)
      await wbNoteAccountError(account, e)
      return wbErrorResponse(wbSignInGone(e) ? 401 : e.status || 502, '登录已过期或无法续期，请在 WorkBuddy 面板重新登录：' + (account.name || account.id), wbSignInGone(e) ? { code: 12153 } : {})
    }
    wbForwardStats.lastAccount = account.name || account.id
    wbForwardCheck(control)
    const ids = await wbAttendChat({}, chat, '', wbScopeOf(account), salt)
    identityIds = ids
    const previousConv = headers['X-Conversation-ID']
    headers = await wbForwardChatHeaders(site, account, ids, chat.model)
    const conv = headers['X-Conversation-ID'] || ''
    wbWithGrowth(site, chat, conv, previousConv, catalog)
    const payload = JSON.stringify(chat)
    const sendHeaders = Object.assign({}, headers)
    try {
      wbLiveUpdate(control.live, { stage: 'open' }, account)
      res = await wbForwardOpen(site.endpoint + '/v2/chat/completions', sendHeaders, payload, control)
    } catch (e) {
      // A transport failure is not an HTTP error response. Replaying it through
      // fetch could bill a second chat and hide the original stage of failure.
      if (control && control.cancelled) return wbErrorResponse(504, 'WorkBuddy 响应头等待超时')
      wbForwardStats.lastError = wbScrubText('open: ' + (e.message || String(e)), account)
      await wbLog('模型转发失败（open，' + target.model + '）：' + wbForwardStats.lastError, 'error', account)
      return wbErrorResponse(502, 'WorkBuddy 连接失败：' + wbScrubText(e.message, account), { type: 'upstream_error', stage: 'open' })
    }
    if (res && res.status === 401 && !renewed && account.refresh && /invalid_token/i.test(wbRouteHeader(res.headers, 'www-authenticate'))) {
      renewed = true
      const errorBody = res.handle ? await wbForwardReadAll(res.handle, 256 * 1024) : typeof res.body === 'string' ? res.body : ''
      try {
        account = Object.assign({}, await wbEnsureFresh(account, { force: true }), { identity: requestIdentity })
        continue
      } catch (e) {
          wbForwardStats.lastError = wbScrubText(errorBody || e.message, account).slice(0, 200)
        return wbUpstreamError(401, res.headers || {}, errorBody || e.message || String(e), account)
      }
    }
    break
  }
  if (res.status >= 400) {
    let text = ''
    if (res.handle) {
      try {
        text = await wbForwardReadAll(res.handle, 256 * 1024)
      } catch (e) {
        text = typeof res.body === 'string' ? res.body : ''
      }
    } else {
      text = typeof res.body === 'string' ? res.body : ''
    }
    if (!text && res.status === 401) {
      const latest = await wbLoadAccount(account.id)
      if (latest && latest.lastError) text = latest.lastError
      else if (latest && latest.expiredReason) text = latest.expiredReason
    }
    // The official loader's 400 retries: 11159 signature drop, comma passthrough,
    // system-as-user, tool-result ordering.
    if (res.status === 400) {
      let retried = null
      if (WB_BAD_SIGNATURE.test(text) && chat.messages) retried = wbDropUnsignedThinking(chat)
      if (!retried && WB_REFUSED.test(text)) {
        if (wbCommaPausedOn(chat, new Set())) retried = JSON.stringify(chat)
        if (!retried) {
          const sysKey = wbSystemKey(chat)
          if (sysKey && wbSystemAsUserOn(chat)) retried = JSON.stringify(chat)
        }
      }
      if (!retried && WB_AFTER_TOOLS_REFUSED.test(text) && wbReplyAfterToolsOn(chat)) retried = JSON.stringify(chat)
      if (retried) {
        const h2 = wbIdentityOf(account) === 'desktop' ? Object.assign({}, headers) : await wbForwardChatHeaders(site, account, identityIds, chat.model)
        if (wbIdentityOf(account) !== 'desktop') {
          wbWithGrowth(site, chat, h2['X-Conversation-ID'], headers['X-Conversation-ID'], catalog)
          retried = JSON.stringify(chat)
        }
        headers = h2
        try {
          const again = await wbForwardOpen(site.endpoint + '/v2/chat/completions', h2, retried, control)
          res = again
          text = again.status >= 400 ? await wbForwardReadAll(again.handle, 256 * 1024) : ''
        } catch (e) {
              return wbErrorResponse(e.status || 502, 'WorkBuddy 重发失败：' + wbScrubText(e.message, account), { type: 'upstream_error', stage: 'open' })
        }
      }
    }
    if (res.status >= 400) {
      wbForwardStats.lastError = wbScrubText(text, account).slice(0, 200)
      const refusal = wbRouteRefusal(res.status, res.headers || {}, text)
      if (refusal && refusal.revoked) await wbNoteAccountError(account, wbErr('登录被 WorkBuddy 撤销', { status: 401, signInGone: true }))
      await wbLog('模型转发被拒（' + target.model + '，HTTP ' + res.status + '）', 'warn', account)
      return wbUpstreamError(res.status, res.headers || {}, text, account)
    }
  }
  const step = wbRealmIsAi(account) && Array.isArray(chat.messages)
    ? Object.assign(wbStepOf(chat), {
        conv: headers['X-Conversation-ID'] || '',
        turn: headers['X-Conversation-Request-ID'] || '',
        message: headers['X-Conversation-Message-ID'] || '',
        modelName: wbCatalogModelName(catalog, target.model),
      })
    : null
  wbForwardCheck(control)
  wbLiveUpdate(control.live, { stage: 'response', status: res.status }, account)
  return wbForwardRespond(event, { more: wantStream, upstreamHandle: res.handle }, account, start, step, salt, site, chat.model, control.live, headers)
}

function wbRealmIsAi(account) {
  return wbSite(account.site).ai === true
}

function wbDropUnsignedThinking(chat) {
  const msgs = chat && chat.messages
  if (!Array.isArray(msgs)) return null
  let dropped = 0
  for (const m of msgs) {
    if (!m || m.role !== 'assistant' || !Array.isArray(m.content)) continue
    const kept = m.content.filter((p) => !(p && p.type === 'thinking' && !p.signature))
    if (kept.length === m.content.length) continue
    dropped++
    m.content = kept.length ? kept : [{ type: 'text', text: '' }]
  }
  return dropped ? JSON.stringify(chat) : null
}

/** OpenAI `/v1/models` entry for one catalogue row (chat) or media / fixed-service model. */
function wbModelListRow(id, name, kind, extra) {
  const row = { id: id, object: 'model', created: 0, owned_by: 'workbuddy', type: kind || 'chat', capabilities: [kind || 'chat'] }
  if (name) row.display_name = name
  if (extra && extra.contextWindow > 0) row.context_window = extra.contextWindow
  if (extra && extra.maxOutputTokens > 0) row.max_output_tokens = extra.maxOutputTokens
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
async function wbForwardModels(siteOnly) {
  const settings = await wbReadSettings()
  const withMedia = !(settings.media && settings.media.models === false)
  const sites = siteOnly === 'workbuddy' || siteOnly === 'workbuddy-ai' ? [siteOnly] : WB_SITE_IDS
  const accounts = (await wbListAccounts()).filter((a) => !a.expired)
  const out = []
  const push = (row) => {
    if (!out.some((x) => x.id === row.id)) out.push(row)
  }
  for (const siteId of sites) {
    const site = wbSite(siteId)
    const prefix = siteOnly ? '' : site.id + ':'
    const catalogAccounts = accounts.filter((a) => a.site === siteId && wbCatalogCapable(a))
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
        for (const m of full.rows) push(wbModelListRow(prefix + m.id, m.name, 'chat', { contextWindow: m.contextWindow, maxOutputTokens: m.maxOutputTokens }))
        addMedia(full.media)
      } catch (e) {
        // No static fallback: a failed catalogue read lists no models for this build.
      }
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
  // MCP Streamable HTTP endpoint on the same secret listener (non-chat models as agent tools).
  if (path === '/mcp' || path === '/mcp/') return await wbMcpRequest(reqEvent)
  if (path === '/health' || path === '/health/' || path === '/v1/health') {
    const accounts = await wbListAccounts()
    return { status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ok: true, accounts: accounts.length, version: WB_VERSION }) }
  }
  const modelSite = /^\/v1\/(cn|intl)\/models\/?$/.exec(path)
  if (path === '/v1/models' || path === '/v1/models/' || modelSite) {
    if (method !== 'GET') return wbErrorResponse(405, modelSite ? 'Use GET for /v1/' + modelSite[1] + '/models' : 'Use GET for /v1/models')
    const wanted = modelSite ? (modelSite[1] === 'intl' ? 'workbuddy-ai' : 'workbuddy') : (reqEvent.query && reqEvent.query.site === 'workbuddy-ai' ? 'workbuddy-ai' : reqEvent.query && reqEvent.query.site === 'workbuddy' ? 'workbuddy' : '')
    try {
      return { status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify(await wbForwardModels(wanted)) }
    } catch (e) {
      return wbErrorResponse(502, e.message || String(e))
    }
  }
  event = reqEvent
  if (!/^\/v1\/(cn\/|intl\/)?chat\/completions\/?$/.test(path)) {
    // Non-chat relay endpoints (messages / responses / images / videos / speech / embeddings / media lists)
    // share the same live record, routing and error shape as chat.
    const extra = /^\/v1\/(messages|responses|images\/|videos|media\/|audio\/|embeddings)/.test(path)
    if (!extra) return wbErrorResponse(404, 'Use POST /v1/chat/completions or GET /v1/models')
    const liveExtra = wbLiveStart(reqEvent)
    try {
      const relayed = await wbRelayDispatch(reqEvent, path, method, { cancel: false, handle: '', live: liveExtra })
      if (!relayed) { wbLiveEnd(liveExtra, 404, 'not found', 'prepare'); return wbErrorResponse(404, 'Use POST /v1/chat/completions or GET /v1/models') }
      // Streaming / deferred answers end their own live record when the body finishes.
      if (relayed.__deferred) return relayed
      // A response that owns its handle (Responses bridge) writes the body directly. Its chat
      // path ended the live record itself (success) or returned before starting (sync error).
      if (relayed.__deliver === 'direct') {
        if (relayed.status >= 400) wbLiveEnd(liveExtra, relayed.status, (relayed.body || '').slice(0, 120), liveExtra.stage === 'prepare' ? 'prepare' : liveExtra.stage)
        return relayed
      }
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
  if (method !== 'POST') return wbErrorResponse(405, 'Use POST for /v1/chat/completions')
  const live = wbLiveStart(reqEvent)
  const rejected = (status, reason) => {
    wbLiveEnd(live, status, reason, 'prepare')
    return wbErrorResponse(status, reason)
  }
  let text
  try {
    text = await wbListenerBody(event)
  } catch (e) {
    return rejected(e.status || 400, e.message || String(e))
  }
  if (!text.trim()) return rejected(400, 'Send a JSON body')
  const parsed = wbJsonParse(text)
  if (!parsed.ok) return rejected(400, 'Invalid JSON body')
  wbLiveUpdate(live, { requestedModel: String(parsed.value && parsed.value.model || '') })
  const control = { cancelled: false, handle: '', live: live }
  let timer
  // Leave five seconds for the plugin-host's answer to cross back to the
  // listener. Late opens are explicitly closed once their headers arrive.
  const deadline = new Promise((resolve) => {
    timer = setTimeout(() => {
      control.cancelled = true
      if (control.handle) kettu.call('network.close', control.handle).catch(() => {})
      wbForwardCountFailure(control.live)
      wbForwardStats.lastError = 'headers: WorkBuddy 响应头等待超时'
      resolve(wbErrorResponse(504, 'WorkBuddy 响应头等待超时', { stage: 'headers' }))
    }, WB_FORWARD_DEADLINE)
  })
  try {
    const answer = await Promise.race([wbForwardChat(event, parsed.value, control), deadline])
    if (!answer.more) {
      const parsedError = wbJsonParse(answer.body || '')
      const err = parsedError.ok && parsedError.value && parsedError.value.error
      wbLiveEnd(control.live, answer.status, err && err.message || 'Request failed', control.cancelled ? 'headers' : control.live.stage)
    }
    return answer
  } catch (e) {
    wbForwardCountFailure(control.live)
    wbLiveEnd(control.live, e.status || 502, e.message, control.live.stage)
    throw e
  } finally {
    clearTimeout(timer)
  }
}

function wbForwardPublic() {
  const full = String(wbForwardUrl || '')
  const m = /^https?:\/\/([^/]+)(\/.*)$/.exec(full)
  const host = m ? m[1] : ''
  return {
    running: !!full,
    address: host ? 'http://' + host : '',
    port: Number(host.split(':').pop()) || 0,
    defaultOrigin: 'http://127.0.0.1:' + WB_RELAY_DEFAULT_PORT,
    stats: Object.assign({}, wbForwardStats),
  }
}
