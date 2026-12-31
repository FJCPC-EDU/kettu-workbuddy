// kettu-workbuddy — non-chat relay endpoints on the same loopback listener:
//   Anthropic  POST /v1/messages (+ /v1/cn/messages) — domestic models only
//   Responses  POST /v1/responses — text and function-call bridge onto the chat pipeline
//   Images     POST /v1/images/generations, /v1/images/edits
//   Videos     POST /v1/videos[/generations], GET /v1/videos/{id}, POST /v1/videos/{id}/cancel
//   Media list GET /v1/media/tasks, GET /v1/media/models
//   Speech     POST /v1/audio/speech, /v1/audio/transcriptions (translations refused)
//   Embeddings POST /v1/embeddings
// Protocol notes: workbuddy2api-hub wb_media*.py / wb_audio.py / wb_embeddings.py and the
// Magpie WorkBuddy plugin (speech, //1/messages); all pure logic lives in 36-media.js.

'use strict'

const WB_MEDIA_TASKS_KEY = 'media-tasks'
let wbMediaTasksMem = null
let wbMediaTasksLoading = null
const wbMediaPolls = new Map()
const wbMediaCancellations = new Map()
const wbVideoSubmissions = new Map()
const wbMediaTrackingPending = new Set()
let wbMediaWrite = Promise.resolve()

function wbAnthropicError(status, message, type, extra) {
  const t = type || (status === 401 ? 'authentication_error' : status === 429 ? 'rate_limit_error' : status >= 500 ? 'api_error' : 'invalid_request_error')
  return { status: status, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'error', error: { type: t, message: String(message || 'WorkBuddy error'), ...extra } }) }
}

function wbMessagesError(answer) {
  const { message, code, retry_after, reset_at } = wbJsonParse(answer.body).value?.error || {}
  const result = wbAnthropicError(answer.status, message, undefined, { code, retry_after, reset_at })
  return { ...answer, body: result.body }
}

function wbMediaJson(status, payload, extraHeaders) {
  return { status: status, headers: Object.assign({ 'content-type': 'application/json' }, extraHeaders || {}), body: JSON.stringify(payload) }
}

function wbMediaErrAnswer(f, extra) {
  const h = wbMediaFailureHttp(f)
  return wbErrorResponse(h.status, h.error.message, Object.assign({ type: h.error.type, code: h.error.code }, extra || {}))
}

/** Media requests use the same WorkBuddy login as chat. */
async function wbRelayHeaders(site, account, model, kind) {
  const salt = (await wbLoadState()).salt || ''
  const hex = await wbRandomHex(32)
  const ids = { message: hex, turn: hex, conv: await wbRelayConversationId(account.id, String(salt) + ':relay:' + (kind || 'media'), 32) }
  const headers = await wbForwardChatHeaders(site, account, ids, model || '')
  if (kind === 'speech') {
    return Object.assign({}, headers, { Accept: 'text/event-stream' })
  }
  if (kind === 'embedding') {
    return Object.assign({}, headers, { Accept: 'application/json' })
  }
  return headers
}

/** Reassemble binary reads before encoding; each host read can have its own padding. */
async function wbRelayImageBase64(url) {
  // Only a known WorkBuddy service may supply generated image bytes. Other
  // hosting origins keep their returned URL, with no extra network permission.
  if (!WB_SITE_IDS.some(id => typeof url === 'string' && url.startsWith(wbSite(id).endpoint + '/'))) return ''
  const maxEncoded = 1024 * 1024
  const res = await kettu.call('network.open', url, { method: 'GET', timeoutMs: 30000 })
  const parts = []
  let size = 0, done = false
  try {
    if (res?.status !== 200) return ''
    do {
      const part = res.handle ? await kettu.call('network.read', res.handle, { encoding: 'base64' }) : { data: res.body, done: true }
      if (!part) return ''
      done = part.done === true
      if (!part.data) continue
      const data = typeof part.data === 'string' ? part.data : ''
      if (data.length > maxEncoded || !/^[A-Za-z0-9+/]+={0,2}$/.test(data) || (data.includes('=') && data.length % 4 !== 0)) return ''
      const bytes = wbBase64ToBytes(data)
      if (!bytes || 4 * Math.ceil((size + bytes.length) / 3) > maxEncoded) return ''
      parts.push(bytes)
      size += bytes.length
    } while (!done)
    const bytes = new Uint8Array(size)
    let offset = 0
    for (const part of parts) { bytes.set(part, offset); offset += part.length }
    return wbBytesToBase64(bytes)
  } finally {
    if (res?.handle && !done) await kettu.call('network.close', res.handle).catch(() => {})
  }
}

/** Sends one JSON POST and reads the whole (bounded) answer; HTTP >= 400 is returned, not thrown. */
async function wbRelayPostJson(url, headers, payload, timeoutMs, beforeDispatch, control) {
  const body = typeof payload === 'string' ? payload : JSON.stringify(payload)
  const chunked = typeof payload !== 'string' && (body.length > 900000 || JSON.stringify(body).length > 900000 || wbForwardBytes(body) > 900000)
  if (beforeDispatch) await beforeDispatch()
  wbForwardCheck(control)
  let handleOpen = null
  const closeUpload = () => {
    const handle = handleOpen
    handleOpen = null
    if (handle) return kettu.call('network.close', handle).catch(() => {})
  }
  let res
  try {
    if (typeof payload === 'string') {
      // Multipart bytes are decoded per write; split on base64 quartets.
      const started = await kettu.call('network.start', url, { method: 'POST', headers: headers })
      handleOpen = started && started.handle
      wbForwardCheck(control)
      if (!handleOpen) throw wbErr('无法开始上传')
      if (control) control.closeUpload = closeUpload
      for (let i = 0; i < payload.length; i += WB_FORWARD_PART) {
        if (await kettu.call('network.write', handleOpen, payload.slice(i, i + WB_FORWARD_PART), { encoding: 'base64' }) === false) throw wbErr('上传写入失败')
        wbForwardCheck(control)
      }
      // After handing the complete body to finish, cancellation cannot undo submission.
      if (control) control.closeUpload = null
      res = await kettu.call('network.finish', handleOpen, { timeoutMs: Math.min(60000, timeoutMs || 30000) })
    } else if (chunked) {
      const started = await kettu.call('network.start', url, { method: 'POST', headers })
      handleOpen = started && started.handle
      if (!handleOpen) throw wbErr('无法开始上传')
      await wbForwardWrite(handleOpen, body)
      res = await kettu.call('network.finish', handleOpen, { timeoutMs: Math.min(60000, timeoutMs || 30000) })
    } else {
      res = await kettu.call('network.open', url, { method: 'POST', headers: headers, body: body, timeoutMs: Math.min(60000, timeoutMs || 30000) })
    }
  } catch (e) {
    await closeUpload()
    wbForwardCheck(control)
    throw wbErr('WorkBuddy 网络请求失败', { network: true })
  } finally {
    if (control) control.closeUpload = null
  }
  if (control?.cancelled) {
    if (res?.handle) await kettu.call('network.close', res.handle).catch(() => {})
    wbForwardCheck(control)
  }
  if (!res || !res.status) throw wbErr('WorkBuddy 没有返回响应', { network: true, status: 0 })
  let text = typeof res.body === 'string' ? res.body : ''
  if (res.handle) {
    const parts = []
    let size = 0, responseHandle = res.handle
    // The response is owned separately from the upload, even if Kettu reuses its handle.
    const closeResponse = () => {
      const handle = responseHandle
      responseHandle = null
      if (handle) return kettu.call('network.close', handle).catch(() => {})
    }
    // Binary relay responses (WAV audio, image bytes) are read as base64 so the host does not
    // decode their bytes as UTF-8 text; JSON/SSE answers are read as text.
    const ctype = String((res.headers && (res.headers['content-type'] || res.headers['Content-Type'])) || '').toLowerCase()
    const binaryRead = /^(audio|image|video|application\/octet-stream)/.test(ctype)
    if (control) control.closeResponse = closeResponse
    try {
      for (;;) {
        const part = await kettu.call('network.read', responseHandle, binaryRead ? { encoding: 'base64' } : undefined)
          .catch(() => { throw wbErr('WorkBuddy 响应读取失败', { network: true }) })
        if (part?.done) responseHandle = null // The host closes the handle on the last part.
        wbForwardCheck(control)
        const data = part && part.data ? String(part.data) : ''
        if (data) {
          size += data.length
          if (size > WB_FORWARD_MAX_UPSTREAM) throw wbErr('WorkBuddy 的回答过大', { status: 502 })
          parts.push(data)
        }
        if (!part || part.done) break
      }
      text = parts.join('')
    } finally {
      if (control) control.closeResponse = null
      await closeResponse()
    }
  }
  return { status: res.status, headers: res.headers || {}, text: text }
}

/** Sends a JSON POST with one 401 invalid_token renewal retry. Returns {status, headers, text, account}. */
async function wbRelayAuthed(account, kind, buildRequest, dispatch) {
  let a = account
  let renewed = false
  for (;;) {
    a = await wbEnsureFresh(a)
    const site = wbSite(a.site)
    const req = await buildRequest(a, site)
    const headers = await wbRelayHeaders(site, a, req.model || '', kind)
    if (req.multipart) headers['Content-Type'] = req.multipart
    const sendPayload = req.raw ? req.raw : req.payload
    const res = await wbRelayPostJson(req.url, headers, sendPayload, req.timeoutMs, dispatch && dispatch.before, req.control)
    wbForwardCheck(req.control)
    if (res.status >= 400 && wbRevokedResponse(res.headers, res.text)) {
      await wbMarkExpired(a, '登录已被 WorkBuddy 撤销')
      return { ...res, account: a, signInGone: true }
    }
    if (res.status === 401 && !renewed && wbRefreshable(a) && wbCanRenewChallenge(res.headers, res.text)) {
      if (dispatch) await dispatch.refused()
      renewed = true
      try {
        const fresh = await wbEnsureFresh(a, { force: true })
        if (!wbRecoveredAccess(a, fresh)) return Object.assign({}, res, { account: a })
        a = fresh
        continue
      } catch (e) {
        await wbNoteAccountError(a, e)
        return { ...res, account: a, signInGone: wbSignInGone(e) }
      }
    }
    return Object.assign({}, res, { account: a })
  }
}

