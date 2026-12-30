import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import { createFakeClock, createFakeDocument, createFakeHost } from './ui-dom.mjs'

const read = name => readFileSync(new URL('../sh.kettu/ui/' + name, import.meta.url), 'utf8')
const script = new vm.Script(read('panel.js'), { filename: 'panel.js' })
const html = read('panel.html')
const text = node => [node.textContent, ...node.children.map(text)].join('')
const button = (root, label) => {
  const found = root.querySelectorAll('button').find(b => text(b) === label)
  assert.ok(found, 'Missing button ' + label)
  return found
}

// Exercise the real message and click handlers with no native client or browser login.
function panel(options = {}) {
  const document = createFakeDocument()
  const host = createFakeHost(options)
  const clock = createFakeClock()
  const byId = id => document.getElementById(id)
  for (const [, tag, id] of html.matchAll(/<(\w+)\s[^>]*?\bid="([\w-]+)"/g)) {
    const node = document.createElement(tag)
    node.setAttribute('id', id)
    document.documentElement.append(node)
  }
  document.hidden = !!options.hidden
  script.runInNewContext({
    document, kettu: host.kettu,
    setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    setInterval: clock.setInterval, clearInterval: clock.clearInterval,
  })
  function emit(message) {
    host.emit(structuredClone(message))
    clock.advance(90)
  }
  function snapshot(accounts = [], patch = {}, ack = {}) {
    emit({ type: 'snapshot', ...ack, data: {
      version: 'fixture', accounts, settings: {}, providers: {}, live: [], log: [],
      codebuddy: { pending: false, available: true }, ...patch,
    } })
  }
  const tab = name => { byId('tab-' + name).click(); return byId('panel-' + name) }
  const main = byId('panel-accounts')
  const cards = () => main.querySelectorAll('.account-card')
  return { document, clock, host, byId, tab, emit, snapshot, main, cards }
}

const account = (id, status = 'ready', patch = {}) => ({
  id, name: 'Demo ' + id, site: 'workbuddy', routingEnabled: true,
  codebuddy: { status, enabled: status === 'ready' }, ...patch,
})
const pending = { codebuddy: { available: true, pending: true } }

test('one browser sign-in, cancel once, then add two accounts without extra activation', () => {
  const { host, byId, snapshot, main, cards } = panel()
  assert.ok(main.querySelector('.boot-skeleton'))
  snapshot()
  assert.equal(byId('title').textContent, 'CodeBuddy')
  assert.equal(main.querySelectorAll('button').length, 1)
  const login = button(main, '登录 CodeBuddy')
  assert.ok(login.classList.contains('primary'))
  login.click()
  login.click()
  assert.match(text(main), /等待浏览器授权/)
  snapshot([], pending)
  const cancel = button(main, '取消登录')
  cancel.click()
  cancel.click()
  assert.equal(main.querySelector('.codebuddy-cancel').disabled, true)
  snapshot([], {}, { saved: 'codebuddy.cancel' })
  assert.deepEqual(host.posted, [{ type: 'hello' }, { type: 'codebuddy.login' }, { type: 'codebuddy.cancel' }])
  for (const accounts of [[account('a')], [account('a'), account('b')]]) {
    host.clearPosted()
    button(main, '登录 CodeBuddy').click()
    snapshot(accounts, {}, { saved: 'codebuddy.login' })
    assert.deepEqual(host.posted, [{ type: 'codebuddy.login' }])
    assert.equal(main.querySelectorAll('.codebuddy-login').length, 1)
    assert.equal(cards().length, accounts.length)
    for (const card of cards()) assert.equal(text(card.querySelector('.codebuddy-status')), '可用')
  }
  assert.equal(byId('headline').textContent, '2/2 个账号可用')
  assert.match(text(main), /图片输入.*模型.*权限.*工具调用由调用方执行/)
})

