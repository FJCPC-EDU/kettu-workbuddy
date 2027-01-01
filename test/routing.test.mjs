import test from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin, makeAccount, storageWithAccounts, apiResponse } from './helpers.mjs'

const now = Date.now(), hour = 3600000
const accounts = [0, 1, 2].map(i => makeAccount({ id: 'a' + i, uid: 'u' + i, name: 'Account ' + i, access: 'secret-access-' + i, refresh: 'secret-refresh-' + i, expires: now + 86400000 }))
const sse = usage => 'data: ' + JSON.stringify({ choices: [{ delta: { content: 'OK' }, finish_reason: 'stop' }], usage }) + '\n\ndata: [DONE]\n\n'
const request = (id, extra = {}) => ({ id: 'route-' + id, method: 'POST', path: '/v1/cn/chat/completions', body: JSON.stringify({ model: 'model', messages: [{ role: 'user', content: 'private-' + id }], ...extra }) })
async function boot(mode = 'smart', options = {}, list = accounts) {
  const p = loadPlugin({ now, storage: storageWithAccounts(list), prefs: { registerProviders: false, routing: { mode, ...(options.routing || {}) } }, fetch: async () => apiResponse({}), open: async () => ({ status: 200, handle: 'up' }), read: async () => ({ data: sse({ prompt_tokens: 100, completion_tokens: 10 }), done: true }), ...Object.fromEntries(Object.entries(options).filter(([k]) => k !== 'routing')) })
  await p.settle()
  return p
}
async function send(p, id, extra) {
  const [answer] = await p.emit('network.request', request(id, extra))
  await p.waitFor(() => p.store.get('forward-live')?.find(r => r.id && r.state !== 'running' && r.accountName))
  return answer
}
const users = p => p.requests.filter(r => r.open).map(r => r.init.headers['X-User-Id'])

test('first streaming chat records a gateway HTML 401 at open without rotating or renewing', async () => {
  const p = await boot('order', {
    open: async () => ({ status: 401, headers: { 'content-type': 'text/html' }, handle: 'gateway' }),
    read: async () => ({ data: '<html>private-gateway-detail</html>', done: true }),
  })
  const answer = await send(p, 'first', { model: 'deepseek-v4.1-flash', stream: true, max_tokens: 8 })
  assert.equal(answer.status, 401)
  assert.match(JSON.parse(answer.body).error.message, /HTTP 401 HTML/)
  assert.deepEqual(users(p), ['u0'])
  assert.equal(p.requests.some(r => r.url.endsWith('/auth/token/refresh')), false)
  const [row] = p.store.get('forward-live')
  assert.deepEqual([row.stage, row.status, row.messages, row.tools], ['open', 401, 1, 0])
  assert.match(row.error, /HTTP 401 HTML/)
  assert.doesNotMatch(answer.body + JSON.stringify(row), /private-gateway-detail/)
  assert.ok(!p.store.get('account:a0').expired)
})

test('HTML 401 stays diagnostic for same-turn and independent requests without replay', async () => {
  const p = await boot('smart', {
    open: async () => ({ status: 401, handle: 'gateway' }),
    read: async () => ({ data: '<html>401</html>', done: true }),
  })
  assert.equal((await send(p, 'same')).status, 401)
  assert.equal((await send(p, 'same')).status, 401)
  assert.equal((await send(p, 'independent')).status, 401)
  assert.deepEqual(users(p), ['u0', 'u0', 'u0'])
  await p.waitFor(() => p.store.get('forward-live')?.filter(r => /HTTP 401 HTML/.test(r.error)).length === 3)
})

test('a gateway Retry-After still blocks until the upstream deadline', async () => {
  const p = await boot('smart', {
    open: async () => ({ status: 401, handle: 'gateway', headers: { 'Retry-After': '90' } }),
    read: async () => ({ data: '<html>401</html>', done: true }),
  }, accounts.slice(0, 1))
  assert.equal((await send(p, 'same')).status, 401)
  assert.equal((await send(p, 'same')).headers['retry-after'], '90')
  assert.deepEqual(users(p), ['u0'])
  p.clock.now += 91000
  assert.equal((await send(p, 'same')).status, 401)
  assert.deepEqual(users(p), ['u0', 'u0'])
})

test('Retry-After on a bearer challenge also prevents immediate renewal and replay', async () => {
  const p = await boot('smart', {
    open: async () => ({ status: 401, handle: 'challenge', headers: { 'Retry-After': '30', 'WWW-Authenticate': 'Bearer error="invalid_token"' } }),
    read: async () => ({ data: '{}', done: true }),
  }, accounts.slice(0, 1))
  assert.equal((await send(p, 'challenge')).status, 401)
  assert.equal((await send(p, 'challenge')).headers['retry-after'], '30')
  assert.equal(p.requests.some(r => r.url.endsWith('/auth/token/refresh')), false)
  assert.deepEqual(users(p), ['u0'])
})

test('smart reload prefers completed chats over unknown accounts, respecting manual choice and new login', async () => {
  const row = { path: '/v1/cn/chat/completions', model: 'model', startedAt: now - 2000, endedAt: now - 1000 }
  const failed = { ...row, accountId: 'a0', state: 'failed', stage: 'open', status: 401, error: 'HTTP 401 HTML' }
  const done = { ...row, accountId: 'a2', state: 'done', stage: 'complete', status: 200 }
  const storage = { ...storageWithAccounts(accounts), 'forward-live': [failed, done] }
  const p = await boot('smart', { storage })
  await send(p, 'healthy')
  assert.deepEqual(users(p), ['u2'])
  const manual = await boot('manual', { storage, routing: { manual: { workbuddy: 'a0' } } })
  await send(manual, 'force')
  assert.deepEqual(users(manual), ['u0'])
  const fresh = await boot('smart', { storage: { ...storage, 'forward-live': [failed], 'account:a0': { ...accounts[0], loginAt: now } } })
  await send(fresh, 'fresh')
  assert.deepEqual(users(fresh), ['u0'])
})

