import test from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin, apiResponse, makeAccount, storageWithAccounts } from './helpers.mjs'

const pathOf = (url) => new URL(url).pathname
const far = (extra = {}) => ({ expires: Date.now() + 30 * 86400e3, refreshExpiresAt: Date.now() + 60 * 86400e3, ...extra })
const catalogOf = (models) => async (url) => pathOf(url) === '/v3/config' ? apiResponse({ agents: [{ name: 'cli', models: models.map((m) => m.id) }], models }) : apiResponse({})

// ---- live keep-rows limit (real-time tab setting) -----------------------------

test('live.limit validates 50–2000, saves to prefs, trims rows at once and is used by live.poll', async () => {
  const a = makeAccount()
  const saved = Array.from({ length: 800 }, (_, i) => ({ id: 'row-' + i, state: 'done', startedAt: Date.now() - i * 1000, endedAt: Date.now() - i * 1000 - 100, durationMs: 100, accountName: a.name, model: 'glm-5.3', credits: 0, creditSource: 'upstream' }))
  const p = loadPlugin({ storage: { ...storageWithAccounts([a]), 'forward-live': saved }, prefs: { registerProviders: false, autoCheckin: false } })
  await p.settle()
  // Default keeps 200 (existing behaviour).
  const first = await p.sendFromPanel({ type: 'live.poll' }, (m) => m.type === 'live')
  assert.equal(first.rows.length, 200)
  assert.equal(first.liveLimit, 200)
  // Invalid values are refused with a clear message and change nothing.
  for (const bad of [0, 49, 2001, 12.5, 'abc', -1, null]) {
    const err = await p.sendFromPanel({ type: 'live.limit', limit: bad }, (m) => m.type === 'error')
    assert.ok(/50/.test(err.message) && /2000/.test(err.message), 'clear range message for ' + JSON.stringify(bad))
  }
  assert.equal(p.store.get('prefs').liveLimit, undefined, 'invalid values never write prefs')
  // Valid value: persisted in prefs, applied to storage and the live reply at once.
  const up = await p.sendFromPanel({ type: 'live.limit', limit: 500 }, (m) => m.type === 'live' && m.liveLimit === 500)
  assert.equal(up.rows.length, 500)
  assert.equal(p.store.get('prefs').liveLimit, 500)
  assert.equal(p.store.get('forward-live').length, 500)
  const polled = await p.sendFromPanel({ type: 'live.poll' }, (m) => m.type === 'live')
  assert.equal(polled.rows.length, 500)
  // Lowering trims memory + storage immediately.
  const down = await p.sendFromPanel({ type: 'live.limit', limit: 100 }, (m) => m.type === 'live' && m.liveLimit === 100)
  assert.equal(down.rows.length, 100)
  assert.equal(p.store.get('forward-live').length, 100)
  // prefs.save accepts liveLimit in the live scope (and validates it).
  const badSave = await p.sendFromPanel({ type: 'prefs.save', scope: 'live', prefs: { liveLimit: 9999 } }, (m) => m.type === 'error')
  assert.ok(/50/.test(badSave.message))
  const savedSnap = await p.sendFromPanel({ type: 'prefs.save', scope: 'live', prefs: { liveLimit: 300 } }, (m) => m.type === 'snapshot' && m.data.settings.liveLimit === 300)
  assert.equal(p.store.get('prefs').liveLimit, 300)
  assert.equal(savedSnap.data.liveLimit, 300)
  // A new row beyond the limit stays clipped to the chosen size.
  await p.emit('network.request', { id: 'x', method: 'POST', path: '/v1/chat/completions', body: '{}' })
  // Reload keeps the preference: rows are loaded up to the stored limit (50–2000) rather than 200.
  const reloadStore = Object.fromEntries(p.store)
  reloadStore.prefs = { ...p.store.get('prefs'), liveLimit: 1000 }
  const reloaded = loadPlugin({ storage: reloadStore, fetch: catalogOf([{ id: 'glm-5.3', name: 'GLM-5.3' }]) })
  await reloaded.settle()
  const rPoll = await reloaded.sendFromPanel({ type: 'live.poll' }, (m) => m.type === 'live')
  assert.equal(rPoll.liveLimit, 1000)
  assert.ok(rPoll.rows.length <= 1000)
})

