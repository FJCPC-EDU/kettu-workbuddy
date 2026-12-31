// kettu-workbuddy — registers WorkBuddy as a Kettu model provider through the
// local relay (providers.register).
// Install time: the provider is registered straight away with a placeholder
// model so Kettu already lists WorkBuddy. After a sign-in the real model
// catalogue is written (only the models the user ticked in the panel). All
// options live in plugin storage (`prefs`), edited from the WorkBuddy panel;
// the hidden default `relay_origin` setting lets Kettu allow the loopback
// provider URL without asking the user to edit any address.

'use strict'

const WB_PROVIDER_STATE_KEY = 'providers'
const WB_PREFS_KEY = 'prefs'
// The model catalogue is re-read from /v3/config every 60 minutes, measured from the
// last attempt (success or failure). Failed attempts are retried on the same schedule,
// never once per background wake.
const WB_CATALOG_TTL_MS = 60 * 60 * 1000

/** Opt-in post-login warm-up (hub `login_warmup_minutes`), 0 keeps it off. */
function wbLoginWarmupMinutesOf(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? Math.min(WB_LOGIN_WARMUP_MAX_MINUTES, Math.floor(n)) : 0
}

async function wbLoginWarmupMs() {
  const prefs = await wbLoadPrefs()
  return wbLoginWarmupMinutesOf(prefs.loginWarmupMinutes) * 60000
}

const WB_PREFS_DEFAULT = {
  autoCheckin: true,
  autoTravel: true,
  checkinTime: '09:05',
  notify: true,
  registerProviders: true,
  statusbarPin: true,
  loginWarmupMinutes: 0,
  liveLimit: 200,
  routing: null,
  models: { workbuddy: null, 'workbuddy-ai': null },
  media: { models: true },
  // LAN access (0.4.25): `lan` is the user's switch; `key` is the editable OpenAI-compatible
  // relay key (default generated once, see wbEnsureAccessKey).
  access: { lan: false, key: '' },
}

function wbNormalizePrefs(saved) {
  const src = saved && typeof saved === 'object' ? saved : {}
  const prefs = Object.assign({}, WB_PREFS_DEFAULT, {
    models: Object.assign({}, WB_PREFS_DEFAULT.models),
    media: Object.assign({}, WB_PREFS_DEFAULT.media),
    access: wbAccessPrefs(src.access),
  })
  prefs.notify = src.notify === undefined ? WB_PREFS_DEFAULT.notify : src.notify === true
  prefs.registerProviders = src.registerProviders === undefined ? WB_PREFS_DEFAULT.registerProviders : src.registerProviders === true
  prefs.statusbarPin = src.statusbarPin === undefined ? WB_PREFS_DEFAULT.statusbarPin : src.statusbarPin === true
  prefs.loginWarmupMinutes = wbLoginWarmupMinutesOf(src.loginWarmupMinutes === undefined ? WB_PREFS_DEFAULT.loginWarmupMinutes : src.loginWarmupMinutes)
  // How many recent live rows to keep (50–2000, default 200); applied at once by live.limit / prefs.save.
  prefs.liveLimit = wbLiveLimitOf(src.liveLimit === undefined ? WB_PREFS_DEFAULT.liveLimit : src.liveLimit)
  prefs.media = { models: !(src.media && src.media.models === false) }
  if (typeof src.checkinTime === 'string') prefs.checkinTime = wbParseTimes(src.checkinTime).join(',') || WB_PREFS_DEFAULT.checkinTime
  // The auto-added MCP server URL depends on the listener (which is up before providers sync),
  // so its state is tracked in memory only (wbMcpReg), never in prefs or the provider state.
  const models = src.models && typeof src.models === 'object' ? src.models : {}
  for (const siteId of WB_SITE_IDS) {
    const picked = models[siteId]
    prefs.models[siteId] = Array.isArray(picked) ? picked.filter((x) => typeof x === 'string') : null
  }
  prefs.routing = wbRoutePrefs(src.routing)
  return prefs
}

async function wbLoadPrefs(strict = false) {
  const saved = await wbStoreGet(WB_PREFS_KEY, null, strict)
  const prefs = wbNormalizePrefs(saved)
  if (prefs.access.key) wbAccessKeyCache = prefs.access.key
  return prefs
}

