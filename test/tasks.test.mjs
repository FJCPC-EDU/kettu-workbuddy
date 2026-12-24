import test from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin, apiResponse, apiError, makeAccount, storageWithAccounts } from './helpers.mjs'

const pathOf = (url) => new URL(url).pathname
const waitJob = async (plugin, timeout = 4000) =>
  await plugin.waitFor(() => {
    const job = plugin.store.get('job')
    return job && job.state !== 'running' && job.finishedAt ? job : null
  }, timeout)

test('growth tasks: accept, report the event, verify progress and claim', async () => {
  let accepted = false
  let reported = false
  let claimed = false
  const account = makeAccount()
  const fetch = async (url, init) => {
    const path = pathOf(url)
    const mp = init.headers && init.headers['X-Client-Platform'] === 'miniprogram'
    if (path === '/v2/activity/growth/subscribe-task/status') return apiResponse({})
    if (path === '/v2/activity/growth/tasks') {
      if (mp) return apiResponse({ tasks: [] })
      // Growth-center calls carry WorkBuddy's client headers.
      assert.equal(init.headers['X-Product'], 'SaaS')
      assert.equal(init.headers['X-IDE-Type'], 'WorkBuddy')
      assert.ok(/^WorkBuddy\/5\.13\.2 /.test(init.headers['User-Agent']))
      return apiResponse({
        tasks: [
          {
            task_code: 'chat_5',
            title: '完成 1 次对话',
            accept_status: claimed ? 'claimed' : accepted ? 'accepted' : 'not_accepted',
            task_type: 'manual',
            progress: { current: reported ? 1 : 0, target: 1 },
            reward_credit: 20,
            reward_energy: 5,
          },
        ],
      })
    }
    if (path === '/v2/activity/growth/tasks/accept') {
      assert.deepEqual(JSON.parse(init.body), { task_codes: ['chat_5'] })
      accepted = true
      return apiResponse({ results: [{ task_code: 'chat_5', status: 'accepted' }] })
    }
    if (path === '/v2/report') {
      const events = JSON.parse(init.body)
      assert.ok(Array.isArray(events))
      assert.equal(events[0].eventCode, 'chat_request_send')
      assert.equal(events[0].userId, account.uid)
      assert.equal(events[0].requestModelId, 'deepseek-v4-flash')
      reported = true
      return apiResponse({})
    }
    if (path === '/activity/growth/tasks/chat_5/claim') {
      claimed = true
      return apiResponse({ credit: 20, energy: 5 })
    }
    return apiResponse({})
  }
  const plugin = loadPlugin({ storage: storageWithAccounts([account]), fetch })
  await plugin.settle()
  const start = await plugin.exports.run_tasks({ action: 'tasks' })
  assert.ok(start.includes('已开始'))
  const job = await waitJob(plugin)
  assert.equal(job.state, 'done')
  assert.ok(job.message.includes('成长任务'), job.message)
  assert.ok(job.results[0].text.includes('领奖 1 项'), job.results[0].text)
  assert.ok(claimed)
  const paths = plugin.requests.map((r) => pathOf(r.url))
  const order = ['/v2/activity/growth/subscribe-task/status', '/v2/activity/growth/tasks', '/v2/activity/growth/tasks/accept', '/v2/report', '/activity/growth/tasks/chat_5/claim']
  let at = -1
  for (const p of order) {
    const next = paths.indexOf(p, at + 1)
    assert.ok(next > at, 'expected ' + p + ' in order: ' + paths.join(', '))
    at = next
  }
  const logText = JSON.stringify(plugin.store.get('log'))
  assert.ok(logText.includes('已领奖'))
})

test('sweep only accepts and claims reached tasks and sends no behaviour report', async () => {
  let accepted = false
  let claimed = false
  const fetch = async (url, init) => {
    const path = pathOf(url)
    if (path === '/v2/activity/growth/tasks') {
      if (init.headers && init.headers['X-Client-Platform'] === 'miniprogram') return apiResponse({ tasks: [] })
      return apiResponse({
        tasks: [
          { task_code: 'first_buddy', title: '首个 Buddy', accept_status: accepted ? 'accepted' : 'not_accepted', task_type: 'manual', progress: { current: 1, target: 1 } },
          { task_code: 'chat_5', title: '对话', accept_status: 'accepted', task_type: 'manual', progress: { current: 0, target: 5 } },
        ],
      })
    }
    if (path === '/v2/activity/growth/tasks/accept') {
      accepted = true
      return apiResponse({ results: [{ task_code: 'first_buddy', status: 'accepted' }] })
    }
    if (path === '/activity/growth/tasks/first_buddy/claim') {
      claimed = true
      return apiResponse({ credit: 10, energy: 2 })
    }
    return apiResponse({})
  }
  const plugin = loadPlugin({ storage: storageWithAccounts([makeAccount()]), fetch })
  await plugin.settle()
  await plugin.exports.run_tasks({ action: 'sweep' })
  const job = await waitJob(plugin)
  assert.equal(job.state, 'done')
  assert.ok(job.results[0].text.includes('补领：接取 1 项，领取 1 项 +10 积分'), job.results[0].text)
  assert.ok(accepted && claimed)
  assert.equal(plugin.requests.filter((r) => pathOf(r.url) === '/v2/report').length, 0)
})

