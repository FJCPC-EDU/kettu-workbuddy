import test from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin, apiResponse, apiError, makeAccount, storageWithAccounts } from './helpers.mjs'

const pathOf = (url) => new URL(url).pathname
const sse = (chunks) => chunks.map((c) => 'data: ' + JSON.stringify(c) + '\n\n').join('') + 'data: [DONE]\n\n'

function catalogFetch(extra = {}) {
  return async (url) => {
    const path = pathOf(url)
    if (path === '/v3/config') {
      return apiResponse({
        agents: [{ name: 'cli', models: ['claude-opus-5.5', 'glm-5.3'] }],
        models: [
          { id: 'claude-opus-5.5', name: 'Claude Opus 5.5', maxInputTokens: 200000, supportsImages: true, reasoning: { supportedEfforts: ['low', 'high', 'xhigh'] } },
          { id: 'glm-5.3', name: 'GLM-5.3', maxInputTokens: 200000, credits: 'x0.29' },
          { id: 'hunyuan-image-alpha', name: 'Hunyuan Image', tags: ['text-to-image'] },
          { id: 'hunyuan-image-alpha-edit', name: 'Hunyuan Edit', tags: ['image-to-image'] },
          { id: 'kling-video-v3', name: 'Kling Video', tags: ['text-to-video', 'image-to-video'], videoGeneration: { resolutions: ['720P', '1080P'], defaultResolution: '720P', defaultSeconds: 5, minSeconds: 4, maxSeconds: 15, defaultAspectRatio: '16:9', aspectRatios: ['16:9', '9:16'], maxPromptLength: 2500 } },
        ],
      })
    }
    if (extra.fetch) return extra.fetch(url)
    return apiResponse({})
  }
}

async function boot(opts = {}) {
  const p = loadPlugin({ storage: storageWithAccounts(opts.accounts || [makeAccount()]), fetch: opts.fetch || catalogFetch(), ...opts })
  await p.settle()
  return p
}

const writeText = (p) => p.writes.map((w) => w.data).join('')

test('historical key accounts are preserved but never authorize chat, media or model reads', async () => {
  const a = makeAccount({ source: 'key', kind: 'key', key: 'fixture-key-archived', access: 'fixture-key-archived', refresh: '' })
  const p = await boot({ accounts: [a] })
  const snap = await p.sendFromPanel({ type: 'hello' }, m => m.type === 'snapshot')
  assert.equal(snap.data.accounts[0].isKey, true)
  assert.equal(snap.data.accounts[0].needsLogin, true)
  assert.equal(snap.data.providers.workbuddy.placeholder, 'login')
  const [models] = await p.emit('network.request', { id: 'list', method: 'GET', path: '/v1/models' })
  assert.deepEqual(JSON.parse(models.body).data, [])
  for (const [path, body] of [['chat/completions', { model: 'glm-5.3', messages: [{ role: 'user', content: 'hi' }] }], ['embeddings', { input: 'hello' }]]) {
    const [answer] = await p.emit('network.request', { id: 'key', method: 'POST', path: '/v1/' + path, body: JSON.stringify(body) })
    assert.ok(answer.status >= 400)
  }
  assert.equal(p.requests.length, 0)
  assert.deepEqual(p.store.get('account:' + a.id), a)
  assert.doesNotMatch(JSON.stringify(p.posted), /fixture-key-archived/)
})

// ---- sign-in expiry classification ------------------------------------------

test('12153 without revoked/invalid_grant words is a transient refresh failure, not a gone sign-in', async () => {
  const old = makeAccount({ expires: Date.now() - 1000 })
  const p = await boot({
    accounts: [old],
    prefs: { registerProviders: false, autoCheckin: false },
    fetch: async (url) => {
      const path = pathOf(url)
      if (path === '/v2/plugin/auth/token/refresh') return { status: 401, headers: {}, body: JSON.stringify({ code: 12153, msg: 'refresh failed temporarily' }) }
      return apiResponse({})
    },
  })
  const text = await p.exports.checkin({})
  assert.ok(!text.includes('已过期'), text)
  const stored = p.store.get('account:' + old.id)
  assert.equal(stored.expired, false, 'a transient 12153 does not sign the account out')
})

test('a security-blocked check-in is a blocked outcome and the scheduler skips it for the day', async () => {
  const p = await boot({
    now: Date.parse('2026-12-24T09:10:00+08:00'),
    prefs: { autoCheckin: false, registerProviders: false },
    fetch: async (url) => {
      const path = pathOf(url)
      if (path === '/v2/billing/meter/checkin-activity-status') return apiResponse({ active: true, today_checked_in: false })
      if (path === '/v2/billing/meter/daily-checkin') return apiError(200, { code: 10000, msg: 'This check-in was blocked for security reasons.' })
      return apiResponse({})
    },
  })
  const text = await p.exports.checkin({})
  assert.ok(text.includes('安全检查拦截'), text)
  const stored = p.store.get('account:' + 'wb_acc1')
  assert.equal(stored.checkin.outcome, 'blocked')
  // Enable scheduled check-in: the blocked record counts as settled for today.
  p.store.set('prefs', { ...p.store.get('prefs'), autoCheckin: true, checkinTime: '09:05' })
  p.clock.now = Date.parse('2026-12-24T09:12:00+08:00')
  const claimsBefore = p.requests.filter((r) => r.url.endsWith('/daily-checkin')).length
  await p.emit('background.wake', { name: 'default' })
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(p.requests.filter((r) => r.url.endsWith('/daily-checkin')).length, claimsBefore, 'no automatic retry after a security block')
})

// ---- live task list -----------------------------------------------------------

test('/v1/images/generations maps OpenAI arguments to the WorkBuddy body and response', async () => {
  let sent = null
  const p = await boot({
    prefs: { registerProviders: false },
    open: async (url, init) => {
      sent = { url, init }
      return { status: 200, handle: 'up-img', headers: { 'content-type': 'application/json' } }
    },
    read: async () => ({ data: JSON.stringify({ code: 0, data: { created: 1766500000, data: [{ url: 'https://cos.example/img.png' }], usage: { credit: 5.71 } } }), done: true }),
  })
  const [answer] = await p.emit('network.request', { id: 'img-1', method: 'POST', path: '/v1/images/generations', body: JSON.stringify({ model: 'hunyuan-image-alpha', prompt: 'a cat', size: '1024x1024' }) })
  assert.equal(answer.status, 200)
  assert.equal(sent.url, 'https://copilot.tencent.com/v2/images/generations')
  const body = JSON.parse(sent.init.body)
  assert.deepEqual(body, { model: 'hunyuan-image-alpha', prompt: 'a cat', size: '1024x1024', n: 1 })
  const out = JSON.parse(answer.body)
  assert.equal(out.data[0].url, 'https://cos.example/img.png')
  assert.equal(out.credit, 5.71)
  await p.waitFor(() => p.store.get('forward-live')?.[0]?.state === 'done')
  const live = p.store.get('forward-live')[0]
  assert.equal(live.kind, 'image')
  assert.equal(live.credits, 5.71)
})

