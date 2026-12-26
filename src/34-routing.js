// Account routing. Only bounded metadata is persisted; never prompts or credentials.
'use strict'

const WB_ROUTE_MODES = ['smart', 'order', 'drain', 'pace-drain', 'rotate', 'usage', 'pace', 'weight', 'fast', 'cheap', 'expiring', 'free-cheap', 'fit', 'free', 'manual']
let wbRouteQueue = Promise.resolve()
let wbRouteData = null
const wbRouteTurns = new Map()

function wbRouteAtomic(fn) {
  const task = wbRouteQueue.then(async () => {
    if (!wbRouteData) {
      const saved = await wbStoreGet('routing-state', {})
      wbRouteData = { blocks: saved.blocks || {}, cursors: {}, catalogs: saved.catalogs || {}, speed: saved.speed || {} }
    }
    return fn(wbRouteData)
  })
  wbRouteQueue = task.catch(() => {})
  return task
}

function wbRoutePrefs(raw) {
  const s = raw && typeof raw === 'object' ? raw : {}
  const out = { mode: WB_ROUTE_MODES.includes(s.mode) ? s.mode : 'smart', accounts: {} }
  for (const id of Object.keys(s.accounts || {}).slice(0, 200)) {
    const a = s.accounts[id] || {}, row = {}
    row.enabled = a.enabled !== false
    row.order = Number.isFinite(a.order) ? Math.max(0, Math.min(10000, Math.floor(a.order))) : 0
    row.weight = Number.isFinite(a.weight) ? Math.max(1, Math.min(1000, Math.floor(a.weight))) : 1
    // These are explicitly user supplied, per-model facts. No invented prices or free tiers.
    row.models = {}
    for (const model of Object.keys(a.models || {}).slice(0, 100)) {
      const v = a.models[model] || {}, m = {}
      for (const k of ['price', 'contextWindow', 'freeUntil']) if (typeof v[k] === 'number' && Number.isFinite(v[k]) && v[k] >= 0) m[k] = v[k]
      if (typeof v.available === 'boolean') m.available = v.available
      row.models[model.slice(0, 150)] = m
    }
    // Set only when routing was switched off automatically because upstream revoked the sign-in;
    // cleared when the account signs in again (a manual off switch has no flag).
    if (a.autoDisabled === true) {
      row.autoDisabled = true
      if (typeof a.autoDisabledReason === 'string' && a.autoDisabledReason) row.autoDisabledReason = a.autoDisabledReason.slice(0, 120)
      if (typeof a.autoDisabledAt === 'number' && Number.isFinite(a.autoDisabledAt)) row.autoDisabledAt = a.autoDisabledAt
    }
    out.accounts[id.slice(0, 100)] = row
  }
  out.manual = {}
  for (const site of WB_SITE_IDS) out.manual[site] = String((s.manual || {})[site] || '').slice(0, 100)
  return out
}

async function wbRoutePersist(d) {
  // Bound catalogs and measurements, without silently discarding active quota restrictions.
  for (const name of ['catalogs', 'speed']) {
    for (const key of Object.keys(d[name]).slice(0, Math.max(0, Object.keys(d[name]).length - 1000))) delete d[name][key]
  }
  while (wbForwardBytes(JSON.stringify(d.catalogs)) > 400000) delete d.catalogs[Object.keys(d.catalogs)[0]]
  // If a very large model-level block map fills storage, conservatively collapse
  // one account to an unknown-reset account block, recoverable by explicit refresh/sign-in.
  while (Object.keys(d.blocks).length > 1000) {
    const key = Object.keys(d.blocks).find((k) => !k.endsWith('|*'))
    if (!key) break
    const id = key.split('|')[0], block = d.blocks[key]
    for (const k of Object.keys(d.blocks)) if (k.split('|')[0] === id) delete d.blocks[k]
    d.blocks[id + '|*'] = Object.assign({}, block, { reason: 'quota-state-capacity', until: 0 })
  }
  await wbStoreSet('routing-state', { blocks: d.blocks, catalogs: d.catalogs, speed: d.speed })
}

