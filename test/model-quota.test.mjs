import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loadCodeBuddy, makeAccount, cliDelivered, cliEnd, cliSnapshot } from './helpers.mjs'
import { createFakeDocument } from './ui-dom.mjs'

// Deterministic Beijing morning, far from the midnight boundary.
const NOW = Date.parse('2026-12-26T10:00:00+08:00')
const HOUR = 3600000
const DAY = 24 * HOUR
const NEXT_MIDNIGHT = Math.floor((NOW + 8 * HOUR) / DAY) * DAY - 8 * HOUR + DAY


function account(id, name, uid, site = 'workbuddy') {
  return makeAccount({
    id: id,
    name: name,
    uid: uid,
    site: site,
    access: 'secret-access-' + id,
    refresh: 'secret-refresh-' + id,
    expires: NOW + DAY,
    refreshExpiresAt: NOW + 30 * DAY,
    createdAt: NOW - DAY,
    updatedAt: NOW,
  })
}
const cnAccounts = () => [account('wb_a0', '主号', 'u-0'), account('wb_a1', '辅号', 'u-1')]
const aiAccounts = () => [account('wb_i0', '国际主号', 'i-0', 'workbuddy-ai'), account('wb_i1', '国际辅号', 'i-1', 'workbuddy-ai')]

async function boot(opts = {}) {
  const p = loadCodeBuddy({ now: opts.now ?? NOW, accounts: opts.accounts || cnAccounts(), storage: opts.storage,
    prefs: { routing: { mode: 'order', ...opts.routing } }, cli: { answer: opts.answer || (() => [{ text:'OK' }, cliEnd(10,2)]) },
    instrument: code => code + '\nexports.classify = wbRouteRefusal; exports.block = wbRouteBlock;' })
  await p.settle()
  return p
}

async function send(p, event) {
  const [answer] = await p.emit('network.request',event)
  if (answer.more) await cliDelivered(p, event.id)
  assert.deepEqual(p.requests, [])
  return [answer]
}

function request(id, model, path) {
  return {
    id: 'mq-' + id, from: '127.0.0.1',
    method: 'POST',
    path: path || '/v1/cn/chat/completions',
    body: JSON.stringify({ model: model || 'deepseek-v4.1-flash', messages: [{ role: 'user', content: 'quota-' + id }] }),
  }
}

function usageRow(acc, model, usage, extra = {}) {
  return Object.assign({
    id: 'row-' + Math.random().toString(36).slice(2),
    state: 'done',
    startedAt: NOW,
    endedAt: NOW + 1000,
    durationMs: 1000,
    site: acc.site,
    model: model,
    accountId: acc.id,
    accountName: acc.name,
    uidTail: String(acc.uid).slice(-6),
    usage: usage,
  }, extra)
}

const openedUid = p => p.nativeSent.filter(f => f.type === 'cliOpen').map(f => f.uid)

test('CLI quota refusal rests only that account and model and never replays', async () => {
  const hits = []
  const p = await boot({ answer: ({uid, model}) => {
    hits.push({uid,model})
    return uid === 'u-0' && model === 'deepseek-v4.1-flash' ? [{code:'quota'}] : [{text:'OK'},cliEnd()]
  } })
  const until = NEXT_MIDNIGHT
  assert.equal((await send(p, request('first')))[0].status, 429)
  assert.deepEqual(hits.map(h => h.uid), ['u-0'])
  await p.waitFor(() => p.store.get('routing-state')?.blocks?.['wb_a0|deepseek-v4.1-flash'])
  const state = p.store.get('routing-state')
  assert.equal(state.blocks['wb_a0|deepseek-v4.1-flash'].reason, 'model-quota')
  assert.equal(state.blocks['wb_a0|deepseek-v4.1-flash'].until, until)
  assert.equal(state.blocks['wb_a0|deepseek-v4.1-flash'].resetSource, 'window')
  assert.equal(state.blocks['wb_a0|*'], undefined, 'the account itself is never blocked')
  assert.equal(state.blocks['wb_a1|deepseek-v4.1-flash'], undefined)
  assert.equal(state.quotaResets['wb_a0|deepseek-v4.1-flash'], until, 'upstream reset anchor is persisted')

  // Same model again: only a1 is tried.
  hits.length = 0
  assert.equal((await send(p, request('same')))[0].status, 200)
  assert.deepEqual(hits, [{ uid: 'u-1', model: 'deepseek-v4.1-flash' }])

  // The paid alias shares the same quota window, so a0 is rested for it too.
  hits.length = 0
  assert.equal((await send(p, request('alias', 'deepseek-v4.1-flash-sg')))[0].status, 200)
  assert.deepEqual(hits, [{ uid: 'u-1', model: 'deepseek-v4.1-flash-sg' }])

  // Another model on the same account still routes to a0.
  hits.length = 0
  assert.equal((await send(p, request('sibling', 'glm-5.3')))[0].status, 200)
  assert.deepEqual(hits, [{ uid: 'u-0', model: 'glm-5.3' }])
})

