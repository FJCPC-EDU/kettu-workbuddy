import test from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin } from './helpers.mjs'

const FIXED = 'http://127.0.0.1:57675'
const RANDOM = 'http://127.0.0.1:53111/secret-relay-token'
const BUSY = 'Port 57675 is in use on this computer. Ask for another, or leave "port" out to get a free one'

function busyListener(state, opts) {
  if (opts.port === 57675) {
    state.fixed++
    if (state.busy) throw new Error(BUSY)
    return { url: FIXED + '/secret-relay-token', handle: 'lh-fixed', port: 57675 }
  }
  state.random++
  return { url: RANDOM, handle: 'lh-random', port: 53111 }
}

test('fixed relay port: retries the pinned port instead of immediately falling back', async () => {
  const state = { fixed: 0, random: 0, busy: true }
  const calls = []
  const plugin = loadPlugin({
    settings: { relay_origin: FIXED },
    listen: async (opts) => {
      calls.push(opts)
      if (opts.port === 57675 && state.fixed < 3) {
        state.fixed++
        throw new Error(BUSY)
      }
      if (opts.port === 57675) {
        state.fixed++
        return { url: FIXED + '/secret-relay-token', handle: 'lh-fixed', port: 57675 }
      }
      state.random++
      return { url: RANDOM, handle: 'lh-random', port: 53111 }
    },
  })
  await plugin.waitFor(() => plugin.providers.has('cn') && !plugin.providers.has('ai'))
  assert.equal(state.fixed, 4)
  assert.equal(state.random, 0)
  assert.ok(calls.every((c) => c.port === 57675), 'never asks for a random port inside the retry window')
  assert.equal(plugin.providers.get('cn').baseUrl, FIXED + '/secret-relay-token/v1/cn')
  const snap = await plugin.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(snap.data.relay.origin, FIXED)
  assert.equal(snap.data.relay.preferredOrigin, FIXED)
  assert.equal(snap.data.relay.blocked, false)
  assert.equal(snap.data.providers.workbuddy.needsRelayOrigin, false)
  assert.equal(snap.data.providers.workbuddy.relayConflict, false)
})

test('a Kettu loopback refusal is reported as needsRelayOrigin with an actionable message', async () => {
  const plugin = loadPlugin({
    settings: { relay_origin: FIXED },
    providerError: '127.0.0.1 is on this computer or a private network, which "network:*" leaves out. The user has to enter the address in one of the plugin settings of type "url", with the permission "network.custom".',
  })
  await plugin.settle()
  const snap = await plugin.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(snap.data.providers.workbuddy.registered, false)
  assert.equal(snap.data.providers.workbuddy.needsRelayOrigin, true)
  assert.ok(snap.data.providers.workbuddy.lastError.startsWith('模型供应商转发地址未被 Kettu 允许：'), snap.data.providers.workbuddy.lastError)
})

test('busy relay port with native companion: probe + loopback reverse keeps the allowed origin', async () => {
  const state = { fixed: 0, random: 0, busy: true }
  const native = { reverse: [], running: false, starts: 0 }
  let plugin = null
  const emit = (message) => plugin.emit('native.message', { message })
  const reply = (id, result) => Promise.resolve().then(() => emit({ type: 'reply', id, ok: true, result }))
  const nativeCalls = {
    async start() {
      native.starts++
      native.running = true
      Promise.resolve().then(() => emit({ type: 'hello', version: '0.5.3', pid: 1 }))
      return null
    },
    async stop() { native.running = false; return null },
    async send(frame) {
      if (frame.type === 'info') {
        reply(frame.id, { hostname: 'fixture', os: 'windows', arch: 'amd64', primary: '192.168.50.8', version: '0.5.3', lanIps: [{ ip: '192.168.50.8', mask: '255.255.255.0', ifName: 'Wi-Fi', ifIndex: 0 }], allIps: [{ ip: '127.0.0.1' }] })
        return null
      }
      if (frame.type === 'probe') {
        reply(frame.id, { host: frame.host, port: frame.port, ok: false, ms: 0 })
        return null
      }
      if (frame.type === 'reverse') {
        native.reverse.push(frame)
        const port = Number(String(frame.listen).split(':').pop()) || 0
        Promise.resolve().then(() => {
          reply(frame.id, { listen: frame.listen, port })
          emit({ type: 'reverse', id: frame.key, event: 'listening', listen: frame.listen, upstream: frame.upstream, port })
        })
        return null
      }
      if (frame.type === 'reverseStop') {
        Promise.resolve().then(() => {
          reply(frame.id, { stopped: true })
          emit({ type: 'reverse', id: frame.key, event: 'stopped', listen: '' })
        })
        return null
      }
      reply(frame.id, {})
      return null
    },
  }
  plugin = loadPlugin({
    settings: { relay_origin: FIXED },
    native: nativeCalls,
    listen: async (opts) => busyListener(state, opts),
  })
  await plugin.waitFor(() => plugin.providers.has('cn'))
  const loop = native.reverse.find((c) => c.key === 'fixed-loop')
  assert.ok(loop, 'the companion starts a loopback reverse proxy')
  assert.equal(loop.listen, '127.0.0.1:57675')
  assert.equal(loop.upstream, 'http://127.0.0.1:53111')
  assert.equal(loop.token, 'secret-relay-token')
  assert.equal(state.fixed, 10)
  assert.equal(state.random, 1)
  assert.equal(plugin.providers.get('cn').baseUrl, FIXED + '/secret-relay-token/v1/cn')
  const snap = await plugin.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(snap.data.relay.origin, FIXED)
  assert.equal(snap.data.relay.blocked, false)
  assert.equal(snap.data.providers.workbuddy.registered, true)
  assert.equal(snap.data.providers.workbuddy.relayConflict, false)
})

