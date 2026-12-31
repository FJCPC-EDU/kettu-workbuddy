import test from 'node:test'
import assert from 'node:assert/strict'
import { deflateSync } from 'node:zlib'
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
    start: opts.start,
    write: opts.write,
    finish: opts.finish,
    timeoutCap: opts.timeoutCap,
    now: opts.now,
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
  // Do not expose the reservation ID before the upstream acknowledges the task.
  const duplicate = p.emit('network.request', videoReq('v-b'))
  await p.waitFor(() => p.requests.filter((r) => r.url.endsWith('/v3/config')).length > 0)
  release()
  const [[firstAnswer], [second]] = await Promise.all([first, duplicate])
  assert.equal(second.status, 202)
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


function fixtureImage(side, pixel) {
  // Valid grayscale PNG, uncompressed scanlines and an identical ancillary tail.
  const scanlines = Buffer.alloc(side * (side + 1))
  scanlines[Math.floor(side / 2) * (side + 1) + 17] = pixel
  const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b }
  const pngChunk = (type, data) => {
    const content = Buffer.concat([Buffer.from(type), data])
    let crc = -1
    for (const octet of content) {
      crc ^= octet
      for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0)
    }
    return Buffer.concat([u32(data.length), content, u32(~crc)])
  }
  return 'data:image/png;base64,' + Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', Buffer.concat([u32(side), u32(side), Buffer.from([8, 0, 0, 0, 0])])),
    pngChunk('IDAT', deflateSync(scanlines, { level: 0 })),
    pngChunk('tEXt', Buffer.from('Comment\0' + 'fixture'.repeat(1000))), pngChunk('IEND', Buffer.alloc(0)),
  ]).toString('base64')
}

for (const side of [512, 896]) test('video fingerprints distinguish valid PNGs with identical length, head and tail: ' + side, async () => {
  const a = fixtureImage(side, 11), b = fixtureImage(side, 22), uploads = []
  assert.ok(a.length > (side === 896 ? 1024 * 1024 : 300000))
  assert.equal(a.length, b.length)
  assert.equal(a.slice(0, 2000), b.slice(0, 2000))
  assert.equal(a.slice(-4000), b.slice(-4000))
  assert.notEqual(a, b)
  const p = await boot({
    timeoutCap: 500,
    open: async (_, init) => { uploads.push(init.body); return { status: 200, handle: 'fixture-upload-' + uploads.length } },
    start: async () => { uploads.push(''); return { handle: 'fixture-upload-' + uploads.length } },
    write: async (handle, data) => { assert.ok(data.length <= 65536); uploads[Number(handle.split('-').at(-1)) - 1] += data },
    finish: async (handle) => ({ status: 200, handle: handle + '-return' }),
    read: async (handle) => ({ data: JSON.stringify({ code: 0, data: { id: 'fixture-task-' + handle } }), done: true }),
  })
  let digestCalls = 0
  const call = p.kettu.call
  p.kettu.call = async (name, ...args) => {
    if (name === 'crypto.sha256') { digestCalls++; assert.ok(JSON.stringify(args).length < 1024 * 1024) }
    return await call(name, ...args)
  }
  const answer = async (id, image) => {
    const [result] = await p.emit('network.request', videoReq(id, { image }))
    assert.equal(result.status, 202, result.body)
    return JSON.parse(result.body).id
  }
  const [one, two] = await Promise.all([answer('fixture-image-a', a), answer('fixture-image-b', b)])
  assert.notEqual(one, two)
  assert.equal(await answer('fixture-image-retry', a), one)
  assert.deepEqual(uploads.map((s) => JSON.parse(s).image_url).sort(), [a, b].sort())
  assert.ok(digestCalls > 6)
  assert.equal(p.requests.filter((r) => r.start).length, side === 896 ? 2 : 0)
  assert.ok(p.store.get('media-tasks').every((row) => /^v2:[a-f0-9]{64}$/.test(row.submit_fingerprint)))
  assert.ok(!JSON.stringify(p.store.get('media-tasks')).includes('data:image'))
})

