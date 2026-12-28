import test from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin, apiResponse, makeAccount, storageWithAccounts } from './helpers.mjs'

async function boot(transport) {
  const p = loadPlugin({ storage: storageWithAccounts([makeAccount()]), timeoutCap: 300,
    prefs: { registerProviders: false }, fetch: async () => apiResponse({}), ...transport })
  await p.settle()
  return p
}

async function send(p, id, path, payload) {
  return (await p.emit('network.request', { id, path, method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) }))[0]
}

async function readContinuation(p, id) {
  await p.waitFor(() => p.finishes.some((f) => f.handle === id))
  assert.equal(p.finishes.filter((f) => f.handle === id).length, 1)
  return p.writes.filter((w) => w.handle === id).map((w) => w.data).join('')
}

const asrPath = '/v1/audio/transcriptions'
const embedPath = '/v1/embeddings'

for (const mode of ['embedding', 'json', 'json-error', 'text', 'text-error']) test(`fast and delayed media delivery keeps the response format and outcome: ${mode}`, async () => {
  const asr = mode !== 'embedding', path = asr ? asrPath : embedPath
  const plain = mode.startsWith('text'), failed = mode.endsWith('-error')
  const payload = asr ? { audio: 'AQIDBA==', response_format: plain ? 'text' : 'json' } : { input: 'Fixture' }
  const type = plain ? 'text/plain; charset=utf-8' : 'application/json'
  const result = { status: failed ? 500 : 200, body: JSON.stringify(asr ? { code: 0, text: '转写 😀' } : { code: 0, data: [{ embedding: [0.25] }] }) }
  let reply = result, release
  const p = await boot({ open: async () => reply, start: async () => ({ handle: 'fixture-type-upload' }),
    finish: async (h) => h === 'fixture-type-upload' ? await reply : null })
  const fast = await send(p, 'fixture-type-fast', path, payload)
  assert.equal(fast.more, undefined)
  assert.equal(fast.headers['content-type'], type)
  assert.equal(fast.status, failed ? 502 : 200)
  reply = new Promise((resolve) => { release = resolve })
  const id = 'fixture-type-slow'
  const head = await send(p, id, path, payload)
  try {
    if (plain) {
      assert.equal(head.more, undefined)
      assert.equal(head.status, 504)
      assert.equal(head.headers['content-type'], 'application/json')
      assert.equal(JSON.parse(head.body).error.code, 'transcription_timeout')
    } else {
      assert.equal(head.more, true)
      assert.equal(head.status, 200)
      assert.equal(head.headers['content-type'], type)
    }
  } finally { release(result) }
  if (plain) {
    await p.settle()
    assert.ok(!p.writes.some((w) => w.handle === id))
    assert.ok(!p.finishes.some((f) => f.handle === id))
    assert.equal(p.requests.filter((r) => r.start).length, 2, 'no replay after timeout')
  } else {
    const body = await readContinuation(p, id)
    assert.equal(body, fast.body)
    if (failed) assert.ok(JSON.parse(body).error.message)
  }
  await p.waitFor(() => p.store.get('forward-live')?.filter((r) => r.state !== 'running').length === 2)
  assert.deepEqual(p.store.get('forward-live').map(({ status, state }) => [status, state]),
    [[plain ? 504 : 200, plain || failed ? 'failed' : 'done'], [fast.status, failed ? 'failed' : 'done']])
})

test('transcription does not commit a success header or submit while its format is unknown', async () => {
  let release
  const body = new Promise((resolve) => { release = resolve })
  const p = await boot({ read: async () => body, start: async () => assert.fail('timed-out request must not submit') })
  const [answer] = await p.emit('network.request', { id: 'fixture-unread-format', path: asrPath, method: 'POST',
    headers: { 'content-type': 'application/json' }, body: null, bodyHandle: 'fixture-asr-body' })
  try {
    assert.equal(answer.status, 504)
    assert.equal(answer.more, undefined)
    assert.equal(answer.headers['content-type'], 'application/json')
  } finally { release({ done: true, data: '{"audio":"AQIDBA==","response_format":"text"}' }) }
  await p.settle()
  assert.ok(!p.requests.some((r) => r.start || r.open))
})

