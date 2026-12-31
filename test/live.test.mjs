import test from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin, makeAccount, storageWithAccounts } from './helpers.mjs'

const event = (stream = true) => ({ id: 'live-request', method: 'POST', path: '/v1/chat/completions', body: JSON.stringify({ model: 'workbuddy:glm-test', messages: [{ role: 'user', content: 'PRIVATE CONVERSATION' }], tools: [], stream, max_tokens: 4096 }) })
const transcript = 'data: ' + JSON.stringify({ choices: [{ delta: { content: 'OK' }, finish_reason: 'stop' }], usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15, credits_used: 0.25 } }) + '\n\ndata: [DONE]\n\n'
const rows = async (p) => {
  await p.emit('ui.message', { view: 'panel', frame: 'live-test', message: { type: 'live.poll' } })
  return p.posted.filter((p) => p.to?.frame === 'live-test' && p.message.type === 'live').at(-1).message.rows
}
const endedHandle = () => { throw new Error('The handle is unknown, or what it stood for has ended') }

for (const stream of [true, false]) test('a completed response stays successful when caller finish finds an ended handle; stream=' + stream, async () => {
  const p = await boot({ open: async () => ({ status: 200, handle: 'up' }), read: async () => ({ data: transcript, done: true }), finish: endedHandle })
  await p.emit('network.request', event(stream))
  await p.waitFor(() => p.store.get('forward-live')?.[0]?.state !== 'running' && p.finishes.length)
  const [r] = await rows(p)
  assert.equal(r.state, 'done')
  assert.equal(r.error, '')
  assert.equal(r.stage, 'complete')
  assert.equal(r.usage.total_tokens, 15)
  assert.equal(r.credits, 0.25)
  const snap = await p.sendFromPanel({ type: 'hello' }, m => m.type === 'snapshot')
  assert.equal(snap.data.forward.stats.finished, 1)
  assert.equal(snap.data.forward.stats.failed, 0)
  if (!stream) assert.equal(JSON.parse(p.writes.map(w => w.data).join('')).choices[0].message.content, 'OK')
})

for (const broken of ['truncated', 'read error', 'SSE error']) test('caller finish preserves the original ' + broken, async () => {
  const p = await boot({ open: async () => ({ status: 200, handle: 'up' }), finish: endedHandle, read: async () => {
    if (broken === 'read error') throw new Error('upstream connection reset')
    return { data: broken === 'truncated' ? transcript.replace('\"finish_reason\":\"stop\"', '\"finish_reason\":null').replace('data: [DONE]', '') : 'data: {"error":{"message":"upstream failed"}}\n\n', done: true }
  } })
  await p.emit('network.request', event())
  await p.waitFor(() => p.store.get('forward-live')?.[0]?.state === 'failed')
  const [r] = await rows(p)
  assert.match(r.error, broken === 'truncated' ? /EOF/ : broken === 'read error' ? /upstream connection reset/ : /流内错误/)
  assert.ok(!r.error.includes('caller:'))
  const snap = await p.sendFromPanel({ type: 'hello' }, m => m.type === 'snapshot')
  assert.equal(snap.data.forward.stats.finished, 0)
  assert.equal(snap.data.forward.stats.failed, 1)
})
async function boot(opts = {}) {
  const p = loadPlugin({ storage: storageWithAccounts([makeAccount()]), ...opts })
  await p.settle()
  return p
}

test('a heartbeat cannot cancel a response whose terminator is already held', async (t) => {
  let releaseEof, reads = 0
  const eofGate = new Promise(resolve => { releaseEof = resolve })
  t.after(() => releaseEof({ data: '', done: true }))
  const p = await boot({
    open: async () => ({ status: 200, handle: 'up' }),
    read: async () => (++reads === 1 ? { data: transcript, done: false } : eofGate),
    // A heartbeat write would fail; content/tail writes still succeed.
    write: async (_, data) => { if (data.startsWith(':')) throw new Error('caller closed') },
    finish: endedHandle,
  })
  await p.emit('network.request', event())
  // Let a heartbeat interval pass while the terminator is held and EOF awaits.
  await new Promise(resolve => setTimeout(resolve, 25))
  // Once the terminator is held no heartbeat is written, so a caller closing at the
  // terminator can no longer race a heartbeat into cancelling the completed upstream.
  assert.ok(!p.writes.some(w => w.data.startsWith(':')), 'no heartbeat is written after the terminator is held')
  releaseEof({ data: '', done: true })
  await p.waitFor(() => p.store.get('forward-live')?.[0]?.state !== 'running' && p.finishes.length)
  assert.equal((await rows(p))[0].state, 'done')
  assert.ok(!p.closed.includes('up'))
})