test('video dedupe pins the selected build and spans HTTP and MCP', async () => {
  const hosts = []
  const p = await boot({ accounts: [makeAccount(), makeAccount({ id: 'wb_fixture_intl', site: 'workbuddy-ai' })], timeoutCap: 400,
    open: async (url) => { hosts.push(new URL(url).hostname); return { status: 200, handle: 'fixture-submit-' + hosts.length } },
    read: async (h) => ({ data: JSON.stringify({ code: 0, data: { id: 'fixture-upstream-' + h } }), done: true }),
  })
  const cn = p.emit('network.request', videoReq('fixture-cn', { model: 'workbuddy:kling-video-v3' }))
  const intl = p.emit('network.request', videoReq('fixture-intl', { model: 'workbuddy-ai:kling-video-v3' }))
  const mcp = p.emit('network.request', { id: 'fixture-mcp', method: 'POST', path: '/mcp', body: JSON.stringify({
    jsonrpc: '2.0', id: 'fixture-tool', method: 'tools/call', params: { name: 'workbuddy_generate_video', arguments: { model: 'kling-video-v3', site: 'workbuddy-ai', seconds: 5, prompt: 'sunset' } },
  }) })
  const [[a], [b], [c]] = await Promise.all([cn, intl, mcp])
  assert.equal(a.status, 202); assert.equal(b.status, 202); assert.equal(c.status, 200)
  const cnId = JSON.parse(a.body).id, intlId = JSON.parse(b.body).id
  assert.notEqual(cnId, intlId)
  const result = JSON.parse(c.body).result
  assert.ok(!result.isError)
  assert.equal(JSON.parse(result.content[0].text.split('\n')[0]).id, intlId)
  assert.deepEqual(hosts.sort(), ['copilot.tencent.com', 'www.workbuddy.ai'])
})

for (const failure of ['false', 'exception']) test(`video reservation storage ${failure}: both callers fail without an upstream submission`, async () => {
  let opens = 0, attempts = 0, entered, release, duplicateHashed = false
  const waiting = new Promise((r) => { entered = r })
  const hold = new Promise((r) => { release = r })
  const p = await boot({ timeoutCap: 400,
    open: async () => { opens++; return { status: 200, handle: 'fixture-charge' } },
    read: async () => ({ data: '{"code":0,"data":{"id":"fixture-task"}}', done: true }),
  })
  const orig = p.kettu.call
  let watching = false
  p.kettu.call = async (name, ...args) => {
    if (name === 'crypto.sha256' && watching) duplicateHashed = true
    if (name === 'storage.set' && args[0] === 'media-tasks' && ++attempts === 1) {
      entered(); await hold
      if (failure === 'false') return false
      throw Error('fixture write failure')
    }
    return await orig(name, ...args)
  }
  const first = p.emit('network.request', videoReq('fixture-failed-save'))
  await waiting
  watching = true
  const second = p.emit('network.request', videoReq('fixture-overlap'))
  try { await p.waitFor(() => duplicateHashed); assert.equal(opens, 0) } finally { release() }
  for (const [answer] of await Promise.all([first, second])) {
    assert.equal(answer.status, 503, answer.body)
    assert.equal(JSON.parse(answer.body).id, undefined)
  }
  assert.equal(opens, 0)
  assert.equal(p.store.get('media-tasks'), undefined)
  const [retry] = await p.emit('network.request', videoReq('fixture-safe-retry'))
  assert.equal(retry.status, 202, retry.body)
  assert.equal(opens, 1)
})

test('video hash failure fails closed and a legacy task without build or full fingerprint is not reused', async () => {
  let opens = 0
  const base = makeAccount()
  const p = await boot({ storage: { ...storageWithAccounts([base]), 'media-tasks': [{ id: 'fixture-legacy-task', upstreamId: 'fixture-old', accountId: base.id, model: 'kling-video-v3', status: 'queued' }] }, open: async () => { opens++; return { status: 200, handle: 'fixture-unexpected' } } })
  const [legacy] = await p.emit('network.request', videoReq('fixture-legacy'))
  assert.equal(legacy.status, 409, legacy.body)
  assert.equal(JSON.parse(legacy.body).id, undefined)
  const orig = p.kettu.call
  p.kettu.call = async (name, ...args) => name === 'crypto.sha256' ? { hex: '' } : await orig(name, ...args)
  const [failed] = await p.emit('network.request', videoReq('fixture-hash-failure'))
  assert.equal(failed.status, 503)
  assert.equal(opens, 0)
})

