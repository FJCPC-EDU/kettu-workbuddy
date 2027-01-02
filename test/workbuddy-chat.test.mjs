import assert from 'node:assert/strict'
import test from 'node:test'
import { apiResponse, loadPlugin, makeAccount, storageWithAccounts } from './helpers.mjs'

const now = Date.parse('2026-12-30T08:00:00+08:00')
const model = 'claude-fixture'
const pair = ['A', 'B'].map(letter => makeAccount({ id: 'account-' + letter, uid: 'fixture-principal-' + letter,
  name: 'same display name', access: 'synthetic-access-' + letter, refresh: 'synthetic-refresh-' + letter,
  expires: now + 7200000, loginAt: now - 60000, credits: { total: 80, at: now } }))
const packet = (delta, finish_reason) => 'data: ' + JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] }) + '\n\n'
const done = 'data: [DONE]\n\n'
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='
const inline = 'data:image/png;base64,' + png
const user = content => ({ role: 'user', content })
const assistant = content => ({ role: 'assistant', content })
const request = async (p, id, path, body) => (await p.emit('network.request', { id, method: 'POST', path, body: JSON.stringify({ model, stream: false, ...body }) }))[0]
const wire = (p, id) => p.writes.filter(w => w.handle === id).map(w => w.data).join('')
async function delivered(p, id) {
  await p.waitFor(() => p.finishes.some(f => f.handle === id))
  await p.waitFor(() => p.store.get('forward-live')?.every(row => row.state !== 'running'))
  return wire(p, id)
}
function messagesText(text) {
  return [
    { type: 'message_start', message: { id: 'msg_one', model, role: 'assistant', usage: { input_tokens: 5 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 3 } },
    { type: 'message_stop' },
  ].map(ev => 'event: ' + ev.type + '\ndata: ' + JSON.stringify(ev) + '\n\n').join('')
}

async function boot({ storage = storageWithAccounts(pair), at = now, wait, output, fetch, providers = false } = {}) {
  const sent = []
  const p = loadPlugin({ storage, now: at, prefs: { registerProviders: providers }, timeoutCap: 500,
    fetch: fetch || (async () => apiResponse({ agents: [{ name: 'workbuddy', models: [model] }], models: [{ id: model, supportsImages: true, supportsToolCall: true }] })),
    open: async (url, init) => {
      const body = JSON.parse(init.body), headers = init.headers
      const text = 'private-reply-' + headers['X-User-Id'].slice(-1)
      const data = output ? output(body, sent.length) : url.endsWith('/messages') ? messagesText(text) : packet({ content: text }, 'stop') + done
      sent.push({ url, headers, body, data })
      return { status: 200, handle: 'reply-' + (sent.length - 1) }
    },
    read: async handle => {
      const index = Number(handle.split('-')[1])
      if (wait && index < 2) await wait
      return { data: sent[index].data, done: true }
    },
  })
  await p.settle()
  return Object.assign(p, { sent })
}

for (const path of ['/v1/cn/chat/completions/', '/v1/responses', '/v1/messages']) {
  test(path + ' spreads simultaneous sessions and preserves ownership across interleaved follow-ups and restart', async () => {
    let release
    const wait = new Promise(resolve => { release = resolve })
    const p = await boot({ wait })
    const ask = (instance, label, turn) => {
      const history = [user('private-same-first-prompt')]
      if (turn) history.push(assistant('private-previous-' + label), user('follow-up-' + turn))
      return request(instance, label + turn, path, { conversation_id: 'private-id-' + label, stream: label === 'B',
        ...(path === '/v1/responses' ? { input: history } : { messages: history, max_tokens: 128 }) })
    }
    const first = await Promise.all([ask(p, 'A', 0), ask(p, 'B', 0)])
    assert.deepEqual(first.map(r => r.status), [200, 200])
    const owners = p.sent.map(r => r.headers['X-User-Id'])
    assert.deepEqual(owners, pair.map(a => a.uid))
    assert.equal(p.finishes.length, 0)
    assert.notEqual(p.sent[0].headers['X-Conversation-ID'], p.sent[1].headers['X-Conversation-ID'])
    release()
    await Promise.all([delivered(p, 'A0'), delivered(p, 'B0')])
    assert.match(wire(p, 'A0'), /private-reply-A/)
    assert.match(wire(p, 'B0'), /private-reply-B/)
    assert.equal((await ask(p, 'B', 1)).status, 200)
    await delivered(p, 'B1')
    assert.equal((await ask(p, 'A', 1)).status, 200)
    await delivered(p, 'A1')
    assert.deepEqual(p.sent.slice(-2).map(r => r.headers['X-User-Id']), [owners[1], owners[0]])
    assert.deepEqual(p.store.get('forward-live').slice(0, 2).map(r => r.routing.reason), ['same-session', 'same-session'])
    const restart = await boot({ storage: Object.fromEntries(p.store), at: now + 1000 })
    assert.equal((await ask(restart, 'B', 2)).status, 200)
    await delivered(restart, 'B2')
    assert.equal(restart.sent[0].headers['X-Conversation-ID'], p.sent[1].headers['X-Conversation-ID'])
    assert.equal(restart.sent[0].headers['X-User-Id'], owners[1])
    assert.equal(restart.store.get('forward-live')[0].routing.reason, 'same-session')
    for (const r of [...p.sent, ...restart.sent]) {
      const account = pair.find(a => a.uid === r.headers['X-User-Id'])
      assert.equal(r.headers.Authorization, 'Bearer ' + account.access)
      assert.equal(r.body.conversation_id, undefined)
    }
    const before = restart.sent.length
    restart.store.set('account:' + pair[1].id, { ...pair[1], credits: { total: 19, at: now + 1000 } })
    assert.equal((await ask(restart, 'B', 3)).status, 409)
    assert.equal(restart.sent.length, before, 'the other login never receives the history')
    assert.doesNotMatch(JSON.stringify([p.store.get('workbuddy-chat-owners'), p.posted, p.logs, p.store.get('forward-live')]), /private-|fixture-principal-|synthetic-access-/)
  })
}

const tool = { type: 'function', function: { name: 'lookup.file', parameters: { type: 'object' } } }
const first = [user([{ type: 'text', text: 'private-image' }, { type: 'image_url', image_url: { url: inline, detail: 'high' } }])]
const call = (index, name, args) => ({ index, id: 'call-' + index, type: 'function', function: { name, arguments: args } })

for (const stream of [false, true]) test('caller function aliases, indexed arguments and inline tool results round-trip, stream=' + stream, async () => {
  const p = await boot({ output: (body, index) => {
    if (index) return packet({ content: 'okay' }, 'stop') + done
    const name = body.tools[0].function.name
    return packet({ tool_calls: [call(0, name, '{"n":'), call(1, name, '{"n":')] }) +
      packet({ tool_calls: [{ index: 1, function: { arguments: '2}' } }, { index: 0, function: { arguments: '1}' } }] }, 'tool_calls') + done
  } })
  const send = (id, messages) => request(p, id, '/v1/chat/completions', { conversation_id: 'private-thread', stream,
    tools: [tool], tool_choice: { type: 'function', function: { name: tool.function.name } }, messages })
  assert.equal((await send('one', first)).status, 200)
  const answer = await delivered(p, 'one')
  assert.deepEqual(p.sent[0].body.messages.at(-1), first[0])
  const sentName = p.sent[0].body.tools[0].function.name
  assert.notEqual(sentName, tool.function.name)
  assert.equal(p.sent[0].body.tool_choice, sentName)
  let calls
  if (stream) {
    const packets = answer.split('\n\n').filter(x => x.startsWith('data: {')).map(x => JSON.parse(x.slice(6)))
    calls = packets[0].choices[0].delta.tool_calls
    for (const part of packets[1].choices[0].delta.tool_calls) calls[part.index].function.arguments += part.function.arguments
    assert.match(answer, /\[DONE\]/)
  } else calls = JSON.parse(answer).choices[0].message.tool_calls
  assert.deepEqual(calls.map(c => [c.id, c.function.name, JSON.parse(c.function.arguments).n]), [
    ['call-0', tool.function.name, 1], ['call-1', tool.function.name, 2],
  ])
  const results = [{ role: 'tool', tool_call_id: 'call-1', content: [{ type: 'image_url', image_url: { url: inline } }] },
    { role: 'tool', tool_call_id: 'call-0', content: 'private-result' }]
  const messages = [...first, { role: 'assistant', content: null, tool_calls: calls }, ...results]
  assert.equal((await request(p, 'two', '/v1/chat/completions', { conversation_id: 'private-thread', tools: [tool], messages, stream })).status, 200)
  await delivered(p, 'two')
  assert.equal(p.sent[1].body.messages.at(-3).tool_calls[0].function.name, sentName)
  assert.deepEqual(p.sent[1].body.messages.slice(-2), results)
  for (const key of ['X-User-Id', 'X-Conversation-ID', 'X-Conversation-Request-ID']) assert.equal(p.sent[1].headers[key], p.sent[0].headers[key])
  assert.equal(p.store.get('forward-live')[0].routing.reason, 'same-turn')
  assert.doesNotMatch(JSON.stringify([p.posted, p.logs, p.store.get('forward-live'), p.store.get('workbuddy-chat-owners')]), /private-|iVBORw/)
})

test('Responses and Messages preserve inline images inside matching function outputs', async () => {
  const p = await boot()
  const image = { type: 'input_image', image_url: inline, detail: 'high' }
  const response = await request(p, 'responses', '/v1/responses', { tools: [tool], input: [user([image]),
    { type: 'function_call', call_id: 'r', name: 'lookup.file', arguments: '{}' },
    { type: 'function_call_output', call_id: 'r', output: [image, { type: 'input_text', text: 'read me' }] },
  ] })
  assert.equal(response.status, 200)
  await delivered(p, 'responses')
  assert.equal(p.sent[0].body.messages.at(-1).content[0].image_url.url, inline)
  assert.equal(p.sent[0].body.messages.at(-1).content[1].text, 'read me')
  assert.equal(p.sent[0].body.messages.at(-1).tool_call_id, 'r')
  const block = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: png } }
  const messages = [user([block]), assistant([{ type: 'tool_use', id: 'r', name: 'read', input: {} }]),
    user([{ type: 'tool_result', tool_use_id: 'r', content: [block] }])]
  const result = await request(p, 'messages', '/v1/messages', { messages, max_tokens: 128, tools: [{ name: 'read', input_schema: { type: 'object' } }] })
  assert.equal(result.status, 200)
  await delivered(p, 'messages')
  assert.deepEqual(p.sent[1].body.messages, messages)
})

