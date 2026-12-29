// Offline coverage for one-click export and one-click local scan import:
// portable JSON round-trip, idempotent imports, scan candidate parsing, fallback to
// manual import when nothing (or only encrypted credentials) is found, and no token
// ever reaching logs, snapshots or panel messages.
import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import { loadPlugin, apiResponse, makeAccount, storageWithAccounts, fakeJwt } from './helpers.mjs'
import { createFakeClock, createFakeDocument, createFakeHost } from './ui-dom.mjs'

const pathOf = (url) => new URL(url).pathname
const catalogOf = (models) => async (url) => pathOf(url) === '/v3/config'
  ? apiResponse({ agents: [{ name: 'cli', models: models.map((m) => m.id) }], models })
  : apiResponse({})
const NOW = Date.parse('2026-12-28T10:11:12+08:00')

function fakeNative() {
  return {
    starts: 0,
    running: false,
    candidates: [],
    files: {},
    scanCalls: 0,
    importCalls: [],
    exportCalls: [],
    exports: [],
    exportFail: '',
    info: {
      hostname: 'fixture-host', os: 'windows', arch: 'amd64', primary: '192.168.50.8', version: '0.5.3',
      lanIps: [{ ip: '192.168.50.8', mask: '255.255.255.0', ifName: 'Wi-Fi', ifIndex: 0 }],
      allIps: [{ ip: '192.168.50.8' }],
    },
  }
}

function loadWithNative(opts = {}) {
  const native = opts.native || fakeNative()
  let plugin = null
  const emitNative = (payload) => plugin.emit('native.message', payload)
  const reply = (id, result, ok = true, error = '') => Promise.resolve().then(() => emitNative({
    message: ok ? { type: 'reply', id, ok: true, result } : { type: 'reply', id, ok: false, error },
  }))
  plugin = loadPlugin({
    now: opts.now === undefined ? NOW : opts.now,
    storage: opts.storage || storageWithAccounts(opts.accounts || []),
    fetch: catalogOf([{ id: 'glm-5.3', name: 'GLM-5.3' }]),
    prefs: Object.assign({ registerProviders: false, autoCheckin: false }, opts.prefs || {}),
    native: {
      async start() {
        native.starts++
        native.running = true
        Promise.resolve().then(() => emitNative({ message: { type: 'hello', version: '0.5.3', pid: 1234 } }))
        return null
      },
      async stop() { native.running = false; return null },
      async send(frame) {
        if (frame.type === 'info') { reply(frame.id, native.info); return null }
        if (frame.type === 'scanAuto') {
          native.scanCalls++
          reply(frame.id, { candidates: native.candidates, searched: 1, skipped: 0 })
          return null
        }
        if (frame.type === 'importRead') {
          native.importCalls.push(frame)
          const text = native.files[frame.path]
          if (typeof text !== 'string') { reply(frame.id, null, false, 'no such file'); return null }
          reply(frame.id, { path: frame.path, name: frame.path.split(/[\\/]/).pop(), size: text.length, text })
          return null
        }
        if (frame.type === 'exportWrite') {
          native.exportCalls.push(frame)
          if (native.exportFail) { reply(frame.id, null, false, native.exportFail); return null }
          const path = 'C:\\fixture\\home\\Downloads\\' + frame.name
          native.exports.push({ path, frame })
          reply(frame.id, { path, name: frame.name, bytes: frame.data.length })
          return null
        }
        reply(frame.id, {})
        return null
      },
    },
  })
  return { p: plugin, native, emitNative }
}

async function boot(opts = {}) {
  const h = loadWithNative(opts)
  await h.p.waitFor(() => h.native.running)
  await h.p.settle()
  return h
}

const storedAccounts = (p) => [...p.store.entries()]
  .filter(([key]) => key.startsWith('account:'))
  .map(([, value]) => value)

const latestToast = (p) => p.posted.map((x) => x.message).filter((m) => m.type === 'toast').at(-1)

