import test from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin, makeAccount, storageWithAccounts } from './helpers.mjs'

const now = Date.parse('2026-12-30T10:00:00+08:00')
const account = makeAccount({ expires: now + 3600000, loginAt: now - 1000 })
const end = 'data: [DONE]\n\n'
const data = obj => 'data: ' + JSON.stringify(obj) + '\n\n'
const packet = (delta, finish_reason, extra) => data({ choices: [{ index: 0, delta, finish_reason }], ...extra })
const call = (index, id, name, args) => ({ index, id, type: 'function', function: { name, arguments: args } })
const tool = { name: 'lookup', parameters: { type: 'object', properties: { q: { type: 'string' } } } }
const user = content => ({ role: 'user', content })
const events = text => text.split('\n').filter(s => s.startsWith('data: {')).map(s => JSON.parse(s.slice(6)))
const contents = (path, fn = tool) => path === 'responses'
  ? { input: 'hello', tools: [{ type: 'function', ...fn }] }
  : { messages: [user('hello')], tools: [path === 'messages' ? { name: fn.name, input_schema: fn.parameters } : { type: 'function', function: fn }] }

async function boot(replies, options = {}) {
  const sent = [], parts = new Map()
  const p = loadPlugin({ storage: storageWithAccounts([account]), now, timeoutCap: 500, prefs: { registerProviders: false },
    open: async (_, init) => {
      const body = JSON.parse(init.body)
      const handle = 'up-' + sent.push(body)
      const r = replies.shift()
      const reply = typeof r === 'function' ? r(body) : r
      parts.set(handle, reply.parts || [reply.body ?? reply])
      return { handle, status: reply.status || 200, headers: reply.headers || {} }
    },
    read: async h => {
      const chunks = parts.get(h)
      const data = chunks.shift()
      if (data instanceof Error) throw data
      return { data, done: !chunks.length }
    }, ...options })
  await p.settle()
  let i = 0
  const send = async (path, extra = {}) => {
    const id = 'out-' + ++i
    const body = JSON.stringify({ model: 'fixture', ...contents(path), ...extra })
    const [head] = await p.emit('network.request', { method: 'POST', id, path: '/v1/cn/' + path, body })
    if (!head.more) return { ...head, wire: head.body }
    await p.waitFor(() => p.finishes.some(f => f.handle === id) && p.store.get('forward-live')?.length === i &&
      p.store.get('forward-live')[0].state !== 'running')
    assert.equal(p.finishes.filter(f => f.handle === id).length, 1)
    return { ...head, wire: p.writes.filter(w => w.handle === id).map(w => w.data).join(''), row: p.store.get('forward-live')[0] }
  }
  return { p, sent, send }
}

const chat = 'chat/completions'
const paths = [chat, 'responses', 'messages']
const usage = { prompt_tokens: 20, completion_tokens: 3, total_tokens: 23, prompt_cache_hit_tokens: 5, prompt_cache_write_tokens: 2 }
const usageTail = data({ choices: [], usage, credit: 0.75 }) + data({ choices: [{ index: 0, delta: {}, finish_reason: null }], usage: { total_tokens: 1 }, credit: 0.1 }) + end

for (const path of paths) for (const stream of [false, true]) {
  test(path + ' joins escaped arguments across tool IDs, blank names and a cumulative usage tail, stream=' + stream, async () => {
    const args = JSON.stringify({ q: '北😀京 "x"\\z\n' })
    const cut = args.indexOf('\\') + 1
    const first = packet({ tool_calls: [call(0, 'a', 'lookup', args.slice(0, cut))] }, null, { id: 'one' })
    const second = packet({ tool_calls: [call(1, 'b', 'loo', '{')] }) +
      packet({ tool_calls: [call(undefined, 'b', 'kup', '"q":"b"}')] }) +
      packet({ tool_calls: [call(undefined, 'a', '', args.slice(cut))] }, 'tool_calls', { id: 'two' })
    const high = first.indexOf('😀') + 1
    const { p, send } = await boot([{ parts: [first.slice(0, high), '', first.slice(high), second, usageTail.slice(0, -4), usageTail.slice(-4)] }])
    const { wire, row } = await send(path, { stream, ...(path === chat && stream ? { stream_options: { include_usage: true } } : {}) })
    assert.equal(row.state, 'done', wire)
    assert.equal(row.usage.total_tokens, 23)
    assert.equal(row.credits, 0.75)
    const frames = stream && events(wire)
    const result = !stream && JSON.parse(wire)
    if (path === chat && stream) {
      const calls = frames.flatMap(f => f.choices[0].delta.tool_calls || [])
      assert.ok(calls.every(c => !('name' in c.function) || c.function.name === 'lookup'))
      assert.deepEqual([0, 1].map(i => calls.filter(c => c.index === i).map(c => c.function.arguments || '').join('')), [args, '{"q":"b"}'])
      assert.equal(new Set(frames.map(f => f.id)).size, 1)
      assert.equal(frames.filter(f => f.usage).length, 1)
      assert.equal(frames.at(-1).usage.total_tokens, 23)
      assert.deepEqual(frames.at(-1).choices, [{ index: 0, delta: {}, finish_reason: null }])
      assert.equal(frames.at(-2).choices[0].finish_reason, 'tool_calls')
      assert.ok(wire.endsWith(end))
    } else if (path === chat) {
      assert.deepEqual(result.choices[0].message.tool_calls.map(c => c.function.arguments), [args, '{"q":"b"}'])
      assert.equal(result.usage.total_tokens, 23)
    } else if (path === 'responses') {
      const response = stream ? frames.at(-1).response : result
      assert.equal(response.status, 'completed')
      assert.equal(response.usage.input_tokens_details.cached_tokens, 5)
      assert.deepEqual(response.output.map(c => [c.call_id, c.name, c.arguments]), [['a', 'lookup', args], ['b', 'lookup', '{"q":"b"}']])
    } else {
      const final = stream ? frames.at(-2) : result
      assert.equal((stream ? final.delta : final).stop_reason, 'tool_use')
      assert.equal(final.usage.input_tokens, 13)
      assert.equal(final.usage.cache_creation_input_tokens, 2)
      const inputs = stream ? frames.filter(f => f.delta?.partial_json).map(f => JSON.parse(f.delta.partial_json)) : result.content.map(b => b.input)
      assert.deepEqual(inputs, [JSON.parse(args), { q: 'b' }])
    }
    const daily = p.store.get('credit-daily')
    assert.deepEqual([daily.calls.total, daily.tokens.total, daily.total], [1, 23, 0.75])
  })
}