test('check-in gateway challenge across accounts leaves smart chat available', async () => {
  const p = await boot('smart', { fetch: async url => url.endsWith('/checkin-activity-status')
    ? { status: 401, headers: { 'www-authenticate': 'Bearer error="invalid_token"' }, body: '<html>401</html>' }
    : apiResponse({}) })
  await p.exports.checkin({})
  for (const a of accounts) {
    const saved = p.store.get('account:' + a.id)
    assert.equal(saved.checkin.authRefused, true)
    assert.equal(saved.authPauseUntil, undefined)
    assert.equal(saved.expired, false)
  }
  assert.equal(p.requests.some(r => r.url.endsWith('/auth/token/refresh')), false)
  assert.equal((await send(p, 'still-available')).status, 200)
})

test('smart chat spreads concurrent sessions through stream completion and binds only delivered answers', async () => {
  const releases = new Map()
  let count = 0, finished = 0
  const p = await boot('smart', {
    open: async () => ({ status: 200, handle: 'stream-' + ++count }),
    read: async h => new Promise(resolve => releases.set(h, data => resolve({ data, done: true }))),
  })
  const launch = async (id, extra) => {
    const [answer] = await p.emit('network.request', request(id, extra))
    assert.equal(answer.status, 200)
    await p.waitFor(() => releases.has('stream-' + count))
  }
  const finish = async (n, data = sse({})) => {
    releases.get('stream-' + n)(data)
    finished++
    await p.waitFor(() => p.store.get('forward-live')?.filter(x => x.state !== 'running').length === finished)
  }
  const next = id => ({ messages: [{ role: 'user', content: 'private-' + id }, { role: 'assistant', content: 'OK' }, { role: 'user', content: 'follow-up' }] })
  await launch('one')
  await launch('two')
  await launch('three')
  assert.deepEqual(users(p), ['u0', 'u1', 'u2'])
  await finish(2)
  await launch('four')
  assert.equal(users(p).at(-1), 'u1')
  await finish(1, 'data: {}\n\n')
  await launch('two-next', next('two'))
  assert.equal(users(p).at(-1), 'u1', 'a delivered conversation stays on its account despite other idle slots')
  await launch('five')
  assert.equal(users(p).at(-1), 'u0', 'a truncated stream frees the slot')
  await finish(3)
  await launch('one-next', next('one'))
  assert.equal(users(p).at(-1), 'u2', 'a truncated stream did not bind a conversation')
  for (const n of [4, 5, 6, 7]) await finish(n)
})

test('smart chat releases a timed-out reservation before a late open returns', async () => {
  let release
  const p = await boot('smart', { timeoutCap: 100, open: async () => release
    ? { status: 200, handle: 'on-time' } : new Promise(resolve => { release = resolve }) })
  const [late] = await p.emit('network.request', request('timeout'))
  assert.equal(late.status, 504)
  assert.equal((await send(p, 'after-timeout')).status, 200)
  release({ status: 200, handle: 'late' })
  await p.settle()
  assert.deepEqual(users(p), ['u0', 'u0'])
})

test('balance refusals stop at one read without draining chat accounts, except explicit revocation', async () => {
  for (const [status, body, gone] of [[401, '<html>401</html>', false], [200, '{"code":12153}', false], [401, '{"externalRevocation":true}', true]]) {
    const a = { ...accounts[0], credits: { total: 99, at: now - hour } }
    let reads = 0
    const p = await boot('smart', { fetch: async url => {
      if (!url.endsWith('/get-user-resource')) return apiResponse({})
      reads++
      return { status, body, headers: { 'www-authenticate': 'Bearer error="invalid_token"' } }
    } }, [a, accounts[1]])
    await p.sendFromPanel({ type: 'account.refresh', id: a.id }, m => m.type === 'snapshot')
    const saved = p.store.get('account:' + a.id)
    assert.equal(reads, 1)
    assert.equal(saved.credits.at, a.credits.at)
    assert.equal(saved.expired, gone)
    assert.equal(saved.authPauseUntil, undefined)
    assert.equal(p.requests.some(r => r.url.endsWith('/auth/token/refresh')), false)
    assert.equal((await send(p, 'chat-after-read')).status, 200)
    assert.deepEqual(users(p), [gone ? 'u1' : 'u0'])
  }
})

async function live(p) { return (await p.sendFromPanel({ type: 'live.poll' }, m => m.type === 'live')).rows }

test('concurrent rotate selections advance atomically and weight is smooth rather than batched', async () => {
  for (const mode of ['rotate', 'weight']) {
    const p = await boot(mode, { routing: { accounts: { a0: { weight: 5 }, a1: { weight: 1 }, a2: { weight: 1 } } } })
    const answers = await Promise.all(Array.from({ length: 21 }, (_, i) => p.emit('network.request', request(i))))
    assert.ok(answers.every(a => a[0].status === 200))
    const u = users(p)
    const counts = accounts.map(a => u.filter(x => x === a.uid).length)
    assert.deepEqual(counts, mode === 'rotate' ? [7, 7, 7] : [15, 3, 3])
    if (mode === 'weight') assert.ok(u.slice(0, 7).includes('u1') && u.slice(0, 7).includes('u2'))
  }
})

