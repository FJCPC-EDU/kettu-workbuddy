import assert from 'node:assert/strict'
import test from 'node:test'
import { loadPlugin, makeAccount, storageWithAccounts, apiResponse } from './helpers.mjs'

const now = Date.parse('2026-12-30T12:00:00+08:00')
const hour = 3600000, day = 24 * hour
const cn = 'workbuddy', ai = 'workbuddy-ai'
const key = 'wk-synthetic-client-42'
const defaultOrder = ['model_fallback', 'realm_fallback']
const realmFirst = defaultOrder.slice().reverse()
const sse = 'data: {"choices":[{"delta":{"content":"OK"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'
const config = (ids, models = ids.map(id => ({ id, credits: 'x0', supportsImages: true, supportsToolCall: true }))) =>
  apiResponse({ agents: [{ name: 'workbuddy', models: ids }], models })
const account = (id, site = cn, extra = {}) => makeAccount({ id, site, uid: 'user-' + id,
  access: 'synthetic-grant-' + id, refresh: 'synthetic-refresh-' + id, loginAt: now - hour, expires: now + 3 * day,
  credits: { total: 50, at: now }, ...extra })
const a = account('a'), b = account('b'), c = account('c', ai)
const cat = (acc, models = ['first', 'second']) => ({ at: now, site: acc.site, loginAt: acc.loginAt,
  models: models.map(id => typeof id === 'string' ? { id, rate: 0 } : id) })
const quota = { reason: 'model-quota', at: now, loginAt: a.loginAt, until: now + hour }
const policy = { order: defaultOrder, keyOrders: { local: realmFirst }, modelFallbacks: { first: ['second'] }, realmFallback: true }
const limited = { catalogs: { a: cat(a), c: cat(c) }, blocks: { 'a|first': quota } }
const slow = (maxConcurrent = 1, preferExpiring = false) => ({ slowMode: { enabled: true, maxConcurrent, preferExpiring } })

async function boot({ accounts = [a, b, c], routing = {}, state = {}, storage, prefs, ...host } = {}) {
  let seq = 0
  const p = loadPlugin({ now, timeoutCap: 1000,
    storage: storage || { ...storageWithAccounts(accounts), 'routing-state': state },
    prefs: { registerProviders: false, access: { key }, routing, ...prefs },
    fetch: async () => config(['first', 'second']),
    open: async () => ({ status: 200, handle: 'up-' + ++seq }), read: async () => ({ data: sse, done: true }),
    ...host })
  await p.settle()
  return p
}
const request = async (p, id, { path = '/v1/chat/completions', headers = {}, ...body } = {}) =>
  (await p.emit('network.request', { id, method: 'POST', path, headers,
    body: JSON.stringify({ model: 'first', messages: [{ role: 'user', content: 'private-' + id }], ...body }) }))[0]
const opens = p => p.requests.filter(r => r.open || r.start)
const destinations = p => opens(p).map(r => [r.init.headers['X-User-Id'], JSON.parse(r.init.body).model])
const delivered = (p, id) => p.waitFor(() => p.finishes.some(f => f.handle === id))
const panel = (p, message) => p.sendFromPanel(message, m => m.requestId === message.requestId)
const center = async p => (await panel(p, { type: 'hello', requestId: 91 })).data.routingCenter
const preview = async (p, patch = {}) => (await panel(p, { type: 'routing.preview', requestId: 92, site: '', keyId: '', model: 'first', ...patch })).data
const save = (p, routing) => panel(p, { type: 'routing.save', requestId: 93, routing })

function hold(t) {
  const pending = new Map()
  let closed = false
  t.after(() => { closed = true; for (const done of pending.values()) done({ data: '', done: true }) })
  return {
    read: handle => closed ? { data: '', done: true } : new Promise(resolve => pending.set(handle, resolve)),
    release: async (p, n, data = sse) => {
      const done = await p.waitFor(() => pending.get('up-' + n))
      done({ data, done: true })
    },
  }
}

