// Tier 3 native companion tests (0.5.0): mocked `native.*` protocol — handshake,
// requests + timeout, exit + bounded restart, graceful tier 2 degradation, auto LAN
// IP + multi-adapter switching, fixed-address routing (401 / old path / source
// restore), importPath, manifest/validate rules.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { loadPlugin, apiResponse, makeAccount, storageWithAccounts } from './helpers.mjs'

const pathOf = (url) => new URL(url).pathname
const manifest = JSON.parse(readFileSync(new URL('../plugin.json', import.meta.url), 'utf8'))
const ext = manifest.extensions['sh.kettu']
const NOW = Date.parse('2026-12-27T10:00:00+08:00')

/** A controllable fake companion. */
function fakeNative(opts = {}) {
  return {
    starts: 0,
    startFail: opts.startFail || '',
    silent: false, // runs but never says hello
    dropReplies: new Set(), // request types that are never answered (timeout tests)
    running: false,
    info: opts.info || {
      hostname: 'fixture-host', os: 'windows', arch: 'amd64', primary: '192.168.50.8', version: '0.5.3',
      lanIps: [{ ip: '192.168.50.8', mask: '255.255.255.0', ifName: 'Wi-Fi', ifIndex: 0 }, { ip: '10.0.0.5', mask: '255.255.255.0', ifName: '以太网', ifIndex: 1 }],
      allIps: [{ ip: '192.168.50.8' }, { ip: '127.0.0.1' }],
    },
    reverseCalls: [],
    importCalls: [],
    importResult: null,
    held: null,
  }
}

function loadWithNative(opts = {}) {
  const native = opts.native || fakeNative()
  const hooks = Object.assign({}, opts.hooks || {})
  let plugin = null
  const emitNative = (payload) => plugin.emit('native.message', payload)
  const emitExited = (payload) => plugin.emit('native.exited', payload)
  const reply = (id, result) => Promise.resolve().then(() => emitNative({ message: { type: 'reply', id, ok: true, result } }))
  plugin = loadPlugin({
    now: opts.now === undefined ? NOW : opts.now,
    storage: opts.storage || storageWithAccounts(opts.accounts || [makeAccount()]),
    fetch: opts.fetch || (async (url) => pathOf(url) === '/v3/config' ? apiResponse({ agents: [{ name: 'cli', models: ['glm-5.3'] }], models: [{ id: 'glm-5.3', name: 'GLM-5.3' }] }) : apiResponse({})),
    prefs: opts.prefs,
    listener: opts.listener,
    hooks,
    native: {
      async start() {
        native.starts++
        if (native.startFail) throw new Error(native.startFail)
        if (native.silent) return null
        native.running = true
        Promise.resolve().then(() => emitNative({ message: { type: 'hello', version: '0.5.3', pid: 1234 } }))
        return null
      },
      async stop() { native.running = false; return null },
      async send(frame) {
        if (native.dropReplies.has(frame.type)) { native.held = frame; return null }
        if (frame.type === 'ping' && native.running) { reply(frame.id, { pong: true, version: native.info.version }); return null }
        if (frame.type === 'info') { reply(frame.id, native.info); return null }
        if (frame.type === 'reverse') {
          native.reverseCalls.push(frame)
          const port = Number(String(frame.listen).split(':').pop())
          Promise.resolve().then(() => {
            reply(frame.id, { listen: frame.listen, port })
            emitNative({ message: { type: 'reverse', id: frame.key, event: 'listening', listen: frame.listen, upstream: frame.upstream, port } })
          })
          return null
        }
        if (frame.type === 'reverseStop') {
          native.reverseCalls.push(frame)
          Promise.resolve().then(() => {
            emitNative({ message: { type: 'reverse', id: frame.key, event: 'stopped', listen: '' } })
            reply(frame.id, { stopped: true })
          })
          return null
        }
        if (frame.type === 'importRead') {
          native.importCalls.push(frame)
          reply(frame.id, native.importResult || { path: frame.path, name: 'accounts.json', size: 0, text: '' })
          return null
        }
        reply(frame.id, {})
        return null
      },
    },
  })
  return { p: plugin, native, emitNative, emitExited, hooks }
}

