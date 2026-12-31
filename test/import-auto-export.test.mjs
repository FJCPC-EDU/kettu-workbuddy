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

// The native host owns backups. The panel never receives file contents or asks for a path.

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
        routingEnabled: true, name: '主号', uidTail: 'abc123',
        enterprise: false, enterpriseName: '', expired: false, expiredReason: '', expiresAt: now + 86400e3,
        hasRefresh: true, credits: { total: 10, soonest: 0, at: now }, checkin: null, streak: null,
        lastError: '', lastErrorAt: 0, tasksAt: 0, routingBlocks: [], modelLimits: [],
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

test('the account toolbar offers native backups without scanning local profiles or collecting credentials', () => {
  const { doc, clock, host } = bootPanel()
  host.emit(panelSnapshot())
  clock.advance(80)
  const accounts = doc.getElementById('panel-accounts')
  assert.equal(accounts.querySelector('textarea'), null)
  assert.equal(accounts.querySelector('input'), null)
  assert.ok(buttonWith(accounts, '一键导入'))
  assert.ok(buttonWith(accounts, '一键导出'))
  assert.match(domTextOf(accounts), /加密的 \.wbbackup 仅限原电脑同一 Windows 用户还原.*旧版 v1 文件仅还原账号资料.*新增账号需重新登录，已有账号不变/)
  assert.doesNotMatch(domTextOf(accounts), /粘贴凭证|导入路径|扫描账号/)
  buttonWith(accounts, '登录 WorkBuddy').click()
  assert.deepEqual(host.requests().map(m => m.type), ['hello', 'accounts.autoRefresh', 'login.start'])
})

test('native backup actions are one-shot and keep progress through refresh, cancellation, duplicates and errors', () => {
  const { doc, clock, host } = bootPanel()
  const panel = doc.getElementById('panel-accounts')
  const send = message => { host.emit(message); clock.advance(80) }
  const snap = panelSnapshot()
  const original = snap.data.accounts[0]
  snap.data.accounts = []
  send(snap)
  assert.equal(buttonWith(panel, '一键导出').disabled, true)
  const request = (label, type) => {
    const before = host.requests(type).length
    const button = buttonWith(panel, label)
    button.click()
    button.click()
    assert.equal(host.requests(type).length, before + 1)
    const msg = host.requests(type).at(-1)
    assert.deepEqual(msg, { type, requestId: msg.requestId })
    assert.ok(Number.isSafeInteger(msg.requestId))
    return { saved: msg.type, requestId: msg.requestId }
  }
  const first = request('一键导入', 'account.backup.import')
  send(snap)
  assert.match(domTextOf(panel), /导入中.*90 秒后超时/)
  send({ ...snap, ...first, backup: { cancelled: true } })
  assert.match(domTextOf(panel), /已取消导入/)
  const second = request('一键导入', 'account.backup.import')
  send({ ...snap, ...first, backup: { count: 5, added: 5 } })
  assert.match(domTextOf(panel), /导入中/)
  snap.data.accounts = [{ ...original, needsLogin: true, expired: true }]
  send({ ...snap, ...second, backup: { count: 1, added: 1, skipped: 0, needsLogin: 1 } })
  assert.match(domTextOf(panel), /新增 1.*需重新登录 1/)
  assert.ok(panel.querySelector('.account-card').querySelector('.login-start'))
  const again = request('一键导入', 'account.backup.import')
  send({ ...snap, ...again, backup: { count: 1, added: 0, skipped: 1, needsLogin: 0 } })
  assert.match(domTextOf(panel), /没有新增账号.*重复或跳过 1/)
  const failed = request('一键导出', 'account.backup.export')
  assert.equal(buttonWith(panel, '一键导入').disabled, true)
  send({ type: 'error', ...failed, message: 'fixture-private.json raw credential text' })
  assert.match(domTextOf(panel), /导出失败/)
  assert.doesNotMatch(domTextOf(doc.documentElement), /fixture-private|raw credential/)
  const exported = request('一键导出', 'account.backup.export')
  send({ ...snap, ...exported, backup: { count: 1, fileName: 'workbuddy-accounts-20261231-091500.wbbackup' } })
  assert.match(domTextOf(panel), /下载目录.*1 个账号.*workbuddy-accounts-20261231-091500\.wbbackup/)
  host.setLocale('en')
  assert.match(domTextOf(panel), /same Windows user on the original PC.*Older v1 files restore profiles only.*New accounts require WorkBuddy sign-in.*Exported to Downloads · 1 account ·/)
  const late = request('Import accounts', 'account.backup.import')
  assert.match(domTextOf(panel), /90 seconds/)
  clock.advance(120100)
  assert.match(domTextOf(panel), /Timed out/)
  send({ ...snap, ...late, backup: { count: 5, added: 5 } })
  assert.match(domTextOf(panel), /Timed out/)
  assert.doesNotMatch(JSON.stringify(host.requests()), /fileName|path|workbuddy-accounts|credential|fixture-private/)
  assert.equal(host.requests('login.start').length, 0)
})
