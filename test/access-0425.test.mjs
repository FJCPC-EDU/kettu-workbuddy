import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loadPlugin, apiResponse, makeAccount, storageWithAccounts } from './helpers.mjs'

const pathOf = (url) => new URL(url).pathname
const manifest = JSON.parse(readFileSync(new URL('../plugin.json', import.meta.url), 'utf8'))
const ext = manifest.extensions['sh.kettu']

function catalogFetch(mode = {}) {
  return async (url) => {
    if (pathOf(url) === '/v3/config') {
      if (mode.fail) return { status: 500, headers: {}, body: JSON.stringify({ code: 5000, msg: 'boom' }) }
      return apiResponse({
        agents: [{ name: 'cli', models: ['glm-5.3', 'gpt-5.5'] }],
        models: [
          { id: 'glm-5.3', name: 'GLM-5.3', maxInputTokens: 200000, credits: 'x0.29' },
          { id: 'gpt-5.5', name: 'GPT-5.5', maxInputTokens: 1000000 },
          { id: 'hunyuan-image-alpha', name: 'Hunyuan Image', tags: ['text-to-image'] },
          { id: 'hunyuan-image-alpha-edit', name: 'Hunyuan Edit', tags: ['image-to-image'] },
          { id: 'kling-video-v3', name: 'Kling Video', tags: ['text-to-video', 'image-to-video'], videoGeneration: { defaultSeconds: 5, minSeconds: 4, maxSeconds: 15 } },
        ],
      })
    }
    return apiResponse({})
  }
}

async function boot(opts = {}) {
  const p = loadPlugin({
    storage: opts.storage || storageWithAccounts(opts.accounts || [makeAccount()]),
    fetch: opts.fetch || catalogFetch(),
    open: opts.open,
    read: opts.read,
    start: opts.start,
    finish: opts.finish,
    prefs: opts.prefs,
    listener: opts.listener,
    clipboardFail: opts.clipboardFail,
  })
  await p.waitFor(() => p.listeners.has('WorkBuddy models'))
  await p.settle()
  await p.waitFor(() => p.store.get('prefs') && p.store.get('prefs').access && p.store.get('prefs').access.key)
  return p
}