test('activity reports a chat and confirms the streak (China build)', async () => {
  const account = makeAccount()
  const fetch = async (url, init) => {
    const path = pathOf(url)
    if (path === '/v2/report') {
      const events = JSON.parse(init.body)
      assert.equal(events[0].eventCode, 'chat_request_send')
      assert.equal(events[0].requestModelId, 'deepseek-v4-flash')
      return apiResponse({})
    }
    if (path === '/activity/growth/streak') return apiResponse({ streak: { days: 8 } })
    return apiResponse({})
  }
  const plugin = loadPlugin({ storage: storageWithAccounts([account]), fetch })
  await plugin.settle()
  await plugin.exports.run_tasks({ action: 'activity' })
  const job = await waitJob(plugin)
  assert.equal(job.state, 'done')
  assert.equal(job.results[0].text, '连登活跃：连续 8 天')
  // The same day's second run is skipped.
  await plugin.exports.run_tasks({ action: 'activity' })
  await plugin.waitFor(() => plugin.store.get('job').id !== job.id && plugin.store.get('job').state === 'done')
  assert.equal(plugin.requests.filter((r) => pathOf(r.url) === '/v2/report').length, 1)
})

test('WorkBuddy AI activity uses its own model and host; its growth tasks are not simulated', async () => {
  const account = makeAccount({ id: 'wb_ai', site: 'workbuddy-ai', name: 'AI 账号' })
  const fetch = async (url, init) => {
    const path = pathOf(url)
    if (path === '/v2/report') {
      assert.equal(new URL(url).host, 'www.workbuddy.ai')
      const events = JSON.parse(init.body)
      assert.equal(events[0].requestModelId, 'deepseek-v4.1-flash-sg')
      return apiResponse({})
    }
    if (path === '/activity/growth/streak') return apiResponse({ streak: { days: 2 } })
    if (path === '/v2/activity/growth/tasks') {
      return apiResponse({ tasks: [{ code: 'lvl_1', title: '用一次 WorkBuddy AI', status: 'available' }] })
    }
    return apiResponse({})
  }
  const plugin = loadPlugin({ storage: storageWithAccounts([account]), fetch })
  await plugin.settle()
  await plugin.exports.run_tasks({ action: 'all' })
  const job = await waitJob(plugin)
  assert.equal(job.state, 'done')
  assert.ok(job.results[0].text.includes('连登活跃：连续 2 天'), job.results[0].text)
  assert.equal(plugin.requests.filter((r) => pathOf(r.url) === '/v2/report').length, 1)
  // No cat travel request for the international build.
  assert.equal(plugin.requests.filter((r) => r.url.includes('/buddy/travel')).length, 0)
})

test('cat travel: claim the reward, then depart to the first location', async () => {
  let claimed = false
  let state = 'arrived'
  const fetch = async (url, init) => {
    const path = pathOf(url)
    if (path === '/activity/growth/buddy/travel/status') return apiResponse({ state: claimed ? state : 'arrived' })
    if (path === '/activity/growth/buddy/travel/claim') {
      claimed = true
      state = 'idle'
      return apiResponse({ reward_credit: 12 })
    }
    if (path === '/v2/activity/growth/tasks') return apiResponse({ tasks: [{ task_code: 'first_buddy', accept_status: 'claimed' }] })
    if (path === '/activity/growth/buddy/travel/config') return apiResponse({ locations: [{ id: 'loc-1', name: '咖啡馆' }] })
    if (path === '/activity/growth/buddy/travel/depart') {
      assert.deepEqual(JSON.parse(init.body), { location_id: 'loc-1' })
      return apiResponse({ state: 'traveling' })
    }
    return apiResponse({})
  }
  const plugin = loadPlugin({ storage: storageWithAccounts([makeAccount()]), fetch })
  await plugin.settle()
  await plugin.exports.run_tasks({ action: 'travel' })
  const job = await waitJob(plugin)
  assert.equal(job.state, 'done')
  assert.ok(job.results[0].text.includes('猫猫旅行'), job.results[0].text)
  assert.ok(claimed)
  const logText = JSON.stringify(plugin.store.get('log'))
  assert.ok(logText.includes('猫猫归来：已领取 12 积分'))
  assert.ok(logText.includes('猫猫已出发：咖啡馆'))
})

