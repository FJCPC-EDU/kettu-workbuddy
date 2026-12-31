// WorkBuddy /v3/config. Membership follows niyouqianma/workbuddy2api-hub v2.9.6
// wb_classic_catalog.py and disk_accounts_models.go (MIT, Copyright (c) 2026).
'use strict'

const WB_NORMALIZED_CONFIG = Symbol('WorkBuddy product config')

function wbCatalogType(value) {
  if (value === null) return 'null'
  if (Array.isArray(value)) return '数组'
  return { object: '对象', string: '字符串', number: '数字', boolean: '布尔值' }[typeof value] || '缺失'
}

// Only describe fixed protocol fields. Never echo keys, values or parser errors.
function wbCatalogDocument(res) {
  if (typeof res.body !== 'string') return { reason: '本机读取目录异常' }
  const body = res.body.replace(/^\uFEFF/, '')
  if (!body.trim()) return { reason: '目录正文为空' }
  const parsed = wbJsonParse(body)
  if (!parsed.ok) return { reason: wbGatewayHtml(res.headers, body) ? '目录返回 HTML 或标记文本' : '目录返回无效 JSON' }
  const env = parsed.value
  if (!env || typeof env !== 'object' || Array.isArray(env)) return { reason: '目录格式不兼容，根层为' + wbCatalogType(env) }
  return { env, body }
}

function wbCatalogAllowed(row, account) {
  if (!row || typeof row !== 'object' || row.disabled === true || row.isDisabled === true || row.enabled === false ||
      row.isEnabled === false || row.eligible === false || row.available === false || row.isAvailable === false ||
      row.allowed === false || row.authorized === false || row.hasPermission === false || row.permission === false ||
      row.restricted === true || row.expired === true || row.isExpired === true || row.visible === false ||
      /^(?:disabled|expired|restricted|denied|offline|unavailable|forbidden)$/i.test(row.status) ||
      /^(?:denied|forbidden|restricted)$/i.test(row.permission)) return false
  if ((row.enterpriseOnly && !account.enterpriseId) || (row.personalOnly && account.enterpriseId) ||
      (row.enterpriseId && row.enterpriseId !== account.enterpriseId)) return false
  if (account.uid && [row.uid, row.userId, row.user_id].some(uid => uid != null && String(uid) !== account.uid)) return false
  if (row.site && WB_SITE_IDS.includes(row.site) && row.site !== account.site) return false
  if (account.site && ['cn', 'intl'].includes(row.realm) && (row.realm === 'intl') !== wbSite(account.site).ai) return false
  const until = row.expiresAt || row.expireAt || row.validUntil
  if (until && !(wbCreditTime(until) > Date.now())) return false
  return !row.validFrom || wbCreditTime(row.validFrom) <= Date.now()
}

function wbCatalogLabel(value, account) {
  if (typeof value !== 'string') return ''
  let clean = wbScrubText(value, account)
  for (const key of ['uid', 'enterpriseId']) {
    const identifier = account[key]
    if (identifier && identifier.length >= 6) clean = clean.split(identifier).join('[账号]')
  }
  return clean
}

