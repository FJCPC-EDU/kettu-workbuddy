import test from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin, apiResponse, apiError, makeAccount, storageWithAccounts } from './helpers.mjs'

const pathOf = (url) => new URL(url).pathname

async function boot(opts = {}) {
  const plugin = loadPlugin(opts)
  await plugin.waitFor(() => plugin.listeners.has('WorkBuddy models'))
  await plugin.settle()
  return plugin
}

const sse = (chunks) =>
  chunks.map((c) => 'data: ' + JSON.stringify(c) + '\n\n').join('') + 'data: [DONE]\n\n'

test('the relay provider is injected without an API key both before and after sign-in', async () => {
  const account = makeAccount()
  const plugin = await boot({ storage: storageWithAccounts([account]) })
  const cn = plugin.providers.get('cn')
  assert.ok(cn, 'the provider is injected as soon as the listener is up and an account is signed in')
  assert.equal(cn.baseUrl, 'http://127.0.0.1:53111/secret-relay-token/v1/cn')
  assert.equal(cn.keySetting, undefined)
  assert.equal(cn.auth, undefined)
  assert.ok(plugin.providers.get('ai'), 'the other build is injected with a placeholder until signed in')
  assert.deepEqual(plugin.providers.get('ai').models.map((m) => m.id), ['workbuddy-login'])
  const snap = await plugin.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(snap.data.forward.running, true)
  assert.equal(snap.data.forward.address, 'http://127.0.0.1:53111')
  assert.equal(snap.data.relay.origin, 'http://127.0.0.1:53111')
  assert.equal(snap.data.providers.workbuddy.registered, true)
  assert.equal(snap.data.providers.workbuddy.viaRelay, true)
  assert.ok(!JSON.stringify(plugin.posted.map((p) => p.message)).includes('secret-relay-token'), 'the listener secret never reaches the panel')
  assert.ok(!JSON.stringify(snap.data).includes(account.access))
})

test('install time: no account still injects both providers with the placeholder model', async () => {
  const plugin = await boot({})
  assert.deepEqual(plugin.providers.get('cn').models.map((m) => m.id), ['workbuddy-login'])
  assert.deepEqual(plugin.providers.get('ai').models.map((m) => m.id), ['workbuddy-login'])
  // A placeholder chat reaches the relay but is refused with a sign-in hint (no account).
  const answer = await plugin.emit('network.request', { id: 'req-ph', listener: 'WorkBuddy models', method: 'POST', path: '/v1/chat/completions', body: JSON.stringify({ model: 'workbuddy-login', messages: [{ role: 'user', content: 'hi' }] }) })
  assert.equal(answer[0].status, 503)
})