test('busy relay port without native: no mismatched provider is registered and the conflict is explicit', async () => {
  const state = { fixed: 0, random: 0, busy: true }
  const plugin = loadPlugin({
    settings: { relay_origin: FIXED },
    listen: async (opts) => busyListener(state, opts),
  })
  await plugin.waitFor(() => {
    const saved = plugin.store.get('providers')
    return !!(saved && saved.workbuddy && saved.workbuddy.relayConflict)
  })
  assert.equal(state.fixed, 10)
  assert.equal(state.random, 1)
  assert.equal(plugin.providers.size, 0, 'nothing is registered at the random fallback origin')
  const snap = await plugin.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(snap.data.relay.blocked, true)
  assert.equal(snap.data.relay.preferredOrigin, FIXED)
  assert.ok(snap.data.relay.error.includes('57675'))
  assert.ok(snap.data.relay.error.includes('占用'))
  assert.equal(snap.data.providers.workbuddy.registered, false)
  assert.equal(snap.data.providers.workbuddy.relayConflict, true)
  assert.equal(snap.data.providers.workbuddy.needsRelayOrigin, false)
  assert.ok(snap.data.providers.workbuddy.lastError.includes('占用'))
  for (const old of ['末尾', '设置页', '手工']) assert.ok(!snap.data.providers.workbuddy.lastError.includes(old))
})

test('when the pinned port frees later, the listener moves back and providers re-register without settings.changed', async () => {
  const state = { fixed: 0, random: 0, busy: true }
  const plugin = loadPlugin({
    settings: { relay_origin: FIXED },
    listen: async (opts) => busyListener(state, opts),
  })
  await plugin.waitFor(() => {
    const saved = plugin.store.get('providers')
    return !!(saved && saved.workbuddy && saved.workbuddy.relayConflict)
  })
  assert.equal(plugin.providers.size, 0)
  state.busy = false
  await plugin.emit('background.wake', { name: 'default' })
  await plugin.waitFor(() => plugin.providers.has('cn') && !plugin.providers.has('ai'))
  assert.equal(state.fixed, 11, 'the degraded listener retries the pinned port once on the next tick')
  assert.equal(plugin.providers.get('cn').baseUrl, FIXED + '/secret-relay-token/v1/cn')
  const snap = await plugin.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(snap.data.relay.origin, FIXED)
  assert.equal(snap.data.relay.blocked, false)
  assert.equal(snap.data.providers.workbuddy.registered, true)
  assert.equal(snap.data.providers.workbuddy.relayConflict, false)
})

test('first bind and later checks honor the effective relay_origin setting (trailing slash or a legacy saved port)', async () => {
  let requested = 0
  const plugin = loadPlugin({
    settings: { relay_origin: 'http://127.0.0.1:65502/' },
    listen: async (opts) => {
      requested = opts.port || requested
      return { url: 'http://127.0.0.1:65502/secret-relay-token', handle: 'lh-legacy', port: 65502 }
    },
  })
  await plugin.waitFor(() => plugin.providers.has('cn'))
  assert.equal(requested, 65502, 'reuse a saved custom port on the first bind')
  await plugin.emit('background.wake', { name: 'default' })
  assert.equal(requested, 65502)
  assert.equal(plugin.providers.get('cn').baseUrl, 'http://127.0.0.1:65502/secret-relay-token/v1/cn')
})

for (const migrated of [true, false]) test('listener preserves the URL key for upgraded=' + migrated + ' and shows CodeBuddy', async () => {
  let storage = migrated ? { 'boot-version': '0.5.19' } : {}
  const expected = migrated ? 'WorkBuddy models' : 'CodeBuddy models'
  for (let reload = 0; reload < 2; reload++) {
    const p = loadPlugin({ storage, listen: async ({ name }) => ({ url: FIXED + '/' + (name === expected ? 'listener-old' : 'changed'), handle: 'listener' }) })
    await p.waitFor(() => p.providers.has('cn'))
    assert.deepEqual([...p.listeners.keys()], [expected])
    assert.equal(p.providers.get('cn').baseUrl, FIXED + '/listener-old/v1/cn')
    const snapshot = (await p.sendFromPanel({type:'hello'}, m => m.type==='snapshot')).data
    assert.equal(snapshot.access.listenerName, 'CodeBuddy models')
    assert.doesNotMatch(JSON.stringify(snapshot), /WorkBuddy models|listener-old/)
    storage = Object.fromEntries(p.store)
  }
})
