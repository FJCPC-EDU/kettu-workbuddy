import test from 'node:test'
import assert from 'node:assert/strict'
import { makeAccount, checkRetiredJobs } from './helpers.mjs'

const now = Date.parse('2026-12-28T09:05:00+08:00')
for (const [label, extra] of [
  ['unchecked', {}], ['checked', { checkin: { day: '2026-12-28', outcome: 'claimed', credit: 25 } }],
  ['inactive', { checkin: { outcome: 'inactive' } }], ['restricted', { authPauseUntil: now + 1000 }],
  ['enterprise', { enterpriseId: 'demo', credits: { total: 30 } }], ['key', { source: 'key' }],
  ['international', { site: 'workbuddy-ai' }], ['expiration', { expired: true }],
]) test('manual and automatic check-in stay off for ' + label, async () => {
  const account = makeAccount(extra)
  const p = await checkRetiredJobs({ now, accounts: [account], messages: ['checkin.run', { type: 'checkin.run', id: account.id }, 'account.refresh'] })
  assert.equal(p.store.has('job'), false)
  assert.equal(p.store.has('task-checkpoint'), false)
  assert.doesNotMatch(await p.exports.accounts(), /签到|积分|连登/)
})
for (const mode of ['travel', 'spend', 'unknown']) test('old ' + mode + ' settings cannot authorize writes or browser polls', async () => {
  const prefs = { checkinTime: '09:05,18:00', autoCheckin: true, autoTravel: true, mode }
  const storage = { 'login-index': ['legacy'], 'login:legacy': { id: 'legacy', expiresAt: now + 3600000, pending: true } }
  const p = await checkRetiredJobs({ prefs, storage, messages: ['login.poll', 'checkin.run', 'tasks.refresh'] })
  assert.equal(p.store.get('prefs').mode, mode)
  assert.doesNotMatch(JSON.stringify(p.posted), /login:legacy|checkinTime|autoTravel/)
})
