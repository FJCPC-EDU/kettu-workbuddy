import test from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin, makeAccount, storageWithAccounts, apiResponse } from './helpers.mjs'

const model = 'deepseek-v4.1-flash'
const [owner, peer] = ['owner', 'peer'].map((id, i) => makeAccount({
  id, uid: 'fixture-uid-' + i + '-123456', name: '同名示例', access: 'private-access-' + i, refresh: 'private-refresh-' + i,
  loginAt: Date.now() - 600000, expires: Date.now() + 86400000, identity: i ? 'vscode' : 'desktop',
}))
const user = content => ({ role: 'user', content })
const assistant = content => ({ role: 'assistant', content })
const grantKey = 'windows-cli-chat'
const types = p => p.nativeSent.filter(x => x.type.startsWith('cli')).map(x => x.type)
const output = (p, handle) => p.writes.filter(w => w.handle === handle).map(w => w.data).join('')
const snapshot = p => p.sendFromPanel({ type: 'snapshot' }, v => v.type === 'snapshot').then(v => v.data)
const configure = (p, id, enabled = true) => p.sendFromPanel({ type: 'account.windowsCLI', id, enabled }, v => v.type === 'error' || v.saved === 'account.windowsCLI')
const signIn = (p, id) => p.sendFromPanel({ type: 'account.windowsCLI', id, enabled: true, independent: true }, v => v.saved === 'account.windowsCLI' && v.cliId === id)
const req = (p, id, params = {}, event = {}) => p.emit('network.request', {
  id, method: 'POST', path: '/v1/cn/chat/completions', from: '127.0.0.1',
  body: JSON.stringify({ model, messages: [user('private-question-' + id)], ...params }), ...event,
}).then(([answer]) => answer)
const done = (p, count = 1) => p.waitFor(() => {
  const rows = p.store.get('forward-live') || []
  return rows.length >= count && rows.every(row => row.state !== 'running') && rows
})
const end = { done: true, finish: 'stop', usage: { input_tokens: 9, cache_read_input_tokens: 3, cache_creation_input_tokens: 2, output_tokens: 5 }, credits: 0.25 }

// Only synthetic Kettu and stdio frames. No installed CLI, accounts or upstream.
async function fixture({ accounts = [owner, peer], routing = { mode: 'smart' }, storage, profiles = new Map(), ...options } = {}) {
  let p
  const active = new Map(), sent = []
  const native = { uid: owner.uid, profiles, login: () => peer.uid, prepare: null, read: null, answer: () => [{ text: '保' }, { text: '密🙂' }, end] }
  const emit = message => Promise.resolve().then(() => p.emit('native.message', { message }))
  const reply = (id, result) => emit({ type: 'reply', id, ok: true, result })
  p = loadPlugin({ storage: structuredClone(storage || storageWithAccounts(accounts)), timeoutCap: 250,
    prefs: { registerProviders: false, autoCheckin: false, routing },
    fetch: async () => apiResponse({}),
    open: async () => ({ status: 200, handle: 'direct' }),
    read: async () => ({ done: true, data: 'data: {"choices":[{"delta":{"content":"direct"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n' }),
    native: {
      async start() { emit({ type: 'hello', version: '0.5.19', pid: 1 }) },
      async send(frame) {
        const { type, key, uid, id, profile } = frame
        if (type === 'info') return reply(id, { version: '0.5.19', os: 'windows', arch: 'amd64' })
        if (!type.startsWith('cli')) return reply(id, {})
        if (type === 'cliLogin') {
          if (!profile || profile !== key || profiles.has(profile)) return reply(id, { code: 'invalid' })
          // The simulated browser identity is independent of the selected card.
          const approved = await native.login(frame)
          if (uid !== approved) return reply(id, { code: approved ? 'mismatch' : 'login', raw: 'private-upstream' })
          profiles.set(profile, approved)
          return reply(id, { ready: true, scoped: true })
        }
        if (type === 'cliForget') {
          if (native.cleanupError) return reply(id, { code: 'cleanup' })
          profiles.delete(profile)
          return reply(id, { ready: true, scoped: true })
        }
        if (type === 'cliOpen' || type === 'cliCheck') {
          const login = profile ? profiles.get(profile) : native.uid
          if (!login || uid !== login) return reply(id, { code: login ? 'mismatch' : 'login', raw: 'private-upstream' })
          if (type === 'cliOpen') active.set(key, { payload: '', uid })
          if (native.prepare) await native.prepare(frame)
          return reply(id, { ready: true, scoped: !!profile && !native.oldCompanion })
        }
        if (type === 'cliCancel') { active.delete(key); return reply(id, {}) }
        const entry = active.get(key)
        if (!entry) return reply(id, { code: 'cancelled' })
        if (type === 'cliRead') {
          const part = native.read ? await native.read(entry) : entry.parts.shift()
          if (part.done || part.code) active.delete(key)
          return reply(id, part)
        }
        entry.payload += frame.data
        if (type === 'cliSend') {
          const history = JSON.parse(entry.payload)
          sent.push({ key, uid: entry.uid, history })
          entry.parts = native.answer(history, entry.uid)
        }
        return reply(id, { ready: true })
      },
    }, ...options,
  })
  await p.settle()
  return Object.assign(p, { active, sent, native })
}

test('Windows CLI requires an explicit verified panel binding without changing tokens, identity or routing', async () => {
  const p = await fixture()
  const before = structuredClone(p.store.get('prefs'))
  const initial = await snapshot(p)
  assert.equal(initial.accounts[0].windowsCLI.enabled, false)
  assert.deepEqual(types(p), [])
  assert.equal((await req(p, 'default')).status, 200)
  await done(p)
  assert.equal(p.requests.filter(x => x.open).length, 1)
  const denied = await configure(p, peer.id)
  assert.equal(denied.type, 'error')
  assert.match(denied.message, /不符/)
  assert.equal(p.store.has(grantKey), false)
  const ok = await configure(p, owner.id)
  assert.deepEqual(ok.data.accounts[0].windowsCLI, { enabled: true, status: 'verified', other: false })
  assert.equal(ok.data.accounts[1].windowsCLI.other, true)
  assert.equal((await configure(p, peer.id)).type, 'error')
  assert.equal(p.store.get(grantKey).id, owner.id)
  assert.deepEqual(p.store.get('prefs'), before)
  assert.deepEqual(p.store.get('account:' + owner.id), owner)
  assert.deepEqual(p.store.get('account:' + peer.id), peer)
  assert.deepEqual(types(p), ['cliCheck', 'cliCancel', 'cliCheck'])
  assert.doesNotMatch(JSON.stringify([ok, denied, p.logs]), /private-upstream|private-access|private-refresh|fixture-uid/)
  await configure(p, owner.id, false)
  assert.equal(p.store.get(grantKey), false)
})

