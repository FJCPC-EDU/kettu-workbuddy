import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import { createFakeClock, createFakeDocument, createFakeHost } from './ui-dom.mjs'

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8')
const liveUsageCode = read('sh.kettu/ui/live-usage.js')
const panelCode = read('sh.kettu/ui/panel.js')

// Runs the real live-usage page script against a fake DOM, clock and Kettu host.
function bootLiveUsage(options) {
  const opts = options || {}
  const doc = createFakeDocument()
  const clock = createFakeClock()
  const host = createFakeHost({ theme: opts.theme || 'dark' })
  if (opts.hidden) doc.hidden = true
  const sandbox = {
    document: doc,
    kettu: host.kettu,
    console: console,
    setTimeout: (fn, ms) => clock.setTimeout(fn, ms),
    clearTimeout: (id) => clock.clearTimeout(id),
    setInterval: (fn, ms) => clock.setInterval(fn, ms),
    clearInterval: (id) => clock.clearInterval(id),
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    matchMedia: () => ({ matches: false }),
  }
  vm.createContext(sandbox)
  vm.runInContext(liveUsageCode, sandbox, { filename: 'live-usage.js' })
  return { doc, clock, host }
}

function usageMessage() {
  const now = Date.now()
  const day = new Date(now + 8 * 3600000).toISOString().slice(0, 10)
  const hourly = Array.from({ length: 24 }, (_, hour) => ({ hour, calls: hour === 9 ? 2 : 0, ok: hour === 9 ? 2 : 0, credits: hour === 9 ? 1.25 : 0, tokens: hour === 9 ? 3400 : 0 }))
  return {
    type: 'usage',
    version: '0.4.13',
    now: now,
    day: day,
    forward: { running: true, port: 57675, defaultOrigin: 'http://127.0.0.1:57675' },
    accounts: [
      { id: 'a', name: '主号', site: 'workbuddy', siteShort: '国内版', intl: false, expired: false, routingEnabled: true },
      { id: 'b', name: '辅号', site: 'workbuddy-ai', siteShort: '国际版', intl: true, expired: false, routingEnabled: true },
    ],
    creditUsage: { day: day, total: 1.25, estimated: 0.25, count: 2, byAccount: { '主号': 1.25 } },
    live: { running: 0, done: 2, failed: 0, successRate: 100, avgDurationMs: 1200, tokens: { prompt: 3000, completion: 400, cached: 1000, total: 3400 } },
    byModel: [{ model: 'glm-5.3', calls: 2, credits: 1.25, tokens: 3400 }],
    byAccount: [{ account: '主号', calls: 2, ok: 2, failed: 0, credits: 1.25, tokens: 3400 }],
    hourly: hourly,
    hourlyRows: 2,
    rows: [
      { id: 'r1', startedAt: now - 1000, endedAt: now - 500, durationMs: 500, state: 'done', status: 200, model: 'glm-5.3', site: 'workbuddy', accountName: '主号', credits: 1.25, creditSource: 'upstream', usage: { prompt_tokens: 3000, completion_tokens: 400, total_tokens: 3400 } },
      { id: 'r2', startedAt: now - 3000, state: 'running', status: 200, model: 'glm-5.3', site: 'workbuddy', accountName: '主号', usage: {} },
    ],
  }
}

test('live usage starts hidden without polling and refreshes once when it becomes visible', () => {
  const { doc, clock, host } = bootLiveUsage({ hidden: true })
  assert.equal(host.requests('usage.poll').length, 0, 'hidden boot sends nothing')
  assert.equal(clock.activeCount(), 0, 'hidden boot starts no timer')
  doc.hidden = false
  doc.dispatch('visibilitychange')
  assert.equal(host.requests('usage.poll').length, 1, 'first visible pass sends one refresh')
  host.emit(usageMessage())
  assert.ok(doc.querySelector('.lu-req'))
})

