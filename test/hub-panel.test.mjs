import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { createFakeClock, createFakeDocument, createFakeHost } from './ui-dom.mjs'

const source = readFileSync(new URL('../sh.kettu/ui/panel.js', import.meta.url), 'utf8')
const html = readFileSync(new URL('../sh.kettu/ui/panel.html', import.meta.url), 'utf8')
const text = node => [node.textContent, ...node.children.map(text)].filter(Boolean).join(' ')
const button = (node, name) => node.querySelectorAll('button').find(b => text(b).trim() === name)
const set = (input, value, event = 'input') => { input.value = value; input.dispatch(event) }
const now = Date.parse('2026-12-31T00:20:00+08:00')
const day = '2026-12-31'
const cn = 'workbuddy', intl = 'workbuddy-ai'
const order = ['model_fallback', 'realm_fallback']

function mount() {
  const document = createFakeDocument(), clock = createFakeClock(), host = createFakeHost()
  const get = id => document.getElementById(id)
  for (const [, tag, id] of html.matchAll(/<(\w+)[^>]*? id="([^"]+)"/g)) {
    const node = document.createElement(tag)
    node.setAttribute('id', id)
    document.app.append(node)
  }
  vm.runInNewContext(source, { document, kettu: host.kettu, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    setInterval: clock.setInterval, clearInterval: clock.clearInterval, Date: class extends Date { static now() { return now + clock.now() } } })
  const data = {
    accounts: [{ id: 'a', site: cn, name: 'Alpha', tags: ['blue', 'green'], credits: { total: 80 }, routingEnabled: true },
      { id: 'b', site: intl, intl: true, name: 'Beta', tags: ['red'], routingEnabled: false },
      { id: 'c', site: cn, name: 'Gamma', enterprise: true, tags: ['green'], needsLogin: true }],
    settings: { routing: { mode: 'smart', accounts: {}, manual: {} }, checkinTimes: ['09:05'] },
    log: [], tasks: { accounts: [] }, providers: {}, now, logins: [], live: [], access: { keyTail: 'private-fixture' },
  }
  const send = message => { host.emit(structuredClone(message)); clock.advance(80) }
  const snap = extra => send({ type: 'snapshot', data, ...extra })
  const tab = name => { get('tab-' + name).click(); return get('panel-' + name) }
  const last = type => host.requests(type).at(-1)
  snap()
  host.clearPosted()
  return { clock, host, document, data, get, send, snap, tab, last }
}

test('account cards keep catalogue, unknown chat, channel rejection and tool-free delivery distinct', () => {
  const { data, snap, tab } = mount()
  const panel = tab('accounts')
  data.accounts[0].catalogCheck = { kind: 'ok', httpStatus: 200, at: now }
  snap()
  assert.match(text(panel), /目录核验：正常/)
  assert.match(text(panel), /暂无本次登录的结果；目录成功不代表聊天通过/)
  data.accounts[0].lastChat = { kind: 'channel-rejected', model: '<fixture>', httpStatus: 400, tools: 386, at: now }
  snap()
  assert.match(text(panel), /本次调用渠道被拒绝 · 11128 · 未重试.*HTTP 400.*工具 386/)
  assert.equal(panel.querySelector('fixture'), null)
  assert.equal(data.accounts[0].routingEnabled, true)
  data.accounts[0].lastChat = { kind: 'delivered', model: 'fixture', httpStatus: 200, tools: 0, at: now }
  snap()
  assert.match(text(panel), /最近聊天：已交付.*HTTP 200.*工具 0/)
  assert.doesNotMatch(text(panel), /11128/)
})

test('routing keeps fixed steps separate and sends only the current draft for a read-only preview', () => {
  const { get, data, host, last, tab, send, snap } = mount()
  const panel = tab('routing')
  assert.match(text(panel), /暂无站点队列数据/)
  assert.equal(panel.querySelector('.route-locked').querySelector('button'), null)
  get('route-slow').click()
  get('route-expiring').click()
  get('route-override').click()
  get('route-local-realm_fallback').click()
  get('route-realm').click()
  panel.querySelector('.route-add').click()
  set(get('route-source-0'), 'main')
  set(get('route-targets-0'), 'other， alternative')
  for (const invalid of ['', '0', '101', '2.5']) {
    set(get('route-max'), invalid)
    panel.querySelector('.route-save').click()
    assert.equal(last('routing.save'), undefined)
  }
  set(get('route-max'), '9')
  set(get('route-preview-model'), 'main')
  set(get('route-preview-site'), cn, 'change')
  set(get('route-preview-keyId'), 'local', 'change')
  panel.querySelector('.route-preview').click()
  const first = last('routing.preview')
  assert.deepEqual([first.keyId, first.site, first.model], ['local', cn, 'main'])
  assert.deepEqual(first.routing, { mode: 'smart', accounts: { b: { enabled: false } }, manual: {},
    slowMode: { enabled: true, preferExpiring: true, maxConcurrent: 9 }, order, keyOrders: { local: order.toReversed() },
    modelFallbacks: { main: ['other', 'alternative'] }, realmFallback: true })
  assert.deepEqual(host.requests().map(x => x.type), ['snapshot', 'routing.preview'])
  assert.doesNotMatch(JSON.stringify(first) + text(panel), /private-fixture/)
  const result = requestId => send({ type: 'routing.preview', requestId, data: {
    steps: [{ id: 'account', locked: true, label: '账号选择', reason: 'smart' }], selected: { accountId: 'a', site: cn, model: 'other' },
    candidates: [{ accountId: 'b', site: intl, model: 'main', eligible: false, reason: 'disabled' }],
  } })
  set(get('route-preview-model'), 'changed')
  result(first.requestId)
  assert.equal(text(get('route-result')), '')
  panel.querySelector('.route-preview').click()
  result(last('routing.preview').requestId)
  assert.match(text(get('route-result')), /选中.*Alpha.*other.*账号调度.*固定.*跳过.*Beta.*已禁用/)
  data.settings.routing.mode = 'weight'
  data.settings.routing.accounts.a = { enabled: false, weight: 4 }
  data.accounts[0].routingEnabled = false
  snap()
  panel.querySelector('.route-save').click()
  const save = last('routing.save')
  assert.deepEqual(save.routing.accounts.a, { enabled: false, weight: 4 })
  assert.equal(save.routing.mode, 'weight')
  assert.equal(save.routing.slowMode.maxConcurrent, 9)
  set(get('route-max'), '7')
  snap({ saved: save.type, requestId: save.requestId })
  assert.equal(get('route-max').value, '7')
  panel.querySelector('.route-reset').click()
  panel.querySelector('.route-save').click()
  assert.deepEqual(last('routing.save').routing.slowMode, { enabled: false, maxConcurrent: 1, preferExpiring: false })
  assert.deepEqual(last('routing.save').routing.keyOrders, {})
  assert.equal(last('routing.save').routing.realmFallback, false)
})

