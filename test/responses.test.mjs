import assert from 'node:assert/strict'
import test from 'node:test'
import { loadPlugin, apiResponse, makeAccount, storageWithAccounts } from './helpers.mjs'

const option = { type: 'function', name: 'fixture_lookup', parameters: { type: 'object', properties: {} } }
const packet = (delta, finish_reason) => 'data: ' + JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] }) + '\n\n'
const call = (index, id, name, args) => ({ index, ...(id ? { id, type: 'function' } : {}), function: { name, arguments: args } })
const gate = () => { let release; const promise = new Promise((r) => { release = r }); return { promise, release } }
async function boot(opts) {
  const p = loadPlugin({ storage: storageWithAccounts([makeAccount()]), prefs: { registerProviders: false }, fetch: async () => apiResponse({}), timeoutCap: 30, ...opts })
  await p.settle()
  return p
}
const send = async (p, id, body = {}) => (await p.emit('network.request', { id, method: 'POST', path: '/v1/responses', body: JSON.stringify({ model: 'fixture-model', input: 'Fixture prompt', tools: [option], ...body }) }))[0]
const replyText = (p, id) => p.writes.filter((w) => w.handle === id).map((w) => w.data).join('')
const events = (text) => text.split('\n\n').filter(Boolean).flatMap((frame) => {
  const line = frame.split('\n').find((l) => l.startsWith('data: '))
  return line ? [JSON.parse(line.slice(6))] : []
})
const final = async (p, id) => { await p.waitFor(() => p.finishes.some((f) => f.handle === id)); assert.equal(p.finishes.filter((f) => f.handle === id).length, 1); return replyText(p, id) }

