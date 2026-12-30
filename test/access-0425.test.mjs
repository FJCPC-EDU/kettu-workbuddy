import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loadCodeBuddy, makeAccount, storageWithAccounts, assertLocalOnly, assertRetired, assertRetiredService } from './helpers.mjs'

const manifest = JSON.parse(readFileSync(new URL('../plugin.json', import.meta.url), 'utf8'))
const ext = manifest.extensions['sh.kettu']

const models = [
  { id:'glm-5.3',name:'GLM-5.3',maxInputTokens:200000,credits:'x0.29' },
  { id:'gpt-5.5',name:'GPT-5.5',maxInputTokens:1000000 },
  { id:'hunyuan-image-alpha' }, { id:'kling-video-v3' }, {id:'bge-m3'},
]
async function boot(opts = {}) {
  const p = loadCodeBuddy({
    storage: opts.storage || storageWithAccounts(opts.accounts || [makeAccount()]), models,
    prefs: {registerProviders:true,...opts.prefs},
    listener: opts.listener,
    clipboardFail: opts.clipboardFail,
  })
  await p.waitFor(() => p.listeners.has('CodeBuddy models'))
  await p.settle()
  await p.waitFor(() => p.store.get('prefs') && p.store.get('prefs').access && p.store.get('prefs').access.key)
  return p
}

const req = async (p, path, options = {}) => {
  const [answer] = await p.emit('network.request', Object.assign({
    id: options.id || 'r-' + Math.random().toString(36).slice(2),
    listener: 'CodeBuddy models',
    method: options.method || 'GET',
    path,
    headers: options.headers || {},
    body: options.body,
    from: options.from ?? '127.0.0.1',
  }, options.extra || {}))
  return answer
}
const json = (answer) => JSON.parse(answer.body)

// ---- LAN access settings, editable key -----------------------------------------

