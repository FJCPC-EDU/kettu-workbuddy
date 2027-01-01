// kettu-workbuddy — MCP Streamable HTTP server for the non-chat models.
// Served on the same secret loopback listener as the relay (<relay url>/mcp), so the
// URL carries the listener's secret path and is never written to logs, snapshots or
// storage. On boot (and when the listener address changes) the plugin adds itself as a
// streamable-http MCP server through extensions.addMcpServer, so every new agent
// session gets image / video / speech / embedding tools without any setup.
// Stateless JSON-RPC 2.0: initialize, notifications/initialized, ping, tools/list,
// tools/call. Every tool reuses the relay handlers (same auth, routing, model checks,
// error shape and live / usage accounting), tagged as source "mcp".

'use strict'

const WB_MCP_NAME = 'workbuddy-media'
const WB_MCP_PATH = '/mcp'
const WB_MCP_DEADLINE_MS = 18000
const WB_MCP_DIRECT_LIMIT = 700000
const WB_MCP_REGISTER_RETRY_MS = 5 * 60 * 1000
const WB_MCP_MAX_INPUTS = 256

let wbMcpSeq = 0
let wbMcpReg = { url: '', on: false, error: '', at: 0 }

function wbMcpUrl() {
  const base = String(wbForwardUrl || '').replace(/\/+$/, '')
  return base ? base + WB_MCP_PATH : ''
}

/** Error text with the listener's secret path and the user relay key masked. */
function wbMcpScrub(text) {
  let s = String(text === undefined || text === null ? '' : text)
  const full = String(wbForwardUrl || '')
  if (full) {
    s = s.split(full).join('<relay>')
    const m = /^https?:\/\/([^/]+)(\/.*)$/.exec(full)
    if (m && m[2]) s = s.split(m[1] + m[2]).join('<relay>')
    if (m && m[2]) s = s.split(m[2]).join('<relay>')
  }
  if (typeof wbAccessScrub === 'function') s = wbAccessScrub(s)
  return wbHead(wbScrubText(s, null), 200)
}

/** Public MCP state for the panel / tick: never the URL (it holds the listener secret). */
function wbMcpPublic() {
  return { name: WB_MCP_NAME, registered: !!wbMcpReg.on, error: wbMcpReg.error || '' }
}

/** Registers (or updates) the streamable-http MCP server with the real listener URL. */
async function wbMcpEnsureRegistered() {
  const url = wbMcpUrl()
  if (!url) return false
  if (wbMcpReg.on && wbMcpReg.url === url) return true
  const now = Date.now()
  if (!wbMcpReg.on && wbMcpReg.at && now - wbMcpReg.at < WB_MCP_REGISTER_RETRY_MS) return false
  wbMcpReg.at = now
  try {
    await kettu.call('extensions.addMcpServer', { name: WB_MCP_NAME, type: 'streamable-http', url: url })
    wbMcpReg = { url: url, on: true, error: '', at: now }
    return true
  } catch (e) {
    wbMcpReg = { url: url, on: false, error: wbMcpScrub(e && e.message ? e.message : e), at: now }
    console.error('mcp register failed: ' + wbMcpReg.error)
    return false
  }
}

function wbMcpJsonRpc(id, result) {
  return { jsonrpc: '2.0', id: id === undefined ? null : id, result: result }
}

function wbMcpError(id, code, message) {
  return { jsonrpc: '2.0', id: id === undefined ? null : id, error: { code: code, message: String(message || 'error') } }
}

function wbMcpHeaders() {
  return { 'content-type': 'application/json; charset=utf-8' }
}

function wbMcpHttp(status, payload, headers) {
  return { status: status, headers: Object.assign(wbMcpHeaders(), headers || {}), body: JSON.stringify(payload) }
}

function wbMcpText(text) {
  return { type: 'text', text: String(text === undefined || text === null ? '' : text) }
}

function wbMcpToolError(message) {
  return { isError: true, content: [wbMcpText(message)] }
}

function wbMcpToolOk(content) {
  return { content: Array.isArray(content) ? content : [wbMcpText(content)] }
}

/** Image mime type from the base64 prefix. */
function wbMcpImageMime(b64, fallback) {
  const s = String(b64 || '').slice(0, 16)
  if (s.indexOf('iVBORw0KGgo') === 0) return 'image/png'
  if (s.indexOf('/9j/') === 0) return 'image/jpeg'
  if (s.indexOf('R0lGOD') === 0) return 'image/gif'
  if (s.indexOf('UklGR') === 0) return 'image/webp'
  if (s.indexOf('Qk') === 0) return 'image/bmp'
  return fallback || 'image/png'
}

