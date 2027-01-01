import test from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin, apiResponse, makeAccount, storageWithAccounts } from './helpers.mjs'

const pathOf = (url) => new URL(url).pathname

const catalogFetch = async (url) => {
  if (pathOf(url) === '/v3/config') {
    return apiResponse({
      agents: [{ name: 'cli', models: ['glm-5.3', 'gpt-5.5'] }],
      models: [
        { id: 'glm-5.3', name: 'GLM-5.3', maxInputTokens: 1000000, maxOutputTokens: 65536, reasoning: { supportedEfforts: ['low', 'high', 'max'] } },
        { id: 'gpt-5.5', name: 'GPT-5.5', maxInputTokens: 1000000 },
      ],
    })
  }
  return apiResponse({})
}

test('provider catalogue challenges recover each account through its own refresh at most once', async () => {
  const accounts = [makeAccount({ refresh: 'fixture-refresh-first' }), makeAccount({ id: 'second', uid: 'second', refresh: 'fixture-refresh-second' })]
  let reads = 0
  const renewals = []
  const plugin = loadPlugin({ storage: storageWithAccounts(accounts), fetch: async (url, init) => {
    if (pathOf(url) === '/v3/config') {
      reads++
      return { status: 401, headers: { 'www-authenticate': 'Bearer error="invalid_token"' }, body: '{}' }
    }
    if (url.endsWith('/auth/token/refresh')) {
      renewals.push(init.headers['X-Refresh-Token'])
      return apiResponse({ accessToken: 'fixture-' + renewals.length, expiresIn: 3600 })
    }
    return apiResponse({})
  } })
  await plugin.waitFor(() => plugin.providers.has('cn'))
  assert.deepEqual(renewals, accounts.map(a => a.refresh))
  assert.equal(reads, 4)
  for (const a of accounts) {
    assert.ok(plugin.store.get('account:' + a.id).authPauseUntil > plugin.clock.now)
    assert.equal(plugin.store.get('account:' + a.id).expired, false)
    assert.equal(plugin.store.get('account:' + a.id).authFailed401, true)
  }
})

test('install time: with no account the providers are injected with a placeholder model', async () => {
  const plugin = loadPlugin({})
  await plugin.waitFor(() => plugin.providers.has('cn') && plugin.providers.has('ai'))
  const cn = plugin.providers.get('cn')
  assert.equal(cn.protocol, 'chat')
  assert.equal(cn.baseUrl, 'http://127.0.0.1:53111/secret-relay-token/v1/cn')
  assert.equal(cn.keySetting, undefined)
  assert.deepEqual(cn.models.map((m) => m.id), ['workbuddy-login'])
  assert.equal(plugin.providers.get('ai').baseUrl, 'http://127.0.0.1:53111/secret-relay-token/v1/intl')
  const snap = await plugin.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(snap.data.providers.workbuddy.registered, true)
  assert.equal(snap.data.providers.workbuddy.placeholder, 'login')
  assert.equal(snap.data.providers.workbuddy.hasAccounts, false)
  assert.equal(snap.data.providers.workbuddy.lastError, '')
})

test('after sign-in the real model catalogue is written to the provider', async () => {
  const account = makeAccount({ id: 'wb_ai', site: 'workbuddy-ai', name: 'AI 账号' })
  const plugin = loadPlugin({ storage: storageWithAccounts([account]), fetch: catalogFetch })
  await plugin.waitFor(() => plugin.providers.has('ai'))
  const provider = plugin.providers.get('ai')
  assert.equal(provider.baseUrl, 'http://127.0.0.1:53111/secret-relay-token/v1/intl')
  assert.deepEqual(provider.models.map((m) => m.id), ['glm-5.3', 'gpt-5.5'])
  assert.deepEqual(provider.models[0], { id: 'glm-5.3', name: 'GLM-5.3', contextWindow: 1000000, maxOutputTokens: 65536, reasoning: true })
  // The China build has no account yet: it keeps the placeholder.
  assert.deepEqual(plugin.providers.get('cn').models.map((m) => m.id), ['workbuddy-login'])
  const snap = await plugin.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(snap.data.providers['workbuddy-ai'].registered, true)
  assert.equal(snap.data.providers['workbuddy-ai'].placeholder, '')
  assert.equal(snap.data.providers['workbuddy-ai'].source, 'catalog')
  assert.equal(snap.data.providers['workbuddy-ai'].catalogStale, false)
  assert.equal(snap.data.providers['workbuddy-ai'].catalogTtlMinutes, 60)
  assert.deepEqual(snap.data.providers['workbuddy-ai'].available.map((m) => m.id), ['glm-5.3', 'gpt-5.5'])
  assert.equal(snap.data.providers['workbuddy-ai'].selected, null)
})

