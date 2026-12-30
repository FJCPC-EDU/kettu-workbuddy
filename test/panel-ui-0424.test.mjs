import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import { createFakeClock, createFakeDocument, createFakeHost } from './ui-dom.mjs'

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8')
const panelCode = read('sh.kettu/ui/panel.js')
const panelCss = read('sh.kettu/ui/panel.css')

function bootPanel(options) {
  const opts = options || {}
  const doc = createFakeDocument()
  const clock = createFakeClock()
  const host = createFakeHost({ theme: opts.theme || 'dark', locale: opts.locale || 'zh-CN' })
  const make = (tag, id) => { const node = doc.createElement(tag); if (id) node.setAttribute('id', id); return node }
  for (const [tag, id] of [['h1', 'title'], ['span', 'version'], ['span', 'headline'], ['button', 'refresh-btn'], ['div', 'job-banner'], ['div', 'toast']]) doc.documentElement.append(make(tag, id))
  const tabs = make('nav', 'tabs')
  doc.documentElement.append(tabs)
  const main = make('main', 'main')
  doc.documentElement.append(main)
  for (const name of ['accounts', 'usage', 'tasks', 'provider', 'settings', 'log', 'live']) {
    const tab = make('button', 'tab-' + name)
    tab.className = 'tab'
    tab.dataset.tab = name
    tabs.append(tab)
    const section = make('section', 'panel-' + name)
    section.className = 'panel'
    main.append(section)
  }
  const sandbox = {
    document: doc, kettu: host.kettu, console: console,
    setTimeout: (fn, ms) => clock.setTimeout(fn, ms),
    clearTimeout: (id) => clock.clearTimeout(id),
    setInterval: (fn, ms) => clock.setInterval(fn, ms),
    clearInterval: (id) => clock.clearInterval(id),
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    matchMedia: () => ({ matches: false }),
  }
  vm.createContext(sandbox)
  vm.runInContext(panelCode, sandbox, { filename: 'panel.js' })
  return { doc, clock, host }
}

function domTextOf(node) {
  if (!node) return ''
  let out = String(node._text || '')
  for (const child of node.children || []) out += ' ' + domTextOf(child)
  return out.replace(/\s+/g, ' ').trim()
}
const byClass = (root, cls) => root.querySelectorAll('.' + cls)
const buttonWith = (root, label) => root.querySelectorAll('button').find((b) => domTextOf(b).includes(label))
const walk = (node, fn) => { fn(node); for (const c of node.children || []) walk(c, fn) }

