// Old panel messages must never replace a browser grant or retrieve a credential file.
import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import { loadPlugin, makeAccount, storageWithAccounts } from './helpers.mjs'
import { createFakeClock, createFakeDocument, createFakeHost } from './ui-dom.mjs'

for (const type of ['account.importAuto', 'account.import', 'account.importPath', 'account.export', 'key.add']) {
  test(type + ' cannot read another application, export secrets or change existing browser credentials', async () => {
    const a = makeAccount()
    const p = loadPlugin({ storage: storageWithAccounts([a]), prefs: { registerProviders: false } })
    await p.settle()
    const text = JSON.stringify({ ...a, access: 'unused-credential' })
    const reply = await p.sendFromPanel({ type, id: a.id, text, path: 'fixture-private.json', key: 'unused-key' }, m => m.type === 'error')
    assert.match(reply.message, /未知操作/)
    assert.deepEqual(p.store.get('account:' + a.id), a)
    assert.deepEqual(p.store.get('account-index'), [a.id])
    assert.equal(p.nativeSent.length, 0)
    assert.equal(p.requests.length, 0)
    assert.doesNotMatch(JSON.stringify([p.posted, p.logs, p.notifications]), /unused-|fixture-private/)
  })
}

// ---- panel UI: one-click toolbar + fallback opens the manual card without dropping drafts ----

const panelCode = readFileSync(new URL('../sh.kettu/ui/panel.js', import.meta.url), 'utf8')

function bootPanel() {
  const doc = createFakeDocument()
  const clock = createFakeClock()
  const host = createFakeHost({ theme: 'dark', locale: 'zh-CN' })
  const make = (tag, id) => { const node = doc.createElement(tag); if (id) node.setAttribute('id', id); return node }
  for (const [tag, id] of [['h1', 'title'], ['span', 'version'], ['span', 'headline'], ['button', 'refresh-btn'], ['div', 'job-banner'], ['div', 'toast']]) doc.documentElement.append(make(tag, id))
  const tabs = make('nav', 'tabs'); doc.documentElement.append(tabs)
  const main = make('main', 'main'); doc.documentElement.append(main)
  for (const name of ['accounts', 'usage', 'tasks', 'provider', 'settings', 'log', 'live']) {
    const tab = make('button', 'tab-' + name); tab.className = 'tab'; tab.dataset.tab = name; tabs.append(tab)
    const section = make('section', 'panel-' + name); section.className = 'panel'; main.append(section)
  }
  const sandbox = {
    document: doc, kettu: host.kettu, console,
    setTimeout: (fn, ms) => clock.setTimeout(fn, ms),
    clearTimeout: (id) => clock.clearTimeout(id),
    setInterval: (fn, ms) => clock.setInterval(fn, ms),
    clearInterval: (id) => clock.clearInterval(id),
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    matchMedia: () => ({ matches: false }),
  }
  vm.createContext(sandbox)
  vm.runInContext(panelCode, sandbox, { filename: 'panel.js' })
  return { doc, clock, host }
}

function domTextOf(node) {
  if (!node) return ''
  let out = String(node._text || '')
  for (const child of node.children || []) out += ' ' + domTextOf(child)
  return out.replace(/\s+/g, ' ').trim()
}

const buttonWith = (root, label) => root.querySelectorAll('button').find((b) => domTextOf(b).includes(label))