for (const path of paths) test(path + ' rejects missing and abnormal finishes, malformed calls and in-band errors without replay or credit', async () => {
  const partial = packet({ content: 'started' })
  const failures = [
    ...['error', 'abort', 'ABORTED', ' network_error ', 'unexpected'].map(why => packet({}, why)),
    '', packet({}, 'stop').replace('"stop"', 'null'),
    packet({ tool_calls: [call(0, 'a', 'lookup', '{"q":')] }, 'tool_calls'),
    packet({ tool_calls: [call(0, 'a', 'lookup', '{}')] }),
    packet({ tool_calls: [call(0, 'a', 'lookup', '[]')] }, 'tool_calls'),
    packet({ tool_calls: [call(0, 'a', 'lookup', '{}')] }, 'length'),
    packet({ tool_calls: [call(0, 'a', 'lookup', '{}'), call(1, 'a', 'lookup', '{}')] }, 'tool_calls'),
    packet({ function_call: { name: 'not_allowed', arguments: '{}' } }, 'function_call'),
    packet({}, 'stop') + 'event: error\n' + data({ msg: 'private-detail' }),
    packet({}, 'stop') + data({ code: '11103', msg: 'private-detail' }),
    packet({}, 'stop') + end + data({ error: { code: 500, message: 'private-detail' } }),
  ]
  const { p, send, sent } = await boot(failures.map(x => ({ parts: [partial, x + usageTail] })))
  for (const [i, reason] of failures.entries()) {
    const stream = i % 2 === 0
    const { row, wire } = await send(path, { stream, conversation_id: 'fail-' + i })
    assert.equal(row.state, 'failed', reason + wire)
    assert.equal(row.status, 200)
    assert.match(wire, /"error"|response.failed/)
    assert.doesNotMatch(wire, /\[DONE\]|response.completed|arguments.done|message_stop|private-detail|not_allowed/)
    if (!stream) assert.ok(JSON.parse(wire).error)
  }
  assert.equal(sent.length, failures.length)
  const daily = p.store.get('credit-daily')
  assert.deepEqual([daily.calls.total, daily.total, daily.tokens.total, daily.metrics.failed], [0, 0, 0, failures.length])
  assert.equal(p.store.get('workbuddy-chat-owners').sessions.length, 0)
})

for (const [path, model] of [...paths.map(path => [path, 'fixture']), ['messages', 'claude-fixture']]) {
  test(path + ' keeps a 6004 reset and never exposes the refusal body, ' + model, async () => {
    const reset = now / 1000 + 600
    const { send, sent, p } = await boot([{ status: 429, headers: { 'Retry-After': '1' },
      body: JSON.stringify({ error: { code: 6004, reset_at: reset, message: 'private-limit' } }) }])
    const answer = await send(path, { model, stream: true })
    assert.equal(answer.status, 429)
    assert.equal(answer.headers['retry-after'], '600')
    assert.equal(answer.headers['x-ratelimit-reset'], String(reset))
    assert.equal(answer.headers['x-ratelimit-reset-at'], '2026-12-30T02:10:00Z')
    const err = path === 'responses' ? events(answer.wire)[0] : JSON.parse(answer.wire).error
    assert.equal(err.retry_after, 600)
    assert.equal(err.reset_at, reset)
    if (path === 'messages') assert.equal(err.type, 'rate_limit_error')
    assert.equal(sent.length, 1)
    assert.equal(p.store.get('routing-state').blocks[account.id + '|' + model].until, reset * 1000)
    assert.doesNotMatch(JSON.stringify([answer, p.store.get('forward-live'), p.logs]), /private-limit/)
  })
}

test('11128 is an exact channel rejection, a bare 500 never cools down or rewrites the prompt', async () => {
  for (const body of ['11128', '{"code":"11-128"}', '{"code":11128}', '{"code":111280}', '{"msg":"private 11128"}', 'private 500']) {
    const status = body.endsWith('500') ? 500 : 400
    const { send, sent, p } = await boot([{ status, body }])
    const answer = await send(chat, { messages: [user('keep 11128 and 111280')] })
    assert.equal(answer.status, status)
    assert.doesNotMatch(answer.wire, /private/)
    if (status === 500 || body.includes('111280')) assert.doesNotMatch(answer.wire, /拒绝当前调用渠道/)
    else assert.match(answer.wire, /拒绝当前调用渠道.*11128/)
    assert.equal(sent.length, 1)
    assert.equal(sent[0].messages.at(-1).content, 'keep 11128 and 111280')
    if (status === 500) assert.deepEqual(p.store.get('routing-state')?.blocks || {}, {})
  }
})

const codexIntro = 'You are a coding agent running in the Codex CLI, a terminal-based coding assistant.'
const codexRest = ' Codex CLI is an open source project led by OpenAI. You are expected to be precise, safe, and helpful.'
const codexOpener = codexIntro + codexRest
const neutral = 'You are a helpful AI assistant.'
const hubOpener = neutral + codexRest
const codexSizes = [[4, 378], [14, 386]]

test('Codex CLI and CLI tool openings keep their suffix, block boundaries and a second pass unchanged', async () => {
  const variant = codexIntro.replace('CLI,', 'CLI tool,')
  const rest = '\r\n\r\nKeep the safety rules.  \n' + codexIntro
  const messages = [
    { role: 'developer', content: '  ' + neutral + ' ' + variant + rest },
    { role: 'system', content: codexIntro + ' ' + codexOpener },
    { role: 'system', content: [{ type: 'text', text: ' ' }, { type: 'input_text', text: codexIntro }, { type: 'text', text: codexOpener }] },
    user('question'),
  ]
  const { send, sent } = await boot([ok, ok])
  await send(chat, { messages })
  assert.deepEqual(sent[0].messages, [
    { role: 'system', content: '  ' + neutral + rest },
    { role: 'system', content: hubOpener },
    { role: 'system', content: [messages[2].content[0], { type: 'text', text: neutral }, messages[2].content[2]] }, messages[3],
  ])
  await send(chat, { messages: sent[0].messages })
  assert.deepEqual(sent[1].messages, sent[0].messages)
})

test('Codex examples, custom instructions, user text, history, tools and later system messages stay literal', async () => {
  const messages = [
    { role: 'system', content: 'Example:\n' + codexOpener },
    { role: 'system', content: codexIntro.replace('a terminal-based coding assistant', 'always ask before writing') },
    { role: 'system', content: codexIntro + 'example' },
    { role: 'system', content: codexRest.trim() },
    user(codexOpener),
    { role: 'assistant', content: codexOpener, tool_calls: [call(0, 't', 'lookup', JSON.stringify({ q: codexOpener }))] },
    { role: 'tool', tool_call_id: 't', content: codexOpener },
    { role: 'system', content: codexOpener }, user([{ type: 'text', text: codexOpener }]),
  ]
  const { send, sent } = await boot([ok])
  await send(chat, { messages })
  assert.deepEqual(sent[0].messages, messages)
})