// 0.4.24: routing uses official /v3/config catalogue facts only (rate as price proxy,
// context window, free flag / live free promotion). User supplied price / context / free
// facts were removed, so each account's policy facts come from its /v3/config catalogue.
const catalogue = async (models) => ({ agents: [{ name: 'cli', models: models.map((m) => m.id) }], models })
const CATALOG_MODEL = {
  a0: [{ id: 'model', name: 'Model', maxInputTokens: 4000, credits: 'x3' }],      // expensive, mid context
  a1: [{ id: 'model', name: 'Model', maxInputTokens: 1000, credits: 'x2' }],      // mid price, small context
  a2: [{ id: 'model', name: 'Model', maxInputTokens: 2000, credits: 'x1' }],      // cheapest
}
for (const [mode, expected] of [['smart', 'u1'], ['order', 'u2'], ['usage', 'u2'], ['pace', 'u1'], ['pace-drain', 'u1'], ['cheap', 'u2'], ['fit', 'u1'], ['free', 'u0'], ['free-cheap', 'u0'], ['expiring', 'u0'], ['manual', 'u1']]) test('policy ranking: ' + mode, async () => {
  const list = accounts.map((a, i) => ({ ...a, credits: { total: [25, 30, 40][i], at: now, soonest: now + [10, 1, 20][i] * hour } }))
  const fetch = async (url, init) => {
    if (String(url).includes('/v3/config')) {
      const uid = init && init.headers ? init.headers['X-User-Id'] : ''
      const i = uid === 'u0' ? 0 : uid === 'u1' ? 1 : 2
      if (['free', 'free-cheap', 'expiring'].includes(mode) && i === 0) return apiResponse(await catalogue([{ id: 'model', name: 'Model', maxInputTokens: 4000, credits: 'x0' }]))
      return apiResponse(await catalogue(CATALOG_MODEL['a' + i]))
    }
    return apiResponse({})
  }
  // Per-account catalogue snapshots (what the relay caches after reading /v3/config on each account).
  const catalogRows = (i) => {
    const models = ['free', 'free-cheap', 'expiring'].includes(mode) && i === 0 ? [{ id: 'model', name: 'Model', maxInputTokens: 4000, credits: 'x0' }] : CATALOG_MODEL['a' + i]
    return [{ id: 'model', contextWindow: models[0].maxInputTokens, rate: Number(models[0].credits.slice(1)), promos: [] }]
  }
  const catalogs = Object.fromEntries(list.map((a, i) => [a.id, { at: now, identity: 'desktop', models: catalogRows(i) }]))
  const p = await boot(mode, { fetch, storage: { ...storageWithAccounts(list), 'routing-state': { blocks: {}, catalogs } }, routing: { manual: { workbuddy: 'a1' }, accounts: { a0: { order: 2 }, a1: { order: 1 }, a2: { order: 0 } } } }, list)
  assert.equal((await send(p, mode)).status, 200)
  assert.equal(users(p)[0], expected)
})

test('missing facts stay unknown, a real catalogue rate zero is free, catalogue context and disabled filters run first', async () => {
  for (const mode of ['smart', 'usage', 'pace', 'cheap', 'fit', 'free', 'expiring', 'free-cheap', 'fast']) {
    const p = await boot(mode)
    await send(p, mode)
    assert.equal((await live(p))[0].routing.note, 'insufficient-data', mode)
  }
  // a0 disabled; a1 catalogue context 1 (too small); a2 catalogue context 1000 with rate 0 (real free).
  const fetch = async (url, init) => {
    if (!String(url).includes('/v3/config')) return apiResponse({})
    const uid = init && init.headers ? init.headers['X-User-Id'] : ''
    if (uid === 'u1') return apiResponse(await catalogue([{ id: 'model', name: 'Model', maxInputTokens: 1, credits: 'x2' }]))
    if (uid === 'u2') return apiResponse(await catalogue([{ id: 'model', name: 'Model', maxInputTokens: 1000, credits: 'x0' }]))
    return apiResponse(await catalogue([{ id: 'model', name: 'Model', maxInputTokens: 4000, credits: 'x3' }]))
  }
  const list = accounts
  const catalogs = {
    a1: { at: now, identity: 'desktop', models: [{ id: 'model', contextWindow: 1, rate: 2, promos: [] }] },
    a2: { at: now, identity: 'desktop', models: [{ id: 'model', contextWindow: 1000, rate: 0, promos: [] }] },
  }
  const p = await boot('cheap', { fetch, storage: { ...storageWithAccounts(list), 'routing-state': { blocks: {}, catalogs } }, routing: { accounts: { a0: { enabled: false } } } })
  await send(p, 'filters')
  assert.equal(users(p)[0], 'u2')
  assert.deepEqual((await live(p))[0].routing.skips.map(s => s.reason), ['disabled', 'context-too-small'])
  assert.equal((await live(p))[0].routing.note || '', '', 'a real catalogue rate zero is data, not missing')
})

test('drain respects recovery and rotate keeps tool results and continuation on their owner', async () => {
  const p = await boot('drain')
  await send(p, 'first')
  const a = p.store.get('account:a0'); p.store.set('account:a0', { ...a, credits: { total: 0, at: now } })
  await send(p, 'second')
  p.store.set('account:a0', a)
  await send(p, 'third')
  assert.deepEqual(users(p), ['u0', 'u1', 'u1'])
  const q = await boot('rotate')
  const first = [{ role: 'user', content: 'first anchor' }]
  await send(q, 'anchor', { messages: first })
  await send(q, 'tool', { messages: [...first, { role: 'assistant', content: '', tool_calls: [{ id: 'c', type: 'function', function: { name: 't', arguments: '{}' } }] }, { role: 'tool', tool_call_id: 'c', content: 'private result' }] })
  await send(q, 'next', { messages: [...first, { role: 'assistant', content: 'done' }, { role: 'user', content: 'next turn' }] })
  await send(q, 'new-independent')
  assert.deepEqual(users(q), ['u0', 'u0', 'u0', 'u1'])
})

test('429 stops the submitted turn and only later sessions can use another login, including after restart', async () => {
  let opens = 0
  const p = await boot('order', { open: async () => ++opens === 1 ? { status: 429, headers: { 'Retry-After': '90' }, handle: 'limited' } : { status: 200, handle: 'up' }, read: async h => ({ data: h === 'limited' ? JSON.stringify({ code: 100, msg: 'limited' }) : sse({}), done: true }) })
  const limited = await send(p, 'failover')
  assert.equal(limited.status, 429)
  assert.equal(JSON.parse(limited.body).error.code, '100')
  assert.equal(limited.headers['retry-after'], '90')
  assert.deepEqual(users(p), ['u0'])
  assert.equal(p.store.get('routing-state').blocks['a0|*'].until, now + 90000)
  const [row] = await live(p)
  assert.deepEqual(row.routing.attempts.map(a => a.status), [429])
  assert.equal(row.state, 'failed')
  assert.equal(row.routing.skips.length, 0)
  assert.equal((await send(p, 'failover')).status, 409)
  assert.deepEqual(users(p), ['u0'])
  assert.equal((await send(p, 'later')).status, 200)
  assert.deepEqual(users(p), ['u0', 'u1'])
  const storage = Object.fromEntries(p.store)
  const q = await boot('order', { storage })
  await send(q, 'restart')
  assert.equal(users(q)[0], 'u1')
  const r = await boot('order', { routing: { accounts: { a0: { enabled: false } } } }, [accounts[0], { ...accounts[1], site: 'workbuddy-ai' }])
  const [answer] = await r.emit('network.request', request('isolation'))
  assert.equal(answer.status, 503); assert.equal(users(r).length, 0)
})