test('routing updates the visible queue only and validates editable model pairs', () => {
  const { data, get, clock, host, document, tab, snap, last } = mount()
  const panel = tab('routing')
  panel.querySelector('.route-add').click()
  const source = get('route-source-0')
  data.routingCenter = { stats24h: { requests: 9, successes: 7, failures: 2, modelFallbacks: 1, realmFallbacks: 0, queued: 5 },
    channels: [{ site: cn, active: 2, waiting: 3, accountId: 'a' }, { site: intl, active: 0, waiting: 0 }] }
  snap({ requestId: last('snapshot').requestId })
  assert.equal(get('route-source-0'), source)
  assert.match(text(panel), /请求数 9.*排队中.*Alpha.*等待 3.*空闲/)
  set(source, 'main')
  for (const targets of ['main', '', 'main,MAIN']) {
    set(get('route-targets-0'), targets)
    panel.querySelector('.route-save').click()
    assert.equal(last('routing.save'), undefined)
  }
  host.setLocale('en')
  assert.match(text(panel), /Site fallback.*Slow mode.*Route preview/)
  clock.advance(7000)
  assert.equal(host.requests('snapshot').length, 2)
  document.hidden = true
  document.dispatch('visibilitychange')
  document.resetMetrics()
  data.routingCenter.channels[0].waiting = 5
  snap({ requestId: last('snapshot').requestId })
  clock.advance(61000)
  assert.equal(host.requests('snapshot').length, 2)
  assert.equal(document.metrics.mutations, 0)
  document.hidden = false
  document.dispatch('visibilitychange')
  assert.match(text(panel), /Waiting 5/)
})

test('account filters use per-column unions, intersections and linked counts including zero hits', () => {
  const { get, host, snap, data } = mount()
  const panel = get('panel-accounts')
  const names = () => panel.querySelectorAll('.account-name').map(text)
  const choice = name => panel.querySelectorAll('.filter-option').find(el => text(el.querySelector('span')) === name)
  const check = name => {
    const field = choice(name).querySelector('input')
    field.checked = !field.checked
    field.dispatch('change')
  }
  assert.equal(panel.querySelectorAll('.filter-field').length, 7)
  get('filter-tags').click()
  assert.equal(text(choice('green').querySelector('b')), '2')
  check('blue')
  check('red')
  assert.deepEqual(names(), ['Alpha', 'Beta'])
  get('filter-channel').click()
  choice('国内版').querySelector('.filter-only').click()
  assert.deepEqual(names(), ['Alpha'])
  get('filter-tags').click()
  assert.equal(text(choice('red').querySelector('b')), '0')
  assert.equal(choice('red').querySelector('input').checked, true)
  check('blue')
  assert.deepEqual(names(), [])
  assert.match(text(panel), /没有符合查找/)
  set(get('filter-search'), 'gree')
  button(panel, '全选').click()
  assert.deepEqual(names(), ['Alpha', 'Gamma'])
  button(panel, '反选').click()
  assert.deepEqual(names(), [])
  button(panel, '清空').click()
  assert.deepEqual(names(), ['Alpha', 'Gamma'])
  button(panel, '清空条件').click()
  assert.deepEqual(names(), ['Alpha', 'Beta', 'Gamma'])
  data.accounts[0].checkin = { day, outcome: 'claimed' }
  data.tasks.accounts = [{ id: 'a', open: [{ action: 'claim' }] }]
  snap()
  get('filter-activity').click()
  choice('有待领奖励').querySelector('.filter-only').click()
  host.setLocale('en')
  assert.deepEqual(names(), ['Alpha'])
  assert.ok(choice('Checked in today'))
  assert.equal(host.requests().length, 0)
})