test('Codex compatibility applies to Messages converted to Chat, leaving native Messages and international Chat alone', async () => {
  const { send, sent } = await boot([ok, { status: 400, body: '{}' }])
  await send('messages', { system: codexOpener })
  assert.deepEqual(sent[0].messages[0], { role: 'system', content: [{ type: 'text', text: hubOpener }] })
  await send('messages', { model: 'claude-fixture', system: codexOpener })
  assert.equal(sent[1].system, codexOpener)
  const intl = makeAccount({ ...account, site: 'workbuddy-ai' })
  const other = await boot([{ status: 400, body: '{}' }], { storage: storageWithAccounts([intl]) })
  const messages = [{ role: 'system', content: codexOpener }, user('hello')]
  await other.p.emit('network.request', { method: 'POST', id: 'intl', path: '/v1/intl/' + chat, body: JSON.stringify({ model: 'fixture', messages }) })
  assert.deepEqual(other.sent[0].messages, messages)
})

test('DeepSeek normalizes both leading Codex instructions before the only request, even on refusal', async () => {
  const tools = Array.from({ length: 378 }, (_, i) => contents(chat, { ...tool, name: 'fixture_' + i }).tools[0])
  const messages = [{ role: 'system', content: codexOpener },
    { role: 'developer', content: [{ type: 'text', text: codexOpener }, { type: 'text', text: 'Keep both.' }] },
    user([{ type: 'text', text: 'First.' }, { type: 'text', text: 'Second.' }]), user('End.')]
  const { p, send, sent } = await boot([{ status: 400, body: JSON.stringify({ code: 11128 }) }])
  const answer = await send(chat, { model: 'deepseek-v4-flash', messages, tools, stream: true, max_tokens: 512, reasoning_effort: 'high' })
  await p.settle()
  assert.equal(answer.status, 400)
  assert.match(answer.wire, /11128/)
  assert.equal(sent.length, 1)
  assert.deepEqual(sent[0].messages, [{ role: 'system', content: hubOpener },
    { role: 'system', content: [{ type: 'text', text: hubOpener }, messages[1].content[1]] }, ...messages.slice(2)])
  assert.deepEqual(sent[0].tools, tools)
  assert.equal(sent[0].max_tokens, 512)
  assert.equal(sent[0].reasoning_effort, 'high')
  assert.deepEqual(sent[0].thinking, { type: 'enabled' })
  assert.equal(sent[0].extra_vars, undefined)
  assert.equal(sent[0].cache_retention, undefined)
  assert.equal(p.store.get('forward-live')[0].state, 'failed')
})

for (const [messageCount, toolCount] of codexSizes) for (const path of [chat, 'responses']) {
  test(path + ' normalizes the Codex intro and preserves tools, history and image on refusal ' + messageCount + '/' + toolCount, async () => {
    const image = { type: 'image_url', image_url: { url: 'data:image/png;base64,aGVsbG8=' } }
    const tools = Array.from({ length: toolCount }, (_, i) => ({ type: 'function', function: {
      name: 'fixture_' + i, description: codexOpener, parameters: { type: 'object', properties: {
        query: { type: 'string' }, values: { type: 'array', items: { type: 'number' } },
      }, required: ['query'] },
    } }))
    const messages = [{ role: 'system', content: codexOpener }]
    while (messages.length < messageCount - 3) messages.push(user('synthetic history ' + messages.length))
    messages.push({ role: 'assistant', content: 'synthetic call', tool_calls: [
      { id: 'call_fixture', type: 'function', function: { name: 'fixture_0', arguments: '{"query":"synthetic"}' } },
    ] }, { role: 'tool', tool_call_id: 'call_fixture', content: 'synthetic output' },
    { role: 'user', content: [{ type: 'text', text: 'synthetic continuation' }, image] })
    const another = makeAccount({ ...account, id: 'wb_other', uid: 'other-user' })
    const { send, sent, p } = await boot([{ status: 400, body: JSON.stringify({ code: 11128, msg: 'unapproved channel' }) }],
      { storage: storageWithAccounts([account, another]) })
    const extra = path === chat ? { messages, tools } : {
      instructions: codexOpener,
      input: [...messages.slice(1, -3), { role: 'assistant', content: 'synthetic call' },
        { type: 'function_call', call_id: 'call_fixture', name: 'fixture_0', arguments: '{"query":"synthetic"}' },
        { type: 'function_call_output', call_id: 'call_fixture', output: 'synthetic output' }, messages.at(-1)],
      tools: tools.map(t => ({ type: 'function', ...t.function })),
    }
    const answer = await send(path, extra)
    await p.settle()
    assert.equal(answer.status, 400)
    assert.match(answer.wire, /11128/)
    assert.equal(sent.length, 1)
    const actual = sent[0]
    assert.equal(actual.messages.length, messageCount)
    assert.equal(actual.messages[0].role, 'system')
    assert.equal(actual.messages[0].content, hubOpener)
    assert.deepEqual(actual.tools, tools)
    assert.equal(actual.messages.at(-3).tool_calls[0].id, 'call_fixture')
    assert.equal(actual.messages.at(-3).tool_calls[0].function.arguments, '{"query":"synthetic"}')
    assert.equal(actual.messages.at(-2).tool_call_id, 'call_fixture')
    assert.equal(actual.messages.at(-2).content, 'synthetic output')
    assert.deepEqual(actual.messages.at(-1).content, messages.at(-1).content)
    assert.equal(p.store.get('forward-live')[0].state, 'failed')
    assert.deepEqual(p.store.get('routing-state')?.blocks || {}, {})
  })
}

