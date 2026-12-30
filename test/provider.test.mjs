import test from 'node:test'
import assert from 'node:assert/strict'
import { loadCodeBuddy, makeAccount, storageWithAccounts, assertLocalOnly } from './helpers.mjs'

const catalog = [
  { id: 'glm-5.3', name: 'GLM-5.3', maxInputTokens: 1000000, maxOutputTokens: 65536, supportsReasoning: true },
  { id: 'gpt-5.5', name: 'GPT-5.5', maxInputTokens: 1000000 },
]
const withProvider = ({prefs, ...options}) => loadCodeBuddy({ models: catalog, prefs: { registerProviders: true, ...prefs }, ...options })

test('provider catalogue challenge cannot spend rotating tokens across accounts', async () => {
  const accounts = [makeAccount(), makeAccount({ id: 'second', uid: 'second' })]
  let reads = 0
  const plugin = withProvider({ accounts, cli: { catalog() { reads++; return {code:'login'} } } })
  await plugin.waitFor(() => plugin.providers.has('cn'))
  assertLocalOnly(plugin)
  assert.equal(plugin.nativeSent.filter(f => f.type === 'cliLogin' || f.type === 'cliCheck').length, 0)
  assert.equal(reads, 2)
  for (const a of accounts) assert.equal(plugin.store.get('account:' + a.id).authPauseUntil, undefined)
})

test('install time: with no account the providers are injected with a placeholder model', async () => {
  const plugin = withProvider({accounts:[]})
  await plugin.waitFor(() => plugin.providers.has('cn') && !plugin.providers.has('ai'))
  const cn = plugin.providers.get('cn')
  assert.equal(cn.protocol, 'chat')
  assert.equal(cn.baseUrl, 'http://127.0.0.1:53111/secret-relay-token/v1/cn')
  assert.equal(cn.keySetting, undefined)
  assert.deepEqual(cn.models.map((m) => m.id), ['workbuddy-login'])
  assert.equal(plugin.providers.has('ai'), false)
  const snap = await plugin.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(snap.data.providers.workbuddy.registered, true)
  assert.equal(snap.data.providers.workbuddy.placeholder, 'login')
  assert.equal(snap.data.providers.workbuddy.hasAccounts, false)
  assert.equal(snap.data.providers.workbuddy.lastError, '')
})

test('after sign-in the real model catalogue is written to the provider', async () => {
  const plugin = withProvider({ storage: { providers: { 'workbuddy-ai': { registered: true } } } })
  await plugin.waitFor(() => plugin.providers.has('ai'))
  const provider = plugin.providers.get('cn')
  assert.equal(provider.baseUrl, 'http://127.0.0.1:53111/secret-relay-token/v1/cn')
  assert.equal(provider.name, 'CodeBuddy')
  assert.equal(plugin.providers.get('ai').baseUrl, 'http://127.0.0.1:53111/secret-relay-token/v1/intl')
  assert.deepEqual(provider.models.map((m) => m.id), ['glm-5.3', 'gpt-5.5'])
  assert.deepEqual(provider.models[0], { id: 'glm-5.3', name: 'GLM-5.3', contextWindow: 1000000, maxOutputTokens: 65536, reasoning: true })
  assert.deepEqual(plugin.providers.get('ai').models.map(m => m.id), ['workbuddy-login'])
  const snap = await plugin.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(snap.data.providers.workbuddy.registered, true)
  assert.equal(snap.data.providers.workbuddy.placeholder, '')
  assert.equal(snap.data.providers.workbuddy.source, 'catalog')
  assert.equal(snap.data.providers.workbuddy.catalogStale, false)
  assert.equal(snap.data.providers.workbuddy.catalogTtlMinutes, 60)
  assert.deepEqual(snap.data.providers.workbuddy.available.map((m) => m.id), ['glm-5.3', 'gpt-5.5'])
  assert.equal(snap.data.providers.workbuddy.selected, null)
})