test('tag edits are correlated and credit packages and points never inflate credit totals', () => {
  const { host, get, data, snap, last, send } = mount()
  data.accounts[0].credits = { total: 80, resourcePointsRemain: 0, dailySlicePackages: [
    { name: 'Example', remain: 12, expiresAt: now }, { name: 'invalid', remain: -8 },
  ] }
  snap()
  const card = () => get('panel-accounts').querySelector('.account-card')
  assert.match(text(card()), /资源点.*分日额度包.*Example.*12 积分.*2026-12-31 00:20 UTC\+8/)
  assert.doesNotMatch(text(card()), /invalid/)
  assert.equal(get('panel-accounts').querySelectorAll('.stat-value')[3].textContent, '80')
  assert.equal(get('panel-accounts').querySelectorAll('.resource-points').length, 1)
  card().querySelector('.tags-edit').click()
  set(get('tags-a'), 'blue， blue,  yellow ')
  card().querySelector('.tags-save').click()
  const edit = last('account.tags')
  assert.deepEqual(edit, { type: 'account.tags', id: 'a', requestId: edit.requestId, tags: ['blue', 'yellow'] })
  set(get('tags-a'), 'new draft')
  data.accounts[0].tags = edit.tags
  snap({ requestId: edit.requestId })
  assert.equal(get('tags-a').value, 'new draft')
  card().querySelector('.tags-save').click()
  send({ type: 'error', requestId: last('account.tags').requestId, message: 'raw-example' })
  assert.match(text(card()), /保存失败/)
  assert.doesNotMatch(text(get('toast')), /raw-example/)
  set(get('tags-a'), '')
  card().querySelector('.tags-save').click()
  assert.deepEqual(last('account.tags').tags, [])
  data.accounts[0].tags = []
  snap({ requestId: last('account.tags').requestId })
  assert.equal(card().querySelector('.tag-input'), null)
  assert.equal(card().querySelector('.account-tag'), null)
  assert.equal(host.requests('routing.save').length, 0)
})

test('task actions are explicit, scoped to the visible eligible accounts and locked until a matching receipt', () => {
  const { host, get, data, snap, send, last, tab } = mount()
  const failed = { day, outcome: 'failed' }
  for (const a of data.accounts) a.checkin = failed
  data.accounts.push(...[
    { id: 'paused', authPaused: true }, { id: 'revoked', needsLogin: true }, { id: 'key', isKey: true },
    { id: 'blocked', checkin: { day, outcome: 'blocked' } }, { id: 'denied', checkin: { ...failed, authRefused: true } },
    { id: 'success', checkin: { day, outcome: 'claimed' } }, { id: 'old', checkin: { day: '2026-12-30', outcome: 'failed' } },
  ].map(row => ({ name: row.id, site: cn, checkin: failed, ...row })))
  data.job = { kind: 'checkin', state: 'failed', startedAt: now, results: ['a', 'b', 'success'].map(accountId => ({ accountId, ok: false })) }
  snap()
  const panel = tab('tasks')
  assert.deepEqual(host.requests().map(r => r.type), ['tasks.refresh'])
  assert.equal(panel.querySelector('.tc-sweepEligible').disabled, true)
  snap({ saved: 'tasks.refresh', requestId: last('tasks.refresh').requestId })
  assert.equal(panel.querySelectorAll('.tc-retry-one').length, 2)
  set(get('task-site'), intl, 'change')
  assert.equal(panel.querySelectorAll('.tc-retry-one').length, 1)
  assert.equal(panel.querySelector('.tc-sweepEligible'), null)
  panel.querySelector('.tc-retry-one').click()
  const single = last('tasks.retryFailed')
  assert.deepEqual(single.accountIds, ['b'])
  send({ type: 'error', requestId: single.requestId, message: 'unsafe error' })
  assert.match(text(panel.querySelector('.tc-batch')), /执行失败/)
  assert.doesNotMatch(text(panel), /unsafe error/)
  set(get('task-site'), '', 'change')
  button(panel, '执行记录').click()
  panel.querySelector('.tc-retryFailed').click()
  const retry = last('tasks.retryFailed')
  assert.deepEqual(retry.accountIds, ['a', 'b'])
  const progress = { type: 'tasks.progress', requestId: retry.requestId, data: { done: 1, total: 2, success: 0, failed: 1, accountId: 'a' } }
  send({ ...progress, requestId: single.requestId })
  assert.match(text(panel.querySelector('.tc-batch')), /0\/2/)
  send(progress)
  assert.match(text(panel.querySelector('.tc-batch')), /1\/2.*Alpha.*失败 1/)
  snap({ requestId: retry.requestId, saved: 'tasks.refresh' })
  panel.querySelector('.tc-sweepEligible').click()
  assert.equal(last('tasks.sweepEligible'), undefined)
  send({ ...progress, data: { done: 2, total: 2, success: 1, failed: 1, accountId: 'b' } })
  send(progress)
  data.accounts[1].checkin = { day, outcome: 'done' }
  snap({ saved: retry.type, requestId: retry.requestId })
  assert.match(text(panel.querySelector('.tc-batch')), /2\/2.*成功 1.*失败 1.*存在失败项/)
  assert.equal(panel.querySelectorAll('.tc-retry-one').length, 1)
  panel.querySelector('.tc-sweepEligible').click()
  const sweep = last('tasks.sweepEligible')
  assert.deepEqual(sweep.accountIds, ['a', 'success', 'old'])
  assert.equal(host.requests('tasks.refresh').length, 1)
  assert.equal(host.requests('checkin.run').length, 0)
  assert.equal(host.requests('tasks.reward').length, 0)
})