for (const [path, model] of [...paths.map(path => [path, 'fixture']), ['messages', 'claude-fixture']]) {
  for (const stream of [false, true]) for (const inBand of [false, true]) {
    test(path + ' isolates 11128 from login and tasks, ' + model + ', stream=' + stream + ', inBand=' + inBand, async () => {
      const another = makeAccount({ ...account, id: 'wb_other', uid: 'other-user' })
      const envelope = { type: 'error', error: { code: '11128', message: 'unapproved channel private-channel-body' } }
      const reply = inBand ? 'event: error\n' + data(envelope) : { status: 400, body: JSON.stringify(envelope),
        headers: { 'www-authenticate': 'Bearer error="invalid_token"', 'retry-after': '10' } }
      const { send, sent, p } = await boot([reply], { storage: storageWithAccounts([account, another]) })
      const answer = await send(path, { model, stream })
      await p.settle()
      const row = p.store.get('forward-live')[0]
      assert.equal(answer.status, inBand ? 200 : 400)
      assert.match(answer.wire, /11128/)
      assert.doesNotMatch(answer.wire, /private-channel-body|response.completed|message_stop|\[DONE\]/)
      assert.equal(answer.headers['www-authenticate'], undefined)
      assert.equal(answer.headers['retry-after'], undefined)
      assert.equal(row.state, 'failed')
      assert.equal(row.routing.attempts.at(-1).reason, 'channel-rejected')
      assert.equal(sent.length, 1)
      assert.equal(p.store.get('credit-daily').calls.total, 0)
      assert.deepEqual(p.store.get('routing-state')?.blocks || {}, {})
      const view = (await p.sendFromPanel({ type: 'hello' }, m => m.type === 'snapshot')).data
      assert.deepEqual(view.accounts.map(a => [a.needsLogin, a.taskPauseUntil, a.routingEnabled, a.chatAvailable]),
        [[false, 0, true, true], [false, 0, true, true]])
      assert.deepEqual(view.accounts.find(a => a.id === row.accountId).lastChat, { kind: 'channel-rejected', model, at: now, httpStatus: inBand ? 200 : 400, tools: 1 })
    })
  }
}

test('11153 learns only a matching tool-to-user boundary on the same login and model, without a retry', async () => {
  const reply = packet({ content: 'ok' }, 'stop') + end
  const { p, send, sent } = await boot([{ status: 400, body: '{"code":11153,"msg":"private"}' }, reply, reply, reply, reply])
  const messages = [user('question'), { role: 'assistant', content: null, tool_calls: [call(0, 'old', 'lookup', '{}')] },
    { role: 'tool', tool_call_id: 'old', content: 'fixture result' }, user('continue'), user('next')]
  const ask = (tag, extra) => send(chat, { messages, conversation_id: tag, ...extra })
  assert.equal((await ask('one')).status, 400)
  assert.equal(sent.length, 1)
  await ask('two', { model: 'other' })
  await ask('three', { messages: messages.slice(0, 3) })
  await ask('four')
  assert.deepEqual(sent[0].messages.slice(1), messages)
  assert.deepEqual(sent[1].messages.slice(1), messages)
  assert.deepEqual(sent[2].messages.slice(1), messages.slice(0, 3))
  assert.deepEqual(sent[3].messages.slice(1), [...messages.slice(0, 3), { role: 'assistant', content: '' }, ...messages.slice(3)])
  p.store.set('account:' + account.id, { ...account, loginAt: now })
  await ask('five')
  assert.deepEqual(sent[4].messages.slice(1), messages)
})

const ok = packet({ content: 'ok' }, 'stop') + end

test('Chat omits only client storage hints and leaves identical schema keys and tool output intact', async () => {
  const { send, sent } = await boot([ok, ok])
  const hints = { store: false, prompt_cache_retention: '24h' }
  const fn = { name: 'lookup', parameters: { type: 'object', properties: { store: { type: 'boolean' }, prompt_cache_retention: { type: 'string' } } } }
  const tools = contents(chat, fn).tools
  const messages = [user('ask'), { role: 'assistant', content: null, tool_calls: [call(0, 'c', 'lookup', JSON.stringify(hints))] },
    { role: 'tool', tool_call_id: 'c', content: JSON.stringify(hints) }]
  for (const store of [false, true]) {
    await send(chat, { ...hints, store, tools, messages, tool_choice: 'auto', parallel_tool_calls: false })
    const actual = sent.at(-1)
    assert.equal('store' in actual, false)
    assert.equal('prompt_cache_retention' in actual, false)
    assert.equal(actual.parallel_tool_calls, false)
    assert.equal(actual.tool_choice, 'auto')
    assert.deepEqual(actual.tools, tools)
    assert.deepEqual(actual.messages.slice(1), messages)
  }
})

test('Chat fills only empty text blocks after normalization, preserving images, whitespace and literal JSON', async () => {
  const { send, sent } = await boot([ok])
  const image = { type: 'image_url', image_url: { url: 'data:image/png;base64,aGVsbG8=', detail: 'low' } }
  const literal = '[{"type":"text","text":""}]'
  const empty = { type: 'text', text: ' ' }
  const messages = [user([{ type: 'text', text: '' }, { type: 'text', text: null }, { type: 'text' }, { type: 'text', text: '  ' }, image]),
    user([{ type: 'input_text', text: '' }, '', { type: 'text', text: 'value' }]), user(literal)]
  await send(chat, { messages })
  assert.deepEqual(sent[0].messages.slice(1), [user([empty, empty, empty, { type: 'text', text: '  ' }, image]),
    user([empty, empty, { type: 'text', text: 'value' }]), user(literal)])
})

test('DeepSeek respects explicit thinking controls and leaves unconfigured short requests alone', async () => {
  const { send, sent } = await boot(Array(5).fill(ok))
  for (const options of [{ reasoning_effort: 'none' }, { reasoning_effort: 'high', enable_thinking: false },
    { reasoning_effort: 'high', thinking: { type: 'disabled' } }, { max_tokens: 128 }, { model: 'fixture', reasoning_effort: 'high' }]) {
    await send(chat, { model: 'deepseek-v4-flash', ...options })
    assert.deepEqual(sent.at(-1).thinking, options.thinking)
    assert.equal(sent.at(-1).reasoning_effort, options.reasoning_effort)
  }
})
for (const path of paths) test(path + ' expands local schemas without interpreting examples or losing regex literals', async () => {
  const sample = { $ref: '#/$defs/other', pattern: '(?!literal)', items: ['x'], type: 'str' }
  const fn = { name: 'lookup', parameters: { type: 'object', $defs: { 'q/~': { type: 'str', minLength: '4', pattern: '^\\uD83D\\uDE00$' } },
    properties: {
      name: { $ref: '#/$defs/q~1~0', description: 'alias', default: sample, examples: [sample], const: sample },
      source: { type: 'array', items: { $ref: '#/$defs/q~1~0' }, uniqueItems: 'false' },
      literal: { pattern: '\\\\u0041\\Q(?!\\E\\u0042' },
      group: { pattern: '^[^](?!]+$' },
      unsupported: { pattern: '(?<=x)' }, backref: { pattern: '(a)\\1' },
    } } }
  const { send, sent } = await boot([ok])
  await send(path, { ...contents(path, fn), ...(path === chat ? { stop: 'END' } : path === 'messages' ? { stop_sequences: ['END'] } : {}) })
  const { properties: props, $defs } = sent[0].tools[0].function.parameters
  assert.equal($defs, undefined)
  const definition = { type: 'string', minLength: 4, pattern: '^\\x{1F600}$' }
  assert.deepEqual(props.name, { ...definition, description: 'alias', default: sample, examples: [sample], const: sample })
  assert.deepEqual(props.source, { type: 'array', items: definition, uniqueItems: false })
  assert.equal(props.literal.pattern, '\\\\u0041\\Q(?!\\E\\x{0042}')
  assert.equal(props.group.pattern, '^[^](?!]+$')
  assert.equal(props.unsupported.pattern, undefined)
  assert.equal(props.backref.pattern, undefined)
  if (path !== 'responses') assert.deepEqual(sent[0].stop, ['END'])
})

