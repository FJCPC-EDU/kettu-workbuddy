// Synthetic storage and a mock native pipe. No picker, user files, devices or network.
import test from 'node:test'
import assert from 'node:assert/strict'
import { apiResponse, loadPlugin, makeAccount, storageWithAccounts } from './helpers.mjs'

const now = Date.parse('2026-12-31T03:04:05.000Z')
const save = 'account.backup.export'
const restore = 'account.backup.import'
const name = 'workbuddy-accounts-20261231-110405-2.wbbackup'
const oldName = 'workbuddy-accounts-20261231-110405.json'
const defaults = { enabled: true, order: 0, weight: 1, manual: false }
const profile = (extra = {}) => ({ site: 'workbuddy', uid: 'fixture-same-1001', name: '资料 🌱', enterpriseId: '', enterpriseName: '', tags: [], routing: defaults, ...extra })
const selection = (accounts = [profile()], extra = {}) => ({ fileName: name, version: 2, mode: 'smart', count: accounts.length, accounts, ...extra })
const secret = /private-fixture-|access-token-aaaa|refresh-token-aaaa|secret-relay-token|fixture-same-1001|another-application|unused-profile|anonymous_/
const state = p => structuredClone(Object.fromEntries(p.store))
const records = p => (p.store.get('account-index') || []).map(id => p.store.get('account:' + id))
const backupCalls = p => p.nativeSent.filter(m => m.type.startsWith('backup'))
const noPrivateOutput = p => assert.doesNotMatch(JSON.stringify([p.posted, p.logs, p.notifications, p.toasts]), secret)
const noExternalAction = p => {
  assert.equal(p.requests.length, 0)
  assert.deepEqual(p.opened, [])
  assert.deepEqual(p.notifications, [])
  assert.deepEqual(p.clipboard, [])
}

async function boot({ accounts = [], storage = {}, prefs, pipe = {}, fetch, timeoutCap = 300 } = {}) {
  let p
  const emit = message => p.emit('native.message', { message })
  const native = {
    async start() { queueMicrotask(() => emit({ type: 'hello', version: 'fixture' })) },
    async send(frame) {
      const answer = (result, error) => emit({ type: 'reply', id: frame.id, ok: !error, result, error })
      if (frame.type === 'backupExport') {
        if (pipe.save) return pipe.save(frame, answer)
        const doc = JSON.parse(frame.data)
        pipe.selection = selection(doc.accounts, { mode: doc.mode })
        return answer({ fileName: name, count: doc.count })
      }
      if (frame.type === 'backupImport') {
        if (pipe.pick) return pipe.pick(frame, answer)
        return answer(pipe.selection || { cancelled: true })
      }
      if (frame.type === 'info') return answer({ os: 'windows', lanIps: [] })
      return answer({})
    },
  }
  p = loadPlugin({ now, timeoutCap, fetch, prefs: { registerProviders: false, ...prefs },
    storage: { ...storageWithAccounts(accounts), ...storage }, native,
    instrument: code => code.replace('const WB_NATIVE_BUNDLED = false', 'const WB_NATIVE_BUNDLED = true'),
  })
  await p.settle()
  return p
}

let seq = 0
async function send(p, type, extra = {}) {
  const requestId = ++seq
  const frame = 'panel-' + requestId
  const from = p.posted.length
  await p.sendFromPanel({ type, requestId, ...extra }, m => m.requestId === requestId, frame)
  const replies = p.posted.slice(from).map(r => r.message).filter(m => m.requestId === requestId)
  assert.equal(replies.length, 1)
  const reply = replies[0]
  assert.equal(reply.saved, type)
  assert.deepEqual(p.posted.find(row => row.message.requestId === requestId).to, { frame })
  return reply
}

