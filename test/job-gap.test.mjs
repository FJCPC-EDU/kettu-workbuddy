import test from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin, apiResponse, makeAccount, storageWithAccounts } from './helpers.mjs'

const pathOf = (url) => new URL(url).pathname
const FAR = { expires: Date.parse('2027-06-01T00:00:00Z'), refreshExpiresAt: Date.parse('2027-07-01T00:00:00Z') }

const batchFetch = async (url) => {
  const path = pathOf(url)
  if (path === '/v2/billing/meter/checkin-activity-status') return apiResponse({ active: true, today_checked_in: false })
  if (path === '/v2/billing/meter/daily-checkin') return apiResponse({ credit: 10, streak_days: 1 })
  if (path === '/billing/meter/get-user-resource' || path === '/v2/billing/meter/get-user-resource') {
    return apiResponse({ Response: { Data: { Accounts: [{ PackageName: '赠送', CapacityUnit: 'credit', CapacityRemain: 10, CycleEndTime: '2099-01-01 00:00:00' }] } } })
  }
  if (path === '/activity/growth/streak') return apiResponse({ streak: { days: 2 } })
  if (path === '/v2/report') return apiResponse({})
  return apiResponse({})
}

const accountsOf = (n) =>
  Array.from({ length: n }, (_, i) => makeAccount({ ...FAR, id: 'wb_a' + (i + 1), uid: 'u-a' + (i + 1), name: '账号' + (i + 1), access: 'access-token-' + i, refresh: 'refresh-token-' + i }))

const jobDone = (plugin, id) =>
  plugin.waitFor(() => {
    const job = plugin.store.get('job')
    return job && job.state === 'done' && job.finishedAt && (!id || job.id === id) ? job : null
  })

test('check-in jobs wait a random 1–5 minutes between accounts, once per next account', async () => {
  const gaps = []
  const plugin = loadPlugin({
    storage: storageWithAccounts(accountsOf(4)),
    prefs: { autoCheckin: false, autoTasks: false, registerProviders: false },
    fetch: batchFetch,
    hooks: {
      accountGap: (ms, kind) => {
        gaps.push({ ms, kind })
        return Promise.resolve()
      },
    },
  })
  await plugin.settle()
  const started = await plugin.sendFromPanel({ type: 'checkin.run' }, (m) => m.type === 'job.started')
  assert.equal(started.job.progress.total, 4)
  await jobDone(plugin, started.job.id)
  assert.equal(gaps.length, 3, 'one wait between each pair of accounts, none after the last')
  for (const gap of gaps) {
    assert.equal(gap.kind, 'checkin')
    assert.ok(Number.isInteger(gap.ms), 'whole milliseconds: ' + gap.ms)
    assert.ok(gap.ms >= 60000 && gap.ms <= 300000, 'check-in gap in [60000, 300000]: ' + gap.ms)
  }
})

test('tasks and refresh jobs wait a random 1–60 seconds between accounts', async () => {
  const gaps = []
  const plugin = loadPlugin({
    storage: storageWithAccounts(accountsOf(3)),
    prefs: { autoCheckin: false, autoTasks: false, registerProviders: false },
    fetch: batchFetch,
    hooks: {
      accountGap: (ms, kind) => {
        gaps.push({ ms, kind })
        return Promise.resolve()
      },
    },
  })
  await plugin.settle()

  const taskStarted = await plugin.sendFromPanel({ type: 'tasks.run', action: 'activity' }, (m) => m.type === 'job.started')
  await jobDone(plugin, taskStarted.job.id)
  assert.equal(gaps.length, 2, 'one wait between each pair of accounts')
  for (const gap of gaps) {
    assert.equal(gap.kind, 'tasks')
    assert.ok(Number.isInteger(gap.ms), 'whole milliseconds: ' + gap.ms)
    assert.ok(gap.ms >= 1000 && gap.ms <= 60000, 'task gap in [1000, 60000]: ' + gap.ms)
  }

  gaps.length = 0
  const refreshStarted = await plugin.sendFromPanel({ type: 'refresh.run' }, (m) => m.type === 'job.started')
  await jobDone(plugin, refreshStarted.job.id)
  assert.equal(gaps.length, 2)
  for (const gap of gaps) {
    assert.equal(gap.kind, 'refresh')
    assert.ok(Number.isInteger(gap.ms), 'whole milliseconds: ' + gap.ms)
    assert.ok(gap.ms >= 1000 && gap.ms <= 60000, 'refresh gap in [1000, 60000]: ' + gap.ms)
  }
})

