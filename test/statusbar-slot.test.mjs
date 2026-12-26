import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loadPlugin, makeAccount, storageWithAccounts } from './helpers.mjs'

const manifest = JSON.parse(readFileSync(new URL('../plugin.json', import.meta.url), 'utf8'))
const ext = manifest.extensions['sh.kettu']
const SLOT_ID = 'credits-summary'
const bjDay = (at) => new Date((at === undefined ? Date.now() : at) + 8 * 3600e3).toISOString().slice(0, 10)
const slotRequest = (overrides = {}) => Object.assign({ slot: 'statusbar.item', id: SLOT_ID, locale: 'zh-CN' }, overrides)

async function booted(options) {
  const plugin = loadPlugin(options)
  await plugin.settle()
  await plugin.waitFor(() => plugin.providers.has('cn') && plugin.providers.has('ai'))
  await plugin.settle()
  return plugin
}

test('0.4.20 manifest declares the statusbar.item credits slot without new permissions', () => {
  assert.equal(manifest.version, '0.4.20')
  const slots = ext.slots || []
  const item = slots.find((s) => s.slot === 'statusbar.item')
  assert.ok(item, 'statusbar.item slot declared')
  assert.equal(item.id, SLOT_ID)
  assert.match(item.id, /^[a-z][a-z0-9-]{0,39}$/)
  assert.equal(item.icon, './sh.kettu/icon.svg')
  assert.equal(item.title.zh, 'WorkBuddy 积分')
  assert.equal(item.title.en, 'WorkBuddy credits')
  assert.ok(item.title.zh.length <= 60 && item.title.en.length <= 60)
  assert.ok(item.description.zh && item.description.en)
  assert.ok(item.description.zh.length <= 200 && item.description.en.length <= 200)
  // Slot ids stay unique across the plugin and the existing sidebar entry is untouched.
  const ids = slots.map((s) => s.id)
  assert.equal(new Set(ids).size, ids.length)
  const sidebar = slots.find((s) => s.slot === 'sidebar.page')
  assert.ok(sidebar && sidebar.id === 'workbuddy' && sidebar.view === 'panel')
  // slot.item needs no permission: the permission list is exactly what 0.4.15 shipped.
  assert.deepEqual(ext.permissions, [
    'network:copilot.tencent.com',
    'network:www.workbuddy.ai',
    'network:www.workbuddy.cn',
    'network:www.codebuddy.cn',
    'network:open.workbuddy.cn',
    'network:*',
    'network.listen',
    'network.custom',
    'background',
    'providers.register',
    'system.open',
    'system.notify',
    'tools',
  ])
  // The about text mentions the row under the composer and stays under Kettu's 4000-char cap.
  for (const [lang, entry] of Object.entries(manifest.locales)) {
    assert.ok(entry.about.length <= 4000, lang + ' about too long: ' + entry.about.length)
    assert.ok(entry.about.includes('statusbar.item'), lang + ' about mentions statusbar.item')
  }
  assert.ok(manifest.locales['zh-CN'].about.includes('输入框下方'))
  assert.ok(manifest.locales.en.about.includes('Under composer'))
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8')
  assert.ok(readme.includes('statusbar.item'))
  assert.ok(readme.includes('credits-summary'))
  assert.ok(readme.includes('0.4.20'))
})

