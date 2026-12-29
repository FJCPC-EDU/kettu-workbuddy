// 0.5.1: forward-live persistence must always fit Kettu's 1 MiB host-call limit
// ("The arguments are too large"), trim the oldest rows or compact oversized ones, and
// back off exponentially when a write fails instead of retrying on every forward stage.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loadPlugin, apiResponse, makeAccount, storageWithAccounts } from './helpers.mjs'

const HOST_CALL_LIMIT = 1000000 // simulated host cap: JSON of one kettu.call's args
const STORE_BUDGET = 900000
const sse = 'data: ' + JSON.stringify({ choices: [{ delta: { content: 'OK' }, finish_reason: 'stop' }], usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15, credits_used: 0.25 } }) + '\n\ndata: [DONE]\n\n'
const chat = { id: 'req-1', method: 'POST', path: '/v1/cn/chat/completions', body: JSON.stringify({ model: 'model', messages: [{ role: 'user', content: 'hi' }], stream: true }) }
const bytes = (value) => Buffer.byteLength(JSON.stringify(value), 'utf8')

/** A persisted-row-shaped record like the ones a real install had (~1.3 KB each). */
function liveRow(i, now, extra = {}) {
  return Object.assign({
    id: 'r-' + i,
    state: 'done',
    stage: 'complete',
    startedAt: now - i * 1000,
    endedAt: now - i * 1000 + 500,
    durationMs: 500,
    model: 'deepseek-v4.1-flash',
    requestedModel: 'workbuddy:deepseek-v4.1-flash',
    site: 'workbuddy',
    accountId: 'wb_acc1',
    accountName: '测试账号',
    uidTail: 'u-1001',
    path: '/v1/cn/chat/completions',
    status: 200,
    messages: 120,
    tools: 12,
    maxTokens: 8192,
    stream: true,
    usage: { prompt_tokens: 100000, completion_tokens: 500, total_tokens: 100500, cached_tokens: 50000 },
    cacheObserved: true,
    credits: 1.5,
    creditSource: 'upstream',
    kind: 'chat',
    source: 'http',
    error: '',
    routing: {
      mode: 'smart', reason: 'smart', note: '', candidates: 6,
      skips: [
        { account: 'fixture-account-a', reason: 'model-quota', until: now + 3600000 },
        { account: 'fixture-account-b', reason: 'balance-exhausted', until: 0 },
        { account: 'fixture-account-x', reason: 'model-quota-reserve', until: now + 3600000 },
      ],
      attempts: [{ account: '测试账号', reason: 'accepted', status: 200, durationMs: 1982, until: 0 }],
    },
    context: { system: 9000, tools: 4000, toolResults: 80000, conversation: 3000, total: 96000, estimated: true, messageCount: 120, toolCount: 12 },
  }, extra)
}

async function boot(opts = {}) {
  const p = loadPlugin({
    storage: storageWithAccounts([makeAccount()]),
    prefs: { registerProviders: false, autoCheckin: false, ...(opts.prefs || {}) },
    fetch: async () => apiResponse({}),
    open: async () => ({ status: 200, handle: 'up' }),
    read: async () => ({ data: sse, done: true }),
    ...opts,
  })
  const orig = p.kettu.call
  const stat = { limit: HOST_CALL_LIMIT, fail: null, forwardSets: 0, forwardFails: 0, forwardOk: 0, maxForwardArgs: 0, attempts: [] }
  p.kettu.call = async (name, ...args) => {
    if (name === 'storage.set') {
      const json = JSON.stringify(args)
      if (args[0] === 'forward-live') {
        stat.forwardSets++
        stat.maxForwardArgs = Math.max(stat.maxForwardArgs, json.length)
      }
      if (json.length > stat.limit) {
        if (args[0] === 'forward-live') { stat.forwardFails++; stat.attempts.push(p.clock.now) }
        throw new Error('The arguments are too large')
      }
      if (args[0] === 'forward-live' && stat.fail) {
        stat.forwardFails++
        stat.attempts.push(p.clock.now)
        throw new Error(stat.fail)
      }
      const out = await orig(name, ...args)
      if (args[0] === 'forward-live') stat.forwardOk++
      return out
    }
    return orig(name, ...args)
  }
  await p.settle()
  return { p, stat }
}

