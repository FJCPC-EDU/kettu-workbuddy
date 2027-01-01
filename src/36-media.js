// kettu-workbuddy — media (image / video), speech (TTS / ASR) and embedding protocol logic.
// Pure functions only: no network, no storage, no Kettu calls. Shipped behaviour follows
// workbuddy2api-hub backend/wb_media.py (MIT) and the Magpie WorkBuddy plugin's speech
// section (MIT); see docs/upgrade-plan.md for the sandbox adaptations.

'use strict'

const WB_MEDIA_TAGS = ['text-to-image', 'image-to-image', 'text-to-video', 'image-to-video']
const WB_MEDIA_TAG_LABELS = {
  'text-to-image': '文生图',
  'image-to-image': '改图',
  'text-to-video': '文生视频',
  'image-to-video': '图生视频',
}
const WB_IMAGE_MAX_PIXELS = 4 * 1024 * 1024
const WB_IMAGE_MAX_INPUT_BYTES = 8 * 1024 * 1024
const WB_DEFAULT_IMAGE_SIZE = '1024x1024'
const WB_DEFAULT_VIDEO_SECONDS = 5
const WB_DEFAULT_VIDEO_ASPECT = '16:9'
const WB_VIDEO_ASPECTS = ['16:9', '9:16', '1:1']
const WB_MEDIA_PROMPT_LIMIT = 2500
const WB_RESOLUTION_LADDER = { '480P': 480, '720P': 720, '768P': 768, '1080P': 1080, '2K': 1440, '1440P': 1440, '4K': 2160 }
const WB_MEDIA_CONCURRENCY = 3
const WB_MEDIA_MAX_PENDING = 20
const WB_MEDIA_MAX_TASKS = 60
const WB_MEDIA_TASK_TTL_MS = 7 * 24 * 3600 * 1000
const WB_VIDEO_POLL_GAP_MS = 10 * 1000

const WB_TTS_PART_BYTES = 1000
const WB_TTS_SAMPLE_RATE = 16000
const WB_PCM_OUT_RATE = 24000
const WB_SPEECH_FORMATS = ['wav', 'pcm']
const WB_HEARD_FORMATS = ['json', 'text']
const WB_ASR_MAX_BYTES = 1024 * 1024

const WB_EMBEDDING_MODEL = 'bge-m3'
const WB_EMBEDDING_MAX_INPUTS = 256
const WB_EMBEDDING_MAX_CHARS = 8192

function wbMediaError(code, message, status) {
  const e = wbErr(message, { mediaCode: code, status: status || 400 })
  return e
}

function wbMediaEnvelope(payload, what) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw wbMediaError('UPSTREAM', 'WorkBuddy 返回的不是 JSON 对象（' + what + '）', 502)
  const code = payload.code
  if (typeof code === 'number' && code !== 0) {
    throw wbMediaError('UPSTREAM', what + '失败（code ' + code + '）', 502)
  }
  return payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data) ? payload.data : {}
}

// ---- media catalogue (from /v3/config models[].tags) -------------------------

function wbVideoGenerationOf(raw) {
  if (!raw || typeof raw !== 'object') return null
  const out = {}
  const list = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x) : [])
  const nums = ['defaultSeconds', 'minSeconds', 'maxSeconds', 'maxPromptLength', 'maxReferenceImages', 'maxReferenceVideos', 'maxReferenceAudios', 'maxReferenceMaterials']
  const strs = ['defaultResolution', 'defaultAspectRatio', 'audioMode']
  const flags = ['allowMixedReferenceMaterials', 'framesExclusiveWithReferenceMaterials', 'supportsFirstFrame', 'supportsFirstLastFrame', 'lastFrameRequiresFirstFrame', 'referenceAudioRequiresVisualMaterial']
  if (list(raw.resolutions).length) out.resolutions = list(raw.resolutions)
  if (list(raw.aspectRatios).length) out.aspectRatios = list(raw.aspectRatios)
  for (const k of strs) if (typeof raw[k] === 'string' && raw[k]) out[k] = raw[k]
  for (const k of nums) if (typeof raw[k] === 'number' && Number.isFinite(raw[k])) out[k] = raw[k]
  for (const k of flags) if (typeof raw[k] === 'boolean') out[k] = raw[k]
  if (typeof raw.defaultEnableAudio === 'boolean') out.defaultEnableAudio = raw.defaultEnableAudio
  return Object.keys(out).length ? out : null
}

/** Media models of a /v3/config payload: image/video entries tagged by the four media tags, deduped by id. */
function wbMediaModelsFromConfig(cfg) {
  const models = Array.isArray(cfg && cfg.models) ? cfg.models : []
  const out = []
  const seen = {}
  for (const d of models) {
    if (!d || typeof d !== 'object' || typeof d.id !== 'string' || !d.id) continue
    const tags = Array.isArray(d.tags) ? d.tags.filter((t) => typeof t === 'string') : []
    const media = tags.filter((t) => WB_MEDIA_TAGS.indexOf(t) >= 0)
    if (!media.length || seen[d.id]) continue
    seen[d.id] = true
    const row = { id: d.id, name: d.name || d.id, title: wbPrettyModelName(d.name || d.id, d.id), dev: wbDevOf(d.id, d.name), tags: media, kinds: media.map((t) => WB_MEDIA_TAG_LABELS[t] || t) }
    const gen = wbVideoGenerationOf(d.videoGeneration)
    if (gen) row.videoGeneration = gen
    if (typeof d.descriptionZh === 'string' || typeof d.descriptionEn === 'string') row.desc = wbHead(d.descriptionZh || d.descriptionEn, 200)
    out.push(row)
  }
  return out
}

