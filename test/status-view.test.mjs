import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loadPlugin, apiResponse, makeAccount, storageWithAccounts } from './helpers.mjs'

const manifest = JSON.parse(readFileSync(new URL('../plugin.json', import.meta.url), 'utf8'))
const bjDay = (at) => new Date((at === undefined ? Date.now() : at) + 8 * 3600e3).toISOString().slice(0, 10)

function statusFetch() {
  return async (url) => {
    if (new URL(url).pathname === '/v3/config') {
      return apiResponse({
        agents: [{ name: 'cli', models: ['glm-5.3'] }],
        models: [{ id: 'glm-5.3', name: 'GLM-5.3', maxInputTokens: 200000, credits: 'x0.29' }],
      })
    }
    return apiResponse({})
  }
}

test('C: the Status page is a native detail view built from cached snapshot data', async () => {
  const a1 = makeAccount({ id: 'wb_cn', site: 'workbuddy', uid: 'u-cn', name: '国内号', credits: { total: 150, at: Date.now() }, checkin: { day: bjDay(), outcome: 'claimed', credit: 10 } })
  const a2 = makeAccount({ id: 'wb_ai', site: 'workbuddy-ai', uid: 'u-ai', name: '国际号', credits: { total: 20, at: Date.now() } })
  const plugin = loadPlugin({
    storage: { ...storageWithAccounts([a1, a2]), 'routing-state': { blocks: { 'wb_ai|glm-5.3': { reason: 'model-quota', until: Date.now() + 3600000, at: Date.now(), balanceAt: 0, loginAt: 0 } } } },
    fetch: statusFetch(),
  })
  await plugin.settle()
  await plugin.waitFor(() => plugin.providers.has('cn') && plugin.providers.has('ai'))
  const [view] = await plugin.emit('view.data', { view: 'status', params: {} })
  assert.equal(view.title, 'WorkBuddy')
  assert.equal(view.icon, 'sparkles')
  assert.match(view.subtitle, /2 个账号，2 个可用 · 本机转发已启动/)
  assert.deepEqual(view.badges, [{ text: '运行中', tone: 'success' }])
  assert.ok(view.refreshSeconds >= 5 && view.refreshSeconds <= 86400)
  const f = Object.fromEntries(view.fields.map((x) => [x.label, x]))
  assert.equal(f['本机转发状态'].value, '运行中')
  assert.equal(f['转发地址'].value, 'http://127.0.0.1:53111', 'the actual relay origin is shown')
  assert.equal(f['转发地址'].mono, true)
  assert.equal(f['账号总数'].value, '2')
  assert.equal(f['可用账号'].value, '2')
  assert.equal(f['今日已签到'].value, '1/2')
  assert.equal(f['积分合计'].value, '170')
  assert.equal(f['已启用路由账号'].value, '2')
  assert.equal(f['模型供应商注入状态'].value, '国内版：已注入 1 个模型 · 国际版：已注入 1 个模型')
  assert.equal(f['插件版本'].value, manifest.version)
  assert.equal(f['插件版本'].mono, true)
  assert.ok(f['路由冷却'], 'routing cooldown field present when a block is active')
  assert.ok(f['路由冷却'].value.includes('国际号'), f['路由冷却'].value)
  assert.ok(f['路由冷却'].value.includes('模型 glm-5.3'), f['路由冷却'].value)
  assert.ok(f['路由冷却'].value.includes('冷却至'), f['路由冷却'].value)
  assert.ok(f['路由冷却'].value.includes('模型额度用满'), f['路由冷却'].value)
  assert.ok(view.fields.length <= 50)
  assert.deepEqual(view.actions.map((a) => ({ id: a.id, icon: a.icon, primary: !!a.primary, open: a.open })), [
    { id: 'open-panel', icon: 'sparkles', primary: true, open: { view: 'panel' } },
    { id: 'refresh', icon: 'reload', primary: false, open: undefined },
  ])
})

