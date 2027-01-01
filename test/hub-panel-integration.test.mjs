import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { panelFixture } from './panel-fixture.mjs'
import { createFakeClock, createFakeDocument, createFakeHost } from './ui-dom.mjs'

const html = readFileSync(new URL('../sh.kettu/ui/panel.html', import.meta.url), 'utf8')
const code = readFileSync(new URL('../sh.kettu/ui/panel.js', import.meta.url), 'utf8')
const now = Date.parse('2026-12-31T14:30:00+08:00')
const text = node => [node.textContent, ...node.children.map(text)].filter(Boolean).join(' ')
const set = (input, value, type = 'input') => { input.value = value; input.dispatch(type) }

// Messages come exclusively from the shipped panel. Replies are produced by
// the assembled plugin's real ui.message handler, including native continuations.
async function mount(fixture, frame = 'alpha', locale = 'zh-CN') {
  const doc = createFakeDocument(), clock = createFakeClock(), host = createFakeHost({ locale })
  const get = id => doc.getElementById(id)
  for (const [, tag, id] of html.matchAll(/<(\w+)[^>]*? id="([^"]+)"/g)) {
    const element = doc.createElement(tag)
    element.setAttribute('id', id)
    doc.app.append(element)
  }
  vm.runInNewContext(code, { document: doc, kettu: host.kettu, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    setInterval: clock.setInterval, clearInterval: clock.clearInterval, Date: class extends Date { static now() { return now + clock.now() } } })
  let cursor = 0
  async function drain() {
    while (cursor < host.posted.length) {
      const message = host.posted[cursor++]
      const replies = await fixture.dispatch(message, frame)
      for (const result of replies) host.emit(result)
      clock.advance(100)
    }
  }
  await drain()
  await fixture.plugin.settle()
  return { get, host, clock, drain, tab: name => { get('tab-' + name).click(); return get('panel-' + name) } }
}

test('settings scope persists through real panel messages without clearing an access-key draft', async () => {
  const fixture = await panelFixture({ now })
  const view = await mount(fixture)
  const panel = view.tab('settings')
  await view.drain()
  const draft = panel.querySelector('.access-key-input')
  set(draft, 'wk-unsaved-synthetic-key')
  const scope = panel.querySelector('.access-scope')
  set(scope, 'media', 'change')
  assert.equal(scope.disabled, true)
  const before = fixture.plugin.requests.length
  await view.drain()
  assert.equal(fixture.plugin.store.get('prefs').access.scope, 'media')
  assert.equal(panel.querySelector('.access-key-input').value, 'wk-unsaved-synthetic-key')
  assert.equal(panel.querySelector('.access-scope').disabled, false)
  assert.equal(fixture.plugin.requests.length, before)
  const restored = await panelFixture({ now, storage: Object.fromEntries(fixture.plugin.store) })
  const english = await mount(restored, 'again', 'en')
  assert.match(text(english.tab('settings')), /Local key access scope.*Media only/)
})

test('one dispatcher routes native backup and restore asynchronously, not to the sidebar or a forged frame', async () => {
  const { plugin, slots } = await panelFixture({ now })
  let release
  slots.hold = new Promise(resolve => { release = resolve })
  const message = { type: 'account.backup.import', requestId: 9 }
  const before = plugin.posted.length
  for (const [view, frame] of [['live-usage', 'beta'], ['panel', ' '], ['other', 'beta']]) {
    for (const m of [message, { type: 'login.start', site: 'workbuddy' }, { type: 'access.get' }]) {
      const result = await plugin.emit('ui.message', { view, frame, message: { ...m, view: 'panel', frame: 'alpha' } })
      assert.equal(result.length, 1)
    }
  }
  assert.equal(slots.launches, 0)
  await plugin.emit('ui.message', { view: 'panel', frame: 'alpha', message })
  await plugin.waitFor(() => plugin.nativeSent.some(m => m.type === 'backupImport'))
  assert.equal(plugin.posted.length, before)
  assert.equal(plugin.nativeSent.filter(m => m.type === 'backupImport').length, 1)
  const pending = plugin.calls.length
  release()
  await plugin.waitFor(() => plugin.posted.length > before)
  const [answer] = plugin.posted.slice(before)
  assert.deepEqual(answer.to, { frame: 'alpha' })
  assert.equal(answer.message.backup.added, 1)
  assert.equal(answer.message.data.accounts.at(-1).needsLogin, true)
  assert.ok(answer.message.data.routingCenter.stats24h)
  assert.equal(plugin.calls.slice(pending).some(c => /^(network\.|native\.|providers\.|system\.|views\.|status\.)/.test(c.name)), false)
})