test('one-click export writes full credentials to Downloads and round-trips idempotently', async () => {
  const cn = makeAccount({
    id: 'wb_cn', site: 'workbuddy', name: '国内账号', uid: 'u-cn-1',
    access: 'access-token-cn-12345678', refresh: 'refresh-token-cn-12345678',
    expires: NOW + 3600e3, refreshExpiresAt: NOW + 30 * 86400e3,
    enterpriseId: 'ent-1', enterpriseName: '团队', domain: 'copilot.tencent.com',
    identity: 'desktop', createdAt: NOW - 100000, loginAt: NOW - 100000,
  })
  const aiJwt = fakeJwt({ uid: 'u-ai-1', exp: Math.floor((NOW + 3600e3) / 1000), iat: Math.floor((NOW - 600e3) / 1000), aud: 'https://www.workbuddy.ai' })
  const intl = makeAccount({
    id: 'wb_ai', site: 'workbuddy-ai', name: '国际账号', uid: 'u-ai-1',
    access: aiJwt, refresh: 'refresh-token-ai-12345678',
    expires: NOW + 3600e3, refreshExpiresAt: NOW + 30 * 86400e3,
    identity: 'vscode', createdAt: NOW - 200000, loginAt: NOW - 200000,
  })
  const key = {
    id: 'wb_key', site: 'workbuddy', source: 'key', kind: 'key', name: 'API Key 账号',
    uid: 'anonymous_abcd1234', access: 'ck_export_key_12345678', key: 'ck_export_key_12345678',
    refresh: '', expires: 0, refreshExpiresAt: 0, createdAt: NOW - 300000, loginAt: NOW - 300000,
    expired: false, identity: 'desktop',
  }
  const expired = makeAccount({
    id: 'wb_exp', site: 'workbuddy', name: '过期账号', uid: 'u-exp-1',
    access: 'expired-access-token-1234', refresh: '', expires: NOW - 1000, refreshExpiresAt: 0,
    expired: true, expiredReason: '导入的访问令牌已过期', createdAt: NOW - 400000,
  })
  const secrets = [cn.access, cn.refresh, aiJwt, intl.refresh, key.key, expired.access]
  const { p, native } = await boot({ accounts: [cn, intl, key, expired] })

  const snapshot = await p.sendFromPanel({ type: 'account.export' }, (m) => m.type === 'snapshot' && m.saved === 'account.export')
  assert.equal(snapshot.type, 'snapshot')
  assert.equal(native.exportCalls.length, 1)
  const call = native.exportCalls[0]
  assert.equal(call.type, 'exportWrite')
  assert.equal(call.name, 'workbuddy-accounts-20261228-101112.json')
  assert.equal(call.maxBytes, 512 * 1024)

  const doc = JSON.parse(call.data)
  assert.equal(doc.format, 'workbuddy-accounts')
  assert.equal(doc.version, 1)
  assert.equal(doc.exportedAt, new Date(NOW).toISOString())
  assert.equal(doc.count, 4)
  assert.equal(doc.accounts.length, 4)
  const rowCn = doc.accounts.find((a) => a.uid === 'u-cn-1')
  assert.equal(rowCn.site, 'workbuddy')
  assert.equal(rowCn.name, '国内账号')
  assert.equal(rowCn.access, cn.access)
  assert.equal(rowCn.refresh, cn.refresh)
  assert.equal(rowCn.enterpriseId, 'ent-1')
  assert.equal(rowCn.enterpriseName, '团队')
  assert.equal(rowCn.domain, 'copilot.tencent.com')
  assert.equal(rowCn.identity, 'desktop')
  const rowAi = doc.accounts.find((a) => a.uid === 'u-ai-1')
  assert.equal(rowAi.site, 'workbuddy-ai')
  assert.equal(rowAi.access, aiJwt)
  assert.equal(rowAi.refresh, intl.refresh)
  assert.equal(rowAi.identity, 'vscode')
  const rowKey = doc.accounts.find((a) => a.source === 'key')
  assert.equal(rowKey.kind, 'key')
  assert.equal(rowKey.key, key.key)
  assert.equal(rowKey.access, key.key)
  const rowExpired = doc.accounts.find((a) => a.uid === 'u-exp-1')
  assert.equal(rowExpired.expired, true)
  assert.equal(rowExpired.expiredReason, '导入的访问令牌已过期')

  const fullPath = 'C:\\fixture\\home\\Downloads\\workbuddy-accounts-20261228-101112.json'
  const toast = latestToast(p)
  assert.equal(toast.tone, 'ok')
  assert.ok(toast.message.includes(fullPath), 'toast carries the full export path')

  const postedText = JSON.stringify(p.posted.map((x) => x.message))
  const logsText = JSON.stringify(p.store.get('log') || [])
  const snapText = JSON.stringify(p.snapshot())
  const toolText = await p.exports.accounts()
  for (const secret of secrets) {
    assert.ok(!postedText.includes(secret), 'export secret leaked to panel messages: ' + secret.slice(0, 12))
    assert.ok(!logsText.includes(secret), 'export secret leaked to logs: ' + secret.slice(0, 12))
    assert.ok(!snapText.includes(secret), 'export secret leaked to snapshot: ' + secret.slice(0, 12))
    assert.ok(!toolText.includes(secret), 'export secret leaked to tool output: ' + secret.slice(0, 12))
  }

  // Round-trip into a fresh plugin: every credential and identifying field survives.
  const second = await boot({ accounts: [] })
  await second.p.sendFromPanel({ type: 'account.import', text: call.data, kind: 'file' }, (m) => m.type === 'snapshot' && m.data.accounts.length === 4)
  const imported = storedAccounts(second.p)
  assert.equal(imported.length, 4)
  const rCn = imported.find((a) => a.uid === 'u-cn-1')
  assert.equal(rCn.access, cn.access)
  assert.equal(rCn.refresh, cn.refresh)
  assert.equal(rCn.name, '国内账号')
  assert.equal(rCn.enterpriseId, 'ent-1')
  assert.equal(rCn.enterpriseName, '团队')
  assert.equal(rCn.domain, 'copilot.tencent.com')
  assert.equal(rCn.expires, cn.expires)
  assert.equal(rCn.refreshExpiresAt, cn.refreshExpiresAt)
  assert.equal(rCn.createdAt, cn.createdAt)
  assert.equal(rCn.identity, 'desktop')
  const rAi = imported.find((a) => a.uid === 'u-ai-1')
  assert.equal(rAi.site, 'workbuddy-ai')
  assert.equal(rAi.access, aiJwt)
  assert.equal(rAi.refresh, intl.refresh)
  assert.equal(rAi.identity, 'vscode')
  const rKey = imported.find((a) => a.source === 'key')
  assert.ok(rKey && rKey.key === key.key && rKey.access === key.key && rKey.name === 'API Key 账号')
  const rExpired = imported.find((a) => a.uid === 'u-exp-1')
  assert.equal(rExpired.expired, true)
  assert.equal(rExpired.expiredReason, '导入的访问令牌已过期')
  assert.equal(rExpired.expires, expired.expires)

  // Re-importing the same export updates the existing rows instead of duplicating them.
  const idsBefore = Object.fromEntries(imported.map((a) => [a.uid + '|' + (a.key || ''), a.id]))
  await second.p.sendFromPanel({ type: 'account.import', text: call.data, kind: 'file' }, (m) => m.type === 'snapshot' && m.data.accounts.length === 4)
  const reimported = storedAccounts(second.p)
  assert.equal(reimported.length, 4)
  for (const account of reimported) assert.equal(account.id, idsBefore[account.uid + '|' + (account.key || '')])
  assert.match(latestToast(second.p).message, /已导入 0 个账号，更新 4 个/)
  const secondLogs = JSON.stringify(second.p.store.get('log') || [])
  for (const secret of secrets) assert.ok(!secondLogs.includes(secret))

  // Export errors are readable, leave stored accounts untouched and never echo tokens.
  const before = JSON.stringify(Object.fromEntries(p.store))
  native.exportFail = 'disk full'
  const error = await p.sendFromPanel({ type: 'account.export' }, (m) => m.type === 'error')
  assert.match(error.message, /导出失败/)
  assert.match(error.message, /disk full/)
  assert.equal(JSON.stringify(Object.fromEntries(p.store)), before)
  assert.ok(!JSON.stringify(p.posted.map((x) => x.message)).includes(cn.access))

  const empty = await boot({ accounts: [] })
  const noAccounts = await empty.p.sendFromPanel({ type: 'account.export' }, (m) => m.type === 'error')
  assert.match(noAccounts.message, /没有可导出的账号/)
  assert.equal(empty.native.exportCalls.length, 0)
})