test('Windows CLI checks each turn before sending the exact history and records only completed output', async () => {
  const p = await fixture()
  await configure(p, owner.id)
  const first = [user('private-question-turn1')]
  const one = await req(p, 'one', { messages: first, stream: false, conversation_id: 'secret-id' })
  assert.equal(one.status, 200)
  assert.equal(one.more, true)
  assert.deepEqual(p.writes, [])
  const [firstRow] = await done(p)
  const json = JSON.parse(output(p, 'one'))
  assert.equal(json.object, 'chat.completion')
  assert.equal(json.choices[0].message.content, '保密🙂')
  assert.equal(json.choices[0].finish_reason, 'stop')
  assert.equal(json.model, model)
  assert.deepEqual(json.usage, { prompt_tokens: 9, completion_tokens: 5, total_tokens: 14, cached_tokens: 3, prompt_tokens_details: { cached_tokens: 3 } })
  assert.equal(firstRow.localCLI, true)
  assert.equal(firstRow.accountId, owner.id)
  assert.equal(firstRow.credits, 0.25)
  const history = [...first, assistant('保密🙂'), user('private-question-turn2')]
  const two = await req(p, 'two', { messages: history, conversation_id: 'secret-id', stream: true, stream_options: { include_usage: true } })
  assert.equal(two.headers['content-type'], 'text/event-stream')
  const rows = await done(p, 2)
  const sse = output(p, 'two').split('\n\n').filter(x => x.startsWith('data: '))
  assert.equal(sse.pop(), 'data: [DONE]')
  const frames = sse.map(x => JSON.parse(x.slice(6)))
  assert.equal(frames.map(x => x.choices[0]?.delta.content).join(''), '保密🙂')
  assert.equal(frames.at(-2).choices[0].finish_reason, 'stop')
  assert.deepEqual(frames.at(-1).usage, json.usage)
  assert.ok(frames.every(f => f.id === frames[0].id && f.id !== json.id && f.model === model))
  assert.equal(rows[0].routing.reason, 'same-session')
  assert.deepEqual(rows.map(r => [r.accountId, r.state, r.stage]), [[owner.id,'done','complete'],[owner.id,'done','complete']])
  assert.deepEqual(p.sent.map(x => x.history), [first, history])
  assert.notEqual(p.sent[0].key, p.sent[1].key)
  assert.deepEqual(types(p), ['cliCheck','cliOpen','cliSend','cliRead','cliRead','cliRead','cliOpen','cliSend','cliRead','cliRead','cliRead'])
  assert.ok(p.nativeSent.filter(x => x.type === 'cliOpen').every(x => x.site === owner.site && x.uid === owner.uid && x.model === model && !x.data))
  assert.equal(p.active.size, 0)
  assert.deepEqual(p.requests, [])
  const view = await snapshot(p)
  assert.equal(view.creditUsage.total, 0.5)
  assert.equal(view.creditUsage.tokens.total, 28)
  assert.doesNotMatch(JSON.stringify([view, p.logs, p.notifications, p.posted]), /private-question|保密|secret-id|fixture-uid|private-access|private-refresh/)
  assert.doesNotMatch(JSON.stringify(p.nativeSent), /private-access|private-refresh|secret-id/)
})

test('manual routing and the 20-credit reserve stay in charge, even for same-name accounts', async () => {
  const p = await fixture({ routing: { mode: 'manual', manual: { workbuddy: peer.id } } })
  await configure(p, owner.id)
  await req(p, 'peer')
  assert.equal((await done(p))[0].accountId, peer.id)
  assert.equal(p.requests.find(x => x.open).init.headers['X-User-Id'], peer.uid)
  assert.deepEqual(types(p), ['cliCheck'])
  p.store.get('prefs').routing.manual.workbuddy = owner.id
  p.store.get('account:' + owner.id).credits = { total: 19 }
  assert.equal((await req(p, 'low')).status, 429)
  assert.deepEqual(types(p), ['cliCheck'])
  p.store.get('account:' + owner.id).credits.total = 21
  await req(p, 'ok')
  assert.equal((await done(p,3))[0].accountId, owner.id)
  assert.deepEqual(p.sent.map(x => x.uid), [owner.uid])
})

test('official login lost or changed after a successful turn never sends data or renews, replays or pauses the account', async () => {
  const p = await fixture()
  await configure(p, owner.id)
  await req(p, 'one')
  await done(p)
  const messages = [user('private-question-one'), assistant('保密🙂'), user('private-follow-up')]
  p.native.uid = peer.uid
  const wrong = await req(p, 'two', { messages })
  assert.equal(wrong.status, 401)
  assert.equal(JSON.parse(wrong.body).error.code, 'windows_cli_mismatch')
  p.native.uid = ''
  const missing = await req(p, 'three', { messages })
  assert.equal(JSON.parse(missing.body).error.code, 'windows_cli_login')
  const rows = await done(p, 3)
  assert.ok(rows.every(row => row.accountId === owner.id && row.routing.attempts.length === 1))
  assert.equal(p.sent.length, 1)
  assert.doesNotMatch(JSON.stringify([p.nativeSent, rows, p.posted, p.logs, wrong, missing]), /private-follow-up|private-upstream/)
  assert.equal(p.requests.length, 0)
  assert.deepEqual(p.store.get('account:' + owner.id), owner)
  p.native.uid = owner.uid
  await req(p, 'again', { messages })
  await done(p, 4)
  assert.equal(p.sent.length, 2)
  assert.equal(p.active.size, 0)
})

test('plugin login replacement while the CLI opens cancels before commit, even when uid is unchanged', async () => {
  const p = await fixture()
  await configure(p, owner.id)
  p.native.prepare = () => { p.store.get('account:owner').loginAt++ }
  const answer = await req(p, 'stale')
  assert.equal(answer.status, 409)
  assert.equal(JSON.parse(answer.body).error.code, 'windows_cli_changed')
  assert.equal(p.active.size, 0)
  assert.deepEqual(types(p), ['cliCheck', 'cliOpen', 'cliCancel'])
  assert.equal(p.requests.length, 0)
  assert.equal((await snapshot(p)).accounts[0].windowsCLI.status, 'changed')
})

test('rejects ambiguous, missing, international, enterprise and API key identities before a check', async () => {
  const rows = [owner, { ...peer, uid: owner.uid }, ...[{ site: 'workbuddy-ai' }, { enterpriseId: 'team' }, { uid: '' }, { source: 'key' }, { expired: true }].map((patch, i) => ({ ...peer, id: 'other-' + i, ...patch }))]
  const p = await fixture({ accounts: rows })
  for (const a of rows) assert.equal((await configure(p, a.id)).type, 'error')
  assert.deepEqual(types(p), [])
  assert.equal(p.store.has(grantKey), false)
})

test('only the original loopback China chat endpoint can use a grant, including with a LAN key or forged forwarding headers', async () => {
  const p = await fixture({ accounts: [owner] })
  await configure(p, owner.id)
  const apiKey = p.store.get('prefs').access.key
  const headers = { authorization: 'Bearer ' + apiKey }
  const cases = [
    { path: '/v1/chat/completions' }, { from: '' }, { from: '192.168.1.15', headers },
    { path: '/workbuddy/v1/cn/chat/completions', headers }, { path: '/u/v1/cn/chat/completions', headers },
    { headers: { ...headers, 'x-wb-relay-secret': 'secret-relay-token', 'x-real-ip': '192.168.1.9' } },
    { from: '10.1.2.3', headers: { ...headers, 'x-wb-relay-secret': 'secret-relay-token', 'x-real-ip': '127.0.0.1' } },
  ]
  for (const [i, event] of cases.entries()) {
    const res = await req(p, 'original' + i, {}, event)
    assert.equal(res.status, 200)
    await done(p, i + 1)
  }
  assert.equal(p.requests.filter(x => x.open).length, cases.length)
  assert.deepEqual(types(p), ['cliCheck'])
  const denied = await req(p, 'unauthorized', {}, { from: '10.1.2.3' })
  assert.equal(denied.status, 401)
  assert.deepEqual(types(p), ['cliCheck'])
})