async function boot(opts = {}) {
  const h = loadWithNative(opts)
  const p = h.p
  await p.waitFor(() => p.listeners.has('WorkBuddy models'))
  await p.settle()
  await p.waitFor(() => p.store.get('prefs') && p.store.get('prefs').access && p.store.get('prefs').access.key)
  // Wait for the boot-time detection (or its failure) so tests start from a settled state.
  await p.waitFor(() => p.store.get('native-state') || native.startFail || native.silent, 400).catch(() => {})
  await p.settle()
  return h
}

test('manifest: native block, native permission, bundled companion file, about mentions Tier 3', () => {
  assert.equal(manifest.version, '0.5.30')
  const native = ext.native
  assert.ok(native && typeof native === 'object', 'native block exists')
  assert.equal(native.source, 'https://github.com/FJCPC-EDU/kettu-workbuddy')
  assert.equal(native.start, 'demand')
  assert.equal(native.headless, true)
  assert.ok(Array.isArray(native.programs) && native.programs.length >= 1)
  const win = native.programs.find((x) => x.platform === 'win32' && x.arch === 'x64')
  assert.ok(win && win.path === './sh.kettu/bin/kettu-workbuddy-win32-x64.exe')
  assert.ok(existsSync(new URL('../' + win.path.slice(2), import.meta.url)), 'companion binary is present in the package')
  assert.ok(ext.permissions.includes('native'), 'native permission declared')
  for (const locale of ['zh-CN', 'en']) {
    const about = manifest.locales[locale].about
    assert.ok(about.length <= 4000, locale + ' about length ' + about.length)
    assert.match(about, /Tier 3/, locale + ' about mentions Tier 3')
    assert.match(about, /native|伴随程序/, locale + ' about mentions the companion')
    assert.match(about, /\/workbuddy/, locale + ' about keeps /workbuddy')
  }
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(pkg.version, '0.5.30')
})

test('native handshake: companion starts, answers hello, info returns real LAN IPs; snapshot carries them without secrets', async () => {
  const { p, native } = await boot()
  await p.waitFor(() => p.store.get('native-state') && p.store.get('native-state').net)
  const snap = await p.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(snap.data.access.lanIp, '192.168.50.8', 'LAN IP auto-filled from the companion')
  assert.equal(snap.data.access.lanIpSource, 'native')
  assert.deepEqual(snap.data.access.lanIps, ['192.168.50.8', '10.0.0.5'], 'all adapters listed')
  assert.equal(snap.data.access.enabled, false, 'LAN access still off unless the user turns it on')
  assert.equal(snap.data.native.running, true)
  assert.equal(snap.data.native.hostname, 'fixture-host')
  const text = JSON.stringify(snap.data)
  assert.ok(!text.includes('secret-relay-token'), 'listener secret never in snapshot')
  assert.ok(!text.includes(p.store.get('prefs').access.key), 'user key never in snapshot')
  assert.equal(native.reverseCalls.length, 0, 'no proxy is started while LAN access is off')
  const saved = p.store.get('native-state')
  assert.equal(saved.net.primary, '192.168.50.8')
  assert.ok(!JSON.stringify(saved).includes('secret-relay-token'))
})

test('auto LAN IP: access.get exposes detected IP + adapter list; adapter switch is a manual override; auto restores detection; detect re-reads', async () => {
  const { p, native } = await boot()
  const info = await p.sendFromPanel({ type: 'access.get' }, (m) => m.type === 'access')
  assert.equal(info.data.lanIp, '192.168.50.8')
  assert.equal(info.data.lanIpSource, 'native')
  assert.deepEqual(info.data.lanIps, ['192.168.50.8', '10.0.0.5'])
  assert.equal(info.data.base.lan, '')
  assert.deepEqual(info.data.endpoints.lan, [])
  const picked = await p.sendFromPanel({ type: 'access.save', lanIp: '10.0.0.5' }, (m) => m.type === 'access' && m.data.lanIp === '10.0.0.5')
  assert.equal(picked.data.lanIpSource, 'manual')
  assert.equal(picked.data.lanOrigin, 'http://10.0.0.5:53111')
  assert.equal(picked.data.key, undefined)
  const auto = await p.sendFromPanel({ type: 'access.save', auto: true }, (m) => m.type === 'access' && m.data.lanIp === '192.168.50.8')
  assert.equal(auto.data.lanIpSource, 'native')
  native.info = Object.assign({}, native.info, { primary: '192.168.77.7', lanIps: [{ ip: '192.168.77.7', mask: '255.255.255.0', ifName: 'Ethernet', ifIndex: 0 }] })
  await p.sendFromPanel({ type: 'access.detect' }, (m) => m.type === 'toast' && /192\.168\.77\.7/.test(m.message || ''))
  const after = await p.sendFromPanel({ type: 'access.get' }, (m) => m.type === 'access' && m.data.lanIp === '192.168.77.7')
  assert.deepEqual(after.data.lanIps, ['192.168.77.7'])
})