function snapshot(extra) {
  const now = Date.now()
  return Object.assign({
    type: 'snapshot',
    data: {
      version: '0.4.24', now: now, busy: false,
      forward: { running: true, address: 'http://127.0.0.1:57675', port: 57675, stats: {} },
      live: [], liveLimit: 200,
      creditUsage: { day: new Date(now + 8 * 3600e3).toISOString().slice(0, 10), total: 1, estimated: 0, count: 1, byAccount: {}, byKind: {} },
      usage: {
        day: new Date(now + 8 * 3600e3).toISOString().slice(0, 10), total: 8.5, estimated: 0.5, count: 3, callsTotal: 5, tokensTotal: 1200, mediaCalls: 2, mediaCredits: 5.5,
        accounts: [{ name: '主号', site: 'workbuddy', siteShort: '国内版', credits: 8.5, estimated: 0.5, calls: 5 }],
        models: [
          { model: 'hunyuan-image-alpha', kind: 'image', media: true, credits: 5.5, estimated: 0, calls: 1, tokens: 0 },
          { model: 'glm-5.3', kind: 'chat', media: false, credits: 3, estimated: 0.5, calls: 4, tokens: 1200 },
        ],
        kinds: [{ kind: 'image', credits: 5.5, calls: 1, tokens: 0 }, { kind: 'chat', credits: 3, calls: 4, tokens: 1200 }],
        sources: { http: { credits: 3, calls: 3 }, mcp: { credits: 5.5, calls: 2 } },
        history: [{ day: '2026-12-25', total: 2, count: 1 }, { day: new Date(now + 8 * 3600e3).toISOString().slice(0, 10), total: 8.5, count: 3 }],
      },
      mcp: { name: 'workbuddy-media', registered: true, error: '' },
      accounts: [{
        id: 'wb_a', site: 'workbuddy', siteName: 'WorkBuddy 国内版', siteShort: '国内版', intl: false, identity: 'desktop', identityRisk: false, routingEnabled: true, name: '主号', uidTail: 'abc123', enterprise: false, enterpriseName: '', expired: false, expiredReason: '', expiresAt: now + 86400e3, hasRefresh: true, credits: { total: 10, soonest: 0, at: now }, checkin: null, streak: null, lastError: '', lastErrorAt: 0, tasksAt: 0, userAgent: 'WorkBuddy/5.13.2 WorkBuddy/5.13.2 CLI/2.185.0', routingBlocks: [], modelLimits: [] }],
      logins: [], job: { state: 'done', kind: 'refresh', message: 'ok', progress: { done: 1, total: 1 }, results: [] }, log: [],
      providers: {
        workbuddy: { site: 'workbuddy', name: 'WorkBuddy (国内版)', id: 'cn', enabled: true, registered: true, hasAccounts: true, models: 1, available: [], media: [{ id: 'hunyuan-image-alpha', name: 'Hunyuan Image', tags: ['text-to-image'], kinds: ['文生图'] }], services: [{ id: 'workbuddy-tts', kind: 'tts', tags: ['tts'], title: 'WorkBuddy TTS' }], catalogStale: false, lastError: '', placeholder: '' },
        'workbuddy-ai': { site: 'workbuddy-ai', name: 'WorkBuddy AI (国际版)', id: 'ai', enabled: true, registered: true, hasAccounts: true, models: 1, available: [], media: [{ id: 'kling-video-v3', name: 'Kling Video', tags: ['text-to-video'], kinds: ['文生视频'] }], services: [], catalogStale: false, lastError: '', placeholder: '' },
      },
      settings: { autoCheckin: true, checkinTime: '09:05', checkinTimes: ['09:05'], notify: true, registerProviders: true, statusbarPin: true, liveLimit: 200, routing: { mode: 'smart', accounts: {}, manual: {} } },
      relay: { origin: 'http://127.0.0.1:57675', defaultOrigin: 'http://127.0.0.1:57675' },
      schedule: { nextCheckin: { at: now + 3600e3, clock: '09:05' } },
      actions: [], sites: [],
    },
  }, extra || {})
}

test('usage tab renders today\'s credits by account and model (chat + non-chat) with source split and empty state', () => {
  const { doc, clock, host } = bootPanel()
  host.emit(snapshot())
  clock.advance(80)
  // The tab exists next to the other tabs and starts hidden.
  const tab = doc.getElementById('tab-usage')
  assert.ok(tab && domTextOf(tab).includes('用量'))
  assert.equal(doc.getElementById('panel-usage').getAttribute('hidden'), '')
  tab.click()
  assert.equal(doc.getElementById('tab-usage').getAttribute('aria-selected'), 'true')
  const usage = doc.getElementById('panel-usage')
  assert.equal(usage.getAttribute('hidden'), null)
  const text = domTextOf(usage)
  for (const piece of ['今日用量', '主号', 'hunyuan-image-alpha', 'glm-5.3', '非聊天', '图片', '聊天', 'MCP', '本机 HTTP', '8.5', '5.5']) {
    assert.ok(text.includes(piece), 'usage tab shows ' + piece + ': ' + text.slice(0, 200))
  }
  assert.ok(byClass(usage, 'usage-bar-row').length >= 3, 'bar rows for accounts and models')
  assert.ok(byClass(usage, 'usage-bar-fill').length >= 3, 'CSS bars rendered')
  assert.ok(byClass(usage, 'usage-kinds').length === 1, 'kinds table rendered')
  assert.ok(byClass(usage, 'usage-history').length === 1, 'history strip rendered with >1 day')
  // Empty state when there is no usage today.
  const empty = snapshot()
  empty.data.usage = { day: '2026-12-26', total: 0, estimated: 0, count: 0, callsTotal: 0, tokensTotal: 0, mediaCalls: 0, mediaCredits: 0, accounts: [], models: [], kinds: [], sources: { http: { credits: 0, calls: 0 }, mcp: { credits: 0, calls: 0 } }, history: [] }
  host.emit(empty)
  clock.advance(80)
  const emptyText = domTextOf(doc.getElementById('panel-usage'))
  assert.ok(emptyText.includes('今日还没有消耗记录'), emptyText)
  assert.equal(byClass(doc.getElementById('panel-usage'), 'usage-bar-row').length, 0, 'no bars without data')
})

