import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loadPlugin, apiResponse, makeAccount, storageWithAccounts } from './helpers.mjs'

const pathOf = (url) => new URL(url).pathname

const panelFetch = async (url) => {
  const path = pathOf(url)
  if (path === '/v2/billing/meter/checkin-activity-status') return apiResponse({ active: true, today_checked_in: false })
  if (path === '/v2/billing/meter/daily-checkin') return apiResponse({ credit: 25, streak_days: 2 })
  if (path === '/v2/report') return apiResponse({})
  if (path === '/activity/growth/streak') return apiResponse({ streak: { days: 4 } })
  if (path === '/activity/growth/heatmap') return apiResponse({ today: { is_active: true } })
  if (path === '/v2/plugin/auth/state') return apiResponse({ state: 'st-panel', authUrl: 'https://copilot.tencent.com/login?panel=1' })
  if (path === '/v2/plugin/auth/token') return apiResponse({ accessToken: 'panel-access-token', refreshToken: 'panel-refresh-token', expiresIn: 3600 })
  if (path === '/v2/plugin/login/account') return apiResponse({ uid: 'u-panel', nickname: '面板账号', type: 'personal' })
  return apiResponse({})
}

test('hello returns the snapshot without any token', async () => {
  const cn = makeAccount({ id: 'wb_cn', credits: { total: 88, at: Date.now() }, checkin: { day: new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10), outcome: 'claimed', credit: 10 }, streak: { days: 3 } })
  const ai = makeAccount({ id: 'wb_ai', site: 'workbuddy-ai', name: '国际账号', access: 'secret-ai-access-token', refresh: 'secret-ai-refresh-token' })
  const plugin = loadPlugin({ storage: { ...storageWithAccounts([cn, ai]), 'forward-live': [{ id: 'safe-live', state: 'failed', requestedModel: cn.access, error: ai.refresh, access: ai.access, usage: { total_tokens: 3, refresh: cn.refresh } }] }, fetch: panelFetch })
  await plugin.settle()
  const reply = await plugin.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(reply.data.accounts.length, 2)
  assert.equal(reply.data.accounts[0].credits.total, 88)
  assert.equal(reply.data.accounts[1].siteName, 'WorkBuddy AI 国际版')
  assert.equal(reply.data.settings.autoCheckin, true)
  assert.equal(reply.data.live.length, 1)
  assert.equal(reply.data.live[0].access, undefined)
  assert.deepEqual(reply.data.live[0].usage, { total_tokens: 3 })
  assert.deepEqual(reply.data.settings.checkinTimes, ['09:05'])
  assert.ok(reply.data.providers.workbuddy && reply.data.providers['workbuddy-ai'])
  assert.equal(reply.data.providers.workbuddy.registered, true)
  const text = JSON.stringify(plugin.posted.map((p) => p.message))
  for (const secret of ['secret-ai-access-token', 'secret-ai-refresh-token', 'access-token-aaaa', 'refresh-token-aaaa']) {
    assert.ok(!text.includes(secret), 'token leaked: ' + secret)
  }
})

test('checkin.run starts a job for all accounts and reports per-account results', async () => {
  const cn = makeAccount({ id: 'wb_cn' })
  const ai = makeAccount({ id: 'wb_ai', site: 'workbuddy-ai', name: '国际账号' })
  const plugin = loadPlugin({ storage: storageWithAccounts([cn, ai]), fetch: panelFetch })
  await plugin.settle()
  const started = await plugin.sendFromPanel({ type: 'checkin.run' }, (m) => m.type === 'job.started')
  assert.equal(started.job.kind, 'checkin')
  assert.equal(started.job.progress.total, 2)
  const done = await plugin.waitFor(() => {
    const job = plugin.store.get('job')
    return job && job.state === 'done' && job.finishedAt ? job : null
  })
  assert.equal(done.results.length, 2)
  assert.ok(done.results.every((r) => r.text.includes('签到成功，+25 积分')))
  const snap = await plugin.waitFor(() => [...plugin.posted].reverse().map((p) => p.message).find((m) => m.type === 'snapshot' && m.data.job && m.data.job.state === 'done'))
  assert.equal(snap.data.accounts[0].checkin.outcome, 'claimed')
  assert.equal(plugin.notifications.length, 1)
  assert.ok(plugin.notifications[0].title.includes('签到完成'))
})