test('a failing catalogue writes no made-up model list, keeps the error and a placeholder', async () => {
  const account = makeAccount()
  const plugin = loadPlugin({
    storage: storageWithAccounts([account]),
    fetch: async () => ({ status: 500, headers: {}, body: JSON.stringify({ code: 5000, msg: 'boom' }) }),
  })
  await plugin.waitFor(() => plugin.providers.has('cn'))
  const provider = plugin.providers.get('cn')
  assert.deepEqual(provider.models.map((m) => m.id), ['workbuddy-catalog-error'])
  const snap = await plugin.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(snap.data.providers.workbuddy.source, '')
  assert.equal(snap.data.providers.workbuddy.placeholder, 'error')
  assert.deepEqual(snap.data.providers.workbuddy.available, [])
  assert.ok(snap.data.providers.workbuddy.lastError.includes('模型目录读取失败'))
  assert.match(snap.data.providers.workbuddy.lastError, /HTTP 500.*5000/)
  assert.doesNotMatch(snap.data.providers.workbuddy.lastError, /boom/)
  const status = await plugin.exports.status({})
  assert.ok(status.includes('模型目录读取失败'), status)
})

test('model selection: only ticked models are written to Kettu', async () => {
  const account = makeAccount()
  const plugin = loadPlugin({ storage: storageWithAccounts([account]), fetch: catalogFetch, prefs: { models: { workbuddy: ['gpt-5.5'], 'workbuddy-ai': null } } })
  await plugin.waitFor(() => plugin.providers.has('cn'))
  assert.deepEqual(plugin.providers.get('cn').models.map((m) => m.id), ['gpt-5.5'])
  const snap = await plugin.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.deepEqual(snap.data.providers.workbuddy.selected, ['gpt-5.5'])
  assert.equal(snap.data.providers.workbuddy.models, 1)
})

test('models.save from the panel updates the selection and the provider', async () => {
  const account = makeAccount()
  const plugin = loadPlugin({ storage: storageWithAccounts([account]), fetch: catalogFetch })
  await plugin.waitFor(() => plugin.providers.has('cn'))
  assert.deepEqual(plugin.providers.get('cn').models.map((m) => m.id), ['glm-5.3', 'gpt-5.5'])
  // Tick only glm-5.3.
  const saved = await plugin.sendFromPanel({ type: 'models.save', site: 'workbuddy', ids: ['glm-5.3'] }, (m) => m.type === 'snapshot' && m.data.providers.workbuddy.models === 1)
  assert.deepEqual(plugin.providers.get('cn').models.map((m) => m.id), ['glm-5.3'])
  assert.deepEqual(saved.data.providers.workbuddy.selected, ['glm-5.3'])
  assert.deepEqual(plugin.store.get('prefs').models.workbuddy, ['glm-5.3'])
  // All (null) restores every model.
  const all = await plugin.sendFromPanel({ type: 'models.save', site: 'workbuddy', ids: null }, (m) => m.type === 'snapshot' && m.data.providers.workbuddy.models === 2)
  assert.deepEqual(plugin.providers.get('cn').models.map((m) => m.id), ['glm-5.3', 'gpt-5.5'])
  assert.equal(all.data.providers.workbuddy.selected, null)
  // None: a placeholder keeps Kettu's 1-model minimum.
  await plugin.sendFromPanel({ type: 'models.save', site: 'workbuddy', ids: [] }, (m) => m.type === 'snapshot' && m.data.providers.workbuddy.placeholder === 'no-model')
  assert.deepEqual(plugin.providers.get('cn').models.map((m) => m.id), ['workbuddy-no-model'])
})

