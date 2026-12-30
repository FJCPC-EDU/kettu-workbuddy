import test from 'node:test'
import assert from 'node:assert/strict'
import { assertRetired, assertLocalOnly, loadCodeBuddy, makeAccount, cliSnapshot, cliGrantKey } from './helpers.mjs'

import { readFileSync } from 'node:fs'

for (const [type, extra] of [
  ['account.importAuto', { force: true }], ['account.importPath', { path: 'C:/fixture/account.info' }],
  ['account.import', { text: JSON.stringify({ access: 'private-credential' }) }], ['account.export', { all: true }],
  ['key.add', { key: 'private-credential' }], ['login.open', { url: 'https://example.invalid/login' }],
]) for (const count of [0,2]) test(type + ' refuses access with ' + count + ' existing logins', async () => {
  const accounts = Array.from({ length: count }, (_, i) => makeAccount({ id: 'account-' + i, uid: 'fixture-' + i }))
  const p = loadCodeBuddy({ accounts })
  await p.settle()
  const grants = structuredClone(p.store.get(cliGrantKey))
  const before = await cliSnapshot(p)
  await assertRetired(p, { type, ...extra })
  const after = await cliSnapshot(p)
  assert.deepEqual(after.accounts, before.accounts)
  assert.deepEqual(p.store.get(cliGrantKey), grants)
  for (const a of accounts) assert.deepEqual(p.store.get('account:' + a.id), a)
  assert.equal(p.clipboard.length + p.opened.length, 0)
  assert.doesNotMatch(JSON.stringify([p.posted, p.logs]), /private-credential|account.info|example.invalid/)
  assertLocalOnly(p)
})

test('the toolbar exposes only official sign-in and no local file reader or export', () => {
  const panel = readFileSync(new URL('../sh.kettu/ui/panel.js', import.meta.url),'utf8')
  assert.match(panel, /codebuddy\.login/)
  assert.doesNotMatch(panel, /FileReader|account\.(?:import|export)|key\.add|scanAuto/)
})
