import test from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin, apiResponse, apiError, makeAccount, storageWithAccounts } from './helpers.mjs'

const pathOf = (url) => new URL(url).pathname
const FAR = { expires: Date.parse('2027-06-01T00:00:00Z'), refreshExpiresAt: Date.parse('2027-07-01T00:00:00Z') }

test('check-in claims the daily credit when today is unchecked', async () => {
  const account = makeAccount()
  const fetch = async (url, init) => {
    const path = pathOf(url)
    if (path === '/v2/billing/meter/checkin-activity-status') {
      assert.equal(init.method, 'POST')
      assert.equal(init.headers.Authorization, 'Bearer ' + account.access)
      assert.equal(init.headers['X-User-Id'], account.uid)
      assert.equal(init.headers['X-IDE-Type'], 'WorkBuddy')
      return apiResponse({ active: true, today_checked_in: false })
    }
    if (path === '/v2/billing/meter/daily-checkin') return apiResponse({ credit: 100, streak_days: 7, message: 'ok' })
    return apiResponse({})
  }
  const plugin = loadPlugin({ storage: storageWithAccounts([account]), fetch })
  await plugin.settle()
  const text = await plugin.exports.checkin({})
  assert.ok(text.includes('签到成功，+100 积分，连续 7 天'), text)
  const stored = plugin.store.get('account:' + account.id)
  assert.equal(stored.checkin.outcome, 'claimed')
  assert.equal(stored.checkin.credit, 100)
  assert.equal(stored.checkin.day, plugin.store.get('account:' + account.id).checkin.day)
})

test('check-in reports an already checked day without claiming again', async () => {
  let claims = 0
  const plugin = loadPlugin({
    storage: storageWithAccounts([makeAccount()]),
    fetch: async (url) => {
      const path = pathOf(url)
      if (path === '/v2/billing/meter/checkin-activity-status') return apiResponse({ active: true, today_checked_in: true, today_credit: 50, streak_days: 3 })
      if (path === '/v2/billing/meter/daily-checkin') claims++
      return apiResponse({})
    },
  })
  await plugin.settle()
  const text = await plugin.exports.checkin({})
  assert.ok(text.includes('今日已签到，+50 积分'), text)
  assert.equal(claims, 0)
})

test('check-in handles inactive activity, ineligible answers and security blocks', async () => {
  const cases = [
    { name: 'inactive', status: apiResponse({ active: false }), expect: '当前没有签到活动' },
    { name: 'ineligible', status: apiResponse({ active: true, today_checked_in: false }), claim: apiError(200, { code: 1002, msg: 'not eligible' }), expect: '不可签到' },
    { name: 'blocked', status: apiResponse({ active: true, today_checked_in: false }), claim: apiError(200, { code: 10000, msg: 'This check-in was blocked for security reasons.' }), expect: '签到失败' },
  ]
  for (const item of cases) {
    let claimCalls = 0
    const plugin = loadPlugin({
      storage: storageWithAccounts([makeAccount()]),
      fetch: async (url) => {
        const path = pathOf(url)
        if (path === '/v2/billing/meter/checkin-activity-status') return item.status
        if (path === '/v2/billing/meter/daily-checkin') {
          claimCalls++
          return item.claim || apiResponse({})
        }
        return apiResponse({})
      },
    })
    await plugin.settle()
    const text = await plugin.exports.checkin({})
    assert.ok(text.includes(item.expect), item.name + ': ' + text)
    if (item.name === 'blocked') assert.equal(claimCalls, 1, 'a security block is not retried')
  }
})

test('credits read personal packages and the enterprise allowance', async () => {
  const personal = makeAccount({ id: 'wb_p', credits: undefined })
  const team = makeAccount({ id: 'wb_e', uid: 'u-2', name: '企业号', enterpriseId: 'ent-1', credits: undefined })
  const fetch = async (url) => {
    const path = pathOf(url)
    if (path === '/billing/meter/get-user-resource') {
      return apiResponse({
        Response: {
          Data: {
            Accounts: [
              { PackageName: '赠送', CapacityUnit: 'credit', CapacityRemain: 10, CycleEndTime: '2099-01-01 00:00:00' },
              { PackageName: '签到', CapacityUnit: 'credit', CapacityRemain: 2.5, CycleEndTime: '2020-01-01 00:00:00' },
              { PackageName: '资源点', CapacityUnit: 'point', CapacityRemain: 999 },
            ],
          },
        },
      })
    }
    if (path === '/billing/meter/get-enterprise-user-usage') return apiResponse({ limitNum: 500, credit: 120, cycleResetTime: '2099-01-01 00:00:00' })
    if (path === '/v2/billing/meter/checkin-activity-status') return apiResponse({ active: false })
    if (path === '/activity/growth/streak') return apiResponse({ streak: { days: 1 } })
    return apiResponse({})
  }
  const plugin = loadPlugin({ storage: storageWithAccounts([personal, team]), fetch })
  await plugin.settle()
  const p1 = await plugin.sendFromPanel({ type: 'account.refresh', id: personal.id }, (m) => m.type === 'snapshot')
  const acc1 = p1.data.accounts.find((a) => a.id === personal.id)
  assert.equal(acc1.credits.total, 10) // the expired package and the point package are left out
  const p2 = await plugin.sendFromPanel({ type: 'account.refresh', id: team.id }, (m) => m.type === 'snapshot')
  const acc2 = p2.data.accounts.find((a) => a.id === team.id)
  assert.equal(acc2.credits.total, 380)
  assert.equal(acc2.credits.enterprise, true)
})