test('prefs.save from the panel stores the settings and reconciles providers', async () => {
  const account = makeAccount()
  const plugin = loadPlugin({ storage: storageWithAccounts([account]), fetch: catalogFetch })
  await plugin.waitFor(() => plugin.providers.has('cn'))
  // Turn the provider injection off.
  await plugin.sendFromPanel({ type: 'prefs.save', prefs: { autoCheckin: false, checkinTime: '08:30', notify: false, registerProviders: false } }, (m) => m.type === 'snapshot')
  const prefs = plugin.store.get('prefs')
  assert.equal(prefs.autoCheckin, true)
  assert.equal(prefs.checkinTime, '08:30')
  assert.equal(prefs.notify, false)
  assert.equal(prefs.registerProviders, false)
  assert.equal(plugin.providers.size, 0)
  // Turn it back on: the provider is injected again.
  await plugin.sendFromPanel({ type: 'prefs.save', prefs: { registerProviders: true } }, (m) => m.type === 'snapshot')
  await plugin.waitFor(() => plugin.providers.has('cn'))
  // An invalid time is refused.
  const error = await plugin.sendFromPanel({ type: 'prefs.save', prefs: { checkinTime: 'soon' } }, (m) => m.type === 'error')
  assert.ok(error.message.includes('HH:MM'))
  for (const checkinTime of ['09:00,12:00,18:00', '09:00,25:00']) {
    const bad = await plugin.sendFromPanel({ type: 'prefs.save', scope: 'checkin', prefs: { checkinTime } }, m => m.type === 'error')
    assert.match(bad.message, /HH:MM/)
  }
  assert.equal(plugin.store.get('prefs').checkinTime, '08:30')
})

test('without a running relay the providers are not injected and the error names the relay', async () => {
  const account = makeAccount()
  const plugin = loadPlugin({ storage: storageWithAccounts([account]), listener: { url: '', handle: '' } })
  await plugin.settle()
  assert.equal(plugin.providers.size, 0)
  const snap = await plugin.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(snap.data.providers.workbuddy.registered, false)
  assert.ok(snap.data.providers.workbuddy.lastError.includes('本机转发'))
})

