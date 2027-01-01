import assert from 'node:assert/strict'
import test from 'node:test'
import { apiResponse, loadPlugin, makeAccount, storageWithAccounts } from './helpers.mjs'

const now = Date.parse('2027-01-02T00:00:00Z')
const account = makeAccount({ expires: now + 7200000 })
const model = { id: 'fixture-chat', name: 'Fixture', maxInputTokens: 200000, maxOutputTokens: 32000, credits: 'x0' }
const config = () => apiResponse({ agents: [{ name: 'cli', models: [model.id] }], models: [model] })
async function boot() {
  const hooks = {}
  const p = loadPlugin({ now, prefs: { registerProviders: false }, storage: storageWithAccounts([account]),
    fetch: async () => config(), hooks,
    instrument: code => code + '\nObject.assign(__wbTestHooks, { wbRouteResetFromText });',
    open: async () => ({ status: 200, handle: 'fixture-chat' }),
    read: async () => ({ data: 'data: {"choices":[{"index":0,"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', done: true }),
  })
  await p.settle()
  return Object.assign(p, hooks)
}

test('reset offsets belong to their timestamp and invalid calendar dates never roll over', async () => {
  const p = await boot()
  for (const [stamp, iso] of [
    ['2027-01-02 18:00:00 UTC+05:30', '2027-01-02T12:30:00Z'],
    ['2027-01-02 18:00:00 GMT-3:30', '2027-01-02T21:30:00Z'],
    ['2027-01-02 18:00:00 UTC+0545', '2027-01-02T12:15:00Z'],
    ['2028-02-29 18:00:00 UTC+8', '2028-02-29T10:00:00Z'],
  ]) assert.equal(p.wbRouteResetFromText('reported UTC-5; reset at ' + stamp, now), Date.parse(iso), stamp)
  for (const stamp of [
    '2027-02-29 18:00:00 UTC+8', '2027-04-31 18:00:00 UTC+8', '2027-01-02 24:00:00 UTC+8',
    '2027-01-02 18:60:00 UTC+8', '2027-01-02 18:00:60 UTC+8', '2027-01-02 18:00:00 UTC+05:99',
    '2027-01-02 18:00:00 UTC+14:01', '2027-01-02 18:00:00 UTC+05:xx',
    '2027-01-02 18:00:00 UTC+05:', '2027-01-02 18:00:00 UTC+05:300',
    '2027-01-02 18:00:00 UTC+05.5', '2027-01-02 18:00:00; other UTC+8',
  ]) assert.equal(p.wbRouteResetFromText('reset at ' + stamp, now), 0, stamp)
})

test('model capacity aliases project only known catalogue values', async () => {
  const p = await boot()
  const [answer] = await p.emit('network.request', { method: 'GET', path: '/v1/cn/models' })
  const row = JSON.parse(answer.body).data.find(r => r.id === model.id)
  assert.equal(row.maxInputTokens, model.maxInputTokens)
  assert.equal(row.maxOutputTokens, model.maxOutputTokens)
  assert.equal(row.context_length, row.context_window)
  assert.equal(row.max_output_tokens, row.maxOutputTokens)
})

test('Hermes token_count is validated locally and omitted from the upstream history', async () => {
  const p = await boot()
  for (const count of [0, 42, 1.5]) {
    const [answer] = await p.emit('network.request', { id: 'hint-' + count, method: 'POST', path: '/v1/cn/chat/completions',
      body: JSON.stringify({ model: model.id, messages: [{ role: 'user', content: 'hello ' + count, token_count: count }] }) })
    assert.equal(answer.status, 200)
    const sent = JSON.parse(p.requests.filter(r => r.open).at(-1).init.body)
    assert.ok(sent.messages.every(m => !Object.hasOwn(m, 'token_count')))
  }
  const before = p.requests.length
  for (const count of ['42', -1, null, {}, true]) {
    const [answer] = await p.emit('network.request', { id: 'bad-hint', method: 'POST', path: '/v1/cn/chat/completions',
      body: JSON.stringify({ model: model.id, messages: [{ role: 'user', content: 'invalid', token_count: count }] }) })
    assert.equal(answer.status, 400)
  }
  assert.equal(p.requests.length, before)
})