test('ended caller handles still preserve a successful international response', async () => {
  const p = await boot({ storage: storageWithAccounts([makeAccount({ site: 'workbuddy-ai' })]), open: async () => ({ status: 200, handle: 'up' }), read: async () => ({ data: transcript, done: true }), finish: endedHandle })
  const req = event()
  req.body = req.body.replace('workbuddy:glm-test', 'workbuddy-ai:glm-test')
  await p.emit('network.request', req)
  await p.waitFor(() => p.store.get('forward-live')?.[0]?.state === 'done')
  assert.ok(p.requests.every(r => ['/v3/config', '/v2/chat/completions'].includes(new URL(r.url).pathname)))
  assert.equal((await rows(p))[0].state, 'done')
})

for (const stream of [true, false]) test('live captures running then done with route, usage and credits; stream=' + stream, async (t) => {
  let release
  const gate = new Promise((resolve) => { release = resolve })
  t.after(() => release())
  const p = await boot({ open: async () => ({ status: 200, handle: 'up-live' }), read: async () => { await gate; p.clock.now += 2500; return { data: transcript, done: true } } })
  const [answer] = await p.emit('network.request', event(stream))
  assert.equal(answer.more, true)
  let live = await rows(p)
  assert.equal(live[0].state, 'running')
  assert.equal(live[0].stage, 'response')
  assert.equal(live[0].accountName, '测试账号')
  release()
  await p.waitFor(() => p.store.get('forward-live')?.[0]?.state === 'done')
  live = await rows(p)
  const r = live[0]
  assert.equal(r.model, 'glm-test')
  assert.equal(r.requestedModel, 'workbuddy:glm-test')
  assert.equal(r.site, 'workbuddy')
  assert.equal(r.status, 200)
  assert.equal(r.durationMs, 2500)
  assert.equal(r.messages, 1)
  assert.equal(r.maxTokens, 4096)
  assert.equal(r.stream, stream)
  assert.deepEqual(r.usage, { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 })
  assert.equal(r.credits, 0.25)
  assert.equal(r.creditSource, 'upstream')
  assert.ok(!JSON.stringify(live).includes('PRIVATE CONVERSATION'))
  if (!stream) assert.equal(JSON.parse(p.writes.map((w) => w.data).join('')).object, 'chat.completion')
})

for (const status of [500, 429, 401]) test('live records upstream HTTP ' + status + ' and scrubs errors', async () => {
  const account = makeAccount()
  const p = await boot({ open: async () => ({ status, handle: 'up-error' }), read: async () => ({ data: JSON.stringify({ msg: 'failure ' + account.access + ' ' + account.refresh }), done: true }) })
  const [answer] = await p.emit('network.request', event())
  assert.equal(answer.status, status)
  const [r] = await rows(p)
  assert.equal(r.state, 'failed')
  assert.equal(r.status, status)
  assert.equal(r.stage, 'open')
  assert.equal(r.credits, undefined)
  assert.ok(r.error.includes('HTTP ' + status))
  assert.doesNotMatch(r.error, /failure/)
  const snapshot = await p.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  for (const token of [account.access, account.refresh]) assert.ok(!JSON.stringify(snapshot).includes(token))
  if (status === 401) {
    assert.equal(p.store.get('account:' + account.id).expired, false, 'a gateway 401 without explicit revocation must not expire an account')
    assert.equal(p.notifications.filter((n) => n.title.includes('已过期')).length, 0)
  }
})

test('live clips to 200, allowlists fields, recovers interrupted rows, and clears persistently', async () => {
  const a = makeAccount()
  const saved = Array.from({ length: 230 }, (_, i) => ({ id: 'old-' + i, state: i ? 'done' : 'running', startedAt: Date.now() - 5000, access: a.access, error: a.refresh, accountName: a.access, usage: { total_tokens: 1, secret: a.access } }))
  const p = await boot({ storage: { ...storageWithAccounts([a]), 'forward-live': saved } })
  const old = await rows(p)
  assert.equal(old.length, 200)
  assert.equal(old[0].stage, 'interrupted')
  assert.ok(!JSON.stringify(old).includes(a.access))
  assert.ok(!JSON.stringify(old).includes(a.refresh))
  assert.equal(old[0].access, undefined)
  assert.equal(old[0].usage.secret, undefined)
  await p.emit('network.request', { ...event(), body: '{}' })
  const latest = await rows(p)
  assert.equal(latest.length, 200)
  assert.notEqual(latest[0].id, 'old-0')
  assert.ok(Buffer.byteLength(JSON.stringify(p.store.get('forward-live'))) < 1024 * 1024)
  await p.sendFromPanel({ type: 'live.clear' })
  assert.deepEqual(await rows(p), [])
  assert.deepEqual(p.store.get('forward-live'), [])
})