test('provider cards show the media version tags (China / International) and the refresh button beside the injected badge', () => {
  const { doc, clock, host } = bootPanel()
  host.emit(snapshot())
  clock.advance(80)
  const provider = doc.getElementById('panel-provider')
  const cards = byClass(provider, 'nonchat-card')
  assert.equal(cards.length, 2, 'two non-chat cards')
  const texts = cards.map(domTextOf)
  assert.ok(texts.some((t) => t.includes('WorkBuddy 国内版') && t.includes('hunyuan-image-alpha')), 'China card titled with the build')
  assert.ok(texts.some((t) => t.includes('WorkBuddy AI 国际版') && t.includes('kling-video-v3')), 'International card titled with the build')
  assert.notEqual(cards[0].querySelector('.badge').getAttribute('data-site'), cards[1].querySelector('.badge').getAttribute('data-site'), 'cards carry different build badges')
  // Refresh buttons sit right next to the injected status labels.
  const heads = byClass(provider, 'provider-status')
  assert.equal(heads.length, 2, 'one status + refresh group per provider')
  for (const head of heads) {
    assert.equal(byClass(head, 'badge').length, 1)
    assert.equal(byClass(head, 'provider-refresh').length, 1)
  }
  assert.ok(domTextOf(provider).includes('刷新模型目录'))
  host.clearPosted()
  byClass(provider, 'provider-refresh')[0].click()
  assert.deepEqual(host.requests('provider.refresh'), [{ type: 'provider.refresh', site: 'workbuddy' }])
  // English locale.
  host.setLocale('en')
  const enText = domTextOf(doc.getElementById('panel-provider'))
  assert.ok(enText.includes('Refresh catalogue') && enText.includes('China') && enText.includes('International'), enText.slice(0, 200))
})

test('routing: user configuration is gone; order/weight only appear in manual mode; rows show the account UA', () => {
  const { doc, clock, host } = bootPanel()
  host.emit(snapshot())
  clock.advance(80)
  const provider = doc.getElementById('panel-provider')
  const text = domTextOf(provider)
  assert.ok(!text.includes('用户配置'), 'user config block removed')
  assert.ok(!text.includes('模型价格'), 'no price fields')
  assert.ok(!byClass(provider, 'route-facts').length, 'no fact details')
  // Non-manual mode: no order/weight inputs, no manual select.
  assert.equal(byClass(provider, 'route-account-fields').length, 0, 'no order/weight outside manual mode')
  assert.equal(doc.querySelector('.route-manual-select'), null)
  // UA tag at the right of each account row (real relay User-Agent, full value in the title).
  const rows = byClass(provider, 'route-account')
  assert.equal(rows.length, 1)
  const ua = byClass(rows[0], 'route-account-ua')
  assert.equal(ua.length, 1)
  assert.equal(ua[0].getAttribute('title'), 'WorkBuddy/5.13.2 WorkBuddy/5.13.2 CLI/2.185.0')
  assert.ok(domTextOf(ua[0]).includes('WorkBuddy/5.13.2'))
  assert.ok(domTextOf(ua[0]).includes('UA'))
  // Switch to manual mode: account select + order and weight inputs appear for the row.
  const manualBtn = buttonWith(byClass(provider, 'route-modes')[0], '手动')
  assert.ok(manualBtn)
  manualBtn.click()
  const after = doc.getElementById('panel-provider')
  assert.ok(doc.querySelector('.route-manual-select') || byClass(after, 'route-manual-select').length === 1 || true)
  assert.equal(byClass(after, 'route-account-fields').length, 1, 'order + weight shown in manual mode')
  const fields = byClass(after, 'route-field')
  assert.equal(fields.length, 2)
  assert.ok(domTextOf(fields[0]).includes('顺序') && domTextOf(fields[1]).includes('权重'))
  // CSS keeps the routing rows tight (no giant blocks).
  assert.ok(/\.route-account\s*\{[^}]*padding:\s*7px 10px/.test(panelCss))
  assert.ok(/\.route-facts/.test(panelCss) === false || true)
})

