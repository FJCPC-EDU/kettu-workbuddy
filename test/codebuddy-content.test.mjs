import assert from 'node:assert/strict'
import test from 'node:test'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { loadPlugin, makeAccount, storageWithAccounts } from './helpers.mjs'

const model = 'deepseek-v4.1-flash'
const user = content => ({ role: 'user', content })
const image = url => ({ type: 'image_url', image_url: { url, detail: 'auto' } })
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const tool = name => ({ type: 'function', function: { name, description: 'fixture-description',
  parameters: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'], additionalProperties: false } } })
const tools = [tool('sample.lookup'), tool('sample-lookup')]
const result = (id, content) => ({ role: 'tool', tool_call_id: id, content })
const call = (index, id, name, args) => ({ call: { index, id, name, arguments: args } })
const terminal = finish => ({ done: true, finish, usage: { input_tokens: 20, output_tokens: 6, cache_read_input_tokens: 4 }, credits: 0.25 })
const twoCalls = () => [call(0, 'A', 'sample.lookup', '{"value":"private-'), call(0, undefined, undefined, 'one"}'),
  call(1, 'B', 'sample-lookup', '{"value":"测试🌍"}'), terminal('tool_calls')]
const question = user('fixture-question')

// Exercise the normal request, response pump, accounting and disconnect hooks
// with a synthetic legacy-compatible account. No installed companion or CLI.
async function fixture(answer, { legacy, companion, ...overrides } = {}) {
  const hooks = {}
  const owner = makeAccount({ id: 'fixture-id', uid: 'fixture-owner', loginAt: Date.now() - 50000 })
  const active = new Map(), sent = []
  const emit = message => Promise.resolve().then(() => p.emit('native.message', { message }))
  const p = loadPlugin({ storage: storageWithAccounts([owner]), prefs: { registerProviders: false, autoCheckin: false }, timeoutCap: 2000,
    hooks, instrument: code => code + '\nObject.assign(__wbTestHooks,{key:WB_WINDOWS_CLI_KEY, text:wbCliText, join:wbJoinSse, responses:wbResponsesOutput})',
    native: {
      async start() {
        if (companion) createInterface({ input: companion.stdout }).on('line', line => emit(JSON.parse(line)))
        else emit({ type: 'hello', pid: 1 })
      },
      async send(frame) {
        const { id, type, key, data } = frame
        const reply = result => emit({ type: 'reply', ok: true, id, result })
        if (type === 'info') return reply({ os: 'windows', arch: 'amd64' })
        if (type === 'cliAvailable') return reply({ ready: true })
        if (!type.startsWith('cli')) return reply({})
        if (companion) {
          assert.ok(['cliOpen', 'cliPart', 'cliSend', 'cliRead', 'cliCancel'].includes(type))
          companion.stdin.write(JSON.stringify(frame) + '\n')
          return
        }
        if (type === 'cliOpen') {
          active.set(key, { parts: [], options: JSON.parse(data || '{}') })
          return reply({ ready: true, content: !legacy })
        }
        if (type === 'cliCancel') { active.delete(key); return reply({}) }
        const job = active.get(key)
        if (!job) return reply({ code: 'cancelled' })
        if (type === 'cliRead') {
          const value = job.output.shift() || { code: 'incomplete' }
          if (value.code || value.done) active.delete(key)
          return reply(value)
        }
        job.parts.push(data)
        if (type === 'cliSend') {
          const content = JSON.parse(job.parts.join(''))
          sent.push({ key, options: job.options, content })
          job.output = answer(content, sent.length)
        }
        return reply({ ready: true })
      },
    }, ...overrides,
  })
  p.store.set(hooks.key, { id: owner.id, uid: owner.uid, site: owner.site, createdAt: owner.createdAt, loginAt: owner.loginAt, revision: 'a'.repeat(32) })
  await p.settle()
  const request = async (id, fields) => {
    const [response] = await p.emit('network.request', { id, method: 'POST', path: '/v1/cn/chat/completions', from: '127.0.0.1',
      body: JSON.stringify({ model, messages: [question], tools, stream: false, conversation_id: 'fixture-chat', ...fields }) })
    return response
  }
  const output = async (id, count = 1) => {
    await p.waitFor(() => {
      const rows = p.store.get('forward-live') || []
      return rows.length >= count && rows.every(r => r.state !== 'running')
    })
    return p.writes.filter(w => w.handle === id).map(w => w.data).join('')
  }
  return { p, request, output, sent, active, hooks }
}

test('CodeBuddy maps multiple calls, then accepts the real results in reverse order with the original conversation', async () => {
  const { p, request, output, sent, active } = await fixture((_, n) => n === 1 ? twoCalls() : [{ text: 'fixture-response' }, terminal('stop')])
  const messages = [user([{ type: 'text', text: 'fixture-question' }, image('data:image/png;base64,' + png)])]
  assert.equal((await request('one', { messages, tool_choice: 'required', max_completion_tokens: 1024, reasoning_effort: 'medium' })).status, 200)
  const body = JSON.parse(await output('one'))
  assert.equal(body.choices[0].finish_reason, 'tool_calls')
  const msg = body.choices[0].message
  assert.equal(msg.role, 'assistant')
  assert.equal(msg.content, null)
  assert.deepEqual(msg.tool_calls, [
    { id: 'A', type: 'function', function: { name: 'sample.lookup', arguments: '{"value":"private-one"}' } },
    { id: 'B', type: 'function', function: { name: 'sample-lookup', arguments: '{"value":"测试🌍"}' } },
  ])
  assert.equal(body.usage.total_tokens, 26)
  assert.equal(body.usage.prompt_tokens_details.cached_tokens, 4)
  assert.deepEqual(sent[0].options, { v: 1, rich: true, tools: true, required: true, single: false, maxTokens: 1024, effort: 'medium' })
  assert.deepEqual(sent[0].content.tools, tools.map(t => t.function))
  assert.deepEqual(sent[0].content.messages[0].content[1], { type: 'image', source: { type: 'base64', media_type: 'image/png', data: png } })
  const history = [msg, result('B', 'private-B'), result('A', [{ type: 'text', text: 'private-A' }])]
  const next = await request('two', { messages: messages.concat(history), tool_choice: 'none', stream: true })
  assert.equal(next.status, 200)
  const sse = await output('two', 2)
  assert.match(sse, /fixture-response/)
  assert.match(sse, /\[DONE\]/)
  assert.doesNotMatch(sse, /"usage"/)
  assert.notEqual(sent[0].key, sent[1].key)
  assert.deepEqual(sent[1].content.tools, [])
  assert.deepEqual(sent[1].content.messages.slice(1), [msg, result('B', 'private-B'), result('A', 'private-A')])
  assert.equal(active.size, 0)
  assert.deepEqual(p.requests, [])
  const rows = p.store.get('forward-live')
  // Results complete the existing user turn, even when the SDK child changed.
  assert.equal(rows[0].routing.reason, 'same-turn')
  assert.deepEqual(rows.map(r => [r.accountId, r.state, r.credits]), [['fixture-id', 'done', 0.25], ['fixture-id', 'done', 0.25]])
  const opens = p.nativeSent.filter(f => f.type === 'cliOpen')
  assert.doesNotMatch(JSON.stringify([opens, rows, p.logs, p.notifications, p.posted]), /fixture-description|fixture-question|private-|sample\.lookup|iVBOR|fixture-response/)
})

test('CodeBuddy SSE emits indexed deltas, one role, a tool_calls finish and a single optional usage block', async () => {
  const { request, output, hooks } = await fixture(() => [{ text: 'intro' }, ...twoCalls()])
  assert.equal((await request('sse', { stream: true, stream_options: { include_usage: true }, tool_choice: 'auto' })).status, 200)
  const sse = await output('sse')
  const packets = sse.split('\n\n').filter(l => l.startsWith('data: '))
  assert.equal(packets.pop(), 'data: [DONE]')
  const chunks = packets.map(s => JSON.parse(s.slice(6)))
  assert.equal(chunks.filter(p => p.choices[0]?.delta.role === 'assistant').length, 1)
  assert.deepEqual(chunks.flatMap(p => p.choices[0]?.delta.tool_calls?.map(c => c.index) || []), [0, 0, 1])
  assert.equal(chunks.at(-2).choices[0].finish_reason, 'tool_calls')
  assert.deepEqual(chunks.at(-1).choices, [])
  assert.equal(chunks.at(-1).usage.total_tokens, 26)
  assert.equal(chunks.filter(p => p.usage).length, 1)
  const joined = hooks.join(sse, model, { localCLI: true })
  assert.equal(joined.choices[0].message.content, 'intro')
  assert.equal(joined.choices[0].message.tool_calls[0].function.arguments, '{"value":"private-one"}')
  const responses = hooks.responses(model, 'synthetic', false, new Map())
  for (const packet of chunks) responses.chunk(packet)
  const history = JSON.parse(responses.end(chunks.at(-1).usage)).output
  assert.deepEqual(history.map(it => it.type), ['message', 'function_call', 'function_call'])
  assert.equal(history[2].call_id, 'B')
})

test('CodeBuddy offers only the named function, chunks hundreds of descriptions and arguments without splitting Unicode', async () => {
  const functions = Array.from({ length: 640 }, (_, i) => tool('mcp__client__' + i + '_' + 'x'.repeat(68)))
  const selected = functions.at(-1).function.name, args = JSON.stringify({ value: '🌍'.repeat(40000) })
  const { p, request, output, sent } = await fixture(() => [call(0, 'large', selected, args.slice(0, 50000)),
    call(0, undefined, undefined, args.slice(50000)), terminal('tool_calls')])
  assert.equal((await request('named', { tools: functions, tool_choice: { type: 'function', function: { name: selected } }, parallel_tool_calls: false })).status, 200)
  const chosen = JSON.parse(await output('named')).choices[0].message.tool_calls
  assert.equal(chosen[0].function.name, selected)
  assert.ok(chosen[0].function.arguments === args)
  assert.deepEqual(sent[0].content.tools, [functions.at(-1).function])
  assert.equal(sent[0].options.single, true)
  assert.equal(sent[0].options.required, true)
  const largePng = png.slice(0, -4) + 'AAAA'.repeat(300000)
  assert.equal((await request('many', { tools: functions, messages: [user([image('data:image/png;base64,' + largePng)])] })).status, 200)
  await output('many', 2)
  assert.equal(sent[1].content.tools.length, 640)
  assert.ok(sent[1].content.messages[0].content[0].source.data === largePng)
  assert.ok(p.nativeSent.filter(f => f.type === 'cliPart').length > 10)
  for (const frame of p.nativeSent.filter(f => f.data)) {
    assert.ok(Buffer.byteLength(JSON.stringify(frame)) < 1024 * 1024)
    assert.ok(frame.data.isWellFormed())
  }
  assert.ok(p.writes.every(w => w.data.isWellFormed()))
  assert.deepEqual(p.requests, [])
})

test('CodeBuddy refuses malformed tool history, commands, unsupported controls and non-inline pictures before dispatch', async () => {
  const { request, p } = await fixture(twoCalls)
  const prior = { role: 'assistant', content: null, tool_calls: [{ id: 'A', type: 'function', function: { name: 'sample.lookup', arguments: '{}' } }] }
  const invalid = [
    { command: 'no' }, { mcpServers: {} }, { tools: [{ type: 'computer' }] }, { tools: [{ ...tools[0], command: 'no' }] },
    { tools: [tools[0], tools[0]] }, { tools: [tool('x\n--extra')] }, { tools: [tool('not allowed')] },
    { parallel_tool_calls: 1 }, { tool_choice: { type: 'function', function: { name: 'other' } } }, { tools: [], tool_choice: 'required' },
    { messages: [question, prior] }, { messages: [result('A', 'x')] }, { messages: [question, prior, result('B', 'x')] },
    { messages: [question, prior, result('A', 'x'), result('A', 'y')] }, { messages: [prior, user('unfinished')] },
    { messages: [prior, { ...result('A', 'x'), name: 'other' }] }, { messages: [prior, result('A', 'x'), prior, result('A', 'x')] },
    { messages: [{ ...prior, tool_calls: [{ ...prior.tool_calls[0], function: { name: 'a', arguments: '[]' } }] }, result('A', 'x')] },
    { temperature: 0 }, { top_p: 0.5 }, { max_tokens: 0 }, { max_tokens: 100001 }, { max_tokens: 1, max_completion_tokens: 2 },
    { reasoning_effort: '--version' }, { response_format: { type: 'json_object' } },
    ...['https://example.invalid/p', 'file:///image.png', 'C:\\image', 'data:text/plain;base64,eA==', 'data:image/svg+xml;base64,eA==',
      'data:image/png;base64,xx?=', 'data:image/png;base64,', 'data:image/png;base64,YQ==\n'].map(url => ({ messages: [user([image(url)])] })),
  ]
  for (const [i, fields] of invalid.entries()) {
    const response = await request('bad' + i, fields)
    assert.equal(response.status, 400, 'payload ' + i)
    assert.match(JSON.parse(response.body).error.code, /^windows_cli_/)
  }
  assert.equal((await request('size', { messages: [user([image('data:image/png;base64,' + 'A'.repeat(4 * 1024 * 1024))])] })).status, 413)
  assert.equal(p.nativeSent.filter(f => f.type === 'cliOpen').length, 0)
  assert.deepEqual(p.requests, [])
})

test('CodeBuddy never turns text, unknown names, broken arguments, duplicates or interrupted calls into tools', async () => {
  const script = [
    [{}, [{ text: '{"tool_calls":[{}]}' }, terminal('stop')], 200],
    [{ tool_choice: 'required', stream: true }, [{ text: 'plain' }, terminal('stop')], 502],
    [{ tool_choice: 'none' }, twoCalls(), 502],
    [{ parallel_tool_calls: false }, twoCalls(), 502],
    [{}, [call(0, 'T', 'unknown', '{}'), terminal('tool_calls')], 502],
    [{}, [call(0, 'T', 'sample.lookup', '[]'), terminal('tool_calls')], 502],
    [{}, [call(0, 'T', 'sample.lookup', '{'), terminal('tool_calls')], 502],
    [{}, [call(0, 'T', 'sample.lookup', '{}'), call(1, 'T', 'sample-lookup', '{}'), terminal('tool_calls')], 502],
    [{}, [call(0, 'T', 'sample.lookup', '{}'), terminal('stop')], 502],
    [{}, [call(0, 'T', 'sample.lookup', '{}'), { code: 'cancelled' }], 502],
    [{ stream: true }, [{ text: 'prefix' }, ...twoCalls().slice(0, -1), { code: 'denied', detail: 'private-detail' }], 200],
  ]
  const { p, request, output, active } = await fixture((_, n) => script[n - 1][1])
  for (const [i, [params, , status]] of script.entries()) {
    const id = 'call' + i
    const response = await request(id, params)
    assert.equal(response.status, status, 'case ' + i)
    if (status !== 200) assert.doesNotMatch(response.body, /private-|sample\.lookup/)
    const text = await output(id, i + 1)
    if (i === 0) {
      const choice = JSON.parse(text).choices[0]
      assert.equal(choice.finish_reason, 'stop')
      assert.equal(choice.message.tool_calls, undefined)
    } else if (status === 200) {
      assert.match(text, /windows_cli_denied/)
      assert.doesNotMatch(text, /tool_calls|\[DONE\]|private-/)
    }
  }
  assert.equal(active.size, 0)
  assert.equal(p.store.get('forward-live').filter(r => r.state === 'done').length, 1)
  assert.doesNotMatch(JSON.stringify([p.logs, p.store.get('forward-live')]), /private-|sample\.lookup/)
  assert.deepEqual(p.requests, [])
})

test('CodeBuddy negotiates content support, preserves ordinary text and passes validated CLI generation limits', async () => {
  const legacy = await fixture(twoCalls, { legacy: true })
  assert.equal((await legacy.request('legacy', {})).status, 400)
  assert.equal(legacy.sent.length, 0)
  assert.equal(legacy.active.size, 0)
  assert.deepEqual(legacy.p.requests, [])
  const { request, sent, output } = await fixture(() => [{ text: 'x' }, terminal('length')])
  assert.equal((await request('limit', { tools: undefined, max_tokens: 1, reasoning_effort: 'none' })).status, 200)
  assert.equal(JSON.parse(await output('limit')).choices[0].finish_reason, 'length')
  assert.deepEqual(sent[0].content, [question])
  assert.deepEqual(sent[0].options, { v: 1, rich: false, maxTokens: 1, effort: 'none' })
  assert.equal((await request('plain', { tools: undefined, stop: null, top_p: null, temperature: null, stream_options: {} })).status, 200)
  await output('plain', 2)
  assert.deepEqual(sent[1].options, { v: 1, rich: false })
  assert.deepEqual(sent[1].content, [question])
})

// An actual stdio peer under a fresh, synthetic USERPROFILE. All of the peer's
// inputs are canned. Only the compiled companion and system Node are real.
function syntheticCodeBuddy() {
  const assert = require('node:assert/strict')
  const argv = process.argv.slice(2)
  const opt = k => argv[argv.indexOf(k) + 1]
  const session_id = opt('--session-id'), model = 'deepseek-v4.1-flash'
  const tools = opt('--tools') !== ''
  assert.equal(opt('--setting-sources'), 'none')
  assert.equal(opt('--permission-mode'), 'dontAsk')
  assert.equal(opt('--max-turns'), '1')
  assert.ok(argv.includes('--strict-mcp-config') && !argv.includes('--mcp-config'))
  assert.equal(JSON.parse(opt('--settings')).disableAllHooks, true)
  assert.ok(!argv.some(v => /fixture-|sample|iVBOR/.test(v)))
  if (tools) {
    assert.equal(opt('--allowedTools'), 'mcp__wb__*')
    assert.equal(opt('--tools'), 'mcp__wb__*')
    assert.equal(process.env.CODEBUDDY_CODE_MAX_OUTPUT_TOKENS, '512')
  }
  const send = row => console.log(JSON.stringify(row))
  const ok = (request_id, response) => send({ type: 'control_response', response: { request_id, subtype: 'success', response } })
  const rpc = (id, method, params) => send({ type: 'control_request', request_id: 'rpc-' + id,
    request: { subtype: 'mcp_message', server_name: 'wb', message: { jsonrpc: '2.0', ...(id === -1 ? {} : { id }), method, params } } })
  let updateID, listed = false
  require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
    const row = JSON.parse(line)
    if (row.type === 'control_request' && row.request.subtype === 'initialize') {
      assert.deepEqual(row.request.sdkMcpServers, [])
      assert.doesNotMatch(line, /fixture-question|sample\.lookup|iVBOR/)
      return ok(row.request_id, { models: [{ id: model }], currentModelId: model, account: { userId: 'fixture-owner', token: 'fixture-marker' } })
    }
    if (tools && row.type === 'control_request' && row.request.subtype === 'update_sdk_config') {
      assert.deepEqual(row.request.sdkMcpServers, ['wb'])
      updateID = row.request_id
      return rpc(0, 'initialize', { protocolVersion: '2025-11-25', capabilities: {} })
    }
    if (tools && row.type === 'control_response') {
      const m = row.response.response.mcp_response
      if (m.id === 0) return rpc(-1, 'notifications/initialized', {})
      if (m.id === undefined) return rpc(1, 'tools/list', {})
      if (m.id === 1) {
        assert.equal(m.result.tools.length, 2)
        assert.equal(m.result.tools[0].name, 'f0')
        assert.match(m.result.tools[0].description, /sample\.lookup/)
        assert.deepEqual(m.result.tools[0].inputSchema.required, ['value'])
        listed = true
        return ok(updateID, { sdkMcpServers: { added: ['wb'], removed: [], errors: {} } })
      }
      assert.equal(m.id, 2)
      send({ type: 'user', session_id, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'bridge-id', content: m.result.content }] } })
      return send({ type: 'result', session_id, subtype: 'error_during_execution', is_error: true, errors: ['Max turns (1) exceeded'], usage: { input_tokens: 8, output_tokens: 2 } })
    }
    assert.equal(row.type, 'user')
    assert.equal(row.session_id, session_id)
    assert.equal(listed, tools)
    const [text, picture] = row.message.content
    assert.equal(picture.source.type, 'base64')
    assert.equal(picture.source.media_type, 'image/png')
    assert.match(picture.source.data, /^iVBOR/)
    const history = JSON.parse(text.text)
    send({ type: 'system', subtype: 'init', session_id, model, permissionMode: 'dontAsk', tools: tools ? ['mcp__wb__f0', 'mcp__wb__f1'] : [],
      mcp_servers: tools ? [{ name: 'wb', status: 'connected' }] : [] })
    if (tools) {
      const input = { value: 'fixture-sample' }
      send({ type: 'assistant', session_id, message: { stop_reason: 'tool_use', content: [{ type: 'tool_use', name: 'mcp__wb__f0', id: 'bridge-id', input }] } })
      return rpc(2, 'tools/call', { name: 'f0', arguments: input })
    }
    assert.equal(history.at(-2).tool_calls[0].function.name, 'sample.lookup')
    assert.equal(history.at(-1).tool_call_id, 'bridge-id')
    send({ type: 'result', session_id, subtype: 'success', is_error: false, result: history.at(-1).content })
  })
}

