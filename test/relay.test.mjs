import test from 'node:test'
import assert from 'node:assert/strict'
import { loadCodeBuddy, cliRequest, cliEnd, cliCall, cliRows, cliText, cliDelivered, cliSnapshot, assertLocalOnly, assertRetiredService, makeAccount } from './helpers.mjs'

const model = 'claude-fixture'
const path = '/v1/messages'
const tools = [{ name: 'find', input_schema: { type: 'object' } }]
const send = (p, id, patch = {}) => cliRequest(p, id, { model, max_tokens: 1024, ...patch }, { path })
const frames = text => text.split('\n').filter(l => l.startsWith('data: ')).map(l => JSON.parse(l.slice(6)))
async function boot(options) {
  const p = loadCodeBuddy(options)
  await p.settle()
  return p
}

for (const kind of ['key', 'enterprise', 'international']) test(kind + ' has history only and cannot authorize Messages', async () => {
  const patch = { key: { source: 'key', key: 'fixture-key' }, enterprise: { enterpriseId: 'group' }, international: { site: 'workbuddy-ai' } }[kind]
  const account = makeAccount(patch)
  const p = await boot({ accounts: [account] })
  assert.equal((await send(p, 'disabled')).status, 409)
  assert.equal(p.cli.sent.length, 0)
  assert.doesNotMatch(JSON.stringify(await cliSnapshot(p)), /fixture-key/)
  assert.deepEqual(p.store.get('account:' + account.id), account)
  assertLocalOnly(p)
})

for (const [endpoint, fields] of [
  ['images/generations', { prompt: 'fixture-prompt', size: '1024x1024', n: 1 }],
  ['images/edits', { prompt: 'edit', image: ['https://example.invalid/a.png', 'data:image/png;base64,QUJD'] }],
  ['videos', { seconds: 5, prompt: 'fixture-video' }], ['videos/generations', { prompt: 'fixture-video' }],
  ['audio/speech', { voice: 'alloy', input: 'private-audio', response_format: 'wav' }],
  ['audio/speech', { input: 'private-audio', response_format: 'pcm' }],
  ['audio/transcriptions', { audio: 'AQIDBA==', response_format: 'json' }],
  ['audio/transcriptions', { audio: 'AQIDBA==', response_format: 'text' }],
  ['embeddings', { input: ['fixture-embedding'] }], ['media/models', {}], ['media/tasks', {}],
]) for (const site of ['workbuddy', 'workbuddy-ai']) {
  test('no old ' + site + ' service for ' + endpoint + ' ' + (fields.response_format || ''), async () => {
    const p = await boot()
    for (const prefix of ['',site + ':']) {
      await assertRetiredService(p, '/v1/' + endpoint, { ...fields, model: prefix + 'fixture-model' },
        { method: endpoint.startsWith('media/') ? 'GET' : 'POST' })
    }
    assert.equal(p.calls.some(c => c.name === 'encoding.base64Decode'), false)
    assert.equal(p.store.has('media-tasks'), false)
  })
}

for (const stream of [undefined,false,true]) for (const finish of ['stop','length','content_filter']) {
  test('Messages terminal ' + finish + ' stream=' + stream, async () => {
    const p = await boot({ cli: { answer: () => [{ text: '你好' }, { text: ' world' }, cliEnd(13, 4, 0.5, finish)] } })
    const result = await send(p, 'one', { system: [{ type: 'text', text: 'fixture-system' }], stream })
    assert.equal(result.status, 200)
    assert.equal(result.headers['content-type'], stream ? 'text/event-stream' : 'application/json')
    assert.deepEqual(p.cli.sent[0].messages[0], { role: 'system', content: 'fixture-system' })
    assert.equal(p.cli.sent[0].controls.maxTokens, 1024)
    const wire = await cliDelivered(p, 'one')
    const reason = { stop: 'end_turn', length: 'max_tokens', content_filter: 'refusal' }[finish]
    if (stream) {
      const events = frames(wire)
      assert.deepEqual(events.map(e => e.type), ['message_start','content_block_start','content_block_delta','content_block_delta','content_block_stop','message_delta','message_stop'])
      assert.equal(events[0].message.role, 'assistant')
      assert.equal(events.slice(2,4).map(e => e.delta.text).join(''), '你好 world')
      assert.equal(events.at(-2).delta.stop_reason, reason)
      assert.equal(events.at(-2).usage.output_tokens, 4)
      assert.doesNotMatch(wire, /\[DONE\]/)
    } else {
      const response = JSON.parse(wire)
      assert.equal(response.type, 'message')
      assert.equal(response.stop_reason, reason)
      assert.deepEqual(response.content, [{ type: 'text', text: '你好 world' }])
    }
    const [row] = await cliRows(p)
    assert.equal(row.kind, 'messages')
    assert.equal(row.usage.total_tokens, 17)
    assert.equal(row.credits, 0.5)
    assertLocalOnly(p)
  })
}