test('does not fetch images, execute tools, downgrade generation controls or accept launch parameters', async () => {
  const p = await fixture({ accounts: [owner] })
  await configure(p, owner.id)
  const invalid = [
    { tools: [{ type: 'function' }] }, { tool_choice: 'auto' }, { functions: [{}] },
    { messages: [user([{ type: 'image_url', image_url: { url: 'https://example.invalid/image' } }])] },
    { messages: [assistant('text'), { role: 'tool', content: 'result' }, user('ok')] },
    { messages: [{ ...assistant(''), tool_calls: [{}] }, user('ok')] },
    { messages: [user([{ type: 'text', text: 'ok' }, { type: 'file' }])] },
    { messages: [assistant('ended')] }, { max_tokens: 1 }, { temperature: 0 }, { n: 2 },
    { command: '/run', path: 'arbitrary', env: { NODE_OPTIONS: 'unsafe' } }, { model: '--version' },
  ]
  for (const [i, patch] of invalid.entries()) {
    const res = await req(p, 'unsupported' + i, patch)
    assert.equal(res.status, 400, JSON.stringify(patch))
    assert.match(JSON.parse(res.body).error.code, /^windows_cli_/)
  }
  assert.deepEqual(types(p), ['cliCheck'])
  assert.deepEqual(p.requests, [])
  const direct = await req(p, 'tools', invalid[0], { path: '/v1/chat/completions' })
  assert.equal(direct.status, 200)
  assert.equal(types(p).length, 1)
})

test('large chunks preserve supplementary characters and same-id conversations never overlap on one login', async () => {
  const p = await fixture({ accounts: [owner], timeoutCap: 3000 })
  await configure(p, owner.id)
  p.native.answer = history => [{ text: 'answer-' + history.at(-1).content.slice(-1) }, end]
  const first = user('共同首句')
  const histories = ['A','B'].map(letter => [first, assistant(letter), user('🙂'.repeat(290000) + letter)])
  let release
  p.native.prepare = () => new Promise(resolve => { release = resolve })
  const send = i => req(p, 'concurrent' + i, { messages: histories[i], stream: false, conversation_id: 'same' })
  const firstRequest = send(0)
  await p.waitFor(() => release)
  assert.equal((await send(1)).status, 503)
  assert.equal(p.active.size, 1)
  p.native.prepare = null
  release()
  assert.equal((await firstRequest).status, 200)
  await done(p, 2)
  assert.equal((await send(1)).status, 200)
  await done(p, 3)
  assert.ok(p.sent[0].key !== p.sent[1].key)
  for (const [i, history] of histories.entries()) {
    const entry = p.sent.find(e => e.history[1].content === history[1].content)
    assert.ok(JSON.stringify(entry.history) === JSON.stringify(history))
    assert.equal(JSON.parse(output(p, 'concurrent' + i)).choices[0].message.content, 'answer-' + history[1].content)
  }
  assert.ok(types(p).includes('cliPart'))
  for (const frame of p.nativeSent.filter(x => x.data)) {
    assert.ok(Buffer.byteLength(JSON.stringify(frame)) < 1024 * 1024)
    assert.ok(frame.data.isWellFormed())
  }
  assert.equal(p.active.size, 0)
})

test('a failed CLI stream has no success terminator, no accounting and no direct retry', async () => {
  const p = await fixture()
  await configure(p, owner.id)
  p.native.answer = () => [{ text: 'private-start' }, { code: 'incomplete', detail: 'private-upstream' }]
  const res = await req(p, 'bad', { stream: true })
  assert.equal(res.status, 200)
  const [row] = await done(p)
  assert.equal(row.status, 200)
  assert.equal(row.state, 'failed')
  assert.match(output(p, 'bad'), /"error"/)
  assert.doesNotMatch(output(p, 'bad'), /\[DONE\]|"finish_reason":"stop"|private-upstream/)
  assert.doesNotMatch(JSON.stringify([row, p.logs, p.posted]), /private-start|private-upstream|private-question/)
  assert.equal((await snapshot(p)).creditUsage.total, 0)
  assert.equal(p.requests.length, 0)
  assert.equal(p.active.size, 0)
})

test('the first CLI read can fail before JSON or SSE headers without a direct replay', async () => {
  const p = await fixture()
  await configure(p, owner.id)
  const cases = [
    ['tools', 502, 'activity'], ['denied', 403, 'denied'], ['model', 502, 'model_changed'],
    ['login', 401, 'login'], ['protocol', 502, 'protocol'], ['incomplete', 502, 'incomplete'],
  ]
  for (const [code, status, label] of cases) {
    p.native.answer = () => [{ code, detail: 'private-upstream' }]
    for (const stream of [true, false]) {
      const res = await req(p, label + stream, { stream })
      assert.equal(res.status, status)
      assert.equal(res.headers['content-type'], 'application/json')
      assert.ok(!res.more)
      assert.equal(JSON.parse(res.body).error.code, 'windows_cli_' + label)
      assert.doesNotMatch(res.body, /private-upstream|private-question/)
    }
  }
  const rows = await done(p, cases.length * 2)
  assert.equal(p.sent.length, cases.length * 2)
  assert.ok(rows.every(r => r.accountId === owner.id && r.status !== 200 && r.state === 'failed' && r.routing.attempts.length === 1))
  assert.doesNotMatch(JSON.stringify([rows, p.logs, p.posted]), /private-upstream|private-question/)
  assert.equal(p.writes.length + p.finishes.length + p.requests.length + p.active.size, 0)
  assert.equal((await snapshot(p)).creditUsage.total, 0)
})

test('JSON failure after partial text returns the quota status and only affects later selection', async () => {
  const p = await fixture()
  await configure(p, owner.id)
  p.native.answer = () => [{ text: 'private-start' }, { code: 'quota', detail: 'private-upstream' }]
  const answer = await req(p, 'quota', { stream: false })
  const [row] = await done(p)
  assert.equal(answer.status, 429)
  assert.equal(row.status, 429)
  assert.equal(row.routing.attempts[0].reason, 'model-quota')
  assert.match(JSON.parse(answer.body).error.message, /额度/)
  assert.doesNotMatch(answer.body, /private-start|private-upstream/)
  assert.equal(output(p, 'quota'), '')
  assert.deepEqual(p.requests, [])
  await req(p, 'new')
  const [next] = await done(p, 2)
  assert.equal(next.accountId, peer.id)
  assert.equal(next.routing.skips[0].reason, 'model-quota')
  assert.equal(p.sent.length, 1)
})

test('the shared header deadline transfers a pending read to the pump exactly once', async () => {
  for (const stream of [true, false]) {
    const p = await fixture({ timeoutCap: 1500, instrument: code => code.replace('const WB_FORWARD_DEADLINE = 25000', 'const WB_FORWARD_DEADLINE = 75') })
    await configure(p, owner.id)
    let release
    p.native.read = entry => new Promise(resolve => { release = () => resolve(entry.parts.shift()) })
    const answer = await req(p, 'slow', { stream })
    assert.equal(answer.status, 200)
    assert.equal(answer.more, true)
    assert.equal(types(p).filter(t => t === 'cliRead').length, 1)
    assert.equal(p.writes.length, 0)
    p.native.read = null
    release()
    const [row] = await done(p)
    assert.equal(row.state, 'done')
    assert.equal(p.sent.length, 1)
    assert.equal(types(p).filter(t => t === 'cliRead').length, 3)
    const text = output(p, 'slow')
    if (stream) assert.equal(text.split('[DONE]').length, 2)
    else assert.equal(JSON.parse(text).choices[0].message.content, '保密🙂')
    assert.equal((await snapshot(p)).creditUsage.total, 0.25)
  }
})