test('old browser sessions do not confer readiness and ready accounts keep manual routing preferences', () => {
  const { host, byId, snapshot, main, cards } = panel()
  const legacy = { id: 'old', name: 'Demo old', expired: false, site: 'workbuddy-ai', isKey: true }
  const rows = [
    account('a', 'ready', { expired: true, lastError: 'obsolete', routingAutoDisabled: true }),
    account('b', 'ready', { routingEnabled: false }),
    account('c', 'login', { windowsCLI: { enabled: true, status: 'verified' } }),
    legacy,
    account('d', 'ready', { credits: { total: 12 }, modelLimits: [{ name: 'Demo limit', quota: 200, used: 20 }] }),
  ]
  snapshot(rows)
  assert.equal(byId('headline').textContent, '1/5 个账号可用')
  assert.deepEqual(cards().map(card => text(card.querySelector('.codebuddy-status'))), ['可用', '已登录', '待登录', '仅保留历史', '已登录'])
  assert.doesNotMatch(text(main), /obsolete|过期|吊销|令牌|签到/)
  assert.match(text(cards()[4]), /预留 20 积分.*Demo limit/)
  assert.equal(cards()[1].querySelector('.codebuddy-login'), null)
  assert.equal(cards()[1].querySelector('.routing-toggle').getAttribute('aria-pressed'), 'false')
  assert.equal(cards()[2].querySelector('.routing-toggle'), null)
  button(cards()[1], '路由已停用').click()
  assert.deepEqual(host.requests('account.toggle'), [{ type: 'account.toggle', id: 'b', enabled: true }])
  snapshot(rows)
  assert.equal(cards()[3].querySelector('.codebuddy-login'), null)
  snapshot([rows[0],rows[1],rows[2],account('old','login'),rows[4]])
  button(cards()[3], '登录 CodeBuddy').click()
  assert.deepEqual(host.requests('codebuddy.login'), [{ type: 'codebuddy.login', id: 'old' }])
  assert.match(text(main.querySelector('.login-card')), /Demo old/)
  assert.equal(cards()[2].querySelector('.codebuddy-login').disabled, true)
  assert.equal(cards()[3].querySelector('.account-remove').disabled, true)
  snapshot([rows[0], rows[1], rows[2], account('old', 'pending'), rows[4]], pending)
  assert.match(text(cards()[3]), /等待浏览器授权/)
  snapshot([rows[0], rows[1], rows[2], account('old'), rows[4]])
  assert.equal(byId('headline').textContent, '2/5 个账号可用')
  assert.equal(cards()[3].querySelector('.codebuddy-login'), null)
  assert.equal(host.requests('account.remove').length, 0)
})

test('a previous snapshot can carry a verified or restored CLI grant but no implicit browser grants', () => {
  const { snapshot, byId, host } = panel()
  const grants = [{ enabled: true, status: 'verified' }, { enabled: true, independent: true },
    { enabled: true, status: 'changed' }, { enabled: false, status: 'verified' }, null]
  snapshot(grants.map((windowsCLI, index) => ({ id: 'old-' + index, name: 'Fixture', windowsCLI, expired: false })), { codebuddy: undefined })
  assert.equal(byId('headline').textContent, '2/5 个账号可用')
  assert.deepEqual(host.posted, [{ type: 'hello' }])
})