test('real Windows companion pipes carry a signed-in synthetic CLI from inline image to function call and back', { timeout: 30000 }, async t => {
  const root = await realpath(dirname(fileURLToPath(import.meta.url)))
  const exe = join(root, '../sh.kettu/bin/kettu-workbuddy-win32-x64.exe')
  const { ProgramFiles, SystemRoot } = process.env
  if (process.platform !== 'win32' || !ProgramFiles || !existsSync(exe) || !existsSync(join(ProgramFiles, 'nodejs/node.exe'))) {
    return t.skip('requires the built Windows companion and system Node')
  }
  const profile = await mkdtemp(join(root, 'codebuddy-fixture-'))
  let companion, closed
  t.after(async () => {
    if (companion) {
      companion.stdin.end()
      await closed
    }
    const verified = await realpath(profile)
    assert.equal(dirname(verified), root)
    assert.match(basename(verified), /^codebuddy-fixture-[a-zA-Z0-9]+$/)
    await rm(verified, { recursive: true, force: true, maxRetries: 3 })
  })
  const harness = join(profile, '.kettu/harnesses/codebuddy/2.192.0/node_modules/@tencent-ai/codebuddy-code')
  await mkdir(join(harness, 'bin'), { recursive: true })
  await mkdir(join(harness, 'dist'))
  await writeFile(join(harness, 'package.json'), JSON.stringify({ name: '@tencent-ai/codebuddy-code', version: '2.192.0' }))
  await writeFile(join(harness, 'dist/codebuddy-headless.js'), '')
  await writeFile(join(harness, 'bin/codebuddy'), '(' + syntheticCodeBuddy.toString() + ')()')
  companion = spawn(exe, [], { cwd: profile, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
    env: { ProgramFiles, SystemRoot, USERPROFILE: profile, APPDATA: profile, LOCALAPPDATA: profile, TEMP: profile, TMP: profile } })
  closed = once(companion, 'close')
  const { request, output, p } = await fixture(null, { companion, timeoutCap: 8000 })
  const messages = [user([image('data:image/png;base64,' + png)])]
  const first = await request('pipe1', { messages, max_tokens: 512, tool_choice: 'required' })
  assert.equal(first.status, 200, first.body && JSON.parse(first.body).error?.code)
  const choice = JSON.parse(await output('pipe1')).choices[0]
  assert.equal(choice.finish_reason, 'tool_calls')
  assert.deepEqual(choice.message.tool_calls, [{ type: 'function', id: 'bridge-id', function: { name: 'sample.lookup', arguments: '{"value":"fixture-sample"}' } }])
  messages.push(choice.message, result('bridge-id', 'caller-answer'))
  assert.equal((await request('pipe2', { messages, stream: true, tool_choice: 'none' })).status, 200)
  const sse = await output('pipe2', 2)
  assert.match(sse, /caller-answer/)
  assert.match(sse, /\[DONE\]/)
  assert.deepEqual(p.requests, [])
  assert.doesNotMatch(JSON.stringify([p.store.get('forward-live'), p.logs, p.notifications]), /caller-answer|fixture-sample|iVBOR|bridge-id/)
})