test('legacy account options remain private and cannot switch the forwarding profile', async () => {
  const a = makeAccount({ identity: 'vscode', userAgent: 'custom-old-agent' })
  const p = loadPlugin({ storage: storageWithAccounts([a]), prefs: { liveLimit: 500, registerProviders: false } })
  await p.settle()
  const snap = await p.sendFromPanel({ type: 'hello' }, m => m.type === 'snapshot')
  assert.equal(snap.data.settings.liveLimit, 500)
  assert.equal(snap.data.accounts[0].userAgent, undefined)
  assert.equal(snap.data.accounts[0].identity, undefined)
  assert.doesNotMatch(JSON.stringify(snap), /custom-old-agent/)
  await p.sendFromPanel({ type: 'account.identity', id: a.id, identity: 'cli' }, m => m.type === 'error')
  assert.deepEqual(p.store.get('account:' + a.id), a)
  assert.equal(p.requests.length, 0)
})

test('provider.refresh refreshes only the requested build catalogue and reports the result', async () => {
  let cnReads = 0, aiReads = 0
  const cn = makeAccount(far({ id: 'wb_cn', uid: 'u-cn', name: '国内', site: 'workbuddy' }))
  const ai = makeAccount(far({ id: 'wb_ai', uid: 'u-ai', name: '国际', site: 'workbuddy-ai' }))
  const fetch = async (url, init) => {
    if (pathOf(url) === '/v3/config') {
      if (String(init.headers['X-User-Id']) === 'u-cn') { cnReads++; return apiResponse({ agents: [{ name: 'cli', models: ['glm-5.3'] }], models: [{ id: 'glm-5.3', name: 'GLM-5.3' }] }) }
      aiReads++
      return apiResponse({ agents: [{ name: 'cli', models: ['gpt-5.5'] }], models: [{ id: 'gpt-5.5', name: 'GPT-5.5' }] })
    }
    return apiResponse({})
  }
  const p = loadPlugin({ storage: storageWithAccounts([cn, ai]), fetch })
  await p.waitFor(() => p.providers.has('cn') && p.providers.has('ai'))
  await p.settle()
  const beforeCn = cnReads, beforeAi = aiReads
  const toast = await p.sendFromPanel({ type: 'provider.refresh', site: 'workbuddy' }, (m) => m.type === 'toast')
  assert.equal(cnReads, beforeCn + 1, 'China catalogue re-read')
  assert.equal(aiReads, beforeAi, 'International catalogue untouched for a site refresh')
  assert.equal(toast.tone, 'ok')
  assert.ok(toast.message.includes('国内版'))
  // The refreshed catalogue is the real one, written to the provider again.
  assert.deepEqual(p.providers.get('cn').models.map((m) => m.id), ['glm-5.3'])
  // An unknown site is refused.
  const bad = await p.sendFromPanel({ type: 'provider.refresh', site: 'nope' }, (m) => m.type === 'error')
  assert.ok(/未知/.test(bad.message))
})

// ---- usage report ------------------------------------------------------------

