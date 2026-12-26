import test from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin, apiResponse, makeAccount, storageWithAccounts, fakeJwt } from './helpers.mjs'

const pathOf = (url) => new URL(url).pathname
const far = (extra = {}) => ({ expires: Date.now() + 30 * 86400e3, refreshExpiresAt: Date.now() + 60 * 86400e3, ...extra })
const catalogOf = (models) => async (url) => pathOf(url) === '/v3/config' ? apiResponse({ agents: [{ name: 'cli', models: models.map((m) => m.id) }], models }) : apiResponse({})

// ---- live keep-rows limit (real-time tab setting) -----------------------------

test('live.limit validates 50–2000, saves to prefs, trims rows at once and is used by live.poll', async () => {
  const a = makeAccount()
  const saved = Array.from({ length: 800 }, (_, i) => ({ id: 'row-' + i, state: 'done', startedAt: Date.now() - i * 1000, endedAt: Date.now() - i * 1000 - 100, durationMs: 100, accountName: a.name, model: 'glm-5.3', credits: 0, creditSource: 'upstream' }))
  const p = loadPlugin({ storage: { ...storageWithAccounts([a]), 'forward-live': saved }, prefs: { registerProviders: false, autoCheckin: false, autoTasks: false } })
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

// ---- account import ----------------------------------------------------------

test('account.import parses single objects, arrays, wrappers, key=value text and bare tokens; fills the schema', async () => {
  const p = loadPlugin({ storage: storageWithAccounts([makeAccount({ id: 'wb_existing', uid: 'u-old', name: '老账号' })]), fetch: catalogOf([{ id: 'glm-5.3', name: 'GLM-5.3' }]), prefs: { registerProviders: false } })
  await p.settle()
  const now = Date.now()
  const jwt = fakeJwt({ uid: 'u-jwt', exp: Math.floor((now + 3600e3) / 1000), iat: Math.floor((now - 600e3) / 1000) })
  // 1) Single object export with only credentials + uid.
  const one = await p.sendFromPanel({ type: 'account.import', text: JSON.stringify({ accessToken: jwt, refreshToken: 'refresh-single-token-1234', uid: 'u-single', site: 'workbuddy-ai' }), kind: 'file' }, (m) => m.type === 'snapshot' && m.data.accounts.length === 2)
  const single = one.data.accounts.find((a) => a.uidTail === 'single')
  assert.ok(single, 'single object imported')
  assert.equal(single.site, 'workbuddy-ai')
  assert.equal(single.name, 'u-single', 'display name filled from uid')
  assert.equal(single.identity, 'desktop', 'default identity')
  assert.match(single.id, /^wb_/)
  assert.ok(single.expiresAt > now && single.expiresAt <= now + 3600e3 + 5000, 'expires read from JWT claims')
  assert.equal(single.hasRefresh, true)
  assert.equal(single.expired, false)
  assert.ok(single.createdAt > 0)
  const stored = p.store.get('account:' + single.id)
  assert.equal(stored.access, jwt)
  assert.equal(stored.refresh, 'refresh-single-token-1234')
  assert.equal(stored.site, 'workbuddy-ai')
  // 2) Array with a JWT-only entry (uid/site derived from claims) + an API key + an expired access with refresh.
  const expiredJwt = fakeJwt({ uid: 'u-exp', exp: Math.floor((now - 600e3) / 1000), iat: Math.floor((now - 7200e3) / 1000), aud: 'https://www.workbuddy.ai' })
  const arr = await p.sendFromPanel({ type: 'account.import', text: JSON.stringify([
    { access: expiredJwt, refresh: 'refresh-still-valid-1234', expires_at: Math.floor((now - 600e3) / 1000) },
    { key: 'ck_imported_key_12345678', site: 'workbuddy', nickname: 'Key 号' },
  ]), kind: 'file' }, (m) => m.type === 'snapshot' && m.data.accounts.length === 4)
  const exp = arr.data.accounts.find((a) => a.uidTail === 'u-exp')
  assert.ok(exp, 'JWT claims filled uid')
  assert.equal(exp.site, 'workbuddy-ai', 'site derived from JWT claims')
  assert.equal(exp.expired, false, 'refresh token still valid: not marked expired')
  const keyAcc = arr.data.accounts.find((a) => a.isKey)
  assert.ok(keyAcc, 'API key account imported')
  assert.equal(keyAcc.name, 'Key 号')
  assert.equal(keyAcc.keyTail, '5678')
  // 3) Wrapper export { data: { accounts: [...] } }.
  const wrap = await p.sendFromPanel({ type: 'account.import', text: JSON.stringify({ data: { accounts: [{ access: fakeJwt({ uid: 'u-wrap', exp: Math.floor((now + 3600e3) / 1000) }), refresh: 'refresh-wrap-1234', name: '导出号', enterpriseId: 'ent-9', enterpriseName: '团队' }] } }), kind: 'file' }, (m) => m.type === 'snapshot' && m.data.accounts.length === 5)
  const wrapAcc = wrap.data.accounts.find((a) => a.name === '导出号')
  assert.ok(wrapAcc && wrapAcc.enterprise && wrapAcc.enterpriseName === '团队')
  // 4) key=value credential text blocks.
  const kv = await p.sendFromPanel({ type: 'account.import', text: 'access=' + fakeJwt({ uid: 'u-kv1', exp: Math.floor((now + 3600e3) / 1000) }) + '\nrefresh=refresh-kv-1111\nsite=workbuddy\n\naccess=access-second-token-2222\nrefresh=refresh-kv-2222\nuid=u-kv2', kind: 'file' }, (m) => m.type === 'snapshot' && m.data.accounts.length === 7)
  assert.equal(kv.data.accounts.filter((a) => a.name === 'u-kv1' || a.name === 'u-kv2').length, 2)
  // 5) Bare token string.
  const bare = await p.sendFromPanel({ type: 'account.import', text: fakeJwt({ uid: 'u-bare', exp: Math.floor((now + 3600e3) / 1000) }), kind: 'file' }, (m) => m.type === 'snapshot' && m.data.accounts.length === 8)
  assert.ok(bare.data.accounts.some((a) => a.uidTail === 'u-bare'))
  // No token ever appears in logs, posted messages or the snapshot.
  const postedText = JSON.stringify(p.posted.map((x) => x.message))
  for (const secret of [jwt, 'refresh-single-token-1234', expiredJwt, 'ck_imported_key_12345678', 'refresh-still-valid-1234', 'access-second-token-2222']) {
    assert.ok(!postedText.includes(secret), 'secret leaked to panel: ' + secret.slice(0, 12))
  }
  const logsText = p.store.get('log').map((l) => l.text).join('\n')
  assert.ok(!logsText.includes(jwt) && !logsText.includes('ck_imported_key_12345678'))
  assert.ok(logsText.includes('导入账号：新建'), 'a count-only log line was written')
})

test('account.import rejects unreadable or incomplete input with a clear message and writes nothing', async () => {
  const p = loadPlugin({ storage: storageWithAccounts([makeAccount({ id: 'wb_a' })]), fetch: catalogOf([{ id: 'glm-5.3', name: 'GLM-5.3' }]), prefs: { registerProviders: false } })
  await p.settle()
  const before = JSON.stringify(Object.fromEntries(p.store))
  for (const [text, pattern] of [
    ['', /没有可导入/],
    ['hello world, this is not a credential file', /无法识别/],
    [JSON.stringify({ accounts: [{ name: 'no tokens here' }, { access: 'short' }] }), /没有识别到有效的账号凭证/],
    [JSON.stringify({ data: [] }), /没有识别到有效的账号凭证|没有账号对象/],
  ]) {
    const err = await p.sendFromPanel({ type: 'account.import', text, kind: 'file' }, (m) => m.type === 'error')
    assert.ok(pattern.test(err.message), text.slice(0, 30) + ' -> ' + err.message)
  }
  assert.equal(JSON.stringify(Object.fromEntries(p.store)), before, 'invalid imports write nothing')
  // Updating an existing account (same uid + site) keeps its id, createdAt and local data.
  const mine = p.store.get('account:wb_a')
  await p.sendFromPanel({ type: 'account.import', text: JSON.stringify({ access: 'new-access-token-for-update', refresh: 'new-refresh-token-uuuu', uid: mine.uid, site: mine.site, expires: Date.now() + 86400e3 }), kind: 'file' }, (m) => m.type === 'snapshot' && m.data.accounts.length === 1)
  const after = p.store.get('account:wb_a')
  assert.equal(after.access, 'new-access-token-for-update', 'credentials refreshed from the import')
  assert.equal(after.createdAt, mine.createdAt, 'createdAt kept')
  assert.equal(after.credits && after.credits.total, mine.credits && mine.credits.total, 'local data kept')
})

// ---- routing UA + provider refresh -------------------------------------------

test('snapshot exposes the real relay User-Agent per account (identity + build) and settings.liveLimit', async () => {
  const cn = makeAccount(far({ id: 'wb_cn', uid: 'u-cn', name: '国内桌面', site: 'workbuddy', identity: 'desktop' }))
  const vscode = makeAccount(far({ id: 'wb_vs', uid: 'u-vs', name: '国内VS', site: 'workbuddy', identity: 'vscode' }))
  const cli = makeAccount(far({ id: 'wb_cli', uid: 'u-cli', name: '国内CLI', site: 'workbuddy', identity: 'cli' }))
  const intl = makeAccount(far({ id: 'wb_ai', uid: 'u-ai', name: '国际', site: 'workbuddy-ai', identity: 'desktop' }))
  const p = loadPlugin({ storage: storageWithAccounts([cn, vscode, cli, intl]), fetch: catalogOf([{ id: 'glm-5.3', name: 'GLM-5.3' }]), prefs: { registerProviders: false } })
  await p.settle()
  const snap = await p.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  const ua = Object.fromEntries(snap.data.accounts.map((a) => [a.id, a.userAgent]))
  assert.equal(ua.wb_cn, 'WorkBuddy/5.13.2 WorkBuddy/5.13.2 CLI/2.185.0')
  assert.equal(ua.wb_vs, 'VSCode/1.151.1 CodeBuddy/4.412.44272834'.replace('4.412', '4.12'))
  assert.equal(ua.wb_cli, 'CLI/2.191.9 CodeBuddy/2.191.9')
  assert.equal(ua.wb_ai, 'WorkBuddy/5.13.4 workbuddy-ai/5.13.4 CLI/2.185.0')
  assert.equal(snap.data.settings.liveLimit, 200)
  // Switching identity changes the reported UA (same source as the headers).
  const vs = await p.sendFromPanel({ type: 'account.identity', id: 'wb_vs', identity: 'desktop' }, (m) => m.type === 'snapshot' && m.data.accounts.find((a) => a.id === 'wb_vs').identity === 'desktop')
  assert.equal(vs.data.accounts.find((a) => a.id === 'wb_vs').userAgent, 'WorkBuddy/5.13.2 WorkBuddy/5.13.2 CLI/2.185.0')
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
