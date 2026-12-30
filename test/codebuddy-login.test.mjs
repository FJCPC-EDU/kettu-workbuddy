import test from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin, makeAccount, storageWithAccounts } from './helpers.mjs'

// No installed programs, accounts or network. The companion double never
// opens a browser, and uses a Map of opaque profile ids instead of files.
const model = 'demo-model'
const cn = 'workbuddy'
const grantKey = 'windows-cli-chat'
const first = 'synthetic-owner-000001'
const second = 'synthetic-owner-000002'
const gate = () => {
  let release
  const wait = new Promise(resolve => { release = resolve })
  return { wait, release }
}
const user = content => ({ role: 'user', content })
const grant = (a, digit, independent) => ({ id: a.id, uid: a.uid, site: cn, loginAt: a.loginAt || 0,
  createdAt: a.createdAt, revision: digit.repeat(32), independent })
const grants = p => {
  const value = p.store.get(grantKey)
  return value?.grants || (value?.id ? [value] : [])
}
const frames = (p, name) => p.nativeSent.filter(f => f.type === name)
const snap = p => p.sendFromPanel({ type: 'snapshot' }, m => m.type === 'snapshot').then(m => m.data)
const login = (p, id) => p.sendFromPanel({ type: 'codebuddy.login', ...(id ? { id } : {}) },
  m => m.type === 'snapshot' && m.saved === 'codebuddy.login').then(m => m.data)
const send = (p, id, body = {}, event = {}) => p.emit('network.request', {
  id, method: 'POST', path: '/v1/cn/chat/completions', from: '127.0.0.1',
  body: JSON.stringify({ model, messages: [user('local-question-' + id)], stream: false, ...body }), ...event,
}).then(([answer]) => answer)
const list = (p, path = '/v1/cn/models') => p.emit('network.request', {
  id: 'list', method: 'GET', path, from: '::1',
}).then(([res]) => JSON.parse(res.body).data)
const completed = async (p, n) => p.waitFor(() => {
  const rows = p.store.get('forward-live') || []
  return rows.length >= n && rows.every(r => r.state !== 'running') && rows
})
function safe(p) {
  assert.equal(p.requests.length, 0)
  assert.equal(p.opened.length, 0)
  assert.equal(p.nativeSent.some(f => ['deviceToken', 'deviceTokenStatus', 'importRead', 'scanAuto', 'stateAdopt', 'exportWrite', 'logout'].includes(f.type)), false)
  assert.doesNotMatch(JSON.stringify([p.posted, p.logs, p.notifications, p.statuses, p.store.get('forward-live')]),
    /private-fixture|local-question|answer-text|synthetic-owner|secret-relay-token|raw-authorize|access-token-aaaa|refresh-token-aaaa/)
  assert.doesNotMatch(JSON.stringify(p.nativeSent.filter(f => f.type.startsWith('cli'))), /access-token-aaaa|refresh-token-aaaa|private-fixture|raw-authorize/)
}