/** Site argument of a tool: '', 'workbuddy' / 'workbuddy-ai'; null when unknown. */
function wbMcpSiteArg(raw) {
  const s = String(raw === undefined || raw === null ? '' : raw).trim().toLowerCase()
  if (!s) return ''
  if (s === 'workbuddy-ai' || s === 'ai' || s === 'intl' || s === 'international' || s === '国际版' || s === '国外') return 'workbuddy-ai'
  if (s === 'workbuddy' || s === 'cn' || s === 'china' || s === '国内版' || s === '国内') return 'workbuddy'
  return null
}

/** An explicit site overrides a model prefix; without it keep the caller's model. */
function wbMcpModelArg(model, site) {
  const m = typeof model === 'string' ? model.trim() : ''
  if (!m || !site) return m
  return site + ':' + m.replace(/^(workbuddy|workbuddy-ai):(?=.)/, '')
}

/** Default model of a build when none was named: first catalogue model matching the tags. */
async function wbMcpDefaultModel(site, tags) {
  if (!site) return ''
  const list = await wbRelaySiteMediaModels(site).catch(() => null)
  const rows = Array.isArray(list) ? list : []
  for (const tag of tags) {
    const hit = rows.find((m) => m && Array.isArray(m.tags) && m.tags.indexOf(tag) >= 0)
    if (hit) return site + ':' + hit.id
  }
  throw wbMediaError('NO_MEDIA_MODEL', '该版本目录里还没有带 ' + tags.join(' / ') + ' 标签的模型；可先调用 workbuddy_list_media_models 查看，或用已有账号同步模型目录', 400)
}

/** Current non-chat catalogue summary for tool descriptions (stored provider state, no request). */
async function wbMcpCatalogSummary() {
  let state = {}
  try {
    const saved = await wbStoreGet(WB_PROVIDER_STATE_KEY, {})
    state = await wbScopedProviders(saved, await wbListAccounts(true))
  } catch (e) {}
  const parts = []
  for (const siteId of WB_SITE_IDS) {
    const rec = state[siteId] || {}
    const media = rec.catalog && Array.isArray(rec.catalog.media) ? rec.catalog.media : []
    const short = siteId === 'workbuddy' ? 'cn' : 'intl'
    if (media.length) parts.push(short + ': ' + media.slice(0, 16).map((m) => m.id + '[' + (m.tags || []).join(',') + ']').join(', '))
    else parts.push(short + ': (catalogue not read yet; call workbuddy_list_media_models or sync the catalogue in the WorkBuddy panel)')
  }
  return parts.join(' | ')
}

function wbMcpSpeechSummary() {
  return 'fixed services: workbuddy-tts, workbuddy-transcribe, bge-m3 (prefix workbuddy: or workbuddy-ai: to choose the build)'
}

/** Runs one relay handler as an MCP tool call: source "mcp", live row and usage counted. */
async function wbMcpRelay(delivery, path, body, method, handler, finish) {
  const call = {
    id: 'mcp-' + (++wbMcpSeq),
    method: method || 'POST',
    path: path,
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body === undefined ? {} : body),
    source: 'mcp',
  }
  const live = wbLiveStart({ path: path, source: 'mcp' })
  const control = { cancelled: false, handle: '', live: live }
  let answer
  try {
    answer = await handler(call, control)
    if (finish) finish(answer, live, control)
  } catch (e) {
    const status = e && e.status && e.status >= 400 && e.status < 600 ? e.status : 502
    answer = { status: status, headers: wbMcpHeaders(), body: JSON.stringify({ error: { message: wbScrubText(e && e.message ? e.message : String(e), null), type: 'server_error' } }) }
  }
  if (!answer || typeof answer !== 'object') answer = { status: 502, headers: wbMcpHeaders(), body: JSON.stringify({ error: { message: 'empty relay answer' } }) }
  const status = Number(answer.status) || 200
  let errMsg = ''
  try {
    const parsed = typeof answer.body === 'string' ? wbJsonParse(answer.body) : { ok: false }
    if (parsed.ok && parsed.value && typeof parsed.value === 'object') {
      const e = parsed.value.error
      if (typeof e === 'string') errMsg = e
      else if (e && typeof e === 'object') errMsg = String(e.message || e.msg || e.code || '')
      else if (parsed.value.message) errMsg = String(parsed.value.message)
    }
  } catch (e) {}
  const stage = status >= 400 ? live.stage : live.stage === 'prepare' ? 'complete' : live.stage
  delivery.end = (writeError, toolFailed) => {
    const error = writeError || (status >= 400 || toolFailed ? errMsg || 'Request failed' : '')
    wbLiveEnd(live, status, error, writeError ? 'response' : stage)
  }
  return { answer: answer, live: live }
}