function wbRelayStatusError(res, kind, phase) {
  const env = wbParseEnvelope(res)
  const f = wbMediaFailure(res.status, env && (env.msg || env.message) ? JSON.stringify(env) : res.text || '', phase || kind)
  return f
}

/**
 * Shared multi-account loop for non-chat relay calls.
 * run(account, site, target) returns { answer } or { refusal, answer } where refusal comes from wbRouteRefusal.
 * Account-level restrictions (403 / restricted) never rotate to another account.
 */
async function wbRelayLoop(event, routeBody, control, opts) {
  const tried = new Set()
  let lastAnswer = null
  const targetModel = opts.liveModel || opts.blockModel || opts.scopeModel
  for (let n = 0; n < 8; n++) {
    const target = await wbRouteSelect(routeBody || {}, event.path || '', tried, '', { ignoreCatalog: true, scopeModel: opts.scopeModel, blockModel: targetModel })
    wbLiveUpdate(control.live, { routing: target.trace, site: target.siteId, model: opts.liveModel || opts.blockModel || target.model || opts.scopeModel, ...(target.account ? { stage: 'route' } : {}) })
    if (!target.account) {
      if (!lastAnswer) lastAnswer = wbErrorResponse(target.trace.skips.some((a) => ['rate-limit', 'trial-not-activated', 'balance-exhausted', 'balance-empty', 'balance-reserve', 'model-quota', 'model-quota-reserve'].includes(a.reason)) ? 429 : 503, target.error)
      wbForwardCountFailure(control.live)
      return lastAnswer
    }
    const a = target.account
    tried.add(a.id)
    wbLiveUpdate(control.live, { model: opts.liveModel || target.model || opts.scopeModel, requestedModel: opts.liveModel || target.model || opts.scopeModel, accountName: a.name || a.id, uidTail: String(a.uid || '').slice(-6) }, a)
    const got = await opts.run(a, target)
    if (!got.refusal) return got.answer
    const refusal = got.refusal
    lastAnswer = got.answer
    if (refusal.scope !== 'request' && refusal.reason !== 'restricted') await wbRouteBlock(a, target.model || opts.blockModel || opts.scopeModel, refusal, opts.blockKind)
    // Never rotate after an account-level restriction; explicit safe refusals may try the next account.
    if (refusal.reason === 'restricted' || !refusal.safe) return got.answer
    if (got.noRotate) return got.answer
  }
  wbForwardCountFailure(control.live)
  return lastAnswer || wbErrorResponse(503, 'Routing attempt limit reached')
}

// ---- Anthropic Messages ------------------------------------------------------

/** /v1/messages: native pass-through to <endpoint>/v1/messages for the China build's Claude models. */
async function wbRelayMessages(event, body, control) {
  if (event.path.includes('/intl/')) return wbAnthropicError(400, 'WorkBuddy AI requires /v1/chat/completions')
  const streaming = body.stream === true
  if (!Array.isArray(body.messages) || !body.messages.length) return wbAnthropicError(400, 'messages must be a non-empty list')
  wbLiveUpdate(control.live, { kind: 'messages', requestedModel: String(body.model || ''), messages: Array.isArray(body.messages) ? body.messages.length : 0, tools: Array.isArray(body.tools) ? body.tools.length : 0, stream: streaming, maxTokens: Number(body.max_tokens) || 0 })
  let picked
  try { picked = await wbForwardPick(body, event.path || '') } catch (e) { return wbAnthropicError(400, e.message) }
  if (!picked.model) return wbAnthropicError(400, 'model is required')
  wbLiveUpdate(control.live, { model: picked.model, site: picked.siteId || 'workbuddy' })
  if (picked.siteId === 'workbuddy-ai') {
    return wbAnthropicError(400, 'WorkBuddy AI does not serve Anthropic /v1/messages; send this model as a chat completions request (/v1/chat/completions)')
  }
  if (!/^claude-/i.test(picked.model)) {
    // Select the adapter by model before dispatch. A native refusal is final.
    try {
      const chat = wbMessagesToChat(body)
      chat.model = 'workbuddy:' + picked.model
      control.messages = true
      const result = await wbForwardChat(event, chat, control)
      if (result.status < 400) return result
      return wbMessagesError(result)
    } catch (e) {
      return wbAnthropicError(e.status || 502, e.status === 400 ? e.message : 'WorkBuddy 请求失败')
    }
  }
  const chat = JSON.parse(JSON.stringify(body))
  delete chat.conversation_id
  delete chat.extra_vars
  let route
  try { route = await wbChatRoute(body, control.live, true) }
  catch (e) { return wbAnthropicError(e.status || 503, e.status === 400 ? e.message : '无法确认 WorkBuddy 会话') }
  chat.model = picked.model
  chat.stream = true
  const dropUnsigned = () => {
    let changed = 0
    for (const m of Array.isArray(chat.messages) ? chat.messages : []) {
      if (!m || m.role !== 'assistant' || !Array.isArray(m.content)) continue
      const kept = m.content.filter((p) => !(p && p.type === 'thinking' && !p.signature))
      if (kept.length === m.content.length) continue
      changed++
      m.content = kept.length ? kept : [{ type: 'text', text: '' }]
    }
    return changed > 0
  }
  dropUnsigned()
  wbForwardStats.started++
  wbForwardStats.lastAt = Date.now()
  wbForwardStats.lastModel = picked.model
  const tried = new Set()
  let lastAnswer = null
  for (let n = 0; n < 8; n++) {
    wbForwardCheck(control)
    const target = await wbRouteSelect({ ...body, model: 'workbuddy:' + picked.model }, event.path || '', tried, route.turn, route)
    wbLiveUpdate(control.live, { routing: target.trace, site: target.siteId, model: picked.model, ...(target.account ? { stage: 'route' } : {}) })
    if (!target.account) {
      const st = target.trace.skips.some((a) => ['rate-limit', 'trial-not-activated', 'balance-exhausted', 'balance-empty', 'balance-reserve', 'model-quota', 'model-quota-reserve'].includes(a.reason)) ? 429 : 503
      wbForwardCountFailure(control.live)
      return lastAnswer || wbAnthropicError(target.conflict ? 409 : st, target.error)
    }
    const a = target.account
    tried.add(a.id)
    wbLiveUpdate(control.live, { accountName: a.name || a.id, uidTail: String(a.uid || '').slice(-6) }, a)
    const site = wbSite(a.site)
    const start = Date.now()
    let account = a
    let res = null
    let headers = {}
    let sentBody = JSON.stringify(chat)
    let renewed = false
    for (;;) {
      try {
        account = await wbEnsureFresh(account)
      } catch (e) {
        await wbNoteAccountError(account, e)
        wbForwardCountFailure(control.live)
        return wbAnthropicError(e.status || 502, wbScrubText(e.message, account))
      }
      wbForwardCheck(control)
      const ids = await wbChatIds(account, route)
      headers = await wbForwardChatHeaders(site, account, ids, chat.model)
      try { await wbClaimChat(control.live, account) }
      catch (e) { return wbAnthropicError(e.status || 503, 'WorkBuddy 登录或路由已变化，请刷新后重试') }
      try {
        wbLiveUpdate(control.live, { stage: 'open' }, account)
        res = await wbForwardOpen(site.endpoint + '/v1/messages', headers, sentBody, control)
      } catch (e) {
        if (control.cancelled) return wbAnthropicError(504, 'WorkBuddy 响应头等待超时')
        wbForwardStats.lastError = wbScrubText('open: ' + (e.message || String(e)), account)
        wbForwardCountFailure(control.live)
        return wbAnthropicError(502, 'WorkBuddy 连接失败：' + wbScrubText(e.message, account))
      }
      if (res.status === 401 && !renewed && wbRefreshable(account) && wbInvalidBearer(res.headers)) {
        renewed = true
        res.body = res.handle ? await wbForwardReadAll(res.handle, 256 * 1024) : res.body || ''
        res.handle = ''
        wbForwardCheck(control)
        if (!wbCanRenewChallenge(res.headers, res.body)) break
        try {
          const fresh = await wbEnsureFresh(account, { force: true })
          if (!wbRecoveredAccess(account, fresh)) break
          account = fresh
          continue
        } catch (e) { break }
      }
      break
    }
    if (res.status < 400) {
      wbLiveUpdate(control.live, { stage: 'response', status: res.status }, account)
      const choice = chat.tool_choice || {}
      const names = new Set((chat.tools || []).map(t => t.name))
      const ids = new Set(chat.messages.flatMap(m => Array.isArray(m.content) ? m.content.filter(b => b?.type === 'tool_use').map(b => b.id) : []))
      return wbRelayStreamRespond(event, { streaming, upstreamHandle: res.handle, model: picked.model, choice, names, ids }, account, control.live)
    }
    let errText = ''
    try { errText = res.handle ? await wbForwardReadAll(res.handle, 256 * 1024) : res.body || '' } catch (e) { errText = '' }
    const refusal = wbRouteRefusal(res.status, res.headers || {}, errText)
    if (refusal?.revoked) await wbMarkExpired(account, '登录已被 WorkBuddy 撤销')
    if (res.status === 401 && refusal?.reason === 'rate-limit') await wbRouteBlock(account, picked.model, refusal)
    const answer = wbMessagesError(wbUpstreamError(res.status, res.headers, errText))
    const attemptsRow = { account: a.name || a.id, status: res.status, durationMs: Date.now() - start, reason: refusal ? refusal.reason : 'stopped', until: refusal ? refusal.until : 0 }
    wbLiveUpdate(control.live, { routing: Object.assign({}, target.trace, { attempts: [attemptsRow] }) }, account)
    lastAnswer = answer
    if (!refusal || refusal.reason === 'restricted' || !refusal.safe) { wbForwardCountFailure(control.live); return answer }
    await wbRouteBlock(account, picked.model, refusal)
  }
  wbForwardCountFailure(control.live)
  return lastAnswer || wbAnthropicError(503, 'Routing attempt limit reached')
}

/** Incremental Anthropic SSE join state (for stream:false). */
function wbAnthropicJoinState(model) {
  return { model: model, blocks: [], usage: {}, stopReason: null, id: 'msg_wb', type: 'message', role: 'assistant' }
}

