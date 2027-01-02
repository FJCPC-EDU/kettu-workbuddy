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

for (const [site, endpoint] of [['workbuddy', 'https://copilot.tencent.com'], ['workbuddy-ai', 'https://www.workbuddy.ai']]) {
  test('WorkBuddy catalogue, chat and enterprise billing keep separate header contracts on ' + site, async () => {
    const a = makeAccount({ site, enterpriseId: 'ent-parity' })
    const p = await boot({ storage: storageWithAccounts([a]),
      open: async () => ({ status: 200, handle: 'up' }),
      read: async () => ({ data: sse([{ choices: [{ delta: { content: 'OK' }, finish_reason: 'stop' }] }]), done: true }),
      fetch: async () => apiResponse({ limitNum: 500, credit: 60 }),
    })
    await send(p, { model: 'glm-test', messages: [{ role: 'user', content: 'hi' }] }, {
      headers: { Authorization: 'Bearer UNTRUSTED', 'X-API-Key': 'UNTRUSTED', 'X-Stainless-Package-Version': '999', 'X-Untrusted': 'raw' },
    })
    await p.sendFromPanel({ type: 'account.refresh', id: a.id })
    const chats = p.requests.filter(r => r.open)
    const configs = p.requests.filter(r => r.url.endsWith('/v3/config'))
    const meters = p.requests.filter(r => r.url.includes('/billing/meter/'))
    assert.equal(chats.length, 1)
    assert.ok(configs.length >= 2)
    assert.equal(meters.length, 1)
    assert.ok(meters[0].url.endsWith('/billing/meter/get-enterprise-user-usage'))
    assert.equal(p.requests.some(r => r.url.includes('/activity/growth/')), false)
    for (const r of [...chats, ...configs, ...meters]) {
      const h = r.init.headers
      assert.equal(h.Authorization, 'Bearer ' + a.access)
      assert.equal(h['X-User-Id'], a.uid)
      assert.equal(h['X-Enterprise-Id'], a.enterpriseId)
      assert.equal(h['X-Tenant-Id'], a.enterpriseId)
      assert.equal(h['X-Domain'], new URL(endpoint).host)
      const cnConfig = site === 'workbuddy' && configs.includes(r)
      const cnModel = cnConfig || (site === 'workbuddy' && r.open)
      const version = p.store.get('boot-version')
      assert.equal(h['User-Agent'], (cnModel ? 'WorkBuddy/' + version + ' ' : '') + 'kettu-workbuddy/' + version)
      assert.equal(h['X-Requested-With'], cnModel ? 'XMLHttpRequest' : undefined)
      assert.equal(h.Origin, cnConfig ? 'https://www.codebuddy.cn' : undefined)
      assert.equal(h.Referer, cnConfig ? 'https://www.codebuddy.cn/' : undefined)
      assert.doesNotMatch(JSON.stringify(h), /UNTRUSTED|X-Untrusted|X-API-Key|X-Stainless|X-IDE|X-Client-|X-Agent-Core|baggage/)
      if (!r.open) {
        assert.equal(h['X-Private-Data'], undefined)
        assert.equal(h['X-Agent-Intent'], undefined)
        assert.equal(h['X-Conversation-ID'], undefined)
      }
    }
    for (const config of configs) {
      assert.equal(config.url, endpoint + '/v3/config')
      assert.equal(config.init.headers['Content-Type'], undefined)
      assert.equal(config.init.headers.Accept, site === 'workbuddy' ? 'application/json, text/plain, */*' : 'application/json')
    }
    assert.equal(chats[0].url, endpoint + '/v2/chat/completions')
    const h = chats[0].init.headers
    assert.equal(h['X-Private-Data'], 'true')
    for (const key of ['X-Conversation-ID', 'X-Conversation-Request-ID', 'X-Conversation-Message-ID', 'X-Request-ID']) assert.match(h[key], /^[a-f0-9]{32}$/)
    assert.equal(h['X-Conversation-Message-ID'], h['X-Request-ID'])
  })
}

test('401 renewal rebuilds chat headers only on the next explicit request', async () => {
  const a = makeAccount()
  let opened = 0
  const plugin = await boot({ storage: storageWithAccounts([a]),
    fetch: async (url) => url.includes('/auth/token/refresh') ? apiResponse({ accessToken: 'fresh-parity-access', refreshToken: 'fresh-parity-refresh', expiresIn: 3600 }) : apiResponse({}),
    open: async () => (++opened === 1 ? { status: 401, headers: { 'www-authenticate': 'Bearer error="invalid_token"' }, handle: 'auth-error' } : { status: 200, handle: 'auth-ok' }),
    read: async (handle) => ({ data: handle === 'auth-error' ? 'invalid_token' : sse([{ choices: [{ delta: { content: 'OK' }, finish_reason: 'stop' }] }]), done: true }),
  })
  const ask = { model: 'glm-test', messages: [{ role: 'user', content: 'hi' }] }
  assert.equal((await send(plugin, ask))[0].status, 401)
  assert.equal(opened, 1)
  assert.equal((await send(plugin, ask, { id: 'explicit-retry' }))[0].status, 200)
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
  assert.equal(calls[1].init.headers['X-Agent-Core'], undefined)
  assert.equal(calls[1].init.headers['X-Client-Product'], undefined)
  assert.equal(JSON.parse(calls[1].init.body).cache_retention, undefined)
  assert.equal(plugin.store.get('account:' + a.id).expired, false)
  assert.equal(plugin.store.get('account:' + a.id).authPauseUntil, undefined, 'a recoverable invalid_token is renewed, not paused')
  assert.equal(plugin.notifications.length, 0)
})