test('C: the Status view is bilingual, including revoked auto-disabled routing state', async () => {
  const a1 = makeAccount({ id: 'wb_cn', site: 'workbuddy', uid: 'u-cn', name: 'CN account', credits: { total: 150, at: Date.now() }, checkin: { day: bjDay(), outcome: 'claimed', credit: 10 } })
  const a2 = makeAccount({ id: 'wb_ai', site: 'workbuddy-ai', uid: 'u-ai', name: 'Intl account', credits: { total: 20, at: Date.now() }, expired: true, expiredReason: 'refresh token revoked', refreshExpiresAt: 0 })
  const prefs = { routing: { mode: 'smart', accounts: { wb_cn: { enabled: false, order: 0, weight: 1, models: {} }, wb_ai: { enabled: false, autoDisabled: true, autoDisabledReason: 'revoked', order: 0, weight: 1, models: {} } } } }
  const plugin = loadPlugin({ storage: storageWithAccounts([a1, a2]), prefs, fetch: statusFetch() })
  await plugin.settle()
  await plugin.waitFor(() => plugin.providers.has('cn'))
  const [view] = await plugin.emit('view.data', { view: 'status', params: {}, locale: 'en' })
  assert.equal(view.title, 'WorkBuddy')
  assert.equal(view.subtitle, '2 accounts, 1 available · Local relay running')
  assert.deepEqual(view.badges, [{ text: 'Running', tone: 'success' }])
  const f = Object.fromEntries(view.fields.map((x) => [x.label, x]))
  assert.equal(f['Relay status'].value, 'Running')
  assert.equal(f['Relay address'].value, 'http://127.0.0.1:53111')
  assert.equal(f['Accounts'].value, '2')
  assert.equal(f['Usable accounts'].value, '1')
  assert.equal(f["Today's check-in"].value, '1/2')
  assert.equal(f['Total credits'].value, '170')
  assert.equal(f['Routing enabled'].value, '0')
  assert.ok(f['Model providers'].value.startsWith('China: injected 1 model · '), f['Model providers'].value)
  assert.ok(f['Model providers'].value.includes('International: waiting for sign-in'), f['Model providers'].value)
  assert.ok(f['Routing cooldown'].value.includes('Intl account: routing paused (session revoked)'), f['Routing cooldown'].value)
  assert.ok(!f['Routing cooldown'].value.includes('CN account'), 'a manually disabled account is not a routing cooldown')
  assert.equal(f['Plugin version'].value, manifest.version)
  assert.deepEqual(view.actions.map((a) => a.label), ['Open WorkBuddy panel', 'Refresh status'])
  assert.deepEqual(view.actions[0].open, { view: 'panel' })
})

test('C: view.action refresh re-syncs providers and snapshot and returns a notice; unknown actions are ignored', async () => {
  const a1 = makeAccount({ id: 'wb_cn', site: 'workbuddy', uid: 'u-cn', name: '国内号' })
  const plugin = loadPlugin({ storage: storageWithAccounts([a1]), fetch: statusFetch() })
  await plugin.settle()
  await plugin.waitFor(() => plugin.providers.has('cn'))
  // Simulate a lost provider and a stale fingerprint so wbEnsureProviders(false) reconciles again.
  plugin.providers.delete('cn')
  plugin.store.set('providers', { ...plugin.store.get('providers'), fingerprint: 'stale' })
  const [refreshed] = await plugin.emit('view.action', { view: 'status', action: 'refresh', locale: 'zh-CN' })
  assert.ok(refreshed.notice.includes('状态已刷新：1 个账号，1 个可用'), JSON.stringify(refreshed))
  assert.equal(plugin.providers.has('cn'), true, 'wbEnsureProviders(false) ran again')
  const [english] = await plugin.emit('view.action', { view: 'status', action: 'refresh', locale: 'en' })
  assert.ok(english.notice.includes('Status refreshed: 1 account, 1 available'), JSON.stringify(english))
  const [unknown] = await plugin.emit('view.action', { view: 'status', action: 'nope' })
  assert.equal(unknown, undefined)
})