const history = {
  'tasks:receipts:wb_first': { signed: 'kept' }, 'tasks:v2:wb_first': { tasks: [], sections: {}, at: now },
  'routing-state': { blocks: { 'wb_first|model': { until: now + 60000, reason: 'rate-limit' } } },
  'credit-daily': { total: 42, day: '2026-12-31', count: 8 },
  'quota-usage': { buckets: { 'wb_first|model|0|1': { calls: 1, tokens: 12 } } },
  'media-tasks': [{ id: 'video-fixture', status: 'submitting', submit_dispatched: false }],
  'forward-live': [{ id: 'call-fixture', state: 'done', startedAt: now, endedAt: now }],
  'workbuddy-chat-owners': { turns: [], sessions: [] }, log: [{ at: now, text: 'kept' }],
}

test('only profiles, tags and user preferences round trip, including after host restart', async () => {
  const a = makeAccount({ id: 'wb_first', uid: 'fixture-same-1001', name: '甲 🌱', source: 'workbuddy', tags: ['工作', '蓝色'],
    expires: now + 3600000, deviceToken: 'private-fixture-proof', sessionState: 'private-fixture-session',
    credits: { total: 88 }, checkin: { outcome: 'done' }, domain: 'another-application.invalid', identity: 'cli' })
  const b = makeAccount({ id: 'wb_second', uid: a.uid, site: 'workbuddy-ai', name: '乙', expired: true, expiredReason: 'expired',
    enterpriseId: 'team-77', enterpriseName: '合成企业', refresh: 'private-fixture-rotated' })
  const key = makeAccount({ id: 'wb_key', uid: 'anonymous_fragment', key: 'private-fixture-key', name: 'unused-profile', kind: 'key' })
  const other = makeAccount({ id: 'wb_cli', uid: 'other-user', source: 'codebuddy', name: 'unused-profile' })
  const pipe = {}
  const origin = await boot({ pipe, accounts: [a, b, key, other], storage: history, prefs: {
    access: { key: 'private-fixture-local-key', lan: false }, routing: { mode: 'manual', manual: { workbuddy: a.id, 'workbuddy-ai': b.id },
      accounts: { [a.id]: { enabled: false, order: 2, weight: 4, private: 'private-fixture-pref' },
        [b.id]: { enabled: false, autoDisabled: true, autoDisabledReason: 'private-fixture-revoked', weight: 7 } } },
  } })
  const before = state(origin)
  const out = await send(origin, save)
  assert.equal(out.type, 'snapshot')
  assert.deepEqual(out.backup, { count: 2, added: 0, skipped: 2, needsLogin: 0, fileName: name, cancelled: false })
  assert.deepEqual(state(origin), before)
  const [frame] = backupCalls(origin)
  assert.deepEqual(Object.keys(frame).sort(), ['data', 'id', 'type'])
  assert.equal(frame.type, 'backupExport')
  const doc = JSON.parse(frame.data)
  assert.deepEqual(doc, { format: 'workbuddy-accounts', version: 2, exportedAt: new Date(now).toISOString(), mode: 'manual', count: 2,
    accounts: [profile({ name: a.name, tags: a.tags, routing: { enabled: false, order: 2, weight: 4, manual: true } }),
      profile({ site: b.site, name: b.name, enterpriseId: b.enterpriseId, enterpriseName: b.enterpriseName,
        routing: { enabled: true, order: 0, weight: 7, manual: true } })] })
  assert.doesNotMatch(frame.data, /private-fixture-|access|refresh|device|session|secret-relay|another-application|unused-profile|wb_first|wb_second|credits|checkin|cli/)
  assert.doesNotMatch(JSON.stringify([origin.logs, origin.posted]), /private-fixture-|access-token-aaaa|refresh-token-aaaa|fixture-same-1001/)
  noExternalAction(origin)

  const p = await boot({ pipe, storage: history })
  const old = state(p)
  const reply = await send(p, restore)
  assert.equal(reply.type, 'snapshot')
  assert.deepEqual(reply.backup, { count: 2, added: 2, skipped: 0, needsLogin: 2, fileName: name, cancelled: false })
  assert.deepEqual(Object.keys(backupCalls(p)[0]).sort(), ['id', 'type'])
  const [x, y] = records(p)
  assert.deepEqual(Object.keys(x).sort(), ['createdAt', 'enterpriseId', 'enterpriseName', 'expired', 'id', 'name', 'site', 'tags', 'uid', 'updatedAt'])
  assert.notEqual(x.id, a.id)
  assert.deepEqual([x.name, x.uid, x.tags, y.site, y.enterpriseId, y.enterpriseName], [a.name, a.uid, a.tags, b.site, b.enterpriseId, b.enterpriseName])
  assert.equal(reply.data.settings.routing.mode, 'manual')
  assert.deepEqual(reply.data.settings.routing.manual, { workbuddy: x.id, 'workbuddy-ai': y.id })
  assert.deepEqual(reply.data.settings.routing.accounts[x.id], { enabled: false, order: 2, weight: 4 })
  assert.deepEqual(reply.data.settings.routing.accounts[y.id], { enabled: true, order: 0, weight: 7 })
  assert.deepEqual(reply.data.accounts.map(r => [r.name, r.needsLogin, r.expired, r.hasRefresh, r.routingEnabled]), [[a.name, true, true, false, false], [b.name, true, true, false, true]])
  for (const key of Object.keys(history)) assert.deepEqual(p.store.get(key), old[key])
  assert.deepEqual(p.store.get('prefs').access, old.prefs.access)
  noPrivateOutput(p)
  noExternalAction(p)
  const restart = await boot({ pipe, storage: state(p) })
  const previous = state(restart)
  const duplicate = await send(restart, restore)
  assert.deepEqual(duplicate.backup, { ...reply.backup, added: 0, skipped: 2, needsLogin: 0 })
  assert.deepEqual(duplicate.data.accounts, reply.data.accounts)
  assert.deepEqual(state(restart), previous)
  assert.deepEqual(duplicate.data.tasks.accounts, [])
  await restart.emit('background.wake', {})
  noExternalAction(restart)
  noPrivateOutput(restart)
})

