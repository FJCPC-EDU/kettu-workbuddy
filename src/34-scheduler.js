// WorkBuddy routing stages and per-site slow mode, based on niyouqianma/workbuddy2api-hub
// v2.9.6 (4bdd6e5), MIT, Copyright (c) 2026. See THIRD_PARTY_NOTICES.md.
'use strict'

const WB_FALLBACK_ORDER = ['model_fallback', 'realm_fallback']
const WB_ROUTE_STAGES = {
  alias: '模型名称与前缀', unified: '站点模型目录', hard_gate: '授权与模型许可',
  pinned: '手选账号与会话归属', restriction: '账号限制与冷却', credit: '积分与模型额度预留',
  account: '账号调度', model_fallback: '模型备选', realm_fallback: '站点备选',
}

function wbRouteConcreteModel(id) {
  return typeof id === 'string' && /^[a-z0-9][a-z0-9._+@/-]{0,149}$/i.test(id) &&
    !/^(?:auto(?:-chat)?|(?:deep|balanced|fast|primary|default)-model|constructor|prototype)$/i.test(id) &&
    ![WB_MODEL_PLACEHOLDER_LOGIN, WB_MODEL_PLACEHOLDER_NONE, WB_MODEL_PLACEHOLDER_ERROR].includes(id) &&
    wbChatModelLike(id.toLowerCase()) && wbChatModelId(id) && wbAccessScrub(id) === id
}

// Stored preferences can predate these fields. Reject malformed drafts without echoing input.
function wbRoutePolicy(raw, strict) {
  const check = (ok, message) => {
    if (!ok && strict) throw wbErr(message)
    return ok
  }
  const object = v => v && typeof v === 'object' && !Array.isArray(v)
  const order = value => {
    if (value == null || (Array.isArray(value) && !value.length)) return null
    return check(Array.isArray(value) && value.length === 2 && WB_FALLBACK_ORDER.every(id => value.includes(id)),
      '仅可对调模型和站点备选阶段') ? value.slice() : null
  }
  const keys = raw.keyOrders ?? {}
  check(object(keys) && Object.keys(keys).every(id => id === 'local'), '仅支持本机访问密钥的路由顺序')
  const local = order(keys.local)
  const slow = raw.slowMode ?? {}
  const max = slow.maxConcurrent ?? 1
  check(object(slow) && Object.keys(slow).every(k => ['enabled', 'preferExpiring', 'maxConcurrent'].includes(k)) &&
    [slow.enabled, slow.preferExpiring, raw.realmFallback].every(v => v === undefined || typeof v === 'boolean'), '路由开关无效')
  const valid = check(Number.isInteger(max) && max >= 1 && max <= 100, '慢速模式并发上限须为 1 至 100 的整数')
  const chains = raw.modelFallbacks ?? {}, modelFallbacks = {}, sources = new Set()
  if (check(object(chains) && Object.keys(chains).length <= 100, '最多可配置 100 条模型备选链')) {
    for (const [source, list] of Object.entries(chains)) {
      const key = source.toLowerCase()
      if (!check(wbRouteConcreteModel(source) && !sources.has(key) && Array.isArray(list) && list.length <= 8 &&
        list.every(wbRouteConcreteModel), '请使用唯一的聊天模型名，每条链最多 8 个备选模型')) continue
      sources.add(key)
      const seen = new Set([key])
      const targets = list.filter(id => {
        const name = id.toLowerCase()
        if (seen.has(name)) return false
        seen.add(name)
        return true
      })
      if (targets.length) modelFallbacks[source] = targets
    }
  }
  return {
    slowMode: { enabled: slow.enabled === true, preferExpiring: slow.preferExpiring === true, maxConcurrent: valid ? max : 1 },
    order: order(raw.order) || WB_FALLBACK_ORDER.slice(), keyOrders: local ? { local } : {},
    modelFallbacks, realmFallback: raw.realmFallback === true,
  }
}

function wbRoutePublicInput(text, accounts) {
  if (wbAccessScrub(text) !== text || wbLiveRedact(text, accounts) !== text) throw wbErr('路由输入不能包含凭据')
}