for (const code of [14018, 6004]) test('quota ' + code + ' keeps the account or model deadline despite a shorter frequency timer', async () => {
  let opens = 0
  // Deterministic Beijing morning clock for the 6004 daily-window fallback (not near midnight).
  const bjDay = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)
  const morning = Date.parse(bjDay + 'T10:00:00+08:00')
  const p = await boot('order', { ...(code === 6004 ? { now: morning } : {}), open: async () => ++opens === 1 ? { status: 429, headers: { 'retry-after': '2' }, handle: 'quota' } : { status: 200, handle: 'up' }, read: async h => ({ data: h === 'quota' ? JSON.stringify({ code, msg: 'quota' }) : sse({}), done: true }) })
  await send(p, 'quota')
  const key = 'a0|' + (code === 14018 ? '*' : 'model')
  if (code === 14018) {
    const reset = Date.parse(bjDay + 'T04:00:00+08:00')
    assert.equal(p.store.get('routing-state').blocks[key].until, reset > now ? reset : reset + 86400000)
  }
  else {
    const nextMidnight = Date.parse(bjDay + 'T00:00:00+08:00') + 86400000
    assert.equal(p.store.get('routing-state').blocks[key].until, nextMidnight, '6004 without a body reset uses the next Beijing daily window, not Retry-After')
    assert.equal(p.store.get('routing-state').blocks[key].resetSource, 'window')
  }
  p.clock.now += 3600000
  await send(p, 'after-hour')
  assert.equal(users(p).at(-1), 'u1')
  await send(p, 'other-model', { model: 'other' })
  assert.equal(users(p).at(-1), code === 14018 ? 'u1' : 'u0')
  if (code === 14018) {
    p.store.set('account:a0', { ...accounts[0], credits: { total: 50, at: p.clock.now + 1 } })
    await send(p, 'balance-refresh')
    assert.equal(users(p).at(-1), 'u0')
  }
})

test('explicit quota reset stops after one upstream submission even with twelve accounts', async () => {
  const list = Array.from({ length: 12 }, (_, i) => makeAccount({ id: 'x' + i, uid: 'x' + i }))
  const p = await boot('order', { open: async () => ({ status: 429, handle: 'quota' }), read: async () => ({ data: JSON.stringify({ code: 6004, reset_at: now + hour }), done: true }) }, list)
  const [answer] = await p.emit('network.request', request('bound'))
  assert.equal(answer.status, 429)
  assert.deepEqual(users(p), ['x0'])
  assert.equal(answer.headers['retry-after'], '3600')
  assert.equal(JSON.parse(answer.body).error.code, '6004')
  assert.equal(JSON.parse(answer.body).error.reset_at, (now + hour) / 1000)
  assert.equal(answer.headers['x-ratelimit-reset'], String(Math.ceil((now + hour) / 1000)))
  assert.deepEqual(Object.keys(p.store.get('routing-state').blocks), ['x0|model'])
  assert.equal(p.store.get('routing-state').blocks['x0|model'].until, now + hour)
  const q = await boot('smart', {}, accounts.map(a => ({ ...a, credits: { total: 0, at: now } })))
  const [empty] = await q.emit('network.request', request('empty'))
  assert.equal(empty.status, 429); assert.equal(users(q).length, 0)
})

test('unknown transport, post-output stream error, gateway 401, 5xx and channel 403 never replay', async () => {
  for (const kind of ['EOF', 'stream', 401, 500, 403]) {
    const p = await boot('order', { open: async () => { if (kind === 'EOF') throw Error('EOF'); return { status: typeof kind === 'number' ? kind : 200, handle: 'up' } }, read: async () => ({ data: kind === 'stream' ? 'data: {"choices":[{"delta":{"content":"already sent"}}]}\n\ndata: {"error":{"message":"quota"}}\n\n' : '{"message":"gateway unavailable"}', done: true }) })
    await send(p, kind)
    assert.equal(users(p).length, 1, String(kind))
    assert.equal(p.store.get('account:a0').expired, false)
  }
})

test('live route metadata is bounded and token/body free, including names that contain another account token', async () => {
  const p = await boot('smart', {}, [{ ...accounts[0], name: accounts[1].access }, accounts[1]])
  await send(p, 'metadata')
  const row = (await live(p))[0]
  assert.equal(row.routing.mode, 'smart')
  for (const secret of ['private-metadata', ...accounts.flatMap(a => [a.access, a.refresh])]) assert.ok(!JSON.stringify(row).includes(secret))
})

for (const [usage, expected] of [[{ prompt_tokens_details: { cached_tokens: 8 }, prompt_cache_hit_tokens: 9, cached_tokens: 0 }, 8], [{ prompt_tokens_details: { cached_tokens: 0 }, prompt_cache_hit_tokens: 9 }, 9], [{ cache_read_input_tokens: 7 }, 7], [{ cached_tokens: 6 }, 6], [{ input_tokens_details: { cached_tokens: 5 } }, 5], [{ cacheReadInputTokens: 4 }, 4], [{ cached_tokens: 0 }, 0], [{ cached_tokens: -1 }, undefined], [{ cached_tokens: '8' }, undefined], [{ completion_tokens_details: { cached_tokens: 99 } }, undefined], [{}, undefined]]) test('input cache aliases: ' + JSON.stringify(usage), async () => {
  const p = await boot('smart', { read: async () => ({ data: sse({ prompt_tokens: 100, ...usage }), done: true }) })
  await send(p, 'cache')
  await p.waitFor(() => p.store.get('forward-live')?.[0]?.cacheObserved)
  const row = (await live(p))[0]
  assert.equal(row.usage.cached_tokens, expected)
  assert.equal(row.cacheObserved, true)
})