function wbPickMediaModel(models, requested, tag) {
  const group = (models || []).filter((m) => m.tags && m.tags.indexOf(tag) >= 0)
  if (requested) {
    const hit = group.find((m) => m.id === requested)
    if (hit) return hit
    const known = group.map((m) => m.id).join('、') || '（空）'
    throw wbMediaError('NO_MEDIA_MODEL', '目录里没有' + (WB_MEDIA_TAG_LABELS[tag] || tag) + '模型「' + requested + '」。可用：' + known, 400)
  }
  if (!group.length) throw wbMediaError('NO_MEDIA_MODEL', '当前账号的 /v3/config 目录里没有带 ' + tag + ' 标签的模型（' + (WB_MEDIA_TAG_LABELS[tag] || tag) + '）', 400)
  return group[0]
}

// ---- images ------------------------------------------------------------------

function wbParseImageSize(size) {
  let text = typeof size === 'string' ? size.trim() : ''
  if (!text || text.toLowerCase() === 'auto') text = WB_DEFAULT_IMAGE_SIZE
  const m = /^(\d{2,5})\s*[xX×*]\s*(\d{2,5})$/.exec(text)
  if (!m) throw wbMediaError('INVALID_ARGS', 'size 要写成「宽x高」，如 1024x1024、1536x1024、1024x1536（给定 ' + JSON.stringify(size) + '）', 400)
  const width = Number(m[1]), height = Number(m[2])
  if (width < 16 || height < 16) throw wbMediaError('INVALID_ARGS', 'size 的宽高都得大于 16 像素（给定 ' + text + '）', 400)
  if (width * height > WB_IMAGE_MAX_PIXELS) throw wbMediaError('INVALID_ARGS', 'size ' + width + 'x' + height + ' 超过 ' + (WB_IMAGE_MAX_PIXELS / 1e6) + ' MP 上限（2048x2048 在限内）', 400)
  return width + 'x' + height
}

function wbImageInputOk(text) {
  if (typeof text !== 'string') return false
  const s = text.trim()
  if (!s) return false
  if (/^data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=\s]+$/i.test(s)) return true
  return /^https?:\/\/[^\s]+$/i.test(s)
}

function wbImageInputList(raw) {
  if (raw === undefined || raw === null) return []
  const list = Array.isArray(raw) ? raw : [raw]
  const out = []
  for (const item of list) {
    if (typeof item !== 'string' || !wbImageInputOk(item)) throw wbMediaError('INVALID_ARGS', 'image 只接受 data:image/*;base64,... 或公网 http(s) URL', 400)
    out.push(item.trim())
  }
  return out
}

function wbBuildImageBody(modelId, prompt, size) {
  if (typeof prompt !== 'string' || !prompt.trim()) throw wbMediaError('INVALID_ARGS', 'prompt 必填，且必须是非空字符串', 400)
  if (!modelId) throw wbMediaError('INVALID_ARGS', 'model 必填', 400)
  const body = { model: modelId, prompt: prompt, size: wbParseImageSize(size) }
  if (modelId.indexOf('hunyuan-') === 0) body.n = 1
  else if (modelId.indexOf('gemini-') !== 0) body.response_format = 'b64_json'
  return body
}

function wbBuildEditBody(modelId, prompt, size, images) {
  const body = wbBuildImageBody(modelId, prompt, size)
  const list = wbImageInputList(images)
  if (!list.length) throw wbMediaError('INVALID_ARGS', '改图要带 image（data URL 或公网 URL）', 400)
  body.image = list
  return body
}

function wbParseImageResponse(payload) {
  const data = wbMediaEnvelope(payload, '生图')
  const items = Array.isArray(data.data) ? data.data : []
  const first = items[0] && typeof items[0] === 'object' ? items[0] : {}
  const url = typeof first.url === 'string' && first.url ? first.url : ''
  const b64 = typeof first.b64_json === 'string' && first.b64_json ? first.b64_json : ''
  if (!url && !b64) throw wbMediaError('EMPTY_RESULT', '上游返回成功，但 data.data 里既没有 url 也没有 b64_json', 502)
  const out = {}
  if (url) out.url = url
  if (b64) out.b64_json = b64
  const usage = data.usage && typeof data.usage === 'object' ? data.usage : {}
  if (typeof usage.credit === 'number' && Number.isFinite(usage.credit)) out.credit = usage.credit
  if (typeof data.created === 'number' && Number.isFinite(data.created)) out.created = data.created
  if (typeof first.revised_prompt === 'string' && first.revised_prompt) out.revised_prompt = first.revised_prompt
  return out
}

// ---- videos ------------------------------------------------------------------

function wbCoerceSeconds(value) {
  if (typeof value === 'boolean' || value === null || value === undefined) return null
  if (typeof value === 'number') return Number.isInteger(value) && value > 0 ? value : null
  if (typeof value === 'string' && /^\d+(?:\.0+)?$/.test(value.trim())) return Number(value.trim())
  return null
}

function wbSizeToResolution(size, resolutions, fallback) {
  let width, height
  const m = /^(\d{2,5})\s*[xX×*]\s*(\d{2,5})$/.exec(String(size || '').trim())
  if (!m) return { resolution: fallback || null, warning: '' }
  width = Number(m[1]); height = Number(m[2])
  const short = Math.min(width, height)
  const cands = []
  for (const name of Array.isArray(resolutions) ? resolutions : []) {
    const px = WB_RESOLUTION_LADDER[String(name).toUpperCase()]
    if (px && px <= short) cands.push([px, name])
  }
  if (!cands.length) return { resolution: fallback || null, warning: 'size ' + width + 'x' + height + ' 低于该模型的最低分辨率档（' + (resolutions || []).join('、') + '）；改用 ' + (fallback || '上游默认') }
  cands.sort((a, b) => a[0] - b[0])
  return { resolution: cands[cands.length - 1][1], warning: '' }
}