test('2000 large live rows: forward-live is trimmed under 900 KB before write, newest rows kept, oldest dropped, host limit never hit', async () => {
  const now = Date.now()
  const saved = Array.from({ length: 2000 }, (_, i) => liveRow(i, now))
  const rawBytes = bytes(saved)
  assert.ok(rawBytes > 2_000_000, 'precondition: the 2000-row value is far above the host limit (' + rawBytes + ')')
  const { p, stat } = await boot({ storage: { ...storageWithAccounts([makeAccount()]), 'forward-live': saved }, prefs: { registerProviders: false, autoCheckin: false, liveLimit: 2000 }, now })
  const [answer] = await p.emit('network.request', chat)
  assert.equal(answer.status, 200, 'the forward itself succeeds')
  await p.waitFor(() => {
    const list = p.store.get('forward-live')
    return list && list[0] && list[0].id !== 'r-0' && list[0].state === 'done'
  }, 3000)
  const stored = p.store.get('forward-live')
  assert.equal(stat.forwardFails, 0, 'no oversized write was attempted')
  assert.ok(!p.logs.some((l) => l.includes('too large')), 'no too-large error was logged')
  assert.ok(stat.maxForwardArgs <= HOST_CALL_LIMIT, 'every storage.set call stayed under the host cap: ' + stat.maxForwardArgs)
  assert.ok(bytes(stored) <= STORE_BUDGET, 'persisted value fits the 900 KB budget: ' + bytes(stored))
  assert.ok(stored.length < 2000 && stored.length > 500, 'oldest rows were dropped to fit: ' + stored.length)
  // Newest first: the finished request, then the newest saved rows in order; the oldest are gone.
  assert.match(String(stored[0].id), /^live-/)
  assert.equal(stored[1].id, 'r-0')
  for (let i = 2; i < stored.length; i++) assert.equal(stored[i].id, 'r-' + (i - 1), 'kept rows are a contiguous newest-first prefix at ' + i)
  const oldestKept = stored[stored.length - 1].id
  assert.ok(!['r-1998', 'r-1999'].includes(oldestKept), 'the oldest rows were dropped')
  // The live page message fits the same host limit.
  const poll = await p.sendFromPanel({ type: 'live.poll' }, (m) => m.type === 'live')
  assert.equal(poll.liveLimit, 2000)
  assert.ok(JSON.stringify(poll).length <= HOST_CALL_LIMIT, 'live.poll reply fits the host limit: ' + JSON.stringify(poll).length)
  assert.ok(poll.rows.length > 0 && poll.rows.length < 2000, 'page rows are trimmed to the same budget: ' + poll.rows.length)
  // The newest finished row is complete; routing trace of kept normal rows is intact.
  assert.equal(stored[0].model, 'model')
  assert.equal(stored[0].credits, 0.25)
  assert.equal(stored[1].routing.skips.length, 3)
})

test('a single oversized row is compacted instead of crowding out the rest', async () => {
  const now = Date.now()
  const long = 'x'.repeat(95)
  const big = liveRow(0, now, {
    id: 'big',
    routing: {
      mode: 'smart', reason: 'smart', note: '', candidates: 30,
      skips: Array.from({ length: 30 }, (_, k) => ({ account: long + k, reason: long, until: now + 3600000 })),
      attempts: Array.from({ length: 30 }, (_, k) => ({ account: long + k, reason: long, status: 429, durationMs: 1500, until: now + 3600000 })),
    },
  })
  const small = liveRow(1, now, { id: 'small' })
  const saved = [big, small]
  assert.ok(bytes([big]) > 9000, 'precondition: one row alone is over the per-row cap')
  const { p } = await boot({ storage: { ...storageWithAccounts([makeAccount()]), 'forward-live': saved }, prefs: { registerProviders: false, autoCheckin: false }, now })
  const [answer] = await p.emit('network.request', chat)
  assert.equal(answer.status, 200)
  await p.waitFor(() => {
    const list = p.store.get('forward-live')
    return list && list[0] && list[0].id !== 'big' && list[0].state === 'done'
  }, 3000)
  const stored = p.store.get('forward-live')
  const keptBig = stored.find((r) => r.id === 'big')
  const keptSmall = stored.find((r) => r.id === 'small')
  assert.ok(keptBig && keptSmall, 'both the compacted row and the normal row are kept')
  assert.ok(bytes(keptBig) <= 8000, 'oversized row was compacted under the per-row cap: ' + bytes(keptBig))
  assert.ok(keptBig.routing.skips.length <= 5 && keptBig.routing.attempts.length <= 5, 'routing trace trimmed on the oversized row')
  assert.equal(keptBig.routing.mode, 'smart')
  assert.equal(keptBig.state, 'done')
  assert.equal(keptBig.startedAt, big.startedAt)
  assert.deepEqual(keptSmall, small, 'a normal row is persisted unchanged')
})