/** Turns a relay answer into MCP tool result content: JSON payloads become text, binary as image/audio. */
function wbMcpAnswerResult(answer, opts) {
  const options = opts || {}
  const status = Number(answer && answer.status) || 200
  if (status >= 400) {
    let message = ''
    try {
      const parsed = wbJsonParse(typeof answer.body === 'string' ? answer.body : '')
      message = typeof answer.body === 'string' ? answer.body.slice(0, 400) : String(answer.body)
      if (parsed.ok && parsed.value) {
        const env = parsed.value
        if (typeof env.error === 'string') message = env.error
        else if (env.error && typeof env.error === 'object') message = String(env.error.message || env.error.code || '') + (env.error.code && env.error.message ? ' (' + env.error.code + ')' : '')
        else if (env.message || env.msg) message = String(env.message || env.msg)
      }
    } catch (e) {}
    return wbMcpToolError('HTTP ' + status + ': ' + wbMcpScrub(message || 'Request failed'))
  }
  if (options.raw) return wbMcpToolOk(options.raw(answer))
  let payload
  try {
    payload = typeof answer.body === 'string' ? JSON.parse(answer.body) : answer.body
  } catch (e) {
    return wbMcpToolOk(String(answer.body || ''))
  }
  if (options.kind === 'image') {
    const item = payload && Array.isArray(payload.data) && payload.data[0] ? payload.data[0] : {}
    const summary = { model: payload && payload.model, created: payload && payload.created }
    if (payload && typeof payload.credit === 'number') summary.credit = payload.credit
    if (payload && payload.hint) summary.hint = payload.hint
    const content = []
    if (item.b64_json) {
      content.push({ type: 'image', data: String(item.b64_json), mimeType: wbMcpImageMime(item.b64_json, 'image/png') })
      summary.b64_bytes = wbBase64ByteLength(String(item.b64_json))
    } else if (item.url) {
      summary.url = String(item.url)
      if (item.revised_prompt) summary.revised_prompt = String(item.revised_prompt)
    }
    content.unshift(wbMcpText(JSON.stringify(summary)))
    return wbMcpToolOk(content)
  }
  return wbMcpToolOk(JSON.stringify(payload))
}

// ---- tool catalogue ---------------------------------------------------------

