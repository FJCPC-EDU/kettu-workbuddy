import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loadPlugin, makeAccount, storageWithAccounts } from './helpers.mjs'

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8')
const bjDay = () => new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10)

test('the live usage pane is a dedicated custom view with a fallback; the panel is reachable from Search', () => {
  const manifest = JSON.parse(read('plugin.json'))
  const ext = manifest.extensions['sh.kettu']
  const panel = ext.views.find((v) => v.id === 'panel')
  const pane = ext.views.find((v) => v.id === 'live-usage')
  assert.ok(panel && pane)
  assert.equal(panel.pane, true)
  assert.equal(pane.pane, true)
  assert.equal(pane.page, undefined)
  assert.equal(pane.kind, 'custom')
  assert.equal(pane.entry, './sh.kettu/ui/live-usage.html')
  assert.notEqual(panel.entry, pane.entry)
  assert.equal(panel.fallback, 'overview')
  assert.equal(pane.fallback, 'live-usage-overview')
  const fallback = ext.views.find((v) => v.id === pane.fallback)
  assert.ok(fallback && fallback.kind === 'list' && !fallback.pane && !fallback.page)
  const sidebar = ext.slots.find((s) => s.slot === 'sidebar.page')
  assert.equal(sidebar.view, 'panel')
  // Search targets the main panel, keeping the usage pane separate.
  assert.deepEqual(ext.views.filter(v => v.pane).map(v => v.id), ['panel', 'live-usage'])
  assert.notEqual(sidebar.view, pane.id)
})