test('concurrent scoped prefs saves and model selection cannot overwrite another section', async () => {
  const p = await boot()
  await Promise.all([
    p.sendFromPanel({ type: 'prefs.save', scope: 'checkin', prefs: { checkinTime: '11:15', notify: false } }),
    p.sendFromPanel({ type: 'prefs.save', scope: 'models', prefs: { registerProviders: false, checkinTime: '00:00' } }),
    p.sendFromPanel({ type: 'prefs.save', scope: 'general', prefs: { notify: false, registerProviders: true } }),
    p.sendFromPanel({ type: 'models.save', site: 'workbuddy', ids: ['model'] }),
    p.sendFromPanel({ type: 'routing.save', routing: { mode: 'rotate' } }),
  ])
  const prefs = p.store.get('prefs')
  assert.equal(prefs.checkinTime, '11:15'); assert.equal(prefs.registerProviders, false); assert.equal(prefs.notify, false)
  assert.deepEqual(prefs.models.workbuddy, ['model']); assert.equal(prefs.routing.mode, 'rotate')
})

test('fast weighs recent measured streams and explores unknown accounts without measuring nonstream calls', async () => {
  const storage = { ...storageWithAccounts(accounts), 'routing-state': { blocks: {}, catalogs: {}, speed: { 'a0|model': { score: 10, at: now }, 'a1|model': { score: 40, at: now } } } }
  const p = await boot('fast', { storage })
  for (let i = 0; i < 12; i++) await send(p, 'fast-' + i, { stream: false })
  const u = users(p), counts = accounts.map(a => u.filter(x => x === a.uid).length)
  assert.equal(counts[2], 3, 'explore an unknown account every fifth new turn')
  assert.ok(counts[0] > counts[1] && counts[1] > 0, JSON.stringify(counts))
  assert.equal(p.store.get('routing-state').speed['a2|model'], undefined, 'nonstream caller does not create speed measurements')
})

test('all cooldowns return earliest Retry-After without a busy loop; explicit reset restores selection', async () => {
  const blocks = Object.fromEntries(accounts.map((a, i) => [a.id + '|model', { reason: 'model-quota', at: now, until: now + (90 + i) * 1000 }]))
  const p = await boot('order', { storage: { ...storageWithAccounts(accounts), 'routing-state': { blocks } } })
  const [answer] = await p.emit('network.request', request('all-cooling'))
  assert.equal(answer.status, 429); assert.equal(answer.headers['retry-after'], '90'); assert.equal(users(p).length, 0)
  p.clock.now += 91000
  await send(p, 'reset')
  assert.equal(users(p)[0], 'u0')
})

test('model availability is confirmed per account before chat and retained for the next request', async () => {
  const p = await boot('order', { fetch: async (url, init) => apiResponse({ agents: [{ name: 'cli', models: init.headers['X-User-Id'] === 'u0' ? ['other'] : ['model'] }], models: [{ id: 'model', name: 'Model' }, { id: 'other', name: 'Other' }] }) })
  assert.equal((await send(p, 'catalog')).status, 200)
  await send(p, 'catalog-later')
  assert.deepEqual(users(p), ['u1', 'u1'])
  const row = (await live(p)).find(r => r.routing.attempts.length === 2)
  assert.equal(row.routing.attempts[0].reason, 'model-unavailable')
})

test('stream quota never replays but subsequent requests avoid it; explicit sign-in restores quota scope', async () => {
  const p = await boot('order', { read: async () => ({ data: 'data: ' + JSON.stringify({ error: { code: 6004, message: 'model quota' } }) + '\n\n', done: true }) })
  await send(p, 'stream-quota')
  await p.waitFor(() => p.store.get('routing-state')?.blocks['a0|model'])
  assert.equal(users(p).length, 1)
  const q = await boot('order', { storage: Object.fromEntries(p.store) })
  await send(q, 'after-stream')
  assert.equal(users(q)[0], 'u1')
  q.store.set('account:a0', { ...accounts[0], loginAt: now + 1 })
  await send(q, 'relogin')
  assert.equal(users(q).at(-1), 'u0')
})

test('403 with a quota code and 429 with an exhausted balance each stop once, without successful usage', async () => {
  const p = await boot('order', { open: async () => ({ status: 403, handle: 'up' }), read: async () => ({ data: JSON.stringify({ code: 6004, message: 'unapproved channel' }), done: true }) })
  const answer = await send(p, 'forbidden')
  assert.equal(answer.status, 403); assert.equal(users(p).length, 1)
  let count = 0
  const q = await boot('order', { open: async () => ({ status: ++count === 1 ? 429 : 200, handle: count === 1 ? 'quota' : 'up' }), read: async h => ({ data: h === 'quota' ? JSON.stringify({ code: 14018 }) : sse({}), done: true }) })
  const failed = await send(q, 'logical')
  assert.equal(failed.status, 429)
  assert.equal(JSON.parse(failed.body).error.code, '14018')
  assert.equal(Number(failed.headers['retry-after']), Math.ceil((q.store.get('routing-state').blocks['a0|*'].until - now) / 1000))
  assert.equal(JSON.parse(failed.body).error.reset_at, undefined, 'inferred deadlines are not upstream timestamps')
  assert.deepEqual(users(q), ['u0'])
  assert.equal(q.store.get('forward-live')[0].state, 'failed')
  const snap = await q.sendFromPanel({ type: 'hello' }, m => m.type === 'snapshot')
  assert.equal(snap.data.forward.stats.started, 1); assert.equal(snap.data.forward.stats.finished, 0); assert.equal(snap.data.forward.stats.failed, 1)
  assert.equal(snap.data.routingCenter.stats24h.failures, 1)
  assert.equal(snap.data.routingCenter.stats24h.successes, 0)
})

