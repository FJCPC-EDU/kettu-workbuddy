import test from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin, makeAccount, storageWithAccounts } from './helpers.mjs'

test('device token settings: detects a Kettu-installed CodeBuddy SDK and shows when a token is active', async () => {
  const account = makeAccount({ id: 'wb_dt1', name: '令牌号' })
  const native = { running: false, starts: 0 }
  let plugin = null
  const emit = (message) => plugin.emit('native.message', { message })
  const reply = (id, result) => Promise.resolve().then(() => emit({ type: 'reply', id, ok: true, result }))
  const nativeCalls = {
    async start() {
      native.starts++
      native.running = true
      Promise.resolve().then(() => emit({ type: 'hello', version: '0.5.14', pid: 1 }))
      return null
    },
    async stop() { native.running = false; return null },
    async send(frame) {
      if (frame.type === 'info') {
        reply(frame.id, { hostname: 'fixture', os: 'windows', arch: 'amd64', primary: '192.168.1.5', version: '0.5.14', lanIps: [], allIps: [] })
        return null
      }
      if (frame.type === 'deviceTokenStatus') {
        reply(frame.id, { found: [{ client: 'cli', sdk: 'C:/Users/x/.kettu/harnesses/codebuddy/2.192.0/node_modules/@tencent-ai/codebuddy-code/vendor/turing/win32-x64', program: 'C:/Program Files/nodejs/node.exe' }], count: 1 })
        return null
      }
      if (frame.type === 'deviceToken') {
        reply(frame.id, { ready: true, bytes: 12, client: 'cli', sdk: 'C:/sdk', token: 'v3:testtoken' })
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
  const toast = await plugin.sendFromPanel({ type: 'deviceToken.refresh' }, (m) => m.type === 'toast')
  assert.match(toast.message, /生效/)
  const after = await plugin.sendFromPanel({ type: 'snapshot' }, (m) => m.type === 'snapshot')
  assert.equal(after.data.deviceToken.ready, true)
  assert.equal(after.data.deviceToken.source, 'native-sdk')
})