test('login polls recover after 60 seconds and a stale reply cannot settle the replacing generation', () => {
  const { host, data, get, clock, send, last, snap } = mount()
  const panel = get('panel-accounts')
  panel.querySelector('.login-start').click()
  const start = last('login.start')
  const login = { site: cn, id: 'login-a', createdAt: now, expiresAt: now + 300000 }
  send({ type: 'login.started', login, requestId: start.requestId })
  data.logins = [login]
  snap({ requestId: start.requestId })
  clock.advance(1500)
  const first = last('login.poll')
  assert.equal(first.id, login.id)
  clock.advance(59000)
  assert.equal(host.requests('login.poll').length, 1)
  clock.advance(1500)
  const second = last('login.poll')
  assert.notEqual(second.requestId, first.requestId)
  send({ ...first, type: 'login.done', account: data.accounts[0] })
  send({ type: 'snapshot', requestId: first.requestId, data: { ...data, logins: [], accounts: [] } })
  send({ type: 'error', requestId: first.requestId, message: 'unsafe late reply' })
  clock.advance(3000)
  assert.equal(last('login.poll').requestId, second.requestId)
  assert.equal(panel.querySelectorAll('.account-card').length, 3)
  assert.equal(text(get('toast')), '')
  send({ ...second, type: 'login.pending' })
  clock.advance(1500)
  assert.equal(host.requests('login.poll').length, 3)
  const third = last('login.poll')
  panel.querySelector('.login-cancel').click()
  const cancel = last('login.cancel')
  data.logins = []
  snap({ requestId: cancel.requestId })
  panel.querySelector('.login-start').click()
  const fresh = last('login.start')
  const next = { ...login, id: 'login-b', createdAt: now + clock.now() }
  send({ type: 'login.started', login: next, requestId: fresh.requestId })
  send({ type: 'login.expired', requestId: third.requestId })
  send({ type: 'snapshot', data: { ...data, logins: [login] }, requestId: third.requestId })
  clock.advance(1500)
  assert.equal(last('login.poll').id, next.id)
  assert.equal(panel.querySelectorAll('.login-cancel').length, 1)
  assert.doesNotMatch(text(panel), /授权已超时/)
})

test('a lost login start or cancel never locks the retry button', () => {
  const { get, clock, send, last } = mount()
  const panel = get('panel-accounts')
  panel.querySelector('.login-start').click()
  const stalled = last('login.start')
  clock.advance(61000)
  assert.equal(panel.querySelector('.login-start').disabled, false)
  panel.querySelector('.login-start').click()
  const current = last('login.start')
  send({ type: 'login.started', requestId: stalled.requestId, login: { id: 'stalled', site: cn } })
  send({ type: 'login.started', requestId: current.requestId, login: { id: 'current', site: cn } })
  panel.querySelector('.login-cancel').click()
  const cancel = last('login.cancel')
  assert.equal(cancel.id, 'current')
  clock.advance(62000)
  assert.equal(panel.querySelector('.login-cancel').disabled, false)
  panel.querySelector('.login-cancel').click()
  assert.notEqual(last('login.cancel').requestId, cancel.requestId)
})

test('log categories have exact severity filters, Beijing windows and monotonic read markers without raw secrets', () => {
  const { get, data, snap, host, tab, clock } = mount()
  const issue = (text, level = 'warn', ago = 1000) => ({ level, text, at: now - ago })
  data.log = [issue('HTTP 429 · 6004'), issue('HTTP 429'), issue('HTTP 429', 'error'), issue('HTTP 401 · 12153', 'error'),
    issue('truncated_tool_call'), issue('invalid_grant'), issue('HTTP 503'), issue('11140'),
    issue('429 Authorization: Bearer secret-example'), issue('unrelated 14290'), issue('HTTP 401', 'info'),
    issue('yesterday 6004', 'error', 25 * 60000), issue('earlier 503', 'error', 2 * 3600000),
    { ...issue('http://demo.invalid/?code=should-be-hidden'), accountName: 'access_token=private-name' }]
  snap()
  const panel = tab('log')
  const groups = () => panel.querySelectorAll('.log-group')
  const group = (category, level = '警告') => groups().find(g => text(g.querySelector('strong')).startsWith(category) && text(g.querySelector('.badge')) === level)
  assert.match(text(groups()[0]), /12153/)
  for (const part of ['11140', '6004', '工具调用截断', '429', '401', '5xx', '其他']) assert.ok(group(part), part)
  assert.match(text(group('429')), /× 2/)
  assert.equal(group('6004', '错误'), undefined)
  assert.doesNotMatch(text(panel), /secret-example|demo.invalid|should-be-hidden|private-name/)
  group('429').querySelector('.log-filter').click()
  assert.equal(panel.querySelectorAll('.log-row').length, 2)
  assert.doesNotMatch(text(panel.querySelector('.log-list')), /6004|14290/)
  group('429').querySelector('.log-mark').click()
  get('log-hide-read').click()
  assert.equal(group('429'), undefined)
  assert.ok(group('429', '错误'))
  get('log-hour').click()
  assert.ok(group('6004', '错误'))
  assert.equal(group('5xx', '错误'), undefined)
  get('log-all').click()
  assert.ok(group('5xx', '错误'))
  button(panel, '全部标为已读').click()
  assert.equal(groups().length, 0)
  tab('accounts')
  data.log.unshift(issue('HTTP 429 again'))
  snap()
  tab('log')
  assert.equal(groups().length, 1, 'an event at the same timestamp is still new')
  assert.equal(panel.querySelectorAll('.log-row').length, 3)
  group('429').querySelector('.log-mark').click()
  clock.advance(500)
  data.log.push({ ...issue('HTTP 429 late'), at: now + 500 })
  snap()
  assert.equal(groups().length, 1)
  panel.querySelector('.log-reset').click()
  host.setLocale('en')
  assert.match(text(panel), /Errors and warnings.*Hide read.*429 \/ Rate limit/)
  assert.equal(panel.querySelectorAll('.log-row').length, data.log.length)
  assert.equal(host.requests('log.clear').length, 0)
})