for (const failure of ['broken body', 'transport error', 'HTTP 408']) test(`an ambiguous video submission (${failure}) blocks an identical retry after reload`, async () => {
  let opens = 0
  const open = async () => {
    opens++
    if (failure === 'transport error') throw Object.assign(Error('fixture connection lost'), { status: 401 })
    return { status: failure === 'HTTP 408' ? 408 : 200, handle: 'fixture-malformed' }
  }
  const p = await boot({ open, read: async () => ({ data: '{}', done: true }) })
  assert.equal((await p.emit('network.request', videoReq('fixture-uncertain')))[0].status, failure === 'HTTP 408' ? 408 : 502)
  assert.equal(p.store.get('media-tasks')[0].submit_uncertain, true)
  const afterRestart = await boot({ storage: Object.fromEntries(p.store), open })
  const [again] = await afterRestart.emit('network.request', videoReq('fixture-uncertain-retry'))
  assert.equal(again.status, 409, again.body)
  assert.equal(opens, 1)
})


for (const failCleanup of [false, true]) test(`unsent video releases its reservation after renewal fails, cleanup fails=${failCleanup}`, async () => {
  const account = makeAccount()
  const catalog = catalogFetch()
  let opens = 0, renewals = 0, failRenewal = true
  const transport = {
    fetch: async (url) => {
      if (!url.endsWith('/auth/token/refresh')) return catalog(url)
      renewals++
      if (failRenewal) throw Error('fixture renewal unavailable')
      return apiResponse({ accessToken: 'fixture-fresh-access', refreshToken: 'fixture-fresh-refresh', expiresIn: 3600 })
    },
    open: async () => { opens++; return { status: 200, handle: 'fixture-recovered-submit' } },
    read: async () => ({ data: '{"code":0,"data":{"id":"fixture-recovered-task"}}', done: true }),
  }
  const p = await boot({ accounts: [account], ...transport })
  const [models] = await p.emit('network.request', { id: 'fixture-model-cache', method: 'GET', path: '/v1/media/models' })
  assert.ok(JSON.parse(models.body).data.some((row) => row.model === 'kling-video-v3'))
  p.store.set('account:' + account.id, { ...account, expires: p.clock.now + 1000 })
  const orig = p.kettu.call
  p.kettu.call = async (name, ...args) => {
    if (failCleanup && name === 'storage.set' && args[0] === 'media-tasks' && args[1].length === 0) return false
    return orig(name, ...args)
  }
  const [failed] = await p.emit('network.request', videoReq('fixture-renewal-failure'))
  assert.equal(failed.status, 502, 'temporary renewal transport failure stops before submission')
  assert.equal(p.store.get('account:' + account.id).expired, false)
  assert.ok(renewals > 0)
  assert.equal(opens, 0)
  const reserved = p.store.get('media-tasks')
  assert.equal(reserved.length, failCleanup ? 1 : 0)
  if (failCleanup) assert.equal(reserved[0].submit_dispatched, false)
  const [list] = await p.emit('network.request', { id: 'fixture-unsent-list', method: 'GET', path: '/v1/media/tasks' })
  assert.deepEqual(JSON.parse(list.body).data, [])
  failRenewal = false
  const recovered = failCleanup ? await boot({ storage: Object.fromEntries(p.store), ...transport }) : p
  const [[first], [second]] = await Promise.all([
    recovered.emit('network.request', videoReq('fixture-renewal-retry')),
    recovered.emit('network.request', videoReq('fixture-renewal-overlap')),
  ])
  assert.equal(first.status, 202, first.body)
  assert.equal(second.status, 202, second.body)
  assert.equal(JSON.parse(first.body).id, JSON.parse(second.body).id)
  assert.equal(opens, 1)
})

