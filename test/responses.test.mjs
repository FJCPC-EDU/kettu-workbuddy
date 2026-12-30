import assert from 'node:assert/strict'
import test from 'node:test'
import { loadCodeBuddy, cliEnd, cliCall, assertLocalOnly, cliRows } from './helpers.mjs'

const option = { type: 'function', name: 'fixture_lookup', parameters: { type: 'object', properties: {} } }
const gate = () => { let release; const promise = new Promise((r) => { release = r }); return { promise, release } }
async function boot(opts) {
  const p = loadCodeBuddy({ timerDelay: ms => ms === 25000 ? 50 : undefined, ...opts })
  await p.settle()
  return p
}
const send = async (p, id, body = {}) => (await p.emit('network.request', { id, from: '127.0.0.1', method: 'POST', path: '/v1/responses', body: JSON.stringify({ model: 'fixture-model', input: 'Fixture prompt', tools: [option], ...body }) }))[0]
const replyText = (p, id) => p.writes.filter((w) => w.handle === id).map((w) => w.data).join('')
const events = (text) => text.split('\n\n').filter(Boolean).flatMap((frame) => {
  const line = frame.split('\n').find((l) => l.startsWith('data: '))
  return line ? [JSON.parse(line.slice(6))] : []
})
const final = async (p, id) => { await p.waitFor(() => p.finishes.some((f) => f.handle === id)); assert.equal(p.finishes.filter((f) => f.handle === id).length, 1); return replyText(p, id) }