test('fixed-address proxy: binds the LAN IPv4 for health checks on the listener port only while LAN access is on', async () => {
  const prefs = { registerProviders: false, access: { lan: false, key: '' } }
  const { p, native } = await boot({ prefs })
  await p.settle()
  assert.equal(native.reverseCalls.filter((c) => c.type === 'reverse').length, 0, 'LAN off: nothing is bound')
  await p.sendFromPanel({ type: 'access.save', lan: true }, (m) => m.type === 'snapshot' && m.data.access.enabled === true)
  await p.waitFor(() => native.reverseCalls.some((c) => c.type === 'reverse' && c.listen === '192.168.50.8:53111'))
  const accessNow = async () => (await p.sendFromPanel({ type: 'access.get' }, (m) => m.type === 'access')).data
  await p.waitFor(() => native.reverseCalls.some((c) => c.type === 'reverse' && c.listen === '192.168.50.8:53111'))
  for (let i = 0; i < 40 && !(await accessNow()).fixed.active; i++) await p.settle()
  const starts = native.reverseCalls.filter((c) => c.type === 'reverse')
  const lanStart = starts.find((c) => c.listen === '192.168.50.8:53111')
  assert.equal(lanStart.upstream, 'http://127.0.0.1:53111')
  assert.equal(lanStart.token, 'secret-relay-token')
  assert.ok(!starts.some((c) => c.listen === '127.0.0.1:53111'), 'the loopback port stays with Kettu\'s listener; the companion binds only the LAN address')
  const info = await p.sendFromPanel({ type: 'access.get' }, (m) => m.type === 'access')
  assert.equal(info.data.fixed.active, true)
  assert.equal(info.data.fixed.lan, 'http://192.168.50.8:53111/health')
  assert.equal(info.data.fixed.loopback, '')
  assert.equal(info.data.base.lan, '')
  const snap = await p.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(snap.data.access.reverse.active, true)
  assert.ok(!JSON.stringify(snap.data).includes('secret-relay-token'), 'proxy state in the snapshot has no secret')
  assert.deepEqual(info.data.fixedEndpoints.lan, [])
  assert.deepEqual(info.data.endpoints.lan, [])
  const before = p.clipboard.length
  await p.sendFromPanel({ type: 'access.copy', kind: 'base', host: 'fixed' }, (m) => m.type === 'toast')
  assert.equal(p.clipboard[before], 'http://192.168.50.8:53111/health')
  const prevStarts = native.reverseCalls.filter((c) => c.type === 'reverse').length
  await p.sendFromPanel({ type: 'access.save', lanIp: '10.0.0.5' }, (m) => m.type === 'snapshot' && m.data.access.lanIp === '10.0.0.5')
  await p.waitFor(() => native.reverseCalls.some((c) => c.type === 'reverse' && c.listen === '10.0.0.5:53111'))
  await p.settle()
  assert.ok(native.reverseCalls.filter((c) => c.type === 'reverse').length > prevStarts, 'adapter switch re-binds the proxy')
  const stopsBefore = native.reverseCalls.filter((c) => c.type === 'reverseStop').length
  await p.sendFromPanel({ type: 'access.save', lan: false }, (m) => m.type === 'snapshot' && m.data.access.enabled === false)
  await p.waitFor(() => native.reverseCalls.filter((c) => c.type === 'reverseStop').length > stopsBefore)
  const infoOff = await p.sendFromPanel({ type: 'access.get' }, (m) => m.type === 'access' && m.data.enabled === false)
  assert.equal(infoOff.data.fixed.active, false)
  assert.equal(infoOff.data.fixed.lan, '')
})