async function wbRouteCatalog(account, models) {
  if (!models.length) return
  return wbRouteAtomic(async (d) => {
    d.catalogs[account.id] = { at: Date.now(), identity: wbIdentityOf(account), models: models.slice(0, 200).map((m) => ({ id: String(m.id).slice(0, 150), contextWindow: m.contextWindow || 0, rate: m.rate, promos: (m.promos || []).slice(0, 12).map((p) => ({ factor: p.factor, discounted: p.discounted, schedule: p.schedule })) })) }
    await wbRoutePersist(d)
  })
}

function wbRouteHeader(headers, name) {
  const key = Object.keys(headers || {}).find((k) => k.toLowerCase() === name)
  return key ? String(headers[key]) : ''
}

function wbRouteReset(value, now) {
  if (value === undefined || value === null || value === '') return 0
  let n = Number(value)
  if (Number.isFinite(n) && n > 0) n = n < 1e12 ? n * 1000 : n
  else n = Date.parse(String(value))
  return Number.isFinite(n) && n > now ? n : 0
}

function wbRouteRefusal(status, headers, text) {
  const parsed = wbJsonParse(text || ''), env = parsed.ok && parsed.value || {}
  const e = env.error && typeof env.error === 'object' ? env.error : env
  const code = wbResponseCode(parsed.ok ? parsed.value : null) || String(e.code === undefined ? env.code || '' : e.code)
  const now = Date.now(), retry = wbRouteHeader(headers, 'retry-after')
  const reset = wbRouteReset(e.reset_at || e.resetAt || (env.data || {}).reset_at || (env.data || {}).resetAt, now)
  const until = (retry && Number.isFinite(Number(retry)) ? now + Math.max(0, Number(retry)) * 1000 : wbRouteReset(retry, now)) || reset
  if (status === 403 || WB_REFUSED.test(text || '') || wbIsRestricted(400, { code, msg: e.message || env.msg || '' })) return { reason: 'restricted', until: 0, scope: 'account', safe: false }
  if (code === '14018') return { reason: 'balance-exhausted', until: reset, scope: 'account', safe: true }
  if (code === '6004') return { reason: 'model-quota', until: reset, scope: 'model', safe: true }
  // A model WorkBuddy says is offline (11166) rests alone and never replays (magpie offlineSaid).
  if (String(code) === '11166' || /model \[[^\]\s]{1,200}\] is offline/i.test(text || '')) return { reason: 'model-offline', until: now + 7 * 86400000, scope: 'model', safe: true }
  // A channel / risk rejection stops this request; it never triggers identity changes or replay.
  if (status === 429) {
    // Trial not activated: a soft account cooldown (hub soft rate first tier 600 s) until the
    // caller gets a chance to activate the international trial and retry.
    if (wbTrialNotActivated(text, code)) return { reason: 'trial-not-activated', until: until || now + WB_TRIAL_ACTIVATION_COOLDOWN_MS, scope: 'account', safe: true, trial: true }
    return { reason: 'rate-limit', until: until || now + 60000, scope: 'account', safe: true }
  }
  if (status === 401 && ((code === '12153' && /revoked|invalid_grant/i.test(String(e.message || env.msg || ''))) || /invalid_grant|refresh token revoked/i.test(String(e.message || env.msg || '')))) return { reason: 'revoked', until: 0, scope: 'account', safe: true, revoked: true }
  if (status === 401 && /invalid_token/i.test(wbRouteHeader(headers, 'www-authenticate'))) return { reason: 'authentication', until: until || now + 60000, scope: 'account', safe: true }
  return null
}