test('late permission denial interrupts SSE without a success terminator or credit', async () => {
  const p = await fixture()
  await configure(p, owner.id)
  p.native.answer = () => [{ text: 'partial' }, { code: 'denied', detail: 'private-upstream' }]
  const res = await req(p, 'deny', { stream: true })
  assert.equal(res.status, 200)
  const [row] = await done(p)
  assert.equal(row.status, 200)
  assert.equal(row.state, 'failed')
  const body = output(p, 'deny')
  assert.match(body, /windows_cli_denied/)
  assert.doesNotMatch(body, /\[DONE\]|private-upstream|"finish_reason":"stop"/)
  assert.equal((await snapshot(p)).creditUsage.total, 0)
  assert.equal(p.requests.length, 0)
})

test('expired header deadline cancels a pending open and will not send a delayed prompt', async () => {
  const p = await fixture({ timeoutCap: 60 })
  await configure(p, owner.id)
  let release
  p.native.prepare = () => new Promise(resolve => { release = resolve })
  const pending = req(p, 'deadline')
  await p.waitFor(() => release)
  const res = await pending
  assert.equal(res.status, 504)
  release()
  const [row] = await done(p)
  await p.settle()
  assert.equal(row.state, 'failed')
  assert.equal(p.active.size, 0)
  assert.deepEqual(types(p), ['cliCheck','cliOpen','cliCancel'])
  assert.equal(p.sent.length + p.writes.length + p.requests.length, 0)
})

test('stopping an in-flight grant invalidates late CLI output and frees the smart routing slot', async () => {
  const p = await fixture({ accounts: [owner] })
  await configure(p, owner.id)
  let release
  p.native.read = () => new Promise(resolve => { release = resolve })
  const pending = req(p, 'cancel')
  await p.waitFor(() => release)
  await configure(p, owner.id, false)
  release({ text: 'private-late' })
  assert.equal((await pending).status, 502)
  const [row] = await done(p)
  assert.equal(row.state, 'failed')
  assert.doesNotMatch(output(p, 'cancel'), /private-late|\[DONE\]/)
  assert.equal(p.active.size, 0)
  assert.equal(types(p).filter(t => t === 'cliCancel').length, 1)
  await req(p, 'ordinary')
  assert.equal((await done(p, 2))[0].localCLI, undefined)
  assert.equal(p.requests.filter(x => x.open).length, 1)
})

test('disabling after the first read and before the pump prevents delivery of prefetched text', async () => {
  const p = await fixture({ accounts: [owner] })
  await configure(p, owner.id)
  p.native.answer = () => [{ text: 'private-buffered' }, end]
  const answer = await req(p, 'buffered', { stream: true })
  assert.equal(answer.status, 200)
  assert.equal(p.writes.length, 0)
  await configure(p, owner.id, false)
  const [row] = await done(p)
  assert.equal(row.state, 'failed')
  assert.doesNotMatch(output(p, 'buffered'), /private-buffered|\[DONE\]/)
  assert.equal(types(p).filter(t => t === 'cliRead').length, 1)
  assert.equal(p.active.size, 0)
})

test('a downstream disconnect stops the child and never exposes the write error', async () => {
  const p = await fixture({ write() { throw Error('private-write') } })
  await configure(p, owner.id)
  await req(p, 'dropped')
  const [row] = await done(p)
  assert.equal(row.state, 'failed')
  assert.equal(p.active.size, 0)
  assert.equal(p.finishes.length, 0)
  assert.equal(p.sent.length, 1)
  assert.doesNotMatch(JSON.stringify([row, p.logs, p.posted]), /private-write/)
  assert.equal((await snapshot(p)).creditUsage.total, 0)
})

test('a grant survives reload but login checks never do, and removal clears it', async () => {
  const p = await fixture()
  await configure(p, owner.id)
  const restarted = await fixture({ storage: Object.fromEntries(p.store) })
  assert.equal((await snapshot(restarted)).accounts[0].windowsCLI.enabled, true)
  assert.deepEqual(types(restarted), [])
  restarted.native.uid = peer.uid
  assert.equal((await req(restarted, 'reloaded')).status, 401)
  assert.equal(restarted.sent.length, 0)
  await restarted.sendFromPanel({ type: 'account.remove', id: owner.id })
  assert.equal(restarted.store.has(grantKey), false)
})

const cliOnly = { headers: { 'X-WorkBuddy-CLI-Only': '1' } }
const firstCliTurn = { conversation_id: 'fixture-isolated-chat', messages: [user('fixture-text')] }
const nextCliTurn = { ...firstCliTurn, messages: [...firstCliTurn.messages, assistant('reply'), user('follow-up')] }
const assertConflict = answer => {
  assert.equal(answer.status, 409)
  assert.equal(JSON.parse(answer.body).error.code, 'windows_cli_required')
}

const start = letter => ({ conversation_id: 'private-conversation-' + letter, messages: [user('private-first-' + letter)] })
const follow = letter => ({ ...start(letter), messages: [...start(letter).messages, assistant('private-reply-' + letter), user('continue')] })
async function pair(options = {}) {
  const p = await fixture({ timeoutCap: 2000, ...options })
  await configure(p, owner.id)
  const login = await signIn(p, peer.id)
  assert.equal(login.type, 'snapshot')
  assert.equal(login.data.accounts.find(a => a.id === peer.id).windowsCLI.independent, true)
  assert.equal(p.native.profiles.size, 1)
  assert.equal(p.native.uid, owner.uid)
  return p
}

test('a second browser authorization must match the card, cannot reuse the default, and can be revoked independently', async () => {
  const p = await fixture()
  await configure(p, owner.id)
  const legacy = structuredClone(p.store.get(grantKey))
  p.native.login = () => owner.uid
  assert.equal((await signIn(p, peer.id)).cliCode, 'mismatch')
  assert.deepEqual(p.store.get(grantKey), legacy)
  assert.equal(p.native.profiles.size, 0)
  const restored = await fixture({ storage: Object.fromEntries(p.store) })
  assert.deepEqual(types(restored), [])
  const linked = await signIn(restored, peer.id)
  assert.equal(linked.type, 'snapshot')
  assert.equal(linked.data.accounts[0].windowsCLI.enabled, true)
  const login = restored.nativeSent.find(f => f.type === 'cliLogin')
  assert.equal(login.profile, login.key)
  assert.match(login.profile, /^[a-f0-9]{32}$/)
  assert.notEqual(login.profile, legacy.revision)
  assert.equal((await signIn(restored, owner.id)).cliCode, 'bound')
  assert.deepEqual(types(restored), ['cliLogin'])
  await configure(restored, peer.id, false)
  assert.deepEqual(restored.store.get(grantKey), legacy)
  assert.equal(restored.native.profiles.size, 0)
  assert.deepEqual(types(restored), ['cliLogin', 'cliForget'])
  assert.equal((await req(restored, 'default-kept', {}, cliOnly)).status, 200)
  await done(restored)
  assert.equal(restored.sent[0].uid, owner.uid)
  assert.equal(restored.nativeSent.find(x => x.type === 'cliOpen').profile, undefined)
  assert.ok(!JSON.stringify([linked, restored.posted, restored.logs]).includes(login.profile))
  assert.doesNotMatch(JSON.stringify([p.posted, restored.posted, restored.logs]), /private-upstream|private-access|private-refresh|fixture-uid/)
})