test('personal billing keeps the WorkBuddy meter origin for each build', async () => {
  for (const [site, host] of [['workbuddy', 'www.codebuddy.cn'], ['workbuddy-ai', 'www.workbuddy.ai']]) {
    const a = makeAccount({ site })
    const p = await boot({ storage: storageWithAccounts([a]) })
    await p.sendFromPanel({ type: 'account.refresh', id: a.id })
    const resources = p.requests.filter((r) => /get-user-resource$/.test(r.url))
    assert.equal(resources.length, 1)
    for (const r of resources) {
      assert.equal(new URL(r.url).host, host)
      assert.match(r.init.headers['User-Agent'], /^kettu-workbuddy\//)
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
      { role: 'tool', tool_call_id: 'c1', name: 'check', content: 'ok' },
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

test('body preparation matches systemOn: default system, preserve text, max_tokens, developer, reasoning, content parts', async () => {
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
      { role: 'assistant', content: '', reasoning_content: '先前思考' },
      { role: 'user', content: [{ type: 'input_text', text: '看这个' }, { type: 'input_image', image_url: 'data:image/png;base64,iVBORw0KGgo=' }, { type: 'input_audio', audio: { format: 'wav', data: 'AAAA' } }] },
    ],
  })
  assert.equal(upstream.max_tokens, 512)
  assert.equal(upstream.max_completion_tokens, undefined)
  assert.equal(upstream.messages[0].role, 'system')
  assert.equal(upstream.messages[0].content, "You are Claude Code, Anthropic's official CLI for Claude")
  assert.equal(upstream.messages.length, 3)
  assert.equal(upstream.messages[1].reasoning, '先前思考')
  assert.equal(upstream.messages[1].reasoning_content, undefined)
  assert.deepEqual(upstream.messages[2].content, [
    { type: 'text', text: '看这个' },
    { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } },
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
      { role: 'tool', tool_call_id: 'c1', name: '搜索.文档', content: 'ok' },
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
  assert.equal(upstream.tool_choice, safe)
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
  assert.deepEqual(upstream.thinking, { type: 'enabled' })
  await plugin.settle()
  await send(plugin, { model: 'deepseek-v4.1-flash', thinking: { type: 'disabled' },
    messages: [{ role: 'assistant', content: 'prior' }, { role: 'user', content: 'next' }] }, { id: 'no-effort' })
  assert.equal(upstream.reasoning_effort, undefined)
  assert.deepEqual(upstream.thinking, { type: 'disabled' })
  assert.deepEqual(upstream.messages[1], { role: 'assistant', content: 'prior' })
})

test('international chat drops private request extensions and sends no follow-up writes', async () => {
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
  const answer = await send(plugin, { model: 'glm-5.3', messages: [{ role: 'user', content: 'hello' }], extra_vars: { fixture: 'not an OpenAI field' } })
  assert.equal(answer[0].status, 200)
  assert.equal(answer[0].more, true)
  const body = JSON.parse(upstream.init.body)
  assert.equal(upstream.url, 'https://www.workbuddy.ai/v2/chat/completions')
  assert.equal(body.extra_vars, undefined)
  await plugin.waitFor(() => plugin.store.get('forward-live')?.[0]?.state === 'done')
  assert.match(plugin.writes.map((r) => r.data).join(''), /你好/)
  assert.ok(plugin.requests.every((r) => ['/v3/config', '/v2/chat/completions'].includes(new URL(r.url).pathname)))
})

test('an unapproved channel refusal is returned without changing the prompt or retrying', async () => {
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
  assert.equal(answer[0].status, 400)
  assert.equal(tries, 1)
  assert.equal(bodies[0].messages[0].content, 'You are an AI agent, powered by DeepSeek Harness.')
  assert.equal(bodies[0].messages[1].content, 'hi')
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
  assert.equal(h['X-Agent-Type'], undefined)
  assert.equal(h['X-Enterprise-Id'], 'ent-1')
})

test('when /v3/config fails, keep the original model id and deliver the international answer', async () => {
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
  assert.equal(body.model, 'glm-5.3')
  assert.equal(body.extra_vars, undefined)
  await plugin.waitFor(() => plugin.store.get('forward-live')?.[0]?.state === 'done')
})