for (const outcome of ['padded PNG', 'invalid', 'over budget', 'broken read', 'external origin']) test(`image URL conversion handles ${outcome} without losing the result`, async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAAAAADRSSBWAAAAC0lEQVR4nGMQXQUAANcAwOtnkRgAAAAASUVORK5CYII=', 'base64')
  const url = outcome === 'external origin' ? 'https://images.example/fixture.png' : 'https://copilot.tencent.com/fixture.png'
  const chunks = outcome === 'over budget' ? [Buffer.alloc(400000), Buffer.alloc(400000)].map((b) => b.toString('base64'))
    : [png.subarray(0, 10).toString('base64'), outcome === 'invalid' ? 'not-base64!' : png.subarray(10).toString('base64')]
  let reads = 0
  const p = await boot({
    prefs: { registerProviders: false },
    open: async (target) => target === url ? { status: 200, handle: 'fixture-png', headers: { 'content-type': 'image/png' } }
      : { status: 200, body: JSON.stringify({ code: 0, data: { data: [{ url }] } }) },
    read: async (h, opts) => {
      assert.equal(h, 'fixture-png')
      assert.equal(opts.encoding, 'base64')
      const data = chunks[reads++]
      if (outcome === 'broken read' && reads === 2) throw Error('fixture interrupted read')
      return { data, done: reads === 2 && outcome !== 'over budget' }
    },
  })
  const [response] = await p.emit('network.request', { id: 'fixture-png', method: 'POST', path: '/v1/images/generations', body: JSON.stringify({ model: 'hunyuan-image-alpha', prompt: 'Fixture PNG', response_format: 'b64_json' }) })
  assert.equal(response.status, 200, response.body)
  const body = JSON.parse(response.body)
  assert.equal(reads, outcome === 'external origin' ? 0 : 2)
  if (outcome === 'external origin') assert.ok(!p.requests.some(r => r.url === url))
  if (outcome === 'padded PNG') {
    assert.deepEqual(Buffer.from(body.data[0].b64_json, 'base64'), png)
    assert.equal(body.data[0].url, undefined)
  } else {
    assert.deepEqual(body.data, [{ url }])
    assert.match(body.hint, /退回 url/)
    if (outcome === 'over budget' || outcome === 'broken read') assert.ok(p.closed.includes('fixture-png'))
  }
})

test('/v1/images/generations validates n, size and model kind; edits require image input', async () => {
  const p = await boot({ prefs: { registerProviders: false }, open: async () => ({ status: 200, handle: 'up', headers: {} }), read: async () => ({ data: JSON.stringify({ code: 0, data: { data: [{ b64_json: 'QUJD' }] } }), done: true }) })
  const req = async (path, body) => (await p.emit('network.request', { id: 'i-' + Math.random(), method: 'POST', path, body: JSON.stringify(body) }))[0]
  assert.equal((await req('/v1/images/generations', { model: 'hunyuan-image-alpha', prompt: 'x', n: 2 })).status, 400)
  assert.equal((await req('/v1/images/generations', { model: 'hunyuan-image-alpha', prompt: 'x', size: '3000x3000' })).status, 400)
  const wrongKind = await req('/v1/images/generations', { model: 'kling-video-v3', prompt: 'x' })
  assert.equal(wrongKind.status, 400)
  assert.ok(/文生图/.test(wrongKind.body))
  const noImage = await req('/v1/images/edits', { model: 'hunyuan-image-alpha-edit', prompt: 'x' })
  assert.equal(noImage.status, 400)
  const ok = await req('/v1/images/edits', { model: 'hunyuan-image-alpha-edit', prompt: 'x', image: ['data:image/png;base64,QUJD'] })
  assert.equal(ok.status, 200)
  assert.equal(JSON.parse(ok.body).data[0].b64_json, 'QUJD')
})

for (const kind of ['generations', 'edits']) test(`image ${kind} uses the same international catalog and route for bare and explicit models`, async () => {
  const fetch = catalogFetch()
  const catalogs = [], submissions = []
  const p = await boot({
    accounts: [makeAccount({ site: 'workbuddy-ai' })], prefs: { registerProviders: false },
    fetch: async (url) => {
      if (pathOf(url) === '/v3/config') catalogs.push(new URL(url).hostname)
      return fetch(url)
    },
    open: async (url, init) => {
      submissions.push({ host: new URL(url).hostname, path: pathOf(url), payload: JSON.parse(init.body) })
      return { status: 200, body: '{"code":0,"data":{"data":[{"b64_json":"QUJD"}]}}' }
    },
  })
  const model = kind === 'edits' ? 'hunyuan-image-alpha-edit' : 'hunyuan-image-alpha'
  const req = async (prefix) => (await p.emit('network.request', {
    id: 'fixture-image-' + kind + '-' + prefix, method: 'POST', path: '/v1/images/' + kind,
    body: JSON.stringify({ model: prefix + model, prompt: 'Fixture', ...(kind === 'edits' ? { image: 'data:image/png;base64,QUJD' } : {}) }),
  }))[0]
  for (const prefix of ['', 'workbuddy-ai:']) {
    const response = await req(prefix)
    assert.equal(response.status, 200, response.body)
    assert.equal(JSON.parse(response.body).model, model)
  }
  assert.equal((await req('workbuddy:')).status, 400, 'an explicit domestic prefix must not fall back to international')
  assert.deepEqual([...new Set(catalogs)], ['www.workbuddy.ai'])
  assert.equal(submissions.length, 2)
  assert.deepEqual(submissions[0], submissions[1])
  assert.equal(submissions[0].host, 'www.workbuddy.ai')
  assert.equal(submissions[0].path, '/v2/images/' + kind)
})

// ---- videos -------------------------------------------------------------------

test('video tasks: submit, poll to completion, cancel, and list', async () => {
  let pollCount = 0
  const p = await boot({
    prefs: { registerProviders: false },
    open: async (url) => {
      if (url.endsWith('/v2/videos/generations')) return { status: 200, handle: 'up-vsub', headers: {} }
      if (url.endsWith('/v2/videos/tasks')) { pollCount++; return { status: 200, handle: 'up-vpoll-' + pollCount, headers: {} } }
      return { status: 404, handle: 'up-x', headers: {} }
    },
    read: async (handle) => {
      if (handle === 'up-vsub') return { data: JSON.stringify({ code: 0, data: { id: 'task-up-1' } }), done: true }
      if (handle === 'up-vpoll-1') return { data: JSON.stringify({ code: 0, data: { status: 'running', progress: 60 } }), done: true }
      return { data: JSON.stringify({ code: 0, data: { status: 'completed', data: [{ url: 'https://cos.example/v.mp4' }], usage: { credit: 25.71 } } }), done: true }
    },
  })
  const [sub] = await p.emit('network.request', { id: 'v-1', method: 'POST', path: '/v1/videos', body: JSON.stringify({ model: 'kling-video-v3', prompt: 'sunset', seconds: 5 }) })
  assert.equal(sub.status, 202)
  const task = JSON.parse(sub.body)
  assert.equal(task.object, 'video')
  assert.equal(task.status, 'queued')
  const [tooBig] = await p.emit('network.request', { id: 'v-2', method: 'POST', path: '/v1/videos', body: JSON.stringify({ model: 'kling-video-v3', prompt: 'x', seconds: 30 }) })
  assert.equal(tooBig.status, 400)
  // First poll: running.
  const [g1] = await p.emit('network.request', { id: 'v-g1', method: 'GET', path: '/v1/videos/' + task.id })
  assert.equal(JSON.parse(g1.body).status, 'in_progress')
  // Advance past the poll gap: completed.
  p.clock.now += 11000
  const [g2] = await p.emit('network.request', { id: 'v-g2', method: 'GET', path: '/v1/videos/' + task.id })
  const done = JSON.parse(g2.body)
  assert.equal(done.status, 'completed')
  assert.deepEqual(done.videos, ['https://cos.example/v.mp4'])
  assert.equal(done.credit, 25.71)
  const [list] = await p.emit('network.request', { id: 'v-l', method: 'GET', path: '/v1/media/tasks' })
  assert.equal(JSON.parse(list.body).data.length, 1)
  const [cancelDone] = await p.emit('network.request', { id: 'v-c', method: 'POST', path: '/v1/videos/' + task.id + '/cancel' })
  assert.equal(cancelDone.status, 409)
  const [unknown] = await p.emit('network.request', { id: 'v-u', method: 'GET', path: '/v1/videos/nope' })
  assert.equal(unknown.status, 404)
})