test('legacy profiles and duplicates leave existing credentials, quotas, routing and history untouched', async () => {
  const active = makeAccount({ id: 'wb_first', uid: 'fixture-same-1001', name: '已有', source: 'workbuddy', expires: now + 3600000, credits: { total: 106 } })
  const enterprise = profile({ enterpriseId: 'team-8', enterpriseName: '合成企业', name: '企业' })
  const international = profile({ site: 'workbuddy-ai', name: '国际' })
  const pipe = { selection: selection([profile(), enterprise, international, { ...enterprise, name: 'duplicate' }],
    { fileName: oldName, version: 1, count: 5, mode: '' }) } // one legacy key row was discarded before the pipe
  const prefs = { routing: { mode: 'manual', accounts: { wb_first: { enabled: false, weight: 3, keep: true } }, manual: { workbuddy: 'wb_first' } } }
  const p = await boot({ accounts: [active], pipe, prefs, storage: history })
  const before = state(p)
  const out = await send(p, restore)
  assert.deepEqual(out.backup, { fileName: oldName, count: 5, added: 2, skipped: 3, needsLogin: 2, cancelled: false })
  assert.deepEqual(records(p)[0], active)
  assert.deepEqual(records(p).map(r => r.name), ['已有', '企业', '国际'])
  assert.deepEqual(out.data.accounts.map(a => a.needsLogin), [false, true, true])
  for (const key of ['prefs', ...Object.keys(history)]) assert.deepEqual(p.store.get(key), before[key])
  const after = state(p)
  pipe.selection = selection([profile({ name: 'ignored', routing: { ...defaults, manual: true } })], { mode: 'weight' })
  assert.equal((await send(p, restore)).backup.added, 0)
  assert.deepEqual(state(p), after)
  noExternalAction(p)
  noPrivateOutput(p)
})