function wbAnthropicJoinEvent(st, ev) {
  if (!ev || typeof ev !== 'object') return
  if (ev.type === 'message_start' && ev.message) {
    st.id = ev.message.id || st.id
    st.type = ev.message.type || st.type
    st.role = ev.message.role || st.role
    st.model = ev.message.model || st.model
    Object.assign(st.usage, ev.message.usage || {})
  } else if (ev.type === 'content_block_start' && ev.content_block) {
    st.blocks[ev.index] = Object.assign({}, ev.content_block)
    if (st.blocks[ev.index].type === 'text' && typeof st.blocks[ev.index].text !== 'string') st.blocks[ev.index].text = ''
  } else if (ev.type === 'content_block_delta' && ev.delta) {
    const b = st.blocks[ev.index] || (st.blocks[ev.index] = ev.delta.type === 'thinking_delta' ? { type: 'thinking', thinking: '', signature: '' } : ev.delta.type === 'input_json_delta' ? { type: 'tool_use', input: {}, partial_json: '' } : { type: 'text', text: '' })
    if (ev.delta.type === 'text_delta') b.text = (b.text || '') + (ev.delta.text || '')
    else if (ev.delta.type === 'thinking_delta') b.thinking = (b.thinking || '') + (ev.delta.thinking || '')
    else if (ev.delta.type === 'signature_delta') b.signature = (b.signature || '') + (ev.delta.signature || '')
    else if (ev.delta.type === 'input_json_delta') b.partial_json = (b.partial_json || '') + (ev.delta.partial_json || '')
  } else if (ev.type === 'content_block_stop' && st.blocks[ev.index] && st.blocks[ev.index].type === 'tool_use') {
    const block = st.blocks[ev.index]
    if (block.partial_json !== undefined) {
      if (!wbMessagesObject(block.input) || Object.keys(block.input).length) throw wbErr('WorkBuddy 工具参数冲突')
      if (!wbFunctionArgs(block.partial_json)) throw wbErr('WorkBuddy 工具参数不完整')
      block.input = JSON.parse(block.partial_json)
      delete block.partial_json
    }
    if (!wbMessagesObject(block.input)) throw wbErr('WorkBuddy 工具参数无效')
  } else if (ev.type === 'message_delta') {
    if (ev.delta && ev.delta.stop_reason) {
      st.stopReason = ev.delta.stop_reason
      st.stopSequence = ev.delta.stop_sequence
    }
    if (ev.usage) {
      // These are cumulative snapshots; omitted counters keep their earlier values.
      for (const key of ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens', 'output_tokens']) {
        const n = ev.usage[key]
        if (Number.isSafeInteger(n) && n >= 0) st.usage[key] = Math.max(wbLiveNumber(st.usage[key]) || 0, n)
      }
    }
  }
}

function wbAnthropicLocalUsage(usage) {
  const count = (key) => {
    const n = wbLiveNumber(usage[key])
    return n >= 0 ? n : undefined
  }
  const input = count('input_tokens'), created = count('cache_creation_input_tokens'), cached = count('cache_read_input_tokens')
  const prompt = input !== undefined || created !== undefined || cached !== undefined
    ? (input ?? 0) + (created ?? 0) + (cached ?? 0) : undefined
  const completion = count('output_tokens')
  const total = prompt !== undefined || completion !== undefined ? (prompt ?? 0) + (completion ?? 0) : undefined
  return { prompt_tokens: prompt, completion_tokens: completion, total_tokens: total, cached_tokens: cached }
}

function wbAnthropicJoinFinish(st) {
  return { id: st.id, type: st.type, role: st.role, model: st.model, content: st.blocks.filter(Boolean), stop_reason: st.stopReason, stop_sequence: st.stopSequence || null, usage: st.usage }
}

/** Owns the listener response and its final accounting in both Messages modes. */
function wbRelayStreamRespond(event, opts, account, live) {
  const streaming = opts.streaming
  const pump = async () => {
    const join = wbAnthropicJoinState(opts.model)
    const blocks = new Map(), seen = new Set(), tools = new Set()
    let started = false, stopped = false, rest = '', tail = '', size = 0, disconnected = false, failure = ''
    let readDone = false
    try {
      for (;;) {
        const part = await wbReadChatPart(opts.upstreamHandle)
        if (!part) throw wbErr('WorkBuddy 返回无效的读取结果')
        readDone = part.done === true
        const data = part.data || ''
        size += wbForwardBytes(data)
        if (!streaming && size > WB_FORWARD_MAX_UPSTREAM) throw wbErr('WorkBuddy 的回答过大')
        const text = rest + data
        const boundary = /\r?\n\r?\n/g
        let match, from = 0, send = ''
        while ((match = boundary.exec(text))) {
          if (match.index - from > 1024 * 1024) throw wbErr('WorkBuddy 流事件过大')
          const frame = text.slice(from, boundary.lastIndex)
          from = boundary.lastIndex
          const payload = frame.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).join('\n')
          const kind = /^event:(.*)$/m.exec(frame)?.[1].trim()
          if (kind === 'error') wbStreamError(join, wbJsonParse(payload).value || {})
          if (payload) {
            const ev = wbJsonParse(payload).value
            if (wbStreamFailed(ev)) wbStreamError(join, ev)
            if (!ev || typeof ev.type !== 'string') throw wbErr('WorkBuddy 返回无效的流事件')
            if (kind && kind !== ev.type) throw wbErr('WorkBuddy 消息类型不匹配')
            wbStreamCredits(join, ev)
            if (ev.type !== 'ping') {
              if (stopped || (!started && ev.type !== 'message_start')) throw wbErr('WorkBuddy 返回无效的消息顺序')
              if (ev.type === 'message_start') {
                if (started || !wbMessagesObject(ev.message) || ev.message.content?.length ||
                    (ev.message.role && ev.message.role !== 'assistant')) throw wbErr('WorkBuddy 返回无效的消息开头')
                wbStreamCredits(join, ev.message)
                started = true
              } else if (ev.type.startsWith('content_block_')) {
                if (join.stopReason || !Number.isInteger(ev.index) || ev.index < 0 || ev.index >= 10000) throw wbErr('WorkBuddy 返回无效的内容索引')
                if (ev.type === 'content_block_start') {
                  if (seen.has(ev.index) || !['text', 'thinking', 'redacted_thinking', 'tool_use'].includes(ev.content_block?.type)) throw wbErr('WorkBuddy 返回无效的内容开头')
                  seen.add(ev.index)
                  const block = ev.content_block
                  blocks.set(ev.index, block.type)
                  if (block.type === 'tool_use') {
                    const choice = opts.choice
                    if (!opts.names.has(block.name) || !wbCredential(block.id) || opts.ids.has(block.id) ||
                        choice.type === 'none' || (choice.type === 'tool' && block.name !== choice.name) ||
                        (choice.disable_parallel_tool_use && tools.size)) throw wbErr('WorkBuddy 工具调用不匹配')
                    opts.ids.add(block.id)
                    tools.add(ev.index)
                  }
                } else if (!blocks.has(ev.index)) throw wbErr('WorkBuddy 内容不完整')
                else if (ev.type === 'content_block_stop') blocks.delete(ev.index)
                else {
                  const kind = blocks.get(ev.index), delta = ev.delta
                  if (ev.type !== 'content_block_delta' || !(kind === 'tool_use' && delta?.type === 'input_json_delta' && typeof delta.partial_json === 'string' ||
                      kind === 'text' && (delta?.type === 'text_delta' && typeof delta.text === 'string' || delta?.type === 'citations_delta') ||
                      kind === 'thinking' && ['thinking_delta', 'signature_delta'].includes(delta?.type))) throw wbErr('WorkBuddy 返回无效的内容片段')
                }
              } else if (ev.type === 'message_delta') {
                const reason = ev.delta?.stop_reason
                if (reason != null && (join.stopReason || blocks.size ||
                    !['end_turn', 'tool_use', 'max_tokens', 'stop_sequence', 'pause_turn', 'refusal', 'model_context_window_exceeded'].includes(reason))) throw wbErr('WorkBuddy 消息异常结束')
              } else if (ev.type === 'message_stop') {
                if (blocks.size || !join.stopReason || (join.stopReason === 'tool_use') !== (tools.size > 0) ||
                    (!tools.size && ['tool', 'any'].includes(opts.choice.type))) throw wbErr('WorkBuddy 消息不完整')
                stopped = true
              } else throw wbErr('WorkBuddy 返回无效的消息事件')
              if (!streaming || tools.has(ev.index) || ev.type === 'message_start' || ev.type === 'message_delta') wbAnthropicJoinEvent(join, ev)
            }
          }
          if (!streaming) continue
          // Hold tool blocks until their IDs, names, arguments and terminator are complete.
          if (join.stopReason || tools.size) {
            tail += frame
            if (tail.length > WB_FORWARD_MAX_UPSTREAM) throw wbErr('WorkBuddy 流尾过大')
          } else send += frame
        }
        rest = text.slice(from)
        if (rest.length > 1024 * 1024) throw wbErr('WorkBuddy 流事件过大')
        if (send) {
          try { await wbForwardWrite(event.id, send) } catch (e) { disconnected = true; throw e }
        }
        if (readDone) break
      }
      if (!stopped || rest.trim()) throw wbErr('WorkBuddy 回答未完成（upstream EOF）')
      const result = await wbForwardWriteTailThenFinish(event.id, streaming ? tail + rest : JSON.stringify(wbAnthropicJoinFinish(join)))
      if (result.writeError) { disconnected = true; throw result.writeError }
      if (result.finishError && !wbForwardHandleGone(result.finishError.message)) { disconnected = true; throw result.finishError }
    } catch (e) {
      failure = disconnected ? 'relay: Response delivery failed' : wbScrubText('relay: ' + (e.message || String(e)), account)
      if (!readDone && opts.upstreamHandle) await kettu.call('network.close', opts.upstreamHandle).catch(() => {})
      if (!disconnected) {
        const error = wbAnthropicError(e.streamCode === '429' || e.streamCode === '6004' ? 429 : 502, failure, undefined, { code: e.streamCode }).body
        await wbForwardWriteTailThenFinish(event.id, streaming ? 'event: error\ndata: ' + error + '\n\n' : error)
      }
    } finally {
      const usage = wbAnthropicLocalUsage(join.usage)
      wbStreamRefusal(join.refusal, account, opts.model, live)
      const charge = join.credits == null ? {} : { credits: join.credits, creditSource: 'upstream' }
      wbLiveEnd(live, 200, failure, failure ? 'response' : 'complete', account, { outputChars: size, usage, ...charge })
      if (failure) { wbForwardCountFailure(live); wbForwardStats.lastError = failure }
      else { wbForwardStats.finished++; wbForwardStats.lastError = '' }
    }
  }
  setTimeout(() => pump().catch(() => console.error('relay response cleanup failed')), 0)
  return { status: 200, headers: { 'content-type': streaming ? 'text/event-stream' : 'application/json', 'cache-control': 'no-cache' }, more: true }
}

