import test from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin, makeAccount, storageWithAccounts, apiResponse } from './helpers.mjs'

test('device token settings: rejects CLI results for desktop and accepts a matching SDK', async () => {
  const account = makeAccount({ id: 'wb_dt1', name: '令牌号' })
  let client = 'cli'
  const native = { running: false, starts: 0 }
  let plugin = null
  const emit = (message) => plugin.emit('native.message', { message })
  const reply = (id, result) => Promise.resolve().then(() => emit({ type: 'reply', id, ok: true, result }))
  const nativeCalls = {
    async start() {
      native.starts++
      native.running = true
      Promise.resolve().then(() => emit({ type: 'hello', version: '0.5.15', pid: 1 }))
      return null
    },
    async stop() { native.running = false; return null },
    async send(frame) {
      if (frame.type === 'info') {
        reply(frame.id, { hostname: 'fixture', os: 'windows', arch: 'amd64', primary: '192.168.1.5', version: '0.5.15', lanIps: [], allIps: [] })
        return null
      }
      if (frame.type === 'deviceTokenStatus') {
        reply(frame.id, { found: [{ client: 'cli', sdk: 'C:/Users/x/.kettu/harnesses/codebuddy/2.192.0/node_modules/@tencent-ai/codebuddy-code/vendor/turing/win32-x64', program: 'C:/Program Files/nodejs/node.exe' }], count: 1 })
        return null
      }
      if (frame.type === 'deviceToken') {
        assert.equal(frame.name, 'workbuddy')
        reply(frame.id, { ready: true, bytes: 12, client, sdk: 'C:/sdk', token: 'v3:testtoken' })
        return null
      }
      return null
    },
  }
  plugin = loadPlugin({ storage: storageWithAccounts([account]), prefs: { registerProviders: false, autoCheckin: false }, native: nativeCalls })
  await plugin.settle()
  const before = await plugin.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(before.data.deviceToken.ready, false)
  assert.equal(before.data.deviceToken.detected[0].client, 'cli')
  assert.equal(before.data.deviceToken.detected[0].sdk.includes('codebuddy-code'), true)
  const refused = await plugin.sendFromPanel({ type: 'deviceToken.refresh' }, m => m.type === 'toast')
  assert.equal(refused.tone, 'warn')
  assert.equal(plugin.store.has('device-token-desktop'), false)
  client = 'workbuddy'
  const toast = await plugin.sendFromPanel({ type: 'deviceToken.refresh' }, (m) => m.type === 'toast')
  assert.match(toast.message, /生效/)
  const after = await plugin.sendFromPanel({ type: 'snapshot' }, (m) => m.type === 'snapshot')
  assert.equal(after.data.deviceToken.ready, true)
  assert.equal(after.data.deviceToken.source, 'native-sdk')
})

test('desktop SDK proof follows login, concurrent chat, renewal failure, expiry and restart', async () => {
  const now = Date.now(), minute = 60000
  const accounts = ['one', 'two'].map(id => makeAccount({ id, uid: id, name: id, access: 'access-' + id, refresh: 'refresh-' + id, expires: now + 86400000 }))
  const legacy = { global: { source: 'native-sdk', token: 'unscoped', expiresAt: now + 3600000 } }
  let attempts = 0, fail = false, pause
  async function start(at, storage) {
    let p
    const emit = message => Promise.resolve().then(() => p.emit('native.message', { message }))
    p = loadPlugin({ now: at, storage, prefs: { registerProviders: false, autoCheckin: false }, native: {
      async start() { emit({ type: 'hello', version: '0.5.15', pid: 1 }) },
      async send(frame) {
        let result = {}
        if (frame.type === 'deviceToken') {
          assert.equal(frame.name, 'workbuddy')
          attempts++
          if (pause) await pause
          result = { ready: !fail, client: 'workbuddy', token: 'sdk-' + attempts }
        }
        emit({ type: 'reply', id: frame.id, ok: true, result })
      },
    }, fetch: async url => {
      if (url.includes('/auth/state')) return apiResponse({ state: 'fixture', authUrl: 'https://copilot.tencent.com/login' })
      if (url.includes('/auth/token?')) return apiResponse({ accessToken: 'replacement', expiresIn: 86400 })
      if (url.includes('/login/account')) return apiResponse({ uid: 'one', type: 'personal' })
      return apiResponse({})
    }, open: async () => ({ status: 200, handle: 'chat' }),
    read: async () => ({ data: 'data: {"choices":[{"delta":{"content":"OK"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', done: true }) })
    await p.settle()
    return p
  }
  async function chat(p, expected) {
    const from = p.requests.length
    const answers = await Promise.all(accounts.map(a => p.emit('network.request', { id: a.id, method: 'POST', path: '/v1/cn/chat/completions', body: JSON.stringify({ model: 'model', messages: [{ role: 'user', content: a.id }] }) })))
    assert.deepEqual(answers.map(([r]) => r.status), [200, 200])
    const headers = p.requests.slice(from).filter(r => r.open).map(r => r.init.headers)
    assert.deepEqual(headers.map(h => h['X-User-Id']).sort(), ['one', 'two'])
    for (const h of headers) assert.equal(h['X-Device-Token'], expected)
  }
  const p = await start(now, { ...storageWithAccounts(accounts), 'device-tokens': legacy })
  await chat(p, undefined)
  const started = await p.sendFromPanel({ type: 'login.start', site: 'workbuddy' }, m => m.type === 'login.started')
  await p.sendFromPanel({ type: 'login.poll', id: started.login.id }, m => m.type === 'login.done')
  const login = p.requests.filter(r => r.url.includes('/auth/') || r.url.includes('/login/account'))
  assert.equal(login.length, 3)
  for (const r of login) assert.equal(r.init.headers['X-Device-Token'], 'sdk-1')
  await chat(p, 'sdk-1')
  p.clock.now += 10 * minute
  await Promise.all([p.emit('background.wake'), p.emit('background.wake')])
  await p.waitFor(() => p.store.get('device-token-desktop')?.token === 'sdk-2')
  assert.equal(attempts, 2)
  await chat(p, 'sdk-2')
  const q = await start(p.clock.now, Object.fromEntries(p.store))
  await chat(q, 'sdk-2')
  fail = true
  q.clock.now += 10 * minute
  await q.emit('background.wake')
  await q.waitFor(() => q.store.get('device-token-status')?.ok === false)
  await chat(q, 'sdk-2')
  q.clock.now += 5 * minute
  await chat(q, undefined)
  fail = false
  let resume
  pause = new Promise(resolve => { resume = resolve })
  await q.emit('background.wake')
  await q.waitFor(() => attempts === 4)
  const newer = { at: q.clock.now + 1, client: 'workbuddy', token: 'newer', expiresAt: q.clock.now + 10 * minute }
  q.store.set('device-token-desktop', newer)
  resume()
  await q.settle()
  await chat(q, 'newer')
  assert.equal(q.store.get('account:one').access, 'replacement')
  assert.equal(q.store.get('device-tokens').global.token, 'unscoped')
  assert.doesNotMatch(JSON.stringify(q.posted), /sdk-2|unscoped|newer/)
})