test('new profiles have no authorization until an explicit, matching browser login', async () => {
  const team = profile({ enterpriseId: 'team-10', enterpriseName: '合成企业', tags: ['测试标签'], routing: { ...defaults, enabled: false } })
  let selected = 'team-other'
  const p = await boot({ pipe: { selection: selection([team]) }, fetch: async url => {
    const path = new URL(url).pathname
    if (path.endsWith('/auth/state')) return apiResponse({ state: 'private-fixture-authorize', authUrl: 'https://copilot.tencent.com/login' })
    if (path.endsWith('/auth/token')) return apiResponse({ accessToken: 'private-fixture-fresh', expiresIn: 3600 })
    if (path.endsWith('/login/account')) return apiResponse({ uid: team.uid, nickname: '官方测试', enterpriseId: selected, enterpriseName: '企业' })
    return apiResponse({})
  } })
  const imported = await send(p, restore)
  const card = imported.data.accounts[0]
  assert.equal(card.needsLogin, true)
  assert.equal(card.hasRefresh, false)
  noExternalAction(p)
  const before = records(p)
  const login = async () => {
    const start = await p.sendFromPanel({ type: 'login.start', accountId: card.id, site: card.site }, m => m.type === 'login.started')
    assert.equal(start.login.accountId, card.id)
    return p.sendFromPanel({ type: 'login.poll', id: start.login.id }, m => m.type.startsWith('login.'))
  }
  assert.equal((await login()).type, 'login.error')
  assert.deepEqual(records(p), before)
  selected = team.enterpriseId
  const result = await login()
  assert.equal(result.type, 'login.done')
  assert.equal(result.account.needsLogin, false)
  assert.deepEqual(p.store.get('account-index'), [card.id])
  assert.deepEqual(records(p)[0].tags, team.tags)
  assert.equal(records(p)[0].source, 'workbuddy')
  assert.equal(p.store.get('prefs').routing.accounts[card.id].enabled, false)
  noPrivateOutput(p)
})

test('only a trusted panel frame with the exact command can initiate a native operation', async () => {
  const p = await boot({ accounts: [makeAccount()] })
  const before = state(p)
  for (const type of [restore, save]) {
    for (const extra of [{ path: 'another-application' }, { name: oldName }, { text: 'private-fixture-document' },
      { data: { accounts: [] } }, { view: 'panel' }, { maxBytes: 100000 }, { token: 'private-fixture-token' }]) {
      const out = await send(p, type, extra)
      assert.equal(out.type, 'error')
      assert.match(out.message, /账号页/)
    }
    for (const requestId of [undefined, 'private-fixture-id', {}, Number.NaN]) {
      const replies = await p.sendFromPanel({ type, requestId })
      assert.equal(replies[0].type, 'error')
      assert.equal(replies[0].requestId, undefined)
    }
    for (const [view, frame] of [['live-usage', 'other'], ['panel', ''], ['panel', undefined], [undefined, 'untrusted']]) {
      const n = p.posted.length
      await p.emit('ui.message', { view, frame, message: { type, requestId: 1 } })
      assert.equal(p.posted.length, n)
    }
  }
  assert.deepEqual(backupCalls(p), [])
  assert.deepEqual(state(p), before)
  noPrivateOutput(p)
  noExternalAction(p)
})

test('cancel returns a read-only snapshot without probing files, reconciling jobs, or writing ledgers', async () => {
  const p = await boot({ storage: history })
  const before = state(p)
  const seq = p.calls.length
  const out = await send(p, restore)
  assert.equal(out.type, 'snapshot')
  assert.deepEqual(out.backup, { count: 0, added: 0, skipped: 0, needsLogin: 0, fileName: '', cancelled: true })
  assert.deepEqual(state(p), before)
  const calls = p.calls.slice(seq)
  assert.equal(calls.some(c => ['storage.set', 'storage.delete', 'storage.keys', 'system.open', 'views.refresh', 'status.set'].includes(c.name)), false)
  assert.deepEqual(calls.filter(c => c.name === 'native.send').map(c => c.args[0].type), ['backupImport'])
  noPrivateOutput(p)
  noExternalAction(p)
})