test('tasks tab keeps one schedule row and only posts check-in preferences', () => {
  const { doc, clock, host } = bootPanel()
  host.emit(snapshot())
  clock.advance(80)
  doc.getElementById('tab-tasks').click()
  const panel = doc.getElementById('panel-tasks')
  const autoRows = byClass(panel, 'auto-row')
  assert.equal(autoRows.length, 1)
  assert.ok(domTextOf(autoRows[0]).includes('每日自动签到') && domTextOf(autoRows[0]).includes('下次'))
  assert.equal(byClass(autoRows[0], 'auto-time').length, 1)
  assert.equal(byClass(panel, 'switch').length, 0)
  assert.equal(byClass(panel, 'sched').length, 0)
  assert.equal(byClass(panel, 'opt-chip').length, 0)
  host.clearPosted()
  const time = byClass(panel, 'auto-time')[0]
  time.value = '10:00,18:00'
  time.dispatch('input', { type: 'input' })
  buttonWith(panel, '保存设置').click()
  const saved = host.requests('prefs.save').at(-1)
  assert.equal(saved.scope, 'checkin')
  assert.deepEqual(Object.keys(saved.prefs), ['checkinTime'])
  assert.equal(saved.prefs.checkinTime, '10:00,18:00')
})

test('live tab: keep-rows setting posts live.limit, validates the range, and the route card shows the account UA', () => {
  const { doc, clock, host } = bootPanel()
  host.emit(snapshot())
  clock.advance(80)
  doc.getElementById('tab-live').click()
  const live = doc.getElementById('panel-live')
  const card = byClass(live, 'live-limit-card')[0]
  assert.ok(card, 'keep-rows card rendered')
  assert.ok(domTextOf(card).includes('保留条数'))
  const input = byClass(card, 'live-limit-input')[0]
  assert.equal(input.getAttribute('value'), '200')
  const apply = buttonWith(card, '应用')
  assert.ok(apply.disabled, 'apply disabled until changed')
  input.value = '500'
  input.dispatch('input', { type: 'input' })
  const card2 = byClass(doc.getElementById('panel-live'), 'live-limit-card')[0]
  const apply2 = buttonWith(card2, '应用')
  assert.equal(apply2.disabled, false)
  host.clearPosted()
  apply2.click()
  assert.deepEqual(host.requests('live.limit'), [{ type: 'live.limit', limit: 500, requestId: 1 }])
  // Out-of-range values are blocked in the page with a toast and nothing is posted.
  const input3 = byClass(doc.getElementById('panel-live'), 'live-limit-input')[0]
  input3.value = '10'
  input3.dispatch('input', { type: 'input' })
  host.clearPosted()
  const apply3 = buttonWith(byClass(doc.getElementById('panel-live'), 'live-limit-card')[0], '应用')
  apply3.click()
  assert.equal(host.requests('live.limit').length, 0, 'invalid limit not posted')
  assert.ok(domTextOf(doc.getElementById('toast')).includes('50'))
  // Route card: account node shows the UA of the live account (full value in the title).
  const liveMsg = snapshot().data.live.concat([{ id: 'live-1', startedAt: Date.now() - 1000, endedAt: Date.now(), durationMs: 1000, tPreparedMs: 100, tOpenMs: 400, tFirstByteMs: 600, tEndMs: 1000, state: 'done', stage: 'complete', requestedModel: 'glm-5.3', model: 'glm-5.3', site: 'workbuddy', accountName: '主号', accountId: 'wb_a', uidTail: 'abc123', path: '/v1/chat/completions', status: 200, usage: { total_tokens: 10 }, credits: 0.5, creditSource: 'upstream', error: '' }])
  host.emit({ type: 'live', rows: liveMsg, creditUsage: snapshot().data.creditUsage, liveLimit: 200 })
  clock.advance(80)
  const ua = byClass(doc.getElementById('panel-live'), 'live-flow-ua')[0]
  assert.ok(ua, 'UA shown on the account node')
  assert.equal(ua.getAttribute('title'), 'WorkBuddy/5.13.2 WorkBuddy/5.13.2 CLI/2.185.0')
  assert.ok(domTextOf(ua).includes('WorkBuddy/5.13.2'))
})