/** Writes a continuation after the listener has committed its status and headers. */
async function wbRelayLate(event, answer, live, status = 200) {
  if (!answer) answer = wbErrorResponse(502, 'empty relay answer')
  // A `more: true` answer (stream or Message-Aggregate pump) already writes its own handle and live row.
  if (answer.more) return
  let body = answer.body
  if (body && typeof body === 'object' && typeof body.base64 === 'string') {
    try {
      for (let i = 0; i < body.base64.length; i += WB_FORWARD_PART) {
        // The host decodes each write independently; WB_FORWARD_PART is a multiple of four.
        if (await kettu.call('network.write', event.id, body.base64.slice(i, i + WB_FORWARD_PART), { encoding: 'base64' }) === false) throw wbErr('Audio write refused')
      }
    } catch (e) {
      return await wbRelayFailSpeech(event, live, 'Audio delivery failed', status)
    }
    const finished = await kettu.call('network.finish', event.id).catch(() => false)
    if (finished === false) wbLiveEnd(live, status, 'Audio delivery failed', 'response')
    else wbLiveEnd(live, status, '', 'complete')
    return
  }
  if (typeof body !== 'string') body = body === undefined || body === null ? '' : JSON.stringify(body)
  const deliveryError = await wbRelayWriteText(event.id, body)
  const failure = deliveryError || (answer.status >= 400 ? wbRelayAnswerError(answer) : '')
  // The wire status is already committed; only the delivery outcome can change.
  wbLiveEnd(live, status, failure, failure ? 'response' : 'complete')
}

// Both HTTP media and MCP use the same ordered continuation and delivery checks.
async function wbRelayWriteText(id, body) {
  const failed = 'Response delivery failed'
  let failure = ''
  try { await wbForwardWrite(id, body) } catch (e) { failure = failed }
  try {
    if (await kettu.call('network.finish', id) === false) failure = failed
  } catch (e) {
    if (!body || !wbForwardHandleGone(e?.message || String(e))) failure = failed
  }
  return failure
}

function wbRelayAnswerError(answer) {
  if (wbRouteHeader(answer.headers, 'content-type').startsWith('text/plain')) return answer.body || 'Request failed'
  const err = wbJsonParse(answer.body).value?.error
  return (typeof err === 'object' ? err?.message : typeof err === 'string' ? err : '') || 'Request failed'
}

async function wbRelayFailSpeech(event, live, message, status = 200) {
  // Headers already promise audio; never append a JSON error to the binary body.
  wbLiveEnd(live, status, message, 'response')
  await kettu.call('network.finish', event.id).catch(() => {})
}

// ---- Images ------------------------------------------------------------------

async function wbImageAnswer(outcome, modelId, mode, wantB64, account) {
  const item = {}
  if (outcome.url) item.url = outcome.url
  if (outcome.b64_json) item.b64_json = outcome.b64_json
  if (outcome.revised_prompt) item.revised_prompt = outcome.revised_prompt
  const degraded = []
  if (wantB64 && !item.b64_json && item.url) {
    const encoded = await wbRelayImageBase64(item.url).catch(() => '')
    if (encoded) {
      item.b64_json = encoded
      delete item.url
    } else degraded.push('转码失败，已退回 url')
  }
  const body = { created: outcome.created || Math.floor(Date.now() / 1000), model: modelId, data: [item] }
  if (typeof outcome.credit === 'number') body.credit = outcome.credit
  if (degraded.length) body.hint = degraded.join('；')
  return body
}

async function wbRelayPickMedia(body, path) {
  const picked = await wbForwardPick(body, path)
  if (!picked.siteId) {
    const [accounts, prefs] = await Promise.all([wbListAccounts(), wbLoadPrefs()])
    picked.siteId = wbRouteDefaultSite(accounts, prefs.routing)
  }
  return picked
}

async function wbRelayImage(event, method, control, kind) {
  if (method !== 'POST') return wbErrorResponse(405, 'Use POST for ' + (kind === 'edit' ? '/v1/images/edits' : '/v1/images/generations'))
  let text
  try { text = await wbListenerBody(event) } catch (e) { return wbErrorResponse(e.status || 400, e.message || String(e)) }
  const parsed = wbJsonParse(text)
  if (!parsed.ok || !parsed.value || typeof parsed.value !== 'object') return wbErrorResponse(400, 'Invalid JSON body')
  const body = parsed.value
  if (body.n !== undefined && body.n !== null && Number(body.n) !== 1) return wbErrorResponse(400, '本网关一次生成一张图（n 只能为 1）')
  const wantB64 = body.response_format === 'b64_json'
  wbLiveUpdate(control.live, { kind: 'image', requestedModel: String(body.model || ''), stream: false })
  let picked
  try { picked = await wbRelayPickMedia(body, event.path || '') } catch (e) { return wbErrorResponse(e.status || 502, e.message) }
  let cached = null
  try { cached = await wbRelaySiteMediaModels(picked.siteId) } catch (e) {}
  const tag = kind === 'edit' ? 'image-to-image' : 'text-to-image'
  let modelRow = null
  try { modelRow = wbPickMediaModel(cached || [], picked.model, tag) } catch (e) {
    // No cached catalogue yet: try to read it from the first usable account before refusing.
    try {
      const acc = (await wbListAccounts()).find((a) => a.site === (picked.siteId || 'workbuddy') && wbCanAuthorize(a))
      if (acc) {
        const full = await wbModelCatalogAll(acc).catch(() => null)
        if (full) { cached = full.media; modelRow = wbPickMediaModel(cached, picked.model, tag) }
      }
    } catch (err2) {}
    if (!modelRow) return wbMediaErrAnswer({ code: 'NO_MEDIA_MODEL', status: 400, message: e.message })
  }
  let upstreamBody
  try {
    upstreamBody = kind === 'edit' ? wbBuildEditBody(modelRow.id, body.prompt, body.size, body.image !== undefined ? body.image : body.images) : wbBuildImageBody(modelRow.id, body.prompt, body.size)
  } catch (e) {
    return wbErrorResponse(e.status || 400, e.message)
  }
  wbLiveUpdate(control.live, { model: modelRow.id, site: picked.siteId || 'workbuddy', modelRequested: String(body.model || '') })
  const startedAt = Date.now()
  const answer = await wbRelayLoop(event, { model: picked.siteId ? picked.siteId + ':' + modelRow.id : modelRow.id }, control, {
    scopeModel: 'media:image',
    blockModel: modelRow.id,
    blockKind: 'image',
    liveModel: modelRow.id,
    run: async (account, target) => {
      const site = wbSite(account.site)
      try {
        const res = await wbRelayAuthed(account, 'image', async (a, st) => ({
          url: st.endpoint + (kind === 'edit' ? '/v2/images/edits' : '/v2/images/generations'),
          payload: upstreamBody,
          model: modelRow.id,
          timeoutMs: 50000,
        }))
        wbLiveUpdate(control.live, { accountName: (res.account || account).name || account.id, uidTail: String((res.account || account).uid || '').slice(-6) }, res.account || account)
        if (res.status >= 400) {
          const f = wbRelayStatusError(res, 'image', 'image')
          const refusal = wbRouteRefusal(res.status, res.headers || {}, res.text || '')
          const mapped = refusal || (f.code === 'NO_CREDIT' ? { reason: 'balance-exhausted', scope: 'account', safe: true, until: 0 } : f.code === 'RATE_LIMIT' ? { reason: 'rate-limit', scope: 'account', safe: true, until: Date.now() + 60000 } : f.code === 'AUTH' && res.status === 401 ? { reason: 'authentication', scope: 'request', safe: false, until: 0 } : null)
          wbLiveUpdate(control.live, { routing: Object.assign({}, target.trace, { attempts: [{ account: account.name || account.id, status: res.status, durationMs: Date.now() - startedAt, reason: mapped ? mapped.reason : 'stopped' }] }) }, account)
          if (mapped && mapped.reason === 'authentication' && res.account && res.account.signInGone) await wbNoteAccountError(res.account, wbErr('登录已过期', { status: 401, signInGone: true }))
          if (mapped && mapped.scope !== 'request') await wbRouteBlock(res.account || account, modelRow.id, mapped, 'image')
          return { refusal: mapped || { reason: 'upstream', scope: 'request', safe: false }, answer: wbMediaErrAnswer(f) }
        }
        const env = wbJsonParse(res.text || '')
        let outcome
        try { outcome = wbParseImageResponse(env.ok ? env.value : null) } catch (e) { return { refusal: { reason: 'empty', scope: 'request', safe: false }, answer: wbMediaErrAnswer({ code: e.mediaCode || 'UPSTREAM', status: e.status || 502, message: e.message }) } }
        const out = await wbImageAnswer(outcome, modelRow.id, kind, wantB64, res.account || account)
        const answerOut = wbMediaJson(200, out)
        if (typeof outcome.credit === 'number' && control.live) {
          control.live.credits = outcome.credit
          control.live.creditSource = 'upstream'
        }
        return { answer: answerOut }
      } catch (e) {
        if (e && e.network) return { refusal: null, answer: wbErrorResponse(502, 'WorkBuddy 连接失败：' + wbScrubText(e.message, account)) }
        return { refusal: null, answer: wbErrorResponse(e.status || 502, wbScrubText(e.message || String(e), account)) }
      }
    },
  })
  return answer
}

// ---- catalog cache per build (for media/video endpoints) ---------------------

const wbRelayCatalogMem = {}

async function wbRelaySiteMediaModels(siteId) {
  const wanted = siteId === 'workbuddy-ai' ? 'workbuddy-ai' : 'workbuddy'
  const accounts = (await wbListAccounts()).filter(a => a.site === wanted && wbCanAuthorize(a))
  const scope = wbCatalogScope(accounts, wanted)
  if (!accounts.length) { delete wbRelayCatalogMem[wanted]; return null }
  if (wbRelayCatalogMem[wanted]?.scope === scope && Date.now() - wbRelayCatalogMem[wanted].at < WB_CATALOG_TTL_MS) return wbRelayCatalogMem[wanted].media
  const state = (await wbStoreGet(WB_PROVIDER_STATE_KEY, {})) || {}
  const rec = state[wanted]?.scope === scope ? state[wanted] : null
  if (rec && rec.catalog && Array.isArray(rec.catalog.media) && rec.catalog.at && Date.now() - rec.catalog.at < WB_CATALOG_TTL_MS) {
    wbRelayCatalogMem[wanted] = { scope, at: rec.catalog.at, media: rec.catalog.media }
    return rec.catalog.media
  }
  for (const acc of accounts) {
    try {
      const full = await wbModelCatalogAll(acc)
      wbRelayCatalogMem[wanted] = { scope, at: Date.now(), media: full.media }
      return full.media
    } catch (e) {}
  }
  if (rec && rec.catalog && Array.isArray(rec.catalog.media)) return rec.catalog.media
  return null
}