test('a held selection cannot block account and settings writes, double-submit or use stale data', async () => {
  let release
  const pipe = { pick: (frame, answer) => { release = answer } }
  const p = await boot({ pipe, timeoutCap: 2000 })
  const pending = send(p, restore)
  await p.waitFor(() => release)
  assert.match((await send(p, restore)).message, /正在处理/)
  assert.match((await send(p, save)).message, /正在处理/)
  assert.equal(backupCalls(p).length, 1)
  await p.sendFromPanel({ type: 'routing.save', routing: { mode: 'weight', accounts: {} } }, m => m.saved === 'routing.save')
  const current = makeAccount({ uid: profile().uid, expires: now + 3600000 })
  for (const [key, value] of Object.entries(storageWithAccounts([current]))) p.store.set(key, value)
  await release(selection([profile(), profile({ uid: 'fixture-another' })], { mode: 'manual' }))
  const out = await pending
  assert.equal(out.backup.skipped, 1)
  assert.deepEqual(records(p)[0], current)
  assert.equal(p.store.get('prefs').routing.mode, 'weight')
  noExternalAction(p)
  noPrivateOutput(p)
})

test('malformed native replies, unsafe file names, injected credentials and hostile metadata fail before any write', async () => {
  const pipe = {}
  const p = await boot({ pipe, accounts: [makeAccount({ id: 'wb_first' })] })
  const before = state(p)
  const seq = p.calls.length
  const row = profile()
  for (const input of [null, { cancelled: true, accounts: [row] }, { path: 'another-application' },
    selection([row], { version: 3 }), selection([row], { count: 2 }), selection([row], { count: '1' }), selection([], { count: 0 }),
    selection([row], { fileName: '../' + name }), selection([row], { fileName: 'another-application.wbbackup' }),
    selection([row], { fileName: oldName }), selection([row], { fileName: oldName, version: 1, mode: 'manual' }),
    selection([row], { mode: '__proto__' }), selection([row], { path: 'private-fixture-home' }),
    selection(Array.from({ length: 501 }, () => row)),
    selection(Array.from({ length: 100 }, () => profile({ tags: Array.from({ length: 32 }, (_, i) => '星'.repeat(60) + i) }))),
    ...[{ site: 'invalid' }, { uid: 'anonymous_fragment' }, { uid: 'id\r\nheader' }, { uid: 33 }, { uid: '' }, { uid: 'a'.repeat(129) },
      { name: 'https://another-application.invalid' }, { name: 'access-token-aaaa' }, { name: 'invalid\u202e' }, { name: 'a'.repeat(261) },
      { enterpriseId: null }, { enterpriseId: '../bad' }, { enterpriseName: 'unknown' }, { tags: 'abc' }, { tags: ['a', 'a'] }, { tags: ['a'.repeat(65)] },
      { tags: ['refresh-token-aaaa'] }, { id: 'wb_first' }, { key: 'private-fixture-key' }, { access: 'private-fixture-token' },
      { source: 'cli' }, { sessionId: 'private-fixture-id' }, { routing: { ...defaults, weight: -1 } }, { routing: { ...defaults, enabled: 1 } },
      { routing: { ...defaults, autoDisabled: true } }, { routing: { ...defaults, order: 10001 } }].map(patch => selection([row, profile(patch)])),
  ]) {
    pipe.pick = (_, answer) => answer(input)
    const result = await send(p, restore)
    assert.equal(result.type, 'error')
    assert.equal(result.data, undefined)
  }
  assert.equal(p.calls.slice(seq).some(c => c.name === 'storage.set' || c.name === 'storage.delete'), false)
  pipe.save = (_, answer) => answer({ count: 1, fileName: 'private-fixture-folder/' + name })
  assert.equal((await send(p, save)).type, 'error')
  assert.deepEqual(state(p), before)
  noPrivateOutput(p)
  noExternalAction(p)
})