test('unavailable CLI, account errors, cancelled approval and retry do not expose authorization details', () => {
  const { main, cards, snapshot, byId, emit, host } = panel({ locale: 'en' })
  snapshot([account('a')], { codebuddy: { available: false, pending: false } })
  assert.match(text(main), /unavailable/)
  assert.equal(byId('headline').textContent, '0/1 accounts ready')
  const login = button(main, 'Sign in to CodeBuddy')
  assert.equal(login.disabled, true)
  login.click()
  assert.equal(host.requests('codebuddy.login').length, 0)
  snapshot([account('a', 'pending')], pending)
  button(main, 'Cancel sign-in').click()
  emit({ type: 'error', saved: 'codebuddy.cancel', message: 'untrusted detail' })
  assert.equal(button(main, 'Cancel sign-in').disabled, false)
  assert.match(text(main), /Could not cancel/)
  button(main, 'Cancel sign-in').click()
  snapshot([account('a', 'login')])
  button(cards()[0], 'Sign in to CodeBuddy').click()
  snapshot([account('a', 'pending')], pending)
  emit({ type: 'error', saved: 'codebuddy.login', message: 'untrusted detail' })
  assert.match(text(main), /sign-in failed/i)
  assert.equal(button(cards()[0], 'Sign in to CodeBuddy').disabled, false)
  const safe = 'Choose the matching account <demo>'
  snapshot([account('a', 'error', { codebuddy: { enabled: true, status: 'error', error: safe } })])
  const warning = cards()[0].querySelector('.account-error')
  assert.equal(warning.textContent, safe)
  assert.equal(warning.innerHTML, '')
  assert.doesNotMatch(text(main) + text(byId('toast')), /untrusted detail/)
})

test('removal requires separate confirmation, can be cancelled, and recovers after an error', () => {
  const { cards, snapshot, host, emit, tab, byId } = panel()
  const rows = [account('a'), account('b')]
  snapshot(rows)
  button(cards()[1], '移除').click()
  assert.match(text(cards()[1]), /Demo b.*停止.*登录.*其他客户端/)
  button(cards()[1], '取消').click()
  button(cards()[1], '移除').click()
  tab('log')
  tab('accounts')
  assert.equal(cards()[1].querySelector('.danger'), null)
  assert.equal(host.requests('account.remove').length, 0)
  button(cards()[1], '移除').click()
  const confirm = button(cards()[1], '确认移除')
  confirm.click()
  confirm.click()
  assert.deepEqual(host.requests('account.remove'), [{ type: 'account.remove', id: 'b' }])
  assert.equal(cards().length, 2)
  emit({ type: 'error', saved: 'account.remove', message: '未能移除' })
  assert.equal(byId('toast').textContent, '未能移除')
  assert.equal(button(cards()[1], '移除').disabled, false)
  assert.equal(host.requests('codebuddy.login').length, 0)
})

test('old fields never reopen retired controls or trigger old polling, including after hidden updates', () => {
  const { document, clock, host, byId, main, snapshot, tab } = panel({ hidden: true })
  assert.deepEqual(host.posted, [])
  assert.equal(clock.activeCount(), 0)
  document.hidden = false
  document.dispatch('visibilitychange')
  assert.deepEqual(host.posted, [{ type: 'hello' }])
  const old = {
    logins: [{ id: 'retired', url: 'obsolete-field' }],
    deviceToken: { ready: true, source: 'obsolete-field' },
    tasks: { accounts: [{ open: [{ name: 'obsolete-field' }] }] },
    job: { kind: 'checkin', state: 'running' }, busy: true,
    access: { enabled: false },
    settings: { autoCheckin: true, checkinTime: '09:05', mediaCatalog: true, loginWarmupMinutes: 60 },
    providers: {
      workbuddy: { enabled: true, registered: true, name: 'obsolete-field', baseUrl: 'obsolete-field', models: 0,
        available: [], media: [{ title: 'obsolete-field' }], services: [{ title: 'obsolete-field' }] },
      'workbuddy-ai': { enabled: true, registered: true, name: 'obsolete-field', lastError: 'obsolete-field' },
    },
  }
  const rows = [account('a', 'ready', { userAgent: 'obsolete-field', identity: 'desktop', checkin: { outcome: 'claimed' } })]
  snapshot(rows, old)
  assert.ok(!byId('tab-tasks') || byId('tab-tasks').hidden)
  byId('tab-tasks')?.click()
  assert.equal(byId('tab-accounts').getAttribute('aria-selected'), 'true')
  assert.doesNotMatch(text(main) + text(tab('provider')), /obsolete-field|签到|转发身份|独立登录|默认登录|工作台|核验|令牌|一键导入|预热|API Key|UA|WorkBuddy|国际版/)
  clock.advance(90000)
  assert.deepEqual(host.posted, [{ type: 'hello' }])
  tab('accounts')
  button(main, '登录 CodeBuddy').click()
  document.hidden = true
  document.dispatch('visibilitychange')
  host.clearPosted()
  document.resetMetrics()
  snapshot(rows, { ...old, ...pending })
  snapshot([...rows, account('b')], old)
  host.setLocale('en-US')
  host.setTheme('light')
  clock.advance(15000)
  assert.equal(document.metrics.mutations, 0)
  assert.deepEqual(host.posted, [])
  document.hidden = false
  document.dispatch('visibilitychange')
  assert.equal(document.documentElement.getAttribute('data-wb-theme'), 'light')
  assert.equal(byId('headline').textContent, '2/2 accounts ready')
  assert.match(text(main), /Image input.*calling client runs tools/)
  assert.equal(main.querySelector('.codebuddy-cancel'), null)
  assert.deepEqual(host.posted, [{ type: 'snapshot' }])
})