test('native export, cancel, timeout, duplicate, legacy, failed publication and recovery all reach the real account cards', async () => {
  const fixture = await panelFixture({ now })
  const { plugin, slots } = fixture
  const { get, drain } = await mount(fixture)
  const accounts = get('panel-accounts')
  const action = async type => {
    const n = plugin.nativeSent.length, calls = plugin.calls.length
    get('backup-' + type).click()
    if (type === 'import') assert.match(text(accounts), /90 秒/)
    await drain()
    assert.equal(plugin.nativeSent.length, n + 1)
    assert.ok(plugin.calls.slice(calls).every(c => !/^(network\.|system\.|providers\.|status\.|views\.)/.test(c.name)))
  }
  assert.match(text(accounts), /新增账号需重新登录，已有账号不变/)
  await action('export')
  assert.match(text(accounts), /3 个账号.*\.wbbackup/)
  assert.doesNotMatch(JSON.stringify(slots.saved), /fixture-access-|fixture-renew-|deviceToken/)
  const before = structuredClone(Object.fromEntries(plugin.store))
  for (const [result, hint] of [['cancel', /已取消导入/], ['timeout', /超时。请核对/], ['duplicate', /没有新增账号.*重复或跳过 3/]]) {
    slots.importResult = result
    await action('import')
    assert.match(text(accounts), hint)
    assert.deepEqual(Object.fromEntries(plugin.store), before)
  }
  slots.importResult = 'legacy'
  slots.failIndex = true
  await action('import')
  assert.match(text(accounts), /导入失败/)
  assert.deepEqual(Object.fromEntries(plugin.store), before)
  await action('import')
  assert.match(text(accounts), /新增 1.*需重新登录 1.*Delta.*待登录/)
  assert.ok(accounts.querySelectorAll('.account-card').at(-1).querySelector('.login-start'))
  await action('import')
  assert.match(text(accounts), /没有新增账号.*重复或跳过 1/)
  assert.equal(plugin.store.get('account-index').length, 4)
  assert.equal(plugin.store.has('account-backup-staging-v2'), false)
  assert.equal(slots.launches, 0)
  for (const id of before['account-index']) assert.deepEqual(plugin.store.get('account:' + id), before['account:' + id])
})

test('the initiating frame alone gets the sign-in link, polling and tab changes never copy it again', async () => {
  const fixture = await panelFixture({ now })
  const { plugin, slots } = fixture
  const first = await mount(fixture)
  first.get('panel-accounts').querySelector('.login-start').click()
  await first.drain()
  const url = () => first.get('panel-accounts').querySelector('.login-url')
  assert.ok(url())
  assert.equal(slots.copies, 1)
  for (const tab of ['routing', 'accounts', 'tasks', 'accounts']) {
    first.tab(tab)
    first.clock.advance(1800)
    await first.drain()
  }
  assert.equal(slots.copies, 1)
  assert.equal(slots.launches, 1)
  const second = await mount(fixture, 'second', 'en')
  assert.equal(second.get('panel-accounts').querySelector('.login-url'), null)
  assert.match(text(second.get('panel-accounts')), /only in the panel that started sign-in/)
  assert.equal(slots.copies, 1)
  first.get('panel-accounts').querySelector('.login-copy').click()
  await first.drain()
  assert.equal(slots.copies, 2)
  first.get('panel-accounts').querySelector('.login-cancel').click()
  await first.drain()
  assert.equal(url(), null)
  assert.doesNotMatch(JSON.stringify(plugin.posted.filter(r => r.to?.frame !== 'alpha' || r.message.type === 'snapshot')), /example=offline|demo-state-|fixture-access-/)
  assert.deepEqual(plugin.store.get('login-index'), [])
})

test('site selection narrows quick check-in, excludes completed accounts and returns a single final progress report', async () => {
  const fixture = await panelFixture({ now })
  const { plugin } = fixture
  const { get, tab, drain, host } = await mount(fixture)
  const tasks = tab('tasks')
  await drain()
  set(get('task-site'), 'workbuddy-ai', 'change')
  tasks.querySelector('.tc-quickCheckin').click()
  await drain()
  const [one] = host.requests('tasks.quickCheckin')
  assert.deepEqual(one.accountIds, ['demo_c'])
  assert.match(text(tasks.querySelector('.tc-batch')), /1\/1.*Gamma.*已完成/)
  const sign = () => plugin.requests.filter(r => r.url.endsWith('/daily-checkin'))
  assert.deepEqual(sign().map(r => new URL(r.url).hostname), ['www.workbuddy.ai'])
  assert.equal(tasks.querySelector('.tc-quickCheckin'), null)
  set(get('task-site'), 'workbuddy', 'change')
  tasks.querySelector('.tc-quickCheckin').click()
  await drain()
  assert.deepEqual(host.requests('tasks.quickCheckin')[1].accountIds, ['demo_a'])
  assert.deepEqual(sign().map(r => new URL(r.url).hostname), ['www.workbuddy.ai', 'www.codebuddy.cn'])
  assert.ok(plugin.posted.filter(m => m.message.type === 'tasks.progress').every(m => m.to.frame === 'alpha'))
  assert.ok(!plugin.requests.some(r => /claim|redeem|activate|\/accept|\/report/.test(r.url)))
})

