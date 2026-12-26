import test from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin, apiResponse, apiError, makeAccount, storageWithAccounts } from './helpers.mjs'

async function boot(opts = {}) {
  const plugin = loadPlugin(opts)
  await plugin.waitFor(() => plugin.listeners.has('WorkBuddy models'))
  await plugin.settle()
  return plugin
}

const sse = (chunks) => chunks.map((c) => 'data: ' + JSON.stringify(c) + '\n\n').join('') + 'data: [DONE]\n\n'

async function send(plugin, body, opts = {}) {
  return await plugin.emit('network.request', {
    id: opts.id || 'req-parity',
    listener: 'WorkBuddy models',
    method: 'POST',
    path: opts.path || '/v1/chat/completions',
    body: JSON.stringify(body),
    headers: opts.headers || {},
  })
}

function requestOf(fetchCalls, urlFragment) {
  const call = fetchCalls.find((c) => c.url.indexOf(urlFragment) >= 0)
  assert.ok(call, 'missing request to ' + urlFragment)
  return call
}

for (const build of [
  { site: 'workbuddy', endpoint: 'https://copilot.tencent.com', app: '5.13.2', cli: '2.185.0', appName: 'WorkBuddy', language: 'zh', electron: 'WorkBuddy' },
  { site: 'workbuddy-ai', endpoint: 'https://www.workbuddy.ai', app: '5.13.4', cli: '2.185.0', appName: 'workbuddy-ai', language: 'en', electron: 'WorkBuddyAI' },
]) test('endpoint headers, 400 retry and billing match official per-endpoint policy: ' + build.site, async () => {
  const a = makeAccount({ site: build.site, enterpriseId: 'ent-parity' })
  let opens = 0
  const plugin = await boot({
    storage: storageWithAccounts([a]),
    open: async () => ({ status: ++opens === 1 ? 400 : 200, handle: opens === 1 ? 'refused' : 'answer' }),
    read: async (handle) => ({ data: handle === 'refused' ? JSON.stringify({ msg: 'Illegal API invocation from an unapproved channel' }) : sse([{ choices: [{ delta: { content: 'OK' }, finish_reason: 'stop' }] }]), done: true }),
    fetch: async () => apiResponse({}),
  })
  await send(plugin, { model: 'glm-test', messages: [{ role: 'system', content: 'hello system' }, { role: 'user', content: 'hi' }] }, { headers: { Authorization: 'Bearer UNTRUSTED', 'X-API-Key': 'UNTRUSTED', 'X-Stainless-Package-Version': '999', 'X-Untrusted': 'raw' } })
  const chats = plugin.requests.filter((r) => r.open)
  assert.equal(chats.length, 2)
  const agent = 'WorkBuddy/' + build.app + ' ' + build.appName + '/' + build.app + ' CLI/' + build.cli
  const signed = { Authorization: 'Bearer ' + a.access, 'X-User-Id': a.uid, 'X-Domain': new URL(build.endpoint).host, 'X-Product': 'SaaS', 'X-IDE-Type': 'WorkBuddy', 'X-IDE-Name': 'WorkBuddy', 'X-IDE-Version': build.app, 'User-Agent': agent, 'X-Requested-With': 'XMLHttpRequest', 'X-Agent-Intent': 'craft', 'X-Agent-Purpose': 'conversation', 'X-Enterprise-Id': a.enterpriseId, 'X-Tenant-Id': a.enterpriseId }
  const expected = { ...signed, 'Content-Type': 'application/json', Accept: 'application/json', 'X-Private-Data': 'true', 'X-Agent-Type': 'main', 'X-Agent-Runtime': 'local-agent', 'X-Stainless-Retry-Count': '0', 'X-Stainless-Timeout': '1200', 'X-Stainless-Lang': 'js', 'X-Stainless-Package-Version': '7.39.0', 'X-Stainless-OS': 'Windows', 'X-Stainless-Arch': 'x64', 'X-Stainless-Runtime': 'node', 'X-Stainless-Runtime-Version': 'v22.21.1' }
  for (const r of chats) {
    assert.equal(r.url, build.endpoint + '/v2/chat/completions')
    for (const [key, value] of Object.entries(expected)) assert.equal(r.init.headers[key], value, key)
    for (const key of ['X-Conversation-ID', 'X-Conversation-Request-ID', 'X-Conversation-Message-ID', 'X-Request-ID']) assert.match(r.init.headers[key], /^[a-f0-9]{32}$/)
    assert.equal(r.init.headers['X-Untrusted'], undefined)
    assert.equal(r.init.headers['X-API-Key'], undefined)
  }
  assert.deepEqual(chats[0].init.headers, chats[1].init.headers)
  await plugin.emit('network.request', { id: 'models-parity', method: 'GET', path: '/v1/models' })
  const configs = plugin.requests.filter((r) => r.url.endsWith('/v3/config'))
  assert.ok(configs.length >= 2, 'chat and model-list config reads')
  for (const r of configs) {
    assert.equal(r.url, build.endpoint + '/v3/config')
    for (const [key, value] of Object.entries(signed)) assert.equal(r.init.headers[key], value, 'config ' + key)
    assert.equal(r.init.headers.Accept, 'application/json')
    for (const key of ['Origin', 'Referer', 'Content-Type', 'X-No-Enterprise-Id']) assert.equal(r.init.headers[key], undefined)
    assert.equal(r.init.headers['X-Private-Data'], undefined)
    assert.equal(r.init.headers['X-Stainless-Lang'], undefined)
  }
  if (build.site === 'workbuddy-ai') {
    await plugin.waitFor(() => plugin.requests.filter((r) => r.url.endsWith('/v2/report')).length >= 3)
    for (const r of plugin.requests.filter((r) => r.url.endsWith('/v2/report'))) {
      for (const key of ['Authorization', 'X-User-Id', 'X-Domain', 'X-Product', 'User-Agent', 'X-Requested-With', 'X-Enterprise-Id', 'X-Tenant-Id']) assert.equal(r.init.headers[key], signed[key], 'report ' + key)
      assert.equal(r.init.headers.Accept, 'application/json, text/plain, */*')
      assert.match(r.init.headers['X-Request-ID'], /^[a-f0-9]{32}$/)
      assert.equal(r.init.headers['X-Private-Data'], undefined)
      assert.equal(r.init.headers['X-Stainless-Lang'], undefined)
      for (const e of JSON.parse(r.init.body)) assert.equal(e.ideVersion, build.app)
    }
    const growth = JSON.parse(JSON.parse(chats[1].init.body).extra_vars.growthEvent)
    assert.equal(growth[0].extra.requestModelId, 'glm-test')
  }
  await plugin.sendFromPanel({ type: 'account.refresh', id: a.id })
  const meter = plugin.requests.filter((r) => r.url.includes('/billing/meter/'))
  assert.ok(meter.length)
  for (const r of meter) {
    const h = r.init.headers
    assert.equal(h.Authorization, signed.Authorization)
    assert.equal(h['X-Enterprise-Id'], a.enterpriseId)
    if (r.url.endsWith('/checkin-activity-status') || r.url.endsWith('/daily-checkin')) {
      assert.match(h['User-Agent'], /^Mozilla\/5\.0 \(Windows NT 10\.0; Win64; x64\)/)
      assert.ok(h['User-Agent'].includes(build.electron + '/' + build.app))
      assert.ok(h['User-Agent'].includes('Chrome/138.0.7204.251 Electron/37.10.3'))
    } else assert.equal(h['User-Agent'], 'WorkBuddy/' + build.app)
    assert.equal(h['X-Stainless-Lang'], undefined)
  }
})