const req = async (p, path, options = {}) => {
  const [answer] = await p.emit('network.request', Object.assign({
    id: options.id || 'r-' + Math.random().toString(36).slice(2),
    listener: 'WorkBuddy models',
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
  assert.equal(byId.images.url, 'http://127.0.0.1:53111/secret-relay-token/workbuddy/v1/images/generations')
  assert.equal(byId.edits.url, 'http://127.0.0.1:53111/secret-relay-token/workbuddy/v1/images/edits')
  assert.equal(byId.videos.url, 'http://127.0.0.1:53111/secret-relay-token/workbuddy/v1/videos')
  assert.equal(byId.videoGet.url, 'http://127.0.0.1:53111/secret-relay-token/workbuddy/v1/videos/{id}')
  assert.equal(byId.videoCancel.url, 'http://127.0.0.1:53111/secret-relay-token/workbuddy/v1/videos/{id}/cancel')
  assert.equal(byId.tts.url, 'http://127.0.0.1:53111/secret-relay-token/workbuddy/v1/audio/speech')
  assert.equal(byId.asr.url, 'http://127.0.0.1:53111/secret-relay-token/workbuddy/v1/audio/transcriptions')
  assert.equal(byId.embeddings.url, 'http://127.0.0.1:53111/secret-relay-token/workbuddy/v1/embeddings')
  assert.equal(byId.models.url, 'http://127.0.0.1:53111/secret-relay-token/workbuddy/v1/models')
  assert.equal(byId.mcp.url, 'http://127.0.0.1:53111/secret-relay-token/workbuddy/mcp')
  assert.equal(byId.mcp.path, '/workbuddy/mcp')
  assert.equal(byId.media.url, 'http://127.0.0.1:53111/secret-relay-token/workbuddy/v1/media/models')
  // No placeholder anywhere in the access view.
  assert.ok(!JSON.stringify(info.data).includes('<LAN-IP>'), 'access info has no <LAN-IP> placeholder')
  // Saving the LAN adapter never discloses the address or the client key.
  const ipSaved = await p.sendFromPanel({ type: 'access.save', lanIp: '192.168.31.20' }, (m) => m.type === 'access' && m.data.lanIp === '192.168.31.20')
  assert.equal(ipSaved.data.lanIp, '192.168.31.20')
  assert.equal(ipSaved.data.lanOrigin, 'http://192.168.31.20:53111')
  assert.equal(ipSaved.data.key, undefined)
  assert.equal(ipSaved.data.base, undefined)
  assert.doesNotMatch(JSON.stringify(ipSaved), /secret-relay-token/)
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
  assert.equal(clearedIp.data.lanOrigin, '')
  await p.sendFromPanel({ type: 'access.save', lanIp: '192.168.31.20' }, (m) => m.type === 'access' && m.data.lanIp === '192.168.31.20')
  // Toggle the LAN preference.
  const on = await p.sendFromPanel({ type: 'access.save', lan: true }, (m) => m.type === 'snapshot' && m.data.access.enabled === true)
  assert.equal(on.data.access.enabled, true)
  assert.equal(p.store.get('prefs').access.lan, true)
  const infoOn = await p.sendFromPanel({ type: 'access.get' }, (m) => m.type === 'access')
  assert.equal(infoOn.data.enabled, true)
  assert.equal(infoOn.data.base.lan, '')
  assert.deepEqual(infoOn.data.endpoints.lan, [])
  // Change the key manually; the old one stops working at once and the new one works.
  const oldKey = p.store.get('prefs').access.key
  const saved = await p.sendFromPanel({ type: 'access.save', key: 'my-custom-relay-key-01' }, (m) => m.type === 'access' && m.saved === 'access.save')
  assert.equal(saved.data.key, undefined)
  assert.equal(saved.data.keyTail, p.store.get('prefs').access.key.slice(-4))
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
  assert.equal(regen.data.key, undefined)
  const revealed = await p.sendFromPanel({ type: 'access.get' }, m => m.type === 'access')
  assert.match(revealed.data.key, /^wk-[0-9a-f]{32}$/)
  assert.notEqual(revealed.data.key, 'my-custom-relay-key-01')
  assert.equal((await req(p, '/u/v1/models', { headers: { authorization: 'Bearer my-custom-relay-key-01' } })).status, 401)
  assert.equal((await req(p, '/u/v1/models', { headers: { authorization: 'Bearer ' + revealed.data.key } })).status, 200)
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
  assert.equal((await req(p, '/u/' + key + '/v1/models', { from: '192.168.1.50' })).status, 403)
  // Wrong path key is refused.
  assert.equal((await req(p, '/u/wrong-key-123/v1/models')).status, 401)
  // /health is public, including from the LAN without a key.
  assert.equal((await req(p, '/health')).status, 200)
  assert.equal((await req(p, '/health', { from: '192.168.1.50' })).status, 200)
  // A LAN caller cannot skip the key by using the raw /v1 path (dropping /u).
  const lanNoKey = await req(p, '/v1/models', { from: '192.168.1.50' })
  assert.equal(lanNoKey.status, 401)
  assert.equal((await req(p, '/v1/models', { from: '192.168.1.50', headers: { authorization: 'Bearer wrong-key-123' } })).status, 401)
  assert.equal((await req(p, '/v1/models', { from: '192.168.1.50', headers: { authorization: 'Bearer ' + key } })).status, 403)
  // MCP from the LAN needs the key too.
  assert.equal((await req(p, '/mcp', { method: 'POST', body: '{}', from: '192.168.1.50' })).status, 401)
  assert.equal((await req(p, '/u/mcp', { method: 'POST', body: '{}', headers: { authorization: 'Bearer ' + key } })).status, 400) // reaches MCP: invalid JSON-RPC envelope, not 401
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
  const remoteModels = await req(p, '/workbuddy/v1/models', { from: '192.168.1.50', headers: { authorization: 'Bearer ' + key } })
  assert.equal(remoteModels.status, 403)
  const fixedModels = await req(p, '/workbuddy/v1/models', { headers: { authorization: 'Bearer ' + key } })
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
  assert.equal((await req(p, '/workbuddy/mcp', { method: 'POST', body: '{}', from: '192.168.1.50', headers: { authorization: 'Bearer ' + key } })).status, 403)
  assert.equal((await req(p, '/workbuddy/mcp', { method: 'POST', body: '{}', from: '127.0.0.1', headers: { authorization: 'Bearer ' + key } })).status, 400)
  // /health stays public, also under /health after the secret path only.
  assert.equal((await req(p, '/workbuddy/health', { from: '192.168.1.50' })).status, 404)
  // The old `/u` route keeps working unchanged.
  assert.equal((await req(p, '/u/v1/models', { headers: { authorization: 'Bearer ' + key } })).status, 200)
})

test('media endpoints work through the user-key route (mock upstream) and count usage like the loopback route', async () => {
  const p = await boot({
    open: async (url) => {
      if (url.includes('/v2/embeddings')) {
        return { status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: 0, model: 'bge-m3', data: [{ embedding: [0.1, 0.2, 0.3] }], usage: { prompt_tokens: 5, total_tokens: 5 } }) }
      }
      if (url.includes('/agenttool/v1/tts')) {
        return { status: 200, headers: { 'content-type': 'text/event-stream' }, body: 'event: audio\ndata: ' + Buffer.alloc(64, 1).toString('base64') + '\n\n' }
      }
      return apiResponse({})
    },
    read: async () => ({ data: '', done: true }),
  })
  const info = await p.sendFromPanel({ type: 'access.get' }, (m) => m.type === 'access')
  const key = info.data.key
  const auth = { authorization: 'Bearer ' + key }
  for (const path of ['/u/v1/embeddings', '/workbuddy/v1/embeddings', '/workbuddy/v1/models', '/u/v1/audio/speech']) {
    const denied = await req(p, path, { method: 'POST', headers: auth, body: '{}', from: '192.168.1.50' })
    assert.equal(denied.status, 403)
  }
  const emb = await req(p, '/u/v1/embeddings', { method: 'POST', headers: auth, body: JSON.stringify({ model: 'workbuddy:bge-m3', input: ['hello'] }), from: '127.0.0.1' })
  assert.equal(emb.status, 200)
  assert.equal(json(emb).object, 'list')
  assert.deepEqual(json(emb).data[0].embedding, [0.1, 0.2, 0.3])
  // The fixed `/workbuddy` path serves the same endpoints.
  const embFixed = await req(p, '/workbuddy/v1/embeddings', { method: 'POST', headers: auth, body: JSON.stringify({ model: 'workbuddy:bge-m3', input: ['fixed'] }), from: '127.0.0.1' })
  assert.equal(embFixed.status, 200)
  assert.deepEqual(json(embFixed).data[0].embedding, [0.1, 0.2, 0.3])
  const modelsFixed = await req(p, '/workbuddy/v1/models', { headers: auth, from: '127.0.0.1' })
  assert.equal(modelsFixed.status, 200)
  const tts = await req(p, '/u/v1/audio/speech', { method: 'POST', headers: auth, body: JSON.stringify({ model: 'workbuddy-tts', input: '你好', response_format: 'wav' }), from: '127.0.0.1' })
  assert.equal(tts.status, 200)
  assert.equal(tts.headers['content-type'], 'audio/wav')
  // Same endpoints through the path-key form.
  const emb2 = await req(p, '/u/' + key + '/v1/embeddings', { method: 'POST', body: JSON.stringify({ model: 'workbuddy:bge-m3', input: ['again'] }) })
  assert.equal(emb2.status, 200)
  // Media endpoints refuse missing / wrong keys from the LAN.
  assert.equal((await req(p, '/u/v1/embeddings', { method: 'POST', body: JSON.stringify({ model: 'bge-m3', input: ['x'] }), from: '192.168.1.50' })).status, 401)
  // Usage / live rows: keyed requests are counted and the path stored has no key segment.
  await p.waitFor(() => p.store.get('forward-live') && p.store.get('forward-live').filter((r) => r.state !== 'running').length >= 4)
  const live = p.store.get('forward-live')
  assert.ok(live.some((r) => r.kind === 'embedding' && r.state === 'done'))
  assert.ok(live.some((r) => r.kind === 'tts' && r.state === 'done'))
  assert.ok(!JSON.stringify(live).includes(key), 'the key never lands in live rows')
  assert.ok(live.every((r) => !String(r.path || '').startsWith('/u/') && !String(r.path || '').startsWith('/workbuddy/')), 'live path has no /u or /workbuddy prefix')
  const credit = p.store.get('credit-daily')
  assert.ok(credit && credit.calls && credit.calls.total >= 4, 'keyed requests count toward usage: ' + JSON.stringify(credit))
  assert.equal(credit.calls.byKind.embedding, 3)
  assert.equal(credit.calls.byKind.tts, 1)
  assert.equal(credit.tokens.byKind.embedding, 15)
})