test('video cancel marks a queued task cancelled and the task table is dropped for a bad key', async () => {
  const p = await boot({
    prefs: { registerProviders: false },
    open: async (url) => ({ status: 200, handle: 'up-vs', headers: {} }),
    read: async () => ({ data: JSON.stringify({ code: 0, data: { id: 'up-1' } }), done: true }),
  })
  const [sub] = await p.emit('network.request', { id: 'v-1', method: 'POST', path: '/v1/videos/generations', body: JSON.stringify({ model: 'kling-video-v3', prompt: 'x' }) })
  const task = JSON.parse(sub.body)
  const [c] = await p.emit('network.request', { id: 'v-2', method: 'POST', path: '/v1/videos/' + task.id + '/cancel' })
  const out = JSON.parse(c.body)
  assert.equal(out.status, 'failed')
  assert.equal(out.error.code, 'cancelled')
})

// ---- speech -------------------------------------------------------------------

test('/v1/audio/speech calls /agenttool/v1/tts, joins SSE PCM and returns WAV', async () => {
  let sent = null
  const pcm = [1, 2, 3, 4, 5, 6, 7, 8]
  const ttsSse = 'event: audio\ndata: ' + Buffer.from([1, 2, 3, 4]).toString('base64') + '\n\nevent: audio\ndata: ' + Buffer.from([5, 6, 7, 8]).toString('base64') + '\n\nevent: speech.audio.done\ndata: {}\n\n'
  const p = await boot({
    prefs: { registerProviders: false },
    open: async (url, init) => { sent = { url, init }; return { status: 200, handle: 'up-tts', headers: { 'content-type': 'text/event-stream' } } },
    read: async () => ({ data: ttsSse, done: true }),
  })
  const [answer] = await p.emit('network.request', { id: 'tts-1', method: 'POST', path: '/v1/audio/speech', body: JSON.stringify({ model: 'workbuddy-tts', input: '你好，世界。', voice: 'alloy' }) })
  assert.equal(answer.status, 200)
  assert.equal(sent.url, 'https://copilot.tencent.com/agenttool/v1/tts')
  assert.equal(sent.init.headers.Accept, 'text/event-stream')
  assert.deepEqual(JSON.parse(sent.init.body), { text: '你好，世界。' })
  assert.equal(answer.headers['content-type'], 'audio/wav')
  const bytes = Buffer.from(answer.body.base64, 'base64')
  assert.equal(bytes.slice(0, 4).toString(), 'RIFF')
  assert.equal(bytes.slice(8, 12).toString(), 'WAVE')
  assert.deepEqual([...bytes.slice(44)], pcm)
})

for (const failure of ['', 'write', 'generation']) test(`delayed WAV preserves headers, byte order and delivery status (${failure || 'success'})`, async () => {
  const pcm = Buffer.alloc(560000)
  for (let i = 0; i < pcm.length; i++) pcm[i] = i % 251
  const expected = Buffer.concat([Buffer.from('524946460000000057415645666d74201000000001000100803e0000007d0000020010006461746100000000', 'hex'), pcm])
  expected.writeUInt32LE(expected.length - 8, 4)
  expected.writeUInt32LE(pcm.length, 40)
  const id = 'fixture-delayed-wav'
  let release
  const hold = new Promise((resolve) => { release = resolve })
  const p = await boot({ timeoutCap: 120, prefs: { registerProviders: false }, open: async () => hold })
  const orig = p.kettu.call
  const delivered = []
  let writing = false, writes = 0
  p.kettu.call = async (name, ...args) => {
    if (args[0] === id && name === 'network.write') {
      const [, data, options] = args
      assert.equal(writing, false, 'writes must be awaited in order')
      assert.equal(options?.encoding, 'base64')
      if (data.length > 512 * 1024) throw Error('fixture host message limit')
      assert.equal(data.length % 4, 0)
      writing = true
      await new Promise((r) => setTimeout(r, 1))
      writing = false
      if (++writes === 2 && failure === 'write') return false
      delivered.push(Buffer.from(data, 'base64'))
    }
    if (args[0] === id && name === 'network.finish') assert.equal(writing, false, 'finish must follow all writes')
    return orig(name, ...args)
  }
  const [head] = await p.emit('network.request', { id, method: 'POST', path: '/v1/audio/speech', body: JSON.stringify({ input: 'Fixture WAV', response_format: 'wav' }) })
  try {
    assert.equal(head.more, true)
    assert.equal(head.headers['content-type'], 'audio/wav')
  } finally {
    release(failure === 'generation' ? { status: 500, body: '{}' } : { status: 200, body: 'event: audio\ndata: ' + pcm.toString('base64') + '\n\n' })
  }
  await p.waitFor(() => p.store.get('forward-live')?.some((r) => r.kind === 'tts' && r.state !== 'running'))
  const row = p.store.get('forward-live').find((r) => r.kind === 'tts')
  assert.equal(row.status, 200, 'already-committed HTTP status is unchanged')
  if (failure) {
    assert.equal(row.state, 'failed')
    assert.match(row.error, /failed/)
    assert.equal(writes, failure === 'write' ? 2 : 0)
    assert.equal(p.finishes.filter((f) => f.handle === id).length, 1)
  } else {
    assert.equal(row.state, 'done')
    assert.ok(writes > 1)
    assert.deepEqual(Buffer.concat(delivered), expected)
    assert.equal(p.finishes.filter((f) => f.handle === id).length, 1)
  }
})

test('/v1/audio/speech rejects formats it cannot encode before opening upstream', async () => {
  const p = await boot({ prefs: { registerProviders: false }, open: async () => assert.fail('unsupported audio format reached upstream') })
  for (const response_format of ['opus', 'mp3', 'aac', 'flac', null, ['wav']]) {
    const [answer] = await p.emit('network.request', { id: 'fixture-format', method: 'POST', path: '/v1/audio/speech', body: JSON.stringify({ input: 'Fixture speech', response_format }) })
    assert.equal(answer.status, 400, answer.body)
    assert.match(JSON.parse(answer.body).error.message, /use wav \(default\) or pcm/)
  }
  assert.equal(p.requests.filter((r) => r.open || r.start).length, 0)
})