test('headers match the official plugin: sign(), chatHeaders(), X-Stainless and conversation IDs', async () => {
  const account = makeAccount({ uid: 'u-parity', enterpriseId: 'ent-77', domain: '' })
  let upstream
  const plugin = await boot({
    storage: storageWithAccounts([account]),
    open: async (url, init) => {
      upstream = { url, init }
      return { status: 200, headers: { 'content-type': 'text/event-stream' }, handle: 'up-parity' }
    },
    read: async () => ({ data: '', done: true }),
  })
  await send(plugin, { model: 'glm-5.2', messages: [{ role: 'user', content: '你好' }] })
  const h = upstream.init.headers
  assert.equal(upstream.url, 'https://copilot.tencent.com/v2/chat/completions')
  const expected = {
    Authorization: 'Bearer ' + account.access,
    'X-User-Id': 'u-parity',
    'X-Domain': 'copilot.tencent.com',
    'X-Product': 'SaaS',
    'X-IDE-Type': 'WorkBuddy',
    'X-IDE-Name': 'WorkBuddy',
    'X-IDE-Version': '5.13.2',
    'User-Agent': 'WorkBuddy/5.13.2 WorkBuddy/5.13.2 CLI/2.185.0',
    'X-Requested-With': 'XMLHttpRequest',
    'X-Agent-Intent': 'craft',
    'X-Agent-Purpose': 'conversation',
    'X-Agent-Type': 'main',
    'X-Agent-Runtime': 'local-agent',
    'X-Private-Data': 'true',
    'X-Enterprise-Id': 'ent-77',
    'X-Tenant-Id': 'ent-77',
    Accept: 'application/json',
    'X-Stainless-Retry-Count': '0',
    'X-Stainless-Timeout': '1200',
    'X-Stainless-Lang': 'js',
    'X-Stainless-Package-Version': '7.39.0',
    'X-Stainless-OS': 'Windows',
    'X-Stainless-Arch': 'x64',
    'X-Stainless-Runtime': 'node',
    'X-Stainless-Runtime-Version': 'v22.21.1',
  }
  for (const [name, value] of Object.entries(expected)) assert.equal(h[name], value, 'header ' + name)
  assert.match(h['X-Conversation-ID'], /^[0-9a-f]{32}$/)
  assert.match(h['X-Conversation-Request-ID'], /^[0-9a-f]{32}$/)
  assert.equal(h['X-Conversation-Message-ID'], h['X-Request-ID'])
  assert.match(h['X-Conversation-Message-ID'], /^[0-9a-f]{32}$/)
  // The client's key/auth headers are never forwarded as-is.
  assert.equal(h['X-API-Key'], undefined)
})