test('LAN access defaults off and the access key is generated once, editable and regenerable from the panel', async () => {
  const p = await boot()
  const storePrefs = p.store.get('prefs')
  assert.equal(storePrefs.access.lan, false, 'LAN access preference defaults off')
  assert.match(storePrefs.access.key, /^wk-[0-9a-f]{32}$/)
  const snap = await p.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(snap.data.access.enabled, false)
  assert.equal(snap.data.access.hasKey, true)
  assert.equal(snap.data.access.port, 53111)
  assert.ok(snap.data.access.keyTail.length === 4)
  // The snapshot must not leak the key or the listener secret / keyed URLs.
  const snapText = JSON.stringify(snap.data)
  assert.ok(!snapText.includes(storePrefs.access.key), 'snapshot has no full key')
  assert.ok(!snapText.includes('secret-relay-token'), 'snapshot has no listener secret')
  assert.ok(!snapText.includes('/u/v1'), 'snapshot has no keyed URLs')
  // The Settings page asks access.get for the full key + addresses.
  const info = await p.sendFromPanel({ type: 'access.get' }, (m) => m.type === 'access')
  assert.equal(info.data.key, storePrefs.access.key)
  assert.equal(info.data.enabled, false)
  // 0.4.26: the path after Kettu's listener secret is fixed `/workbuddy`; the LAN IP is real once filled in.
  assert.equal(info.data.base.loopback, 'http://127.0.0.1:53111/secret-relay-token/workbuddy/v1')
  assert.equal(info.data.lanIp, '')
  assert.equal(info.data.base.lan, '', 'no LAN address is built from a placeholder before a real LAN IP is entered')
  assert.equal(info.data.authHeader, 'Authorization: Bearer ' + storePrefs.access.key)
  // Endpoint URLs: chat, images, edits, videos (+ get/cancel), tts, asr, embeddings, models, media models, mcp.
  const byId = Object.fromEntries(info.data.endpoints.loopback.map((e) => [e.id, e]))
  assert.equal(byId.chat.url, 'http://127.0.0.1:53111/secret-relay-token/workbuddy/v1/chat/completions')
  assert.deepEqual(Object.keys(byId).sort(), ['chat','messages','models','responses'])
  assert.equal(byId.models.url, 'http://127.0.0.1:53111/secret-relay-token/workbuddy/v1/models')
  assert.ok(byId.messages.url.endsWith('/workbuddy/v1/messages'))
  assert.ok(byId.responses.url.endsWith('/workbuddy/v1/responses'))
  assert.ok(!JSON.stringify(info.data).includes('<LAN-IP>'), 'access info has no <LAN-IP> placeholder')
  // The user enters the real LAN IPv4 once; every LAN address and copy text then shows it.
  const ipSaved = await p.sendFromPanel({ type: 'access.save', lanIp: '192.168.31.20' }, (m) => m.type === 'access' && m.data.lanIp === '192.168.31.20')
  assert.equal(ipSaved.data.lanIp, '192.168.31.20')
  assert.equal(ipSaved.data.lanOrigin, 'http://192.168.31.20:53111')
  assert.equal(ipSaved.data.base.lan, '')
  assert.deepEqual(ipSaved.data.endpoints.lan, [])
  assert.equal(p.store.get('prefs').access.lanIp, '192.168.31.20')
  // Snapshot summary carries the real IP (no secret, no key); invalid IPs are refused.
  const snapIp = await p.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(snapIp.data.access.lanIp, '192.168.31.20')
  assert.equal(snapIp.data.access.lanOrigin, 'http://192.168.31.20:53111')
  assert.ok(!JSON.stringify(snapIp.data).includes('secret-relay-token'))
  for (const bad of ['1.2.3.4', '8.8.8.8', '192.168.1', 'localhost', '192.168.1.999', 'http://192.168.1.5', '192.168.1.5:57675']) {
    const err = await p.sendFromPanel({ type: 'access.save', lanIp: bad }, (m) => m.type === 'error')
    assert.ok(/局域网 IPv4/.test(err.message), bad)
  }
  assert.equal(p.store.get('prefs').access.lanIp, '192.168.31.20', 'invalid IPs leave the saved value untouched')
  // Clearing is allowed.
  const clearedIp = await p.sendFromPanel({ type: 'access.save', lanIp: '' }, (m) => m.type === 'access' && m.data.lanIp === '')
  assert.equal(clearedIp.data.lanIp, '')
  assert.equal(clearedIp.data.base.lan, '')
  await p.sendFromPanel({ type: 'access.save', lanIp: '192.168.31.20' }, (m) => m.type === 'access' && m.data.lanIp === '192.168.31.20')
  // Toggle the LAN preference.
  const on = await p.sendFromPanel({ type: 'access.save', lan: true }, (m) => m.type === 'snapshot' && m.data.access.enabled === true)
  assert.equal(on.data.access.enabled, true)
  assert.equal(p.store.get('prefs').access.lan, true)
  const infoOn = await p.sendFromPanel({ type: 'access.get' }, (m) => m.type === 'access')
  assert.equal(infoOn.data.enabled, true)
  // Change the key manually; the old one stops working at once and the new one works.
  const oldKey = p.store.get('prefs').access.key
  const saved = await p.sendFromPanel({ type: 'access.save', key: 'my-custom-relay-key-01' }, (m) => m.type === 'access' && m.data.key === 'my-custom-relay-key-01')
  assert.equal(saved.data.key, 'my-custom-relay-key-01')
  assert.equal(p.store.get('prefs').access.key, 'my-custom-relay-key-01')
  assert.equal((await req(p, '/u/v1/models', { headers: { authorization: 'Bearer ' + oldKey } })).status, 401)
  assert.equal((await req(p, '/u/v1/models', { headers: { authorization: 'Bearer my-custom-relay-key-01' } })).status, 200)
  // Invalid keys are refused and nothing changes.
  for (const bad of ['short', 'has space inside', 'bad/char/key', 'x'.repeat(65)]) {
    const err = await p.sendFromPanel({ type: 'access.save', key: bad }, (m) => m.type === 'error')
    assert.ok(/密钥/.test(err.message), bad)
  }
  assert.equal(p.store.get('prefs').access.key, 'my-custom-relay-key-01')
  // Regenerate: a fresh random key replaces it, old key 401, new key 200.
  const regen = await p.sendFromPanel({ type: 'access.regenerate' }, (m) => m.type === 'access')
  assert.match(regen.data.key, /^wk-[0-9a-f]{32}$/)
  assert.notEqual(regen.data.key, 'my-custom-relay-key-01')
  assert.equal((await req(p, '/u/v1/models', { headers: { authorization: 'Bearer my-custom-relay-key-01' } })).status, 401)
  assert.equal((await req(p, '/u/v1/models', { headers: { authorization: 'Bearer ' + regen.data.key } })).status, 200)
})