/** Generates the default user relay key once when none is stored (persisted in prefs.access.key). */
let wbAccessKeyTask = null
function wbEnsureAccessKey() {
  if (wbAccessKeyTask) return wbAccessKeyTask
  const task = wbPrefsQueue.then(async () => {
    const saved = await wbStoreGet(WB_PREFS_KEY, null, true)
    const raw = saved && typeof saved === 'object' && !Array.isArray(saved) ? Object.assign({}, saved) : {}
    const current = wbAccessPrefs(raw.access)
    if (current.key) {
      wbAccessKeyCache = current.key
      return current.key
    }
    const key = await wbAccessKeyGenerate()
    // Keep the stored prefs object as it is apart from the new access key (no default rewrite).
    raw.access = Object.assign({}, raw.access, current, { key })
    if (!await wbStoreSet(WB_PREFS_KEY, raw)) throw wbErr('无法保存本机访问密钥')
    wbAccessKeyCache = key
    return key
  })
  wbPrefsQueue = task.catch(() => {})
  wbAccessKeyTask = task.catch((e) => {
    wbAccessKeyTask = null
    throw e
  })
  return wbAccessKeyTask
}

let wbPrefsQueue = Promise.resolve()
function wbSavePrefs(patch) {
  const task = wbPrefsQueue.then(() => wbSavePrefsInner(patch))
  wbPrefsQueue = task.catch(() => {})
  return task
}
async function wbSavePrefsInner(patch) {
  const raw = await wbStoreGet(WB_PREFS_KEY, {}, true)
  const current = wbNormalizePrefs(raw)
  const resolved = typeof patch === 'function' ? await patch(current) : patch
  if (!resolved) return current
  const next = wbNormalizePrefs(Object.assign({}, current, resolved || {}, {
    models: Object.assign({}, current.models, resolved && resolved.models ? resolved.models : {}),
  }))
  // Change only the requested fields. Never normalize retired preferences
  // back into storage, even on the first edit after an upgrade.
  const saved = { ...raw }
  for (const key of Object.keys(resolved || {})) {
    saved[key] = ['models', 'access'].includes(key) ? { ...raw[key], ...next[key] } : next[key]
  }
  if (resolved?.routing) {
    const accounts = { ...raw.routing?.accounts }
    for (const [id, row] of Object.entries(next.routing.accounts)) {
      const previous = { ...accounts[id] }
      for (const k of ['autoDisabled', 'autoDisabledAt', 'autoDisabledReason']) delete previous[k]
      accounts[id] = { ...previous, ...row }
    }
    saved.routing = { ...raw.routing, ...next.routing, accounts }
  }
  if (!await wbStoreSet(WB_PREFS_KEY, saved)) throw wbErr('无法保存设置，请重试')
  wbAccessKeyCache = next.access.key || ''
  return next
}

/** Saves the LAN access block ({ lan, key }) and clears the generation cache so the new key applies at once. */
async function wbSaveAccess(patch) {
  const next = await wbSavePrefs((current) => ({ access: Object.assign({}, current.access, patch || {}) }))
  wbAccessKeyTask = Promise.resolve(next.access.key)
  return next
}

/** The plugin's preferences, read from its own storage (edited in the WorkBuddy panel). */
async function wbReadSettings() {
  const prefs = await wbLoadPrefs()
  return Object.assign({}, prefs, {
    checkinTimes: wbParseTimes(prefs.checkinTime),
  })
}

/** The relay base URL for a build, or '' when the listener is not up. */
function wbRelayBaseUrl(site) {
  const full = String(wbForwardUrl || '')
  const m = /^https?:\/\/([^/]+)(\/.*)$/.exec(full)
  if (!m) return ''
  return 'http://' + m[1] + m[2].replace(/\/+$/, '') + '/v1/' + (site.ai ? 'intl' : 'cn')
}

function wbPlaceholderModels(kind) {
  if (kind === 'no-model') return [{ id: WB_MODEL_PLACEHOLDER_NONE, name: '未选择模型（在 WorkBuddy 面板勾选）', contextWindow: 128000 }]
  if (kind === 'error') return [{ id: WB_MODEL_PLACEHOLDER_ERROR, name: '模型目录读取失败（在 WorkBuddy 面板重试）', contextWindow: 128000 }]
  return [{ id: WB_MODEL_PLACEHOLDER_LOGIN, name: '请先在 WorkBuddy 面板登录', contextWindow: 128000 }]
}