test('slot.item answers total remaining and today used credits in zh and en with no progress bar', async () => {
  const now = Date.now()
  const accounts = [
    makeAccount({ id: 'wb_cn', site: 'workbuddy', uid: 'u-cn', name: '国内号', credits: { total: 11700.4, at: now } }),
    makeAccount({ id: 'wb_ai', site: 'workbuddy-ai', uid: 'u-ai', name: '国际号', credits: { total: 81, at: now } }),
    makeAccount({ id: 'wb_none', site: 'workbuddy', uid: 'u-none', name: '无积分数据' }),
    makeAccount({ id: 'wb_bad', site: 'workbuddy', uid: 'u-bad', name: '异常积分', credits: { total: 'not-a-number', at: now } }),
  ]
  const plugin = await booted({
    storage: {
      ...storageWithAccounts(accounts),
      'credit-daily': { day: bjDay(now), total: 297.22, estimated: 0.5, count: 3, byAccount: {}, byKind: {} },
    },
  })
  const beforeCalls = plugin.calls.length
  const beforeRequests = plugin.requests.length

  const [zh] = await plugin.emit('slot.item', slotRequest())
  assert.equal(zh.text, 'WorkBuddy 剩余 11781.4 · 今日已用 297.22')
  assert.equal(zh.tone, 'neutral')
  assert.deepEqual(zh.open, { view: 'panel' })
  assert.equal(zh.refreshSeconds, 60)
  assert.ok(zh.refreshSeconds >= 15)
  assert.ok(!('progress' in zh), 'no progress bar field')
  assert.equal(zh.progress, undefined)
  assert.equal(zh.value, undefined, 'values live in the text, not a trailing percentage')
  assert.ok(!JSON.stringify(zh).includes('%'), 'no percentage anywhere')
  assert.ok(zh.text.length <= 80)

  const [en] = await plugin.emit('slot.item', slotRequest({ locale: 'en' }))
  assert.equal(en.text, 'WorkBuddy left 11781.4 · used today 297.22')
  assert.equal(en.tone, 'neutral')
  assert.deepEqual(en.open, { view: 'panel' })
  assert.equal(en.refreshSeconds, 60)
  assert.ok(!('progress' in en))
  assert.ok(!JSON.stringify(en).includes('%'))
  assert.ok(en.text.length <= 80)

  // Fast path: only cached storage reads; no network call, no ui.setItem, no storage write.
  const added = plugin.calls.slice(beforeCalls)
  assert.ok(added.length > 0)
  for (const call of added) assert.equal(call.name, 'storage.get', 'slot.item only reads storage: ' + call.name)
  assert.equal(plugin.requests.length, beforeRequests, 'slot.item sent no network request')
})

test('slot.item only answers its own slot and id', async () => {
  const plugin = await booted({ storage: storageWithAccounts([makeAccount({ credits: { total: 5, at: Date.now() } })]) })
  const [otherId] = await plugin.emit('slot.item', slotRequest({ id: 'quota-status' }))
  assert.equal(otherId, undefined)
  const [otherSlot] = await plugin.emit('slot.item', slotRequest({ slot: 'board.status' }))
  assert.equal(otherSlot, undefined)
  const [empty] = await plugin.emit('slot.item', {})
  assert.equal(empty, undefined)
})

test('slot.item shows used today 0 when nothing was used, before and after the panel loads live state', async () => {
  const plugin = await booted({ storage: storageWithAccounts([makeAccount({ credits: { total: 42.5, at: Date.now() } })]) })
  const [first] = await plugin.emit('slot.item', slotRequest())
  assert.equal(first.text, 'WorkBuddy 剩余 42.5 · 今日已用 0')
  // Building a snapshot initializes the in-memory live/credit state; the slot still reads the same zero.
  await plugin.emit('view.data', { view: 'status', params: {} })
  const [second] = await plugin.emit('slot.item', slotRequest({ locale: 'en' }))
  assert.equal(second.text, 'WorkBuddy left 42.5 · used today 0')
})

test("slot.item matches the panel's today credit rule: seed from today's done live rows when credit-daily is missing", async () => {
  const now = Date.now()
  const dayMs = 24 * 3600 * 1000
  const rows = [
    { id: 'r-today', state: 'done', credits: 1.25, creditSource: 'upstream', endedAt: now - 1000, startedAt: now - 2000, model: 'glm-5.3', kind: 'chat' },
    { id: 'r-failed', state: 'failed', credits: 9, endedAt: now - 1000, startedAt: now - 2000, model: 'glm-5.3', kind: 'chat' },
    { id: 'r-running', state: 'running', credits: 4, startedAt: now - 500, model: 'glm-5.3', kind: 'chat' },
    { id: 'r-yesterday', state: 'done', credits: 2, endedAt: now - dayMs, startedAt: now - dayMs - 1000, model: 'glm-5.3', kind: 'chat' },
  ]
  const plugin = await booted({
    storage: {
      ...storageWithAccounts([makeAccount({ credits: { total: 10, at: now } })]),
      // A stale record from another day is ignored just like wbUsageCreditToday does.
      'credit-daily': { day: '2000-01-01', total: 99, estimated: 0, count: 5, byAccount: {}, byKind: {} },
      'forward-live': rows,
    },
  })
  const [beforePanel] = await plugin.emit('slot.item', slotRequest())
  assert.equal(beforePanel.text, 'WorkBuddy 剩余 10 · 今日已用 1.25')
  // After the panel initializes, the seeded in-memory daily record gives the same answer.
  await plugin.emit('view.data', { view: 'status', params: {} })
  const [afterPanel] = await plugin.emit('slot.item', slotRequest({ locale: 'en' }))
  assert.equal(afterPanel.text, 'WorkBuddy left 10 · used today 1.25')
})

