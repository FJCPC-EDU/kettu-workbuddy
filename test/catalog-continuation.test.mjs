import test from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin, apiResponse, apiError, makeAccount, storageWithAccounts } from './helpers.mjs'

const now = Date.parse('2027-01-02T05:12:00+08:00')
const model = 'offline-echo'
const first = { role: 'user', content: 'Echo fixture' }
const history = [first, { role: 'assistant', content: 'fixture' }, { role: 'user', content: 'Repeat' }]
const a = makeAccount({ source: 'workbuddy', domain: 'www.workbuddy.cn', loginAt: now - 60000, accessIssuedAt: now - 60000,
  expires: now + 86400000, refreshExpiresAt: now + 172800000, credentialRevision: 3 })
const b = { ...a, id: 'second', uid: 'other-user', access: 'different-access', refresh: 'different-refresh' }
const ok = (meta = {}) => apiResponse({ agents: [{ name: 'cli', models: [model] }], models: [{ id: model,
  reasoning: { supportedEfforts: ['low', 'high'], defaultEffort: 'high' }, ...meta }] })
const challenge = { ...apiError(401, {}), headers: { 'www-authenticate': 'Bearer realm="copilot", error="invalid_token"' } }
const revoked = apiError(401, { code: 12153, externalRevocation: true })
const fresh = { accessToken: 'fixture-new-access', refreshToken: 'fixture-new-refresh', expiresIn: 7200 }
const result = 'data: ' + JSON.stringify({ choices: [{ delta: { role: 'assistant', content: 'fixture' }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 2, completion_tokens: 1, total_tokens: 3 } }) + '\n\ndata: [DONE]\n\n'

async function boot({ accounts = [a], config = () => ok(), renew = () => apiResponse(fresh), reply = () => null, storage } = {}) {
  const reads = [], sent = [], rotations = [], bodies = new Map(), hooks = {}
  const p = loadPlugin({ now, storage: storage || storageWithAccounts(accounts), timeoutCap: 500,
    hooks, instrument: code => code + '\n__wbTestHooks.renew = wbEnsureFresh',
    prefs: { models: { workbuddy: [model] }, routing: { mode: 'order' } },
    fetch: async (url, init) => {
      if (url.endsWith('/token/refresh')) return renew(rotations.push(init.headers), init.headers)
      assert.equal(url, 'https://copilot.tencent.com/v3/config')
      return config(reads.push(init.headers), init.headers)
    },
    open: async (url, init) => {
      const n = sent.push({ url, headers: init.headers, body: JSON.parse(init.body) })
      const res = reply(n)
      bodies.set(String(n), res?.body ?? result)
      return { status: res?.status ?? 200, headers: res?.headers ?? {}, handle: String(n) }
    },
    read: async handle => ({ data: bodies.get(handle), done: true }),
  })
  await p.waitFor(() => p.providers.has('cn') && p.providers.has('ai'))
  await p.settle()
  let seq = 0
  const send = async (stream = false, conversation_id = 'stable', extra = {}) => {
    const id = 'request-' + ++seq
    const [answer] = await p.emit('network.request', { id, method: 'POST', path: '/v1/cn/chat/completions',
      body: JSON.stringify({ model, conversation_id, stream, messages: stream ? history : [first], ...extra }) })
    if (answer.more) await p.waitFor(() => p.finishes.some(f => f.handle === id))
    await p.settle()
    const row = p.store.get('forward-live')?.[0]
    const wire = answer.more ? p.writes.filter(w => w.handle === id).map(w => w.data).join('') : answer.body
    return { ...answer, wire, row }
  }
  return { p, reads, sent, rotations, send, account: () => p.store.get('account:' + a.id),
    rotate: () => hooks.renew(a, { force: true, background: true }),
    sync: () => p.sendFromPanel({ type: 'provider.sync', site: 'workbuddy' }, m => m.type === 'snapshot') }
}

test('CN catalogue success, 11128 with tools and a delivered short chat are three distinct observations', async () => {
  const checkin = { day: '2027-01-02', outcome: 'claimed', at: now - 10000 }
  const { p, send, sent, account, sync, rotations } = await boot({ accounts: [{ ...a, checkin }, b],
    reply: n => n === 1 ? { ...apiError(400, { code: 11128, msg: 'Illegal API invocation from an unapproved channel private-body' }),
      headers: { 'www-authenticate': 'Bearer error="invalid_token"', 'retry-after': '10' } } : null })
  const snapshot = async () => (await p.sendFromPanel({ type: 'hello' }, m => m.type === 'snapshot')).data
  const prefs = structuredClone(p.store.get('prefs'))
  const initial = (await snapshot()).accounts[0]
  assert.equal(initial.catalogCheck.httpStatus, 200)
  assert.equal(initial.lastChat, null)
  const tools = Array.from({ length: 386 }, (_, i) => ({ type: 'function', function: { name: 'tool_' + i, parameters: { type: 'object' } } }))
  const messages = [{ role: 'system', content: 'private-system' }, ...Array.from({ length: 13 }, (_, i) => ({
    role: i % 2 ? 'assistant' : 'user', content: 'private-turn-' + i,
  }))]
  const denied = await send(true, 'private-thread', { tools, messages })
  assert.equal(denied.status, 400)
  assert.equal(JSON.parse(denied.wire).error.code, '11128')
  assert.equal(denied.headers['www-authenticate'], undefined)
  assert.equal(denied.headers['retry-after'], undefined)
  assert.deepEqual(denied.row.routing.attempts.map(r => r.reason), ['channel-rejected'])
  assert.deepEqual([denied.row.state, denied.row.stage, denied.row.messages, denied.row.tools], ['failed', 'open', 14, 386])
  assert.equal(sent.length, 1)
  assert.deepEqual(sent[0].body.messages, messages)
  assert.equal(sent[0].body.tools.length, tools.length)
  assert.equal(sent[0].url, 'https://copilot.tencent.com/v2/chat/completions')
  assert.equal(sent[0].body.model, model)
  assert.equal(p.store.get('credit-daily').calls.total, 0)
  assert.deepEqual(p.store.get('routing-state').blocks, {})
  assert.equal(p.store.get('workbuddy-chat-owners').sessions.length, 0)
  p.clock.now += 1000
  await sync()
  const view = await snapshot()
  const [one, two] = view.accounts
  assert.equal(one.catalogCheck.kind, 'ok')
  assert.deepEqual(one.lastChat, { kind: 'channel-rejected', model, at: now, httpStatus: 400, tools: 386 })
  assert.equal(two.lastChat, null)
  assert.deepEqual(view.accounts.map(a => [a.chatAvailable, a.routingEnabled, a.needsLogin, a.taskPauseUntil]),
    [[true, true, false, 0], [true, true, false, 0]])
  assert.deepEqual(account().checkin, checkin)
  assert.deepEqual(p.store.get('prefs'), prefs)
  assert.equal(p.store.get('runstate')?.restricted?.[a.id], undefined)
  assert.match(await p.exports.status(), /聊天.*11128/)
  assert.match(await p.exports.accounts(), /聊天.*11128/)
  assert.doesNotMatch(JSON.stringify([view, p.logs, p.store.get('forward-live'), p.store.get('workbuddy-chat-owners'), denied.wire]), /private-|access-token-aaaa|refresh-token-aaaa/)
  const short = await send(true, 'short', { messages: [first] })
  assert.match(short.wire, /"content":"fixture".*"finish_reason":"stop"[\s\S]*\[DONE\]/)
  assert.deepEqual(sent.map(s => s.headers['X-User-Id']), [a.uid, a.uid])
  assert.equal(rotations.length, 0)
  assert.equal(p.store.get('credit-daily').calls.total, 1)
  assert.deepEqual((await snapshot()).accounts[0].lastChat, { kind: 'delivered', model, at: now + 1000, httpStatus: 200, tools: 0 })
  p.store.set('account:' + a.id, { ...account(), loginAt: now + 2000 })
  assert.equal((await snapshot()).accounts[0].lastChat, null, 'an old delivery does not verify a new login')
})

test('a delivered CN turn and its immediate stream use the same current grant without a third config GET', async () => {
  const { p, reads, sent, rotations, account, send } = await boot({ config: n => n === 3 ? apiError(401, { code: 401 }) : ok() })
  const before = structuredClone(account())
  const one = await send()
  assert.equal(one.status, 200)
  assert.equal(JSON.parse(one.wire).choices[0].message.content, 'fixture')
  assert.equal(one.row.state, 'done')
  assert.deepEqual(account(), before)
  assert.equal(reads.length, 2)
  p.clock.now += 2000
  const two = await send(true)
  assert.equal(two.status, 200)
  assert.match(two.wire, /"content":"fixture"/)
  assert.match(two.wire, /"finish_reason":"stop"/)
  assert.match(two.wire, /data: \[DONE\]/)
  assert.deepEqual([two.row.state, two.row.stage, two.row.accountId], ['done', 'complete', a.id])
  assert.equal(two.row.routing.attempts.length, 1)
  assert.deepEqual([reads.length, sent.length, rotations.length], [2, 2, 0])
  assert.equal(p.store.get('credit-daily').calls.total, 2)
  assert.deepEqual(account(), before)
  assert.equal(sent[0].headers['X-Conversation-ID'], sent[1].headers['X-Conversation-ID'])
  assert.notEqual(sent[0].headers['X-Conversation-Request-ID'], sent[1].headers['X-Conversation-Request-ID'])
  assert.equal(sent[1].body.reasoning_effort, 'high')
  assert.deepEqual(sent[1].body.messages.filter(m => m.role !== 'system'), history)
  for (const h of [...reads, ...sent.map(x => x.headers)]) {
    for (const field of ['Authorization', 'X-User-Id', 'X-Domain', 'X-Product', 'User-Agent']) assert.equal(h[field], reads[0][field])
  }
  assert.doesNotMatch(JSON.stringify([p.logs, p.posted, p.store.get('routing-state'), p.store.get('workbuddy-chat-owners')]), /access-token-aaaa|refresh-token-aaaa|Echo fixture/)
})

for (const refusal of [challenge, apiError(401, { code: 401 })]) test('required config ' + (refusal.headers['www-authenticate'] ? 'invalid_token' : 'JSON code 401') +
  ' renews only its login and rechecks membership before one chat', async () => {
  let readsForA = 0
  const { p, reads, rotations, sent, send, account } = await boot({ accounts: [a, b],
    config: (_, h) => h.Authorization === 'Bearer ' + a.access && readsForA++ === 2 ? refusal : ok() })
  assert.equal((await send()).status, 200)
  p.clock.now += 60000
  const answer = await send(true)
  assert.equal(answer.status, 200)
  assert.equal(answer.row.state, 'done')
  assert.deepEqual(rotations.map(h => h['X-Refresh-Token']), [a.refresh])
  assert.equal(rotations[0]['X-Domain'], a.domain)
  assert.equal(account().credentialRevision, 4)
  assert.equal(p.store.get('account:second').access, b.access)
  assert.deepEqual(sent.map(x => x.headers.Authorization), ['Bearer ' + a.access, 'Bearer ' + fresh.accessToken])
  assert.equal(reads.at(-1).Authorization, sent[1].headers.Authorization)
  for (const h of [reads.at(-1), ...sent.map(x => x.headers)]) {
    assert.equal(h['X-User-Id'], a.uid)
    assert.equal(h['X-Domain'], a.domain)
    assert.equal(h['User-Agent'], reads[0]['User-Agent'])
  }
})

test('a renewal during the catalogue read discards the stale challenge and checks the rotated grant only once', async () => {
  let release
  const { p, reads, send, sent, rotations, rotate } = await boot({ config: n => n === 3 ? new Promise(r => { release = r }) : ok() })
  await send()
  p.clock.now += 30000
  const next = send(true)
  await p.waitFor(() => release)
  await rotate()
  release(challenge)
  assert.equal((await next).row.state, 'done')
  assert.deepEqual([rotations.length, reads.length, sent.length], [1, 4, 2])
  assert.equal(reads[3].Authorization, 'Bearer ' + fresh.accessToken)
  assert.equal(sent[1].headers.Authorization, reads[3].Authorization)
})

test('an explicit provider refresh revocation wins over a pending continuation, without rotating or resending', async () => {
  let release
  const { p, reads, sent, send, sync, rotations } = await boot({ config: n => n === 3 ? new Promise(r => { release = r }) : ok() })
  await send()
  const refresh = sync()
  await p.waitFor(() => release)
  const follow = send(true)
  await p.settle()
  release(revoked)
  await refresh
  assert.equal((await follow).status, 401)
  assert.deepEqual([reads.length, sent.length, rotations.length], [3, 1, 0])
})

for (const [why, renewal, remaining, expired] of [
  ['revoked refresh', revoked, 0, true],
  ['foreign subject', apiResponse({ ...fresh, uid: b.uid }), 0, true],
  ['unchanged access', apiResponse({ ...fresh, accessToken: a.access }), 0, false],
  ['model removed', apiResponse(fresh), 1, false],
]) test('catalogue recovery stops on ' + why + ' before either login receives a prompt', async () => {
  let denied = false
  const { p, sent, reads, rotations, send, account } = await boot({ accounts: [a, b], renew: () => renewal,
    config: (_, h) => !denied ? ok() : h.Authorization === 'Bearer ' + fresh.accessToken ? ok({ disabled: true }) : challenge })
  await send()
  denied = true
  p.clock.now += 31000
  const before = reads.length
  const two = await send(true)
  assert.ok(two.status >= 400)
  assert.equal(two.row.state, 'failed')
  assert.equal(account().expired, expired)
  assert.deepEqual([rotations.length, reads.length - before, sent.length], [1, 1 + remaining, 1])
  assert.ok(reads.slice(before).every(h => h['X-User-Id'] === a.uid))
  const { catalogCheck, ...other } = p.store.get('account:second')
  assert.deepEqual(other, b)
  assert.equal(catalogCheck.kind, 'ok')
  assert.equal(p.store.get('credit-daily').calls.total, 1)
})

for (const change of [{ loginAt: now + 1 }, { uid: 'reassigned-user' }, { enterpriseId: 'different-company' }]) {
  test('a changed ' + Object.keys(change)[0] + ' cannot inherit a completed turn on a reused card', async () => {
    const { p, send, account, sent, reads } = await boot()
    await send()
    p.store.set('account:' + a.id, { ...account(), ...change, access: fresh.accessToken })
    p.clock.now += 2000
    assert.ok((await send(true)).status >= 400)
    assert.deepEqual([sent.length, reads.length], [1, 2])
    const after = await boot({ storage: Object.fromEntries(p.store) })
    assert.ok((await after.send(true)).status >= 400)
    assert.equal(after.sent.length, 0)
  })
}

test('legacy and malformed owners cannot transfer a conversation or retry to a reused account card', async () => {
  const { p, send } = await boot()
  await send()
  for (const change of [{ uid: b.uid }, { enterpriseId: 'other-tenant' }, { createdAt: now }]) {
    const saved = structuredClone(Object.fromEntries(p.store))
    Object.assign(saved['account:' + a.id], change)
    delete saved['workbuddy-chat-owners'].sessions[0][1].loginHash
    saved['workbuddy-chat-owners'].turns[0][1].loginHash = 'bad'
    const after = await boot({ storage: saved })
    assert.equal((await after.send(true)).status, 409)
    assert.equal((await after.send()).status, 409)
    assert.equal(after.sent.length, 0)
    assert.equal((await after.send(false, 'new-thread')).status, 200)
  }
})

for (const change of ['deadline', 'login', 'credential', 'revoked', 'catalog401', 'model', 'tier']) test('submission checks ' + change +
  ' after the last asynchronous grant check', async () => {
  const { p, sent, send, reads } = await boot()
  await send()
  p.clock.now += 29999
  const call = p.kettu.call
  let grants = 0
  p.kettu.call = async (name, ...args) => {
    if (name === 'crypto.sha256' && args[0].data.includes(a.access) && ++grants === 2) {
      const updates = { login: { uid: b.uid }, credential: { credentialRevision: 5 }, revoked: { expired: true },
        catalog401: { catalogCheck: { kind: 'unauthorized', at: now + 29999, httpStatus: 401, code: 0 } }, tier: { tier: { paid: false } } }
      if (change === 'deadline') p.clock.now++
      else if (change === 'model') p.store.set('prefs', { ...p.store.get('prefs'), models: { workbuddy: [] } })
      else p.store.set('account:' + a.id, { ...p.store.get('account:' + a.id), ...updates[change] })
    }
    return call(name, ...args)
  }
  assert.equal((await send(true)).status, 409)
  assert.deepEqual([grants, reads.length, sent.length], [2, 2, 1])
})

test('normal near-expiry rotation on the second turn rechecks the catalogue and uses the renewed grant', async () => {
  const { p, reads, sent, rotations, send, account } = await boot({ accounts: [{ ...a, expires: now + 61000 }] })
  await send()
  p.clock.now += 2000
  const next = await send(true)
  assert.equal(next.row.state, 'done')
  assert.deepEqual([reads.length, sent.length, rotations.length], [3, 2, 1])
  assert.equal(reads.at(-1).Authorization, 'Bearer ' + fresh.accessToken)
  assert.equal(sent[1].headers.Authorization, reads.at(-1).Authorization)
  assert.equal(sent[1].headers['X-User-Id'], a.uid)
  assert.equal(sent[0].headers['X-Conversation-ID'], sent[1].headers['X-Conversation-ID'])
  assert.equal(account().credentialRevision, a.credentialRevision + 1)
})

for (const [why, change] of [
  ['grant revision', { credentialRevision: 4 }], ['rotated secret', { access: 'new-access' }],
  ['grant domain', { domain: 'copilot.tencent.com' }], ['subscription', { tier: { paid: false } }],
]) test('a change of ' + why + ' invalidates an immediate continuation check', async () => {
  const { p, reads, sent, send, account } = await boot({ config: n => n > 2 ? ok({ allowed: false }) : ok() })
  await send()
  p.store.set('account:' + a.id, { ...account(), ...change })
  assert.ok((await send(true)).status >= 400)
  assert.deepEqual([reads.length, sent.length], [3, 1])
  assert.equal(p.store.get('credit-daily').calls.total, 1)
})

test('model expiry and explicit permission changes override a recent successful chat', async () => {
  for (const mode of ['expiry', 'permission', 'catalogue 401', 'manual disable']) {
    let answer = mode === 'expiry' ? ok({ validUntil: now + 1000 }) : ok()
    const { p, send, sync, reads, sent, rotations } = await boot({ config: () => answer })
    assert.equal((await send()).status, 200)
    p.clock.now += 2000
    if (mode === 'manual disable') {
      const prefs = p.store.get('prefs')
      p.store.set('prefs', { ...prefs, routing: { mode: 'order', accounts: { [a.id]: { enabled: false } } } })
    } else if (mode !== 'expiry') {
      answer = mode === 'catalogue 401' ? apiError(401, {}) : ok({ disabled: true })
      await sync()
    }
    const two = await send(true)
    assert.ok(two.status >= 400, mode)
    assert.equal(sent.length, 1, mode)
    if (mode === 'catalogue 401') assert.equal(two.row.routing.attempts.length, 0, 'failed authorization never becomes a chat attempt')
    assert.equal(rotations.length, 0)
    assert.equal(reads.length >= 3, mode !== 'manual disable')
    assert.equal(p.store.get('credit-daily').calls.total, 1)
  }
})

test('a completed conversation cannot reuse its 30-second check after a plain catalogue 401, including restart', async () => {
  let reject = false
  const { p, send, sync, sent, rotations, reads } = await boot({ config: () => reject ? apiError(401, {}) : ok() })
  await send()
  p.clock.now += 1000
  reject = true
  await sync()
  const n = reads.length
  assert.ok((await send(true)).status >= 400)
  assert.deepEqual([sent.length, rotations.length, reads.length], [1, 0, n])
  const after = await boot({ storage: Object.fromEntries(p.store), config: () => apiError(401, {}) })
  assert.ok((await after.send(true)).status >= 400)
  assert.equal(after.sent.length, 0)
})

test('the continuation window is fixed at the original read and never applies to another conversation or restart', async () => {
  const { p, reads, send } = await boot()
  await send()
  p.clock.now += 20000
  await send(true)
  assert.equal(reads.length, 2)
  p.clock.now += 10000
  await send(true)
  assert.equal(reads.length, 3)
  await send(true, 'independent')
  assert.equal(reads.length, 4)
  const other = await boot({ storage: Object.fromEntries(p.store) })
  assert.equal((await other.send(true, 'independent')).status, 200)
  assert.equal(other.reads.length, 2)
})

for (const [kind, failure, renewals, expired] of [
  ['unexplained 401', apiError(401, {}), 0, false],
  ['HTML challenge', { ...challenge, body: '<html>unauthorized</html>' }, 0, false],
  ['retry-after', { ...challenge, headers: { ...challenge.headers, 'retry-after': '31' } }, 0, false],
  ['conflicting auth scheme', { ...apiError(401, { code: 401 }), headers: { 'www-authenticate': 'Basic realm="fixture"' } }, 0, false],
  ['nested denial', apiError(401, { code: 401, data: { allowed: false } }), 0, false],
  ['nested restriction', apiError(401, { code: 401, data: { restricted: true } }), 0, false],
  ['nested hold', apiError(401, { code: 401, error: { code: 12153 } }), 0, false],
  ['nested permission code', { ...apiError(401, { code: 401, data: { error: { code: 403 } } }), headers: challenge.headers }, 0, false],
  ['revoked with a bearer challenge', { ...revoked, headers: challenge.headers }, 0, true],
  ['nested revocation', { ...apiError(401, { code: 401, data: { error: { externalRevocation: true } } }), headers: challenge.headers }, 0, true],
  ['device check', { ...challenge, body: '{"error":{"code":"device_verification_required"}}' }, 0, false],
  ['invalid token twice', challenge, 1, false], ['revocation', revoked, 0, true],
]) test('mandatory config ' + kind + ' is terminal without fallback, prompt or usage', async () => {
  let failing = false
  const { p, sent, reads, send, rotations, account } = await boot({ accounts: [a, b], config: () => failing ? failure : ok() })
  await send()
  p.clock.now += 30000
  failing = true
  const start = reads.length
  const two = await send(true)
  assert.equal(two.status, 401)
  assert.deepEqual([two.row.stage, two.row.state, two.row.tOpenMs], ['route', 'failed', undefined])
  assert.deepEqual(reads.slice(start).map(h => h['X-User-Id']), Array(1 + renewals).fill(a.uid))
  assert.deepEqual([sent.length, rotations.length, account().expired], [1, renewals, expired])
  assert.equal(p.store.get('account:second').expired, false)
  assert.equal(p.store.get('credit-daily').calls.total, 1)
  assert.equal(p.store.get('routing-state').catalogs[a.id], undefined)
  assert.equal(p.store.get('workbuddy-chat-owners').sessions.length, 1)
})

for (const [why, rejection, renewals] of [['challenge', challenge, 1], ['revocation', revoked, 0],
  ['truncated SSE', { status: 200, body: 'data: {"choices":[{"delta":{"content":"partial"}}]}\n\n' }, 0]]) {
  test('a stream with ' + why + ' never replays on either account or increases successful usage', async () => {
    const { p, sent, send, rotations } = await boot({ accounts: [a, b], reply: n => n === 2 ? rejection : null })
    await send()
    p.clock.now += 2000
    const two = await send(true)
    assert.equal(two.status, rejection.status)
    assert.equal(two.row.state, 'failed')
    assert.deepEqual(sent.map(s => s.headers['X-User-Id']), [a.uid, a.uid])
    assert.equal(rotations.length, renewals)
    assert.equal(p.store.get('credit-daily').calls.total, 1)
    assert.equal(p.store.get('account:second').access, b.access)
  })
}

for (const [why, error, expired] of [['revocation', { externalRevocation: true }, true], ['denial', { code: 403 }, false]]) test(
  'chat ' + why + ' takes precedence over a Bearer renewal challenge', async () => {
  const refusal = { ...apiError(401, { code: 401, data: { error } }), headers: challenge.headers }
  const { send, sent, account, rotations } = await boot({ reply: () => refusal })
  assert.equal((await send()).status, 401)
  assert.equal(account().expired, expired)
  assert.deepEqual([rotations.length, sent.length], [0, 1])
})

test('native Messages cannot replay its POST when a rejected token is renewed', async () => {
  const { p, sent, rotations } = await boot({ reply: () => challenge,
    config: () => apiResponse({ agents: [{ name: 'cli', models: ['claude-fixture'] }] }) })
  p.store.set('prefs', { ...p.store.get('prefs'), models: { workbuddy: ['claude-fixture'] } })
  const [head] = await p.emit('network.request', { id: 'native', method: 'POST', path: '/v1/cn/messages',
    body: JSON.stringify({ model: 'claude-fixture', messages: [first], max_tokens: 40 }) })
  assert.equal(head.status, 401)
  assert.deepEqual([sent.length, rotations.length], [1, 1])
})
