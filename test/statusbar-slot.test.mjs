import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loadPlugin, makeAccount, storageWithAccounts } from './helpers.mjs'

const manifest = JSON.parse(readFileSync(new URL('../plugin.json', import.meta.url), 'utf8'))
const ext = manifest.extensions['sh.kettu']
const SLOT_ID = 'credits-summary'
const bjDay = (at) => new Date((at === undefined ? Date.now() : at) + 8 * 3600e3).toISOString().slice(0, 10)
const slotRequest = (overrides = {}) => Object.assign({ slot: 'statusbar.item', id: SLOT_ID, locale: 'zh-CN' }, overrides)
const hasEmoji = (text) => /[\u{1F000}-\u{1FAFF}\u2600-\u27BF\uFE0F]/u.test(String(text)) || [...String(text)].some((ch) => ch.codePointAt(0) > 0xffff)

// Visual width as Kettu's 130px slot label clip sees it: CJK and emoji count as two.
const visualWidth = (text) =>
  [...String(text)].reduce((n, ch) => {
    const cp = ch.codePointAt(0)
    if (cp > 0xffff) return n + 2
    return n + (/[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f]/.test(ch) ? 2 : 1)
  }, 0)

async function booted(options) {
  const plugin = loadPlugin(options)
  await plugin.settle()
  await plugin.waitFor(() => plugin.providers.has('cn') && plugin.providers.has('ai'))
  await plugin.settle()
  return plugin
}

function assertSlotShape(item, lang) {
  assert.ok(typeof item.text === 'string' && item.text.length > 0)
  assert.ok(typeof item.value === 'string' && item.value.length > 0)
  assert.ok(!('detail' in item), lang + ' adds no hover detail (the row has no reset / top-up time)')
  assert.ok(!('progress' in item), 'no progress bar field')
  assert.ok(!JSON.stringify(item).includes('%'), 'no percentage anywhere')
  assert.ok(!hasEmoji(item.text) && !hasEmoji(item.value), lang + ' uses no emoji or circle markers: ' + item.text + ' / ' + item.value)
  assert.ok(!/🔴|🟢/.test(JSON.stringify(item)), lang + ' has no red/green dots')
  assert.ok(item.text.length <= 80, lang + ' text fits the 80-char schema cap: ' + item.text.length)
  assert.ok(visualWidth(item.text) <= 18, lang + ' text fits Kettu\'s 130px clip: ' + item.text + ' (' + visualWidth(item.text) + ')')
  assert.ok(item.value.length <= 24, lang + ' value fits Kettu\'s 24-char value cap: ' + item.value.length)
}

test('0.4.25 manifest declares the statusbar.item credits slot; 0.4.25 adds system.clipboard for LAN access copies', () => {
  assert.equal(manifest.version, '0.5.1')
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
    'system.clipboard',
    'tools',
    'native',
    'extensions.register',
  ])
  // The about text mentions the row under the composer and the panel switch, stays under
  // Kettu's 4000-char cap and mentions no red/green dots.
  for (const [lang, entry] of Object.entries(manifest.locales)) {
    assert.ok(entry.about.length <= 4000, lang + ' about too long: ' + entry.about.length)
    assert.ok(entry.about.includes('statusbar.item'), lang + ' about mentions statusbar.item')
    assert.ok(!entry.about.includes('🔴') && !entry.about.includes('🟢'), lang + ' about mentions no coloured dots')
  }
  assert.ok(manifest.locales['zh-CN'].about.includes('输入框下方'))
  assert.ok(manifest.locales['zh-CN'].about.includes('固定到输入框下方'))
  assert.ok(manifest.locales.en.about.includes('Under composer'))
  assert.ok(manifest.locales.en.about.includes('Pin under composer'))
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8')
  assert.ok(readme.includes('statusbar.item'))
  assert.ok(readme.includes('credits-summary'))
  assert.ok(readme.includes('0.4.24'))
  assert.ok(readme.includes('固定到输入框下方'))
  assert.ok(readme.includes('Pin under composer'))
  assert.ok(!readme.includes('🔴') && !readme.includes('🟢'), 'README mentions no coloured dots')
})