test('the panel gets developer, rate, context and live 新 / 限时 / 免费 badges from /v3/config', async () => {
  const account = makeAccount()
  const richConfig = {
    agents: [{ name: 'cli', models: ['deepseek-v4.1-flash', 'kimi-k3.2-flash', 'hy4.1-flash', 'hy4.1-flash-paid', 'hy4std', 'fast-model', 'speedy', 'step-5', 'space-bunny'] }],
    models: [
      { id: 'deepseek-v4.1-flash', name: 'DeepSeek-V4.1-Flash', credits: 'x0.11', maxInputTokens: 1000000, maxOutputTokens: 128000, descriptionZh: 'DeepSeek 旗舰' },
      { id: 'kimi-k3.2-flash', name: 'Kimi-K3.2-Flash', credits: 'x0.10', maxInputTokens: 1000000, tags: ['badge:new:#FF8C00'] },
      { id: 'hy4.1-flash', name: 'Hy4.1 flash', credits: 'x0.00', maxInputTokens: 960000, tags: ['badge:new:#FF8C00'] },
      { id: 'hy4.1-flash-paid', name: 'Hy4.1 flash', credits: 'x0.03', maxInputTokens: 960000, tags: ['badge:new:#FF8C00'] },
      { id: 'hy4std', name: 'Hy4', credits: 'x0.29', maxInputTokens: 960000 },
      { id: 'speedy', name: '快速', credits: 'x0.15', maxInputTokens: 300000 },
      { id: 'step-5', name: 'Step-5', credits: 'x0.40', maxInputTokens: 1000000 },
      { id: 'space-bunny', name: 'Space-Bunny', credits: 'x0.08', maxInputTokens: 1000000 },
    ],
    modelPromotions: [
      { badge: { label: '夜间折扣' }, enabled: true, kind: 'discount', modelIds: ['deepseek-v4.1-flash'], hover: { textZh: '非高峰期积分5折' }, schedule: { daily: [{ start: '0:00', end: '23:59' }] } },
      { badge: { label: '限时免费' }, enabled: true, kind: 'discount', modelIds: ['step-5'], discount: { factor: 0, discountedCredits: '0x' }, schedule: { validFrom: '2020-01-01T00:00:00+08:00', validUntil: '2099-01-01T00:00:00+08:00' } },
      { badge: { label: '限时折扣' }, enabled: true, kind: 'discount', modelIds: ['space-bunny'], discount: { factor: 0.5 }, schedule: { validFrom: '2020-01-01T00:00:00+08:00', validUntil: '2020-02-01T00:00:00+08:00' } },
    ],
  }
  const plugin = loadPlugin({
    storage: storageWithAccounts([account]),
    fetch: async (url) => (pathOf(url) === '/v3/config' ? apiResponse(richConfig) : apiResponse({})),
  })
  await plugin.waitFor(() => plugin.providers.has('cn'))
  const snap = await plugin.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  const byId = Object.fromEntries(snap.data.providers.workbuddy.available.map((m) => [m.id, m]))
  const ds = byId['deepseek-v4.1-flash']
  assert.equal(ds.dev, 'deepseek')
  assert.equal(ds.title, 'DeepSeek V4.1 Flash')
  assert.equal(ds.sub, '')
  assert.equal(ds.rate, 0.11)
  assert.equal(ds.free, false)
  assert.deepEqual(ds.tags, ['promo'])
  assert.ok(ds.promoNote.includes('5折'))
  assert.equal(ds.contextWindow, 1000000)
  // Config tag for Kimi K3.2 Flash and Hy4.1 flash (no hard-coded model ids mark "new").
  assert.deepEqual(byId['kimi-k3.2-flash'].tags, ['new'])
  assert.equal(byId['kimi-k3.2-flash'].title, 'Kimi K3.2 Flash')
  assert.equal(byId['kimi-k3.2-flash'].rate, 0.1)
  // Zero credits is free; a duplicate name gets "(PAID)" instead of a sub id.
  assert.equal(byId['hy4.1-flash'].free, true)
  assert.deepEqual(byId['hy4.1-flash'].tags, ['new'])
  assert.equal(byId['hy4.1-flash-paid'].title, 'Hy4.1 flash (PAID)')
  assert.equal(byId['hy4.1-flash-paid'].sub, '')
  assert.equal(byId['hy4.1-flash-paid'].free, false)
  // Names that do not spell their id carry the id as a muted sub label.
  assert.equal(byId.hy4std.title, 'Hy4')
  assert.equal(byId.hy4std.sub, 'hy4std')
  assert.equal(byId['fast-model'], undefined, 'a virtual alias is not a real chat model')
  assert.equal(byId.speedy.title, '快速')
  assert.equal(byId.speedy.sub, 'speedy')
  assert.equal(byId.speedy.dev, 'other')
  // A dated-free promotion makes a priced model free; an expired one adds no badge.
  assert.equal(byId['step-5'].free, true)
  assert.deepEqual(byId['step-5'].tags, [])
  assert.equal(byId['space-bunny'].free, false)
  assert.deepEqual(byId['space-bunny'].tags, [])
  // Kettu still receives the minimal model shape (no panel metadata leaks into providers.json).
  assert.deepEqual(plugin.providers.get('cn').models.find((m) => m.id === 'deepseek-v4.1-flash'), {
    id: 'deepseek-v4.1-flash',
    name: 'DeepSeek-V4.1-Flash',
    contextWindow: 1000000,
    maxOutputTokens: 128000,
  })
})