test('invalid order, key IDs and limits cannot change routing or echo the relay key', async () => {
  const p = await boot()
  const base = (await panel(p, { type: 'hello', requestId: 1 })).data.settings.routing
  assert.equal(base.mode, 'smart')
  assert.deepEqual(base.order, defaultOrder)
  assert.deepEqual(base.slowMode, { enabled: false, preferExpiring: false, maxConcurrent: 1 })
  assert.equal(base.realmFallback, false)
  assert.deepEqual(base.keyOrders, {})
  assert.deepEqual(base.modelFallbacks, {})
  const saved = await save(p, { ...slow(100), ...policy })
  assert.equal(saved.saved, 'routing.save')
  assert.equal(saved.data.settings.routing.slowMode.maxConcurrent, 100)
  const stored = structuredClone(p.store.get('prefs'))
  for (const draft of [slow(0), slow(101), slow(1.2), { order: ['hard_gate', 'model_fallback'] },
    { order: ['realm_fallback', 'realm_fallback'] }, { keyOrders: { [key]: realmFirst } },
    { keyOrders: { local: ['alias'] } }, { modelFallbacks: { first: ['*'] } }, { modelFallbacks: { [key]: ['other'] } }]) {
    assert.equal((await save(p, draft)).type, 'error')
    assert.deepEqual(p.store.get('prefs'), stored)
  }
  for (const secret of [key, a.access, b.refresh]) {
    assert.equal((await panel(p, { type: 'routing.preview', requestId: 2, model: secret })).type, 'error')
    assert.equal((await save(p, { modelFallbacks: { first: [secret] } })).type, 'error')
    assert.ok(!JSON.stringify([p.posted, p.logs]).includes(secret))
  }
})

test('preview shares Smart and rotation decisions without advancing, pruning, billing, queueing or fetching', async () => {
  const p = await boot({ state: { blocks: { 'a|first': { ...quota, until: now - 1 } } } })
  const baseline = structuredClone([...p.store])
  const before = p.calls.length
  for (const routing of [{}, slow(), { mode: 'rotate' }, { mode: 'weight' }]) {
    const data = await preview(p, { routing })
    assert.deepEqual(data.steps.slice(0, 7).map(s => s.id), ['alias', 'unified', 'hard_gate', 'pinned', 'restriction', 'credit', 'account'])
    assert.ok(data.steps.slice(0, 7).every(s => s.locked))
    assert.ok(data.steps.slice(7).every(s => !s.locked))
    assert.deepEqual(data.selected, { accountId: a.id, site: cn, model: 'first' })
    assert.deepEqual(data.candidates.map(s => s.eligible), [true, true])
  }
  assert.deepEqual([...p.store], baseline)
  assert.ok(p.calls.slice(before).every(call => ['storage.get', 'ui.postMessage'].includes(call.name)))
  assert.equal((await center(p)).stats24h.requests, 0)
  await save(p, { mode: 'rotate' })
  for (const id of ['a', 'b', 'a']) {
    const ticket = 'rotate-' + opens(p).length
    for (let i = 0; i < 2; i++) assert.equal((await preview(p)).selected.accountId, id)
    assert.equal((await request(p, ticket)).status, 200)
    await delivered(p, ticket)
    assert.equal(destinations(p).at(-1)[0], 'user-' + id)
  }
  assert.equal((await center(p)).stats24h.requests, 3)
})

test('the verified local key overrides the global order only at authenticated entrances, with durable actual counts', async () => {
  const p = await boot({ accounts: [a, c], state: limited })
  for (const keyId of ['', 'local']) {
    const data = await preview(p, { routing: policy, keyId })
    assert.deepEqual(data.steps.slice(-2).map(step => step.id), keyId ? realmFirst : defaultOrder)
    assert.deepEqual(data.selected, keyId ? { accountId: 'c', site: ai, model: 'first' } : { accountId: 'a', site: cn, model: 'second' })
    assert.equal(data.candidates[0].reason, 'model-quota')
  }
  assert.equal((await preview(p)).selected, null, 'draft was not saved')
  assert.equal((await save(p, policy)).saved, 'routing.save')
  const path = '/workbuddy/v1/chat/completions'
  assert.equal((await request(p, 'unauth', { path, keyId: 'local' })).status, 401)
  assert.equal(opens(p).length, 0)
  const cases = [
    [{ keyId: 'local', headers: { 'x-key-id': 'local' } }, ['user-a', 'second']],
    [{ path, headers: { Authorization: 'Bearer ' + key } }, ['user-c', 'first']],
    [{ path: '/u/v1/chat/completions', headers: { 'x-api-key': key } }, ['user-c', 'first']],
    [{ path: '/u/' + key + '/v1/chat/completions' }, ['user-c', 'first']],
    [{ path: '/workbuddy/v1/cn/chat/completions', headers: { 'x-api-key': key } }, ['user-a', 'second']],
    [{ model: 'workbuddy:first', path, headers: { 'x-api-key': key } }, ['user-a', 'second']],
  ]
  for (const [i, [params, expected]] of cases.entries()) {
    const id = 'via-' + i
    assert.equal((await request(p, id, params)).status, 200)
    await delivered(p, id)
    assert.deepEqual(destinations(p).at(-1), expected)
  }
  const stats = { requests: 6, successes: 6, failures: 0, modelFallbacks: 3, realmFallbacks: 3, queued: 0 }
  assert.deepEqual((await center(p)).stats24h, stats)
  assert.equal(opens(p).length, 6)
  assert.ok(!JSON.stringify([p.posted, p.logs, p.store.get('routing-stats'), p.store.get('forward-live')]).includes(key))
  const q = await boot({ storage: { ...Object.fromEntries(p.store), 'forward-live': [] } })
  assert.deepEqual((await center(q)).stats24h, stats)
  assert.equal((await preview(q, { keyId: 'local' })).selected.accountId, c.id)
  q.clock.now += day
  assert.deepEqual(Object.values((await center(q)).stats24h), [0, 0, 0, 0, 0, 0])
})