test('fresh authoritative context filters before chat without permanently blocking smaller requests', async () => {
  const p = await boot('order', { fetch: async (url, init) => apiResponse({ agents: [{ name: 'cli', models: ['model'] }], models: [{ id: 'model', maxInputTokens: init.headers['X-User-Id'] === 'u0' ? 20 : 1000 }] }) })
  await send(p, 'large-context', { max_tokens: 100 })
  assert.equal(users(p)[0], 'u1')
  await send(p, 's')
  assert.equal(users(p).at(-1), 'u0')
  assert.equal(p.store.get('routing-state').blocks['a0|model'], undefined)
})

test('conflicting path/prefix builds are rejected before any upstream request', async () => {
  const p = await boot('order')
  const [answer] = await p.emit('network.request', request('conflict', { model: 'workbuddy-ai:model' }))
  assert.equal(answer.status, 400); assert.equal(users(p).length, 0)
})

test('equal model facts show no difference and 14018 parks until Beijing 04:00', async () => {
  const same = async (url) => String(url).includes('/v3/config') ? apiResponse(await catalogue([{ id: 'model', name: 'Model', maxInputTokens: 4000, credits: 'x2' }])) : apiResponse({})
  const equalCatalogs = Object.fromEntries(accounts.map((a) => [a.id, { at: now, identity: 'desktop', models: [{ id: 'model', contextWindow: 4000, rate: 2, promos: [] }] }]))
  const p = await boot('cheap', { fetch: same, storage: { ...storageWithAccounts(accounts), 'routing-state': { blocks: {}, catalogs: equalCatalogs } } })
  await send(p, 'equal')
  assert.equal((await live(p))[0].routing.note, 'same-model-no-difference')
  const q = await boot('order', { open: async () => ({ status: 429, headers: { 'retry-after': '2' }, handle: 'up' }), read: async () => ({ data: JSON.stringify({ code: 14018 }), done: true }) }, [accounts[0]])
  const [answer] = await q.emit('network.request', request('unknown-reset'))
  assert.equal(answer.status, 429)
  const next = Number(answer.headers['retry-after'])
  assert.equal(next, Math.ceil((q.store.get('routing-state').blocks['a0|*'].until - now) / 1000))
  assert.equal(wbClockForTest(now + next * 1000), '04:00')
})

const wbClockForTest = at => new Date(at + 8 * hour).toISOString().slice(11, 16)

test('disabled accounts are skipped by routing, all-disabled returns clear error, and unqualified site picks build with enabled account', async () => {
  const cn = makeAccount({ id: 'cn0', uid: 'u-cn0', name: 'CN Disabled', site: 'workbuddy', expires: now + 86400000 })
  const intl = makeAccount({ id: 'ai0', uid: 'u-ai0', name: 'AI Enabled', site: 'workbuddy-ai', expires: now + 86400000 })

  // All CN accounts disabled -> explicit CN path returns 503 with disabled skip and never sends upstream.
  const p = await boot('smart', { routing: { accounts: { cn0: { enabled: false } } } }, [cn, intl])
  const [cnOnly] = await p.emit('network.request', request('cn-disabled'))
  assert.equal(cnOnly.status, 503)
  assert.equal(users(p).length, 0)
  const cnRow = (await live(p))[0]
  assert.deepEqual(cnRow.routing.skips.map((s) => s.reason), ['disabled'])

  // Unqualified path (/v1/chat/completions) with CN disabled & AI enabled picks workbuddy-ai automatically.
  const [unq] = await p.emit('network.request', {
    id: 'route-unqualified',
    method: 'POST',
    path: '/v1/chat/completions',
    body: JSON.stringify({ model: 'model', messages: [{ role: 'user', content: 'hello' }] }),
  })
  assert.equal(unq.status, 200)
  await p.waitFor(() => p.store.get('forward-live')?.find((r) => r.accountName === 'AI Enabled' && r.state === 'done'))
  assert.deepEqual(users(p), ['u-ai0'])

  // When both CN and AI are disabled, unqualified request returns 503 and sends nothing upstream.
  const q = await boot('smart', { routing: { accounts: { cn0: { enabled: false }, ai0: { enabled: false } } } }, [cn, intl])
  const [allOff] = await q.emit('network.request', {
    id: 'route-all-disabled',
    method: 'POST',
    path: '/v1/chat/completions',
    body: JSON.stringify({ model: 'model', messages: [{ role: 'user', content: 'hello' }] }),
  })
  assert.equal(allOff.status, 503)
  assert.equal(users(q).length, 0)
})

const challenge = { status: 401, headers: { 'www-authenticate': 'Bearer error="invalid_token"' }, body: '{}' }
const revoked = { status: 401, headers: {}, body: JSON.stringify({ code: 12153, msg: 'refresh token failed:idsvc token: invalid_grant: refresh token revoked' }) }

test('same-turn config challenge renews only its pinned login and never drains four accounts', async () => {
  const list = [...accounts, makeAccount({ id: 'a3', uid: 'u3' })]
  const seen = new Set()
  let refreshes = 0
  const p = await boot('smart', { fetch: async (url, init) => {
    if (url.endsWith('/v3/config')) {
      const uid = init.headers['X-User-Id']
      if (seen.has(uid)) return challenge
      seen.add(uid)
    }
    if (url.endsWith('/auth/token/refresh')) { refreshes++; return revoked }
    return apiResponse({})
  } }, list)
  const statuses = []
  for (let i = 0; i < 9; i++) {
    statuses.push((await send(p, i, { model: 'deepseek-v4.1-flash', messages: [{ role: 'user', content: 'same question' }] })).status)
    p.clock.now += 6000
  }
  assert.deepEqual({ statuses, refreshes, expired: list.filter(a => p.store.get('account:' + a.id).expired).length },
    { statuses: [200, 401, ...Array(7).fill(409)], refreshes: 1, expired: 1 })
  assert.equal(seen.size, 1)
  assert.deepEqual(users(p), ['u0'])
})