test('the background wake runs the scheduled check-in once per day and slot', async () => {
  const morning = Date.parse('2026-12-24T09:10:00+08:00')
  let claims = 0
  const fetch = async (url) => {
    const path = pathOf(url)
    if (path === '/v2/billing/meter/checkin-activity-status') return apiResponse({ active: true, today_checked_in: false })
    if (path === '/v2/billing/meter/daily-checkin') {
      claims++
      return apiResponse({ credit: 30, streak_days: 1 })
    }
    return apiResponse({})
  }
  const plugin = loadPlugin({ storage: storageWithAccounts([makeAccount(FAR)]), fetch, now: morning, prefs: { autoCheckin: true, checkinTime: '09:05' } })
  await plugin.settle()
  await plugin.emit('background.wake', { name: 'default' })
  await plugin.waitFor(() => {
    const job = plugin.store.get('job')
    return job && job.state === 'done'
  })
  assert.equal(claims, 1)
  const job = plugin.store.get('job')
  assert.ok(job.message.includes('签到成功，+30 积分'))
  assert.equal(plugin.notifications.length, 1)
  // A second wake the same day does not run it again.
  await plugin.emit('background.wake', { name: 'default' })
  await new Promise((resolve) => setTimeout(resolve, 40))
  assert.equal(claims, 1)
  const slots = plugin.store.get('runstate').slots
  assert.deepEqual(slots.checkin.slots, { '09:05': true })
  // Before the configured time it stays idle.
  const early = loadPlugin({ storage: storageWithAccounts([makeAccount(FAR)]), fetch, now: Date.parse('2026-12-24T08:50:00+08:00'), prefs: { autoCheckin: true, checkinTime: '09:05' } })
  await early.settle()
  await early.emit('background.wake', { name: 'default' })
  await new Promise((resolve) => setTimeout(resolve, 40))
  assert.equal(early.store.get('job'), undefined)
})

test('auto check-in can be switched off', async () => {
  let calls = 0
  // lastRefreshAt keeps the separate hourly account refresh from being due on this wake.
  const account = makeAccount({ lastRefreshAt: Date.parse('2026-12-24T22:30:00+08:00') })
  const plugin = loadPlugin({
    storage: storageWithAccounts([account]),
    now: Date.parse('2026-12-24T23:00:00+08:00'),
    prefs: { autoCheckin: false, registerProviders: false },
    fetch: async () => {
      calls++
      return apiResponse({})
    },
  })
  await plugin.settle()
  await plugin.emit('background.wake', { name: 'default' })
  await new Promise((resolve) => setTimeout(resolve, 40))
  assert.equal(calls, 0)
  assert.equal(plugin.store.get('job'), undefined)
})

