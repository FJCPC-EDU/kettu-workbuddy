// kettu-workbuddy — registers WorkBuddy as a Kettu model provider through the
// local relay (providers.register).
// Install time: the provider is registered straight away with a placeholder
// model so Kettu already lists WorkBuddy. After a sign-in the real model
// catalogue is written (only the models the user ticked in the panel). All
// options live in plugin storage (`prefs`), edited from the WorkBuddy panel;
// the only plugin-page setting is `relay_origin`, which Kettu requires to allow
// the loopback provider URL.

'use strict'

const WB_PROVIDER_STATE_KEY = 'providers'
const WB_PREFS_KEY = 'prefs'
const WB_CATALOG_TTL_MS = 24 * 3600 * 1000

const WB_PREFS_DEFAULT = {
  autoCheckin: true,
  checkinTime: '09:05',
  autoTasks: false,
  taskTimes: '09:15,21:15',
  skillShare: false,
  buddyAuto: false,
  notify: true,
  registerProviders: true,
  models: { workbuddy: null, 'workbuddy-ai': null },
}

function wbNormalizePrefs(saved) {
  const src = saved && typeof saved === 'object' ? saved : {}
  const prefs = Object.assign({}, WB_PREFS_DEFAULT, {
    models: Object.assign({}, WB_PREFS_DEFAULT.models),
  })
  prefs.autoCheckin = src.autoCheckin === undefined ? WB_PREFS_DEFAULT.autoCheckin : src.autoCheckin === true
  prefs.autoTasks = src.autoTasks === undefined ? WB_PREFS_DEFAULT.autoTasks : src.autoTasks === true
  prefs.skillShare = src.skillShare === undefined ? WB_PREFS_DEFAULT.skillShare : src.skillShare === true
  prefs.buddyAuto = src.buddyAuto === undefined ? WB_PREFS_DEFAULT.buddyAuto : src.buddyAuto === true
  prefs.notify = src.notify === undefined ? WB_PREFS_DEFAULT.notify : src.notify === true
  prefs.registerProviders = src.registerProviders === undefined ? WB_PREFS_DEFAULT.registerProviders : src.registerProviders === true
  if (typeof src.checkinTime === 'string') prefs.checkinTime = src.checkinTime
  if (typeof src.taskTimes === 'string') prefs.taskTimes = src.taskTimes
  const models = src.models && typeof src.models === 'object' ? src.models : {}
  for (const siteId of WB_SITE_IDS) {
    const picked = models[siteId]
    prefs.models[siteId] = Array.isArray(picked) ? picked.filter((x) => typeof x === 'string') : null
  }
  return prefs
}

async function wbLoadPrefs() {
  const saved = await wbStoreGet(WB_PREFS_KEY, null)
  return wbNormalizePrefs(saved)
}

async function wbSavePrefs(patch) {
  const current = await wbLoadPrefs()
  const next = wbNormalizePrefs(Object.assign({}, current, patch || {}, {
    models: Object.assign({}, current.models, patch && patch.models ? patch.models : {}),
  }))
  await wbStoreSet(WB_PREFS_KEY, next)
  return next
}

/** The plugin's preferences, read from its own storage (edited in the WorkBuddy panel). */
async function wbReadSettings() {
  const prefs = await wbLoadPrefs()
  return Object.assign({}, prefs, {
    checkinTimes: wbParseTimes(prefs.checkinTime),
    taskTimesList: wbParseTimes(prefs.taskTimes),
  })
}

