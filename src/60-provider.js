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
  prefs.autoTravel = src.autoTravel !== false
  prefs.autoCheckin = src.autoCheckin === undefined ? WB_PREFS_DEFAULT.autoCheckin : src.autoCheckin === true
  prefs.notify = src.notify === undefined ? WB_PREFS_DEFAULT.notify : src.notify === true
  prefs.registerProviders = src.registerProviders === undefined ? WB_PREFS_DEFAULT.registerProviders : src.registerProviders === true
  prefs.statusbarPin = src.statusbarPin === undefined ? WB_PREFS_DEFAULT.statusbarPin : src.statusbarPin === true
  prefs.loginWarmupMinutes = wbLoginWarmupMinutesOf(src.loginWarmupMinutes === undefined ? WB_PREFS_DEFAULT.loginWarmupMinutes : src.loginWarmupMinutes)
  // How many recent live rows to keep (50–2000, default 200); applied at once by live.limit / prefs.save.
  prefs.liveLimit = wbLiveLimitOf(src.liveLimit === undefined ? WB_PREFS_DEFAULT.liveLimit : src.liveLimit)
  prefs.media = { models: !(src.media && src.media.models === false) }
  if (typeof src.checkinTime === 'string') prefs.checkinTime = wbParseTimes(src.checkinTime).join(',')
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
  if (kind === 'no-model') return [{ id: WB_MODEL_PLACEHOLDER_NONE, name: '未选择模型（在 WorkBuddy 面板勾选）', contextWindow: 128000 }]
  if (kind === 'error') return [{ id: WB_MODEL_PLACEHOLDER_ERROR, name: '模型目录读取失败（在 WorkBuddy 面板重试）', contextWindow: 128000 }]
  return [{ id: WB_MODEL_PLACEHOLDER_LOGIN, name: '请先在 WorkBuddy 面板登录', contextWindow: 128000 }]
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
  const accounts = await wbListAccounts()
  const now = Date.now()
  const result = {}
  // options.refreshSite limits an explicit catalogue refresh to one build ('' or missing = both).
  const refreshSite = options.refreshCatalog ? String(options.refreshSite || '') : ''
  for (const siteId of WB_SITE_IDS) {
    const site = WB_SITES[siteId]
    const record = Object.assign({}, state[siteId] || {})
    if (!settings.registerProviders) {
      if (record.registered) {
        try {
          await kettu.call('providers.unregister', site.providerId)
        } catch (e) {
          console.error('providers.unregister ' + site.providerId + ': ' + (e && e.message))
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
    const usable = accounts.filter((a) => a.site === siteId && !a.expired)
    // Model catalogue: only what a signed-in account really returned from /v3/config.
    // There is no built-in fallback list. When a refresh is due (explicit, missing, or
    // older than WB_CATALOG_TTL_MS since the last attempt) it is read now; a failed read
    // keeps the last real catalogue marked with the error, and is retried after the TTL.
    // API-key accounts can read it only with ck_/pt_ keys.
    const catalogAccounts = usable.filter(wbCatalogCapable)
    let catalog =
      catalogAccounts.length && record.catalog && Array.isArray(record.catalog.models) && record.catalog.models.every((m) => m && m.dev !== undefined)
        ? record.catalog
        : null
    const due = !record.catalogAttemptAt || now - (record.catalogAttemptAt || 0) >= WB_CATALOG_TTL_MS
    const wantRefresh = due || (options.refreshCatalog === true && (!refreshSite || refreshSite === siteId))
    let catalogError = ''
    let attempted = false
    if (catalogAccounts.length && wantRefresh) {
      attempted = true
      const personal = catalogAccounts.filter((a) => !a.enterpriseId).concat(catalogAccounts.filter((a) => a.enterpriseId))
      let got = null
      for (const acc of personal) {
        try {
          const full = await wbModelCatalogAll(acc)
          if (full.rows.length || full.media.length) {
            got = { models: full.rows, media: full.media, capAliases: full.capAliases || [], at: now }
            break
          }
        } catch (e) {
          catalogError = wbScrubText(e.message || String(e), acc)
        }
      }
      if (got) {
        catalog = got
        catalogError = ''
      } else if (!catalogError) catalogError = '账号的 /v3/config 没有返回可用的模型目录'
    } else if (usable.length && !catalogAccounts.length) {
      catalogError = ''
    } else if (usable.length && record.catalogError) {
      catalogError = String(record.catalogError)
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
    const catalogAttemptAt = attempted ? now : usable.length ? record.catalogAttemptAt || 0 : 0
    const errorText = catalogError ? (catalog ? '模型目录读取失败，正显示上次读取的目录：' + catalogError : '模型目录读取失败：' + catalogError) : ''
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
        keyOnly: !catalogAccounts.length && usable.length > 0,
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
      })    }
  }
  const next = { __init: true, fingerprint: wbProviderFingerprint(settings), updatedAt: now }
  for (const siteId of WB_SITE_IDS) next[siteId] = result[siteId]
  await wbStoreSet(WB_PROVIDER_STATE_KEY, next)
  return next
}

/** Reconciles providers with the current preferences when something changed, the catalogue TTL came due, or when forced. */
async function wbEnsureProviders(refreshCatalog, refreshSite) {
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
      const hasAccounts = accounts ? accounts.some((a) => a.site === siteId && !a.expired) : false
      if (record && !!record.hasAccounts !== hasAccounts) {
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
    return await wbSyncProviders({ settings: settings, refreshCatalog: refreshNow, refreshSite: refreshSite || '' })
  } catch (e) {
    console.error('provider sync failed: ' + (e && e.message))
    return state
  }
}

function wbProviderPublic(state, settings, now) {
  const at = now === undefined ? Date.now() : now
  const out = {}
  for (const siteId of WB_SITE_IDS) {
    const site = WB_SITES[siteId]
    const record = (state && state[siteId]) || {}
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
      models: Number(record.models) || 0,
      available: Array.isArray(record.available) ? record.available.map((row) => wbModelOption(row, at)).filter(Boolean) : [],
      availableAt: Number(record.availableAt !== undefined ? record.availableAt : record.catalogAt) || 0,
      selected: record.selected === null || record.selected === undefined ? null : record.selected,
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
