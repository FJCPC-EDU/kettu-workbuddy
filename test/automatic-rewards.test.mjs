import test from 'node:test'
import assert from 'node:assert/strict'
import { makeAccount, checkRetiredJobs } from './helpers.mjs'

const a = makeAccount(), b = makeAccount({ id: 'peer', uid: 'fixture-peer' })
const at = Date.parse('2026-12-24T09:05:00+08:00')
const key = 'tasks:v2:' + a.id
for (const [label, state] of [
  ['deferred account', { pauseUntil: at + 120000, sweepAt: at }],
  ['vouchers and paid overrides', { vouchers: { unused: 2 }, autoSpend: true }],
  ['trip arrival and affordable box', { tripAt: at, energy: 12, quota: { cost_per_open: 2 }, state: 'arrived' }],
  ['makeup and streak', { makeup_cards: 2, draw: 3, redeem: '14d' }],
  ['rate limit across midnight', { pauseUntil: at + 120000, error: '429', pending: ['draw'] }],
  ['ambiguous timeout', { checkin: { pending: true }, tasks: { claim: true } }],
  ...['12153', 'invalid_token', 'revoked'].map(error => ['old task authentication ' + error, { error, pauseUntil: at }]),
]) test('no automatic reward activity after restart for ' + label, async () => {
  const stored = { [key]: state, ['tasks:receipts:' + a.id]: { pending: ['open', 'gift'] },
    runstate: { slots: { checkin: { day: '2026-12-24', settled: { '09:05': [b.id] } } } } }
  for (const enabled of [true, false]) {
    const p = await checkRetiredJobs({ accounts: [a,b], storage: stored, now: at,
      prefs: { autoTravel: enabled, autoCheckin: enabled, autoTasks: enabled }, messages: ['tasks.refresh', 'tasks.claim', 'tasks.run'] })
    assert.equal(p.store.has('job'), false)
    assert.deepEqual(p.store.get(key), state)
  }
})
