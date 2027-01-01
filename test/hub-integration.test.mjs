// Offline integration of the Hub-derived policy, real panel dispatcher, relay
// adapters, per-login catalogues and durable ledgers. Only synthetic fixtures.
import assert from 'node:assert/strict'
import test from 'node:test'
import { apiError, apiResponse, loadPlugin, makeAccount, storageWithAccounts } from './helpers.mjs'

const now = Date.parse('2026-12-31T01:15:00+08:00')
const hour = 3600000
const cn = 'workbuddy', intl = 'workbuddy-ai'
const key = 'local-test-only'
const make = (id, site = cn, fields) => makeAccount({ id, site, uid: 'synthetic-user-' + id,
  source: 'workbuddy', access: 'synthetic-access-' + id, refresh: 'synthetic-renew-' + id,
  name: 'Fixture ' + id, expires: now + 48 * hour, loginAt: now - hour, createdAt: now - 2 * hour,
  credits: { total: 50, at: now - 10000 }, ...fields })
const a = make('a'), b = make('b'), c = make('c', intl)
const messages = [{ role: 'user', content: 'synthetic-text' }]
const ok = 'data: {"choices":[{"index":0,"delta":{"content":"ok"},"finish_reason":"stop"}],"credit":0.000123,"usage":{"total_tokens":3}}\n\ndata: [DONE]\n\n'
const fixture = (ids = ['first', 'second', 'claude-chat'], extra = {}) => apiResponse({
  agents: { workbuddy: { models: [] }, cli: { models: ids } }, models: ids.map(id => ({ id, credits: 'x0' })), ...extra })
let seq = 0
const send = async (p, path, body, headers = {}, fields = {}) => (await p.emit('network.request', {
  id: 'req-' + ++seq, path, method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : '', ...fields,
}))[0]
const panel = (p, type, fields = {}) => p.sendFromPanel({ type, requestId: ++seq, ...fields }, m => m.requestId === seq)
const preview = (p, fields) => panel(p, 'routing.preview', { model: 'first', ...fields }).then(reply => reply.data)
const submit = (p, fields, path = '/v1/chat/completions', headers) => send(p, path, { model: 'first', messages,
  conversation_id: 'fixture-' + seq, max_tokens: 40, ...fields }, headers)
const opens = p => p.requests.filter(r => r.open || r.start)
const uids = p => opens(p).map(r => r.init.headers['X-User-Id'])
const restart = p => structuredClone(Object.fromEntries(p.store))
const mcp = async (p, name, args = {}) => JSON.parse((await send(p, '/mcp', {
  jsonrpc: '2.0', method: 'tools/call', id: 1, params: { name, arguments: args },
})).body).result
async function boot(accounts, options = {}) {
  const p = loadPlugin({ now, storage: storageWithAccounts(accounts), timeoutCap: 1500,
    fetch: async () => fixture(), open: async () => ({ status: 200, handle: 'upstream' }),
    read: async () => ({ data: ok, done: true }), ...options,
    prefs: { registerProviders: false, access: { key }, ...options.prefs },
  })
  await p.settle()
  return p
}