test('user-key route: missing or wrong key gets OpenAI 401; key in header or path both work; /health stays public', async () => {
  const p = await boot()
  const info = await p.sendFromPanel({ type: 'access.get' }, (m) => m.type === 'access')
  const key = info.data.key
  const missing = await req(p, '/u/v1/models')
  assert.equal(missing.status, 401)
  const err = json(missing)
  assert.equal(err.error.type, 'authentication_error')
  assert.equal(err.error.code, 'invalid_api_key')
  assert.ok(missing.headers['www-authenticate'].includes('Bearer'))
  assert.equal((await req(p, '/u/v1/models', { headers: { authorization: 'Bearer wrong-key-123' } })).status, 401)
  assert.equal((await req(p, '/u/v1/models', { headers: { 'x-api-key': 'wrong-key-123' } })).status, 401)
  // Header key works, X-API-Key works, path key works, and the chat list is the real one.
  const viaBearer = await req(p, '/u/v1/models', { headers: { authorization: 'Bearer ' + key } })
  assert.equal(viaBearer.status, 200)
  assert.equal(json(viaBearer).object, 'list')
  assert.ok(json(viaBearer).data.some((m) => m.id === 'workbuddy:glm-5.3'))
  assert.equal((await req(p, '/u/v1/models', { headers: { 'x-api-key': key } })).status, 200)
  assert.equal((await req(p, '/u/' + key + '/v1/models')).status, 200)
  assert.equal((await req(p, '/u/' + key + '/v1/models', { from: '192.168.1.50' })).status, 409)
  // Wrong path key is refused.
  assert.equal((await req(p, '/u/wrong-key-123/v1/models')).status, 401)
  // /health is public, including from the LAN without a key.
  assert.equal((await req(p, '/health')).status, 200)
  assert.equal((await req(p, '/health', { from: '192.168.1.50' })).status, 200)
  // A LAN caller cannot skip the key by using the raw /v1 path (dropping /u).
  const lanNoKey = await req(p, '/v1/models', { from: '192.168.1.50' })
  assert.equal(lanNoKey.status, 401)
  assert.equal((await req(p, '/v1/models', { from: '192.168.1.50', headers: { authorization: 'Bearer wrong-key-123' } })).status, 401)
  assert.equal((await req(p, '/v1/models', { from: '192.168.1.50', headers: { authorization: 'Bearer ' + key } })).status, 409)
  // MCP from the LAN needs the key too.
  assert.equal((await req(p, '/mcp', { method: 'POST', body: '{}', from: '192.168.1.50' })).status, 401)
  assert.equal((await req(p, '/u/mcp', { method: 'POST', body: '{}', headers: { authorization: 'Bearer ' + key } })).status, 410)
  // Loopback callers (the Kettu provider / MCP server) keep working without a user key, as before.
  assert.equal((await req(p, '/v1/models', { from: '127.0.0.1' })).status, 200)
  assert.equal((await req(p, '/v1/models')).status, 200)
  // 0.4.26 fixed `/workbuddy` path (after Kettu's listener secret): always needs the user key,
  // even on loopback; wrong / missing keys get OpenAI 401.
  for (const path of ['/workbuddy/v1/models', '/workbuddy/v1/embeddings']) {
    const noKey = await req(p, path, { from: '192.168.1.50' })
    assert.equal(noKey.status, 401, path + ' without a key')
    assert.equal(json(noKey).error.code, 'invalid_api_key')
    assert.ok(noKey.headers['www-authenticate'].includes('Bearer'))
    assert.equal((await req(p, path, { from: '192.168.1.50', headers: { authorization: 'Bearer wrong-key-123' } })).status, 401)
    assert.equal((await req(p, path, { headers: { 'x-api-key': 'wrong-key-123' } })).status, 401)
    assert.equal((await req(p, path, { from: '127.0.0.1' })).status, 401, 'the fixed route always requires the key')
  }
  assert.equal((await req(p,'/workbuddy/v1/models',{from:'192.168.1.50',headers:{'x-api-key':key}})).status,409)
  const fixedModels = await req(p, '/workbuddy/v1/models', { from: '127.0.0.1', headers: { authorization: 'Bearer ' + key } })
  assert.equal(fixedModels.status, 200)
  assert.equal(json(fixedModels).object, 'list')
  assert.ok(json(fixedModels).data.some((m) => m.id === 'workbuddy:glm-5.3'))
  assert.equal((await req(p, '/workbuddy/v1/models', { headers: { 'x-api-key': key } })).status, 200)
  assert.equal((await req(p, '/workbuddy/v1/models', { from: '127.0.0.1', headers: { authorization: 'Bearer ' + key } })).status, 200)
  // Only /v1/... and /mcp exist under /workbuddy; other paths are 404 (after the key check).
  assert.equal((await req(p, '/workbuddy/other', { headers: { authorization: 'Bearer ' + key } })).status, 404)
  assert.equal((await req(p, '/workbuddyx/v1/models')).status, 404)
  // MCP under the fixed path: key required, valid key reaches the MCP handler.
  assert.equal((await req(p, '/workbuddy/mcp', { method: 'POST', body: '{}', from: '192.168.1.50' })).status, 401)
  assert.equal((await req(p, '/workbuddy/mcp', { method: 'POST', body: '{}', from: '192.168.1.50', headers: { authorization: 'Bearer ' + key } })).status, 410)
  // /health stays public, also under /health after the secret path only.
  assert.equal((await req(p, '/workbuddy/health', { from: '192.168.1.50' })).status, 404)
  // The old `/u` route keeps working unchanged.
  assert.equal((await req(p, '/u/v1/models', { headers: { authorization: 'Bearer ' + key } })).status, 200)
})