test('6004 reset parsing: English, Chinese unicode escapes, nested JSON fields and unknown fallback', async () => {
  const p = await boot()
  const untilOf = (body, headers) => p.exports.classify(429, headers || {}, JSON.stringify(body)).until
  const at = (hhmm) => Date.parse('2026-12-26T' + hhmm + ':00+08:00')
  assert.equal(await untilOf({ code: 6004, msg: "usage exceeds frequency limit, but don't worry, your usage will reset at 2026-12-26 18:00:00 UTC+8, alternatively, you can switch to the other models to continue using it." }), at('18:00'))
  assert.equal(await untilOf({ code: 6004, message: 'WorkBuddy: 您的使用量已超出频率限制，将在 2026-12-26 19:30:00 UTC+8 重置' }), at('19:30'))
  // Chinese wording arrives as JSON \\uXXXX escapes in some captures.
  {
    const body = '{"code":6004,"msg":"\\u5c06\\u5728 2026-12-26 20:15:00 UTC+8 \\u91cd\\u7f6e"}'
    assert.equal(p.exports.classify(429, {}, body).until, at('20:15'))
  }
  assert.equal(await untilOf({ error: { code: 6004, message: 'quota', extra: { resetAt: Math.floor(at('21:00') / 1000) } } }), at('21:00'))
  assert.equal(await untilOf({ data: { code: 6004, reset_at: at('22:00') } }), at('22:00'))
  // No usable reset: the next Beijing daily window, ignoring a short Retry-After.
  assert.equal(await untilOf({ code: 6004, msg: 'quota' }, { 'retry-after': '5' }), NEXT_MIDNIGHT)
  assert.equal(await untilOf({ code: 6004, msg: 'quota', reset_at: '2020-01-01T00:00:00Z' }), NEXT_MIDNIGHT, 'past reset falls back instead of blocking forever')
})

test('6004 upstream reset survives restart, keeps the model rested, and restores routing when it passes', async () => {
  const until = NOW + 2 * HOUR
  const p = await boot()
  const refused = p.exports.classify(429, {}, JSON.stringify({code:6004, msg:'usage will reset at 2026-12-26 12:00:00 UTC+8'}))
  await p.exports.block(cnAccounts()[0], 'deepseek-v4.1-flash', refused)
  assert.equal(p.store.get('routing-state').blocks['wb_a0|deepseek-v4.1-flash'].until, until)
  const saved = Object.fromEntries(p.store)

  const q = await boot({ storage: saved, now: NOW + HOUR })
  const atBefore = openedUid(q).length
  assert.equal((await send(q, request('restart')))[0].status, 200)
  assert.equal(openedUid(q)[atBefore], 'u-1', 'restart before reset still rests a0 for this model')
  // Sibling model and account-level routing are unaffected.
  const sibling = (await send(q, request('restart-sibling', 'glm-5.3')))[0]
  assert.equal(sibling.status, 200)
  assert.equal(openedUid(q).at(-1), 'u-0')

  // Auto recovery at the persisted reset instant.
  q.clock.now = until + 1
  const atAfter = openedUid(q).length
  assert.equal((await send(q, request('after-reset')))[0].status, 200)
  assert.equal(openedUid(q)[atAfter], 'u-0', 'the block expired and a0 routes this model again')
  assert.equal(q.store.get('routing-state').blocks['wb_a0|deepseek-v4.1-flash'], undefined, 'expired block is cleared from storage')
})