function wbAspectFromSize(size) {
  const m = /^(\d{2,5})\s*[xX×*]\s*(\d{2,5})$/.exec(String(size || '').trim())
  if (!m) return WB_DEFAULT_VIDEO_ASPECT
  const w = Number(m[1]), h = Number(m[2])
  return w > h ? '16:9' : w < h ? '9:16' : '1:1'
}

const WB_REF_KINDS = [
  ['reference_images', 'reference_images', 'maxReferenceImages', 'image_url'],
  ['reference_videos', 'reference_videos', 'maxReferenceVideos', 'video_url'],
  ['reference_audios', 'reference_audios', 'maxReferenceAudios', 'audio_url'],
]

function wbReferenceList(request, key) {
  let raw = request[key]
  if (raw === undefined && key === 'reference_images') raw = request.images
  if (raw === undefined || raw === null) return []
  if (typeof raw === 'string') raw = [raw]
  if (!Array.isArray(raw)) throw wbMediaError('INVALID_ARGS', key + ' 要是数组', 400)
  const inner = { reference_images: 'image_url', reference_videos: 'video_url', reference_audios: 'audio_url' }[key]
  const out = []
  for (const item of raw) {
    let text = ''
    if (typeof item === 'string') text = item.trim()
    else if (item && typeof item === 'object') {
      const v = item[inner] || item.url
      if (typeof v === 'string') text = v.trim()
    }
    if (text) out.push(text)
  }
  return out
}

function wbReadReferences(request, gen) {
  const g = gen || {}
  const found = {}
  for (const [key, upstream, capKey, label] of WB_REF_KINDS) {
    const items = wbReferenceList(request, key)
    if (!items.length) continue
    const cap = g[capKey]
    if (typeof cap === 'number' && items.length > cap) {
      if (cap === 0) throw wbMediaError('INVALID_ARGS', '该模型不支持' + label + '（' + capKey + ' = 0）', 400)
      throw wbMediaError('INVALID_ARGS', label + '最多 ' + cap + ' 个（给定 ' + items.length + ' 个）', 400)
    }
    found[upstream] = items
  }
  const keys = Object.keys(found)
  if (keys.length) {
    let total = 0
    for (const k of keys) total += found[k].length
    const totalCap = g.maxReferenceMaterials
    if (typeof totalCap === 'number' && total > totalCap) throw wbMediaError('INVALID_ARGS', '参考素材合计最多 ' + totalCap + ' 个（给定 ' + total + ' 个）', 400)
    const hasFrame = !!(request.image || request.input_reference || request.last_image)
    if (hasFrame && g.framesExclusiveWithReferenceMaterials) throw wbMediaError('INVALID_ARGS', '该模型的首/尾帧与参考素材互斥', 400)
    if (!g.allowMixedReferenceMaterials && keys.length > 1) throw wbMediaError('INVALID_ARGS', '该模型不允许混用多类参考素材', 400)
  }
  return found
}

/** Validates and resolves OpenAI-style video request params against the model's videoGeneration config. */
function wbResolveVideoParams(request, gen) {
  const g = gen || {}
  const req = request || {}
  const prompt = typeof req.prompt === 'string' ? req.prompt : ''
  if (!prompt.trim()) throw wbMediaError('INVALID_ARGS', 'prompt 必填，且必须是非空字符串', 400)
  const limit = typeof g.maxPromptLength === 'number' && g.maxPromptLength > 0 ? g.maxPromptLength : WB_MEDIA_PROMPT_LIMIT
  if (prompt.length > limit) throw wbMediaError('INVALID_ARGS', 'prompt 不能超过 ' + limit + ' 字符', 400)
  if (typeof req.negative_prompt === 'string' && req.negative_prompt.length > limit) throw wbMediaError('INVALID_ARGS', 'negative_prompt 不能超过 ' + limit + ' 字符', 400)
  const references = wbReadReferences(req, g)
  let hasImage = !!(req.image || req.input_reference)
  if (references.reference_images && references.reference_images.length) hasImage = true
  const imageToVideo = hasImage
  let seconds = null
  if (req.seconds !== undefined && req.seconds !== null && req.seconds !== '') {
    seconds = wbCoerceSeconds(req.seconds)
    if (seconds === null) throw wbMediaError('INVALID_ARGS', 'seconds 要写成秒数（如 5），给定 ' + JSON.stringify(req.seconds), 400)
  }
  if (seconds === null) seconds = typeof g.defaultSeconds === 'number' ? g.defaultSeconds : WB_DEFAULT_VIDEO_SECONDS
  if (typeof g.minSeconds === 'number' && typeof g.maxSeconds === 'number' && (seconds < g.minSeconds || seconds > g.maxSeconds)) {
    throw wbMediaError('INVALID_ARGS', '时长必须在 ' + g.minSeconds + ' 到 ' + g.maxSeconds + ' 秒之间（给定 ' + seconds + '）', 400)
  }
  const warnings = []
  const resolutions = Array.isArray(g.resolutions) ? g.resolutions : []
  const defaultResolution = g.defaultResolution || null
  let resolution = defaultResolution
  if (typeof req.resolution === 'string' && req.resolution.trim()) {
    const asked = req.resolution.trim()
    if (resolutions.length) {
      const hit = resolutions.find((r) => r.toLowerCase() === asked.toLowerCase())
      if (!hit) {
        warnings.push('resolution ' + asked + ' 不被该模型支持（可选 ' + resolutions.join('、') + '）；改用 ' + (defaultResolution || '上游默认'))
        resolution = defaultResolution
      } else resolution = hit
    } else resolution = asked
  } else if (typeof req.size === 'string' && req.size.trim()) {
    const mapped = wbSizeToResolution(req.size, resolutions, defaultResolution)
    resolution = mapped.resolution
    if (mapped.warning) warnings.push(mapped.warning)
  }
  let aspectRatio = null
  if (!imageToVideo) {
    const allowed = Array.isArray(g.aspectRatios) && g.aspectRatios.length ? g.aspectRatios : WB_VIDEO_ASPECTS
    let asked = typeof req.aspect_ratio === 'string' && req.aspect_ratio.trim() ? req.aspect_ratio.trim() : ''
    if (!asked) asked = typeof req.size === 'string' && req.size.trim() ? wbAspectFromSize(req.size) : (g.defaultAspectRatio || WB_DEFAULT_VIDEO_ASPECT)
    const hit = allowed.find((a) => a.toLowerCase() === asked.toLowerCase())
    if (!hit) {
      aspectRatio = g.defaultAspectRatio || WB_DEFAULT_VIDEO_ASPECT
      warnings.push('aspect_ratio ' + asked + ' 不在该模型的可选集合（' + allowed.join('、') + '）；改用 ' + aspectRatio)
    } else aspectRatio = hit
  }
  let enableAudio = typeof req.enable_audio === 'boolean' ? req.enable_audio : typeof g.defaultEnableAudio === 'boolean' ? g.defaultEnableAudio : true
  if (enableAudio === false && g.audioMode === 'always-on') {
    warnings.push('该模型音频常开（audioMode=always-on），enable_audio=false 可能被忽略')
    enableAudio = true
  }
  return { seconds: seconds, resolution: resolution, aspect_ratio: aspectRatio, enable_audio: enableAudio, image_to_video: imageToVideo, warnings: warnings, references: references, generation: g }
}