function wbRouteDraft(current, patch, all) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw wbErr('路由设置无效')
  wbRoutePublicInput(JSON.stringify(patch), all)
  const accounts = { ...current.accounts }
  for (const [id, row] of Object.entries(patch.accounts || {})) {
    const old = accounts[id]
    // A stale panel must not undo a newer manual switch or a revoked grant.
    accounts[id] = { ...old, ...row, enabled: old?.enabled !== false && row?.enabled !== false }
  }
  return wbRoutePrefs({ ...current, ...patch, accounts, manual: { ...current.manual, ...patch.manual } }, true)
}

function wbRouteOrder(p, keyId) {
  return (keyId === 'local' && p.keyOrders.local) || p.order
}

// A ticket stays at the head until admitted, rejected or cancelled. Never await
// a slot inside wbRouteAtomic, which is also used to record upstream refusals.
const wbSlowSites = new Map(WB_SITE_IDS.map(site => [site, { waiting: [], lock: null, paused: new Map() }]))
const wbRoutingRequests = new Map()
const WB_SLOW_WAIT_LIMIT = 32

function wbSlowWake(channel) {
  channel.waiting[0]?.wake?.()
}

function wbSlowDequeue(ticket) {
  if (!ticket?.channel) return
  const channel = ticket.channel
  const index = channel.waiting.indexOf(ticket)
  if (index >= 0) channel.waiting.splice(index, 1)
  ticket.channel = null
  ticket.wake?.()
  ticket.wake = null
  if (index === 0) wbSlowWake(channel)
}

function wbSlowBusy(channel, ticket, account, limit) {
  if (channel.waiting.length && channel.waiting[0] !== ticket) return true
  let count = 0
  for (const slot of wbChatActive.values()) {
    if (slot.site !== account.site) continue
    // A prior conversation retains its own login, without replacing the slow lock.
    if (!wbMatchesOwner(account, slot) || ++count >= limit) return true
  }
  return false
}

function wbSlowWait(channel, ticket, target) {
  if (ticket.channel !== channel) {
    wbSlowDequeue(ticket)
    const waiting = channel.waiting
    if (waiting.length >= WB_SLOW_WAIT_LIMIT || waiting.reduce((n, t) => n + t.chars, ticket.chars) > WB_FORWARD_MAX_BODY) {
      target.trace.reason = 'queue-full'
      return { ...target, account: null, status: 429, error: '该站点的慢速队列已满 / Dispatch queue full' }
    }
    ticket.queued = true
    ticket.channel = channel
    waiting.push(ticket)
  }
  return { wait: new Promise(resolve => { ticket.wake = resolve }) }
}

function wbSlowSettingsChanged(p) {
  for (const channel of wbSlowSites.values()) {
    if (!p.slowMode.enabled) channel.lock = null
    wbSlowWake(channel)
  }
}

function wbSlowChoose(pool, candidates, channel, preferExpiring, now) {
  const locked = channel.lock && candidates.find(c => wbMatchesOwner(c.a, channel.lock))
  if (locked) return locked
  const last = pool.findIndex(a => a.id === channel.lock?.id)
  const position = c => (pool.indexOf(c.a) - last - 1 + pool.length) % pool.length
  const until = c => c.a.credits?.soonest > now && !c.a.credits.enterprise ? c.a.credits.soonest : Infinity
  const warming = c => Number(c.a.loginWarmupUntil > now)
  return candidates.sort((a, b) => warming(a) - warming(b) || (preferExpiring && until(a) - until(b)) || position(a) - position(b))[0]
}

// Only minute buckets and counts survive. Active requests are counted separately
// until wbLiveEnd knows the final delivery outcome, including a late SSE error.
const WB_ROUTE_COUNTERS = ['requests', 'successes', 'failures', 'modelFallbacks', 'realmFallbacks', 'queued']
const wbRoutingStats = wbLedger('routing-stats', 1000, async () => {
  const saved = await wbStoreGet('routing-stats', {}, true)
  const data = {}
  const now = Math.floor(Date.now() / 60000)
  for (const [minute, counts] of Object.entries(saved)) {
    if (String(Number(minute)) === minute && Number.isSafeInteger(+minute) && +minute > now - 1440 && +minute <= now &&
        Array.isArray(counts) && counts.length === WB_ROUTE_COUNTERS.length && counts.every(n => Number.isSafeInteger(n) && n >= 0)) data[minute] = counts
  }
  return { data }
})

function wbRouteCounts(ticket, success) {
  return [1, Number(success === true), Number(success === false), Number(!!ticket.modelFallback), Number(!!ticket.realmFallback), Number(!!ticket.queued)]
}