test('live usage: hidden live/snapshot/timer traffic is gated, no DOM or animation work happens', () => {
  const { doc, clock, host } = bootLiveUsage()
  assert.equal(host.requests('usage.poll').length, 1, 'visible boot posts the initial silent poll')
  assert.equal(doc.querySelector('.lu-refresh'), null, 'skeleton has no refresh button yet')
  assert.equal(doc.querySelector('.lu-skel-card') !== null, true)
  host.emit(usageMessage())
  assert.ok(doc.querySelector('.lu-req'), 'first payload renders')
  assert.equal(doc.querySelector('.lu-refresh').classList.contains('spinning'), false, 'initial poll is silent')
  host.clearPosted()

  doc.hidden = true
  doc.dispatch('visibilitychange')
  doc.resetMetrics()
  const rows = usageMessage().rows
  for (let i = 0; i < 10; i++) {
    host.emit({ type: 'live', rows: rows, creditUsage: { day: '2026-12-25', total: 9, estimated: 0, count: 9, byAccount: {} } })
    host.emit({ type: 'snapshot', data: {} })
  }
  clock.advance(10000)
  assert.equal(host.requests('usage.poll').length, 0, 'no usage.poll from broadcasts or stopped timer while hidden')
  assert.equal(doc.metrics.mutations, 0, 'no DOM writes while hidden')
  assert.equal(doc.metrics.nodes, 0, 'no nodes created while hidden')
  assert.equal(doc.metrics.classToggles, 0, 'no animation class toggles while hidden')

  // Restore after 20 hidden broadcasts: exactly one refresh, not one per event.
  doc.hidden = false
  doc.dispatch('visibilitychange')
  assert.equal(host.requests('usage.poll').length, 1, 'restore sends exactly one refresh')
  assert.equal(doc.querySelector('.lu-refresh').classList.contains('spinning'), false, 'restore refresh is silent')
  host.emit(usageMessage())
  assert.ok(doc.querySelector('.lu-req'))
  host.clearPosted()
  clock.advance(2600)
  assert.equal(host.requests('usage.poll').length, 1, 'timer resumes after restore')
  host.emit(usageMessage())
})

test('live usage: an in-flight reply arriving hidden does not render or lock the gate', () => {
  const { doc, clock, host } = bootLiveUsage()
  host.emit(usageMessage())
  host.clearPosted()
  const refresh = doc.querySelector('.lu-refresh')
  refresh.click()
  assert.equal(host.requests('usage.poll').length, 1, 'manual refresh posts once')
  assert.equal(refresh.classList.contains('spinning'), true, 'manual refresh spins the icon')
  doc.hidden = true
  doc.dispatch('visibilitychange')
  doc.resetMetrics()
  host.emit(usageMessage())
  assert.equal(doc.metrics.mutations, 0, 'in-flight reply while hidden touches no DOM at all')
  assert.equal(doc.metrics.nodes, 0)
  assert.equal(doc.metrics.classToggles, 0)
  doc.hidden = false
  doc.dispatch('visibilitychange')
  assert.equal(host.requests('usage.poll').length, 2, 'the stale in-flight reply does not lock the gate; restore refreshes once')
  assert.equal(doc.querySelector('.lu-refresh').classList.contains('spinning'), false, 'a stale spinner is cleared on restore')
  host.emit(usageMessage())
  host.clearPosted()
  // The periodic timer still works afterwards (the gate was not permanently locked).
  clock.advance(2600)
  assert.equal(host.requests('usage.poll').length, 1, 'timer refreshes keep working')
})

