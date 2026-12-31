import assert from 'node:assert/strict'
import test from 'node:test'
import { apiResponse, apiError, loadPlugin, makeAccount, storageWithAccounts } from './helpers.mjs'

const now = Date.parse('2026-12-30T10:00:00+08:00')
const account = makeAccount({ uid: 'fixture-user', loginAt: now - 10000, expires: now + 3600000 })
const cnUrl = 'https://www.workbuddy.cn/ide/login?state=browser-approval&platform=workbuddy'
const aiUrl = 'https://www.workbuddy.ai/oauth2/authorize?response_type=code&state=browser-approval'
const login = { type: 'login.start', site: account.site }
let sequence = 0
async function send(p, request, frame = 'initiator') {
  const requestId = ++sequence
  await p.emit('ui.message', { view: 'panel', frame, message: { ...request, requestId } })
  const replies = p.posted.filter(r => r.message.requestId === requestId)
  assert.ok(replies.length > 0)
  assert.ok(replies.every(r => r.to.frame === frame))
  return replies.map(r => r.message)
}
async function boot({ accounts = [], url = cnUrl, storage, state, approve, clipboardFail = false } = {}) {
  const p = loadPlugin({ now, prefs: { registerProviders: false }, storage: storage || storageWithAccounts(accounts), clipboardFail,
    fetch: async request => {
      const u = new URL(request)
      if (u.pathname === '/v2/plugin/auth/state') return state ? state(u) : apiResponse({ state: 'fixture-private-state', authUrl: url })
      if (u.pathname.endsWith('/auth/token')) return approve ? apiResponse({ accessToken: 'fixture-private-access', expiresIn: 7200 }) : apiError(200, { code: 11217 })
      if (u.pathname === '/v2/plugin/login/account') return apiResponse({ uid: account.uid, type: 'personal' })
      return apiResponse({ Accounts: [], tasks: [] })
    } })
  await p.settle()
  return p
}
async function assertPrivate(p) {
  const rest = []
  for (const { message, to } of p.posted) {
    if (['login.started', 'login.link'].includes(message.type)) {
      assert.ok(to.frame)
      assert.equal(to.view, 'panel')
      const value = structuredClone(message)
      if (value.login) delete value.login.url
      else delete value.url
      rest.push(value)
    } else rest.push(message)
  }
  assert.doesNotMatch(JSON.stringify([rest, p.store.get('log'), p.logs, p.notifications, p.toasts, await p.exports.status(), await p.exports.accounts({})]),
    /browser-approval|fixture-private-|copilot\.tencent\.com\/login|workbuddy\.cn\/ide\/login|workbuddy\.ai\/oauth2\/authorize/)
}

for (const [label, fields, url] of [['new', {}, cnUrl], ['targeted', { accountId: account.id }, cnUrl], ['international', { site: 'workbuddy-ai' }, aiUrl]]) {
  test('one automatic copy and one scoped URL on ' + label + ' start, no copies on restore, open or poll', async () => {
    const p = await boot({ url, accounts: fields.accountId ? [account] : [] })
    const [started, snap] = await send(p, { ...login, ...fields })
    assert.equal(started.type, 'login.started')
    const { id } = started.login
    assert.equal(started.login.url, url)
    assert.equal(started.login.accountId, fields.accountId)
    assert.equal(started.opened, true)
    assert.equal(started.copied, true)
    assert.deepEqual(p.opened, [url])
    assert.deepEqual(p.clipboard, [url])
    assert.equal(snap.data.logins[0].url, undefined)
    assert.equal(snap.data.logins[0].state, undefined)
    assert.equal((await send(p, { type: 'login.poll', id }))[0].type, 'login.pending')
    assert.equal((await send(p, { type: 'login.open', id }))[0].type, 'toast')
    await send(p, { type: 'hello' })
    await send(p, { type: 'snapshot' })
    const [link] = await send(p, { type: 'login.link', id })
    assert.deepEqual(link, { type: 'login.link', id, requestId: sequence, url })
    const [other] = await send(p, { type: 'login.link', id, frame: 'initiator' }, 'other-page')
    assert.equal(other.url, '')
    assert.equal(other.otherPanel, true)
    assert.equal((await send(p, { type: 'login.copy', id }, 'other-page'))[0].copied, false)
    assert.equal((await send(p, { type: 'login.open', id }, 'other-page'))[0].type, 'error')
    assert.equal((await send(p, { ...login, ...fields }))[0].copied, false)
    p.clock.now += 2000
    await p.emit('background.wake', {})
    assert.deepEqual(p.clipboard, [url])
    await assertPrivate(p)
    const q = await boot({ storage: Object.fromEntries(p.store) })
    assert.equal((await send(q, { type: 'login.link', id }))[0].url, url)
    assert.equal((await send(q, { type: 'login.link', id }, 'rebuilt'))[0].url, '')
    assert.deepEqual(q.clipboard, [])
    assert.deepEqual(q.opened, [])
    const [copy] = await send(q, { type: 'login.copy', id })
    assert.deepEqual(copy, { type: 'login.copied', id, requestId: sequence, copied: true })
    assert.deepEqual(q.clipboard, [url])
    await assertPrivate(q)
  })
}