test('a large list keeps distinct aliases, recursive definitions, and the caller-selected tool name', async () => {
  const prefix = 'x'.repeat(64)
  const recursive = { $ref: '#/definitions/loop', definitions: { loop: { type: 'object', properties: { item: { $ref: '#/definitions/loop' } } } } }
  const tools = Array.from({ length: 160 }, (_, i) => ({ type: 'function', function: { name: prefix + (i || ''), parameters: i ? tool.parameters : recursive } }))
  const { send, sent } = await boot([body => packet({ tool_calls: [call(0, 'a', body.tools.at(-1).function.name, '{}')] }, 'tool_calls') + end])
  const name = tools.at(-1).function.name
  const { wire } = await send(chat, { tools, tool_choice: { type: 'function', function: { name } } })
  const names = sent[0].tools.map(t => t.function.name)
  assert.ok(names.every(n => n.length <= 64))
  assert.equal(new Set(names).size, tools.length)
  assert.equal(sent[0].tool_choice, names.at(-1))
  assert.deepEqual(sent[0].tools[0].function.parameters.definitions, recursive.definitions)
  assert.equal(JSON.parse(wire).choices[0].message.tool_calls[0].function.name, name)
})

test('history serializes object arguments once, rejects malformed JSON and preserves tool output images', async () => {
  const { send, sent } = await boot([ok, ok])
  const args = { q: 'a\\b\n"😺"', nested: [false, 0, null] }
  const image_url = 'data:image/png;base64,iVBORw0KGgo='
  const input = ['ask', { type: 'function_call', name: 'lookup', arguments: args, call_id: 'id' },
    { type: 'function_call_output', call_id: 'id', output: [{ type: 'input_image', image_url }] }]
  await send('responses', { input })
  assert.equal(sent[0].messages.at(-2).tool_calls[0].function.arguments, JSON.stringify(args))
  assert.equal(sent[0].messages.at(-1).content[0].image_url.url, image_url)
  for (const invalid of [null, '[]', '[', '1', false]) {
    input[1].arguments = invalid
    assert.equal((await send('responses', { input })).status, 400)
  }
  await send('messages', { messages: [user('ask'), { role: 'assistant', content: [{ type: 'tool_use', id: 'c', name: 'lookup', input: args }] },
    user([{ type: 'tool_result', tool_use_id: 'c', is_error: true, content: [] }])] })
  assert.equal(sent.length, 2)
  assert.match(sent[1].messages.at(-1).content[0].text, /error/i)
})

function dsml(name = 'forecast') {
  return '<｜｜DSML｜｜ calls><||DSML|| invoke name="' + name + '">' +
    '<|DSML| parameter name="city" string="true">A &amp; &quot;B&quot; ｜｜DSML｜｜</|DSML| parameter>' +
    '<||DSML|| parameter name="days" string="false">3</||DSML|| parameter>' +
    '<｜DSML｜ parameter name="detail" string="false">false</｜DSML｜ parameter>' +
    '</||DSML|| invoke></｜｜DSML｜｜ calls>'
}
const forecast = { name: 'forecast', parameters: { type: 'object', properties: {
  city: { type: 'string' }, days: { type: 'integer' }, detail: { type: 'boolean' },
}, required: ['city', 'days'] } }
const selected = (path, fn = forecast) => ({ ...contents(path, fn), tool_choice: path === chat ? { type: 'function', function: { name: fn.name } } :
  { type: path === 'responses' ? 'function' : 'tool', name: fn.name } })

for (const path of paths) test(path + ' sends only the fitted name for tool_choice and still rejects another declared tool', async () => {
  const fn = { ...tool, name: 'lookup.file' }
  const request = selected(path, fn)
  request.tools.push(...contents(path, forecast).tools)
  const { send, sent } = await boot([packet({ tool_calls: [call(0, 'wrong', forecast.name, '{}')] }, 'tool_calls') + end])
  const { row, wire } = await send(path, { ...request, stream: true })
  assert.deepEqual(sent[0].tools.map(t => t.function.name), ['lookup_file', 'forecast'])
  assert.equal(sent[0].tool_choice, 'lookup_file')
  assert.equal(row.state, 'failed')
  assert.doesNotMatch(wire, /forecast|response.completed|\[DONE\]/)
  assert.equal(sent.length, 1)
})

test('a function named like a tool_choice mode is still selected by name', async () => {
  for (const name of ['auto', 'none', 'required']) {
    const { send, sent } = await boot([body => packet({ tool_calls: [call(0, 'a', body.tool_choice, '{}')] }, 'tool_calls') + end])
    const req = selected(chat, { ...tool, name })
    req.tools.push(...contents(chat, { ...tool, name: name + '_1' }).tools)
    const { row, wire } = await send(chat, req)
    assert.equal(sent[0].tool_choice, name + '_2')
    assert.equal(sent[0].tools[0].function.name, sent[0].tool_choice)
    assert.equal(row.state, 'done')
    assert.equal(JSON.parse(wire).choices[0].message.tool_calls[0].function.name, name)
  }
})