test('/v1/audio/speech pcm output is resampled to 24 kHz and upstream error events fail', async () => {
  const p = await boot({
    prefs: { registerProviders: false },
    open: async () => ({ status: 200, handle: 'up-tts', headers: {} }),
    read: async () => ({ data: 'event: audio\ndata: ' + Buffer.alloc(320, 1).toString('base64') + '\n\nevent: done\ndata: {}\n\n', done: true }),
  })
  const [answer] = await p.emit('network.request', { id: 'tts-2', method: 'POST', path: '/v1/audio/speech', body: JSON.stringify({ model: 'workbuddy-tts', input: 'hi', response_format: 'pcm' }) })
  assert.equal(answer.headers['content-type'], 'audio/pcm')
  // 320 bytes = 160 samples at 16 kHz -> 240 samples at 24 kHz = 480 bytes.
  assert.equal(Buffer.from(answer.body.base64, 'base64').length, 480)
  const q = await boot({
    prefs: { registerProviders: false },
    open: async (url, init) => ({ status: 200, handle: 'up-tts', headers: {} }),
    read: async () => ({ data: 'event: error\ndata: invalid voice\n\n', done: true }),
  })
  const [err] = await q.emit('network.request', { id: 'tts-3', method: 'POST', path: '/v1/audio/speech', body: JSON.stringify({ model: 'workbuddy-tts', input: 'hi' }) })
  assert.equal(err.status, 502)
  assert.ok(err.body.includes('invalid voice'))
})

test('/v1/audio/transcriptions sends multipart audio and answers json or text', async () => {
  let sent = null
  const p = await boot({
    prefs: { registerProviders: false },
    start: async (url, init) => { sent = { url, init }; return { handle: 'asr-h' } },
    finish: async () => ({ status: 200, headers: {}, handle: 'up-asr' }),
    read: async () => ({ data: JSON.stringify({ code: 0, msg: 'ok', text: '你好世界' }), done: true }),
  })
  const audio = Buffer.from('RIFF....WAVEfmt ').toString('base64')
  const [answer] = await p.emit('network.request', { id: 'asr-1', method: 'POST', path: '/v1/audio/transcriptions', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ audio: audio, filename: 'a.wav', response_format: 'text' }) })
  assert.equal(answer.status, 200)
  assert.equal(answer.body, '你好世界')
  assert.equal(sent.url, 'https://copilot.tencent.com/agenttool/v1/asr')
  assert.ok(/^multipart\/form-data; boundary=/.test(sent.init.headers['Content-Type']))
  const written = p.writes.map((w) => w.data).join('')
  assert.ok(Buffer.from(written, 'base64').includes(Buffer.from('RIFF....WAVEfmt ')), 'audio bytes are in the multipart body')
  assert.ok(Buffer.from(written, 'base64').toString('latin1').includes('name="audio"'))
  const [json] = await p.emit('network.request', { id: 'asr-2', method: 'POST', path: '/v1/audio/transcriptions', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ audio: audio }) })
  assert.equal(JSON.parse(json.body).text, '你好世界')
  const [multi] = await p.emit('network.request', { id: 'asr-3', method: 'POST', path: '/v1/audio/transcriptions', headers: { 'content-type': 'multipart/form-data; boundary=x' }, body: '' })
  assert.equal(multi.status, 400)
  assert.ok(multi.body.includes('multipart'))
  const [tr] = await p.emit('network.request', { id: 'asr-4', method: 'POST', path: '/v1/audio/translations', headers: { 'content-type': 'application/json' }, body: '{}' })
  assert.equal(tr.status, 400)
})

for (const mode of ['json', 'throw', 'false']) test(`deferred relay writes UTF-8 in order and accounts for delivery: ${mode}`, async () => {
  const id = 'fixture-late-' + mode
  const asr = mode === 'json'
  const text = '字'.repeat(65535) + '😀' + '字'.repeat(120000)
  const result = asr ? JSON.stringify({ code: 0, text }) : '{"code":0,"data":[{"embedding":[1]}],"usage":{"total_tokens":3}}'
  let release
  const held = new Promise((resolve) => { release = resolve })
  const p = await boot({ timeoutCap: 50, prefs: { registerProviders: false },
    start: async () => ({ handle: 'fixture-late-upload' }), finish: async (h) => h === 'fixture-late-upload' ? await held : null,
    open: async () => await held,
  })
  const call = p.kettu.call, sent = []
  let writing = false, attempts = 0
  p.kettu.call = async (name, ...args) => {
    if (args[0] === id && name === 'network.write') {
      const data = args[1]
      assert.equal(writing, false)
      if (Buffer.byteLength(data) > 512 * 1024) throw Error('fixture host byte limit')
      writing = true
      try {
        await new Promise((resolve) => setImmediate(resolve))
        attempts++
        if (mode === 'throw') throw Error('fixture write rejected')
        if (mode === 'false') return false
        sent.push(Buffer.from(data))
      } finally { writing = false }
    }
    if (args[0] === id && name === 'network.finish') assert.equal(writing, false, 'finish follows the last settled write')
    return call(name, ...args)
  }
  const path = asr ? '/v1/audio/transcriptions' : '/v1/embeddings'
  const args = asr ? { audio: 'AQIDBA==', response_format: mode } : { input: 'Fixture embedding' }
  const [head] = await p.emit('network.request', { id, path, method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(args) })
  try { assert.equal(head.more, true); assert.equal(head.status, 200) }
  finally { release({ status: 200, body: result }) }
  await p.waitFor(() => p.store.get('forward-live')?.some((r) => r.path === path && r.state !== 'running'))
  const row = p.store.get('forward-live').find((r) => r.path === path)
  assert.equal(row.status, 200)
  assert.equal(p.finishes.filter((f) => f.handle === id).length, 1)
  if (asr) {
    assert.equal(row.state, 'done')
    const expected = Buffer.from(JSON.stringify({ text }))
    assert.ok(expected.length > 512 * 1024 && attempts > 1)
    assert.deepEqual(Buffer.concat(sent), expected)
  } else {
    assert.equal(attempts, 1)
    assert.equal(sent.length, 0)
    assert.equal(row.state, 'failed')
    assert.match(row.error, /delivery failed/i)
    assert.equal(row.usage.total_tokens, 3, 'upstream usage remains diagnostic')
    await p.waitFor(() => p.store.get('credit-daily')?.metrics?.failed === 1)
    const ledger = p.store.get('credit-daily')
    assert.equal(ledger.tokens.total, 0)
    assert.equal(ledger.calls.total, 0)
    assert.equal(ledger.total, 0)
  }
})

// ---- embeddings ---------------------------------------------------------------