test('invalid images, mismatched results and duplicate call IDs stop before any request', async () => {
  const p = await boot()
  const history = { role: 'assistant', content: null, tool_calls: [call(0, 'lookup.file', '{}')] }
  const invalid = [
    [user([{ type: 'image_url', image_url: { url: 'file:///example.png' } }])],
    [user([{ type: 'input_image', image_url: 'https://example.invalid/p.png' }])],
    [user([{ type: 'input_image', image_url: 'data:image/png;base64,??==' }])],
    [user('question'), history, { role: 'tool', tool_call_id: 'wrong', content: 'mismatch' }],
    [user('question'), history, user('no results')],
    [user('question'), { ...history, tool_calls: [...history.tool_calls, ...history.tool_calls] }],
  ]
  for (const [i, messages] of invalid.entries()) {
    const answer = await request(p, 'invalid' + i, '/v1/chat/completions', { messages })
    assert.equal(answer.status, 400)
  }
  assert.equal(p.requests.length, 0)
})

test('per-account catalogues expose the union and route images and tools to an enabled model', async () => {
  const p = await boot({ providers: true, fetch: async (_, init) => {
    const enabled = init.headers['X-User-Id'] === pair[1].uid
    const id = enabled ? 'second-only' : 'first-only'
    return apiResponse({ agents: [{ name: 'workbuddy', models: ['obsolete'] }, { name: 'cli', models: [model, id] }],
      models: [{ id: model, supportsImages: enabled, supportsToolCall: enabled }, { id }] })
  } })
  assert.deepEqual(p.providers.get('cn').models.map(m => m.id), [model, 'first-only', 'second-only'])
  const [res] = await p.emit('network.request', { id: 'models', method: 'GET', path: '/v1/cn/models' })
  const row = JSON.parse(res.body).data.find(m => m.id === model)
  assert.deepEqual(row.capabilities, ['chat', 'images', 'tools'])
  const req = await request(p, 'rich', '/v1/chat/completions', { messages: first, tools: [tool] })
  assert.equal(req.status, 200)
  await delivered(p, 'rich')
  assert.equal(p.sent.length, 1)
  assert.equal(p.sent[0].headers['X-User-Id'], pair[1].uid)
})