const asrUpload = 'fixture-cancellable-upload'
const asrResult = { status: 200, body: JSON.stringify({ code: 0, text: 'Fixture transcript' }) }

for (const boundary of ['headers', 'start', 'first-write', 'last-write']) test(`plain transcription deadline cancels upload at ${boundary}`, async () => {
  let enter, release
  const entered = new Promise((resolve) => { enter = resolve })
  const gate = new Promise((resolve) => { release = resolve })
  const hold = async () => { enter(); await gate }
  const p = await boot({
    start: async () => { if (boundary === 'start') await hold(); return { handle: asrUpload } },
    write: async (handle) => { if (handle === asrUpload && boundary.endsWith('-write')) await hold() },
    finish: async () => asrResult,
  })
  if (boundary === 'headers') {
    const call = p.kettu.call
    p.kettu.call = async (name, ...args) => {
      if (name === 'random.bytes' && args[0] === 16) await hold()
      return call(name, ...args)
    }
  }
  const id = 'fixture-cancelled-listener'
  const audio = Buffer.alloc(boundary === 'first-write' ? 65536 : 32, 13).toString('base64')
  const pending = send(p, id, asrPath, { audio, response_format: 'text' })
  try {
    assert.equal(await Promise.race([entered.then(() => 'held'), pending.then(() => 'answered')]), 'held')
    const answer = await pending
    assert.equal(answer.status, 504)
    assert.equal(answer.more, undefined)
    assert.equal(answer.headers['content-type'], 'application/json')
    assert.equal(JSON.parse(answer.body).error.code, 'transcription_timeout')
    if (boundary.endsWith('-write')) assert.deepEqual(p.closed, [asrUpload], 'close even while the write is blocked')
  } finally { release() }
  await p.settle()
  const uploadStarts = p.requests.filter((r) => r.start)
  assert.equal(uploadStarts.length, boundary === 'headers' ? 0 : 1, 'no late or repeated upload')
  assert.deepEqual(p.closed, boundary === 'headers' ? [] : [asrUpload], 'close an unfinished upload once')
  assert.deepEqual(p.writes.map((w) => w.handle), boundary.endsWith('-write') ? [asrUpload] : [], 'no further chunk or late transcript')
  assert.deepEqual(p.finishes, [], 'neither submit an incomplete upload nor finish a downstream continuation')
  await p.waitFor(() => p.store.get('forward-live')?.[0]?.state === 'failed')
  await p.waitFor(() => p.store.get('credit-daily')?.metrics?.failed === 1)
  assert.equal(p.store.get('forward-live')[0].status, 504)
  assert.equal(p.store.get('credit-daily').calls.total, 0)
})