test('a confirmed invalid_token refusal is released before trying another video transport', async () => {
  const catalog = catalogFetch()
  let opens = 0
  const p = await boot({
    fetch: async (url) => url.endsWith('/auth/token/refresh')
      ? apiResponse({ accessToken: 'fixture-refreshed', refreshToken: 'fixture-refresh', expiresIn: 3600 }) : catalog(url),
    open: async () => (++opens === 1
      ? { status: 401, headers: { 'www-authenticate': 'Bearer error="invalid_token"' }, body: 'invalid_token' }
      : { status: 200, body: '{"code":0,"data":{"id":"fixture-confirmed-task"}}' }),
  })
  const orig = p.kettu.call
  let refuseDispatch = true
  p.kettu.call = async (name, ...args) => {
    if (refuseDispatch && opens === 1 && name === 'storage.set' && args[0] === 'media-tasks' && args[1].some((t) => t.submit_dispatched)) return false
    return orig(name, ...args)
  }
  const [failed] = await p.emit('network.request', videoReq('fixture-refused-submit'))
  assert.equal(failed.status, 503, failed.body)
  assert.deepEqual(p.store.get('media-tasks'), [])
  assert.equal(opens, 1)
  refuseDispatch = false
  const [retry] = await p.emit('network.request', videoReq('fixture-refused-retry'))
  assert.equal(retry.status, 202, retry.body)
  assert.equal(opens, 2)
})

test('video retention never evicts uncertain submissions, including when callers compete for the final safe slot', async () => {
  let opens = 0
  const open = async () => { opens++; throw Error('fixture transport lost') }
  const account = makeAccount()
  const p = await boot({ storage: { ...storageWithAccounts([account]), 'media-tasks': [{ id: 'fixture-settled', status: 'completed' }] }, open })
  const submit = async (plugin, prompt, id = prompt) => (await plugin.emit('network.request', videoReq(id, { prompt })))[0]
  for (let n = 0; n < 59; n++) assert.equal((await submit(p, 'fixture-uncertain-' + n)).status, 502)
  assert.equal(p.store.get('media-tasks').length, 60)
  const reserved = p.store.get('media-tasks').filter((t) => t.submit_uncertain).map((t) => t.id)
  assert.equal(reserved.length, 59)
  const burst = await Promise.all([0, 1, 2].map((n) => submit(p, 'fixture-burst-' + n)))
  assert.deepEqual(burst.map((r) => r.status).sort(), [409, 409, 502])
  const rows = p.store.get('media-tasks')
  assert.equal(rows.length, 60)
  assert.ok(rows.every((t) => t.submit_uncertain))
  assert.ok(reserved.every((id) => rows.some((t) => t.id === id)))
  assert.equal(opens, 60)
  const restarted = await boot({ storage: Object.fromEntries(p.store), open })
  for (const [plugin, label] of [[p, 'live'], [restarted, 'restart']]) {
    assert.equal((await submit(plugin, 'fixture-uncertain-0', label + '-oldest')).status, 409)
    const blocked = await submit(plugin, 'unrelated fixture', label + '-new')
    assert.equal(blocked.status, 409, blocked.body)
    assert.equal(JSON.parse(blocked.body).error.code, 'video_recovery_table_full')
    assert.deepEqual(plugin.store.get('media-tasks'), rows)
  }
  assert.equal(opens, 60)
})