test('DeepSeek replays assistant reasoning without overwriting either field or enabling disabled thinking', async () => {
  const model = 'deepseek-v4-flash'
  const assistant = extra => ({ role: 'assistant', content: 'history', ...extra })
  const { send, sent } = await boot(Array(5).fill(ok))
  const messages = [user('begin'), assistant({ reasoning_content: 'first', reasoning: 'legacy' }), user('two'),
    assistant({ reasoning: 'second' }), user('three'), assistant({ reasoning_details: [{ summary: 'third' }] }),
    user('four'), assistant({ reasoning_content: null }), user('continue')]
  await send(chat, { model, messages, reasoning_effort: 'none' })
  const history = sent[0].messages.filter(m => m.role === 'assistant')
  assert.deepEqual(history.map(m => [m.reasoning_content, m.reasoning]), [['first', 'legacy'], ['second', 'second'], ['third', 'third'], ['', ' ']])
  assert.ok(history.every(m => !('reasoning_details' in m)))
  assert.equal(sent[0].reasoning_effort, 'none')
  for (const off of [{ reasoning_effort: 'none' }, { reasoning: { effort: 'none' } }, { enable_thinking: false }, { thinking: { type: 'disabled' } }]) {
    await send(chat, { model, ...off, messages: [user('begin'), assistant(), user('continue')] })
    assert.deepEqual(sent.at(-1).messages.at(-2), assistant())
  }
})

test('direct Responses preserves inline DeepSeek history across a function call and maps explicit effort', async () => {
  const { send, sent } = await boot([ok])
  const input = [user('ask'), { role: 'assistant', content: 'before', reasoning_content: 'prior trace' },
    { type: 'function_call', call_id: 'a', name: 'lookup', arguments: '{}', reasoning_content: 'call trace' },
    { type: 'function_call_output', call_id: 'a', output: 'fixture' }]
  await send('responses', { model: 'deepseek-v4-flash', input, reasoning: { effort: 'none', summary: 'auto' } })
  assert.equal(sent[0].messages.at(-2).reasoning_content, 'prior trace\ncall trace')
  assert.equal(sent[0].messages.at(-2).reasoning, 'prior trace\ncall trace')
  assert.deepEqual(sent[0].reasoning, { summary: 'auto' })
  assert.equal(sent[0].reasoning_effort, 'none')
})

for (const path of [chat, 'responses']) for (const [size, count] of codexSizes) {
  test(path + ' streams two DeepSeek calls and accepts both results with Codex ' + size + '/' + count, async () => {
    const tools = Array.from({ length: count }, (_, i) => contents(path, { ...tool, name: 'fixture_' + i }).tools[0])
    const config = { model: 'deepseek-v4-flash', conversation_id: 'fixture-thread', stream: true, tools }
    const system = { role: 'system', content: codexOpener }
    const input = [system, { role: 'developer', content: 'Use the requested tools.' }, user('one'), user('two')]
    while (input.length < size) input.push({ role: 'assistant', content: 'previous', reasoning_content: 'prior', reasoning: 'prior' }, user('more'))
    const request = history => path === chat ? { ...config, messages: history, reasoning_effort: 'high' }
      : { ...config, input: history, reasoning: { effort: 'high' } }
    const lastName = 'fixture_' + (count - 1)
    const calls = [call(0, 'a', 'fixture_0', '{}'), call(1, 'b', lastName, '{}')]
    const { send, sent } = await boot([packet({ tool_calls: calls }, 'tool_calls') + usageTail, ok])
    const first = await send(path, request(input))
    assert.equal(first.row.state, 'done', first.wire)
    assert.equal(first.row.usage.total_tokens, usage.total_tokens)
    const frames = events(first.wire)
    if (path === chat) assert.ok(first.wire.endsWith(end))
    else assert.equal(frames.at(-1).type, 'response.completed')
    const items = path === chat ? frames.flatMap(f => f.choices[0]?.delta.tool_calls || []) : frames.at(-1).response.output
    assert.deepEqual(items.map(c => c.call_id ?? c.id), ['a', 'b'])
    const image = { type: 'image_url', image_url: { url: 'data:image/png;base64,aGVsbG8=' } }
    const results = [{ role: 'tool', tool_call_id: 'b', content: [image] }, { role: 'tool', tool_call_id: 'a', content: 'fixture result' }]
    const history = path === chat ? [{ role: 'assistant', content: null, tool_calls: items }, ...results]
      : [...items, ...results.map(m => ({ type: 'function_call_output', call_id: m.tool_call_id, output: m.content }))]
    const last = await send(path, request([...input, ...history]))
    assert.equal(sent.length, 2)
    assert.equal(sent[0].tool_choice, undefined)
    assert.equal(sent[0].reasoning_effort, 'high')
    assert.deepEqual(sent[0].thinking, { type: 'enabled' })
    assert.deepEqual(sent[0].messages, [{ role: 'system', content: hubOpener }, { ...input[1], role: 'system' }, ...input.slice(2)])
    assert.equal(sent[0].tools.length, count)
    assert.deepEqual(sent[1].tools, sent[0].tools)
    assert.deepEqual(sent[1].messages.slice(0, size), sent[0].messages)
    const assistant = sent[1].messages.at(-3)
    assert.equal(assistant.reasoning_content, '')
    assert.equal(assistant.reasoning, ' ')
    assert.deepEqual(assistant.tool_calls.map(c => [c.id, c.function.name]), [['a', 'fixture_0'], ['b', lastName]])
    assert.deepEqual(sent[1].messages.slice(-2), results)
    assert.equal(last.row.state, 'done', last.wire)
    assert.equal(last.row.stage, 'complete')
    if (path === chat) assert.ok(last.wire.endsWith(end))
    else assert.equal(events(last.wire).at(-1).type, 'response.completed')
  })
}

for (const path of paths) test(path + ' supports a single explicitly selected DSML function and legacy function_call fragments', async () => {
  const printed = dsml()
  const pieces = ['<thin', 'king>private-thought' + dsml('other') + '</thin', 'king>' + printed.slice(0, 5), printed.slice(5)]
  const legacy = packet({ function_call: { name: 'lookup', arguments: '{"q":' } }) +
    packet({ function_call: { name: '', arguments: '"ok"}' } }, 'function_call') + end
  const { p, send } = await boot([{ parts: [...pieces.map(content => packet({ content })), packet({}, 'stop'), end] }, legacy])
  for (const force of [true, false]) {
    const { row, wire } = await send(path, { ...(force ? selected(path) : {}), stream: true, conversation_id: String(force) })
    assert.equal(row.state, 'done', wire)
    assert.doesNotMatch(wire, /private-thought|<.*DSML|<think/)
    const frames = events(wire)
    let args, name
    if (path === chat) {
      const calls = frames.flatMap(f => f.choices[0].delta.tool_calls || [])
      name = calls[0].function.name
      args = JSON.parse(calls.map(c => c.function.arguments).join(''))
      assert.equal(frames.at(-1).choices[0].finish_reason, 'tool_calls')
    } else if (path === 'responses') {
      const item = frames.at(-1).response.output[0]
      name = item.name
      args = JSON.parse(item.arguments)
    } else {
      name = frames[1].content_block.name
      args = JSON.parse(frames[2].delta.partial_json)
      assert.equal(frames.at(-2).delta.stop_reason, 'tool_use')
    }
    assert.equal(name, force ? 'forecast' : 'lookup')
    assert.deepEqual(args, force ? { city: 'A & "B" ｜｜DSML｜｜', days: 3, detail: false } : { q: 'ok' })
  }
  assert.equal(p.nativeSent.length, 0)
  assert.equal(p.requests.filter(r => r.open).length, 2)
})