// ---- Videos (async task table persisted in plugin storage) -------------------

/** Reads the stored task table. Expiry uses the real wall clock so a test or a clock jump never drops fresh rows. */
async function wbMediaTasksLoad() {
  if (!wbMediaTasksLoading && wbMediaTasksMem) return wbMediaTasksMem
  if (!wbMediaTasksLoading) wbMediaTasksLoading = wbMediaTasksRead().finally(() => { wbMediaTasksLoading = null })
  return wbMediaTasksLoading
}

async function wbMediaTasksRead() {
  const saved = await wbStoreGet(WB_MEDIA_TASKS_KEY, [], true)
  const rows = Array.isArray(saved) ? saved.filter((t) => t && t.id) : []
  wbMediaTrackDurableCompletions(rows)
  // Only an explicit pre-dispatch marker is safe to discard. Legacy submitting
  // records may already have reached the upstream.
  wbMediaTasksMem = rows.filter((t) => t.status !== 'submitting' || t.submit_dispatched !== false)
  let stale = wbMediaTasksMem.length !== rows.length
  for (const t of wbMediaTasksMem) {
    if (t.status === 'submitting') {
      t.status = 'lost'
      t.submit_uncertain = true
      t.error = '提交过程中插件重载，上游可能已扣费，请先确认再重试'
      t.completed_at = Math.floor(Date.now() / 1000)
      stale = true
    }
  }
  if (stale) await wbMediaTasksSave()
  return wbMediaTasksMem
}

let wbMediaDurableCompletions = new Set()

function wbMediaTrackDurableCompletions(rows) {
  wbMediaDurableCompletions = new Set(rows.filter((t) => wbMediaTaskPending(t) && t.completion).map((t) => t.id))
}

function wbMediaTasksSave(task, patch) {
  const saved = wbMediaWrite.then(async () => {
    const list = wbMediaTasksMem || []
    while (list.length > WB_MEDIA_MAX_TASKS) {
      const idx = list.findIndex((t) => !wbMediaTaskProtected(t))
      if (idx < 0) break
      list.splice(idx, 1)
    }
    const rows = list.map((t) => t === task ? { ...t, ...patch } : { ...t })
    if (!await wbStoreSet(WB_MEDIA_TASKS_KEY, rows)) return false
    wbMediaTrackDurableCompletions(rows)
    for (const row of rows) if (row.upstreamId) wbMediaTrackingPending.delete(row.id)
    if (task) Object.assign(task, patch)
    return true
  })
  wbMediaWrite = saved.catch(() => {})
  return saved
}

function wbMediaTaskActive(t) { return t.status === 'submitting' || wbMediaTaskPending(t) }
function wbMediaTaskProtected(t) { return wbMediaTaskActive(t) || !!t.submit_uncertain }

function wbMediaTasksActive() {
  // submitting (reserved before the upstream call), queued and running all hold a slot.
  return (wbMediaTasksMem || []).filter(wbMediaTaskActive)
}

/** Hash the whole effective payload, including images, with host-safe UTF-8 chunks. */
async function wbVideoFingerprint(site, model, upstreamBody) {
  const hash = async (data) => {
    const result = await kettu.call('crypto.sha256', { data })
    if (!result || !/^[0-9a-f]{64}$/.test(result.hex)) throw wbErr('无法生成完整的生视频请求指纹', { status: 503 })
    return result.hex
  }
  const digests = []
  for (const chunk of wbForwardSplitParts(JSON.stringify([site, model, upstreamBody]))) digests.push(await hash(chunk))
  return 'v2:' + await hash('workbuddy-video-v2:' + digests.join(''))
}

const WB_VIDEO_TRACKING_ERROR = '上游已受理视频任务，但追踪记录保存失败。请查询已有任务，不要重新提交。'

function wbVideoTrackingError(task) {
  return wbErrorResponse(409, WB_VIDEO_TRACKING_ERROR + ' 本地任务 ID：' + task.id, { code: 'video_tracking_not_saved', task_id: task.id })
}

async function wbMediaTasksListPublic() {
  const list = await wbMediaTasksLoad()
  const out = []
  for (const t of list.slice().sort((a, b) => (b.created_at || 0) - (a.created_at || 0)).slice(0, 50)) {
    out.push(wbPublicMediaTask(wbMediaTrackingPending.has(t.id) ? { ...t, status: 'failed', error: WB_VIDEO_TRACKING_ERROR } : t))
  }
  return out
}

/** Polls one queued video task upstream (pinned to the account that submitted it). */
function wbMediaTaskPending(task) {
  return task && (task.status === 'queued' || task.status === 'running')
}

async function wbMediaPollTask(task, { force = false } = {}) {
  if (!wbMediaTaskPending(task)) return task
  if (wbMediaPolls.has(task.id)) return wbMediaPolls.get(task.id)
  const now = Date.now()
  if (!force && task.lastPollAt && now - task.lastPollAt < WB_VIDEO_POLL_GAP_MS) return task
  const poll = wbMediaPollTaskOnce(task, now).finally(() => wbMediaPolls.delete(task.id))
  wbMediaPolls.set(task.id, poll)
  return poll
}

async function wbMediaFinishVideo(task) {
  const completion = task.completion
  // Journal the result (including its observed day) before touching the ledger.
  // The task stays recoverable until the ledger and terminal task writes both succeed.
  if (completion.credit > 0) {
    if (!wbMediaDurableCompletions.has(task.id) && !await wbMediaTasksSave()) return task
    if (!await wbCreditVideoOnce(task, completion).catch(() => false)) return task
  }
  await wbMediaTasksSave(task, { ...completion, status: 'completed', progress: 100, completion: null })
  return task
}

async function wbMediaPollTaskOnce(task, now) {
  if (wbMediaTrackingPending.has(task.id)) {
    await wbMediaTasksSave()
    if (wbMediaTrackingPending.has(task.id) || !wbMediaTaskPending(task)) return task
  }
  if (task.completion) {
    task.lastPollAt = now
    return wbMediaFinishVideo(task)
  }
  const account = await wbLoadAccount(task.accountId, true).catch(() => undefined)
  while (wbMediaCancellations.has(task.id)) await wbMediaCancellations.get(task.id)
  if (!wbMediaTaskPending(task)) return task
  // A renewed sign-in keeps the same local account ID. Do not lose or re-route the ticket.
  if (account && !wbCanAuthorize(account) && task.upstreamId) return task
  task.lastPollAt = now
  if (account === undefined) return task // Storage failed; the account may still exist.
  if (!wbCanAuthorize(account)) {
    task.status = 'lost'
    task.error = '提交任务的账号已不可用，无法继续轮询（上游可能已扣费）'
    task.completed_at = Math.floor(now / 1000)
    await wbMediaTasksSave()
    return task
  }
  try {
    const res = await wbRelayAuthed(account, 'video', async (a, st) => ({
      url: st.endpoint + '/v2/videos/tasks',
      payload: { task_id: task.upstreamId },
      model: task.model,
      timeoutMs: 20000,
    }))
    // A racing result can be applied only after a failed cancellation, never after a saved one.
    while (wbMediaCancellations.has(task.id)) await wbMediaCancellations.get(task.id)
    if (!wbMediaTaskPending(task)) return task
    if (res.status >= 400) {
      if ([401, 403, 429].includes(res.status) || res.status >= 500) return task
      const f = wbRelayStatusError(res, 'video', 'poll')
      if (f.code === 'NO_ROUTE') {
        task.status = 'failed'
        task.error = f.message
        task.completed_at = Math.floor(now / 1000)
      }
      await wbMediaTasksSave()
      return task
    }
    const env = wbJsonParse(res.text || '')
    let got
    try { got = wbParseVideoTask(env.ok ? env.value : null) } catch (e) {
      if (/code/.test(e.message || '')) { task.status = 'failed'; task.error = e.message; task.completed_at = Math.floor(now / 1000); await wbMediaTasksSave() }
      return task
    }
    if (got.status === 'completed' && got.videos.length) {
      task.completion = { videos: got.videos.slice(0, 8), completed_at: Math.floor(Date.now() / 1000), credit: got.credit }
      return wbMediaFinishVideo(task)
    } else if (got.status === 'failed' || got.status === 'cancelled') {
      task.status = 'failed'
      task.error = got.error || '上游任务失败'
      if (got.errorCode) task.errorCode = got.errorCode
      task.completed_at = Math.floor(now / 1000)
    } else if (got.status === 'running' || got.status === 'processing' || got.status === 'in_progress') {
      task.status = 'running'
      task.progress = typeof got.progress === 'number' ? got.progress : task.progress
    }
    // Unknown / completed-without-videos: still in progress (never waste a paid task).
  } catch (e) {
    // Transport errors keep the task queued for the next poll.
  }
  await wbMediaTasksSave()
  return task
}

/** Background wake: poll active video tasks, bounded per tick. */
async function wbMediaTick() {
  const list = await wbMediaTasksLoad()
  const active = list.filter((t) => t.status === 'queued' || t.status === 'running')
  if (!active.length) return { polled: 0 }
  let polled = 0
  for (const task of active.slice(0, 5)) {
    if (Date.now() - (task.lastPollAt || 0) < WB_VIDEO_POLL_GAP_MS) continue
    await wbMediaPollTask(task)
    polled++
  }
  return { polled: polled }
}

