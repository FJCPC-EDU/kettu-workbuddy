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
  assert.deepEqual(snap.data.providers['workbuddy-ai'].available.map((m) => m.id), ['glm-5.3', 'gpt-5.5'])
  assert.equal(snap.data.providers['workbuddy-ai'].selected, null)
})

test('a failing catalogue falls back to the built-in list and says why', async () => {
  const account = makeAccount()
  const plugin = loadPlugin({
    storage: storageWithAccounts([account]),
    fetch: async () => ({ status: 500, headers: {}, body: JSON.stringify({ code: 5000, msg: 'boom' }) }),
  })
  await plugin.waitFor(() => plugin.providers.has('cn'))
  const provider = plugin.providers.get('cn')
  assert.ok(provider.models.length > 5)
  const snap = await plugin.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(snap.data.providers.workbuddy.source, 'static')
  assert.ok(snap.data.providers.workbuddy.lastError.includes('模型目录读取失败'))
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
  const plugin = loadPlugin({ storage: storageWithAccounts([account]), fetch: catalogFetch, prefs: { autoTasks: false } })
  await plugin.waitFor(() => plugin.providers.has('cn'))
  // Turn the provider injection off.
  await plugin.sendFromPanel({ type: 'prefs.save', prefs: { autoTasks: true, autoCheckin: false, checkinTime: '08:30', taskTimes: '08:40,20:30', skillShare: true, buddyAuto: true, notify: false, registerProviders: false } }, (m) => m.type === 'snapshot')
  const prefs = plugin.store.get('prefs')
  assert.equal(prefs.autoTasks, true)
  assert.equal(prefs.autoCheckin, false)
  assert.equal(prefs.checkinTime, '08:30')
  assert.equal(prefs.taskTimes, '08:40,20:30')
  assert.equal(prefs.skillShare, true)
  assert.equal(prefs.buddyAuto, true)
  assert.equal(prefs.notify, false)
  assert.equal(prefs.registerProviders, false)
  assert.equal(plugin.providers.size, 0)
  // Turn it back on: the provider is injected again.
  await plugin.sendFromPanel({ type: 'prefs.save', prefs: { registerProviders: true } }, (m) => m.type === 'snapshot')
  await plugin.waitFor(() => plugin.providers.has('cn'))
  // An invalid time is refused.
  const error = await plugin.sendFromPanel({ type: 'prefs.save', prefs: { checkinTime: 'soon' } }, (m) => m.type === 'error')
  assert.ok(error.message.includes('HH:MM'))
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