for (const [name, event] of [['regular', {}], ['CLI-only', cliOnly]]) {
  test(name + ' concurrent first turns and interleaved follow-ups keep both UIDs and histories through restart', async () => {
    const p = await pair()
    let release
    const wait = new Promise(resolve => { release = resolve })
    p.native.prepare = () => wait
    p.native.answer = (history, uid) => [{ text: uid === owner.uid ? 'private-reply-A' : 'private-reply-B' }, end]
    p.store.delete('runstate') // Both first turns race to initialize a fresh installation.
    const a = req(p, 'first-a', { ...start('A'), stream: false }, event)
    const b = req(p, 'first-b', start('B'), event)
    await p.waitFor(() => p.active.size === 2)
    const opens = p.nativeSent.filter(x => x.type === 'cliOpen')
    assert.deepEqual(opens.map(x => x.uid), [owner.uid, peer.uid])
    assert.equal(opens[0].profile, undefined)
    assert.equal(p.native.profiles.get(opens[1].profile), peer.uid)
    assert.equal((await req(p, 'busy', start('C'), event)).status, 503)
    assert.equal(p.sent.length, 0)
    release()
    assert.deepEqual((await Promise.all([a, b])).map(r => r.status), [200, 200])
    await done(p, 3)
    assert.equal(JSON.parse(output(p, 'first-a')).choices[0].message.content, 'private-reply-A')
    assert.match(output(p, 'first-b'), /private-reply-B/)
    assert.match(output(p, 'first-b'), /\[DONE\]/)
    assert.equal((await req(p, 'second-b', follow('B'), event)).status, 200)
    await done(p, 4)
    assert.equal((await req(p, 'second-a', follow('A'), event)).status, 200)
    const interleaved = await done(p, 5)
    assert.deepEqual(interleaved.slice(0, 2).map(r => r.routing.reason), ['same-session', 'same-session'])
    assert.deepEqual(p.sent.slice(-2).map(x => [x.uid, x.history]), [[peer.uid, follow('B').messages], [owner.uid, follow('A').messages]])
    assert.equal((await snapshot(p)).creditUsage.total, 1)
    const reset = await fixture({ storage: Object.fromEntries(p.store), profiles: p.native.profiles })
    assert.deepEqual(types(reset), [])
    const again = { ...follow('B'), messages: [...follow('B').messages, assistant('more'), user('again')] }
    assert.equal((await req(reset, 'third-b', again, event)).status, 200)
    const rows = await done(reset, 6)
    assert.equal(rows[0].routing.reason, 'same-session')
    assert.equal(reset.sent[0].uid, peer.uid)
    assert.deepEqual(reset.sent[0].history, again.messages)
    assert.equal(reset.nativeSent.find(x => x.type === 'cliOpen').profile, opens[1].profile)
    assert.equal(p.requests.length + reset.requests.length, 0)
    assert.doesNotMatch(JSON.stringify([rows, p.posted, p.logs, p.store.get('windows-cli-affinity')]), /private-|fixture-uid|conversation_id/)
    assert.doesNotMatch(JSON.stringify(p.nativeSent), /private-access|private-refresh|private-conversation/)
  })
}

test('ordinary local chat with a trailing slash still uses the selected independent login', async () => {
  const p = await pair({ routing: { mode: 'manual', manual: { workbuddy: peer.id } } })
  const ordinary = { path: '/v1/cn/chat/completions/' }
  assert.equal((await req(p, 'ordinary-slash', start('B'), ordinary)).status, 200)
  await done(p)
  p.store.get('prefs').routing = { mode: 'smart' }
  assert.equal((await req(p, 'ordinary-slash-next', follow('B'))).status, 200)
  assert.equal((await done(p, 2))[0].routing.reason, 'same-session')
  assert.deepEqual(p.sent.map(x => x.uid), [peer.uid, peer.uid])
  assert.equal(p.requests.length, 0)
})

test('a continuation cannot switch UIDs by adding or dropping the optional CLI-only header', async () => {
  for (const [initial, next] of [[cliOnly, {}], [{}, cliOnly]]) {
    const p = await pair({ routing: { mode: 'manual', manual: { workbuddy: peer.id } } })
    assert.equal((await req(p, 'first', start('B'), initial)).status, 200)
    await done(p)
    p.store.get('prefs').routing = { mode: 'order' }
    assert.equal((await req(p, 'continued', follow('B'), next)).status, 200)
    assert.equal((await done(p, 2))[0].routing.reason, 'same-session')
    assert.deepEqual(p.sent.map(x => x.uid), [peer.uid, peer.uid])
    assert.equal(p.requests.length, 0)
  }
})

test('a changed default login never transfers its history, even if the other login is still available', async () => {
  for (const event of [cliOnly, {}]) {
    const p = await pair()
    await req(p, 'first', start('A'), event)
    await done(p)
    p.native.uid = peer.uid
    const wrong = await req(p, 'wrong', follow('A'), event)
    assert.equal(wrong.status, 401)
    assert.equal(p.sent.length, 1)
    assert.equal((await req(p, 'other', start('B'), event)).status, 200)
    const [other] = await done(p, 3)
    assert.equal(other.routing.candidates, 1)
    assert.equal(other.routing.skips[0].reason, 'cli-login')
    assert.equal((await req(p, 'other-follow', follow('B'), event)).status, 200)
    await done(p, 4)
    p.store.get('account:owner').expired = true
    assertConflict(await req(p, 'blocked', follow('A'), event))
    await configure(p, owner.id, false)
    assertConflict(await req(p, 'disabled', follow('A'), event))
    assert.deepEqual(p.sent.map(x => x.uid), [owner.uid, peer.uid, peer.uid])
    assert.equal(p.requests.length, 0)
    const rows = await done(p, 6)
    assert.equal(rows.find(r => r.status === 401).routing.attempts.length, 1)
    assert.equal(p.native.profiles.size, 1)
  }
})

test('a new manual choice or balance below the reserve during CLI initialization stops before submission', async () => {
  for (const change of ['manual', 'balance']) {
    const p = await pair()
    p.native.prepare = () => {
      if (change === 'manual') p.store.get('prefs').routing = { mode: 'manual', manual: { workbuddy: peer.id } }
      else p.store.get('account:owner').credits = { total: 19 }
    }
    assert.equal((await req(p, 'initial', start('A'), cliOnly)).status, change === 'manual' ? 409 : 429)
    assert.equal(p.sent.length + p.active.size + p.requests.length, 0)
    p.native.prepare = null
    assert.equal((await req(p, 'eligible', start('B'), cliOnly)).status, 200)
    assert.equal((await done(p, 2))[0].accountId, peer.id)
    assert.deepEqual(p.sent.map(x => x.uid), [peer.uid])
  }
})

test('only a delivered response owns a continuation, but a submitted turn cannot be replayed under a new grant', async () => {
  const p = await pair()
  p.native.answer = () => [{ text: 'partial' }, { code: 'quota' }]
  assert.equal((await req(p, 'refused', { ...start('A'), stream: false }, cliOnly)).status, 429)
  await done(p)
  assert.equal((await req(p, 'retry', start('A'), cliOnly)).status, 429)
  assert.equal(p.sent.length, 1)
  p.native.answer = () => [{ text: 'next' }, end]
  assert.equal((await req(p, 'different-turn', { ...start('A'), messages: [user('different')] }, cliOnly)).status, 200)
  assert.equal((await done(p, 3))[0].accountId, peer.id)
  p.store.get('prefs').routing = { mode: 'manual', manual: { workbuddy: owner.id } }
  assertConflict(await req(p, 'manual-conflict', follow('A'), cliOnly))
  p.store.get('prefs').routing = { mode: 'smart' }
  await configure(p, peer.id, false)
  await signIn(p, peer.id)
  assertConflict(await req(p, 'new-grant', follow('A'), cliOnly))
  assert.deepEqual(p.sent.map(x => x.uid), [owner.uid, peer.uid])
  assert.equal(p.requests.length, 0)
})

