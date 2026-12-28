import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loadPlugin, makeAccount, storageWithAccounts, apiResponse } from './helpers.mjs'
import { createFakeDocument } from './ui-dom.mjs'

const NOW = Date.parse('2026-12-26T10:00:00+08:00')
const HOUR = 3600000
const DAY = 24 * HOUR
const NEXT_MIDNIGHT = Date.parse('2026-12-27T00:00:00+08:00')
const sse = (usage) => 'data: ' + JSON.stringify({ choices: [{ delta: { content: 'OK' }, finish_reason: 'stop' }], usage }) + '\n\ndata: [DONE]\n\n'

function account(id, name, uid, site = 'workbuddy') {
  return makeAccount({ id, name, uid, site, access: 'secret-access-' + id, refresh: 'secret-refresh-' + id, credits: { total: 100, at: NOW }, expires: NOW + 30 * DAY, refreshExpiresAt: NOW + 30 * DAY, createdAt: NOW - DAY, updatedAt: NOW })
}
function upstream(handler) {
  const handles = new Map(); let seq = 0
  return {
    open: async (url, init) => { const r = await handler(url, init); const h = 'h' + (++seq); handles.set(h, r.body === undefined ? sse({ prompt_tokens: 1000000, completion_tokens: 0, total_tokens: 1000000 }) : r.body); return { status: r.status || 200, headers: r.headers || {}, handle: h } },
    read: async (handle) => { const t = handles.get(handle) || ''; handles.delete(handle); return { data: t, done: true } },
  }
}
async function boot(options = {}) {
  const opts = options
  const up = upstream(opts.handler || (() => ({ status: 200 })))
  const p = loadPlugin({
    now: opts.now === undefined ? NOW : opts.now,
    storage: { ...storageWithAccounts(opts.accounts || [account('wb_a0', '主号', 'u-0')]), ...(opts.storage || {}) },
    prefs: { registerProviders: false, routing: { mode: 'order', ...(opts.routing || {}) } },
    fetch: opts.fetch || (async () => apiResponse({})),
    open: up.open,
    read: up.read,
  })
  await p.settle()
  return p
}
const chat = (id, model) => ({ id: 'q-' + id, method: 'POST', path: '/v1/cn/chat/completions', body: JSON.stringify({ model: model || 'deepseek-v4.1-flash', messages: [{ role: 'user', content: 'q ' + id }] }) })
const snapOf = async (p) => (await p.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')).data
const limitOf = (snap, id) => snap.accounts.find((a) => a.id === id).modelLimits.find((l) => l.model === 'deepseek-v4.1-flash')

test('quota usage persists across live-row trimming: 250 calls, live trimmed to 50, used keeps the full total', async () => {
  const acc = account('wb_a0', '主号', 'u-0')
  // Legacy install: 250 calls today recorded only in the retained live rows (200 of them stored).
  const rows = Array.from({ length: 250 }, (_, i) => ({ id: 'r' + i, state: 'done', startedAt: NOW - (250 - i) * 1000, endedAt: NOW - (250 - i) * 1000 + 500, durationMs: 500, site: 'workbuddy', model: 'deepseek-v4.1-flash', accountId: acc.id, accountName: acc.name, uidTail: 'u-0', usage: { prompt_tokens: 800000, completion_tokens: 0, total_tokens: 800000 } }))
  const p = await boot({ accounts: [acc], storage: { 'forward-live': rows.slice(0, 200), prefs: { registerProviders: false, liveLimit: 200 } } })
  await p.settle()
  // The snapshot seeds `quota-usage` once from the stored live rows (the old display lost anything trimmed).
  await snapOf(p)
  const seeded = p.store.get('quota-usage')
  assert.ok(seeded && Object.keys(seeded.buckets).length === 1)
  const first = Object.values(seeded.buckets)[0]
  assert.equal(first.tokens, 200 * 800000)
  assert.equal(first.calls, 200)
  // 5 more calls with a small retention (live rows trimmed to 50): the persistent store keeps counting.
  const up = upstream(() => ({ status: 200, body: sse({ prompt_tokens: 1000000, completion_tokens: 0, total_tokens: 1000000 }) }))
  const q = loadPlugin({
    now: NOW, storage: { ...Object.fromEntries(p.store), prefs: { registerProviders: false, routing: { mode: 'order' }, liveLimit: 50 } },
    fetch: async () => apiResponse({}), open: up.open, read: up.read,
  })
  await q.settle()
  for (let i = 0; i < 5; i++) await q.emit('network.request', chat(i))
  await q.waitFor(() => q.store.get('quota-usage') && Object.values(q.store.get('quota-usage').buckets)[0].calls === 205)
  await new Promise((r) => setTimeout(r, 30))
  const live = q.store.get('forward-live')
  assert.ok(live.length <= 50, 'live rows are trimmed to the retention limit: ' + live.length)
  const bucket = Object.values(q.store.get('quota-usage').buckets)[0]
  assert.equal(bucket.calls, 205, 'persistent usage keeps counting beyond the trimmed live rows')
  assert.equal(bucket.tokens, 160000000 + 5 * 1000000)
  const snap = await snapOf(q)
  const lim = limitOf(snap, 'wb_a0')
  assert.equal(lim.used, 165000000)
  assert.equal(lim.calls, 205)
  assert.equal(lim.estimated, true)
  assert.equal(lim.usedSource, 'local')
  assert.equal(lim.percent, 82.5)
})

test('window reset clears the old bucket: next Beijing day starts from zero', async () => {
  const acc = account('wb_a0', '主号', 'u-0')
  const p = await boot({ accounts: [acc], storage: { 'forward-live': [{ id: 'r0', state: 'done', startedAt: NOW - 1000, site: 'workbuddy', model: 'deepseek-v4.1-flash', accountId: acc.id, accountName: acc.name, usage: { prompt_tokens: 50000000, total_tokens: 50000000 } }] } })
  let snap = await snapOf(p)
  assert.equal(limitOf(snap, 'wb_a0').used, 50000000)
  p.clock.now = NEXT_MIDNIGHT + 1000
  snap = await snapOf(p)
  const lim = limitOf(snap, 'wb_a0')
  assert.equal(lim, undefined, 'a reset window with no new usage has no limited-model row')
  assert.deepEqual(p.store.get('quota-usage').buckets, {}, 'the reset bucket is dropped from storage')
})

test('manual balance refresh does NOT clear quota usage: only a window reset does', async () => {
  const acc = account('wb_a0', '主号', 'u-0')
  const p = await boot({
    accounts: [acc],
    storage: { 'forward-live': [{ id: 'r0', state: 'done', startedAt: NOW - 1000, site: 'workbuddy', model: 'deepseek-v4.1-flash', accountId: acc.id, accountName: acc.name, usage: { prompt_tokens: 50000000, total_tokens: 50000000 } }] },
    fetch: async (url) => {
      if (new URL(url).pathname.includes('/billing/meter/get-user-resource')) return apiResponse({ Response: { Data: { Accounts: [{ PackageName: '赠送', CapacityUnit: 'credit', CapacityRemainPrecise: 88, CycleEndTime: '2099-01-01 00:00:00' }] } } })
      return apiResponse({})
    },
  })
  await snapOf(p)
  const before = p.store.get('quota-usage')
  assert.ok(Object.values(before.buckets)[0].tokens === 50000000)
  await p.sendFromPanel({ type: 'account.refresh', id: 'wb_a0' }, (m) => m.type === 'snapshot')
  await p.settle()
  assert.equal(p.store.get('account:wb_a0').credits.total, 88, 'balance refreshed from upstream')
  const after = p.store.get('quota-usage')
  assert.deepEqual(after, before, 'manual refresh keeps the persisted quota usage untouched')
  const snap = await snapOf(p)
  assert.equal(limitOf(snap, 'wb_a0').used, 50000000)
  // Batch refresh as well.
  await p.sendFromPanel({ type: 'refresh.run' }, (m) => m.type === 'job.started')
  await p.waitFor(() => { const j = p.store.get('job'); return j && j.kind === 'refresh' && j.state !== 'running' && j.finishedAt })
  assert.deepEqual(p.store.get('quota-usage'), before, 'batch refresh also keeps the persisted quota usage')
})

test('upstream model-quota below the local count shows full (100%) and still blocks; local usage stays available to the reserve', async () => {
  const acc = account('wb_a0', '主号', 'u-0')
  const until = NOW + 3 * HOUR
  const dayStart = NEXT_MIDNIGHT - DAY
  // Local persisted usage: 1M tokens (0.5%); upstream sends 6004 with a 13:00 reset.
  const storage = {
    'quota-usage': { buckets: { ['wb_a0|deepseek-v4.1-flash|' + dayStart + '|' + NEXT_MIDNIGHT]: { tokens: 1000000, calls: 2, at: NOW - 1000 } } },
  }
  const p = await boot({ accounts: [acc], storage, handler: () => ({ status: 429, body: JSON.stringify({ code: 6004, msg: 'usage will reset at 2026-12-26 13:00:00 UTC+8' }) }) })
  const [ans] = await p.emit('network.request', chat('u'))
  assert.equal(ans.status, 429, 'all accounts upstream-limited')
  const blocks = p.store.get('routing-state').blocks
  assert.equal(blocks['wb_a0|deepseek-v4.1-flash'].reason, 'model-quota')
  assert.equal(blocks['wb_a0|deepseek-v4.1-flash'].until, until)
  const snap = await snapOf(p)
  const lim = limitOf(snap, 'wb_a0')
  assert.equal(lim.used, 200000000, 'shown as full when upstream limited')
  assert.equal(lim.percent, 100)
  assert.equal(lim.upstreamLimited, true)
  assert.equal(lim.blocked, true)
  assert.equal(lim.blockReason, 'model-quota')
  assert.equal(lim.calls, 2, 'real call count is kept')
  assert.equal(lim.usedSource, 'local')
  // Afterwards the account is not routed for this model; sibling models still route.
  const hits = []
  const q = await boot({ accounts: [acc], storage: { ...Object.fromEntries(p.store), 'quota-usage': p.store.get('quota-usage') }, handler: (url, init) => { hits.push(JSON.parse(init.body || '{}').model); return { status: 200 } } })
  await q.emit('network.request', chat('blocked'))
  assert.equal(hits.length, 0, 'model-quota block holds')
  await q.emit('network.request', chat('sibling', 'glm-5.3'))
  assert.deepEqual(hits, ['glm-5.3'])
})

test('local 95% reserve still triggers from the persistent store and survives restart; reset clears it', async () => {
  const acc = account('wb_a0', '主号', 'u-0')
  const rows = [{ id: 'r0', state: 'done', startedAt: NOW - 1000, site: 'workbuddy', model: 'deepseek-v4.1-flash', accountId: acc.id, accountName: acc.name, usage: { prompt_tokens: 190000000, total_tokens: 190000000 } }]
  const p = await boot({ accounts: [acc], storage: { 'forward-live': rows }, handler: () => ({ status: 200 }) })
  await p.emit('network.request', chat('reserve'))
  const block = p.store.get('routing-state').blocks['wb_a0|deepseek-v4.1-flash']
  assert.equal(block.reason, 'model-quota-reserve')
  assert.equal(block.until, NEXT_MIDNIGHT)
  await p.waitFor(() => p.store.get('quota-usage'))
  const snap = await snapOf(p)
  const lim = limitOf(snap, 'wb_a0')
  assert.equal(lim.used, 190000000)
  assert.equal(lim.usedSource, 'local')
  assert.equal(lim.blockReason, 'model-quota-reserve')
  assert.equal(lim.blocked, true)
  assert.notEqual(lim.upstreamLimited, true)
  // Restart the next morning: the persisted reserve block and usage still hold.
  const saved = Object.fromEntries(p.store)
  const q = await boot({ accounts: [acc], storage: saved, now: NOW + HOUR, handler: () => ({ status: 200 }) })
  const [afterRestart] = await q.emit('network.request', chat('restart'))
  assert.equal(afterRestart.status, 429, 'reserve still rests the model after restart')
  // Next Beijing day: the reserve block expires and the old bucket is cleared.
  const r = await boot({ accounts: [acc], storage: Object.fromEntries(q.store), now: NEXT_MIDNIGHT + 1000, handler: () => ({ status: 200 }) })
  const [ans] = await r.emit('network.request', chat('next-day'))
  assert.equal(ans.status, 200)
  assert.equal(r.store.get('routing-state').blocks['wb_a0|deepseek-v4.1-flash'], undefined)
  await r.waitFor(() => r.store.get('quota-usage') && Object.keys(r.store.get('quota-usage').buckets).length === 1 && !Object.keys(r.store.get('quota-usage').buckets)[0].includes('1798214400000'))
  const keptKey = Object.keys(r.store.get('quota-usage').buckets)[0]
  assert.ok(keptKey.startsWith('wb_a0|deepseek-v4.1-flash|'), 'the new day has its own fresh bucket (old day dropped)')
  assert.equal(Object.values(r.store.get('quota-usage').buckets)[0].calls, 1, 'only the new call is counted')
})

test('failed and cancelled calls do not count; a call is counted once regardless of live-row and persistent accounting', async () => {
  const acc = account('wb_a0', '主号', 'u-0')
  const p = await boot({
    accounts: [acc],
    handler: (url, init) => ({ status: 200, body: sse({ prompt_tokens: 2000000, completion_tokens: 1000000, total_tokens: 3000000 }) }),
  })
  await p.emit('network.request', chat('ok1'))
  await p.waitFor(() => p.store.get('quota-usage') && Object.values(p.store.get('quota-usage').buckets)[0])
  assert.equal(Object.values(p.store.get('quota-usage').buckets)[0].tokens, 3000000)
  assert.equal(Object.values(p.store.get('quota-usage').buckets)[0].calls, 1)
  // A failed upstream (429 not quota) is not counted.
  const f = await boot({ accounts: [acc], handler: () => ({ status: 500, body: '{"message":"boom"}' }) })
  await f.emit('network.request', chat('fail'))
  await f.settle()
  assert.equal(Object.values(f.store.get('quota-usage').buckets || {}).length, 0)
  // The snapshot reads the persistent store only: the single row is not added again.
  const snap = await snapOf(p)
  const lim = limitOf(snap, 'wb_a0')
  assert.equal(lim.used, 3000000)
  assert.equal(lim.calls, 1)
})

test('storage stays bounded: old reset buckets are dropped and at most 48 buckets are kept', async () => {
  const acc = account('wb_a0', '主号', 'u-0')
  const d = (day) => Date.parse('2026-12-' + day + 'T00:00:00+08:00')
  const buckets = {}
  // 60 buckets with varied reset instants; the newest survive.
  for (let i = 0; i < 60; i++) {
    const start = d('01') + i * DAY
    buckets['wb_a0|deepseek-v4.1-flash|' + start + '|' + (start + DAY)] = { tokens: 1000 + i, calls: 1, at: start + HOUR }
  }
  // One bucket for today's window so the snapshot keeps the row.
  buckets['wb_a0|deepseek-v4.1-flash|' + (NEXT_MIDNIGHT - DAY) + '|' + NEXT_MIDNIGHT] = { tokens: 5000, calls: 2, at: NOW - HOUR }
  const p = await boot({ accounts: [acc], storage: { 'quota-usage': { buckets } }, now: d('15') })
  // A call in the current window triggers cleanup/bounding.
  p.clock.now = d('02')
  await p.emit('network.request', chat('bounded'))
  await p.waitFor(() => p.store.get('quota-usage'))
  await new Promise((r) => setTimeout(r, 30))
  const kept = p.store.get('quota-usage').buckets
  const f = await boot({ accounts: [acc], storage: { 'quota-usage': { buckets } }, now: Date.parse('2026-12-26T10:00:00+08:00') })
  await f.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  const after = f.store.get('quota-usage').buckets
  assert.ok(Object.keys(after).length <= 48, 'bounded to 48 buckets: ' + Object.keys(after).length)
  for (const k of Object.keys(after)) {
    const end = Number(k.split('|').pop())
    assert.ok(end > f.clock.now, 'only buckets whose window has not reset are kept: ' + k)
  }
  assert.ok(Object.keys(kept).length <= 48 + 1)
})

// ---- panel row shows the upstream-limited tag / full value ----------------------------

test('model limit card marks an upstream-limited window as full with the upstream tag, in zh and en', () => {
  const code = readFileSync(new URL('../sh.kettu/ui/panel.js', import.meta.url), 'utf8')
  const cut = (start, end) => { const a = code.indexOf(start), b = code.indexOf(end, a); assert.ok(a >= 0 && b > a, 'missing ' + start); return code.slice(a, b) }
  const doc = createFakeDocument()
  const body = [
    cut('const STR = {', '\nconst ICONS = {'),
    'let currentLang = "zh"; const lang = () => currentLang;',
    cut('function t(key, vars) {', 'function icon(name, size) {'),
    cut('function pad2(n) {', 'function fmtDate(ms) {'),
    cut('function trimNum(n) {', 'function modelSelSet(p) {'),
    cut('function renderModelLimits(a) {', 'function renderAccountCard(a) {'),
    '; return { renderModelLimits, setLang: (l) => { currentLang = l } }',
  ].join('\n')
  const ui = new Function('document', body)(doc)
  const textOf = (node) => { if (!node) return ''; let out = String(node._text || ''); for (const c of node.children || []) out += ' ' + textOf(c); return out.replace(/\s+/g, ' ').trim() }
  const list = [{ model: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash', quota: 200000000, used: 200000000, percent: 100, calls: 3, estimated: true, spanMs: DAY, resetAt: NOW + 3 * HOUR, resetSource: 'upstream', blocked: true, blockReason: 'model-quota', upstreamLimited: true, usedSource: 'local' }]
  const zhText = textOf(ui.renderModelLimits({ name: '主号', modelLimits: list }))
  for (const piece of ['上游限额', '已用 200M', '3 次调用', '上游额度用满']) assert.ok(zhText.includes(piece), 'zh has ' + piece + ': ' + zhText)
  ui.setLang('en')
  const enText = textOf(ui.renderModelLimits({ name: 'Main', modelLimits: list }))
  for (const piece of ['upstream limit', 'used 200M', '3 calls', 'upstream quota reached']) assert.ok(enText.includes(piece), 'en has ' + piece + ': ' + enText)
})