for (const mode of ['text-empty', 'text-rejected', 'json-empty']) test(`transcription deadline during first response read: ${mode}`, async () => {
  const plain = mode.startsWith('text')
  let enter, release, reads = 0, closedAtDeadline
  const entered = new Promise((resolve) => { enter = resolve })
  const gate = new Promise((resolve) => { release = resolve })
  const id = 'fixture-slow-transcript'
  const p = await boot({
    start: async () => ({ handle: asrUpload }),
    finish: async () => ({ status: 200, handle: asrUpload }), // Kettu reuses the upload handle.
    read: async (handle) => {
      assert.equal(handle, asrUpload)
      if (++reads !== 1) return { data: asrResult.body, done: true }
      enter()
      await gate
      if (mode === 'text-rejected') throw Error('fixture connection closed')
      return { data: '', done: false }
    },
  })
  const pending = send(p, id, asrPath, { audio: 'AQIDBA==', response_format: plain ? 'text' : 'json' })
  try {
    assert.equal(await Promise.race([entered.then(() => 'held'), pending.then(() => 'answered')]), 'held')
    const answer = await pending
    closedAtDeadline = p.closed.slice()
    assert.equal(answer.headers['content-type'], 'application/json')
    if (plain) {
      assert.equal(answer.status, 504)
      assert.equal(answer.more, undefined)
      assert.equal(JSON.parse(answer.body).error.code, 'transcription_timeout')
    } else assert.equal(answer.more, true)
  } finally { release() }
  if (plain) {
    await p.settle()
    assert.equal(reads, 1, 'a late empty or rejected read cannot cause another read')
    assert.deepEqual(closedAtDeadline, [asrUpload], 'close the response while the read is still held')
    assert.deepEqual(p.closed, [asrUpload], 'do not close the response twice')
    assert.ok(!p.writes.some((w) => w.handle === id))
    await p.waitFor(() => p.store.get('forward-live')?.[0]?.state === 'failed')
    await p.waitFor(() => p.store.get('credit-daily')?.metrics?.failed === 1)
    assert.equal(p.store.get('forward-live')[0].status, 504)
    assert.equal(p.store.get('credit-daily').calls.total, 0)
  } else {
    assert.deepEqual(JSON.parse(await readContinuation(p, id)), { text: 'Fixture transcript' })
    assert.equal(reads, 2, 'a deferred JSON response still reads after an empty part')
    assert.deepEqual(p.closed, [])
    await p.waitFor(() => p.store.get('credit-daily')?.calls?.total === 1)
  }
  assert.equal(p.requests.filter((r) => r.start).length, 1)
  assert.deepEqual(p.finishes.map((f) => f.handle), plain ? [asrUpload] : [asrUpload, id])
})

test('transcription closes a rejected response read once without finishing again', async () => {
  const p = await boot({ start: async () => ({ handle: asrUpload }),
    finish: async () => ({ status: 200, handle: asrUpload }), read: async () => { throw Error('fixture read failed') } })
  const answer = await send(p, 'fixture-broken-transcript', asrPath, { audio: 'AQIDBA==', response_format: 'text' })
  assert.equal(answer.status, 502)
  assert.deepEqual(p.closed, [asrUpload])
  assert.deepEqual(p.finishes.map((f) => f.handle), [asrUpload])
  await p.waitFor(() => p.store.get('credit-daily')?.metrics?.failed === 1)
  assert.equal(p.store.get('credit-daily').calls.total, 0)
})

