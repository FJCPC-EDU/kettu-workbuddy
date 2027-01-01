import assert from 'node:assert/strict'
import test from 'node:test'
import { loadPlugin, makeAccount, storageWithAccounts, apiResponse } from './helpers.mjs'

const key = 'wk-synthetic-scope-key'
const account = makeAccount()
const config = () => apiResponse({ agents: [{ name: 'cli', models: ['glm-5.3', 'gpt-5.5'] }], models: [
  { id: 'glm-5.3', name: 'GLM', maxInputTokens: 200000, supportsImages: true, credits: 'x0' },
  { id: 'gpt-5.5', name: 'GPT', credits: 'x0' },
  { id: 'hunyuan-image-alpha', tags: ['text-to-image'] },
] })
async function boot(scope, extra = {}) {
  const p = loadPlugin({ storage: storageWithAccounts([account]),
    prefs: { registerProviders: false, access: { key, ...(scope === undefined ? {} : { scope }) }, ...extra },
    fetch: async () => config(),
  })
  await p.settle()
  return p
}
const request = async (p, path, method = 'GET', headers = { 'X-API-Key': key }) =>
  (await p.emit('network.request', { id: 'scope-' + path, from: '127.0.0.1', path, method, headers,
    body: JSON.stringify({ model: 'glm-5.3', messages: [{ role: 'user', content: 'hello' }] }) }))[0]
const payload = r => JSON.parse(r.body)
const save = (p, scope) => p.sendFromPanel({ type: 'access.save', scope, requestId: 260 }, m => m.requestId === 260)

test('legacy settings retain all capabilities and scope saves validate, persist and survive restart', async () => {
  const p = await boot()
  const snap = await p.sendFromPanel({ type: 'hello' }, m => m.type === 'snapshot')
  assert.equal(snap.data.access.scope, 'all')
  assert.equal((await save(p, 'media')).data.scope, 'media')
  const before = structuredClone([...p.store])
  for (const scope of ['invalid', null, {}, ['all']]) {
    assert.equal((await save(p, scope)).type, 'error')
    assert.deepEqual([...p.store], before)
  }
  const restarted = loadPlugin({ storage: Object.fromEntries(before) })
  await restarted.settle()
  assert.equal((await request(restarted, '/workbuddy/v1/responses', 'POST')).status, 403)
  assert.equal((await save(p, 'chat')).data.scope, 'chat')
  const secretFree = JSON.stringify([snap, p.posted, p.logs])
  assert.ok(!secretFree.includes(key))
  assert.ok(!secretFree.includes(account.access))
})

test('scope limits all authenticated aliases before reading bodies, recording usage or reaching upstream', async () => {
  for (const scope of ['chat', 'media']) {
    const p = await boot(scope)
    const denied = scope === 'chat'
      ? ['/v1/images/generations', '/v1/images/edits', '/v1/videos', '/v1/videos/job/cancel', '/v1/audio/speech', '/v1/audio/transcriptions', '/v1/embeddings', '/v1/media/models', '/mcp']
      : ['/v1/chat/completions', '/v1/responses', '/v1/messages', '/v1/messages/count_tokens', '/v1/cn/responses', '/v1/intl/chat/completions']
    for (const prefix of ['/workbuddy', '/u', '/u/' + key]) {
      for (const path of denied) {
        const before = p.requests.length
        const answer = await request(p, prefix + path, 'POST')
        assert.equal(answer.status, 403, prefix + path)
        assert.equal(payload(answer).error.code, 'access_scope_denied')
        assert.equal(p.requests.length, before)
      }
      assert.equal((await request(p, prefix + '/v1/models', 'GET', { 'X-API-Key': 'wrong-key' })).status, 401)
    }
    assert.equal((await request(p, '/workbuddy/v1/models', 'GET', { 'X-API-Key': key, 'X-WorkBuddy-Scope': 'all' })).status, 200)
    // The host's random-path provider is independent of the external client key.
    assert.equal((await request(p, '/v1/cn/messages/count_tokens', 'POST', {})).status, 200)
    assert.equal((await request(p, '/health')).status, 200)
    assert.equal(p.requests.some(r => r.open || r.start), false)
  }
})

test('model catalogues and Codex projection share authorization, site, selections and scope', async () => {
  for (const scope of ['all', 'chat', 'media']) {
    const p = await boot(scope, { models: { workbuddy: ['glm-5.3'], 'workbuddy-ai': [] } })
    const list = payload(await request(p, '/workbuddy/v1/models')).data
    assert.equal(list.some(r => r.type === 'chat'), scope !== 'media')
    assert.equal(list.some(r => r.type === 'image'), scope !== 'chat')
    assert.ok(!list.some(r => r.id.endsWith('gpt-5.5')))
    const before = p.requests.length
    const codex = payload(await request(p, '/workbuddy/v1/codex/models')).models
    assert.deepEqual(codex.map(r => r.slug), list.filter(r => r.type === 'chat').map(r => r.id))
    if (scope === 'media') assert.equal(p.requests.length, before, 'empty chat catalogue does not fetch upstream')
    else {
      assert.equal(codex[0].display_name, 'GLM')
      assert.deepEqual(codex[0].input_modalities, ['text', 'image'])
      assert.equal(codex[0].context_window, 200000)
      assert.deepEqual(codex[0].supported_reasoning_levels, [])
      assert.equal(codex[0].supported_in_api, true)
    }
    const cn = payload(await request(p, '/workbuddy/v1/cn/codex/models')).models
    assert.deepEqual(cn.map(r => r.slug), scope === 'media' ? [] : ['glm-5.3'])
    assert.equal((await request(p, '/workbuddy/v1/codex/models', 'POST')).status, 405)
    assert.equal((await request(p, '/workbuddy/v1/codex/models', 'GET', {})).status, 401)
    await save(p, scope === 'media' ? 'chat' : 'media')
    const changed = payload(await request(p, '/workbuddy/v1/models')).data
    assert.equal(changed.some(r => r.type === 'chat'), scope === 'media')
  }
})

test('media scope explicitly lists media even when combined listing is disabled', async () => {
  const p = await boot('media', { media: { models: false } })
  const list = payload(await request(p, '/u/v1/models')).data
  assert.ok(list.length)
  assert.ok(list.every(r => r.type !== 'chat'))
  await save(p, 'all')
  assert.ok(payload(await request(p, '/u/v1/models')).data.every(r => r.type === 'chat'))
})

test('a settings read failure cannot widen the authenticated key scope', async () => {
  for (const scope of ['chat', 'media']) {
    const p = await boot(scope)
    const path = scope === 'chat' ? '/workbuddy/v1/media/models' : '/workbuddy/v1/messages/count_tokens'
    assert.equal((await request(p, path, 'POST')).status, 403)
    const call = p.kettu.call
    p.kettu.call = async (name, ...args) => {
      if (name === 'storage.get' && args[0] === 'prefs') throw new Error('synthetic read failure')
      return call(name, ...args)
    }
    const before = p.requests.length
    for (const target of [path, '/workbuddy/v1/models', '/workbuddy/v1/codex/models', '/u/mcp']) {
      const answer = await request(p, target, 'POST')
      assert.equal(answer.status, 500)
    }
    assert.equal(p.requests.length, before)
    p.kettu.call = call
    assert.equal((await request(p, path, 'POST')).status, 403)
  }
})