function wbRouteFinished(live, result, slot) {
  const ticket = wbRoutingRequests.get(live)
  if (!ticket) return
  wbRoutingRequests.delete(live)
  wbSlowDequeue(ticket)
  if (slot) {
    const channel = wbSlowSites.get(slot.site)
    if (slot.slow && slot.sent && result.status === 401 && !live.routing?.attempts?.some(a => a.reason === 'rate-limit')) {
      for (const [id, hold] of channel.paused) if (hold.until <= result.endedAt) channel.paused.delete(id)
      channel.paused.set(slot.id, { loginAt: slot.loginAt, until: result.endedAt + 60000 })
    }
    wbSlowWake(channel)
  }
  const counts = wbRouteCounts(ticket, result.state === 'done' && result.stage === 'complete' && result.status === 200)
  const minute = Math.floor(result.endedAt / 60000)
  wbRoutingStats.add(data => {
    for (const key of Object.keys(data)) if (+key <= minute - 1440 || +key > minute) delete data[key]
    const prev = data[minute] || []
    data[minute] = counts.map((n, i) => n + (prev[i] || 0))
  }, true).catch(() => {})
}

async function wbRoutingCenter() {
  const data = await wbRoutingStats.get().catch(() => ({}))
  const now = Math.floor(Date.now() / 60000)
  const stats24h = Object.fromEntries(WB_ROUTE_COUNTERS.map(key => [key, 0]))
  const add = counts => WB_ROUTE_COUNTERS.forEach((key, i) => { stats24h[key] += counts[i] })
  for (const [minute, counts] of Object.entries(data)) if (+minute > now - 1440 && +minute <= now) add(counts)
  for (const ticket of wbRoutingRequests.values()) add(wbRouteCounts(ticket))
  const channels = WB_SITE_IDS.map(site => {
    const channel = wbSlowSites.get(site)
    const active = [...wbChatActive.values()].filter(slot => slot.site === site)
    return { site, active: active.length, waiting: channel.waiting.length, accountId: channel.lock?.id || '' }
  })
  return { stats24h, channels }
}

function wbRouteAllowsModel(prefs, a, model) {
  const includes = list => list.some(id => typeof id === 'string' && id.toLowerCase() === model.toLowerCase())
  const selected = prefs.models[a.site]
  return (!selected || selected.includes(model)) &&
    [a.models, a.allowedModels].every(list => !Array.isArray(list) || includes(list)) &&
    [a.disabledModels, a.deniedModels].every(list => !Array.isArray(list) || !includes(list))
}

function wbRouteModels(d, a, now) {
  const cat = d.catalogs[a.id]
  if (!Array.isArray(cat?.models) || !(now - cat.at < WB_CATALOG_TTL_MS)) return null
  if (cat.owner && cat.owner !== wbOwnerHashes.get(wbLoginKey(a))) return null
  if (cat.site === a.site && cat.loginAt === (a.loginAt || 0)) return cat.models
  return !a.source && cat.identity === 'desktop' && cat.at >= (a.loginAt || 0) ? cat.models : null
}

function wbRouteFree(row, now) {
  return !!row && (row.rate === 0 || !!wbLivePromoOf(row.promos, now)?.free)
}

// Hub v2.9.7 limits manual catalogue refreshes to one per 30s. Reuse only a
// delivered conversation's own check. Replacing the route entry (including
// a manual refresh), clearing it or restarting the plugin invalidates it.
const WB_CHAT_CATALOG_MS = 30000
const wbChatCatalogChecks = new WeakMap()

async function wbChatCatalogGrant(a) {
  const { hex } = await kettu.call('crypto.sha256', { data: JSON.stringify([wbLoginKey(a), wbDomainOf(a),
    a.credentialRevision, a.accessIssuedAt, a.expires, a.access, a.refresh, wbBrowserDeviceToken(a), a.tier?.paid]) })
  if (!/^[a-f0-9]{64}$/i.test(hex)) throw wbErr('无法核对模型授权', { authChanged: true })
  return hex
}

function wbChatCatalogRecent(check, now) {
  return now >= check.at && now - check.at < WB_CHAT_CATALOG_MS && now < check.validUntil
}