test('live clear during response does not resurrect a record', async () => {
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const p = await boot({ open: async () => ({ status: 200, handle: 'up' }), read: async () => { await gate; return { data: transcript, done: true } } })
  await p.emit('network.request', event())
  await p.sendFromPanel({ type: 'live.clear' })
  release()
  await p.waitFor(() => p.finishes.length)
  assert.deepEqual(await rows(p), [])
})

test('live collects usage across split events and marks truncated response failed with HTTP 200', async () => {
  const broken = transcript.replace('data: [DONE]', '').replace('"finish_reason":"stop"', '"finish_reason":null')
  const p = await boot({ open: async () => ({ status: 200, handle: 'split' }), chunks: { split: [broken.slice(0, 37), broken.slice(37)] } })
  await p.emit('network.request', event())
  await p.waitFor(() => p.store.get('forward-live')?.[0]?.state === 'failed')
  const [r] = await rows(p)
  assert.equal(r.status, 200)
  assert.equal(r.stage, 'response')
  assert.equal(r.usage.total_tokens, 15)
  assert.match(r.error, /EOF/)
})

test('live uses a newer stored balance only as an attributed estimate', async () => {
  const a = makeAccount({ credits: { total: 30, at: Date.now() - 10000 } })
  let p
  p = await boot({ storage: storageWithAccounts([a]), open: async () => ({ status: 200, handle: 'balance' }), read: async () => {
    p.store.set('account:' + a.id, { ...a, credits: { total: 28.5, at: Date.now() } })
    return { data: transcript.replace(',"credits_used":0.25', ''), done: true }
  } })
  await p.emit('network.request', event())
  await p.waitFor(() => p.store.get('forward-live')?.[0]?.state === 'done')
  const [r] = await rows(p)
  assert.equal(r.credits, 1.5)
  assert.equal(r.creditSource, 'balance-delta')
})

test('live persistence failure never breaks a model answer', async () => {
  const p = await boot({ open: async () => ({ status: 200, handle: 'up' }), read: async () => ({ data: transcript, done: true }) })
  const call = p.kettu.call
  p.kettu.call = async (name, ...args) => { if (name === 'storage.set' && args[0] === 'forward-live') throw new Error('disk full'); return call(name, ...args) }
  const [answer] = await p.emit('network.request', event(false))
  assert.equal(answer.status, 200)
  await p.waitFor(() => p.finishes.length)
  assert.equal(JSON.parse(p.writes.map((w) => w.data).join('')).object, 'chat.completion')
})

test('live redacts all account secrets before truncating long metadata', async () => {
  const a = makeAccount(), b = makeAccount({ id: 'other', access: 'LONG-SECRET-' + 'z'.repeat(400) })
  const p = await boot({ storage: { ...storageWithAccounts([a, b]), 'forward-live': [{ id: 'long', state: 'done', requestedModel: 'prefix ' + b.access, accountName: 'x'.repeat(50) + b.access }] } })
  const data = await rows(p)
  assert.ok(!JSON.stringify(data).includes('LONG-SECRET-'))
  assert.ok(!JSON.stringify(data).includes('zzzzzzzz'))
})

