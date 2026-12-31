// Config membership cases adapted from niyouqianma/workbuddy2api-hub v2.9.6
// wb_classic_catalog.py and disk_accounts_models.go (MIT, Copyright (c) 2026).
import test from 'node:test'
import assert from 'node:assert/strict'
import { apiError, apiResponse, loadPlugin, makeAccount, storageWithAccounts } from './helpers.mjs'

const now = Date.parse('2026-12-30T11:00:00+08:00')
const cn = makeAccount({ uid: 'private-fixture-owner', expires: now + 7200000, refreshExpiresAt: now + 86400000, loginAt: now - 1000 })
const two = ['chat-A', 'chat-B']
const config = {
  code: 0, agents: [{ name: 'workbuddy', models: [] }, { name: 'cli', models: ['short'] }],
  models: [{ id: ' chat-A ', name: 'Model A', supportsImages: true, maxInputTokens: 4096 }],
  data: {
    agents: { workbuddy: { models: ['other-1', 'other-2', 'other-3'] }, ' CLI ': { models: [' chat-A ', 'chat-B', 'chat-B', '', 42] } },
    models: [{ id: 'chat-B', supportsToolCall: true, maxOutputTokens: 1600 }, { id: 'legacy' }],
    extra: { models: [{ id: 'chat-A', supportsToolCall: true, reasoning: { supportedEfforts: ['low', 'high'], defaultEffort: 'high' } }] },
    modelPromotions: [{ modelIds: ['chat-A'], badge: { label: '优惠' }, discount: { factor: 0 } }],
    productFeaturesConfig: { ModelRateLimitCap: { lines: [{ freeId: 'chat-A', paidId: 'chat-B' }] } },
  },
}
const snapshot = async p => (await p.sendFromPanel({ type: 'hello' }, m => m.type === 'snapshot')).data.providers.workbuddy
const sync = async p => (await p.sendFromPanel({ type: 'provider.sync' }, m => m.type === 'snapshot')).data.providers.workbuddy
const ids = p => p.providers.get('cn').models.map(m => m.id)
async function boot(fetch, account = cn, selected = two, storage = {}) {
  const hooks = {}
  const p = loadPlugin({ now, storage: { ...storageWithAccounts(Array.isArray(account) ? account : [account]), ...storage },
    prefs: { models: { workbuddy: selected, 'workbuddy-ai': null } }, fetch, hooks,
    instrument: code => code + '\nObject.assign(__wbTestHooks, { wbConfigAgent, wbCatalogFromConfig, wbReadCatalog });',
    open: async () => ({ status: 200, handle: 'reply' }), read: async () => ({ done: true,
      data: 'data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n' }),
  })
  await p.waitFor(() => p.providers.has('cn') && p.providers.has('ai'))
  await p.settle()
  return Object.assign(p, hooks)
}

test('reload with two selections and an empty WorkBuddy agent takes the longest active cli list, with root and nested metadata', async () => {
  const p = await boot(async () => apiError(200, config))
  const info = await snapshot(p)
  assert.deepEqual(ids(p), two)
  assert.deepEqual(info.selected, two)
  assert.deepEqual(info.available.map(m => m.id), two)
  assert.equal(info.services.length, 3)
  assert.equal(info.models, 2)
  assert.equal(info.catalogError, '')
  assert.equal(info.available[0].free, true)
  assert.equal(info.available[0].supportsImages, true)
  assert.equal(info.available[0].supportsToolCall, true)
  assert.equal(info.available[0].contextWindow, 4096)
  assert.equal(info.available[1].maxOutputTokens, 1600)
  assert.deepEqual(p.wbConfigAgent(config, cn.site).models, two)
  assert.deepEqual(p.wbCatalogFromConfig(config, { siteId: cn.site }).map(m => m.id), two)
  const full = await p.wbReadCatalog(cn)
  assert.deepEqual(full.rows.map(m => m.id), two)
  assert.deepEqual(full.capAliases, [two])
  const [listed] = await p.emit('network.request', { id: 'models', method: 'GET', path: '/v1/cn/models' })
  assert.deepEqual(JSON.parse(listed.body).data.filter(m => m.type === 'chat').map(m => m.id), two)
  const [answer] = await p.emit('network.request', { id: 'chat', method: 'POST', path: '/v1/cn/chat/completions',
    body: JSON.stringify({ model: two[0], messages: [{ role: 'user', content: 'hello' }] }) })
  assert.equal(answer.status, 200)
  const upstream = p.requests.find(r => r.open)
  assert.equal(JSON.parse(upstream.init.body).reasoning_effort, 'high')
  assert.equal(upstream.init.headers.Authorization, 'Bearer ' + cn.access)
  assert.ok(p.requests.filter(r => !r.open).every(r => r.url === 'https://copilot.tencent.com/v3/config' && r.init.redirect === 'manual'))
})