test('clipboard refusal cannot block login and a deliberate retry uses the saved URL only', async () => {
  const p = await boot({ approve: true })
  const call = p.kettu.call
  let attempts = 0
  p.kettu.call = async (op, ...args) => {
    if (op === 'system.clipboard.write' && !attempts++) throw Error('fixture-private-host ' + cnUrl)
    return call(op, ...args)
  }
  const [started] = await send(p, login)
  const id = started.login.id
  assert.equal(started.opened, true)
  assert.equal(started.copied, false)
  assert.equal(started.login.url, cnUrl)
  assert.equal((await send(p, { type: 'login.copy', id, url: 'https://example.invalid/login' }))[0].type, 'error')
  assert.equal(attempts, 1)
  assert.equal((await send(p, { type: 'login.copy', id }))[0].copied, true)
  assert.equal((await send(p, { type: 'login.poll', id }))[0].type, 'login.done')
  assert.equal((await send(p, { type: 'login.link', id }))[0].url, '')
  assert.equal((await send(p, { type: 'login.copy', id }))[0].copied, false)
  assert.equal(attempts, 2)
  assert.deepEqual(p.clipboard, [cnUrl])
  assert.equal(p.store.has('login:' + id), false)
  await assertPrivate(p)
})

test('two panels share one start, one open and one copy, each gets its own request ID', async () => {
  let release, starts = 0
  const p = await boot({ accounts: [account], state: () => new Promise(resolve => { starts++; release = resolve }) })
  const request = { ...login, accountId: account.id }
  const both = Promise.all([send(p, request, 'one'), send(p, request, 'two')])
  await p.waitFor(() => release)
  release(apiResponse({ state: 'fixture-private-state', authUrl: cnUrl }))
  const [[x], [y]] = await both
  assert.equal(starts, 1)
  assert.notEqual(x.requestId, y.requestId)
  assert.equal(x.login.id, y.login.id)
  assert.ok(x.copied && x.opened)
  assert.equal(x.login.url, cnUrl)
  assert.equal(y.login.url, undefined)
  assert.equal(y.otherPanel, true)
  assert.deepEqual(p.clipboard, [cnUrl])
  assert.deepEqual(p.opened, [cnUrl])
  const manual = { type: 'login.copy', id: x.login.id }
  assert.equal((await send(p, manual, 'two'))[0].copied, false)
  const [[left], [right]] = await Promise.all([send(p, manual, 'one'), send(p, manual, 'one')])
  assert.ok(left.copied && right.copied)
  assert.deepEqual(p.clipboard, [cnUrl, cnUrl])
  await assertPrivate(p)
})

for (const action of ['cancel', 'expire', 'remove', 'replace', 'finish']) {
  test('a delayed browser open never copies or returns an old URL after ' + action, async () => {
    let release
    const p = await boot({ accounts: [account], approve: true })
    const call = p.kettu.call
    p.kettu.call = async (op, ...args) => {
      if (op === 'system.open') return new Promise(resolve => { release = resolve })
      return call(op, ...args)
    }
    const pending = send(p, { ...login, accountId: account.id })
    await p.waitFor(() => release)
    const id = p.store.get('login-index')[0]
    if (action === 'cancel') await send(p, { type: 'login.cancel', id })
    if (action === 'expire') p.clock.now = p.store.get('login:' + id).expiresAt
    if (action === 'remove') await send(p, { type: 'account.remove', id: account.id })
    if (action === 'replace') p.store.set('account:' + account.id, { ...account, loginAt: now + 1 })
    if (action === 'finish') assert.equal((await send(p, { type: 'login.poll', id }))[0].type, 'login.done')
    release(true)
    assert.equal((await pending)[0].type, 'login.gone')
    assert.deepEqual(p.clipboard, [])
    assert.equal((await send(p, { type: 'login.link', id }))[0].url, '')
    assert.equal((await send(p, { type: 'login.copy', id }))[0].copied, false)
    assert.deepEqual(p.clipboard, [])
    await assertPrivate(p)
  })
}

test('a slower earlier start cannot overwrite a newer authorization link', async () => {
  let release
  const p = await boot({ state: u => u.host === 'copilot.tencent.com' ? new Promise(resolve => { release = resolve }) :
    apiResponse({ state: 'fixture-private-2', authUrl: aiUrl }) })
  const old = send(p, login)
  await p.waitFor(() => release)
  const [newest] = await send(p, { ...login, site: 'workbuddy-ai' })
  assert.equal(newest.copied, true)
  release(apiResponse({ state: 'fixture-private-1', authUrl: cnUrl }))
  assert.equal((await old)[0].copied, false)
  assert.deepEqual(p.clipboard, [aiUrl])
  await assertPrivate(p)
})