test('95% daily reserve soft-excludes only that account × model and restores after the Beijing day resets', async () => {
  const [a0, a1] = cnAccounts()
  const rows = [usageRow(a0, 'deepseek-v4.1-flash', { prompt_tokens: 189000000, completion_tokens: 1000000, total_tokens: 190000000, cached_tokens: 150000000 })]
  const hits = []
  const p = await boot({
    accounts: [a0, a1],
    storage: { 'forward-live': rows },
    answer: ({uid,model}) => { hits.push({uid,model}); return [{text:'OK'},cliEnd()] },
  })
  const dayStart = NEXT_MIDNIGHT - DAY
  assert.equal((await send(p, request('threshold')))[0].status, 200)
  assert.deepEqual(hits, [{ uid: 'u-1', model: 'deepseek-v4.1-flash' }], 'a0 is skipped before reaching upstream at 95%')
  const block = p.store.get('routing-state').blocks['wb_a0|deepseek-v4.1-flash']
  assert.equal(block.reason, 'model-quota-reserve')
  assert.equal(block.until, NEXT_MIDNIGHT)
  assert.equal(block.windowStart, dayStart)
  assert.equal(block.resetSource, 'window')
  assert.equal(block.estimated, true)

  // Same account, different model: still routed to a0.
  hits.length = 0
  assert.equal((await send(p, request('sibling', 'glm-5.3')))[0].status, 200)
  assert.deepEqual(hits, [{ uid: 'u-0', model: 'glm-5.3' }])

  // Alias shares the reserve.
  hits.length = 0
  assert.equal((await send(p, request('alias', 'deepseek-v4.1-flash-sg')))[0].status, 200)
  assert.deepEqual(hits, [{ uid: 'u-1', model: 'deepseek-v4.1-flash-sg' }])

  // Next Beijing day: the expired reserve block is dropped, old-day rows no longer count.
  p.clock.now = NEXT_MIDNIGHT + 1000
  hits.length = 0
  assert.equal((await send(p, request('next-day')))[0].status, 200)
  assert.deepEqual(hits, [{ uid: 'u-0', model: 'deepseek-v4.1-flash' }])
  assert.equal(p.store.get('routing-state').blocks['wb_a0|deepseek-v4.1-flash'], undefined)
})

test('the 95% reserve block survives restart and auto-restores after the window resets', async () => {
  const [a0, a1] = cnAccounts()
  const rows = [usageRow(a0, 'deepseek-v4.1-flash', { prompt_tokens: 190000000, completion_tokens: 0, total_tokens: 190000000 })]
  const p = await boot({ accounts: [a0, a1], storage: { 'forward-live': rows } })
  assert.equal((await send(p, request('soft-before')))[0].status, 200)
  assert.equal(p.store.get('routing-state').blocks['wb_a0|deepseek-v4.1-flash'].reason, 'model-quota-reserve')
  const saved = Object.fromEntries(p.store)

  const q = await boot({ storage: saved, now: NOW + HOUR })
  let before = openedUid(q).length
  assert.equal((await send(q, request('soft-restart')))[0].status, 200)
  assert.equal(openedUid(q)[before], 'u-1', 'persisted reserve keeps routing the model to a1 after restart')

  q.clock.now = NEXT_MIDNIGHT + 1000
  before = openedUid(q).length
  assert.equal((await send(q, request('soft-next-day')))[0].status, 200)
  assert.equal(openedUid(q)[before], 'u-0', 'after the Beijing day reset the reserve expires and a0 is routed again')
  assert.equal(q.store.get('routing-state').blocks['wb_a0|deepseek-v4.1-flash'], undefined)
})

test('below 95% stays routable and prompt_tokens (which already includes cached_tokens) is not double-counted', async () => {
  const [a0, a1] = cnAccounts()
  // 189.9M counted = prompt 189M + completion 0.9M; adding cached_tokens again would wrongly reach 95%.
  const rows = [usageRow(a0, 'deepseek-v4.1-flash', { prompt_tokens: 189000000, completion_tokens: 900000, total_tokens: 189900000, cached_tokens: 180000000 })]
  const p = await boot({ accounts: [a0, a1], storage: { 'forward-live': rows } })
  assert.equal((await send(p, request('below')))[0].status, 200)
  assert.equal(openedUid(p).at(-1), 'u-0')
  assert.equal((p.store.get('routing-state') || {}).blocks?.['wb_a0|deepseek-v4.1-flash'], undefined)
})

