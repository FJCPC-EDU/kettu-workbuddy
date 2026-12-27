import test from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin, apiResponse, makeAccount, storageWithAccounts } from './helpers.mjs'

const pathOf = (url) => new URL(url).pathname

function catalogFetch() {
  return async (url) => {
    if (pathOf(url) === '/v3/config') {
      return apiResponse({
        agents: [{ name: 'cli', models: ['glm-5.3'] }],
        models: [
          { id: 'glm-5.3', name: 'GLM-5.3', maxInputTokens: 200000, credits: 'x0.29' },
          {
            id: 'kling-video-v3',
            name: 'Kling Video',
            tags: ['text-to-video', 'image-to-video'],
            videoGeneration: { resolutions: ['720P', '1080P'], defaultResolution: '720P', defaultSeconds: 5, minSeconds: 4, maxSeconds: 15, defaultAspectRatio: '16:9', aspectRatios: ['16:9', '9:16'], maxPromptLength: 2500 },
          },
        ],
      })
    }
    return apiResponse({})
  }
}

async function boot(opts = {}) {
  const p = loadPlugin({
    storage: opts.storage || storageWithAccounts(opts.accounts || [makeAccount()]),
    prefs: { registerProviders: false, ...(opts.prefs || {}) },
    fetch: opts.fetch || catalogFetch(),
    open: opts.open,
    read: opts.read,
  })
  await p.settle()
  return p
}

const videoReq = (id, body) => ({ id: id, method: 'POST', path: '/v1/videos', body: JSON.stringify({ model: 'kling-video-v3', prompt: 'sunset', seconds: 5, ...body }) })

test('B6: concurrent identical video submissions share one task and one upstream charge', async () => {
  let release
  const gate = new Promise((resolve) => { release = resolve })
  let opens = 0
  const p = await boot({
    open: async (url) => {
      if (url.endsWith('/v2/videos/generations')) { opens++; await gate; return { status: 200, handle: 'up-' + opens, headers: {} } }
      return { status: 404, handle: 'x', headers: {} }
    },
    read: async (h) => ({ data: JSON.stringify({ code: 0, data: { id: 'task-' + h } }), done: true }),
  })
  const first = p.emit('network.request', videoReq('v-a'))
  await p.waitFor(() => opens === 1)
  // The first submission is still in flight (awaiting upstream): the duplicate returns its task.
  const [second] = await p.emit('network.request', videoReq('v-b'))
  assert.equal(second.status, 202)
  release()
  const [firstAnswer] = await first
  assert.equal(firstAnswer.status, 202)
  assert.equal(opens, 1, 'the duplicate never reached the upstream')
  assert.equal(JSON.parse(second.body).id, JSON.parse(firstAnswer.body).id)
  assert.equal(JSON.parse(second.body).status, 'queued')
  const [list] = await p.emit('network.request', { id: 'list', method: 'GET', path: '/v1/media/tasks' })
  const rows = JSON.parse(list.body).data
  assert.equal(rows.length, 1)
  assert.equal(rows[0].status, 'queued')
  assert.equal(p.store.get('media-tasks').length, 1)
  assert.equal(p.store.get('media-tasks')[0].upstreamId, 'task-up-1')
})

test('B6: the concurrency and queue gates count in-flight submitting rows, so a burst cannot overshoot', async () => {
  let release
  const gate = new Promise((resolve) => { release = resolve })
  let opens = 0
  const p = await boot({
    open: async (url) => {
      if (url.endsWith('/v2/videos/generations')) { opens++; await gate; return { status: 200, handle: 'up-' + opens, headers: {} } }
      return { status: 404, handle: 'x', headers: {} }
    },
    read: async (h) => ({ data: JSON.stringify({ code: 0, data: { id: 'task-' + h } }), done: true }),
  })
  const pending = ['one', 'two', 'three', 'four'].map((prompt, i) => p.emit('network.request', videoReq('burst-' + i, { prompt })))
  await p.waitFor(() => opens === 3)
  release()
  const answers = (await Promise.all(pending)).map((a) => a[0])
  const statuses = answers.map((a) => a.status).sort()
  assert.deepEqual(statuses, [202, 202, 202, 429], JSON.stringify(answers.map((a) => a.status)))
  assert.equal(opens, 3, 'exactly the concurrency limit reached upstream')
  const tasks = p.store.get('media-tasks')
  assert.equal(tasks.length, 3)
  assert.ok(tasks.every((t) => t.status === 'queued'))
  assert.equal(new Set(tasks.map((t) => t.id)).size, 3)
})

