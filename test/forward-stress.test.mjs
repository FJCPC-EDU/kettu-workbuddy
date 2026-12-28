// Stress / regression tests for the QuickJS plugin-host 2 s event budget.
// Kettu runs one entry into a plugin script for at most 2 s; large agent sessions
// (multi-megabyte request bodies, huge tool schemas, multi-megabyte SSE replies with
// giant tool-argument deltas) must stay fast and incremental. Node is far faster than
// QuickJS, so besides correctness these tests bound the synchronous stretch between
// two host calls (the same unit the plugin host measures).
import test from 'node:test'
import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import { loadPlugin, makeAccount, storageWithAccounts } from './helpers.mjs'

async function boot(opts = {}) {
  const plugin = loadPlugin(opts)
  await plugin.waitFor(() => plugin.listeners.has('WorkBuddy models'))
  await plugin.settle()
  return plugin
}

/** Wraps kettu.call to record the longest synchronous stretch between host calls. */
function watchSyncStretches(plugin) {
  const stat = { maxGapMs: 0, calls: 0 }
  const orig = plugin.kettu.call.bind(plugin.kettu)
  let lastSettled = performance.now()
  plugin.kettu.call = (name, ...args) => {
    const gap = performance.now() - lastSettled
    if (gap > stat.maxGapMs) stat.maxGapMs = gap
    stat.calls++
    const p = orig(name, ...args)
    return p.then(
      (v) => { lastSettled = performance.now(); return v },
      (e) => { lastSettled = performance.now(); throw e },
    )
  }
  return stat
}

const nl = String.fromCharCode(10)
const chunk = (obj) => 'data: ' + JSON.stringify(obj) + nl + nl

function splitReads(text, size) {
  const reads = []
  for (let i = 0; i < text.length; i += size) reads.push(text.slice(i, i + size))
  return reads
}

function bigMessages(count, bytesEach) {
  const filler = 'Lorem ipsum dolor sit amet 中文内容测试 😀 emoji tail. '
  const block = filler.repeat(Math.ceil(bytesEach / filler.length)).slice(0, bytesEach)
  const messages = [{ role: 'system', content: 'You are a helpful coding agent. ' + block.slice(0, 4000) }]
  for (let i = 0; i < count - 2; i++) {
    if (i % 3 === 0) messages.push({ role: 'user', content: 'ask ' + i + ' ' + block })
    else if (i % 3 === 1) messages.push({ role: 'assistant', content: 'reply ' + i + ' ' + block })
    else messages.push({ role: 'tool', tool_call_id: 'call_' + i, name: 'mcp_tool_' + (i % 4), content: 'result ' + i + ' ' + block })
  }
  messages.push({ role: 'user', content: 'Summarize.' })
  return messages
}

function bigTools(n) {
  const tools = []
  for (let i = 0; i < n; i++) {
    const props = {}
    for (let k = 0; k < 14; k++) {
      props['arg_' + k] = {
        type: k % 4 === 0 ? ['string', 'null'] : 'string',
        description: 'Argument ' + k + ' of tool ' + i + ' ' + 'd'.repeat(70),
        ...(k % 5 === 0 ? { enum: ['a', 'b', 'c'] } : {}),
        ...(k % 7 === 0 ? { anyOf: [{ type: 'object', properties: { inner: { type: 'string' } } }, { type: 'string' }] } : {}),
      }
    }
    tools.push({ type: 'function', function: { name: 'mcp_tool_' + i, description: 'Tool ' + i + ' ' + 't'.repeat(100), parameters: { type: 'object', properties: props, required: ['arg_0'], additionalProperties: false } } })
  }
  return tools
}