test('slow slots stay on one login through delivery, wait in FIFO order and leave the other site unblocked', async t => {
  const gates = hold(t)
  const p = await boot({ routing: slow(2), read: gates.read, timeoutCap: 3000 })
  const launch = id => request(p, id, { stream: true })
  assert.equal((await launch('one')).status, 200)
  assert.equal((await launch('two')).status, 200)
  const third = launch('three'), fourth = launch('four')
  await p.settle()
  const channel = async () => (await center(p)).channels.find(s => s.site === cn)
  assert.deepEqual(await channel(), { site: cn, active: 2, waiting: 2, accountId: a.id })
  assert.equal((await preview(p)).selected.accountId, a.id)
  assert.equal((await request(p, 'intl', { path: '/v1/intl/chat/completions' })).status, 200)
  assert.deepEqual(destinations(p).map(pair => pair[0]), [a.uid, a.uid, c.uid])
  await gates.release(p, 3)
  await delivered(p, 'intl')
  assert.equal((await channel()).waiting, 2)
  await gates.release(p, 2)
  assert.equal((await third).status, 200)
  assert.equal((await channel()).waiting, 1)
  assert.equal(JSON.parse(opens(p).at(-1).init.body).messages.at(-1).content, 'private-three')
  await gates.release(p, 1, 'data: {}\n\n')
  assert.equal((await fourth).status, 200)
  assert.equal((await channel()).waiting, 0)
  assert.deepEqual(destinations(p).map(pair => pair[0]), [a.uid, a.uid, c.uid, a.uid, a.uid])
  await gates.release(p, 4)
  await gates.release(p, 5)
  await Promise.all([delivered(p, 'three'), delivered(p, 'four')])
  assert.equal((await channel()).active, 0)
  assert.deepEqual((await center(p)).stats24h,
    { requests: 5, successes: 4, failures: 1, queued: 2, modelFallbacks: 0, realmFallbacks: 0 })
})

test('a timed out waiter is removed before the next release, and cannot later submit', async t => {
  const gates = hold(t)
  const p = await boot({ routing: slow(), read: gates.read, timeoutCap: 120 })
  assert.equal((await request(p, 'running')).status, 200)
  const timeout = await request(p, 'waiting')
  assert.equal(timeout.status, 504)
  const { channels, stats24h } = await center(p)
  assert.deepEqual(channels[0], { site: cn, active: 1, waiting: 0, accountId: a.id })
  assert.equal(stats24h.queued, 1)
  await gates.release(p, 1)
  await delivered(p, 'running')
  assert.equal((await request(p, 'next')).status, 200)
  await gates.release(p, 2)
  await delivered(p, 'next')
  assert.deepEqual(opens(p).map(r => JSON.parse(r.init.body).messages.at(-1).content), ['private-running', 'private-next'])
  assert.deepEqual((await center(p)).stats24h, { requests: 3, successes: 2, failures: 1, queued: 1, modelFallbacks: 0, realmFallbacks: 0 })
})