for (const stream of [false,true]) for (const cached of [false,true]) test('Messages separates cache from total input once stream=' + stream + ' cached=' + cached, async () => {
  const end = cliEnd(13, 3)
  if (cached) Object.assign(end.usage, { cache_creation_input_tokens: 2, cache_read_input_tokens: 4 })
  const p = await boot({ cli: { answer: () => [{ text: 'ok' }, end] } })
  await send(p, 'cache', { stream })
  const body = await cliDelivered(p, 'cache')
  const usage = (stream ? frames(body).at(-2) : JSON.parse(body)).usage
  assert.deepEqual(usage, { input_tokens: cached ? 7 : 13, cache_creation_input_tokens: cached ? 2 : 0, cache_read_input_tokens: cached ? 4 : 0, output_tokens: 3 })
  const [row] = await cliRows(p)
  assert.equal(row.usage.prompt_tokens, 13)
  assert.equal(row.usage.cached_tokens || 0, cached ? 4 : 0)
  assert.equal((await cliSnapshot(p)).usage.tokensTotal, 16)
})

for (const choice of [{type:'auto'}, {type:'any'}, {type:'tool',name:'find'}]) test('Messages streams indexed tool JSON for ' + choice.type, async () => {
  const p = await boot({ cli: { answer: () => [{text:'Searching'},cliCall(0,'a','find','{"q":'), cliCall(0,undefined,undefined,'"a"}'),
    cliCall(1,'b','find','{}'), cliEnd(12,3,0.1,'tool_calls')] } })
  assert.equal((await send(p,'tools',{ stream:true, tools, tool_choice: choice })).status, 200)
  const events = frames(await cliDelivered(p,'tools'))
  assert.deepEqual(events.filter(e => e.type === 'content_block_start').map(e => [e.index,e.content_block.id]), [[0,undefined],[1,'a'],[2,'b']])
  assert.equal(events.filter(e => e.delta?.type === 'input_json_delta' && e.index === 1).map(e => e.delta.partial_json).join(''), '{"q":"a"}')
  assert.deepEqual(events.filter(e => e.type === 'content_block_stop').map(e => e.index), [0,1,2])
  assert.equal(events.at(-2).delta.stop_reason,'tool_use')
  assert.equal(events.at(-1).type,'message_stop')
  assert.equal(p.cli.sent.length,1)
  assertLocalOnly(p)
})

for (const stream of [false,true]) for (const [label, parts] of [
  ['empty', [cliEnd()]], ['truncated', [{text:'partial'}]], ['invalid', [{text:'partial'}, {done:true,finish:'other'}]],
  ['permission', [{text:'partial'}, {code:'denied', raw:'private-denial'}]],
]) test('Messages ' + label + ' cannot complete or earn usage, stream=' + stream, async () => {
  const p = await boot({ cli: { answer: () => parts.slice() } })
  const res = await send(p, 'fail', { stream })
  if (stream && label !== 'empty') {
    assert.equal(res.status, 200)
    const wire = await cliDelivered(p,'fail')
    assert.match(wire, /event: error/)
    assert.doesNotMatch(wire, /message_stop|private-denial/)
  } else {
    assert.equal(res.status, label === 'permission' ? 403 : 502)
    assert.equal(JSON.parse(res.body).type, 'error')
  }
  assert.equal((await cliRows(p))[0].state, 'failed')
  assert.equal((await cliSnapshot(p)).usage.total, 0)
  assertLocalOnly(p)
})

for (const failure of [false,true]) test('Messages remains active until final delivery, refused=' + failure, async () => {
  let finish
  const p = await boot({ write: () => new Promise(resolve => { finish = resolve }) })
  const res = await send(p, 'pending')
  assert.equal(res.status, 200)
  await p.waitFor(() => finish)
  assert.equal((await cliSnapshot(p)).live[0].state, 'running')
  finish(!failure)
  assert.equal((await cliRows(p))[0].state, failure ? 'failed' : 'done')
  assert.equal((await cliSnapshot(p)).usage.total, failure ? 0 : 0.25)
})

test('Messages rejects invalid blocks, unpaired tool results, unsupported generation controls and remote images before dispatch', async () => {
  const p = await boot()
  const blocks = [{ type: 'thinking', thinking: 'private-text' }, { type: 'image', source: { type: 'url', url: 'https://example.invalid' } },
    { type: 'tool_result', tool_use_id: 'absent', content: 'orphan' }, { type: 'document' }]
  for (const extra of [...blocks.map(b => ({ messages: [cliText([b])] })), { tools, tool_choice: { type: 'tool', name: 'unknown' } },
    { stop_sequences: ['stop'] }, { top_k: 1 }, { temperature: '0' }, { tools: [{ type: 'computer' }] }]) {
    assert.equal((await send(p, 'invalid', extra)).status, 400)
  }
  assert.equal((await cliRequest(p, 'count', {}, {path: '/v1/messages/count_tokens'})).status, 404)
  assert.equal(p.nativeSent.some(f => f.type === 'cliOpen'), false)
  assertLocalOnly(p)
})