test('fixed-address source restore: a request carrying the listener secret header is attributed to X-Real-IP/X-Forwarded-For; forged headers are ignored', async () => {
  const { p, hooks } = await boot({ prefs: { registerProviders: false, access: { lan: true, key: '' } } })
  const key = p.store.get('prefs').access.key
  const proxied = { 'x-wb-relay-secret': 'secret-relay-token', 'x-real-ip': '192.168.50.99', 'x-forwarded-for': '192.168.50.99, 10.0.0.1' }
  assert.equal(hooks.wbReverseRealFrom({ headers: proxied }), '192.168.50.99')
  assert.equal(hooks.wbReverseRealFrom({ headers: { 'x-wb-relay-secret': 'secret-relay-token', 'x-forwarded-for': '192.168.50.99, 10.0.0.1' } }), '192.168.50.99')
  assert.equal(hooks.wbReverseRealFrom({ headers: { 'x-real-ip': '127.0.0.1' } }), undefined, 'no secret header: header ignored')
  assert.equal(hooks.wbReverseRealFrom({ headers: { 'x-wb-relay-secret': 'wrong', 'x-real-ip': '127.0.0.1' } }), undefined, 'wrong secret: ignored')
  assert.equal(hooks.wbReverseRealFrom({ headers: { 'x-wb-relay-secret': 'secret-relay-token' } }), undefined, 'no forwarding header: stays event.from')
  // A request emitted with the companion's headers is handled by the same wbAccessResolve rules:
  // on loopback the script cannot tell whether Kettu itself injected the headers, so the
  // end-to-end authorization of a proxied LAN request is covered by the Go proxy test
  // (X-WB-Relay-Secret + X-Real-IP) and by wbAccessResolve's from handling in access-0425.
  const req = async (path, headers, from) => (await p.emit('network.request', { id: 'r-' + Math.random().toString(36).slice(2), listener: 'WorkBuddy models', method: 'GET', path, headers: headers || {}, from }))[0]
  assert.equal((await req('/workbuddy/v1/models', Object.assign({}, proxied, { authorization: 'Bearer ' + key }), '192.168.50.99')).status, 403)
  assert.equal((await req('/workbuddy/v1/models', Object.assign({}, proxied, { authorization: 'Bearer wrong-key-123' }), '192.168.50.99')).status, 401)
  assert.equal((await req('/workbuddy/v1/models', { authorization: 'Bearer ' + key }, '192.168.50.99')).status, 403)
  assert.equal((await req('/workbuddy/v1/models', { 'x-api-key': key }, '192.168.50.99')).status, 403)
  assert.equal((await req('/workbuddy/v1/models', { authorization: 'Bearer ' + key }, '127.0.0.1')).status, 200)
  assert.equal((await req('/v1/models', { authorization: 'Bearer ' + key }, '192.168.50.99')).status, 403)
  assert.equal((await req('/v1/models', {}, '192.168.50.99')).status, 401, 'LAN source on raw /v1 needs the key')
  assert.equal((await req('/u/v1/models', { authorization: 'Bearer ' + key }, '192.168.50.99')).status, 403, 'legacy paths are local only')
  assert.equal((await req('/health', {}, '192.168.50.99')).status, 200)
  assert.equal((await req('/workbuddy/v1/models', { ...proxied, 'x-api-key': key }, '127.0.0.1')).status, 403)
  assert.equal((await req('/workbuddy/v1/models', { 'x-real-ip': '127.0.0.1', 'x-api-key': key }, '127.0.0.1')).status, 403)
})

test('native request timeout: an unanswered request rejects with a timeout code and the pending entry is dropped', async () => {
  const { p, native, hooks } = await boot()
  native.dropReplies.add('hold')
  await assert.rejects(hooks.wbNativeRequest('hold', {}, 60), /timed out/)
  assert.equal(hooks.wbNative.pending.size, 0)
  native.dropReplies.delete('hold')
  const res = await hooks.wbNativeRequest('ping', {}, 500)
  assert.ok(res && typeof res === 'object')
})

