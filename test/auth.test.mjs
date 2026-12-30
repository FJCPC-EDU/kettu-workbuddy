import test from 'node:test'
import assert from 'node:assert/strict'
import { makeAccount, storageWithAccounts, loadCodeBuddy, cliLogin, cliRequest, cliRows, cliSnapshot, cliGrantKey, assertLocalOnly, assertRetired } from './helpers.mjs'

test('manifest declares the panel, sidebar entry, pane, tools and background schedule', async () => {
  const { readFileSync, existsSync } = await import('node:fs')
  const manifest = JSON.parse(readFileSync(new URL('../plugin.json', import.meta.url), 'utf8'))
  assert.equal(manifest.name, 'kettu-workbuddy')
  const ext = manifest.extensions['sh.kettu']
  assert.equal(ext.api, 1)
  assert.equal(ext.background.every, '1m')
  // The full panel is the left sidebar page; the session side pane is its own dedicated view.
  const panel = ext.views.find((v) => v.id === 'panel')
  assert.equal(panel.kind, 'custom')
  assert.equal(panel.pane, true, 'Search open actions target a pane')
  assert.equal(panel.page, undefined)
  assert.ok(existsSync(new URL('../' + panel.entry.replace('./', ''), import.meta.url)))
  const pane = ext.views.find(v => v.id === 'live-usage' && v.pane === true)
  assert.ok(pane, 'a pane view exists for the session side panel')
  assert.equal(pane.id, 'live-usage')
  assert.equal(pane.kind, 'custom')
  assert.equal(pane.page, undefined)
  assert.ok(existsSync(new URL('../' + pane.entry.replace('./', ''), import.meta.url)))
  const fallback = ext.views.find((v) => v.id === pane.fallback)
  assert.ok(fallback && fallback.kind !== 'custom')
  const sidebar = ext.slots.find((s) => s.slot === 'sidebar.page')
  assert.equal(sidebar.view, 'panel')
  // Status page is a native Kettu detail view; the custom HTML panel stays in the left sidebar slot.
  assert.ok(ext.views.some((v) => v.page === true && v.kind === 'detail' && v.id === 'status' && v.icon === 'sparkles'))
  assert.ok(!ext.views.some((v) => v.id === 'page' || (v.page === true && v.kind === 'custom')), 'no custom plugin page remains')
  assert.ok(ext.views.some((v) => v.id === 'panel' && v.kind === 'custom' && !v.page), 'panel custom view kept for sidebar/pane')
  assert.ok(ext.views.some((v) => v.id === 'live-usage' && v.kind === 'custom' && v.pane === true))
  assert.ok(ext.views.some((v) => v.id === 'overview' && v.kind === 'list'))
  assert.ok(ext.views.some((v) => v.id === 'live-usage-overview' && v.kind === 'list'))
  assert.equal(sidebar.id, 'workbuddy')
  assert.deepEqual(ext.tools.map((t) => t.name).sort(), ['accounts', 'status'])
  for (const host of ['copilot.tencent.com', 'www.workbuddy.ai', 'www.workbuddy.cn', 'www.codebuddy.cn']) {
    assert.equal(ext.permissions.includes('network:' + host), false, 'retired network permission for ' + host)
  }
  assert.ok(ext.permissions.includes('providers.register'))
  assert.ok(ext.permissions.includes('background'))
  assert.ok(ext.permissions.includes('tools'))
  assert.ok(ext.permissions.includes('network.listen'))
  assert.ok(ext.permissions.includes('network.custom'))
  assert.deepEqual(ext.permissions.filter(s => s.startsWith('network:')), [])
  assert.equal(ext.background.start, true)
  // The relay origin stays a visible url setting: Kettu allows the loopback provider only
  // after the user saves it once, and a visible pre-filled field makes that a single click.
  assert.deepEqual(ext.settings.map((s) => s.key), ['relay_origin'])
  assert.equal(ext.settings[0].type, 'url')
  assert.equal(ext.settings[0].default, 'http://127.0.0.1:57675')
  assert.equal(ext.settings[0].showWhen, undefined)
})