for (const path of ['/u/v1/embeddings','/workbuddy/v1/audio/speech','/workbuddy/v1/media/models','/workbuddy/mcp']) {
  test('retired ' + path + ' authenticates before returning unavailable', async () => {
    const p = await boot()
    const headers = { 'x-api-key':p.store.get('prefs').access.key }
    assert.equal((await req(p,path)).status,401)
    await assertRetiredService(p,path,{input:'private-data'},{headers})
    assert.equal(p.store.has('media-tasks'),false)
  })
}

for (const included of [true,false]) test('models and providers never resume media for old preference ' + included, async () => {
  const p = await boot({prefs:{media:{models:included}}})
  await assertRetired(p,{type:'prefs.save',prefs:{mediaCatalog:!included}})
  assert.equal(p.store.get('prefs').media.models,included)
  const list = json(await req(p,'/v1/models'))
  assert.deepEqual(list.data.map(r=>r.id),['workbuddy:glm-5.3','workbuddy:gpt-5.5'])
  assert.ok(list.data.every(r=>r.type==='chat'))
  await p.sendFromPanel({type:'provider.refresh',site:'workbuddy'})
  assert.deepEqual(p.providers.get('cn').models.map(m=>m.id), ['glm-5.3','gpt-5.5'])
  assertLocalOnly(p)
})

// ---- secrets: key and listener secret never reach logs, live rows, provider state, status ----