test('native.exited: clean stop is not restarted; consecutive self-exits restart on a backoff, at most 3 times, then stay down', async () => {
  const { p, native, emitExited, emitNative } = await boot()
  // A requested stop never restarts.
  const before = native.starts
  await emitExited({ outcome: 'stopped', exitCode: 0, signal: null })
  await p.settle(); await p.settle()
  assert.equal(native.starts, before, 'stopped outcome is not restarted')
  // After a hello, a crashed restart that never says hello again keeps counting: the 4th
  // consecutive self-exit stops the restart loop.
  native.silent = true
  await emitNative({ message: { type: 'hello', version: '0.5.3', pid: 1235 } })
  await emitExited({ outcome: 'ended', exitCode: 1, signal: null }) // count 1 -> restart scheduled
  await p.waitFor(() => native.starts >= before + 1, 3000)
  await emitExited({ outcome: 'ended', exitCode: 1, signal: null }) // count 2 -> restart
  await p.waitFor(() => native.starts >= before + 2, 3000)
  await emitExited({ outcome: 'ended', exitCode: 1, signal: null }) // count 3 -> restart
  await p.waitFor(() => native.starts >= before + 3, 3000)
  await emitExited({ outcome: 'ended', exitCode: 1, signal: null }) // count 4 -> stop retrying
  await p.settle(); await p.settle()
  assert.equal(native.starts, before + 3, 'at most 3 restarts')
  await emitExited({ outcome: 'down', exitCode: 1, signal: null })
  await p.settle()
  assert.equal(native.starts, before + 3, 'down outcome is never retried')
  await emitNative({ message: { type: 'unknown-future-kind', x: 1 } })
  await emitNative({ message: { type: 'log', level: 'info', text: 'hello from companion' } })
  await emitNative({ message: null })
  const snap = await p.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(snap.data.native.running, false)
})

test('tier 2 degradation: when native.start fails (no program / older Kettu) LAN IP falls back to typed input, no proxy, no crash', async () => {
  const native = fakeNative({ startFail: 'The plugin brings no program for this computer: its system or architecture' })
  const prefs = { registerProviders: false, access: { lan: true, key: '', lanIp: '192.168.31.20' } }
  const { p } = await boot({ native, prefs })
  const snap = await p.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(snap.data.access.lanIp, '192.168.31.20', 'typed LAN IP still works')
  assert.equal(snap.data.access.lanIpSource, 'manual')
  assert.equal(snap.data.access.lanIps.length, 0)
  assert.equal(snap.data.native.running, false)
  assert.equal(native.reverseCalls.length, 0, 'no proxy without the companion')
  const [ans] = await p.emit('network.request', { id: 'deg-1', listener: 'WorkBuddy models', method: 'GET', path: '/v1/models' })
  assert.equal(ans.status, 200)
  await p.sendFromPanel({ type: 'access.detect' }, (m) => m.type === 'toast' && /未读到局域网 IP/.test(m.message || ''))
  assert.equal(snap.data.workbuddyStatus.nativeLoginSupported, false)
})

test('tier 2 degradation: the harness hook nativeUnavailable skips native.start entirely', async () => {
  const native = fakeNative()
  const { p } = await boot({ native, hooks: { nativeUnavailable: true } })
  await p.settle()
  assert.equal(native.starts, 0, 'never calls native.start when native is unavailable')
  const snap = await p.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(snap.data.access.lanIp, '')
  assert.equal(snap.data.native.state, 'unknown')
})

test('a transient host stop during load is retried once ready, independently of desktop login support', async () => {
  const native = fakeNative({ startFail: 'The plugin was stopped.' })
  const { p } = await boot({ native, prefs: { registerProviders: false, access: { lan: false, lanIp: '192.168.31.20' } } })
  native.startFail = ''
  await p.emit('background.wake')
  await p.waitFor(() => native.running, 500)
  await p.settle()
  const snap = (await p.sendFromPanel({ type: 'hello' }, m => m.type === 'snapshot')).data
  assert.equal(snap.native.running, true)
  assert.equal(snap.native.lastError, '')
  assert.equal(snap.native.version, '0.5.3')
  assert.deepEqual(snap.native, snap.access.native)
  assert.equal(snap.workbuddyStatus.nativeLoginSupported, false)
  const [status] = await p.emit('view.data', { view: 'status', locale: 'zh-CN' })
  assert.equal(status.fields.find(f => f.label === '原生伴随程序').value, '运行中 · 0.5.3')
  assert.equal(snap.access.lanIp, '192.168.31.20')
  assert.equal(snap.access.enabled, false)
  assert.deepEqual(native.reverseCalls, [])
  assert.ok(native.starts <= 4)
})