for (const [name, calls] of [
  ['undeclared name', [call(0, 'not_declared', '{}')]],
  ['bad arguments', [call(0, 'read', '{')]],
  ['duplicate id', [call(0, 'read', '{}'), { ...call(1, 'read', '{}'), id: 'call-0' }]],
]) test('invalid tool output never completes a turn: ' + name, async () => {
  const p = await boot({ output: () => packet({ tool_calls: calls }, 'tool_calls') + done })
  const r = await request(p, 'bad', '/v1/chat/completions', { messages: first, stream: true, tools: [{ type: 'function', function: { name: 'read' } }] })
  assert.equal(r.status, 200)
  const answer = await delivered(p, 'bad')
  assert.match(answer, /"error"/)
  assert.doesNotMatch(answer, /\[DONE\]|tool_calls/)
  assert.equal(p.store.get('forward-live')[0].state, 'failed')
  assert.equal(p.store.get('workbuddy-chat-owners').sessions.length, 0)
})

function messagesTool(args, name = 'read') {
  return [
    { type: 'message_start', message: { id: 'reply', model, role: 'assistant', usage: { input_tokens: 3 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'tool-one', name, input: {} } },
    { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: args } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 2 } },
    { type: 'message_stop' },
  ].map(ev => 'event: ' + ev.type + '\ndata: ' + JSON.stringify(ev) + '\n\n').join('')
}