test('POST /v1/chat/completions wraps the chat as WorkBuddy\'s CLI and streams the answer back', async () => {
  const account = makeAccount()
  let upstream
  const sseBody = sse([
    { id: 'c1', created: 1766500000, model: 'glm-5.2', choices: [{ index: 0, delta: { role: 'assistant', content: '你好' } }] },
    { id: 'c1', choices: [{ index: 0, delta: { content: '，世界', reasoning_content: '想了一下' }, finish_reason: 'stop' }], usage: { prompt_tokens: 4, completion_tokens: 5, total_tokens: 9 } },
  ])
  const plugin = await boot({
    storage: storageWithAccounts([account]),
    open: async (url, init) => {
      upstream = { url, init }
      return { status: 200, headers: { 'content-type': 'text/event-stream; charset=utf-8' }, handle: 'up-chat', body: undefined }
    },
    read: async (handle) => {
      assert.equal(handle, 'up-chat')
      if (readCount++ === 0) return { data: sseBody, done: false }
      return { data: '', done: true }
    },
  })
  let readCount = 0
  const answer = await plugin.emit('network.request', {
    id: 'req-1',
    listener: 'WorkBuddy models',
    method: 'POST',
    path: '/v1/chat/completions',
    body: JSON.stringify({
      model: 'glm-5.2',
      messages: [
        { role: 'system', content: 'You are helpful.' },
        { role: 'user', content: '说两句话' },
      ],
      stream: true,
      max_completion_tokens: 256,
    }),
    headers: { authorization: 'Bearer client-key' },
  })
  const result = answer[0]
  assert.equal(result.status, 200)
  assert.equal(result.more, true)
  assert.ok(upstream)
  assert.equal(upstream.url, 'https://copilot.tencent.com/v2/chat/completions')
  const h = upstream.init.headers
  assert.equal(h.Authorization, 'Bearer ' + account.access)
  assert.equal(h['X-User-Id'], account.uid)
  assert.equal(h['X-Product'], 'SaaS')
  assert.equal(h['X-IDE-Type'], 'WorkBuddy')
  assert.equal(h['X-Agent-Type'], 'main')
  assert.equal(h['X-Agent-Runtime'], 'local-agent')
  assert.equal(h['X-Private-Data'], 'true')
  assert.ok(/^WorkBuddy\/5\.13\.2 WorkBuddy\/5\.13\.2 CLI\/2\.185\.0$/.test(h['User-Agent']))
  assert.ok(h['X-Conversation-ID'])
  assert.ok(h['X-Conversation-Request-ID'])
  assert.ok(h['X-Conversation-Message-ID'])
  assert.ok(h['X-Request-ID'])
  // The client key is not forwarded as such; the signed-in account's token is used.
  assert.equal(h['X-API-Key'], undefined)
  const body = JSON.parse(upstream.init.body)
  assert.equal(body.model, 'glm-5.2')
  assert.equal(body.stream, true)
  assert.equal(body.max_tokens, 256)
  assert.equal(body.max_completion_tokens, undefined)
  assert.equal(body.messages[0].role, 'system')
  // Streamed through unchanged.
  await plugin.waitFor(() => plugin.finishes.some((f) => f.handle === 'req-1'))
  assert.deepEqual(plugin.writes.map((w) => w.handle), ['req-1'])
  assert.equal(plugin.writes[0].data, sseBody)
})

test('the model prefix selects the build and WorkBuddy AI gets growthEvent extra_vars', async () => {
  const account = makeAccount({ site: 'workbuddy-ai', uid: 'u-ai', name: 'AI 账号' })
  let upstream
  const plugin = await boot({
    storage: storageWithAccounts([account]),
    open: async (url, init) => {
      upstream = { url, init }
      return { status: 200, headers: { 'content-type': 'text/event-stream' }, handle: 'up-ai' }
    },
    read: async () => ({ data: '', done: true }),
  })
  await plugin.emit('network.request', {
    id: 'req-ai', listener: 'WorkBuddy models', method: 'POST', path: '/v1/chat/completions',
    body: JSON.stringify({ model: 'workbuddy-ai:glm-5.3', messages: [{ role: 'user', content: 'hello' }], stream: false }),
  })
  assert.ok(upstream)
  assert.equal(upstream.url, 'https://www.workbuddy.ai/v2/chat/completions')
  const body = JSON.parse(upstream.init.body)
  assert.equal(body.model, 'glm-5.3')
  assert.ok(body.extra_vars)
  assert.equal(body.extra_vars.initiator, 'user')
  const events = JSON.parse(body.extra_vars.growthEvent)
  assert.equal(events.length, 1)
  assert.equal(events[0].eventCode, 'chat_request_send')
  assert.equal(events[0].id, upstream.init.headers['X-Conversation-ID'])
  assert.equal(events[0].extra.inputLength, 5)
  assert.equal(events[0].extra.mode, 'craft')
  assert.equal(events[0].extra.requestModelId, 'glm-5.3')
  assert.equal(upstream.init.headers.Authorization, 'Bearer ' + account.access)
  // stream:false was joined into one OpenAI completion.
  const snap = plugin.snapshot
  assert.ok(snap)
})