test('longest other list when cli is empty, no metadata-only legacy IDs, media or denied models', async () => {
  const payload = {
    agents: { cli: { models: ['  '] }, short: { models: ['short'] }, disabled: { enabled: false, models: ['x', 'y', 'z'] },
      wb: { models: ['ok', 'ok', 'also-ok', ' custom:private ', 'blocked', 'denied', 'expired', 'org', 'hidden',
        'workbuddy-tts', 'workbuddy-transcribe', 'bge-m3', 'picture', 'voice', 'movie', 'off', 'default-model', '   '] } },
    models: [
      { id: 'ok', supportsImages: true, disabledMultimodal: true }, { id: 'blocked', disabled: true },
      { id: 'denied', permission: 'denied' }, { id: 'expired', expiresAt: now - 1 }, { id: 'org', enterpriseOnly: true },
      { id: 'off', enabled: false }, { id: 'hidden', visible: false }, { id: 'picture', imageGeneration: {} },
      { id: 'movie', tags: ['text-to-video'] }, { id: 'voice', tags: ['text-to-speech'] }, { id: 'legacy' },
      { id: 'hy4flash', isDefault: true }, { id: 'hy4flash-free' }, { id: 'hy4free', restricted: true },
      { id: 'not-a-grant', credits: 'x0' }, { id: 'off-by-default', isDefault: true, available: false },
    ],
  }
  const p = await boot(async () => apiResponse(payload), cn, null)
  assert.deepEqual(ids(p), ['ok', 'also-ok', 'hy4flash', 'hy4flash-free'])
  const info = await snapshot(p)
  assert.equal(info.available[0].supportsImages, false)
  assert.deepEqual(info.media.map(m => m.id), ['movie'])
  assert.equal(info.services.length, 3)
})

test('catalogue accepts a UTF-8 BOM and preserves selection', async () => {
  const p = await boot(async () => ({ status: 200, body: '\uFEFF' + JSON.stringify(config) }))
  assert.deepEqual(ids(p), two)
  assert.deepEqual((await snapshot(p)).selected, two)
})