test('group counts follow the mounted settings and collapse again after leaving the explicit key view', () => {
  const { host, send, tab, get } = mount()
  const panel = tab('settings')
  const count = key => Number(text(get('settings-' + key).querySelector('b')))
  const check = () => {
    const cards = panel.querySelectorAll('.pref-card')
    assert.equal(count('all'), cards.length)
    for (const card of cards) assert.equal(card.getAttribute('data-cat'), card.getAttribute('data-settings-group'))
    for (const group of ['api', 'basic', 'network']) {
      assert.equal(count(group), cards.filter(c => c.getAttribute('data-cat') === group).length)
    }
  }
  check()
  const before = count('all')
  assert.equal(host.requests('access.get').length, 0)
  panel.querySelector('.access-show').click()
  send({ type: 'access', data: { base: { loopback: 'demo' }, key: 'synthetic-private', authHeader: 'synthetic-private', running: true } })
  assert.ok(count('all') > before)
  check()
  get('settings-network').click()
  assert.equal(panel.querySelector('.access-key-input'), null)
  assert.doesNotMatch(text(panel), /synthetic-private/)
  host.setTheme('light')
  host.setLocale('en')
  assert.equal(count('all'), before)
  assert.equal(get('settings-network').getAttribute('aria-pressed'), 'true')
  get('settings-all').click()
  check()
  assert.equal(panel.querySelector('.access-key-input').value, '')
  assert.equal(host.requests('access.get').length, 1)
})

test('the catalogue shows all current rows and a manual toggle retains temporarily missing choices', () => {
  const { data, snap, tab, last } = mount()
  data.providers[cn] = { site: cn, enabled: true, hasAccounts: true, registered: true, models: 1,
    available: [{ id: 'common' }, { id: 'new-option' }], selected: ['absent', 'common'] }
  snap()
  const panel = tab('provider')
  assert.match(text(panel), /聊天目录 2 已写入 Kettu 1/)
  const rows = panel.querySelectorAll('.mp-pill')
  assert.equal(rows.length, 2)
  rows[1].click()
  assert.deepEqual(last('models.save').ids, ['absent', 'common', 'new-option'])
})

test('card check-in is independent of chat routing, reports pending states and respects the active request', () => {
  const { data, snap, host, send, get, last } = mount()
  data.accounts[0].checkin = { day, outcome: 'done' }
  data.accounts[1].authState = 'catalog-refused'
  snap()
  const buttons = () => get('panel-accounts').querySelectorAll('.account-checkin')
  assert.deepEqual(buttons().map(b => b.disabled), [true, false, true])
  const btn = buttons()[1]
  btn.click()
  btn.click()
  assert.equal(host.requests('tasks.quickCheckin').length, 1)
  const req = last('tasks.quickCheckin')
  assert.deepEqual(req.accountIds, ['b'])
  assert.match(text(buttons()[1]), /签到中/)
  snap({ saved: req.type, requestId: req.requestId + 1 })
  assert.equal(buttons()[1].disabled, true)
  send({ type: 'tasks.progress', requestId: req.requestId, data: { done: 1, total: 1, success: 0, failed: 1, accountId: 'b' },
    results: [{ action: 'checkin', state: 'pending' }] })
  data.accounts[1].checkinPending = true
  snap({ saved: req.type, requestId: req.requestId })
  assert.equal(buttons()[1].disabled, true)
  assert.match(text(get('panel-accounts')), /Beta.*结果待核对/)
  assert.equal(last('routing.save'), undefined)
})

test('cost actions refresh before confirming, do not retain a replaced quote, and cannot run over a scheduled job', () => {
  const { data, snap, host, tab, last } = mount()
  const box = { revision: 'first', items: [{ type: 'quota', cost: 8, action: 'open' }] }
  data.tasks.accounts = [{ id: 'a', name: 'Alpha', sections: { box } }]
  snap()
  const panel = tab('tasks')
  const settle = () => snap({ saved: 'tasks.refresh', requestId: last('tasks.refresh').requestId })
  settle()
  const control = () => button(panel.querySelector('.tc-controls'), '开盒')
  control().click()
  assert.equal(last('tasks.refresh').section, 'box')
  assert.deepEqual(last('tasks.refresh').accountIds, ['a'])
  settle()
  const choice = () => panel.querySelector('.tc-picker').querySelector('.tc-item-action')
  choice().click()
  button(panel.querySelector('.tc-picker'), '取消').click()
  assert.equal(last('tasks.reward'), undefined)
  choice().click()
  assert.ok(panel.querySelector('.tc-confirm'))
  box.revision = 'second'
  box.items[0].cost = 9
  snap()
  assert.equal(panel.querySelector('.tc-confirm'), null)
  data.busy = true
  snap()
  assert.ok(choice().disabled && control().disabled)
  assert.equal(host.requests('tasks.reward').length, 0)
})