test('stream:false joins an SSE transcript into one chat.completion', async () => {
  const account = makeAccount()
  const sseBody = sse([
    { created: 1766500000, model: 'glm-5.2', choices: [{ index: 0, delta: { content: '你好' } }] },
    { choices: [{ index: 0, delta: { content: '世界', reasoning_content: '想' }, finish_reason: 'stop' }], usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 } },
  ])
  const plugin = await boot({
    storage: storageWithAccounts([account]),
    open: async () => ({ status: 200, headers: { 'content-type': 'text/event-stream' }, handle: 'up-join' }),
    read: async () => {
      if (readDone++) return { data: '', done: true }
      return { data: sseBody, done: true }
    },
  })
  let readDone = 0
  const answer = await plugin.emit('network.request', {
    id: 'req-json', listener: 'WorkBuddy models', method: 'POST', path: '/v1/cn/chat/completions',
    body: JSON.stringify({ model: 'glm-5.2', messages: [{ role: 'user', content: 'hi' }], stream: false }),
  })
  const result = answer[0]
  assert.equal(result.status, 200)
  assert.equal(result.more, true)
  assert.equal(result.headers['content-type'], 'application/json')
  await plugin.waitFor(() => plugin.finishes.some(f => f.handle === 'req-json'))
  const completion = JSON.parse(plugin.writes.filter(w => w.handle === 'req-json').map(w => w.data).join(''))
  assert.equal(completion.object, 'chat.completion')
  assert.equal(completion.model, 'glm-5.2')
  assert.equal(completion.choices[0].message.content, '你好世界')
  assert.equal(completion.choices[0].message.reasoning_content, '想')
  assert.equal(completion.choices[0].finish_reason, 'stop')
  assert.equal(completion.usage.total_tokens, 6)
})

test('tools are shaped and invalid tool names are renamed in history', async () => {
  const account = makeAccount()
  let sent
  const plugin = await boot({
    storage: storageWithAccounts([account]),
    open: async (url, init) => {
      sent = JSON.parse(init.body)
      return { status: 200, headers: { 'content-type': 'text/event-stream' }, handle: 'up-tools' }
    },
    read: async () => ({ data: '', done: true }),
  })
  await plugin.emit('network.request', {
    id: 'req-tools', listener: 'WorkBuddy models', method: 'POST', path: '/v1/chat/completions',
    body: JSON.stringify({
      model: 'glm-5.2',
      messages: [
        { role: 'user', content: '工具' },
        { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: '搜索.文档', arguments: '{}' } }] },
        { role: 'tool', name: '搜索.文档', content: '结果' },
      ],
      tools: [
        { type: 'function', function: { name: '搜索.文档', parameters: { oneOf: [{ type: 'object', properties: { q: { type: 'string' } } }] } } },
        { type: 'function', function: { name: 'check', parameters: { enum: ['a', 'b'] } } },
      ],
      stream: false,
    }),
  })
  const names = sent.tools.map((t) => t.function.name)
  assert.ok(names.every((n) => /^[A-Za-z0-9_-]+$/.test(n)))
  const callName = sent.messages.find((m) => m && m.role === 'assistant' && m.tool_calls && m.tool_calls.length).tool_calls[0].function.name
  assert.equal(callName, names[0])
  assert.equal(sent.messages.find((m) => m && m.role === 'tool').name, names[0])
})

test('an upstream error is passed back as an OpenAI error and 401 is recorded', async () => {
  const account = makeAccount()
  const plugin = await boot({
    storage: storageWithAccounts([account]),
    open: async () => ({ status: 401, headers: { 'www-authenticate': 'Bearer realm="copilot", error="invalid_token"' }, handle: 'up-401', body: undefined }),
    fetch: async (url) => {
      if (url.endsWith('/v2/chat/completions')) return apiError(401, { code: 10005, msg: 'token expired' })
      if (url.endsWith('/v2/plugin/auth/token/refresh')) return apiError(401, { code: 12153, msg: 'refresh token revoked' })
      return apiResponse({})
    },
    read: async () => ({ data: '', done: true }),
    errorBodies: { 'up-401': JSON.stringify({ code: 10005, msg: 'token expired' }) },
  })
  const answer = await plugin.emit('network.request', {
    id: 'req-401', listener: 'WorkBuddy models', method: 'POST', path: '/v1/chat/completions',
    body: JSON.stringify({ model: 'glm-5.2', messages: [{ role: 'user', content: 'hi' }] }),
  })
  assert.equal(answer[0].status, 401)
  const err = JSON.parse(answer[0].body).error
  assert.ok(/token expired|refresh token revoked|拒绝/.test(err.message), err.message)
  assert.equal(plugin.store.get('account:' + account.id).expired, true)
})