test('live usage: visible bursts coalesce, in-flight bursts add one trailing poll, silent refreshes rebuild nothing', () => {
  const { doc, clock, host } = bootLiveUsage()
  host.emit(usageMessage())
  host.clearPosted()
  doc.resetMetrics()
  const sample = usageMessage()
  for (let i = 0; i < 20; i++) host.emit({ type: 'live', rows: sample.rows, creditUsage: sample.creditUsage })
  for (let i = 0; i < 5; i++) host.emit({ type: 'snapshot', data: {} })
  assert.equal(host.requests('usage.poll').length, 0, 'a burst waits for the coalescing window')
  clock.advance(119)
  assert.equal(host.requests('usage.poll').length, 0)
  clock.advance(1)
  assert.equal(host.requests('usage.poll').length, 1, '20 live pushes + 5 snapshots collapse into one poll')
  assert.equal(doc.querySelector('.lu-refresh').classList.contains('spinning'), false, 'background refresh never spins')
  assert.equal(doc.metrics.classToggles, 0, 'background refresh never touches the icon class')
  host.emit(sample)

  // Silent periodic refresh with an identical payload: zero nodes created, no icon change.
  host.clearPosted()
  doc.resetMetrics()
  clock.advance(2600)
  assert.equal(host.requests('usage.poll').length, 1)
  assert.equal(doc.querySelector('.lu-refresh').classList.contains('spinning'), false)
  host.emit(usageMessage())
  assert.equal(doc.metrics.nodes, 0, 'identical payload creates no DOM nodes')
  assert.equal(doc.metrics.classToggles, 0, 'silent timer refresh does not spin the icon')

  // A burst arriving while a poll is in flight produces at most one trailing poll.
  host.clearPosted()
  host.emit({ type: 'live', rows: sample.rows, creditUsage: sample.creditUsage })
  clock.advance(120)
  assert.equal(host.requests('usage.poll').length, 1)
  for (let i = 0; i < 10; i++) host.emit({ type: 'live', rows: sample.rows, creditUsage: sample.creditUsage })
  clock.advance(500)
  assert.equal(host.requests('usage.poll').length, 1, 'no parallel request while one is in flight')
  host.emit(usageMessage())
  assert.equal(host.requests('usage.poll').length, 2, 'exactly one trailing refresh after the in-flight reply')
  host.emit(usageMessage())
  assert.equal(host.requests('usage.poll').length, 2, 'no further request after the trailing reply')
})

// Runs the real panel script against a fake DOM seeded with panel.html's element ids.
function bootPanel(options) {
  const opts = options || {}
  const doc = createFakeDocument()
  const clock = createFakeClock()
  const host = createFakeHost({ theme: opts.theme || 'dark' })
  const make = (tag, id) => {
    const node = doc.createElement(tag)
    if (id) node.setAttribute('id', id)
    return node
  }
  for (const [tag, id] of [['h1', 'title'], ['span', 'version'], ['span', 'headline'], ['button', 'refresh-btn'], ['div', 'job-banner'], ['div', 'toast']]) doc.documentElement.append(make(tag, id))
  const tabs = make('nav', 'tabs')
  doc.documentElement.append(tabs)
  const main = make('main', 'main')
  doc.documentElement.append(main)
  for (const name of ['accounts', 'usage', 'tasks', 'provider', 'settings', 'log', 'live']) {
    const tab = make('button', 'tab-' + name)
    tab.className = 'tab'
    tab.dataset.tab = name
    tabs.append(tab)
    const section = make('section', 'panel-' + name)
    section.className = 'panel'
    main.append(section)
  }
  if (opts.hidden) doc.hidden = true
  const sandbox = {
    document: doc,
    kettu: host.kettu,
    console: console,
    setTimeout: (fn, ms) => clock.setTimeout(fn, ms),
    clearTimeout: (id) => clock.clearTimeout(id),
    setInterval: (fn, ms) => clock.setInterval(fn, ms),
    clearInterval: (id) => clock.clearInterval(id),
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    matchMedia: () => ({ matches: false }),
  }
  if (typeof opts.dateNow === 'function') {
    const RealDate = Date
    class FakeDate extends RealDate {
      constructor(...args) {
        if (args.length === 0) super(opts.dateNow())
        else super(...args)
      }
      static now() { return opts.dateNow() }
    }
    sandbox.Date = FakeDate
  }
  vm.createContext(sandbox)
  vm.runInContext(panelCode, sandbox, { filename: 'panel.js' })
  return { doc, clock, host }
}

