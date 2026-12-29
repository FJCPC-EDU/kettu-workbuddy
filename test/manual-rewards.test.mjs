import test from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin, makeAccount, storageWithAccounts, apiResponse } from './helpers.mjs'

const growth = '/activity/growth/'
const yesterday = new Date(Date.now() - 16 * 3600000).toISOString().slice(0, 10)
const cases = [
  ['travel', 'depart', growth + 'buddy/travel/depart', { location_id: 2 }],
  ['travel', 'arrival', growth + 'buddy/travel/claim', {}],
  ['box', 'open', '/v2' + growth + 'buddy/open', { count: 1 }],
  ['streak', 'makeup', growth + 'makeup-cards/use', { target_date: yesterday }],
  ['streak', 'redeem', growth + 'redeem', { tier: '14d' }],
  ['streak', 'draw', growth + 'lottery/draw', {}],
  ['benefits', 'gift', '/billing/meter/claim-gift', {}],
  ['benefits', 'compensation', '/billing/meter/claim-compensation', {}],
  ['benefits', 'campaign', '/portal/activity/tasks/ai_chat/claim', {}],
]
async function setup(section, action) {
  const a = makeAccount(), writes = [], reads = []
  const flags = { allowed: true, price: 8 }
  const plugin = loadPlugin({ storage: storageWithAccounts([a]), prefs: { autoCheckin: false, registerProviders: false }, fetch: async (url, init) => {
    const u = new URL(url), path = u.pathname, ok = flags.allowed
    const settled = writes.length > 0 && !flags.fail
    const data = {
      'buddy/info': { buddy: { name: 'Mimi' } }, 'buddy/travel/status': { state: settled && action === 'arrival' ? 'idle' : ok ? action === 'arrival' ? 'arrived' : 'idle' : 'traveling', daily_limit_reached: false, record_id: 5 },
      'buddy/travel/config': { locations: [{ id: 2, name: '杭州' }] }, 'buddy/list': {},
      energy: { balance: settled ? 20 : 28 }, 'buddy/quota': { affordable: 3, max_open_count: 5, energy_cost: flags.price },
      streak: { makeup_cards: { balance: ok ? 1 : 0 }, redemption_status: { tiers: [{ tier: '14d', days: 14 }], tier_14d_status: settled ? 'redeemed' : ok ? 'available' : 'locked' } },
      heatmap: { cells: [{ date: yesterday, score: settled ? 1 : 0 }] }, 'lottery/summary': { module: { enabled: ok }, chances: settled ? 0 : 1 },
      'get-user-resource': { can_claim_gift: ok, gift_claimed: settled }, 'compensation-status': { active: ok, claimed: settled },
      config: { config: { in_period: ok && u.search.includes('starbucks') } }, tasks: { tasks: [{ task_code: 'ai_chat', target_count: 3 }], progress: [{ task_code: 'ai_chat', progress: 3, claimed_at: settled ? 123 : null }] }, vouchers: {}
    }[path.split('/growth/').pop().replace('/billing/meter/', '').replace('/portal/activity/', '')]
    if (flags.optionalFailure && path.endsWith('/config')) throw Error('campaign unavailable')
    if (data) { reads.push(path); return apiResponse(data) }
    if (init.method === 'POST') {
      writes.push({ path, body: JSON.parse(init.body), search: u.search })
      if (flags.fail) throw Error(a.access)
      if (action !== 'campaign') flags.allowed = false
      return apiResponse({ credit: 12, prize_type: 'physical', need_address: true })
    }
    return apiResponse({})
  } })
  await plugin.settle()
  const refresh = async () => (await plugin.sendFromPanel({ type: 'tasks.refresh', section, force: true }, m => m.saved === 'tasks.refresh')).data.tasks.accounts[0].sections[section]
  const s = await refresh()
  const index = s.items.findIndex(i => i.action === action)
  assert.ok(index >= 0, action)
  const send = (extra = {}) => plugin.sendFromPanel({ type: 'tasks.reward', section, account: a.id, revision: s.revision, action, index, confirmed: true, ...extra })
  return { send, refresh, flags, writes, reads, a, plugin }
}
for (const [section, action, path, body] of cases) {
  test('manual ' + action + ' checks eligibility, submits once and re-reads', async () => {
    const { send, writes, reads, flags } = await setup(section, action)
    if (['open', 'draw', 'makeup', 'redeem', 'depart'].includes(action)) await send({ confirmed: false })
    assert.equal(writes.length, 0)
    const before = reads.length
    const messages = await send()
    assert.equal(writes.length, 1, JSON.stringify(messages.filter(m => m.type === 'toast')))
    assert.match(messages.find(m => m.type === 'toast').message, /已回查确认/)
    assert.equal(writes[0].path, path)
    const { client_token, ...rest } = writes[0].body
    if (['open', 'draw', 'redeem'].includes(action)) assert.match(client_token, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i)
    assert.deepEqual(rest, body)
    if (action === 'campaign') assert.match(writes[0].search, /activity_code=campaign_starbucks_2026/)
    if (action === 'draw') assert.match(JSON.stringify(messages), /地址/)
    assert.ok(reads.length > before * 2)
    flags.allowed = true
    await send()
    assert.equal(writes.length, 1)
    const stale = await setup(section, action)
    stale.flags.allowed = false
    await stale.send()
    assert.equal(stale.writes.length, 0)
  })
}