const richEvent = () => {
  const e = event(true)
  e.body = JSON.stringify({
    model: 'workbuddy:glm-test',
    messages: [
      { role: 'system', content: 'SYSTEM SECRET PROMPT' },
      { role: 'user', content: 'PRIVATE QUESTION' },
      { role: 'assistant', content: null, tool_calls: [{ id: 'c', type: 'function', function: { name: 'probe', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'c', content: 'PRIVATE TOOL OUTPUT '.repeat(10) },
      { role: 'assistant', content: 'PRIVATE ANSWER' },
    ],
    tools: [{ type: 'function', function: { name: 'probe', description: 'PRIVATE TOOL SCHEMA', parameters: { type: 'object', properties: {} } } }],
    stream: true,
    max_tokens: 4096,
  })
  return e
}

test('live rows keep route timestamps and context composition numbers only', async () => {
  let p
  p = await boot({
    open: async () => { p.clock.now += 120; return { status: 200, handle: 'up-ctx' } },
    read: async () => {
      if (!p.__read) { p.__read = true; p.clock.now += 800; return { data: transcript.slice(0, 30), done: false } }
      p.clock.now += 320
      return { data: transcript.slice(30), done: true }
    },
  })
  await p.emit('network.request', richEvent())
  await p.waitFor(() => p.store.get('forward-live')?.[0]?.state && p.store.get('forward-live')?.[0]?.state !== 'running')
  const [r] = await rows(p)
  const ctx = r.context
  assert.ok(ctx && typeof ctx === 'object')
  for (const key of ['system', 'tools', 'toolResults', 'conversation', 'total', 'messageCount', 'toolCount']) assert.ok(Number.isInteger(ctx[key]) && ctx[key] >= 0, key)
  assert.equal(ctx.system + ctx.tools + ctx.toolResults + ctx.conversation, ctx.total)
  assert.ok(ctx.system > 0 && ctx.tools > 0 && ctx.toolResults > 0 && ctx.conversation > 0 && ctx.total > 0)
  assert.equal(ctx.estimated, true)
  assert.equal(ctx.messageCount, 5)
  assert.equal(ctx.toolCount, 1)
  assert.ok(!JSON.stringify(r).includes('PRIVATE'))
  assert.ok(!JSON.stringify(r).includes('SYSTEM SECRET'))
  for (const key of ['tPreparedMs', 'tOpenMs', 'tFirstByteMs', 'tEndMs']) assert.equal(typeof r[key], 'number', key)
  assert.ok(r.tPreparedMs <= r.tOpenMs && r.tOpenMs <= r.tFirstByteMs && r.tFirstByteMs <= r.tEndMs)
  assert.ok(r.tOpenMs > 0 && r.tFirstByteMs > r.tOpenMs && r.tEndMs > r.tFirstByteMs)
  assert.equal(r.tEndMs, r.durationMs)
})

test('wbLiveSafe filters malformed context and keeps old rows readable', async () => {
  const a = makeAccount()
  const saved = [
    { id: 'bad-ctx', state: 'done', startedAt: Date.now() - 1000, endedAt: Date.now(), durationMs: 1000, context: { system: 10, tools: 'lots', toolResults: -5, conversation: 20, total: 30, text: 'PRIVATE BODY', estimated: true, messageCount: 2 } },
    { id: 'no-ctx', state: 'done', startedAt: Date.now() - 2000, endedAt: Date.now() - 1500, durationMs: 500 },
  ]
  const p = await boot({ storage: { ...storageWithAccounts([a]), 'forward-live': saved } })
  const data = await rows(p)
  const bad = data.find((r) => r.id === 'bad-ctx')
  assert.deepEqual(bad.context, { system: 10, conversation: 20, total: 30, estimated: true, messageCount: 2 })
  assert.ok(!JSON.stringify(data).includes('PRIVATE'))
  const old = data.find((r) => r.id === 'no-ctx')
  assert.equal(old.context, undefined)
  assert.equal(old.tOpenMs, undefined)
  assert.equal(old.durationMs, 500)
})

test('wbLiveSafeRows reads accounts once and the hello snapshot caps live rows at 50 while poll returns all', async () => {
  const accounts = Array.from({ length: 4 }, (_, i) => makeAccount({ id: 'acc' + i, uid: 'u' + i }))
  const saved = Array.from({ length: 80 }, (_, i) => ({ id: 'r' + i, state: 'done', startedAt: Date.now() - i * 1000, endedAt: Date.now() - i * 1000 + 500, durationMs: 500, accountName: 'acc' + i, usage: {} }))
  const p = await boot({ storage: { ...storageWithAccounts(accounts), 'forward-live': saved } })
  await p.settle()
  // Slice the complete call log at this point, not at the number of reads.
  const before = p.calls.length
  const snap = await p.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(snap.data.live.length, 50)
  assert.equal(snap.data.live[0].id, 'r0')
  const full = await rows(p)
  assert.equal(full.length, 80)
  // At most one account-index read and one read per account for the whole load.
  const gets = p.calls.slice(before).filter((c) => c.name === 'storage.get').map((c) => c.args[0])
  assert.ok(gets.filter((k) => k === 'account-index').length <= 2, 'account-index reads: ' + JSON.stringify(gets))
  // Account rows are bounded: the snapshot list plus one concurrent quota/live pass.
  assert.ok(gets.filter((k) => k.startsWith('account:')).length <= accounts.length * 3, 'account reads: ' + JSON.stringify(gets))
  // Repeated hello does not rewrite the status line when nothing changed.
  const statusBefore = p.calls.filter((c) => c.name === 'status.set').length
  await p.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(p.calls.filter((c) => c.name === 'status.set').length, statusBefore)
})

test('today used credits accumulate, survive live.clear, ignore failures, and reset on a new day', async () => {
  const account = makeAccount()
  let p
  p = await boot({ storage: storageWithAccounts([account]), open: async () => ({ status: 200, handle: 'up' }), read: async () => ({ data: transcript, done: true }) })
  const started = p.clock.now
  await p.emit('network.request', event())
  await p.waitFor(() => p.store.get('forward-live')?.[0]?.state === 'done')
  let snap = await p.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(snap.data.creditUsage.day, new Date(started + 8 * 3600e3).toISOString().slice(0, 10))
  assert.equal(snap.data.creditUsage.total, 0.25)
  assert.equal(snap.data.creditUsage.estimated, 0)
  assert.equal(snap.data.creditUsage.count, 1)
  assert.equal(snap.data.creditUsage.byAccount['@' + account.id], 0.25)
  assert.ok(!JSON.stringify(snap).includes(account.access))
  // a balance-delta estimate is counted and marked estimated
  const est = await boot({ storage: storageWithAccounts([{ ...account, credits: { total: 30, at: started - 1000 } }]), open: async () => ({ status: 200, handle: 'up' }), read: async () => {
    est.store.set('account:' + account.id, { ...account, credits: { total: 28.5, at: est.clock.now } })
    return { data: transcript.replace(',"credits_used":0.25', ''), done: true }
  } })
  await est.emit('network.request', event())
  await est.waitFor(() => est.store.get('forward-live')?.[0]?.state === 'done')
  const estSnap = await est.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(estSnap.data.creditUsage.total, 1.5)
  assert.equal(estSnap.data.creditUsage.estimated, 1.5)
  // failed requests never add usage
  const fail = await boot({ storage: storageWithAccounts([account]), open: async () => ({ status: 429, handle: 'limited' }), read: async () => ({ data: '{}', done: true }) })
  await fail.emit('network.request', event())
  const failSnap = await fail.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(failSnap.data.creditUsage.total, 0)
  // clearing the live list keeps today's usage
  await p.sendFromPanel({ type: 'live.clear' })
  snap = await p.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(snap.data.live.length, 0)
  assert.equal(snap.data.creditUsage.total, 0.25)
  // next Beijing day starts from zero; old live rows are not carried over
  p.clock.now = started + 24 * 3600 * 1000
  snap = await p.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(snap.data.creditUsage.total, 0)
  assert.equal(snap.data.creditUsage.day, new Date(p.clock.now + 8 * 3600e3).toISOString().slice(0, 10))
})

test('today used credits are seeded from existing live rows without double counting', async () => {
  const now = Date.now()
  const saved = [
    { id: 'a', state: 'done', startedAt: now - 3000, endedAt: now - 1000, durationMs: 2000, accountName: 'A', credits: 2, creditSource: 'upstream' },
    { id: 'b', state: 'done', startedAt: now - 6000, endedAt: now - 5000, durationMs: 1000, accountName: 'B', credits: 1.5, creditSource: 'balance-delta' },
    { id: 'c', state: 'failed', startedAt: now - 9000, endedAt: now - 8000, durationMs: 1000, accountName: 'A', credits: 9, creditSource: 'upstream' },
    { id: 'd', state: 'done', startedAt: now - 2 * 86400e3, endedAt: now - 2 * 86400e3 + 500, durationMs: 500, accountName: 'A', credits: 4, creditSource: 'upstream' },
  ]
  const p = await boot({ storage: { ...storageWithAccounts([makeAccount()]), 'forward-live': saved } })
  const snap = await p.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(snap.data.creditUsage.total, 3.5)
  assert.equal(snap.data.creditUsage.estimated, 1.5)
  assert.equal(snap.data.creditUsage.count, 2)
  assert.equal(p.store.get('credit-daily').total, 3.5)
  await p.settle()
  const again = await p.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(again.data.creditUsage.total, 3.5)
})