test('a stopped host and a user stop are distinct and saved network data cannot prove liveness', async () => {
  const native = fakeNative({ startFail: 'The plugin was stopped.' })
  const { p, emitExited } = await boot({ native, storage: { 'native-state': { net: { at: NOW - 5000, version: '0.5.2', primary: '192.168.25.8' } } } })
  for (let i = 0; i < 8; i++) await p.emit('background.wake')
  assert.ok(native.starts > 1 && native.starts <= 4)
  const [access, toast, snapshot] = await p.sendFromPanel({ type: 'access.detect' })
  assert.equal(access.data.native.running, false)
  assert.equal(toast.tone, 'error')
  assert.equal(snapshot.data.native.version, '')
  assert.equal(snapshot.data.native.reason, 'start')
  const [status] = await p.emit('view.data', { view: 'status', locale: 'en' })
  assert.equal(status.fields.find(f => f.label === 'Native companion').value, 'Disconnected')
  await emitExited({ outcome: 'stopped' })
  native.startFail = ''
  const before = native.starts
  await p.emit('background.wake')
  await p.sendFromPanel({ type: 'access.detect' })
  assert.equal(native.starts, before)
  assert.equal(p.snapshot().native.reason, 'stopped')
})

test('an existing companion answers a correlated ping when its hello went to the previous script', async () => {
  const native = fakeNative()
  native.running = native.silent = true
  const { p } = await boot({ native })
  await p.waitFor(() => p.store.get('native-state'))
  const snap = (await p.sendFromPanel({ type: 'hello' }, m => m.type === 'snapshot')).data
  assert.equal(snap.native.running, true)
  assert.equal(p.nativeSent.filter(f => f.type === 'ping').length, 1)
  assert.equal(native.starts, 1)
  assert.equal(native.reverseCalls.length, 0)
})

test('host permission failures do not retry or expose raw program errors to the panel', async () => {
  const native = fakeNative({ startFail: 'permission denied at fixture-private-directory' })
  const { p } = await boot({ native })
  await p.emit('background.wake')
  const snap = (await p.sendFromPanel({ type: 'workbuddyStatus.refresh' }, m => m.type === 'snapshot')).data
  assert.equal(snap.native.reason, 'permission')
  assert.equal(native.starts, 1)
  assert.doesNotMatch(JSON.stringify([snap, p.logs]), /fixture-private-directory/)
})

test('silent companion: runs but never says hello -> degrades and is not started again in a loop', async () => {
  const native = fakeNative()
  native.silent = true
  const { p } = await boot({ native })
  await p.settle()
  const snap = await p.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(snap.data.native.running, false)
  assert.equal(snap.data.access.lanIp, '', 'no detected LAN IP without a companion')
  const starts = native.starts
  await p.settle()
  assert.equal(native.starts, starts, 'silent companion is not started again in a loop')
})

test('obsolete file-login messages do not read any file through the companion', async () => {
  const native = fakeNative()
  const { p } = await boot({ native })
  const ids = p.store.get('account-index')
  for (const path of ['C:/fixtures/wb-accounts.json', '']) {
    const reply = await p.sendFromPanel({ type: 'account.importPath', path }, m => m.type === 'error')
    assert.match(reply.message, /未知操作/)
  }
  assert.equal(native.importCalls.length, 0)
  assert.deepEqual(p.store.get('account-index'), ids)
})

test('status output mentions the auto-detected LAN IP and fixed address when LAN access is on', async () => {
  const { p, native } = await boot({ prefs: { registerProviders: false, access: { lan: true, key: '' } } })
  await p.waitFor(() => p.store.get('native-state') && p.store.get('native-state').net)
  await p.waitFor(() => native.reverseCalls.some((c) => c.type === 'reverse' && c.listen === '192.168.50.8:53111'), 3000)
  await p.settle()
  let text = await p.exports.status()
  for (let i = 0; i < 20 && !/固定地址/.test(text); i++) { await p.settle(); text = await p.exports.status() }
  assert.match(text, /局域网访问开启：本机局域网 IP 192\.168\.50\.8（自动读取）/)
  assert.match(text, /固定地址 http:\/\/192\.168\.50\.8:53111\/health/)
})