test('Responses pairs history by call_id and returns a function-only answer without an empty text item', async () => {
  const transcript = packet({ tool_calls: [call(0, 'call_next', 'fixture_lookup', '{"option":1}')] }, 'tool_calls') + 'data: [DONE]\n\n'
  let upstream
  const p = await boot({ open: async (_, init) => { upstream = JSON.parse(init.body); return { status: 200, handle: 'fixture-response' } }, read: async () => ({ data: transcript, done: true }) })
  const [a, b] = ['call_first', 'call_second']
  const request = await send(p, 'fixture-history', { input: [
    { type: 'message', role: 'user', content: 'Find fixtures' },
    { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Checking.' }] },
    ...[a, b].map((call_id) => ({ type: 'function_call', id: 'item_' + call_id, call_id, name: 'fixture_lookup', arguments: '{}' })),
    { type: 'function_call_output', call_id: b, output: 'result B' }, { type: 'function_call_output', call_id: a, output: 'result A' },
  ] })
  assert.equal(request.headers['content-type'], 'application/json')
  assert.deepEqual(upstream.messages.slice(1).map((m) => [m.role, m.tool_calls?.map((c) => c.id) || m.tool_call_id, m.content]), [
    ['user', undefined, 'Find fixtures'], ['assistant', [a, b], 'Checking.'], ['tool', b, 'result B'], ['tool', a, 'result A'],
  ])
  const response = JSON.parse(await final(p, 'fixture-history'))
  assert.equal(response.status, 'completed')
  assert.equal(response.output_text, '')
  assert.equal(response.output.length, 1)
  assert.deepEqual({ ...response.output[0], id: undefined }, { id: undefined, type: 'function_call', call_id: 'call_next', name: 'fixture_lookup', arguments: '{"option":1}', status: 'completed' })
})

test('Responses streams mixed text and interleaved function arguments before upstream EOF', async () => {
  const held = gate(), rest = gate()
  let reads = 0
  const firstPacket = packet({ content: 'Checking ' }) + packet({ tool_calls: [call(0, 'call_a', 'fixture_lookup', '{"n":'), call(1, 'call_b', 'fixture_lookup', '{"s":"')] })
  const lastPacket = packet({ content: 'now.', tool_calls: [call(1, undefined, undefined, 'two"}'), call(0, undefined, undefined, '7}')] }, 'tool_calls') + 'data: [DONE]\n\n'
  const p = await boot({ open: async () => ({ status: 200, handle: 'fixture-mixed' }), read: async () => ++reads === 1 ? { data: firstPacket.slice(0, -8), done: false } : reads === 2 ? await held.promise : await rest.promise })
  const answer = await send(p, 'fixture-live', { stream: true })
  assert.equal(answer.status, 200)
  assert.equal(answer.headers['content-type'], 'text/event-stream')
  assert.equal(answer.more, true)
  held.release({ data: firstPacket.slice(-8), done: false })
  await p.waitFor(() => replyText(p, 'fixture-live').includes('response.function_call_arguments.delta'))
  assert.equal(p.finishes.length, 0, 'the stream emits deltas before upstream EOF')
  rest.release({ data: lastPacket, done: true })
  const ev = events(await final(p, 'fixture-live'))
  assert.deepEqual(ev.map((e) => e.sequence_number), ev.map((_, i) => i))
  const completed = ev.filter((e) => e.type === 'response.completed')
  assert.equal(completed.length, 1)
  assert.deepEqual(completed[0].response.output.map((i) => i.type), ['message', 'function_call', 'function_call'])
  assert.equal(completed[0].response.output_text, 'Checking now.')
  for (const [index, id, args] of [[1, 'call_a', '{"n":7}'], [2, 'call_b', '{"s":"two"}']]) {
    const item = completed[0].response.output[index]
    assert.equal(item.call_id, id)
    assert.equal(item.arguments, args)
    const deltas = ev.filter((e) => e.type === 'response.function_call_arguments.delta' && e.output_index === index)
    assert.equal(deltas.length, 2)
    assert.ok(deltas.every((e) => e.item_id === item.id))
    assert.equal(deltas.map((e) => e.delta).join(''), args)
    assert.ok(ev.some((e) => e.type === 'response.function_call_arguments.done' && e.item_id === item.id && e.arguments === args))
  }
})

test('Responses announces indexed items before an SDK-style accumulator consumes their events', async () => {
  const id = 'fixture-indexed-items'
  const transcript = packet({ tool_calls: [call(0, 'call_late_args', option.name)] })
    + packet({ content: 'Looking up fixtures.' })
    + packet({ tool_calls: [call(0, undefined, undefined, '{"n":1}')] })
    + packet({ tool_calls: [call(1, 'call_empty_args', option.name, '{}')] }, 'tool_calls') + 'data: [DONE]\n\n'
  const p = await boot({ open: async () => ({ status: 200, handle: 'fixture-indexed-upstream' }), read: async () => ({ data: transcript, done: true }) })
  assert.equal((await send(p, id, { stream: true })).status, 200)
  const output = []
  let completed
  for (const e of events(await final(p, id))) {
    const index = e.output_index
    if (e.type === 'response.output_item.added') {
      assert.equal(index, output.length)
      output.push(e.item)
    } else if (index !== undefined) {
      const item = output[index]
      assert.ok(item, 'no event references an unannounced item')
      assert.equal(item.id, e.item_id || e.item.id)
      if (e.type === 'response.content_part.added') item.content.push(e.part)
      if (e.type === 'response.output_text.delta') item.content[e.content_index].text += e.delta
      if (e.type === 'response.function_call_arguments.delta') item.arguments += e.delta
      if (e.type === 'response.output_item.done') {
        item.status = e.item.status
        assert.deepEqual(item, e.item)
      }
    }
    if (e.type === 'response.completed') completed = e.response
  }
  assert.equal(output.length, 3)
  assert.equal(completed.output_text, 'Looking up fixtures.')
  assert.deepEqual(output.filter((item) => item.type === 'function_call').map((item) => [item.call_id, item.arguments]), [['call_late_args', '{"n":1}'], ['call_empty_args', '{}']])
  assert.deepEqual(output, completed.output)
})

test('Responses rejects unsupported content, tools, missing or orphaned function results before calling upstream', async () => {
  const p = await boot({ open: async () => { assert.fail('invalid input must not open an upstream request') } })
  const inputs = [
    { tools: [{ type: 'file_search' }] },
    { input: [{ type: 'unknown', role: 'user', content: 'not a message' }] },
    { input: [{ type: 'message', role: 'user', content: [{ type: 'input_file', file_id: 'unused-fixture' }] }] },
    { input: [{ type: 'function_call_output', id: 'call_wrong', call_id: 'call_absent', output: 'orphan' }] },
    { input: [{ type: 'function_call', call_id: 'call_missing_output', name: 'fixture_lookup', arguments: '{}' }] },
  ]
  for (const [i, input] of inputs.entries()) assert.equal((await send(p, 'fixture-invalid-' + i, input)).status, 400)
  assert.equal(p.requests.filter((r) => r.open).length, 0)
})

for (const stream of [true, false]) {
  test(`Responses can replay its own tool-first output, stream=${stream}`, async () => {
    const transcript = packet({ tool_calls: [call(0, 'call_fixture_a', option.name, '{}')] })
      + packet({ content: 'Checking fixtures.' })
      + packet({ tool_calls: [call(1, 'call_fixture_b', option.name, '{"n":2}')] }, 'tool_calls') + 'data: [DONE]\n\n'
    const payloads = []
    const p = await boot({
      open: async (_, init) => { payloads.push(JSON.parse(init.body)); return { status: 200, handle: 'fixture-tool-first-' + payloads.length } },
      read: async (h) => ({ data: h.endsWith('-1') ? transcript : packet({ content: 'Finished.' }, 'stop') + 'data: [DONE]\n\n', done: true }),
    })
    const out = (wire) => stream ? events(wire).at(-1).response : JSON.parse(wire)
    const id = 'fixture-tool-first'
    assert.equal((await send(p, id, { stream })).status, 200)
    const { output } = out(await final(p, id))
    assert.deepEqual(output.map((i) => i.type), ['function_call', 'message', 'function_call'])
    const [a, b] = output.filter((i) => i.type === 'function_call').map((i) => i.call_id)
    const result = (call_id) => ({ type: 'function_call_output', call_id, output: 'result ' + call_id })
    const history = ['Fixture prompt', ...output, result(b)]
    for (const [i, next] of [[], ['Next user turn'], [{ type: 'message', role: 'assistant', content: 'Another assistant message' }]].entries()) {
      const bad = await send(p, 'fixture-missing-' + i, { stream, input: [...history, ...next] })
      assert.equal(bad.status, 400)
      assert.match(JSON.parse(bad.body).error.message, /pending/)
    }
    assert.equal(payloads.length, 1)
    const replay = 'fixture-replay'
    assert.equal((await send(p, replay, { stream, input: [...history, result(a), 'Next user turn'] })).status, 200)
    assert.equal(out(await final(p, replay)).output_text, 'Finished.')
    assert.deepEqual(payloads[1].messages.slice(-4).map((m) => [m.role, m.tool_calls?.map((c) => c.id) || m.tool_call_id, m.content]), [
      ['assistant', [a, b], 'Checking fixtures.'], ['tool', b, 'result ' + b], ['tool', a, 'result ' + a], ['user', undefined, 'Next user turn'],
    ])
  })

  test(`Responses rejects undeclared and unsupported tool_choice before upstream, stream=${stream}`, async () => {
    const p = await boot({ open: async () => { assert.fail('unsupported choice must not reach upstream') } })
    for (const [i, tool_choice] of [
      { type: 'function', name: 'missing_function' }, { type: 'function', function: { name: option.name } },
      { type: 'allowed_tools', mode: 'required', tools: [option] }, 'sometimes',
    ].entries()) {
      const answer = await send(p, 'fixture-choice-invalid-' + i, { stream, tool_choice })
      assert.equal(answer.status, 400)
      assert.match(answer.body, /tool_choice/)
    }
    assert.equal(p.requests.filter((r) => r.open).length, 0)
  })

  for (const tool_choice of ['auto', 'none', 'required']) test(`Responses preserves ${tool_choice} through renewal, stream=${stream}`, async () => {
    const payloads = []
    const p = await boot({
      fetch: async (url) => url.includes('/auth/token/refresh') ? apiResponse({ accessToken: 'fixture-new-access', refreshToken: 'fixture-new-refresh', expiresIn: 3600 }) : apiResponse({}),
      open: async (_, init) => {
        payloads.push(JSON.parse(init.body))
        return payloads.length === 1
          ? { status: 401, headers: { 'www-authenticate': 'Bearer error="invalid_token"' }, handle: 'fixture-refusal' }
          : { status: 200, handle: 'fixture-retry' }
      },
      read: async (h) => ({ data: h === 'fixture-refusal' ? 'invalid_token' : packet({ content: 'Fixture result',
        ...(tool_choice === 'required' ? { tool_calls: [call(0, 'required_call', option.name, '{}')] } : {}),
      }, tool_choice === 'required' ? 'tool_calls' : 'stop') + 'data: [DONE]\n\n', done: true }),
    })
    assert.equal((await send(p, 'fixture-refusal', { stream, tool_choice })).status, 401)
    assert.equal(payloads.length, 1, 'an unauthorized response must not replay the prompt')
    const id = 'fixture-choice-retry'
    const answer = await send(p, id, { stream, tool_choice })
    assert.equal(answer.status, 200)
    const wire = await final(p, id)
    assert.equal(stream ? events(wire).at(-1).response.output_text : JSON.parse(wire).output_text, 'Fixture result')
    assert.equal(payloads.length, 2)
    for (const payload of payloads) {
      assert.equal(payload.tool_choice, tool_choice)
      assert.equal(payload.tools[0].function.name, option.name)
    }
  })

  for (const result of ['valid', 'rejected', 'truncated']) test(`Responses after the listener deadline: ${result}, stream=${stream}`, async () => {
    const open = gate()
    const p = await boot({
      open: async () => await open.promise,
      read: async () => ({ data: result === 'rejected' ? '{"error":{"message":"fixture rejection"}}' : result === 'truncated' ? packet({ content: 'Partial result' }) : packet({ content: 'Fixture complete' }, 'stop') + 'data: [DONE]\n\n', done: true }),
    })
    const id = 'fixture-late'
    const answer = await send(p, id, { stream })
    assert.equal(answer.status, 200)
    assert.equal(answer.__deferred, true)
    assert.equal(answer.headers['content-type'], stream ? 'text/event-stream' : 'application/json')
    open.release({ status: result === 'rejected' ? 403 : 200, handle: 'fixture-late-upstream' })
    const wire = await final(p, id)
    if (stream) {
      const es = events(wire)
      assert.equal(es.filter((e) => e.type === (result === 'valid' ? 'response.completed' : 'error')).length, 1, wire)
      assert.equal(es.filter((e) => e.type === 'response.completed').length, result === 'valid' ? 1 : 0)
    } else {
      const out = JSON.parse(wire)
      if (result === 'valid') assert.equal(out.output_text, 'Fixture complete')
      else assert.ok(out.error.message)
    }
  })
}

test('Responses disconnect closes the upstream and never writes a completed event', async () => {
  const read = gate()
  const p = await boot({ open: async () => ({ status: 200, handle: 'fixture-detached-upstream' }), read: async () => await read.promise, write: async () => { throw Error('caller closed') } })
  const answer = await send(p, 'fixture-detached', { stream: true })
  assert.equal(answer.headers['content-type'], 'text/event-stream')
  await p.waitFor(() => p.closed.includes('fixture-detached-upstream'))
  read.release({ data: packet({ content: 'Late reply' }, 'stop'), done: true })
  await p.waitFor(() => p.store.get('forward-live')?.[0]?.state === 'failed')
  assert.ok(!replyText(p, 'fixture-detached').includes('response.completed'))
  assert.equal(p.finishes.filter((f) => f.handle === 'fixture-detached').length, 0)
})