test('B6: identical submission after the first one finished is a new task, but an unfinished one is reused', async () => {
  let opens = 0
  const p = await boot({
    open: async (url) => {
      if (url.endsWith('/v2/videos/generations')) { opens++; return { status: 200, handle: 'up-' + opens, headers: {} } }
      if (url.endsWith('/v2/videos/tasks')) return { status: 200, handle: 'poll', headers: {} }
      return { status: 404, handle: 'x', headers: {} }
    },
    read: async (h) => ({ data: h === 'poll' ? JSON.stringify({ code: 0, data: { status: 'completed', data: [{ url: 'https://cos.example/v.mp4' }] } }) : JSON.stringify({ code: 0, data: { id: 'task-' + h } }), done: true }),
  })
  const [first] = await p.emit('network.request', videoReq('fin-1'))
  assert.equal(first.status, 202)
  const firstTask = JSON.parse(first.body)
  // Still queued/running: duplicate returns the same task.
  const [whileActive] = await p.emit('network.request', videoReq('fin-2'))
  assert.equal(whileActive.status, 202)
  assert.equal(JSON.parse(whileActive.body).id, firstTask.id)
  assert.equal(opens, 1)
  // Finish the task: a later identical submission is a fresh paid task.
  await p.emit('network.request', { id: 'poll', method: 'GET', path: '/v1/videos/' + firstTask.id })
  const [afterDone] = await p.emit('network.request', videoReq('fin-3'))
  assert.equal(afterDone.status, 202)
  assert.notEqual(JSON.parse(afterDone.body).id, firstTask.id)
  assert.equal(opens, 2)
})

test('B6: a clean 4xx rejection removes the reservation; an ambiguous 5xx keeps a failed row warning about a possible charge', async () => {
  for (const [status, body, expectStatus, expectRows] of [
    [400, JSON.stringify({ message: 'bad prompt' }), 400, 0],
    [500, JSON.stringify({ message: 'gateway error' }), 500, 1],
  ]) {
    let opens = 0
    const p = await boot({
      open: async (url) => {
        if (url.endsWith('/v2/videos/generations')) { opens++; return { status, handle: 'resp', headers: {} } }
        return { status: 404, handle: 'x', headers: {} }
      },
      read: async () => ({ data: body, done: true }),
    })
    const [answer] = await p.emit('network.request', videoReq('rej-' + status))
    assert.equal(answer.status, expectStatus, body)
    assert.equal(opens, 1)
    const rows = p.store.get('media-tasks') || []
    assert.equal(rows.length, expectRows, 'clean rejection leaves no task row, ambiguous failure does')
    if (expectRows === 1) {
      assert.equal(rows[0].status, 'failed')
      assert.ok(rows[0].error.includes('可能已受理并扣费'), rows[0].error)
      const [list] = await p.emit('network.request', { id: 'list', method: 'GET', path: '/v1/media/tasks' })
      const pub = JSON.parse(list.body).data[0]
      assert.equal(pub.status, 'failed')
      assert.equal(pub.error.code, 'upstream_error')
      const [get] = await p.emit('network.request', { id: 'get', method: 'GET', path: '/v1/videos/' + rows[0].id })
      assert.equal(JSON.parse(get.body).status, 'failed')
    }
  }
})

test('B6: a submitting row left by a plugin reload is normalized to lost with an explicit charge warning', async () => {
  const acc = makeAccount()
  const nowSec = Math.floor(Date.now() / 1000)
  const storage = { ...storageWithAccounts([acc]), 'media-tasks': [{ id: 'video_stale', upstreamId: '', accountId: acc.id, site: 'workbuddy', model: 'kling-video-v3', status: 'submitting', created_at: nowSec, submit_fingerprint: 'abc' }] }
  const p = await boot({ accounts: [acc], storage })
  const [list] = await p.emit('network.request', { id: 'list', method: 'GET', path: '/v1/media/tasks' })
  const pub = JSON.parse(list.body)
  assert.equal(pub.data.length, 1)
  assert.equal(pub.data[0].status, 'failed')
  assert.equal(pub.data[0].error.code, 'task_lost')
  assert.ok(pub.data[0].error.message.includes('可能已扣费'), pub.data[0].error.message)
  const stored = p.store.get('media-tasks')
  assert.equal(stored[0].status, 'lost')
  // A submitting task cannot be cancelled from the panel/API.
  const [cancel] = await p.emit('network.request', { id: 'c', method: 'POST', path: '/v1/videos/video_stale/cancel' })
  assert.equal(cancel.status, 409)
})