test('an old browser poll cannot add an account, one explicit CLI login discovers the UID', async () => {
  const p = loadCodeBuddy({ accounts: [], cli: { current: 'synthetic-owner' }, storage: { 'login-index': ['a'], 'login:a': { state: 'private-old-state' } } })
  await p.settle()
  for (const type of ['login.start', 'login.open', 'login.poll', 'login.cancel']) await assertRetired(p, { type, id: 'a' })
  await p.emit('background.wake')
  assert.deepEqual((await cliSnapshot(p)).accounts, [])
  const snap = await cliLogin(p)
  assert.equal(snap.accounts.length, 1)
  assert.equal(snap.accounts[0].codebuddy.enabled, true)
  assert.equal(p.store.get(cliGrantKey).id, snap.accounts[0].id)
  assert.deepEqual(p.store.get('login:a'), { state: 'private-old-state' })
  assert.doesNotMatch(JSON.stringify(p.posted), /private-old-state|synthetic-owner/)
  assertLocalOnly(p)
})

test('enterprise and personal rows cannot share one CLI authorization', async () => {
  const account = makeAccount()
  const rows = [account, { ...account, id: 'enterprise', enterpriseId: 'group' }]
  const p = loadCodeBuddy({ accounts: rows })
  await p.settle()
  for (const row of rows) {
    await cliLogin(p, row.id)
    assert.equal(p.nativeSent.some(f => f.type === 'cliLogin'), false)
  }
  assert.equal((await cliRequest(p, 'ambiguous')).status, 409)
  assert.deepEqual((await cliSnapshot(p)).accounts.map(a => a.codebuddy.enabled), [false, false])
  assertLocalOnly(p)
})

for (const [label, patch] of [
  ['near expiry', { expires: Date.now() + 500 }], ['expired access', { expires: 1 }],
  ['old refresh revoked', { expired: true, expiredReason: 'invalid_grant' }], ['previous 401 pause', { authPauseUntil: Date.now() + 60000 }],
  ['no refresh', { refresh: '', refreshExpiresAt: 0 }], ['long-lived', { accessIssuedAt: 1, expires: Date.now() + 86400000 * 25 }],
]) test('a verified CLI is independent of legacy ' + label + ' and never rotates the old record', async () => {
  const account = makeAccount(patch)
  const p = loadCodeBuddy({ accounts: [account] })
  await p.settle()
  await Promise.all([p.emit('background.wake'), p.emit('background.wake')])
  assert.equal((await cliRequest(p, 'chat')).status, 200)
  assert.equal((await cliRows(p))[0].accountId, account.id)
  assert.deepEqual(p.store.get('account:' + account.id), account)
  assert.deepEqual(p.cli.sent.map(t => t.uid), [account.uid])
  assertLocalOnly(p)
  const unbound = loadCodeBuddy({ accounts: [], storage: storageWithAccounts([account]) })
  await unbound.settle()
  assert.equal((await cliRequest(unbound, 'chat')).status, 409)
  assert.equal(unbound.cli.sent.length, 0)
  assertLocalOnly(unbound)
})

test('accounts tool lists CodeBuddy state without credentials or previous identities', async () => {
  const p = loadCodeBuddy()
  await p.settle()
  const text = await p.exports.accounts()
  assert.match(text, /测试账号.*已登录并启用/)
  assert.doesNotMatch(text, /identity|token|u-1001|设备|签到|access|refresh|WorkBuddy/)
  assertLocalOnly(p)
})

test('routing disabled accounts do not start login, renewal or catalogue reads on wake', async () => {
  const p = loadCodeBuddy({ prefs: { registerProviders: true, routing: { accounts: { wb_acc1: { enabled: false } } } } })
  await p.settle()
  p.clock.now += 3600000
  await p.emit('background.wake')
  assert.deepEqual(p.nativeSent.filter(f => f.type.startsWith('cli') && f.type !== 'cliAvailable'), [])
  assert.equal((await cliRequest(p, 'disabled')).status, 503)
  assert.match(await p.exports.accounts(), /路由已停用/)
  assertLocalOnly(p)
})