test('provider.sync refreshes the model catalogue on demand', async () => {
  let catalog = ['glm-5.3']
  const fetch = async (url) => {
    const path = pathOf(url)
    if (path === '/v3/config') {
      return apiResponse({ agents: [{ name: 'cli', models: catalog }], models: catalog.map((id) => ({ id, name: id, maxInputTokens: 100000 })) })
    }
    return apiResponse({})
  }
  const plugin = loadPlugin({ storage: storageWithAccounts([makeAccount()]), fetch })
  await plugin.waitFor(() => plugin.providers.has('cn'))
  assert.deepEqual(plugin.providers.get('cn').models.map((m) => m.id), ['glm-5.3'])
  catalog = ['glm-5.3', 'hy3']
  const snap = await plugin.sendFromPanel({ type: 'provider.sync' }, (m) => m.type === 'snapshot' && m.data.providers.workbuddy.models === 2)
  assert.equal(snap.data.providers.workbuddy.models, 2)
  assert.deepEqual(plugin.providers.get('cn').models.map((m) => m.id), ['glm-5.3', 'hy3'])
})

async function wake(plugin) {
  await plugin.emit('background.wake', { name: 'default' })
}

const configFetcher = (state) => async (url) => {
  const path = pathOf(url)
  if (path === '/v3/config') {
    state.calls++
    if (state.fail) return { status: 500, headers: {}, body: JSON.stringify({ code: 5000, msg: 'boom' }) }
    const ids = state.ids
    return apiResponse({ agents: [{ name: 'cli', models: ids }], models: ids.map((id) => ({ id, name: state.names[id] || id, maxInputTokens: 100000 })) })
  }
  return apiResponse({})
}

test('the model catalogue is re-read every 60 minutes, not on every wake', async () => {
  const start = Date.parse('2026-12-24T10:00:00+08:00')
  const state = { calls: 0, fail: false, ids: ['glm-5.3'], names: { 'glm-5.3': 'GLM-5.3' } }
  const plugin = loadPlugin({ storage: storageWithAccounts([makeAccount({ expires: Date.parse('2027-06-01T00:00:00Z'), refreshExpiresAt: Date.parse('2027-07-01T00:00:00Z') })]), fetch: configFetcher(state), now: start })
  await plugin.waitFor(() => plugin.providers.has('cn'))
  assert.equal(state.calls, 1)
  assert.deepEqual(plugin.providers.get('cn').models.map((m) => m.id), ['glm-5.3'])
  // 30 minutes later: no refresh yet.
  plugin.clock.now = start + 30 * 60000
  await wake(plugin)
  assert.equal(state.calls, 1)
  // 60 minutes after launch: the build with an account refreshes; the account-less one is not read.
  state.ids = ['glm-5.3', 'hy3']
  plugin.clock.now = start + 60 * 60000
  await wake(plugin)
  assert.equal(state.calls, 2)
  assert.deepEqual(plugin.providers.get('cn').models.map((m) => m.id), ['glm-5.3', 'hy3'])
  // 59 minutes after that: no extra call.
  plugin.clock.now = start + 119 * 60000
  await wake(plugin)
  assert.equal(state.calls, 2)
  // The next minute crosses the 60-minute mark again.
  state.ids = ['glm-5.3', 'hy3', 'deepseek-v4.1-flash']
  plugin.clock.now = start + 120 * 60000
  await wake(plugin)
  assert.equal(state.calls, 3)
  assert.deepEqual(plugin.providers.get('cn').models.map((m) => m.id), ['glm-5.3', 'hy3', 'deepseek-v4.1-flash'])
})