async function wbRelayVideoSubmit(event, method, control) {
  if (method !== 'POST') return wbErrorResponse(405, 'Use POST for /v1/videos')
  let text
  try { text = await wbListenerBody(event) } catch (e) { return wbErrorResponse(e.status || 400, e.message || String(e)) }
  const parsed = wbJsonParse(text)
  if (!parsed.ok || !parsed.value || typeof parsed.value !== 'object') return wbErrorResponse(400, 'Invalid JSON body')
  const body = parsed.value
  wbLiveUpdate(control.live, { kind: 'video', requestedModel: String(body.model || ''), stream: false })
  let picked
  try { picked = await wbRelayPickMedia(body, event.path || '') } catch (e) { return wbErrorResponse(e.status || 502, e.message) }
  const image = body.image || body.input_reference
  const refs = (() => { try { return wbReferenceList(body, 'reference_images') } catch (e) { return [] } })()
  const tag = image || refs.length ? 'image-to-video' : 'text-to-video'
  let cached = await wbRelaySiteMediaModels(picked.siteId).catch(() => null)
  let modelRow = null
  try { modelRow = wbPickMediaModel(cached || [], picked.model, tag) } catch (e) {
    try {
      const acc = (await wbListAccounts()).find((a) => a.site === (picked.siteId || 'workbuddy') && wbCanAuthorize(a))
      if (acc) { const full = await wbModelCatalogAll(acc).catch(() => null); if (full) { cached = full.media; modelRow = wbPickMediaModel(cached, picked.model, tag) } }
    } catch (err2) {}
    if (!modelRow) return wbMediaErrAnswer({ code: 'NO_MEDIA_MODEL', status: 400, message: e.message })
  }
  let params, upstreamBody
  try {
    params = wbResolveVideoParams(body, modelRow.videoGeneration || {})
    upstreamBody = wbBuildVideoBody(modelRow.id, body, params)
  } catch (e) {
    return wbErrorResponse(e.status || 400, e.message)
  }
  if (typeof image === 'string' && !wbImageInputOk(image)) return wbErrorResponse(400, 'image 只接受 data:image/*;base64,... 或公网 http(s) URL')
  wbLiveUpdate(control.live, { model: modelRow.id, site: picked.siteId || 'workbuddy', modelRequested: String(body.model || '') })
  const startedAt = Date.now()
  let fingerprint, tasks, nonce
  try {
    fingerprint = await wbVideoFingerprint(picked.siteId, modelRow.id, upstreamBody)
    nonce = await wbRandomHex(24)
    if (!/^[0-9a-f]{24}$/i.test(nonce)) throw wbErr('无法生成视频任务 ID')
    tasks = await wbMediaTasksLoad()
  } catch (e) { return wbErrorResponse(503, '无法确认视频请求或读取恢复记录；未向上游提交') }
  const retry = wbVideoSubmissions.get(fingerprint)
  if (retry) { wbLiveUpdate(control.live, { diagnostic: true }); return await retry }
  const activeNow = wbMediaTasksActive()
  const uncertain = tasks.some((t) => t.submit_uncertain && (t.submit_fingerprint === fingerprint ||
    (!String(t.submit_fingerprint || '').startsWith('v2:') && t.model === modelRow.id && (!t.site || t.site === picked.siteId))))
  if (uncertain || activeNow.some((t) => !String(t.submit_fingerprint || '').startsWith('v2:') && t.model === modelRow.id && (!t.site || t.site === picked.siteId))) {
    return wbErrorResponse(409, '已有视频提交无法安全确认；请查看已有任务及上游状态，不要重复提交')
  }
  const same = activeNow.find((t) => t.site === picked.siteId && t.submit_fingerprint === fingerprint && t.upstreamId && wbMediaTaskPending(t))
  if (same) {
    wbLiveUpdate(control.live, { diagnostic: true })
    if (wbMediaTrackingPending.has(same.id)) await wbMediaTasksSave()
    return wbMediaTrackingPending.has(same.id) ? wbVideoTrackingError(same) : wbMediaJson(202, wbPublicMediaTask(same))
  }
  // Count in-memory reservations as well: no await separates admission from tasks.push().
  if (tasks.filter(wbMediaTaskProtected).length >= WB_MEDIA_MAX_TASKS) {
    return wbErrorResponse(409, '视频恢复记录已满，未向上游提交。请先查看未完成任务或确认上游提交状态。', { code: 'video_recovery_table_full' })
  }
  if (activeNow.length >= WB_MEDIA_MAX_PENDING) return wbErrorResponse(429, '生视频队列已满（' + activeNow.length + ' 条未完成）；等一会儿再试')
  if (activeNow.length >= WB_MEDIA_CONCURRENCY) return wbErrorResponse(429, '同时进行的生视频任务已达上限 ' + WB_MEDIA_CONCURRENCY + '，请先等待已有任务完成')
  const createdAt = Math.floor(Date.now() / 1000)
  const placeholder = {
    id: 'video_' + createdAt.toString(36) + '_' + nonce,
    upstreamId: '',
    accountId: '',
    accountName: '',
    source: control && control.live && control.live.source === 'mcp' ? 'mcp' : 'http',
    site: picked.siteId || 'workbuddy',
    model: modelRow.id,
    status: 'submitting',
    created_at: createdAt,
    seconds: params.seconds,
    resolution: params.resolution || '',
    aspect_ratio: params.aspect_ratio || '',
    enable_audio: params.enable_audio,
    image_to_video: params.image_to_video,
    prompt_len: String(body.prompt || '').length,
    warnings: params.warnings || [],
    lastPollAt: 0,
    credit: undefined,
    videos: [],
    error: '',
    completed_at: null,
    submit_fingerprint: fingerprint,
    submit_dispatched: false,
  }
  tasks.push(placeholder)
  const submit = (async () => {
    try {
      if (!await wbMediaTasksSave()) throw wbErr('video recovery record was not saved')
    } catch (e) {
      const i = tasks.indexOf(placeholder)
      if (i >= 0) tasks.splice(i, 1)
      return wbErrorResponse(503, '无法保存视频恢复记录；未向上游提交')
    }
    return await wbSubmitReservedVideo(event, control, picked, modelRow, upstreamBody, placeholder)
  })()
  wbVideoSubmissions.set(fingerprint, submit)
  try { return await submit } finally {
    wbVideoSubmissions.delete(fingerprint)
    wbLiveUpdate(control.live, { outputChars: 0, durationMs: Date.now() - startedAt })
  }
}

async function wbSubmitReservedVideo(event, control, picked, modelRow, upstreamBody, placeholder) {
  // Only a transport handoff can make this attempt uncertain. Persist the boundary
  // before crossing it, so a reload before renewal/validation finishes is safe.
  let ambiguous = false
  const dispatch = {
    before: async () => {
      if (!await wbMediaTasksSave(placeholder, { submit_dispatched: true })) throw wbErr('无法保存视频恢复记录；未向上游提交', { status: 503 })
      ambiguous = true
    },
    refused: async () => {
      ambiguous = false
      if (placeholder.submit_dispatched) {
        placeholder.submit_dispatched = false
        await wbMediaTasksSave()
      }
    },
  }
  let answer
  try {
    answer = await wbRelayLoop(event, { model: picked.siteId ? picked.siteId + ':' + modelRow.id : modelRow.id }, control, {
      scopeModel: 'media:video',
      blockModel: modelRow.id,
      blockKind: 'video',
      liveModel: modelRow.id,
      run: async (account, target) => {
        try {
          const res = await wbRelayAuthed(account, 'video', async (a, st) => ({
            url: st.endpoint + '/v2/videos/generations',
            payload: upstreamBody,
            model: modelRow.id,
            timeoutMs: 45000,
          }), dispatch)
          if (res.status >= 400) {
            // Authentication, validation, routing and quota refusals are definitive;
            // other responses (e.g. a gateway timeout or conflict) do not prove rejection.
            const refused = [400, 401, 402, 403, 404, 405, 413, 415, 422, 429].includes(res.status)
            const f = wbRelayStatusError(res, 'video', refused ? 'submit' : 'response')
            if (refused) await dispatch.refused()
            const refusal = wbRouteRefusal(res.status, res.headers || {}, res.text || '') || (f.code === 'NO_CREDIT' ? { reason: 'balance-exhausted', scope: 'account', safe: true, until: 0 } : f.code === 'RATE_LIMIT' ? { reason: 'rate-limit', scope: 'account', safe: true, until: Date.now() + 60000 } : null)
            if (refusal && refusal.scope !== 'request') await wbRouteBlock(res.account || account, modelRow.id, refusal, 'video')
            const status = f.code === 'REJECTED' ? 400 : f.status && f.status >= 400 && f.status < 600 ? f.status : 502
            return { refusal: !ambiguous && refusal && refusal.reason !== 'restricted' ? refusal : null, answer: wbErrorResponse(status, f.message, { code: f.code }) }
          }
          const env = wbJsonParse(res.text || '')
          let sub
          try { sub = wbParseVideoSubmission(env.ok ? env.value : null) } catch (e) {
            return { answer: wbMediaErrAnswer({ code: e.mediaCode || 'UPSTREAM', status: e.status || 502, message: e.message }) }
          }
          const now = Date.now()
          // Fill the reserved row in place: one request creates exactly one task id.
          placeholder.upstreamId = sub.taskId
          placeholder.accountId = (res.account || account).id
          placeholder.accountName = (res.account || account).name || placeholder.accountId
          placeholder.status = 'queued'
          placeholder.created_at = Math.floor(now / 1000)
          wbMediaTrackingPending.add(placeholder.id)
          await wbMediaTasksSave()
          if (wbMediaTrackingPending.has(placeholder.id)) await wbMediaTasksSave()
          if (wbMediaTrackingPending.has(placeholder.id)) return { answer: wbVideoTrackingError(placeholder) }
          if (target && control.live) wbLiveUpdate(control.live, { accountName: account.name || account.id, uidTail: String(account.uid || '').slice(-6) }, account)
          return { answer: wbMediaJson(202, wbPublicMediaTask(placeholder)) }
        } catch (e) {
          return { answer: wbErrorResponse(e.network ? 502 : e.status || 502, 'WorkBuddy 连接失败：' + wbScrubText(e.message, account)) }
        }
      },
    })
  } catch (e) {
    answer = wbErrorResponse(e && e.status === 504 ? 504 : 502, 'WorkBuddy 连接失败：' + wbScrubText((e && e.message) || String(e), null))
  }
  if (placeholder.status === 'submitting') {
    if (ambiguous) {
      placeholder.status = 'failed'
      placeholder.submit_uncertain = true
      placeholder.error = '提交结果不确定（上游可能已受理并扣费），请先确认再重试'
      placeholder.completed_at = Math.floor(Date.now() / 1000)
    } else {
      const idx = (wbMediaTasksMem || []).indexOf(placeholder)
      if (idx >= 0) wbMediaTasksMem.splice(idx, 1)
    }
    await wbMediaTasksSave()
  }
  return answer
}