for (const failure of ['second-row', 'preferences', 'index', 'index-after-write', 'read']) {
  test('a failed ' + failure + ' rolls back the complete batch and permits a clean retry', async () => {
    const route = { ...defaults, enabled: false, order: 5 }
    const pipe = { selection: selection([profile({ routing: route }), profile({ uid: 'fixture-new-2002' })]) }
    const existing = makeAccount({ id: 'wb_first', expires: now + 3600000 })
    const p = await boot({ pipe, accounts: [existing], storage: history,
      prefs: { routing: { mode: 'order', accounts: { wb_first: { enabled: false, order: 6, keep: true } } }, retained: { enabled: true } } })
    const before = state(p)
    const call = p.kettu.call
    let rows = 0
    let failed = false
    p.kettu.call = async (name, key, ...rest) => {
      if (!failed && (failure === 'read' && name === 'storage.get' && key === 'account:wb_first' ||
        name === 'storage.set' && (failure === 'second-row' && key.startsWith('account:') && ++rows === 2 ||
          failure === 'preferences' && key === 'prefs' || failure.startsWith('index') && key === 'account-index'))) {
        failed = true
        if (failure === 'index-after-write') await call(name, key, ...rest)
        if (failure === 'preferences') return false
        throw Error('private-fixture-storage')
      }
      return call(name, key, ...rest)
    }
    const out = await send(p, restore)
    assert.equal(failed, true)
    assert.equal(out.type, 'error')
    assert.match(out.message, /存储/)
    assert.deepEqual(state(p), before)
    assert.equal((await send(p, restore)).backup.added, 2)
    assert.deepEqual(records(p)[0], existing)
    assert.deepEqual(p.store.get('prefs').routing.accounts.wb_first, before.prefs.routing.accounts.wb_first)
    assert.deepEqual(p.store.get('prefs').retained, before.prefs.retained)
    assert.equal(p.store.get('prefs').routing.mode, 'order')
    noPrivateOutput(p)
    noExternalAction(p)
  })
}

test('the first index and newly staged preferences are removed when the initial publish fails', async () => {
  const pipe = { selection: selection([profile({ routing: { ...defaults, enabled: false } })], { mode: 'weight' }) }
  const p = await boot({ pipe })
  p.store.delete('account-index')
  const before = state(p)
  const call = p.kettu.call
  p.kettu.call = async (name, ...args) => {
    const out = await call(name, ...args)
    if (name === 'storage.set' && args[0] === 'account-index') throw Error('private-fixture-storage')
    return out
  }
  assert.equal((await send(p, restore)).type, 'error')
  assert.deepEqual(state(p), before)
  noPrivateOutput(p)
})

test('oversized exports and names or tags containing known secrets never reach the companion', async () => {
  const a = makeAccount({ name: '主号', deviceToken: 'private-fixture-proof', sessionId: 'private-fixture-session' })
  const p = await boot({ accounts: [a] })
  for (const patch of [{ name: a.access }, { enterpriseId: 'team', enterpriseName: a.refresh }, { tags: [a.deviceToken] },
    { name: a.sessionId }, { name: p.store.get('prefs').access.key }, { tags: ['secret-relay-token'] }, { site: 'unknown' }, { uid: '' }]) {
    p.store.set('account:' + a.id, { ...a, ...patch })
    assert.equal((await send(p, save)).type, 'error')
  }
  const tags = Array.from({ length: 32 }, (_, i) => '备'.repeat(60) + i)
  const oversized = Array.from({ length: 100 }, (_, i) => makeAccount({ id: 'wb_large' + i, uid: 'user-' + i, tags }))
  for (const [k, v] of Object.entries(storageWithAccounts(oversized))) p.store.set(k, v)
  assert.match((await send(p, save)).message, /512/)
  p.store.set('account-index', [])
  assert.match((await send(p, save)).message, /没有/)
  assert.equal(backupCalls(p).length, 0)
  noPrivateOutput(p)
  noExternalAction(p)
})