test('a cancelled downstream write releases the slow channel without recording success', async t => {
  const gates = hold(t)
  const p = await boot({ routing: slow(), read: gates.read, write: async id => {
    if (id === 'aborted') throw Error('caller closed')
  } })
  await request(p, 'aborted')
  const next = request(p, 'survivor')
  await p.settle()
  assert.equal((await center(p)).channels[0].waiting, 1)
  await gates.release(p, 1)
  assert.equal((await next).status, 200)
  await gates.release(p, 2)
  await delivered(p, 'survivor')
  const { channels, stats24h } = await center(p)
  assert.deepEqual(channels[0], { site: cn, active: 0, waiting: 0, accountId: a.id })
  assert.equal(stats24h.failures, 1)
  assert.equal(stats24h.successes, 1)
})

test('the queue is bounded per site, and saving a higher cap wakes existing waiters', async t => {
  const gates = hold(t)
  const p = await boot({ routing: slow(), read: h => h === 'up-1' ? gates.read(h) : { data: sse, done: true }, timeoutCap: 4000 })
  await request(p, 'occupied')
  const waiting = Array.from({ length: 32 }, (_, i) => request(p, 'wait-' + i))
  await p.settle()
  const full = await request(p, 'full')
  assert.equal(full.status, 429)
  assert.match(full.body, /queue full/i)
  assert.equal((await center(p)).channels[0].waiting, 32)
  assert.equal((await preview(p)).selected, null)
  assert.equal((await request(p, 'other', { model: 'workbuddy-ai:first' })).status, 200)
  await delivered(p, 'other')
  assert.deepEqual(destinations(p), [[a.uid, 'first'], [c.uid, 'first']])
  assert.equal((await save(p, slow(100))).saved, 'routing.save')
  assert.ok((await Promise.all(waiting)).every(r => r.status === 200))
  assert.equal((await center(p)).channels[0].waiting, 0)
  assert.equal(opens(p).length, 34)
  assert.ok(destinations(p).slice(2).every(([uid]) => uid === a.uid))
  await gates.release(p, 1)
  await delivered(p, 'occupied')
})

test('slow mode prefers funded credit expiry only at acquisition and keeps the new lock after a limit expires', async () => {
  const early = account('early', cn, { credits: { total: 70, soonest: now + 2 * day } })
  const later = account('later', cn, { credits: { total: 70, soonest: now + 10 * day } })
  const reset = account('enterprise', cn, { credits: { total: 80, enterprise: true, resets: now + hour } })
  let calls = 0
  const p = await boot({ routing: slow(1, true), accounts: [reset, later, early],
    open: async () => ++calls === 2 ? { status: 429, headers: { 'retry-after': '45' }, handle: 'limited' } : { status: 200, handle: 'ok' },
    read: async handle => ({ data: handle === 'limited' ? '{"code":100}' : sse, done: true }) })
  assert.equal((await preview(p)).selected.accountId, early.id)
  await request(p, 'lock')
  await delivered(p, 'lock')
  p.store.set('account:later', { ...later, credits: { total: 100, soonest: now + hour } })
  assert.equal((await preview(p)).selected.accountId, early.id)
  const limited = await request(p, 'refused')
  assert.equal(limited.status, 429)
  assert.equal(limited.headers['retry-after'], '45')
  assert.deepEqual(destinations(p).map(pair => pair[0]), [early.uid, early.uid])
  assert.equal((await request(p, 'refused')).status, 409)
  await request(p, 'next')
  await delivered(p, 'next')
  p.store.set('account:later', later)
  p.clock.now += 46000
  await request(p, 'later')
  await delivered(p, 'later')
  assert.deepEqual(destinations(p).map(pair => pair[0]), [early.uid, early.uid, later.uid, later.uid])
})

test('an ordinary 401 changes only a slow channel’s future choice without refreshing or replaying the original', async () => {
  let calls = 0
  const p = await boot({ routing: slow(), open: async () => ++calls === 1 ? { status: 401, handle: 'auth' } : { status: 200, handle: 'ok' },
    read: async h => ({ data: h === 'auth' ? '<html>auth declined</html>' : sse, done: true }) })
  assert.equal((await request(p, 'refused')).status, 401)
  assert.deepEqual(destinations(p), [[a.uid, 'first']])
  assert.equal((await request(p, 'new')).status, 200)
  await delivered(p, 'new')
  assert.deepEqual(destinations(p), [[a.uid, 'first'], [b.uid, 'first']])
  assert.equal(p.store.get('account:a').expired, false)
  assert.ok(!p.requests.some(r => r.url.endsWith('/auth/token/refresh')))
})