test('slot.item puts the white remaining balance in text and the green today-used credits in value, with no detail and no emoji (zh and en)', async () => {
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
  assert.equal(zh.text, '剩余 11781.4')
  assert.equal(zh.value, '今日已用 297.22')
  assertSlotShape(zh, 'zh')
  assert.equal(zh.tone, 'success')
  assert.deepEqual(zh.open, { view: 'panel' })
  assert.equal(zh.refreshSeconds, 60)
  assert.ok(zh.refreshSeconds >= 15)
  assert.equal(zh.progress, undefined)

  const [en] = await plugin.emit('slot.item', slotRequest({ locale: 'en' }))
  assert.equal(en.text, 'left 11781.4')
  assert.equal(en.value, 'used today 297.22')
  assertSlotShape(en, 'en')
  assert.equal(en.tone, 'success')
  assert.deepEqual(en.open, { view: 'panel' })
  assert.equal(en.refreshSeconds, 60)
  assert.equal(en.progress, undefined)

  // Fast path: only cached storage reads; no network call, no ui.setItem, no storage write.
  const added = plugin.calls.slice(beforeCalls)
  assert.ok(added.length > 0)
  for (const call of added) assert.equal(call.name, 'storage.get', 'slot.item only reads storage: ' + call.name)
  assert.equal(plugin.requests.length, beforeRequests, 'slot.item sent no network request')
})

test('slot.item keeps text within 18 units and value within 24 chars for large balances; unknown credits show a dash', async () => {
  const now = Date.now()
  const large = await booted({
    storage: {
      ...storageWithAccounts([makeAccount({ credits: { total: 11521.68, at: now } })]),
      'credit-daily': { day: bjDay(now), total: 365.38, estimated: 0, count: 2, byAccount: {}, byKind: {} },
    },
  })
  const [zh] = await large.emit('slot.item', slotRequest())
  assert.equal(zh.text, '剩余 11521.68')
  assert.equal(zh.value, '今日已用 365.38')
  assert.equal(zh.value.length, 11)
  assert.equal(visualWidth(zh.text), 13)
  assertSlotShape(zh, 'zh')
  const [en] = await large.emit('slot.item', slotRequest({ locale: 'en' }))
  assert.equal(en.text, 'left 11521.68')
  assert.equal(en.value, 'used today 365.38')
  assert.equal(en.value.length, 17)
  assert.equal(visualWidth(en.text), 13)
  assertSlotShape(en, 'en')

  // Very large numbers still fit both caps with the full labels.
  const huge = await booted({
    storage: {
      ...storageWithAccounts([makeAccount({ credits: { total: 12345678.9, at: now } })]),
      'credit-daily': { day: bjDay(now), total: 123456.78, estimated: 0, count: 2, byAccount: {}, byKind: {} },
    },
  })
  const [hugeZh] = await huge.emit('slot.item', slotRequest())
  assert.equal(hugeZh.text, '剩余 12345678.9')
  assert.equal(hugeZh.value, '今日已用 123456.78')
  assertSlotShape(hugeZh, 'zh')
  const [hugeEn] = await huge.emit('slot.item', slotRequest({ locale: 'en' }))
  assert.equal(hugeEn.text, 'left 12345678.9')
  assert.equal(hugeEn.value, 'used today 123456.78')
  assertSlotShape(hugeEn, 'en')

  // Extreme numbers clip `text` to 18 units and shorten `value` while staying ≤24 chars.
  const extreme = await booted({
    storage: {
      ...storageWithAccounts([makeAccount({ credits: { total: 123456789012.34, at: now } })]),
      'credit-daily': { day: bjDay(now), total: 9876543210.12, estimated: 0, count: 2, byAccount: {}, byKind: {} },
    },
  })
  const [extremeZh] = await extreme.emit('slot.item', slotRequest())
  assert.equal(extremeZh.text, '剩余 123456789012…')
  assert.equal(visualWidth(extremeZh.text), 18)
  assert.equal(extremeZh.value, '今日已用 9876543210.12')
  assertSlotShape(extremeZh, 'zh')
  const [extremeEn] = await extreme.emit('slot.item', slotRequest({ locale: 'en' }))
  assert.equal(extremeEn.text, 'left 123456789012…')
  assert.equal(visualWidth(extremeEn.text), 18)
  assert.equal(extremeEn.value, 'used today 9876543210.12')
  assert.equal(extremeEn.value.length, 24)
  assertSlotShape(extremeEn, 'en')

  // Absurdly long used numbers fall back to the short label, then clip the number to stay ≤24.
  const absurd = await booted({
    storage: {
      ...storageWithAccounts([makeAccount({ credits: { total: 10, at: now } })]),
      'credit-daily': { day: bjDay(now), total: 1.2345678901234568e25, estimated: 0, count: 2, byAccount: {}, byKind: {} },
    },
  })
  const [absurdZh] = await absurd.emit('slot.item', slotRequest())
  assert.ok(absurdZh.value.startsWith('今用 1.2345678901234568e+'), absurdZh.value)
  assert.equal(absurdZh.value.length, 24)
  assertSlotShape(absurdZh, 'zh')
  const [absurdEn] = await absurd.emit('slot.item', slotRequest({ locale: 'en' }))
  assert.equal(absurdEn.value, 'used 1.2345678901234568…')
  assert.equal(absurdEn.value.length, 24)
  assertSlotShape(absurdEn, 'en')

  // Unknown credits stay a dash, never a fake zero.
  const unknown = await booted({
    storage: storageWithAccounts([makeAccount({ id: 'wb_none', name: '无积分数据' })]),
  })
  const [zhDash] = await unknown.emit('slot.item', slotRequest())
  assert.equal(zhDash.text, '剩余 —')
  assert.equal(zhDash.value, '今日已用 0')
  assertSlotShape(zhDash, 'zh')
  const [enDash] = await unknown.emit('slot.item', slotRequest({ locale: 'en' }))
  assert.equal(enDash.text, 'left —')
  assert.equal(enDash.value, 'used today 0')
  assertSlotShape(enDash, 'en')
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
  assert.equal(first.text, '剩余 42.5')
  assert.equal(first.value, '今日已用 0')
  assertSlotShape(first, 'zh')
  // Building a snapshot initializes the in-memory live/credit state; the slot still reads the same zero.
  await plugin.emit('view.data', { view: 'status', params: {} })
  const [second] = await plugin.emit('slot.item', slotRequest({ locale: 'en' }))
  assert.equal(second.text, 'left 42.5')
  assert.equal(second.value, 'used today 0')
  assertSlotShape(second, 'en')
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
  assert.equal(beforePanel.text, '剩余 10')
  assert.equal(beforePanel.value, '今日已用 1.25')
  assertSlotShape(beforePanel, 'zh')
  // After the panel initializes, the seeded in-memory daily record gives the same answer.
  await plugin.emit('view.data', { view: 'status', params: {} })
  const [afterPanel] = await plugin.emit('slot.item', slotRequest({ locale: 'en' }))
  assert.equal(afterPanel.text, 'left 10')
  assert.equal(afterPanel.value, 'used today 1.25')
  assertSlotShape(afterPanel, 'en')
})