async function wbRelayVideoGet(event, id, method, control) {
  const tasks = await wbMediaTasksLoad()
  const task = tasks.find((t) => t.id === id)
  if (!task) return wbErrorResponse(404, 'no such task: ' + id)
  if (method !== 'GET') return wbErrorResponse(405, 'Use GET for /v1/videos/{id}')
  await wbMediaPollTask(task)
  return wbMediaTrackingPending.has(task.id) ? wbVideoTrackingError(task) : wbMediaJson(200, wbPublicMediaTask(task))
}

async function wbRelayVideoCancel(event, id, method) {
  if (method !== 'POST') return wbErrorResponse(405, 'Use POST for /v1/videos/{id}/cancel')
  const tasks = await wbMediaTasksLoad()
  const task = tasks.find((t) => t.id === id)
  if (!task) return wbErrorResponse(404, 'no such task: ' + id)
  if (wbMediaTrackingPending.has(task.id)) return wbVideoTrackingError(task)
  if (task.completion) return wbErrorResponse(409, '任务已完成，正在保存结果，无法取消')
  if (!wbMediaTaskPending(task)) return wbErrorResponse(409, '任务已结束，无法取消（当前状态 ' + wbMediaStatusOut(task.status) + '）')
  if (!wbMediaCancellations.has(id)) {
    const save = wbMediaTasksSave(task, {
      status: 'cancelled', completed_at: Math.floor(Date.now() / 1000),
      error: '已停止本地追踪；上游任务仍可能完成并计费',
    }).finally(() => wbMediaCancellations.delete(id))
    wbMediaCancellations.set(id, save)
  }
  if (!await wbMediaCancellations.get(id)) {
    return wbErrorResponse(503, '本地取消保存失败，未停止追踪，请重试取消。', { code: 'video_cancel_not_saved', retryable: true })
  }
  return wbMediaJson(200, wbPublicMediaTask(task))
}

// ---- Speech: TTS and ASR -----------------------------------------------------

async function wbRelaySpeech(event, method, control) {
  if (method !== 'POST') return wbErrorResponse(405, 'Use POST for /v1/audio/speech')
  let text
  try { text = await wbListenerBody(event) } catch (e) { return wbErrorResponse(e.status || 400, e.message || String(e)) }
  const parsed = wbJsonParse(text)
  const body = parsed.ok ? parsed.value : null
  const ask = wbSpeechAsk(body)
  if (ask.error) return wbErrorResponse(400, ask.error)
  if (control.cancelled) return wbErrorResponse(504, 'Speech request body timed out')
  const headers = control.speechHeaders = { 'content-type': ask.format === 'pcm' ? 'audio/pcm' : 'audio/wav', 'cache-control': 'no-cache' }
  const { siteId } = await wbForwardPick(body, event.path || '')
  const model = siteId ? siteId + ':workbuddy-tts' : 'workbuddy-tts'
  wbLiveUpdate(control.live, { kind: 'tts', model: 'workbuddy-tts', requestedModel: String(body.model || 'workbuddy-tts'), stream: false, outputChars: 0 })
  const answer = await wbRelayLoop(event, { model }, control, {
    scopeModel: 'audio:tts',
    blockModel: 'tts',
    liveModel: 'workbuddy-tts',
    run: async (account, target) => {
      try {
        const pcm = []
        for (const part of ask.parts) {
          const res = await wbRelayAuthed(account, 'speech', async (a, st) => ({
            url: st.endpoint + '/agenttool/v1/tts',
            payload: { text: part },
            model: '',
            timeoutMs: 50000,
          }))
          if (res.status >= 400) {
            const f = wbRelayStatusError(res, 'tts', 'tts')
            const refusal = wbRouteRefusal(res.status, res.headers || {}, res.text || '') || (f.code === 'RATE_LIMIT' ? { reason: 'rate-limit', scope: 'account', safe: true, until: Date.now() + 60000 } : f.code === 'NO_CREDIT' ? { reason: 'balance-exhausted', scope: 'account', safe: true, until: 0 } : null)
            return { refusal: refusal && refusal.reason !== 'restricted' ? refusal : null, answer: wbErrorResponse(res.status >= 500 ? 502 : res.status, f.message, { code: f.code }) }
          }
          const got = wbSpokenPcm(res.text || '')
          if (got.error) return { refusal: null, answer: wbErrorResponse(502, "WorkBuddy couldn't read it aloud: " + wbScrubText(got.error, res.account || account)) }
          if (!got.pcm.length) return { refusal: null, answer: wbErrorResponse(502, 'TTS upstream returned no audio data') }
          for (const b of got.pcm) pcm.push(b)
        }
        const bytes = wbTtsAnswer(pcm, ask.format)
        if (bytes.length > 780000) return { refusal: null, answer: wbErrorResponse(502, '音频超过沙盒单次返回上限（约 780 KB）；请缩短文本') }
        return { answer: { status: 200, headers, body: { base64: wbBytesToBase64(bytes) } } }
      } catch (e) {
        return { answer: wbErrorResponse(e.network ? 502 : e.status || 502, 'WorkBuddy 连接失败：' + wbScrubText(e.message, account)) }
      }
    },
  })
  if (answer && answer.status === 200 && answer.body && typeof answer.body === 'object' && answer.body.base64) wbLiveUpdate(control.live, { outputChars: Math.floor(answer.body.base64.length * 3 / 4) })
  return answer
}

async function wbAsrReadBytes(event) {
  const max = WB_ASR_MAX_BYTES
  const tooLarge = () => wbErr('音频超过 1 MB 上限', { status: 413 })
  if (typeof event.body === 'string' && event.encoding === 'base64') {
    if (event.body.length > Math.ceil(max / 3) * 4) throw tooLarge()
    return wbBase64ToBytes(event.body)
  }
  if (!event.bodyHandle) {
    // Inline UTF-8 audio is rare; re-encode to preserve its exact bytes.
    if (typeof event.body !== 'string' || !event.body) return []
    const data = await kettu.call('encoding.base64Encode', { data: event.body })
    return wbBase64ToBytes(data.base64 || '')
  }
  const parts = []
  let size = 0
  try {
    for (;;) {
      const part = await kettu.call('network.read', event.bodyHandle, { encoding: 'base64' })
      if (!part) throw wbErr('无法读取音频')
      if (part.data) {
        const bytes = wbBase64ToBytes(part.data)
        if (!bytes || !bytes.length) throw wbErr('无效的音频数据')
        size += bytes.length
        if (size > max) throw tooLarge()
        parts.push(bytes)
      }
      if (part.done) break
    }
  } catch (e) {
    await kettu.call('network.close', event.bodyHandle).catch(() => {})
    throw e
  }
  return [].concat(...parts)
}

async function wbRelayTranscribe(event, method, control) {
  if (method !== 'POST') return wbErrorResponse(405, 'Use POST for /v1/audio/transcriptions')
  let parsedIn
  try {
    const type = wbRouteHeader(event.headers, 'content-type').toLowerCase()
    let raw = ''
    if (/^application\/json/.test(type)) {
      raw = await wbListenerBody(event, 2 * WB_ASR_MAX_BYTES)
    } else if (/^(audio\/|application\/octet-stream)/.test(type)) {
      raw = { bytes: await wbAsrReadBytes(event) }
    } else if (event.bodyHandle) {
      await kettu.call('network.close', event.bodyHandle).catch(() => {})
    }
    parsedIn = wbParseAsrInput(event, raw)
  } catch (e) {
    return wbErrorResponse(e.status || 400, '无法读取请求体：' + wbScrubText(e.message || String(e), null))
  }
  if (parsedIn.error) return wbErrorResponse(parsedIn.status || 400, parsedIn.error)
  if (control.cancelled) return wbErrorResponse(504, 'Transcription request body timed out')
  const headers = control.transcribeHeaders = parsedIn.responseFormat === 'text'
    ? { 'content-type': 'text/plain; charset=utf-8' } : { 'content-type': 'application/json' }
  const built = wbAsrMultipartBase64(parsedIn)
  if (!built) return wbErrorResponse(413, '音频超过沙盒单次上传上限（约 1 MB）')
  const { siteId } = await wbForwardPick(parsedIn, event.path || '')
  const model = siteId ? siteId + ':workbuddy-transcribe' : 'workbuddy-transcribe'
  wbLiveUpdate(control.live, { kind: 'asr', model: 'workbuddy-transcribe', requestedModel: parsedIn.model || 'workbuddy-transcribe', stream: false })
  const answer = await wbRelayLoop(event, { model }, control, {
    scopeModel: 'audio:asr',
    blockModel: 'transcribe',
    liveModel: 'workbuddy-transcribe',
    run: async (account, target) => {
      try {
        const res = await wbRelayAuthed(account, 'speech', async (a, st) => {
          wbForwardCheck(control)
          return { url: st.endpoint + '/agenttool/v1/asr', raw: built.base64, multipart: built.contentType, timeoutMs: 50000, control }
        })
        wbForwardCheck(control)
        if (res.status >= 400) {
          const f = wbRelayStatusError(res, 'asr', 'asr')
          const refusal = wbRouteRefusal(res.status, res.headers || {}, res.text || '') || (f.code === 'RATE_LIMIT' ? { reason: 'rate-limit', scope: 'account', safe: true, until: Date.now() + 60000 } : null)
          return { refusal: refusal && refusal.reason !== 'restricted' ? refusal : null, answer: wbErrorResponse(res.status === 413 ? 413 : res.status >= 500 ? 502 : 400, f.message, { code: f.code }) }
        }
        const env = wbJsonParse(res.text || '')
        const got = wbParseAsrResponse(env.ok ? env.value : null)
        if (got.error) return { refusal: null, answer: wbErrorResponse(got.status || 502, 'WorkBuddy couldn\'t transcribe it: ' + wbScrubText(got.error, account)) }
        if (parsedIn.responseFormat === 'text') return { answer: { status: 200, headers, body: got.text } }
        return { answer: wbMediaJson(200, { text: got.text }) }
      } catch (e) {
        return { answer: wbErrorResponse(e.network ? 502 : e.status || 502, 'WorkBuddy 连接失败：' + wbScrubText(e.message, account)) }
      }
    },
  })
  return answer
}

// ---- Embeddings --------------------------------------------------------------