test('401 renewal rebuilds complete chat headers with only the new authorization', async () => {
  const a = makeAccount()
  let opened = 0
  const plugin = await boot({ storage: storageWithAccounts([a]),
    fetch: async (url) => url.includes('/auth/token/refresh') ? apiResponse({ accessToken: 'fresh-parity-access', refreshToken: 'fresh-parity-refresh', expiresIn: 3600 }) : apiResponse({}),
    open: async () => (++opened === 1 ? { status: 401, headers: { 'www-authenticate': 'Bearer error="invalid_token"' }, handle: 'auth-error' } : { status: 200, handle: 'auth-ok' }),
    read: async (handle) => ({ data: handle === 'auth-error' ? 'invalid_token' : sse([{ choices: [{ delta: { content: 'OK' }, finish_reason: 'stop' }] }]), done: true }),
  })
  await send(plugin, { model: 'glm-test', messages: [{ role: 'user', content: 'hi' }] })
  const calls = plugin.requests.filter((r) => r.open)
  assert.equal(calls.length, 2)
  assert.equal(calls[1].init.headers.Authorization, 'Bearer fresh-parity-access')
  const ids = ['X-Conversation-Message-ID', 'X-Request-ID']
  // Every upstream attempt gets fresh message and link/trace headers; everything else is rebuilt identically.
  const trace = ['X-Trace-ID', 'X-B3-TraceId', 'X-B3-SpanId', 'X-B3-ParentSpanId', 'traceparent', 'b3']
  for (const [key, value] of Object.entries(calls[0].init.headers)) {
    if (key === 'Authorization') continue
    if (ids.includes(key)) assert.match(calls[1].init.headers[key], /^[a-f0-9]{32}$/)
    else if (trace.includes(key)) assert.notEqual(calls[1].init.headers[key], value, key)
    else assert.equal(calls[1].init.headers[key], value, key)
  }
  assert.equal(calls[1].init.headers['X-Agent-Core'], 'agent-cli')
  assert.equal(calls[1].init.headers['X-Client-Product'], 'WorkBuddy')
  assert.equal(JSON.parse(calls[1].init.body).cache_retention, 'long')
  assert.equal(plugin.store.get('account:' + a.id).expired, false)
  assert.equal(plugin.notifications.length, 0)
})

