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
        id: 'wb_a', site: 'workbuddy', siteName: 'WorkBuddy 国内版', siteShort: '国内版', intl: false, routingEnabled: true, name: '主号', uidTail: 'abc123', enterprise: false, enterpriseName: '', expired: false, expiredReason: '', expiresAt: now + 86400e3, hasRefresh: true, credits: { total: 10, soonest: 0, at: now }, checkin: null, streak: null, lastError: '', lastErrorAt: 0, tasksAt: 0, userAgent: 'synthetic-profile-marker', routingBlocks: [], modelLimits: [] }],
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

test('a desktop install and cached catalogue cannot sign in an account or advertise available models', () => {
  const { doc, host, clock } = bootPanel()
  const msg = snapshot()
  msg.data.native = { running: true, installed: true }
  const p = msg.data.providers.workbuddy
  const account = msg.data.accounts[0]
  p.available = [{ id: 'demo-cached', title: 'Cached demo', dev: 'other', images: true }]
  p.catalogStale = true
  p.catalogError = 'Unavailable'
  msg.data.accounts = []
  const show = () => { host.emit(structuredClone(msg)); clock.advance(80) }
  show()
  assert.equal(domTextOf(doc.getElementById('headline')), '未登录 WorkBuddy')
  assert.equal(doc.querySelectorAll('.account-card').length, 0)
  assert.equal(doc.getElementById('tab-provider').querySelector('.count'), null)
  assert.equal(host.requests('login.start').length, 0)
  doc.getElementById('tab-provider').click()
  const cn = () => doc.querySelector('.provider-card')
  assert.match(domTextOf(cn()), /未登录/)
  assert.match(domTextOf(cn()), /缓存目录仅供参考/)
  assert.equal(cn().querySelector('.mp-pill'), null)
  assert.equal(cn().querySelector('.provider-refresh').disabled, true)
  assert.equal(doc.querySelector('.nonchat-card'), null)
  assert.doesNotMatch(domTextOf(cn()), /已同步|Cached demo/)
  msg.data.accounts.push(account)
  show()
  assert.doesNotMatch(domTextOf(cn()), /未登录|重新登录|已同步/)
  assert.match(domTextOf(cn()), /缓存目录/)
  assert.equal(cn().querySelector('.provider-refresh').disabled, false)
  assert.ok(cn().querySelector('.mp-pill'))
  assert.equal(doc.getElementById('tab-provider').querySelector('.count'), null)
  Object.assign(p, { catalogStale: false, catalogError: '', hasAccounts: false, placeholder: 'login' })
  show()
  assert.doesNotMatch(domTextOf(cn()), /未登录|重新登录|已同步/)
  assert.match(domTextOf(cn()), /缓存目录/)
  Object.assign(p, { hasAccounts: true, placeholder: '', available: [...p.available, { id: 'demo-tools', dev: 'other', supportsToolCall: true }] })
  show()
  assert.match(domTextOf(cn()), /已同步/)
  assert.equal(doc.getElementById('tab-provider').querySelector('.count').textContent, '1')
  const models = cn().querySelectorAll('.mp-pill').map(domTextOf)
  assert.equal(models.filter(m => m.includes('工具调用')).length, 1)
  assert.equal(models.filter(m => m.includes('图片输入')).length, 1)
  doc.getElementById('tab-accounts').click()
  assert.equal(doc.querySelector('.account-card').querySelector('.login-start'), null)
  const help = domTextOf(doc.getElementById('backup-note'))
  assert.match(help, /新增账号需重新登录，已有账号不变/)
  assert.doesNotMatch(domTextOf(doc.getElementById('panel-accounts')).replace(help, ''), /重新登录|绑定|设备令牌|转发身份/)
})