for (const stream of [false, true]) {
  for (const [name, args, ok] of [['read', '{"n":1}', true], ['read', '{', false], ['other', '{}', false]]) {
    test('native Messages checks the declared function and complete input before delivery ' + [stream, name, args], async () => {
      const p = await boot({ output: () => messagesTool(args, name) })
      const result = await request(p, 'native', '/v1/cn/messages', { messages: [user('hello')], stream, max_tokens: 100,
        tools: [{ name: 'read', input_schema: { type: 'object' } }], tool_choice: { type: 'tool', name: 'read' } })
      assert.equal(result.status, 200)
      const answer = await delivered(p, 'native')
      assert.deepEqual(p.sent[0].body.tool_choice, { type: 'tool', name: 'read' })
      const row = p.store.get('forward-live')[0]
      assert.equal(row.state, ok ? 'done' : 'failed')
      assert.equal(row.status, 200)
      if (!ok) {
        assert.match(answer, /"error"/)
        assert.doesNotMatch(answer, /tool-one|message_stop/)
      } else if (stream) assert.match(answer, /tool-one[\s\S]*input_json_delta[\s\S]*message_stop/)
      else assert.deepEqual(JSON.parse(answer).content, [{ type: 'tool_use', id: 'tool-one', name, input: { n: 1 } }])
    })
  }

  test('domestic Messages adapter accepts parallel tool results with inline pictures, stream=' + stream, async () => {
    const p = await boot({ fetch: async () => apiResponse({ agents: [{ name: 'workbuddy', models: ['model-other'] }],
      models: [{ id: 'model-other', supportsImages: true, supportsToolCall: true }] }), output: (body, i) => {
      if (i) return packet({ content: 'received' }, 'stop') + done
      const name = body.tools[0].function.name
      return packet({ tool_calls: [call(0, name, '{"a":'), call(1, name, '{"b":')] }) + packet({ tool_calls: [
        { index: 1, function: { arguments: '2}' } }, { index: 0, function: { arguments: '1}' } },
      ] }, 'tool_calls') + done
    } })
    const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: png } }
    const messages = [user([image])]
    const body = { model: 'model-other', conversation_id: 'private-thread', stream, messages, max_tokens: 300,
      tools: [{ name: 'read.file', input_schema: { type: 'object' } }], tool_choice: { type: 'any' } }
    assert.equal((await request(p, 'ask', '/v1/cn/messages', body)).status, 200)
    const wire = await delivered(p, 'ask')
    assert.equal(p.sent[0].url, 'https://copilot.tencent.com/v2/chat/completions')
    assert.equal(p.sent[0].body.messages.at(-1).content[0].image_url.url, inline)
    assert.equal(p.sent[0].body.tool_choice, 'required')
    const tools = [{ type: 'tool_use', id: 'call-0', name: 'read.file', input: { a: 1 } },
      { type: 'tool_use', id: 'call-1', name: 'read.file', input: { b: 2 } }]
    if (stream) {
      const frames = wire.split('\n').filter(s => s.startsWith('data: ')).map(s => JSON.parse(s.slice(6)))
      assert.equal(frames[0].type, 'message_start')
      assert.equal(frames.at(-1).type, 'message_stop')
      for (const [index, tool] of tools.entries()) {
        const group = frames.filter(f => f.index === index)
        assert.deepEqual(group.map(f => f.type), ['content_block_start', 'content_block_delta', 'content_block_stop'])
        assert.deepEqual({ ...group[0].content_block, input: JSON.parse(group[1].delta.partial_json) }, tool)
      }
    } else assert.deepEqual(JSON.parse(wire).content, tools)
    messages.push(assistant(tools), user([{ type: 'tool_result', tool_use_id: 'call-1', content: [image] },
      { type: 'tool_result', tool_use_id: 'call-0', content: 'private-result' }]))
    assert.equal((await request(p, 'follow', '/v1/messages', { ...body, tool_choice: { type: 'none' } })).status, 200)
    assert.match(await delivered(p, 'follow'), /received/)
    assert.deepEqual(p.sent[1].body.messages.slice(-2).map(m => m.tool_call_id), ['call-1', 'call-0'])
    assert.equal(p.sent[1].headers['X-User-Id'], p.sent[0].headers['X-User-Id'])
    assert.doesNotMatch(JSON.stringify([p.posted, p.logs, p.store.get('forward-live')]), /iVBORw|private-/)
  })
}

