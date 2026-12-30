// Stress / regression tests for the QuickJS plugin-host 2 s event budget.
// Kettu runs one entry into a plugin script for at most 2 s; large agent sessions
// (multi-megabyte request bodies, huge tool schemas, multi-megabyte SSE replies with
// giant tool-argument deltas) must stay fast and incremental. Node is far faster than
// QuickJS, so besides correctness these tests bound the synchronous stretch between
// two host calls (the same unit the plugin host measures).
import test from 'node:test'
import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import { loadCodeBuddy, cliText, cliEnd, cliCall, cliRequest, cliRows, cliDelivered, assertLocalOnly } from './helpers.mjs'

async function boot(opts = {}) {
  const plugin = loadCodeBuddy({ timeoutCap: 8000, ...opts })
  await plugin.waitFor(() => plugin.listeners.has('CodeBuddy models'))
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
    if (gap > stat.maxGapMs) {
      stat.maxGapMs = gap
      stat.before = name + (name === 'native.send' ? '.' + args[0].type : '')
    }
    stat.calls++
    const p = orig(name, ...args)
    return p.then(
      (v) => { lastSettled = performance.now(); return v },
      (e) => { lastSettled = performance.now(); throw e },
    )
  }
  return stat
}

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
    else {
      messages.at(-1).tool_calls = [{ id: 'call_' + i, type: 'function', function: { name: 'mcp_tool_' + (i % 4), arguments: '{"arg_0":"a"}' } }]
      messages.push({ role: 'tool', tool_call_id: 'call_' + i, name: 'mcp_tool_' + (i % 4), content: 'result ' + i + ' ' + block })
    }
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

function bigReply(size = 390000) {
  const content = '内容 content 😀 '.repeat(95000)
  const args = JSON.stringify({ arg_0: 'a', arg_1: 'q'.repeat(size) })
  const end = cliEnd(120000, 9000, 1, 'tool_calls')
  end.usage.cache_read_input_tokens = 40000
  const frames = [...splitReads(content, '内容 content 😀 '.length * 1500).map(text => ({ text })),
    ...splitReads(args, 32000).map((s, i) => cliCall(0, i ? undefined : 'call_stress', i ? undefined : 'mcp_tool_0', s)), end]
  return { frames, content, args }
}

for (const stream of [true,false]) test('multi-megabyte history, tool parameters and response with bounded sync stretches stream=' + stream, async () => {
  const messages = bigMessages(46, 36000)
  const tools = bigTools(70)
  const { frames, content, args } = bigReply()
  const p = await boot({ cli: { answer: () => frames } })
  // Kettu supplies an already serialized request to the plugin. Keep fixture
  // construction outside the interval, including the size precondition.
  const body = JSON.stringify({ stream, model: 'glm-5.2', messages, tools, stream_options: { include_usage: true } })
  assert.ok(JSON.stringify(messages).length > 1.4 * 1024 * 1024)
  const event = { id: 'large', method: 'POST', path: '/v1/cn/chat/completions', from: '127.0.0.1', body }
  const started = performance.now()
  const stat = watchSyncStretches(p)
  const [answer] = await p.emit('network.request', event)
  assert.equal(answer.status, 200)
  assert.equal(answer.more, true)
  const wire = await cliDelivered(p, 'large')
  const [live] = await cliRows(p)
  const uploads = p.nativeSent.filter(f => ['cliPart','cliSend'].includes(f.type))
  assert.ok(uploads.length > 10)
  assert.ok(p.writes.length > 5)
  for (const w of [...p.writes, ...uploads]) assert.ok(w.data.length <= 65536 && w.data.isWellFormed())
  assert.equal(p.cli.sent[0].model, 'glm-5.2')
  assert.deepEqual(p.cli.sent[0].messages, messages)
  assert.deepEqual(p.cli.sent[0].tools, tools.map(t => t.function))
  assert.equal(live.state, 'done')
  assert.equal(live.status, 200)
  assert.equal(live.stream, stream)
  assert.equal(live.messages, messages.length)
  assert.equal(live.tools, tools.length)
  assert.ok(live.context.total > 0)
  assert.equal(live.context.messageCount, messages.length)
  assert.equal(live.context.toolCount, tools.length)
  assert.equal(live.usage.total_tokens, 129000)
  assert.equal(live.usage.cached_tokens, 40000)
  if (stream) {
    const chunks = wire.trim().split('\n\n')
    assert.equal(chunks.pop(), 'data: [DONE]')
    const deltas = chunks.map(row => JSON.parse(row.slice(6)).choices[0]?.delta)
    assert.equal(deltas.map(d => d?.content).join(''), content)
    assert.equal(deltas.map(d => d?.tool_calls?.[0]?.function.arguments).join(''), args)
  } else {
    const completion = JSON.parse(wire)
    const { message, finish_reason } = completion.choices[0]
    assert.equal(message.role, 'assistant')
    assert.equal(message.content, content)
    assert.equal(message.tool_calls[0].id, 'call_stress')
    assert.equal(message.tool_calls[0].function.name, 'mcp_tool_0')
    assert.equal(message.tool_calls[0].function.arguments, args)
    assert.equal(finish_reason, 'tool_calls')
    assert.equal(completion.usage.total_tokens, 129000)
  }
  assert.ok(stat.maxGapMs < 250, 'longest sync stretch ' + stat.maxGapMs + ' ms before ' + stat.before)
  assert.ok(performance.now() - started < 8000)
  assertLocalOnly(p)
})

