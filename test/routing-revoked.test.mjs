import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loadPlugin, loadCodeBuddy, makeAccount, storageWithAccounts, apiResponse, cliRequest, cliSnapshot, cliLogin, assertLocalOnly } from './helpers.mjs'

for (const manualOff of [false,true]) test('old revocation does not disable a fresh CLI login, manual off=' + manualOff, async () => {
  const a = makeAccount({expired:true, expiredReason:'invalid_grant'})
  const opt = { enabled:false, autoDisabled:!manualOff }
  const p = loadCodeBuddy({ accounts:[], storage:storageWithAccounts([a]), prefs:{routing:{ accounts:{ [a.id]:opt } }},cli:{current:a.uid} })
  await p.settle()
  assert.equal((await cliRequest(p,'before')).status,409)
  const snap = await cliLogin(p)
  assert.equal(snap.accounts[0].codebuddy.enabled,true)
  assert.equal(snap.accounts[0].routingEnabled,!manualOff)
  assert.equal((await cliRequest(p,'after')).status,manualOff?503:200)
  assert.deepEqual(p.store.get('account:'+a.id),a)
  assert.deepEqual(p.store.get('prefs').routing.accounts[a.id],opt)
  assertLocalOnly(p)
})

test('refused CLI authorization disables readiness without deleting the saved record', async () => {
  const p = loadCodeBuddy({cli:{current:''}})
  await p.settle()
  assert.equal((await cliRequest(p,'expired')).status,401)
  const snap = await cliSnapshot(p)
  assert.equal(snap.accounts[0].codebuddy.enabled,false)
  assert.match(snap.accounts[0].codebuddy.error,/登录/)
  assert.equal(p.store.get('account:wb_acc1').expired,false)
  assertLocalOnly(p)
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
  const plugin = loadCodeBuddy({ now, accounts, prefs: { routing:{mode:'order'} },cli:{ open:()=>({code:'rate'}) } })
  await plugin.settle()
  const answer = await cliRequest(plugin,'cooldown')
  assert.equal(answer.status, 429)
  const until = now + 60000
  await plugin.waitFor(() => plugin.store.get('routing-state')?.blocks?.['a0|*'])
  const snap = await cliSnapshot(plugin)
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
  assert.ok(accountsText.includes('主号 · a0'), accountsText)
  assert.ok(accountsText.includes('账号 冷却至'), accountsText)
  assert.ok(accountsText.includes('上游限流'), accountsText)

  // Once the cooldown elapses the block is no longer shown, and blocks for a newer sign-in are hidden too.
  plugin.clock.now = until + 1
  const later = await plugin.exports.status()
  assert.ok(!later.includes('路由冷却'), later)
  const account = plugin.store.get('account:a0')
  plugin.store.set('account:a0', { ...account, loginAt: until + 10 })
  assert.ok(!(await plugin.exports.accounts()).includes('路由冷却'), 'a block older than the last sign-in is ignored')
})

test('B2: account card only renders model limits for quota blocks', () => {
  const code = readFileSync(new URL('../sh.kettu/ui/panel.js', import.meta.url), 'utf8')
  const card = code.slice(code.indexOf('function renderAccountCard('), code.indexOf('function renderAccounts('))
  assert.doesNotMatch(card, /routingBlocks|cooldownSummary|account-cooldown|冷却至|路由冷却/)
  assert.match(card, /renderModelLimits/)
})