async function fixture({ accounts = [], storage = {}, profiles = new Map(), current = first, prefs = {}, hooks = {}, ...options } = {}) {
  let p
  const active = new Map()
  const cli = { current, profiles, sent: [], login: async () => second, catalog: async () => ({
    models: [{ id: model, name: 'Demo model', maxInputTokens: 32000, maxOutputTokens: 8192, supportsToolCall: true,
      supportsImages: true, supportsReasoning: true, credits: 'x0.5', apiKey: 'private-fixture' }],
  }) }
  const emit = message => Promise.resolve().then(() => p.emit('native.message', { message }))
  p = loadPlugin({ storage: structuredClone({ ...storageWithAccounts(accounts), ...storage }), prefs, timeoutCap: 500,
    hooks, instrument: source => source + '\n__wbTestHooks.select = wbRouteSelect;',
    native: {
      async start() { emit({ type: 'hello' }) },
      async send(frame) {
        const { id, type, key, uid, profile } = frame
        const reply = result => emit({ type: 'reply', id, ok: true, result })
        const ok = result => reply({ ready: true, scoped: !!profile, ...result })
        const error = code => reply({ code, raw: 'private-fixture' })
        if (type === 'info') return reply({ os: 'windows', arch: 'amd64' })
        if (['cliCheck', 'cliLogin', 'cliCatalog'].includes(type)) assert.equal(frame.data, undefined)
        if (type === 'cliAvailable') return reply({ ready: true })
        if (type === 'cliCheck') return cli.current ? ok({ uid: cli.current }) : error('login')
        if (type === 'cliLogin') {
          const found = await cli.login(frame)
          if (!found) return error('login')
          if (profile !== key || profiles.has(profile)) return error('store')
          if (uid && uid !== found) return error('mismatch')
          profiles.set(profile, found)
          return ok(uid ? {} : { uid: found })
        }
        if (type === 'cliForget') {
          if (cli.failCleanup || !profile || profile !== key || (profiles.has(profile) && profiles.get(profile) !== uid)) return error('cleanup')
          profiles.delete(profile)
          return ok()
        }
        if (type === 'cliCancel') { active.delete(key); return reply({}) }
        if (type === 'cliCatalog' || type === 'cliOpen') {
          const actual = profile ? profiles.get(profile) : cli.current
          if (!actual || uid !== actual) return error(actual ? 'mismatch' : 'login')
          if (type === 'cliCatalog') return ok(await cli.catalog(frame))
          if (cli.open) await cli.open(frame)
          assert.equal(JSON.parse(frame.data).v, 1)
          active.set(key, { uid })
          return ok({ content: true })
        }
        if (!type.startsWith('cli')) return reply({})
        const turn = active.get(key)
        if (!turn) return error('cancelled')
        if (type === 'cliSend') {
          cli.sent.push(turn.uid)
          if (cli.send) await cli.send(turn)
          return ok()
        }
        if (type === 'cliRead') {
          if (cli.refusal) { active.delete(key); return error(cli.refusal) }
          if (!turn.read) { turn.read = true; return reply({ text: 'answer-text' }) }
          active.delete(key)
          return reply({ done: true, finish: 'stop', usage: { input_tokens: 6, output_tokens: 2 }, credits: 0.2 })
        }
        return error('invalid')
      },
    }, ...options })
  await p.settle()
  return Object.assign(p, { cli, hooks })
}

test('empty install, explicit global discovery, provider metadata and no WorkBuddy browser or credentials', async () => {
  const p = await fixture({ storage: { 'login-index': ['stale'], 'login:stale': { url: 'raw-authorize', expiresAt: Date.now() + 3600000 } } })
  assert.deepEqual((await snap(p)).codebuddy, { pending: false, available: true })
  for (const type of ['login.start', 'login.poll', 'login.open', 'account.importAuto', 'account.export', 'account.identity', 'account.windowsCLI', 'key.add', 'tasks.refresh']) {
    await p.sendFromPanel({ type, id: 'stale' }, m => m.type === 'error')
  }
  assert.equal(frames(p, 'cliCheck').length, 0)
  assert.equal((await send(p, 'empty')).status, 409)
  const view = await login(p)
  assert.equal(view.accounts.length, 1)
  const [row] = view.accounts
  assert.deepEqual(row.codebuddy, { enabled: true, status: 'ready' })
  assert.equal(row.routingEnabled, true)
  assert.equal(row.identity, undefined)
  assert.equal(row.userAgent, undefined)
  assert.equal(row.windowsCLI, undefined)
  assert.equal(frames(p, 'cliCheck').length, 1)
  assert.equal(frames(p, 'cliCheck')[0].uid, undefined)
  assert.equal(frames(p, 'cliLogin').length, 0)
  const record = p.store.get('account:' + row.id)
  assert.equal(record.uid, first)
  assert.equal(['access', 'refresh', 'deviceToken', 'key', 'identity'].some(k => k in record), false)
  const provider = p.providers.get('cn')
  assert.equal(provider.baseUrl, 'http://127.0.0.1:53111/secret-relay-token/v1/cn')
  assert.deepEqual(provider.models, [{ id: model, name: 'Demo model · 图片 / 工具', contextWindow: 32000, maxOutputTokens: 8192, reasoning: true }])
  const [option] = view.providers.workbuddy.available
  assert.equal(option.supportsToolCall && option.supportsImages && option.supportsReasoning && option.images, true)
  assert.equal(option.rate, 0.5)
  assert.equal(option.maxOutputTokens, 8192)
  assert.deepEqual((await list(p))[0].capabilities, ['chat', 'images', 'tools', 'reasoning'])
  assert.equal((await list(p, '/v1/models'))[0].id, cn + ':' + model)
  assert.equal(frames(p, 'cliCatalog').length, 1)
  assert.equal((await send(p, 'one', { model: cn + ':' + model }, { path: '/v1/chat/completions' })).status, 200)
  await completed(p, 2)
  assert.deepEqual(p.cli.sent, [first])
  await p.sendFromPanel({ type: 'account.remove', id: row.id })
  assert.equal(frames(p, 'cliForget').length, 0)
  assert.equal(p.cli.current, first)
  safe(p)
})