test('one-click auto import parses desktop/CLI credentials and Downloads exports; live credentials win and tokens stay out of logs', async () => {
  const cnJwt = fakeJwt({ uid: 'u-live-cn', exp: Math.floor((NOW + 3600e3) / 1000), iat: Math.floor((NOW - 600e3) / 1000), iss: 'https://www.workbuddy.cn' })
  const cnPath = 'C:\\fixture\\home\\AppData\\Local\\CodeBuddyExtension\\Data\\Public\\auth\\workbuddy-desktop.info'
  const aiPath = 'C:\\fixture\\home\\.workbuddy-ai\\auth\\workbuddy-desktop-ai.info'
  const exportPath = 'C:\\fixture\\home\\Downloads\\workbuddy-accounts-20261228-101112.json'
  const cnInfo = JSON.stringify({
    auth: { accessToken: cnJwt, refreshToken: 'refresh-live-cn-123456', expiresAt: NOW + 3600e3, domain: 'copilot.tencent.com' },
    account: { uid: 'u-live-cn', nickname: '本机国内', enterpriseId: 'ent-live' },
  })
  // Opaque token, no domain/JWT claims: the filename/candidate site hint decides the build.
  const aiInfo = JSON.stringify({
    auth: { accessToken: 'opaque-intl-access-token-123456', refreshToken: 'opaque-intl-refresh-token-123456', expiresAt: NOW + 3600e3 },
    account: { uid: 'u-live-ai', nickname: '本机国际' },
  })
  const exportDoc = JSON.stringify({
    format: 'workbuddy-accounts', version: 1, exportedAt: new Date(NOW - 86400e3).toISOString(), count: 2,
    accounts: [
      { site: 'workbuddy', uid: 'u-live-cn', enterpriseId: 'ent-live', name: '旧导出国内', access: 'stale-access-token-cn-123456', refresh: 'stale-refresh-token-cn-123456', expires: NOW + 1000 },
      { site: 'workbuddy', uid: 'u-export-only', name: '仅导出账号', access: 'export-access-token-123456', refresh: 'export-refresh-token-123456', expires: NOW + 7200e3, identity: 'cli' },
    ],
  })
  const native = fakeNative()
  native.candidates = [
    { path: cnPath, name: 'workbuddy-desktop.info', kind: 'credential', site: 'workbuddy', size: cnInfo.length, mtimeMs: NOW - 1000 },
    { path: aiPath, name: 'workbuddy-desktop-ai.info', kind: 'credential', site: 'workbuddy-ai', size: aiInfo.length, mtimeMs: NOW - 2000 },
    { path: exportPath, name: 'workbuddy-accounts-20261228-101112.json', kind: 'export', size: exportDoc.length, mtimeMs: NOW - 3000 },
    { path: cnPath, name: 'duplicate.info', kind: 'credential', size: cnInfo.length, mtimeMs: NOW },
    { path: 42 },
    { path: 'C:\\fixture\\home\\Downloads\\too-big.json', name: 'too-big.json', kind: 'export', size: 5 * 1024 * 1024 },
  ]
  native.files = { [cnPath]: cnInfo, [aiPath]: aiInfo, [exportPath]: exportDoc }
  const { p } = await boot({ native, accounts: [] })

  const first = await p.sendFromPanel({ type: 'account.importAuto' }, (m) => m.type === 'snapshot' && m.saved === 'account.importAuto')
  assert.equal(first.data.accounts.length, 3)
  assert.equal(native.scanCalls, 1)
  assert.deepEqual(native.importCalls.map((c) => c.path), [cnPath, aiPath, exportPath])
  for (const call of native.importCalls) assert.equal(call.maxBytes, 2 * 1024 * 1024)
  const stored = storedAccounts(p)
  const liveCn = stored.find((a) => a.uid === 'u-live-cn')
  assert.equal(liveCn.access, cnJwt, 'live desktop credential beats the stale export')
  assert.equal(liveCn.refresh, 'refresh-live-cn-123456')
  assert.equal(liveCn.name, '本机国内')
  assert.equal(liveCn.enterpriseId, 'ent-live')
  assert.equal(liveCn.site, 'workbuddy')
  const liveAi = stored.find((a) => a.uid === 'u-live-ai')
  assert.equal(liveAi.site, 'workbuddy-ai', 'filename/site hint fills the build when content has no domain or JWT claims')
  assert.equal(liveAi.access, 'opaque-intl-access-token-123456')
  assert.equal(liveAi.name, '本机国际')
  const onlyExport = stored.find((a) => a.uid === 'u-export-only')
  assert.equal(onlyExport.access, 'export-access-token-123456')
  assert.equal(onlyExport.identity, 'cli')
  assert.match(latestToast(p).message, /已导入 3 个账号/)

  // A second click updates in place (idempotent), never duplicates.
  const ids = Object.fromEntries(stored.map((a) => [a.uid, a.id]))
  await p.sendFromPanel({ type: 'account.importAuto' }, (m) => m.type === 'snapshot' && m.saved === 'account.importAuto')
  const again = storedAccounts(p)
  assert.equal(again.length, 3)
  for (const account of again) assert.equal(account.id, ids[account.uid])
  assert.match(latestToast(p).message, /已导入 0 个账号，更新 3 个/)
  assert.equal(native.scanCalls, 2)

  const postedText = JSON.stringify(p.posted.map((x) => x.message))
  const logsText = JSON.stringify(p.store.get('log') || [])
  const snapText = JSON.stringify(p.snapshot())
  const toolText = await p.exports.accounts()
  for (const secret of [cnJwt, 'refresh-live-cn-123456', 'opaque-intl-access-token-123456', 'opaque-intl-refresh-token-123456', 'stale-access-token-cn-123456', 'export-access-token-123456', 'export-refresh-token-123456']) {
    assert.ok(!postedText.includes(secret), 'auto import secret leaked to panel messages: ' + secret.slice(0, 12))
    assert.ok(!logsText.includes(secret), 'auto import secret leaked to logs: ' + secret.slice(0, 12))
    assert.ok(!snapText.includes(secret), 'auto import secret leaked to snapshot: ' + secret.slice(0, 12))
    assert.ok(!toolText.includes(secret), 'auto import secret leaked to tool output: ' + secret.slice(0, 12))
  }
})