test('plain transcription submits all multipart chunks exactly once before returning text', async () => {
  const audio = Buffer.alloc(65536, 13)
  const chunks = [{ data: asrResult.body.slice(0, 12), done: false }, { data: asrResult.body.slice(12), done: true }]
  const p = await boot({ start: async () => ({ handle: asrUpload }),
    finish: async () => ({ status: 200, handle: asrUpload }), read: async () => chunks.shift() })
  const answer = await send(p, 'fixture-completed-listener', asrPath, { audio: audio.toString('base64'), response_format: 'text' })
  assert.equal(chunks.length, 0, 'read the full response until host EOF')
  assert.deepEqual(answer, { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8' }, body: 'Fixture transcript' })
  assert.equal(p.requests.filter((r) => r.start).length, 1)
  assert.deepEqual(p.finishes.map((f) => f.handle), [asrUpload])
  assert.deepEqual(p.closed, [])
  assert.ok(p.writes.length > 1)
  assert.ok(p.writes.every((w) => w.handle === asrUpload && w.data.length % 4 === 0))
  assert.ok(Buffer.concat(p.writes.map((w) => Buffer.from(w.data, 'base64'))).includes(audio))
  await p.waitFor(() => p.store.get('forward-live')?.[0]?.state === 'done')
  await p.waitFor(() => p.store.get('credit-daily')?.calls?.total === 1)
})

for (const refuse of [false, true]) test(`fast 1.4 MB embedding batch uses a bounded continuation (refuse=${refuse})`, async () => {
  const data = Array.from({ length: 64 }, (_, index) => ({ index,
    embedding: Array.from({ length: 1024 }, (_, i) => 0.0012345678901234567 + (i + index * 1024) * 1e-20) }))
  const usage = { total_tokens: 32 }
  const expected = { object: 'list', data: data.map((row) => ({ object: 'embedding', ...row })), model: 'bge-m3', usage }
  const size = Buffer.byteLength(JSON.stringify(expected))
  assert.ok(size > 1_300_000 && size < 1_500_000, `fixture has ${size} bytes`)
  const p = await boot({ open: async () => ({ status: 200, body: JSON.stringify({ code: 0, data, usage }) }) })
  const id = 'fixture-large-batch', orig = p.kettu.call
  let committed = false, writing = false, attempts = 0, enter, release
  const entered = new Promise((resolve) => { enter = resolve })
  const gate = new Promise((resolve) => { release = resolve })
  p.kettu.call = async (name, ...args) => {
    if (args[0] === id && name === 'network.write') {
      assert.ok(committed, 'the listener must receive headers before the first write')
      assert.equal(writing, false)
      assert.ok(Buffer.byteLength(args[1]) <= 512 * 1024)
      writing = true
      try {
        if (++attempts === 1) { enter(); await gate }
        if (refuse && attempts === 2) return false
        return await orig(name, ...args)
      } finally { writing = false }
    }
    if (args[0] === id && name === 'network.finish') assert.equal(writing, false)
    return orig(name, ...args)
  }
  const head = await send(p, id, embedPath, { input: Array.from({ length: data.length }, () => 'Fixture vector') })
  committed = true
  assert.equal(head.more, true, 'the large batch cannot be returned inline')
  assert.deepEqual(head, { status: 200, headers: { 'content-type': 'application/json' }, more: true })
  await entered
  try {
    assert.equal(p.store.get('credit-daily')?.calls.total || 0, 0)
    assert.equal(p.store.get('credit-daily')?.tokens.total || 0, 0)
    assert.ok(!p.store.get('forward-live')?.some((r) => r.state === 'done'))
  } finally { release() }
  const body = await readContinuation(p, id)
  await p.waitFor(() => p.store.get('forward-live')?.some((r) => r.state !== 'running'))
  await p.waitFor(() => p.store.get('credit-daily')?.metrics?.[refuse ? 'failed' : 'done'] === 1)
  const row = p.store.get('forward-live')[0], ledger = p.store.get('credit-daily')
  assert.equal(row.status, 200)
  assert.equal(row.state, refuse ? 'failed' : 'done')
  assert.equal(ledger.calls.total, refuse ? 0 : 1)
  assert.equal(ledger.tokens.total, refuse ? 0 : usage.total_tokens)
  if (refuse) {
    assert.equal(attempts, 2)
    assert.equal(body, JSON.stringify(expected).slice(0, body.length))
    assert.ok(body.length > 0 && body.length < size)
  } else {
    assert.ok(attempts > 1)
    assert.deepEqual(JSON.parse(body), expected)
  }
})

test('inline media budget counts UTF-8 and escaped JSON, without changing the in-budget fast path', async () => {
  const headers = { 'content-type': 'text/plain; charset=utf-8' }
  let text
  const p = await boot({ start: async () => ({ handle: 'fixture-budget-upload' }), finish: async (h) => h === 'fixture-budget-upload'
    ? { status: 200, body: JSON.stringify({ code: 0, text }) } : null })
  const limit = 1024 * 1024
  const envelopeSize = Buffer.byteLength(JSON.stringify({ status: 200, headers, body: '' }))
  const fill = '字"'
  const n = Math.floor((limit - envelopeSize) / Buffer.byteLength(JSON.stringify(fill).slice(1, -1)))
  const params = { audio: 'AQIDBA==', response_format: 'text' }
  text = fill.repeat(n) + 'a'.repeat(limit - envelopeSize - n * 5)
  const inline = await send(p, 'fixture-inline-budget', asrPath, params)
  assert.equal(Buffer.byteLength(JSON.stringify(inline)), limit)
  assert.equal(inline.body, text)
  text += 'a'
  assert.ok(Buffer.byteLength(text) < limit)
  const id = 'fixture-over-wire-budget'
  assert.deepEqual(await send(p, id, asrPath, params), { status: 200, headers, more: true })
  assert.equal(await readContinuation(p, id), text)
})