function panelSnapshot() {
  const now = Date.now()
  const day = new Date(now + 8 * 3600000).toISOString().slice(0, 10)
  const live = [
    { id: 'live-1', startedAt: now - 2000, endedAt: now - 1000, durationMs: 1000, tPreparedMs: 100, tOpenMs: 400, tFirstByteMs: 600, tEndMs: 1000, state: 'done', stage: 'complete', requestedModel: 'workbuddy:glm-5.3', model: 'glm-5.3', site: 'workbuddy', accountName: '主号', uidTail: 'abc123', path: '/v1/chat/completions', status: 200, messages: 2, tools: 0, stream: true, maxTokens: 1024, context: { system: 100, tools: 0, toolResults: 0, conversation: 200, total: 300, estimated: true, messageCount: 2, toolCount: 0 }, usage: { prompt_tokens: 300, completion_tokens: 50, total_tokens: 350 }, credits: 0.5, creditSource: 'upstream', error: '' },
  ]
  return {
    type: 'snapshot',
    data: {
      version: '0.4.13', now: now, busy: false,
      forward: { running: true, address: 'http://127.0.0.1:57675', port: 57675, defaultOrigin: 'http://127.0.0.1:57675', stats: { started: 1, finished: 1, failed: 0, reports: 1, lastAt: now, lastAccount: '主号', lastModel: 'glm-5.3', lastError: '' } },
      live: live,
      creditUsage: { day: day, total: 0.5, estimated: 0, count: 1, byAccount: { '主号': 0.5 } },
      accounts: [{ id: 'wb_a', site: 'workbuddy', siteName: 'WorkBuddy 国内版', siteShort: '国内版', intl: false, identity: 'desktop', identityRisk: false, routingEnabled: true, name: '主号', uidTail: 'abc123', enterprise: false, enterpriseName: '', expired: false, expiredReason: '', expiresAt: now + 86400000, hasRefresh: true, credits: { total: 10, soonest: 0, at: now }, checkin: null, streak: null, lastError: '', lastErrorAt: 0, tasksAt: 0 }],
      logins: [], job: null, log: [], providers: {},
      settings: { autoCheckin: true, checkinTime: '09:05', checkinTimes: ['09:05'], notify: true, registerProviders: true, routing: { mode: 'smart', accounts: {}, manual: {} } },
      relay: { origin: 'http://127.0.0.1:57675', defaultOrigin: 'http://127.0.0.1:57675' },
      schedule: { nextCheckin: null },
      actions: [], sites: [],
    },
  }
}