// Cache membership uses the site and local login generation. A refresh keeps
// the same scope. A new browser login, even on the same card, starts a new one.
function wbCatalogScope(accounts, site) {
  return JSON.stringify([site, ...accounts.filter(a => a.site === site && wbCanAuthorize(a)).map(a => [a.id, a.createdAt || 0, a.loginAt || 0])])
}

// Do not put a UID, tenant identifier or credential into the provider cache.
// Even a restored card with a reused local ID must prove the same ownership.
async function wbCatalogOwners(accounts) {
  if (!accounts.length) return ''
  const digest = await kettu.call('crypto.sha256', { data: JSON.stringify(accounts.map(wbLoginKey)) })
  if (!/^[a-f0-9]{64}$/i.test(digest?.hex)) throw wbErr('无法核对目录归属')
  return digest.hex
}

// A cache belongs to the full login, even if an older installation reused a
// local ID and timestamp. Keep the raw identity out of the persisted records.
const wbOwnerHashes = new Map()
async function wbCatalogOwner(account) {
  const key = wbLoginKey(account)
  if (!wbOwnerHashes.has(key)) {
    wbOwnerHashes.set(key, await wbCatalogOwners([account]))
    if (wbOwnerHashes.size > 512) wbOwnerHashes.delete(wbOwnerHashes.keys().next().value)
  }
  return wbOwnerHashes.get(key)
}

async function wbScopedProviders(saved, accounts) {
  const state = {}
  for (const site of WB_SITE_IDS) {
    const record = saved?.[site]
    if (!record || record.scope !== wbCatalogScope(accounts, site)) continue
    const usable = accounts.filter(a => a.site === site && wbCanAuthorize(a))
    if (record.owners === await wbCatalogOwners(usable)) state[site] = record
  }
  return state
}

function wbCatalogReadError(e) {
  if (e.authChanged) return '授权已变化，请重新读取目录'
  if (e.renewalFailed) return '账号续期未完成，无法读取目录'
  if (e.network) return '目录网络请求失败'
  if (e.notSent || !e.status) return '本机读取目录异常'
  const http = e.upstreamStatus || e.status
  const status = Number.isInteger(http) && http >= 100 && http <= 599 ? 'HTTP ' + http : ''
  const code = Number.isSafeInteger(e.code) && e.code ? 'code ' + e.code : e.businessError ? '业务码异常' : ''
  const reason = e.redirect ? '目录请求被重定向，已停止' : e.signInGone ? '登录已失效' : e.verification ? '需要官方设备验证' :
    e.catalogAuthRefusal || e.code === 401 ? '目录鉴权失败' : http === 403 || e.code === 403 || e.restricted ? '账号无目录权限' :
    e.catalogFormat ? e.message : e.catalogFailure || e.businessError ? '目录业务失败' : '目录请求失败'
  const detail = [status, code].filter(Boolean).join('，')
  return reason + (detail ? '（' + detail + '）' : '')
}

function wbMergeModelRows(rows, incoming) {
  for (const m of incoming) {
    const prior = rows.get(m.id)
    if (!prior) {
      if (rows.size < 200) rows.set(m.id, { ...m })
      continue
    }
    for (const key of ['supportsImages', 'supportsToolCall', 'supportsReasoning', 'images', 'reasoning']) {
      if (m[key] === true) prior[key] = true
    }
    for (const key of ['contextWindow', 'maxOutputTokens']) if (m[key] > (prior[key] || 0)) prior[key] = m[key]
  }
}

function wbProviderFingerprint(settings) {
  return JSON.stringify([
    settings.registerProviders,
    settings.models.workbuddy || 'all',
    settings.models['workbuddy-ai'] || 'all',
    wbForwardUrl || 'no-relay',
  ])
}

/**
 * Registers, updates or removes the two WorkBuddy providers.
 * opts: { settings, refreshCatalog }
 */