for (const [name, answer, why] of [
  ['local read', { status: 200, body: { raw: 'private-fixture' } }, /本机读取目录异常.*HTTP 200/],
  ['HTML', { status: 200, body: '<html>private-fixture</html>' }, /HTML.*HTTP 200/],
  ['broken JSON', { status: 200, body: '{private-fixture' }, /无效 JSON.*HTTP 200/],
  ['blank', { status: 200, body: ' ' }, /正文为空.*HTTP 200/],
  ['null', apiError(200, null), /根层为null.*HTTP 200/],
  ['array', apiError(200, [config]), /根层为数组.*HTTP 200/],
  ['data array', apiResponse([config]), /data 为数组.*HTTP 200/],
  ['nested metadata', apiResponse({ 'private-fixture': config }), /缺少 agents.*data 为对象.*HTTP 200/],
  ['media metadata only', apiResponse({ models: [{ id: 'movie', tags: ['image-to-video'] }] }), /缺少 agents.*HTTP 200/],
  ['bad agents', apiResponse({ agents: 'private-fixture' }), /data.agents 为字符串.*HTTP 200/],
  ['bad models', apiResponse({ agents: { 'private-fixture': { models: {} } } }), /data.agents.*models 为对象.*HTTP 200/],
  ['nested refusal', apiResponse({ success: false, agents: config.agents }), /业务失败.*HTTP 200/],
  ['nested error', apiResponse({ code: 0, error: { code: 403 }, agents: config.agents }), /权限.*HTTP 200.*403/],
  ['no code', apiError(200, { ok: false, data: config }), /业务失败.*HTTP 200/],
  ['empty', apiResponse({ agents: [{ name: 'cli', models: [] }], models: [{ id: 'hy4free' }, { id: 'default', isDefault: true }] }), /列表为空.*HTTP 200/],
  ['unrecognized', apiResponse({ models: [{ id: 'orphan' }] }), /无法识别.*HTTP 200/],
  ['wrong list member type', apiResponse({ agents: { cli: { models: [{ id: 'orphan' }] } } }), /无法识别.*HTTP 200/],
  ['fixed non-chat services', apiResponse({ agents: { cli: { models: ['workbuddy-tts', 'workbuddy-transcribe', 'bge-m3'] } } }), /仅返回媒体.*HTTP 200/],
  ['media', apiResponse({ agents: { cli: { models: ['movie'] } }, models: [{ id: 'movie', tags: ['image-to-video'] }] }), /仅返回媒体.*HTTP 200/],
  ['restricted', apiResponse({ allowedModelIds: [], agents: { cli: { models: two } } }), /权限.*HTTP 200/],
  ['business error', apiError(200, { code: 9001, msg: 'private-fixture', data: config }), /HTTP 200.*9001/],
  ['nested business error', apiResponse({ code: 8123, msg: 'private-fixture', agents: config.agents }), /HTTP 200.*8123/],
  ['redirect', { status: 307, headers: { location: 'https://www.workbuddy.ai/private-fixture' }, body: '' }, /重定向.*HTTP 307/],
  ['other site', apiResponse({ realm: 'intl', agents: config.agents }), /权限.*HTTP 200/],
  ['other owner', apiResponse({ uid: 'unrelated', agents: config.agents }), /权限.*HTTP 200/],
  ['unknown business code', apiError(200, { code: 'private-fixture', data: config }), /HTTP 200.*业务码/],
  ['scope refusal', apiError(403, { code: 4031, msg: 'private-fixture' }), /HTTP 403.*4031/],
  ['auth refusal', apiError(401, { code: 12153, msg: 'private-fixture' }), /HTTP 401.*12153/],
]) test('catalogue ' + name + ' cannot appear healthy, clear ticks or reuse the previous result', async () => {
  let reply = apiError(200, config)
  const p = await boot(async () => reply)
  assert.deepEqual(ids(p), two)
  reply = answer
  const info = await sync(p)
  assert.equal(info.models, 0)
  assert.equal(info.placeholder, 'error')
  assert.equal(info.catalogStale, false)
  assert.match(info.catalogError, why)
  assert.deepEqual(ids(p), ['workbuddy-catalog-error'])
  assert.deepEqual(info.available, [])
  assert.equal(p.store.get('routing-state')?.catalogs?.[cn.id], undefined)
  assert.deepEqual(info.selected, two)
  assert.deepEqual(p.store.get('prefs').models.workbuddy, two)
  assert.equal(info.media.length, name === 'media' || name === 'media metadata only' ? 1 : 0)
  assert.equal(info.services.length, 3)
  assert.equal(p.requests.some(r => r.url.endsWith('/token/refresh')), false)
  assert.doesNotMatch(JSON.stringify([p.store.get('providers'), p.posted, p.logs]), /private-fixture|access-token-aaaa|refresh-token-aaaa/)
  reply = apiError(200, config)
  assert.equal((await sync(p)).models, 2)
  assert.deepEqual(ids(p), two)
})

test('no selection and retained unavailable selections have separate feedback from an empty catalogue', async () => {
  for (const [selection, message] of [[[], /未勾选/], [['prior'], /不在当前目录/]]) {
    const p = await boot(async () => apiError(200, config), cn, selection)
    const info = await snapshot(p)
    assert.equal(info.placeholder, 'no-model')
    assert.equal(info.catalogError, '')
    assert.match(info.lastError, message)
    assert.deepEqual(info.selected, selection)
    assert.deepEqual(info.available.map(m => m.id), two)
    assert.deepEqual(ids(p), ['workbuddy-no-model'])
  }
})