test('routing and model selections use the original site key and retain disabled and historical accounts', () => {
  const { snapshot, tab, host, cards } = panel({ locale: 'en' })
  const rows = [account('a'), account('b', 'ready', { routingEnabled: false }), account('c', 'login')]
  const old = { enabled: false, weight: 7, order: 1 }
  const routing = { mode: 'smart', accounts: { b: old, c: old }, manual: { 'workbuddy-ai': 'c' } }
  const settings = { routing, registerProviders: true, mediaCatalog: true, loginWarmupMinutes: 30 }
  const providers = { workbuddy: { enabled: true, registered: true, models: 2, available: [
    { id: 'first', images: true }, { id: 'second' },
  ] } }
  snapshot(rows, { settings, providers })
  const models = tab('provider')
  const route = models.querySelector('.routing-card')
  assert.equal(button(route, 'Smart').getAttribute('aria-pressed'), 'true')
  assert.equal(route.querySelectorAll('.route-account').length, 2)
  assert.match(text(route), /conversation_id/)
  button(route, 'Manual').click()
  const select = models.querySelector('.route-manual-select')
  assert.equal(select.querySelectorAll('option').length, 3)
  assert.equal(select.querySelectorAll('option')[2].disabled, true)
  select.value = 'a'
  select.dispatch('change')
  snapshot(rows, { settings, providers })
  button(models, 'Save routing').click()
  const saved = host.requests('routing.save')[0]
  assert.deepEqual(saved.routing, { mode: 'manual', accounts: routing.accounts, manual: { workbuddy: 'a', 'workbuddy-ai': 'c' } })
  assert.match(text(models.querySelector('.mp-pill')), /Image input/)
  models.querySelector('.mp-pill').click()
  assert.deepEqual(host.requests('models.save'), [{ type: 'models.save', site: 'workbuddy', ids: ['second'] }])
  models.querySelector('.switch').click()
  button(models, 'Save settings').click()
  const prefs = host.requests('prefs.save')[0]
  assert.equal(prefs.scope, 'models')
  assert.deepEqual(prefs.prefs, { registerProviders: false })
  models.querySelector('.switch').click()
  snapshot(rows, { settings: { ...settings, registerProviders: false }, providers }, { saved: 'prefs.save', requestId: prefs.requestId })
  assert.equal(models.querySelector('.switch').getAttribute('aria-checked'), 'true')
  tab('accounts')
  cards()[0].querySelector('.routing-toggle').click()
  assert.deepEqual(host.requests('account.toggle'), [{ type: 'account.toggle', id: 'a', enabled: false }])
})