test('normal small live data is written unchanged', async () => {
  const now = Date.now()
  const { p, stat } = await boot({ prefs: { registerProviders: false, autoCheckin: false }, now })
  const [answer] = await p.emit('network.request', chat)
  assert.equal(answer.status, 200)
  await p.waitFor(() => p.store.get('forward-live')?.[0]?.state === 'done', 3000)
  const stored = p.store.get('forward-live')
  assert.equal(stored.length, 1)
  const r = stored[0]
  assert.equal(r.state, 'done')
  assert.equal(r.stage, 'complete')
  assert.equal(r.model, 'model')
  assert.equal(r.requestedModel, 'model')
  assert.equal(r.site, 'workbuddy')
  assert.equal(r.status, 200)
  assert.equal(r.source, 'http')
  assert.equal(r.path, '/v1/cn/chat/completions')
  assert.equal(r.stream, true)
  assert.deepEqual(r.usage, { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 })
  assert.equal(r.credits, 0.25)
  assert.equal(r.creditSource, 'upstream')
  assert.equal(typeof r.startedAt, 'number')
  assert.equal(typeof r.endedAt, 'number')
  assert.equal(typeof r.tEndMs, 'number')
  assert.equal(stat.forwardFails, 0)
})

test('liveLimit still applies and the trimmed write stays under the storage budget', async () => {
  const now = Date.now()
  // 800 rows (~903 KB): a value the host accepts (< 1 MiB) but above the 900 KB budget.
  const saved = Array.from({ length: 800 }, (_, i) => liveRow(i, now))
  assert.ok(bytes(saved) > STORE_BUDGET && bytes(saved) < 1024 * 1024, 'precondition: seeded value is between 900 KB and 1 MiB: ' + bytes(saved))
  const { p, stat } = await boot({ storage: { ...storageWithAccounts([makeAccount()]), 'forward-live': saved }, prefs: { registerProviders: false, autoCheckin: false }, now })
  const first = await p.sendFromPanel({ type: 'live.poll' }, (m) => m.type === 'live')
  assert.equal(first.liveLimit, 200)
  assert.equal(first.rows.length, 200, 'default liveLimit 200 still applies to the page')
  // The next write slices to the visible rows (default liveLimit 200) and stays under budget.
  await p.emit('network.request', chat)
  await p.waitFor(() => {
    const list = p.store.get('forward-live')
    return list && list[0] && String(list[0].id).startsWith('live-') && list[0].state === 'done'
  }, 3000)
  let stored = p.store.get('forward-live')
  assert.ok(bytes(stored) <= STORE_BUDGET, 'written value is under the budget: ' + bytes(stored))
  assert.equal(stored.length, 200, 'page still gets liveLimit 200 rows')
  assert.equal(stored[1].id, 'r-0')
  assert.equal(stat.forwardFails, 0)
  // Raising the limit to everything in memory (801 rows, ~903 KB): the write is trimmed to the budget.
  const up = await p.sendFromPanel({ type: 'live.limit', limit: 800 }, (m) => m.type === 'live' && m.liveLimit === 800)
  assert.equal(up.liveLimit, 800)
  assert.equal(p.store.get('prefs').liveLimit, 800)
  stored = p.store.get('forward-live')
  assert.ok(bytes(stored) <= STORE_BUDGET, 'stored value under the budget: ' + bytes(stored))
  assert.ok(stored.length <= 800 && stored.length > 700, 'oldest rows dropped to fit the budget: ' + stored.length)
  assert.equal(stored[1].id, 'r-0')
  assert.ok(up.rows.length <= 800 && up.rows.length > 700, 'live.limit reply rows fit the page budget: ' + up.rows.length)
  // Lowering the limit trims at once (a small enough limit is written exactly).
  const down = await p.sendFromPanel({ type: 'live.limit', limit: 50 }, (m) => m.type === 'live' && m.liveLimit === 50)
  assert.equal(down.rows.length, 50)
  assert.equal(p.store.get('forward-live').length, 50)
  assert.equal(p.store.get('forward-live')[1].id, 'r-0')
})