function bigSseBody() {
  const base = { id: 'chatcmpl-stress', object: 'chat.completion.chunk', created: 1766700000, model: 'glm-5.2' }
  const parts = []
  let content = ''
  parts.push(chunk({ ...base, choices: [{ index: 0, delta: { role: 'assistant', reasoning_content: '想一想 ' } }] }))
  for (let i = 0; i < 60; i++) parts.push(chunk({ ...base, choices: [{ index: 0, delta: { reasoning_content: 'reason ' + i + ' ' + 'r'.repeat(1500) } }] }))
  for (let i = 0; i < 140; i++) {
    const piece = 'c' + i + ' ' + '内容 content 😀 '.repeat(180) + nl
    content += piece
    parts.push(chunk({ ...base, choices: [{ index: 0, delta: { content: piece } }] }))
  }
  let args = ''
  for (let i = 0; i < 160; i++) {
    const piece = '{"k' + i + '":"' + 'v'.repeat(400) + '",'
    args += piece
    parts.push(chunk({ ...base, choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: i === 0 ? 'call_stress' : undefined, type: i === 0 ? 'function' : undefined, function: { name: i === 0 ? 'mcp_tool_0' : undefined, arguments: piece } }] } }] }))
  }
  const tail = 'q'.repeat(320000) + '"}'
  args += tail
  parts.push(chunk({ ...base, choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: tail } }] } }] }))
  parts.push(chunk({ ...base, choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 120000, completion_tokens: 9000, total_tokens: 129000, prompt_tokens_details: { cached_tokens: 40000 } } }))
  parts.push('data: [DONE]' + nl + nl)
  return { text: parts.join(''), content, args }
}

test('multi-megabyte request body and streaming reply pass with bounded sync stretches', async () => {
  const account = makeAccount()
  const upstream = { body: '' }
  const messages = bigMessages(46, 36000) // > 1.4 MB of mixed text
  const tools = bigTools(70)
  const sseBody = bigSseBody()
  const reads = splitReads(sseBody.text, 32768)
  const plugin = await boot({
    storage: storageWithAccounts([account]),
    start: async () => ({ handle: 'upload-1' }),
    finish: async (handle) => {
      if (handle === 'upload-1') {
        upstream.body = plugin.writes.filter((w) => w.handle === 'upload-1').map((w) => w.data).join('')
        return { status: 200, headers: { 'content-type': 'text/event-stream' }, handle: 'up-stress' }
      }
      return null
    },
    read: async () => {
      const data = reads.shift()
      return data === undefined ? { data: '', done: true } : { data, done: reads.length === 0 }
    },
  })
  const stat = watchSyncStretches(plugin)
  const requestBody = JSON.stringify({ model: 'glm-5.2', stream: true, messages, tools, max_tokens: 4096 })
  assert.ok(requestBody.length > 1.4 * 1024 * 1024, 'request is multi-megabyte')
  const started = performance.now()
  const answer = await plugin.emit('network.request', { id: 'req-stress', listener: 'WorkBuddy models', method: 'POST', path: '/v1/cn/chat/completions', body: requestBody })
  assert.equal(answer[0].status, 200)
  assert.equal(answer[0].more, true)
  await plugin.waitFor(() => plugin.finishes.some((f) => f.handle === 'req-stress'), 8000)
  // Uploaded body was split into bounded write calls and arrived intact.
  const uploads = plugin.writes.filter((w) => w.handle === 'upload-1')
  assert.ok(uploads.length > 10, 'the large payload is uploaded in bounded parts')
  assert.ok(uploads.every((w) => w.data.length <= 65536 && w.data.isWellFormed()), 'no write cuts a surrogate pair')
  const sent = JSON.parse(upstream.body)
  assert.equal(sent.model, 'glm-5.2')
  assert.equal(sent.messages.length, messages.length)
  assert.equal(sent.tools.length, tools.length)
  // The streamed answer is passed through byte for byte.
  await plugin.waitFor(() => plugin.writes.filter((w) => w.handle === 'req-stress').map((w) => w.data).join('') === sseBody.text, 4000)
  const snap = await plugin.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  const live = snap.data.live[0]
  assert.equal(live.state, 'done')
  assert.equal(live.status, 200)
  assert.equal(live.stream, true)
  assert.equal(live.messages, messages.length)
  assert.equal(live.tools, tools.length)
  assert.ok(live.context && live.context.total > 0, 'context estimate recorded')
  assert.equal(live.context.messageCount, messages.length)
  assert.equal(live.context.toolCount, tools.length)
  assert.equal(live.usage.total_tokens, 129000)
  assert.equal(live.usage.cached_tokens, 40000)
  // Node is much faster than QuickJS (~50x), so this is generous; the old char-by-char
  // loops and quadratic SSE re-splits were the multi-second hotspots in QuickJS.
  assert.ok(stat.maxGapMs < 250, 'longest synchronous stretch between host calls stayed bounded: ' + Math.round(stat.maxGapMs) + 'ms')
  assert.ok(performance.now() - started < 8000)
})