async function wbRouteBlock(account, model, refusal) {
  if (!refusal) return
  // A revoked sign-in stays off for routing (persisted in prefs) until the user signs in again.
  if (refusal.reason === 'revoked' && account && account.id) {
    await wbRouteSetAutoDisabled(account.id, true, 'revoked')
    await wbNoteAccountError(account, wbErr('登录被 WorkBuddy 撤销', { status: 401, signInGone: true })).catch(() => {})
  }
  return wbRouteAtomic(async (d) => {
    d.blocks[account.id + '|' + (refusal.scope === 'model' ? model : '*')] = { reason: refusal.reason, until: refusal.until || 0, at: Date.now(), balanceAt: Number((account.credits || {}).at) || 0, loginAt: account.loginAt || 0 }
    await wbRoutePersist(d)
  })
}

/** Words that mean WorkBuddy revoked the sign-in (refresh token revoked / invalid_grant / 12153 revoked). */
function wbRevokedReason(text) {
  const s = String(text || '').toLowerCase()
  if (!s) return false
  if (/invalid_grant|refresh[ _-]?token[ _-]?revoked|refresh token revoked|token has been revoked|externalrevocation/.test(s)) return true
  return /revoked|撤销|吊销/.test(s) && /refresh|grant|token|续期|登录|会话/.test(s)
}

/**
 * Persists routing on/off for a revoked account. `disabled = true` switches chat routing off
 * with an `autoDisabled` flag; `disabled = false` restores routing only when that flag is set
 * (a manual off switch is never turned back on by signing in).
 */
async function wbRouteSetAutoDisabled(accountId, disabled, reason) {
  if (!accountId) return false
  let changed = false
  await wbSavePrefs((current) => {
    const routing = wbRoutePrefs(current.routing)
    const prev = routing.accounts[accountId] || { enabled: true, order: 0, weight: 1, models: {} }
    if (disabled) {
      // Already off (either auto-disabled earlier or manually switched off): leave the flag as it is.
      if (prev.enabled === false) return { routing: routing }
      routing.accounts[accountId] = Object.assign({}, prev, { enabled: false, autoDisabled: true, autoDisabledReason: String(reason || 'revoked').slice(0, 120), autoDisabledAt: Date.now() })
      changed = true
    } else {
      if (prev.autoDisabled !== true) return { routing: routing }
      const next = Object.assign({}, prev, { enabled: true })
      delete next.autoDisabled
      delete next.autoDisabledReason
      delete next.autoDisabledAt
      routing.accounts[accountId] = next
      changed = true
    }
    return { routing: routing }
  })
  return changed
}

const WB_ROUTE_REASON_LABELS = {
  'rate-limit': '上游限流',
  'balance-exhausted': '积分耗尽',
  'balance-empty': '积分不足',
  'model-quota': '模型额度用满',
  'model-offline': '模型已下线',
  authentication: '登录凭证失效',
  revoked: '会话已吊销',
  restricted: '账号受限',
  'quota-state-capacity': '额度状态容量上限',
  'trial-not-activated': '试用未激活',
}

function wbRouteReasonLabel(reason) {
  return WB_ROUTE_REASON_LABELS[String(reason || '')] || String(reason || '限制')
}

/** Active routing blocks per account id from the routing-state record (expired / recovered ones left out). */
function wbRouteActiveBlocks(routingState, accounts, now) {
  const out = {}
  const blocks = routingState && routingState.blocks && typeof routingState.blocks === 'object' ? routingState.blocks : {}
  for (const a of accounts || []) {
    if (!a || !a.id) continue
    const list = []
    for (const key of Object.keys(blocks)) {
      const cut = key.indexOf('|')
      if (cut < 0 || key.slice(0, cut) !== a.id) continue
      const b = blocks[key]
      if (!b || typeof b !== 'object') continue
      const model = key.slice(cut + 1)
      if (b.until && now >= b.until) continue
      if ((a.loginAt || 0) > (b.loginAt || 0)) continue
      const bal = a.credits || {}
      if (b.reason === 'balance-exhausted' && bal.at > b.balanceAt && bal.at >= b.at && bal.total > 0) continue
      list.push({ model: model === '*' ? '' : model, reason: String(b.reason || ''), label: wbRouteReasonLabel(b.reason), until: Number(b.until) || 0, at: Number(b.at) || 0 })
    }
    list.sort((x, y) => (y.until || Infinity) - (x.until || Infinity) || x.model.localeCompare(y.model))
    if (list.length) out[a.id] = list
  }
  return out
}