test('catalogue controls toggle per site, retain search and remain reachable from the keyboard', () => {
  const { get, tab, data, snap } = mount()
  data.providers = Object.fromEntries([cn, intl].map(site => [site, {
    site, enabled: true, hasAccounts: true, registered: true, available: [{ id: 'picture', images: true }, { id: 'tools', supportsToolCall: true }],
  }]))
  snap()
  const panel = tab('provider')
  assert.equal(panel.querySelectorAll('.mp-toggle').length, 2)
  assert.equal(panel.querySelector('.mp-toggle').getAttribute('aria-expanded'), 'false')
  panel.querySelector('.mp-toggle').click()
  assert.equal(get('mp-controls-workbuddy').classList.contains('open'), true)
  assert.equal(get('mp-controls-workbuddy-ai').classList.contains('open'), false)
  set(get('mp-search-workbuddy'), 'picture')
  snap()
  assert.equal(get('mp-search-workbuddy').value, 'picture')
  assert.equal(panel.querySelector('.mp-toggle').getAttribute('aria-expanded'), 'true')
  get('tab-provider').dispatch('keydown', { key: 'ArrowRight', preventDefault() {} })
  assert.equal(get('tab-routing').getAttribute('aria-selected'), 'true')
})

test('save and preview share chat model validation, case-insensitive source names and ordered target normalization', () => {
  const { get, data, host, snap, tab, last } = mount()
  const aliases = ['auto', 'auto-chat', 'deep-model', 'Balanced-Model', 'fast-model', 'primary-model', 'default-model',
    'constructor', 'PROTOTYPE', 'workbuddy-login', 'workbuddy-no-model', 'workbuddy-catalog-error']
  const services = ['workbuddy-tts', 'workbuddy-transcribe', 'BGE-test', 'hunyuan-image-alpha', 'Kling-Video-3', 'minimax-video', 'video-foo', 'image-x']
  const invalidIds = ['*', 'site:name', 'm name', '.dot', 'm'.repeat(151), ...aliases, ...services]
  const accepted = 'A.b_v+3@US/1-2'
  data.providers[cn] = { available: [...invalidIds, accepted].map(id => ({ id })) }
  snap()
  const panel = tab('routing')
  assert.deepEqual(get('route-models').querySelectorAll('option').map(o => o.value), [accepted])
  const save = () => panel.querySelector('.route-save').click()
  const preview = () => panel.querySelector('.route-preview').click()
  const reject = (field, value, warning) => {
    set(get(field), value)
    for (const submit of [preview, save]) {
      submit()
      assert.equal(get(field).getAttribute('aria-invalid'), 'true')
      assert.match(text(get('route-validation')), warning)
      assert.equal(last('routing.save'), undefined)
      assert.equal(last('routing.preview'), undefined)
    }
  }
  set(get('route-preview-model'), 'workbuddy:main')
  panel.querySelector('.route-add').click()
  set(get('route-source-0'), 'Main')
  for (const name of invalidIds) reject('route-targets-0', name, /聊天模型|1–150/)
  set(get('route-targets-0'), 'Beta,main,BETA,Alpha,other')
  reject('route-source-0', 'AUTO-CHAT', /具体聊天模型/)
  set(get('route-source-0'), 'Main')
  panel.querySelector('.route-add').click()
  reject('route-source-1', ' main ', /原模型重复/)
  host.setLocale('en')
  reject('route-source-1', 'MAIN', /case-insensitive/)
  reject('route-source-1', 'default-model', /Aliases/)
  set(get('route-source-1'), accepted)
  reject('route-targets-1', 'image-test', /chat models/)
  reject('route-targets-1', 'a,b,c,d,e,f,g,h,a', /at most 8/)
  const maxLength = 'a'.repeat(150)
  set(get('route-targets-1'), 'a,b,c,d,e,f,g,' + maxLength)
  preview()
  save()
  assert.deepEqual(last('routing.preview').routing, last('routing.save').routing)
  assert.deepEqual(last('routing.save').routing.modelFallbacks, { Main: ['Beta', 'Alpha', 'other'],
    [accepted]: ['a', 'b', 'c', 'd', 'e', 'f', 'g', maxLength] })
})

test('fallback editor stops at 100 rules and rejects oversize snapshots without sending them', () => {
  const { data, get, tab, snap, last } = mount()
  const chains = Object.fromEntries(Array.from({ length: 100 }, (_, i) => ['m' + i, ['backup']]))
  data.settings.routing.modelFallbacks = chains
  snap()
  const panel = tab('routing')
  set(get('route-preview-model'), 'm12')
  assert.equal(panel.querySelector('.route-add').disabled, true)
  assert.equal(panel.querySelectorAll('.route-rule').length, 100)
  chains.more = ['other']
  snap()
  panel.querySelector('.route-save').click()
  panel.querySelector('.route-preview').click()
  assert.equal(last('routing.preview'), undefined)
  assert.equal(last('routing.save'), undefined)
  assert.match(text(get('route-validation')), /100 条/)
  panel.querySelectorAll('.route-rule').at(-1).querySelector('button').click()
  panel.querySelector('.route-preview').click()
  assert.equal(Object.keys(last('routing.preview').routing.modelFallbacks).length, 100)
})