test('unavailable, old, silent and failed native modules expose only safe diagnostics and discard late selections', async () => {
  const absent = loadPlugin({ hooks: { nativeUnavailable: true }, prefs: { registerProviders: false } })
  await absent.settle()
  for (const type of [restore, save]) assert.match((await send(absent, type)).message, /Windows 原生伴随程序/)
  let late
  const pipe = { pick: (_, answer) => { late = answer } }
  const p = await boot({ pipe, timeoutCap: 20 })
  const before = state(p)
  assert.match((await send(p, restore)).message, /超时/)
  assert.ok(p.timeouts.includes(95000))
  const n = p.posted.length
  await late(selection())
  assert.equal(p.posted.length, n)
  for (const [error, hint] of [['unknown request type', /原生伴随程序/], ['private-fixture-error', /原生伴随程序/],
    ['backup_unprotect', /原电脑.*同一 Windows 用户/], ['backup_size', /512/], ['backup_dialog', /文件选择器/], ['backup_timeout', /超时/]]) {
    pipe.pick = (_, answer) => answer(null, error)
    const out = await send(p, restore)
    assert.equal(out.type, 'error')
    assert.match(out.message, hint)
  }
  pipe.pick = (_, answer) => answer({ cancelled: true })
  assert.equal((await send(p, restore)).backup.cancelled, true)
  assert.deepEqual(state(p), before)
  noPrivateOutput(p)
  noExternalAction(p)
})

test('restart rolls back unindexed staging, keeps a published batch, and never scans for files', async () => {
  const pipe = { selection: selection([profile({ routing: { ...defaults, enabled: false, manual: true } })], { mode: 'manual' }) }
  const p = await boot({ pipe, prefs: { routing: { mode: 'order', manual: { workbuddy: 'wb_old' }, kept: 'kept' }, access: { key: 'private-fixture-local-key' } } })
  const before = state(p)
  let pending, published
  const call = p.kettu.call
  p.kettu.call = async (name, ...args) => {
    const publish = name === 'storage.set' && args[0] === 'account-index'
    if (publish) pending = state(p)
    const result = await call(name, ...args)
    if (publish) published = state(p)
    return result
  }
  assert.equal((await send(p, restore)).backup.added, 1)
  assert.ok(pending['account-backup-staging-v2'])
  assert.doesNotMatch(JSON.stringify(pending['account-backup-staging-v2']), secret)
  const rolledBack = await boot({ storage: pending })
  const kept = await boot({ storage: published })
  for (const restarted of [rolledBack, kept]) {
    assert.equal(restarted.store.has('account-backup-staging-v2'), false)
    assert.equal(restarted.calls.some(c => c.name === 'storage.keys'), false)
    assert.deepEqual(backupCalls(restarted), [])
    noExternalAction(restarted)
  }
  assert.deepEqual(state(rolledBack), before)
  assert.deepEqual(state(kept), state(p))
})

test('an elapsed UI deadline during staging rolls back before publication', async () => {
  const p = await boot({ pipe: { selection: selection([profile()]) } })
  const before = state(p)
  const call = p.kettu.call
  p.kettu.call = async (name, ...args) => {
    if (name === 'storage.set' && args[0].startsWith('account:')) p.clock.now += 110000
    return call(name, ...args)
  }
  const reply = await send(p, restore)
  assert.equal(reply.type, 'error')
  assert.match(reply.message, /超时/)
  assert.deepEqual(state(p), before)
  noExternalAction(p)
})

test('legacy in-plugin numeric user IDs are exported as exact strings', async () => {
  const p = await boot({ accounts: [makeAccount({ uid: 456789, name: 456789, expired: true })] })
  assert.equal((await send(p, save)).type, 'snapshot')
  const { uid, name } = JSON.parse(backupCalls(p)[0].data).accounts[0]
  assert.equal(uid, '456789')
  assert.equal(name, uid)
  noExternalAction(p)
})