test('panel runtime: hidden pushes defer DOM work, visible bursts coalesce, restore refreshes once', () => {
  const { doc, clock, host } = bootPanel()
  assert.equal(host.requests('hello').length, 1, 'panel speaks hello on load')
  host.emit(panelSnapshot())
  clock.advance(80)
  assert.equal(doc.getElementById('tab-accounts').getAttribute('aria-selected'), 'true', 'initial snapshot rendered')
  assert.ok(doc.getElementById('panel-accounts').childElementCount > 0)

  // Open the live tab: one live.poll request.
  doc.getElementById('tab-live').click()
  assert.equal(host.requests('live.poll').length, 1, 'live tab asks once')
  const base = panelSnapshot().data
  host.emit({ type: 'live', rows: base.live, creditUsage: base.creditUsage })
  clock.advance(80)
  assert.equal(host.requests('live.poll').length, 1, 'a live push does not trigger another poll')

  // Hide and fire a burst of snapshot/live pushes: no requests, timers, nodes or DOM writes.
  doc.hidden = true
  doc.dispatch('visibilitychange')
  doc.resetMetrics()
  host.clearPosted()
  for (let i = 0; i < 10; i++) {
    host.emit({ type: 'live', rows: base.live, creditUsage: { ...base.creditUsage, count: i + 2 } })
    host.emit(panelSnapshot())
  }
  clock.advance(10000)
  assert.equal(host.requests('live.poll').length, 0, 'no live.poll while hidden')
  assert.equal(host.requests('login.poll').length, 0, 'no login.poll while hidden')
  assert.equal(doc.metrics.mutations, 0, 'no DOM writes while hidden')
  assert.equal(doc.metrics.nodes, 0, 'no nodes built while hidden')

  // Restore: pending update applies once and the live tab refreshes exactly once.
  doc.hidden = false
  doc.dispatch('visibilitychange')
  assert.equal(host.requests('live.poll').length, 1, 'restore refreshes live exactly once')
  assert.ok(doc.metrics.nodes > 0, 'the pending update renders once on restore')
  host.emit({ type: 'live', rows: base.live, creditUsage: base.creditUsage })
  clock.advance(80)

  // Visible burst: 20 live pushes with new rows coalesce into a single renderLive call.
  const livePanel = doc.getElementById('panel-live')
  let renders = 0
  const original = livePanel.replaceChildren.bind(livePanel)
  livePanel.replaceChildren = (...items) => { renders++; return original(...items) }
  const changing = base.live.map((row) => ({ ...row, durationMs: 1500 }))
  for (let i = 0; i < 20; i++) {
    host.emit({ type: 'live', rows: changing.map((row) => ({ ...row, usage: { ...row.usage, total_tokens: 350 + i } })), creditUsage: base.creditUsage })
  }
  assert.equal(renders, 0, 'burst waits for the coalescing window')
  clock.advance(80)
  assert.equal(renders, 1, '20 live pushes render the live tab once')
  livePanel.replaceChildren = original

  // An in-flight snapshot reply arriving hidden does not render or lock the page.
  host.clearPosted()
  doc.getElementById('refresh-btn').click()
  assert.equal(host.requests('refresh.run').length, 1, 'manual refresh posts refresh.run')
  doc.hidden = true
  doc.dispatch('visibilitychange')
  doc.resetMetrics()
  host.emit(panelSnapshot())
  assert.equal(doc.metrics.mutations, 0, 'hidden snapshot reply touches no DOM')
  assert.equal(doc.metrics.nodes, 0)
  doc.hidden = false
  doc.dispatch('visibilitychange')
  assert.equal(host.requests('live.poll').length, 1, 'restore after a hidden reply refreshes once')
  assert.ok(doc.metrics.nodes > 0, 'the hidden snapshot renders once on restore')
})

test('panel accounts auto refresh: opening the accounts tab asks once, visibility and tab switches are throttled to 60 s', () => {
  let now = Date.parse('2026-12-26T10:00:00+08:00')
  const { doc, clock, host } = bootPanel({ dateNow: () => now })
  assert.equal(host.requests('hello').length, 1, 'panel still speaks hello on load')
  assert.equal(host.requests('accounts.autoRefresh').length, 1, 'opening on the accounts tab asks once')

  // A hidden page posts nothing; becoming visible on the accounts tab asks again.
  doc.hidden = true
  doc.dispatch('visibilitychange')
  now += 61000
  doc.hidden = false
  doc.dispatch('visibilitychange')
  assert.equal(host.requests('accounts.autoRefresh').length, 2, 'visible restore on accounts asks once')

  // Switching to another tab does not ask; coming back inside 60 s is coalesced, after 60 s it asks again.
  host.emit(panelSnapshot())
  clock.advance(80)
  doc.getElementById('tab-tasks').click()
  assert.equal(host.requests('accounts.autoRefresh').length, 2)
  doc.getElementById('tab-accounts').click()
  assert.equal(host.requests('accounts.autoRefresh').length, 2, 'throttled inside 60 s')
  now += 61000
  doc.getElementById('tab-accounts').click()
  assert.equal(host.requests('accounts.autoRefresh').length, 3, 'after 60 s the accounts tab asks again')
})

test('panel accounts auto refresh: a hidden boot waits until the page becomes visible', () => {
  let now = Date.parse('2026-12-26T10:00:00+08:00')
  const { doc, host } = bootPanel({ hidden: true, dateNow: () => now })
  assert.equal(host.requests('accounts.autoRefresh').length, 0, 'hidden boot asks nothing')
  doc.hidden = false
  doc.dispatch('visibilitychange')
  assert.equal(host.requests('accounts.autoRefresh').length, 1, 'becoming visible asks once')
})