test('personal billing resource calls keep their own official short UA', async () => {
  for (const [site, app, language] of [['workbuddy', '5.13.2', 'zh'], ['workbuddy-ai', '5.13.4', 'en']]) {
    const a = makeAccount({ site })
    const p = await boot({ storage: storageWithAccounts([a]) })
    await p.sendFromPanel({ type: 'account.refresh', id: a.id })
    const resources = p.requests.filter((r) => /get-user-resource$/.test(r.url))
    assert.equal(resources.length, 1)
    for (const r of resources) {
      assert.equal(r.init.headers['User-Agent'], 'WorkBuddy/' + app)
      assert.equal(r.init.headers['Accept-Language'], undefined)
      assert.equal(r.init.headers.Authorization, 'Bearer ' + a.access)
      assert.equal(r.init.headers['X-Private-Data'], undefined)
    }
  }
})

test('stable conversation/turn IDs across steps of one send, and fresh IDs on the next user send', async () => {
  const account = makeAccount()
  const seen = []
  const plugin = await boot({
    storage: storageWithAccounts([account]),
    open: async (url, init) => {
      seen.push(init.headers)
      return { status: 200, headers: { 'content-type': 'text/event-stream' }, handle: 'up-stable' }
    },
    read: async () => ({ data: '', done: true }),
  })
  const base = [{ role: 'system', content: 'You are helpful.' }, { role: 'user', content: '第一步' }]
  await send(plugin, { model: 'glm-5.2', messages: base })
  // Same user send, a tool result and the assistant's next step: same conversation + turn, new message ID.
  await send(plugin, {
    model: 'glm-5.2',
    messages: base.concat([
      { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'check', arguments: '{}' } }] },
      { role: 'tool', name: 'check', content: 'ok' },
    ]),
  })
  assert.equal(seen[0]['X-Conversation-ID'], seen[1]['X-Conversation-ID'])
  assert.equal(seen[0]['X-Conversation-Request-ID'], seen[1]['X-Conversation-Request-ID'])
  assert.notEqual(seen[0]['X-Conversation-Message-ID'], seen[1]['X-Conversation-Message-ID'])
  // The user's next message keeps the conversation but opens a new turn.
  await send(plugin, { model: 'glm-5.2', messages: base.concat([{ role: 'assistant', content: 'done' }, { role: 'user', content: '第二步' }]) })
  assert.equal(seen[0]['X-Conversation-ID'], seen[2]['X-Conversation-ID'])
  assert.notEqual(seen[0]['X-Conversation-Request-ID'], seen[2]['X-Conversation-Request-ID'])
})

test('body preparation matches systemOn: default system, unflag, max_tokens, developer, reasoning, content parts', async () => {
  const account = makeAccount()
  let upstream
  const plugin = await boot({
    storage: storageWithAccounts([account]),
    open: async (url, init) => {
      upstream = JSON.parse(init.body)
      return { status: 200, headers: { 'content-type': 'text/event-stream' }, handle: 'up-body' }
    },
    read: async () => ({ data: '', done: true }),
  })
  await send(plugin, {
    model: 'glm-5.2',
    max_completion_tokens: 512,
    messages: [
      { role: 'developer', content: "You are Claude Code, Anthropic's official CLI for Claude" },
      { role: 'assistant', content: '', reasoning_content: '先前思考', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'check', arguments: '{}' } }] },
      { role: 'user', content: [{ type: 'input_text', text: '看这个' }, { type: 'input_image', image_url: 'https://example.test/a.png' }, { type: 'input_audio', audio: { format: 'wav', data: 'AAAA' } }] },
    ],
  })
  assert.equal(upstream.max_tokens, 512)
  assert.equal(upstream.max_completion_tokens, undefined)
  assert.equal(upstream.messages[0].role, 'system')
  assert.equal(upstream.messages[0].content, "You are Claude Code, Anthropic's CLI for Claude") // FLAGGED, in place
  assert.equal(upstream.messages.length, 3)
  assert.equal(upstream.messages[1].reasoning, '先前思考')
  assert.equal(upstream.messages[1].reasoning_content, undefined)
  assert.deepEqual(upstream.messages[2].content, [
    { type: 'text', text: '看这个' },
    { type: 'image_url', image_url: { url: 'https://example.test/a.png' } },
    { type: 'text', text: '[attachment: audio, wav, 3 B]' },
  ])
})