test('auto import falls back to manual when only encrypted credentials or no candidates exist', async () => {
  const encPath = 'C:\\fixture\\home\\AppData\\Local\\CodeBuddyExtension\\Data\\Public\\auth\\workbuddy-desktop.info'
  const encText = JSON.stringify({
    auth: { accessToken: { $wbEncrypted: 'v1', envelope: 'BIGENVELOPE-fixture' }, refreshToken: { $wbEncrypted: 'v1', envelope: 'BIGENVELOPE-refresh' } },
    account: { uid: 'u-enc', nickname: { $wbEncrypted: 'v1', envelope: 'BIGENVELOPE-name' } },
  })
  const native = fakeNative()
  native.candidates = [{ path: encPath, name: 'workbuddy-desktop.info', kind: 'credential', site: 'workbuddy', size: encText.length, mtimeMs: NOW }]
  native.files = { [encPath]: encText }
  const { p } = await boot({ native, accounts: [] })
  const snap = await p.sendFromPanel({ type: 'account.importAuto' }, (m) => m.type === 'snapshot' && m.saved === 'account.importAuto')
  assert.equal(snap.importFallback, true)
  assert.match(snap.message, /加密|手动|导入账号/)
  const toast = latestToast(p)
  assert.equal(toast.tone, 'error')
  assert.match(toast.message, /加密|手动|导入账号/)
  assert.equal((p.store.get('account-index') || []).length, 0)
  assert.ok(!JSON.stringify(p.posted.map((x) => x.message)).includes('BIGENVELOPE'))

  // Manual import remains available as the fallback and works unchanged.
  const manual = await p.sendFromPanel({
    type: 'account.import',
    text: JSON.stringify({ site: 'workbuddy', uid: 'u-manual', name: '手动账号', access: 'manual-access-token-12345', refresh: 'manual-refresh-token-1234', expires: NOW + 3600e3 }),
    kind: 'file',
  }, (m) => m.type === 'snapshot' && m.data.accounts.length === 1)
  assert.equal(manual.data.accounts[0].name, '手动账号')

  const emptyNative = fakeNative()
  emptyNative.candidates = []
  const second = await boot({ native: emptyNative, accounts: [] })
  const none = await second.p.sendFromPanel({ type: 'account.importAuto' }, (m) => m.type === 'snapshot' && m.saved === 'account.importAuto')
  assert.equal(none.importFallback, true)
  assert.match(none.message, /未在本机找到|手动|导入账号/)
  assert.equal(second.native.scanCalls, 1)
})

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
  for (const name of ['accounts', 'usage', 'checkin', 'tasks', 'provider', 'settings', 'log', 'live']) {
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
