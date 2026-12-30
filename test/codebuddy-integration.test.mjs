import test from 'node:test'
import assert from 'node:assert/strict'
import { loadCodeBuddy, cliModel, cliRequest, cliText, cliEnd, cliCall, cliDelivered, cliRows, assertLocalOnly, makeAccount } from './helpers.mjs'

const image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO1+cMwAAAAASUVORK5CYII='
const source = { type: 'base64', media_type: 'image/png', data: image }
const imageUrl = 'data:image/png;base64,' + image
const name = 'mcp__fixture__lookup', parameters = { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] }
const tools = [{ name, parameters, type: 'function' }]
const invoke = () => [cliCall(0, 'call1', name, '{"query":"题'), cliCall(0, undefined, undefined, '目"}'), cliEnd(13, 7, 0.5, 'tool_calls')]
const accounts = [makeAccount(), makeAccount({ id: 'p', uid: 'second-owner' })]
const routes = [
  { path: '/workbuddy/v1/messages', request: {
    messages: [{ role: 'user', content: [{ type: 'image', source }, { type: 'text', text: 'fixture-question' }] }],
    max_tokens: 384, tools: [{ name, input_schema: parameters }], tool_choice: { type: 'tool', name, disable_parallel_tool_use: true },
  }, follow: res => [{ role: 'assistant', content: res.content }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call1', content: 'caller-private' }] }] },
  { path: '/u/v1/cn/responses', request: {
    input: [{ role: 'user', content: [{ type: 'input_image', image_url: imageUrl }, { type: 'input_text', text: 'fixture-question' }] }],
    max_output_tokens: 384, tools, tool_choice: { type: 'function', name }, parallel_tool_calls: false,
  }, follow: res => [...res.output, { type: 'function_call_output', call_id: 'call1', output: 'caller-private' }] },
  { path: '/workbuddy/v1/chat/completions', request: {
    messages: [cliText([{ type: 'image_url', image_url: { url: imageUrl } }, { type: 'text', text: 'fixture-question' }])],
    max_completion_tokens: 384, tools: [{ type: 'function', function: { name, parameters } }],
    tool_choice: { type: 'function', function: { name } }, parallel_tool_calls: false,
  }, follow: res => [res.choices[0].message, { role: 'tool', tool_call_id: 'call1', content: 'caller-private' }] },
]
for (const { path, request, follow } of routes) {
  test(path + ' authenticates before inline input, named call and streamed continuation', async () => {
    const p = loadCodeBuddy({ accounts, prefs: { registerProviders: true, routing: { mode: 'rotate' } },
      cli: { answer: (_, i) => i === 1 ? invoke() : [{ text: 'second-answer' }, cliEnd(8, 4)] } })
    await p.waitFor(() => p.providers.has('cn'))
    const key = p.store.get('prefs').access.key
    const post = (id, fields, from = '127.0.0.1', auth = key) => cliRequest(p, id, {}, { path, from, headers: { authorization: 'Bearer ' + auth },
      body: JSON.stringify({ model: cliModel, conversation_id: 'private-same-chat', ...request, ...fields }) })
    assert.equal((await post('bad', {}, '127.0.0.1', 'wrong')).status, 401)
    assert.equal((await post('lan', {}, '192.168.1.7')).status, 409)
    for (const option of [{ temperature: 0.6 }, { top_p: 1 }, { proxy: 'private-url' }]) assert.equal((await post('invalid', option)).status, 400)
    assert.equal(p.nativeSent.some(x => x.type === 'cliOpen'), false)
    assert.doesNotMatch(JSON.stringify([...p.providers.values()]), /temperature|top_p/)
    assert.equal((await post('one', {})).status, 200)
    const result = JSON.parse(await cliDelivered(p, 'one'))
    if (path.endsWith('messages')) {
      assert.equal(result.stop_reason, 'tool_use')
      assert.deepEqual(result.content, [{ type: 'tool_use', id: 'call1', name, input: { query: '题目' } }])
    } else if (path.endsWith('responses')) {
      assert.equal(result.output[0].call_id, 'call1')
      assert.equal(result.output[0].arguments, '{"query":"题目"}')
    } else {
      assert.equal(result.choices[0].finish_reason, 'tool_calls')
      assert.equal(result.choices[0].message.tool_calls[0].id, 'call1')
    }
    const turn = p.cli.sent[0]
    assert.deepEqual(turn.messages[0].content[0], { type: 'image', source })
    assert.deepEqual(turn.controls, { v: 1, rich: true, tools: true, required: true, single: true, maxTokens: 384 })
    assert.equal(turn.tools[0].name, name)
    const field = request.input ? 'input' : 'messages'
    const res = await post('two', { [field]: [...request[field], ...follow(result)], stream: true, tool_choice: path.endsWith('messages') ? { type: 'none' } : 'none' })
    assert.equal(res.status, 200)
    const events = await cliDelivered(p, 'two')
    assert.match(events, /second-answer/)
    assert.match(events, path.endsWith('messages') ? /event: message_stop/ : path.endsWith('responses') ? /event: response.completed/ : /\[DONE\]/)
    const next = p.cli.sent[1]
    assert.equal(next.uid, turn.uid)
    assert.equal(next.messages.at(-1).content, 'caller-private')
    assert.equal(next.messages.at(-1).tool_call_id, 'call1')
    assert.deepEqual(next.tools, [])
    const rows = await cliRows(p, 5)
    assert.equal(rows[0].routing.reason, 'same-turn')
    assert.equal(rows[0].state, 'done')
    assert.equal(rows[0].usage.total_tokens, 12)
    const { usage } = (await p.sendFromPanel({ type: 'snapshot' }, m => m.type === 'snapshot')).data
    assert.equal(usage.tokensTotal, 32)
    assert.equal(usage.total, 0.75)
    assert.equal(usage.callsTotal, 2)
    assert.doesNotMatch(JSON.stringify([p.logs, p.posted, rows]), /caller-private|fixture-question|题目|iVBORw|private-same-chat|second-answer/)
    assertLocalOnly(p)
  })
}