test('a late private login approval after cancellation or account replacement cannot create a grant', async () => {
  for (const cancel of [true, false]) {
    const p = await fixture({ timeoutCap: 1500 })
    await configure(p, owner.id)
    const previous = structuredClone(p.store.get(grantKey))
    let approve
    p.native.login = () => new Promise(resolve => { approve = resolve })
    const attempt = p.emit('ui.message', { view: 'panel', frame: 'login', message: { type: 'account.windowsCLI', id: peer.id, independent: true, enabled: true } })
    await p.waitFor(() => approve)
    assert.equal((await snapshot(p)).accounts[1].windowsCLI.pending, true)
    if (cancel) await configure(p, peer.id, false)
    else p.store.get('account:peer').loginAt++
    approve(peer.uid)
    await attempt
    await p.waitFor(() => types(p).includes('cliForget'))
    assert.equal(p.native.profiles.size, 0)
    assert.deepEqual(p.store.get(grantKey), previous)
    assert.equal((await req(p, 'other', {}, cliOnly)).status, 200)
    assert.equal((await done(p))[0].accountId, owner.id)
  }
})

test('a private profile cannot fall back to the default or a companion that ignores the selected profile', async () => {
  const p = await pair({ routing: { mode: 'manual', manual: { workbuddy: peer.id } } })
  const [profile] = p.native.profiles.keys()
  p.native.uid = peer.uid
  p.native.profiles.delete(profile)
  assert.equal((await req(p, 'no-profile', {}, cliOnly)).status, 401)
  p.native.profiles.set(profile, owner.uid)
  assert.equal((await req(p, 'changed-user', {}, cliOnly)).status, 401)
  p.native.profiles.set(profile, peer.uid)
  p.native.oldCompanion = true
  assert.equal((await req(p, 'old-companion', {}, cliOnly)).status, 502)
  assert.equal(p.sent.length + p.requests.length, 0)
  p.native.cleanupError = true
  assert.equal((await configure(p, peer.id, false)).cliCode, 'cleanup')
  const restored = await fixture({ storage: Object.fromEntries(p.store), profiles: p.native.profiles })
  const revoked = (await snapshot(restored)).accounts[1].windowsCLI
  assert.equal(revoked.enabled, false)
  assert.equal(revoked.status, 'cleanup')
  assertConflict(await req(restored, 'pending-cleanup', {}, cliOnly))
  await restored.sendFromPanel({ type: 'account.remove', id: peer.id })
  assert.equal(restored.native.profiles.size, 0)
  assert.equal(restored.store.get(grantKey).id, owner.id)
})

test('two separate browser logins work without a default login and do not share renewal or cancellation', async () => {
  const p = await fixture({ timeoutCap: 2000 })
  p.native.uid = ''
  const approvals = [owner.uid, peer.uid]
  p.native.login = () => approvals.shift()
  const results = await Promise.all([signIn(p, owner.id), signIn(p, peer.id)])
  assert.ok(results.every(r => r.type === 'snapshot'))
  assert.equal(p.native.profiles.size, 2)
  const approvalsBefore = [...p.native.profiles]
  let finishA
  p.native.read = entry => entry.uid === owner.uid ? new Promise(resolve => { finishA = resolve }) : entry.parts.shift()
  const a = req(p, 'waiting', start('A'), cliOnly)
  await p.waitFor(() => finishA)
  assert.equal((await req(p, 'unrelated', start('B'), cliOnly)).status, 200)
  await p.waitFor(() => p.finishes.some(x => x.handle === 'unrelated'))
  await configure(p, owner.id, false)
  finishA({ text: 'private-late' })
  assert.equal((await a).status, 502)
  await done(p, 2)
  assert.equal((await req(p, 'next', follow('B'), cliOnly)).status, 200)
  await done(p, 3)
  assert.deepEqual([...p.native.profiles], approvalsBefore.filter(([, uid]) => uid === peer.uid))
  assert.deepEqual(p.sent.map(x => x.uid), [owner.uid, peer.uid, peer.uid])
  assert.doesNotMatch(output(p, 'waiting'), /private-late/)
  assert.equal((await snapshot(p)).creditUsage.total, 0.5)
})

test('browser OAuth renewal coalesces per account, a revoked A cannot cancel B or send browser credentials to the CLI', async () => {
  const calls = [], pending = new Map()
  const p = await pair({
    instrument: code => code + '\nexports.renew = a => wbEnsureFresh(a, { force: true })',
    fetch: async (url, init) => {
      if (!url.endsWith('/auth/token/refresh')) return apiResponse({})
      const id = [owner, peer].find(a => a.refresh === init.headers['X-Refresh-Token'])?.id
      calls.push(id)
      return new Promise(resolve => pending.set(id, resolve))
    },
  })
  const renewing = Promise.allSettled([owner, owner, peer, peer].map(a => p.exports.renew(a)))
  await p.waitFor(() => pending.size === 2)
  assert.deepEqual(calls.sort(), [owner.id, peer.id])
  pending.get(peer.id)(apiResponse({ accessToken: 'rotated-b', refreshToken: 'rotated-b-next', expiresIn: 3600 }))
  await p.waitFor(() => p.store.get('account:peer').access === 'rotated-b')
  pending.get(owner.id)({ status: 401, headers: {}, body: JSON.stringify({ code: 12153, msg: 'refresh token revoked' }) })
  assert.deepEqual((await renewing).map(x => x.status), ['rejected', 'rejected', 'fulfilled', 'fulfilled'])
  assert.equal(p.store.get('account:owner').expired, true)
  assert.equal(p.store.get('account:peer').refresh, 'rotated-b-next')
  assert.equal((await req(p, 'after-renewal', start('B'), cliOnly)).status, 200)
  assert.equal((await done(p))[0].accountId, peer.id)
  assert.equal(calls.length, 2)
  assert.doesNotMatch(JSON.stringify([p.nativeSent, p.posted, p.logs, p.notifications]), /rotated-b|private-access|private-refresh/)
})

test('CLI-only smart first turn selects the verified account before a preferred peer', async () => {
  const p = await fixture({ accounts: [peer, owner] })
  await configure(p, owner.id)
  assert.equal((await req(p, 'ordinary')).status, 200)
  assert.equal((await done(p))[0].accountId, peer.id)
  const before = p.requests.length
  const res = await req(p, 'fresh', { stream: false }, cliOnly)
  const [row] = await done(p, 2)
  assert.equal(res.status, 200, JSON.stringify({ status: res.status, code: res.body && JSON.parse(res.body).error?.code,
    stage: row.stage, reason: row.routing.reason, attempts: row.routing.attempts.length, sends: p.sent.length }))
  assert.equal(row.accountId, owner.id)
  assert.equal(row.routing.candidates, 1)
  assert.equal(row.routing.attempts.length, 1)
  assert.deepEqual(p.sent.map(turn => turn.uid), [owner.uid])
  assert.equal(p.requests.length, before)
})