function domTextOf(node) {
  if (!node) return ''
  let out = String(node._text || '')
  for (const child of node.children || []) out += ' ' + domTextOf(child)
  return out.replace(/\s+/g, ' ').trim()
}

test('panel accounts card: limited-model list appears under the account and hides without data', () => {
  const { doc, clock, host } = bootPanel()
  const empty = panelSnapshot()
  empty.data.accounts[0].modelLimits = []
  host.emit(empty)
  clock.advance(80)
  assert.equal(doc.querySelector('.account-model-limits'), null, 'no list when the account has no limited-model data')

  const withData = panelSnapshot()
  withData.data.accounts[0].modelLimits = [
    { model: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash', quota: 200000000, used: 86800574, estimated: true, spanMs: 86400000, resetAt: withData.data.now + 3600000, resetSource: 'window', blocked: true, blockReason: 'model-quota-reserve', upstreamLimited: false },
  ]
  host.emit(withData)
  clock.advance(80)
  const list = doc.querySelector('.account-model-limits')
  assert.ok(list, 'list rendered inside the account card')
  const text = domTextOf(list)
  for (const piece of ['有限额模型', 'DeepSeek V4.1 Flash', '估算', '日额度 200M', '已用 86.8M', '已暂停路由（保留 5%）']) {
    assert.ok(text.includes(piece), 'card list contains ' + piece + ': ' + text)
  }
  // Persistent across snapshot pushes while data exists, hidden again when it clears.
  host.emit(withData)
  clock.advance(80)
  assert.ok(doc.querySelector('.account-model-limits'), 'list stays after another snapshot push')
  const cleared = panelSnapshot()
  cleared.data.accounts[0].modelLimits = []
  host.emit(cleared)
  clock.advance(80)
  assert.equal(doc.querySelector('.account-model-limits'), null)
})

test('account cards show routing and streak once and retain the streak before check-in', () => {
  const { doc, clock, host } = bootPanel()
  const snap = panelSnapshot()
  const account = snap.data.accounts[0]
  account.credits.total = 100
  account.streak = { days: 12 }
  account.checkin = { day: snap.data.creditUsage.day, outcome: 'claimed', streak: 12, credit: 5 }
  host.emit(snap)
  clock.advance(80)
  const card = doc.querySelector('.account-card')
  assert.equal(domTextOf(card.querySelector('.routing-toggle')), '已启用')
  assert.equal(domTextOf(card).match(/已启用/g).length, 1)
  assert.equal(domTextOf(card).match(/连登 12 天/g).length, 1)
  assert.ok(domTextOf(card).includes('今日已签到 +5'))
  host.emit({ ...snap, data: { ...snap.data, accounts: [{ ...account, checkin: null }] } })
  clock.advance(80)
  assert.match(domTextOf(doc.querySelector('.account-card')), /连登 12 天/)
})

test('panel accounts toolbar: pin toggle sits after Add API key, toggles statusbar.pin, syncs snapshots and keeps other buttons working', () => {
  const { doc, clock, host } = bootPanel()
  host.emit(panelSnapshot())
  clock.advance(80)
  const accounts = doc.getElementById('panel-accounts')
  const buttonWith = (root, label) => root.querySelectorAll('button').find((b) => domTextOf(b).includes(label))
  const keyBtn = buttonWith(accounts, '添加 API Key')
  const pinBtn = accounts.querySelector('.pin-toggle')
  assert.ok(keyBtn && pinBtn, 'both toolbar buttons render')
  assert.equal(keyBtn.parentNode, pinBtn.parentNode, 'pin toggle shares the toolbar row with Add API key')
  const row = keyBtn.parentNode.children
  assert.equal(row[row.indexOf(keyBtn) + 1], pinBtn, 'pin toggle comes right after Add API key')
  assert.equal(pinBtn.getAttribute('role'), 'switch')
  assert.equal(pinBtn.getAttribute('aria-checked'), 'true', 'default on')
  assert.equal(domTextOf(pinBtn), '固定到输入框下方')
  assert.equal(pinBtn.getAttribute('title'), '关闭后输入框下方不再显示 WorkBuddy 积分条')
  assert.ok(pinBtn.classList.contains('is-on'))
  assert.equal(accounts.querySelectorAll('.pin-toggle-dot').length, 1, 'one compact state dot')
  // Same button classes as its toolbar neighbours: no `small` or other size override.
  assert.deepEqual(
    [...pinBtn.classList.set].filter((c) => c !== 'pin-toggle' && c !== 'is-on' && c !== 'is-off').sort(),
    [...keyBtn.classList.set].sort(),
    'pin toggle shares the base button classes of the Add API key button',
  )
  assert.ok(!pinBtn.classList.contains('small'), 'no compact size class')
  // panel.css adds no size/spacing overrides for the pin toggle; only the 6px dot is its own.
  const css = read('sh.kettu/ui/panel.css')
  assert.equal(/\.btn\.pin-toggle\b[^{]*\{/.exec(css), null, 'no .btn.pin-toggle size override rule')
  for (const rule of css.matchAll(/\.pin-toggle(?![\w-])[^{]*\{([^}]*)\}/g)) {
    assert.ok(!/(height|padding|font-size|font-weight|border-radius|gap|line-height)\s*:/.test(rule[1]), 'pin toggle styles do not resize the button: ' + rule[0])
  }

  // Other toolbar buttons keep working with the pin toggle beside them.
  keyBtn.click()
  assert.ok(doc.getElementById('panel-accounts').querySelector('.key-card'), 'Add API key still opens the key form')
  buttonWith(doc.getElementById('panel-accounts'), '添加 API Key').click()
  assert.equal(doc.getElementById('panel-accounts').querySelector('.key-card'), null, 'Add API key still closes the key form')

  // Clicking the pin toggles immediately, renders the off state and posts statusbar.pin.
  host.clearPosted()
  doc.getElementById('panel-accounts').querySelector('.pin-toggle').click()
  assert.deepEqual(host.requests('statusbar.pin'), [{ type: 'statusbar.pin', enabled: false, locale: 'zh-CN' }])
  let btn = doc.getElementById('panel-accounts').querySelector('.pin-toggle')
  assert.equal(btn.getAttribute('aria-checked'), 'false', 'switch flips right away')
  assert.ok(btn.classList.contains('is-off'))
  assert.ok(btn.classList.contains('btn') && btn.classList.contains('ghost'))
  assert.ok(!btn.classList.contains('small'), 'still the same size as the other toolbar buttons after toggling')

  // Snapshot confirmation keeps it off; clicking again posts enabled true and flips back.
  const off = panelSnapshot()
  off.data.settings.statusbarPin = false
  host.emit(off)
  clock.advance(80)
  btn = doc.getElementById('panel-accounts').querySelector('.pin-toggle')
  assert.equal(btn.getAttribute('aria-checked'), 'false')
  host.clearPosted()
  btn.click()
  assert.deepEqual(host.requests('statusbar.pin'), [{ type: 'statusbar.pin', enabled: true, locale: 'zh-CN' }])
  btn = doc.getElementById('panel-accounts').querySelector('.pin-toggle')
  assert.equal(btn.getAttribute('aria-checked'), 'true')

  // The panel keeps the preference from the snapshot and uses the English label and locale.
  host.emit(panelSnapshot())
  clock.advance(80)
  assert.equal(doc.getElementById('panel-accounts').querySelector('.pin-toggle').getAttribute('aria-checked'), 'true')
  host.setLocale('en')
  btn = doc.getElementById('panel-accounts').querySelector('.pin-toggle')
  assert.equal(domTextOf(btn), 'Pin under composer')
  assert.equal(btn.getAttribute('title'), 'When off, the WorkBuddy credits row is hidden under the composer')
  host.clearPosted()
  btn.click()
  assert.deepEqual(host.requests('statusbar.pin'), [{ type: 'statusbar.pin', enabled: false, locale: 'en' }])
})

// Extracts the real panel gate from panel.js so it runs without the full panel DOM.
function panelGateFactory() {
  const start = panelCode.indexOf('function createPanelGate(')
  const end = panelCode.indexOf('const panelGate = createPanelGate(', start)
  assert.ok(start >= 0 && end > start, 'createPanelGate is present')
  return new Function(panelCode.slice(start, end) + '; return createPanelGate')()
}

test('panel gate: hidden pushes/polls wait, visible bursts coalesce, restore refreshes once, lost replies release', () => {
  const createPanelGate = panelGateFactory()
  const clock = createFakeClock()
  let hidden = false
  let tab = 'live'
  const posted = []
  let applies = 0
  const apply = () => { applies++ }
  const gate = createPanelGate({
    isHidden: () => hidden,
    post: (message) => posted.push(message),
    schedule: (fn, ms) => clock.setTimeout(fn, ms),
    cancel: (id) => clock.clearTimeout(id),
    now: () => clock.now(),
    tab: () => tab,
  })

  // Hidden: no post, no apply, no timers; repeated pushes/requests collapse into one each.
  hidden = true
  assert.equal(gate.requestLivePoll(), false)
  assert.equal(gate.requestLivePoll(), false)
  gate.markRefresh()
  assert.equal(gate.push(apply), false)
  assert.equal(clock.activeCount(), 0, 'hidden gate keeps no timers')
  clock.advance(10000)
  assert.equal(posted.length, 0, 'no live.poll while hidden')
  assert.equal(applies, 0, 'no panel apply while hidden')
  hidden = false
  gate.onVisible()
  assert.equal(posted.filter((m) => m.type === 'live.poll').length, 1, 'restore sends exactly one live.poll')
  assert.equal(applies, 1, 'pending update applies once on restore')
  gate.liveReceived() // the restore poll's reply settles the in-flight state

  // Visible burst: 20 pushes coalesce into one update after the burst window.
  applies = 0
  for (let i = 0; i < 20; i++) assert.equal(gate.push(apply), true)
  clock.advance(79)
  assert.equal(applies, 0)
  clock.advance(1)
  assert.equal(applies, 1, 'burst of 20 pushes applies once')

  // In-flight guard + minimum gap stop request storms; a live push settles the in-flight poll.
  posted.length = 0
  clock.advance(500)
  assert.equal(gate.requestLivePoll(), true)
  assert.equal(posted.length, 1)
  assert.equal(gate.requestLivePoll(), false, 'an in-flight poll is not duplicated')
  gate.liveReceived()
  assert.equal(gate.requestLivePoll(), false, 'a rapid follow-up inside the minimum gap is dropped')
  clock.advance(400)
  assert.equal(gate.requestLivePoll(), true)
  assert.equal(posted.length, 2)
  assert.equal(gate.requestLivePoll(), false)
  gate.liveReceived()

  // Hiding cancels a queued burst and clears in-flight state; restore sends one fresh poll.
  gate.push(apply)
  gate.onHidden()
  hidden = true
  clock.advance(200)
  assert.equal(applies, 1, 'hidden cancels the queued burst apply')
  hidden = false
  posted.length = 0
  gate.onVisible()
  assert.equal(applies, 2, 'the pending apply runs once on restore')
  assert.equal(posted.length, 1, 'restore refreshes once even if an old poll was still in flight')

  // A reply that never arrives (timeout) cannot lock live polling forever.
  gate.liveReceived()
  clock.advance(500)
  assert.equal(gate.requestLivePoll(), true)
  clock.advance(5000)
  clock.advance(500)
  assert.equal(gate.requestLivePoll(), true, 'timeout releases the gate for the next poll')

  // Non-live tab with no missed pushes renders without an extra poll.
  tab = 'accounts'
  gate.liveReceived()
  posted.length = 0
  hidden = true
  gate.onHidden()
  hidden = false
  gate.onVisible()
  assert.equal(posted.length, 0, 'non-live tab does not poll on restore without pending refresh')
})