for (const [status, headers, code, wait] of [[401, { 'Retry-After': '43' }, 401, 43], [429, {}, 6004, 75], [429, {}, 14018, 9900]]) {
  test('native Messages HTTP ' + code + ' preserves error and performs exactly one refusal write, dispatch and release', async () => {
    const p = await boot([a, b], { prefs: { routing: { slowMode: { enabled: true } } },
      open: async () => ({ status, headers, handle: 'refusal' }),
      read: async () => ({ done: true, data: JSON.stringify({ error: { code, message: 'private-detail',
        ...(code === 6004 ? { reset_at: now + 75000 } : {}) } }) }) })
    const writes = [], call = p.kettu.call
    p.kettu.call = async (op, ...args) => {
      if (op === 'storage.set' && args[0] === 'routing-state') writes.push(structuredClone(args[1].blocks))
      return call(op, ...args)
    }
    const answer = await submit(p, { model: 'claude-chat' }, '/v1/messages')
    assert.equal(answer.status, status)
    assert.equal(answer.headers['retry-after'], String(wait))
    const error = JSON.parse(answer.body).error
    assert.equal(error.type, status === 429 ? 'rate_limit_error' : 'authentication_error')
    assert.equal(error.code, String(code))
    if (code === 6004) assert.equal(error.reset_at, now / 1000 + 75)
    const block = code === 14018 ? 'a|*' : 'a|claude-chat'
    assert.equal(p.store.get('routing-state').blocks[block].until, now + wait * 1000)
    assert.equal(writes.filter(blocks => blocks[block]).length, 1)
    assert.deepEqual(uids(p), [a.uid])
    assert.ok(!p.requests.some(r => r.url.endsWith('/refresh')))
    const info = (await panel(p, 'hello')).data
    assert.equal(info.routingCenter.channels[0].active, 0)
    assert.equal(info.routingCenter.stats24h.failures, 1)
    assert.equal(info.usage.callsTotal, 0)
    assert.doesNotMatch(JSON.stringify([p.logs, p.posted, answer]), /private-detail/)
    const selection = await preview(p, { model: 'claude-chat' })
    assert.equal(selection.selected.accountId, 'b')
  })
}

test('a streamed revocation reaches the next slow ticket before release. Later logins stay intact', async () => {
  let unblock
  const p = await boot([a, b], { prefs: { routing: { slowMode: { enabled: true } } },
    open: async (_, req) => ({ status: 200, handle: req.headers['X-User-Id'] }),
    read: async id => id === a.uid ? new Promise(resolve => { unblock = resolve }) : { done: true, data: ok } })
  const first = await submit(p, { stream: true })
  assert.equal(first.status, 200)
  await p.waitFor(() => unblock)
  const next = submit(p, { stream: true })
  await p.settle()
  assert.equal((await panel(p, 'hello')).data.routingCenter.channels[0].waiting, 1)
  unblock({ done: true, data: 'event: error\ndata: {"type":"error","error":{"code":12153,"externalRevocation":true}}\n\n' })
  assert.equal((await next).status, 200)
  await p.waitFor(() => p.finishes.length === 2)
  const snap = (await panel(p, 'hello')).data
  assert.equal(snap.accounts[0].routingAutoDisabled, false)
  assert.equal(snap.accounts[0].routingEnabled, true)
  assert.equal(snap.accounts[0].needsLogin, true)
  assert.equal(snap.accounts[1].needsLogin, false)
  assert.deepEqual(uids(p), [a.uid, b.uid])
  assert.equal(snap.routingCenter.channels[0].active, 0)
  assert.equal(snap.routingCenter.stats24h.failures, 1)
  assert.equal(snap.routingCenter.stats24h.successes, 1)
})

test('verified local header aliases follow the key order and conflicting keys are rejected before any call', async () => {
  const p = await boot([a, c])
  const path = '/workbuddy/v1/chat/completions'
  for (const headers of [{ Authorization: 'Basic ' + key }, { Authorization: key, 'Api-Key': 'wrong-key' },
    { 'x-api-key': key, 'X-Auth-Token': 'different' }, { 'Api-Key': [key] }]) assert.equal((await submit(p, {}, path, headers)).status, 401)
  assert.equal((await submit(p, {}, '/u/' + key + '/v1/chat/completions', { 'api-key': 'different' })).status, 401)
  assert.equal(p.requests.length, 0)
  for (const headers of [{ Authorization: key }, { Authorization: 'Bearer "' + key + '"' },
    { 'Api-Key': key }, { 'X-Auth-Token': key }, { 'X-API-Key': key, Authorization: key }]) {
    assert.equal((await submit(p, {}, path, headers)).status, 200)
  }
  assert.equal(opens(p).length, 5)
  assert.ok(opens(p).every(r => !JSON.stringify(r.init).includes(key)))
  assert.doesNotMatch(JSON.stringify([p.posted, p.logs, p.store.get('forward-live')]), /local-test-only/)
})