test('browser-first login creates one account, repeated UID is idempotent, replacement and deletion retire only owned profiles', async () => {
  const p = await fixture({ current: '' })
  const view = await login(p)
  const [entry] = view.accounts
  const [old] = grants(p)
  assert.equal(frames(p, 'cliLogin')[0].uid, undefined)
  assert.equal(old.independent, true)
  assert.equal(old.uid, second)
  assert.equal(entry.id, old.id)
  assert.equal(p.cli.profiles.get(old.revision), second)
  await login(p)
  assert.deepEqual(grants(p), [old])
  assert.equal((await snap(p)).accounts.length, 1)
  assert.equal(p.cli.profiles.size, 1)
  p.cli.login = async () => first
  await login(p, entry.id)
  assert.equal(frames(p, 'cliLogin').at(-1).uid, second)
  assert.deepEqual(grants(p), [old])
  p.cli.login = async () => second
  await login(p, entry.id)
  const [next] = grants(p)
  assert.equal(next.id, old.id)
  assert.notEqual(next.revision, old.revision)
  assert.deepEqual([...p.cli.profiles.keys()], [next.revision])
  p.cli.failCleanup = true
  await p.sendFromPanel({ type: 'account.remove', id: next.id })
  assert.equal((await snap(p)).accounts[0].codebuddy.status, 'error')
  assert.equal((await send(p, 'retired')).status, 409)
  p.cli.failCleanup = false
  await p.sendFromPanel({ type: 'account.remove', id: next.id })
  assert.deepEqual(p.store.get('account-index'), [])
  assert.equal(p.cli.profiles.size, 0)
  safe(p)
})