function wbCatalogId(value, account) {
  const id = typeof value === 'string' ? value.trim() : ''
  if (!id || id.length > 128 || /[\s\x00-\x1f\x7f?#*\\]/.test(id) || id.includes('://') ||
      Object.prototype.hasOwnProperty.call(Object.prototype, id) || wbCatalogLabel(id, account) !== id) return ''
  if (/^custom:/i.test(id) && !account.enterpriseId) return ''
  return id
}

function wbChatModelId(id, d) {
  if (/^(?:lite|wb-lite|auto|fast-model|balanced-model|primary-model|deep-model|quick-answer|hy-image-3\.5|kling-video-v3|workbuddy-tts|workbuddy-transcribe|bge-m3)$/i.test(id) ||
      /^(?:codewise-|completion-|default-)|-(?:image-alpha(?:-edit)?|taco-completion)$/i.test(id)) return false
  if (d?.imageGeneration || d?.videoGeneration || d?.supportsChat === false ||
      /^(?:image|video|embedding|tts|asr|audio|speech)$/i.test(d?.type || d?.kind || '')) return false
  return !d?.tags?.some(t => /^(?:text-to-image|image-to-image|text-to-video|image-to-video|text-to-speech|speech-to-text|embedding|tts|asr)$/i.test(t))
}

// Metadata may live outside the object that names the active models. Merge
// missing fields only. An explicit denial anywhere takes precedence.
function wbCatalogDetails(payload, account, custom) {
  const details = new Map(), denied = new Set()
  function add(raw, consoleModel) {
    const id = wbCatalogId(raw?.id, account)
    if (!id || (consoleModel && !id.startsWith('custom:'))) return
    const key = id.toLowerCase()
    if (!wbCatalogAllowed(raw, account)) { denied.add(key); return }
    const prior = details.get(key)
    const tags = Array.isArray(raw.tags) ? raw.tags.filter(t => typeof t === 'string').map(t => t.trim()) : []
    const d = { ...raw, ...prior, id: prior?.id || id, tags: [...new Set([...(prior?.tags || []), ...tags])] }
    for (const field of ['name', 'descriptionZh', 'descriptionEn']) {
      if (typeof d[field] === 'string') d[field] = wbCatalogLabel(d[field], account)
      else delete d[field]
    }
    if (raw.imageGeneration || raw.videoGeneration || !wbChatModelId(id, { ...raw, tags })) d.supportsChat = false
    if (raw.disabledMultimodal === true || raw.supportsImages === false) d.supportsImages = false
    if (raw.supportsToolCall === false) d.supportsToolCall = false
    if (d.reasoning && typeof d.reasoning === 'object') {
      const effort = v => typeof v === 'string' && /^[\w-]{1,32}$/.test(v) && wbCatalogLabel(v, account) === v ? v : ''
      const r = d.reasoning
      d.reasoning = { canDisableThinking: r.canDisableThinking, defaultEffort: effort(r.defaultEffort), effort: effort(r.effort),
        supportedEfforts: Array.isArray(r.supportedEfforts) ? r.supportedEfforts.map(effort).filter(Boolean) : undefined }
    }
    if (raw.isDefault === true) d.isDefault = true
    details.set(key, d)
  }
  const todo = [payload]
  while (todo.length) {
    const node = todo.pop()
    if (!node || typeof node !== 'object') continue
    if (!Array.isArray(node) && !wbCatalogAllowed(node, account)) continue
    if (Array.isArray(node.models)) for (const d of node.models) if (d && typeof d === 'object') add(d, false)
    for (const child of Object.values(node)) if (child && typeof child === 'object') todo.push(child)
  }
  if (account.enterpriseId && Array.isArray(custom)) for (const d of custom) add(d, true)
  for (const key of denied) details.delete(key)
  return { details, denied }
}

function wbProductConfig(payload, options = {}) {
  if (payload?.[WB_NORMALIZED_CONFIG]) return payload
  const account = options.account || { site: options.siteId, enterpriseId: options.enterpriseId }
  const roots = [payload, payload?.data].filter(o => o && typeof o === 'object' && !Array.isArray(o))
  const { details, denied } = wbCatalogDetails(payload, account, options.custom)
  const restricted = roots.some(root => !wbCatalogAllowed(root, account))
  const lists = roots.flatMap(root => [root.allowedModelIds, root.allowedModels]).filter(Array.isArray)
  const permitted = id => !restricted && !denied.has(id.toLowerCase()) && lists.every(list => list.includes(id))
  const active = id => permitted(id) && wbChatModelId(id, details.get(id.toLowerCase()))
  let best, hasList = false, hasAgents = false, hadIds = false, malformed = '', nonChat = false
  for (const root of roots) {
    const agents = root.agents
    if (agents === undefined) continue
    const path = root === payload ? '根层 agents' : 'data.agents'
    if (!agents || typeof agents !== 'object') { malformed = path + ' 为' + wbCatalogType(agents); continue }
    hasAgents = true
    const pairs = Array.isArray(agents) ? agents.map(a => [a?.name, a]) : Object.entries(agents)
    for (const [name, entry] of pairs) {
      if (!Array.isArray(entry?.models)) { malformed = path + ' 中 models 为' + wbCatalogType(entry?.models); continue }
      hasList = true
      if (entry.models.length && !entry.models.some(id => typeof id === 'string' && id.trim())) malformed = path + ' 中 models 缺少字符串 ID'
      if (!wbCatalogAllowed(entry, account)) {
        hadIds = true
        for (const raw of entry.models) {
          const id = wbCatalogId(raw, account)
          if (id) denied.add(id.toLowerCase())
        }
        continue
      }
      const seen = new Set(), models = []
      for (const raw of entry.models) {
        const id = wbCatalogId(raw, account)
        if (!id) continue
        hadIds = true
        const key = id.toLowerCase()
        if (!permitted(id) || seen.has(key)) continue
        if (!wbChatModelId(id, details.get(key))) { nonChat = true; continue }
        seen.add(key)
        models.push(id)
      }
      if (!models.length) continue
      // 'cli' is just the historical JSON key for the picker's membership.
      const cli = String(name || '').trim().toLowerCase() === 'cli'
      if (!best || (cli && !best.cli) || (cli === best.cli && models.length > best.models.length)) best = { name, cli, models }
    }
  }
  const ids = (best?.models || []).filter(permitted)
  const seen = new Set(ids.map(id => id.toLowerCase()))
  const models = []
  for (const [key, d] of details) {
    if (!permitted(d.id)) continue
    models.push(d)
    if (!ids.length || seen.has(key) || !active(d.id)) continue
    // These are additions to a live list only. Never manufacture a model from
    // a price, a name suffix or the fixed speech / embedding service list.
    if (d.isDefault === true || (d.isFree !== false && (key === 'hy4flash-free' || key === 'hy4free')) ||
        (d.isFree === true && d.eligible === true) || (account.enterpriseId && key.startsWith('custom:'))) ids.push(d.id)
  }
  let reason = ''
  if (!ids.length) {
    if (restricted) reason = '账号无目录权限'
    else if (malformed && !hadIds) reason = '无法识别模型目录结构，' + malformed
    else if (!hasAgents) reason = '无法识别模型目录结构，缺少 agents，data 为' + wbCatalogType(payload?.data)
    else if (nonChat) reason = '仅返回媒体服务或虚拟别名，聊天模型列表为空'
    else if (hadIds) reason = '没有符合权限或有效期的聊天模型'
    else reason = '聊天模型列表为空'
  }
  const modelPromotions = roots.flatMap(root => Array.isArray(root.modelPromotions) ? root.modelPromotions : [])
  // Filtering a denied row out of the picker must never turn it into an
  // unlisted model eligible for a direct request. Retain only filtered IDs.
  for (const key of details.keys()) if (!ids.some(id => id.toLowerCase() === key)) denied.add(key)
  return {
    [WB_NORMALIZED_CONFIG]: true,
    policy: { closed: restricted || !!lists.length || (hasList && !ids.length), denied: [...denied] },
    agent: hasList || restricted || denied.size || roots.some(root => Array.isArray(root.allowedModelIds || root.allowedModels))
      ? { name: best?.name, models: ids } : undefined,
    models, reason,
    productFeaturesConfig: payload?.data?.productFeaturesConfig || payload?.productFeaturesConfig,
    promos: wbModelPromos({ modelPromotions }, account),
  }
}