test('stream:false joins a multi-megabyte SSE transcript incrementally', async () => {
  const account = makeAccount()
  const sseBody = bigSseBody()
  const reads = splitReads(sseBody.text, 32768)
  const plugin = await boot({
    storage: storageWithAccounts([account]),
    open: async () => ({ status: 200, headers: { 'content-type': 'text/event-stream' }, handle: 'up-join' }),
    read: async () => {
      const data = reads.shift()
      return data === undefined ? { data: '', done: true } : { data, done: reads.length === 0 }
    },
  })
  const stat = watchSyncStretches(plugin)
  const answer = await plugin.emit('network.request', {
    id: 'req-join', listener: 'WorkBuddy models', method: 'POST', path: '/v1/cn/chat/completions',
    body: JSON.stringify({ model: 'glm-5.2', stream: false, messages: [{ role: 'user', content: 'hi' }] }),
  })
  assert.equal(answer[0].status, 200)
  assert.equal(answer[0].more, true)
  await plugin.waitFor(() => plugin.finishes.some((f) => f.handle === 'req-join'), 8000)
  const writes = plugin.writes.filter((w) => w.handle === 'req-join')
  assert.ok(writes.length > 5, 'the aggregated answer is written in bounded parts')
  assert.ok(writes.every((w) => w.data.length <= 65536 && w.data.isWellFormed()))
  const completion = JSON.parse(writes.map((w) => w.data).join(''))
  const message = completion.choices[0].message
  assert.equal(message.role, 'assistant')
  assert.equal(message.content, sseBody.content)
  assert.equal(message.tool_calls[0].id, 'call_stress')
  assert.equal(message.tool_calls[0].function.name, 'mcp_tool_0')
  assert.equal(message.tool_calls[0].function.arguments, sseBody.args)
  assert.equal(completion.choices[0].finish_reason, 'tool_calls')
  assert.equal(completion.usage.total_tokens, 129000)
  assert.ok(stat.maxGapMs < 250, 'longest synchronous stretch between host calls stayed bounded: ' + Math.round(stat.maxGapMs) + 'ms')
})