test('legacy records retain their IDs, configuration and usage without old credentials, stale balances or stale catalogues blocking CLI', async () => {
  const a = makeAccount({ uid: first, expired: true, identity: 'vscode', authPauseUntil: Date.now() + 900000, credits: { total: 0, at: Date.now() - 10000 } })
  const b = makeAccount({ id: 'old2', uid: second })
  const p = await fixture({ accounts: [a, b], storage: {
    providers: { workbuddy: { registered: true, catalogError: 'private-fixture 401', catalogAttemptAt: Date.now(), available: [{ id: 'old-model' }] } },
    'routing-state': { catalogs: { [a.id]: { at: Date.now(), identity: a.identity, models: [{ id: 'old-model' }] } },
      blocks: { [a.id + '|*']: { reason: 'revoked', until: 0 } } },
    'quota-usage': { buckets: {} },
  }, prefs: { models: { workbuddy: [model, 'old-model'] }, routing: { mode: 'order', accounts: {
    [a.id]: { enabled: false, autoDisabled: true, order: 9, weight: 8 }, [b.id]: { enabled: false },
  } } } })
  const initial = await snap(p)
  assert.equal(initial.accounts.every(x => x.codebuddy.status === 'login'), true)
  assert.equal(initial.providers.workbuddy.available.length, 0)
  assert.equal((await send(p, 'unbound')).status, 409)
  assert.equal(frames(p, 'cliCatalog').length, 0)
  const after = await login(p)
  assert.equal(after.accounts[0].id, a.id)
  assert.equal(after.accounts[0].expired, false)
  assert.equal(after.accounts[0].routingEnabled, true)
  assert.equal(after.accounts[0].credits, null)
  assert.deepEqual(after.providers.workbuddy.selected, [model, 'old-model'])
  assert.deepEqual(p.providers.get('cn').models.map(m => m.id), [model])
  assert.equal(p.store.get('prefs').routing.accounts[a.id].weight, 8)
  assert.deepEqual(p.store.get('account:' + a.id), a)
  assert.equal((await send(p, 'active')).status, 200)
  await completed(p, 2)
  const secondLogin = await login(p, b.id)
  assert.equal(secondLogin.accounts[1].codebuddy.enabled, true)
  assert.equal(secondLogin.accounts[1].routingEnabled, false)
  assert.deepEqual(p.store.get('account:' + b.id), b)
  p.store.get('prefs').routing = { mode: 'manual', manual: { workbuddy: b.id }, accounts: { [b.id]: { enabled: false } } }
  assert.equal((await send(p, 'disabled')).status, 503)
  assert.deepEqual(p.cli.sent, [first])
  await p.sendFromPanel({ type: 'account.toggle', id: b.id, enabled: true })
  assert.equal((await send(p, 'enabled')).status, 200)
  await completed(p, 4)
  assert.deepEqual(p.cli.sent, [first, second])
  safe(p)
})

function legacyPair() {
  const accounts = [first, second].map((uid, i) => makeAccount({ id: 'old' + i, name: 'Same name', uid, loginAt: 1234 }))
  const bindings = [grant(accounts[0], 'a', false), grant(accounts[1], 'b', true)]
  return { accounts, storage: { [grantKey]: { grants: bindings } }, profiles: new Map([[bindings[1].revision, second]]) }
}

test('two existing 0.5.19 logins run in parallel without headers, keep cross-turn ownership across reload and refuse manual conflicts', async () => {
  const p = await fixture(legacyPair())
  assert.deepEqual((await snap(p)).accounts.map(a => a.codebuddy.status), ['ready', 'ready'])
  const lock = gate()
  p.cli.send = () => lock.wait
  const ask = (plugin, id, follow = false) => send(plugin, id, { conversation_id: 'conversation-' + id,
    stream: follow, messages: [user('local-question-' + id), ...(follow ? [{ role: 'assistant', content: 'answer-text' }, user('follow')] : [])] })
  const a = ask(p, 'A')
  await p.waitFor(() => p.cli.sent.length === 1)
  const b = ask(p, 'B')
  await p.waitFor(() => p.cli.sent.length === 2)
  assert.equal((await send(p, 'busy')).status, 503)
  lock.release()
  assert.deepEqual((await Promise.all([a, b])).map(r => r.status), [200, 200])
  await completed(p, 3)
  assert.deepEqual(p.cli.sent, [first, second])
  assert.equal(frames(p, 'cliLogin').length + frames(p, 'cliCheck').length, 0)
  assert.deepEqual(frames(p, 'cliOpen').map(f => f.profile), [undefined, 'b'.repeat(32)])
  const q = await fixture({ storage: Object.fromEntries(p.store), profiles: p.cli.profiles })
  assert.equal((await ask(q, 'B', true)).status, 200)
  await completed(q, 4)
  assert.equal((await ask(q, 'A', true)).status, 200)
  const rows = await completed(q, 5)
  assert.deepEqual(rows.slice(0, 2).map(r => r.routing.reason), ['same-session', 'same-session'])
  assert.deepEqual(q.cli.sent, [second, first])
  assert.equal(q.writes.filter(w => w.data.includes('[DONE]')).length, 2)
  q.store.get('prefs').routing = { mode: 'manual', manual: { workbuddy: 'old1' } }
  assert.equal((await ask(q, 'A', true)).status, 409)
  assert.deepEqual(q.cli.sent, [second, first])
  assert.equal(frames(q, 'cliLogin').length + frames(q, 'cliCheck').length, 0)
  safe(p)
  safe(q)
})