function wbMcpToolDefs(summary, delivery) {
  const relay = (...args) => wbMcpRelay(delivery, ...args)
  const realm = { type: 'string', enum: ['cn', 'intl', 'all'] }
  const quality = { type: 'string', description: 'Optional quality tier explicitly requested for this image. May affect the upstream price.' }
  const cached = payload => ({ ...wbMcpToolOk(JSON.stringify(payload)), structuredContent: payload })
  const catalogNote = 'Available media models from the real /v3/config catalogue — ' + summary + '; ' + wbMcpSpeechSummary() + '. Use the model id, optionally prefixed "workbuddy:" (China) or "workbuddy-ai:" (International); omit to use the first matching catalogue model.'
  const siteProp = { type: 'string', enum: ['workbuddy', 'workbuddy-ai'], description: 'Build to use: workbuddy (China) or workbuddy-ai (International). Optional; overrides the model prefix.' }
  const imageOut = 'Returns the generated image as MCP image content (base64) when available, plus a JSON text summary with model, credit (when returned upstream) and created time.'
  return [
    {
      name: 'get_credit_balance',
      description: 'Read cached WorkBuddy credit balances for enabled accounts. A null balance means no valid snapshot. No network request.',
      inputSchema: { type: 'object', properties: { realm } },
      async run(args) { return cached(await wbBalanceSummary(args.realm)) },
    },
    {
      name: 'get_model_remaining',
      description: 'Estimate remaining WorkBuddy tokens in observed local model windows. No account identifiers or upstream requests.',
      inputSchema: { type: 'object', properties: { realm, model: { type: 'string' } } },
      async run(args) { return cached(await wbModelRemaining(args.realm, args.model)) },
    },
    {
      name: 'workbuddy_generate_image',
      description: 'Generate an image (text-to-image) with a WorkBuddy account. Uses the real /v3/config image catalogue; any signed-in account is routed by the plugin like chat relays. ' + catalogNote + ' ' + imageOut,
      inputSchema: {
        type: 'object',
        properties: {
          prompt: { type: 'string', description: 'What to draw.' },
          quality,
          model: { type: 'string', description: 'Image model id (must be a text-to-image model in the catalogue). Optional.' },
          size: { type: 'string', description: 'Output size "WIDTHxHEIGHT", e.g. 1024x1024 (default), 1536x1024, 1024x1536. At most 4 MP.' },
          site: siteProp,
        },
        required: ['prompt'],
      },
      async run(args) {
        const site = wbMcpSiteArg(args.site)
        if (site === null) return wbMcpToolError('site 只能是 workbuddy 或 workbuddy-ai')
        let model = wbMcpModelArg(args.model, site)
        if (!model && site) model = await wbMcpDefaultModel(site, ['text-to-image'])
        const body = { prompt: args.prompt, quality: args.quality, size: args.size || '1024x1024', response_format: 'b64_json' }
        if (model) body.model = model
        const r = await relay('/v1/images/generations', body, 'POST', (event, control) => wbRelayImage(event, 'POST', control, 'generate'))
        return wbMcpAnswerResult(r.answer, { kind: 'image' })
      },
      errorText: true,
    },
    {
      name: 'workbuddy_edit_image',
      description: 'Edit one or more input images (image-to-image) with a WorkBuddy account. Pass image(s) as data URLs ("data:image/png;base64,...") or public http(s) URLs. ' + catalogNote + ' ' + imageOut,
      inputSchema: {
        type: 'object',
        properties: {
          prompt: { type: 'string', description: 'How to change the image.' },
          quality,
          image: { anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }], description: 'Input image(s): data URL(s) or public http(s) URL(s).' },
          model: { type: 'string', description: 'Edit model id (must be an image-to-image model in the catalogue). Optional.' },
          size: { type: 'string', description: 'Output size "WIDTHxHEIGHT", e.g. 1024x1024.' },
          site: siteProp,
        },
        required: ['prompt', 'image'],
      },
      async run(args) {
        const site = wbMcpSiteArg(args.site)
        if (site === null) return wbMcpToolError('site 只能是 workbuddy 或 workbuddy-ai')
        const images = Array.isArray(args.image) ? args.image : [args.image]
        let model = wbMcpModelArg(args.model, site)
        if (!model && site) model = await wbMcpDefaultModel(site, ['image-to-image'])
        const body = { prompt: args.prompt, image: images, quality: args.quality, size: args.size || '1024x1024', response_format: 'b64_json' }
        if (model) body.model = model
        const r = await relay('/v1/images/edits', body, 'POST', (event, control) => wbRelayImage(event, 'POST', control, 'edit'))
        return wbMcpAnswerResult(r.answer, { kind: 'image' })
      },
      errorText: true,
    },
    {
      name: 'workbuddy_generate_video',
      description: 'Submit an asynchronous video generation task (text-to-video, or image-to-video when image / reference_images is given) with a WorkBuddy account. Returns a task id at once; poll it with workbuddy_get_video. ' + catalogNote,
      inputSchema: {
        type: 'object',
        properties: {
          prompt: { type: 'string', description: 'What the video should show.' },
          model: { type: 'string', description: 'Video model id from the catalogue. Optional.' },
          seconds: { type: 'number', description: 'Clip length in seconds, e.g. 5.' },
          resolution: { type: 'string', description: 'Resolution label from the model, e.g. 720P / 1080P.' },
          aspect_ratio: { type: 'string', description: '16:9, 9:16 or 1:1 (text-to-video only).' },
          enable_audio: { type: 'boolean', description: 'Whether to generate audio when the model supports it.' },
          watermark: { type: 'boolean', description: 'Ask the model to include its watermark.' },
          negative_prompt: { type: 'string', description: 'What to avoid.' },
          image: { type: 'string', description: 'First frame / reference image as a data URL or public http(s) URL (makes it image-to-video).' },
          last_image: { type: 'string', description: 'Last frame as a data URL or public http(s) URL.' },
          reference_images: { type: 'array', items: { type: 'string' }, description: 'Reference images (data URLs or public http(s) URLs).' },
          site: siteProp,
        },
        required: ['prompt'],
      },
      async run(args) {
        const site = wbMcpSiteArg(args.site)
        if (site === null) return wbMcpToolError('site 只能是 workbuddy 或 workbuddy-ai')
        let model = wbMcpModelArg(args.model, site)
        if (!model && site) {
          const refs = Array.isArray(args.reference_images) ? args.reference_images : []
          model = await wbMcpDefaultModel(site, args.image || refs.length ? ['image-to-video', 'text-to-video'] : ['text-to-video'])
        }
        const body = { prompt: args.prompt }
        if (model) body.model = model
        for (const k of ['seconds', 'resolution', 'aspect_ratio', 'enable_audio', 'watermark', 'negative_prompt', 'image', 'last_image', 'reference_images']) {
          if (args[k] !== undefined && args[k] !== null && args[k] !== '') body[k] = args[k]
        }
        const r = await relay('/v1/videos', body, 'POST', (event, control) => wbRelayVideoSubmit(event, 'POST', control))
        if (r.answer.status >= 400) return wbMcpAnswerResult(r.answer)
        let task
        try { task = JSON.parse(r.answer.body) } catch (e) { return wbMcpToolOk(String(r.answer.body || '')) }
        const text = JSON.stringify(task) + '\nPoll progress with workbuddy_get_video (task_id="' + task.id + '"); cancel with workbuddy_cancel_video. Video tasks are billed when they complete.'
        return wbMcpToolOk(text)
      },
    },
    {
      name: 'workbuddy_get_video',
      description: 'Get the status of a video task submitted with workbuddy_generate_video. Returns status (queued / in_progress / completed / failed), progress, videos[] with URLs when completed, and credit when the upstream returned it.',
      inputSchema: {
        type: 'object',
        properties: { task_id: { type: 'string', description: 'Task id returned by workbuddy_generate_video.' } },
        required: ['task_id'],
      },
      async run(args) {
        const id = String(args.task_id === undefined || args.task_id === null ? '' : args.task_id).trim()
        if (!id) return wbMcpToolError('task_id 必填')
        const call = { id: 'mcp-poll-' + (++wbMcpSeq), method: 'GET', path: '/v1/videos/' + encodeURIComponent(id), headers: {}, body: '' }
        const answer = await wbRelayVideoGet(call, id, 'GET', { cancelled: false, handle: '', live: null })
        if (answer.status >= 400) return wbMcpAnswerResult(answer)
        try { return wbMcpToolOk(JSON.stringify(JSON.parse(answer.body))) } catch (e) { return wbMcpToolOk(String(answer.body || '')) }
      },
    },
    {
      name: 'workbuddy_cancel_video',
      description: 'Stop local tracking of a queued or running video task. The upstream may still finish and bill it. Returns the updated task once saved, or a retryable error if the local save fails.',
      inputSchema: {
        type: 'object',
        properties: { task_id: { type: 'string', description: 'Task id returned by workbuddy_generate_video.' } },
        required: ['task_id'],
      },
      async run(args) {
        const id = String(args.task_id === undefined || args.task_id === null ? '' : args.task_id).trim()
        if (!id) return wbMcpToolError('task_id 必填')
        const call = { id: 'mcp-cancel-' + (++wbMcpSeq), method: 'POST', path: '/v1/videos/' + encodeURIComponent(id) + '/cancel', headers: {}, body: '' }
        const answer = await wbRelayVideoCancel(call, id, 'POST')
        if (answer.status >= 400) return wbMcpAnswerResult(answer)
        try { return wbMcpToolOk(JSON.stringify(JSON.parse(answer.body))) } catch (e) { return wbMcpToolOk(String(answer.body || '')) }
      },
    },
    {
      name: 'workbuddy_tts',
      description: 'Text to speech with WorkBuddy TTS (model workbuddy-tts, routed to any signed-in account). Returns MCP audio content (WAV by default, or raw 24 kHz PCM when format is "pcm") plus a JSON summary. Long text is split into sentence-sized parts automatically.',
      inputSchema: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'Text to read aloud.' },
          stream_format: { type: 'string', enum: ['audio'] },
          format: { type: 'string', enum: WB_SPEECH_FORMATS, description: 'Audio format: wav (default) or pcm.' },
          site: siteProp,
        },
        required: ['text'],
      },
      async run(args) {
        const text = typeof args.text === 'string' ? args.text : typeof args.input === 'string' ? args.input : ''
        if (!text.trim()) return wbMcpToolError('text 必填')
        const site = wbMcpSiteArg(args.site)
        if (site === null) return wbMcpToolError('site 只能是 workbuddy 或 workbuddy-ai')
        const format = args.format === undefined ? 'wav' : args.format
        const body = { model: wbMcpModelArg('workbuddy-tts', site), input: text, response_format: format, stream_format: args.stream_format }
        const r = await relay('/v1/audio/speech', body, 'POST', (event, control) => wbRelaySpeech(event, 'POST', control))
        if (r.answer.status >= 400) return wbMcpAnswerResult(r.answer)
        const mime = String((r.answer.headers && (r.answer.headers['content-type'] || r.answer.headers['Content-Type'])) || (format === 'pcm' ? 'audio/pcm' : 'audio/wav'))
        const b64 = r.answer.body && typeof r.answer.body === 'object' ? r.answer.body.base64 : ''
        if (!b64) return wbMcpToolError('TTS 没有返回音频数据')
        const bytes = wbBase64ByteLength(b64)
        return wbMcpToolOk([
          wbMcpText(JSON.stringify({ model: 'workbuddy-tts', format: format, mimeType: mime, bytes: bytes })),
          { type: 'audio', data: b64, mimeType: mime.split(';')[0] || (format === 'pcm' ? 'audio/pcm' : 'audio/wav') },
        ])
      },
    },
    {
      name: 'workbuddy_transcribe',
      description: 'Speech to text (ASR) with WorkBuddy Transcribe. Pass base64 or a data URL, at most 1 MB. WorkBuddy AI requires 16-bit PCM WAV, mono/stereo, 4–192 kHz, up to 60 seconds; China keeps the posted audio route. Returns transcript text. Requests may cost credits.',
      inputSchema: {
        type: 'object',
        properties: {
          audio: { type: 'string', description: 'Audio as base64, or a data URL such as "data:audio/wav;base64,...". Up to about 1 MB.' },
          filename: { type: 'string', description: 'File name hint, e.g. voice.wav.' },
          mime: { type: 'string', description: 'Audio MIME type, e.g. audio/wav (default), audio/mpeg.' },
          site: siteProp,
        },
        required: ['audio'],
      },
      async run(args) {
        if (typeof args.audio !== 'string' || !args.audio.trim()) return wbMcpToolError('audio 必填（base64 或 data URL）')
        const site = wbMcpSiteArg(args.site)
        if (site === null) return wbMcpToolError('site 只能是 workbuddy 或 workbuddy-ai')
        const body = { model: wbMcpModelArg('workbuddy-transcribe', site), audio: args.audio, response_format: 'json' }
        if (typeof args.filename === 'string' && args.filename) body.filename = args.filename
        if (typeof args.mime === 'string' && args.mime) body.mime = args.mime
        const r = await relay('/v1/audio/transcriptions', body, 'POST', (event, control) => wbRelayTranscribe(event, 'POST', control))
        if (r.answer.status >= 400) return wbMcpAnswerResult(r.answer)
        try {
          const out = JSON.parse(r.answer.body)
          return wbMcpToolOk(String(out && out.text !== undefined ? out.text : r.answer.body || ''))
        } catch (e) {
          return wbMcpToolOk(String(r.answer.body || ''))
        }
      },
    },
    {
      name: 'workbuddy_embed',
      description: 'Create text embeddings with WorkBuddy bge-m3 (model bge-m3, routed to any signed-in account). Returns OpenAI-shaped JSON: {object:"list", data:[{object:"embedding", index, embedding:[...]}], model, usage:{prompt_tokens,total_tokens}}. Up to 256 inputs, each at most 8192 characters.',
      inputSchema: {
        type: 'object',
        properties: {
          input: { anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }], description: 'One text or a list of texts to embed.' },
          model: { type: 'string', description: 'Embedding model id, default bge-m3.' },
          site: siteProp,
        },
        required: ['input'],
      },
      async run(args) {
        if (args.input === undefined || args.input === null) return wbMcpToolError('input 必填')
        if (Array.isArray(args.input) && args.input.length > WB_MCP_MAX_INPUTS) return wbMcpToolError('input 最多 ' + WB_MCP_MAX_INPUTS + ' 条')
        const site = wbMcpSiteArg(args.site)
        if (site === null) return wbMcpToolError('site 只能是 workbuddy 或 workbuddy-ai')
        const model = wbMcpModelArg(String(args.model || '').trim() || WB_EMBEDDING_MODEL, site)
        const body = { model: model, input: args.input }
        const r = await relay('/v1/embeddings', body, 'POST', (event, control) => wbRelayEmbeddings(event, 'POST', control), (answer, live) => {
          if (!live || answer.status >= 400) return
          try {
            const out = JSON.parse(answer.body)
            const usage = out && out.usage && typeof out.usage === 'object' ? out.usage : null
            if (usage) {
              const prompt = typeof usage.prompt_tokens === 'number' && usage.prompt_tokens > 0 ? usage.prompt_tokens : 0
              const total = typeof usage.total_tokens === 'number' && usage.total_tokens > 0 ? usage.total_tokens : prompt
              if (total > 0) live.usage = Object.assign({}, live.usage || {}, { prompt_tokens: prompt, total_tokens: total })
            }
          } catch (e) {}
        })
        return wbMcpAnswerResult(r.answer)
      },
    },
    {
      name: 'workbuddy_list_media_models',
      description: 'List the non-chat models available through this MCP server: image / edit / video models from each build\'s real /v3/config catalogue (with tags and video limits) and the fixed speech / embedding services (workbuddy-tts, workbuddy-transcribe, bge-m3). Use the listed ids in the other workbuddy_* tools.',
      inputSchema: {
        type: 'object',
        properties: { site: siteProp },
      },
      async run(args) {
        const site = wbMcpSiteArg(args.site)
        if (site === null) return wbMcpToolError('site 只能是 workbuddy 或 workbuddy-ai')
        const sites = site ? [site] : WB_SITE_IDS
        const out = []
        for (const s of sites) {
          const list = await wbRelaySiteMediaModels(s).catch(() => null)
          for (const m of Array.isArray(list) ? list : []) out.push({ id: s + ':' + m.id, numericId: m.id, site: s, kind: 'media', tags: m.tags || [], kinds: m.kinds || [], ...(m.videoGeneration ? { videoGeneration: m.videoGeneration } : {}) })
          for (const row of wbSpeechCatalogRows(s)) out.push({ id: s + ':' + row.id, numericId: row.id, site: s, kind: row.kind, api: row.api, desc: row.desc })
        }
        return wbMcpToolOk(JSON.stringify({ object: 'list', data: out }))
      },
    },
  ]
}