test('a prior conversation waits for its own login and never steals the slow lock or defeats manual mode', async t => {
  const gates = hold(t)
  const p = await boot({ routing: { mode: 'rotate' }, read: h => h === 'up-3' ? gates.read(h) : { data: sse, done: true } })
  await request(p, 'start-a')
  await delivered(p, 'start-a')
  await request(p, 'start-b', { conversation_id: 'private-thread' })
  await delivered(p, 'start-b')
  await save(p, slow())
  await request(p, 'slow-lock')
  const continuation = request(p, 'follow', { conversation_id: 'private-thread' })
  await p.settle()
  assert.equal((await center(p)).channels[0].waiting, 1)
  await gates.release(p, 3)
  assert.equal((await continuation).status, 200)
  await delivered(p, 'follow')
  assert.equal((await center(p)).channels[0].accountId, a.id)
  await request(p, 'independent')
  await delivered(p, 'independent')
  await save(p, { ...policy, mode: 'manual', manual: { [cn]: a.id } })
  assert.equal((await request(p, 'manual-block', { conversation_id: 'private-thread' })).status, 409)
  assert.deepEqual(destinations(p).map(pair => pair[0]), [a.uid, b.uid, a.uid, b.uid, a.uid])
  assert.ok(!JSON.stringify(p.store.get('workbuddy-chat-owners')).includes('private-thread'))
})

test('a queued turn rechecks its login and restrictions after a refusal, with no replay to the next login', async () => {
  let send, calls = 0
  const p = await boot({ routing: { ...slow(), ...policy },
    open: async () => ++calls === 1 ? new Promise(resolve => { send = resolve }) : { status: 200, handle: 'ok' },
    read: async h => ({ data: h === 'quota' ? '{"code":6004}' : sse, done: true }) })
  const first = request(p, 'shared')
  await p.waitFor(() => send)
  const duplicate = request(p, 'shared'), separate = request(p, 'independent')
  await p.settle()
  assert.equal((await center(p)).channels[0].waiting, 2)
  send({ status: 429, handle: 'quota' })
  assert.equal((await first).status, 429)
  assert.equal((await duplicate).status, 409)
  assert.equal((await separate).status, 200)
  await delivered(p, 'independent')
  assert.deepEqual(destinations(p), [[a.uid, 'first'], [b.uid, 'first']])
  assert.equal(JSON.parse(opens(p)[1].init.body).messages.at(-1).content, 'private-independent')
  assert.equal((await center(p)).channels[0].waiting, 0)
})

test('direct unlisted WorkBuddy chat is allowed without advertising it or a wildcard', async () => {
  for (const who of [a, c]) {
    const p = await boot({ accounts: [who], fetch: async () => config(['first', '*']) })
    const [answer] = await p.emit('network.request', { method: 'GET', path: '/v1/models' })
    const names = JSON.parse(answer.body).data.map(m => m.id)
    assert.ok(names.includes(who.site + ':first'))
    assert.ok(names.every(id => !/\*|hy4flash-free/.test(id)))
    assert.equal((await request(p, 'new', { model: 'hy4flash-free' })).status, 200)
    await delivered(p, 'new')
    assert.deepEqual(destinations(p), [[who.uid, 'hy4flash-free']])
    const [again] = await p.emit('network.request', { method: 'GET', path: '/v1/models' })
    assert.deepEqual(JSON.parse(again.body).data.map(m => m.id), names)
  }
})

test('an unlisted request never bypasses a configured allowlist, cooldown or explicit model denial', async () => {
  const model = 'hy4flash-free'
  for (const [extra, status, reason] of [
    [{ prefs: { models: { workbuddy: ['first'] } } }, 403, /Model not permitted/],
    [{ accounts: [{ ...a, allowedModels: ['first'] }] }, 403, /Model not permitted/],
    [{ state: { blocks: { ['a|' + model]: quota } } }, 429, /模型额度/],
    [{ fetch: async () => config(['first', model], [{ id: model, disabled: true }]) }, 409, /Model unavailable/],
    [{ fetch: async () => config(['first'], [{ id: model, isFree: false }]) }, 409, /Model unavailable/],
    [{ fetch: async () => apiResponse({ allowedModelIds: ['first'], agents: { cli: { models: ['first'] } } }) }, 409, /Model unavailable/],
    [{ state: { catalogs: { a: cat(a) } }, fetch: async () => apiResponse({ changedSchema: true }) }, 409, /not confirmed/],
  ]) {
    const p = await boot({ accounts: [a], routing: policy, fetch: async () => config(['first']), ...extra })
    const answer = await request(p, 'no', { model })
    assert.equal(answer.status, status)
    assert.match(answer.body, reason)
    assert.equal(opens(p).length, 0)
  }
  const p = await boot({ accounts: [a] })
  for (const bad of ['*', 'bge-m3', 'workbuddy-tts', 'hunyuan-image-v1']) {
    assert.equal((await request(p, 'invalid-' + bad, { model: bad })).status, 403)
  }
  assert.equal(opens(p).length, 0)
})