function panelSnapshot(extra) {
  const now = Date.now()
  return Object.assign({
    type: 'snapshot',
    data: {
      version: '0.5.3', now, busy: false,
      forward: { running: true, address: 'http://127.0.0.1:57675', port: 57675, stats: {} },
      live: [], liveLimit: 200,
      creditUsage: { day: '2026-12-28', total: 1, estimated: 0, count: 1, byAccount: {}, byKind: {} },
      usage: {
        day: '2026-12-28', total: 1, estimated: 0, count: 1, callsTotal: 1, tokensTotal: 10, mediaCalls: 0, mediaCredits: 0,
        accounts: [], models: [], kinds: [], sources: { http: { credits: 1, calls: 1 }, mcp: { credits: 0, calls: 0 } }, history: [],
      },
      mcp: { name: 'workbuddy-media', registered: true, error: '' },
      accounts: [{
        id: 'wb_a', site: 'workbuddy', siteName: 'WorkBuddy 国内版', siteShort: '国内版', intl: false,
        identity: 'desktop', identityRisk: false, routingEnabled: true, name: '主号', uidTail: 'abc123',
        enterprise: false, enterpriseName: '', expired: false, expiredReason: '', expiresAt: now + 86400e3,
        hasRefresh: true, credits: { total: 10, soonest: 0, at: now }, checkin: null, streak: null,
        lastError: '', lastErrorAt: 0, tasksAt: 0, userAgent: 'WorkBuddy/5.13.2 WorkBuddy/5.13.2 CLI/2.185.0', routingBlocks: [], modelLimits: [],
      }],
      logins: [], job: null, log: [],
      providers: {
        workbuddy: { site: 'workbuddy', name: 'WorkBuddy (国内版)', id: 'cn', enabled: true, registered: true, hasAccounts: true, models: 0, available: [], media: [], services: [], catalogStale: false, lastError: '', placeholder: '' },
        'workbuddy-ai': { site: 'workbuddy-ai', name: 'WorkBuddy AI (国际版)', id: 'ai', enabled: true, registered: true, hasAccounts: false, models: 0, available: [], media: [], services: [], catalogStale: false, lastError: '', placeholder: '' },
      },
      settings: { autoCheckin: true, checkinTime: '09:05', checkinTimes: ['09:05'], notify: true, registerProviders: true, statusbarPin: true, liveLimit: 200, routing: { mode: 'smart', accounts: {}, manual: {} } },
      relay: { origin: 'http://127.0.0.1:57675', defaultOrigin: 'http://127.0.0.1:57675' },
      schedule: { nextCheckin: null }, actions: [], sites: [],
    },
  }, extra || {})
}

test('panel toolbar adds one-click import/export and opens the manual card on fallback without dropping drafts', () => {
  const { doc, clock, host } = bootPanel()
  host.emit(panelSnapshot())
  clock.advance(80)
  const accounts = doc.getElementById('panel-accounts')
  assert.ok(buttonWith(accounts, '一键导入'), 'one-click import button rendered')
  assert.ok(buttonWith(accounts, '一键导出'), 'one-click export button rendered')
  const manual = buttonWith(accounts, '导入账号')
  assert.ok(manual, 'manual import fallback button remains available')

  manual.click()
  clock.advance(80)
  const textarea = doc.querySelector('.import-text')
  textarea.value = '{"access":"draft-token-12345"}'
  textarea.dispatch('input', { type: 'input' })
  host.clearPosted()
  buttonWith(doc.getElementById('panel-accounts'), '一键导入').click()
  const request = host.requests('account.importAuto').at(-1)
  assert.ok(request && request.requestId > 0)
  assert.equal(buttonWith(doc.getElementById('panel-accounts'), '正在扫描…').disabled, true)

  host.emit(panelSnapshot({ saved: 'account.importAuto', importFallback: true, message: '未找到本机凭证，请手动导入', requestId: request.requestId }))
  clock.advance(80)
  assert.ok(doc.querySelector('.import-card'), 'fallback opens the manual import card')
  assert.equal(doc.querySelector('.import-text').value, '{"access":"draft-token-12345"}', 'fallback keeps the existing draft')
  assert.ok(domTextOf(doc.querySelector('.import-card')).includes('未找到本机凭证，请手动导入'))
  assert.ok(domTextOf(doc.querySelector('.import-card')).includes('导入账号'))

  host.clearPosted()
  buttonWith(doc.getElementById('panel-accounts'), '一键导出').click()
  const exportReq = host.requests('account.export').at(-1)
  assert.ok(exportReq && exportReq.requestId > 0)
  host.emit(panelSnapshot({ saved: 'account.export', requestId: exportReq.requestId }))
  clock.advance(80)
  assert.ok(buttonWith(doc.getElementById('panel-accounts'), '一键导出'))
})