test('local counts, balance and remaining quota use no business calls, emit no user IDs and leave storage unchanged', async () => {
  const model = 'deepseek-v4.1-flash'
  const auth = { 'api-key': key }
  const p = await boot([], { storage: { ...storageWithAccounts([a, { ...b, credits: null }, c, make('inactive', cn, { expired: true })]),
    'routing-state': { blocks: { ['a|' + model]: { reason: 'model-quota', loginAt: a.loginAt, until: now + hour } } } } })
  const before = restart(p)
  const path = '/workbuddy/v1/balance-summary'
  assert.equal((await send(p, path)).status, 401)
  assert.equal((await send(p, path, undefined, auth, { from: '192.168.1.3' })).status, 403)
  const all = JSON.parse((await send(p, path, undefined, auth, { query: { realm: 'all' } })).body)
  assert.deepEqual(all, { realm: 'all', unit: 'credit', balance: 100, accounts_enabled: 3, accounts_with_credit_data: 2,
    updated_at: a.credits.at / 1000, cached: true, deducted: 0 })
  assert.equal((await mcp(p, 'get_credit_balance', { realm: 'all' })).structuredContent.balance, all.balance)
  assert.equal((await mcp(p, 'get_credit_balance', { realm: 'wrong' })).isError, true)
  const remaining = (await mcp(p, 'get_model_remaining', { realm: 'cn', model: 'DEEPSEEK' })).structuredContent
  assert.equal(remaining.models.length, 1)
  assert.equal(remaining.models[0].cooling, 1)
  assert.equal(remaining.rows[0].remaining, 0)
  const req = { model: 'claude-chat', messages, system: '测试' }
  const countPath = '/u/v1/messages/count_tokens'
  const simple = await send(p, countPath, req, auth)
  const rich = await send(p, countPath, { ...req, tools: [{ name: 'lookup', input_schema: { type: 'object' } }] }, auth)
  assert.equal(simple.status, 200)
  assert.ok(JSON.parse(rich.body).input_tokens > JSON.parse(simple.body).input_tokens)
  assert.equal((await send(p, countPath, { ...req, messages: [] }, auth)).status, 400)
  assert.equal((await send(p, countPath, { ...req, system: 'a'.repeat(4 * 1024 * 1024) }, auth)).status, 413)
  assert.doesNotMatch(JSON.stringify([all, remaining, simple, rich]), /synthetic-|fixture|private|access|refresh/)
  assert.equal(p.requests.length, 0)
  assert.deepEqual(restart(p), before)
  const unknown = await boot([{ ...a, credits: { resourcePointsRemain: 15000, at: now } }])
  assert.equal((await mcp(unknown, 'get_credit_balance')).structuredContent.balance, null)
})

test('sub-cent usage survives restart and live clear, and is deducted only from its own balance observation', async () => {
  const p = await boot([a])
  assert.equal((await submit(p)).status, 200)
  await p.waitFor(() => p.store.get('credit-daily')?.calls.total === 1)
  assert.equal(p.store.get('credit-daily').total, 0.000123)
  await panel(p, 'live.clear')
  const summary = async plugin => JSON.parse((await send(plugin, '/v1/balance-summary')).body)
  assert.equal((await summary(p)).balance, 49.999877)
  const q = await boot([], { now: now + 24 * hour, storage: restart(p) })
  assert.equal((await summary(q)).deducted, 0.000123)
  q.store.set('account:a', { ...a, credits: { total: 53, at: q.clock.now } })
  assert.equal((await summary(q)).balance, 53)
  assert.equal((await summary(q)).deducted, 0)
  assert.equal(q.requests.length, 0)
})