test('a direct sign-in link stays selectable, automatic copy is not repeated and manual copy uses the pending id only', () => {
  const { data, host, get, snap, send, clock, last, tab } = mount()
  const panel = get('panel-accounts')
  const start = panel.querySelectorAll('.login-start').at(-1)
  start.click()
  start.click()
  const login = { site: cn, id: 'relogin', accountId: 'c', createdAt: now, expiresAt: now + 300000 }
  assert.equal(last('login.start').accountId, 'c')
  const url = 'https://copilot.tencent.com/login?example=' + 'demo'.repeat(110) + '&from=panel'
  send({ type: 'login.started', requestId: last('login.start').requestId, login: { ...login, url }, opened: false, copied: false })
  assert.equal(text(panel.querySelector('.login-url')), url)
  assert.equal(panel.querySelector('.login-url').getAttribute('readonly'), '')
  assert.match(text(panel), /自动复制失败/)
  assert.match(text(panel), /未能打开授权页/)
  assert.ok(button(panel, '在浏览器打开'))
  data.logins = [login]
  snap({ requestId: last('login.start').requestId })
  clock.advance(1600)
  send({ ...last('login.poll'), type: 'login.pending' })
  snap()
  assert.equal(text(panel.querySelector('.login-url')), url)
  assert.equal(host.requests('login.link').length, 0)
  assert.equal(host.requests('login.copy').length, 0)
  const copy = panel.querySelector('.login-copy')
  copy.click()
  copy.click()
  const request = last('login.copy')
  assert.deepEqual(request, { type: 'login.copy', requestId: request.requestId, id: login.id })
  assert.equal(host.requests('login.copy').length, 1)
  assert.equal(panel.querySelector('.login-copy').disabled, true)
  send({ ...request, type: 'login.copied', copied: false })
  assert.match(text(panel), /复制失败，请选中网址/)
  panel.querySelector('.login-copy').click()
  send({ ...last('login.copy'), type: 'login.copied', copied: true })
  assert.match(text(panel), /已复制登录网址/)
  tab('log')
  assert.equal(panel.querySelector('.login-url'), null)
  tab('accounts')
  assert.equal(text(panel.querySelector('.login-url')), url)
  assert.equal(host.requests('login.copy').length, 2)
  assert.doesNotMatch(JSON.stringify(host.requests()) + text(get('toast')), /copilot\.tencent|example=/)
  clock.advance(1600)
  send({ ...last('login.poll'), type: 'login.done', account: { ...data.accounts[2], needsLogin: false } })
  assert.equal(panel.querySelector('.login-url'), null)
  assert.doesNotMatch(text(panel), /已复制登录网址/)
})

test('a restored login requests its link once on visibility and discards late copy and link replies after cancel or expiry', () => {
  const { data, host, get, snap, send, clock, last, document } = mount()
  const panel = get('panel-accounts')
  const login = { id: 'pending', site: intl, createdAt: now, expiresAt: now + 300000 }
  document.hidden = true
  document.dispatch('visibilitychange')
  data.logins = [login]
  snap()
  assert.equal(last('login.link'), undefined)
  document.hidden = false
  document.dispatch('visibilitychange')
  const link = last('login.link')
  assert.deepEqual(link, { type: 'login.link', id: login.id, requestId: link.requestId })
  snap()
  const url = 'https://www.workbuddy.ai/login?example=restored'
  send({ ...link, url })
  snap()
  clock.advance(1600)
  assert.equal(host.requests('login.link').length, 1)
  assert.equal(host.requests('login.copy').length, 0)
  assert.equal(text(panel.querySelector('.login-url')), url)
  panel.querySelector('.login-copy').click()
  const copy = last('login.copy')
  panel.querySelector('.login-cancel').click()
  assert.equal(panel.querySelector('.login-url'), null)
  data.logins = []
  snap({ requestId: last('login.cancel').requestId })
  panel.querySelector('.login-start').click()
  const next = { id: 'next', site: cn, createdAt: now + clock.now(), expiresAt: now + clock.now() + 1700,
    url: 'https://copilot.tencent.com/login?example=new' }
  send({ type: 'login.started', requestId: last('login.start').requestId, login: next, opened: true, copied: true })
  send({ ...copy, type: 'login.copied', copied: false })
  send({ ...link, url })
  assert.equal(text(panel.querySelector('.login-url')), next.url)
  assert.match(text(panel), /登录网址已自动复制/)
  clock.advance(1800)
  assert.match(text(panel), /授权已超时/)
  assert.equal(panel.querySelector('.login-url'), null)
  assert.equal(host.requests('login.copy').length, 1)
  assert.equal(host.requests('login.start').length, 1)
})