test('a giant single SSE line split across reads survives; an over-limit line still fails cleanly', async () => {
  const account = makeAccount()
  const base = { id: 'c2', object: 'chat.completion.chunk', created: 1766700000, model: 'glm-5.2' }
  const args = '{"blob":"' + 'q'.repeat(600000) + '"}'
  const text = chunk({ ...base, choices: [{ index: 0, delta: { role: 'assistant' } }] }) +
    chunk({ ...base, choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'call_big', type: 'function', function: { name: 'mcp_tool_0', arguments: args } }] } }] }) +
    chunk({ ...base, choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }) +
    'data: [DONE]' + nl + nl
  const reads = splitReads(text, 16384)
  const plugin = await boot({
    storage: storageWithAccounts([account]),
    open: async () => ({ status: 200, headers: { 'content-type': 'text/event-stream' }, handle: 'up-line' }),
    read: async () => {
      const data = reads.shift()
      return data === undefined ? { data: '', done: true } : { data, done: reads.length === 0 }
    },
  })
  const stat = watchSyncStretches(plugin)
  await plugin.emit('network.request', {
    id: 'req-line', listener: 'WorkBuddy models', method: 'POST', path: '/v1/cn/chat/completions',
    body: JSON.stringify({ model: 'glm-5.2', stream: false, messages: [{ role: 'user', content: 'hi' }] }),
  })
  await plugin.waitFor(() => plugin.finishes.some((f) => f.handle === 'req-line'), 6000)
  const completion = JSON.parse(plugin.writes.filter((w) => w.handle === 'req-line').map((w) => w.data).join(''))
  assert.equal(completion.choices[0].message.tool_calls[0].function.arguments, args)
  assert.ok(stat.maxGapMs < 200)

  // One unterminated SSE line over the 1 MB event limit is still refused, not buffered.
  const huge = 'data: ' + JSON.stringify({ ...base, choices: [{ index: 0, delta: { content: 'x'.repeat(1100000) } }] })
  const bigReads = splitReads(huge, 32768)
  const plugin2 = await boot({
    storage: storageWithAccounts([account]),
    open: async () => ({ status: 200, headers: { 'content-type': 'text/event-stream' }, handle: 'up-huge' }),
    read: async () => {
      const data = bigReads.shift()
      return data === undefined ? { data: '', done: true } : { data, done: bigReads.length === 0 }
    },
  })
  await plugin2.emit('network.request', {
    id: 'req-huge', listener: 'WorkBuddy models', method: 'POST', path: '/v1/cn/chat/completions',
    body: JSON.stringify({ model: 'glm-5.2', stream: true, messages: [{ role: 'user', content: 'hi' }] }),
  })
  await plugin2.waitFor(() => plugin2.finishes.some((f) => f.handle === 'req-huge'), 6000)
  const streamed = plugin2.writes.filter((w) => w.handle === 'req-huge').map((w) => w.data).join('')
  assert.ok(streamed.includes('error'), 'the over-limit event ends with an SSE error')
  assert.ok(!streamed.includes('[DONE]'))
  assert.ok(plugin2.closed.includes('up-huge'), 'the upstream is closed when the stream fails')
})

test('a multi-megabyte body read through bodyHandle is accepted and parsed', async () => {
  const account = makeAccount()
  const payload = JSON.stringify({ model: 'glm-5.2', stream: true, messages: bigMessages(40, 34000), tools: bigTools(20) })
  assert.ok(payload.length > 1.1 * 1024 * 1024)
  const bodyReads = splitReads(payload, 256 * 1024)
  const sseText = chunk({ id: 'c3', choices: [{ index: 0, delta: { content: 'ok' }, finish_reason: 'stop' }] }) + 'data: [DONE]' + nl + nl
  let uploaded = ''
  const plugin = await boot({
    storage: storageWithAccounts([account]),
    start: async () => ({ handle: 'upload-bh' }),
    finish: async (handle) => {
      if (handle === 'upload-bh') {
        uploaded = plugin.writes.filter((w) => w.handle === 'upload-bh').map((w) => w.data).join('')
        return { status: 200, headers: { 'content-type': 'text/event-stream' }, handle: 'up-bh' }
      }
      return null
    },
    read: async (handle) => {
      if (handle === 'bh-1') {
        const data = bodyReads.shift()
        return data === undefined ? { data: '', done: true } : { data, done: bodyReads.length === 0 }
      }
      if (handle === 'up-bh') return { data: sseText, done: true }
      return { data: '', done: true }
    },
  })
  const stat = watchSyncStretches(plugin)
  const answer = await plugin.emit('network.request', { id: 'req-bh', listener: 'WorkBuddy models', method: 'POST', path: '/v1/cn/chat/completions', body: null, encoding: 'text', bodyHandle: 'bh-1' })
  assert.equal(answer[0].status, 200)
  await plugin.waitFor(() => plugin.finishes.some((f) => f.handle === 'req-bh'), 8000)
  const sent = JSON.parse(uploaded)
  assert.equal(sent.messages.length, 40)
  assert.equal(sent.tools.length, 20)
  assert.ok(plugin.writes.filter((w) => w.handle === 'req-bh').map((w) => w.data).join('').includes('"ok"'))
  assert.ok(stat.maxGapMs < 250, 'longest synchronous stretch between host calls stayed bounded: ' + Math.round(stat.maxGapMs) + 'ms')
})

