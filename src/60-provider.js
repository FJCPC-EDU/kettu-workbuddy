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
// Read model metadata from the verified CLI login. A failed attempt is
// retried on the same schedule, never once per background wake.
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

async function wbLoadPrefs() {
  const saved = await wbStoreGet(WB_PREFS_KEY, null)
  const prefs = wbNormalizePrefs(saved)
  if (prefs.access.key) wbAccessKeyCache = prefs.access.key
  return prefs
}

/** Generates the default user relay key once when none is stored (persisted in prefs.access.key). */
let wbAccessKeyTask = null
function wbEnsureAccessKey() {
  if (wbAccessKeyTask) return wbAccessKeyTask
  wbAccessKeyTask = (async () => {
    const saved = await wbStoreGet(WB_PREFS_KEY, null)
    const raw = saved && typeof saved === 'object' && !Array.isArray(saved) ? Object.assign({}, saved) : {}
    const current = wbAccessPrefs(raw.access)
    if (current.key) {
      wbAccessKeyCache = current.key
      return current.key
    }
    const key = await wbAccessKeyGenerate()
    // Keep the stored prefs object as it is apart from the new access key (no default rewrite).
    raw.access = Object.assign({}, current, { key: key })
    await wbStoreSet(WB_PREFS_KEY, raw)
    wbAccessKeyCache = key
    return key
  })().catch((e) => {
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
  const current = await wbLoadPrefs()
  const resolved = typeof patch === 'function' ? patch(current) : patch
  const next = wbNormalizePrefs(Object.assign({}, current, resolved || {}, {
    models: Object.assign({}, current.models, resolved && resolved.models ? resolved.models : {}),
  }))
  if (!await wbStoreSet(WB_PREFS_KEY, next)) throw wbErr('无法保存设置，请重试')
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
  if (kind === 'no-model') return [{ id: WB_MODEL_PLACEHOLDER_NONE, name: '请在 CodeBuddy 面板选择模型', contextWindow: 128000 }]
  if (kind === 'error') return [{ id: WB_MODEL_PLACEHOLDER_ERROR, name: '请在 CodeBuddy 面板重试读取模型目录', contextWindow: 128000 }]
  return [{ id: WB_MODEL_PLACEHOLDER_LOGIN, name: '请在账号页登录 CodeBuddy', contextWindow: 128000 }]
}

// Account-specific CLI catalogues live beside routing data and are valid only
// for the exact login revision. Never reuse an older /v3/config cache.
const wbCliCatalogReads = new Map()

async function wbCodeBuddyPool(settings) {
  const [{ accounts }, grants] = await Promise.all([wbCliAccountRows(), wbCliGrants()])
  return wbCliPool(accounts, grants).filter(({ account }) => wbCliRouteEnabled(settings.routing, account.id))
}

function wbCliCatalogRows(models) {
  const rows = new Map()
  const tokens = n => Number.isSafeInteger(n) && n > 0 && n <= 1000000000 ? n : 0
  for (const m of Array.isArray(models) ? models.slice(0, 200) : []) {
    if (typeof m?.id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(m.id) || !wbChatModelLike(m.id) || m.disabled === true) continue
    const name = typeof m.name === 'string' && /^[\p{L}\p{N} ._+()（）/-]{1,96}$/u.test(m.name) ? m.name.trim() : ''
    const row = wbCatalogRow({ id: m.id, name: name || m.id, contextWindow: tokens(m.maxInputTokens), maxOutputTokens: tokens(m.maxOutputTokens),
      reasoning: m.supportsReasoning === true, images: m.supportsImages === true, rate: wbCreditsRate(String(m.credits ?? '').replace(/^×/, 'x')) })
    for (const key of ['supportsImages', 'supportsToolCall', 'supportsReasoning']) {
      if (typeof m[key] === 'boolean') row[key] = m[key]
    }
    if (!(row.title.toLowerCase() in Object.prototype)) rows.set(row.id, row)
  }
  return [...rows.values()]
}

async function wbCliReadCatalog(binding) {
  const { id, revision, uid, site } = binding
  const key = await wbRandomHex(32)
  // Do not compete with a chat for the same login, or ever send a prompt to
  // learn the catalogue. A chat already checks its own model at cliOpen.
  if ([...wbCliSlots.values()].some(slot => slot.id === id)) throw wbCliError('busy')
  let response
  try {
    response = await wbCliCall('cliCatalog', { key, uid, site, ...wbCliProfile(binding) }, 18000)
  } catch (e) {
    if (e.cliCode === 'timeout') wbCliCancel(key)
    if (e.cliCode === 'login' || e.cliCode === 'mismatch') wbCliStatus.set(revision, e.cliCode)
    throw e
  }
  await wbCliVerify(binding)
  const models = wbCliCatalogRows(response.models)
  if (!models.length) throw wbCliError('model')
  const result = { cliRevision: revision, models, at: Date.now() }
  wbCliStatus.set(revision, 'verified')
  await wbRouteAtomic(async d => {
    d.catalogs[id] = result
    await wbRoutePersist(d)
  })
  return result
}

async function wbCliAccountCatalog(binding, force) {
  const { id, revision } = binding
  const cached = await wbRouteAtomic(d => d.catalogs[id])
  const saved = cached?.cliRevision === revision && Array.isArray(cached.models) ? cached : null
  const lost = () => ['login', 'mismatch'].includes(wbCliStatus.get(revision))
  if (!force && saved && !lost() && Date.now() - saved.at < WB_CATALOG_TTL_MS) return saved
  if (!wbCliCatalogReads.has(revision)) {
    const read = wbCliReadCatalog(binding).finally(() => wbCliCatalogReads.delete(revision))
    wbCliCatalogReads.set(revision, read)
  }
  try { return await wbCliCatalogReads.get(revision) }
  catch (e) {
    const fallback = !lost() && e.cliCode !== 'changed' && saved
    return { models: fallback?.models || [], at: fallback?.at || 0, error: wbCliError(e.cliCode).message }
  }
}

async function wbCodeBuddyCatalog(pool, force) {
  // Leave at least one of the companion's three process slots free for chat.
  const catalogs = []
  for (let i = 0; i < pool.length; i += 2) {
    catalogs.push(...await Promise.all(pool.slice(i, i + 2).map(({ binding }) => wbCliAccountCatalog(binding, force))))
  }
  const byId = new Map()
  let at = 0, error = ''
  for (const catalog of catalogs) {
    if (catalog.error && !error) error = catalog.error
    if (catalog.at && (!at || catalog.at < at)) at = catalog.at
    for (const m of catalog.models) {
      const row = byId.get(m.id)
      if (!row) {
        if (byId.size < 200) byId.set(m.id, { ...m })
        continue
      }
      // Advertise the union. Selection still checks the chosen account's row.
      for (const key of ['supportsImages', 'supportsToolCall', 'supportsReasoning', 'images', 'reasoning']) {
        if (m[key] === true) row[key] = true
      }
      for (const key of ['contextWindow', 'maxOutputTokens']) if (m[key] > (row[key] || 0)) row[key] = m[key]
    }
  }
  return { models: wbFinishCatalog([...byId.values()]), at, error }
}

function wbCliModelOption(row, at) {
  const option = wbModelOption(row, at)
  if (!option) return null
  for (const key of ['supportsImages', 'supportsToolCall', 'supportsReasoning', 'maxOutputTokens']) {
    if (row[key] !== undefined) option[key] = row[key]
  }
  return option
}

function wbCliProviderModel(row) {
  const model = wbProviderModelOf(row)
  // Kettu's ProviderModelInput has a reasoning switch, but no image/tool
  // switches. Show those two capabilities in its model picker as well.
  const labels = []
  if (row.supportsImages) labels.push('图片')
  if (row.supportsToolCall) labels.push('工具')
  if (labels.length) model.name += ' · ' + labels.join(' / ')
  return model
}

function wbProviderFingerprint(settings, pool) {
  return JSON.stringify([
    'codebuddy', settings.registerProviders, settings.models.workbuddy || 'all',
    wbForwardUrl || 'no-relay', pool.map(({ binding }) => binding.revision),
  ])
}

async function wbSyncProviders(opts) {
  const options = opts || {}
  const settings = options.settings || (await wbReadSettings())
  const state = (await wbStoreGet(WB_PROVIDER_STATE_KEY, {})) || {}
  const pool = options.pool || await wbCodeBuddyPool(settings)
  const now = Date.now()
  const result = {}
  // options.refreshSite limits an explicit catalogue refresh to one build ('' or missing = both).
  const refreshSite = options.refreshCatalog ? String(options.refreshSite || '') : ''
  for (const siteId of WB_SITE_IDS) {
    const site = WB_SITES[siteId]
    const prev = state[siteId] || {}
    const record = prev.codebuddy ? prev : { codebuddy: true, registered: !!prev.registered }
    // Do not introduce an international provider for a domestic CLI. Retain an
    // existing registration as a non-routable placeholder under its old ID.
    if (!settings.registerProviders || (site.ai && !record.registered)) {
      if (record.registered) {
        try {
          await kettu.call('providers.unregister', site.providerId)
        } catch (e) {
          console.error('providers.unregister ' + site.providerId + ': ' + (e && e.message))
        }
      }
      result[siteId] = {
        codebuddy: true,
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
    const usable = site.ai ? [] : pool
    const wantRefresh = options.refreshCatalog === true && (!refreshSite || refreshSite === siteId)
    const read = await wbCodeBuddyCatalog(usable, wantRefresh)
    const catalog = read.models.length ? { models: read.models, at: read.at } : null
    const catalogError = read.error
    const available = read.models
    const selection = settings.models[siteId]
    const picked = selection === null ? available : available.filter((m) => selection.indexOf(m.id) >= 0)
    let chosen = picked.map(wbCliProviderModel)
    let placeholder = ''
    if (!usable.length) {
      chosen = wbPlaceholderModels('login')
      if (site.ai) chosen[0].name = '本机 CodeBuddy 仅支持国内个人账号'
      placeholder = 'login'
    } else if (!available.length) {
      // No real catalogue yet (failed read, empty config, or no account reached it):
      // never write a made-up model list; Kettu still needs at least one model.
      chosen = wbPlaceholderModels(catalogError ? 'error' : 'no-model')
      placeholder = catalogError ? 'error' : 'no-model'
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
    const catalogAttemptAt = usable.length ? now : 0
    const errorText = catalogError ? 'CodeBuddy 模型目录未完全更新。' + catalogError : ''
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
        codebuddy: true,
        registered: true,
        baseUrl: baseUrl,
        viaRelay: true,
        updatedAt: now,
        models: placeholder ? 0 : chosen.length,
        source: !placeholder && catalog && catalog.models && catalog.models.length ? 'catalog' : '',
        placeholder: placeholder,
        hasAccounts: usable.length > 0,
        available: available,
        availableAt: catalogAt,
        selected: selection,
        catalogAt: catalogAt,
        catalogAttemptAt: catalogAttemptAt,
        catalogError: catalogError,
        catalog: catalog,
        lastError: errorText,
        needsRelayOrigin: false,
        relayConflict: false,
        keyOnly: false,
      }
    } catch (e) {
      const message = wbScrubText(e.message || String(e), null)
      const originRejected = /private network|network\.custom|url setting|not among the domains/i.test(message)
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
        catalog: catalog,
        lastError: originRejected ? '模型供应商转发地址未被 Kettu 允许：' + message : message,
        needsRelayOrigin: originRejected,
        relayConflict: false,
      })
    }
  }
  const next = { __init: true, fingerprint: wbProviderFingerprint(settings, pool), updatedAt: now }
  for (const siteId of WB_SITE_IDS) next[siteId] = result[siteId]
  await wbStoreSet(WB_PROVIDER_STATE_KEY, next)
  return next
}

// A late refresh must not overwrite another login's selected models. Serialize
// registration and always take the settings / grant snapshot inside the queue.
let wbProviderQueue = Promise.resolve()
let wbCodeBuddyRecovered = false
function wbEnsureProviders(refreshCatalog, refreshSite) {
  const task = wbProviderQueue.then(async () => {
    if (!wbCodeBuddyRecovered) {
      await wbAccountWrite(wbCodeBuddyRecover).catch(() => {})
      wbCodeBuddyRecovered = true
    }
    const settings = await wbReadSettings()
    const state = await wbStoreGet(WB_PROVIDER_STATE_KEY, {})
    const pool = settings.registerProviders ? await wbCodeBuddyPool(settings) : []
    const due = pool.length && (!state.workbuddy?.catalogAttemptAt || Date.now() - state.workbuddy.catalogAttemptAt >= WB_CATALOG_TTL_MS)
    if (!refreshCatalog && !due && state.fingerprint === wbProviderFingerprint(settings, pool)) return state
    return wbSyncProviders({ settings, pool, refreshCatalog, refreshSite })
  })
  wbProviderQueue = task.catch(() => {})
  return task
}

function wbProviderPublic(state, settings, now) {
  const at = now === undefined ? Date.now() : now
  const out = {}
  for (const siteId of WB_SITE_IDS) {
    const site = WB_SITES[siteId]
    const record = state?.[siteId]?.codebuddy ? state[siteId] : {}
    out[siteId] = {
      site: siteId,
      name: site.providerName,
      id: site.providerId,
      baseUrl: record.baseUrl ? '<relay>/v1/' + (site.ai ? 'intl' : 'cn') : '',
      enabled: !!settings.registerProviders && !site.ai,
      registered: !!record.registered,
      viaRelay: !!(record && record.viaRelay),
      placeholder: record.placeholder || '',
      hasAccounts: !!record.hasAccounts,
      models: Number(record.models) || 0,
      available: Array.isArray(record.available) ? record.available.map(row => wbCliModelOption(row, at)).filter(Boolean) : [],
      availableAt: Number(record.availableAt !== undefined ? record.availableAt : record.catalogAt) || 0,
      selected: settings.models[siteId],
      source: record.source || '',
      catalogAt: Number(record.catalogAt) || 0,
      catalogAttemptAt: Number(record.catalogAttemptAt) || 0,
      catalogError: record.catalogError ? String(record.catalogError) : '',
      catalogStale: !!(record.catalogError && record.catalog && Array.isArray(record.catalog.models) && record.catalog.models.length),
      catalogTtlMinutes: Math.round(WB_CATALOG_TTL_MS / 60000),
      updatedAt: Number(record.updatedAt) || 0,
      lastError: record.lastError ? String(record.lastError) : '',
      needsRelayOrigin: !!record.needsRelayOrigin,
      relayConflict: !!record.relayConflict,
      keyOnly: !!record.keyOnly,
      media: [],
      services: [],
      siteTitle: site.ai ? 'WorkBuddy AI 国际版' : 'WorkBuddy 国内版',
      siteTitleZh: site.nameZh,
    }
  }
  return out
}