async function wbRouteChatCatalog(target, route, body) {
  const a = target.account, slot = wbChatActive.get(route.live)
  if (wbCatalogAuthBlocked(await wbLoadAccount(a.id, true))) return { rows: [], denied: wbErrorResponse(401, '目录鉴权失败，请重新登录或重新验证') }
  const required = a.site === 'workbuddy' && target.requireListed
  const key = wbLoginKey(a)
  const pending = required && wbCatalogReads.get(key)
  const entry = wbRouteData?.catalogs[a.id]
  const recent = required && !pending && entry && wbChatCatalogChecks.get(entry)
  const now = Date.now()
  if (recent && slot && route.continuation && recent.session === route.conversation && wbChatSessions.has(route.conversation) &&
      target.model === recent.row.id && !target.backup && !target.unlisted && wbChatCatalogRecent(recent, now) &&
      wbAccessValid(a) && !wbCatalogAuthBlocked(a) && !wbTokenNear(a, now) && !wbAuthPaused(a) && !wbRenewalHold(a) &&
      !wbRefreshing.has(key) && recent.grant === await wbChatCatalogGrant(a)) {
    // Consume it before dispatch. Only another complete delivery may keep
    // it, with its original timestamp, never a sliding lifetime.
    wbChatCatalogChecks.delete(entry)
    slot.entry = entry
    slot.check = recent
    slot.reused = true
    const rows = [recent.row]
    return { rows, denied: wbRouteCatalogCheck(entry.policy, target, rows, route, body) }
  }
  // Observe an explicit refresh already in flight, including its failure.
  // Independent chat admissions still keep separate scheduling decisions.
  const { rows, policy, check } = await (pending || wbReadCatalog(a, required))
  const denied = wbRouteCatalogCheck(policy, target, rows, route, body)
  if (!denied && check && slot) {
    const row = rows.find(m => m.id === target.model)
    if (row) {
      slot.entry = check.entry
      slot.check = { at: check.at, validUntil: check.validUntil, grant: check.grant, session: route.conversation, row }
    }
  }
  return { rows, denied }
}

function wbUnlistedDenied(policy, model) {
  return policy?.closed || policy?.denied?.includes(model.toLowerCase()) || !wbRouteConcreteModel(model) || /-(?:sg|paid)(?:@|$)/i.test(model)
}

// An omitted ID is only a direct request. A listed-but-filtered model, a
// disabled entry and a missing response are never fallback authorizations.
function wbRouteCatalogCheck(policy, target, rows, route, body) {
  const { model } = target
  const row = rows.find(m => m.id === model)
  if (!row && (target.requireListed || policy?.closed || policy?.denied?.includes(model.toLowerCase()) ||
      (rows.length && wbUnlistedDenied(policy, model)) || (/^custom:/i.test(model) && !target.account.enterpriseId))) {
    return wbErrorResponse(409, 'Model unavailable for this account', { code: 'model-unavailable' })
  }
  if ((target.unlisted && !rows.length) || (target.backup && wbRouteBackupReason(row, model, Date.now()))) {
    return wbErrorResponse(409, '无法确认模型授权或费用 / Model permission or cost not confirmed')
  }
  if (wbChatUnsupported(row, route)) return wbErrorResponse(409, 'Model does not support this request', { code: 'unsupported-content' })
  const needed = (route.context?.total || 0) + Math.max(0, Number(body.max_tokens || body.max_completion_tokens) || 0)
  if (row?.contextWindow > 0 && needed > row.contextWindow) return wbErrorResponse(409, 'Known model context is too small', { code: 'context-too-small' })
}

// Never infer a fallback grant or price from the model ID, the source model,
// another login's catalogue, or the site-wide union advertised by the provider.
function wbRouteBackupReason(row, model, now) {
  if (!row) return 'unlisted-fallback'
  return !wbRouteFree(row, now) || /-(?:sg|paid)(?:@|$)/i.test(model) ? 'paid-fallback' : ''
}

function wbRouteDenied(skips, until, now) {
  const reasons = skips.map(item => item.reason)
  const quota = reasons.find(r => ['rate-limit', 'trial-not-activated', 'balance-exhausted', 'balance-empty', 'balance-reserve',
    'model-quota', 'model-quota-reserve', 'restriction-hold'].includes(r))
  const reason = quota || reasons.find(r => r !== 'manual-other') || reasons[0] || 'no-candidates'
  const detail = {
    disabled: '账号已停用 / Account disabled', expired: '需要重新登录 / Sign in again',
    'manual-other': '手选账号不可用 / Manual account unavailable',
    'model-not-permitted': '没有所请求模型的权限 / Model not permitted',
    'model-unavailable': '该账号不可使用所请求的模型 / Model unavailable for this account',
    'unsupported-content': '模型不支持工具或图片 / Unsupported content',
    'context-too-small': '超出模型上下文长度 / Context too large',
    'no-candidates': '没有可用账号，请登录 WorkBuddy / No eligible account for requested model',
  }
  return { status: quota ? 429 : reason === 'model-not-permitted' ? 403 : 503,
    error: detail[reason] || WB_ROUTE_REASON_LABELS[reason] || detail['no-candidates'],
    retryAfter: until ? Math.max(1, Math.ceil((until - now) / 1000)) : 0 }
}

