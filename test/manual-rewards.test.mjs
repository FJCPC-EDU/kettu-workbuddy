import test from 'node:test'
import assert from 'node:assert/strict'
import { loadCodeBuddy, assertRetired, checkRetiredJobs } from './helpers.mjs'

const growth = '/activity/growth/'
const yesterday = new Date(Date.now() - 16 * 3600000).toISOString().slice(0, 10)
const cases = [
  ['travel', 'depart', growth + 'buddy/travel/depart', { location_id: 2 }],
  ['travel', 'arrival', growth + 'buddy/travel/claim', {}],
  ['box', 'open', '/v2' + growth + 'buddy/open', { count: 1 }],
  ['streak', 'makeup', growth + 'makeup-cards/use', { target_date: yesterday }],
  ['streak', 'redeem', growth + 'redeem', { tier: '14d' }],
  ['streak', 'draw', growth + 'lottery/draw', {}],
  ['benefits', 'gift', '/billing/meter/claim-gift', {}],
  ['benefits', 'compensation', '/billing/meter/claim-compensation', {}],
  ['benefits', 'campaign', '/portal/activity/tasks/ai_chat/claim', {}],
]
for (const [section, action, path, body] of cases) {
  const task = { type: 'tasks.reward', section, account: 'wb_acc1', revision: 'old', action, index: 0, confirmed: true, body }
  const key = 'tasks:v2:wb_acc1', receipts = 'tasks:receipts:wb_acc1'
  const stored = { [key]: { sections: { [section]: { items: [{ action, revision: 'old', allowed: true }] } } },
    [receipts]: [{ action, path, state: 'pending', body }] }
  test('manual ' + action + ' rejects old confirmed and unconfirmed submissions before any read or write', async () => {
    await checkRetiredJobs({ storage: stored, messages: [{ type: 'tasks.refresh', section, force: true }, task, { ...task, confirmed: false }] })
  })
  test(action + ' from multiple panels cannot replay a pending receipt on restart', async () => {
    const p = loadCodeBuddy({ storage: stored })
    await p.settle()
    await Promise.all([assertRetired(p, task), assertRetired(p, task)])
    assert.deepEqual(p.store.get(receipts), stored[receipts])
    await checkRetiredJobs({ storage: { [key]: p.store.get(key), [receipts]: p.store.get(receipts) }, messages: [task] })
  })
}
for (const patch of [{ price: null }, { price: 1, allowed: true }, { pending: false, confirmed: true, price: 0 }]) {
  test('a changed cached quote never restores rewards ' + JSON.stringify(patch), async () => {
    await checkRetiredJobs({ storage: { 'tasks:v2:wb_acc1': { box: patch } }, messages: [{ type: 'tasks.reward', action: 'open', ...patch }] })
  })
}