async function wbSyncProviders(opts) {
  const options = opts || {}
  const settings = options.settings || (await wbReadSettings())
  const state = (await wbStoreGet(WB_PROVIDER_STATE_KEY, null)) || {}
  const accounts = await wbListAccounts(true)
  const now = Date.now()
  const result = {}, scopes = {}
  // options.refreshSite limits an explicit catalogue refresh to one build ('' or missing = both).
  const refreshSite = options.refreshCatalog ? String(options.refreshSite || '') : ''
  for (const siteId of WB_SITE_IDS) {
    const site = WB_SITES[siteId]
    let usable = accounts.filter(a => a.site === siteId && wbCanAuthorize(a))
    const scope = wbCatalogScope(usable, siteId)
    const owners = await wbCatalogOwners(usable)
    scopes[siteId] = { scope, owners }
    const saved = state[siteId] || {}
    const record = saved.scope === scope && saved.owners === owners ? saved : { registered: saved.registered }
    if (options.loginId && siteId === refreshSite && (!settings.registerProviders || wbForwardBlocked() || !wbRelayBaseUrl(site))) {
      const account = usable.find(a => a.id === options.loginId)
      if (account) await wbModelCatalogAll(account).catch(() => {})
    }
    if (!settings.registerProviders) {
      if (record.registered) {
        try {
          await kettu.call('providers.unregister', site.providerId)
        } catch (e) {
          console.error('providers.unregister ' + site.providerId + ' failed')
        }
      }
      result[siteId] = {
        registered: false,
        baseUrl: wbRelayBaseUrl(site),
        updatedAt: now,
        models: 0,
        catalogAt: record.catalogAt || 0,
        lastError: '',
        source: '',
        placeholder: '',
        hasAccounts: false,
        catalog: record.catalog || null,
      }
      continue
    }
    if (typeof wbForwardBlocked === 'function' && wbForwardBlocked()) {
      if (record.registered) {
        try {
          await kettu.call('providers.unregister', site.providerId)
        } catch (e) {}
      }
      result[siteId] = Object.assign({}, record, {
        registered: false,
        baseUrl: wbRelayBaseUrl(site),
        updatedAt: now,
        lastError: wbForwardConflictText(),
        needsRelayOrigin: false,
        relayConflict: true,
      })
      continue
    }
    const baseUrl = wbRelayBaseUrl(site)
    if (!baseUrl) {
      result[siteId] = Object.assign({}, record, { updatedAt: now, lastError: '本机转发监听尚未启动' })
      continue
    }
    // Merge the real models available to different logins. Keep a stale list
    // on transport errors only within its original authorization scope.
    let catalog = usable.length && Array.isArray(record.catalog?.models) ? record.catalog : null
    const due = !record.catalogAttemptAt || now - (record.catalogAttemptAt || 0) >= WB_CATALOG_TTL_MS
    const wantRefresh = due || (options.refreshCatalog === true && (!refreshSite || refreshSite === siteId))
    let catalogError = ''
    let attempted = false
    let stale = false
    if (usable.length && wantRefresh) {
      attempted = true
      const models = new Map(), media = new Map(), fresh = new Map()
      for (const acc of usable) {
        try {
          const full = await wbModelCatalogAll(acc)
          if (full.catalogError) {
            catalog = null
            catalogError = full.catalogError
          }
          fresh.set(acc, full)
        } catch (e) {
          // Only a transient transport/server failure can preserve a prior
          // catalogue. An explicit denial, redirect or empty list invalidates it.
          if ((!e.network && !(e.status >= 500)) || e.redirect || e.renewalFailed || e.restricted || e.catalogAuthRefusal) catalog = null
          catalogError = wbCatalogReadError(e)
        }
      }
      const current = await wbListAccounts(true)
      const remaining = usable.filter(a => current.some(b => wbSameLogin(a, b) && wbCanAuthorize(b)))
      if (remaining.length !== usable.length) {
        usable = remaining
        scopes[siteId] = { scope: wbCatalogScope(usable, siteId), owners: await wbCatalogOwners(usable) }
        catalog = null
        if (!catalogError) catalogError = '授权已变化，请重新读取目录'
      }
      for (const a of usable) {
        const full = fresh.get(a)
        if (!full) continue
        wbMergeModelRows(models, full.rows)
        for (const row of full.media) if (!media.has(row.id)) media.set(row.id, row)
      }
      if (models.size || media.size) {
        catalog = { models: wbFinishCatalog([...models.values()]), media: [...media.values()], at: now }
      } else if (!catalogError) catalogError = '未返回聊天模型目录'
      else stale = !!catalog?.models?.length
    } else if (usable.length && record.catalogError) {
      catalogError = String(record.catalogError)
      stale = record.catalogStale === true
    }
    const available = usable.length && catalog && catalog.models && catalog.models.length ? catalog.models : []
    const selection = settings.models[siteId]
    const picked = selection === null ? available : available.filter((m) => selection.indexOf(m.id) >= 0)
    let chosen = picked.map(wbProviderModelOf)
    let placeholder = ''
    if (!usable.length) {
      chosen = wbPlaceholderModels('login')
      placeholder = 'login'
    } else if (!available.length) {
      // No real catalogue yet (failed read, empty config, or no account reached it):
      // never write a made-up model list; Kettu still needs at least one model.
      chosen = wbPlaceholderModels('error')
      placeholder = 'error'
    } else if (!chosen.length) {
      chosen = wbPlaceholderModels('no-model')
      placeholder = 'no-model'
    }
    const payload = {
      id: site.providerId,
      name: site.providerName,
      protocol: 'chat',
      baseUrl: baseUrl,
      models: chosen,
    }
    const catalogAt = catalog ? catalog.at || 0 : 0
    const catalogAttemptAt = attempted ? now : usable.length ? record.catalogAttemptAt || 0 : 0
    const partial = !!catalogError && !stale && available.length > 0
    const errorText = partial ? '部分账号未返回聊天目录，已保留其他账号的结果' :
      catalogError ? (stale ? '模型目录读取失败，正显示上次读取的目录：' + catalogError : '模型目录读取失败：' + catalogError) :
      placeholder === 'no-model' ? (selection?.length ? '已勾选的模型不在当前目录中' : '未勾选聊天模型') : ''
    try {
      if (record.registered) {
        try {
          await kettu.call('providers.update', payload)
        } catch (e) {
          // The provider may be gone on the Kettu side; register it again.
          await kettu.call('providers.register', payload)
        }
      } else await kettu.call('providers.register', payload)
      result[siteId] = {
        registered: true,
        baseUrl: baseUrl,
        viaRelay: true,
        updatedAt: now,
        models: placeholder || stale ? 0 : chosen.length,
        source: !placeholder && catalog && catalog.models && catalog.models.length ? 'catalog' : '',
        placeholder: placeholder,
        hasAccounts: usable.length > 0,
        available: available,
        availableAt: catalogAt,
        selected: selection,
        catalogAt: catalogAt,
        catalogAttemptAt: catalogAttemptAt,
        catalogError: catalogError,
        catalogStale: stale,
        catalog: catalog,
        lastError: errorText,
        needsRelayOrigin: false,
        relayConflict: false,
      }
    } catch (e) {
      const originRejected = /private network|network\.custom|url setting|not among the domains/i.test(e.message || '')
      result[siteId] = Object.assign({}, record, {
        registered: false,
        baseUrl: baseUrl,
        updatedAt: now,
        available: available,
        availableAt: catalogAt,
        hasAccounts: usable.length > 0,
        catalogAt: catalogAt,
        catalogAttemptAt: catalogAttemptAt,
        catalogError: catalogError,
        catalogStale: stale,
        catalog: catalog,
        lastError: originRejected ? '模型供应商转发地址未被 Kettu 允许：请在插件设置中保存回环地址' : '模型供应商注册失败，请重试',
        needsRelayOrigin: originRejected,
        relayConflict: false,
      })
    }
  }
  const next = { __init: true, fingerprint: wbProviderFingerprint(settings), updatedAt: now }
  for (const siteId of WB_SITE_IDS) next[siteId] = { ...result[siteId], ...scopes[siteId] }
  await wbStoreSet(WB_PROVIDER_STATE_KEY, next)
  return next
}