test('AI build windows: deepseek 5e7/24h and kimi-k3.2-flash 25e6/5h reserve and reset', async () => {
  const [i0, i1] = aiAccounts()
  const kimiRows = [usageRow(i0, 'kimi-k3.2-flash', { prompt_tokens: 23750000, completion_tokens: 0, total_tokens: 23750000 })]
  const p = await boot({ accounts: [i0,i1], storage: { 'forward-live': kimiRows } })
  const slotEnd = Date.parse('2026-12-26T15:00:00+08:00')
  const [limit] = (await cliSnapshot(p)).accounts[0].modelLimits
  assert.equal(limit.quota, 25000000)
  assert.equal(limit.percent,95)
  assert.equal(limit.resetAt,slotEnd)
  assert.equal((await send(p, request('kimi','kimi-k3.2-flash','/v1/intl/chat/completions')))[0].status,409)
  p.clock.now = slotEnd + 1000
  assert.deepEqual((await cliSnapshot(p)).accounts[0].modelLimits, [])
  assert.equal((await send(p, request('kimi2','kimi-k3.2-flash','/v1/intl/chat/completions')))[0].status,409)
  assert.deepEqual(openedUid(p), [])
})

test('an elapsed upstream 6004 reset starts the usage window at the reset instant', async () => {
  const [a0, a1] = cnAccounts()
  const resetAt = NOW + 2 * HOUR
  const rows = [usageRow(a0, 'deepseek-v4.1-flash', { prompt_tokens: 189000000, completion_tokens: 1000000, total_tokens: 190000000 })]
  const storage = {
    'forward-live': rows,
    'routing-state': {
      blocks: { 'wb_a0|deepseek-v4.1-flash': { reason: 'model-quota', until: resetAt, at: NOW, balanceAt: 0, loginAt: 0, resetSource: 'upstream', windowStart: NOW - 22 * HOUR } },
      catalogs: {},
      speed: {},
      quotaResets: { 'wb_a0|deepseek-v4.1-flash': resetAt },
    },
  }
  const p = await boot({ accounts: [a0, a1], storage, now: resetAt - 10 * 60000 })
  assert.equal((await send(p, request('still-rested')))[0].status, 200)
  assert.equal(openedUid(p).at(-1), 'u-1', 'upstream block holds until its reset')

  p.clock.now = resetAt + 1000
  const before = openedUid(p).length
  assert.equal((await send(p, request('reset-past')))[0].status, 200)
  assert.equal(openedUid(p)[before], 'u-0', 'rows from before the upstream reset no longer trigger the reserve')
  assert.equal(p.store.get('routing-state').blocks['wb_a0|deepseek-v4.1-flash'], undefined)
})