test('TTS rejects unsupported formats before model dispatch. Media options use only the authorised login', async () => {
  const catalogue = (_, init) => fixture(['first'], { models: init.headers['X-User-Id'] === b.uid ? [
    { id: 'picture', tags: ['text-to-image', 'image-to-image'] }, { id: 'clip', tags: ['text-to-video'] },
  ] : [] })
  const p = await boot([a, b], { fetch: catalogue, open: async url => ({ status: 200, body: JSON.stringify({ code: 0,
    data: url.includes('videos') ? { id: 'clip-test' } : { data: [{ b64_json: 'QUJD' }] } }) }) })
  assert.equal((await send(p, '/v1/audio/speech', { input: 'hi', stream_format: 'sse' })).status, 400)
  assert.equal((await mcp(p, 'workbuddy_tts', { text: 'abc', stream_format: true })).isError, true)
  assert.equal((await send(p, '/v1/videos', { prompt: 'x', watermark: 'true' })).status, 400)
  assert.equal((await send(p, '/v1/images/generations', { prompt: 'x', quality: {} })).status, 400)
  assert.equal(p.requests.length, 0)
  const prompt = 'synthetic scene'
  assert.equal((await send(p, '/v1/images/generations', { prompt, quality: 'hd' })).status, 200)
  assert.ok(!(await mcp(p, 'workbuddy_edit_image', { prompt, image: 'data:image/png;base64,QUJD', quality: 'standard' })).isError)
  assert.ok(!(await mcp(p, 'workbuddy_generate_video', { prompt, watermark: true })).isError)
  assert.deepEqual(uids(p), [b.uid, b.uid, b.uid])
  assert.deepEqual(opens(p).map(r => JSON.parse(r.init.body)).map(r => r.quality ?? r.watermark), ['hd', 'standard', true])
  await panel(p, 'routing.save', { routing: { mode: 'manual', manual: { [cn]: a.id } } })
  assert.equal((await send(p, '/v1/images/generations', { prompt })).status, 400)
  assert.equal(opens(p).length, 3)
})

test('partial, empty, stale and cross-login catalogues cannot inflate the count of confirmed chats', async () => {
  let fail = false
  const p = await boot([a, b, c], { prefs: { registerProviders: true, models: { workbuddy: ['first', 'missing'] } },
    fetch: async (_, init) => fail ? apiError(503, {}) : init.headers['X-User-Id'] === a.uid
      ? fixture(['first', 'another']) : fixture(['workbuddy-tts', 'bge-m3']) })
  const snap = async () => (await panel(p, 'hello')).data.providers
  const info = await snap()
  assert.equal(info[cn].catalogPartial, true)
  assert.equal(info[cn].catalogStale, false)
  assert.equal(info[cn].models, 1)
  assert.deepEqual(info[cn].selected, ['first', 'missing'])
  assert.equal(info[intl].models, 0)
  const listed = JSON.parse((await send(p, '/v1/models', undefined, {}, { query: { realm: 'all' } })).body)
  assert.deepEqual(listed.data.filter(m => m.type === 'chat').map(m => m.id), ['workbuddy:first'])
  assert.equal((await send(p, '/v1/cn/models', undefined, { 'X-Realm': 'intl' })).status, 400)
  fail = true
  await panel(p, 'provider.sync')
  const stale = (await snap())[cn]
  assert.equal(stale.catalogStale, true)
  assert.equal(stale.models, 0)
  assert.equal(stale.available.length, 2)
  p.store.set('account:a', { ...a, uid: 'synthetic-replacement' })
  assert.deepEqual((await snap())[cn].available, [])
  assert.equal(JSON.parse((await send(p, '/v1/cn/models')).body).data.filter(m => m.type === 'chat').length, 0)
})

test('warm-up respects manual and last healthy choices, ends early, and rejects stale controls', async () => {
  const warm = { ...a, loginWarmupUntil: now + 60000 }
  const p = await boot([warm, b])
  const check = async (mode, expected) => {
    const routing = { mode, manual: { workbuddy: a.id }, slowMode: { enabled: false } }
    assert.equal((await preview(p, { routing })).selected.accountId, expected.id)
    await panel(p, 'routing.save', { routing })
    assert.equal((await submit(p)).status, 200)
    await p.waitFor(() => p.finishes.length === opens(p).length)
    assert.equal(uids(p).at(-1), expected.uid)
  }
  await check('order', b)
  await check('manual', a)
  assert.equal((await panel(p, 'account.endWarmup', { id: a.id, until: now })).type, 'error')
  await panel(p, 'account.endWarmup', { id: a.id, until: warm.loginWarmupUntil })
  await check('order', a)
  assert.equal((await preview(await boot([warm]))).selected.accountId, 'a')
  for (const loginWarmupMinutes of [-1, true, 'abc', '', 10081, 1.5]) {
    assert.equal((await panel(p, 'prefs.save', { scope: 'models', prefs: { loginWarmupMinutes } })).type, 'error')
  }
})

