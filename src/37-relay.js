// kettu-workbuddy — non-chat relay endpoints on the same loopback listener:
//   Anthropic  POST /v1/messages (+ /v1/cn/messages) — China build Claude models only
//   Responses  POST /v1/responses — basic text bridge onto the chat pipeline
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
let wbMediaTaskSeq = 0

function wbAnthropicError(status, message, type) {
  const t = type || (status === 401 ? 'authentication_error' : status === 429 ? 'rate_limit_error' : status >= 500 ? 'api_error' : 'invalid_request_error')
  return { status: status, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'error', error: { type: t, message: String(message || 'WorkBuddy error') } }) }
}

function wbMediaJson(status, payload, extraHeaders) {
  return { status: status, headers: Object.assign({ 'content-type': 'application/json' }, extraHeaders || {}), body: JSON.stringify(payload) }
}

function wbMediaErrAnswer(f, extra) {
  const h = wbMediaFailureHttp(f)
  return wbErrorResponse(h.status, h.error.message, Object.assign({ type: h.error.type, code: h.error.code }, extra || {}))
}

/** Chat-style identity headers for media/speech/embedding calls (same shape as the CLI chat request). */
async function wbRelayHeaders(site, account, model, kind) {
  const salt = (await wbLoadState()).salt || ''
  const hex = await wbRandomHex(32)
  const ids = { message: hex, turn: hex, conv: await wbDevice(account.id, String(salt) + ':relay:' + (kind || 'media'), 32) }
  const headers = await wbForwardChatHeaders(site, account, ids, model || '')
  if (kind === 'speech') {
    return Object.assign({}, headers, { Accept: 'text/event-stream', 'User-Agent': 'node' })
  }
  if (kind === 'embedding') {
    return Object.assign({}, headers, { Accept: 'application/json' })
  }
  if (wbIsKeyAccount(account)) headers['X-API-Key'] = String(account.key || account.access || '')
  return headers
}

/** Reads a whole network.open handle as text (bounded). Returns {status, headers, text}. */
async function wbRelayOpenRead(url, init, maxBytes, binary) {
  let res
  try {
    res = await kettu.call('network.open', url, init)
  } catch (e) {
    throw wbErr('网络请求失败：' + (e && e.message ? e.message : String(e)), { network: true })
  }
  if (!res || !res.status) throw wbErr('WorkBuddy 没有返回响应', { network: true, status: 0 })
  if (!res.handle) return { status: res.status, headers: res.headers || {}, text: typeof res.body === 'string' ? res.body : '' }
  const parts = []
  let size = 0
  for (;;) {
    const part = await kettu.call('network.read', res.handle, binary ? { encoding: 'base64' } : undefined)
    const data = part && part.data ? String(part.data) : ''
    if (data) {
      size += data.length
      if (size > (maxBytes || WB_FORWARD_MAX_UPSTREAM)) {
        await kettu.call('network.close', res.handle).catch(() => {})
        throw wbErr('WorkBuddy 的回答过大', { status: 502 })
      }
      parts.push(data)
    }
    if (!part || part.done) break
  }
  return { status: res.status, headers: res.headers || {}, text: parts.join('') }
}

/** Sends one JSON POST and reads the whole (bounded) answer; HTTP >= 400 is returned, not thrown. */
async function wbRelayPostJson(url, headers, payload, timeoutMs) {
  const body = typeof payload === 'string' ? payload : JSON.stringify(payload)
  let handleOpen = null
  let res
  try {
    if (typeof payload === 'string') {
      // Raw body (multipart written as base64, or text): stream it with network.start/write.
      const started = await kettu.call('network.start', url, { method: 'POST', headers: headers })
      handleOpen = started && started.handle
      if (!handleOpen) throw wbErr('无法开始上传')
      // Each chunk is independently decoded by the host; split on base64 quartets.
      for (let i = 0; i < payload.length; i += WB_FORWARD_PART) {
        await kettu.call('network.write', handleOpen, payload.slice(i, i + WB_FORWARD_PART), { encoding: 'base64' })
      }
      res = await kettu.call('network.finish', handleOpen, { timeoutMs: Math.min(60000, timeoutMs || 30000) })
    } else {
      res = await kettu.call('network.open', url, { method: 'POST', headers: headers, body: body, timeoutMs: Math.min(60000, timeoutMs || 30000) })
    }
  } catch (e) {
    if (handleOpen) await kettu.call('network.close', handleOpen).catch(() => {})
    throw wbErr('网络请求失败：' + (e && e.message ? e.message : String(e)), { network: true })
  }
  if (!res || !res.status) throw wbErr('WorkBuddy 没有返回响应', { network: true, status: 0 })
  let text = typeof res.body === 'string' ? res.body : ''
  if (res.handle) {
    const parts = []
    let size = 0
    // Binary relay responses (WAV audio, image bytes) are read as base64 so the host does not
    // decode their bytes as UTF-8 text; JSON/SSE answers are read as text.
    const ctype = String((res.headers && (res.headers['content-type'] || res.headers['Content-Type'])) || '').toLowerCase()
    const binaryRead = /^(audio|image|video|application\/octet-stream)/.test(ctype)
    const b64Parts = []
    for (;;) {
      const part = await kettu.call('network.read', res.handle, binaryRead ? { encoding: 'base64' } : undefined)
      const data = part && part.data ? String(part.data) : ''
      if (data) {
        size += data.length
        if (size > WB_FORWARD_MAX_UPSTREAM) {
          await kettu.call('network.close', res.handle).catch(() => {})
          throw wbErr('WorkBuddy 的回答过大', { status: 502 })
        }
        if (binaryRead) b64Parts.push(data)
        else parts.push(data)
      }
      if (!part || part.done) break
    }
    text = binaryRead ? b64Parts.join('') : parts.join('')
  }
  return { status: res.status, headers: res.headers || {}, text: text }
}