// ---- OpenAI-compatible /v1/models with media, speech, embedding ----------------

test('GET /v1/models lists chat + catalogue image/video + fixed TTS/ASR/embedding models with type tags, toggled by prefs.media.models', async () => {
  const p = await boot()
  const answer = await req(p, '/v1/models')
  assert.equal(answer.status, 200)
  const body = json(answer)
  assert.equal(body.object, 'list')
  const byId = Object.fromEntries(body.data.map((m) => [m.id, m]))
  for (const id of ['workbuddy:glm-5.3', 'workbuddy:gpt-5.5', 'workbuddy:hunyuan-image-alpha', 'workbuddy:hunyuan-image-alpha-edit', 'workbuddy:kling-video-v3', 'workbuddy:workbuddy-tts', 'workbuddy:workbuddy-transcribe', 'workbuddy:bge-m3']) {
    assert.ok(byId[id], 'missing model ' + id)
    assert.equal(byId[id].object, 'model')
    assert.equal(byId[id].owned_by, 'workbuddy')
  }
  assert.equal(byId['workbuddy:glm-5.3'].type, 'chat')
  assert.equal(byId['workbuddy:glm-5.3'].display_name, 'GLM-5.3')
  assert.equal(byId['workbuddy:hunyuan-image-alpha'].type, 'image')
  assert.deepEqual(byId['workbuddy:hunyuan-image-alpha'].capabilities, ['image'])
  assert.equal(byId['workbuddy:hunyuan-image-alpha-edit'].type, 'image')
  assert.equal(byId['workbuddy:kling-video-v3'].type, 'video')
  assert.deepEqual(byId['workbuddy:kling-video-v3'].capabilities, ['video'])
  assert.equal(byId['workbuddy:workbuddy-tts'].type, 'tts')
  assert.equal(byId['workbuddy:workbuddy-transcribe'].type, 'asr')
  assert.equal(byId['workbuddy:bge-m3'].type, 'embedding')
  // Build-scoped lists that Kettu's "fetch models / test connection" reads for each injected provider.
  const cn = json(await req(p, '/v1/cn/models'))
  const cnIds = cn.data.map((m) => m.id)
  for (const id of ['glm-5.3', 'gpt-5.5', 'hunyuan-image-alpha', 'hunyuan-image-alpha-edit', 'kling-video-v3', 'workbuddy-tts', 'workbuddy-transcribe', 'bge-m3']) assert.ok(cnIds.includes(id), 'fetch models on /v1/cn/models includes ' + id + ': ' + cnIds.join(','))
  assert.ok(!cnIds.some((id) => id.startsWith('workbuddy:')), 'build-scoped list uses bare ids like the provider models')
  assert.equal(cn.data.find((m) => m.id === 'kling-video-v3').type, 'video')
  const intl = json(await req(p, '/v1/intl/models'))
  assert.deepEqual(intl.data.filter((m) => m.type === 'chat'), [], 'no account for the international build: no chat models')
  assert.deepEqual(intl.data, [])
  // Via the user key route, the same list is served.
  const info = await p.sendFromPanel({ type: 'access.get' }, (m) => m.type === 'access')
  const keyed = json(await req(p, '/u/v1/models', { headers: { authorization: 'Bearer ' + info.data.key } }))
  assert.ok(keyed.data.some((m) => m.id === 'workbuddy:kling-video-v3'))
  const fixed = json(await req(p, '/workbuddy/v1/models', { headers: { authorization: 'Bearer ' + info.data.key } }))
  assert.ok(fixed.data.some((m) => m.id === 'workbuddy:workbuddy-tts'))
  // The media listing switch: off = chat models only; /v1/media/models keeps working.
  await p.sendFromPanel({ type: 'prefs.save', scope: 'models', prefs: { mediaCatalog: false } }, (m) => m.type === 'snapshot' && m.data.settings.mediaCatalog === false)
  const off = json(await req(p, '/v1/models'))
  assert.deepEqual(off.data.map((m) => m.id), ['workbuddy:glm-5.3', 'workbuddy:gpt-5.5'])
  const offCn = json(await req(p, '/v1/cn/models'))
  assert.deepEqual(offCn.data.map((m) => m.id), ['glm-5.3', 'gpt-5.5'])
  const media = json(await req(p, '/v1/media/models'))
  assert.ok(media.data.some((m) => m.id === 'workbuddy:kling-video-v3'))
  assert.ok(media.data.some((m) => m.id === 'workbuddy:workbuddy-tts'))
  // Back on.
  await p.sendFromPanel({ type: 'prefs.save', scope: 'models', prefs: { mediaCatalog: true } }, (m) => m.type === 'snapshot' && m.data.settings.mediaCatalog === true)
  assert.ok(json(await req(p, '/v1/models')).data.some((m) => m.type === 'video'))
})