test('CLI-only keeps private turn and session affinity without seeding ordinary smart routing or speed', async () => {
  const p = await fixture({ accounts: [peer, owner] })
  await configure(p, owner.id)
  const before = structuredClone(p.store.get('prefs'))
  for (const [id, params] of [['first', firstCliTurn], ['retry', firstCliTurn], ['next', nextCliTurn]]) {
    assert.equal((await req(p, id, params, cliOnly)).status, 200)
    await done(p, p.sent.length)
  }
  const rows = await done(p, 3)
  assert.deepEqual(rows.map(row => row.routing.reason), ['same-session', 'same-turn', 'cli-only'])
  assert.ok(rows.every(row => row.cliOnly && row.accountId === owner.id && row.localCLI && row.state === 'done'))
  assert.equal(p.store.get('routing-state')?.speed?.[owner.id + '|' + model], undefined)
  assert.deepEqual(p.store.get('prefs'), before)
  assert.equal((await snapshot(p)).creditUsage.total, 0.75)
  assert.ok(!JSON.stringify(rows).includes(p.store.get(grantKey).revision))
  assert.doesNotMatch(JSON.stringify(rows), /fixture-text|fixture-isolated-chat|fixture-uid/)
  const restored = await fixture({ storage: Object.fromEntries(p.store) })
  await req(restored, 'normal-new')
  assert.equal((await done(restored, 4))[0].accountId, peer.id)
  assert.deepEqual(types(restored), [])
  await req(p, 'normal', firstCliTurn)
  assert.equal((await done(p, 4))[0].accountId, peer.id)
  assert.deepEqual(p.sent.map(s => s.uid), [owner.uid, owner.uid, owner.uid])
  // An ordinary claim on another account wins over a prior CLI-only success.
  assertConflict(await req(p, 'mixed-retry', firstCliTurn, cliOnly))
  assertConflict(await req(p, 'mixed-next', nextCliTurn, cliOnly))
  assert.equal(p.sent.length, 3)
  assert.equal(p.requests.filter(r => r.open).length, 1)
})

test('a CLI-only header cannot take a peer retry or delivered continuation even after a policy change', async () => {
  const p = await fixture({ accounts: [peer, owner] })
  await configure(p, owner.id)
  await req(p, 'ordinary', firstCliTurn)
  assert.equal((await done(p))[0].accountId, peer.id)
  p.store.get('prefs').routing = { mode: 'order', accounts: { peer: { enabled: false } } }
  const calls = p.requests.length
  assertConflict(await req(p, 'retry', firstCliTurn, cliOnly))
  assertConflict(await req(p, 'next', nextCliTurn, cliOnly))
  const conflicts = (await done(p, 3)).slice(0, 2)
  assert.ok(conflicts.every(r => !r.routing.attempts.length && r.stage === 'route'))
  assert.deepEqual(types(p), ['cliCheck'])
  assert.equal(p.requests.length, calls)
  p.store.get('prefs').routing = { mode: 'smart' }
  await req(p, 'ordinary-again', nextCliTurn)
  assert.equal((await done(p, 4))[0].routing.reason, 'same-session')
  assert.equal(p.requests.filter(r => r.open).at(-1).init.headers['X-User-Id'], peer.uid)
})

test('a failed ordinary same-turn attempt is protected independently of session success', async () => {
  const p = await fixture({ accounts: [peer, owner], open: async () => { throw Error('fixture transport') } })
  await configure(p, owner.id)
  assert.equal((await req(p, 'attempt', firstCliTurn)).status, 502)
  assertConflict(await req(p, 'retry', firstCliTurn, cliOnly))
  assert.equal(p.requests.filter(r => r.open).length, 1)
  assert.deepEqual(types(p), ['cliCheck'])
  p.clock.now += 31 * 60000
  assert.equal((await req(p, 'after-expiry', firstCliTurn, cliOnly)).status, 200)
  assert.equal((await done(p, 3))[0].accountId, owner.id)
})

test('ordinary cursor positions and busy counts are independent of CLI-only requests', async () => {
  const instrument = code => code + '\nmodule.exports.routeState = () => JSON.stringify([wbRouteData?.cursors || {}, [...wbRouteTurns], [...wbChatSessions], wbChatActive.size, [...wbChatHealth]])'
  for (const mode of ['smart', 'rotate', 'weight', 'drain', 'pace-drain', 'fast']) {
    const p = await fixture({ accounts: [peer, owner], routing: { mode }, instrument })
    await configure(p, owner.id)
    const initial = p.exports.routeState()
    let release
    p.native.prepare = () => new Promise(resolve => { release = resolve })
    const pending = req(p, 'restricted', {}, cliOnly)
    await p.waitFor(() => release)
    assert.equal(p.exports.routeState(), initial, mode + ' pending')
    release()
    assert.equal((await pending).status, 200)
    await done(p)
    assert.equal(p.exports.routeState(), initial, mode + ' after delivery')
    p.native.prepare = null
    await req(p, 'ordinary')
    assert.equal((await done(p, 2))[0].accountId, peer.id, mode)
    const advanced = p.exports.routeState()
    await req(p, 'restricted-2', {}, cliOnly)
    await done(p, 3)
    assert.equal(p.exports.routeState(), advanced, mode + ' existing cursor')
  }
})

test('a pending ordinary conversation blocks a cross-account continuation until its outcome is known', async () => {
  let release
  const p = await fixture({ accounts: [peer, owner], timeoutCap: 1000, read: async () => new Promise(resolve => { release = resolve }) })
  await configure(p, owner.id)
  assert.equal((await req(p, 'pending-normal', firstCliTurn)).status, 200)
  await p.waitFor(() => release)
  assertConflict(await req(p, 'next', nextCliTurn, cliOnly))
  assert.deepEqual(types(p), ['cliCheck'])
  release({ data: '', done: true })
  await done(p, 2)
  assert.equal((await req(p, 'new', {}, cliOnly)).status, 200)
  await done(p, 3)
})

test('an ordinary peer claiming the same turn during CLI initialization prevents the CLI send', async () => {
  const p = await fixture({ accounts: [peer, owner] })
  await configure(p, owner.id)
  let release
  p.native.prepare = () => new Promise(resolve => { release = resolve })
  const pending = req(p, 'pending', firstCliTurn, cliOnly)
  await p.waitFor(() => release)
  assert.equal((await req(p, 'ordinary', firstCliTurn)).status, 200)
  release()
  assertConflict(await pending)
  await done(p, 2)
  assert.deepEqual(types(p), ['cliCheck', 'cliOpen', 'cliCancel'])
  assert.equal(p.sent.length, 0)
  assert.equal(p.active.size, 0)
})

test('CLI-only requests never override manual choice or fall through to a different account or transport', async () => {
  const event = cliOnly
  const p = await fixture({ routing: { mode: 'manual', manual: { workbuddy: peer.id } } })
  assert.equal((await req(p, 'no-grant', {}, event)).status, 409)
  await configure(p, owner.id)
  const other = await req(p, 'peer', {}, event)
  assert.equal(other.status, 409)
  assert.equal(JSON.parse(other.body).error.code, 'windows_cli_required')
  assert.equal(p.store.get('prefs').routing.manual.workbuddy, peer.id)
  assert.equal((await req(p, 'not-loopback', {}, { ...event, from: '' })).status, 409)
  assert.equal((await req(p, 'generic', {}, { ...event, path: '/v1/chat/completions' })).status, 409)
  assert.deepEqual(types(p), ['cliCheck'])
  p.store.get('prefs').routing.manual.workbuddy = owner.id
  assert.equal((await req(p, 'bound', {}, event)).status, 200)
  await done(p, 5)
  assert.deepEqual(p.sent.map(x => x.uid), [owner.uid])
  assert.deepEqual(p.requests, [])
})