test('a failing forward-live write backs off exponentially across forward stages and resets after success', async () => {
  const now = Date.now()
  const { p, stat } = await boot({ prefs: { registerProviders: false, autoCheckin: false }, now })
  stat.fail = 'The arguments are too large'
  const first = await p.emit('network.request', chat)
  assert.equal(first[0].status, 200, 'persistence failure never breaks the answer')
  await p.waitFor(() => p.finishes.length)
  await p.settle()
  await new Promise((resolve) => setTimeout(resolve, 30)) // let compressed 60 ms stage timers fire
  assert.equal(stat.forwardFails, 1, 'one failed write, not one per stage/timer')
  assert.equal(stat.forwardOk, 0)
  assert.equal(p.logs.filter((l) => l.includes('forward-live failed')).length, 1)
  assert.equal(p.store.get('forward-live'), undefined, 'nothing was stored while failing')

  // Backoff tier 2: after 5 s the next request tries once more; before 10 s it does not try again.
  p.clock.now = now + 5001
  await p.emit('network.request', chat)
  await p.settle()
  assert.equal(stat.forwardFails, 2, 'retried after the first backoff')
  assert.equal(stat.attempts[1] - stat.attempts[0], 5001)
  p.clock.now = now + 5001 + 6000 // 6 s later: still inside the 10 s backoff
  await p.emit('network.request', chat)
  await p.settle()
  assert.equal(stat.forwardFails, 2, 'no retry inside the 10 s backoff')

  // Backoff tier 3: after 10 s another attempt; the wait doubles again to 20 s.
  p.clock.now = now + 5001 + 10001
  await p.emit('network.request', chat)
  await p.settle()
  assert.equal(stat.forwardFails, 3)
  p.clock.now = now + 5001 + 10001 + 15000 // 15 s later: inside the 20 s backoff
  await p.emit('network.request', chat)
  await p.settle()
  assert.equal(stat.forwardFails, 3, 'no retry inside the 20 s backoff')

  // A successful write clears the backoff: the next stage writes immediately again.
  stat.fail = null
  p.clock.now = now + 5001 + 10001 + 20001
  await p.emit('network.request', chat)
  await p.waitFor(() => p.store.get('forward-live')?.[0]?.state === 'done' && p.store.get('forward-live').length >= 1, 3000)
  assert.equal(stat.forwardFails, 3)
  const okBefore = stat.forwardOk
  p.clock.now += 100
  await p.emit('network.request', chat)
  await p.settle()
  await p.waitFor(() => stat.forwardOk > okBefore && p.store.get('forward-live').filter((r) => r.state === 'done').length >= 2, 3000)
  assert.ok(p.logs.filter((l) => l.includes('forward-live failed')).length <= 3, 'failures were logged at most once per backoff attempt')
  // Clear works even inside a backoff (forced write of an empty list; the host refuses
  // only growing values in this mock).
  stat.fail = 'disk full'
  p.clock.now += 100
  await p.emit('network.request', chat)
  await p.settle()
  const failedBeforeClear = stat.forwardFails
  stat.fail = ''
  await p.sendFromPanel({ type: 'live.clear' })
  assert.deepEqual(p.store.get('forward-live'), [], 'live.clear writes [] despite the backoff')
  assert.equal(stat.forwardFails, failedBeforeClear, 'live.clear is a single forced write, not a retry')
})