/** Reconciles providers with the current preferences when something changed, the catalogue TTL came due, or when forced. */
let wbProviderQueue = Promise.resolve()
function wbEnsureProviders(refreshCatalog, refreshSite, loginId) {
  const task = wbProviderQueue.then(() => wbReconcileProviders(refreshCatalog, refreshSite, loginId))
  wbProviderQueue = task.catch(() => {})
  return task
}

async function wbReconcileProviders(refreshCatalog, refreshSite, loginId) {
  const settings = await wbReadSettings()
  const state = (await wbStoreGet(WB_PROVIDER_STATE_KEY, null)) || {}
  const fingerprint = wbProviderFingerprint(settings)
  let need = refreshCatalog === true || !state.__init || state.fingerprint !== fingerprint
  let refreshNow = refreshCatalog === true
  const accounts = need ? null : await wbListAccounts()
  const now = Date.now()
  if (!need && refreshCatalog !== true) {
    for (const siteId of WB_SITE_IDS) {
      const record = state[siteId]
      if (!settings.registerProviders) continue
      if (!record) {
        need = true
        continue
      }
      // A signed-in account appeared or expired: the model list must follow.
      const usable = accounts.filter(a => a.site === siteId && wbCanAuthorize(a))
      const hasAccounts = usable.length > 0
      if (record.scope !== wbCatalogScope(accounts, siteId) || !!record.hasAccounts !== hasAccounts || record.owners !== await wbCatalogOwners(usable)) {
        need = true
        // A new signed-in account reads the catalogue once right away.
        if (hasAccounts) refreshNow = true
      }
      // Every 60 minutes the catalogue is read again (measured from the last attempt,
      // so a failed read is retried on the same schedule, not once per wake).
      if (hasAccounts && record && (!record.catalogAttemptAt || now - (record.catalogAttemptAt || 0) >= WB_CATALOG_TTL_MS)) need = true
      // A selection saved before the catalogue carried developer/rate metadata is rebuilt once.
      if (record && Array.isArray(record.available) && record.available.some((m) => m && m.dev === undefined)) need = true
      // A failed registration (e.g. relay_origin not confirmed yet) is retried on the next
      // settings change, login, account change or explicit "sync" — not on every background tick.
    }
  }
  if (!need) return state
  try {
    return await wbSyncProviders({ loginId, settings, refreshCatalog: refreshNow, refreshSite: refreshSite || '' })
  } catch (e) {
    console.error('provider sync failed')
    return state
  }
}