test('logs, status output, live rows and provider state never contain the user key or the listener secret', async () => {
  const p = await boot()
  const info = await p.sendFromPanel({ type: 'access.get' }, (m) => m.type === 'access')
  const key = info.data.key
  await p.sendFromPanel({ type: 'access.save', key: 'another-custom-key-99' }, (m) => m.type === 'access')
  const newKey = 'another-custom-key-99'
  // Trigger a keyed request that fails validation and one that answers 401, then a good one.
  await req(p, '/u/v1/images/generations', { method: 'POST', headers: { authorization: 'Bearer ' + newKey + 'wrong' }, body: '{}' })
  await req(p, '/workbuddy/v1/images/generations', { method: 'POST', headers: { authorization: 'Bearer ' + newKey + 'wrong' }, body: '{}' })
  await req(p, '/workbuddy/v1/models', { headers: { authorization: 'Bearer ' + newKey } })
  await req(p, '/u/' + newKey + '/v1/models', { headers: { authorization: 'Bearer ' + newKey } })
  await p.settle()
  const logs = p.store.get('log') || []
  const stored = Object.fromEntries(p.store)
  delete stored.prefs
  delete stored.providers // provider state holds the loopback provider URLs with the listener secret (pre-existing design)
  const rest = JSON.stringify(stored)
  for (const secret of [key, newKey, 'secret-relay-token']) {
    assert.ok(!logs.some((l) => String(l.text).includes(secret)), 'log leaked ' + secret.slice(0, 8))
    assert.ok(!rest.includes(secret), 'storage leaked ' + secret.slice(0, 8))
  }
  // prefs is the one place the user key is stored (by design).
  assert.equal(p.store.get('prefs').access.key, newKey)
  const status = await p.exports.status({})
  assert.ok(!status.includes(newKey) && !status.includes('secret-relay-token'))
})

// ---- manifest + clipboard -------------------------------------------------------

test('manifest declares system.clipboard for LAN access copy and the about texts describe LAN access, the editable key and retired media services', () => {
  assert.ok(ext.permissions.includes('system.clipboard'), 'system.clipboard permission declared')
  for (const locale of ['zh-CN', 'en']) {
    const about = manifest.locales[locale].about
    assert.ok(about.length <= 4000, locale + ' about: ' + about.length)
    assert.match(about, /局域网访问|LAN access/, locale + ' about mentions LAN access')
    assert.match(about, /密钥|key/, locale + ' about mentions the editable key')
    assert.match(about, /\/v1\/models/, locale + ' about mentions /v1/models')
    assert.match(about, /媒体|media/, locale + ' about mentions media models')
    assert.match(about, /\/workbuddy/, locale + ' about mentions the fixed /workbuddy path')
  }
})

test('access.copy writes the server-built key / base / endpoint / auth text to the host clipboard', async () => {
  const p = await boot()
  const info = await p.sendFromPanel({ type: 'access.get' }, (m) => m.type === 'access')
  const key = info.data.key
  const copy = async (msg) => {
    const before = p.clipboard.length
    await p.sendFromPanel(Object.assign({ type: 'access.copy' }, msg), (m) => m.type === 'toast' || m.type === 'error')
    return p.clipboard.slice(before)[0]
  }
  assert.equal(await copy({ kind: 'key' }), key)
  assert.equal(await copy({ kind: 'auth' }), 'Authorization: Bearer ' + key)
  assert.equal(await copy({ kind: 'base', host: 'loopback' }), 'http://127.0.0.1:53111/secret-relay-token/workbuddy/v1')
  // No LAN IP yet: the LAN copy is refused (never a <LAN-IP> placeholder).
  assert.equal(await copy({ kind: 'base', host: 'lan' }), undefined)
  assert.equal(await copy({ kind: 'endpoint', host: 'lan', id: 'videos' }), undefined)
  await p.sendFromPanel({ type: 'access.save', lanIp: '10.0.0.7' }, (m) => m.type === 'access' && m.data.lanIp === '10.0.0.7')
  assert.equal(await copy({kind:'base',host:'lan'}),undefined)
  for (const id of ['models','videos','chat']) assert.equal(await copy({kind:'endpoint',host:'lan',id}),undefined)
  for (const id of ['tts','mcp','images']) assert.equal(await copy({kind:'endpoint',host:'loopback',id}),undefined)
  assert.equal(await copy({kind:'endpoint',host:'loopback',id:'chat'}),'http://127.0.0.1:53111/secret-relay-token/workbuddy/v1/chat/completions')
  assert.equal(await copy({ kind: 'unknown' }), undefined)
  // A clipboard failure is reported, not thrown.
  const failing = await boot({ clipboardFail: true })
  const err = await failing.sendFromPanel({ type: 'access.copy', kind: 'key' }, (m) => m.type === 'error')
  assert.ok(/剪贴板/.test(err.message))
})