test('cancel during a browser authorization prevents late approval from creating a row, including on removal', async () => {
  for (const remove of [false, true]) {
    const account = makeAccount({ uid: second })
    const p = await fixture({ accounts: remove ? [account] : [], current: '' })
    const lock = gate()
    p.cli.login = () => lock.wait
    await p.sendFromPanel({ type: 'codebuddy.login', ...(remove ? { id: account.id } : {}) })
    await p.waitFor(() => frames(p, 'cliLogin').length)
    const mid = await snap(p)
    assert.equal(mid.codebuddy.pending, true)
    if (remove) assert.equal(mid.accounts[0].codebuddy.status, 'pending')
    await p.sendFromPanel({ type: 'codebuddy.login' }, m => m.type === 'snapshot' && m.data.codebuddy.pending)
    assert.equal(frames(p, 'cliLogin').length, 1)
    const action = remove ? { type: 'account.remove', id: account.id } : { type: 'codebuddy.cancel' }
    const stopped = await p.sendFromPanel(action, m => m.type === 'snapshot' && m.saved === action.type)
    assert.equal(stopped.data.codebuddy.pending, false)
    assert.equal(frames(p, 'cliCancel').at(-1).key, frames(p, 'cliLogin')[0].key)
    lock.release(second)
    await p.waitFor(() => frames(p, 'cliForget').length === 1)
    assert.equal((await snap(p)).accounts.length, 0)
    assert.equal(grants(p).length, 0)
    assert.equal(p.cli.profiles.size, 0)
    safe(p)
  }
})

test('grant, account and index write failures roll back only the new row and its verified private profile', async () => {
  for (const failed of ['account:', 'account-index', grantKey]) {
    const p = await fixture({ current: '' })
    const call = p.kettu.call
    p.kettu.call = async (name, ...args) => {
      if (name === 'storage.set' && args[0].startsWith(failed)) throw new Error('private-fixture')
      return call(name, ...args)
    }
    const view = await login(p)
    assert.equal(view.accounts.length, 0)
    assert.equal([...p.store.keys()].some(k => k.startsWith('account:')), false)
    assert.equal(grants(p).length, 0)
    assert.equal(p.store.has('codebuddy-login-change'), false)
    assert.equal(p.cli.profiles.size, 0)
    assert.equal(frames(p, 'cliForget').length, 1)
    safe(p)
  }
})

test('failed re-login never replaces a working private login, and recovery after restart uses only the journaled profile', async () => {
  const seed = legacyPair()
  const p = await fixture(seed)
  const before = grants(p)
  const call = p.kettu.call
  p.kettu.call = async (name, ...args) => name === 'storage.set' && args[0] === grantKey ? false : call(name, ...args)
  p.cli.failCleanup = true
  await login(p, 'old1')
  assert.deepEqual(grants(p), before)
  assert.equal(p.cli.profiles.size, 2)
  assert.ok(p.store.get('codebuddy-login-change'))
  const q = await fixture({ storage: Object.fromEntries(p.store), profiles: p.cli.profiles })
  assert.equal(q.store.has('codebuddy-login-change'), false)
  assert.deepEqual([...q.cli.profiles.keys()], ['b'.repeat(32)])
  assert.deepEqual(grants(q), before)
  assert.equal(frames(q, 'cliLogin').length + frames(q, 'cliCheck').length, 0)
  safe(p)
  safe(q)
})