test('no account gives 503, and unknown paths and bad JSON are refused', async () => {
  const plugin = await boot({})
  const noAccount = await plugin.emit('network.request', { id: 'r1', listener: 'WorkBuddy models', method: 'POST', path: '/v1/chat/completions', body: JSON.stringify({ model: 'glm-5.2', messages: [{ role: 'user', content: 'x' }] }) })
  assert.equal(noAccount[0].status, 503)
  assert.ok(JSON.parse(noAccount[0].body).error.message.includes('登录'))
  const notFound = await plugin.emit('network.request', { id: 'r2', listener: 'WorkBuddy models', method: 'GET', path: '/v1/other' })
  assert.equal(notFound[0].status, 404)
  const bad = await plugin.emit('network.request', { id: 'r3', listener: 'WorkBuddy models', method: 'POST', path: '/v1/chat/completions', body: '{not json' })
  assert.equal(bad[0].status, 400)
  const empty = await plugin.emit('network.request', { id: 'r4', listener: 'WorkBuddy models', method: 'POST', path: '/v1/chat/completions', body: JSON.stringify({ model: 'glm-5.2', messages: [] }) })
  assert.equal(empty[0].status, 400)
})

test('GET /v1/models lists the signed-in build\'s catalogue and /health is public', async () => {
  const account = makeAccount()
  const plugin = await boot({
    storage: storageWithAccounts([account]),
    fetch: async (url) => {
      if (pathOf(url) === '/v3/config') return apiResponse({ agents: [{ name: 'cli', models: ['glm-5.2', 'hy3'] }], models: [{ id: 'glm-5.2', name: 'GLM-5.2', maxInputTokens: 100000 }, { id: 'hy3', name: 'Hy3' }] })
      return apiResponse({})
    },
  })
  const health = await plugin.emit('network.request', { id: 'h1', listener: 'WorkBuddy models', method: 'GET', path: '/health' })
  assert.equal(JSON.parse(health[0].body).ok, true)
  const models = await plugin.emit('network.request', { id: 'm1', listener: 'WorkBuddy models', method: 'GET', path: '/v1/models' })
  const list = JSON.parse(models[0].body)
  assert.equal(list.object, 'list')
  assert.ok(list.data.some((m) => m.id === 'workbuddy:glm-5.2'))
})

test('GET /v1/models lists only the real /v3/config catalogue (never a fake chat list) and adds fixed services when signed in', async () => {
  const account = makeAccount()
  let fail = true
  const plugin = await boot({
    storage: storageWithAccounts([account]),
    fetch: async (url) => {
      if (pathOf(url) === '/v3/config') {
        if (fail) return { status: 500, headers: {}, body: JSON.stringify({ code: 5000, msg: 'boom' }) }
        return apiResponse({ agents: [{ name: 'cli', models: ['glm-5.2'] }], models: [{ id: 'glm-5.2', name: 'GLM-5.2' }] })
      }
      return apiResponse({})
    },
  })
  // Failed catalogue: no chat or media model is invented; the fixed speech / embedding services stay listed.
  const failed = JSON.parse((await plugin.emit('network.request', { id: 'm-fail', listener: 'WorkBuddy models', method: 'GET', path: '/v1/models' }))[0].body)
  assert.equal(failed.object, 'list')
  assert.deepEqual(failed.data.filter((m) => m.type === 'chat'), [], 'no chat models when the catalogue read fails')
  assert.deepEqual(failed.data.map((m) => m.id), ['workbuddy:workbuddy-tts', 'workbuddy:workbuddy-transcribe', 'workbuddy:bge-m3'])
  fail = false
  const ok = JSON.parse((await plugin.emit('network.request', { id: 'm-ok', listener: 'WorkBuddy models', method: 'GET', path: '/v1/models' }))[0].body)
  assert.deepEqual(ok.data.map((m) => m.id), ['workbuddy:glm-5.2', 'workbuddy:workbuddy-tts', 'workbuddy:workbuddy-transcribe', 'workbuddy:bge-m3'])
  assert.equal(ok.data[0].display_name, 'GLM-5.2')
  assert.equal(ok.data[0].type, 'chat')
  assert.equal(ok.data[0].owned_by, 'workbuddy')
})