function wbProviderPublic(state, settings, now, accounts) {
  const at = now === undefined ? Date.now() : now
  const out = {}
  for (const siteId of WB_SITE_IDS) {
    const site = WB_SITES[siteId]
    const saved = (state && state[siteId]) || {}
    const record = !accounts || saved.scope === wbCatalogScope(accounts, siteId) ? saved : {}
    out[siteId] = {
      site: siteId,
      name: site.providerName,
      id: site.providerId,
      baseUrl: site.chatBase,
      enabled: !!settings.registerProviders,
      registered: !!record.registered,
      viaRelay: !!(record && record.viaRelay),
      placeholder: record.placeholder || '',
      hasAccounts: !!record.hasAccounts,
      models: record.catalogStale || !record.registered || record.placeholder ? 0 : Number(record.models) || 0,
      catalogPartial: !!record.catalogError && !record.catalogStale && !!record.available?.length,
      available: Array.isArray(record.available) ? record.available.map((row) => wbModelOption(row, at)).filter(Boolean) : [],
      availableAt: Number(record.availableAt !== undefined ? record.availableAt : record.catalogAt) || 0,
      selected: settings.models[siteId],
      source: record.source || '',
      catalogAt: Number(record.catalogAt) || 0,
      catalogAttemptAt: Number(record.catalogAttemptAt) || 0,
      catalogError: record.catalogError ? String(record.catalogError) : '',
      catalogStale: !!record.catalogStale,
      catalogTtlMinutes: Math.round(WB_CATALOG_TTL_MS / 60000),
      updatedAt: Number(record.updatedAt) || 0,
      lastError: record.lastError ? String(record.lastError) : '',
      needsRelayOrigin: !!record.needsRelayOrigin,
      relayConflict: !!record.relayConflict,
      // Non-chat capabilities of the same /v3/config catalogue: image/video models and fixed TTS/ASR/embedding services.
      media: Array.isArray(record.catalog && record.catalog.media) ? record.catalog.media.slice(0, 60) : [],
      services: wbSpeechCatalogRows(siteId),
      // The build tag for the two non-chat model cards (China / International).
      siteTitle: site.ai ? 'WorkBuddy AI 国际版' : 'WorkBuddy 国内版',
      siteTitleZh: site.nameZh,
    }
  }
  return out
}