test('enterprise custom models require a matching grant and cannot override an explicit denial', async () => {
  const team = { ...cn, enterpriseId: 'org-1' }
  const fetch = async url => url.endsWith('/v3/config')
    ? apiResponse({ agents: { cli: { models: ['shared', 'custom:blocked'] } }, models: [
      { id: 'custom:blocked', enabled: false }, { id: 'custom:allowed', enterpriseId: 'org-1' },
      { id: 'custom:other', enterpriseId: 'org-2' }, { id: 'custom:expired', expiresAt: now - 1 },
    ] })
    : apiResponse({ list: [{ id: 'custom:blocked' }, { id: 'custom:console' }, { id: 'custom:refused', allowed: false }] })
  const p = await boot(fetch, team, null)
  assert.deepEqual(ids(p), ['shared', 'custom:allowed', 'custom:console'])
  assert.equal(p.requests[1].url, 'https://copilot.tencent.com/console/enterprises/org-1/config/models')
  assert.equal(p.requests[1].init.headers['X-Enterprise-Id'], 'org-1')
  const q = await boot(fetch, cn, null)
  assert.deepEqual(ids(q), ['shared'])
  assert.equal(q.requests.length, 1)
})

for (const change of [{ loginAt: now }, { uid: 'new-owner' }, { enterpriseId: 'new-org' }, { site: 'workbuddy-ai' }, { expired: true }]) {
  test('no cross-login cache reuse after ' + Object.keys(change)[0] + ' changes', async () => {
    const p = await boot(async () => apiError(200, config))
    assert.deepEqual(ids(p), two)
    const q = await boot(async () => apiError(503, { msg: 'private-fixture' }), { ...cn, ...change }, two, { providers: p.store.get('providers') })
    assert.deepEqual((await snapshot(q)).available, [])
    assert.ok([...q.providers.values()].every(v => v.models.every(m => !two.includes(m.id))))
    assert.deepEqual((await snapshot(q)).selected, two)
    assert.doesNotMatch(JSON.stringify(q.store.get('providers')), /private-fixture|new-org|new-owner/)
  })
}

test('one chat catalogue denial never revokes or replaces another account’s list', async () => {
  const second = { ...cn, uid: 'owner-2', access: 'fixture-only-second', id: 'second' }
  const p = await boot(async (_, init) => init.headers['X-User-Id'] === second.uid
    ? apiError(200, config) : apiError(401, { externalRevocation: true, msg: 'private-fixture' }), [cn, second])
  assert.deepEqual(ids(p), two)
  assert.equal(p.store.get('account:' + cn.id).expired, true)
  assert.equal(p.store.get('account:' + second.id).expired, false)
  assert.deepEqual((await snapshot(p)).available.map(m => m.id), two)
  assert.deepEqual(p.requests.map(r => r.init.headers.Authorization), ['Bearer ' + cn.access, 'Bearer ' + second.access])
  assert.deepEqual(Object.keys(p.store.get('routing-state').catalogs), ['second'])
})

test('catalogue storage and diagnostics never retain response data, account identifiers or tokens', async () => {
  const p = await boot(async () => apiResponse({
    agents: { cli: { models: ['chat-A'] } }, context: { raw: 'private-fixture-ignored' },
    models: [{ id: 'chat-A', name: cn.uid, descriptionZh: cn.refresh, reasoning: { supportedEfforts: [cn.access, 'high'] } }],
    hidden: { permission: 'denied', models: [{ id: 'private-fixture-model', isDefault: true }] },
    modelPromotions: [{ modelIds: ['chat-A'], badge: { label: cn.access }, hover: { textZh: cn.uid },
      schedule: { daily: [{ start: '08:00', end: '18:00', raw: cn.refresh }] } }],
  }))
  assert.deepEqual(ids(p), ['chat-A'])
  const info = await snapshot(p)
  assert.equal(info.available.length, 1)
  const out = JSON.stringify([p.posted, p.logs, p.store.get('providers'), p.store.get('routing-state'), [...p.providers.values()]])
  for (const value of [cn.uid, cn.access, cn.refresh, 'private-fixture-']) assert.ok(!out.includes(value))
})