test('0.5.11 manifest version and about limits', async () => {
  const { readFileSync } = await import('node:fs')
  const manifest = JSON.parse(readFileSync(new URL('../plugin.json', import.meta.url), 'utf8'))
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(manifest.version, '0.5.11')
  assert.equal(pkg.version, '0.5.11')
  for (const locale of ['zh-CN', 'en']) {
    assert.ok(manifest.locales[locale].about.length <= 4000, locale + ' about length ' + manifest.locales[locale].about.length)
  }
  const raw = readFileSync(new URL('../sh.kettu/main.js', import.meta.url), 'utf8')
  assert.ok(raw.includes("const WB_VERSION = '0.5.11'"))
})


test('W21 2,000 rows and eight accounts: only changed rows are redacted/sized and bursts coalesce', async (t) => {
  const now = Date.parse('2026-12-27T13:00:00+08:00')
  const accounts = Array.from({ length: 8 }, (_, i) => makeAccount({ id: 'fixture-' + i, access: 'fixture-session-' + i + '-not-a-real-credential', refresh: 'fixture-renew-' + i + '-not-a-real-credential' }))
  const newKey = 'fixture-rotated-access-key-for-tests'
  const stages = 100
  const baseline = process.env.WB_LIVE_BENCH_BASELINE ? readFileSync(process.env.WB_LIVE_BENCH_BASELINE, 'utf8') : null
  const run = async (before) => {
    const p = loadPlugin({ now, prefs: { registerProviders: false, liveLimit: 2000 }, storage: {
      ...storageWithAccounts(accounts),
      'forward-live': Array.from({ length: 2000 }, (_, i) => liveRow(i, now, { accountId: accounts[i % 8].id, error: i === 8 ? newKey : accounts[i % 8].refresh })),
    }, instrument: (current) => `const perf = { scrubbed: 0, sized: 0 };
` + (before || current)
      .replace('function wbLiveSafe(row, accounts) {', 'function wbLiveSafe(row, accounts) { perf.scrubbed++;')
      .replace('function wbLiveJsonBytes(value) {', 'function wbLiveJsonBytes(value) { perf.sized++;')
      + '\nexports.perf = { perf, wbLivePublic, wbLiveStart, wbLiveUpdate, wbLivePageRows };' })
    await p.settle()
    const api = p.exports.perf
    assert.equal((await api.wbLivePublic()).length, 2000)
    const row = api.wbLiveStart({ path: '/v1/chat/completions' })
    await api.wbLivePublic()
    await p.settle()
    api.perf.scrubbed = 0
    api.perf.sized = 0
    const pushes = p.posted.length
    const start = performance.now()
    for (let i = 0; i < stages; i++) api.wbLiveUpdate(row, { stage: 'response', elapsed: i }, accounts[i % 8])
    for (let i = 0; i < 10; i++) api.wbLivePageRows(await api.wbLivePublic())
    await p.settle()
    const counts = { ...api.perf, broadcasts: p.posted.slice(pushes).filter((m) => !m.to && m.message.type === 'live').length, elapsedMs: Math.round(performance.now() - start) }
    if (!before) {
      assert.ok(counts.scrubbed <= stages + 10, JSON.stringify(counts))
      assert.ok(counts.sized <= 2000 + stages, JSON.stringify(counts))
      assert.ok(counts.broadcasts < 10, JSON.stringify(counts))
      const rotated = accounts.map((a, i) => i ? a : { ...a, access: newKey })
      const visible = await api.wbLivePublic(undefined, rotated)
      assert.equal(visible.find((r) => r.id === 'r-8').error, '[token]', 'new credential invalidates cached redaction and sizing')
      assert.ok(!JSON.stringify(api.wbLivePageRows(visible)).includes(newKey))
    }
    return counts
  }
  const after = await run(null)
  t.diagnostic('current: ' + JSON.stringify(after))
  if (baseline) t.diagnostic('baseline: ' + JSON.stringify(await run(baseline)))
})