test('streak benefits: make-up card, tier redeem, lottery, starter gift and compensation', async () => {
  let streakCalls = 0
  const now = Date.parse('2026-12-24T10:00:00+08:00')
  const fetch = async (url) => {
    const path = pathOf(url)
    if (path === '/activity/growth/heatmap') return apiResponse({ cells: [{ date: '2026-12-23', score: 0 }] })
    if (path === '/activity/growth/streak') {
      streakCalls++
      if (streakCalls === 1) {
        return apiResponse({ streak: { days: 5, next_tier: '14d' }, makeup_cards: { balance: 1 }, redemption_status: { tiers: [{ tier: '14d', days: 14, credit: 50 }], tier_14d_status: 'available' } })
      }
      return apiResponse({ streak: { days: 6 }, makeup_cards: { balance: 0 }, redemption_status: { tiers: [{ tier: '14d', days: 14, credit: 50 }], tier_14d_status: 'available' } })
    }
    if (path === '/activity/growth/makeup-cards/use') return apiResponse({})
    if (path === '/activity/growth/redeem') return apiResponse({})
    if (path === '/activity/growth/lottery/summary') return apiResponse({ chances: 1 })
    if (path === '/activity/growth/lottery/draw') return apiResponse({ prize_name: '5 积分', prize_type: 'credit' })
    if (path === '/billing/meter/claim-gift') return apiResponse({ credit: 5 })
    if (path === '/billing/meter/compensation-status') return apiResponse({ active: false })
    return apiResponse({})
  }
  const plugin = loadPlugin({ storage: storageWithAccounts([makeAccount({ expires: Date.parse('2027-06-01T00:00:00Z'), refreshExpiresAt: Date.parse('2027-07-01T00:00:00Z') })]), fetch, now })
  await plugin.settle()
  await plugin.exports.run_tasks({ action: 'bonus' })
  const job = await waitJob(plugin)
  assert.equal(job.state, 'done')
  assert.ok(job.results[0].text.includes('连登福利：连续 6 天，抽奖 1 次'), job.results[0].text)
  const paths = plugin.requests.map((r) => pathOf(r.url))
  for (const p of ['/activity/growth/makeup-cards/use', '/activity/growth/redeem', '/activity/growth/lottery/draw', '/billing/meter/claim-gift', '/billing/meter/compensation-status']) {
    assert.ok(paths.includes(p), 'missing ' + p + ' in ' + paths.join(', '))
  }
  const logText = JSON.stringify(plugin.store.get('log'))
  assert.ok(logText.includes('已使用 1 张补签卡补签 2026-12-23'))
  assert.ok(logText.includes('成长抽奖 1/1：5 积分'))
  assert.ok(logText.includes('官方补偿：当前没有补偿活动'))
})

test('the night task only reports inside 23:00-08:00 Beijing time', async () => {
  const run = async (iso) => {
    let reported = false
    const fetch = async (url, init) => {
      const path = pathOf(url)
      if (path === '/v2/activity/growth/tasks') {
        if (init.headers && init.headers['X-Client-Platform'] === 'miniprogram') return apiResponse({ tasks: [] })
        return apiResponse({ tasks: [{ task_code: 'black_cat', title: '夜猫子任务', accept_status: reported ? 'completed' : 'accepted', task_type: 'manual', progress: { current: 0, target: 1 } }] })
      }
      if (path === '/v2/report') {
        const events = JSON.parse(init.body)
        assert.equal(events[0].eventCode, 'chat_request_send')
        assert.equal(events[0].mode, 'night')
        reported = true
        return apiResponse({})
      }
      if (path === '/activity/growth/tasks/black_cat/claim') return apiResponse({ credit: 5 })
      return apiResponse({})
    }
    const far = { expires: Date.parse('2027-06-01T00:00:00Z'), refreshExpiresAt: Date.parse('2027-07-01T00:00:00Z') }
    const plugin = loadPlugin({ storage: storageWithAccounts([makeAccount(far)]), fetch, now: Date.parse(iso) })
    await plugin.settle()
    await plugin.exports.run_tasks({ action: 'night' })
    const job = await waitJob(plugin)
    return { plugin, job, reported }
  }
  const night = await run('2026-12-24T01:01:00+08:00')
  assert.equal(night.reported, true)
  assert.equal(night.job.state, 'done')
  assert.ok(night.job.results[0].text.includes('领奖 1 项'), night.job.results[0].text)

  const day = await run('2026-12-24T12:00:00+08:00')
  assert.equal(day.reported, false)
  assert.equal(day.job.state, 'done')
  assert.ok(day.job.results[0].text.includes('领奖 0 项'), day.job.results[0].text)
})