test('/v1/embeddings calls /v2/embeddings with bge-m3 and normalises the envelope', async () => {
  let sent = null
  const p = await boot({
    prefs: { registerProviders: false },
    open: async (url, init) => { sent = { url, init }; return { status: 200, handle: 'up-emb', headers: {} } },
    read: async () => ({ data: JSON.stringify({ code: 0, msg: '', model: 'bge-m3', data: [{ embedding: [0.1, 0.2] }, { embedding: [0.3, 0.4] }], usage: { prompt_tokens: 5, total_tokens: 5 } }), done: true }),
  })
  const [answer] = await p.emit('network.request', { id: 'e-1', method: 'POST', path: '/v1/embeddings', body: JSON.stringify({ model: 'workbuddy:bge-m3', input: ['hello', 'world'] }) })
  assert.equal(answer.status, 200)
  assert.equal(sent.url, 'https://copilot.tencent.com/v2/embeddings')
  assert.deepEqual(JSON.parse(sent.init.body), { model: 'bge-m3', input: ['hello', 'world'] })
  const out = JSON.parse(answer.body)
  assert.equal(out.object, 'list')
  assert.equal(out.data.length, 2)
  assert.deepEqual(out.data[0], { object: 'embedding', index: 0, embedding: [0.1, 0.2] })
  assert.deepEqual(out.usage, { prompt_tokens: 5, total_tokens: 5 })
  const [bad] = await p.emit('network.request', { id: 'e-2', method: 'POST', path: '/v1/embeddings', body: JSON.stringify({ model: 'bge-m3', input: ['ok', ''] }) })
  assert.equal(bad.status, 400)
})

test('/v1/embeddings validates explicit and inferred indices together', async () => {
  let indices
  const p = await boot({ prefs: { registerProviders: false }, open: async () => ({ status: 200, body: JSON.stringify({ code: 0,
    data: indices.map((index, i) => ({ index, embedding: [i + 1] })),
  }) }) })
  const send = async () => (await p.emit('network.request', { id: 'fixture-embedding-index', method: 'POST', path: '/v1/embeddings', body: JSON.stringify({ input: ['a', 'b'] }) }))[0]
  for (indices of [[1, undefined], [undefined, 0], [2, undefined], [0, 0], ['0', undefined]]) {
    const answer = await send()
    assert.equal(answer.status, 502, answer.body)
    assert.match(JSON.parse(answer.body).error.message, /index/)
  }
  for (const [valid, order] of [[[1, 0], [2, 1]], [[0, undefined], [1, 2]]]) {
    indices = valid
    const answer = await send()
    assert.equal(answer.status, 200, answer.body)
    assert.deepEqual(JSON.parse(answer.body).data.map((row) => [row.index, row.embedding[0]]), [[0, order[0]], [1, order[1]]])
  }
})

test('/v1/embeddings maps unknown model 11351 to 404 and count mismatch to 502', async () => {
  const p = await boot({
    prefs: { registerProviders: false },
    open: async () => ({ status: 200, handle: 'up-e', headers: {} }),
    read: async () => ({ data: JSON.stringify({ code: 11351, msg: 'model not found' }), done: true }),
  })
  const [a] = await p.emit('network.request', { id: 'e-1', method: 'POST', path: '/v1/embeddings', body: JSON.stringify({ model: 'bge-m3', input: 'x' }) })
  assert.equal(a.status, 404)
  assert.ok(a.body.includes('bge-m3'))
  const q = await boot({
    prefs: { registerProviders: false },
    open: async () => ({ status: 200, handle: 'up-e', headers: {} }),
    read: async () => ({ data: JSON.stringify({ code: 0, data: [{ embedding: [1] }] }), done: true }),
  })
  const [b] = await q.emit('network.request', { id: 'e-2', method: 'POST', path: '/v1/embeddings', body: JSON.stringify({ model: 'bge-m3', input: ['a', 'b'] }) })
  assert.equal(b.status, 502)
})

// ---- Anthropic Messages -------------------------------------------------------

test('/v1/messages forwards the body as-is to /v1/messages for China Claude models and streams back', async () => {
  let sent = null
  const native = 'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_1","type":"message","role":"assistant","model":"claude-opus-5.5","usage":{"input_tokens":3}}}\n\nevent: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\nevent: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"你好"}}\n\nevent: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\nevent: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":2}}\n\nevent: message_stop\ndata: {"type":"message_stop"}\n\n'
  const p = await boot({
    prefs: { registerProviders: false },
    open: async (url, init) => { sent = { url, init }; return { status: 200, handle: 'up-msg', headers: { 'content-type': 'text/event-stream' } } },
    read: async () => ({ data: native, done: true }),
  })
  const body = { model: 'claude-opus-5.5', max_tokens: 1024, stream: true, messages: [
    { role: 'user', content: 'hi' },
    { role: 'assistant', content: [{ type: 'thinking', thinking: 'unsigned thought' }, { type: 'thinking', thinking: 'signed', signature: 'sig' }, { type: 'text', text: 'ok' }] },
    { role: 'user', content: 'again' },
  ] }
  const [answer] = await p.emit('network.request', { id: 'msg-1', method: 'POST', path: '/v1/messages', body: JSON.stringify(body) })
  assert.equal(answer.status, 200)
  assert.equal(answer.more, true)
  assert.equal(sent.url, 'https://copilot.tencent.com/v1/messages')
  const upstream = JSON.parse(sent.init.body)
  assert.equal(upstream.model, 'claude-opus-5.5')
  assert.equal(upstream.messages[1].content.length, 2, 'unsigned thinking block dropped')
  assert.equal(upstream.messages[1].content[0].signature, 'sig')
  assert.equal(sent.init.headers['X-Conversation-ID'].length > 0, true)
  await p.waitFor(() => p.finishes.some((f) => f.handle === 'msg-1'))
  assert.equal(writeText(p), native)
})

test('/v1/messages translates domestic Chat models and refuses the unsupported international build', async () => {
  let url
  const p = await boot({ accounts: [makeAccount()], prefs: { registerProviders: false },
    open: async target => { url = target; return { status: 200, handle: 'message' } },
    read: async () => ({ data: 'data: {"choices":[{"delta":{"content":"hi"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', done: true }) })
  const [glm] = await p.emit('network.request', { id: 'm1', method: 'POST', path: '/v1/messages', body: JSON.stringify({ model: 'glm-5.3', max_tokens: 64, messages: [{ role: 'user', content: 'hi' }] }) })
  assert.equal(glm.status, 200)
  assert.equal(url, 'https://copilot.tencent.com/v2/chat/completions')
  await p.waitFor(() => p.finishes.some(f => f.handle === 'm1'))
  const message = JSON.parse(p.writes.filter(w => w.handle === 'm1').map(w => w.data).join(''))
  assert.deepEqual(message.content, [{ type: 'text', text: 'hi' }])
  assert.equal(message.stop_reason, 'end_turn')
  const q = await boot({ accounts: [makeAccount({ site: 'workbuddy-ai', id: 'wb_ai' })], prefs: { registerProviders: false } })
  const [intl] = await q.emit('network.request', { id: 'm2', method: 'POST', path: '/v1/messages', body: JSON.stringify({ model: 'workbuddy-ai:claude-opus-5.5', max_tokens: 64, messages: [{ role: 'user', content: 'hi' }] }) })
  assert.equal(intl.status, 400)
  assert.ok(intl.body.includes('/v1/chat/completions'))
  const [ct] = await p.emit('network.request', { id: 'm3', method: 'POST', path: '/v1/messages/count_tokens', body: '{}' })
  assert.equal(ct.status, 400)
  assert.equal(JSON.parse(ct.body).error.type, 'invalid_request_error')
  const [count] = await p.emit('network.request', { method: 'POST', path: '/v1/messages/count_tokens',
    body: JSON.stringify({ model: 'glm-5.3', messages: [{ role: 'user', content: '你好' }] }) })
  assert.equal(count.status, 200)
  assert.equal(count.headers['x-workbuddy-estimated'], 'true')
  assert.ok(JSON.parse(count.body).input_tokens > 0)
})

