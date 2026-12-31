import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loadPlugin, apiResponse, apiError, makeAccount, storageWithAccounts } from './helpers.mjs'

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
  if (identity !== 'vscode') assert.equal(h['X-Product-Version'], undefined)
  assert.match(h['X-Trace-ID'], hex32)
  assert.equal(h['X-Trace-ID'], h['X-B3-TraceId'])
  assert.match(h['X-B3-SpanId'], /^[a-f0-9]{16}$/)
  assert.match(h['X-B3-ParentSpanId'], /^[a-f0-9]{16}$/)
  assert.equal(h['X-B3-Sampled'], '1')
  assert.equal(h.b3, h['X-Trace-ID'] + '-' + h['X-B3-SpanId'] + '-1-' + h['X-B3-ParentSpanId'])
  assert.equal(h.traceparent, identity === 'vscode' ? undefined : '00-' + h['X-Trace-ID'] + '-' + h['X-B3-SpanId'] + '-01')
}

function assertProfile(h, a, model, aux = false, now) {
  const id = a.identity || 'desktop', intl = a.site === 'workbuddy-ai'
  const app = intl ? '5.13.4' : '5.13.2', cli = '2.185.0'
  const type = id === 'desktop' ? 'WorkBuddy' : id === 'vscode' ? 'VSCode' : 'CLI'
  const version = id === 'desktop' ? app : id === 'vscode' ? '1.151.1' : '2.191.9'
  assert.equal(h['User-Agent'], id === 'desktop' ? 'WorkBuddy/' + app + ' ' + (intl ? 'workbuddy-ai' : 'WorkBuddy') + '/' + app + ' CLI/' + cli : id === 'vscode' ? 'VSCode/1.151.1 CodeBuddy/4.12.44272834' : 'CLI/2.191.9 CodeBuddy/2.191.9')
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
    assert.equal(h['X-Root-Request-ID'], h['X-Conversation-Request-ID'])
    assert.equal(h['X-Private-Data'], id === 'cli' ? a.enterpriseId ? 'true' : 'false' : 'true')
    assert.equal(h['X-Agent-Core'], 'agent-cli')
    const cliCN = id === 'cli' && !intl
    const sdk = { 'X-Stainless-Lang': 'js', 'X-Stainless-Package-Version': '7.39.0', 'X-Stainless-OS': cliCN ? 'Linux' : 'Windows', 'X-Stainless-Arch': 'x64', 'X-Stainless-Runtime': 'node', 'X-Stainless-Runtime-Version': cliCN ? 'v24.21.0' : 'v22.21.1', 'X-Stainless-Retry-Count': '0', 'X-Stainless-Timeout': '1200' }
    for (const [key, value] of Object.entries(sdk)) assert.equal(h[key], value, key)
    assert.equal(h['Content-Encoding'], undefined)
    assert.equal(h['X-Domain'], intl ? 'www.workbuddy.ai' : 'copilot.tencent.com', 'desktop/CLI X-Domain follows the endpoint, never a saved console domain')
    assert.equal(h['X-Device-Token'], undefined, 'no fake device token is invented')
    if (id === 'desktop') {
      assert.equal(h['X-Client-Version'], app)
      assert.equal(h['X-Client-Platform'], 'windows')
      assert.equal(h['X-Client-Product'], intl ? 'workbuddy-ai' : 'WorkBuddy')
      assert.equal(h.baggage, 'buddyId=,buddyName=,codebuddy.session_id=' + h['X-Conversation-ID'] + ',codebuddy.conversation_request_id=' + h['X-Conversation-Request-ID'])
    } else if (cliCN) {
      assert.equal(h['X-Client-Version'], '2.191.9')
      assert.equal(h['X-Client-Platform'], 'linux')
      assert.equal(h['X-Client-Product'], 'CodeBuddy')
      assert.equal(h['X-Codebuddy-Request'], '1')
      assert.equal(h['X-Feature-Module'], 'cli_local')
      assert.equal(h.baggage, undefined)
    } else {
      assert.equal(h['X-Client-Version'], undefined)
      assert.equal(h.baggage, undefined)
    }
    if (id === 'vscode' && !intl && !a.enterpriseId) assert.equal(h['X-Device-Token-Error'], 'sdk_not_initialized')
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
      assert.equal(body.cache_retention, identity === 'vscode' ? undefined : 'long')
      assert.equal(body.model, 'glm-identity')
      assert.equal(body.extra_vars, undefined)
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
    await p.sendFromPanel({ type: 'account.refresh', id: a.id })
    const billing = p.requests.filter((r) => r.url.includes('/billing/meter/'))
    assert.ok(billing.length)
    for (const r of billing) assert.ok(!/^(CLI|VSCode)\//.test(r.init.headers['User-Agent']))
    assert.equal(p.store.get('account:' + a.id).identity, identity)
    // Check every actual outbound request, including startup/config, chat retries,
    // and business/billing calls, under network:* header rules.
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

test('panel identity is validated, public, warning free and token free; missing field defaults desktop', async () => {
  const a = makeAccount()
  const p = await boot(a)
  let snapshot = await p.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(snapshot.data.accounts[0].identity, 'desktop')
  assert.equal(snapshot.data.accounts[0].identityRisk, undefined)
  const bad = await p.sendFromPanel({ type: 'account.identity', id: a.id, identity: 'random' }, (m) => m.type === 'error')
  assert.ok(bad.message)
  assert.equal(p.store.get('account:' + a.id).identity, undefined)
  for (const identity of ['vscode', 'cli', 'desktop']) {
    snapshot = await p.sendFromPanel({ type: 'account.identity', id: a.id, identity }, (m) => m.type === 'snapshot')
    const account = snapshot.data.accounts[0]
    assert.equal(account.identity, identity)
    assert.equal(account.identityRisk, undefined)
    assert.equal(p.store.get('account:' + a.id).identity, identity)
    const tool = await p.exports.accounts({})
    assert.ok(tool.includes('identity: ' + identity))
    if (identity === 'cli') {
      assert.equal(account.identityWarning, undefined)
      assert.doesNotMatch(tool, /风控.*重新登录/)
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
  assert.equal(snapshot.data.accounts[0].identityRisk, undefined)
  assert.equal(snapshot.data.accounts[0].identityWarning, undefined)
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

test('refresh request carries desktop X-Client-* and link headers; device token only when stored', async () => {
  for (const [site, app, product, source, token] of [
    ['workbuddy', '5.13.2', 'WorkBuddy', 'workbuddy', ''],
    ['workbuddy-ai', '5.13.4', 'workbuddy-ai', 'plugin', 'device-token-real-1'],
  ]) {
    const a = makeAccount({ site, expires: Date.now() + 10_000, ...(token ? { deviceToken: token } : {}) })
    let seen = null
    const fetch = async (url, init) => {
      const path = new URL(url).pathname
      if (path === '/v2/plugin/auth/token/refresh') {
        seen = init.headers
        return apiResponse({ accessToken: 'new-access-token', refreshToken: 'new-refresh-token', expiresIn: 3600, refreshExpiresIn: 2592000 })
      }
      if (path === '/v2/billing/meter/checkin-activity-status') return apiResponse({ active: true, today_checked_in: false })
      return apiResponse({})
    }
    const p = loadPlugin({ storage: storageWithAccounts([a]), prefs: { registerProviders: false }, fetch })
    await p.settle()
    await p.exports.checkin({})
    assert.ok(seen, 'refresh was called for ' + site)
    assert.equal(seen['X-Client-Version'], app)
    assert.equal(seen['X-Client-Platform'], 'windows')
    assert.equal(seen['X-Client-Product'], product)
    assert.equal(seen['X-Auth-Refresh-Source'], source)
    assert.match(seen['X-Trace-ID'], hex32)
    assert.equal(seen['X-B3-TraceId'], seen['X-Trace-ID'])
    assert.match(seen['X-B3-SpanId'], /^[a-f0-9]{16}$/)
    assert.equal(seen.b3, seen['X-Trace-ID'] + '-' + seen['X-B3-SpanId'] + '-1')
    assert.equal(seen.traceparent, '00-' + seen['X-Trace-ID'] + '-' + seen['X-B3-SpanId'] + '-01')
    assert.equal(seen['X-B3-ParentSpanId'], undefined)
    assert.equal(seen['X-Device-Token'], token || undefined)
    for (const [name, value] of Object.entries(seen)) {
      assert.match(name, ANY_HEADER_NAME)
      assert.equal(typeof value, 'string')
    }
  }
})

test('CN device token layers resolve in order, cap at 128 KiB, and shared layers never reach Intl', async () => {
  const requestWith = async (account, storageExtra) => {
    let chatHeaders = null
    let configHeaders = null
    const storage = Object.assign(storageWithAccounts([account]), storageExtra || {})
    const p = loadPlugin({
      storage,
      prefs: { registerProviders: false },
      fetch: async (url, init) => {
        if (url.endsWith('/v3/config')) configHeaders = init.headers
        return apiResponse({})
      },
      open: async (url, init) => {
        chatHeaders = init.headers
        return { status: 200, headers: { 'content-type': 'text/event-stream' }, handle: 'up-dev' }
      },
      read: async () => ({ data: '', done: true }),
    })
    await p.settle()
    await p.emit('network.request', chatEvent())
    return { headers: chatHeaders, config: configHeaders, posted: JSON.stringify(p.posted), logs: JSON.stringify(p.logs) }
  }
  const account = (over) => makeAccount(Object.assign({ id: 'wb_dev', uid: 'u-dev', domain: 'www.workbuddy.cn' }, over))
  const huge = 'D'.repeat(131072)
  const tooBig = 'D'.repeat(131073)

  // 1. per-uid push > account login > legacy > global push > global static
  let got = await requestWith(account({ deviceToken: 'account-token-1' }), {
    'device-tokens': { accounts: { 'u-dev': { token: 'push-uid-token' } }, global: { token: 'push-global-token' } },
    'device-token': 'static-global-token',
  })
  assert.equal(got.headers['X-Device-Token'], 'push-uid-token')
  assert.equal(got.config['X-Device-Token'], 'push-uid-token')
  assert.equal(got.headers['X-Domain'], 'copilot.tencent.com', 'chat X-Domain follows the endpoint, not a saved console domain')
  assert.equal(got.config['X-Domain'], 'copilot.tencent.com')
  assert.ok(!got.posted.includes('push-uid-token'))
  assert.ok(!got.logs.includes('push-uid-token'))

  got = await requestWith(account({}), {
    'device-tokens': { accounts: { 'u-dev': { token: 'wrong-channel', client: 'cli' } }, global: { token: 'also-cli', client: 'cli' } },
    'device-token-desktop': { client: 'workbuddy', token: 'missing-expiry' },
  })
  assert.equal(got.headers['X-Device-Token'], undefined)
  assert.equal(got.config['X-Device-Token'], undefined)

  got = await requestWith(account({ deviceToken: 'account-token-1', device_token: 'legacy-token' }), {
    'device-tokens': { global: { token: 'push-global-token' } },
  })
  assert.equal(got.headers['X-Device-Token'], 'account-token-1')

  got = await requestWith(account({ deviceToken: 'old', deviceTokenExpiresAt: Math.floor(Date.now() / 1000) - 1 }), {
    'device-tokens': { accounts: { 'u-dev': { uid: 'another', token: 'wrong-owner' } }, global: { uid: 'another', token: 'not-global' } },
    'device-token': { token: 'old-static', expiresAt: Date.now() - 1 },
  })
  assert.equal(got.headers['X-Device-Token'], undefined)
  assert.equal(got.config['X-Device-Token'], undefined)

  got = await requestWith(account({ device_token: 'legacy-token' }), { 'device-token': 'static-global-token' })
  assert.equal(got.headers['X-Device-Token'], 'legacy-token')

  got = await requestWith(account({}), {
    'device-tokens': { accounts: { 'u-dev': { token: 'expired-token', expiresAt: Date.now() - 1 } }, global: { token: 'push-global-token' } },
    'device-token': 'static-global-token',
  })
  assert.equal(got.headers['X-Device-Token'], 'push-global-token')

  got = await requestWith(account({}), { 'device-token': 'static-global-token' })
  assert.equal(got.headers['X-Device-Token'], 'static-global-token')

  // 128 KiB accepted; one byte over, newlines and control characters are rejected.
  got = await requestWith(account({}), { 'device-token': huge })
  assert.equal(got.headers['X-Device-Token'], huge)
  got = await requestWith(account({}), { 'device-token': tooBig })
  assert.equal(got.headers['X-Device-Token'], undefined)
  got = await requestWith(account({ deviceToken: 'bad\ntoken' }), { 'device-token': 'static-global-token' })
  assert.equal(got.headers['X-Device-Token'], 'static-global-token')

  // Intl sends an account-level token but never a shared global layer (no cross-account link).
  got = await requestWith(makeAccount({ site: 'workbuddy-ai', id: 'wb_ai', uid: 'u-ai', deviceToken: 'intl-account-token' }), { 'device-token': 'static-global-token' })
  assert.equal(got.headers['X-Device-Token'], 'intl-account-token')
  got = await requestWith(makeAccount({ site: 'workbuddy-ai', id: 'wb_ai', uid: 'u-ai' }), {
    'device-token': 'static-global-token',
    'device-tokens': { global: { token: 'push-global-token' } },
  })
  assert.equal(got.headers['X-Device-Token'], undefined)
})

test('CN CLI uses Linux CLI headers and CN refresh sends {}, plugin source and no Origin/Referer', async () => {
  const a = makeAccount({ identity: 'cli', expires: Date.now() + 10_000 })
  let refreshHeaders = null
  let refreshBody = null
  const p = await boot(a, {
    fetch: async (url, init) => {
      if (url.endsWith('/v2/plugin/auth/token/refresh')) {
        refreshHeaders = init.headers
        refreshBody = init.body
        return apiResponse({ accessToken: 'new-cli-token', refreshToken: 'new-cli-refresh', expiresIn: 3600 })
      }
      if (url.endsWith('/v2/billing/meter/checkin-activity-status')) return apiResponse({ active: true, today_checked_in: true })
      return apiResponse({})
    },
  })
  await p.exports.checkin({})
  assert.ok(refreshHeaders)
  assert.equal(refreshBody, '{}')
  assert.equal(refreshHeaders['X-Auth-Refresh-Source'], 'plugin')
  assert.equal(refreshHeaders['X-Client-Version'], '2.191.9')
  assert.equal(refreshHeaders['X-Client-Platform'], 'linux')
  assert.equal(refreshHeaders['X-Client-Product'], 'CodeBuddy')
  assert.equal(refreshHeaders['User-Agent'], 'CLI/2.191.9 CodeBuddy/2.191.9')
  assert.equal(refreshHeaders['X-Device-Token'], undefined)
  assert.equal(refreshHeaders['Origin'], undefined)
  assert.equal(refreshHeaders['Referer'], undefined)
  assert.equal(refreshHeaders['X-Domain'], 'copilot.tencent.com')
})

test('concurrent CN 401 invalid_token shares one renewal and each request retries once on the same account', async () => {
  const a = makeAccount({ id: 'wb_shared', uid: 'u-shared', expires: Date.now() + 3600 * 1000 })
  let refreshes = 0
  const auths = []
  const p = await boot(a, {
    fetch: async (url) => {
      if (url.endsWith('/v2/plugin/auth/token/refresh')) {
        refreshes++
        return apiResponse({ accessToken: 'shared-fresh-token', refreshToken: 'shared-fresh-refresh', expiresIn: 3600 })
      }
      return apiResponse({})
    },
    open: async (url, init) => {
      auths.push(init.headers.Authorization)
      if (init.headers.Authorization === 'Bearer ' + a.access) return { status: 401, headers: { 'www-authenticate': 'Bearer realm="copilot", error="invalid_token"' }, handle: 'shared-401-' + auths.length }
      return { status: 200, headers: { 'content-type': 'text/event-stream' }, handle: 'shared-ok-' + auths.length }
    },
    read: async (h) => ({ data: String(h).startsWith('shared-401') ? JSON.stringify({ msg: 'invalid token' }) : sse, done: true }),
  })
  const event = (id) => ({ id, listener: 'WorkBuddy models', method: 'POST', path: '/v1/chat/completions', body: JSON.stringify({ model: 'glm-identity', stream: false, messages: [{ role: 'user', content: 'hi ' + id }] }) })
  const answers = await Promise.all([p.emit('network.request', event('one')), p.emit('network.request', event('two'))])
  assert.deepEqual(answers.map((x) => x[0].status), [200, 200])
  assert.equal(refreshes, 1, 'the rotating refresh token is only spent once')
  assert.equal(auths.filter((v) => v === 'Bearer ' + a.access).length, 2)
  assert.equal(auths.filter((v) => v === 'Bearer shared-fresh-token').length, 2, 'each request retried once with the new token')
  const stored = p.store.get('account:wb_shared')
  assert.equal(stored.expired, false)
  assert.equal(stored.authPauseUntil, undefined)
})

test('a transient CN 12153 shares one renewal, pauses only that account, and batch check-in makes no further request', async () => {
  const now = Date.now()
  const bad = makeAccount({ id: 'wb_bad', uid: 'u-bad', name: '坏号', expires: now + 10_000 })
  const good = makeAccount({ id: 'wb_good', uid: 'u-good', name: '好号' })
  let refreshes = 0
  let statusCalls = 0
  const p = await boot(bad, {
    storage: storageWithAccounts([bad, good]),
    prefs: { registerProviders: false, autoCheckin: false },
    fetch: async (url) => {
      if (url.endsWith('/v2/plugin/auth/token/refresh')) {
        refreshes++
        return apiError(401, { code: 12153, msg: 'refresh failed temporarily' })
      }
      if (url.endsWith('/v2/billing/meter/checkin-activity-status')) {
        statusCalls++
        return apiResponse({ active: true, today_checked_in: true, today_credit: 5, streak_days: 2 })
      }
      if (url.endsWith('/activity/growth/streak')) return apiResponse({ streak: { days: 2 } })
      return apiResponse({})
    },
  })
  const first = await p.exports.checkin({})
  assert.ok(first.includes('坏号') && first.includes('好号'), first)
  assert.equal(refreshes, 1, 'the transient 12153 is not retried in a loop')
  const storedBad = p.store.get('account:wb_bad')
  const storedGood = p.store.get('account:wb_good')
  assert.equal(storedBad.expired, false, '12153 without revocation wording pauses instead of expiring')
  assert.ok(storedBad.authPauseUntil > Date.now())
  assert.equal(storedBad.authPauseReason, 'refresh_failed')
  assert.equal(storedGood.expired, false)
  assert.equal(storedGood.authPauseUntil, undefined)
  const requestsBefore = p.requests.length
  const statusBefore = statusCalls
  const second = await p.exports.checkin({})
  assert.ok(second.includes('好号'), second)
  assert.equal(p.requests.slice(requestsBefore).filter((r) => r.url.includes('/token/refresh')).length, 0, 'the paused account never retries renewal')
  assert.ok(statusCalls > statusBefore, 'the healthy account still checks in')
})

test('a CN chat that stays 401 invalid_token after one renewal retries once then pauses without expiring', async () => {
  const a = makeAccount({ id: 'wb_401', uid: 'u-401' })
  let opens = 0
  let refreshes = 0
  const p = await boot(a, {
    fetch: async (url) => {
      if (url.endsWith('/v2/plugin/auth/token/refresh')) {
        refreshes++
        return apiResponse({ accessToken: 'still-refused-token', refreshToken: 'still-refused-refresh', expiresIn: 3600 })
      }
      return apiResponse({})
    },
    open: async () => {
      opens++
      return { status: 401, headers: { 'www-authenticate': 'Bearer realm="copilot", error="invalid_token"' }, handle: 'still-401-' + opens }
    },
    read: async () => ({ data: JSON.stringify({ msg: 'invalid token' }), done: true }),
  })
  const event = (id) => ({ id, listener: 'WorkBuddy models', method: 'POST', path: '/v1/chat/completions', body: JSON.stringify({ model: 'glm-identity', messages: [{ role: 'user', content: 'hi ' + id }] }) })
  const [answer] = await p.emit('network.request', event('x'))
  assert.equal(answer.status, 401)
  assert.equal(refreshes, 1, 'one shared renewal for the rejected access token')
  assert.equal(opens, 2, 'exactly one retry on the same account')
  const stored = p.store.get('account:wb_401')
  assert.equal(stored.expired, false, 'an unconfirmed invalid_token pauses instead of expiring')
  assert.ok(stored.authPauseUntil > Date.now())
  assert.equal(stored.authPauseReason, 'invalid_token')
  const opensBefore = opens
  const [again] = await p.emit('network.request', event('y'))
  assert.notEqual(again.status, 200)
  assert.equal(opens, opensBefore, 'the paused account makes no further upstream chat call')
})

for (const mode of ['success', 'revoked']) test('a late renewal (' + mode + ') never overwrites or disables a fresh re-login', async () => {
  const old = makeAccount({ id: 'wb_race', uid: 'u-race', name: '旧登录', access: 'old-access-token', refresh: 'old-refresh-token', expires: Date.now() + 10_000 })
  let releaseRefresh = null
  let refreshStarted = null
  const started = new Promise((resolve) => { refreshStarted = resolve })
  const p = loadPlugin({
    storage: storageWithAccounts([old]),
    prefs: { registerProviders: false, autoCheckin: false },
    fetch: async (url) => {
      if (url.endsWith('/v2/plugin/auth/token/refresh')) {
        refreshStarted()
        await new Promise((resolve) => { releaseRefresh = resolve })
        return mode === 'success'
          ? apiResponse({ accessToken: 'stale-refreshed-access', refreshToken: 'stale-refreshed-refresh', expiresIn: 3600 })
          : apiError(401, { code: 12153, msg: 'refresh token revoked' })
      }
      if (url.includes('/v2/plugin/auth/state')) return apiResponse({ state: 'st-race', authUrl: 'https://copilot.tencent.com/login' })
      if (url.includes('/v2/plugin/auth/token?')) return apiResponse({ accessToken: 'new-login-access', refreshToken: 'new-login-refresh', expiresIn: 3600 })
      if (url.includes('/v2/plugin/login/account')) return apiResponse({ uid: 'u-race', nickname: '重登账号', type: 'personal' })
      if (url.endsWith('/v2/billing/meter/checkin-activity-status')) return apiResponse({ active: false })
      return apiResponse({})
    },
  })
  await p.settle()
  const renewal = p.exports.checkin({})
  await started
  const startedLogin = await p.sendFromPanel({ type: 'login.start', site: 'workbuddy' }, (m) => m.type === 'login.started')
  const done = await p.sendFromPanel({ type: 'login.poll', id: startedLogin.login.id }, (m) => m.type === 'login.done' || m.type === 'login.error')
  assert.equal(done.type, 'login.done')
  assert.equal(p.store.get('account:wb_race').access, 'new-login-access')
  releaseRefresh()
  await renewal
  const stored = p.store.get('account:wb_race')
  assert.equal(stored.access, 'new-login-access', 'the old renewal must not overwrite the new sign-in')
  assert.equal(stored.refresh, 'new-login-refresh')
  assert.equal(stored.expired, false, 'a late revoked reply must not expire the new sign-in')
  assert.equal(stored.authPauseUntil, undefined)
  const opt = p.store.get('prefs').routing.accounts && p.store.get('prefs').routing.accounts.wb_race
  assert.notEqual(opt && opt.autoDisabled, true)
})

test('desktop re-login replaces old refresh and device proof and keeps the client profile through chat', async () => {
  const a = makeAccount({ deviceToken: 'stale-device', device_token: 'legacy', accessLifeMs: 28 * 86400000 })
  const seen = []
  const p = await boot(a, {
    fetch: async (url, init) => {
      if (url.includes('/v2/plugin/auth/') || url.includes('/v2/plugin/login/account')) seen.push(init.headers)
      if (url.includes('/auth/state')) return apiResponse({ state: 'desktop', authUrl: 'https://copilot.tencent.com/login' })
      if (url.includes('/auth/token?')) return apiResponse({ accessToken: 'new-access', expiresIn: 3600 })
      if (url.includes('/login/account')) return apiResponse({ uid: a.uid, type: 'personal' })
      return apiResponse({})
    },
    open: async (url, init) => { seen.push(init.headers); return { status: 200, handle: 'chat' } },
  })
  const start = await p.sendFromPanel({ type: 'login.start', site: 'workbuddy' }, m => m.type === 'login.started')
  await p.sendFromPanel({ type: 'login.poll', id: start.login.id }, m => m.type === 'login.done')
  const stored = p.store.get('account:' + a.id)
  assert.equal(stored.refresh, '')
  assert.equal(stored.accessLifeMs, 3600000)
  await p.emit('network.request', chatEvent())
  assert.equal(seen.length, 4)
  for (const h of seen) {
    assert.equal(h['X-Client-Product'], 'WorkBuddy')
    assert.equal(h['X-Client-Platform'], 'windows')
    assert.equal(h['X-Client-Version'], seen[0]['X-Client-Version'])
    assert.equal(h['X-Device-Token'], undefined)
  }
})

test('login warm-up is opt-in: default off, never blocks check-in, and clears auth pause', async () => {
  const now = Date.now()
  const a = makeAccount({ id: 'wb_warm', uid: 'u-warm', name: '预热号', expired: true, expiredReason: '401', authPauseUntil: now + 60000, authPauseReason: 'invalid_token', heartbeatStopped: true })
  let statusCalls = 0
  const p = await boot(a, {
    prefs: { registerProviders: false, autoCheckin: false, loginWarmupMinutes: 5 },
    fetch: async (url) => {
      if (url.includes('/v2/plugin/auth/state')) return apiResponse({ state: 'st-warm', authUrl: 'https://copilot.tencent.com/login' })
      if (url.includes('/v2/plugin/auth/token?')) return apiResponse({ accessToken: 'warm-access', refreshToken: 'warm-refresh', expiresIn: 3600, domain: 'copilot.tencent.com' })
      if (url.includes('/v2/plugin/login/account')) return apiResponse({ uid: 'u-warm', nickname: '预热号', type: 'personal' })
      if (url.endsWith('/v2/billing/meter/checkin-activity-status')) { statusCalls++; return apiResponse({ active: true, today_checked_in: false }) }
      return apiResponse({})
    },
  })
  const startedLogin = await p.sendFromPanel({ type: 'login.start', site: 'workbuddy' }, (m) => m.type === 'login.started')
  const done = await p.sendFromPanel({ type: 'login.poll', id: startedLogin.login.id }, (m) => m.type === 'login.done' || m.type === 'login.error')
  assert.equal(done.type, 'login.done')
  const stored = p.store.get('account:wb_warm')
  assert.equal(stored.expired, false)
  assert.equal(stored.authPauseUntil, undefined, 're-login clears the old pause')
  assert.equal(stored.heartbeatStopped, undefined)
  assert.ok(stored.loginWarmupUntil > now, 'opt-in warm-up window is set')
  assert.ok(stored.loginStaggerMs >= 150 && stored.loginStaggerMs <= 1000)
  assert.equal(stored.nextHeartbeatAt, stored.loginWarmupUntil)
  const claimsBefore = p.requests.filter((r) => r.url.endsWith('/daily-checkin')).length
  const text = await p.exports.checkin({})
  assert.ok(!text.includes('预热中'), text)
  assert.ok(p.requests.filter((r) => r.url.endsWith('/daily-checkin')).length > claimsBefore, 'warm-up never blocks check-in')
})

test('optional desktop session heartbeat: one report, server interval, 404/501 backoff, 401 stop', async () => {
  const off = loadPlugin({
    storage: storageWithAccounts([makeAccount({ id: 'wb_off' })]),
    prefs: { registerProviders: false, autoCheckin: false },
    fetch: async (url) => {
      if (url.includes('/v2/plugin/auth/sessions/')) throw new Error('session presence must be off by default')
      return apiResponse({})
    },
  })
  await off.settle()
  await off.emit('background.wake', { name: 'default' })

  const now = Date.parse('2026-12-28T10:00:00+08:00')
  const a = makeAccount({ id: 'wb_hb', uid: 'u-hb', deviceToken: 'hb-device-token', expires: now + 24 * 3600 * 1000 })
  let reports = 0
  let beats = 0
  let reportHeaders = null
  let beatHeaders = null
  let reply = () => apiResponse({ next_heartbeat_seconds: 120 })
  const p = loadPlugin({
    now,
    storage: Object.assign(storageWithAccounts([a]), { 'session-heartbeat': { enabled: true, minInterval: 30, cnOnly: true } }),
    prefs: { registerProviders: false, autoCheckin: false },
    fetch: async (url, init) => {
      if (url.endsWith('/v2/plugin/auth/sessions/report')) { reports++; reportHeaders = init.headers; return apiResponse({}) }
      if (url.endsWith('/v2/plugin/auth/sessions/heartbeat')) { beats++; beatHeaders = init.headers; return reply() }
      return apiResponse({})
    },
  })
  await p.settle()
  await p.emit('background.wake', { name: 'default' })
  await p.waitFor(() => p.store.get('account:wb_hb').nextHeartbeatAt > 0)
  assert.equal(reports, 1)
  assert.equal(beats, 1)
  assert.match(reportHeaders['X-Device-Id'], /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/)
  assert.equal(reportHeaders['X-Channel-Device-Id'], reportHeaders['X-Device-Id'])
  assert.equal(reportHeaders['X-Device-Name'], 'WorkBuddy-Desktop')
  assert.equal(reportHeaders['X-Device-Token'], 'hb-device-token')
  assert.equal(beatHeaders['X-Device-Id'], undefined, 'heartbeat omits report-only device headers')
  let stored = p.store.get('account:wb_hb')
  assert.equal(stored.sessionState, 'active')
  assert.equal(stored.heartbeatInterval, 120)
  assert.equal(stored.nextHeartbeatAt, now + 120000)
  assert.equal(stored.sessionReportedFp.length, 32)
  assert.ok(!JSON.stringify(p.posted).includes('hb-device-token'))

  p.clock.now = now + 60_000
  await p.emit('background.wake', { name: 'default' })
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(beats, 1, 'not due before the server interval')

  p.clock.now = now + 120_000
  reply = () => apiResponse({ next_heartbeat_seconds: 30 })
  await p.emit('background.wake', { name: 'default' })
  await p.waitFor(() => p.store.get('account:wb_hb').heartbeatInterval === 30)
  assert.equal(reports, 1, 'fingerprint unchanged, so no second report')
  assert.equal(beats, 2)

  p.clock.now = now + 200_000
  reply = () => ({ status: 501, headers: {}, body: JSON.stringify({ code: 0 }) })
  await p.emit('background.wake', { name: 'default' })
  await p.waitFor(() => p.store.get('account:wb_hb').sessionState === 'unsupported')
  stored = p.store.get('account:wb_hb')
  assert.equal(stored.nextHeartbeatAt, p.clock.now + 1800000, '404/501 backs off 30 minutes')

  p.clock.now = stored.nextHeartbeatAt
  reply = () => ({ status: 401, headers: { 'www-authenticate': 'Bearer error="invalid_token"' }, body: '{}' })
  await p.emit('background.wake', { name: 'default' })
  await p.waitFor(() => p.store.get('account:wb_hb').heartbeatStopped === true)
  stored = p.store.get('account:wb_hb')
  assert.equal(stored.sessionState, 'revoked')
  assert.equal(stored.expired, false, 'a heartbeat 401 pauses this account instead of batch-expiring it')
  assert.ok(stored.authPauseUntil > p.clock.now)
  assert.equal(stored.nextHeartbeatAt, 0)
  const sessionBefore = p.requests.filter((r) => r.url.includes('/v2/plugin/auth/sessions/')).length
  p.clock.now += 10 * 60 * 1000
  await p.emit('background.wake', { name: 'default' })
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(p.requests.filter((r) => r.url.includes('/v2/plugin/auth/sessions/')).length, sessionBefore, 'heartbeat stays stopped until re-login')
})