test('text cannot select a tool, execute a command or recover a malformed or mis-typed DSML call', async () => {
  const cases = [
    [dsml(), {}], [dsml(), { tool_choice: 'none' }], [dsml(), { tools: [] }],
    ['example ' + dsml(), selected(chat)], [dsml('other'), selected(chat)],
    [dsml('run_shell'), selected(chat, { ...forecast, name: 'run_shell' })],
    [dsml().slice(0, -1), selected(chat)], [dsml().replace('>3<', '>true<'), selected(chat)],
    [dsml().replace('>3<', '>{<'), selected(chat)], [dsml() + dsml(), selected(chat)],
    [dsml().replace('days', '__proto__'), selected(chat)],
  ]
  const { p, send } = await boot(cases.map(([content]) => packet({ content }, 'stop') + end))
  for (const [i, [, opts]] of cases.entries()) {
    const { wire, row } = await send(chat, { ...contents(chat, forecast), ...opts, conversation_id: 'case-' + i })
    assert.equal(row.state, i < 3 ? 'done' : 'failed', wire)
    assert.doesNotMatch(wire, /"tool_calls"|"function_call"/)
  }
  assert.equal(p.nativeSent.length, 0)
  assert.equal(p.requests.filter(r => r.open).length, cases.length)
})

const native = (type, fields) => 'event: ' + type + '\n' + data({ type, ...fields })
const msgStart = native('message_start', { message: { role: 'assistant', content: [], id: 'm', usage: { input_tokens: 7 } } })
const msgDelta = (stop_reason, n = 4) => native('message_delta', { delta: { stop_reason }, usage: { output_tokens: n } })
const msgEnd = native('message_stop')
const nativeOpts = { model: 'claude-fixture' }
for (const stream of [true, false]) test('native Messages rejects abnormal, inconsistent and interrupted events, stream=' + stream, async () => {
  const bad = [msgDelta('aborted'), msgDelta('end_turn') + msgDelta('error'), msgDelta('tool_use'),
    'event: error\n' + data({ type: 'ping', msg: 'private' }) + msgDelta('end_turn'),
    native('content_block_start', { index: 0, content_block: { type: 'server_tool_use', name: 'command' } }) +
      native('content_block_stop', { index: 0 }) + msgDelta('end_turn'),
    native('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }) + msgDelta('end_turn') + native('content_block_stop', { index: 0 })]
  const replies = bad.map(text => ({ parts: [msgStart, text, msgEnd] }))
  replies.push({ parts: [msgStart + msgDelta('end_turn'), new Error('private')] })
  const { send, p } = await boot(replies)
  for (let i = 0; i <= bad.length; i++) {
    const { wire, row } = await send('messages', { ...nativeOpts, stream, conversation_id: 'native-' + i })
    assert.equal(row.state, 'failed', wire)
    assert.match(wire, /"type":"error"/)
    assert.doesNotMatch(wire, /message_stop|private|command|"stop_reason":"end_turn"/)
  }
  assert.equal(p.store.get('credit-daily').calls.total, 0)
})

test('native Messages uses cumulative credit once and applies only explicit stream quota to later requests', async () => {
  const { p, sent, send } = await boot([msgStart + native('message_delta', { delta: {}, usage: { output_tokens: 8 }, credit: 0.25 }) +
    msgDelta('end_turn', 4) + native('message_stop', { credit: 0.1 }), msgStart + native('error', { error: { code: '6004', message: 'private', reset_at: now / 1000 + 30 } })])
  const good = await send('messages', { ...nativeOpts, conversation_id: 'ok' })
  assert.equal(JSON.parse(good.wire).usage.output_tokens, 8)
  assert.equal(good.row.credits, 0.25)
  const bad = await send('messages', { ...nativeOpts, stream: true, conversation_id: 'bad' })
  assert.equal(bad.row.state, 'failed')
  assert.match(bad.wire, /6004/)
  assert.doesNotMatch(bad.wire, /private|message_stop/)
  assert.equal(sent.length, 2)
  assert.equal(p.store.get('routing-state').blocks[account.id + '|claude-fixture'].until, now + 30000)
  const ledger = p.store.get('credit-daily')
  assert.deepEqual([ledger.calls.total, ledger.total, ledger.tokens.total], [1, 0.25, 15])
})

for (const [path, model] of [...paths.map(path => [path, 'fixture']), ['messages', 'claude-fixture']]) {
  test(path + ' applies a stream 429 to the next request only, ' + model, async () => {
    const envelope = { type: 'error', error: { status: 429, code: '429', message: 'private', reset_at: now / 1000 + 70 } }
    const { send, sent, p } = await boot([(model === 'fixture' ? packet({ content: 'hi' }) : msgStart) + 'event: error\n' + data(envelope)])
    const reply = await send(path, { model, stream: true, conversation_id: 'limited' })
    assert.equal(reply.row.state, 'failed')
    assert.equal(reply.status, 200)
    assert.match(reply.wire, /429/)
    assert.doesNotMatch(reply.wire, /private|response.completed|message_stop|\[DONE\]/)
    const block = p.store.get('routing-state').blocks[account.id + '|*']
    assert.equal(block.reason, 'rate-limit')
    assert.equal(block.until, now + 70000)
    const blocked = await send(path, { model, conversation_id: 'new' })
    assert.equal(blocked.status, 429)
    assert.equal(sent.length, 1)
  })
}

for (const [path, model] of [[chat, 'fixture'], ['messages', 'claude-fixture']]) test('stream quota never replays to a free second account on ' + model, async () => {
  const another = makeAccount({ ...account, id: 'wb_other', uid: 'u-2002', access: 'fixture-access-2', refresh: 'fixture-refresh-2' })
  const error = data({ type: 'error', error: { code: 6004 } })
  const { p, send, sent } = await boot([error], { storage: storageWithAccounts([account, another]) })
  const result = await send(path, { stream: true, model })
  assert.equal(result.row.state, 'failed')
  assert.equal(sent.length, 1)
  assert.equal(p.requests.filter(r => r.open).length, 1)
  assert.equal(p.store.get('credit-daily').calls.total, 0)
  assert.deepEqual(Object.keys(p.store.get('routing-state').blocks), [result.row.accountId + '|' + model])
})

test('UTF-8 text, fragmented CRLF and multi-line SSE deliver one response with a separate usage tail', async () => {
  const utf8 = '\ufeff: heartbeat\r\nevent: message\r\ndata: {"choices":\r\ndata: [{"delta":{"content":"你好😀"}}]}\r\n\r\n' +
    packet({ content: '!' }, 'stop', { usage }).replace(/\n/g, '\r') + 'data: [DONE]'
  const parts = []
  const decoded = new TextDecoder()
  for (const byte of Buffer.from(utf8)) parts.push(decoded.decode(Uint8Array.of(byte), { stream: true }))
  const { send, p } = await boot([{ parts }])
  const { wire, row } = await send(chat, { stream: true, stream_options: { include_usage: true } })
  assert.equal(row.state, 'done', wire)
  const chunks = events(wire)
  assert.deepEqual(chunks.map(f => f.choices[0].delta.content), ['你好😀', '!', undefined])
  assert.equal(chunks.filter(f => f.usage).length, 1)
  assert.equal(chunks.at(-1).usage.total_tokens, 23)
  assert.ok(wire.endsWith(end))
  assert.equal(wire.indexOf('[DONE]'), wire.lastIndexOf('[DONE]'))
  assert.ok(p.writes.every(w => w.data.isWellFormed()))
})

for (const path of paths) test(path + ' withholds private tags, duplicate reasoning text and untrusted extra message fields', async () => {
  const reasoning = 'private-reasoning-hidden'
  const first = data({ choices: [{ delta: { reasoning, analysis: 'private-analysis' }, message: { content: 'private-extra' } }], private: 'private' })
  const { send, p } = await boot([{ parts: [first, packet({ content: reasoning.slice(0, 6) }), packet({ content: reasoning.slice(6) + ' <thi' }),
    packet({ content: 'nk>private-step</thi' }), packet({ content: 'nk>public answer' }, 'stop', { usage: { ...usage, debug: 'private' } }), end] }])
  const { row, wire } = await send(path, { stream: true })
  assert.equal(row.state, 'done', wire)
  assert.match(wire, /public answer/)
  assert.doesNotMatch(JSON.stringify([wire, p.logs, p.posted, p.store.get('forward-live')]), /private|<think/)
})

test('Responses uses a contiguous failure sequence for an error sharing the last read with a staged tool', async () => {
  const { send } = await boot([{ parts: [packet({ content: 'visible' }),
    packet({ tool_calls: [call(0, 'x', 'lookup', '{}')] }, 'tool_calls'), data({ error: { code: 11102, message: 'private' } })] }])
  const { wire } = await send('responses', { stream: true })
  const frames = events(wire)
  assert.deepEqual(frames.map(f => f.sequence_number), frames.map((_, i) => i))
  const result = frames.at(-1)
  assert.equal(result.type, 'response.failed')
  assert.equal(result.response.error.code, '11102')
  assert.doesNotMatch(wire, /private|lookup|completed|arguments.done/)
})

for (const include of [true, false, undefined]) test('repeated usage is billed once even with include_usage=' + include, async () => {
  const { send, sent, p } = await boot([{ parts: [packet({ content: 'ok' }, 'stop', { usage }), usageTail] }])
  const { wire } = await send(chat, { stream: true, stream_options: { include_usage: include } })
  assert.equal(sent[0].stream_options.include_usage, true)
  const chunks = events(wire)
  assert.equal(chunks.filter(c => c.usage).length, include === false ? 0 : 1)
  assert.equal(chunks[0].choices[0].delta.content, 'ok')
  assert.equal(chunks[0].choices[0].finish_reason, 'stop')
  if (include !== false) assert.equal(chunks.at(-1).usage.total_tokens, 23)
  const ledger = p.store.get('credit-daily')
  assert.deepEqual([ledger.calls.total, ledger.tokens.total, ledger.total], [1, 23, 0.75])
})

test('a missing index follows the previous tool and blank names preserve the announced function and escaped arguments', async () => {
  const first = packet({ tool_calls: [call(0, 'a', 'lookup', '{}'), call(1, 'b', 'lookup', '{"q":"')] })
  const second = packet({ tool_calls: [{ function: { name: '', arguments: 'a\\\\b"}' } }] }, 'tool_calls')
  const { send } = await boot([first + second + end])
  const { wire, row } = await send(chat, { stream: true })
  assert.equal(row.state, 'done')
  const chunks = events(wire)
  assert.deepEqual(chunks[1].choices[0].delta.tool_calls, [{ index: 1, function: { arguments: 'a\\\\b"}' } }])
  assert.equal(chunks[0].choices[0].delta.tool_calls[1].function.name, 'lookup')
})

test('remote schema references and unsupported request shapes never open a model connection', async () => {
  const { send, sent } = await boot([])
  for (const path of paths) {
    const external = { name: 'lookup', parameters: { type: 'object', properties: { arg: { $ref: 'https://example.invalid/remote' } } } }
    assert.equal((await send(path, contents(path, external))).status, 400)
  }
  assert.equal((await send(chat, { n: 2 })).status, 400)
  assert.equal((await send(chat, { stream_options: { include_usage: 'true' } })).status, 400)
  assert.equal((await send('responses', { parallel_tool_calls: 'true' })).status, 400)
  assert.equal(sent.length, 0)
})

for (const path of paths) test(path + ' accepts ID-only starts and unindexed continuations when a name is a declared prefix', async () => {
  const first = packet({ tool_calls: [{ index: 1, type: 'function', id: 'frag' }] })
  const next = packet({ tool_calls: [{ function: { name: 'look', arguments: '' } }] })
  const last = packet({ tool_calls: [{ function: { name: 'up', arguments: '{"q":"ok"}' } }] }, 'stop')
  const trailer = packet({ content: null, tool_calls: [], function_call: { name: '', arguments: '' } }, null, { usage })
  const { send } = await boot([{ parts: [first, next, last, trailer, end] }])
  const prefix = { ...tool, name: 'look' }
  const tools = [...contents(path).tools, ...contents(path, prefix).tools]
  const { wire, row } = await send(path, { stream: true, tools })
  assert.equal(row.state, 'done', wire)
  assert.equal(row.usage.total_tokens, 23)
  assert.match(wire, /"name":"lookup"/)
  assert.doesNotMatch(wire, /"name":"look"/)
  if (path === 'messages') assert.match(wire, /"stop_reason":"tool_use"/)
})