test('when the browser cannot open, a valid scoped URL still reaches the initiating frame', async () => {
  const p = await boot({ clipboardFail: true })
  const call = p.kettu.call
  p.kettu.call = async (op, ...args) => {
    if (op === 'system.open') throw Error('fixture-private-host ' + cnUrl)
    return call(op, ...args)
  }
  const [started] = await send(p, login)
  assert.equal(started.opened, false)
  assert.equal(started.copied, false)
  assert.equal(started.login.url, cnUrl)
  assert.equal((await send(p, { type: 'login.copy', id: started.login.id }))[0].copied, false)
  await assertPrivate(p)
})

test('reject untrusted origins, credentials, callback and nested redirect parameters before opening or copying', async () => {
  const safe = 'https://copilot.tencent.com/login'
  for (const url of [
    'http://copilot.tencent.com/login', 'https://copilot.tencent.com.example.invalid/login', 'https://www.workbuddy.ai/login',
    'https://www.workbuddy.cn:8443/login', 'https://user@copilot.tencent.com/login', 'https://copilot.tencent.com@example.invalid/login',
    'https://example.invalid/login', 'https://copilot.tencent.com/evil', 'https://copilot.tencent.com/v2/plugin/auth/token?state=x',
    safe + '/callback?state=x', safe + '?code=fixture-private-code', safe + '?%2563ode=fixture-private-code',
    safe + '/accessToken', safe + '?oauth_code=fixture-private-code',
    safe + '?client_secret=fixture-private-credential', safe + '?ID_TOKEN=fixture-private-token', safe + '#access_token=fixture-private-token',
    safe + '?refreshToken=fixture-private-token', safe + '?device%5Ftoken=fixture-private-token', safe + '?x=bad%0Avalue',
    safe + '?callback=/return', safe + '?redirect_uri=https%3A%2F%2Fexample.invalid', safe + '?state=x%26next%3D%2Fcallback',
    safe + '?from=javascript%3Aalert(1)', safe + '?x=%ZZ', safe + '/..%2Fother',
  ]) {
    const p = await boot({ url })
    const [answer] = await send(p, login)
    assert.equal(answer.type, 'error', url)
    assert.deepEqual(p.clipboard, [])
    assert.deepEqual(p.opened, [])
    assert.ok(!p.store.has('login-index'))
    assert.ok(!JSON.stringify([p.posted, p.logs, p.store.get('log')]).includes(url))
  }
})

test('a frame is required, unindexed and malformed records cannot be recovered by supplying their ID', async () => {
  const p = await boot()
  await p.emit('ui.message', { view: 'panel', message: login })
  assert.equal(p.requests.length, 0)
  assert.deepEqual(p.opened, [])
  const [started] = await send(p, login)
  const id = started.login.id, key = 'login:' + id
  const original = p.store.get(key)
  p.store.set('login-index', [])
  assert.equal((await send(p, { type: 'login.link', id }))[0].url, '')
  assert.equal((await send(p, { type: 'login.copy', id }))[0].copied, false)
  p.store.set('login-index', [id])
  for (const fields of [{ url: 'https://example.invalid/login' }, { status: 'exchanging' }, { accountId: 'other' },
    { expiresAt: now }, { url: cnUrl + '&code=fixture-private-code' }]) {
    p.store.set(key, { ...original, ...fields })
    assert.equal((await send(p, { type: 'login.link', id }))[0].url, '')
    assert.equal((await send(p, { type: 'login.copy', id }))[0].copied, false)
    assert.equal((await send(p, { type: 'login.open', id }))[0].type, 'error')
  }
  assert.deepEqual(p.opened, [cnUrl])
  assert.deepEqual(p.clipboard, [cnUrl])
  await assertPrivate(p)
})

for (const type of ['login.link', 'login.copy']) test('cancel wins while a ' + type + ' record is being read', async () => {
  const p = await boot()
  const [started] = await send(p, login)
  const id = started.login.id
  const call = p.kettu.call
  let release
  p.kettu.call = async (op, key, ...args) => {
    if (op === 'storage.get' && key === 'login:' + id && !release) await new Promise(resolve => { release = resolve })
    return call(op, key, ...args)
  }
  const pending = send(p, { type, id })
  await p.waitFor(() => release)
  const cancelled = send(p, { type: 'login.cancel', id }, 'other-page')
  release()
  const [result] = await pending
  await cancelled
  if (type === 'login.link') assert.equal(result.url, '')
  else assert.equal(result.copied, false)
  assert.deepEqual(p.clipboard, [cnUrl])
  assert.equal(p.store.has('login:' + id), false)
  await assertPrivate(p)
})