test('fitTools: fitSchema, fitShape, objectRoot, typeUnions, tool names and tool_choice', async () => {
  const account = makeAccount()
  let upstream
  const plugin = await boot({
    storage: storageWithAccounts([account]),
    open: async (url, init) => {
      upstream = JSON.parse(init.body)
      return { status: 200, headers: { 'content-type': 'text/event-stream' }, handle: 'up-tools' }
    },
    read: async () => ({ data: '', done: true }),
  })
  await send(plugin, {
    model: 'kimi-k3.1-pro',
    messages: [
      { role: 'system', content: 'You are a helpful assistant.' },
      { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: '搜索.文档', arguments: '{}' } }] },
      { role: 'tool', name: '搜索.文档', content: 'ok' },
    ],
    tool_choice: { type: 'function', function: { name: '搜索.文档' } },
    tools: [
      {
        type: 'function',
        function: {
          name: '搜索.文档',
          parameters: {
            type: 'array', // invalid root type → object
            pattern: '^[^\\uD800-\\uDFFF]*$',
            properties: {
              a: { type: 'String', enum: [], required: 'bad' },
              b: { pattern: '^\\0ok$', items: [{ type: 'string' }, { type: 'number' }] },
            },
          },
        },
      },
      { type: 'function', function: { name: 'valid', parameters: { oneOf: [{ type: 'object', properties: { x: { type: 'string' } } }] } } },
    ],
  })
  const tools = upstream.tools
  assert.ok(tools.every((t) => /^[A-Za-z0-9_-]+$/.test(t.function.name)))
  const safe = tools[0].function.name
  assert.equal(upstream.tool_choice, 'auto')
  // systemOn → callText for kimi-k3.1-pro call-only assistant turn
  assert.equal(upstream.messages[1].content, ' ')
  assert.equal(upstream.messages[1].tool_calls[0].function.name, safe)
  assert.equal(upstream.messages[2].name, safe)
  const ps = tools[0].function.parameters
  assert.equal(ps.type, 'object')
  assert.equal(ps.pattern, undefined) // REA surrogate guard removed
  assert.equal(ps.properties.a.type, 'string')
  assert.equal(ps.properties.a.enum, undefined) // empty enum removed
  assert.equal(ps.properties.a.required, undefined)
  assert.equal(ps.properties.b.pattern, '^\\u0000ok$')
  assert.equal(ps.properties.b.items.anyOf.length, 2)
  // fitShape + objectRoot + typeUnions on the second tool
  assert.equal(tools[1].function.parameters.type, 'object')
  assert.equal(tools[1].function.parameters.properties.x.type, 'string')
})

test('default reasoning effort is taken from /v3/config when the client names none', async () => {
  const account = makeAccount()
  let upstream
  const plugin = await boot({
    storage: storageWithAccounts([account]),
    open: async (url, init) => {
      upstream = JSON.parse(init.body)
      return { status: 200, headers: { 'content-type': 'text/event-stream' }, handle: 'up-effort' }
    },
    fetch: async (url) => {
      if (url.indexOf('/v3/config') >= 0) {
        return apiResponse({
          agents: [{ name: 'cli', models: ['deepseek-v4.1-flash'] }],
          models: [{ id: 'deepseek-v4.1-flash', reasoning: { defaultEffort: 'high', supportedEfforts: ['none', 'low', 'high', 'max'] } }],
        })
      }
      return apiResponse({})
    },
    read: async () => ({ data: '', done: true }),
  })
  await send(plugin, { model: 'deepseek-v4.1-flash', messages: [{ role: 'user', content: 'hi' }] })
  assert.equal(upstream.reasoning_effort, 'high')
})