/** "MM-DD HH:MM" when not today, else "HH:MM" (Beijing time), for cooldown summaries. */
function wbRouteWhenText(until, now) {
  const at = Number(until) || 0
  if (!at) return ''
  return wbDay(at) === wbDay(now) ? wbClock(at) : wbDay(at) + ' ' + wbClock(at)
}

/** One-line cooldown / reset summary of an account's active routing blocks, for status views and tools. */
function wbRouteBlocksText(blocks, now) {
  const at = now === undefined ? Date.now() : now
  const parts = []
  for (const b of Array.isArray(blocks) ? blocks : []) {
    const who = b.model ? '模型 ' + b.model : '账号'
    if (b.until && b.until > at) parts.push(who + ' 冷却至 ' + wbRouteWhenText(b.until, at) + '（' + wbRouteReasonLabel(b.reason) + '）')
    else parts.push(who + ' 已暂停路由（' + wbRouteReasonLabel(b.reason) + '，重新登录或手动启用后恢复）')
  }
  return parts.join('；')
}

function wbRouteBlocked(d, a, model, now) {
  for (const key of [a.id + '|*', a.id + '|' + model]) {
    const b = d.blocks[key]
    if (!b) continue
    const balance = a.credits || {}
    const recovered = b.reason === 'balance-exhausted' && balance.at > b.balanceAt && balance.at >= b.at && balance.total > 0
    if ((b.until && now >= b.until) || recovered || (a.loginAt || 0) > (b.loginAt || 0)) { delete d.blocks[key]; continue }
    return b
  }
  return null
}

async function wbRouteRecover(id) {
  if (!id) return
  const account = await wbLoadAccount(id)
  const balance = account && account.credits ? account.credits : null
  // A successful refresh clears unknown model/channel restrictions and any cooldown that has
  // already elapsed; a balance-exhausted block lifts only when the fresh balance is positive.
  return wbRouteAtomic(async (d) => {
    const now = Date.now()
    let changed = false
    for (const k of Object.keys(d.blocks)) {
      if (k.split('|')[0] !== id) continue
      const b = d.blocks[k]
      if (!b || typeof b !== 'object') {
        delete d.blocks[k]
        changed = true
        continue
      }
      if (!b.until) {
        if (b.reason === 'balance-exhausted') {
          const total = Number(balance && balance.total)
          const at = Number(balance && balance.at) || 0
          if (Number.isFinite(total) && total > 0 && at > (Number(b.balanceAt) || 0) && at >= (Number(b.at) || 0)) {
            delete d.blocks[k]
            changed = true
          }
        } else {
          delete d.blocks[k]
          changed = true
        }
      } else if (now >= Number(b.until)) {
        delete d.blocks[k]
        changed = true
      }
    }
    if (changed) await wbRoutePersist(d)
  })
}

function wbRouteAccountEnabled(routing, id) {
  const opt = routing && routing.accounts && routing.accounts[id]
  return !opt || opt.enabled !== false
}

/** Boot normalization: accounts whose sign-in was revoked upstream get persistent routing off. */
async function wbNormalizeRevokedAccounts() {
  try {
    const accounts = await wbListAccounts()
    for (const a of accounts) {
      if (!a || !a.expired) continue
      if (!wbRevokedReason(String(a.expiredReason || '') + ' ' + String(a.lastError || ''))) continue
      const prefs = await wbLoadPrefs()
      const opt = prefs.routing && prefs.routing.accounts ? prefs.routing.accounts[a.id] : null
      if (opt && opt.enabled === false && opt.autoDisabled === true) continue
      await wbRouteSetAutoDisabled(a.id, true, a.expiredReason || a.lastError || 'revoked')
    }
  } catch (e) {
    console.error('normalize revoked accounts: ' + (e && e.message))
  }
}

