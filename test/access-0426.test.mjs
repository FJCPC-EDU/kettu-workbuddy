import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import { loadPlugin, apiResponse, makeAccount, storageWithAccounts } from './helpers.mjs'
import { createFakeClock, createFakeDocument, createFakeHost } from './ui-dom.mjs'

const json = (a) => JSON.parse(a.body)
const pathOf = (url) => new URL(url).pathname
const NOW = Date.parse('2026-12-26T10:00:00+08:00')
const HOUR = 3600000

// ---- 20-credit balance reserve in routing -----------------------------------------------

async function bootRoute(opts = {}) {
  const accounts = opts.accounts || [makeAccount({ id: 'a0', uid: 'u0', name: '账号0', credits: { total: 19, at: NOW } }), makeAccount({ id: 'a1', uid: 'u1', name: '账号1', credits: { total: 20, at: NOW } })]
  const p = loadPlugin({
    now: opts.now === undefined ? NOW : opts.now,
    storage: { ...storageWithAccounts(accounts), ...(opts.storage || {}) },
    prefs: { registerProviders: false, routing: { mode: opts.mode || 'order', ...(opts.routing || {}) } },
    fetch: async () => apiResponse({}),
    open: async (url, init) => { (opts.hits || []).push({ url, uid: init && init.headers ? init.headers['X-User-Id'] : '' }); return { status: 200, handle: 'up' } },
    read: async () => ({ data: 'data: ' + JSON.stringify({ choices: [{ delta: { content: 'OK' }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 2 } }) + '\n\ndata: [DONE]\n\n', done: true }),
  })
  await p.settle()
  return p
}
const chatReq = (id) => ({ id: 'r-' + id, method: 'POST', path: '/v1/cn/chat/completions', body: JSON.stringify({ model: 'model', messages: [{ role: 'user', content: 'hi ' + id }] }) })
const liveRows = async (p) => { await p.emit('ui.message', { view: 'panel', frame: 'f', message: { type: 'live.poll' } }); return p.posted.filter((x) => x.to?.frame === 'f' && x.message.type === 'live').at(-1).message.rows }

test('balance reserve: 19 credits is skipped with balance-reserve, 20 is routed; skips carry the reason', async () => {
  const hits = []
  const p = await bootRoute({ hits })
  const [ans] = await p.emit('network.request', chatReq('a'))
  assert.equal(ans.status, 200)
  assert.deepEqual(hits.map((h) => h.uid), ['u1'], 'only the account at 20 is routed')
  await p.waitFor(() => p.store.get('forward-live')?.some((r) => r.state === 'done'))
  const row = (await liveRows(p)).find((r) => r.state === 'done')
  const skip = row.routing.skips.find((s) => s.account === '账号0')
  assert.equal(skip.reason, 'balance-reserve')
  assert.equal(row.routing.candidates, 1)
})

test('balance reserve: 19.99 is skipped, 20 exactly routes; across modes the same threshold applies; zero stays balance-empty', async () => {
  for (const [total, mode, expectRouted, expectReason] of [[19.99, 'smart', false, 'balance-reserve'], [20, 'smart', true, ''], [19, 'usage', false, 'balance-reserve'], [20, 'drain', true, ''], [0, 'order', false, 'balance-empty'], [5, 'rotate', false, 'balance-reserve']]) {
    const acc = makeAccount({ id: 'a0', uid: 'u0', name: '账号0', credits: { total, at: NOW } })
    const p = await bootRoute({ accounts: [acc], mode })
    const [ans] = await p.emit('network.request', chatReq(String(total) + mode))
    if (expectRouted) {
      assert.equal(ans.status, 200, total + ' ' + mode)
    } else {
      assert.equal(ans.status, 429, total + ' ' + mode + ' should not route')
      await p.waitFor(() => p.store.get('forward-live')?.some((r) => r.state !== 'running'))
      const row = (await liveRows(p))[0]
      assert.equal(row.routing.skips[0].reason, expectReason, total + ' ' + mode)
    }
  }
})

test('balance reserve: API-key accounts (no balance data) are unaffected, multi-account routes only to >= 20', async () => {
  const low = makeAccount({ id: 'low', uid: 'u-low', name: '低余额', credits: { total: 5, at: NOW } })
  const ok = makeAccount({ id: 'ok', uid: 'u-ok', name: '够余额', credits: { total: 50, at: NOW } })
  const keyAcc = makeAccount({ id: 'key', uid: 'u-key', name: 'Key号', source: 'key', key: 'ck_test_key_1234567890', access: 'ck_test_key_1234567890', refresh: '' })
  const hits = []
  const p = await bootRoute({ accounts: [low, ok, keyAcc], hits, mode: 'rotate' })
  for (let i = 0; i < 4; i++) assert.equal((await p.emit('network.request', chatReq('m' + i)))[0].status, 200)
  assert.ok(!hits.some((h) => h.uid === 'u-low'), 'the account under 20 is never routed to')
  assert.ok(hits.some((h) => h.uid === 'u-ok'))
  // Only the API-key account (no credits field) routes normally.
  const p2 = await bootRoute({ accounts: [keyAcc], mode: 'order' })
  assert.equal((await p2.emit('network.request', chatReq('key-only')))[0].status, 200)
})

test('balance reserve: panel card and routing account row show the reserve hint under 20 and hide it at 20+; i18n in zh and en', () => {
  const panel = readFileSync(new URL('../sh.kettu/ui/panel.js', import.meta.url), 'utf8')
  const zhBlock = panel.slice(panel.indexOf('zh: {'), panel.indexOf('en: {'))
  const enBlock = panel.slice(panel.indexOf('en: {'), panel.indexOf('const ICONS = {'))
  for (const key of ['balanceReserveBadge', 'balanceReserveHint', 'coolReasonBalanceReserve']) {
    assert.ok(new RegExp('\\b' + key + ':').test(zhBlock), 'zh has ' + key)
    assert.ok(new RegExp('\\b' + key + ':').test(enBlock), 'en has ' + key)
  }
  assert.ok(zhBlock.includes("balanceReserveBadge: '预留 20 积分 · 已暂停路由'"))
  assert.ok(enBlock.includes("balanceReserveBadge: 'Reserved 20 credits · routing paused'"))
  assert.ok(panel.includes("'balance-reserve': 'coolReasonBalanceReserve'"))
  assert.ok(panel.includes("'balance-reserve': ['余额低于 20 积分预留', 'Balance below the 20-credit reserve']"))
  // Render the real account card through a fake DOM (same boot as panel-access test).
  const doc = createFakeDocument()
  const clock = createFakeClock()
  const host = createFakeHost({ theme: 'dark', locale: 'zh-CN' })
  const make = (tag, id) => { const node = doc.createElement(tag); if (id) node.setAttribute('id', id); return node }
  for (const [tag, id] of [['h1', 'title'], ['span', 'version'], ['span', 'headline'], ['button', 'refresh-btn'], ['div', 'job-banner'], ['div', 'toast']]) doc.documentElement.append(make(tag, id))
  const tabs = make('nav', 'tabs'); doc.documentElement.append(tabs)
  const main = make('main', 'main'); doc.documentElement.append(main)
  for (const name of ['accounts', 'usage', 'tasks', 'provider', 'settings', 'log', 'live']) { const tab = make('button', 'tab-' + name); tab.className = 'tab'; tab.dataset.tab = name; tabs.append(tab); const s = make('section', 'panel-' + name); s.className = 'panel'; main.append(s) }
  const sandbox = { document: doc, kettu: host.kettu, console, setTimeout: (fn, ms) => clock.setTimeout(fn, ms), clearTimeout: (id) => clock.clearTimeout(id), setInterval: (fn, ms) => clock.setInterval(fn, ms), clearInterval: (id) => clock.clearInterval(id), getComputedStyle: () => ({ getPropertyValue: () => '' }), matchMedia: () => ({ matches: false }) }
  vm.createContext(sandbox); vm.runInContext(panel, sandbox, { filename: 'panel.js' })
  const textOf = (node) => { if (!node) return ''; let out = String(node._text || ''); for (const c of node.children || []) out += ' ' + textOf(c); return out.replace(/\s+/g, ' ').trim() }
  const now = NOW
  const acc = (id, total, extra) => Object.assign({ id, site: 'workbuddy', siteName: 'WorkBuddy 国内版', siteShort: '国内版', intl: false, identity: 'desktop', identityRisk: false, routingEnabled: true, name: '账号' + id, uidTail: 'abc123', enterprise: false, enterpriseName: '', expired: false, expiredReason: '', expiresAt: now + 86400e3, hasRefresh: true, credits: { total, soonest: 0, at: now }, checkin: null, streak: null, lastError: '', lastErrorAt: 0, tasksAt: 0, userAgent: '', routingBlocks: [], modelLimits: [] }, extra || {})
  const snap = {
    type: 'snapshot', data: {
      version: '0.4.26', now, busy: false, forward: { running: true, port: 57675, stats: {} }, live: [], liveLimit: 200,
      creditUsage: { day: '2026-12-26', total: 0, estimated: 0, count: 0, byAccount: {} },
      usage: { day: '2026-12-26', total: 0, estimated: 0, count: 0, callsTotal: 0, tokensTotal: 0, mediaCalls: 0, mediaCredits: 0, accounts: [], models: [], kinds: [], sources: { http: { credits: 0, calls: 0 }, mcp: { credits: 0, calls: 0 } }, history: [] },
      mcp: { name: 'workbuddy-media', registered: true, error: '' },
      accounts: [
        acc('low', 19.5),
        acc('ok', 20),
        acc('exp', 5, { expired: true, expiredReason: '登录已过期' }),
        acc('key', null, { isKey: true, keyTail: '1234', credits: null }),
      ],
      logins: [], job: null, log: [],
      providers: { workbuddy: { site: 'workbuddy', name: 'WorkBuddy (国内版)', id: 'cn', enabled: true, registered: true, hasAccounts: true, models: 0, available: [], media: [], services: [], catalogStale: false, lastError: '', placeholder: '' }, 'workbuddy-ai': { site: 'workbuddy-ai', name: 'WorkBuddy AI (国际版)', id: 'ai', enabled: true, registered: true, hasAccounts: false, models: 0, available: [], media: [], services: [], catalogStale: false, lastError: '', placeholder: 'login' } },
      taskList: { accounts: [] },
      settings: { autoCheckin: true, checkinTime: '09:05', checkinTimes: ['09:05'], autoTasks: false, taskTimes: '09:15,21:15', taskTimesList: ['09:15', '21:15'], skillShare: false, buddyAuto: false, notify: true, registerProviders: true, statusbarPin: true, liveLimit: 200, mediaCatalog: true, routing: { mode: 'smart', accounts: {}, manual: {} } },
      relay: { origin: 'http://127.0.0.1:57675', defaultOrigin: 'http://127.0.0.1:57675' },
      schedule: { nextCheckin: null, nextTasks: null }, actions: [], sites: [],
    },
  }
  host.emit(snap); clock.advance(80)
  const accounts = doc.getElementById('panel-accounts')
  const cards = accounts.querySelectorAll('.account-card')
  const byCard = Object.fromEntries(cards.map((c) => [textOf(c.querySelector('.account-name')), c]))
  const lowText = textOf(byCard['账号low'])
  assert.ok(lowText.includes('预留 20 积分 · 已暂停路由'), 'low balance card shows the reserve badge: ' + lowText.slice(0, 160))
  assert.ok(lowText.includes('19.5'), 'balance number is kept on the card')
  assert.ok(byCard['账号low'].querySelectorAll('.balance-reserve-hint').length === 1)
  assert.ok(!textOf(byCard['账号ok']).includes('预留 20 积分'), 'balance 20 has no reserve hint')
  assert.ok(byCard['账号ok'].querySelectorAll('.balance-reserve-badge').length === 0)
  assert.ok(!textOf(byCard['账号exp']).includes('预留 20 积分'), 'expired account shows expired, not the reserve hint')
  assert.ok(!textOf(byCard['账号key']).includes('预留 20 积分'), 'API-key account has no balance reserve hint')
  // Routing view row shows the same badge under 20, not for 20.
  const provider = doc.getElementById('panel-provider')
  const rows = provider.querySelectorAll('.route-account')
  assert.equal(rows.length, 4)
  assert.ok(textOf(rows[0]).includes('预留 20 积分 · 已暂停路由') && textOf(rows[0]).includes('余额 19.5'))
  assert.ok(!textOf(rows[1]).includes('预留 20 积分'))
  // English locale text.
  host.setLocale('en'); clock.advance(80)
  const enText = textOf(doc.getElementById('panel-accounts'))
  assert.ok(enText.includes('Reserved 20 credits · routing paused'), 'en badge rendered')
  assert.ok(!('balance-reserve' in {}))
})

// ---- 20-credit reserve / fixed path: status output, copy, about --------------------------

test('access summary keeps the real LAN IP and fixed prefix without secrets; about mentions the fixed path, 20-credit reserve and quota persistence', () => {
  const manifest = JSON.parse(readFileSync(new URL('../plugin.json', import.meta.url), 'utf8'))
  for (const locale of ['zh-CN', 'en']) {
    const about = manifest.locales[locale].about
    assert.ok(about.length <= 4000, locale + ' about ' + about.length)
    assert.match(about, /\/workbuddy/, locale + ' fixed path')
    assert.match(about, /20/, locale + ' 20-credit reserve')
    assert.match(about, /quota-usage/, locale + ' quota-usage')
    assert.match(about, locale === 'zh-CN' ? /已完成/ : /Completed/, locale + ' task states')
  }
  // The panel renders no `<LAN-IP>` placeholder: the only mention is the explanatory "no <LAN-IP>" text.
  const panel = readFileSync(new URL('../sh.kettu/ui/panel.js', import.meta.url), 'utf8')
  const hits = panel.split('\n').filter((line) => line.includes('<LAN-IP>'))
  for (const line of hits) assert.ok(/无 `<LAN-IP>`|no `<LAN-IP>`/.test(line), 'only explanatory mentions of <LAN-IP>: ' + line.slice(0, 120))
})

test('fixed /workbuddy path never leaks the listener secret or user key into logs / live rows / snapshot', async () => {
  const p = loadPlugin({ storage: storageWithAccounts([makeAccount()]), fetch: async (url) => pathOf(url) === '/v3/config' ? apiResponse({ agents: [{ name: 'cli', models: ['glm-5.3'] }], models: [{ id: 'glm-5.3', name: 'GLM-5.3' }] }) : apiResponse({}) })
  await p.waitFor(() => p.listeners.has('WorkBuddy models'))
  await p.settle()
  await p.waitFor(() => p.store.get('prefs')?.access?.key)
  const key = p.store.get('prefs').access.key
  await p.sendFromPanel({ type: 'access.save', lanIp: '192.168.77.9' }, (m) => m.type === 'access' && m.data.lanIp === '192.168.77.9')
  await p.emit('network.request', { id: 'r1', method: 'GET', path: '/workbuddy/v1/models', headers: { authorization: 'Bearer ' + key }, from: '192.168.77.20' })
  await p.emit('network.request', { id: 'r2', method: 'GET', path: '/workbuddy/v1/models', headers: { authorization: 'Bearer wrong-key-999' }, from: '192.168.77.20' })
  await p.settle()
  const snap = await p.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  const snapText = JSON.stringify(snap.data)
  assert.equal(snap.data.access.lanIp, '192.168.77.9')
  assert.ok(!snapText.includes('secret-relay-token'))
  assert.ok(!snapText.includes(key))
  const stored = Object.fromEntries(p.store); delete stored.prefs; delete stored.providers
  const rest = JSON.stringify(stored)
  assert.ok(!rest.includes('secret-relay-token'))
  assert.ok(!rest.includes(key))
  const logs = JSON.stringify(p.store.get('log') || [])
  assert.ok(!logs.includes('secret-relay-token'))
  // A LAN copy uses the real IP and the fixed path.
  const before = p.clipboard.length
  await p.sendFromPanel({ type: 'access.copy', kind: 'base', host: 'lan' }, (m) => m.type === 'toast')
  assert.equal(p.clipboard[before], 'http://192.168.77.9:53111/secret-relay-token/workbuddy/v1')
})