// ---- JSON-RPC dispatch ------------------------------------------------------

async function wbMcpToolsList() {
  const summary = await wbMcpCatalogSummary()
  return wbMcpToolDefs(summary).map((def) => ({ name: def.name, description: def.description, inputSchema: def.inputSchema }))
}

/** Runs a tool call. Unknown tools return { rpcError } (JSON-RPC -32602); tool failures are MCP isError results. */
async function wbMcpRunTool(name, args, delivery) {
  const summary = await wbMcpCatalogSummary()
  const defs = wbMcpToolDefs(summary, delivery)
  const def = defs.find((d) => d.name === name)
  if (!def) return { rpcError: { code: -32602, message: 'Unknown tool: ' + name } }
  if (args !== undefined && args !== null && (typeof args !== 'object' || Array.isArray(args))) return { rpcError: { code: -32602, message: 'args must be an object' } }
  const input = args && typeof args === 'object' ? args : {}
  const schema = def.inputSchema || {}
  for (const req of Array.isArray(schema.required) ? schema.required : []) {
    if (input[req] === undefined || input[req] === null || input[req] === '') return { result: wbMcpToolError('缺少必填参数：' + req) }
  }
  for (const key of Object.keys(input)) {
    if (!schema.properties || !schema.properties[key]) return { result: wbMcpToolError('未知参数：' + key + '（支持 ' + Object.keys(schema.properties || {}).join(', ') + '）') }
  }
  try {
    const result = await def.run(input)
    return { result: result }
  } catch (e) {
    return { result: wbMcpToolError(wbMcpScrub(e && e.message ? e.message : e)) }
  }
}