test('only Hub confirmed-free or default metadata can supplement live membership', async () => {
  const model = 'hy4flash-free'
  const p = await boot({ accounts: [a], fetch: async () => config(['first'], [{ id: model }, { id: 'legacy' }]) })
  assert.equal((await request(p, 'confirmed', { model })).status, 200)
  await delivered(p, 'confirmed')
  assert.equal((await preview(p, { model: 'legacy' })).selected, null)
  assert.equal((await request(p, 'older', { model: 'legacy' })).status, 503)
  assert.deepEqual(destinations(p), [[a.uid, model]])
  const q = await boot({ accounts: [a], fetch: async () => config(['first'], [{ id: 'legacy' }]) })
  assert.equal((await request(q, 'denied', { model: 'legacy' })).status, 409)
  assert.equal(opens(q).length, 0)
})

test('fallback requires explicit configuration, actual free model access and an unpinned route', async () => {
  for (const [routing, state, prefs = {}] of [
    [{}, limited],
    [{ ...policy, mode: 'manual', manual: { workbuddy: 'a', 'workbuddy-ai': 'c' } }, limited],
    [{ ...policy, accounts: { c: { enabled: false } }, modelFallbacks: {} }, limited],
    [policy, limited, { models: { workbuddy: ['first'], 'workbuddy-ai': [] } }],
    [policy, { ...limited, catalogs: { a: cat(a, ['first', { id: 'second', rate: 2 }]), c: cat(c, [{ id: 'first' }]) } }],
    [policy, { ...limited, catalogs: { a: { ...cat(a), loginAt: now - day }, c: { ...cat(c), at: now - day } } }],
    [policy, { ...limited, blocks: { 'a|first': quota, 'a|second': quota, 'c|first': quota, 'c|second': quota } }],
  ]) {
    const p = await boot({ accounts: [a, c], state, routing, prefs })
    assert.equal((await preview(p)).selected, null)
    assert.equal((await request(p, 'no')).status, 429)
    assert.deepEqual(opens(p), [])
    assert.deepEqual((await center(p)).stats24h, { requests: 1, successes: 0, failures: 1, queued: 0, modelFallbacks: 0, realmFallbacks: 0 })
  }
  const p = await boot({ accounts: [a, c], routing: { realmFallback: true }, state: limited })
  assert.equal((await preview(p, { site: cn })).selected, null)
  assert.equal((await request(p, 'pinned', { path: '/v1/cn/chat/completions' })).status, 429)
  assert.equal((await request(p, 'explicit', { model: 'workbuddy:first' })).status, 429)
  assert.equal(opens(p).length, 0)
})

test('a catalogue price change before dispatch blocks the fallback without charging or counting it', async () => {
  const p = await boot({ routing: policy, accounts: [a, c], state: limited,
    fetch: async () => config(['first', 'second'], [{ id: 'second', credits: 'x1' }]) })
  assert.equal((await preview(p)).selected.model, 'second')
  assert.equal((await request(p, 'changed')).status, 409)
  assert.deepEqual(opens(p), [])
  assert.equal((await center(p)).stats24h.modelFallbacks, 0)
})

test('native Messages and converted Responses both preserve upstream 6004 and release the slow channel', async () => {
  for (const path of ['/v1/messages', '/v1/responses']) {
    const p = await boot({ routing: { ...slow(), ...policy }, fetch: async () => config(['claude-first']),
      open: async () => ({ status: 429, handle: 'quota' }), read: async () => ({ data: JSON.stringify({ code: 6004, reset_at: now + hour }), done: true }) })
    const r = await request(p, 'refused', { path, model: 'claude-first', input: 'private-refused', max_tokens: 120 })
    assert.equal(r.status, 429)
    assert.match(r.body, /6004/)
    assert.equal(r.headers['retry-after'], '3600')
    assert.deepEqual(destinations(p), [[a.uid, 'claude-first']])
    const { channels, stats24h } = await center(p)
    assert.equal(channels[0].active, 0)
    assert.equal(stats24h.failures, 1)
    assert.equal(stats24h.successes, 0)
    assert.equal(p.store.get('routing-state').blocks['a|claude-first'].until, now + hour)
  }
})

