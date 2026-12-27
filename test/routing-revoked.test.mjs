import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loadPlugin, makeAccount, storageWithAccounts, apiResponse } from './helpers.mjs'

const json = (status, body) => ({ status, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const sse = () => 'data: ' + JSON.stringify({ choices: [{ delta: { content: 'OK' }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 2 } }) + '\n\ndata: [DONE]\n\n'
const chat = (id) => ({ id: 'rev-' + id, method: 'POST', path: '/v1/cn/chat/completions', body: JSON.stringify({ model: 'model', messages: [{ role: 'user', content: 'hello ' + id }] }) })

async function hello(plugin) {
  const reply = await plugin.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  return reply.data
}

test('B1: a revoked refresh token persists routing off for that account and shows as auto-disabled', async () => {
  const revoked = makeAccount({ id: 'rev', name: '被吊销的号', uid: 'u-rev', expires: Date.now() - 1000 })
  const healthy = makeAccount({ id: 'ok', name: '正常号', uid: 'u-ok', access: 'access-token-ok', refresh: 'refresh-token-ok' })
  const fetch = async (url) => {
    const path = new URL(url).pathname
    if (path === '/v2/plugin/auth/token/refresh') return json(401, { code: 12153, msg: 'refresh token revoked' })
    if (path === '/v2/billing/meter/checkin-activity-status') return apiResponse({ active: true, today_checked_in: false })
    return apiResponse({})
  }
  const plugin = loadPlugin({ storage: storageWithAccounts([revoked, healthy]), prefs: { registerProviders: false }, fetch })
  await plugin.settle()
  await plugin.exports.checkin({})
  await plugin.waitFor(() => {
    const routing = plugin.store.get('prefs')?.routing?.accounts?.rev
    return routing && routing.autoDisabled === true && routing.enabled === false ? routing : null
  })
  const routing = plugin.store.get('prefs').routing.accounts
  assert.equal(routing.rev.enabled, false)
  assert.equal(routing.rev.autoDisabled, true)
  assert.ok(String(routing.rev.autoDisabledReason || '').length > 0)
  assert.equal(routing.ok, undefined, 'the healthy account keeps routing on')

  const snap = await hello(plugin)
  const a = snap.accounts.find((x) => x.id === 'rev')
  const b = snap.accounts.find((x) => x.id === 'ok')
  assert.equal(a.expired, true)
  assert.equal(a.routingEnabled, false)
  assert.equal(a.routingAutoDisabled, true)
  assert.equal(b.routingEnabled, true)
  assert.equal(b.routingAutoDisabled, false)

  const status = await plugin.exports.status()
  assert.ok(status.includes('路由自动停用 被吊销的号'), status)
  const accountsText = await plugin.exports.accounts()
  assert.ok(accountsText.includes('会话路由已自动停用'), accountsText)
})

test('B1: startup normalizes historical revoked accounts, leaving manual off-switches and ordinary expiry alone', async () => {
  const now = Date.now()
  const old = makeAccount({ id: 'old', name: '旧吊销', uid: 'u-old', expires: now - 5000, expired: true, expiredReason: 'refresh token revoked', refreshExpiresAt: 0 })
  const manual = makeAccount({ id: 'manual', name: '手动关闭', uid: 'u-manual', expires: now - 5000, expired: true, expiredReason: 'refresh token revoked', refreshExpiresAt: 0 })
  const plain = makeAccount({ id: 'plain', name: '普通过期', uid: 'u-plain', expires: now - 5000, expired: true, expiredReason: '登录已过期', refreshExpiresAt: 0 })
  const plugin = loadPlugin({
    storage: storageWithAccounts([old, manual, plain]),
    prefs: { registerProviders: false, routing: { mode: 'smart', accounts: { manual: { enabled: false, order: 0, weight: 1, models: {} } } } },
    fetch: async () => apiResponse({}),
  })
  await plugin.settle()
  await plugin.waitFor(() => plugin.store.get('prefs')?.routing?.accounts?.old?.autoDisabled === true)
  const routing = plugin.store.get('prefs').routing.accounts
  assert.equal(routing.old.enabled, false)
  assert.equal(routing.old.autoDisabled, true)
  assert.equal(routing.manual.enabled, false)
  assert.notEqual(routing.manual.autoDisabled, true, 'a manual off switch has no autoDisabled flag')
  assert.equal(routing.plain, undefined, 'ordinary expiry is not a revoked sign-in')
  // A second boot is idempotent.
  const again = loadPlugin({ storage: Object.fromEntries(plugin.store), prefs: plugin.store.get('prefs'), fetch: async () => apiResponse({}) })
  await again.settle()
  assert.equal(again.store.get('prefs').routing.accounts.old.autoDisabled, true)
})

test('B1: signing in again re-enables an auto-disabled account but never a manually disabled one', async () => {
  const now = Date.now()
  const revoked = makeAccount({ id: 'rev', name: '被吊销', uid: 'u-rev', expires: now - 5000, expired: true, expiredReason: 'refresh token revoked', refreshExpiresAt: 0 })
  const manual = makeAccount({ id: 'man', name: '手动', uid: 'u-man', expires: now, access: 'access-token-man' })
  let tokenPolls = 0, loginUid = '', loginName = ''
  const fetch = async (url) => {
    const path = new URL(url).pathname
    if (path === '/v2/plugin/auth/state') return apiResponse({ state: 'st-' + ++tokenPolls, authUrl: 'https://copilot.tencent.com/login' })
    if (path === '/v2/plugin/auth/token') return apiResponse({ accessToken: 'new-access-token-rev', refreshToken: 'new-refresh-token-rev', expiresIn: 3600, refreshExpiresIn: 2592000, domain: 'copilot.tencent.com', tokenType: 'Bearer' })
    if (path === '/v2/plugin/login/account') return apiResponse({ uid: loginUid, nickname: loginName, type: 'personal' })
    return apiResponse({})
  }
  const plugin = loadPlugin({
    storage: storageWithAccounts([revoked, manual]),
    prefs: { registerProviders: false, routing: { mode: 'smart', accounts: { rev: { enabled: false, autoDisabled: true, autoDisabledReason: 'revoked' }, man: { enabled: false, order: 0, weight: 1, models: {} } } } },
    fetch,
  })
  await plugin.settle()
  const login = async (uid, name) => {
    loginUid = uid
    loginName = name
    const started = await plugin.sendFromPanel({ type: 'login.start', site: 'workbuddy' }, (m) => m.type === 'login.started')
    const done = await plugin.sendFromPanel({ type: 'login.poll', id: started.login.id }, (m) => m.type === 'login.done' || m.type === 'login.error')
    assert.equal(done.type, 'login.done')
    return done
  }
  await login('u-rev', '被吊销')
  let routing = plugin.store.get('prefs').routing.accounts
  assert.equal(routing.rev.enabled, true, 're-login restores routing')
  assert.notEqual(routing.rev.autoDisabled, true, 'autoDisabled flag is cleared')
  assert.equal(routing.rev.autoDisabledReason, undefined)
  await login('u-man', '手动')
  routing = plugin.store.get('prefs').routing.accounts
  assert.equal(routing.man.enabled, false, 'a manual off switch stays off after re-login')
  assert.notEqual(routing.man.autoDisabled, true)
})

test('B1/B2: a manual switch-on clears the auto-disabled flag', async () => {
  const account = makeAccount({ id: 'acc', name: '账号', uid: 'u-acc', expired: true, expiredReason: 'refresh token revoked', refreshExpiresAt: 0, expires: Date.now() - 5000 })
  const plugin = loadPlugin({
    storage: storageWithAccounts([account]),
    prefs: { registerProviders: false, routing: { mode: 'smart', accounts: { acc: { enabled: false, autoDisabled: true, autoDisabledReason: 'revoked' } } } },
    fetch: async () => apiResponse({}),
  })
  await plugin.settle()
  await plugin.sendFromPanel({ type: 'account.toggle', id: 'acc', enabled: true }, (m) => m.type === 'snapshot')
  const opt = plugin.store.get('prefs').routing.accounts.acc
  assert.equal(opt.enabled, true)
  assert.notEqual(opt.autoDisabled, true)
  assert.equal(opt.autoDisabledReason, undefined)
})

test('B2: snapshot, status and accounts tools summarize routing cooldown until and reason', async () => {
  const now = Date.now()
  const accounts = [makeAccount({ id: 'a0', uid: 'u0', name: '主号', access: 'access-token-aaaa' }), makeAccount({ id: 'a1', uid: 'u1', name: '辅号', access: 'access-token-bbbb' })]
  let opens = 0
  const plugin = loadPlugin({
    now,
    storage: storageWithAccounts(accounts),
    prefs: { registerProviders: false, routing: { mode: 'order' } },
    fetch: async () => apiResponse({}),
    open: async () => ++opens === 1 ? { status: 429, headers: { 'Retry-After': '90' }, handle: 'limited' } : { status: 200, handle: 'up' },
    read: async (h) => ({ data: h === 'limited' ? JSON.stringify({ code: 100, msg: 'limited' }) : sse(), done: true }),
  })
  await plugin.settle()
  const [answer] = await plugin.emit('network.request', chat('cooldown'))
  assert.equal(answer.status, 200)
  const until = now + 90000
  const snap = await hello(plugin)
  const a0 = snap.accounts.find((a) => a.id === 'a0')
  const a1 = snap.accounts.find((a) => a.id === 'a1')
  assert.equal(a0.routingBlocks.length, 1)
  assert.equal(a0.routingBlocks[0].model, '')
  assert.equal(a0.routingBlocks[0].reason, 'rate-limit')
  assert.equal(a0.routingBlocks[0].label, '上游限流')
  assert.equal(a0.routingBlocks[0].until, until)
  assert.deepEqual(a1.routingBlocks, [])

  const status = await plugin.exports.status()
  assert.ok(status.includes('路由冷却 主号：'), status)
  assert.ok(status.includes('上游限流'), status)
  const accountsText = await plugin.exports.accounts()
  assert.ok(accountsText.includes('路由状态：'), accountsText)
  assert.ok(accountsText.includes('主号：账号 冷却至'), accountsText)
  assert.ok(accountsText.includes('上游限流'), accountsText)

  // Once the cooldown elapses the block is no longer shown, and blocks for a newer sign-in are hidden too.
  plugin.clock.now = until + 1
  const later = await plugin.exports.status()
  assert.ok(!later.includes('路由冷却'), later)
  const account = plugin.store.get('account:a0')
  plugin.store.set('account:a0', { ...account, loginAt: until + 10 })
  assert.ok(!(await plugin.exports.accounts()).includes('路由冷却'), 'a block older than the last sign-in is ignored')
})

test('B2: panel cooldown summary uses the routing blocks with time and reason', () => {
  const panelCode = readFileSync(new URL('../sh.kettu/ui/panel.js', import.meta.url), 'utf8')
  const strStart = panelCode.indexOf('const STR = {')
  const strEnd = panelCode.indexOf('\nconst ICONS = {', strStart)
  const tStart = panelCode.indexOf('function t(key, vars) {')
  const tEnd = panelCode.indexOf('function el(tag, attrs) {', tStart)
  const cStart = panelCode.indexOf('const COOLDOWN_REASON_KEYS')
  const cEnd = panelCode.indexOf('function renderAccountCard(', cStart)
  assert.ok(strStart >= 0 && strEnd > strStart && tStart >= 0 && tEnd > tStart && cStart >= 0 && cEnd > cStart, 'panel strings and cooldown code are present')
  const helpers = new Function(panelCode.slice(strStart, strEnd) + '\n' + panelCode.slice(tStart, tEnd) + '\nconst lang = () => \"zh\"; const fmtTime = (ms) => \"T+\" + ms; ' + panelCode.slice(cStart, cEnd) + '; return cooldownSummary')()
  assert.equal(helpers({ routingBlocks: [{ model: '', reason: 'rate-limit', label: '上游限流', until: 2000 }] }, 1000), '账号 冷却至 T+2000（上游限流）')
  assert.equal(helpers({ routingBlocks: [{ model: 'glm-5', reason: 'model-quota', label: '模型额度用满', until: 0 }] }, 1000), '模型 glm-5 已暂停路由（模型额度用满）')
  assert.equal(helpers({ routingBlocks: [{ model: '', reason: 'something-new', label: '未知', until: 0 }] }, 1000), '账号 已暂停路由（未知）')
  assert.equal(helpers({ routingBlocks: [{ model: '', reason: 'rate-limit', until: 500 }] }, 1000), '账号 已暂停路由（上游限流）')
  assert.equal(helpers({ routingBlocks: [] }, 1000), '')
  assert.ok(panelCode.includes("cooldownLine: '路由冷却：{text}'"))
  assert.ok(panelCode.includes("coolReasonRevoked: '会话已吊销'"))
})
