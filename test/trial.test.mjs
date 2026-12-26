import test from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin, apiResponse, makeAccount, storageWithAccounts } from './helpers.mjs'

const pathOf = (url) => new URL(url).pathname
const sse = 'data: ' + JSON.stringify({ choices: [{ delta: { content: 'OK' }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 2 } }) + '\n\ndata: [DONE]\n\n'
const chatBody = (model = 'glm-trial') => JSON.stringify({ model, stream: true, messages: [{ role: 'user', content: 'hello' }] })
const chatEvent = (model) => ({ id: 'trial-' + Math.random(), method: 'POST', path: '/v1/chat/completions', body: chatBody(model) })

function trialFetch(state, opts = {}) {
  const calls = []
  const fetch = async (url, init) => {
    const path = pathOf(url)
    if (/^\/(auth|billing|console)\//.test(path)) calls.push({ url, path, method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined })
    if (path === '/auth/realms/copilot/overseas/user/register') {
      state.registerCalls = (state.registerCalls || 0) + 1
      assert.equal(new URL(url).searchParams.get('userId'), state.uid)
      if (opts.registerFirst && state.registerCalls === 1) return apiResponse({}, { code: 500, msg: 'region required' })
      return apiResponse({}, { code: 200 })
    }
    if (path === '/billing/area/get-country-code') {
      if (opts.countryError) return { status: 500, headers: {}, body: 'boom' }
      return apiResponse({ data: { list: opts.countries || [{ Code: '852', EnName: 'Hong Kong', IOS2: 'HK' }, { Code: '65', EnName: 'Singapore', IOS2: 'SG' }] } })
    }
    if (path === '/console/login/account') return opts.submitFail ? apiResponse({}, { code: 500 }) : apiResponse({}, { code: 0 })
    if (path === '/billing/ide/trial') return opts.trialCode !== undefined ? apiResponse({}, { code: opts.trialCode }) : apiResponse({}, { code: 0 })
    return apiResponse({})
  }
  return { fetch, calls }
}

function trialPlugin(fetch, opts = {}) {
  const account = makeAccount({ id: 'intl', site: 'workbuddy-ai', uid: opts.uid || 'u-trial-1', name: '国际新号', access: 'access-token-intl', refresh: 'refresh-token-intl', ...(opts.account || {}) })
  const now = opts.now !== undefined ? opts.now : Date.now()
  return loadPlugin({
    now,
    storage: storageWithAccounts([account]),
    prefs: { registerProviders: false, routing: { mode: opts.mode || 'order' } },
    fetch,
    open: opts.open,
    read: opts.read,
  })
}

test('B4: 429/14017 on an international account activates the trial (region SG preferred) and retries the same account', async () => {
  const state = { uid: 'u-trial-1' }
  const { fetch, calls } = trialFetch(state, { registerFirst: true })
  let opens = 0
  const p = trialPlugin(fetch, {
    open: async () => ++opens === 1 ? { status: 429, handle: 'trial' } : { status: 200, handle: 'up' },
    read: async (h) => ({ data: h === 'trial' ? JSON.stringify({ error: { data: { code: 14017, msg: 'trial version is not yet activated' } } }) : sse, done: true }),
  })
  await p.settle()
  const [answer] = await p.emit('network.request', chatEvent())
  assert.equal(answer.status, 200)
  assert.equal(opens, 2, 'the same account is retried once after activation')
  const opensList = p.requests.filter((r) => r.open)
  assert.equal(opensList.length, 2)
  assert.equal(opensList[0].init.headers['X-User-Id'], 'u-trial-1')
  assert.equal(opensList[1].init.headers['X-User-Id'], 'u-trial-1')

  const reg = calls.filter((c) => c.path === '/auth/realms/copilot/overseas/user/register')
  assert.equal(reg.length, 2, 'register checked, then re-checked after submitting the region')
  const countries = calls.filter((c) => c.path === '/billing/area/get-country-code')
  assert.equal(countries.length, 1)
  assert.deepEqual(countries[0].body, { filterForbidden: 1 })
  const submit = calls.find((c) => c.path === '/console/login/account')
  assert.deepEqual(submit.body, { attributes: { countryCode: ['65'], countryFullName: ['Singapore'], countryName: ['SG'] } }, 'whitelist order prefers SG even when HK is listed first')
  const trial = calls.find((c) => c.path === '/billing/ide/trial')
  assert.ok(trial, 'one-time trial pack claimed')
  for (const c of calls) {
    assert.equal(new URL(c.url).origin, 'https://www.workbuddy.ai')
    assert.equal(c.headers.Authorization, 'Bearer access-token-intl')
    assert.match(c.headers['User-Agent'], /Chrome\/120\.0\.0\.0/)
    assert.equal(c.headers.Origin, 'https://www.workbuddy.ai')
    assert.equal(c.headers.Referer, 'https://www.workbuddy.ai/')
  }
  assert.equal(reg[0].headers['X-User-Id'], 'u-trial-1')
  assert.equal(reg[0].headers['X-Domain'], undefined)
  assert.equal(trial.headers['X-User-Id'], 'u-trial-1')
  assert.equal(trial.headers['X-Domain'], 'www.workbuddy.ai')

  const routing = p.store.get('routing-state') || {}
  assert.ok(!Object.values(routing.blocks || {}).some((b) => b.reason === 'trial-not-activated'), 'no cooldown block remains after activation')
  const snap = await p.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.deepEqual(snap.data.accounts[0].routingBlocks, [])
})

test('B4: no region prompt skips country submission; an already claimed trial pack (14051) is fine', async () => {
  const state = { uid: 'u-trial-2' }
  const { fetch, calls } = trialFetch(state, { trialCode: 14051 })
  let opens = 0
  const p = trialPlugin(fetch, {
    uid: 'u-trial-2',
    open: async () => ++opens === 1 ? { status: 429, handle: 'trial' } : { status: 200, handle: 'up' },
    read: async (h) => ({ data: h === 'trial' ? JSON.stringify({ code: 14017, msg: 'trial version is not yet activated' }) : sse, done: true }),
  })
  await p.settle()
  const [answer] = await p.emit('network.request', chatEvent())
  assert.equal(answer.status, 200)
  assert.equal(opens, 2)
  assert.equal(calls.filter((c) => c.path === '/auth/realms/copilot/overseas/user/register').length, 1)
  assert.equal(calls.filter((c) => c.path === '/console/login/account').length, 0)
  assert.equal(calls.filter((c) => c.path === '/billing/ide/trial').length, 1)
})

test('B4: failed activation leaves a 600 s trial-not-activated soft cooldown shown in snapshot and status', async () => {
  const state = { uid: 'u-trial-3' }
  const { fetch, calls } = trialFetch(state, { registerFirst: true, submitFail: true })
  let opens = 0
  const open = async () => ++opens === 1 ? { status: 429, handle: 'trial' } : { status: 200, handle: 'up' }
  const read = async (h) => ({ data: h === 'trial' ? JSON.stringify({ error: { code: '14017' } }) : sse, done: true })
  const now = Date.now()
  const p = trialPlugin(fetch, { uid: 'u-trial-3', now, open, read })
  await p.settle()
  const [first] = await p.emit('network.request', chatEvent())
  assert.equal(first.status, 429)
  assert.equal(opens, 1, 'no blind replay after activation failed')
  assert.equal(calls.filter((c) => c.path === '/auth/realms/copilot/overseas/user/register').length, 1)
  const block = p.store.get('routing-state').blocks['intl|*']
  assert.equal(block.reason, 'trial-not-activated')
  assert.equal(block.until, now + 600000)

  const snap = await p.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  const acc = snap.data.accounts.find((a) => a.id === 'intl')
  assert.equal(acc.routingBlocks.length, 1)
  assert.equal(acc.routingBlocks[0].reason, 'trial-not-activated')
  assert.equal(acc.routingBlocks[0].label, '试用未激活')
  const status = await p.exports.status()
  assert.ok(status.includes('路由冷却 国际新号：'), status)
  assert.ok(status.includes('试用未激活'), status)

  // Within the cooldown the account is skipped without another upstream attempt or activation call.
  const [second] = await p.emit('network.request', chatEvent())
  assert.equal(second.status, 429)
  assert.equal(opens, 1)
  assert.equal(calls.filter((c) => c.path === '/auth/realms/copilot/overseas/user/register').length, 1)
})

test('B4: 14017 is recognized in every response envelope shape, while a plain 429 stays rate-limit', async () => {
  const bodies = [
    { code: 14017, msg: 'trial not activated' },
    { error: { code: 14017, msg: 'x' } },
    { error: { data: { code: 14017, msg: 'x' } } },
    { data: { code: '14017' } },
    { error: { message: 'Trial version is not yet activated' } },
  ]
  for (const body of bodies) {
    let opens = 0
    const p = loadPlugin({
      storage: storageWithAccounts([makeAccount({ id: 'cn', uid: 'u-cn' })]),
      prefs: { registerProviders: false, routing: { mode: 'order' } },
      fetch: async () => apiResponse({}),
      open: async () => ++opens === 1 ? { status: 429, handle: 'trial' } : { status: 200, handle: 'up' },
      read: async (h) => ({ data: h === 'trial' ? JSON.stringify(body) : sse, done: true }),
    })
    await p.settle()
    const [answer] = await p.emit('network.request', chatEvent())
    assert.equal(answer.status, 429, JSON.stringify(body))
    assert.equal(opens, 1)
    const block = p.store.get('routing-state').blocks['cn|*']
    assert.equal(block.reason, 'trial-not-activated', JSON.stringify(body))
    assert.equal(p.requests.filter((r) => r.url.includes('/auth/realms/copilot/') || r.url.includes('/console/login/account')).length, 0, 'a CN account never calls intl activation endpoints')
  }
  let opens = 0
  const p = loadPlugin({
    storage: storageWithAccounts([makeAccount({ id: 'cn', uid: 'u-cn' })]),
    prefs: { registerProviders: false, routing: { mode: 'order' } },
    fetch: async () => apiResponse({}),
    open: async () => ++opens === 1 ? { status: 429, handle: 'limited' } : { status: 200, handle: 'up' },
    read: async (h) => ({ data: h === 'limited' ? JSON.stringify({ code: 14003, msg: 'too many requests' }) : sse, done: true }),
  })
  await p.settle()
  await p.emit('network.request', chatEvent())
  const block = p.store.get('routing-state').blocks['cn|*']
  assert.equal(block.reason, 'rate-limit')
})

test('B4: activation is attempted at most once per account per request and respects the 600 s uid cooldown', async () => {
  const state = { uid: 'u-trial-4' }
  const { fetch, calls } = trialFetch(state)
  let opens = 0
  const p = trialPlugin(fetch, {
    uid: 'u-trial-4',
    open: async () => { opens++; return { status: 429, handle: 'trial' } },
    read: async () => ({ data: JSON.stringify({ code: 14017 }), done: true }),
  })
  await p.settle()
  const [answer] = await p.emit('network.request', chatEvent())
  assert.equal(answer.status, 429)
  assert.equal(opens, 2, 'one retry after activation, then the second 14017 blocks')
  const registerCalls = () => calls.filter((c) => c.path === '/auth/realms/copilot/overseas/user/register').length
  assert.equal(registerCalls(), 1, 'activation succeeded on the first register check (code 200)')
  // Second request right away: account is in its 600 s soft cooldown, so nothing is sent at all.
  const [again] = await p.emit('network.request', chatEvent())
  assert.equal(again.status, 429)
  assert.equal(opens, 2)
  assert.equal(registerCalls(), 1)
})

test('B4: the non-chat relay loop also activates an international trial after 429/14017 and retries the same account', async () => {
  const state = { uid: 'u-trial-media' }
  const { fetch: activationFetch, calls } = trialFetch(state)
  const fetch = async (url, init) => {
    const path = pathOf(url)
    if (path === '/v3/config') {
      return apiResponse({
        agents: [{ name: 'cli', models: ['glm-trial'] }],
        models: [
          { id: 'glm-trial', name: 'GLM Trial', maxInputTokens: 200000, credits: 'x0.29' },
          { id: 'hunyuan-image-alpha', name: 'Hunyuan Image', tags: ['text-to-image'] },
        ],
      })
    }
    return activationFetch(url, init)
  }
  let opens = 0
  const account = makeAccount({ id: 'intl-media', site: 'workbuddy-ai', uid: 'u-trial-media', name: '国际新号', access: 'access-token-intl', refresh: 'refresh-token-intl' })
  const p = loadPlugin({
    storage: storageWithAccounts([account]),
    prefs: { registerProviders: false, routing: { mode: 'order' } },
    fetch,
    open: async (url) => {
      opens++
      if (opens === 1) return { status: 429, handle: 'trial', headers: { 'content-type': 'application/json' } }
      return { status: 200, handle: 'img', headers: { 'content-type': 'application/json' } }
    },
    read: async (h) => ({
      data: h === 'trial'
        ? JSON.stringify({ error: { data: { code: 14017, msg: 'trial version is not yet activated' } } })
        : JSON.stringify({ code: 0, data: { created: 1766500000, data: [{ url: 'https://cos.example/img.png' }], usage: { credit: 5.71 } } }),
      done: true,
    }),
  })
  await p.settle()
  const [answer] = await p.emit('network.request', { id: 'img-trial', method: 'POST', path: '/v1/images/generations', body: JSON.stringify({ model: 'workbuddy-ai:hunyuan-image-alpha', prompt: 'a cat', size: '1024x1024' }) })
  assert.equal(answer.status, 200, answer.body)
  assert.equal(opens, 2, 'the same account is retried once after activation')
  assert.equal(calls.filter((c) => c.path === '/auth/realms/copilot/overseas/user/register').length, 1)
  assert.equal(calls.filter((c) => c.path === '/billing/ide/trial').length, 1)
  assert.ok(!Object.values((p.store.get('routing-state') || {}).blocks || {}).some((b) => b.reason === 'trial-not-activated'))
})