test('two independent 403/11140 refusals hold just the affected site without crossing to the other', async () => {
  const d = account('d')
  const p = await boot({ routing: policy, accounts: [a, b, c, d], open: async (url, init) => init.headers['X-User-Id'] === c.uid
    ? { status: 200, handle: 'intl' } : { status: 403, handle: 'denied' },
    read: async h => ({ data: h === 'denied' ? '{"code":11140}' : sse, done: true }) })
  for (const id of ['one', 'two']) assert.equal((await request(p, id)).status, 403)
  const hold = await request(p, 'held')
  assert.equal(hold.status, 429)
  assert.equal(hold.headers['retry-after'], '1800')
  assert.match(hold.body, /站点/)
  assert.equal((await request(p, 'other', { model: 'workbuddy-ai:first' })).status, 200)
  await delivered(p, 'other')
  assert.deepEqual(destinations(p).map(row => row[0]), [a.uid, b.uid, c.uid])
  const q = await boot({ storage: Object.fromEntries(p.store) })
  assert.equal((await preview(q)).selected, null)
  q.clock.now += 30 * 60000
  assert.equal((await preview(q)).selected.accountId, d.id)
})

test('preview of a real 95% window is read-only, and the actual route observes the same reserve', async () => {
  const model = 'deepseek-v4.1-flash'
  const start = now - 12 * hour, end = start + day
  const bucket = 'a|' + model + '|' + start + '|' + end
  const storage = { ...storageWithAccounts([a, b]), 'quota-usage': { buckets: { [bucket]: { at: now, tokens: 190000000, calls: 4 } } } }
  const p = await boot({ storage, fetch: async () => config([model]) })
  const before = structuredClone([...p.store])
  const action = p.calls.length
  const draft = await preview(p, { model })
  assert.deepEqual(draft.candidates.map(row => row.reason), ['model-quota-reserve', ''])
  assert.equal(draft.selected.accountId, b.id)
  assert.deepEqual([...p.store], before)
  assert.ok(p.calls.slice(action).every(call => ['storage.get', 'ui.postMessage'].includes(call.name)))
  assert.equal((await request(p, 'quota', { model })).status, 200)
  await delivered(p, 'quota')
  assert.deepEqual(destinations(p), [[b.uid, model]])
  assert.equal(p.store.get('routing-state').blocks['a|' + model].until, end)
  assert.deepEqual(p.store.get('quota-usage'), storage['quota-usage'])
})

test('restarting after 6004 cannot send the rejected turn via a fresh model or another realm', async () => {
  const p = await boot({ routing: { ...slow(), ...policy }, accounts: [a, c], state: { catalogs: limited.catalogs },
    open: async () => ({ status: 429, handle: 'last' }), read: async () => ({ data: JSON.stringify({ code: 6004, reset_at: now + hour }), done: true }) })
  assert.equal((await request(p, 'same')).status, 429)
  assert.deepEqual(destinations(p), [[a.uid, 'first']])
  const q = await boot({ storage: Object.fromEntries(p.store) })
  assert.equal((await request(q, 'same')).status, 429)
  assert.equal(opens(q).length, 0)
  assert.equal((await request(q, 'new')).status, 200)
  await delivered(q, 'new')
  assert.deepEqual(destinations(q), [[a.uid, 'second']])
  q.clock.now += hour
  assert.equal((await request(q, 'recovered')).status, 200)
  await delivered(q, 'recovered')
  assert.deepEqual(destinations(q).at(-1), [a.uid, 'first'])
})

test('a fresh explicit model ban is enforced before native Messages can submit', async () => {
  const model = 'claude-fixture'
  const p = await boot({ accounts: [a], fetch: async () => config([model], [{ id: model, disabled: true }]) })
  const answer = await request(p, 'disabled', { path: '/v1/cn/messages', model, max_tokens: 20 })
  assert.equal(answer.status, 409)
  assert.match(answer.body, /Model unavailable/)
  assert.deepEqual(opens(p), [])
  assert.equal((await center(p)).stats24h.failures, 1)
})