test('panel UI: LAN block shows companion status, detected-IP chips (switch + detect) and the fixed-address health URL', async () => {
  const vm = await import('node:vm')
  const { readFileSync } = await import('node:fs')
  const { createFakeClock, createFakeDocument, createFakeHost } = await import('./ui-dom.mjs')
  const panelCode = readFileSync(new URL('../sh.kettu/ui/panel.js', import.meta.url), 'utf8')
  const doc = createFakeDocument()
  const clock = createFakeClock()
  const host = createFakeHost({ theme: 'light', locale: 'zh-CN' })
  const make = (tag, id) => { const node = doc.createElement(tag); if (id) node.setAttribute('id', id); return node }
  for (const [tag, id] of [['h1', 'title'], ['span', 'version'], ['span', 'headline'], ['button', 'refresh-btn'], ['div', 'job-banner'], ['div', 'toast']]) doc.documentElement.append(make(tag, id))
  const tabs = make('nav', 'tabs'); doc.documentElement.append(tabs)
  const main = make('main', 'main'); doc.documentElement.append(main)
  for (const name of ['accounts', 'usage', 'tasks', 'provider', 'settings', 'log', 'live']) { const tab = make('button', 'tab-' + name); tab.className = 'tab'; tab.dataset.tab = name; tabs.append(tab); const sec = make('section', 'panel-' + name); sec.className = 'panel'; main.append(sec) }
  const sandbox = { document: doc, kettu: host.kettu, console, setTimeout: (fn, ms) => clock.setTimeout(fn, ms), clearTimeout: (id) => clock.clearTimeout(id), setInterval: (fn, ms) => clock.setInterval(fn, ms), clearInterval: (id) => clock.clearInterval(id), getComputedStyle: () => ({ getPropertyValue: () => '' }), matchMedia: () => ({ matches: false }) }
  vm.createContext(sandbox); vm.runInContext(panelCode, sandbox, { filename: 'panel.js' })
  const textOf = (node) => { if (!node) return ''; let out = String(node._text || ''); for (const c of node.children || []) out += ' ' + textOf(c); return out.replace(/\s+/g, ' ').trim() }
  const now = Date.now()
  const access = {
    running: true, enabled: true, hasKey: true, keyTail: 'cdef', port: 57675, loopbackOrigin: 'http://127.0.0.1:57675', lanIp: '192.168.50.8', lanIps: ['192.168.50.8', '10.0.0.5'], lanIpSource: 'native', lanOrigin: 'http://192.168.50.8:57675',
    native: { state: 'running', running: true, version: '0.5.3', hostname: 'fixture-host' },
    reverse: { wanted: true, active: true, mode: 'lan', listen: '192.168.50.8:57675', port: 57675, event: 'listening', error: '' },
    key: 'wk-0123456789abcdef0123456789abcdef', authHeader: 'Authorization: Bearer ' + 'wk-0123456789abcdef0123456789abcdef',
    base: { loopback: 'http://127.0.0.1:57675/secret-relay-token/workbuddy/v1', lan: '' },
    fixed: { active: true, port: 57675, loopback: '', lan: 'http://192.168.50.8:57675/health', error: '' },
    endpoints: { loopback: [{ id: 'chat', method: 'POST', path: '/workbuddy/v1/chat/completions', url: 'http://127.0.0.1:57675/secret-relay-token/workbuddy/v1/chat/completions', zh: '聊天', en: 'Chat' }], lan: [] },
    fixedEndpoints: { loopback: [], lan: [] },
  }
  const snap = { type: 'snapshot', data: { version: '0.5.3', now, busy: false, forward: { running: true, port: 57675, stats: {} }, live: [], liveLimit: 200, creditUsage: { day: '2026-12-27', total: 0, estimated: 0, count: 0, byAccount: {} }, usage: { day: '2026-12-27', total: 0, estimated: 0, count: 0, callsTotal: 0, tokensTotal: 0, mediaCalls: 0, mediaCredits: 0, accounts: [], models: [], kinds: [], sources: { http: { credits: 0, calls: 0 }, mcp: { credits: 0, calls: 0 } }, history: [] }, mcp: { name: 'workbuddy-media', registered: true, error: '' }, access, native: access.native, accounts: [], logins: [], job: null, log: [], providers: { workbuddy: { site: 'workbuddy', name: 'WorkBuddy (国内版)', id: 'cn', enabled: true, registered: true, hasAccounts: false, models: 0, available: [], media: [], services: [], catalogStale: false, lastError: '', placeholder: 'login' }, 'workbuddy-ai': { site: 'workbuddy-ai', name: 'WorkBuddy AI (国际版)', id: 'ai', enabled: true, registered: true, hasAccounts: false, models: 0, available: [], media: [], services: [], catalogStale: false, lastError: '', placeholder: 'login' } }, taskList: { accounts: [] }, settings: { autoCheckin: true, checkinTime: '09:05', checkinTimes: ['09:05'], notify: true, registerProviders: true, statusbarPin: true, liveLimit: 200, mediaCatalog: true, routing: { mode: 'smart', accounts: {}, manual: {} } }, relay: { origin: 'http://127.0.0.1:57675', defaultOrigin: 'http://127.0.0.1:57675' }, schedule: { nextCheckin: null }, actions: [], sites: [] } }
  host.emit(snap); clock.advance(80)
  doc.getElementById('tab-settings').click()
  doc.querySelector('.access-show').click()
  host.emit({ type: 'access', data: access }); clock.advance(80)
  const settings = doc.getElementById('panel-settings')
  const text = textOf(settings)
  for (const piece of ['原生伴随程序', '运行中（版本 0.5.3）', '主机 fixture-host', '本机局域网 IP · 自动读取', '重新探测', '192.168.50.8', '10.0.0.5', '局域网健康检查地址', 'http://192.168.50.8:57675/health']) assert.ok(text.includes(piece), 'settings shows ' + piece + ' :: ' + text.slice(0, 300))
  assert.ok(text.includes('http://192.168.50.8:57675/health'), 'LAN only advertises health')
  assert.ok(text.includes('http://127.0.0.1:57675/secret-relay-token/workbuddy/v1') || !text.includes('secret-relay-token'), 'legacy loopback base still available for compatibility')
  // Clicking an adapter chip saves it as the LAN IP.
  host.clearPosted()
  const chip = settings.querySelectorAll('.access-lanip-chip').find((b) => textOf(b).includes('10.0.0.5'))
  assert.ok(chip, 'adapter chip for 10.0.0.5 rendered')
  chip.click()
  assert.deepEqual(host.requests('access.save'), [{ type: 'access.save', lanIp: '10.0.0.5' }])
  // The adapter click set accessBusy; the access reply that follows clears it in the real flow.
  host.emit({ type: 'access', data: access }); clock.advance(80)
  // Detect button posts access.detect.
  host.clearPosted()
  const detect = doc.getElementById('panel-settings').querySelector('.access-detect')
  assert.ok(detect, 'detect button rendered')
  detect.click()
  assert.deepEqual(host.requests('access.detect'), [{ type: 'access.detect' }])
  host.emit({ type: 'access', data: access }); clock.advance(80)
  // The LAN address never appears in the model list.
  const fixedText = textOf(doc.getElementById('panel-settings'))
  assert.ok(fixedText.includes('http://127.0.0.1:57675/secret-relay-token/workbuddy/v1/chat/completions'))
  assert.ok(!fixedText.includes('http://192.168.50.8:57675/workbuddy'))
  assert.equal(settings.querySelector('[data-host="fixed"]'), null)
})


test('W15 wake refreshes stale adapters, changes the bound address, and does not restart a stopped/down companion', async () => {
  const native = fakeNative()
  const { p, emitExited } = await boot({ native, prefs: { registerProviders: false, autoCheckin: false, access: { lan: true } } })
  await p.waitFor(() => native.reverseCalls.some((f) => f.type === 'reverse'))
  const before = native.starts
  native.info = { ...native.info, primary: '192.168.42.7', lanIps: [{ ip: '192.168.42.7', ifName: 'Fixture LAN' }] }
  p.clock.now += 11 * 60 * 1000
  await p.emit('background.wake', {})
  assert.match(native.reverseCalls.filter((f) => f.type === 'reverse').at(-1).listen, /^192\.168\.42\.7:/)
  const oldInfo = p.nativeSent.filter((f) => f.type === 'info').length
  await p.emit('background.wake', {})
  assert.equal(p.nativeSent.filter((f) => f.type === 'info').length, oldInfo)
  await emitExited({ outcome: 'stopped' })
  await p.emit('background.wake', {})
  assert.equal(native.starts, before)
  await emitExited({ outcome: 'down' })
  await p.emit('background.wake', {})
  assert.equal(native.starts, before)
})