function wbBuildVideoBody(modelId, request, params) {
  if (!modelId) throw wbMediaError('INVALID_ARGS', 'model 必填', 400)
  const req = request || {}
  const p = params || {}
  const body = { prompt: req.prompt || '', model: modelId, seconds: p.seconds, negative_prompt: req.negative_prompt || '', watermark: req.watermark === true }
  const image = req.image || req.input_reference
  if (typeof image === 'string' && image) body.image_url = image
  if (typeof req.last_image === 'string' && req.last_image) body.last_image_url = req.last_image
  const refs = p.references || {}
  const inner = { reference_images: 'image_url', reference_videos: 'video_url', reference_audios: 'audio_url' }
  for (const k of Object.keys(refs)) body[k] = refs[k].map((url) => ({ [inner[k]]: url }))
  const extra = { resolution: p.resolution, enable_audio: p.enable_audio }
  if (!p.image_to_video) extra.aspect_ratio = p.aspect_ratio
  body.extra_parameters = extra
  return body
}

function wbParseVideoSubmission(payload) {
  const data = wbMediaEnvelope(payload, '提交生视频任务')
  const id = typeof data.id === 'string' && data.id ? data.id : ''
  if (!id) throw wbMediaError('EMPTY_RESULT', '上游没返回 task id，无法进入轮询', 502)
  return { taskId: id }
}

function wbParseVideoTask(payload) {
  const data = wbMediaEnvelope(payload, '轮询生视频任务')
  const status = String(data.status || 'unknown').toLowerCase()
  const videos = []
  if (status === 'completed' && Array.isArray(data.data)) {
    for (const item of data.data) if (item && typeof item === 'object' && typeof item.url === 'string' && item.url) videos.push(item.url)
  }
  const usage = data.usage && typeof data.usage === 'object' ? data.usage : {}
  const out = { status: status, videos: videos }
  if (typeof usage.credit === 'number' && Number.isFinite(usage.credit)) out.credit = usage.credit
  const rawErr = data.error
  if (rawErr || data.error_message) {
    out.error = 'WorkBuddy 视频任务失败'
    if (/^\d{1,10}$/.test(String(rawErr?.code || ''))) out.errorCode = String(rawErr.code)
  }
  return out
}

const WB_MEDIA_STATUS_OUT = { queued: 'queued', waiting: 'queued', submitting: 'queued', running: 'in_progress', completed: 'completed', rejected: 'failed', failed: 'failed', lost: 'failed', cancelled: 'failed' }

function wbMediaStatusOut(status) {
  return WB_MEDIA_STATUS_OUT[String(status || '').toLowerCase()] || 'in_progress'
}

function wbMediaErrorCodeFor(status) {
  const s = String(status || '').toLowerCase()
  if (s === 'rejected') return 'invalid_request'
  if (s === 'lost') return 'task_lost'
  if (s === 'cancelled') return 'cancelled'
  if (s === 'failed') return 'upstream_error'
  return null
}

function wbPublicMediaTask(task) {
  const t = task || {}
  const out = { id: t.id, object: 'video', status: wbMediaStatusOut(t.status), model: t.model, created_at: t.created_at }
  if (t.completed_at !== undefined && t.completed_at !== null) out.completed_at = t.completed_at
  if (t.seconds !== undefined && t.seconds !== null) out.seconds = String(t.seconds)
  if (t.resolution) out.resolution = t.resolution
  if (typeof t.credit === 'number') out.credit = t.credit
  const code = wbMediaErrorCodeFor(t.status)
  if (code) out.error = { code: code, message: t.error || '' }
  if (Array.isArray(t.videos) && t.videos.length) out.videos = t.videos.slice(0, 8)
  if (t.progress !== undefined) out.progress = t.progress
  return out
}