test('tasks.run starts a background job and rejects unknown actions', async () => {
  const plugin = loadPlugin({ storage: storageWithAccounts([makeAccount()]), fetch: panelFetch })
  await plugin.settle()
  const bad = await plugin.sendFromPanel({ type: 'tasks.run', action: 'nope' }, (m) => m.type === 'error')
  assert.ok(bad.message.includes('未知的任务动作'))
  const badTask = await plugin.sendFromPanel({ type: 'tasks.run', action: 'task' }, (m) => m.type === 'error')
  assert.ok(badTask.message.includes('任务码'))
  const started = await plugin.sendFromPanel({ type: 'tasks.run', action: 'activity' }, (m) => m.type === 'job.started')
  assert.equal(started.job.action, 'activity')
  const done = await plugin.waitFor(() => {
    const job = plugin.store.get('job')
    return job && job.state === 'done' && job.finishedAt ? job : null
  })
  assert.ok(done.message.includes('连登活跃：连续 4 天'), done.message)
})

test('account.remove removes one account and login.start / login.cancel manage a pending sign-in', async () => {
  const cn = makeAccount({ id: 'wb_cn' })
  const ai = makeAccount({ id: 'wb_ai', site: 'workbuddy-ai', name: '国际账号' })
  const plugin = loadPlugin({ storage: storageWithAccounts([cn, ai]), fetch: panelFetch })
  await plugin.settle()
  const snap = await plugin.sendFromPanel({ type: 'account.remove', id: 'wb_ai' }, (m) => m.type === 'snapshot')
  assert.deepEqual(snap.data.accounts.map((a) => a.id), ['wb_cn'])
  assert.equal(plugin.store.get('account:wb_ai'), undefined)

  const started = await plugin.sendFromPanel({ type: 'login.start', site: 'workbuddy-ai' }, (m) => m.type === 'login.started')
  assert.equal(started.login.site, 'workbuddy-ai')
  assert.ok(started.login.url.startsWith('https://copilot.tencent.com/login?panel=1'))
  assert.ok(plugin.opened.includes(started.login.url))
  const snap2 = await plugin.sendFromPanel({ type: 'login.cancel', id: started.login.id }, (m) => m.type === 'snapshot')
  assert.equal(snap2.data.logins.length, 0)

  const unknown = await plugin.sendFromPanel({ type: 'does.not.exist' }, (m) => m.type === 'error')
  assert.ok(unknown.message.includes('未知操作'))
})

test('the native fallback list, action and tools answer from the same state', async () => {
  const cn = makeAccount({ id: 'wb_cn', credits: { total: 50, at: Date.now() }, streak: { days: 2 } })
  const plugin = loadPlugin({ storage: storageWithAccounts([cn]), fetch: panelFetch })
  await plugin.settle()
  const view = await plugin.emit('view.data', { view: 'overview', params: {} })
  assert.equal(view[0].rows[0].title, '测试账号')
  assert.ok(view[0].rows[0].subtitle.includes('积分 50'))
  const action = await plugin.emit('action.run', { action: 'open' })
  assert.deepEqual(action[0], { open: { view: 'panel' } })
  const status = await plugin.exports.status({})
  assert.ok(status.includes('WorkBuddy 账号：1 个，可用 1 个'))
  // The default fixture's /v3/config returns no models, so no real list is written and the failure placeholder is shown.
  assert.ok(status.includes('模型供应商 WorkBuddy (国内版)：已注入占位（模型目录读取失败'), status)
  const checkin = await plugin.exports.checkin({ account: 'wb_cn' })
  assert.ok(checkin.includes('签到成功，+25 积分'))
})

test('panel login flow adds an account through the panel messages', async () => {
  const plugin = loadPlugin({ fetch: panelFetch })
  await plugin.settle()
  const started = await plugin.sendFromPanel({ type: 'login.start', site: 'workbuddy' }, (m) => m.type === 'login.started')
  const done = await plugin.sendFromPanel({ type: 'login.poll', id: started.login.id }, (m) => m.type === 'login.done')
  assert.equal(done.account.name, '面板账号')
  assert.equal(done.account.siteShort, '国内版')
  const snap = await plugin.waitFor(() => [...plugin.posted].reverse().map((p) => p.message).find((m) => m.type === 'snapshot' && m.data.accounts.length === 1))
  assert.equal(snap.data.accounts[0].name, '面板账号')
  assert.equal(plugin.notifications[0].title, 'WorkBuddy 已登录')
})