test('enterprise accounts skip personal growth tasks', async () => {
  const team = makeAccount({ enterpriseId: 'ent-1', enterpriseName: '示例团队' })
  const plugin = loadPlugin({ storage: storageWithAccounts([team]), fetch: async () => apiResponse({}) })
  await plugin.settle()
  await plugin.exports.run_tasks({ action: 'all' })
  const job = await waitJob(plugin)
  assert.equal(job.state, 'done')
  assert.equal(job.results[0].text, '企业账号跳过')
  assert.equal(plugin.requests.filter((r) => r.url.includes('workbuddy')).length, 0)
})

test('skill share stays off by default and runs when enabled', async () => {
  const build = async (skill_share) => {
    let shared = false
    const requests = []
    const fetch = async (url, init) => {
      requests.push({ url, init })
      const path = pathOf(url)
      if (path === '/v2/activity/growth/tasks') {
        if (init.headers && init.headers['X-Client-Platform'] === 'miniprogram') return apiResponse({ tasks: [] })
        return apiResponse({
          tasks: [{ task_code: 'skill_share', title: '分享技能', accept_status: shared ? 'completed' : 'accepted', task_type: 'manual', progress: { current: 0, target: 1 } }],
        })
      }
      if (path === '/v2/operation-platform/market/skill/list') {
        assert.equal(new URL(url).host, 'www.codebuddy.cn')
        return apiResponse({ skills: [{ skill_id: 'skill_2097350077599879168', name: 'pptx', description_zh: '演示' }] })
      }
      if (path === '/api/v2/open-platform/asset-shares/c2c/channels') {
        assert.equal(new URL(url).host, 'open.workbuddy.cn')
        return apiResponse({ channel_id: 'ch-1', share_code: 'sc-1', ways: [{ share_way: 'link', resource_ref: 'https://example.test/s' }] })
      }
      if (path === '/v2/report') {
        const events = JSON.parse(init.body)
        assert.equal(events[0].eventCode, 'skill_share_channel_action')
        assert.equal(events[0].id, 'ch-1')
        assert.equal(events[0].username, '测试账号')
        shared = true
        return apiResponse({})
      }
      if (path === '/activity/growth/tasks/skill_share/claim') {
        shared = 'claimed'
        return apiResponse({ credit: 15 })
      }
      return apiResponse({})
    }
    const plugin = loadPlugin({ storage: storageWithAccounts([makeAccount()]), fetch, prefs: { skillShare: skill_share } })
    await plugin.settle()
    await plugin.exports.run_tasks({ action: 'tasks' })
    const job = await waitJob(plugin)
    return { plugin, job, requests }
  }
  const off = await build(false)
  assert.equal(off.job.state, 'done')
  assert.equal(off.requests.filter((r) => r.url.includes('market/skill/list')).length, 0)
  assert.equal(off.requests.filter((r) => pathOf(r.url) === '/v2/report').length, 0)

  const on = await build(true)
  assert.equal(on.job.state, 'done')
  assert.ok(on.plugin.store.get('log')[0].text.includes('已领奖') || JSON.stringify(on.plugin.store.get('log')).includes('已领奖'))
  assert.equal(on.requests.filter((r) => pathOf(r.url) === '/v2/report').length, 1)
})

test('a 429 is retried and a restricted account is recorded', async () => {
  const account = makeAccount()
  let attempts = 0
  const fetch = async (url, init) => {
    const path = pathOf(url)
    if (path === '/v2/activity/growth/tasks') {
      if (init.headers && init.headers['X-Client-Platform'] === 'miniprogram') return apiResponse({ tasks: [] })
      attempts++
      if (attempts === 1) return apiError(429, { code: 429, msg: 'too many requests' })
      return apiResponse({ tasks: [{ task_code: 'unknown_new_task', title: '新任务', accept_status: 'accepted', task_type: 'manual', progress: { current: 0, target: 1 } }] })
    }
    return apiResponse({})
  }
  const plugin = loadPlugin({ storage: storageWithAccounts([account]), fetch })
  await plugin.settle()
  await plugin.exports.run_tasks({ action: 'tasks' })
  const job = await waitJob(plugin)
  assert.equal(job.state, 'done')
  assert.ok(job.results[0].text.includes('1 项需手动'), job.results[0].text)
  assert.equal(attempts, 2)
})