test('an unqualified local chat honors an Intl-only manual choice while an explicit CN path cannot switch', async () => {
  const p = await boot([a, c], { prefs: { routing: { mode: 'manual', manual: { [intl]: c.id }, realmFallback: true } } })
  const predicted = await preview(p, { keyId: 'local' })
  assert.equal(predicted.selected.accountId, c.id)
  assert.equal((await submit(p, {}, '/workbuddy/v1/chat/completions', { 'X-API-Key': key })).status, 200)
  assert.equal((await preview(p, { site: cn })).selected, null)
  assert.equal((await submit(p, {}, '/workbuddy/v1/cn/chat/completions', { 'X-API-Key': key })).status, 503)
  assert.deepEqual(uids(p), [c.uid])
})

test('alias restrictions survive a different login refreshing the same site, and a case variant still hits the model window', async () => {
  const free = 'deepseek-v4.1-flash', alias = 'hub-alias'
  const p = await boot([a, b], { prefs: { registerProviders: true, routing: { mode: 'order' } },
    fetch: async (_, init) => fixture([free, alias], { productFeaturesConfig: { ModelRateLimitCap: {
      lines: init.headers['X-User-Id'] === a.uid ? [{ freeId: free, paidId: alias }] : [],
    } } }), open: async () => ({ status: 429, handle: 'refused' }), read: async () => ({ data: '{"code":6004}', done: true }) })
  assert.equal((await submit(p, { model: free })).status, 429)
  for (const model of [free.toUpperCase(), alias]) {
    const result = await preview(p, { model })
    assert.equal(result.candidates[0].reason, 'model-quota')
    assert.equal(result.selected.accountId, b.id)
  }
  const q = await boot([], { storage: restart(p) })
  assert.equal((await preview(q, { model: alias })).selected.accountId, b.id)
})

test('invalid promotions cannot turn a paid backup into a free dispatch', async () => {
  const account = { ...a, credits: { total: 300, at: now - 10000 } }
  for (const promo of [{ discount: { factor: '' } }, { discount: { factor: false } },
    { discount: { factor: 0 }, schedule: { validUntil: 'invalid' } }]) {
    const p = await boot([], { storage: { ...storageWithAccounts([account]), 'routing-state': { blocks: {
      'a|first': { loginAt: a.loginAt, until: now + hour, at: now, reason: 'model-quota' },
    } } }, prefs: { registerProviders: true, routing: { modelFallbacks: { first: ['second'] } } },
    fetch: async () => fixture(['first', 'second'], { models: [{ id: 'second', credits: 'x1' }],
      modelPromotions: [{ modelIds: ['second'], ...promo }] }) })
    assert.equal((await preview(p)).selected, null)
    assert.equal((await submit(p)).status, 429)
    assert.equal(opens(p).length, 0)
  }
})

test('a confirmed chat restriction stops automatic business requests across a restart without marking a task refusal as a ban', async () => {
  const p = await boot([a], { open: async () => ({ status: 403, handle: 'forbidden' }),
    read: async () => ({ data: '{"code":11140}', done: true }) })
  assert.equal((await submit(p)).status, 403)
  assert.equal(p.store.get('account:a').accountBanned, true)
  const q = await boot([], { storage: restart(p) })
  await q.emit('background.wake', {})
  const snap = (await panel(q, 'hello')).data
  assert.ok(snap.accounts[0].disabled)
  assert.equal((await preview(q, { site: cn })).selected, null)
  assert.equal(q.requests.length, 0)
})