test('account snapshot exposes limited-model rows: numbers only, estimated/local marked, hidden without data', async () => {
  const cn0 = account('wb_a0', '主号', 'u-0')
  const cn2 = account('wb_a2', '无记录', 'u-2')
  const ai0 = account('wb_i0', '国际主号', 'i-0', 'workbuddy-ai')
  const until = NOW + 2 * HOUR
  // 0.4.26: legacy installs without `quota-usage` seed the persistent store once from live rows.
  const storage = {
    'forward-live': [
      usageRow(cn0, 'deepseek-v4.1-flash', { prompt_tokens: 40000000, completion_tokens: 10000000, total_tokens: 50000000, cached_tokens: 30000000 }),
      usageRow(cn0, 'glm-5.3', { prompt_tokens: 900000, completion_tokens: 100000, total_tokens: 1000000 }),
      usageRow(ai0, 'kimi-k3.2-flash', { prompt_tokens: 4500000, completion_tokens: 500000, total_tokens: 5000000 }),
    ],
    'routing-state': {
      blocks: { 'wb_a0|deepseek-v4.1-flash': { reason: 'model-quota', until: until, at: NOW, balanceAt: 0, loginAt: 0, resetSource: 'upstream', windowStart: NOW - 22 * HOUR } },
      catalogs: {},
      speed: {},
      quotaResets: { 'wb_a0|deepseek-v4.1-flash': until },
    },
  }
  const p = await boot({ accounts: [cn0, cn2, ai0], storage })
  const snap = (await p.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')).data
  const a0 = snap.accounts.find((a) => a.id === 'wb_a0')
  const a2 = snap.accounts.find((a) => a.id === 'wb_a2')
  const ai = snap.accounts.find((a) => a.id === 'wb_i0')
  assert.equal(a0.modelLimits.length, 1, 'only models with quota data are listed (glm hidden)')
  const lim = a0.modelLimits[0]
  assert.equal(lim.model, 'deepseek-v4.1-flash')
  assert.equal(lim.quota, 200000000)
  // 0.4.26: upstream reported quota reached (model-quota block) before local usage reached the
  // quota -> shown as full (= quota, 100%) and marked upstreamLimited; calls stay the real count.
  assert.equal(lim.used, 200000000, 'upstream-limited window is shown full')
  assert.equal(lim.percent, 100)
  assert.equal(lim.estimated, true)
  assert.equal(lim.quotaSource, 'estimated')
  assert.equal(lim.usedSource, 'local')
  assert.equal(lim.calls, 1)
  assert.equal(lim.spanMs, DAY)
  assert.equal(lim.resetAt, until)
  assert.equal(lim.resetSource, 'upstream')
  assert.equal(lim.reservePercent, 5)
  assert.equal(lim.blocked, true)
  assert.equal(lim.upstreamLimited, true)
  assert.equal(lim.blockReason, 'model-quota')
  assert.deepEqual(a2.modelLimits, [])
  assert.equal(ai.modelLimits.length, 1)
  assert.equal(ai.modelLimits[0].model, 'kimi-k3.2-flash')
  assert.equal(ai.modelLimits[0].quota, 25000000)
  assert.equal(ai.modelLimits[0].used, 5000000, 'cached_tokens is part of prompt_tokens and not added twice')
  assert.equal(ai.modelLimits[0].spanMs, 5 * HOUR)
  assert.equal(ai.modelLimits[0].resetAt, Date.parse('2026-12-26T15:00:00+08:00'))
  assert.equal(ai.modelLimits[0].blocked, false)
  const text = JSON.stringify(snap)
  for (const secret of ['secret-access-', 'secret-refresh-']) assert.ok(!text.includes(secret))
  // 0.4.26: when upstream reported quota reached (block active) but local usage is below the
  // quota, the row shows a full bar (= quota, 100%) and is marked upstream-limited. The raw
  // local total stays available internally for the 95% reserve calculation.
  const up = account('wb_u0', '上游限额号', 'u-9')
  const q = await boot({
    accounts: [up],
    storage: {
      'routing-state': {
        blocks: { 'wb_u0|deepseek-v4.1-flash': { reason: 'model-quota', until: until, at: NOW, balanceAt: 0, loginAt: 0, resetSource: 'upstream', windowStart: NOW - 22 * HOUR } },
        catalogs: {}, speed: {}, quotaResets: { 'wb_u0|deepseek-v4.1-flash': until },
      },
      'quota-usage': { buckets: { ['wb_u0|deepseek-v4.1-flash|' + (Date.parse('2026-12-25T00:00:00+08:00') + 0) + '|' + until]: { tokens: 1000000, calls: 3, at: NOW - HOUR } } },
    },
  })
  const snap2 = (await q.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')).data
  const l2 = snap2.accounts[0].modelLimits[0]
  assert.equal(l2.used, 200000000, 'shown as full when upstream limited')
  assert.equal(l2.percent, 100)
  assert.equal(l2.upstreamLimited, true)
  assert.equal(l2.blockReason, 'model-quota')
  assert.equal(l2.blocked, true)
  assert.equal(l2.calls, 3)
})

test('previously recorded model aliases still pair a paid model into the same quota window', async () => {
  const ids = ['deepseek-v4.1-flash','deepseek-v4.1-flash-paid']
  const hits = []
  const p = await boot({ storage: { 'routing-state': {capAliases: {workbuddy: Object.fromEntries(ids.map(id=>[id,ids]))}} },
    answer: ({uid,model}) => { hits.push({uid,model}); return uid === 'u-0' ? [{code:'quota'}] : [{text:'OK'},cliEnd()] } })
  assert.equal((await send(p,request('paid', ids[1])))[0].status,429)
  await p.waitFor(() => p.store.get('routing-state').blocks)
  const state = p.store.get('routing-state')
  assert.deepEqual(state.capAliases.workbuddy['deepseek-v4.1-flash-paid'], ['deepseek-v4.1-flash', 'deepseek-v4.1-flash-paid'])
  assert.equal(state.blocks['wb_a0|deepseek-v4.1-flash'].reason, 'model-quota', 'alias 6004 is stored under the canonical window model')
  const before = hits.length
  assert.equal((await send(p, request('base', 'deepseek-v4.1-flash')))[0].status, 200)
  assert.deepEqual(hits.slice(before), [{ uid: 'u-1', model: 'deepseek-v4.1-flash' }], 'the base model shares the alias block')
})

// ---- panel card render (real renderModelLimits from sh.kettu/ui/panel.js) ----

function panelHelpers(lang) {
  const code = readFileSync(new URL('../sh.kettu/ui/panel.js', import.meta.url), 'utf8')
  const cut = (start, end) => {
    const a = code.indexOf(start), b = code.indexOf(end, a)
    assert.ok(a >= 0 && b > a, 'missing ' + start)
    return code.slice(a, b)
  }
  const doc = createFakeDocument()
  const body = [
    cut('const STR = {', '\nconst ICONS = {'),
    'let currentLang = ' + JSON.stringify(lang) + '; const lang = () => currentLang;',
    cut('function t(key, vars) {', 'function icon(name, size) {'),
    cut('function pad2(n) {', 'let toastTimer ='),
    cut('function trimNum(n) {', 'function modelSelSet(p) {'),
    cut('function renderModelLimits(a) {', 'function renderAccountCard(a) {'),
    '; return { renderModelLimits: renderModelLimits, setLang: (l) => { currentLang = l } }',
  ].join('\n')
  return new Function('document', body)(doc)
}
function textOf(node) {
  if (!node) return ''
  let out = String(node._text || '')
  for (const child of node.children || []) out += ' ' + textOf(child)
  return out.replace(/\s+/g, ' ').trim()
}

test('account card renders the persistent limited-model list in zh and en, hidden without data', () => {
  const zh = panelHelpers('zh')
  const list = [
    { model: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash', quota: 200000000, used: 86800574, estimated: true, spanMs: DAY, resetAt: NOW + 3 * HOUR, resetSource: 'window', blocked: true, blockReason: 'model-quota-reserve', upstreamLimited: false },
    { model: 'kimi-k3.2-flash', name: 'Kimi K3.2 Flash', quota: 25000000, used: 5000000, estimated: true, spanMs: 5 * HOUR, resetAt: NOW + 2 * HOUR, resetSource: 'upstream', blocked: false },
  ]
  const node = zh.renderModelLimits({ name: '主号', modelLimits: list })
  assert.ok(node, 'list rendered when data exists')
  assert.ok(node.classList.contains('account-model-limits'))
  const text = textOf(node)
  for (const piece of ['有限额模型', 'DeepSeek V4.1 Flash', '估算', '日额度 200M', '已用 86.8M', '重置', '已暂停路由（保留 5%）', 'Kimi K3.2 Flash', '5 小时额度 25M', '已用 5M', '上游重置']) {
    assert.ok(text.includes(piece), 'zh card text has ' + piece + ': ' + text)
  }
  assert.equal(zh.renderModelLimits({ name: '主号', modelLimits: [] }), null, 'empty list hidden')
  assert.equal(zh.renderModelLimits({ name: '主号' }), null, 'missing field hidden')

  zh.setLang('en')
  const enText = textOf(zh.renderModelLimits({ name: 'Main', modelLimits: list }))
  for (const piece of ['Limited models', 'Daily quota 200M', 'used 86.8M', 'est.', 'routing paused (5% kept)', '5h quota 25M', 'upstream reset']) {
    assert.ok(enText.includes(piece), 'en card text has ' + piece + ': ' + enText)
  }
})