test('usage snapshot reports today\'s credits per account and per model for chat and non-chat kinds, never invented', async () => {
  const a = makeAccount(far({ id: 'wb_a', uid: 'u-a', name: '主号' }))
  const day = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10)
  const p = loadPlugin({
    storage: {
      ...storageWithAccounts([a]),
      'credit-daily': {
        day,
        total: 12.5,
        estimated: 1.5,
        count: 4,
        byAccount: { '主号': 12.5 },
        byKind: { chat: 4, image: 5.5, video: 3 },
        byModel: { 'glm-5.3': 4, 'hunyuan-image-alpha': 5.5, 'kling-video-v3': 3 },
        bySource: { http: 4, mcp: 8.5 },
        estByAccount: { '主号': 1.5 },
        estByModel: { 'glm-5.3': 1.5 },
        calls: { total: 9, byAccount: { '主号': 9 }, byKind: { chat: 4, image: 2, video: 1, tts: 1, embedding: 1 }, byModel: { 'glm-5.3': 4, 'hunyuan-image-alpha': 2, 'kling-video-v3': 1, 'workbuddy-tts': 1, 'bge-m3': 1 }, bySource: { http: 4, mcp: 5 } },
        tokens: { total: 900, byModel: { 'glm-5.3': 800, 'bge-m3': 100 }, byKind: { chat: 800, embedding: 100 } },
        modelKind: { 'glm-5.3': 'chat', 'hunyuan-image-alpha': 'image', 'kling-video-v3': 'video', 'workbuddy-tts': 'tts', 'bge-m3': 'embedding' },
        days: { [day]: { total: 12.5, count: 4 } },
      },
    },
    fetch: catalogOf([{ id: 'glm-5.3', name: 'GLM-5.3' }]),
    prefs: { registerProviders: false },
  })
  await p.settle()
  const snap = await p.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  const u = snap.data.usage
  assert.equal(u.day, day)
  assert.equal(u.total, 12.5)
  assert.equal(u.estimated, 1.5)
  assert.equal(u.callsTotal, 9)
  assert.equal(u.tokensTotal, 900)
  assert.equal(u.mediaCalls, 5, 'image 2 + video 1 + tts 1 + embedding 1')
  assert.equal(u.mediaCredits, 8.5, 'image 5.5 + video 3')
  const acc = u.accounts.find((x) => x.name === '主号')
  assert.equal(acc.credits, 12.5)
  assert.equal(acc.calls, 9)
  assert.equal(acc.estimated, 1.5)
  const img = u.models.find((m) => m.model === 'hunyuan-image-alpha')
  assert.equal(img.kind, 'image')
  assert.equal(img.media, true)
  assert.equal(img.credits, 5.5)
  assert.equal(img.calls, 2)
  const chat = u.models.find((m) => m.model === 'glm-5.3')
  assert.equal(chat.media, false)
  assert.equal(chat.estimated, 1.5)
  assert.equal(chat.tokens, 800)
  const emb = u.models.find((m) => m.model === 'bge-m3')
  assert.equal(emb.credits, 0, 'a model called without credit stays 0, not invented')
  assert.equal(emb.calls, 1)
  assert.equal(u.models[0].credits >= u.models[1].credits, true, 'sorted by credits')
  assert.equal(u.sources.http.calls, 4)
  assert.equal(u.sources.mcp.credits, 8.5)
  assert.deepEqual(u.history, [{ day, total: 12.5, count: 4 }])
})

test('chat relays count today\'s usage per model from the live row (credit-daily built live) and media calls without credits still count as calls', async () => {
  const a = makeAccount(far())
  const sse = 'data: ' + JSON.stringify({ choices: [{ delta: { content: 'OK' }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12, credits_used: 0.5 } }) + '\n\ndata: [DONE]\n\n'
  const p = loadPlugin({ storage: storageWithAccounts([a]), fetch: catalogOf([{ id: 'glm-5.3', name: 'GLM-5.3' }]), prefs: { registerProviders: false }, open: async () => ({ status: 200, handle: 'up' }), read: async () => ({ data: sse, done: true }) })
  await p.settle()
  await p.emit('network.request', { id: 'chat-1', method: 'POST', path: '/v1/chat/completions', body: JSON.stringify({ model: 'glm-5.3', messages: [{ role: 'user', content: 'hi' }] }) })
  await p.waitFor(() => p.store.get('forward-live')?.[0]?.state === 'done' && p.store.get('credit-daily')?.total === 0.5)
  const snap = await p.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  const u = snap.data.usage
  assert.equal(u.total, 0.5)
  assert.equal(u.sources.http.credits, 0.5)
  const row = u.models.find((m) => m.model === 'glm-5.3')
  assert.equal(row.credits, 0.5)
  assert.equal(row.calls, 1)
  assert.equal(row.tokens, 12)
  assert.equal(row.kind, 'chat')
  const acc = u.accounts.find((x) => x.name === a.name)
  assert.equal(acc.credits, 0.5)
  assert.equal(acc.calls, 1)
})