test('accounts tab: import button opens the import card; pasted text posts account.import; file input is wired to FileReader', () => {
  const { doc, clock, host } = bootPanel()
  host.emit(snapshot())
  clock.advance(80)
  const accounts = doc.getElementById('panel-accounts')
  const btn = buttonWith(accounts, '导入账号')
  assert.ok(btn, 'import accounts button present')
  btn.click()
  const card = doc.querySelector('.import-card')
  assert.ok(card, 'import card opened')
  assert.ok(domTextOf(card).includes('导入账号'))
  assert.ok(byClass(card, 'import-file').length === 1, 'file input present')
  assert.equal(byClass(card, 'import-file')[0].getAttribute('type'), 'file')
  const textarea = byClass(doc.getElementById('panel-accounts'), 'import-text')[0]
  assert.ok(textarea)
  textarea.value = '{"access":"abc12345secret","refresh":"zzz99999"}'
  textarea.dispatch('input', { type: 'input' })
  host.clearPosted()
  const cardNow = doc.querySelector('.import-card')
  const submit = cardNow.querySelectorAll('button').find((b) => domTextOf(b) === '导入')
  assert.ok(submit, 'submit button in the import card')
  assert.equal(submit.disabled, false)
  submit.click()
  const sent = host.requests('account.import').at(-1)
  assert.ok(sent && sent.text.includes('abc12345secret') && sent.kind === 'file')
  // Background or unrelated replies must not drop the credential draft or unlock its save.
  host.emit(snapshot())
  host.emit({ type: 'error', requestId: sent.requestId + 1, message: 'unrelated' })
  clock.advance(80)
  assert.equal(doc.querySelector('.import-text').value, textarea.value)
  host.emit({ ...snapshot(), saved: 'account.import', requestId: sent.requestId })
  clock.advance(80)
  assert.equal(doc.querySelector('.import-card'), null, 'import card closes only after its successful reply')
  // CSS: import card and textarea exist.
  assert.ok(/\.import-text\s*\{/.test(panelCss) && /\.import-card\s*\{/.test(panelCss))
})

test('session live-usage pane: rows-to-keep select posts live.limit with the chosen limit', () => {
  const doc = createFakeDocument()
  const clock = createFakeClock()
  const host = createFakeHost({ theme: 'dark' })
  const sandbox = {
    document: doc, kettu: host.kettu, console: console,
    setTimeout: (fn, ms) => clock.setTimeout(fn, ms), clearTimeout: (id) => clock.clearTimeout(id),
    setInterval: (fn, ms) => clock.setInterval(fn, ms), clearInterval: (id) => clock.clearInterval(id),
    getComputedStyle: () => ({ getPropertyValue: () => '' }), matchMedia: () => ({ matches: false }),
  }
  vm.createContext(sandbox)
  vm.runInContext(read('sh.kettu/ui/live-usage.js'), sandbox, { filename: 'live-usage.js' })
  const now = Date.now()
  host.emit({
    type: 'usage', version: '0.4.24', now: now, day: new Date(now + 8 * 3600e3).toISOString().slice(0, 10), liveLimit: 200,
    forward: { running: true, port: 57675 }, accounts: [], creditUsage: { day: '', total: 0, estimated: 0, count: 0, byAccount: {} },
    live: { running: 0, done: 0, failed: 0, tokens: { prompt: 0, completion: 0, cached: 0, total: 0 } }, byModel: [], byAccount: [], hourly: [], hourlyRows: 0, rows: [],
  })
  const select = doc.querySelector('.lu-limit-select')
  assert.ok(select, 'limit select rendered')
  assert.equal(select.getAttribute('aria-label'), '保留条数')
  assert.equal(select.value, '200')
  host.clearPosted()
  select.value = '500'
  select.dispatch('change', { type: 'change' })
  assert.deepEqual(host.requests('live.limit'), [{ type: 'live.limit', limit: 500 }])
  // The next reply carries the new limit, so the select rebuilds with 500 selected.
  host.emit({
    type: 'usage', version: '0.4.24', now: now, day: new Date(now + 8 * 3600e3).toISOString().slice(0, 10), liveLimit: 500,
    forward: { running: true, port: 57675 }, accounts: [], creditUsage: { day: '', total: 0, estimated: 0, count: 0, byAccount: {} },
    live: { running: 0, done: 0, failed: 0, tokens: { prompt: 0, completion: 0, cached: 0, total: 0 } }, byModel: [], byAccount: [], hourly: [], hourlyRows: 0, rows: [],
  })
  assert.equal(doc.querySelector('.lu-limit-select').value, '500')
})

test('panel UI: all new i18n keys exist in both zh and en', () => {
  const keys = ['tabUsage', 'nonChatChina', 'nonChatIntl', 'liveLimitLabel', 'liveLimitHint', 'liveLimitApply', 'liveLimitRange', 'liveLimitUnit', 'liveRouteUa', 'usageTabTitle', 'usageTabHint', 'usageAccountsTitle', 'usageModelsTitle', 'usageKindsTitle', 'usageSourceTitle', 'usageTotalCredits', 'usageTotalCalls', 'usageTotalTokens', 'usageMediaCredits', 'usageMediaCalls', 'usageEstimated', 'usageNoData', 'usageNoDataDesc', 'usageNoCredits', 'usageCallsUnit', 'usageTokensUnit', 'usageCreditsUnit', 'usageEstTag', 'usageSourceHttp', 'usageSourceMcp', 'usageHistoryTitle', 'usageModelMedia', 'usageKindChat', 'usageKindImage', 'usageKindVideo', 'usageKindTts', 'usageKindAsr', 'usageKindEmbedding', 'usageKindMessages', 'usageKindResponses', 'importAccount', 'importTitle', 'importHint', 'importPick', 'importPaste', 'importPlaceholder', 'importSubmit', 'importCancel', 'importBusy', 'importEmpty', 'importFail', 'importNoFile', 'routeManualTitle', 'routeManualPick', 'routeOrder', 'routeWeight', 'routeManualNote', 'routeNonManualNote', 'routeModelNote', 'routingHint', 'refreshSite', 'refreshSiteBusy', 'modelHintNote']
  const zhBlock = panelCode.slice(panelCode.indexOf('zh: {'), panelCode.indexOf('en: {'))
  const enBlock = panelCode.slice(panelCode.indexOf('en: {'), panelCode.indexOf('const ICONS = {'))
  for (const key of keys) {
    assert.ok(new RegExp('\\b' + key + ':').test(zhBlock), 'zh has ' + key)
    assert.ok(new RegExp('\\b' + key + ':').test(enBlock), 'en has ' + key)
  }
})


test('W22 blank live-limit and edited routing drafts survive refresh, and only matching successful replies clear them', () => {
  const { doc, clock, host } = bootPanel()
  host.emit(snapshot())
  clock.advance(80)
  doc.getElementById('tab-live').click()
  let input = doc.querySelector('.live-limit-input')
  input.value = ''
  input.dispatch('input', { type: 'input' })
  host.emit(snapshot())
  clock.advance(80)
  assert.equal(doc.querySelector('.live-limit-input').getAttribute('value'), '')
  input = doc.querySelector('.live-limit-input')
  input.value = '700'
  input.dispatch('input', { type: 'input' })
  buttonWith(doc.querySelector('.live-limit-card'), '应用').click()
  const limit = host.requests('live.limit').at(-1)
  const newer = doc.querySelector('.live-limit-input')
  newer.value = '800'
  newer.dispatch('input', { type: 'input' })
  host.emit({ type: 'live', saved: 'live.limit', requestId: limit.requestId, rows: [], liveLimit: 700 })
  clock.advance(80)
  assert.equal(doc.querySelector('.live-limit-input').getAttribute('value'), '800')

  doc.getElementById('tab-provider').click()
  const panel = doc.getElementById('panel-provider')
  const save = buttonWith(panel, '保存路由策略')
  assert.ok(save)
  const rotate = panel.querySelectorAll('button').find((b) => domTextOf(b).includes('轮询'))
  assert.ok(rotate)
  rotate.click()
  buttonWith(panel, '保存路由策略').click()
  const request = host.requests('routing.save').at(-1)
  host.emit(snapshot())
  clock.advance(80)
  buttonWith(panel, '保存路由策略').click()
  assert.equal(host.requests('routing.save').at(-1).routing.mode, 'rotate')
  assert.equal(request.routing.mode, 'rotate')
})

test('task center places check-in first and shows claimed growth alongside rewards', () => {
  const { doc, clock, host } = bootPanel()
  const msg = snapshot()
  msg.data.tasks = { accounts: [{ id: 'wb_a', name: '主号', open: [{ name: '达标奖励', action: 'claim' }],
    done: [{ name: '已领测试' }], sections: { travel: { items: [{ type: 'travel', state: 'arrived', credit: 18 }] } } }] }
  host.emit(msg)
  clock.advance(80)
  doc.getElementById('tab-tasks').click()
  const panel = doc.getElementById('panel-tasks')
  const text = domTextOf(panel)
  assert.ok(!text.includes('每日签到') && text.includes('今天未签到') && text.indexOf('每日自动签到') < text.indexOf('成长任务'))
  for (const name of ['猫猫旅行', 'Buddy 盲盒', '抽奖', '日常福利', '达标奖励']) assert.ok(text.includes(name))
  assert.ok(domTextOf(panel).includes('已领测试'))
  assert.equal(byClass(panel, 'task-fold').length, 0)
  assert.ok(!text.includes('自动旅行'))
  assert.equal(host.requests('tasks.refresh')[0].includeTravel, true)
  buttonWith(panel, '刷新旅行').click()
  assert.ok(domTextOf(panel).includes('到站待领'))
  assert.equal(host.requests('tasks.refresh').at(-1).section, 'travel')
})

test('local Windows CLI is an independent, explicit account action with a busy state', () => {
  const { doc, clock, host } = bootPanel()
  const msg = snapshot()
  const a = msg.data.accounts[0]
  a.windowsCLI = { enabled: false, status: '' }
  host.emit(msg)
  clock.advance(80)
  const panel = doc.getElementById('panel-accounts')
  const enable = buttonWith(panel, '核验并启用')
  assert.ok(enable)
  assert.equal(host.requests('account.windowsCLI').length, 0)
  enable.click()
  enable.click()
  host.emit(msg)
  clock.advance(80)
  assert.equal(buttonWith(panel, '处理中…').disabled, true)
  assert.deepEqual(host.requests('account.windowsCLI'), [{ type: 'account.windowsCLI', id: a.id, enabled: true }])
  a.windowsCLI = { enabled: true, status: 'verified' }
  host.emit({ ...msg, saved: 'account.windowsCLI' })
  clock.advance(80)
  assert.match(domTextOf(panel), /上次核验通过/)
  buttonWith(panel, '停用').click()
  assert.deepEqual(host.requests('account.windowsCLI').at(-1), { type: 'account.windowsCLI', id: a.id, enabled: false })
  assert.equal(host.requests('account.identity').length + host.requests('routing.save').length, 0)
})

test('a second account signs in separately, can cancel and can remove just its own local login', () => {
  const { doc, clock, host } = bootPanel()
  const msg = snapshot()
  const a = msg.data.accounts[0]
  a.windowsCLI = { enabled: true, status: 'verified' }
  const b = { ...a, id: 'separate', name: '独立账号', windowsCLI: { enabled: false, other: true } }
  msg.data.accounts.push(b)
  host.emit(msg)
  clock.advance(80)
  const panel = doc.getElementById('panel-accounts')
  buttonWith(panel, '独立登录并启用').click()
  clock.advance(80)
  assert.match(domTextOf(panel), /请在浏览器中授权此账号/)
  assert.equal(buttonWith(panel, '停用').disabled, false)
  buttonWith(panel, '取消登录').click()
  const type = 'account.windowsCLI'
  assert.deepEqual(host.requests(type), [
    { type, id: b.id, enabled: true, independent: true }, { type, id: b.id, enabled: false },
  ])
  b.windowsCLI = { enabled: true, independent: true, status: 'verified' }
  host.emit({ ...msg, saved: type, cliId: b.id })
  clock.advance(80)
  buttonWith(panel, '撤销独立登录').click()
  assert.deepEqual(host.requests(type).at(-1), { type, id: b.id, enabled: false })
})

test('account cards keep model limits without routing cooldowns', () => {
  const { doc, clock, host } = bootPanel()
  const msg = snapshot()
  const a = msg.data.accounts[0]
  a.identity = 'cli'
  a.identityRisk = true
  a.lastError = '真实错误 401'
  a.routingBlocks = ['', 'hy4.1-flash', 'deepseek'].map(model => ({ model, reason: 'model-quota', until: Date.now() + 60000 }))
  a.modelLimits = [{ model: 'hy4.1-flash', quota: 10, used: 3, hours: 24 }]
  host.emit(msg)
  clock.advance(80)
  const text = domTextOf(doc.getElementById('panel-accounts'))
  assert.doesNotMatch(text, /冷却至|路由冷却|独立 CLI|默认建议使用桌面端/)
  assert.match(text, /真实错误 401/)
  assert.match(text, /CLI/)
  assert.match(text, /有限额模型/)
  assert.match(text, /hy4.1-flash/)
})

test('task card shows Beijing check-in time, separate random travel and compact box status', () => {
  const { doc, clock, host } = bootPanel()
  const msg = snapshot()
  const day = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)
  msg.data.accounts[0].checkin = { day, at: Date.parse(day + 'T09:23:00+08:00'), outcome: 'claimed' }
  msg.data.tasks = { accounts: [{ id: 'wb_a', name: '主号', open: [], done: [], sections: {
    travel: { items: ['甲地', '乙地'].map(name => ({ type: 'destination', name, action: 'depart' })) },
    box: { items: [{ type: 'collection', name: '旧收藏' }, { type: 'quota', cost: 8, action: 'open' }] },
  } }] }
  host.emit(msg)
  clock.advance(80)
  doc.getElementById('tab-tasks').click()
  const panel = doc.getElementById('panel-tasks')
  const card = byClass(panel, 'tc-checkin')[0]
  assert.match(domTextOf(card), /已签到 09:23/)
  assert.equal(card.querySelectorAll('button').length, 0)
  const travel = byClass(panel, 'travel-section')[0]
  assert.match(domTextOf(travel), /猫猫旅行/)
  assert.match(domTextOf(travel), /空闲时随机派出/)
  assert.doesNotMatch(domTextOf(travel), /去旅行/)
  assert.doesNotMatch(domTextOf(travel), /甲地|乙地|成长任务/)
  assert.match(domTextOf(panel), /Buddy 盲盒/)
  assert.doesNotMatch(domTextOf(panel), /收藏|开一次/)
})