test('slot.item returns null with no signed-in account and stays short and safe on errors', async () => {
  const empty = await booted({ storage: {} })
  const [none] = await empty.emit('slot.item', slotRequest())
  assert.equal(none, null)

  const withAccount = await booted({ storage: storageWithAccounts([makeAccount({ credits: { total: 1, at: Date.now() } })]) })
  // A failure inside the listener is caught: no throw, short fallback text and tone.
  const [fallback] = await withAccount.emit('slot.item', slotRequest({ locale: { toString() { throw new Error('bad locale') } } }))
  assert.equal(fallback.text, 'WorkBuddy 积分')
  assert.equal(fallback.value, '读取失败')
  assert.equal(fallback.tone, 'danger')
  assert.ok(fallback.text.length <= 80)

  // Storage failures are caught inside storage.get and never make slot.item throw.
  withAccount.kettu.call = async (name) => {
    if (name === 'storage.get') throw new Error('storage down')
    throw new Error('unexpected call ' + name)
  }
  const [offline] = await withAccount.emit('slot.item', slotRequest())
  assert.equal(offline, null)
})

test('slot.item stays lightweight with many accounts and rows: no live init, no extra heavy reads', async () => {
  const now = Date.now()
  const accounts = []
  for (let i = 0; i < 60; i++) {
    accounts.push(makeAccount({ id: 'wb_' + i, uid: 'u-' + i, name: '账号 ' + i, credits: { total: i + 0.5, at: now } }))
  }
  const rows = []
  for (let i = 0; i < 200; i++) {
    rows.push({ id: 'r' + i, state: i === 0 ? 'done' : 'failed', credits: i === 0 ? 0.75 : 0, endedAt: now - i * 1000, startedAt: now - i * 1000 - 100, model: 'glm-5.3', kind: 'chat' })
  }
  // Total = sum(i + 0.5, i=0..59) = 1770 + 30 = 1800. Used today comes from the saved record.
  const plugin = await booted({
    storage: {
      ...storageWithAccounts(accounts),
      'credit-daily': { day: bjDay(now), total: 12.34, estimated: 0, count: 2, byAccount: {}, byKind: {} },
      'forward-live': rows,
    },
  })
  const before = plugin.calls.length
  const started = Date.now()
  const [item] = await plugin.emit('slot.item', slotRequest())
  const elapsed = Date.now() - started
  assert.equal(item.text, 'WorkBuddy 剩余 1800 · 今日已用 12.34')
  assert.ok(elapsed < 150, 'slot.item took ' + elapsed + 'ms')
  const calls = plugin.calls.slice(before)
  assert.equal(calls.length, 62, 'one account-index read, 60 account reads and one credit-daily read')
  assert.ok(calls.every((c) => c.name === 'storage.get'))
  assert.ok(!calls.some((c) => c.name === 'storage.get' && c.args[0] === 'forward-live'), 'does not read or scrub 200 live rows when credit-daily is current')
  assert.ok(!calls.some((c) => c.name === 'storage.set' || c.name === 'ui.setItem' || String(c.name).startsWith('network.')))

  // Once the live state is in memory, the slot reads even less (no credit-daily read).
  await plugin.emit('view.data', { view: 'status', params: {} })
  const beforeWarm = plugin.calls.length
  const [warm] = await plugin.emit('slot.item', slotRequest())
  assert.equal(warm.text, 'WorkBuddy 剩余 1800 · 今日已用 12.34')
  const warmCalls = plugin.calls.slice(beforeWarm)
  assert.equal(warmCalls.length, 61)
  assert.ok(!warmCalls.some((c) => c.name === 'storage.get' && (c.args[0] === 'credit-daily' || c.args[0] === 'forward-live')))
})