test('WorkBuddy AI chat gets growthEvent extra_vars and post-reply /v2/report activity events', async () => {
  const account = makeAccount({ site: 'workbuddy-ai', name: 'AI 账号', uid: 'u-ai' })
  let upstream
  const response = sse([
    { created: 1766500000, model: 'glm-5.3', choices: [{ index: 0, delta: { role: 'assistant', content: '你好' } }] },
    { choices: [{ index: 0, delta: { content: '，世界' }, finish_reason: 'stop' }], usage: { prompt_tokens: 4, completion_tokens: 5, total_tokens: 9 } },
  ])
  let readDone = false
  const plugin = await boot({
    storage: storageWithAccounts([account]),
    fetch: async (url) => {
      if (url.indexOf('/v3/config') >= 0) {
        return apiResponse({
          agents: [{ name: 'cli', models: ['glm-5.3'] }],
          models: [{ id: 'glm-5.3', name: 'GLM-5.3', maxInputTokens: 1000000 }],
        })
      }
      return apiResponse({})
    },
    open: async (url, init) => {
      upstream = { url, init }
      return { status: 200, headers: { 'content-type': 'text/event-stream' }, handle: 'up-report' }
    },
    read: async () => {
      if (readDone) return { data: '', done: true }
      readDone = true
      return { data: response, done: true }
    },
  })
  const answer = await send(plugin, { model: 'glm-5.3', messages: [{ role: 'user', content: 'hello' }] })
  assert.equal(answer[0].status, 200)
  assert.equal(answer[0].more, true)
  const body = JSON.parse(upstream.init.body)
  assert.equal(upstream.url, 'https://www.workbuddy.ai/v2/chat/completions')
  assert.equal(body.extra_vars.initiator, 'user')
  const growth = JSON.parse(body.extra_vars.growthEvent)
  assert.equal(growth.length, 1)
  assert.equal(growth[0].eventCode, 'chat_request_send')
  assert.equal(growth[0].id, upstream.init.headers['X-Conversation-ID'])
  assert.equal(growth[0].extra.inputLength, 5)
  assert.equal(growth[0].extra.requestModelName, 'GLM-5.3')
  // Wait for the stream pump and the /v2/report bodies it sends afterwards.
  await plugin.waitFor(() => plugin.requests.some((r) => r.url.endsWith('/v2/report')))
  const reports = plugin.requests.filter((r) => r.url.endsWith('/v2/report')).map((r) => JSON.parse(r.init.body))
  assert.ok(reports.length >= 3, 'expected 3 report batches')
  const codes = reports.flat().map((e) => e.eventCode)
  for (const code of ['chat_message_send', 'chat_request_send', 'chat_message_response', 'chat_message_status', 'chat_request_response', 'agent_task_completed', 'chat_response_complete']) {
    assert.ok(codes.includes(code), 'missing ' + code)
  }
  const sendEvent = reports.flat().find((e) => e.eventCode === 'chat_request_send')
  assert.equal(sendEvent.userId, 'u-ai')
  assert.equal(sendEvent.requestModelId, 'glm-5.3')
  assert.equal(sendEvent.inputLength, 5)
  assert.equal(sendEvent.extName, 'workbuddy-desktop')
})

test('a refused channel line is retried with the comma before moving the system prompt', async () => {
  const account = makeAccount()
  let tries = 0
  const bodies = []
  let readDone = false
  const plugin = await boot({
    storage: storageWithAccounts([account]),
    open: async (url, init) => {
      bodies.push(JSON.parse(init.body))
      tries++
      if (tries === 1) return { status: 400, headers: { 'content-type': 'application/json' }, handle: 'up-refused' }
      return { status: 200, headers: { 'content-type': 'text/event-stream' }, handle: 'up-ok' }
    },
    fetch: async (url) => {
      if (url.endsWith('/v2/chat/completions')) return apiError(400, { code: 11128, msg: 'Illegal API invocation from an unapproved channel' })
      return apiResponse({})
    },
    read: async (handle) => {
      if (handle === 'up-refused') return { data: JSON.stringify({ code: 11128, msg: 'Illegal API invocation from an unapproved channel' }), done: true }
      if (readDone) return { data: '', done: true }
      readDone = true
      return { data: 'data: [DONE]\n\n', done: true }
    },
  })
  const answer = await send(plugin, {
    model: 'glm-5.2',
    messages: [
      { role: 'system', content: 'You are an AI agent, powered by DeepSeek Harness.' },
      { role: 'user', content: 'hi' },
    ],
  })
  // A refused channel line is already rewritten by systemOn's FLAGGED before the first send.
  // If WorkBuddy still refuses it, the loader's next step moves the system prompt into the user's words.
  assert.equal(answer[0].status, 200)
  assert.equal(tries, 2)
  assert.equal(bodies[0].messages[0].content, 'You are an AI agent, powered by DeepSeek Harness.')
  assert.ok(bodies[1].messages[1].content.indexOf('<instructions>') >= 0)
  assert.equal(bodies[1].messages[0].content, 'You are a helpful assistant.')
})