test('historical usage and live account attribution remain visible without showing the client profile', () => {
  const { snapshot, tab, host, main } = panel()
  const rows = [account('a', 'ready', { userAgent: 'obsolete-field' }), account('old', 'login')]
  const usage = {
    total: 2.5, callsTotal: 1, tokensTotal: 88,
    accounts: [{ name: 'Demo old', credits: 2.5, calls: 1 }],
    models: [{ model: 'archived-image', media: true, kind: 'image', credits: 2.5, calls: 1 }],
    kinds: [{ kind: 'image', credits: 2.5, calls: 1 }],
  }
  const live = [{ id: 'local-1', localCLI: true, site: 'workbuddy', state: 'done', status: 200, model: 'example',
    accountName: 'Demo a', accountId: 'a', startedAt: 10000, durationMs: 350, usage: { total_tokens: 88 } }]
  snapshot(rows, { usage, live, creditUsage: { total: 2.5, estimated: 0.5, count: 1 } })
  assert.match(text(main.querySelector('.stat-used')), /2\.5.*0\.5/)
  main.querySelector('.pin-toggle').click()
  assert.deepEqual(host.requests('statusbar.pin'), [{ type: 'statusbar.pin', enabled: false, locale: 'zh-CN' }])
  assert.match(text(tab('usage')), /Demo old.*archived-image.*图片/)
  const feed = tab('live')
  assert.match(text(feed.querySelector('.live-entry')), /Demo a.*CodeBuddy.*HTTP 200/)
  assert.match(text(feed.querySelector('.request-detail')), /88/)
  assert.doesNotMatch(text(feed), /obsolete-field|UA/)
  assert.equal(host.requests('live.poll').length, 1)
})

test('an idle day still displays historical usage for accounts waiting to sign in', () => {
  const { snapshot, tab, host } = panel()
  const usage = { day: '2026-12-15', total: 0, callsTotal: 0,
    history: [{ day: '2026-12-14', count: 0, total: 2.5 }] }
  snapshot([account('old', 'login')], { usage })
  const page = tab('usage')
  assert.match(text(page), /今日还没有消耗记录/)
  assert.match(page.querySelector('.usage-history-col').getAttribute('title'), /2026-12-14.*2\.5/)
  assert.deepEqual(host.posted, [{ type: 'hello' }])
})

test('only opening Settings requests access data and the legacy client addresses remain usable', () => {
  const { host, snapshot, emit, tab } = panel()
  const summary = { enabled: false, hasKey: true, port: 57675 }
  snapshot([], { access: summary })
  assert.equal(host.requests('access.get').length, 0)
  const settings = tab('settings')
  assert.equal(host.requests('access.get').length, 1)
  const base = 'http://127.0.0.1:57675/workbuddy/v1'
  const url = base + '/chat/completions'
  emit({ type: 'access', data: { ...summary, running: true, base: { loopback: base },
    authHeader: 'fixture-header', key: 'fixture-placeholder', endpoints: { loopback: [
      { id: 'chat', method: 'POST', url }, { id: 'images', method: 'POST', url: 'retired-endpoint' },
    ] } } })
  assert.ok(text(settings).includes(url))
  assert.doesNotMatch(text(settings), /fixture-header|fixture-placeholder|retired-endpoint|设备令牌|签到/)
  assert.equal(settings.querySelector('.access-key-input').value, '')
  settings.querySelector('.access-ep').querySelector('button').click()
  assert.deepEqual(host.requests('access.copy'), [{ type: 'access.copy', kind: 'endpoint', host: 'loopback', id: 'chat' }])
  const field = settings.querySelector('.access-lanip-input')
  field.value = '192.168.0.2'
  field.dispatch('input')
  snapshot([account('new')], { access: summary })
  assert.equal(settings.querySelector('.access-lanip-input').value, '192.168.0.2')
  assert.equal(host.requests('access.get').length, 1)
  tab('accounts')
  assert.equal(settings.childElementCount, 0)
})