test('the pending browser sign-in finishes on a background wake when the panel is closed', async () => {
  let polls = 0
  const plugin = loadPlugin({
    now: Date.parse('2026-12-24T10:00:00+08:00'),
    fetch: async (url) => {
      const path = pathOf(url)
      if (path === '/v2/plugin/auth/state') return apiResponse({ state: 'st-bg', authUrl: 'https://copilot.tencent.com/login?bg=1' })
      if (path === '/v2/plugin/auth/token') {
        polls++
        return apiResponse({ accessToken: 'bg-access-token', refreshToken: 'bg-refresh-token', expiresIn: 3600 })
      }
      if (path === '/v2/plugin/login/account') return apiResponse({ uid: 'u-bg', nickname: '后台登录', type: 'personal' })
      if (path === '/v2/billing/meter/checkin-activity-status') return apiResponse({ active: false })
      return apiResponse({})
    },
  })
  await plugin.settle()
  // Simulate a login started 2 seconds ago through the panel, with the panel gone afterwards.
  plugin.store.set('login-index', ['lg_bg'])
  plugin.store.set('login:lg_bg', { id: 'lg_bg', site: 'workbuddy', state: 'st-bg', url: 'https://copilot.tencent.com/login?bg=1', createdAt: plugin.clock.now - 2000, expiresAt: plugin.clock.now + 60000 })
  await plugin.emit('background.wake', { name: 'default' })
  await plugin.waitFor(() => plugin.store.get('account-index') && plugin.store.get('account-index').length === 1)
  assert.equal(polls, 1)
  const accounts = plugin.store.get('account-index').map((id) => plugin.store.get('account:' + id))
  assert.equal(accounts[0].name, '后台登录')
  assert.equal(accounts[0].access, 'bg-access-token')
  assert.deepEqual(plugin.store.get('login-index'), [])
})

test('B5: a restricted account skips scheduled check-in and tasks, but manual single-account check-in still works', async () => {
  const morning = Date.parse('2026-12-24T09:10:00+08:00')
  const restrictedAcc = makeAccount({ ...FAR, id: 'wb_res', uid: 'u-res', name: '受限账号', access: 'access-token-aaaa', refresh: 'refresh-token-aaaa' })
  const normalAcc = makeAccount({ ...FAR, id: 'wb_ok', uid: 'u-ok', name: '正常账号', access: 'access-token-bbbb', refresh: 'refresh-token-bbbb' })
  const claims = []
  let taskCalls = 0
  const fetch = async (url, init) => {
    const path = pathOf(url)
    if (path === '/v2/billing/meter/checkin-activity-status') return apiResponse({ active: true, today_checked_in: false })
    if (path === '/v2/billing/meter/daily-checkin') {
      claims.push(init.headers['X-User-Id'])
      return apiResponse({ credit: 30, streak_days: 1 })
    }
    if (path === '/v2/activity/growth/tasks') { taskCalls++; return apiResponse({ tasks: [] }) }
    return apiResponse({})
  }
  const storage = { ...storageWithAccounts([restrictedAcc, normalAcc]), runstate: { salt: '', slots: {}, restricted: { wb_res: '2026-12-24' } } }
  const plugin = loadPlugin({ storage, fetch, now: morning, prefs: { autoCheckin: true, checkinTime: '09:05', registerProviders: false } })
  await plugin.settle()
  await plugin.emit('background.wake', { name: 'default' })
  await plugin.waitFor(() => { const job = plugin.store.get('job'); return job && job.state === 'done' ? job : null })
  const auto = plugin.store.get('job')
  assert.deepEqual(auto.results.map((r) => r.accountId), ['wb_ok'], 'only the unrestricted account is in the scheduled check-in')
  assert.deepEqual(claims, ['u-ok'], 'the restricted account makes no scheduled check-in request')

  // Single-account manual check-in from the panel still goes through for the restricted account.
  const started = await plugin.sendFromPanel({ type: 'checkin.run', account: 'wb_res' }, (m) => m.type === 'job.started')
  await plugin.waitFor(() => { const job = plugin.store.get('job'); return job && job.state === 'done' && job.id === started.job.id ? job : null })
  const manual = plugin.store.get('job')
  assert.deepEqual(manual.results.map((r) => r.accountId), ['wb_res'])
  assert.ok(manual.results[0].ok && manual.results[0].text.includes('签到成功'), manual.results[0].text)
  assert.deepEqual(claims, ['u-ok', 'u-res'])

  // A scheduled task job would also pause the restricted account (manual tasks stay allowed by design).
  const stateNow = plugin.store.get('runstate')
  assert.equal(stateNow.restricted.wb_res, '2026-12-24')
  const scheduled = loadPlugin({ storage: { ...storageWithAccounts([restrictedAcc]), runstate: { salt: stateNow.salt, slots: {}, restricted: { wb_res: '2026-12-24' } } }, fetch, now: morning, prefs: { autoCheckin: false, autoTasks: true, taskTimes: '09:05', registerProviders: false } })
  await scheduled.settle()
  await scheduled.emit('background.wake', { name: 'default' })
  await scheduled.waitFor(() => { const job = scheduled.store.get('job'); return job && job.state === 'done' ? job : null })
  const taskJob = scheduled.store.get('job')
  assert.equal(taskJob.results[0].text.includes('自动任务已暂停'), true, JSON.stringify(taskJob.results))
  assert.equal(taskCalls, 0, 'no scheduled task request for the restricted account')
})