for (const [section, action] of cases) {
  test(action + ' serializes two panels, redacts failure and blocks replay after refresh', async () => {
    const { send, refresh, writes, flags, a, reads } = await setup(section, action)
    flags.fail = true
    const before = reads.length
    const messages = await Promise.all([send(), send()])
    assert.match(JSON.stringify(messages), /正在处理任务/)
    assert.ok(!JSON.stringify(messages).includes(a.access))
    assert.equal(writes.length, 1)
    assert.ok(reads.length > before * 2)
    const s = await refresh()
    assert.ok(!s.items.some(i => i.action === action))
    assert.equal(writes.length, 1)
  })
}

test('storage key order does not change a confirmed quote', async () => {
  const { send, plugin, a, writes } = await setup('box', 'open')
  const key = 'tasks:v2:' + a.id
  const row = plugin.store.get(key)
  row.sections.box.items = row.sections.box.items.map(i => Object.fromEntries(Object.entries(i).reverse()))
  plugin.store.set(key, row)
  await send()
  assert.equal(writes.length, 1)
})

test('optional campaign outage does not block a confirmed compensation', async () => {
  const { send, flags, writes } = await setup('benefits', 'compensation')
  flags.optionalFailure = true
  await send()
  assert.deepEqual(writes.map(w => w.path), ['/billing/meter/claim-compensation'])
})

test('unknown or changed prices and ineligible accounts never open boxes', async () => {
  for (const price of [null, 0, 9, 50]) {
    const { flags, send, writes } = await setup('box', 'open')
    flags.price = price
    await send()
    assert.equal(writes.length, 0)
  }
  for (const change of [{ site: 'workbuddy-ai' }, { enterpriseId: 'e' }, { source: 'key' }, { expired: true }, { authPauseUntil: Date.now() + 60000 }]) {
    const { a, plugin, send, writes } = await setup('box', 'open')
    plugin.store.set('account:' + a.id, { ...a, ...change })
    await send()
    assert.equal(writes.length, 0)
  }
})

test('panel sends random travel immediately and confirms other manual spending', async () => {
  const { readFile } = await import('node:fs/promises')
  const panel = await readFile(new URL('../sh.kettu/ui/panel.js', import.meta.url), 'utf8')
  const controls = new Function('el', 'state', 'taskLabel', 'taskButton', panel.slice(panel.indexOf('function rewardControls'), panel.indexOf('function rewardCard')) + 'return rewardControls')(
    () => ({ replaceChildren(...nodes) { this.nodes = nodes } }), {}, zh => zh, (text, click) => ({ text, click }))
  for (const action of ['depart', 'draw', 'redeem', 'makeup']) {
    const sent = []
    const bar = controls({ action, cost: 8, balance: 28 }, x => sent.push(x))
    if (action === 'depart') { assert.equal(bar.nodes[0].text, '去旅行'); bar.nodes[0].click(); assert.deepEqual(sent, [true]); continue }
    bar.nodes[0].click()
    bar.nodes[2].click()
    bar.nodes[0].click()
    assert.deepEqual(sent, [])
    bar.nodes[1].click()
    assert.deepEqual(sent, [true])
  }
})
