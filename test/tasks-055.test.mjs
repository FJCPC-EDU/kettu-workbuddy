import test from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin, makeAccount, storageWithAccounts, apiResponse } from './helpers.mjs'

test('tasks: lists official growth tasks, hides manual-only ones and folds completed', async () => {
  const account = makeAccount({ id: 'wb_task1', name: '任务号' })
  const now = Date.now()
  const seen = []
  const plugin = loadPlugin({
    storage: storageWithAccounts([account]),
    prefs: { registerProviders: false, autoCheckin: false },
    fetch: async (url, init) => {
      const u = new URL(url)
      seen.push({ path: u.pathname, method: (init && init.method) || 'GET' })
      if (u.pathname === '/v2/activity/growth/tasks') {
        return apiResponse({
          tasks: [
            { task_code: 'ai_chat', title: '与 AI 对话3次', description: '聊三次', accept_status: 'accepted', progress: { current: 1, target: 3 }, reward_credit: 100 },
            { task_code: 'expert', title: '召唤专家', accept_status: 'completed', progress: { current: 1, target: 1 }, reward_credit: 50 },
            { task_code: 'wb_wechat_oa_subscribe_task', title: '关注官方公众号', accept_status: 'not_accepted', reward_credit: 100 },
            { task_code: 'wb_finder_follow', title: '关注「腾讯 WorkBuddy」公众号与视频号', accept_status: 'accepted', progress: { current: 0, target: 1 }, reward_credit: 50 },
            { task_code: 'old_task', title: '旧任务', accept_status: 'claimed', progress: { current: 1, target: 1 }, reward_credit: 20 },
          ],
        })
      }
      return apiResponse({})
    },
  })
  await plugin.settle()
  const snap = await plugin.sendFromPanel({ type: 'tasks.refresh' }, (m) => m.type === 'snapshot' && m.saved === 'tasks.refresh')
  const row = snap.data.tasks.accounts.find((a) => a.id === 'wb_task1')
  assert.ok(row, 'account task row exists')
  const codes = row.open.map((t) => t.code)
  assert.deepEqual(codes.sort(), ['ai_chat', 'expert'])
  assert.equal(codes.includes('wb_wechat_oa_subscribe_task'), false, 'manual-only task hidden')
  assert.equal(codes.includes('wb_finder_follow'), false, 'manual follow task hidden by title')
  assert.equal(row.done.length, 1)
  assert.equal(row.done[0].code, 'old_task')
  assert.equal(row.open.find((t) => t.code === 'expert').action, 'claim')
  assert.equal(row.open.find((t) => t.code === 'ai_chat').action, 'progress')
  assert.ok(seen.some((s) => s.path === '/v2/activity/growth/tasks'))
})

test('tasks: accept and claim use the official endpoints and refresh the list', async () => {
  const account = makeAccount({ id: 'wb_task2', name: '任务号二' })
  const calls = []
  let listCount = 0
  const plugin = loadPlugin({
    storage: storageWithAccounts([account]),
    prefs: { registerProviders: false, autoCheckin: false },
    fetch: async (url, init) => {
      const u = new URL(url)
      calls.push({ path: u.pathname, method: (init && init.method) || 'GET', body: init && init.body })
      if (u.pathname === '/v2/activity/growth/tasks') {
        listCount++
        return apiResponse({ tasks: [
          { task_code: 'ai_chat', title: '对话', accept_status: listCount === 1 ? 'not_accepted' : 'accepted', progress: { current: 0, target: 3 }, reward_credit: 100 },
          { task_code: 'expert', title: '专家', accept_status: 'completed', progress: { current: 1, target: 1 }, reward_credit: 50 },
        ] })
      }
      if (u.pathname === '/v2/activity/growth/tasks/accept') return apiResponse({ results: [{ task_code: 'ai_chat', status: 'accepted' }] })
      if (u.pathname === '/activity/growth/tasks/expert/claim') return apiResponse({ credit: 50 })
      return apiResponse({})
    },
  })
  await plugin.settle()
  await plugin.sendFromPanel({ type: 'tasks.refresh' }, (m) => m.type === 'snapshot' && m.saved === 'tasks.refresh')
  const accepted = await plugin.sendFromPanel({ type: 'tasks.accept', account: 'wb_task2', code: 'ai_chat' }, (m) => m.type === 'snapshot' && m.saved === 'tasks.accept')
  assert.ok(accepted)
  const claim = await plugin.sendFromPanel({ type: 'tasks.claim', account: 'wb_task2', code: 'expert' }, (m) => m.type === 'toast' && m.tone === 'ok')
  assert.match(claim.message, /50/)
  assert.ok(calls.some((c) => c.path === '/v2/activity/growth/tasks/accept' && c.method === 'POST'))
  assert.ok(calls.some((c) => c.path === '/activity/growth/tasks/expert/claim' && c.method === 'POST'))
})

test('account card shows a limited-model card for each blocked model, not only deepseek', async () => {
  const account = makeAccount({ id: 'wb_ml1', name: '限额号' })
  const now = Date.now()
  const until = now + 60 * 60 * 1000
  const routing = { blocks: { ['wb_ml1|hy4.1-flash']: { reason: 'model-quota', until, at: now, loginAt: account.loginAt || 0 }, ['wb_ml1|deepseek-v4.1-flash']: { reason: 'model-quota', until, at: now, loginAt: account.loginAt || 0 } } }
  const plugin = loadPlugin({
    storage: Object.assign(storageWithAccounts([account]), { 'routing-state': routing }),
    prefs: { registerProviders: false, autoCheckin: false },
  })
  await plugin.settle()
  const snap = await plugin.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  const limits = snap.data.accounts.find((a) => a.id === 'wb_ml1').modelLimits
  const models = limits.map((l) => l.model)
  assert.ok(models.includes('hy4.1-flash'), JSON.stringify(models))
  assert.ok(models.includes('deepseek-v4.1-flash'), JSON.stringify(models))
  assert.equal(limits.find((l) => l.model === 'hy4.1-flash').blocked, true)
})