for (const persistent of [false, true]) test(`accepted video only retries saving its ticket, persistent failure=${persistent}`, async () => {
  let submissions = 0, polls = 0, saves = 0, refuse = true
  const open = async (url, init) => {
    if (pathOf(url) === '/v2/videos/tasks') {
      polls++
      assert.deepEqual(JSON.parse(init.body), { task_id: 'fixture-accepted-task' })
      return { status: 200, body: '{"code":0,"data":{"status":"running","progress":40}}' }
    }
    assert.equal(pathOf(url), '/v2/videos/generations')
    submissions++
    return { status: 200, body: '{"code":0,"data":{"id":"fixture-accepted-task"}}' }
  }
  const p = await boot({ open })
  const orig = p.kettu.call
  p.kettu.call = async (name, ...args) => {
    if (name === 'storage.set' && args[0] === 'media-tasks' && args[1].some((row) => row.upstreamId)) {
      saves++
      if (refuse && (persistent || saves === 1)) return false
    }
    return orig(name, ...args)
  }
  const [accepted] = await p.emit('network.request', videoReq('fixture-accept'))
  assert.equal(saves, 2)
  assert.equal(submissions, 1)
  const restored = await boot({ storage: Object.fromEntries(p.store), open })
  const poll = async (plugin, id) => (await plugin.emit('network.request', { id: 'fixture-poll', method: 'GET', path: '/v1/videos/' + id }))[0]
  if (!persistent) {
    assert.equal(accepted.status, 202, accepted.body)
    assert.equal(p.store.get('media-tasks')[0].upstreamId, 'fixture-accepted-task')
    assert.equal(JSON.parse((await poll(restored, JSON.parse(accepted.body).id)).body).status, 'in_progress')
    assert.equal(polls, 1)
  } else {
    assert.equal(accepted.status, 409, accepted.body)
    const error = JSON.parse(accepted.body).error
    assert.equal(error.code, 'video_tracking_not_saved')
    assert.match(error.message, /已受理.*保存失败.*不要重新提交/)
    assert.equal(error.task_id, p.store.get('media-tasks')[0].id)
    assert.equal(p.store.get('media-tasks')[0].status, 'submitting')
    assert.equal(p.store.get('media-tasks')[0].submit_dispatched, true)
    const [[stillUnsaved], [blocked]] = await Promise.all([
      p.emit('network.request', videoReq('fixture-accept-duplicate')),
      restored.emit('network.request', videoReq('fixture-accept-after-reload')),
    ])
    assert.equal(JSON.parse(stillUnsaved.body).error.code, 'video_tracking_not_saved')
    assert.equal(blocked.status, 409)
    assert.equal(JSON.parse((await poll(restored, error.task_id)).body).error.code, 'task_lost')
    const unsaved = await poll(p, error.task_id)
    assert.equal(unsaved.status, 409)
    assert.equal(JSON.parse(unsaved.body).error.code, 'video_tracking_not_saved')
    const panel = await p.sendFromPanel({ type: 'media.cancel', id: error.task_id }, (m) => m.type === 'error')
    assert.match(panel.message, /追踪记录保存失败/)
    assert.equal(polls, 0)
    refuse = false
    assert.equal(JSON.parse((await poll(p, error.task_id)).body).status, 'in_progress', 'polling by local ID recovers tracking once storage returns')
    assert.equal(polls, 1)
    assert.equal(p.store.get('media-tasks')[0].upstreamId, 'fixture-accepted-task')
  }
  assert.equal(submissions, 1)
})

test('a transient account read preserves the stored video ticket and duplicate guard', async () => {
  const account = makeAccount()
  let submissions = 0, polls = 0
  const p = await boot({ accounts: [account], open: async (url, init) => {
    if (pathOf(url) === '/v2/videos/generations') {
      submissions++
      return { status: 200, body: '{"code":0,"data":{"id":"fixture-existing-ticket"}}' }
    }
    polls++
    assert.equal(pathOf(url), '/v2/videos/tasks')
    assert.deepEqual(JSON.parse(init.body), { task_id: 'fixture-existing-ticket' })
    return { status: 200, body: '{"code":0,"data":{"status":"running"}}' }
  } })
  const [submitted] = await p.emit('network.request', videoReq('fixture-before-read-failure'))
  assert.equal(submitted.status, 202)
  const id = JSON.parse(submitted.body).id
  const orig = p.kettu.call
  let refused = 0
  p.kettu.call = async (name, ...args) => {
    if (name === 'storage.get' && args[0] === 'account:' + account.id && refused === 0) {
      refused++
      throw Error('fixture storage read failed')
    }
    return orig(name, ...args)
  }
  const poll = async () => {
    const [answer] = await p.emit('network.request', { method: 'GET', path: '/v1/videos/' + id, id: 'fixture-existing-poll' })
    return JSON.parse(answer.body).status
  }
  assert.equal(await poll(), 'queued')
  assert.equal(refused, 1)
  assert.equal(polls, 0)
  assert.equal(p.store.get('media-tasks')[0].status, 'queued')
  assert.equal(p.store.get('media-tasks')[0].upstreamId, 'fixture-existing-ticket')
  const [retry] = await p.emit('network.request', videoReq('fixture-identical-retry'))
  assert.equal(retry.status, 202)
  assert.equal(JSON.parse(retry.body).id, id)
  p.clock.now += 11000
  assert.equal(await poll(), 'in_progress')
  assert.equal(polls, 1)
  assert.equal(submissions, 1)
})