test('the task preview runs the real batch handler, competing wake, and explicit per-account confirmation', async () => {
  const fixture = await panelFixture({ now, taskDemo: true })
  const { slots } = fixture
  const view = await mount(fixture, 'tasks', 'en')
  const tasks = view.tab('tasks')
  const controls = () => tasks.querySelector('.tc-controls')
  const action = name => controls().querySelectorAll('button').find(node => text(node) === name)
  await view.drain()
  assert.match(text(tasks), /Task authorization failed.*Rate limited/)
  assert.deepEqual(slots.writes, [])
  const button = action('Run all (check-in + tasks)')
  button.click()
  button.click()
  assert.equal(view.host.requests('tasks.execute').length, 1)
  await view.drain()
  assert.equal(slots.wakes, 1)
  assert.deepEqual(slots.writes, ['arrival', 'claim-gift', 'claim-compensation', 'campaign', 'checkin'])
  const report = text(tasks.querySelector('.tc-results'))
  assert.match(report, /Alpha.*Paused.*Beta.*Failed.*Claim arrival.*Completed.*Gamma.*Checked in.*Delta.*Paused/)
  assert.doesNotMatch(report, /[\u3400-\u9fff]/)
  action('Draw').click()
  await view.drain()
  controls().querySelector('.tc-item-action').click()
  assert.match(text(controls()), /Draw once for one chance/)
  assert.equal(slots.writes.includes('draw'), false)
  controls().querySelector('.tc-confirm').click()
  await view.drain()
  assert.equal(slots.writes.filter(item => item === 'draw').length, 1)
  assert.match(text(tasks.querySelector('.tc-results')), /Beta.*Draw.*Completed/)
})

test('saving the routing draft, restarting the host and dispatching a real synthetic chat gives the same local key and global choices', async () => {
  const fixture = await panelFixture({ now })
  const { get, tab, drain } = await mount(fixture)
  const panel = tab('routing')
  await drain()
  get('route-slow').click()
  get('route-expiring').click()
  set(get('route-max'), '4')
  get('route-override').click()
  get('route-local-realm_fallback').click()
  get('route-realm').click()
  panel.querySelector('.route-add').click()
  set(get('route-source-0'), 'main')
  set(get('route-targets-0'), 'backup')
  set(get('route-preview-model'), 'main')
  const before = structuredClone(Object.fromEntries(fixture.plugin.store))
  const calls = fixture.plugin.requests.length
  panel.querySelector('.route-preview').click()
  await drain()
  assert.match(text(get('route-result')), /选中.*Beta.*backup/)
  assert.deepEqual(Object.fromEntries(fixture.plugin.store), before)
  assert.equal(fixture.plugin.requests.length, calls)
  panel.querySelector('.route-save').click()
  await drain()
  const storage = structuredClone(Object.fromEntries(fixture.plugin.store))
  assert.deepEqual(storage.prefs.routing.slowMode, { enabled: true, preferExpiring: true, maxConcurrent: 4 })
  const restarted = await panelFixture({ now, storage })
  const view = await mount(restarted, 'again', 'en')
  const { plugin } = restarted
  const route = view.tab('routing')
  await view.drain()
  assert.equal(String(view.get('route-max').value), '4')
  assert.equal(view.get('route-source-0').value, 'main')
  assert.equal(view.get('route-targets-0').value, 'backup')
  assert.equal(view.get('route-override').getAttribute('aria-checked'), 'true')
  for (const [keyId, id, name, model] of [['local', 'demo_c', 'Gamma', 'main'], ['', 'demo_b', 'Beta', 'backup']]) {
    set(view.get('route-preview-model'), 'main')
    set(view.get('route-preview-keyId'), keyId, 'change')
    route.querySelector('.route-preview').click()
    await view.drain()
    assert.match(text(view.get('route-result').querySelector('.route-selected')), new RegExp('Selected .*' + name + '.*' + model))
    const [head] = await plugin.emit('network.request', { id, path: (keyId ? '/workbuddy' : '') + '/v1/chat/completions', method: 'POST',
      headers: keyId ? { 'api-key': storage.prefs.access.key } : {}, body: JSON.stringify({ model: 'main', messages: [{ role: 'user', content: id }] }) })
    assert.equal(head.status, 200)
    await plugin.waitFor(() => plugin.finishes.some(r => r.handle === id))
    const upstream = plugin.requests.filter(r => r.open).at(-1)
    assert.equal(upstream.init.headers['X-User-Id'], 'fixture-user-' + id)
    assert.equal(JSON.parse(upstream.init.body).model, model)
  }
})
