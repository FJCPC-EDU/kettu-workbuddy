import test from 'node:test'
import assert from 'node:assert/strict'
import { checkRetiredJobs, loadPlugin, makeAccount, storageWithAccounts } from './helpers.mjs'

test('account card shows a limited-model card for each blocked model, not only deepseek', async () => {
  const account = makeAccount({ id: 'wb_ml1', name: '限额号' })
  const now = Date.now()
  const until = now + 60 * 60 * 1000
  const routing = { blocks: { ['wb_ml1|hy4.1-flash']: { reason: 'model-quota', until, at: now, loginAt: account.loginAt || 0 }, ['wb_ml1|deepseek-v4.1-flash']: { reason: 'model-quota', until, at: now, loginAt: account.loginAt || 0 } } }
  const plugin = loadPlugin({
    storage: Object.assign(storageWithAccounts([account]), { 'routing-state': routing }),
    prefs: { registerProviders: false, autoCheckin: false },
  })
  await plugin.settle()
  const snap = await plugin.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  const limits = snap.data.accounts.find((a) => a.id === 'wb_ml1').modelLimits
  const models = limits.map((l) => l.model)
  assert.ok(models.includes('hy4.1-flash'), JSON.stringify(models))
  assert.ok(models.includes('deepseek-v4.1-flash'), JSON.stringify(models))
  assert.equal(limits.find((l) => l.model === 'hy4.1-flash').blocked, true)
})

for (const action of ['list','refresh','accept','claim','sweep','claimAll','run','reward']) {
  test('tasks.' + action + ' is retired for open, manual and completed items', async () => {
    const items = Array.from({length: 41}, (_,i) => ({ id: i, name: 'private-task-' + i, completed: i % 2 === 0, manual: i % 3 === 0 }))
    const storage = { 'tasks:v2:wb_acc1': { open: items, done: items, pausedUntil: 0, revision: 'stale' } }
    const p = await checkRetiredJobs({ storage, messages: [{ type: 'tasks.' + action, account: 'wb_acc1', taskId: 1, confirmed: true }] })
    assert.equal(p.calls.some(c => c.name === 'storage.get' && c.args[0] === 'tasks:v2:wb_acc1'), false)
    assert.doesNotMatch(JSON.stringify(p.posted), /private-task/)
  })
}