test('Responses pairs history by call_id and returns a function-only answer without an empty text item', async () => {
  const p = await boot({ cli: { answer: () => [cliCall(0, 'call_next', option.name, '{"option":1}'), cliEnd(8, 4, 0.3, 'tool_calls')] } })
  const [a, b] = ['call_first', 'call_second']
  const request = await send(p, 'fixture-history', { input: [
    { type: 'message', role: 'user', content: 'Find fixtures' },
    { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Checking.' }] },
    ...[a, b].map((call_id) => ({ type: 'function_call', id: 'item_' + call_id, call_id, name: 'fixture_lookup', arguments: '{}' })),
    { type: 'function_call_output', call_id: b, output: 'result B' }, { type: 'function_call_output', call_id: a, output: 'result A' },
  ] })
  assert.equal(request.headers['content-type'], 'application/json')
  assert.deepEqual(p.cli.sent[0].messages.map((m) => [m.role, m.tool_calls?.map((c) => c.id) || m.tool_call_id, m.content]), [
    ['user', undefined, 'Find fixtures'], ['assistant', [a, b], 'Checking.'], ['tool', b, 'result B'], ['tool', a, 'result A'],
  ])
  const response = JSON.parse(await final(p, 'fixture-history'))
  assert.equal(response.status, 'completed')
  assert.equal(response.output_text, '')
  assert.equal(response.output.length, 1)
  assert.deepEqual({ ...response.output[0], id: undefined }, { id: undefined, type: 'function_call', call_id: 'call_next', name: 'fixture_lookup', arguments: '{"option":1}', status: 'completed' })
})

test('Responses streams text before committing complete function arguments and indexes both calls', async () => {
  const held = gate()
  let reads = 0
  const p = await boot({ cli: { answer: () => [{ text: 'Checking ' }, { text: 'now.' },
    cliCall(0, 'call_a', option.name, '{"n":'), cliCall(0, undefined, undefined, '7}'),
    cliCall(1, 'call_b', option.name, '{"s":"'), cliCall(1, undefined, undefined, 'two"}'), cliEnd(9, 5, 1, 'tool_calls')],
    read: async turn => { if (++reads === 4) await held.promise; return turn.frames.shift() } } })
  const answer = await send(p, 'fixture-live', { stream: true })
  assert.equal(answer.status, 200)
  assert.equal(answer.headers['content-type'], 'text/event-stream')
  assert.equal(answer.more, true)
  await p.waitFor(() => reads === 4)
  assert.match(replyText(p, 'fixture-live'), /response.output_text.delta/)
  assert.doesNotMatch(replyText(p, 'fixture-live'), /call_a|function_call_arguments.delta/)
  assert.equal(p.finishes.length, 0)
  held.release()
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
  const p = await boot({ cli: { answer: () => [{ text: 'Looking up fixtures.' },
    cliCall(0, 'call_late_args', option.name, '{"n":1}'), cliCall(1, 'call_empty_args', option.name, '{}'), cliEnd(6, 2, 1, 'tool_calls')] } })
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
  const p = await boot()
  const inputs = [
    { tools: [{ type: 'file_search' }] }, { previous_response_id: 'r1' }, { store: true },
    { max_output_tokens: '4' }, { parallel_tool_calls: 1 }, { text: { format: { type: 'json_schema' } } },
    { input: [{ role: 'user', content: [{ type: 'input_image', image_url: 'https://example.invalid' }] }] },
    { input: [{ type: 'unknown', role: 'user', content: 'not a message' }] },
    { input: [{ type: 'message', role: 'user', content: [{ type: 'input_file', file_id: 'unused-fixture' }] }] },
    { input: [{ type: 'function_call_output', id: 'call_wrong', call_id: 'call_absent', output: 'orphan' }] },
    { input: [{ type: 'function_call', call_id: 'call_missing_output', name: 'fixture_lookup', arguments: '{}' }] },
  ]
  for (const [i, input] of inputs.entries()) assert.equal((await send(p, 'fixture-invalid-' + i, input)).status, 400)
  assert.equal(p.nativeSent.filter(r => r.type === 'cliOpen').length + p.requests.length, 0)
})

for (const stream of [true, false]) {
  test(`Responses can replay tool-first output and same-turn text, stream=${stream}`, async () => {
    const p = await boot({ cli: { answer: (_, i) => i === 1 ? [{ text: 'Checking fixtures.' },
      cliCall(0, 'call_fixture_a', option.name, '{}'), cliCall(1, 'call_fixture_b', option.name, '{"n":2}'), cliEnd(9, 4, 0.2, 'tool_calls')]
      : [{ text: 'Finished.' }, cliEnd()] } })
    const payloads = p.cli.sent
    const out = (wire) => stream ? events(wire).at(-1).response : JSON.parse(wire)
    const id = 'fixture-tool-first'
    assert.equal((await send(p, id, { stream })).status, 200)
    const { output } = out(await final(p, id))
    assert.deepEqual(output.map((i) => i.type), ['message', 'function_call', 'function_call'])
    const [a, b] = output.filter((i) => i.type === 'function_call').map((i) => i.call_id)
    const result = (call_id) => ({ type: 'function_call_output', call_id, output: 'result ' + call_id })
    const history = ['Fixture prompt', output[1], output[0], output[2], result(b)]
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
    const p = await boot()
    for (const [i, tool_choice] of [
      { type: 'function', name: 'unknown' }, { type: 'function', function: { name: option.name } },
      { type: 'allowed_tools', mode: 'required', tools: [option] }, 'sometimes',
    ].entries()) {
      const answer = await send(p, 'fixture-choice-invalid-' + i, { stream, tool_choice })
      assert.equal(answer.status, 400)
      assert.match(JSON.parse(answer.body).error.message, i === 0 ? /函数/ : /unsupported responses tool_choice/i)
    }
    assert.equal(p.nativeSent.filter(r => r.type === 'cliOpen').length + p.requests.length, 0)
  })

  for (const tool_choice of ['auto','none','required',{type:'function', name:option.name}]) test('Responses choice ' + JSON.stringify(tool_choice) + ' stream=' + stream, async () => {
    const must = tool_choice === 'required' || typeof tool_choice === 'object'
    const p = await boot({ cli: { answer: () => must ? [cliCall(0, 'required', option.name, '{}'), cliEnd(8,2,1,'tool_calls')] : [{ text: 'Fixture result' }, cliEnd()] } })
    const id = 'fixture-choice'
    const answer = await send(p, id, { stream, tool_choice })
    assert.equal(answer.status, 200)
    const wire = await final(p, id)
    const result = stream ? events(wire).at(-1).response : JSON.parse(wire)
    if (must) assert.equal(result.output[0].call_id, 'required')
    else assert.equal(result.output_text, 'Fixture result')
    assert.equal(p.cli.sent.length, 1)
    assert.equal(!!p.cli.sent[0].controls.required, must)
    assert.deepEqual(p.cli.sent[0].tools.map(t => t.name), tool_choice === 'none' ? [] : [option.name])
    assertLocalOnly(p)
  })

  for (const result of ['valid', 'rejected', 'truncated']) test(`Responses after the listener deadline: ${result}, stream=${stream}`, async () => {
    const read = gate()
    const p = await boot({ cli: {
      answer: () => result === 'rejected' ? [{ code: 'denied' }] : result === 'truncated' ? [{ text: 'Partial result' }] : [{ text: 'Fixture complete' }, cliEnd()],
      read: async turn => { await read.promise; return turn.frames.shift() },
    } })
    const id = 'fixture-late'
    const answer = await send(p, id, { stream })
    assert.equal(answer.status, 200)
    assert.equal(answer.more, true)
    assert.equal(answer.headers['content-type'], stream ? 'text/event-stream' : 'application/json')
    read.release()
    const wire = await final(p, id)
    assert.equal((await cliRows(p))[0].state, result === 'valid' ? 'done' : 'failed')
    assert.equal(p.cli.sent.length, 1)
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
  const p = await boot({ timerDelay: ms => ms === 25000 || ms === 10000 ? 35 : undefined,
    cli: { read: () => read.promise }, write: async () => { throw Error('caller closed') } })
  const answer = await send(p, 'fixture-detached', { stream: true })
  assert.equal(answer.headers['content-type'], 'text/event-stream')
  await p.waitFor(() => p.nativeSent.some(f => f.type === 'cliCancel'))
  read.release({ text: 'Late reply' })
  await p.waitFor(() => p.store.get('forward-live')?.[0]?.state === 'failed')
  assert.ok(!replyText(p, 'fixture-detached').includes('response.completed'))
  assert.equal(p.finishes.filter((f) => f.handle === 'fixture-detached').length, 0)
})