test('a failing catalogue writes no made-up model list, keeps the error and a placeholder', async () => {
  const account = makeAccount()
  const plugin = withProvider({
    storage: storageWithAccounts([account]),
    cli: { catalog: () => ({ code: 'protocol', raw: 'boom' }) },
  })
  await plugin.waitFor(() => plugin.providers.has('cn'))
  const provider = plugin.providers.get('cn')
  assert.deepEqual(provider.models.map((m) => m.id), ['workbuddy-catalog-error'])
  const snap = await plugin.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(snap.data.providers.workbuddy.source, '')
  assert.equal(snap.data.providers.workbuddy.placeholder, 'error')
  assert.deepEqual(snap.data.providers.workbuddy.available, [])
  assert.ok(snap.data.providers.workbuddy.lastError.includes('模型目录未完全更新'))
  assert.match(snap.data.providers.workbuddy.lastError, /不兼容/)
  assert.doesNotMatch(JSON.stringify(snap), /boom/)
  const status = await plugin.exports.status({})
  assert.ok(status.includes('模型目录读取失败'), status)
})

test('model selection: only ticked models are written to Kettu', async () => {
  const account = makeAccount()
  const plugin = withProvider({ storage: storageWithAccounts([account]), prefs: { models: { workbuddy: ['gpt-5.5'], 'workbuddy-ai': null } } })
  await plugin.waitFor(() => plugin.providers.has('cn'))
  assert.deepEqual(plugin.providers.get('cn').models.map((m) => m.id), ['gpt-5.5'])
  const snap = await plugin.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.deepEqual(snap.data.providers.workbuddy.selected, ['gpt-5.5'])
  assert.equal(snap.data.providers.workbuddy.models, 1)
})

test('models.save from the panel updates the selection and the provider', async () => {
  const account = makeAccount()
  const plugin = withProvider({ storage: storageWithAccounts([account]) })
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
  const plugin = withProvider({ storage: storageWithAccounts([account]) })
  await plugin.waitFor(() => plugin.providers.has('cn'))
  // Turn the provider injection off.
  await plugin.sendFromPanel({ type: 'prefs.save', prefs: { registerProviders: false } }, (m) => m.type === 'snapshot')
  const prefs = plugin.store.get('prefs')
  assert.equal(prefs.autoCheckin, true)
  assert.equal(prefs.checkinTime, '09:05')
  assert.equal(prefs.notify, true)
  assert.equal(prefs.registerProviders, false)
  assert.equal(plugin.providers.size, 0)
  // Turn it back on: the provider is injected again.
  await plugin.sendFromPanel({ type: 'prefs.save', prefs: { registerProviders: true } }, (m) => m.type === 'snapshot')
  await plugin.waitFor(() => plugin.providers.has('cn'))
  // An invalid time is refused.
  const error = await plugin.sendFromPanel({ type: 'prefs.save', prefs: { checkinTime: 'soon' } }, (m) => m.type === 'error')
  assert.ok(error.message.includes('不支持'))
  for (const checkinTime of ['09:00,12:00,18:00', '09:00,25:00']) {
    const bad = await plugin.sendFromPanel({ type: 'prefs.save', scope: 'checkin', prefs: { checkinTime } }, m => m.type === 'error')
    assert.match(bad.message, /不支持/)
  }
  assert.equal(plugin.store.get('prefs').checkinTime, '09:05')
})

test('without a running relay the providers are not injected and the error names the relay', async () => {
  const account = makeAccount()
  const plugin = withProvider({ storage: storageWithAccounts([account]), listener: { url: '', handle: '' } })
  await plugin.settle()
  assert.equal(plugin.providers.size, 0)
  const snap = await plugin.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(snap.data.providers.workbuddy.registered, false)
  assert.ok(snap.data.providers.workbuddy.lastError.includes('本机转发'))
})

test('the panel gets developer, rate, context and capability flags only from the official CLI catalogue', async () => {
  const plugin = withProvider({ models: [{ id:'deepseek-v4.1-flash',name:'DeepSeek-V4.1-Flash', maxInputTokens:1000000,
    maxOutputTokens:128000, supportsToolCall:true, supportsImages:true, credits:'x0.75', apiKey:'private', tags:['fake'] }] })
  await plugin.waitFor(() => plugin.providers.has('cn'))
  const snap = await plugin.sendFromPanel({ type:'hello' },m=>m.type==='snapshot')
  const [row] = snap.data.providers.workbuddy.available
  assert.equal(row.dev,'deepseek')
  assert.equal(row.title,'DeepSeek V4.1 Flash')
  assert.equal(row.rate,0.75)
  assert.equal(row.contextWindow,1000000)
  assert.equal(row.maxOutputTokens,128000)
  assert.equal(row.supportsToolCall,true)
  assert.equal(row.supportsImages,true)
  assert.equal(row.promo,null)
  assert.doesNotMatch(JSON.stringify(row), /private|fake/)
  assert.deepEqual(plugin.providers.get('cn').models[0], { id:'deepseek-v4.1-flash',name:'DeepSeek-V4.1-Flash · 图片 / 工具', contextWindow:1000000,maxOutputTokens:128000 })
})

