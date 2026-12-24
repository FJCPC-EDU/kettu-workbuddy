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

// WorkBuddy's refused "unapproved channel" lines (FLAGGED in the official plugin).
const WB_FLAGGED = [
  [/You are Claude Code, Anthropic['’]s official CLI for Claude/gi, "You are Claude Code, Anthropic's CLI for Claude"],
  [/Main branch \(you will usually use this for PRs\)/gi, 'Main branch (usually the base for PRs)'],
  [/(?<!the )Codex CLI is an open source project led by OpenAI\./gi, 'The Codex CLI is an open source project led by OpenAI.'],
  [/You are an AI agent, powered by DeepSeek Harness\.?/gi, 'You are an AI agent, powered by DeepSeek Harness.'],
  [/Web GUI whose URL the runtime context names\.\s+When the user refers/gi, 'Web GUI whose URL the runtime context names. The interface, when the user refers'],
]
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
    if (wbForwardBytes(text) > WB_FORWARD_MAX_BODY) throw wbErr('请求体过大（最多 4 MB）', { status: 413 })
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
function wbForwardBytes(text) {
  let bytes = 0
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    if (c < 0x80) bytes++
    else if (c < 0x800) bytes += 2
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length && text.charCodeAt(i + 1) >= 0xdc00 && text.charCodeAt(i + 1) <= 0xdfff) { bytes += 4; i++ }
    else bytes += 3
  }
  return bytes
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
  return {
    status: status >= 400 && status <= 599 ? status : 502,
    headers: { 'content-type': 'application/json', ...(headers && headers['www-authenticate'] ? { 'www-authenticate': headers['www-authenticate'] } : {}), ...(headers && headers['retry-after'] ? { 'retry-after': headers['retry-after'] } : {}) },
    body: JSON.stringify({
      error: {
        message: wbScrubText(why, account),
        type: status === 401 ? 'authentication_error' : 'upstream_error',
        code: env.code !== undefined ? env.code : status,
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

async function wbForwardAccount(siteId) {
  const accounts = (await wbListAccounts()).filter((a) => a.site === siteId && !a.expired)
  if (!accounts.length) throw wbErr('没有可用的 ' + wbSite(siteId).nameZh + ' 账号，请先在 WorkBuddy 面板登录', { status: 503 })
  accounts.sort((a, b) => Number(!!a.enterpriseId) - Number(!!b.enterpriseId) || (b.updatedAt || 0) - (a.updatedAt || 0))
  return accounts[0]
}

async function wbForwardPick(body, path) {
  const model = String((body && body.model) || '')
  const m = /^(workbuddy|workbuddy-ai):(.+)$/.exec(model)
  if (m) return { siteId: m[1] === 'workbuddy' ? 'workbuddy' : 'workbuddy-ai', model: m[2], explicit: true }
  if (String(path || '').indexOf('/intl/') >= 0) return { siteId: 'workbuddy-ai', model: model, explicit: false }
  if (String(path || '').indexOf('/cn/') >= 0) return { siteId: 'workbuddy', model: model, explicit: false }
  return { siteId: '', model: model, explicit: false }
}

async function wbForwardResolve(body, path) {
  const picked = await wbForwardPick(body, path)
  if (picked.siteId) return { account: await wbForwardAccount(picked.siteId), model: picked.model }
  if (picked.explicit) throw wbErr('未知的模型前缀：' + String(body.model))
  const accounts = (await wbListAccounts()).filter((a) => !a.expired)
  if (!accounts.length) throw wbErr('没有可用的 WorkBuddy 账号，请先在面板登录', { status: 503 })
  if (accounts.length === 1) return { account: accounts[0], model: picked.model }
  const personal = accounts.find((a) => a.site === 'workbuddy') || accounts[0]
  return { account: personal, model: picked.model }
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
      let h = 2166136261
      const text = JSON.stringify(part)
      for (let i = 0; i < text.length; i++) {
        h ^= text.charCodeAt(i)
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

function wbForwardChatHeaders(site, account, ids, model) {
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
  headers['X-Conversation-Message-ID'] = ids.message
  headers['X-Request-ID'] = ids.message
  return headers
}

// ---- body shaping: systemOn / normalizeParts / unflag / asReasoning / callText ----

function wbUnflagged(text) {
  for (const [re, to] of WB_FLAGGED) text = text.replace(re, to)
  return text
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
    if (JSON.stringify(want) !== JSON.stringify(s.type)) {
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

function wbWithDefaultEffort(chat, catalog) {
  if (!catalog || !Array.isArray(catalog) || !chat || typeof chat.model !== 'string') return false
  const item = catalog.find((m) => m && m.id === chat.model)
  if (!item || !item.reasoning || !item.defaultEffort) return false
  chat.reasoning_effort = item.defaultEffort
  return true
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

function wbWithGrowth(site, chat, conv, was) {
  if (!site.ai || !conv || !chat || !Array.isArray(chat.messages)) return false
  const vars = chat.extra_vars && typeof chat.extra_vars === 'object' && !Array.isArray(chat.extra_vars) ? Object.assign({}, chat.extra_vars) : {}
  let events = []
  if (typeof vars.growthEvent === 'string' && vars.growthEvent.trim()) {
    const parsed = wbJsonParse(vars.growthEvent)
    if (parsed.ok) events = Array.isArray(parsed.value) ? parsed.value : [parsed.value]
  }
  if (was) events = events.filter((e) => !(e && e.eventCode === WB_GROWTH_SEND && e.id === was))
  const model = typeof chat.model === 'string' ? chat.model : ''
  const entry = site.models.find((m) => m[0] === model)
  if (!events.some((e) => e && e.eventCode === WB_GROWTH_SEND && e.id === conv)) {
    events.push({
      eventCode: WB_GROWTH_SEND,
      id: conv,
      extra: { inputLength: wbInputLengthOf(chat.messages), requestModelId: model, requestModelName: entry ? entry[1] : model, mode: 'craft', command: '' },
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
  out.cached = ['cache_read_input_tokens', 'cacheReadInputTokens', 'cached_tokens', 'prompt_cache_hit_tokens'].map(num).find((n) => n > 0) || 0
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
  const name = site.models.find((m) => m[0] === step.model)
  const modelName = name ? name[1] : step.model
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

async function wbSendReports(site, account, bodies) {
  for (const body of bodies) {
    try {
      await wbHttp(site.endpoint + '/v2/report', {
        method: 'POST',
        headers: {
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

/** Join an SSE transcript into one OpenAI chat.completion (for stream:false requests). */
function wbJoinSse(text, model, ids) {
  let content = ''
  let reasoning = ''
  let finish = 'stop'
  let usage = null
  let created = 0
  const toolCalls = new Map()
  for (const line of String(text || '').split(/\r?\n/)) {
    const raw = line.trim()
    if (!raw.startsWith('data:')) continue
    const data = raw.slice(5).trim()
    if (!data || data === '[DONE]') continue
    const parsed = wbJsonParse(data)
    if (!parsed.ok) continue
    const chunk = parsed.value
    if (chunk && typeof chunk === 'object' && !Array.isArray(chunk)) {
      if (chunk.usage) usage = chunk.usage
      if (chunk.created) created = chunk.created
      for (const choice of chunk.choices || []) {
        if (choice.finish_reason) finish = choice.finish_reason
        const delta = choice.delta || choice.message || {}
        if (delta.content) content += delta.content
        if (delta.reasoning_content) reasoning += delta.reasoning_content
        if (delta.reasoning) reasoning += delta.reasoning
        for (const call of delta.tool_calls || []) {
          const index = call.index !== undefined ? call.index : 0
          const held = toolCalls.get(index) || { id: call.id || '', type: 'function', function: { name: '', arguments: '' } }
          if (call.id) held.id = call.id
          if (call.function) {
            if (call.function.name) held.function.name += call.function.name
            if (call.function.arguments) held.function.arguments += call.function.arguments
          }
          toolCalls.set(index, held)
        }
      }
    }
  }
  const message = { role: 'assistant', content: wbUnsaid(content) }
  if (reasoning) message.reasoning_content = reasoning
  if (toolCalls.size) message.tool_calls = [...toolCalls.values()]
  return {
    id: 'chatcmpl-' + String(ids && ids.messageId ? ids.messageId : ''),
    object: 'chat.completion',
    created: created || Math.floor(Date.now() / 1000),
    model: model,
    choices: [{ index: 0, message: message, finish_reason: finish }],
    ...(usage ? { usage: usage } : {}),
  }
}

// Validate SSE across arbitrary network.read boundaries. A clean transport EOF is
// not a successful model response unless a completion terminator was received.
function wbForwardSse(state, data, done) {
  const lines = (state.rest + data + (done ? '\n' : '')).split(/\r?\n/)
  state.rest = lines.pop()
  if (state.rest.length > 1024 * 1024) throw wbErr('WorkBuddy 流事件过大')
  for (const line of lines) {
    if (!line.startsWith('data:')) continue
    const raw = line.slice(5).trim()
    if (!raw) continue
    if (raw === '[DONE]') { state.terminal = true; continue }
    const parsed = wbJsonParse(raw)
    if (!parsed.ok || !parsed.value || typeof parsed.value !== 'object') throw wbErr('WorkBuddy 返回无效的流事件')
    const chunk = parsed.value
    if (chunk.error) throw wbErr('WorkBuddy 返回流内错误')
    for (const choice of chunk.choices || []) {
      state.choices = true
      if (choice.finish_reason) state.terminal = true
    }
  }
  if (done && (!state.choices || !state.terminal)) throw wbErr('WorkBuddy 回答未完成（upstream EOF）')
}

async function wbForwardWrite(id, text) {
  // Leave room for JSON escaping in the host IPC limit, including tool arguments.
  for (let offset = 0; offset < text.length;) {
    let end = Math.min(text.length, offset + WB_FORWARD_PART)
    const last = text.charCodeAt(end - 1)
    if (end < text.length && last >= 0xd800 && last <= 0xdbff) end--
    await kettu.call('network.write', id, text.slice(offset, end))
    offset = end
  }
}

function wbForwardRespond(event, answer, account, start, step, salt, site, model) {
  const streaming = answer.more
  // Both modes start their answer before reading the body. Aggregating a slow
  // stream inside network.request used to exceed the listener's 30 s deadline.
  const pump = async () => {
    let seen = '', size = 0, success = false, disconnected = false, ended = false, heartbeat
    const parts = []
    const state = { rest: '', choices: false, terminal: false }
    let writing = Promise.resolve()
    const write = (text) => {
      const sent = writing.then(() => wbForwardWrite(event.id, text))
      writing = sent.catch(() => {})
      return sent
    }
    // No disconnect event exists in this API. A write detects it even while an
    // upstream read waits. SSE comments / JSON whitespace do not change content.
    const ping = async () => {
      try {
        await write(streaming ? ': keep-alive\n\n' : ' ')
      } catch (e) {
        disconnected = true
        await kettu.call('network.close', answer.upstreamHandle).catch(() => {})
      }
      if (!ended && !disconnected) heartbeat = setTimeout(ping, 10000)
    }
    heartbeat = setTimeout(ping, 10000)
    try {
      for (;;) {
        const part = await kettu.call('network.read', answer.upstreamHandle)
        if (disconnected) throw wbErr('调用方已断开连接')
        const data = part && part.data || ''
        const done = !!(part && part.done)
        if (!part) throw wbErr('WorkBuddy 返回无效的读取结果')
        wbForwardSse(state, data, done)
        seen = (seen + data).slice(-WB_FORWARD_TAIL)
        if (streaming && data) await write(data)
        if (!streaming) {
          size += wbForwardBytes(data)
          if (size > WB_FORWARD_MAX_UPSTREAM) throw wbErr('WorkBuddy 的回答过大')
          parts.push(data)
        }
        if (done) break
      }
      if (!streaming) {
        const whole = wbJoinSse(parts.join(''), model, { messageId: step && step.message })
        await write(JSON.stringify(whole))
      }
      success = true
    } catch (e) {
      wbForwardStats.failed++
      // Diagnostics contain a stage and scrubbed error, never request contents.
      wbForwardStats.lastError = wbScrubText('response: ' + (e.message || String(e)), account)
      await kettu.call('network.close', answer.upstreamHandle).catch(() => {})
      if (!disconnected) {
        const error = wbErrorResponse(502, 'WorkBuddy 回答中断：' + wbScrubText(e.message, account), { type: 'upstream_error' }).body
        await write(streaming ? 'data: ' + error + '\n\n' : error).catch(() => {})
      }
      await wbLog('模型转发中断（response）：' + wbForwardStats.lastError, 'error', account)
    } finally {
      ended = true
      clearTimeout(heartbeat)
      await writing
      // Finish the caller before any best-effort activity reports.
      try {
        await kettu.call('network.finish', event.id)
      } catch (e) { success = false }
    }
    if (success) {
      wbForwardStats.finished++
      if (step) {
        const bodies = await wbReportEvents(site, account, step, wbReplyFacts(seen), start, Date.now(), salt)
        await wbSendReports(site, account, bodies)
      }
    }
  }
  // network.write waits for this handler to return.
  pump().catch(() => console.error('forward response cleanup failed'))
  return { status: 200, headers: { 'content-type': streaming ? 'text/event-stream' : 'application/json', 'cache-control': 'no-cache' }, more: true }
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
    if (JSON.stringify(payload).length > 900000 || wbForwardBytes(payload) > 900000) {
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
    return res
  } catch (e) {
    if (uploading) await kettu.call('network.close', uploading).catch(() => {})
    throw e
  }
}

// ---- main chat pipeline -----------------------------------------------------

async function wbForwardChat(event, body, control) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return wbErrorResponse(400, 'Send a JSON object such as {"model": "...", "messages": [...]}')
  if (!Array.isArray(body.messages) || !body.messages.length) return wbErrorResponse(400, 'messages must be a non-empty list')
  let target
  try {
    target = await wbForwardResolve(body, event.path || '')
  } catch (e) {
    return wbErrorResponse(e.status || 503, e.message || String(e))
  }
  if (!target.model) return wbErrorResponse(400, 'model is required (use "<model id>", or "workbuddy:<id>" / "workbuddy-ai:<id>" to pick the build)')
  const site = wbSite(target.account.site)
  const state = await wbLoadState()
  const salt = state.salt || ''
  const chat = Object.assign({}, body)
  chat.model = target.model
  chat.stream = true // WorkBuddy only serves streamed chats

  // prepared(): systemOn → fitTools → toolChoiceOn, in the official plugin's order.
  await wbSystemOn(chat)
  wbFitTools(chat)
  wbFitToolChoice(chat)
  // Default reasoning effort from the signed-in account's /v3/config catalogue, as the CLI asks.
  let catalog = null
  try {
    const cfg = await wbGet(target.account, '/v3/config', { base: site.endpoint })
    // Read default efforts off the config when present.
    const models = (cfg && cfg.models) || []
    const ids = (cfg && cfg.agents || []).find((a) => a && a.name === 'cli')
    if (ids && Array.isArray(ids.models)) {
      catalog = ids.models.map((id) => {
        const d = models.find((m) => m && m.id === id) || {}
        const r = d.reasoning || {}
        const efforts = Array.isArray(r.supportedEfforts) ? r.supportedEfforts : r.effort ? [r.effort] : []
        return { id: id, reasoning: efforts.length > 0, defaultEffort: r.defaultEffort || (efforts.length ? efforts[0] : '') }
      })
    }
  } catch (e) {
    // No catalogue: the chat goes as it came, just as the official plugin does.
  }
  wbForwardCheck(control)
  if (!wbNamesEffort(chat)) wbWithDefaultEffort(chat, catalog)

  wbForwardStats.started++
  wbForwardStats.lastAt = Date.now()
  wbForwardStats.lastModel = target.model
  let account = target.account
  let res
  let renewed = false
  let headers = {}
  const start = Date.now()
  for (;;) {
    try {
      account = await wbEnsureFresh(account)
    } catch (e) {
      wbForwardStats.failed++
      wbForwardStats.lastError = wbScrubText(e.message || String(e), account)
      return wbErrorResponse(401, '登录已过期或无法续期，请在 WorkBuddy 面板重新登录：' + (account.name || account.id))
    }
    wbForwardStats.lastAccount = account.name || account.id
    wbForwardCheck(control)
    const ids = await wbAttendChat({}, chat, '', wbScopeOf(account), salt)
    headers = wbForwardChatHeaders(site, account, ids, chat.model)
    const conv = headers['X-Conversation-ID'] || ''
    wbWithGrowth(site, chat, conv)
    const payload = JSON.stringify(chat)
    const sendHeaders = Object.assign({}, headers)
    try {
      res = await wbForwardOpen(site.endpoint + '/v2/chat/completions', sendHeaders, payload, control)
    } catch (e) {
      // A transport failure is not an HTTP error response. Replaying it through
      // fetch could bill a second chat and hide the original stage of failure.
      if (control && control.cancelled) return wbErrorResponse(504, 'WorkBuddy 响应头等待超时')
      wbForwardStats.failed++
      wbForwardStats.lastError = wbScrubText('open: ' + (e.message || String(e)), account)
      await wbLog('模型转发失败（open，' + target.model + '）：' + wbForwardStats.lastError, 'error', account)
      return wbErrorResponse(502, 'WorkBuddy 连接失败：' + wbScrubText(e.message, account), { type: 'upstream_error', stage: 'open' })
    }
    if (res && res.status === 401 && !renewed && account.refresh && /invalid_token/i.test(String((res.headers || {})['www-authenticate'] || ''))) {
      renewed = true
      const errorBody = res.handle ? await wbForwardReadAll(res.handle, 256 * 1024) : typeof res.body === 'string' ? res.body : ''
      try {
        account = await wbEnsureFresh(account, { force: true })
        continue
      } catch (e) {
        wbForwardStats.failed++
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
        const h2 = Object.assign({}, headers)
        try {
          const again = await wbForwardOpen(site.endpoint + '/v2/chat/completions', h2, retried, control)
          res = again
          text = again.status >= 400 ? await wbForwardReadAll(again.handle, 256 * 1024) : ''
        } catch (e) {
          wbForwardStats.failed++
          return wbErrorResponse(e.status || 502, 'WorkBuddy 重发失败：' + wbScrubText(e.message, account), { type: 'upstream_error', stage: 'open' })
        }
      }
    }
    if (res.status >= 400) {
      wbForwardStats.failed++
      wbForwardStats.lastError = wbScrubText(text, account).slice(0, 200)
      if (res.status === 401) await wbNoteAccountError(account, wbErr('登录被 WorkBuddy 拒绝（401）', { status: 401 }))
      await wbLog('模型转发被拒（' + target.model + '，HTTP ' + res.status + '）', 'warn', account)
      return wbUpstreamError(res.status, res.headers || {}, text, account)
    }
  }
  const step = wbRealmIsAi(account) && Array.isArray(chat.messages)
    ? Object.assign(wbStepOf(chat), {
        conv: headers['X-Conversation-ID'] || '',
        turn: headers['X-Conversation-Request-ID'] || '',
        message: headers['X-Conversation-Message-ID'] || '',
      })
    : null
  wbForwardCheck(control)
  return wbForwardRespond(event, { more: body.stream !== false, upstreamHandle: res.handle }, account, start, step, salt, site, chat.model)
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

async function wbForwardModels() {
  const accounts = (await wbListAccounts()).filter((a) => !a.expired)
  const out = []
  for (const account of accounts) {
    const site = wbSite(account.site)
    let models = site.models.map((row) => ({ id: row[0], name: row[1] }))
    try {
      const catalog = await wbModelCatalog(account)
      if (catalog.length) models = catalog.map((m) => ({ id: m.id, name: m.name || m.id }))
    } catch (e) {}
    for (const m of models) {
      if (out.some((x) => x.id === site.id + ':' + m.id)) continue
      out.push({ id: site.id + ':' + m.id, object: 'model', created: 0, owned_by: 'workbuddy', ...(m.name ? { display_name: m.name } : {}) })
    }
  }
  return { object: 'list', data: out }
}

async function wbForwardRequest(event) {
  const path = String(event.path || '/')
  const method = String(event.method || 'GET').toUpperCase()
  if (method === 'OPTIONS') return { status: 204, headers: { 'access-control-allow-origin': 'null' } }
  if (path === '/health' || path === '/v1/health') {
    const accounts = await wbListAccounts()
    return { status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ok: true, accounts: accounts.length, version: WB_VERSION }) }
  }
  if (path === '/v1/models' || path === '/v1/models/') {
    if (method !== 'GET') return wbErrorResponse(405, 'Use GET for /v1/models')
    try {
      return { status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify(await wbForwardModels()) }
    } catch (e) {
      return wbErrorResponse(502, e.message || String(e))
    }
  }
  if (!/^\/v1\/(cn\/|intl\/)?chat\/completions\/?$/.test(path)) return wbErrorResponse(404, 'Use POST /v1/chat/completions or GET /v1/models')
  if (method !== 'POST') return wbErrorResponse(405, 'Use POST for /v1/chat/completions')
  let text
  try {
    text = await wbListenerBody(event)
  } catch (e) {
    return wbErrorResponse(e.status || 400, e.message || String(e))
  }
  if (!text.trim()) return wbErrorResponse(400, 'Send a JSON body')
  const parsed = wbJsonParse(text)
  if (!parsed.ok) return wbErrorResponse(400, 'Invalid JSON body')
  const control = { cancelled: false, handle: '' }
  let timer
  // Leave five seconds for the plugin-host's answer to cross back to the
  // listener. Late opens are explicitly closed once their headers arrive.
  const deadline = new Promise((resolve) => {
    timer = setTimeout(() => {
      control.cancelled = true
      if (control.handle) kettu.call('network.close', control.handle).catch(() => {})
      wbForwardStats.failed++
      wbForwardStats.lastError = 'headers: WorkBuddy 响应头等待超时'
      resolve(wbErrorResponse(504, 'WorkBuddy 响应头等待超时', { stage: 'headers' }))
    }, WB_FORWARD_DEADLINE)
  })
  try {
    return await Promise.race([wbForwardChat(event, parsed.value, control), deadline])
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