test('the live usage page is CSP-safe: DOM builders only, local relative assets, no inline handlers', () => {
  const html = read('sh.kettu/ui/live-usage.html')
  const js = read('sh.kettu/ui/live-usage.js')
  const css = read('sh.kettu/ui/live-usage.css')
  assert.ok(html.includes('href="./live-usage.css"'))
  assert.ok(html.includes('src="./live-usage.js"'))
  assert.ok(!/<script(?![^>]*\bsrc="\.\/)/i.test(html), 'no inline script')
  assert.ok(!/<style\b/i.test(html), 'no inline style block')
  assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline event handler attributes in HTML')
  // The page builds every node from DOM APIs; no HTML sinks.
  for (const banned of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'new Function', 'srcdoc', 'javascript:']) {
    assert.ok(!js.includes(banned), 'live-usage.js must not use ' + banned)
  }
  assert.ok(!/\son[a-z]+\s*=/i.test(js), 'no inline handler attribute strings')
  assert.ok(!/setAttribute\(\s*['"]style['"]/i.test(js), 'no style attributes from data')
  assert.ok(!/on\s*:\s*{\s*\w+\s*:\s*['"]/.test(js), 'no inline handler mapping')
  // No network / storage from the page: only kettu.postMessage / onMessage / onLocale / onTheme.
  for (const banned of ['fetch(', 'XMLHttpRequest', 'localStorage', 'sessionStorage', 'document.cookie', 'WebSocket']) {
    assert.ok(!js.includes(banned), 'page must not use ' + banned)
  }
  // CSS uses only theme tokens (no literal light-only greys for surfaces/text).
  assert.ok(css.includes('var(--bg-') && css.includes('var(--text-') && css.includes('var(--border-'))
  assert.ok(css.includes('var(--wb-accent)'))
  assert.ok(css.includes('@media (max-width: 340px)') && css.includes('overflow-x: hidden'))
  // Both languages are present and complete for the keys used with t('...') literals.
  const keys = new Set([...js.matchAll(/t\('([A-Za-z0-9]+)'/g)].map((m) => m[1]))
  const zhBlock = js.slice(js.indexOf('zh: {'), js.indexOf('en: {'))
  const enBlock = js.slice(js.indexOf('en: {'), js.indexOf('// Static SVG'))
  for (const key of keys) {
    assert.ok(new RegExp('\\b' + key + ':').test(zhBlock), 'zh has ' + key)
    assert.ok(new RegExp('\\b' + key + ':').test(enBlock), 'en has ' + key)
  }
  const manifest = JSON.parse(read('plugin.json'))
  for (const locale of ['zh-CN', 'en']) {
    assert.ok(manifest.locales[locale].about.includes(locale === 'zh-CN' ? '实时用量' : 'Live Usage'), 'about mentions the dedicated pane')
  }
})

test('usage.poll returns a scrubbed live summary: credits, tokens, breakdowns and rows', async () => {
  const now = Date.now()
  const day = bjDay()
  const cn = makeAccount({ id: 'wb_cn', name: '国内主号', credits: { total: 42, at: now } })
  const ai = makeAccount({ id: 'wb_ai', site: 'workbuddy-ai', name: '国际辅号', access: 'secret-ai-access-token', refresh: 'secret-ai-refresh-token' })
  const expired = makeAccount({ id: 'wb_old', name: '旧账号', expired: true })
  const liveRows = [
    { id: 'r-run', startedAt: now - 1200, state: 'running', stage: 'response', model: 'glm-5.3-flash', requestedModel: 'workbuddy:glm-5.3-flash', site: 'workbuddy', accountName: '国内主号', status: 200, usage: {} },
    { id: 'r-done1', startedAt: now - 9000, endedAt: now - 4000, durationMs: 5000, state: 'done', stage: 'complete', model: 'glm-5.3', requestedModel: 'workbuddy:glm-5.3', site: 'workbuddy', accountName: '国内主号', status: 200, usage: { prompt_tokens: 1000, completion_tokens: 200, total_tokens: 1200, cached_tokens: 600 }, credits: 0.4, creditSource: 'upstream' },
    { id: 'r-done2', startedAt: now - 20000, endedAt: now - 19000, durationMs: 1000, state: 'done', stage: 'complete', model: 'deepseek-v4.1-flash', requestedModel: 'workbuddy:deepseek-v4.1-flash', site: 'workbuddy', accountName: '国内主号', status: 200, usage: { prompt_tokens: 2000, completion_tokens: 300, total_tokens: 2300 }, credits: 0.25, creditSource: 'balance-delta' },
    { id: 'r-fail', startedAt: now - 30000, endedAt: now - 29500, durationMs: 500, state: 'failed', stage: 'open', model: 'glm-5.3-flash', requestedModel: 'glm-5.3-flash', site: 'workbuddy', accountName: '国际辅号', status: 429, error: 'Too many requests ' + ai.access, usage: { prompt_tokens: 99, completion_tokens: 1 } },
  ]
  // Runtime live rows are not read back from storage; send the two done rows + the failure
  // through forward-live so the summary aggregates real persisted state.
  const plugin = loadPlugin({
    storage: { ...storageWithAccounts([cn, ai, expired]), 'forward-live': liveRows.slice(1), 'credit-daily': { day, total: 0.65, estimated: 0.25, count: 2, byAccount: { '国内主号': 0.65 } } },
    prefs: { routing: { mode: 'smart', accounts: { wb_ai: { enabled: false, order: 0, weight: 1, models: {} } }, manual: {} } },
  })
  await plugin.settle()
  const msg = await plugin.sendFromPanel({ type: 'usage.poll' }, (m) => m.type === 'usage')
  assert.equal(msg.version, '0.5.20')
  assert.equal(msg.day, day)
  // Accounts: one expired, one available but routing off.
  assert.equal(msg.accounts.length, 3)
  assert.equal(msg.accounts.find((a) => a.id === 'wb_ai').routingEnabled, false)
  assert.equal(msg.accounts.find((a) => a.id === 'wb_old').expired, true)
  // Daily credit total comes from credit-daily; failed/running rows are not counted.
  assert.equal(msg.creditUsage.total, 0.65)
  assert.equal(msg.creditUsage.estimated, 0.25)
  assert.equal(msg.creditUsage.count, 2)
  // Request states and token totals only include successful rows.
  assert.equal(msg.live.running, 0)
  assert.equal(msg.live.done, 2)
  assert.equal(msg.live.failed, 1)
  assert.deepEqual(msg.live.tokens, { prompt: 3000, completion: 500, cached: 600, total: 3500 })
  // Average duration covers all settled rows (done and failed), like the Live tab's KPI.
  assert.equal(msg.live.avgDurationMs, Math.round((5000 + 1000 + 500) / 3))
  assert.equal(msg.live.successRate, 66.7)
  // Breakdowns sorted by credits, then tokens.
  assert.equal(msg.byModel[0].model, 'glm-5.3')
  assert.equal(msg.byModel[0].credits, 0.4)
  assert.equal(msg.byModel[0].calls, 1)
  assert.equal(msg.byModel[0].tokens, 1200)
  assert.equal(msg.byModel[1].model, 'deepseek-v4.1-flash')
  assert.equal(msg.byAccount[0].account, '国内主号')
  assert.equal(msg.byAccount[0].credits, 0.65)
  assert.equal(msg.byAccount[0].ok, 2)
  assert.equal(msg.byAccount[1].account, '国际辅号')
  assert.equal(msg.byAccount[1].failed, 1)
  assert.equal(msg.byAccount[1].credits, 0)
  // Rows are the same scrubbed live rows; no token ever reaches the page.
  assert.equal(msg.rows.length, 3)
  assert.ok(!JSON.stringify(msg).includes('secret-ai-access-token'))
  assert.ok(!JSON.stringify(msg).includes('secret-ai-refresh-token'))
  assert.ok(!JSON.stringify(msg).includes(cn.access))
  assert.ok(!msg.rows.some((r) => 'access' in r || 'refresh' in r))
})

test('usage.poll derives hourly buckets for today (Beijing hours) from real live rows', async () => {
  const day = bjDay()
  const dayStart = Date.parse(day + 'T00:00:00+08:00')
  const liveRows = [
    { id: 'h9-ok', startedAt: dayStart + 9 * 3600000 + 5 * 60000, endedAt: dayStart + 9 * 3600000 + 70000, durationMs: 2000, state: 'done', model: 'glm-5.3', accountName: '主号', status: 200, usage: { prompt_tokens: 1000, completion_tokens: 200, total_tokens: 1200 }, credits: 0.4 },
    { id: 'h9-fail', startedAt: dayStart + 9 * 3600000 + 20 * 60000, endedAt: dayStart + 9 * 3600000 + 20000, durationMs: 500, state: 'failed', model: 'glm-5.3', accountName: '主号', status: 429, error: 'Too many requests', usage: { prompt_tokens: 50, completion_tokens: 0 } },
    { id: 'h12-run', startedAt: dayStart + 12 * 3600000 + 1000, state: 'running', model: 'deepseek-v4.1-flash', accountName: '主号', status: 200, usage: {} },
    // Yesterday 23:30 Beijing time: must not land in today's buckets.
    { id: 'prev-day', startedAt: dayStart - 30 * 60000, endedAt: dayStart - 20000, durationMs: 1000, state: 'done', model: 'glm-5.3', accountName: '主号', status: 200, usage: { total_tokens: 500 }, credits: 0.2 },
  ]
  const plugin = loadPlugin({
    storage: { ...storageWithAccounts([makeAccount()]), 'forward-live': liveRows, 'credit-daily': { day, total: 0.8, estimated: 0, count: 2, byAccount: { '主号': 0.8 } } },
  })
  await plugin.settle()
  const msg = await plugin.sendFromPanel({ type: 'usage.poll' }, (m) => m.type === 'usage')
  assert.equal(msg.hourly.length, 24)
  assert.deepEqual(msg.hourly.map((b) => b.hour), Array.from({ length: 24 }, (_, i) => i))
  assert.equal(msg.hourlyRows, 3)
  assert.equal(msg.hourly[9].calls, 2)
  assert.equal(msg.hourly[9].ok, 1)
  assert.equal(msg.hourly[9].credits, 0.4)
  assert.equal(msg.hourly[9].tokens, 1200)
  // Failed and running rows count as calls only; no credits or tokens are added.
  assert.equal(msg.hourly[12].calls, 1)
  assert.equal(msg.hourly[12].ok, 0)
  assert.equal(msg.hourly[12].credits, 0)
  assert.equal(msg.hourly[12].tokens, 0)
  // Yesterday's row is excluded from every bucket.
  assert.equal(msg.hourly[23].calls, 0)
  assert.equal(msg.hourly.reduce((sum, b) => sum + b.calls, 0), 3)
})

test('usage.poll is empty-safe and the live-usage-overview fallback reads the same summary', async () => {
  const plugin = loadPlugin({ storage: storageWithAccounts([makeAccount()]) })
  await plugin.settle()
  const msg = await plugin.sendFromPanel({ type: 'usage.poll' }, (m) => m.type === 'usage')
  assert.equal(msg.creditUsage.total, 0)
  assert.equal(msg.creditUsage.count, 0)
  assert.equal(msg.live.running + msg.live.done + msg.live.failed, 0)
  assert.equal(msg.live.successRate, null)
  assert.equal(msg.live.avgDurationMs, null)
  assert.deepEqual(msg.byModel, [])
  assert.deepEqual(msg.byAccount, [])
  assert.deepEqual(msg.rows, [])
  assert.equal(msg.hourly.length, 24)
  assert.equal(msg.hourlyRows, 0)
  assert.ok(msg.hourly.every((b) => b.calls === 0 && b.ok === 0 && b.credits === 0 && b.tokens === 0))
  assert.equal(msg.accounts.length, 1)
  const view = await plugin.emit('view.data', { view: 'live-usage-overview', params: {} })
  assert.ok(Array.isArray(view[0].rows))
  assert.ok(view[0].rows.some((r) => r.id === 'credits'))
  assert.ok(view[0].empty && view[0].empty.title)
  // The overview list view still answers from its own handler.
  const overview = await plugin.emit('view.data', { view: 'overview', params: {} })
  assert.ok(overview[0] && Array.isArray(overview[0].rows))
})