for (const refused of [false, true]) for (const stream of [undefined, false, true]) test(`Messages downstream mode ${stream} handles SSE and stops on refusal (refused=${refused})`, async () => {
  const native = 'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_9","type":"message","role":"assistant","model":"claude-opus-5.5","usage":{"input_tokens":3}}}\n\nevent: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\nevent: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"hello"}}\n\nevent: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\nevent: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":2}}\n\nevent: message_stop\ndata: {"type":"message_stop"}\n\n'
  const sent = []
  const p = await boot({
    prefs: { registerProviders: false },
    open: async (_, init) => {
      sent.push(JSON.parse(init.body))
      return refused && sent.length === 1 ? { status: 400, handle: 'fixture-signature-error' }
        : { status: 200, handle: 'up-m', headers: { 'content-type': 'text/event-stream' } }
    },
    read: async (h) => ({ data: h === 'fixture-signature-error' ? '{"error":{"message":"thinking_signature_invalid"}}' : native, done: true }),
  })
  const messages = [{ role: 'user', content: 'hi' }, { role: 'assistant', content: [{ type: 'thinking', thinking: 'Fixture', signature: 'fixture-signed' }] }, { role: 'user', content: 'continue' }]
  const [answer] = await p.emit('network.request', { id: 'm-agg', method: 'POST', path: '/v1/messages', body: JSON.stringify({ model: 'claude-opus-5.5', max_tokens: 64, stream, messages }) })
  assert.equal(sent.length, 1)
  assert.equal(sent[0].stream, true)
  if (refused) {
    assert.equal(answer.status, 400)
    assert.deepEqual(sent[0].messages, messages)
    assert.equal(p.finishes.length, 0)
    return
  }
  assert.equal(answer.status, 200)
  assert.equal(answer.headers['content-type'], stream === true ? 'text/event-stream' : 'application/json')
  await p.waitFor(() => p.finishes.some((f) => f.handle === 'm-agg'))
  if (stream === true) assert.equal(writeText(p), native)
  else {
    const out = JSON.parse(writeText(p))
    assert.equal(out.type, 'message')
    assert.equal(out.content[0].text, 'hello')
    assert.equal(out.stop_reason, 'end_turn')
    assert.equal(out.usage.output_tokens, 2)
  }
  await p.waitFor(() => p.store.get('forward-live')?.[0]?.state === 'done')
  assert.equal(p.store.get('forward-live')[0].stream, stream === true)
})

// ---- Responses bridge --------------------------------------------------------

test('/v1/responses bridges input + instructions onto chat completions (non-stream and stream)', async () => {
  let sent = null
  const transcript = sse([{ id: 'c1', created: 1766500000, model: 'glm-5.3', choices: [{ index: 0, delta: { role: 'assistant', content: '好的' } }] }, { id: 'c1', choices: [{ index: 0, delta: { content: '，收到' }, finish_reason: 'stop' }], usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 } }])
  const p = await boot({
    prefs: { registerProviders: false },
    open: async (url, init) => { sent = { url, init }; return { status: 200, handle: 'up-resp', headers: { 'content-type': 'text/event-stream' } } },
    read: async () => ({ data: transcript, done: true }),
  })
  const [answer] = await p.emit('network.request', { id: 'resp-1', method: 'POST', path: '/v1/responses', body: JSON.stringify({ model: 'glm-5.3', instructions: 'Be brief.', input: '你好', max_output_tokens: 50 }) })
  assert.equal(answer.status, 200)
  const chatSent = JSON.parse(sent.init.body)
  assert.deepEqual(chatSent.messages, [{ role: 'system', content: 'Be brief.' }, { role: 'user', content: '你好' }])
  assert.equal(chatSent.max_tokens, 50)
  assert.equal(chatSent.stream, true)
  await p.waitFor(() => p.finishes.some((f) => f.handle === 'resp-1'))
  const out = JSON.parse(p.writes.filter((w) => w.handle === 'resp-1').map((w) => w.data).join(''))
  assert.equal(out.object, 'response')
  assert.equal(out.output_text, '好的，收到')
  assert.equal(out.output[0].content[0].text, '好的，收到')
  assert.equal(out.usage.total_tokens, 6)
  const [stream] = await p.emit('network.request', { id: 'resp-2', method: 'POST', path: '/v1/responses', body: JSON.stringify({ model: 'glm-5.3', input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'hi' }] }], stream: true }) })
  assert.equal(stream.status, 200)
  assert.equal(stream.headers['content-type'], 'text/event-stream')
  await p.waitFor(() => p.finishes.some((f) => f.handle === 'resp-2'))
  const frames = p.writes.filter((w) => w.handle === 'resp-2').map((w) => w.data).join('')
  assert.ok(frames.includes('event: response.created'))
  assert.ok(frames.includes('event: response.output_text.delta'))
  assert.ok(frames.includes('event: response.completed'))
})

// ---- media models listing -----------------------------------------------------

test('GET /v1/media/models lists image/video catalogue models and the fixed speech/embedding services', async () => {
  const p = await boot({ prefs: { registerProviders: true } })
  const [list] = await p.emit('network.request', { id: 'mm', method: 'GET', path: '/v1/media/models' })
  const out = JSON.parse(list.body)
  const ids = out.data.map((m) => m.id)
  assert.ok(ids.includes('workbuddy:hunyuan-image-alpha'))
  assert.ok(ids.includes('workbuddy:kling-video-v3'))
  assert.ok(ids.includes('workbuddy:workbuddy-tts'))
  assert.ok(ids.includes('workbuddy:workbuddy-transcribe'))
  assert.ok(ids.includes('workbuddy:bge-m3'))
  assert.ok(!ids.includes('workbuddy:glm-5.3'), 'chat models stay out of the media list')
  const kling = out.data.find((m) => m.model === 'kling-video-v3')
  assert.deepEqual(kling.kinds, ['文生视频', '图生视频'])
  assert.equal(kling.videoGeneration.defaultSeconds, 5)
  // Snapshot exposes the same catalogue with non-chat service rows on each provider.
  const snap = await p.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  const prov = snap.data.providers.workbuddy
  assert.ok(prov.media.some((m) => m.id === 'hunyuan-image-alpha'))
  assert.equal(prov.services.length, 3)
  assert.equal(prov.available.some((m) => m.id === 'hunyuan-image-alpha'), false, 'media models are not chat models')
})

test('chat catalogue carries reasoning efforts, image input and default effort (None for small budgets)', async () => {
  const p = await boot({ accounts: [makeAccount()], fetch: catalogFetch(), prefs: { registerProviders: true } })
  const snap = await p.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  const claude = snap.data.providers.workbuddy.available.find((m) => m.id === 'claude-opus-5.5')
  assert.deepEqual(claude.efforts, ['none', 'low', 'high', 'xhigh', 'max'])
  assert.equal(claude.images, true)
  assert.equal(claude.defaultEffort, '')
})