test('a 11159 signature refusal is pre-empted by normalizeParts in systemOn', async () => {
  const account = makeAccount()
  let tries = 0
  const bodies = []
  const plugin = await boot({
    storage: storageWithAccounts([account]),
    open: async (url, init) => {
      bodies.push(JSON.parse(init.body))
      tries++
      return { status: 200, headers: { 'content-type': 'text/event-stream' }, handle: 'up-sig-ok' }
    },
    read: async () => ({ data: '', done: true }),
  })
  const answer = await send(plugin, {
    model: 'glm-5.2',
    messages: [
      { role: 'system', content: 'You are a helpful assistant.' },
      { role: 'assistant', content: [{ type: 'thinking', thinking: 'secret' }] },
      { role: 'user', content: 'hi' },
    ],
  })
  assert.equal(tries, 1)
  assert.equal(answer[0].status, 200)
  // WorkBuddy's chat endpoint only takes text/image_url parts; normalizeParts
  // degrades unsupported parts before the first send, so no 11159 occurs.
  assert.deepEqual(bodies[0].messages[1].content, [{ type: 'text', text: '[unsupported content: thinking]' }])
})

test('custom model IDs drop X-Private-Data and X-Agent-Intent, as chatHeaders() does', async () => {
  const account = makeAccount({ enterpriseId: 'ent-1' })
  let h
  const plugin = await boot({
    storage: storageWithAccounts([account]),
    open: async (url, init) => {
      h = init.headers
      return { status: 200, headers: { 'content-type': 'text/event-stream' }, handle: 'up-custom' }
    },
    read: async () => ({ data: '', done: true }),
  })
  await send(plugin, { model: 'custom:my-model', messages: [{ role: 'user', content: 'hi' }] })
  assert.equal(h['X-Private-Data'], undefined)
  assert.equal(h['X-Agent-Intent'], undefined)
  assert.equal(h['X-Agent-Type'], 'main')
  assert.equal(h['X-Enterprise-Id'], 'ent-1')
})

test('when /v3/config fails, growth and report events fall back to the model id, not a static table', async () => {
  const account = makeAccount({ site: 'workbuddy-ai', name: 'AI 账号', uid: 'u-ai' })
  let upstream
  const response = sse([
    { created: 1766500000, model: 'glm-5.3', choices: [{ index: 0, delta: { role: 'assistant', content: '你好' } }] },
    { choices: [{ index: 0, delta: { content: '世界' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 } },
  ])
  let readDone = false
  const plugin = await boot({
    storage: storageWithAccounts([account]),
    fetch: async (url) => {
      if (url.indexOf('/v3/config') >= 0) throw new Error('offline')
      return apiResponse({})
    },
    open: async (url, init) => {
      upstream = { url, init }
      return { status: 200, headers: { 'content-type': 'text/event-stream' }, handle: 'up-fallback' }
    },
    read: async () => {
      if (readDone) return { data: '', done: true }
      readDone = true
      return { data: response, done: true }
    },
  })
  const answer = await send(plugin, { model: 'glm-5.3', messages: [{ role: 'user', content: 'hello' }] })
  assert.equal(answer[0].status, 200)
  const body = JSON.parse(upstream.init.body)
  const growth = JSON.parse(body.extra_vars.growthEvent)
  assert.equal(growth[0].extra.requestModelName, 'glm-5.3')
  await plugin.waitFor(() => plugin.requests.some((r) => r.url.endsWith('/v2/report')))
  const reports = plugin.requests.filter((r) => r.url.endsWith('/v2/report')).map((r) => JSON.parse(r.init.body)).flat()
  assert.equal(reports.find((e) => e.eventCode === 'chat_request_send').requestModelName, 'glm-5.3')
})