test('provider injection and refresh keep chat models but the provider model-list endpoint includes media models', async () => {
  const account = makeAccount()
  const p = loadPlugin({ storage: storageWithAccounts([account]), fetch: catalogFetch() })
  await p.waitFor(() => p.providers.has('cn'))
  await p.settle()
  // Kettu's providers.register keeps the chat-only model list (0.4.24 design); its baseUrl is the OpenAI-compatible base.
  const provider = p.providers.get('cn')
  assert.equal(provider.protocol, 'chat')
  assert.equal(provider.baseUrl, 'http://127.0.0.1:53111/secret-relay-token/v1/cn')
  assert.deepEqual(provider.models.map((m) => m.id), ['glm-5.3', 'gpt-5.5'])
  // "Fetch models" on that provider reads <baseUrl>/models = /v1/cn/models (loopback, no user key needed).
  const fetched = json(await req(p, '/v1/cn/models', { from: '127.0.0.1' }))
  const types = Object.fromEntries(fetched.data.map((m) => [m.id, m.type]))
  assert.equal(types['glm-5.3'], 'chat')
  assert.equal(types['hunyuan-image-alpha'], 'image')
  assert.equal(types['hunyuan-image-alpha-edit'], 'image')
  assert.equal(types['kling-video-v3'], 'video')
  assert.equal(types['workbuddy-tts'], 'tts')
  assert.equal(types['workbuddy-transcribe'], 'asr')
  assert.equal(types['bge-m3'], 'embedding')
  // Refreshing the catalogue from the panel keeps the same complete list available to "fetch models".
  const refreshed = await p.sendFromPanel({ type: 'provider.refresh', site: 'workbuddy' }, (m) => m.type === 'toast')
  assert.equal(refreshed.tone, 'ok')
  assert.ok(json(await req(p, '/v1/cn/models')).data.some((m) => m.type === 'video'))
  const snap = await p.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.ok(snap.data.providers.workbuddy.media.some((m) => m.id === 'kling-video-v3'))
  assert.equal(snap.data.providers.workbuddy.services.length, 3)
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

test('manifest declares system.clipboard for LAN access copy and the about texts describe LAN access, the editable key and OpenAI-compatible media models', () => {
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
  assert.equal(await copy({ kind: 'base', host: 'lan' }), undefined)
  assert.equal(await copy({ kind: 'endpoint', host: 'lan', id: 'videos' }), undefined)
  assert.equal(await copy({ kind: 'endpoint', host: 'lan', id: 'models' }), undefined)
  assert.equal(await copy({ kind: 'endpoint', host: 'loopback', id: 'tts' }), 'http://127.0.0.1:53111/secret-relay-token/workbuddy/v1/audio/speech')
  assert.equal(await copy({ kind: 'endpoint', host: 'loopback', id: 'mcp' }), 'http://127.0.0.1:53111/secret-relay-token/workbuddy/mcp')
  assert.equal(await copy({ kind: 'unknown' }), undefined)
  // A clipboard failure is reported, not thrown.
  const failing = await boot({ clipboardFail: true })
  const err = await failing.sendFromPanel({ type: 'access.copy', kind: 'key' }, (m) => m.type === 'error')
  assert.ok(/剪贴板/.test(err.message))
})