test('a durable video ticket pauses while its original account expires and resumes after sign-in', async () => {
  const account = makeAccount()
  let submissions = 0, polls = 0
  const open = async (url, init) => {
    if (pathOf(url) === '/v2/videos/generations') {
      submissions++
      return { status: 200, body: '{"code":0,"data":{"id":"fixture-paused-task"}}' }
    }
    assert.equal(pathOf(url), '/v2/videos/tasks')
    polls++
    assert.equal(init.headers.Authorization, 'Bearer fixture-renewed-access')
    assert.deepEqual(JSON.parse(init.body), { task_id: 'fixture-paused-task' })
    return { status: 200, body: '{"code":0,"data":{"status":"completed","data":[{"url":"https://media.example/fixture.mp4"}]}}' }
  }
  const p = await boot({ accounts: [account], prefs: { autoCheckin: false }, open })
  const [submitted] = await p.emit('network.request', videoReq('fixture-before-expiry'))
  assert.equal(submitted.status, 202)
  const id = JSON.parse(submitted.body).id
  const get = async (plugin) => JSON.parse((await plugin.emit('network.request', { method: 'GET', path: '/v1/videos/' + id, id: 'fixture-paused-poll' }))[0].body)
  const key = 'account:' + account.id
  p.store.set(key, { ...account, expired: true })
  assert.equal((await get(p)).status, 'queued')
  p.clock.now += 11000
  await p.emit('background.wake', {})
  await p.settle()
  assert.equal(polls, 0)
  assert.equal(p.store.get('media-tasks')[0].status, 'queued')
  assert.equal(p.store.get('media-tasks')[0].upstreamId, 'fixture-paused-task')
  const restarted = await boot({ storage: Object.fromEntries(p.store), open })
  assert.equal((await get(restarted)).status, 'queued')
  restarted.store.set(key, { ...account, access: 'fixture-renewed-access' })
  const [duplicate] = await restarted.emit('network.request', videoReq('fixture-after-sign-in'))
  assert.equal(duplicate.status, 202, duplicate.body)
  assert.equal(JSON.parse(duplicate.body).id, id)
  assert.equal((await get(restarted)).status, 'completed')
  assert.equal(polls, 1)
  assert.equal(submissions, 1)
})

test('a deferred video response carries the tracking error, not a queued ticket', async () => {
  let submissions = 0, release
  const upstream = new Promise((resolve) => { release = resolve })
  const p = await boot({ timeoutCap: 100, open: async () => { submissions++; return upstream } })
  const orig = p.kettu.call
  p.kettu.call = async (name, ...args) => {
    if (name === 'storage.set' && args[0] === 'media-tasks' && args[1].some((row) => row.upstreamId)) return false
    return orig(name, ...args)
  }
  const id = 'fixture-late-video'
  const [head] = await p.emit('network.request', videoReq(id))
  assert.equal(head.more, true)
  assert.equal(head.headers['content-type'], 'application/json')
  release({ status: 200, body: '{"code":0,"data":{"id":"fixture-late-task"}}' })
  await p.waitFor(() => p.finishes.some((f) => f.handle === id))
  const body = JSON.parse(p.writes.filter((w) => w.handle === id).map((w) => w.data).join(''))
  assert.equal(body.status, undefined)
  assert.equal(body.error.code, 'video_tracking_not_saved')
  assert.equal(submissions, 1)
})