test('the local route refuses nonlocal, proxy, unverified and retired model paths without any direct fallback', async () => {
  const p = await fixture(legacyPair())
  const key = p.store.get('prefs').access.key
  for (const event of [
    { from: '' }, { from: '192.168.0.23', headers: { Authorization: 'Bearer ' + key } },
    { headers: { 'X-Forwarded-For': '127.0.0.1' } }, { headers: { 'x-workbuddy-cli-only': 'other' } },
    { path: '/workbuddy/v1/cn/chat/completions', from: '192.168.0.23', headers: { 'X-API-Key': key } },
    { path: '/u/v1/chat/completions', headers: { 'X-API-Key': key + 'x' } },
    { path: '/v1/intl/chat/completions' }, { path: '/v1/messages', from: '192.168.0.23', headers: { 'X-API-Key': key } }, { path: '/v1/responses' },
    { path: '/v1/images/generations' }, { path: '/mcp' },
  ]) assert.ok((await send(p, 'reject', {}, event)).status >= 400)
  assert.equal((await send(p, 'intl', { model: 'workbuddy-ai:' + model }, { path: '/v1/chat/completions' })).status, 409)
  assert.equal(frames(p, 'cliOpen').length, 0)
  p.cli.current = second
  assert.equal((await send(p, 'changed')).status, 401)
  assert.equal(p.cli.sent.length, 0)
  assert.equal(frames(p, 'cliOpen').length, 1)
  assert.equal((await send(p, 'fresh', {}, { headers: { 'X-WorkBuddy-CLI-Only': '1' } })).status, 200)
  assert.deepEqual(p.cli.sent, [second])
  safe(p)
})

test('per-account catalogues drive model, image, tool and context selection without exposing raw CLI fields', async () => {
  const p = await fixture(legacyPair())
  p.cli.catalog = async ({ uid }) => ({ models: [
    { id: model, supportsImages: uid === second, supportsToolCall: uid === second, maxInputTokens: uid === first ? 64 : 8192 },
    { id: uid === second ? 'only-peer' : 'only-owner', description: 'private-fixture' },
    { id: 'bad id' }, { id: 'disabled', disabled: true },
  ] })
  const view = (await p.sendFromPanel({ type: 'provider.sync' }, m => m.type === 'snapshot')).data
  assert.deepEqual(view.providers.workbuddy.available.map(m => m.id), [model, 'only-owner', 'only-peer'])
  const select = body => p.hooks.select({ model, messages: [user('hello')], ...body }, '/v1/cn/chat/completions', new Set(), '')
  assert.equal((await select({ tools: [{ type: 'function' }] })).account.id, 'old1')
  assert.equal((await select({ messages: [user([{ type: 'image_url' }])] })).account.id, 'old1')
  assert.equal((await select({ messages: [user('x'.repeat(600))] })).account.id, 'old1')
  assert.equal((await select({ model: 'only-peer' })).account.id, 'old1')
  assert.equal((await select({ model: 'only-owner' })).account.id, 'old0')
  p.cli.catalog = async () => ({ code: 'login', raw: 'private-fixture' })
  const failed = (await p.sendFromPanel({ type: 'provider.refresh' }, m => m.type === 'snapshot')).data
  assert.deepEqual(failed.providers.workbuddy.available, [])
  assert.equal(failed.accounts.every(row => !row.codebuddy.enabled), true)
  safe(p)
})

test('fresh credit reserve, manual choice changed during initialization and a CLI rate refusal apply to the correct account only', async () => {
  const seed = legacyPair()
  seed.accounts[0].credits = { total: 19, at: Date.now() - 100 }
  const p = await fixture(seed)
  p.cli.open = async () => { p.store.get('prefs').routing = { mode: 'manual', manual: { workbuddy: 'old0' } } }
  assert.equal((await send(p, 'switch')).status, 409)
  assert.equal((await send(p, 'reserve')).status, 429)
  assert.equal(p.cli.sent.length, 0)
  p.store.get('account:old0').credits.total = 100
  p.cli.open = null
  p.cli.refusal = 'rate'
  assert.equal((await send(p, 'rate')).status, 429)
  assert.deepEqual(p.cli.sent, [first])
  p.cli.refusal = null
  p.store.get('prefs').routing = { mode: 'smart' }
  assert.equal((await send(p, 'peer')).status, 200)
  assert.deepEqual(p.cli.sent, [first, second])
  assert.equal((await send(p, 'rate')).status, 429)
  safe(p)
})