async function authorize(p, site) {
  const start = await p.sendFromPanel({ type: 'login.start', site }, m => m.type === 'login.started')
  await p.sendFromPanel({ type: 'login.poll', id: start.login.id }, m => m.type === 'login.done')
}

test('only a new WorkBuddy browser grant restores a revoked account', async () => {
  const a = accounts[0]
  let refused = true
  const p = await boot('smart', { fetch: async url => {
    if (url.includes('/auth/state')) return apiResponse({ state: 'pending', authUrl: 'https://copilot.tencent.com/login' })
    if (url.includes('/auth/token?')) return apiResponse({ accessToken: 'replacement-access-token', expiresIn: 3600 })
    if (url.includes('/login/account')) return apiResponse({ uid: a.uid, type: 'personal' })
    return refused && url.endsWith('/v3/config') ? revoked : apiResponse({})
  } }, [a])
  const stored = () => p.store.get('account:' + a.id)
  const routing = () => p.store.get('prefs').routing.accounts?.[a.id]
  assert.equal((await send(p, 'gone')).status, 401)
  assert.equal(users(p).length, 0)
  assert.match(stored().expiredReason, /invalid_grant/)
  assert.equal(routing(), undefined)
  await p.sendFromPanel({ type: 'account.import', text: JSON.stringify(a) }, m => m.type === 'error')
  assert.equal(stored().expired, true)
  assert.equal(routing(), undefined)
  refused = false
  await authorize(p, a.site)
  assert.equal(stored().refresh, '')
  assert.equal(stored().refreshExpiresAt, 0)
  assert.equal(stored().expired, false)
  assert.equal(stored().heartbeatStopped, undefined)
  assert.equal(routing(), undefined)
  assert.equal((await send(p, 'back')).status, 200)
})

test('a repeated config challenge pauses its login; a later chat challenge is never replayed', async () => {
  let opens = 0, renewals = 0
  let refused = true
  const hooks = {}
  const p = await boot('smart', {
    hooks, instrument: code => code + '\n__wbTestHooks.catalog = wbModelCatalogAll',
    fetch: async url => {
      if (url.endsWith('/v3/config')) return refused ? challenge : apiResponse({ agents: [{ name: 'cli', models: ['model'] }] })
      if (url.endsWith('/auth/token/refresh')) {
        renewals++
        return apiResponse({ accessToken: 'new-access-token-' + renewals, refreshToken: 'rotated-refresh-token', expiresIn: 3600 })
      }
      return apiResponse({})
    },
    open: async () => ++opens === 1 ? { ...challenge, handle: 'denied' } : { status: 200, handle: 'up' },
    read: async handle => ({ data: handle === 'denied' ? '{}' : sse({}), done: true })
  }, [accounts[0]])
  assert.equal((await send(p, 'config')).status, 401)
  assert.deepEqual([opens, renewals], [0, 1])
  assert.equal(p.store.get('account:a0').authFailed401, true)
  refused = false
  p.clock.now += 3600000
  assert.equal((await send(p, 'still-unverified')).status, 503)
  assert.equal(opens, 0)
  await hooks.catalog(p.store.get('account:a0'))
  assert.equal((await send(p, 'renew')).status, 401)
  assert.deepEqual([opens, renewals], [1, 3])
  assert.equal((await send(p, 'next')).status, 200)
  assert.equal(opens, 2)
  assert.equal(renewals, 3)
  assert.equal(p.store.get('account:a0').refresh, 'rotated-refresh-token')
})

test('late revocation cannot disable a new browser login with unchanged access', async () => {
  let release
  const a = { ...accounts[0], accessIssuedAt: now }
  const p = await boot('smart', {
    timeoutCap: 200,
    fetch: async url => {
      if (url.includes('/auth/state')) return apiResponse({ state: 'pending', authUrl: 'https://copilot.tencent.com/login' })
      if (url.includes('/auth/token?')) return apiResponse({ accessToken: a.access, refreshToken: 'replacement-refresh-token', expiresIn: 3600 })
      if (url.includes('/login/account')) return apiResponse({ uid: a.uid, type: 'personal' })
      return url.endsWith('/auth/token/refresh') ? new Promise(resolve => { release = resolve }) : apiResponse({})
    },
    open: async () => release ? { status: 200, handle: 'up' } : { ...challenge, handle: 'denied' },
    read: async handle => ({ data: handle === 'denied' ? '{}' : sse({}), done: true })
  }, [a])
  const pending = send(p, 'rotate')
  await p.waitFor(() => release)
  const replacement = authorize(p, a.site)
  await p.waitFor(() => p.store.get('account:a0').refresh === 'replacement-refresh-token')
  release(revoked)
  await replacement
  assert.equal((await pending).status, 401, 'unchanged access cannot recover this request')
  assert.equal(users(p).length, 1)
  const stored = p.store.get('account:a0')
  assert.equal(stored.refresh, 'replacement-refresh-token')
  assert.equal(stored.expired, false)
  assert.equal(p.store.get('prefs')?.routing?.accounts?.a0?.autoDisabled, undefined)
})