test('single-account jobs never wait', async () => {
  const gaps = []
  const plugin = loadPlugin({
    storage: storageWithAccounts(accountsOf(1)),
    prefs: { autoCheckin: false, autoTasks: false, registerProviders: false },
    fetch: batchFetch,
    hooks: {
      accountGap: (ms, kind) => {
        gaps.push({ ms, kind })
        return Promise.resolve()
      },
    },
  })
  await plugin.settle()
  for (const message of [
    { type: 'checkin.run' },
    { type: 'refresh.run' },
    { type: 'tasks.run', action: 'activity' },
  ]) {
    const started = await plugin.sendFromPanel(message, (m) => m.type === 'job.started')
    await jobDone(plugin, started.job.id)
  }
  assert.equal(gaps.length, 0)
})

test('the wait starts after the checkpoint and progress broadcast; the job stays running and rejects a second job', async () => {
  let release = null
  let waitInfo = null
  const plugin = loadPlugin({
    storage: storageWithAccounts(accountsOf(2)),
    prefs: { autoCheckin: false, autoTasks: false, registerProviders: false },
    fetch: batchFetch,
    hooks: {
      accountGap: (ms, kind) => {
        waitInfo = {
          ms,
          kind,
          checkpoint: plugin.store.get('task-checkpoint'),
          storedJob: plugin.store.get('job'),
          posted: plugin.posted.map((p) => p.message),
        }
        return new Promise((resolve) => {
          release = resolve
        })
      },
    },
  })
  await plugin.settle()
  const started = await plugin.sendFromPanel({ type: 'checkin.run' }, (m) => m.type === 'job.started')
  await plugin.waitFor(() => release)
  assert.equal(waitInfo.kind, 'checkin')
  assert.ok(waitInfo.ms >= 60000 && waitInfo.ms <= 300000)
  assert.ok(waitInfo.checkpoint, 'the task checkpoint is written before waiting')
  assert.equal(waitInfo.checkpoint.job.progress.done, 1)
  assert.equal(waitInfo.checkpoint.job.results.length, 1)
  assert.equal(waitInfo.storedJob.id, started.job.id)
  assert.equal(waitInfo.storedJob.state, 'running')
  const jobMessages = waitInfo.posted.filter((m) => m && m.type === 'job')
  const lastJob = jobMessages[jobMessages.length - 1].job
  assert.equal(lastJob.state, 'running')
  assert.equal(lastJob.results.length, 1)
  assert.equal(lastJob.message, '等待 ' + Math.round(waitInfo.ms / 60000) + ' 分钟后继续下一个账号')

  const before = plugin.posted.length
  await plugin.emit('ui.message', { view: 'panel', message: { type: 'checkin.run' }, frame: 'frame-2' })
  const error = plugin.posted.slice(before).map((p) => p.message).find((m) => m.type === 'error')
  assert.ok(error && error.message.includes('已有任务正在运行'), 'a second job is rejected while waiting')

  release()
  const done = await jobDone(plugin, started.job.id)
  assert.ok(done.message.startsWith('签到：2 个成功'), done.message)
  assert.ok(!done.message.includes('等待'), 'the wait hint is cleared once the job finishes')
})

test('the checkin agent tool also waits between multiple accounts', async () => {
  const gaps = []
  const plugin = loadPlugin({
    storage: storageWithAccounts(accountsOf(2)),
    prefs: { autoCheckin: false, autoTasks: false, registerProviders: false },
    fetch: batchFetch,
    hooks: {
      accountGap: (ms, kind) => {
        gaps.push({ ms, kind })
        return Promise.resolve()
      },
    },
  })
  await plugin.settle()
  const text = await plugin.exports.checkin({})
  assert.ok(text.includes('账号1') && text.includes('账号2'), text)
  assert.equal(gaps.length, 1)
  assert.equal(gaps[0].kind, 'checkin')
  assert.ok(gaps[0].ms >= 60000 && gaps[0].ms <= 300000)
})

test('without a test hook the job sleeps through setTimeout with the drawn delay', async () => {
  const plugin = loadPlugin({
    storage: storageWithAccounts(accountsOf(2)),
    prefs: { autoCheckin: false, autoTasks: false, registerProviders: false },
    fetch: batchFetch,
  })
  await plugin.settle()
  const started = await plugin.sendFromPanel({ type: 'checkin.run' }, (m) => m.type === 'job.started')
  await jobDone(plugin, started.job.id)
  const gap = plugin.timeouts.find((ms) => ms >= 60000)
  assert.ok(gap !== undefined, 'a long sleep was requested: ' + JSON.stringify(plugin.timeouts))
  assert.ok(gap <= 300000, 'check-in gap in [60000, 300000]: ' + gap)
})