test('account.toggle persists routingEnabled while preserving order and weight (user model facts removed), and reflects in tools', async () => {
  const cn = makeAccount({ id: 'wb_cn', name: '国内主号' })
  const ai = makeAccount({ id: 'wb_ai', site: 'workbuddy-ai', name: '国际辅号' })
  const plugin = loadPlugin({
    storage: storageWithAccounts([cn, ai]),
    prefs: {
      routing: {
        mode: 'weight',
        accounts: {
          wb_cn: { enabled: true, order: 3, weight: 7, models: { 'glm-5.3': { price: 1.5, contextWindow: 128000 } } },
        },
        manual: { workbuddy: 'wb_cn', 'workbuddy-ai': '' },
      },
    },
    fetch: panelFetch,
  })
  await plugin.settle()

  const offSnap = await plugin.sendFromPanel({ type: 'account.toggle', id: 'wb_cn', enabled: false }, (m) => m.type === 'snapshot')
  assert.equal(offSnap.data.accounts.find((a) => a.id === 'wb_cn').routingEnabled, false)
  assert.equal(offSnap.data.accounts.find((a) => a.id === 'wb_ai').routingEnabled, true)
  const savedOff = plugin.store.get('prefs').routing
  assert.equal(savedOff.mode, 'weight')
  assert.equal(savedOff.accounts.wb_cn.enabled, false)
  assert.equal(savedOff.accounts.wb_cn.order, 3)
  assert.equal(savedOff.accounts.wb_cn.weight, 7)
  // User supplied per-model facts were removed in 0.4.24: old stored maps are dropped, routing uses /v3/config only.
  assert.equal(savedOff.accounts.wb_cn.models, undefined)

  const toolText = await plugin.exports.accounts({})
  assert.ok(toolText.includes('国内主号') && toolText.includes('未启用路由（仅签到/任务/续签）'), toolText)
  assert.ok(toolText.includes('国际辅号') && toolText.includes('已启用路由'), toolText)

  // Check-in and tasks still run for the routing-disabled account.
  const checkinRes = await plugin.exports.checkin({ account: 'wb_cn' })
  assert.ok(checkinRes.includes('签到成功，+25 积分'), checkinRes)
  const started = await plugin.sendFromPanel({ type: 'tasks.run', action: 'activity', id: 'wb_cn' }, (m) => m.type === 'job.started')
  assert.equal(started.job.progress.total, 1)
  const done = await plugin.waitFor(() => {
    const job = plugin.store.get('job')
    return job && job.state === 'done' && job.finishedAt ? job : null
  })
  assert.ok(done.message.includes('连登活跃：连续 4 天'), done.message)

  // Toggling back on restores routingEnabled while keeping routing config intact.
  const onSnap = await plugin.sendFromPanel({ type: 'account.toggle', id: 'wb_cn', enabled: true }, (m) => m.type === 'snapshot')
  assert.equal(onSnap.data.accounts.find((a) => a.id === 'wb_cn').routingEnabled, true)
  assert.equal(plugin.store.get('prefs').routing.accounts.wb_cn.weight, 7)
})

test('user-facing find entries say 查找 instead of 筛选', () => {
  const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8')
  const panel = read('sh.kettu/ui/panel.js')
  assert.ok(!panel.includes('筛选'), 'panel.js has no 筛选 copy')
  assert.ok(panel.includes("modelClearFilters: '清除查找'"), 'clear-find button uses 清除查找')
  assert.ok(panel.includes('可搜索和查找'), 'model pick hint uses 查找')
  const main = read('src/80-main.js')
  assert.ok(!main.includes('筛选'), 'checkin empty message has no 筛选')
  assert.ok(main.includes('或在查找条件下不存在'), 'checkin empty message uses 查找')
  const manifest = JSON.parse(read('plugin.json'))
  assert.ok(!manifest.locales['zh-CN'].about.includes('筛选'), 'about has no 筛选')
  assert.ok(manifest.locales['zh-CN'].about.includes('搜索、查找'), 'about uses 查找')
})