/** Classifies a non-2xx media response into {code, status, message}; phase 'submit' maps 4xx to rejected (no credit spent). */
function wbMediaFailure(status, text, phase) {
  // Preserve actionable categories and numeric service codes, not upstream text.
  const env = wbJsonParse(text || '').value || {}
  const code = wbResponseCode(env)
  const message = wbVerificationError(env) || (/^\d{1,10}$/.test(code) ? 'code ' + code : '请检查服务状态')
  if (status === 401 || status === 403) return { code: 'AUTH', status: status, message: '凭据被上游拒绝（HTTP ' + status + '）：' + message }
  if (status === 402) return { code: 'NO_CREDIT', status: status, message: '积分不足（HTTP 402）：' + message }
  if (status === 429) return { code: 'RATE_LIMIT', status: 429, message: '触发上游限流（HTTP 429）：' + message }
  if (status === 404) return { code: 'NO_ROUTE', status: 404, message: '该版本没有这条媒体路由（HTTP 404）：' + message }
  if (phase === 'submit' && status >= 400 && status < 500) return { code: 'REJECTED', status: status, message: '上游拒绝了参数（未扣积分）：' + message }
  return { code: 'UPSTREAM', status: status >= 400 ? status : 502, message: '上游失败（HTTP ' + status + '）：' + message }
}

function wbMediaFailureHttp(f) {
  const map = { INVALID_ARGS: 400, NO_MEDIA_MODEL: 400, NO_ROUTE: 404, AUTH: f.status === 401 ? 401 : 403, NO_CREDIT: 402, RATE_LIMIT: 429, REJECTED: 400, QUEUE_FULL: 429, EMPTY_RESULT: 502, UPSTREAM: f.status && f.status >= 400 && f.status < 600 ? f.status : 502 }
  const status = f.status && map[f.code] === undefined ? f.status : (map[f.code] || 502)
  return { status: status, error: { message: f.message || String(f), type: status >= 500 ? 'server_error' : status === 401 ? 'authentication_error' : 'invalid_request_error', code: f.code || status } }
}

// ---- speech (TTS / ASR) ------------------------------------------------------

function wbSpokenParts(text) {
  let rest = String(text === undefined || text === null ? '' : text).trim()
  const parts = []
  while (rest) {
    if (wbForwardBytes(rest) <= WB_TTS_PART_BYTES) { parts.push(rest); break }
    let fit = 0, bytes = 0
    for (let i = 0; i < rest.length; i++) {
      const c = rest.charCodeAt(i)
      let n = c < 0x80 ? 1 : c < 0x800 ? 2 : c >= 0xd800 && c <= 0xdbff ? 4 : 3
      if (n === 4 && i + 1 < rest.length) { bytes += 4; fit += 2; i++; continue }
      if (bytes + n > WB_TTS_PART_BYTES) break
      bytes += n; fit++
    }
    const head = rest.slice(0, fit)
    const lastOf = (re) => { let at = -1; let m; while ((m = re.exec(head))) at = m.index + m[0].length; re.lastIndex = 0; return at }
    let cut = lastOf(/[。！？!?\n]/g)
    if (cut <= 0) cut = lastOf(/[，,；;：:]/g)
    if (cut <= 0) cut = lastOf(/\s/g)
    if (cut <= 0) cut = fit
    const part = rest.slice(0, cut).trim()
    if (part) parts.push(part)
    rest = rest.slice(cut).trim()
  }
  return parts
}

function wbSpeechAsk(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'send {"model", "input"} as JSON, as OpenAI\'s /v1/audio/speech takes it' }
  if (typeof body.input !== 'string' || !body.input.trim()) return { error: 'input is the text to read aloud, and it is empty' }
  if (body.stream_format != null && (typeof body.stream_format !== 'string' || !['', 'audio'].includes(body.stream_format.trim().toLowerCase()))) {
    return { error: 'Unsupported stream_format. Only audio is supported.' }
  }
  const requested = body.response_format
  const format = requested === undefined ? 'wav' : typeof requested === 'string' ? requested.toLowerCase() : ''
  if (!WB_SPEECH_FORMATS.includes(format)) return { error: 'Unsupported response_format; use wav (default) or pcm' }
  return { parts: wbSpokenParts(body.input), format: format }
}

/** Parses WorkBuddy TTS SSE text: returns {pcm: number[]} (16 kHz mono PCM16 bytes) or {error}. */
function wbSpokenPcm(sse) {
  const pieces = []
  let type = '', data = ''
  const flush = () => {
    if (!type) return null
    const t = type, d = data
    type = ''; data = ''
    if (t === 'error') return { error: /invalid voice/i.test(d) ? 'invalid voice' : 'speech generation failed' }
    if (t === 'audio' && d) {
      const clean = d.replace(/\s+/g, '')
      const bytes = wbBase64ToBytes(clean)
      if (bytes === null) return { error: 'invalid base64 audio' }
      for (const b of bytes) pieces.push(b)
    }
    return null
  }
  for (const raw of String(sse || '').split('\n')) {
    const line = raw.replace(/\r$/, '')
    if (line.indexOf('event:') === 0) type = line.slice(6).trim()
    else if (line.indexOf('data:') === 0) data += (data ? '\n' : '') + line.slice(5).trim()
    else if (line === '') {
      const r = flush()
      if (r && r.error) return r
    }
  }
  const r = flush()
  if (r && r.error) return r
  return { pcm: pieces }
}

function wbB64Chars() {
  return 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
}

/** Synchronous base64 -> bytes (QuickJS has no Buffer/atob). Returns null on invalid input. */
function wbBase64ToBytes(text) {
  const s = String(text || '').replace(/=+$/, '')
  if (s.length % 4 === 1) return null
  const map = wbB64Chars()
  const out = []
  let buffer = 0, bits = 0
  for (let i = 0; i < s.length; i++) {
    const v = map.indexOf(s[i])
    if (v < 0) return null
    buffer = (buffer << 6) | v
    bits += 6
    if (bits >= 8) {
      bits -= 8
      out.push((buffer >> bits) & 0xff)
    }
  }
  return out
}