test('CLI-only refuses wrong endpoints, nonlocal sources, proxy headers and ambiguous selectors', async () => {
  const p = await fixture({ accounts: [peer, owner] })
  await configure(p, owner.id)
  const headers = { ...cliOnly.headers, authorization: 'Bearer ' + p.store.get('prefs').access.key }
  for (const event of [
    { path: '/v1/intl/chat/completions' }, { path: '/v1/responses' }, { path: '/v1/cn/messages' },
    { path: '/workbuddy/v1/cn/chat/completions' }, { path: '/u/v1/cn/chat/completions' },
    { from: '10.0.1.2' }, { from: 'localhost' }, { from: '' }, { headers: { ...headers, 'x-forwarded-for': '127.0.0.1' } },
    { headers: { ...headers, 'x-real-ip': '127.0.0.1' } }, { headers: { ...headers, 'x-workbuddy-cli-only': '1' } },
    ...['', '0', 'true', peer.id, '1, 1', ['1']].map(value => ({ headers: { 'x-workbuddy-cli-only': value } })),
  ]) assertConflict(await req(p, 'blocked', {}, { headers, ...event }))
  assert.equal((await req(p, 'no-key', {}, { ...cliOnly, from: '10.0.1.2' })).status, 401)
  assert.equal((await req(p, 'injected', { accountId: peer.id }, cliOnly)).status, 400)
  assert.deepEqual(types(p), ['cliCheck'])
  assert.equal(p.requests.length, 0)
  const valid = { headers: { 'x-workbuddy-cli-only': '1' }, from: '::1', path: '/v1/cn/chat/completions/' }
  assert.equal((await req(p, 'blocked', { model: 'workbuddy:' + model }, valid)).status, 200)
  assert.deepEqual(p.sent.map(x => x.uid), [owner.uid])
  await p.waitFor(() => p.finishes.some(x => x.handle === 'blocked'))
})

test('CLI-only leaves no fallback when the grant account fails shared eligibility checks', async () => {
  const now = Date.now()
  for (const [reason, status] of [
    ['disabled', 503], ['balance-empty', 429], ['balance-reserve', 429], ['rate-limit', 429],
    ['model-quota', 429], ['model-quota-reserve', 429], ['authentication', 503],
    ['model-unavailable', 503], ['context-too-small', 503],
  ]) {
    const storage = storageWithAccounts([peer, structuredClone(owner)])
    const routing = { mode: 'smart' }
    const state = storage['routing-state'] = { catalogs: {}, blocks: {} }
    if (reason === 'disabled') routing.accounts = { owner: { enabled: false } }
    else if (reason.startsWith('balance-')) storage['account:owner'].credits = { total: reason === 'balance-empty' ? 0 : 19.9 }
    else if (reason === 'model-unavailable' || reason === 'context-too-small') {
      state.catalogs.owner = { at: now, identity: owner.identity, models: [{ id: reason === 'model-unavailable' ? 'other' : model, contextWindow: 1 }] }
    } else if (reason === 'model-quota-reserve') {
      const start = Math.floor((now + 28800000) / 86400000) * 86400000 - 28800000
      storage['quota-usage'] = { buckets: { ['owner|' + model + '|' + start + '|' + (start + 86400000)]: { tokens: 190000000, calls: 1, at: now } } }
    } else {
      state.blocks['owner|' + (reason === 'authentication' ? '*' : model)] = { reason, until: now + 120000, loginAt: owner.loginAt }
    }
    const p = await fixture({ storage, routing, now })
    await configure(p, owner.id)
    const res = await req(p, 'eligibility', {}, cliOnly)
    const [row] = await done(p)
    assert.equal(res.status, status, reason)
    if (reason === 'rate-limit') assert.equal(res.headers['retry-after'], '120')
    assert.equal(row.routing.candidates, 0)
    assert.deepEqual(row.routing.skips.map(s => s.reason), [reason])
    assert.equal(row.routing.attempts.length, 0)
    assert.deepEqual(types(p), ['cliCheck'])
    assert.equal(p.requests.length, 0)
  }
})

test('CLI-only validates a restored grant against the current login and unique UID, including at commit', async () => {
  const p = await fixture({ accounts: [peer, owner] })
  await configure(p, owner.id)
  const store = Object.fromEntries(p.store)
  for (const change of [
    s => { s[grantKey] = false }, s => { s[grantKey].uid = peer.uid }, s => { delete s[grantKey].revision },
    s => { s['account:owner'].expired = true }, s => { s['account:owner'].enterpriseId = 'group' },
    s => { s['account:owner'].loginAt++ }, s => { s['account:owner'].createdAt++ },
    s => { s['account:peer'].uid = owner.uid }, s => { s['account-index'] = [peer.id] },
  ]) {
    const storage = structuredClone(store)
    change(storage)
    const restarted = await fixture({ storage })
    assertConflict(await req(restarted, 'restored', {}, cliOnly))
    assert.deepEqual(types(restarted), [])
    assert.equal(restarted.requests.length, 0)
  }
  const current = await fixture({ storage: store })
  current.native.uid = peer.uid
  assert.equal((await req(current, 'changed', {}, cliOnly)).status, 401)
  current.native.uid = owner.uid
  current.native.prepare = () => { current.store.get(grantKey).revision = 'f'.repeat(32) }
  assert.equal((await req(current, 'changed', {}, cliOnly)).status, 409)
  assert.equal(current.active.size + current.sent.length + current.requests.length, 0)
  current.native.prepare = null
  assert.equal((await req(current, 'changed', {}, cliOnly)).status, 200)
  assert.equal((await done(current, 3))[0].routing.reason, 'cli-only')
  assert.deepEqual(current.sent.map(x => x.uid), [owner.uid])
})

test('CLI-only does not transfer a retry or a delivered conversation to a new binding', async () => {
  for (const next of [peer, owner]) {
    const p = await fixture({ accounts: [peer, owner] })
    await configure(p, owner.id)
    assert.equal((await req(p, 'initial', firstCliTurn, cliOnly)).status, 200)
    await done(p)
    await configure(p, owner.id, false)
    p.native.uid = next.uid
    await configure(p, next.id)
    const before = types(p)
    assertConflict(await req(p, 'retry', firstCliTurn, cliOnly))
    assertConflict(await req(p, 'continued', nextCliTurn, cliOnly))
    assertConflict(await req(p, 'id-only', { conversation_id: firstCliTurn.conversation_id }, cliOnly))
    assert.deepEqual(types(p), before)
    assert.equal((await req(p, 'new-session', {}, cliOnly)).status, 200)
    await done(p, 5)
    assert.deepEqual(p.sent.map(x => x.uid), [owner.uid, next.uid])
    assert.equal(p.requests.length, 0)
  }
})

test('a refused final write fails the CLI reply, while a close after delivered output keeps success', async () => {
  for (const refuse of [true,false]) {
    const p = await fixture({
      write() { if (refuse) return false },
      finish() { throw new Error('The handle is unknown') },
    })
    await configure(p, owner.id)
    p.native.answer = () => [{ text: "Sorry, I can't respond to this question." }, end]
    await req(p, 'tail', { stream: false })
    const [row] = await done(p)
    assert.equal(row.state, refuse ? 'failed' : 'done')
    assert.equal((await snapshot(p)).creditUsage.total, refuse ? 0 : end.credits)
    assert.equal(JSON.parse(output(p, 'tail')).choices[0].message.content, "Sorry, I can't respond to this question.")
  }
})