test('public snapshots and invalid sign-in links cannot populate the link field', () => {
  const { get, data, snap, send, last, host } = mount()
  const login = { site: cn, id: 'test', createdAt: now, expiresAt: now + 300000 }
  const panel = get('panel-accounts')
  data.logins = [{ ...login, url: 'https://copilot.tencent.com/login?example=ignored' }]
  snap()
  assert.equal(panel.querySelector('.login-url'), null)
  for (const url of ['http://copilot.tencent.com/login', 'https://copilot.tencent.com.invalid/login',
    'https://copilot.tencent.com/callback', 'https://copilot.tencent.com/login?code=example',
    'https://www.workbuddy.ai/login#access_token=example', 'https://copilot.tencent.com/login?%72efreshToken=example']) {
    send({ ...last('login.link'), url })
    assert.equal(panel.querySelector('.login-url'), null)
    assert.doesNotMatch(text(panel), /example|ignored/)
    panel.querySelector('.login-link-retry').click()
  }
  const stale = last('login.link')
  panel.querySelector('.login-cancel').click()
  send({ ...stale, url: 'https://copilot.tencent.com/login?example=expired' })
  assert.equal(panel.querySelector('.login-url'), null)
  assert.equal(host.requests('login.copy').length, 0)
})

// The same synthetic approval pages as the host's hub-login-link tests. Never navigate to them.
const approvalPages = [
  [cn, 'https://www.workbuddy.cn/ide/login?state=browser-approval&platform=workbuddy'],
  [intl, 'https://www.workbuddy.ai/oauth2/authorize?response_type=code&state=browser-approval'],
]

for (const [site, url] of approvalPages) {
  test('the matching official link is preserved verbatim, including query order, for ' + site, () => {
    const { get, last, host, send, clock } = mount()
    const panel = get('panel-accounts')
    set(panel.querySelector('.login-site'), site, 'change')
    panel.querySelector('.login-start').click()
    const login = { id: 'lg_test', site, url, createdAt: now, expiresAt: now + 4000 }
    send({ type: 'login.started', requestId: last('login.start').requestId, login, opened: true, copied: false })
    assert.equal(text(panel.querySelector('.login-url')), url)
    assert.match(text(panel), /自动复制失败/)
    assert.doesNotMatch(text(panel), /暂时无法显示登录网址/)
    host.setLocale('en')
    assert.match(text(panel), /Automatic copy failed/)
    panel.querySelector('.login-copy').click()
    const copy = last('login.copy')
    assert.deepEqual(copy, { type: 'login.copy', id: 'lg_test', requestId: copy.requestId })
    send({ ...copy, type: 'login.copied', copied: true })
    assert.match(text(panel), /Sign-in URL copied/)
    clock.advance(4100)
    assert.equal(panel.querySelector('.login-url'), null)
    send({ ...copy, type: 'login.copied', copied: true })
    assert.doesNotMatch(text(panel), /browser-approval|Sign-in URL copied/)
    assert.equal(host.requests('login.copy').length, 1)
  })
}

test('cross-site links, unofficial subdomains and nested callback parameters are unavailable, not copy failures', () => {
  for (const [site, url] of [[cn, approvalPages[1][1]], [intl, approvalPages[0][1]],
    [intl, 'https://other.workbuddy.ai/login'], [cn, 'https://other.workbuddy.cn/login'],
    [cn, 'https://workbuddy.cn/login?%2563ode=example'], [cn, 'https://www.workbuddy.cn/login?next=/callback'],
    [cn, 'https://copilot.tencent.com/login?state=x%26next%3D%2Fcallback']]) {
    const { get, last, send, host } = mount()
    const panel = get('panel-accounts')
    set(panel.querySelector('.login-site'), site, 'change')
    panel.querySelector('.login-start').click()
    send({ type: 'login.started', requestId: last('login.start').requestId, login: { id: 'lg_test', site, url }, opened: true, copied: false })
    assert.equal(panel.querySelector('.login-url'), null)
    assert.equal(panel.querySelector('.login-copy'), null)
    assert.match(text(panel), /暂时无法显示登录网址/)
    assert.doesNotMatch(text(panel), /自动复制失败/)
    host.setLocale('en')
    assert.match(text(panel), /Link unavailable/)
    assert.doesNotMatch(text(panel), /Automatic copy failed/)
    assert.equal(last('login.copy'), undefined)
  }
})

test('task-only pauses preserve chat, prevent writes and surface no-op receipts without counting them as successes', () => {
  const { get, data, snap, send, last, tab } = mount()
  data.accounts[0].taskPauseUntil = now + 3600000
  data.accounts[0].checkin = { day, outcome: 'failed' }
  data.accounts[1].disabled = true
  data.accounts[2].disabled = true
  snap()
  const panel = get('panel-accounts')
  assert.match(text(panel), /任务已暂停至/)
  assert.equal(panel.querySelector('.routing-toggle').getAttribute('aria-pressed'), 'true')
  const tasks = tab('tasks')
  assert.equal(last('tasks.refresh'), undefined)
  assert.equal(tasks.querySelector('.tc-retry-one'), null)
  assert.equal(tasks.querySelector('.tc-sweepEligible'), null)
  data.accounts[0].taskPauseUntil = now - 1
  snap()
  snap({ saved: 'tasks.refresh', requestId: last('tasks.refresh').requestId })
  tasks.querySelector('.tc-sweepEligible').click()
  const sweep = last('tasks.sweepEligible')
  send({ type: 'tasks.progress', requestId: sweep.requestId, data: { accountId: 'a', done: 1, total: 1, success: 0, failed: 0 } })
  snap({ saved: sweep.type, requestId: sweep.requestId })
  assert.match(text(tasks.querySelector('.tc-batch')), /成功 0.*无需操作 1/)
})