test('slot.item returns null with no signed-in account and stays short and safe on errors', async () => {
  const empty = await booted({ storage: {} })
  const [none] = await empty.emit('slot.item', slotRequest())
  assert.equal(none, null)

  const withAccount = await booted({ storage: storageWithAccounts([makeAccount({ credits: { total: 1, at: Date.now() } })]) })
  // A failure inside the listener is caught: no throw, short fallback text and tone, no detail.
  const [fallback] = await withAccount.emit('slot.item', slotRequest({ locale: { toString() { throw new Error('bad locale') } } }))
  assert.equal(fallback.text, '读取失败')
  assert.equal(fallback.value, '—')
  assert.equal(fallback.tone, 'danger')
  assertSlotShape(fallback, 'zh')

  // Storage failures are caught inside storage.get and never make slot.item throw.
  withAccount.kettu.call = async (name) => {
    if (name === 'storage.get') throw new Error('storage down')
    throw new Error('unexpected call ' + name)
  }
  const [offline] = await withAccount.emit('slot.item', slotRequest())
  assert.equal(offline, null)
})

test('pin preference defaults on; statusbar.pin hides the row with ui.setItem(null), persists, and re-enabling restores and refreshes it', async () => {
  const now = Date.now()
  const plugin = await booted({
    storage: {
      ...storageWithAccounts([makeAccount({ id: 'wb_pin', site: 'workbuddy', uid: 'u-pin', name: '主号', credits: { total: 11521.68, at: now } })]),
      'credit-daily': { day: bjDay(now), total: 365.38, estimated: 0, count: 2, byAccount: {}, byKind: {} },
    },
  })
  const [first] = await plugin.emit('slot.item', slotRequest())
  assert.equal(first.text, '剩余 11521.68')
  assert.equal(first.value, '今日已用 365.38')
  const before = await plugin.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(before.data.settings.statusbarPin, true, 'pin defaults on')

  // Turning the switch off saves the preference, clears the shown row right away and hides the slot.
  const beforeOff = plugin.calls.length
  const offSnap = await plugin.sendFromPanel(
    { type: 'statusbar.pin', enabled: false, locale: 'zh-CN' },
    (m) => m.type === 'snapshot' && m.data && m.data.settings && m.data.settings.statusbarPin === false,
  )
  assert.equal(offSnap.data.settings.statusbarPin, false)
  assert.equal(plugin.store.get('prefs').statusbarPin, false, 'pin preference is saved in plugin storage prefs')
  const offSet = plugin.calls.slice(beforeOff).filter((c) => c.name === 'ui.setItem')
  assert.equal(offSet.length, 1, 'one ui.setItem clears the shown row')
  assert.deepEqual(offSet[0].args, ['credits-summary', null, { refreshSeconds: 60 }])
  const [hidden] = await plugin.emit('slot.item', slotRequest())
  assert.equal(hidden, null, 'slot.item returns null while pin is off')
  const [hiddenEn] = await plugin.emit('slot.item', slotRequest({ locale: 'en' }))
  assert.equal(hiddenEn, null)

  // While hidden, slot.item only reads the prefs key: no account, credit or network work.
  const beforeHiddenRead = plugin.calls.length
  await plugin.emit('slot.item', slotRequest())
  const hiddenCalls = plugin.calls.slice(beforeHiddenRead)
  assert.deepEqual(hiddenCalls.map((c) => c.args[0]), ['prefs'], 'only the prefs read while hidden')

  // Saving other prefs from the panel keeps the pin preference off.
  await plugin.sendFromPanel({ type: 'prefs.save', scope: 'general', prefs: { notify: true } }, (m) => m.type === 'snapshot')
  assert.equal(plugin.store.get('prefs').statusbarPin, false, 'saving other prefs keeps the pin preference')

  // Reloading the plugin (or reopening the panel) keeps the row hidden.
  const reloaded = await booted({ storage: Object.fromEntries(plugin.store) })
  const [stillHidden] = await reloaded.emit('slot.item', slotRequest())
  assert.equal(stillHidden, null, 'the pref survives a plugin reload')
  const reloadSnap = await reloaded.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(reloadSnap.data.settings.statusbarPin, false)

  // Turning the switch back on restores the row and pushes a fresh item right away.
  const beforeOn = reloaded.calls.length
  const onSnap = await reloaded.sendFromPanel(
    { type: 'statusbar.pin', enabled: true, locale: 'en' },
    (m) => m.type === 'snapshot' && m.data && m.data.settings && m.data.settings.statusbarPin === true,
  )
  assert.equal(onSnap.data.settings.statusbarPin, true)
  assert.equal(reloaded.store.get('prefs').statusbarPin, true)
  const onSet = reloaded.calls.slice(beforeOn).filter((c) => c.name === 'ui.setItem')
  assert.equal(onSet.length, 1, 're-enabling refreshes the row once')
  assert.equal(onSet[0].args[0], 'credits-summary')
  assert.equal(onSet[0].args[1].text, 'left 11521.68')
  assert.equal(onSet[0].args[1].value, 'used today 365.38')
  assert.ok(!('detail' in onSet[0].args[1]), 'pushed item has no detail')
  assert.equal(onSet[0].args[1].tone, 'success')
  assert.deepEqual(onSet[0].args[1].open, { view: 'panel' })
  assert.ok(!('refreshSeconds' in onSet[0].args[1]), 'refreshSeconds is passed in options, not inside the item')
  assert.deepEqual(onSet[0].args[2], { refreshSeconds: 60 })
  const [shown] = await reloaded.emit('slot.item', slotRequest())
  assert.equal(shown.text, '剩余 11521.68')
  assert.equal(shown.value, '今日已用 365.38')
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
  assert.equal(item.text, '剩余 1800')
  assert.equal(item.value, '今日已用 12.34')
  assertSlotShape(item, 'zh')
  assert.ok(elapsed < 150, 'slot.item took ' + elapsed + 'ms')
  const calls = plugin.calls.slice(before)
  assert.equal(calls.length, 63, 'one prefs read, one account-index read, 60 account reads and one credit-daily read')
  assert.ok(calls.every((c) => c.name === 'storage.get'))
  assert.ok(!calls.some((c) => c.name === 'storage.get' && c.args[0] === 'forward-live'), 'does not read or scrub 200 live rows when credit-daily is current')
  assert.ok(!calls.some((c) => c.name === 'storage.set' || c.name === 'ui.setItem' || String(c.name).startsWith('network.')))

  // Once the live state is in memory, the slot reads even less (no credit-daily read).
  await plugin.emit('view.data', { view: 'status', params: {} })
  const beforeWarm = plugin.calls.length
  const [warm] = await plugin.emit('slot.item', slotRequest())
  assert.equal(warm.text, '剩余 1800')
  assert.equal(warm.value, '今日已用 12.34')
  assertSlotShape(warm, 'zh')
  const warmCalls = plugin.calls.slice(beforeWarm)
  assert.equal(warmCalls.length, 62, 'one prefs read plus account-index and 60 account reads')
  assert.ok(!warmCalls.some((c) => c.name === 'storage.get' && (c.args[0] === 'credit-daily' || c.args[0] === 'forward-live')))
})