for (const path of ['/v1/cn/chat/completions', '/v1/cn/responses', '/v1/cn/messages']) {
  test(path + ' uses JSON by default and rejects a path and model site conflict', async () => {
    const p = await boot()
    const body = path.endsWith('responses') ? { input: 'hello' } : { messages: [user('hello')], max_tokens: 30 }
    const send = async (id, model) => (await p.emit('network.request', { id, path, method: 'POST', body: JSON.stringify({ model, ...body }) }))[0]
    assert.equal((await send('invalid', 'workbuddy-ai:' + model)).status, 400)
    assert.deepEqual(p.sent, [])
    const answer = await send('json', model)
    assert.equal(answer.status, 200)
    assert.equal(answer.headers['content-type'], 'application/json')
    assert.ok(JSON.parse(await delivered(p, 'json')))
    assert.equal(p.sent.length, 1)
  })
  test(path + ' bounds slow incoming bodies and closes late parts without sending a turn', async () => {
    let release
    const p = loadPlugin({ now, timeoutCap: 35, storage: storageWithAccounts(pair), prefs: { registerProviders: false },
      read: () => new Promise(resolve => { release = resolve }) })
    await p.settle()
    const [r] = await p.emit('network.request', { id: 'timeout', from: '127.0.0.1', path, method: 'POST', bodyHandle: 'input' })
    assert.equal(r.status, 504)
    assert.ok(p.closed.includes('input'))
    release({ done: true, data: JSON.stringify({ model, input: 'q', messages: [user('q')] }) })
    await p.settle()
    assert.equal(p.requests.length, 0)
    assert.equal(p.store.get('forward-live')[0].state, 'failed')
  })
}

test('truncated Chat after finish_reason does not emit a success terminator or count usage', async () => {
  const p = await boot({ output: () => packet({ content: 'partial' }, 'stop') })
  assert.equal((await request(p, 'eof', '/v1/chat/completions', { stream: true, messages: [user('hi')] })).status, 200)
  const answer = await delivered(p, 'eof')
  assert.match(answer, /EOF/)
  assert.doesNotMatch(answer, /\[DONE\]|finish_reason/)
  assert.equal(p.store.get('forward-live')[0].state, 'failed')
  assert.equal((await p.sendFromPanel({ type: 'usage.poll' }, m => m.type === 'usage')).live.done, 0)
})