test('context token estimates keep the CJK 1.5 / other 4 formula', async () => {
  const account = makeAccount()
  const tools = [{ type: 'function', function: { name: 't', description: 'ascii tool', parameters: { type: 'object', properties: { x: { type: 'string' } } } } }]
  const sseText = chunk({ id: 'c4', choices: [{ index: 0, delta: { content: 'ok' }, finish_reason: 'stop' }] }) + 'data: [DONE]' + nl + nl
  const plugin = await boot({
    storage: storageWithAccounts([account]),
    open: async () => ({ status: 200, headers: { 'content-type': 'text/event-stream' }, handle: 'up-ctx' }),
    read: async () => ({ data: sseText, done: true }),
  })
  const body = {
    model: 'glm-5.2',
    stream: true,
    messages: [
      { role: 'system', content: 'abcd' },
      { role: 'user', content: '中文中' },
      { role: 'tool', tool_call_id: 'c', content: 'abc' },
      { role: 'assistant', content: 'xy' },
    ],
    tools,
  }
  await plugin.emit('network.request', { id: 'req-ctx', listener: 'WorkBuddy models', method: 'POST', path: '/v1/cn/chat/completions', body: JSON.stringify(body) })
  await plugin.waitFor(() => plugin.finishes.some((f) => f.handle === 'req-ctx'))
  const snap = await plugin.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  const ctx = snap.data.live[0].context
  const toolText = JSON.stringify(body.tools)
  assert.equal(ctx.system, Math.ceil(4 / 4))
  assert.equal(ctx.conversation, Math.ceil(3 / 1.5) + Math.ceil(2 / 4))
  assert.equal(ctx.toolResults, Math.ceil(3 / 4))
  assert.equal(ctx.tools, Math.ceil(toolText.length / 4))
  assert.equal(ctx.total, ctx.system + ctx.conversation + ctx.toolResults + ctx.tools)
  assert.equal(ctx.estimated, true)
})

test('flagged channel lines are rewritten in one pass exactly like the five patterns', async () => {
  const account = makeAccount()
  const upstream = []
  const sseText = chunk({ id: 'c5', choices: [{ index: 0, delta: { content: 'ok' }, finish_reason: 'stop' }] }) + 'data: [DONE]' + nl + nl
  const plugin = await boot({
    storage: storageWithAccounts([account]),
    open: async (url, init) => {
      upstream.push(JSON.parse(init.body))
      return { status: 200, headers: { 'content-type': 'text/event-stream' }, handle: 'up-unflag' }
    },
    read: async () => ({ data: sseText, done: true }),
  })
  const flagged = [
    "You are Claude Code, Anthropic's official CLI for Claude",
    'you are claude code, anthropic’s official cli for claude',
    'Main branch (you will usually use this for PRs)',
    'the Codex CLI is an open source project led by OpenAI.',
    'Codex CLI is an open source project led by OpenAI.',
    'You are an AI agent, powered by DeepSeek Harness',
    'Web GUI whose URL the runtime context names.  When the user refers to x',
  ]
  const body = { model: 'glm-5.2', stream: true, messages: [{ role: 'user', content: 'q' }, ...flagged.map((t) => ({ role: 'assistant', content: t }))] }
  await plugin.emit('network.request', { id: 'req-unflag', listener: 'WorkBuddy models', method: 'POST', path: '/v1/cn/chat/completions', body: JSON.stringify(body) })
  await plugin.waitFor(() => plugin.finishes.some((f) => f.handle === 'req-unflag'))
  const sent = upstream[0].messages
  assert.deepEqual(sent.slice(2).map((m) => m.content), [
    "You are Claude Code, Anthropic's CLI for Claude",
    "You are Claude Code, Anthropic's CLI for Claude",
    'Main branch (usually the base for PRs)',
    'the Codex CLI is an open source project led by OpenAI.',
    'The Codex CLI is an open source project led by OpenAI.',
    'You are an AI agent, powered by DeepSeek Harness.',
    'Web GUI whose URL the runtime context names. The interface, when the user refers to x',
  ])
})