for (const [label, header, body, renew, expired] of [
  ['OpenResty', '', '<html>401 OpenResty</html>', 0, false],
  ['HTML with challenge', 'Bearer error="invalid_token"', '<html>OpenResty</html>', 0, false],
  ['description', 'Bearer error_description="expired, error=invalid_token, denied"', '{}', 0, false],
  ['basic', 'Basic error="invalid_token"', '{}', 0, false],
  ['wrong code', 'Bearer error="invalid_token_hint"', '{}', 0, false],
  ['revoked directly', 'Bearer error="invalid_token"', revoked.body, 0, true],
  ['external revocation', '', '{"externalRevocation":true}', 0, true],
  ['revoked on renewal', 'bEaReR realm="a,b", error = invalid_token', '{}', 1, true],
]) test('desktop chat second turn stops at one account: ' + label, async () => {
  const list = [...accounts, { ...accounts[0], id: 'a3', uid: 'u3', access: 'fourth', refresh: 'fourth-r' }]
  let opens = 0, refreshes = 0
  const p = await boot('order', {
    fetch: async url => {
      if (url.endsWith('/auth/token/refresh')) { refreshes++; return revoked }
      return apiResponse({})
    },
    open: async () => ++opens === 1 ? { status: 200, handle: 'first' } : { status: 401, headers: { 'WWW-Authenticate': header }, handle: 'second' },
    read: async h => ({ data: h === 'first' ? sse({}) : body, done: true }),
  }, list)
  const model = 'deepseek-v4.1-flash', messages = [{ role: 'user', content: 'hello' }]
  assert.equal((await send(p, 'one', { model, messages })).status, 200)
  p.clock.now += 5000
  messages.push({ role: 'assistant', content: 'OK' }, { role: 'user', content: 'next' })
  const answer = await send(p, 'two', { model, messages })
  assert.equal(answer.status, 401)
  assert.doesNotMatch(answer.body, /OpenResty/)
  assert.deepEqual(users(p), ['u0', 'u0'])
  assert.equal(refreshes, renew)
  assert.deepEqual(list.map(a => !!p.store.get('account:' + a.id).expired), [expired, false, false, false])
})

test('an old stream finishing after re-login cannot restore success preference', async () => {
  let release
  const p = await boot('smart', {
    open: async (_, init) => init.headers.Authorization === 'Bearer fresh'
      ? { status: 401, handle: 'rejected', headers: { 'content-type': 'text/html' } }
      : { status: 200, handle: 'old' },
    read: async h => h === 'old' ? new Promise(resolve => { release = resolve }) : { data: '<html>401</html>', done: true },
  }, accounts.slice(0, 1))
  await p.emit('network.request', request('old'))
  await p.waitFor(() => release)
  p.clock.now += 1000
  p.store.set('account:a0', { ...accounts[0], loginAt: p.clock.now, access: 'fresh', refresh: 'new' })
  assert.equal((await send(p, 'replacement')).status, 401)
  p.clock.now += 1000
  release({ data: sse({}), done: true })
  await p.waitFor(() => p.store.get('forward-live')?.some(r => r.state === 'done'))
  p.store.set('account-index', ['a1', 'a0'])
  p.store.set('account:a1', accounts[1])
  release = undefined
  await p.emit('network.request', request('independent'))
  await p.waitFor(() => release) // The response pump starts after the listener returns.
  assert.equal(p.store.get('account:a0').access, 'fresh')
  assert.deepEqual(users(p), ['u0', 'u0', 'u1'])
  release({ data: sse({}), done: true })
  await p.waitFor(() => p.finishes.some(f => f.handle === 'route-independent'))
})

test('a saved HTML 401 never blocks chat after restart', async () => {
  const loginAt = now - 5000
  const row = { path: '/v1/cn/chat/completions', model: 'model', accountId: 'a0' }
  const late = { ...row, startedAt: loginAt - 1000, endedAt: now - 1000, state: 'done', stage: 'complete', status: 200 }
  const failed = { ...row, startedAt: loginAt + 1000, endedAt: now - 2000, state: 'failed', stage: 'open', status: 401, error: 'HTTP 401 HTML' }
  const storage = { ...storageWithAccounts([{ ...accounts[0], loginAt }]), 'forward-live': [late, failed] }
  const p = await boot('smart', { storage })
  const [answer] = await p.emit('network.request', request('after-reload'))
  assert.equal(answer.status, 200)
  assert.deepEqual(users(p), ['u0'])
})

test('two long-lived logins ignore stale device push data across 105 minutes and restart', async () => {
  const day = 24 * hour
  const pair = accounts.slice(0, 2).map(a => ({ ...a, loginAt: now, accessIssuedAt: now, accessLifeMs: 28 * day, expires: now + 28 * day }))
  const device = (at, token) => ({ global: { token, at, expiresAt: at + 14 * 60000 } })
  const start = async (at, storage) => boot('smart', { now: at, storage, fetch: async (url, init) => {
    if (!url.endsWith('/auth/token/refresh')) return apiResponse({})
    const owner = pair.find(a => a.refresh === init.headers['X-Refresh-Token'])
    assert.ok(owner)
    return apiResponse({ accessToken: owner.access + '-new', refreshToken: owner.refresh + '-new', expiresIn: 28 * 86400 })
  } }, pair)
  const exercise = async (p, tag, suffix = '') => {
    const before = p.requests.length
    const replies = await Promise.all(pair.map(a => send(p, tag + a.id)))
    assert.deepEqual(replies.map(r => r.status), [200, 200])
    await p.waitFor(() => !p.store.get('forward-live').some(r => r.state === 'running'))
    const headers = p.requests.slice(before).filter(r => r.open).map(r => r.init.headers)
    assert.equal(headers.length, 2)
    for (const a of pair) {
      const h = headers.find(h => h['X-User-Id'] === a.uid)
      assert.equal(h?.Authorization, 'Bearer ' + a.access + suffix)
      assert.equal(h['X-Device-Token'], undefined)
    }
  }
  const p = await start(now, { ...storageWithAccounts(pair), 'device-tokens': device(now, 'device-before') })
  await exercise(p, 'first')
  p.clock.now += 105 * 60000
  p.store.set('device-tokens', device(p.clock.now, 'device-after'))
  await exercise(p, 'later')
  assert.equal(p.requests.filter(r => r.url.endsWith('/auth/token/refresh')).length, 0)
  const q = await start(p.clock.now, Object.fromEntries(p.store))
  await exercise(q, 'restart')
  q.clock.now = now + day + 1
  q.store.set('device-tokens', device(q.clock.now, 'device-next-day'))
  await q.emit('background.wake')
  assert.equal(q.requests.filter(r => r.url.endsWith('/auth/token/refresh')).length, 2)
  for (const a of pair) assert.equal(q.store.get('account:' + a.id).refresh, a.refresh + '-new')
  await exercise(q, 'renewed', '-new')
})