function wbStaticProviderModels(site) {
  const rows = site.models.map((row) =>
    wbCatalogRow({
      id: row[0],
      name: row[1],
      contextWindow: row[2],
      maxOutputTokens: row[3] || 0,
      rate: null,
      desc: '',
      isNew: false,
      promos: [],
    }),
  )
  return wbFinishCatalog(rows)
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
    const baseUrl = wbRelayBaseUrl(site)
    if (!baseUrl) {
      result[siteId] = Object.assign({}, record, { updatedAt: now, lastError: '本机转发监听尚未启动' })
      continue
    }
    const usable = accounts.filter((a) => a.site === siteId && !a.expired)
    // Model catalogue: refresh when asked, when missing, when older than a day with an
    // account signed in, or when a stored catalogue predates the metadata columns.
    let catalog =
      record.catalog && Array.isArray(record.catalog.models) && record.catalog.models.length && record.catalog.models.every((m) => m && m.dev !== undefined)
        ? record.catalog
        : null
    const stale = !catalog || now - (catalog.at || 0) > WB_CATALOG_TTL_MS
    let catalogError = ''
    if (usable.length && (options.refreshCatalog || stale)) {
      const personal = usable.filter((a) => !a.enterpriseId).concat(usable.filter((a) => a.enterpriseId))
      for (const acc of personal) {
        try {
          const models = await wbModelCatalog(acc)
          if (models.length) {
            catalog = { models: models, at: now }
            break
          }
        } catch (e) {
          catalogError = wbScrubText(e.message || String(e), acc)
        }
      }
    }
    const available = usable.length
      ? catalog && catalog.models && catalog.models.length
        ? catalog.models
        : wbStaticProviderModels(site)
      : []
    const selection = settings.models[siteId]
    const picked = selection === null ? available : available.filter((m) => selection.indexOf(m.id) >= 0)
    let chosen = picked.map(wbProviderModelOf)
    let placeholder = ''
    if (!usable.length) {
      chosen = wbPlaceholderModels('login')
      placeholder = 'login'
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
        source: placeholder ? '' : catalog && catalog.models && catalog.models.length ? 'catalog' : 'static',
        placeholder: placeholder,
        hasAccounts: usable.length > 0,
        available: available,
        selected: selection,
        catalogAt: catalog ? catalog.at || 0 : 0,
        catalog: catalog,
        lastError: catalogError ? '模型目录读取失败，使用内置列表：' + catalogError : '',
        needsRelayOrigin: false,
      }
    } catch (e) {
      const message = wbScrubText(e.message || String(e), null)
      result[siteId] = Object.assign({}, record, {
        registered: false,
        baseUrl: baseUrl,
        updatedAt: now,
        available: available,
        hasAccounts: usable.length > 0,
        lastError: message,
        needsRelayOrigin: /private network|network\.custom|url setting|not among the domains/i.test(message),
      })
    }
  }
  const next = { __init: true, fingerprint: wbProviderFingerprint(settings), updatedAt: now }
  for (const siteId of WB_SITE_IDS) next[siteId] = result[siteId]
  await wbStoreSet(WB_PROVIDER_STATE_KEY, next)
  return next
}

/** Reconciles providers with the current preferences when something changed (or when forced). */
async function wbEnsureProviders(refreshCatalog) {
  const settings = await wbReadSettings()
  const state = (await wbStoreGet(WB_PROVIDER_STATE_KEY, null)) || {}
  const fingerprint = wbProviderFingerprint(settings)
  let need = refreshCatalog === true || !state.__init || state.fingerprint !== fingerprint
  const accounts = need ? null : await wbListAccounts()
  if (!need && refreshCatalog !== true) {
    for (const siteId of WB_SITE_IDS) {
      const site = WB_SITES[siteId]
      const record = state[siteId]
      if (!settings.registerProviders) continue
      // A signed-in account appeared or expired: the model list must follow.
      const hasAccounts = accounts ? accounts.some((a) => a.site === siteId && !a.expired) : false
      if (record && !!record.hasAccounts !== hasAccounts) need = true
      if (hasAccounts && record && record.registered && Date.now() - (record.catalogAt || 0) > WB_CATALOG_TTL_MS) need = true
      // A selection saved before the catalogue carried developer/rate metadata is rebuilt once.
      if (record && Array.isArray(record.available) && record.available.some((m) => m && m.dev === undefined)) need = true
      // A failed registration (e.g. relay_origin not confirmed yet) is retried on the next
      // settings change, login, account change or explicit "sync" — not on every background tick.
    }
  }
  if (!need) return state
  try {
    return await wbSyncProviders({ settings: settings, refreshCatalog: refreshCatalog === true })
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
      selected: record.selected === null || record.selected === undefined ? null : record.selected,
      source: record.source || '',
      catalogAt: Number(record.catalogAt) || 0,
      updatedAt: Number(record.updatedAt) || 0,
      lastError: record.lastError ? String(record.lastError) : '',
      needsRelayOrigin: !!record.needsRelayOrigin,
    }
  }
  return out
}