test('provider cards show the media version tags (China / International) and the refresh button beside the injected badge', () => {
  const { doc, clock, host } = bootPanel()
  const signed = snapshot()
  signed.data.accounts.push({ id: 'abroad', site: 'workbuddy-ai', intl: true, expired: false, name: 'Demo' })
  host.emit(signed)
  clock.advance(80)
  assert.equal(doc.getElementById('panel-provider').childElementCount, 0)
  doc.getElementById('tab-provider').click()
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

test('routing keeps the latest switches, retired accounts and unedited settings while saving a draft', () => {
  const { doc, clock, host } = bootPanel()
  const msg = snapshot()
  msg.data.settings.routing.accounts = { wb_a: { enabled: true, weight: 5, order: 3 }, old: { enabled: false, order: 4 } }
  msg.data.settings.routing.manual['workbuddy-ai'] = 'old'
  host.emit(msg)
  clock.advance(80)
  doc.getElementById('tab-provider').click()
  const panel = doc.getElementById('panel-provider')
  assert.doesNotMatch(domTextOf(panel), /用户配置|模型价格|synthetic-profile-marker|转发身份|登录预热|设备令牌/)
  assert.equal(byClass(panel, 'route-account').length, 1)
  assert.equal(panel.querySelector('.route-field'), null)
  const mode = label => buttonWith(panel.querySelector('.route-modes'), label).click()
  mode('手动')
  assert.equal(panel.querySelector('.route-field'), null)
  assert.equal(buttonWith(panel, '保存路由策略').disabled, true)
  const select = panel.querySelector('.route-manual-select')
  select.value = 'wb_a'
  select.dispatch('change')
  assert.equal(buttonWith(panel, '保存路由策略').disabled, false)
  mode('顺序')
  assert.equal(panel.querySelector('.route-field').querySelector('input').value, '3')
  mode('权重')
  const weight = panel.querySelector('.route-field').querySelector('input')
  assert.equal(weight.value, '5')
  weight.value = '9'
  weight.dispatch('input')
  panel.querySelector('.routing-toggle').click()
  const toggle = host.requests('account.toggle').at(-1)
  assert.deepEqual(toggle, { type: 'account.toggle', id: 'wb_a', enabled: false, requestId: 1 })
  host.emit({ ...msg, requestId: toggle.requestId + 1 })
  clock.advance(80)
  assert.equal(buttonWith(panel, '保存路由策略').disabled, true, 'saving cannot overwrite a pending switch')
  msg.data.accounts[0].routingEnabled = false
  msg.data.settings.routing.accounts.wb_a = { enabled: false, order: 8, weight: 5 }
  host.emit({ ...msg, requestId: toggle.requestId })
  clock.advance(80)
  assert.equal(buttonWith(panel, '保存路由策略').disabled, false)
  buttonWith(panel, '保存路由策略').click()
  const { routing } = host.requests('routing.save').at(-1)
  assert.equal(routing.mode, 'weight')
  assert.deepEqual(routing.manual, { workbuddy: 'wb_a', 'workbuddy-ai': 'old' })
  assert.deepEqual(routing.accounts, { wb_a: { enabled: false, weight: 9, order: 8 }, old: { enabled: false, order: 4 } })
})

test('opening Tasks before the first snapshot or during authorization reads each new account set once', () => {
  const { doc, host, clock } = bootPanel()
  doc.getElementById('tab-tasks').click()
  const snap = snapshot()
  const accounts = snap.data.accounts
  snap.data.accounts = []
  host.emit(snap)
  clock.advance(80)
  assert.equal(host.requests('tasks.refresh').length, 0)
  snap.data.accounts = accounts
  host.emit(snap)
  clock.advance(80)
  const read = host.requests('tasks.refresh').at(-1)
  assert.deepEqual(read.accountIds, ['wb_a'])
  assert.equal(read.includeTravel, true)
  host.emit({ ...snap, saved: 'tasks.refresh', requestId: read.requestId })
  clock.advance(80)
  host.emit(snap)
  clock.advance(80)
  assert.equal(host.requests('tasks.refresh').length, 1)
  assert.equal(host.requests('login.start').length, 0)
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

test('live retention validates limits and route cards omit client metadata', () => {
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
  const liveMsg = snapshot().data.live.concat([{ id: 'live-1', startedAt: Date.now() - 1000, endedAt: Date.now(), durationMs: 1000, tPreparedMs: 100, tOpenMs: 400, tFirstByteMs: 600, tEndMs: 1000, state: 'done', stage: 'complete', requestedModel: 'glm-5.3', model: 'glm-5.3', site: 'workbuddy', accountName: '主号', accountId: 'wb_a', uidTail: 'abc123', path: '/v1/chat/completions', status: 200, usage: { total_tokens: 10 }, credits: 0.5, creditSource: 'upstream', error: '' }])
  host.emit({ type: 'live', rows: liveMsg, creditUsage: snapshot().data.creditUsage, liveLimit: 200 })
  clock.advance(80)
  assert.ok(domTextOf(live.querySelector('.live-flow-card')).includes('主号'))
  assert.doesNotMatch(domTextOf(live), /synthetic-profile-marker/)
  walk(live, node => assert.notEqual(node.getAttribute('title'), 'synthetic-profile-marker'))
})

function loginPanel({ empty = false, opened = true, expired = false, disabled = false, intl = false } = {}) {
  const { doc, clock, host } = bootPanel()
  const panel = doc.getElementById('panel-accounts')
  const snap = snapshot()
  const account = snap.data.accounts[0]
  const site = intl ? 'workbuddy-ai' : 'workbuddy'
  Object.assign(account, { site, intl, expired, routingEnabled: !(disabled || expired), routingAutoDisabled: expired && !disabled })
  if (empty) snap.data.accounts = []
  const send = message => { host.emit(structuredClone(message)); clock.advance(80) }
  send(snap)
  host.clearPosted()
  const login = { id: 'login-test', site, url: 'https://example.invalid/never-render-this', createdAt: snap.data.now, expiresAt: snap.data.now + 60000 }
  const begin = () => {
    const button = panel.querySelector(empty ? '.login-card' : '.account-card').querySelector('.login-start')
    button.click()
    button.click()
    assert.equal(host.requests('login.start').length, 1, 'duplicate clicks cannot start another sign-in')
    const { requestId } = host.requests('login.start')[0]
    assert.deepEqual(host.requests('login.start')[0], { type: 'login.start', site, requestId, ...(!empty && { accountId: account.id }) })
    send(snap)
    assert.match(domTextOf(panel), /正在打开/)
    send({ type: 'login.started', requestId, login, opened })
    snap.data.logins = [login]
    send({ ...snap, requestId })
    assert.match(domTextOf(panel), /等待授权/)
    assert.doesNotMatch(domTextOf(panel), /never-render-this/)
  }
  const poll = () => { clock.advance(1500); return host.requests('login.poll').at(-1) }
  return { doc, clock, host, panel, snap, account, login, send, begin, poll }
}

test('one WorkBuddy sign-in uses host polling and only the confirmed snapshot adds an account', () => {
  const { doc, host, panel, snap, account, login, send, begin, poll } = loginPanel({ empty: true })
  assert.equal(domTextOf(panel.querySelector('.login-start')), '登录 WorkBuddy')
  assert.equal(panel.querySelector('input'), null)
  assert.equal(panel.querySelector('textarea'), null)
  begin()
  const first = poll()
  assert.equal(first.id, login.id)
  poll()
  assert.equal(host.requests('login.poll').length, 1)
  send({ ...first, type: 'login.pending' })
  assert.equal(panel.querySelector('.account-card'), null)
  const second = poll()
  assert.notEqual(second.requestId, first.requestId)
  send({ ...second, type: 'login.done', account })
  assert.equal(panel.querySelector('.account-card'), null)
  snap.data.accounts = [account]
  snap.data.logins = []
  send({ ...snap, requestId: second.requestId })
  assert.match(domTextOf(doc.getElementById('toast')), /已登录 主号/)
  assert.equal(panel.querySelector('.routing-toggle').getAttribute('aria-pressed'), 'true')
  assert.equal(host.requests('account.toggle').length, 0)
  assert.equal(host.requests('prefs.save').length, 0)
  assert.equal(host.requests('routing.save').length, 0)
  poll()
  assert.equal(panel.querySelector('.account-card').querySelector('.login-start'), null)
  assert.equal(host.requests('login.poll').length, 2)
  host.setLocale('en')
  assert.equal(domTextOf(panel.querySelector('.login-start')), 'Sign in to WorkBuddy')
  assert.equal(doc.documentElement.lang, 'en')
  host.setTheme('light')
  assert.equal(doc.documentElement.getAttribute('data-wb-theme'), 'light')
})

test('browser failure, retryable polling and terminal refusal never display an address, raw response or success', () => {
  const { doc, host, panel, snap, send, begin, poll } = loginPanel({ empty: true, opened: false })
  begin()
  assert.match(domTextOf(panel), /未能打开授权页/)
  assert.equal(doc.getElementById('toast').textContent, '')
  buttonWith(panel, '在浏览器打开').click()
  const open = host.requests('login.open')[0]
  assert.equal(open.id, 'login-test')
  send({ type: 'toast', tone: 'ok', requestId: open.requestId, message: 'ignored' })
  assert.doesNotMatch(domTextOf(panel), /未能打开/)
  send({ ...poll(), type: 'login.error', retryable: true, message: 'raw-example' })
  send(snap)
  assert.match(domTextOf(panel), /正在重试/)
  send({ ...poll(), type: 'login.error', retryable: false, message: 'raw-example' })
  snap.data.logins = []
  send(snap)
  poll()
  assert.equal(host.requests('login.poll').length, 2)
  assert.match(domTextOf(panel), /登录未完成/)
  assert.doesNotMatch(domTextOf(doc.documentElement), /raw-example|never-render-this|已登录/)
  assert.equal(panel.querySelector('.login-start').disabled, false)
})

test('cancelling one login stops polling and ignores late success, with retry after a cancel failure', () => {
  const { doc, panel, clock, host, snap, begin, send, poll, account } = loginPanel({ empty: true })
  begin()
  const first = poll()
  panel.querySelector('.login-cancel').click()
  const cancel = host.requests('login.cancel')[0]
  assert.equal(cancel.id, first.id)
  assert.equal(panel.querySelector('.login-cancel').disabled, true)
  send({ type: 'error', requestId: cancel.requestId, message: 'raw-example' })
  assert.match(domTextOf(panel), /未能取消/)
  panel.querySelector('.login-cancel').click()
  send({ ...first, type: 'login.done', account })
  assert.equal(panel.querySelector('.login-cancel').disabled, true)
  snap.data.logins = []
  send({ ...snap, requestId: host.requests('login.cancel').at(-1).requestId })
  clock.advance(6000)
  assert.equal(host.requests('login.poll').length, 1)
  assert.equal(panel.querySelector('.login-start').disabled, false)
  assert.equal(panel.querySelector('.account-card'), null)
  assert.equal(doc.getElementById('toast').textContent, '')
})

test('a renewable expiry waits without treating a cached catalogue as current, unlike legacy expiry', () => {
  const { doc, panel, snap, account, send } = loginPanel({ expired: true })
  const card = () => panel.querySelector('.account-card')
  assert.ok(card().querySelector('.login-start'), 'legacy snapshot has no needsLogin flag')
  Object.assign(account, { needsLogin: false, routingEnabled: true, routingAutoDisabled: false, credits: { total: 80 } })
  snap.data.providers.workbuddy.available = [{ id: 'demo-cached', dev: 'other' }]
  send(snap)
  assert.match(domTextOf(card()), /等待续期/)
  assert.doesNotMatch(domTextOf(card()), /待登录|重新登录|已登录|登录有效至|已启用/)
  assert.match(domTextOf(doc.getElementById('headline')), /0\/1/)
  doc.getElementById('tab-provider').click()
  assert.match(domTextOf(doc.querySelector('.provider-card')), /等待续期.*缓存目录/)
  assert.equal(doc.querySelector('.mp-pill'), null)
  assert.equal(doc.getElementById('tab-provider').querySelector('.count'), null)
  doc.getElementById('tab-accounts').click()
  account.routingEnabled = false
  send(snap)
  assert.match(domTextOf(card()), /等待续期.*手动停用/)
  account.needsLogin = true
  send(snap)
  assert.match(domTextOf(card()), /待登录.*手动停用/)
  assert.ok(card().querySelector('.login-start'))
})

test('re-login distinguishes renewable expiry, revoked authorization and confirmed success', () => {
  for (const [expired, needsLogin, notice] of [[true, false, '等待续期'], [false, true, '登录未完成'], [false, false, '已登录 主号']]) {
    const { doc, panel, account, begin, poll, send } = loginPanel({ expired: true })
    begin()
    send({ ...poll(), type: 'login.done', account: { ...account, expired, needsLogin } })
    const toast = doc.getElementById('toast')
    assert.ok((domTextOf(toast) + domTextOf(panel.querySelector('.login-card'))).includes(notice))
    assert.equal(toast.classList.contains('ok'), !expired && !needsLogin)
  }
})

test('signing in to an expired account keeps its id, edition and manual routing preference', () => {
  for (const disabled of [true, false]) {
    const { host, panel, snap, begin, send, poll, account } = loginPanel({ expired: true, disabled, intl: true })
    const card = () => panel.querySelector('.account-card')
    assert.match(domTextOf(card()), /待登录/)
    assert.equal(domTextOf(card()).includes('手动停用'), disabled)
    assert.equal(card().querySelector('.routing-toggle'), null)
    begin()
    assert.match(domTextOf(panel), /原账号「主号」/)
    Object.assign(account, { expired: false, routingEnabled: !disabled, routingAutoDisabled: false })
    send({ ...poll(), type: 'login.done', account })
    snap.data.logins = []
    send(snap)
    assert.equal(byClass(panel, 'account-card').length, 1)
    assert.equal(card().querySelector('.routing-toggle').getAttribute('aria-pressed'), String(!disabled))
    assert.equal(domTextOf(card()).includes('手动停用'), disabled)
    assert.doesNotMatch(domTextOf(card()), /待登录/)
    assert.equal(host.requests('account.toggle').length, 0)
  }
})

test('a different account in the completion message never confirms a re-login', () => {
  const { doc, panel, snap, begin, send, poll, account } = loginPanel({ expired: true })
  begin()
  send({ ...poll(), type: 'login.done', account: { ...account, id: 'other', expired: false } })
  snap.data.logins = []
  send(snap)
  assert.match(domTextOf(panel), /与原账号不一致/)
  assert.match(domTextOf(panel.querySelector('.account-card')), /待登录/)
  assert.equal(doc.getElementById('toast').textContent, '')
})

test('a hidden panel pauses login polling, and expiry without an id settles only the matching request', () => {
  const { doc, host, panel, snap, login, send, clock } = loginPanel({ empty: true })
  doc.hidden = true
  doc.dispatch('visibilitychange')
  doc.resetMetrics()
  snap.data.logins = [login, { ...login, id: 'second' }]
  send(snap)
  clock.advance(10000)
  assert.equal(host.requests('login.poll').length, 0)
  assert.equal(doc.metrics.mutations, 0)
  doc.hidden = false
  doc.dispatch('visibilitychange')
  clock.advance(1500)
  const [first, second] = host.requests('login.poll')
  send({ type: 'login.expired', requestId: first.requestId })
  assert.equal(byClass(panel, 'login-cancel').length, 1)
  send({ ...second, type: 'login.pending' })
  clock.advance(1500)
  assert.deepEqual(host.requests('login.poll').map(p => p.id), [login.id, 'second', 'second'])
  send({ type: 'login.gone', requestId: host.requests('login.poll').at(-1).requestId })
  assert.equal(panel.querySelector('.login-cancel'), null)
  assert.match(domTextOf(panel), /本次授权已结束/)
})

test('failed login start returns to the sign-in action and does not affect the saved account', () => {
  const { doc, panel, host, send } = loginPanel({ expired: true })
  panel.querySelector('.account-card').querySelector('.login-start').click()
  const { requestId } = host.requests('login.start')[0]
  send({ type: 'error', requestId, message: 'raw-example' })
  assert.match(domTextOf(panel), /登录未完成/)
  assert.doesNotMatch(domTextOf(doc.documentElement), /raw-example/)
  assert.equal(panel.querySelector('.login-start').disabled, false)
  assert.equal(host.requests('account.remove').length, 0)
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
  const keys = ['tabUsage', 'nonChatChina', 'nonChatIntl', 'liveLimitLabel', 'liveLimitHint', 'liveLimitApply', 'liveLimitRange', 'liveLimitUnit', 'usageTabTitle', 'usageTabHint', 'usageAccountsTitle', 'usageModelsTitle', 'usageKindsTitle', 'usageSourceTitle', 'usageTotalCredits', 'usageTotalCalls', 'usageTotalTokens', 'usageMediaCredits', 'usageMediaCalls', 'usageEstimated', 'usageNoData', 'usageNoDataDesc', 'usageNoCredits', 'usageCallsUnit', 'usageTokensUnit', 'usageCreditsUnit', 'usageEstTag', 'usageSourceHttp', 'usageSourceMcp', 'usageHistoryTitle', 'usageModelMedia', 'usageKindChat', 'usageKindImage', 'usageKindVideo', 'usageKindTts', 'usageKindAsr', 'usageKindEmbedding', 'usageKindMessages', 'usageKindResponses', 'login', 'loginSite', 'loginIntro', 'loginFailed', 'loginRetrying', 'loginExpired', 'loginCancel', 'loginCancelFailed', 'loginMismatch', 'loginRequired', 'authPaused', 'modelTools', 'modelTakesImages', 'routeManualTitle', 'routeManualPick', 'routeOrder', 'routeWeight', 'routeManualNote', 'routingHint', 'refreshSite', 'refreshSiteBusy']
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
  assert.ok(text.includes('今日签到待确认') && text.includes('每日自动签到'))
  assert.ok(text.indexOf('一键签到') < text.indexOf('今日定时') && text.indexOf('一键执行（签到+任务）') < text.indexOf('账号进度'))
  for (const name of ['猫猫旅行', 'Buddy 盲盒', '抽奖', '日常福利', '达标奖励']) assert.ok(text.includes(name))
  assert.ok(domTextOf(panel).includes('已领测试'))
  assert.equal(byClass(panel, 'task-fold').length, 0)
  assert.ok(!text.includes('自动旅行'))
  const first = host.requests('tasks.refresh')[0]
  assert.equal(first.includeTravel, true)
  assert.deepEqual(first.accountIds, ['wb_a'])
  host.emit({ ...msg, saved: 'tasks.refresh', requestId: first.requestId + 1 })
  clock.advance(80)
  assert.equal(buttonWith(panel, '刷新旅行').disabled, true, 'unrelated replies leave the read in flight')
  host.emit({ ...msg, saved: 'tasks.refresh', requestId: first.requestId })
  clock.advance(80)
  assert.equal(buttonWith(panel, '刷新旅行').disabled, false)
  buttonWith(panel, '刷新旅行').click()
  assert.ok(domTextOf(panel).includes('到站待领'))
  assert.equal(host.requests('tasks.refresh').at(-1).section, 'travel')
})

test('account cards keep model limits without routing cooldowns', () => {
  const { doc, clock, host } = bootPanel()
  const msg = snapshot()
  const a = msg.data.accounts[0]
  a.lastError = '真实错误 401'
  a.routingBlocks = ['', 'hy4.1-flash', 'deepseek'].map(model => ({ model, reason: 'model-quota', until: Date.now() + 60000 }))
  a.modelLimits = [{ model: 'hy4.1-flash', quota: 10, used: 3, hours: 24 }]
  host.emit(msg)
  clock.advance(80)
  const text = domTextOf(doc.getElementById('panel-accounts'))
  assert.doesNotMatch(text, /冷却至|路由冷却|转发身份|synthetic-profile-marker/)
  assert.match(text, /真实错误 401/)
  assert.match(text, /有限额模型/)
  assert.match(text, /hy4.1-flash/)
})

test('task refresh targets only eligible personal China accounts and keeps rewards read-only', () => {
  const { doc, host, clock } = bootPanel()
  const msg = snapshot()
  const a = msg.data.accounts[0]
  a.routingEnabled = false
  const other = [
    { id: 'abroad', name: 'Overseas', site: 'workbuddy-ai', intl: true },
    { id: 'enterprise', name: 'Company', enterprise: true },
    { id: 'key', name: 'Legacy key', isKey: true },
    { id: 'auth', name: 'Paused', authPaused: true },
    { id: 'expired', name: 'Old', expired: true },
    { id: 'revoked', name: 'Revoked', routingAutoDisabled: true },
  ]
  msg.data.accounts.push(...other.map(b => ({ ...a, ...b })))
  msg.data.tasks = { accounts: [{ id: a.id, name: a.name, open: [], done: [], sections: {
    travel: { items: [{ type: 'buddy', name: '小白' }, { type: 'travel', state: 'traveling' }] },
    box: { items: [{ type: 'quota', affordable: 8, limit: 3, cost: null }] },
    streak: { pending: [{}], items: [
      { type: 'energy', energy: 8 }, { type: 'streak', days: 6, cards: 1 },
      { type: 'tier', days: 7, pending: true, state: 'available' }, { type: 'lottery', enabled: false, chances: 0 },
    ] },
    benefits: { items: [{ type: 'compensation', done: true }, { type: 'campaign', name: '示例活动', state: 'manual' },
      { type: 'voucher', name: '示例券', unused: 2 }, { type: 'gift', action: 'gift' }] },
  } }, { id: 'abroad', name: 'unexpected', open: [], done: [] }] }
  host.emit(msg)
  clock.advance(80)
  doc.getElementById('tab-tasks').click()
  const panel = doc.getElementById('panel-tasks')
  const text = domTextOf(panel)
  for (const part of ['Overseas', '仅签到', '授权暂时受限', '小白', '旅行中', '未确认单次能量费用', '抽奖', '机会 0', '连签兑换',
    '补签卡 1', '结果待核对', '官方补偿', '示例活动', '活动券仅查询', '新手礼包']) assert.ok(text.includes(part), part)
  assert.doesNotMatch(text, /Company|Legacy key|Old|Revoked|unexpected|可兑换|可开 8/)
  const reply = () => {
    const last = host.requests('tasks.refresh').at(-1)
    assert.deepEqual(last.accountIds, [a.id], 'turning off chat does not turn off tasks')
    host.emit({ ...msg, saved: 'tasks.refresh', requestId: last.requestId })
    clock.advance(80)
  }
  reply()
  for (const [label, section] of [['成长任务', undefined], ['猫猫旅行', 'travel'], ['开盒额度', 'box'], ['连签兑换', 'streak'],
    ['日常福利', 'benefits'], ['官方补偿', 'benefits'], ['运营活动', 'benefits']]) {
    const card = byClass(panel, 'tc-panel').find(node => domTextOf(node.querySelector('h3')).includes(label))
    card.querySelector('button').click()
    const req = host.requests('tasks.refresh').at(-1)
    assert.equal(req.section, section)
    assert.equal(req.force, true)
    reply()
  }
  assert.deepEqual([...new Set(host.requests().filter(m => m.type.startsWith('tasks.') || m.type.startsWith('checkin.')).map(m => m.type))], ['tasks.refresh'])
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