/** Sends a JSON POST with one 401 invalid_token renewal retry. Returns {status, headers, text, account}. */
async function wbRelayAuthed(account, kind, buildRequest) {
  const requestIdentity = wbIdentityOf(account)
  let a = account
  let renewed = false
  for (;;) {
    try {
      a = Object.assign({}, await wbEnsureFresh(a), { identity: requestIdentity })
    } catch (e) {
      throw wbErr('登录已过期或无法续期，请在 WorkBuddy 面板重新登录：' + (account.name || account.id), { status: 401, signInGone: true })
    }
    const site = wbForwardSite(a)
    const req = await buildRequest(a, site)
    const headers = await wbRelayHeaders(site, a, req.model || '', kind)
    if (req.multipart) headers['Content-Type'] = req.multipart
    const sendPayload = req.raw ? req.raw : req.payload
    const res = await wbRelayPostJson(req.url, headers, sendPayload, req.timeoutMs)
    if (res.status === 401 && !renewed && a.refresh && /invalid_token/i.test(wbRouteHeader(res.headers, 'www-authenticate'))) {
      renewed = true
      try {
        a = await wbEnsureFresh(a, { force: true })
        continue
      } catch (e) {
        await wbNoteAccountError(a, e)
        return Object.assign({}, res, { account: a, signInGone: true })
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
async function wbRelayMessages(event, method, control) {
  if (method !== 'POST') return wbAnthropicError(405, 'Use POST for /v1/messages')
  let text
  try {
    text = await wbListenerBody(event)
  } catch (e) {
    return wbAnthropicError(e.status || 400, e.message || String(e))
  }
  const parsed = wbJsonParse(text)
  if (!parsed.ok || !parsed.value || typeof parsed.value !== 'object') return wbAnthropicError(400, 'Invalid JSON body')
  const body = parsed.value
  wbLiveUpdate(control.live, { kind: 'messages', requestedModel: String(body.model || ''), messages: Array.isArray(body.messages) ? body.messages.length : 0, stream: body.stream !== false, maxTokens: Number(body.max_tokens) || 0 })
  let picked
  try { picked = await wbForwardPick(body, event.path || '') } catch (e) { return wbAnthropicError(400, e.message) }
  if (!picked.model) return wbAnthropicError(400, 'model is required')
  wbLiveUpdate(control.live, { model: picked.model, site: picked.siteId || 'workbuddy' })
  if (picked.siteId === 'workbuddy-ai') {
    return wbAnthropicError(400, 'WorkBuddy AI does not serve Anthropic /v1/messages; send this model as a chat completions request (/v1/chat/completions)')
  }
  if (!/^claude-/i.test(picked.model)) {
    return wbAnthropicError(400, 'WorkBuddy serves ' + picked.model + ' on chat completions only, not on /v1/messages: send it to /v1/chat/completions instead')
  }
  const chat = JSON.parse(JSON.stringify(body))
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
    const target = await wbRouteSelect({ model: 'workbuddy:' + picked.model }, event.path || '', tried, '', { ignoreCatalog: false })
    wbLiveUpdate(control.live, { routing: target.trace, site: target.siteId, model: picked.model, ...(target.account ? { stage: 'route' } : {}) })
    if (!target.account) {
      const st = target.trace.skips.some((a) => ['rate-limit', 'trial-not-activated', 'balance-exhausted', 'balance-empty', 'balance-reserve', 'model-quota', 'model-quota-reserve'].includes(a.reason)) ? 429 : 503
      wbForwardCountFailure(control.live)
      return lastAnswer || wbAnthropicError(st, target.error)
    }
    const a = target.account
    tried.add(a.id)
    wbLiveUpdate(control.live, { accountName: a.name || a.id, uidTail: String(a.uid || '').slice(-6) }, a)
    const requestIdentity = wbIdentityOf(a)
    const site = wbForwardSite(a)
    const start = Date.now()
    let account = a
    let res = null
    let headers = {}
    let sentBody = JSON.stringify(chat)
    let renewed = false
    for (;;) {
      try {
        account = Object.assign({}, await wbEnsureFresh(account), { identity: requestIdentity })
      } catch (e) {
        await wbNoteAccountError(account, e)
        wbForwardCountFailure(control.live)
        return wbAnthropicError(401, '登录已过期或无法续期，请在 WorkBuddy 面板重新登录：' + (account.name || account.id))
      }
      wbForwardCheck(control)
      const ids = await wbAttendChat({}, chat, '', wbScopeOf(account), (await wbLoadState()).salt || '')
      headers = await wbForwardChatHeaders(site, account, ids, chat.model)
      try {
        wbLiveUpdate(control.live, { stage: 'open' }, account)
        res = await wbForwardOpen(site.endpoint + '/v1/messages', headers, sentBody, control)
      } catch (e) {
        if (control.cancelled) return wbAnthropicError(504, 'WorkBuddy 响应头等待超时')
        wbForwardStats.lastError = wbScrubText('open: ' + (e.message || String(e)), account)
        wbForwardCountFailure(control.live)
        return wbAnthropicError(502, 'WorkBuddy 连接失败：' + wbScrubText(e.message, account))
      }
      if (res.status === 401 && !renewed && account.refresh && /invalid_token/i.test(wbRouteHeader(res.headers, 'www-authenticate'))) {
        renewed = true
        try { await wbForwardReadAll(res.handle, 256 * 1024).catch(() => '') } catch (e) {}
        try { account = Object.assign({}, await wbEnsureFresh(account, { force: true }), { identity: requestIdentity }); continue } catch (e) { break }
      }
      break
    }
    if (res.status < 400) {
      wbLiveUpdate(control.live, { stage: 'response', status: res.status }, account)
      return wbRelayStreamRespond(event, { streaming: body.stream !== false, upstreamHandle: res.handle, model: picked.model }, account, control.live)
    }
    let errText = ''
    try { errText = res.handle ? await wbForwardReadAll(res.handle, 256 * 1024) : '' } catch (e) { errText = '' }
    // 11159: a thinking signature WorkBuddy doesn't accept — drop all thinking once and retry once.
    if (res.status === 400 && WB_BAD_SIGNATURE.test(errText)) {
      let dropped = 0
      for (const m of Array.isArray(chat.messages) ? chat.messages : []) {
        if (!m || m.role !== 'assistant' || !Array.isArray(m.content)) continue
        const kept = m.content.filter((p) => !(p && p.type === 'thinking'))
        if (kept.length === m.content.length) continue
        dropped++
        m.content = kept.length ? kept : [{ type: 'text', text: '' }]
      }
      if (dropped) {
        try {
          const again = await wbForwardOpen(site.endpoint + '/v1/messages', headers, JSON.stringify(chat), control)
          if (again.status < 400) {
            wbLiveUpdate(control.live, { stage: 'response', status: again.status }, account)
            return wbRelayStreamRespond(event, { streaming: body.stream !== false, upstreamHandle: again.handle, model: picked.model }, account, control.live)
          }
          errText = again.handle ? await wbForwardReadAll(again.handle, 256 * 1024).catch(() => '') : ''
          res = again
        } catch (e) {}
      }
    }
    const refusal = wbRouteRefusal(res.status, res.headers || {}, errText)
    const answer = wbAnthropicError(res.status, wbRelayErrorMessage(res.status, errText, account), res.status === 429 ? 'rate_limit_error' : res.status >= 500 ? 'api_error' : res.status === 401 ? 'authentication_error' : 'invalid_request_error')
    const attemptsRow = { account: a.name || a.id, status: res.status, durationMs: Date.now() - start, reason: refusal ? refusal.reason : 'stopped', until: refusal ? refusal.until : 0 }
    wbLiveUpdate(control.live, { routing: Object.assign({}, target.trace, { attempts: [attemptsRow] }) }, account)
    lastAnswer = answer
    if (!refusal || refusal.reason === 'restricted' || !refusal.safe) { wbForwardCountFailure(control.live); return answer }
    await wbRouteBlock(account, picked.model, refusal)
  }
  wbForwardCountFailure(control.live)
  return lastAnswer || wbAnthropicError(503, 'Routing attempt limit reached')
}

function wbRelayErrorMessage(status, text, account) {
  const parsed = wbJsonParse(text || '')
  const env = parsed.ok && parsed.value && typeof parsed.value === 'object' ? parsed.value : {}
  const err = env.error && typeof env.error === 'object' ? env.error : env
  return wbScrubText(String(err.message || err.msg || env.msg || env.message || '') || 'HTTP ' + status, account)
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
    try { st.blocks[ev.index].input = JSON.parse(st.blocks[ev.index].partial_json || '{}'); delete st.blocks[ev.index].partial_json } catch (e) { st.blocks[ev.index].input = {}; delete st.blocks[ev.index].partial_json }
  } else if (ev.type === 'message_delta') {
    if (ev.delta && ev.delta.stop_reason) {
      st.stopReason = ev.delta.stop_reason
      st.stopSequence = ev.delta.stop_sequence
    }
    if (ev.usage) {
      if (typeof ev.usage.output_tokens === 'number') st.usage.output_tokens = ev.usage.output_tokens
      if (typeof ev.usage.input_tokens === 'number') st.usage.input_tokens = ev.usage.input_tokens
    }
  }
}

function wbAnthropicJoinFinish(st) {
  return { id: st.id, type: st.type, role: st.role, model: st.model, content: st.blocks.filter(Boolean), stop_reason: st.stopReason, stop_sequence: st.stopSequence || null, usage: st.usage }
}

/** Owns the listener response and its final accounting in both Messages modes. */
function wbRelayStreamRespond(event, opts, account, live) {
  const streaming = opts.streaming
  const pump = async () => {
    const join = wbAnthropicJoinState(opts.model)
    const blocks = new Set()
    let started = false, stopped = false, rest = '', tail = '', size = 0, disconnected = false, failure = ''
    let readDone = false
    try {
      for (;;) {
        const part = await kettu.call('network.read', opts.upstreamHandle)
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
          if (payload) {
            const ev = wbJsonParse(payload).value
            if (!ev || typeof ev.type !== 'string') throw wbErr('WorkBuddy 返回无效的流事件')
            if (ev.type === 'error' || ev.error) throw wbErr('WorkBuddy 返回流内错误')
            if (ev.type !== 'ping') {
              if (stopped || (!started && ev.type !== 'message_start')) throw wbErr('WorkBuddy 返回无效的消息顺序')
              if (ev.type === 'message_start') {
                if (started || !ev.message) throw wbErr('WorkBuddy 返回无效的消息开头')
                started = true
              } else if (ev.type.startsWith('content_block_')) {
                if (!Number.isInteger(ev.index) || ev.index < 0 || ev.index >= 10000) throw wbErr('WorkBuddy 返回无效的内容索引')
                if (ev.type === 'content_block_start') {
                  if (blocks.has(ev.index) || !ev.content_block) throw wbErr('WorkBuddy 返回无效的内容开头')
                  blocks.add(ev.index)
                } else if (!blocks.has(ev.index)) throw wbErr('WorkBuddy 内容不完整')
                else if (ev.type === 'content_block_stop') blocks.delete(ev.index)
              } else if (ev.type === 'message_stop') {
                if (blocks.size || !join.stopReason) throw wbErr('WorkBuddy 消息不完整')
                stopped = true
              }
              if (!streaming || ev.type === 'message_start' || ev.type === 'message_delta') wbAnthropicJoinEvent(join, ev)
            }
          }
          if (!streaming) continue
          if (stopped) {
            tail += frame
            if (tail.length > 1024 * 1024) throw wbErr('WorkBuddy 流尾过大')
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
      failure = wbScrubText('relay: ' + (e.message || String(e)), account)
      if (!readDone && opts.upstreamHandle) await kettu.call('network.close', opts.upstreamHandle).catch(() => {})
      if (!disconnected) {
        const error = wbAnthropicError(502, failure).body
        await wbForwardWriteTailThenFinish(event.id, streaming ? 'event: error\ndata: ' + error + '\n\n' : error)
      }
    } finally {
      const usage = { prompt_tokens: join.usage.input_tokens, completion_tokens: join.usage.output_tokens }
      wbLiveEnd(live, 200, failure, failure ? 'response' : 'complete', account, { outputChars: size, usage })
      if (failure) { wbForwardCountFailure(live); wbForwardStats.lastError = failure }
      else { wbForwardStats.finished++; wbForwardStats.lastError = '' }
    }
  }
  pump().catch(() => console.error('relay response cleanup failed'))
  return { status: 200, headers: { 'content-type': streaming ? 'text/event-stream' : 'application/json', 'cache-control': 'no-cache' }, more: true }
}

/** Writes the final answer of a relay call that finished after the listener deadline returned `more: true`. */
async function wbRelayLate(event, answer, live) {
  if (!answer) {
    try { await kettu.call('network.write', event.id, JSON.stringify({ error: { message: 'empty relay answer', type: 'api_error' } })); await kettu.call('network.finish', event.id) } catch (e) {}
    wbLiveEnd(live, 502, 'empty relay answer', 'response')
    return
  }
  // A `more: true` answer (stream or Message-Aggregate pump) already writes its own handle and live row.
  if (answer.more && !answer.__raw) return
  if (answer.__raw) {
    try { await kettu.call('network.write', event.id, answer.body || ''); await kettu.call('network.finish', event.id) } catch (e) {}
    wbLiveEnd(live, answer.status || 200, answer.status >= 400 ? 'Request failed' : '', live.stage === 'prepare' ? (answer.status >= 400 ? 'prepare' : 'complete') : live.stage)
    return
  }
  let body = answer.body
  let binaryOut = false
  if (body && typeof body === 'object' && typeof body.base64 === 'string') { body = body.base64; binaryOut = true }
  else if (typeof body !== 'string') body = body === undefined || body === null ? '' : JSON.stringify(body)
  try {
    if (binaryOut) {
      if (body) await Promise.all([kettu.call('network.write', event.id, body, { encoding: 'base64' }), kettu.call('network.finish', event.id)])
      else await kettu.call('network.finish', event.id)
    } else {
      const chunk = 200 * 1024
      if (body.length > chunk) {
        for (let i = 0; i < body.length; i += chunk) await kettu.call('network.write', event.id, body.slice(i, i + chunk))
        await kettu.call('network.finish', event.id)
      } else if (body) await Promise.all([kettu.call('network.write', event.id, body), kettu.call('network.finish', event.id)])
      else await kettu.call('network.finish', event.id)
    }
  } catch (e) {}
  const parsedError = wbJsonParse(body)
  const err = parsedError.ok && parsedError.value && parsedError.value.error
  const msg = err && typeof err === 'object' ? err.message || '' : typeof err === 'string' ? err : ''
  wbLiveEnd(live, answer.status || 200, answer.status >= 400 ? msg || 'Request failed' : '', live.stage === 'prepare' ? (answer.status >= 400 ? 'prepare' : 'complete') : live.stage)
}

async function wbRelayLateError(event, error, live) {
  const status = error && error.status ? error.status : 502
  const message = wbScrubText(error && error.message ? error.message : String(error), null)
  await wbRelayLate(event, wbErrorResponse(status, message), live)
}

// ---- Responses (basic bridge onto chat completions) --------------------------

function wbResponsesToChat(body) {
  const messages = []
  if (typeof body.instructions === 'string' && body.instructions.trim()) messages.push({ role: 'system', content: body.instructions })
  const pushContent = (role, content) => {
    if (typeof content === 'string') { messages.push({ role: role, content: content }); return }
    if (!Array.isArray(content)) return
    const parts = []
    for (const p of content) {
      if (!p) continue
      if (typeof p === 'string') parts.push({ type: 'text', text: p })
      else if (p.type === 'input_text' || p.type === 'output_text' || p.type === 'text') parts.push({ type: 'text', text: String(p.text || '') })
      else if (p.type === 'input_image' && typeof p.image_url === 'string') parts.push({ type: 'image_url', image_url: { url: p.image_url } })
      else if (p.type === 'image_url' && p.image_url) parts.push({ type: 'image_url', image_url: typeof p.image_url === 'string' ? { url: p.image_url } : p.image_url })
    }
    if (role === 'assistant' && parts.every((p) => p.type === 'text')) messages.push({ role: 'assistant', content: parts.map((p) => p.text).join('') })
    else if (parts.length) messages.push({ role: role, content: parts.length === 1 && parts[0].type === 'text' ? parts[0].text : parts })
  }
  const input = body.input
  if (typeof input === 'string') pushContent('user', input)
  else if (Array.isArray(input)) {
    for (const item of input) {
      if (!item) continue
      if (typeof item === 'string') pushContent('user', item)
      else if (item.type === 'message' || item.role) pushContent(item.role === 'assistant' ? 'assistant' : item.role === 'system' || item.role === 'developer' ? 'system' : 'user', item.content !== undefined ? item.content : '')
      else if (item.type === 'function_call_output' && typeof item.output === 'string') messages.push({ role: 'tool', tool_call_id: item.call_id || item.id || 'call', content: item.output })
    }
  }
  const chat = { model: String(body.model || ''), messages: messages, stream: false }
  if (typeof body.max_output_tokens === 'number') chat.max_tokens = body.max_output_tokens
  if (typeof body.temperature === 'number') chat.temperature = body.temperature
  if (typeof body.top_p === 'number') chat.top_p = body.top_p
  if (Array.isArray(body.tools)) {
    const tools = []
    for (const t of body.tools) {
      if (t && t.type === 'function' && t.name && !t.function) tools.push({ type: 'function', function: { name: t.name, description: t.description || '', parameters: t.parameters || { type: 'object', properties: {} } } })
      else if (t && t.type === 'function') tools.push(t)
    }
    if (tools.length) chat.tools = tools
  }
  return chat
}

async function wbRelayResponses(event, method, control) {
  if (method !== 'POST') return wbErrorResponse(405, 'Use POST for /v1/responses')
  let text
  try { text = await wbListenerBody(event) } catch (e) { return wbErrorResponse(e.status || 400, e.message || String(e)) }
  const parsed = wbJsonParse(text)
  if (!parsed.ok || !parsed.value || typeof parsed.value !== 'object') return wbErrorResponse(400, 'Invalid JSON body')
  const body = parsed.value
  if (!body.model) return wbErrorResponse(400, 'model is required')
  const chat = wbResponsesToChat(body)
  if (!chat.messages.length) return wbErrorResponse(400, 'input is empty')
  wbLiveUpdate(control.live, { kind: 'responses', requestedModel: String(body.model), messages: chat.messages.length, stream: body.stream === true })
  // Bridge: run the chat pipeline with stream:false and capture the joined JSON, then re-shape as a Response.
  const capture = { done: false }
  capture.promise = new Promise((resolve) => { capture.resolve = resolve })
  control.live.capture = capture
  const answer = await wbForwardChat(event, chat, control)
  if (!answer.more) {
    // The Responses bridge owns the caller handle: the chat path ends the live row itself and
    // the caller writes this body directly (see wbForwardRequest's __deliver path).
    const st = answer.status || 400
    const errEnv = wbJsonParse(answer.body || '')
    const msg = errEnv.ok && errEnv.value && errEnv.value.error ? errEnv.value.error.message : 'chat request failed'
    return Object.assign(wbErrorResponse(st, msg, { code: errEnv.ok && errEnv.value && errEnv.value.error ? errEnv.value.error.code : st }), { __deliver: 'direct' })
  }
  const got = await capture.promise
  if (!got || !got.ok) {
    const errEnv = wbJsonParse((got && got.output) || '')
    const msg = errEnv.ok && errEnv.value && errEnv.value.error ? errEnv.value.error.message : (got && got.error) || 'WorkBuddy error'
    return Object.assign(wbErrorResponse(502, msg), { __deliver: 'direct' })
  }
  const chatOut = wbJsonParse(got.output || '')
  const value = chatOut.ok && chatOut.value ? chatOut.value : {}
  const choice = value.choices && value.choices[0] ? value.choices[0] : {}
  const message = choice.message || {}
  const outText = typeof message.content === 'string' ? message.content : ''
  const usage = value.usage || {}
  const created = value.created || Math.floor(Date.now() / 1000)
  const rid = 'resp_' + String(got.messageId || '').slice(0, 24)
  const response = {
    id: rid,
    object: 'response',
    created_at: created,
    status: 'completed',
    model: value.model || chat.model,
    output: [
      { type: 'message', id: 'msg_' + String(got.messageId || '').slice(0, 20), status: 'completed', role: 'assistant', content: [{ type: 'output_text', text: outText, annotations: [] }] },
    ],
    output_text: outText,
    usage: { input_tokens: Number(usage.prompt_tokens) || 0, output_tokens: Number(usage.completion_tokens) || 0, total_tokens: Number(usage.total_tokens) || (Number(usage.prompt_tokens) || 0) + (Number(usage.completion_tokens) || 0) },
    error: null,
  }
  if (!body.stream) return Object.assign(wbMediaJson(200, response), { __deliver: 'direct' })
  // Streamed Responses are synthesized after the answer is complete (basic bridge).
  const events = [
    'event: response.created\ndata: ' + JSON.stringify({ type: 'response.created', response: Object.assign({}, response, { status: 'in_progress', output: [], output_text: '' }) }) + '\n\n',
    'event: response.output_text.delta\ndata: ' + JSON.stringify({ type: 'response.output_text.delta', item_id: response.output[0].id, output_index: 0, content_index: 0, delta: outText }) + '\n\n',
    'event: response.completed\ndata: ' + JSON.stringify({ type: 'response.completed', response: response }) + '\n\n',
  ].join('')
  return { status: 200, headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' }, body: events, __deliver: 'direct' }
}

// ---- Images ------------------------------------------------------------------

async function wbImageAnswer(outcome, modelId, mode, wantB64, account) {
  const item = {}
  if (outcome.url) item.url = outcome.url
  if (outcome.b64_json) item.b64_json = outcome.b64_json
  if (outcome.revised_prompt) item.revised_prompt = outcome.revised_prompt
  const degraded = []
  if (wantB64 && !item.b64_json && item.url) {
    // Convert a URL result to base64 when asked (<= 1 MiB decoded for the listener answer).
    try {
      const got = await wbRelayOpenRead(item.url, { method: 'GET', timeoutMs: 30000 }, 1048576, true)
      if (got.status < 400 && got.text) {
        const joined = got.text.replace(/\s+/g, '')
        item.b64_json = /^[A-Za-z0-9+/=]+$/.test(joined) ? joined : wbBytesToBase64(got.text.split('').map((c) => c.charCodeAt(0) & 0xff))
        delete item.url
      } else degraded.push('转码失败，已退回 url')
    } catch (e) {
      degraded.push('转码失败，已退回 url')
    }
  }
  const body = { created: outcome.created || Math.floor(Date.now() / 1000), model: modelId, data: [item] }
  if (typeof outcome.credit === 'number') body.credit = outcome.credit
  if (degraded.length) body.hint = degraded.join('；')
  return body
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
  try { picked = await wbForwardPick(body, event.path || '') } catch (e) { return wbErrorResponse(400, e.message) }
  let cached = null
  try { cached = await wbRelaySiteMediaModels(picked.siteId) } catch (e) {}
  const tag = kind === 'edit' ? 'image-to-image' : 'text-to-image'
  let modelRow = null
  try { modelRow = wbPickMediaModel(cached || [], picked.model, tag) } catch (e) {
    // No cached catalogue yet: try to read it from the first usable account before refusing.
    try {
      const acc = (await wbListAccounts()).find((a) => !a.expired && a.site === (picked.siteId || 'workbuddy') && wbCatalogCapable(a))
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
      const site = wbForwardSite(account)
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
          const mapped = refusal || (f.code === 'NO_CREDIT' ? { reason: 'balance-exhausted', scope: 'account', safe: true, until: 0 } : f.code === 'RATE_LIMIT' ? { reason: 'rate-limit', scope: 'account', safe: true, until: Date.now() + 60000 } : f.code === 'AUTH' && res.status === 401 ? { reason: 'authentication', scope: 'account', safe: true, until: 0 } : null)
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
  if (wbRelayCatalogMem[wanted] && Date.now() - wbRelayCatalogMem[wanted].at < WB_CATALOG_TTL_MS) return wbRelayCatalogMem[wanted].media
  const state = (await wbStoreGet(WB_PROVIDER_STATE_KEY, {})) || {}
  const rec = state[wanted]
  if (rec && rec.catalog && Array.isArray(rec.catalog.media) && rec.catalog.at && Date.now() - rec.catalog.at < WB_CATALOG_TTL_MS) {
    wbRelayCatalogMem[wanted] = { at: rec.catalog.at, media: rec.catalog.media }
    return rec.catalog.media
  }
  const accounts = (await wbListAccounts()).filter((a) => a.site === wanted && !a.expired && wbCatalogCapable(a))
  for (const acc of accounts) {
    try {
      const full = await wbModelCatalogAll(acc)
      wbRelayCatalogMem[wanted] = { at: Date.now(), media: full.media }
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
  const saved = await wbStoreGet(WB_MEDIA_TASKS_KEY, [])
  wbMediaTasksMem = Array.isArray(saved) ? saved.filter((t) => t && t.id) : []
  // A "submitting" row left in storage means the plugin stopped while the submit request
  // was in flight: the upstream may already have accepted and billed it (hub media tasks
  // loads those rows as lost for the same reason).
  let stale = false
  for (const t of wbMediaTasksMem) {
    if (t.status === 'submitting') {
      t.status = 'lost'
      t.error = '提交过程中插件重载，上游可能已扣费，请先确认再重试'
      t.completed_at = Math.floor(Date.now() / 1000)
      stale = true
    }
  }
  if (stale) await wbMediaTasksSave()
  return wbMediaTasksMem
}

async function wbMediaTasksSave() {
  // Media tasks live for WB_MEDIA_TASK_TTL_MS after completion; expiry is checked on load by
  // comparing stored wall-clock ms, so the task table survives restarts and clock moves.
  const list = (wbMediaTasksMem || []).slice()
  while (list.length > WB_MEDIA_MAX_TASKS) {
    const idx = list.findIndex((t) => t.status !== 'queued' && t.status !== 'running')
    if (idx < 0) break
    list.splice(idx, 1)
  }
  wbMediaTasksMem = list
  await wbStoreSet(WB_MEDIA_TASKS_KEY, list)
}

function wbMediaTasksActive() {
  // submitting (reserved before the upstream call), queued and running all hold a slot.
  return (wbMediaTasksMem || []).filter((t) => t.status === 'submitting' || t.status === 'queued' || t.status === 'running')
}

/** Bounded sha256 fingerprint of one video submission (never stores the prompt/image itself). */
async function wbVideoFingerprint(model, upstreamBody) {
  const text = JSON.stringify(upstreamBody || {})
  const desc = text.length > 300000 ? model + '|' + text.length + '|' + text.slice(0, 2000) + '|' + text.slice(-4000) : model + '|' + text
  try {
    const digest = await kettu.call('crypto.sha256', { data: desc })
    return String(digest && digest.hex ? digest.hex : '').slice(0, 64)
  } catch (e) {
    return ''
  }
}

async function wbMediaTasksListPublic() {
  const list = await wbMediaTasksLoad()
  const out = []
  for (const t of list.slice().sort((a, b) => (b.created_at || 0) - (a.created_at || 0)).slice(0, 50)) out.push(wbPublicMediaTask(t))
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

async function wbMediaPollTaskOnce(task, now) {
  task.lastPollAt = now
  const account = await wbLoadAccount(task.accountId)
  if (!wbMediaTaskPending(task)) return task
  if (!account || account.expired) {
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
    if (!wbMediaTaskPending(task)) return task
    if (res.status >= 400) {
      if (res.status === 429 || res.status >= 500) return task
      const f = wbRelayStatusError(res, 'video', 'poll')
      if (f.code === 'AUTH' || f.code === 'NO_ROUTE') {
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
      task.status = 'completed'
      task.videos = got.videos.slice(0, 8)
      task.completed_at = Math.floor(now / 1000)
      task.progress = 100
      if (typeof got.credit === 'number') {
        task.credit = got.credit
        // The submit call was already counted when it returned 202; here the upstream credit
        // (when it returned one) is added once to today's usage for that account and model.
        if (got.credit > 0) wbCreditAdd({ id: task.accountId || '', name: task.accountName || task.accountId || '' }, got.credit, false, 'video', task.model, task.source || 'http', 0, true)
      }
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
  try { picked = await wbForwardPick(body, event.path || '') } catch (e) { return wbErrorResponse(400, e.message) }
  await wbMediaTasksLoad()
  const earlyActive = wbMediaTasksActive()
  if (earlyActive.length >= WB_MEDIA_MAX_PENDING) return wbErrorResponse(429, '生视频队列已满（' + earlyActive.length + ' 条未完成）；等一会儿再试')
  const image = body.image || body.input_reference
  const refs = (() => { try { return wbReferenceList(body, 'reference_images') } catch (e) { return [] } })()
  const tag = image || refs.length ? 'image-to-video' : 'text-to-video'
  let cached = await wbRelaySiteMediaModels(picked.siteId).catch(() => null)
  let modelRow = null
  try { modelRow = wbPickMediaModel(cached || [], picked.model, tag) } catch (e) {
    try {
      const acc = (await wbListAccounts()).find((a) => !a.expired && a.site === (picked.siteId || 'workbuddy') && wbCatalogCapable(a))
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
  // Idempotency: an identical submission that is still in flight or unfinished returns the
  // existing task instead of creating (and charging for) a second one.
  const fingerprint = await wbVideoFingerprint(modelRow.id, upstreamBody)
  // Authoritative limit check and slot reservation run in one synchronous block after this
  // load, so a concurrent request can never slip past the gate before the slot is taken.
  // The submitting row is saved before any upstream call (hub marks the task submitting
  // and persists it for the same reason).
  const tasks = await wbMediaTasksLoad()
  const activeNow = wbMediaTasksActive()
  if (fingerprint) {
    const same = activeNow.find((t) => t.submit_fingerprint === fingerprint)
    if (same) {
      wbLiveUpdate(control.live, { diagnostic: true })
      return wbMediaJson(202, wbPublicMediaTask(same))
    }
  }
  if (activeNow.length >= WB_MEDIA_MAX_PENDING) return wbErrorResponse(429, '生视频队列已满（' + activeNow.length + ' 条未完成）；等一会儿再试')
  if (activeNow.length >= WB_MEDIA_CONCURRENCY) return wbErrorResponse(429, '同时进行的生视频任务已达上限 ' + WB_MEDIA_CONCURRENCY + '，请先等待已有任务完成')
  const createdAt = Math.floor(Date.now() / 1000)
  const placeholder = {
    id: 'video_' + createdAt.toString(36) + '_' + (++wbMediaTaskSeq).toString(36) + '_' + (Date.now() % 0x100000).toString(36),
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
  }
  tasks.push(placeholder)
  await wbMediaTasksSave()
  // ambiguous: the upstream may have accepted (and billed) the task even though no task id
  // reached us (5xx, transport error, unreadable 2xx answer). Clean 4xx rejections are not.
  let ambiguous = false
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
          }))
          if (res.status >= 400) {
            const f = wbRelayStatusError(res, 'video', 'submit')
            if (f.code === 'UPSTREAM') ambiguous = true
            const refusal = wbRouteRefusal(res.status, res.headers || {}, res.text || '') || (f.code === 'NO_CREDIT' ? { reason: 'balance-exhausted', scope: 'account', safe: true, until: 0 } : f.code === 'RATE_LIMIT' ? { reason: 'rate-limit', scope: 'account', safe: true, until: Date.now() + 60000 } : null)
            if (refusal && refusal.scope !== 'request') await wbRouteBlock(res.account || account, modelRow.id, refusal, 'video')
            // Submission 4xx means no task was created and no credit was spent (rejected).
            const status = f.code === 'REJECTED' ? 400 : f.status && f.status >= 400 && f.status < 600 ? f.status : 502
            return { refusal: refusal && refusal.reason !== 'restricted' ? refusal : null, answer: wbErrorResponse(status, f.message, { code: f.code }) }
          }
          const env = wbJsonParse(res.text || '')
          let sub
          try { sub = wbParseVideoSubmission(env.ok ? env.value : null) } catch (e) {
            ambiguous = true
            return { answer: wbMediaErrAnswer({ code: e.mediaCode || 'UPSTREAM', status: e.status || 502, message: e.message }) }
          }
          const now = Date.now()
          // Fill the reserved row in place: one request creates exactly one task id.
          placeholder.upstreamId = sub.taskId
          placeholder.accountId = (res.account || account).id
          placeholder.accountName = (res.account || account).name || placeholder.accountId
          placeholder.status = 'queued'
          placeholder.created_at = Math.floor(now / 1000)
          await wbMediaTasksSave()
          if (target && control.live) wbLiveUpdate(control.live, { accountName: account.name || account.id, uidTail: String(account.uid || '').slice(-6) }, account)
          return { answer: wbMediaJson(202, wbPublicMediaTask(placeholder)) }
        } catch (e) {
          ambiguous = true
          return { answer: wbErrorResponse(e.network ? 502 : e.status || 502, 'WorkBuddy 连接失败：' + wbScrubText(e.message, account)) }
        }
      },
    })
  } catch (e) {
    ambiguous = true
    answer = wbErrorResponse(e && e.status === 504 ? 504 : 502, 'WorkBuddy 连接失败：' + wbScrubText((e && e.message) || String(e), null))
  }
  if (placeholder.status === 'submitting') {
    if (ambiguous) {
      placeholder.status = 'failed'
      placeholder.error = '提交结果不确定（上游可能已受理并扣费），请先确认再重试'
      placeholder.completed_at = Math.floor(Date.now() / 1000)
    } else {
      const idx = (wbMediaTasksMem || []).indexOf(placeholder)
      if (idx >= 0) wbMediaTasksMem.splice(idx, 1)
    }
    await wbMediaTasksSave()
  }
  wbLiveUpdate(control.live, { outputChars: 0, durationMs: Date.now() - startedAt })
  return answer
}

async function wbRelayVideoGet(event, id, method, control) {
  const tasks = await wbMediaTasksLoad()
  const task = tasks.find((t) => t.id === id)
  if (!task) return wbErrorResponse(404, 'no such task: ' + id)
  if (method !== 'GET') return wbErrorResponse(405, 'Use GET for /v1/videos/{id}')
  await wbMediaPollTask(task)
  return wbMediaJson(200, wbPublicMediaTask(task))
}

async function wbRelayVideoCancel(event, id, method) {
  if (method !== 'POST') return wbErrorResponse(405, 'Use POST for /v1/videos/{id}/cancel')
  const tasks = await wbMediaTasksLoad()
  const task = tasks.find((t) => t.id === id)
  if (!task) return wbErrorResponse(404, 'no such task: ' + id)
  if (task.status !== 'queued' && task.status !== 'running') return wbErrorResponse(409, '任务已结束，无法取消（当前状态 ' + wbMediaStatusOut(task.status) + '）')
  task.status = 'cancelled'
  task.error = 'cancelled before polling（上游已受理，仍可能跑完并计费）'
  task.completed_at = Math.floor(Date.now() / 1000)
  await wbMediaTasksSave()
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
  wbLiveUpdate(control.live, { kind: 'tts', model: 'workbuddy-tts', requestedModel: String((body && body.model) || 'workbuddy-tts'), stream: false, outputChars: 0 })
  const answer = await wbRelayLoop(event, { model: 'workbuddy-tts' }, control, {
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
        const out = wbTtsAnswer(pcm, ask.format)
        if (out.bytes.length > 780000) return { refusal: null, answer: wbErrorResponse(502, '音频超过沙盒单次返回上限（约 780 KB）；请缩短文本') }
        return { answer: { status: 200, headers: { 'content-type': out.contentType, 'cache-control': 'no-cache' }, body: { base64: wbBytesToBase64(out.bytes) } } }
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
  const built = wbAsrMultipartBase64(parsedIn)
  if (!built) return wbErrorResponse(413, '音频超过沙盒单次上传上限（约 1 MB）')
  wbLiveUpdate(control.live, { kind: 'asr', model: 'workbuddy-transcribe', requestedModel: 'workbuddy-transcribe', stream: false })
  const answer = await wbRelayLoop(event, { model: 'workbuddy-transcribe' }, control, {
    scopeModel: 'audio:asr',
    blockModel: 'transcribe',
    liveModel: 'workbuddy-transcribe',
    run: async (account, target) => {
      try {
        const res = await wbRelayAuthed(account, 'speech', async (a, st) => ({
          url: st.endpoint + '/agenttool/v1/asr',
          payload: null,
          raw: built.base64,
          multipart: built.contentType,
          model: '',
          timeoutMs: 50000,
        }))
        if (res.status >= 400) {
          const f = wbRelayStatusError(res, 'asr', 'asr')
          const refusal = wbRouteRefusal(res.status, res.headers || {}, res.text || '') || (f.code === 'RATE_LIMIT' ? { reason: 'rate-limit', scope: 'account', safe: true, until: Date.now() + 60000 } : null)
          return { refusal: refusal && refusal.reason !== 'restricted' ? refusal : null, answer: wbErrorResponse(res.status === 413 ? 413 : res.status >= 500 ? 502 : 400, f.message, { code: f.code }) }
        }
        const env = wbJsonParse(res.text || '')
        const got = wbParseAsrResponse(env.ok ? env.value : null)
        if (got.error) return { refusal: null, answer: wbErrorResponse(got.status || 502, 'WorkBuddy couldn\'t transcribe it: ' + wbScrubText(got.error, account)) }
        if (parsedIn.responseFormat === 'text') return { answer: { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8' }, body: got.text } }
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
  const known = /^\/v1\/((?:cn\/|intl\/)?messages(\/|$)|responses\/?$|images\/(generations|edits)\/?$|videos(\/|$)|media\/(tasks|models)\/?$|audio\/(speech|transcriptions|translations)\/?$|embeddings\/?$)/.test(path)
  if (!known) return null
  const live = control && control.live ? control.live : null
  let timer
  let settled = false
  const messages = /^\/v1\/(?:cn\/|intl\/)?messages(?:\/|$)/.test(path)
  const job = wbRelayDispatchInner(event, path, method, control)
  const deadline = new Promise((resolve) => {
    timer = setTimeout(() => {
      if (settled) return
      settled = true
      if (messages) {
        control.cancelled = true
        if (control.handle) kettu.call('network.close', control.handle).catch(() => {})
        return resolve(wbAnthropicError(504, 'WorkBuddy 响应头等待超时'))
      }
      // Slow path: acknowledge now, deliver in the background.
      job.then((answer) => wbRelayLate(event, answer, live)).catch((e) => wbRelayLateError(event, e, live))
      resolve({ status: 200, headers: {}, more: true, __deferred: true })
    }, messages ? WB_FORWARD_DEADLINE : WB_RELAY_DEADLINE_MS)
  })
  try {
    const answer = await Promise.race([job, deadline])
    if (!answer || !answer.__deferred) {
      settled = true
      clearTimeout(timer)
    }
    return answer
  } finally {
    clearTimeout(timer)
  }
}

const WB_RELAY_DEADLINE_MS = 20000

async function wbRelayDispatchInner(event, path, method, control) {
  if (path === '/v1/messages' || path === '/v1/messages/' || path === '/v1/cn/messages' || path === '/v1/cn/messages/' || path === '/v1/intl/messages' || path === '/v1/intl/messages/') {
    if (path.indexOf('/intl/') >= 0) return wbAnthropicError(400, 'WorkBuddy AI does not serve Anthropic /v1/messages; send the model to /v1/chat/completions')
    return wbRelayMessages(event, method, control)
  }
  if (path === '/v1/messages/count_tokens' || path === '/v1/messages/count_tokens/') return wbAnthropicError(404, 'WorkBuddy does not serve /v1/messages/count_tokens')
  if (path === '/v1/responses' || path === '/v1/responses/') return wbRelayResponses(event, method, control)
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