function wbBytesToBase64(bytes) {
  const s = bytes || []
  const map = wbB64Chars()
  let out = ''
  for (let i = 0; i < s.length; i += 3) {
    const a = s[i] & 0xff, b = i + 1 < s.length ? s[i + 1] & 0xff : 0, c = i + 2 < s.length ? s[i + 2] & 0xff : 0
    out += map[a >> 2] + map[((a & 3) << 4) | (b >> 4)]
    out += i + 1 < s.length ? map[((b & 15) << 2) | (c >> 6)] : '='
    out += i + 2 < s.length ? map[c & 63] : '='
  }
  return out
}

/** Linear-interpolation resample of 16-bit mono PCM from `from` Hz to `to` Hz. */
function wbResamplePcm(bytes, from, to) {
  if (!bytes || !bytes.length || from === to) return bytes || []
  const n = bytes.length >> 1
  if (!n) return bytes
  const m = Math.max(1, Math.round((n * to) / from))
  const out = new Array(m * 2)
  const sample = (i) => {
    const j = Math.min(i, n - 1) * 2
    let v = bytes[j] | (bytes[j + 1] << 8)
    return v >= 0x8000 ? v - 0x10000 : v
  }
  for (let i = 0; i < m; i++) {
    const x = (i * from) / to
    const j = Math.floor(x)
    const a = sample(j), b = sample(j + 1)
    let v = Math.round(a + (b - a) * (x - j))
    if (v > 32767) v = 32767
    if (v < -32768) v = -32768
    if (v < 0) v += 0x10000
    out[i * 2] = v & 0xff
    out[(i * 2) + 1] = (v >> 8) & 0xff
  }
  return out
}

function wbWavHeader(pcmLength, rate) {
  const r = rate || WB_TTS_SAMPLE_RATE
  const h = [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45, 0x66, 0x6d, 0x74, 0x20, 16, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 16, 0, 0x64, 0x61, 0x74, 0x61, 0, 0, 0, 0]
  const riff = (pcmLength + 36) >>> 0
  h[4] = riff & 0xff; h[5] = (riff >> 8) & 0xff; h[6] = (riff >> 16) & 0xff; h[7] = (riff >> 24) & 0xff
  h[24] = r & 0xff; h[25] = (r >> 8) & 0xff; h[26] = (r >> 16) & 0xff; h[27] = (r >> 24) & 0xff
  const br = (r * 2) >>> 0
  h[28] = br & 0xff; h[29] = (br >> 8) & 0xff; h[30] = (br >> 16) & 0xff; h[31] = (br >> 24) & 0xff
  const len = pcmLength >>> 0
  h[40] = len & 0xff; h[41] = (len >> 8) & 0xff; h[42] = (len >> 16) & 0xff; h[43] = (len >> 24) & 0xff
  return h
}

/** The OpenAI-shaped response bytes for a TTS clip: pcm at 24 kHz for "pcm", WAV (16 kHz) for every other format. */
function wbTtsAnswer(pcm, format) {
  if (format === 'pcm') return wbResamplePcm(pcm, WB_TTS_SAMPLE_RATE, WB_PCM_OUT_RATE)
  return wbWavHeader(pcm.length, WB_TTS_SAMPLE_RATE).concat(pcm)
}

const WB_AUDIO_REQUEST_CODES = { 10000: true, 15053: true }
function wbIsAudioRequestError(code, message) {
  const n = Number(code)
  if (WB_AUDIO_REQUEST_CODES[n]) return true
  const s = String(message || '').toLowerCase()
  return s.indexOf('invalid voice') >= 0 || s.indexOf('voice not found') >= 0 || s.indexOf('asr recognition failed') >= 0 || s.indexOf('unsupported audio') >= 0
}

/**
 * Parses ASR input for /v1/audio/transcriptions in the sandbox:
 *  - { audioBase64, filename, mime, responseFormat } from JSON {audio|file: base64, ...}
 *  - or raw audio bytes (audio/* content type): { raw: true }
 * multipart/form-data is not parsed in the QuickJS sandbox (1 MiB decode limit); callers get a clear 400.
 */