test('immediate retry after cancellation owns every later panel message, even during a delayed successful approval', async () => {
  for (const when of ['pending', 'failure', 'success']) {
    const p = await fixture({ current: '' })
    const old = gate(), retry = gate()
    let attempts = 0
    p.cli.login = () => ++attempts === 1 ? old.wait : retry.wait
    const start = () => p.sendFromPanel({ type: 'codebuddy.login' }, m => m.type === 'snapshot' && m.data.codebuddy.pending)
    await start()
    await p.waitFor(() => attempts === 1)
    const cancel = await p.sendFromPanel({ type: 'codebuddy.cancel' }, m => m.type === 'snapshot' && m.saved === 'codebuddy.cancel')
    assert.equal(cancel.data.codebuddy.pending, false)
    assert.deepEqual(p.posted.at(-1).to, { view:'panel' })
    await start()
    await p.waitFor(() => attempts === 2)
    const index = p.posted.length
    const replies = () => p.posted.slice(index).map(({ message: m }) => [m.type, m.saved, m.data?.codebuddy?.pending])
    const late = async () => {
      const before = replies()
      old.release(first)
      await p.waitFor(() => frames(p, 'cliForget').length === 1)
      await p.settle()
      assert.deepEqual(replies(), before)
      assert.equal([...p.cli.profiles.values()].includes(first), false)
    }
    if (when === 'pending') {
      await late()
      assert.equal(p.snapshot().codebuddy.pending, true)
    }
    retry.release(when === 'failure' ? '' : second)
    await p.waitFor(() => replies().some(r => r[0] === 'snapshot'))
    assert.deepEqual(replies(), [[when === 'failure' ? 'error' : 'toast', when === 'failure' ? 'codebuddy.login' : undefined, undefined],
      ['snapshot', 'codebuddy.login', false]])
    assert.deepEqual(p.posted.at(-1).to, { view:'panel' })
    if (when !== 'pending') await late()
    assert.deepEqual(grants(p).map(g => g.uid), when === 'failure' ? [] : [second])
    safe(p)
  }
})

test('a failed login snapshot still being built cannot end the next login', async () => {
  const p = await fixture({ current: '' })
  const pause = gate(), retry = gate()
  let delayed = false
  const call = p.kettu.call
  p.kettu.call = async (name, ...args) => {
    if (!delayed && name === 'storage.get' && args[0] === 'routing-state' && p.posted.some(v => v.message.type === 'error')) {
      delayed = true
      await pause.wait
    }
    return call(name, ...args)
  }
  p.cli.login = async () => ''
  await p.sendFromPanel({ type: 'codebuddy.login' }, m => m.type === 'error' && m.saved === 'codebuddy.login')
  await p.waitFor(() => delayed)
  p.cli.login = () => retry.wait
  const result = login(p)
  await p.waitFor(() => frames(p, 'cliLogin').length === 2)
  const index = p.posted.length
  pause.release()
  await p.settle()
  assert.equal(p.posted.length, index)
  assert.equal(p.snapshot().codebuddy.pending, true)
  retry.release(second)
  assert.equal((await result).accounts[0].codebuddy.status, 'ready')
  safe(p)
})

test('cancelling during the grant write rolls back before acknowledging the panel', async () => {
  const p = await fixture({ current: '' })
  const hold = gate()
  const call = p.kettu.call
  let writing = false
  p.kettu.call = async (name, ...args) => {
    if (name === 'storage.set' && args[0] === grantKey) {
      writing = true
      await hold.wait
    }
    return call(name, ...args)
  }
  await p.sendFromPanel({ type: 'codebuddy.login' })
  await p.waitFor(() => writing)
  const result = p.sendFromPanel({ type: 'codebuddy.cancel' }, m => m.type === 'snapshot' && m.saved === 'codebuddy.cancel')
  hold.release()
  const { data } = await result
  assert.deepEqual(data.accounts, [])
  assert.equal(data.codebuddy.pending, false)
  assert.equal(grants(p).length, 0)
  assert.equal(p.cli.profiles.size, 0)
  assert.equal(p.posted.some(v => v.message.saved === 'codebuddy.login'), false)
  safe(p)
})