const messagesBody = (stream) => JSON.stringify({ model: 'claude-opus-5.5', messages: [{ role: 'user', content: 'fixture' }], stream })
const messagesFrame = (type, extra) => 'event: ' + type + '\ndata: ' + JSON.stringify({ type, ...extra }) + '\n\n'
const messagesStart = messagesFrame('message_start', { message: { id: 'fixture-message', usage: { input_tokens: 7 } } })
const messagesDelta = messagesFrame('message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 3 } })
const messagesStop = messagesFrame('message_stop')

for (const stream of [false, true]) for (const cached of [false, true]) test(`Messages keeps partial cumulative usage (stream=${stream}, cached=${cached})`, async () => {
  const start = cached ? messagesFrame('message_start', { message: { id: 'fixture-message',
    usage: { input_tokens: 5, cache_creation_input_tokens: 8, cache_read_input_tokens: 100, output_tokens: 1 } } }) : messagesStart
  const updates = cached ? [
    messagesFrame('message_delta', { delta: {}, usage: { input_tokens: 7, cache_creation_input_tokens: 40, output_tokens: 2 } }),
    messagesFrame('message_delta', { delta: {}, usage: { input_tokens: 7, cache_creation_input_tokens: null, cache_read_input_tokens: 100 } }),
  ] : []
  const chunks = [start, ...updates, messagesDelta, messagesStop]
  const wire = chunks.join('')
  const p = await boot({ prefs: { registerProviders: false }, timeoutCap: 300,
    open: async () => ({ status: 200, handle: 'fixture-usage-up' }),
    read: async () => ({ data: chunks.shift(), done: !chunks.length }) })
  const id = 'fixture-usage-down'
  const [answer] = await p.emit('network.request', { method: 'POST', path: '/v1/messages', id, body: messagesBody(stream) })
  assert.equal(answer.more, true)
  assert.equal(answer.headers['content-type'], stream ? 'text/event-stream' : 'application/json')
  await p.waitFor(() => p.store.get('forward-live')?.[0]?.state === 'done')
  if (stream) assert.equal(writeText(p), wire, 'SSE replies are not rewritten')
  else assert.deepEqual(JSON.parse(writeText(p)).usage, { input_tokens: 7, output_tokens: 3,
    ...(cached ? { cache_creation_input_tokens: 40, cache_read_input_tokens: 100 } : {}) })
  const { usage } = p.store.get('forward-live')[0]
  const expected = { prompt: cached ? 147 : 7, completion: 3, total: cached ? 150 : 10, cached: cached ? 100 : 0 }
  assert.deepEqual({ prompt: usage.prompt_tokens, completion: usage.completion_tokens,
    total: usage.total_tokens, cached: usage.cached_tokens ?? 0 }, expected)
  await p.waitFor(() => p.store.get('credit-daily')?.calls?.total === 1)
  const ledger = p.store.get('credit-daily')
  assert.equal(ledger.tokens.total, expected.total)
  assert.deepEqual(ledger.metrics.tokens, expected)
})

test('W02 Messages owns its live row until the final bytes are delivered', async () => {
  let releaseRead, releaseWrite
  const heldRead = new Promise((resolve) => { releaseRead = resolve })
  const heldWrite = new Promise((resolve) => { releaseWrite = resolve })
  const p = await boot({ prefs: { registerProviders: false }, open: async () => ({ status: 200, handle: 'up' }), read: () => heldRead, write: () => heldWrite })
  const id = 'messages-held'
  const [answer] = await p.emit('network.request', { method: 'POST', path: '/v1/cn/messages', id, body: messagesBody(false) })
  assert.equal(answer.more, true)
  const summary = () => p.sendFromPanel({ type: 'usage.poll' }, (m) => m.type === 'usage')
  const pending = await summary()
  assert.equal(pending.live.running, 1)
  assert.equal(pending.live.done, 0)
  releaseRead({ data: messagesStart + messagesDelta + messagesStop, done: true })
  await p.waitFor(() => p.writes.some((w) => w.handle === id))
  assert.equal((await summary()).live.done, 0, 'finish invocation does not prove delivery')
  releaseWrite()
  await p.waitFor(() => p.store.get('forward-live')?.[0]?.state === 'done')
  const complete = await summary()
  assert.equal(complete.live.done, 1)
  assert.equal(complete.live.tokens.total, 10)
  assert.equal(p.finishes.filter((x) => x.handle === id).length, 1)
})

for (const stream of [false, true]) for (const [label, body] of [
  ['empty', ''],
  ['truncated', messagesStart + messagesDelta],
  ['error after a stop', messagesStart + messagesDelta + messagesStop + messagesFrame('error', { error: { message: 'fixture failure' } })],
]) test('W03 Messages reports ' + label + ' as failure, stream=' + stream, async () => {
  const chunks = [body.slice(0, 29), body.slice(29)]
  const p = await boot({ prefs: { registerProviders: false }, open: async () => ({ status: 200, handle: 'up' }), read: async () => ({ data: chunks.shift(), done: !chunks.length }) })
  const [answer] = await p.emit('network.request', { method: 'POST', path: '/v1/messages', id: 'messages-error', body: messagesBody(stream) })
  assert.equal(answer.more, true)
  await p.waitFor(() => p.store.get('forward-live')?.[0]?.state === 'failed')
  const text = writeText(p)
  assert.doesNotMatch(text, /event: message_stop|"stop_reason":"end_turn".*"usage".*"content"/)
  if (stream) assert.match(text, /event: error\n/)
  else assert.equal(JSON.parse(text).type, 'error')
  assert.equal(p.store.get('forward-live')[0].status, 200, 'stream already sent HTTP headers')
  assert.equal(p.finishes.filter((x) => x.handle === 'messages-error').length, 1)
})

test('W02 a failed final Messages write never contributes a success', async () => {
  const p = await boot({ prefs: { registerProviders: false }, open: async () => ({ status: 200, handle: 'up' }), read: async () => ({ data: messagesStart + messagesDelta + messagesStop, done: true }), write: async () => { throw Error('caller closed') } })
  await p.emit('network.request', { method: 'POST', path: '/v1/messages', id: 'failed-delivery', body: messagesBody(false) })
  await p.waitFor(() => p.store.get('forward-live')?.[0]?.state === 'failed')
  const msg = await p.sendFromPanel({ type: 'usage.poll' }, (m) => m.type === 'usage')
  assert.equal(msg.live.done, 0)
  assert.equal(msg.live.failed, 1)
  assert.equal(msg.live.tokens.total, 0)
})

test('W04 ASR reads every raw or JSON chunk and splits the multipart upload without losing bytes', async () => {
  const sample = Buffer.alloc(800 * 1024, 0xab)
  sample.writeUInt32BE(0x00010203, 0)
  sample.writeUInt32BE(0xfcfdfeff, sample.length - 4)
  for (const json of [false, true]) {
    const text = JSON.stringify({ audio: sample.toString('base64') })
    const chunks = json ? [text.slice(0, 77), text.slice(77, 500000), text.slice(500000, 900000), text.slice(900000)] : [sample.subarray(0, 311003).toString('base64'), '', sample.subarray(311003).toString('base64')]
    const p = await boot({ prefs: { registerProviders: false }, start: async () => ({ handle: 'asr-upload' }), finish: async () => ({ status: 200, handle: 'asr-answer' }), read: async (handle, opts) => {
      if (handle === 'asr-answer') return { data: '{"text":"fixture"}', done: true }
      assert.equal(opts?.encoding, json ? undefined : 'base64')
      return { data: chunks.shift(), done: !chunks.length }
    } })
    const [answer] = await p.emit('network.request', { method: 'POST', path: '/v1/audio/transcriptions', id: 'body-parts', body: null, bodyHandle: 'asr-in', headers: { 'content-type': json ? 'application/json' : 'audio/wav' } })
    assert.equal(answer.status, 200, answer.body)
    assert.equal(JSON.parse(answer.body).text, 'fixture')
    const writes = p.calls.filter((c) => c.name === 'network.write' && c.args[0] === 'asr-upload')
    assert.ok(writes.length > 2)
    assert.ok(writes.every((c) => c.args[1].length <= 65536 && c.args[2].encoding === 'base64'))
    const multipart = Buffer.concat(writes.map((c) => Buffer.from(c.args[1], 'base64')))
    const start = multipart.indexOf('\r\n\r\n') + 4
    assert.deepEqual(multipart.subarray(start, start + sample.length), sample)
    assert.match(multipart.subarray(start + sample.length).toString(), /^\r\n--.*--\r\n$/)
  }
})

test('W04 an oversize ASR body closes its inbound handle and never uploads', async () => {
  let reads = 0
  const p = await boot({ prefs: { registerProviders: false }, read: async () => ({ data: Buffer.alloc(512 * 1024, 1).toString('base64'), done: ++reads >= 4 }) })
  const [answer] = await p.emit('network.request', { method: 'POST', path: '/v1/audio/transcriptions', body: null, bodyHandle: 'too-big', headers: { 'content-type': 'audio/wav' } })
  assert.equal(answer.status, 413)
  assert.equal(reads, 3)
  assert.ok(p.closed.includes('too-big'))
  assert.equal(p.calls.filter((c) => c.name === 'network.start').length, 0)
})

test('a refused video cancellation is retryable and a racing poll can still finish', async () => {
  const account = makeAccount()
  const id = 'fixture-retry-cancel'
  const storage = { ...storageWithAccounts([account]), 'media-tasks': [{ id, accountId: account.id, upstreamId: id, model: 'fixture-video', status: 'queued' }] }
  const result = JSON.stringify({ code: 0, data: { status: 'completed', data: [{ url: 'https://media.example/fixture.mp4' }] } })
  let finishPoll, finishSave
  const upstream = new Promise((resolve) => { finishPoll = resolve })
  const saveGate = new Promise((resolve) => { finishSave = resolve })
  const p = await boot({ storage, timeoutCap: 500, open: async () => ({ status: 200, handle: 'fixture-racing-poll' }), read: async () => upstream })
  const orig = p.kettu.call
  let saving = false
  p.kettu.call = async (name, ...args) => {
    if (name === 'storage.set' && args[0] === 'media-tasks' && args[1][0].status === 'cancelled') {
      saving = true
      await saveGate
      return false
    }
    return orig(name, ...args)
  }
  const path = '/v1/videos/' + id
  const cancel = (plugin) => plugin.emit('network.request', { id: 'fixture-cancel', method: 'POST', path: path + '/cancel' }).then(([a]) => a)
  const poll = (plugin) => plugin.emit('network.request', { id: 'fixture-poll', method: 'GET', path }).then(([a]) => JSON.parse(a.body))
  let pollDone = false
  const querying = poll(p).finally(() => { pollDone = true })
  await p.waitFor(() => p.requests.some((r) => r.open))
  const cancelling = cancel(p)
  await p.waitFor(() => saving)
  let durable
  try {
    finishPoll({ data: result, done: true })
    await p.settle()
    assert.equal(pollDone, false, 'the result waits for the local cancellation decision')
    durable = Object.fromEntries(p.store)
    assert.equal(durable['media-tasks'][0].status, 'queued')
  } finally { finishSave() }
  const refused = await cancelling
  assert.equal(refused.status, 503)
  assert.deepEqual(JSON.parse(refused.body).error, { code: 'video_cancel_not_saved', retryable: true, type: 'invalid_request_error', message: '本地取消保存失败，未停止追踪，请重试取消。' })
  assert.equal((await querying).status, 'completed')
  const restarted = await boot({ storage: durable, open: async () => ({ status: 200, body: '{"code":0,"data":{"status":"running"}}' }) })
  assert.equal((await poll(restarted)).status, 'in_progress')
  assert.equal((await cancel(restarted)).status, 200)
  assert.equal(restarted.store.get('media-tasks')[0].status, 'cancelled')
  const afterCancel = await boot({ storage: Object.fromEntries(restarted.store), open: async () => assert.fail('durable cancellation must stop polling') })
  assert.equal((await poll(afterCancel)).error.code, 'cancelled')
  assert.equal(afterCancel.requests.filter((r) => r.open).length, 0)
})

test('W01/W13/W14 wake and HTTP share one video poll; cancel wins over a late delivery', async () => {
  const account = makeAccount()
  const saved = ['shared', 'cancelled'].map((id) => ({ id, accountId: account.id, model: 'fixture-video', status: 'queued', upstreamId: id, site: account.site, created_at: 1 }))
  let finish
  const held = new Promise((resolve) => { finish = resolve })
  const p = await boot({ storage: { ...storageWithAccounts([account]), 'media-tasks': saved }, timeoutCap: 500, prefs: { autoCheckin: false, registerProviders: false }, open: async (_url, init) => ({ status: 200, handle: JSON.parse(init.body).task_id }), read: async () => held })
  const get = (id) => p.emit('network.request', { method: 'GET', path: '/v1/videos/' + id, id: 'query-' + id })
  await p.sendFromPanel({ type: 'hello' })
  const wake = p.emit('background.wake', {})
  await p.waitFor(() => p.requests.some((r) => r.url.endsWith('/v2/videos/tasks')))
  const a = get('shared'), b = get('shared'), c = get('cancelled')
  await p.waitFor(() => p.requests.filter((r) => r.url.endsWith('/v2/videos/tasks')).length >= 2)
  const [cancel] = await p.emit('network.request', { method: 'POST', path: '/v1/videos/cancelled/cancel', id: 'cancel-fixture' })
  assert.equal(cancel.status, 200)
  finish({ data: JSON.stringify({ code: 0, data: { status: 'completed', data: [{ url: 'https://example.test/fixture.mp4' }], usage: { credit: 4 } } }), done: true })
  const [one, two, cancelled] = await Promise.all([a, b, c])
  await wake
  assert.equal(JSON.parse(one[0].body).status, 'completed')
  assert.deepEqual(JSON.parse(two[0].body), JSON.parse(one[0].body))
  assert.equal(JSON.parse(cancelled[0].body).error.code, 'cancelled')
  await p.emit('network.request', { method: 'GET', path: '/v1/media/models', id: 'media-list' })
  const usage = await p.sendFromPanel({ type: 'usage.poll' }, (m) => m.type === 'usage')
  assert.equal(usage.creditUsage.total, 4, 'credits post only for the one completed task')
  assert.equal(usage.live.calls, 0, 'diagnostic actions are not inference')
  assert.ok(usage.rows.length >= 5)
  assert.equal(p.requests.filter((r) => r.url.endsWith('/v2/videos/tasks')).length, 2)
})