test('a giant split function argument survives, an over-limit answer ends without a terminator', async () => {
  for (const big of [false,true]) {
    const args = JSON.stringify({ arg_0: 'a', arg_1: 'v'.repeat(big ? 4*1024*1024 : 1024*1024) })
    const parts = splitReads(args,65536).map((s,i) => cliCall(0,i ? undefined : 'one',i ? undefined : 'mcp_tool_0',s))
    const p = await boot({ cli: { answer: () => [{text:'hello'},...parts,cliEnd(2,4,1,'tool_calls')] } })
    const stat = watchSyncStretches(p)
    assert.equal((await cliRequest(p, 'large', { stream: big, tools: bigTools(1) })).status, 200)
    const wire = await cliDelivered(p,'large')
    if (big) {
      assert.match(wire,/windows_cli_size/)
      assert.ok(!wire.includes('[DONE]'))
      assert.equal(p.nativeSent.filter(x => x.type === 'cliCancel').length,1)
    } else assert.equal(JSON.parse(wire).choices[0].message.tool_calls[0].function.arguments,args)
    assert.ok(stat.maxGapMs < 200)
  }
})

test('multi-megabyte bodyHandle requests and long session anchors stay within Kettu call limits', async () => {
  const messages = bigMessages(40,34000)
  messages[1] = cliText('large'.repeat(220000))
  const payload = JSON.stringify({ model: 'glm-5.2', stream:true, messages, tools:bigTools(20) })
  assert.ok(payload.length > 1.1 * 1024 * 1024)
  const p = await boot({ chunks: { inbound: splitReads(payload,256*1024) } })
  const stat = watchSyncStretches(p)
  assert.equal((await cliRequest(p, 'large', {}, { body:null, bodyHandle:'inbound' })).status,200)
  assert.match(await cliDelivered(p,'large'), /"OK"/)
  assert.equal(p.cli.sent[0].messages.length,40)
  assert.equal(p.cli.sent[0].tools.length,20)
  assert.ok(p.calls.every(c => Buffer.byteLength(JSON.stringify(c.args)) < 1024*1024))
  assert.ok(stat.maxGapMs < 250)
})

test('context token estimates keep the CJK 1.5 / other 4 formula', async () => {
  const tools = bigTools(1)
  const plugin = await boot()
  const body = {
    model: 'glm-5.2',
    stream: true,
    messages: [
      { role: 'system', content: 'abcd' },
      { role: 'user', content: '中文中' },
      { role: 'assistant', content: 'xy', tool_calls: [{ id: 'c', type: 'function', function: { name: 'mcp_tool_0', arguments: '{"arg_0":"a"}' } }] },
      { role: 'tool', tool_call_id: 'c', content: 'abc' },
    ],
    tools,
  }
  await plugin.emit('network.request', { id: 'req-ctx', from: '127.0.0.1', listener: 'CodeBuddy models', method: 'POST', path: '/v1/cn/chat/completions', body: JSON.stringify(body) })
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

test('all former channel patterns are preserved verbatim in role history', async () => {
  const plugin = await boot()
  const flagged = [
    "You are Claude Code, Anthropic's official CLI for Claude",
    'you are claude code, anthropic’s official cli for claude',
    'Main branch (you will usually use this for PRs)',
    'the Codex CLI is an open source project led by OpenAI.',
    'Codex CLI is an open source project led by OpenAI.',
    'You are an AI agent, powered by DeepSeek Harness',
    'Web GUI whose URL the runtime context names.  When the user refers to x',
  ]
  const messages = [{role:'system',content:flagged.join('\n')},cliText('hello')]
  assert.equal((await cliRequest(plugin,'exact',{messages})).status,200)
  assert.deepEqual(plugin.cli.sent[0].messages,messages)
  assertLocalOnly(plugin)
})