function wbParseAsrInput(event, rawBody) {
  const ctype = wbRouteHeader(event && event.headers, 'content-type').toLowerCase()
  if (ctype.indexOf('multipart/form-data') === 0) {
    return { error: 'multipart/form-data 上传在沙盒版插件里不支持（QuickJS 无法解析二进制表单）；请改用 JSON：{"audio": "<base64 音频>", "filename": "audio.wav", "response_format": "json"}，或以 Content-Type: audio/wav 直接发送原始音频字节' }
  }
  if (ctype.indexOf('application/json') === 0) {
    let body
    try { body = typeof rawBody === 'string' ? JSON.parse(rawBody) : rawBody } catch (e) { return { error: 'Invalid JSON body' } }
    if (!body || typeof body !== 'object') return { error: '请求体必须是 JSON 对象' }
    const fmt = String(body.response_format || 'json').toLowerCase()
    if (WB_HEARD_FORMATS.indexOf(fmt) < 0) return { error: 'WorkBuddy 语音识别只回答 json 或 text，不支持 ' + fmt }
    const src = body.audio !== undefined ? body.audio : body.file
    if (typeof src !== 'string' || !src.trim()) return { error: 'JSON 里需要 audio（base64 音频字符串）' }
    const clean = src.replace(/^data:[^,]*,/, '').replace(/\s+/g, '')
    const bytes = wbBase64ToBytes(clean)
    if (!bytes || !bytes.length) return { error: 'audio 不是合法的 base64 音频' }
    if (bytes.length > WB_ASR_MAX_BYTES) return { error: '音频超过 ' + (WB_ASR_MAX_BYTES / 1048576) + ' MB 上限', status: 413 }
    const mime = typeof body.mime === 'string' && /^[\w.+-]+\/[\w.+-]+$/.test(body.mime) ? body.mime : 'audio/wav'
    const filename = typeof body.filename === 'string' && body.filename ? body.filename.replace(/["\r\n]/g, '_') : 'audio.wav'
    return { bytes: bytes, mime: mime, filename: filename, responseFormat: fmt, model: body.model }
  }
  if (ctype.indexOf('audio/') === 0 || ctype.indexOf('application/octet-stream') === 0) {
    const bytes = rawBody && rawBody.bytes ? rawBody.bytes : wbBase64ToBytes(String(rawBody && rawBody.base64 || ''))
    if (!bytes || !bytes.length) return { error: '没有收到音频数据' }
    if (bytes.length > WB_ASR_MAX_BYTES) return { error: '音频超过 ' + (WB_ASR_MAX_BYTES / 1048576) + ' MB 上限', status: 413 }
    return { bytes: bytes, mime: ctype.split(';')[0] || 'audio/wav', filename: 'audio.wav', responseFormat: 'json' }
  }
  return { error: 'Unsupported Content-Type：请用 application/json（base64）或 audio/wav 原始音频' }
}

/** Builds the upstream multipart/form-data body (field "audio") as a single base64 string. */
function wbAsrMultipartBase64(parsed) {
  const boundary = '----kettu-wb-audio-boundary'
  const enc = (s) => { const out = []; for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i) & 0xff); return out }
  const head = enc('--' + boundary + '\r\nContent-Disposition: form-data; name="audio"; filename="' + (parsed.filename || 'audio.wav') + '"\r\nContent-Type: ' + (parsed.mime || 'audio/wav') + '\r\n\r\n')
  const tail = enc('\r\n--' + boundary + '--\r\n')
  const all = head.concat(parsed.bytes, tail)
  if (all.length > 1024 * 1024 + 2048) return null
  return { base64: wbBytesToBase64(all), contentType: 'multipart/form-data; boundary=' + boundary }
}

function wbParseAsrResponse(payload) {
  if (!payload || typeof payload !== 'object') return { error: 'ASR 上游返回了非 JSON 对象', status: 502 }
  const code = payload.code
  if ((code !== undefined && code !== null && Number(code) !== 0) || typeof payload.text !== 'string') {
    const message = String(payload.msg || payload.message || 'ASR recognition failed')
    const status = String(code) === '15052' ? 413 : wbIsAudioRequestError(code, message) ? 400 : 502
    return { error: 'ASR recognition failed' + (/^\d{1,10}$/.test(code) ? ' (code ' + code + ')' : ''), status }
  }
  return { text: payload.text }
}