test('a failed refresh keeps the last real catalogue, reports the error and waits for the next 60-minute window', async () => {
  const start = Date.parse('2026-12-24T10:00:00+08:00')
  const state = { calls: 0, fail: false, ids: ['glm-5.3'], names: { 'glm-5.3': 'GLM-5.3' } }
  const plugin = loadPlugin({ storage: storageWithAccounts([makeAccount({ expires: Date.parse('2027-06-01T00:00:00Z'), refreshExpiresAt: Date.parse('2027-07-01T00:00:00Z') })]), fetch: configFetcher(state), now: start })
  await plugin.waitFor(() => plugin.providers.has('cn'))
  state.fail = true
  plugin.clock.now = start + 60 * 60000
  await wake(plugin)
  assert.equal(state.calls, 2)
  // The last real catalogue stays (not a static list) and the error is visible.
  assert.deepEqual(plugin.providers.get('cn').models.map((m) => m.id), ['glm-5.3'])
  let snap = await plugin.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(snap.data.providers.workbuddy.source, 'catalog')
  assert.equal(snap.data.providers.workbuddy.catalogStale, true)
  assert.ok(snap.data.providers.workbuddy.lastError.includes('模型目录读取失败'))
  assert.match(snap.data.providers.workbuddy.catalogError, /HTTP 500.*5000/)
  assert.doesNotMatch(snap.data.providers.workbuddy.catalogError, /boom/)
  // Failing attempts are not repeated on the next minute's wake, only after another 60 minutes.
  plugin.clock.now = start + 61 * 60000
  await wake(plugin)
  assert.equal(state.calls, 2)
  // After another 60 minutes the failed read is retried; a clear error stays when it still fails.
  plugin.clock.now = start + 120 * 60000
  await wake(plugin)
  assert.equal(state.calls, 3)
  // A later success clears the error and updates the list.
  state.fail = false
  state.ids = ['glm-5.3', 'kimi-k3.1-pro']
  plugin.clock.now = start + 180 * 60000
  await wake(plugin)
  assert.equal(state.calls, 4)
  assert.deepEqual(plugin.providers.get('cn').models.map((m) => m.id), ['glm-5.3', 'kimi-k3.1-pro'])
  snap = await plugin.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(snap.data.providers.workbuddy.catalogStale, false)
  assert.equal(snap.data.providers.workbuddy.lastError, '')
})

test('when a selected model leaves the catalogue the selection falls back to the existing placeholder semantics', async () => {
  const start = Date.parse('2026-12-24T10:00:00+08:00')
  const state = { calls: 0, fail: false, ids: ['glm-5.3', 'gpt-5.5'], names: { 'glm-5.3': 'GLM-5.3', 'gpt-5.5': 'GPT-5.5' } }
  const plugin = loadPlugin({
    storage: storageWithAccounts([makeAccount({ expires: Date.parse('2027-06-01T00:00:00Z'), refreshExpiresAt: Date.parse('2027-07-01T00:00:00Z') })]),
    fetch: configFetcher(state),
    prefs: { models: { workbuddy: ['gpt-5.5'], 'workbuddy-ai': null } },
    now: start,
  })
  await plugin.waitFor(() => plugin.providers.has('cn'))
  assert.deepEqual(plugin.providers.get('cn').models.map((m) => m.id), ['gpt-5.5'])
  state.ids = ['glm-5.3']
  plugin.clock.now = start + 60 * 60000
  await wake(plugin)
  assert.equal(state.calls, 2)
  assert.deepEqual(plugin.providers.get('cn').models.map((m) => m.id), ['workbuddy-no-model'])
  const snap = await plugin.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(snap.data.providers.workbuddy.placeholder, 'no-model')
  assert.deepEqual(snap.data.providers.workbuddy.available.map((m) => m.id), ['glm-5.3'])
})

test('the first failed read is retried after 60 minutes, not on every wake', async () => {
  const start = Date.parse('2026-12-24T10:00:00+08:00')
  const state = { calls: 0, fail: true, ids: ['glm-5.3'], names: { 'glm-5.3': 'GLM-5.3' } }
  const plugin = loadPlugin({ storage: storageWithAccounts([makeAccount({ expires: Date.parse('2027-06-01T00:00:00Z'), refreshExpiresAt: Date.parse('2027-07-01T00:00:00Z') })]), fetch: configFetcher(state), now: start })
  await plugin.waitFor(() => plugin.providers.has('cn'))
  assert.equal(state.calls, 1)
  assert.deepEqual(plugin.providers.get('cn').models.map((m) => m.id), ['workbuddy-catalog-error'])
  plugin.clock.now = start + 59 * 60000
  await wake(plugin)
  assert.equal(state.calls, 1)
  state.fail = false
  plugin.clock.now = start + 60 * 60000
  await wake(plugin)
  assert.equal(state.calls, 2)
  assert.deepEqual(plugin.providers.get('cn').models.map((m) => m.id), ['glm-5.3'])
  // A retried provider with an account-less build still registers the placeholder for that build.
  assert.deepEqual(plugin.providers.get('ai').models.map((m) => m.id), ['workbuddy-login'])
})