test('provider.sync refreshes the model catalogue on demand', async () => {
  let catalog = ['glm-5.3']
  const plugin = withProvider({cli:{catalog:()=>({models:catalog.map(id=>({id}))})}})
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

const configFetcher = state => ({ catalog() {
  state.calls++
  if (state.fail) return { code:'protocol', raw:'boom' }
  return { models:state.ids.map(id=>({id,name:state.names[id]||id,maxInputTokens:100000})) }
} })

test('the model catalogue is re-read every 60 minutes, not on every wake', async () => {
  const start = Date.parse('2026-12-24T10:00:00+08:00')
  const state = { calls: 0, fail: false, ids: ['glm-5.3'], names: { 'glm-5.3': 'GLM-5.3' } }
  const plugin = withProvider({ storage: storageWithAccounts([makeAccount({ expires: Date.parse('2027-06-01T00:00:00Z'), refreshExpiresAt: Date.parse('2027-07-01T00:00:00Z') })]), cli: configFetcher(state), now: start })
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
  const plugin = withProvider({ storage: storageWithAccounts([makeAccount({ expires: Date.parse('2027-06-01T00:00:00Z'), refreshExpiresAt: Date.parse('2027-07-01T00:00:00Z') })]), cli: configFetcher(state), now: start })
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
  assert.ok(snap.data.providers.workbuddy.lastError.includes('模型目录未完全更新'))
  assert.match(snap.data.providers.workbuddy.catalogError, /不兼容/)
  assert.doesNotMatch(JSON.stringify(snap), /boom/)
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
  const plugin = withProvider({
    storage: storageWithAccounts([makeAccount({ expires: Date.parse('2027-06-01T00:00:00Z'), refreshExpiresAt: Date.parse('2027-07-01T00:00:00Z') })]),
    cli: configFetcher(state),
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
  const plugin = withProvider({ storage: storageWithAccounts([makeAccount({ expires: Date.parse('2027-06-01T00:00:00Z'), refreshExpiresAt: Date.parse('2027-07-01T00:00:00Z') })]), cli: configFetcher(state), now: start })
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
  assert.equal(plugin.providers.has('ai'), false)
})

test('provider.sync reports an error toast when the catalogue read still fails', async () => {
  const account = makeAccount()
  const plugin = withProvider({
    storage: storageWithAccounts([account]),
    cli: { catalog: () => ({ code: 'protocol', raw: 'boom' }) },
  })
  await plugin.waitFor(() => plugin.providers.has('cn'))
  const toast = await plugin.sendFromPanel({ type: 'provider.sync' }, (m) => m.type === 'toast')
  assert.equal(toast.tone, 'error')
  assert.ok(toast.message.includes('模型目录未完全更新'), toast.message)
  assert.deepEqual(plugin.providers.get('cn').models.map((m) => m.id), ['workbuddy-catalog-error'])
  // Fixed upstream: a manual sync clears the placeholder and writes the real list.
  const fixed = plugin
  fixed.cli.catalog = () => ({ models: [catalog[0]] })
  const okToast = await fixed.sendFromPanel({ type: 'provider.sync' }, (m) => m.type === 'toast')
  assert.equal(okToast.tone, 'ok')
  assert.deepEqual(fixed.providers.get('cn').models.map((m) => m.id), ['glm-5.3'])
})

test('B8: default model selection keeps every available model, including free and basic ones', async () => {
  const models = [
    { id: 'hy-free', name: 'HY Free', maxInputTokens: 128000, credits: 'x0' },
    { id: 'glm-basic', name: 'GLM Basic', maxInputTokens: 128000, credits: 'x0.05' },
    { id: 'gpt-premium', name: 'GPT Premium', maxInputTokens: 1000000, credits: 'x4.0' },
  ]
  for (const prefs of [undefined, { models: { workbuddy: null, 'workbuddy-ai': null } }]) {
    const account = makeAccount({ id: 'wb_default', site: 'workbuddy', name: '默认账号' })
    const plugin = withProvider({ storage: storageWithAccounts([account]), models, ...(prefs ? { prefs } : {}) })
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