async function wbMcpWriteDeferred(event, reply) {
  reply.end(await wbRelayWriteText(event.id, reply.body))
}

function wbMcpRespond(event, reply) {
  if (wbTextOverLimit(reply.body, WB_MCP_DIRECT_LIMIT)) {
    setTimeout(() => wbMcpWriteDeferred(event, reply).catch(() => console.error('mcp deferred delivery failed')), 0)
    return { status: 200, headers: wbMcpHeaders(), more: true }
  }
  reply.end('')
  return { status: 200, headers: wbMcpHeaders(), body: reply.body }
}

async function wbMcpHandleMessage(event, msg) {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.method !== 'string') return wbMcpHttp(400, wbMcpError(msg && msg.id, -32600, 'Invalid Request'))
  const id = msg.id
  const isNotification = id === undefined
  const method = msg.method
  if (method === 'notifications/initialized' || method === 'notifications/cancelled' || method === 'initialized' || isNotification) {
    // Notifications get 202 with no body (Streamable HTTP).
    if (isNotification) return { status: 202, headers: {}, body: '' }
  }
  if (method === 'initialize') {
    const asked = msg.params && typeof msg.params.protocolVersion === 'string' ? msg.params.protocolVersion : ''
    const protocolVersion = asked || '2025-03-26'
    return wbMcpHttp(200, wbMcpJsonRpc(id, {
      protocolVersion: protocolVersion,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: WB_MCP_NAME, version: WB_VERSION },
      instructions: 'WorkBuddy non-chat models (image generation / edits, async video, TTS, speech-to-text, embeddings) through the plugin\'s signed-in accounts. Call workbuddy_list_media_models to see available models.',
    }))
  }
  if (method === 'ping') return wbMcpHttp(200, wbMcpJsonRpc(id, {}))
  if (method === 'tools/list') return wbMcpHttp(200, wbMcpJsonRpc(id, { tools: await wbMcpToolsList() }))
  if (method === 'tools/call') {
    const params = msg.params && typeof msg.params === 'object' ? msg.params : {}
    const name = typeof params.name === 'string' ? params.name : ''
    if (!name) return wbMcpHttp(200, wbMcpError(id, -32602, 'tools/call needs params.name'))
    const delivery = {}
    const job = wbMcpRunTool(name, params.arguments, delivery).catch((e) => ({ result: wbMcpToolError(wbMcpScrub(e?.message || e)) })).then((r) => {
      const result = r?.result || wbMcpToolError('empty result')
      const payload = r?.rpcError ? wbMcpError(id, r.rpcError.code, r.rpcError.message) : wbMcpJsonRpc(id, result)
      return { body: JSON.stringify(payload), end: (error) => delivery.end?.(error, result.isError) }
    })
    let timer
    const reply = await Promise.race([job, new Promise((resolve) => { timer = setTimeout(() => resolve(null), WB_MCP_DEADLINE_MS) })])
      .finally(() => clearTimeout(timer))
    if (reply) return wbMcpRespond(event, reply)
    // The listener must register the continuation before the first write.
    setTimeout(() => job.then((answer) => wbMcpWriteDeferred(event, answer)).catch(() => console.error('mcp deferred delivery failed')), 0)
    return { status: 200, headers: wbMcpHeaders(), more: true }
  }
  return wbMcpHttp(200, wbMcpError(id, -32601, 'Method not found: ' + method))
}

/** POST /mcp on the secret listener: stateless MCP Streamable HTTP (JSON responses). */
async function wbMcpRequest(event) {
  const method = String((event && event.method) || 'GET').toUpperCase()
  if (method !== 'POST') {
    return {
      status: 405,
      headers: Object.assign(wbMcpHeaders(), { allow: 'POST' }),
      body: JSON.stringify(wbMcpError(null, -32000, 'Use POST for MCP Streamable HTTP; GET and DELETE are not supported')),
    }
  }
  let text = ''
  try {
    text = await wbListenerBody(event)
  } catch (e) {
    return wbMcpHttp(e && e.status === 413 ? 413 : 400, wbMcpError(null, -32600, e && e.message ? e.message : 'unreadable body'))
  }
  if (!text.trim()) return wbMcpHttp(400, wbMcpError(null, -32700, 'Parse error: empty body'))
  const parsed = wbJsonParse(text)
  if (!parsed.ok) return wbMcpHttp(400, wbMcpError(null, -32700, 'Parse error'))
  if (Array.isArray(parsed.value)) return wbMcpHttp(400, wbMcpError(null, -32600, 'Batch requests are not supported'))
  return await wbMcpHandleMessage(event, parsed.value)
}