test('a chat waits for the same CLI catalogue reader, other accounts can start immediately', async () => {
  const p = await fixture(legacyPair())
  const hold = gate()
  const original = p.cli.catalog
  let checking = false
  p.cli.catalog = async frame => {
    if (frame.uid === first) { checking = true; await hold.wait }
    return original(frame)
  }
  const sync = p.sendFromPanel({ type: 'provider.sync' })
  await p.waitFor(() => checking)
  const chat = send(p, 'during-read')
  await p.settle()
  assert.equal(frames(p, 'cliOpen').length, 0)
  assert.equal((await send(p, 'peer-during-read')).status, 200)
  assert.deepEqual(p.cli.sent, [second])
  hold.release()
  await sync
  assert.equal((await chat).status, 200)
  assert.deepEqual(p.cli.sent, [second, first])
  safe(p)
})

test('an older provider update finishing after cancellation cannot clear a new sign-in failure', async () => {
  const p = await fixture()
  const hold = gate()
  let reading = false
  const catalog = p.cli.catalog
  p.cli.catalog = async frame => {
    reading = true
    await hold.wait
    return catalog(frame)
  }
  await p.sendFromPanel({ type: 'codebuddy.login' })
  await p.waitFor(() => reading)
  const cancel = await p.sendFromPanel({ type: 'codebuddy.cancel' }, m => m.saved === 'codebuddy.cancel')
  assert.equal(cancel.data.codebuddy.pending, false)
  p.cli.login = async () => ''
  const failed = await login(p)
  assert.equal(failed.codebuddy.pending, false)
  assert.equal(p.posted.at(-2).message.type, 'error')
  const count = p.posted.length
  hold.release()
  await p.waitFor(() => p.providers.get('cn')?.models[0]?.id === model)
  await p.settle()
  assert.equal(p.posted.length, count)
  safe(p)
})

test('an ambiguous legacy UID never grants chat or catalogue access, and an unavailable CLI never falls back', async () => {
  const seed = legacyPair()
  seed.accounts[1].uid = first
  const p = await fixture(seed)
  assert.equal((await snap(p)).accounts.some(a => a.codebuddy.enabled), false)
  assert.equal((await send(p, 'ambiguous')).status, 409)
  assert.equal(frames(p, 'cliCatalog').length, 0)
  assert.deepEqual(await list(p), [])
  const q = await fixture({ native: null })
  assert.equal((await login(q)).codebuddy.available, false)
  assert.equal(q.snapshot().codebuddy.pending, false)
  assert.equal(q.posted.at(-2).message.type, 'error')
  safe(p)
  safe(q)
})

test('a stored single login is reused without reauthentication and a replaced login cannot take over its continuation', async () => {
  const a = makeAccount({ uid: first, id: 'single' })
  const old = grant(a, 'c', false)
  delete old.independent
  const p = await fixture({ accounts: [a], storage: { [grantKey]: old } })
  const body = { conversation_id: 'legacy-local', messages: [user('opening')] }
  assert.equal((await send(p, 'before', body)).status, 200)
  await completed(p, 1)
  assert.equal(frames(p, 'cliCheck').length + frames(p, 'cliLogin').length, 0)
  const state = Object.fromEntries(p.store)
  const history = state['windows-cli-affinity']
  for (const entries of [history.turns, history.sessions]) for (const row of entries) row[0] = row[0].replace(/^only\|/, 'local|')
  const q = await fixture({ storage: state })
  const follow = { ...body, messages: [user('opening'), { role: 'assistant', content: 'answer-text' }, user('second')] }
  assert.equal((await send(q, 'follow', follow)).status, 200)
  assert.equal((await completed(q, 2))[0].routing.reason, 'same-session')
  q.cli.login = async () => first
  await login(q, a.id)
  assert.equal((await send(q, 'refused', follow)).status, 409)
  assert.equal(frames(q, 'cliForget').length, 0)
  safe(q)
})