/** Clears trial-not-activated blocks for one account after its international trial was activated. */
async function wbRouteClearTrialBlock(accountId) {
  if (!accountId) return
  await wbRouteAtomic(async (d) => {
    let changed = false
    for (const key of Object.keys(d.blocks)) {
      const cut = key.indexOf('|')
      if (cut < 0 || key.slice(0, cut) !== accountId) continue
      const b = d.blocks[key]
      if (b && b.reason === 'trial-not-activated') { delete d.blocks[key]; changed = true }
    }
    if (changed) await wbRoutePersist(d)
  })
}

/** Whether a model id looks like a chat model rather than a media/speech/embedding service name. */
function wbChatModelLike(model) {
  const m = String(model || '')
  if (!m || m === 'workbuddy-tts' || m === 'workbuddy-transcribe' || /^bge-/.test(m)) return false
  if (/^(hunyuan-image|kling-video|minimax-video|video-|image-)/.test(m)) return false
  return true
}

async function wbRouteSelect(body, path, tried, turnKey, opts) {
  const options = opts || {}
  const picked = await wbForwardPick(body, path)
  // Media / speech / embedding identifiers (workbuddy:hunyuan-image-alpha, workbuddy:bge-m3,
  // plain video model ids) are not chat models: they skip the chat catalogue checks.
  const synthetic = options.ignoreCatalog === true || !wbChatModelLike(picked.model)
  return wbRouteAtomic(async (d) => {
    const [all, prefs] = await Promise.all([wbListAccounts(), wbLoadPrefs()])
    const p = prefs.routing, now = Date.now()
    // An unqualified model resolves its build once; subsequent attempts pass an explicit build.
    const site = picked.siteId || (all.some((a) => a.site === 'workbuddy' && !a.expired && wbRouteAccountEnabled(p, a.id)) ? 'workbuddy' : all.some((a) => a.site === 'workbuddy-ai' && !a.expired && wbRouteAccountEnabled(p, a.id)) ? 'workbuddy-ai' : all.some((a) => a.site === 'workbuddy' && !a.expired) ? 'workbuddy' : 'workbuddy-ai')
    const model = picked.model, pool = all.filter((a) => a.site === site), candidates = [], skips = []
    let next = 0
    // Shared context stats when the caller already counted them (never scan a big body twice).
    const ctx = synthetic ? null : options.context !== undefined ? options.context : wbContextStats(body), needed = (ctx ? ctx.total : 0) + Math.max(0, Number(body.max_tokens || body.max_completion_tokens) || 0)
    for (const a of pool) {
      const opt = p.accounts[a.id] || { enabled: true, order: 0, weight: 1, models: {} }
      const supplied = opt.models[model] || {}, cat = d.catalogs[a.id]
      const known = !synthetic && cat && cat.identity === wbIdentityOf(a) && now - cat.at < WB_CATALOG_TTL_MS ? cat.models : null
      const row = known && known.find((m) => m.id === model)
      const capacity = synthetic ? 0 : (row && row.contextWindow) || supplied.contextWindow || 0
      const block = wbRouteBlocked(d, a, model, now)
      const balance = a.credits && Number.isFinite(a.credits.total) ? a.credits.total : null
      // API-key accounts have no known balance and no chat catalogue.
      const keyAccount = wbIsKeyAccount(a)
      // An explicit reset lifts a quota block even when the previous balance snapshot was zero.
      const reason = a.expired ? 'expired' : !opt.enabled ? 'disabled' : block ? block.reason : tried.has(a.id) ? 'already-attempted' : !synthetic && !keyAccount && balance !== null && balance <= 0 ? 'balance-empty' : !synthetic && (supplied.available === false || (known && !row)) ? 'model-unavailable' : capacity && capacity < needed ? 'context-too-small' : p.mode === 'manual' && a.id !== p.manual[site] ? 'manual-other' : ''
      if (reason) {
        skips.push({ account: a.name || a.id, reason, until: block ? block.until : 0 })
        if (block && block.until && (!next || block.until < next)) next = block.until
        continue
      }
      const expiry = a.credits && (a.credits.soonest > now ? a.credits.soonest : a.credits.resets > now ? a.credits.resets : 0) || 0
      const speed = d.speed[a.id + '|' + model]
      const promo = row ? wbLivePromoOf(row.promos, now) : null
      candidates.push({ a, opt, balance, expiry, capacity, price: supplied.price, free: supplied.price === 0 || supplied.freeUntil > now || !!(row && row.rate === 0) || !!(promo && promo.free), freeUntil: supplied.freeUntil > now ? supplied.freeUntil : promo && promo.free && promo.until > now ? promo.until : 0, pace: balance !== null && expiry ? balance / Math.max((expiry - now) / 3600000, 1 / 60) : null, speed: speed && now - speed.at < 86400000 ? speed : null })
    }
    const trace = { mode: p.mode, reason: '', candidates: candidates.length, skips: skips.slice(0, 30), attempts: [] }
    if (!candidates.length) return { siteId: site, model, trace, error: '没有可用账号，请登录或刷新受限账号 / No available account; sign in or refresh restricted accounts', retryAfter: next ? Math.max(1, Math.ceil((next - now) / 1000)) : 0 }
    const scope = options.scopeModel || model
    const key = site + '|' + scope + '|' + p.mode
    if (!d.cursors[key]) d.cursors[key] = { index: 0, current: '', weights: {}, count: 0 }
    const cursor = d.cursors[key]
    const asc = (x, y) => (x === null || x === undefined || !Number.isFinite(x) ? Infinity : x) - (y === null || y === undefined || !Number.isFinite(y) ? Infinity : y)
    const order = (a, b) => a.opt.order - b.opt.order || pool.indexOf(a.a) - pool.indexOf(b.a)
    const smart = (a, b) => asc(a.expiry || null, b.expiry || null) || order(a, b)
    candidates.sort(order)
    for (const [k, v] of wbRouteTurns) if (now - v.at > 30 * 60000) wbRouteTurns.delete(k)
    const stickyKey = key + '|' + turnKey
    const sticky = turnKey && wbRouteTurns.get(stickyKey)
    let chosen = sticky && candidates.find((c) => c.a.id === sticky.id)
    if (chosen) trace.reason = 'same-turn'
    // A just-activated trial retries the same account instead of rotating away from it.
    if (!chosen && options.pinAccountId) {
      chosen = candidates.find((c) => c.a.id === options.pinAccountId)
      if (chosen) trace.reason = 'trial-retry'
    }
    if (!chosen && ['drain', 'pace-drain'].includes(p.mode)) chosen = candidates.find((c) => c.a.id === cursor.current)
    if (chosen && !trace.reason) trace.reason = 'continue-until-unavailable'
    if (!chosen) {
      switch (p.mode) {
        case 'smart': case 'drain': candidates.sort(smart); break
        case 'usage': candidates.sort((a, b) => asc(a.balance === null ? null : -a.balance, b.balance === null ? null : -b.balance) || order(a, b)); break
        case 'pace': case 'pace-drain': candidates.sort((a, b) => asc(a.pace === null ? null : -a.pace, b.pace === null ? null : -b.pace) || smart(a, b)); break
        case 'cheap': candidates.sort((a, b) => asc(a.price, b.price) || smart(a, b)); break
        case 'fit': candidates.sort((a, b) => asc(a.capacity || null, b.capacity || null) || smart(a, b)); break
        case 'free': case 'free-cheap': case 'expiring': candidates.sort((a, b) => Number(b.free) - Number(a.free) || (p.mode === 'expiring' && a.free && b.free ? asc(a.freeUntil || null, b.freeUntil || null) : 0) || (p.mode === 'free-cheap' ? asc(a.price, b.price) : 0) || smart(a, b)); break
        case 'rotate': { const i = cursor.index++ % candidates.length; chosen = candidates[i]; break }
        case 'weight': {
          let total = 0
          for (const c of candidates) { total += c.opt.weight; cursor.weights[c.a.id] = (cursor.weights[c.a.id] || 0) + c.opt.weight }
          chosen = candidates.reduce((a, b) => cursor.weights[a.a.id] >= cursor.weights[b.a.id] ? a : b)
          cursor.weights[chosen.a.id] -= total
          break
        }
        case 'fast': {
          const unknown = candidates.filter((c) => !c.speed)
          candidates.sort((a, b) => asc(a.speed ? a.speed.score : null, b.speed ? b.speed.score : null) || order(a, b))
          if (unknown.length && cursor.count++ % 5 === 0) chosen = unknown[cursor.index++ % unknown.length]
          if (!chosen && candidates.some((c) => c.speed)) {
            const measured = candidates.filter((c) => c.speed)
            const fastest = Math.max(1, measured[0].speed.score)
            let total = 0
            for (const c of measured) { const weight = Math.max(1, Math.round(100 * fastest / Math.max(1, c.speed.score))); total += weight; cursor.weights[c.a.id] = (cursor.weights[c.a.id] || 0) + weight }
            chosen = measured.reduce((a, b) => cursor.weights[a.a.id] >= cursor.weights[b.a.id] ? a : b)
            cursor.weights[chosen.a.id] -= total
          }
          break
        }
      }
      chosen = chosen || candidates[0]
      trace.reason = p.mode
    }
    const dimensions = { smart: 'expiry', drain: 'expiry', usage: 'balance', pace: 'pace', 'pace-drain': 'pace', cheap: 'price', fit: 'capacity', expiring: 'freeUntil', 'free-cheap': 'price', free: 'free', fast: 'speed' }
    const dimension = dimensions[p.mode]
    if (dimension && candidates.every((c) => c[dimension] === null || c[dimension] === undefined || (['expiry', 'capacity', 'freeUntil', 'free'].includes(dimension) && !c[dimension]))) trace.note = 'insufficient-data'
    else if (dimension && candidates.length > 1 && candidates.every((c) => c[dimension] === candidates[0][dimension])) trace.note = 'same-model-no-difference'
    cursor.current = chosen.a.id
    if (turnKey) { wbRouteTurns.delete(stickyKey); wbRouteTurns.set(stickyKey, { id: chosen.a.id, at: now }); while (wbRouteTurns.size > 512) wbRouteTurns.delete(wbRouteTurns.keys().next().value) }
    while (Object.keys(d.cursors).length > 256) delete d.cursors[Object.keys(d.cursors)[0]]
    return { account: chosen.a, siteId: site, model, trace }
  })
}

async function wbRouteSpeed(account, model, live, usage, success) {
  if (!success || !live || !live.stream || !(usage.completion_tokens > 0)) return
  if (!(live.tFirstByteMs >= 0) || !(typeof live.tPreparedMs === 'number') || !(typeof live.durationMs === 'number')) return
  return wbRouteAtomic(async (d) => {
    const key = account.id + '|' + model
    const score = Math.max(0, live.tFirstByteMs - (live.tPreparedMs || 0)) + Math.max(0, live.durationMs - live.tFirstByteMs) / usage.completion_tokens
    const old = d.speed[key]
    d.speed[key] = { score: old ? old.score * 0.7 + score * 0.3 : score, at: Date.now() }
    await wbRoutePersist(d)
  })
}