test('provider.sync reports an error toast when the catalogue read still fails', async () => {
  const account = makeAccount()
  const plugin = loadPlugin({
    storage: storageWithAccounts([account]),
    fetch: async () => ({ status: 500, headers: {}, body: JSON.stringify({ code: 5000, msg: 'boom' }) }),
  })
  await plugin.waitFor(() => plugin.providers.has('cn'))
  const toast = await plugin.sendFromPanel({ type: 'provider.sync' }, (m) => m.type === 'toast')
  assert.equal(toast.tone, 'error')
  assert.ok(toast.message.includes('模型目录读取失败'), toast.message)
  assert.deepEqual(plugin.providers.get('cn').models.map((m) => m.id), ['workbuddy-catalog-error'])
  // Fixed upstream: a manual sync clears the placeholder and writes the real list.
  const okFetch = async (url) => (pathOf(url) === '/v3/config' ? apiResponse({ agents: [{ name: 'cli', models: ['glm-5.3'] }], models: [{ id: 'glm-5.3', name: 'GLM-5.3' }] }) : apiResponse({}))
  const fixed = loadPlugin({ storage: storageWithAccounts([account]), fetch: okFetch })
  await fixed.waitFor(() => fixed.providers.has('cn'))
  const okToast = await fixed.sendFromPanel({ type: 'provider.sync' }, (m) => m.type === 'toast')
  assert.equal(okToast.tone, 'ok')
  assert.deepEqual(fixed.providers.get('cn').models.map((m) => m.id), ['glm-5.3'])
})

test('B8: default model selection keeps every available model, including free and basic ones', async () => {
  const catalog = async (url) => {
    if (pathOf(url) === '/v3/config') {
      return apiResponse({
        agents: [{ name: 'cli', models: ['hy-free', 'glm-basic', 'gpt-premium'] }],
        models: [
          { id: 'hy-free', name: 'HY Free', maxInputTokens: 128000, credits: 'x0', tags: ['free'] },
          { id: 'glm-basic', name: 'GLM Basic', maxInputTokens: 128000, credits: 'x0.05' },
          { id: 'gpt-premium', name: 'GPT Premium', maxInputTokens: 1000000, credits: 'x4.0' },
        ],
      })
    }
    return apiResponse({})
  }
  for (const prefs of [undefined, { models: { workbuddy: null, 'workbuddy-ai': null } }]) {
    const account = makeAccount({ id: 'wb_default', site: 'workbuddy', name: '默认账号' })
    const plugin = loadPlugin({ storage: storageWithAccounts([account]), fetch: catalog, ...(prefs ? { prefs } : {}) })
    await plugin.waitFor(() => plugin.providers.has('cn'))
    const provider = plugin.providers.get('cn')
    const ids = provider.models.map((m) => m.id)
    assert.deepEqual(ids, ['hy-free', 'glm-basic', 'gpt-premium'], 'no model is filtered out by default')
    const snap = await plugin.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
    const info = snap.data.providers.workbuddy
    assert.equal(info.selected, null)
    assert.equal(info.models, 3)
    assert.equal(info.placeholder, '')
    assert.deepEqual(info.available.map((m) => m.id), ['hy-free', 'glm-basic', 'gpt-premium'])
    const byId = Object.fromEntries(info.available.map((m) => [m.id, m]))
    assert.equal(byId['hy-free'].free, true, 'free model is present and marked free')
    assert.equal(byId['glm-basic'].free, false, 'basic model is present with its real rate')
    assert.equal(byId['glm-basic'].rate, 0.05)
    assert.equal(byId['gpt-premium'].rate, 4)
    assert.equal(plugin.store.get('prefs').models.workbuddy, null, 'default stays "all models" (null)')
  }
})
