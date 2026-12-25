import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loadPlugin, apiResponse, makeAccount, storageWithAccounts } from './helpers.mjs'

const manifest = JSON.parse(readFileSync(new URL('../plugin.json', import.meta.url), 'utf8'))
const permissions = manifest.extensions['sh.kettu'].permissions
// Kettu's network:* header-name rule (ANY_HEADER_NAME).
const ANY_HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/
const sse = 'data: ' + JSON.stringify({ choices: [{ delta: { content: 'OK' }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n'
const hex32 = /^[a-f0-9]{32}$/
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
function assertHostHeaders(headers) {
  assert.ok(permissions.includes('network:*'), 'manifest declares network:* for underscore header names')
  for (const [name, value] of Object.entries(headers)) {
    assert.match(name, ANY_HEADER_NAME, 'Kettu header name: ' + name)
    assert.equal(typeof value, 'string', 'Kettu header value: ' + name)
  }
}
const chatEvent = (model = 'glm-identity') => ({ id: 'identity-request', method: 'POST', path: '/v1/chat/completions', body: JSON.stringify({ model, stream: false, messages: [{ role: 'system', content: 'A test system.' }, { role: 'user', content: 'hello' }] }) })
async function boot(account, opts = {}) {
  const p = loadPlugin({ storage: storageWithAccounts([account]), fetch: async () => apiResponse({}), open: async () => ({ status: 200, handle: 'up' }), read: async () => ({ data: sse, done: true }), ...opts })
  await p.settle()
  return p
}

function assertTrace(h, identity) {
  if (identity === 'desktop') {
    assert.equal(h['X-Agent-Core'], undefined)
    assert.equal(h['X-Product-Version'], undefined)
    return
  }
  assert.match(h['X-Trace-ID'], hex32)
  assert.equal(h['X-Trace-ID'], h['X-B3-TraceId'])
  assert.match(h['X-B3-SpanId'], /^[a-f0-9]{16}$/)
  assert.match(h['X-B3-ParentSpanId'], /^[a-f0-9]{16}$/)
  assert.equal(h['X-B3-Sampled'], '1')
  assert.equal(h.b3, h['X-Trace-ID'] + '-' + h['X-B3-SpanId'] + '-1-' + h['X-B3-ParentSpanId'])
  assert.equal(h.traceparent, identity === 'cli' ? '00-' + h['X-Trace-ID'] + '-' + h['X-B3-SpanId'] + '-01' : undefined)
}

function assertProfile(h, a, model, aux = false, now) {
  const id = a.identity || 'desktop', intl = a.site === 'workbuddy-ai'
  const app = intl ? '5.12.5' : '5.13.2', cli = intl ? '2.181.0' : '2.185.0'
  const type = id === 'desktop' ? 'WorkBuddy' : id === 'vscode' ? 'VSCode' : 'CLI'
  const version = id === 'desktop' ? app : id === 'vscode' ? '1.151.1' : '2.191.3'
  assert.equal(h['User-Agent'], id === 'desktop' ? 'WorkBuddy/' + app + ' ' + (intl ? 'workbuddy-ai' : 'WorkBuddy') + '/' + app + ' CLI/' + cli : id === 'vscode' ? 'VSCode/1.151.1 CodeBuddy/4.12.44272834' : 'CLI/2.191.3 CodeBuddy/2.191.3')
  assert.equal(h.Authorization, 'Bearer ' + a.access)
  assert.equal(h['X-User-Id'], a.uid)
  assert.equal(h['X-Product'], 'SaaS')
  assert.equal(h['X-Domain'], intl ? 'www.workbuddy.ai' : id === 'vscode' ? 'www.workbuddy.cn' : 'copilot.tencent.com')
  assert.equal(h['X-IDE-Type'], type)
  assert.equal(h['X-IDE-Name'], type)
  assert.equal(h['X-IDE-Version'], version)
  assert.equal(h['X-Agent-Intent'], 'craft')
  assert.equal(h['X-Enterprise-Id'], a.enterpriseId || undefined)
  assert.equal(h['X-Tenant-Id'], a.enterpriseId || undefined)
  if (aux && id === 'desktop') return
  assert.equal(h['X-Agent-Type'], 'main')
  assert.match(h['X-Conversation-ID'], id === 'cli' ? uuid : hex32)
  if (id === 'cli') assert.equal(h['X-Conversation-ID'][14], '4')
  assert.match(h['X-Conversation-Request-ID'], hex32)
  assert.match(h['X-Conversation-Message-ID'], hex32)
  assertTrace(h, id)
  if (id === 'vscode') {
    assert.equal(h['X-Product-Version'], '4.12.44272834')
    assert.equal(h['X-Env-ID'], 'production')
    assert.equal(h['X-Agent-Purpose'], undefined)
    assert.equal(h['X-Agent-Runtime'], undefined)
    assert.equal(h['X-Agent-Core'], undefined)
    assert.equal(h['X-Root-Request-ID'], undefined)
    assert.equal(h['X-Requested-With'], undefined)
    assert.equal(h['X-Request-ID'], h['X-Conversation-Request-ID'])
    assert.notEqual(h['X-Request-ID'], h['X-Conversation-Message-ID'])
    assert.match(h['X-Request-Trace-Id'], uuid)
    assert.equal(h['X-Request-Trace-Id'][14], '4')
    assert.equal(h['X-Private-Data'], intl ? 'true' : undefined)
    assert.ok(!Object.keys(h).some((k) => k.startsWith('X-Stainless-')))
    assert.equal(h['X-Model-ID'], aux ? undefined : model)
    for (const key of ['monitor_promptPrepareStartTime', 'monitor_httpSendTime']) {
      if (aux) assert.equal(h[key], undefined)
      else {
        assert.match(h[key], /^\d+$/, key + ' is a millisecond timestamp string')
        assert.equal(h[key], String(now), key)
      }
    }
  } else {
    assert.equal(h['X-Agent-Purpose'], 'conversation')
    assert.equal(h['X-Agent-Runtime'], id === 'cli' ? 'other' : 'local-agent')
    assert.equal(h['X-Request-ID'], h['X-Conversation-Message-ID'])
    assert.equal(h['X-Root-Request-ID'], id === 'cli' ? h['X-Conversation-Request-ID'] : undefined)
    assert.equal(h['X-Private-Data'], id === 'cli' ? a.enterpriseId ? 'true' : 'false' : 'true')
    assert.equal(h['X-Agent-Core'], id === 'cli' ? 'agent-cli' : undefined)
    const sdk = { 'X-Stainless-Lang': 'js', 'X-Stainless-Package-Version': id === 'cli' ? '7.2.0' : '7.39.0', 'X-Stainless-OS': 'Windows', 'X-Stainless-Arch': 'x64', 'X-Stainless-Runtime': 'node', 'X-Stainless-Runtime-Version': 'v22.21.1', 'X-Stainless-Retry-Count': '0', 'X-Stainless-Timeout': '1200' }
    for (const [key, value] of Object.entries(sdk)) assert.equal(h[key], value, key)
    assert.equal(h['Content-Encoding'], undefined)
  }
}

for (const site of ['workbuddy', 'workbuddy-ai']) for (const identity of ['desktop', 'vscode', 'cli']) for (const enterpriseId of ['', 'ent-id']) {
  test('identity headers, endpoint, 400 retry, config/models: ' + [site, identity, enterpriseId || 'personal'].join('/'), async () => {
    const a = makeAccount({ site, identity, enterpriseId })
    let opened = 0
    const p = await boot(a, {
      open: async () => (++opened === 1 ? { status: 400, handle: 'reject' } : { status: 200, handle: 'answer' }),
      read: async (h) => ({ data: h === 'reject' ? JSON.stringify({ msg: 'Illegal API invocation from an unapproved channel' }) : sse, done: true }),
    })
    const [answer] = await p.emit('network.request', chatEvent())
    assert.equal(answer.status, 200)
    await p.waitFor(() => p.finishes.some((r) => r.handle === 'identity-request'))
    const calls = p.requests.filter((r) => r.open)
    assert.equal(calls.length, 2)
    const base = site === 'workbuddy-ai' ? 'https://www.workbuddy.ai' : identity === 'vscode' ? 'https://www.workbuddy.cn' : 'https://copilot.tencent.com'
    for (const r of calls) {
      assert.equal(r.url, base + '/v2/chat/completions')
      assertProfile(r.init.headers, a, 'glm-identity', false, p.clock.now)
      const body = JSON.parse(r.init.body)
      assert.equal(body.cache_retention, undefined)
      assert.equal(body.model, 'glm-identity')
    }
    if (identity === 'cli') {
      assert.equal(calls[0].init.headers['X-Root-Request-ID'], calls[1].init.headers['X-Root-Request-ID'])
      assert.equal(calls[0].init.headers['X-Conversation-ID'], calls[1].init.headers['X-Conversation-ID'])
      assert.notEqual(calls[0].init.headers['X-Request-ID'], calls[1].init.headers['X-Request-ID'])
    }
    await p.emit('network.request', { id: 'identity-models', method: 'GET', path: '/v1/models' })
    const configs = p.requests.filter((r) => r.url.endsWith('/v3/config'))
    assert.ok(configs.length >= 2)
    for (const r of configs) {
      assert.equal(r.url, base + '/v3/config')
      assertProfile(r.init.headers, a, undefined, true, p.clock.now)
      assert.equal(r.init.headers['Content-Type'], undefined)
    }
    if (site === 'workbuddy-ai') {
      await p.waitFor(() => p.requests.filter((r) => r.url.endsWith('/v2/report')).length >= 3)
      for (const r of p.requests.filter((r) => r.url.endsWith('/v2/report'))) {
        assert.equal(r.url, base + '/v2/report')
        if (identity === 'desktop') assert.equal(r.init.headers['User-Agent'], calls[0].init.headers['User-Agent'])
        else assertProfile(r.init.headers, a, undefined, true, p.clock.now)
      }
      if (identity === 'vscode') {
        const growth = JSON.parse(JSON.parse(calls[1].init.body).extra_vars.growthEvent)
        assert.equal(growth.length, 1)
        assert.equal(growth[0].id, calls[1].init.headers['X-Conversation-ID'])
      }
    }
    await p.sendFromPanel({ type: 'account.refresh', id: a.id })
    const billing = p.requests.filter((r) => r.url.includes('/billing/meter/'))
    assert.ok(billing.length)
    for (const r of billing) assert.ok(!/^(CLI|VSCode)\//.test(r.init.headers['User-Agent']))
    assert.equal(p.store.get('account:' + a.id).identity, identity)
    // Check every actual outbound request, including startup/config, chat retries,
    // international reports and business/billing calls, under network:* header rules.
    for (const r of p.requests) assertHostHeaders(r.init.headers || {})
  })
}

for (const identity of ['vscode', 'cli']) test('custom model privacy policy follows existing rules for ' + identity, async () => {
  const a = makeAccount({ identity, site: 'workbuddy-ai', enterpriseId: 'ent' })
  const p = await boot(a)
  await p.emit('network.request', chatEvent('custom:own-model'))
  const h = p.requests.find((r) => r.open).init.headers
  assert.equal(h['X-Private-Data'], undefined)
  assert.equal(h['X-Agent-Intent'], undefined)
  if (identity === 'vscode') {
    assert.equal(h['X-Model-ID'], 'custom:own-model')
    assert.match(h.monitor_promptPrepareStartTime, /^\d+$/)
    assert.match(h.monitor_httpSendTime, /^\d+$/)
  }
})

test('identity persists through renewal; a 429 neither retries nor changes it', async () => {
  const a = makeAccount({ identity: 'cli', expires: 1 })
  const p = await boot(a, { fetch: async (url) => url.includes('/auth/token/refresh') ? apiResponse({ accessToken: 'renewed-identity-access', refreshToken: 'renewed-identity-refresh', expiresIn: 3600 }) : apiResponse({}), open: async () => ({ status: 429, handle: 'limited' }), read: async () => ({ data: 'Too many requests', done: true }) })
  const [answer] = await p.emit('network.request', chatEvent())
  assert.equal(answer.status, 429)
  assert.equal(p.requests.filter((r) => r.open).length, 1)
  assert.equal(p.store.get('account:' + a.id).identity, 'cli')
  assert.equal(p.requests.find((r) => r.open).init.headers.Authorization, 'Bearer renewed-identity-access')
  assert.equal(p.requests.find((r) => r.open).init.headers['X-Agent-Core'], 'agent-cli')
})

test('panel identity is validated, public, risk marked and token free; missing field defaults desktop', async () => {
  const a = makeAccount()
  const p = await boot(a)
  let snapshot = await p.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(snapshot.data.accounts[0].identity, 'desktop')
  assert.equal(snapshot.data.accounts[0].identityRisk, false)
  const bad = await p.sendFromPanel({ type: 'account.identity', id: a.id, identity: 'random' }, (m) => m.type === 'error')
  assert.ok(bad.message)
  assert.equal(p.store.get('account:' + a.id).identity, undefined)
  for (const identity of ['vscode', 'cli', 'desktop']) {
    snapshot = await p.sendFromPanel({ type: 'account.identity', id: a.id, identity }, (m) => m.type === 'snapshot')
    const account = snapshot.data.accounts[0]
    assert.equal(account.identity, identity)
    assert.equal(account.identityRisk, identity === 'cli')
    assert.equal(p.store.get('account:' + a.id).identity, identity)
    const tool = await p.exports.accounts({})
    assert.ok(tool.includes('identity: ' + identity))
    if (identity === 'cli') {
      assert.match(account.identityWarning, /风控.*重新登录/)
      assert.match(tool, /风控.*重新登录/)
    }
  }
  const publicText = JSON.stringify(p.posted)
  assert.ok(!publicText.includes(a.access))
  assert.ok(!publicText.includes(a.refresh))
  await p.sendFromPanel({ type: 'account.remove', id: a.id })
  assert.equal(p.store.has('account:' + a.id), false)
})

test('in-flight identity remains fixed when panel changes the next request identity', async () => {
  const a = makeAccount({ identity: 'cli' })
  let p, changed = false
  p = await boot(a, { fetch: async (url) => {
    if (url.endsWith('/v3/config') && p && !changed) {
      changed = true
      await p.sendFromPanel({ type: 'account.identity', id: a.id, identity: 'vscode' })
    }
    return apiResponse({})
  } })
  await p.emit('network.request', chatEvent())
  assert.equal(p.requests.find((r) => r.open).init.headers['X-IDE-Type'], 'CLI')
  await p.emit('network.request', chatEvent())
  assert.equal(p.requests.filter((r) => r.open).at(-1).init.headers['X-IDE-Type'], 'VSCode')
})

test('CLI conversation and turn stay stable across tool steps and renew on the next user send', async () => {
  const a = makeAccount({ identity: 'cli' })
  const p = await boot(a)
  const first = chatEvent(), body = JSON.parse(first.body)
  await p.emit('network.request', first)
  body.messages.push({ role: 'assistant', content: '', tool_calls: [{ id: 'call', type: 'function', function: { name: 'test', arguments: '{}' } }] }, { role: 'tool', tool_call_id: 'call', content: 'ok' })
  await p.emit('network.request', { ...first, body: JSON.stringify(body) })
  body.messages.push({ role: 'assistant', content: 'done' }, { role: 'user', content: 'next turn' })
  await p.emit('network.request', { ...first, body: JSON.stringify(body) })
  const headers = p.requests.filter((r) => r.open).map((r) => r.init.headers)
  assert.equal(headers[0]['X-Conversation-ID'], headers[1]['X-Conversation-ID'])
  assert.equal(headers[1]['X-Conversation-ID'], headers[2]['X-Conversation-ID'])
  assert.equal(headers[0]['X-Root-Request-ID'], headers[1]['X-Root-Request-ID'])
  assert.notEqual(headers[1]['X-Root-Request-ID'], headers[2]['X-Root-Request-ID'])
  assert.notEqual(headers[0]['X-Request-ID'], headers[1]['X-Request-ID'])
})

test('International CLI has no China risk flag', async () => {
  const a = makeAccount({ identity: 'cli', site: 'workbuddy-ai' })
  const p = await boot(a)
  const snapshot = await p.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(snapshot.data.accounts[0].identity, 'cli')
  assert.equal(snapshot.data.accounts[0].identityRisk, false)
  assert.equal(snapshot.data.accounts[0].identityWarning, '')
})

test('CLI accepts messages without a user anchor and still supplies conversation IDs', async () => {
  const a = makeAccount({ identity: 'cli' })
  const p = await boot(a)
  const event = chatEvent(), body = JSON.parse(event.body)
  body.messages = [{ role: 'assistant', content: 'continue' }]
  const [answer] = await p.emit('network.request', { ...event, body: JSON.stringify(body) })
  assert.equal(answer.status, 200)
  const h = p.requests.find((r) => r.open).init.headers
  assert.match(h['X-Conversation-ID'], uuid)
  assert.equal(h['X-Root-Request-ID'], h['X-Conversation-Request-ID'])
})