async function wbRelayEmbeddings(event, method, control) {
  if (method !== 'POST') return wbErrorResponse(405, 'Use POST for /v1/embeddings')
  let text
  try { text = await wbListenerBody(event) } catch (e) { return wbErrorResponse(e.status || 400, e.message || String(e)) }
  const parsed = wbJsonParse(text)
  if (!parsed.ok || !parsed.value || typeof parsed.value !== 'object') return wbErrorResponse(400, 'Invalid JSON body')
  const body = parsed.value
  let inputs
  try { inputs = wbEmbeddingInput(body.input) } catch (e) { return wbErrorResponse(400, e.message, { code: e.mediaCode || 'invalid_request' }) }
  wbLiveUpdate(control.live, { kind: 'embedding', requestedModel: String(body.model || WB_EMBEDDING_MODEL), stream: false })
  let picked
  try { picked = await wbForwardPick(body, event.path || '') } catch (e) { return wbErrorResponse(400, e.message) }
  const model = picked.model || WB_EMBEDDING_MODEL
  wbLiveUpdate(control.live, { model: 'workbuddy:' + model, site: picked.siteId || 'workbuddy' })
  const answer = await wbRelayLoop(event, { model: picked.siteId ? picked.siteId + ':' + model : model }, control, {
    scopeModel: 'embedding',
    blockModel: 'embedding',
    liveModel: model,
    run: async (account, target) => {
      try {
        const res = await wbRelayAuthed(account, 'embedding', async (a, st) => ({
          url: st.endpoint + '/v2/embeddings',
          payload: { model: model, input: inputs },
          model: model,
          timeoutMs: 60000,
        }))
        if (res.status >= 400) {
          const env = wbJsonParse(res.text || '')
          const envCode = env.ok && env.value ? env.value.code : undefined
          const msg = env.ok && env.value ? env.value.msg || env.value.message || '' : ''
          if (Number(envCode) === 11351) return { refusal: null, answer: wbErrorResponse(404, '上游没有这个嵌入模型；目前唯一实测可用的是 ' + WB_EMBEDDING_MODEL, { code: 'model_not_found' }) }
          const refusal = wbRouteRefusal(res.status, res.headers || {}, res.text || '')
          const answerErr = res.status === 429 ? wbErrorResponse(429, '上游限流，稍后再试', { code: 'upstream_busy' }) : wbErrorResponse(res.status === 403 ? 403 : 502, '上游嵌入失败：' + (msg || ('HTTP ' + res.status)), { code: res.status === 403 ? 'account_restricted' : 'upstream_error' })
          return { refusal: refusal && refusal.reason !== 'restricted' ? refusal : null, answer: answerErr }
        }
        const env = wbJsonParse(res.text || '')
        let out
        try { out = wbParseEmbeddingResponse(env.ok ? env.value : null, inputs.length, model) } catch (e) {
          const st = e.mediaCode === 'MODEL_NOT_FOUND' ? 404 : e.mediaCode === 'RESTRICTED' ? 403 : 502
          return { refusal: null, answer: wbErrorResponse(st, e.message, { code: (e.mediaCode || 'upstream_error').toLowerCase() }) }
        }
        if (control && control.live) {
          const u = out.usage && typeof out.usage === 'object' ? out.usage : null
          if (u && typeof u.total_tokens === 'number' && u.total_tokens > 0) control.live.usage = { prompt_tokens: typeof u.prompt_tokens === 'number' ? u.prompt_tokens : 0, total_tokens: u.total_tokens }
          control.live.embeddingCount = inputs.length
        }
        return { answer: wbMediaJson(200, out) }
      } catch (e) {
        return { answer: wbErrorResponse(e.network ? 502 : e.status || 502, '连不上上游：' + wbScrubText(e.message, account)) }
      }
    },
  })
  return answer
}

// ---- media models listing ----------------------------------------------------

function wbRelayMediaModelsPublic(siteId) {
  const site = wbSite(siteId)
  const media = (wbRelayCatalogMem[siteId] && wbRelayCatalogMem[siteId].media) || []
  const data = []
  for (const m of media) data.push({ id: siteId + ':' + m.id, object: 'media_model', owned_by: 'workbuddy', model: m.id, name: m.name, kinds: m.kinds, tags: m.tags, ...(m.videoGeneration ? { videoGeneration: m.videoGeneration } : {}) })
  for (const s of wbSpeechCatalogRows(siteId)) data.push({ id: siteId + ':' + s.id, object: 'media_model', owned_by: 'workbuddy', model: s.id, name: s.title, kinds: [s.kind], tags: s.tags, api: s.api })
  return data
}

/** Entry called by wbForwardRequest for every path the chat router does not own. Returns an answer or null.
 *  A slow action (image / video / TTS / embedding upstreams can take a minute) answers `more: true` at
 *  once after WB_RELAY_DEADLINE_MS and writes its final body when ready, so network.request stays inside
 *  Kettu's 30 s deadline. A fast answer keeps its real HTTP status. */
async function wbRelayDispatch(event, path, method, control) {
  const known = /^\/v1\/(images\/(generations|edits)\/?$|videos(\/|$)|media\/(tasks|models)\/?$|audio\/(speech|transcriptions|translations)\/?$|embeddings\/?$)/.test(path)
  if (!known) return null
  const live = control && control.live ? control.live : null
  let timer
  let settled = false
  const run = () => wbRelayDispatchInner(event, path, method, control)
  const speech = method === 'POST' && /^\/v1\/audio\/speech\/?$/.test(path)
  const transcribe = method === 'POST' && /^\/v1\/audio\/transcriptions\/?$/.test(path)
  const responseHeaders = () => control.speechHeaders || control.transcribeHeaders ||
    { 'content-type': 'application/json' }
  const plainTranscription = () => control.transcribeHeaders?.['content-type'].startsWith('text/plain')
  const formatError = (answer) => {
    if (!answer || answer.more || answer.status < 400) return answer
    const headers = responseHeaders()
    if (transcribe && plainTranscription()) return { ...answer, headers, body: wbRelayAnswerError(answer) }
    return answer
  }
  const job = run().then(formatError, (e) => formatError(wbErrorResponse(e?.status || 502, wbScrubText(e?.message || String(e)))))
  const deadline = new Promise((resolve) => {
    timer = setTimeout(() => {
      if (settled) return
      settled = true
      if ((speech && !control.speechHeaders) || (transcribe && !control.transcribeHeaders)) {
        control.cancelled = true
        return resolve(wbErrorResponse(504, 'Audio request body timed out'))
      }
      if (transcribe && plainTranscription()) {
        // A plain-text 200 body cannot distinguish a late error from transcript text.
        control.cancelled = true
        control.closeUpload?.()
        control.closeResponse?.()
        return resolve(wbErrorResponse(504, 'Transcription did not finish before the response deadline', { code: 'transcription_timeout' }))
      }
      const headers = responseHeaders()
      // Slow path: acknowledge now, deliver in the background.
      setTimeout(() => {
        job.then((answer) => speech && (!answer || answer.status >= 400)
          ? wbRelayFailSpeech(event, live, 'Speech generation failed')
          : wbRelayLate(event, answer, live)).catch(() => console.error('relay response cleanup failed'))
      }, 0)
      resolve({ status: 200, headers, more: true, __deferred: true })
    }, WB_RELAY_DEADLINE_MS)
  })
  try {
    const answer = await Promise.race([job, deadline])
    if (!answer || !answer.__deferred) {
      settled = true
      clearTimeout(timer)
    }
    if (!answer || answer.more || !wbTextOverLimit(JSON.stringify(answer), WB_RELAY_INLINE_MAX_BYTES)) return answer
    const { status, headers } = answer
    // The listener must register the continuation before the first write.
    setTimeout(() => wbRelayLate(event, answer, live, status).catch(() => console.error('relay response cleanup failed')), 0)
    return { status, headers, more: true }
  } finally {
    clearTimeout(timer)
  }
}

const WB_RELAY_DEADLINE_MS = 20000
// Measure the serialized listener answer, including JSON escaping and headers.
const WB_RELAY_INLINE_MAX_BYTES = 1024 * 1024

async function wbRelayDispatchInner(event, path, method, control) {
  if (path === '/v1/images/generations' || path === '/v1/images/generations/') return wbRelayImage(event, method, control, 'generate')
  if (path === '/v1/images/edits' || path === '/v1/images/edits/') return wbRelayImage(event, method, control, 'edit')
  if (path === '/v1/videos' || path === '/v1/videos/' || path === '/v1/videos/generations' || path === '/v1/videos/generations/') return wbRelayVideoSubmit(event, method, control)
  let m
  if ((m = /^\/v1\/videos\/([^/]+)\/cancel\/?$/.exec(path))) return wbRelayVideoCancel(event, decodeURIComponent(m[1]), method)
  if ((m = /^\/v1\/videos\/([^/]+)\/?$/.exec(path))) return wbRelayVideoGet(event, decodeURIComponent(m[1]), method, control)
  if (path === '/v1/media/tasks' || path === '/v1/media/tasks/') {
    if (method !== 'GET') return wbErrorResponse(405, 'Use GET for /v1/media/tasks')
    return wbMediaJson(200, { object: 'list', data: await wbMediaTasksListPublic() })
  }
  if (path === '/v1/media/models' || path === '/v1/media/models/' || path === '/media/models') {
    if (method !== 'GET') return wbErrorResponse(405, 'Use GET for /v1/media/models')
    const wanted = (event.query && event.query.site) || ''
    const sites = wanted ? [wanted === 'workbuddy-ai' ? 'workbuddy-ai' : 'workbuddy'] : ['workbuddy', 'workbuddy-ai']
    const data = []
    for (const s of sites) { await wbRelaySiteMediaModels(s).catch(() => {}); for (const row of wbRelayMediaModelsPublic(s)) data.push(row) }
    return wbMediaJson(200, { object: 'list', data: data })
  }
  if (path === '/v1/audio/speech' || path === '/v1/audio/speech/') return wbRelaySpeech(event, method, control)
  if (path === '/v1/audio/transcriptions' || path === '/v1/audio/transcriptions/') return wbRelayTranscribe(event, method, control)
  if (path === '/v1/audio/translations' || path === '/v1/audio/translations/') return wbErrorResponse(400, "WorkBuddy's speech recognition transcribes; it doesn't translate")
  if (path === '/v1/embeddings' || path === '/v1/embeddings/') return wbRelayEmbeddings(event, method, control)
  return null
}