function wbRouteUnavailable(target, messages) {
  const status = target.conflict ? 409 : target.status || 503
  const fields = status === 429 ? { type: 'rate_limit_error', retry_after: target.retryAfter || undefined } : undefined
  const answer = messages ? wbAnthropicError(status, target.error, undefined, fields) : wbErrorResponse(status, target.error, fields)
  if (target.retryAfter) answer.headers['retry-after'] = String(target.retryAfter)
  return answer
}

// The chain is finite, explicit and traversed before opening a chat. Lack of
// permission, a manual choice or an existing owner cannot initiate a model hop.
async function wbRouteTargets(ctx) {
  const { p, site, model, options, order } = ctx
  const first = await wbRoutePool(ctx, site, model)
  if (first.account || !options.chat || ctx.owner || p.mode === 'manual' || ctx.tried.size) return first
  if (!('allowRealm' in first) || !first.allowRealm) return first
  const other = ctx.allowRealm ? WB_SITE_IDS.find(id => id !== site) : ''
  const targets = first.allowModel ? ctx.chain : []
  const realms = other ? [site, other] : [site]
  const models = [model, ...targets]
  const pairs = order[0] === 'realm_fallback'
    ? models.flatMap(m => realms.map(s => [s, m]))
    : realms.flatMap(s => models.map(m => [s, m]))
  for (const [s, m] of pairs.slice(1)) {
    const next = await wbRoutePool(ctx, s, m)
    if (next.account) {
      next.trace.skips = [...first.trace.skips, ...next.trace.skips].slice(0, 30)
      return next
    }
  }
  return first
}

function wbRoutePreviewResult(ctx, target, busy) {
  const { p, order } = ctx
  const full = busy && wbSlowSites.get(target.siteId).waiting.length >= WB_SLOW_WAIT_LIMIT
  const reasons = {
    alias: '使用请求中的模型名', unified: ctx.site, hard_gate: '核对账号授权、模型权限与站点',
    pinned: p.mode === 'manual' ? '仅手选账号' : '新会话', restriction: '跳过受限与冷却账号',
    credit: '预留 20 积分和 5% 模型额度', account: full ? '该站点的慢速队列已满' : busy ? '慢速队列等待' : p.slowMode.enabled ? '慢速模式' : p.mode,
    model_fallback: ctx.chain.length ? '仅使用已授权且确认免费的备选模型' : '未启用',
    realm_fallback: ctx.allowRealm ? '允许使用另一站点的已授权免费模型' : '限当前站点',
  }
  const ids = [...Object.keys(WB_ROUTE_STAGES).filter(id => !WB_FALLBACK_ORDER.includes(id)), ...order]
  const steps = ids.map(id => ({ id, label: WB_ROUTE_STAGES[id], locked: !WB_FALLBACK_ORDER.includes(id), reason: reasons[id] }))
  const selected = target.account && !full ? { accountId: target.account.id, site: target.siteId, model: target.model } : null
  return { steps, candidates: ctx.previewRows, selected }
}

async function wbRoutePreview(msg) {
  if (msg.site && !WB_SITE_IDS.includes(msg.site)) throw wbErr('请选择有效的 WorkBuddy 站点')
  if (msg.keyId && msg.keyId !== 'local') throw wbErr('请选择全局或已验证的本机密钥入口')
  const model = typeof msg.model === 'string' ? msg.model.trim() : ''
  if (!model || model.length > 256) throw wbErr('请填写模型名称')
  const path = msg.site === 'workbuddy' ? '/v1/cn/' : msg.site ? '/v1/intl/' : '/v1/'
  return wbRouteSelect({ model }, path, new Set(), '', {
    chat: true, preview: true, draft: msg.routing || {}, keyId: msg.keyId === 'local' ? 'local' : '',
  })
}