// International live ASR accepts PCM. Bound expansion before allocating samples.
// Protocol reference: magpie-community/plugins, workbuddy 0.2.104 (MIT).
function wbWavPcm(bytes) {
  const bad = () => { throw wbErr('WorkBuddy AI requires a valid 16-bit PCM WAV (mono or stereo, 4–192 kHz, up to 60 seconds)', { status: 400 }) }
  const word = at => (bytes[at] || 0) + (bytes[at + 1] || 0) * 256
  const sizeOf = at => word(at) + word(at + 2) * 65536
  const tag = at => String.fromCharCode(...bytes.slice(at, at + 4))
  if (bytes.length < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') bad()
  let format, data
  const end = sizeOf(4) + 8
  if (end > bytes.length || end < 44) bad()
  for (let at = 12; at + 8 <= end;) {
    const size = sizeOf(at + 4), from = at + 8
    if (from + size > end) bad()
    if (tag(at) === 'fmt ') {
      if (format || size < 16 || word(from) !== 1 || word(from + 14) !== 16) bad()
      const channels = word(from + 2), rate = sizeOf(from + 4)
      if (![1, 2].includes(channels) || rate < 4000 || rate > 192000 ||
          word(from + 12) !== channels * 2 || sizeOf(from + 8) !== rate * channels * 2) bad()
      format = { channels, rate }
    }
    if (tag(at) === 'data') {
      if (data) bad()
      data = { from, size }
    }
    at = from + size + (size & 1)
  }
  if (!format || !data || !data.size || data.size % (format.channels * 2)) bad()
  const frames = data.size / (format.channels * 2)
  if (frames / format.rate > 60) bad()
  const count = Math.floor(frames * 16000 / format.rate)
  if (!count || count > 60 * 16000) bad()
  const pcm = new Uint8Array(count * 2)
  const sample = frame => {
    let sum = 0
    for (let c = 0; c < format.channels; c++) {
      const value = word(data.from + (Math.min(frame, frames - 1) * format.channels + c) * 2)
      sum += value >= 32768 ? value - 65536 : value
    }
    return sum / format.channels
  }
  for (let i = 0; i < count; i++) {
    const x = i * format.rate / 16000, first = Math.floor(x)
    let value
    if (format.rate > 16000) {
      const last = Math.min(frames, Math.max(first + 1, Math.floor((i + 1) * format.rate / 16000)))
      value = 0
      for (let j = first; j < last; j++) value += sample(j)
      value /= last - first
    } else value = sample(first) + (sample(first + 1) - sample(first)) * (x - first)
    value = Math.max(-32768, Math.min(32767, Math.round(value)))
    pcm[i * 2] = value & 255
    pcm[i * 2 + 1] = (value >> 8) & 255
  }
  return pcm
}

function wbAsrText(data) {
  const whole = typeof data?.text === 'string' ? data.text : ''
  const parts = Array.isArray(data?.sentences) ? data.sentences.map(s => s?.text) : []
  const bare = text => text.replace(/\s+/g, '')
  if (!parts.length || parts.some(t => typeof t !== 'string') || bare(parts.join('')) !== bare(whole)) return whole
  const wide = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/
  return parts.map(t => t.trim()).filter(Boolean).reduce((all, t) => all +
    (all && !wide.test(all.slice(-1)) && !wide.test(t[0]) ? ' ' : '') + t, '')
}

// ---- embeddings --------------------------------------------------------------

function wbEmbeddingInput(raw) {
  let values
  if (typeof raw === 'string') values = [raw]
  else if (Array.isArray(raw)) values = raw
  else if (raw === undefined || raw === null) throw wbMediaError('INVALID_ARGS', 'input 必填', 400)
  else throw wbMediaError('INVALID_ARGS', 'input 必须是字符串或字符串数组', 400)
  if (!values.length) throw wbMediaError('INVALID_ARGS', 'input 不能是空数组', 400)
  if (values.length > WB_EMBEDDING_MAX_INPUTS) throw wbMediaError('INVALID_ARGS', '一次最多 ' + WB_EMBEDDING_MAX_INPUTS + ' 条 input（给了 ' + values.length + ' 条）', 400)
  const out = []
  for (let i = 0; i < values.length; i++) {
    if (typeof values[i] !== 'string') throw wbMediaError('INVALID_ARGS', 'input[' + i + '] 不是字符串', 400)
    const text = values[i].trim()
    if (!text) throw wbMediaError('INVALID_ARGS', 'input[' + i + '] 是空字符串', 400)
    if (text.length > WB_EMBEDDING_MAX_CHARS) throw wbMediaError('INVALID_ARGS', 'input[' + i + '] 超过 ' + WB_EMBEDDING_MAX_CHARS + ' 字符', 400)
    out.push(text)
  }
  return out
}

/** Normalises the upstream {code,msg,model,data,usage} envelope into an OpenAI /v1/embeddings payload. */
function wbParseEmbeddingResponse(raw, want, requestedModel) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw wbMediaError('UPSTREAM', '上游响应不是 JSON 对象', 502)
  const code = raw.code
  if (code !== undefined && code !== null && Number(code) !== 0) {
    const msg = String(raw.msg || raw.message || '')
    if (Number(code) === 11351) throw wbMediaError('MODEL_NOT_FOUND', '上游没有这个嵌入模型；目前唯一实测可用的是 ' + WB_EMBEDDING_MODEL, 404)
    if (/11140|restricted|banned|suspended|abnormal/i.test(msg + ' ' + code)) throw wbMediaError('RESTRICTED', '上游账号受限', 403)
    throw wbMediaError('UPSTREAM', '上游嵌入失败' + (/^\d{1,10}$/.test(code) ? ' (code ' + code + ')' : ''), 502)
  }
  const data = raw.data
  if (!Array.isArray(data)) throw wbMediaError('UPSTREAM', '上游响应缺 data 数组', 502)
  if (data.length !== want) throw wbMediaError('UPSTREAM', '上游返回 ' + data.length + ' 条向量，请求是 ' + want + ' 条；条数不符时无法安全配对', 502)
  const seen = {}
  const items = []
  for (let i = 0; i < data.length; i++) {
    const item = data[i]
    const vector = item && typeof item === 'object' && !Array.isArray(item) ? item.embedding : item
    const index = item?.index ?? i
    if (!Array.isArray(vector) || !vector.length) throw wbMediaError('UPSTREAM', '第 ' + i + ' 条向量为空或不是数组', 502)
    if (!Number.isInteger(index) || index < 0 || index >= want || seen[index]) throw wbMediaError('UPSTREAM', '第 ' + i + ' 条的 index 非法', 502)
    seen[index] = true
    items.push({ object: 'embedding', index: index, embedding: vector })
  }
  items.sort((a, b) => a.index - b.index)
  const out = { object: 'list', data: items, model: raw.model || requestedModel || WB_EMBEDDING_MODEL }
  const usage = raw.usage
  if (usage && typeof usage === 'object') {
    const u = {}
    for (const k of ['prompt_tokens', 'total_tokens']) if (typeof usage[k] === 'number' && Number.isFinite(usage[k]) && usage[k] >= 0) u[k] = usage[k]
    if (Object.keys(u).length) out.usage = u
  }
  return out
}

// ---- fixed non-chat model rows (magpie workbuddy-tts / workbuddy-transcribe style) ----

function wbSpeechCatalogRows(siteId) {
  const site = wbSite(siteId)
  return [
    { id: 'workbuddy-tts', name: site.name + ' TTS', title: 'WorkBuddy TTS', dev: 'workbuddy', kind: 'tts', api: '/v1/audio/speech', input: 'text', output: 'audio', isNew: false, tags: ['tts'], rate: null, contextWindow: 0, desc: '文生语音：/v1/audio/speech（WAV / 24k PCM）' },
    { id: 'workbuddy-transcribe', name: site.name + ' speech recognition', title: 'WorkBuddy Transcribe', dev: 'workbuddy', kind: 'asr', api: '/v1/audio/transcriptions', input: 'audio', output: 'text', isNew: false, tags: ['asr'], rate: null, contextWindow: 0, desc: '语音转文字：/v1/audio/transcriptions（json / text）' },
    { id: WB_EMBEDDING_MODEL, name: 'bge-m3', title: 'BGE-M3 Embeddings', dev: 'workbuddy', kind: 'embedding', api: '/v1/embeddings', input: 'text', output: 'embedding', isNew: false, tags: ['embedding'], rate: null, contextWindow: 0, desc: '文本嵌入：/v1/embeddings（1024 维）' },
  ]
}
