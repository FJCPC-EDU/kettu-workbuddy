import test from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin, makeAccount, storageWithAccounts, apiResponse, apiError } from './helpers.mjs'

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
          { task_code: 'ai_chat', title: '对话', accept_status: listCount <= 2 ? 'not_accepted' : 'accepted', progress: { current: 0, target: 3 }, reward_credit: 100 },
          { task_code: 'expert', title: '专家', accept_status: 'completed', progress: { current: 1, target: 1 }, reward_credit: 50 },
        ] })
      }
      if (u.pathname.endsWith('/get-user-resource')) return apiResponse({ Accounts: [] })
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

test('serial sweep takes all batches, rechecks progress and prevents duplicate claims', async () => {
  const gaps = [], batches = [], claims = []
  const accounts = [{ routingEnabled: false }, {}, { enterpriseId: 'org' }, { site: 'workbuddy-ai' }, { expired: true }, { authPauseUntil: Date.now() + 60000 }].map((a,i) => makeAccount({ id: 'wb_test' + i, uid: 'user' + i, ...a }))
  const plugin = loadPlugin({ storage: storageWithAccounts(accounts), prefs: { autoCheckin: false, registerProviders: false },
    hooks: { accountGap: async (ms, kind) => { if (kind === 'tasks') gaps.push(ms) } },
    fetch: async (url, init) => {
      const path = new URL(url).pathname
      const accepted = batches.length > (init.headers['X-User-Id'] === 'user1' ? 3 : 0)
      if (path.endsWith('/growth/tasks')) return apiResponse({ tasks: [
        ...Array.from({ length: 41 }, (_, i) => ({ task_code: 'expert_use_' + i, accept_status: accepted ? 'accepted' : 'not_accepted', current: accepted && i === 1 ? 1 : 0, target: 1 })),
        { task_code: 'first_buddy', accept_status: 'auto', status: 'completed' },
        { task_code: 'chat_5', locked: true, status: 'completed' }, { task_code: 'ai_chat', current: 0, target: 0 },
        { task_code: 'expert', accept_status: 'claimed', status: 'completed' }, { task_code: 'Buddy_App', status: 'completed' },
        { task_code: 'unknown', accept_status: 'not_accepted' }, { task_code: 'Expert_Philanthropy', status: 'completed' },
      ] })
      if (path.endsWith('/accept')) {
        const codes = JSON.parse(init.body).task_codes
        batches.push(codes.length)
        return apiResponse({ results: codes.map(task_code => ({ task_code, status: 'accepted' })) })
      }
      if (path.endsWith('/claim')) { claims.push(path.split('/').at(-2)); return apiResponse({ credit: 5 }) }
      return apiResponse({ Accounts: [] })
    } })
  await plugin.settle()
  await plugin.sendFromPanel({ type: 'tasks.sweep', accountIds: [] })
  assert.deepEqual(claims, [])
  const messages = await plugin.sendFromPanel({ type: 'tasks.sweep' })
  assert.deepEqual(batches, [20, 20, 1, 20, 20, 1])
  assert.deepEqual(claims, ['first_buddy', 'expert_use_1', 'first_buddy', 'expert_use_1'])
  assert.equal(gaps.length, 1)
  assert.ok(gaps[0] >= 300 && gaps[0] < 800)
  assert.match(messages.find(m => m.type === 'toast').message, /20 积分/)
  await plugin.sendFromPanel({ type: 'tasks.sweep', mode: 'claimOnly' })
  assert.equal(claims.length, 4)
})

test('read-only sections redact data and incomplete status cannot authorize check-in', async () => {
  const a = makeAccount(), writes = []
  const plugin = loadPlugin({ storage: storageWithAccounts([a]), prefs: { autoCheckin: false, registerProviders: false },
    fetch: async (url, init) => {
      const path = new URL(url).pathname
      if (init.method === 'POST') writes.push(path)
      if (path.endsWith('/travel/status')) return apiResponse({ state: 'arrived', location: { name: a.access }, reward_credit: 10 })
      if (path.endsWith('/config')) return apiResponse({ config: { in_period: true } })
      return apiResponse({ active: true })
    } })
  await plugin.settle()
  for (const section of ['travel', 'box', 'streak', 'benefits']) {
    const m = await plugin.sendFromPanel({ type: 'tasks.refresh', section }, m => m.saved === 'tasks.refresh')
    assert.ok(m.data.tasks.accounts[0].sections[section].items.length)
    assert.ok(!JSON.stringify(m.data.tasks).includes(a.access))
  }
  await plugin.exports.checkin({})
  assert.equal(plugin.store.get('account:' + a.id).checkin.outcome, 'failed')
  assert.deepEqual(writes.filter(p => /claim|accept|daily-checkin|open|draw|viewed|report|depart|redeem/.test(p)), [])
})

test('claim-only stops on authorization failure or rate limit and never repeats an ambiguous write', async () => {
  for (const status of [401, 429, 200]) {
    const account = makeAccount()
    const writes = []
    const plugin = loadPlugin({ storage: storageWithAccounts([account]), prefs: { registerProviders: false, autoCheckin: false },
      fetch: async (url, init) => {
        const path = new URL(url).pathname
        if (path.endsWith('/growth/tasks')) return apiResponse({ tasks: [
          { task_code: 'ai_chat', status: 'claimable' }, { task_code: 'expert', status: 'not_accepted' },
        ] })
        if (init.method === 'POST' && path.includes('/growth/')) {
          writes.push(path)
          if (status === 200) return { status, headers: {}, body: 'broken' }
          return apiError(status, { code: status === 401 ? 12153 : 429, msg: account.access })
        }
        return apiResponse({})
      } })
    await plugin.settle()
    const sweep = () => plugin.sendFromPanel({ type: 'tasks.sweep', mode: 'claimOnly', accountIds: [account.id] })
    const messages = await sweep()
    assert.ok(!JSON.stringify(messages).includes(account.access))
    if (status !== 429) await sweep()
    assert.deepEqual(writes, ['/activity/growth/tasks/ai_chat/claim'])
    if (status === 401) {
      assert.equal(plugin.store.get('account:' + account.id).authPauseUntil, undefined)
      assert.ok(plugin.store.get('tasks:v2:' + account.id).pauseUntil > Date.now())
    }
  }
})
