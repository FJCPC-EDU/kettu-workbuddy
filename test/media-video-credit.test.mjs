import test from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin, apiResponse, makeAccount, storageWithAccounts } from './helpers.mjs'

const beforeMidnight = Date.parse('2026-06-15T15:59:55Z')
const nextDay = beforeMidnight + 11000
const day = '2026-06-15'
const firstId = 'video_fixture_one'
const secondId = 'video_fixture_two'

function queuedVideo(id, account, credit) {
  return { id, upstreamId: String(credit), accountId: account.id, accountName: account.name,
    model: 'fixture-video', source: 'http', status: 'queued' }
}

async function boot(now, storage) {
  const account = makeAccount({ expires: nextDay + 3600000 })
  const polls = []
  const p = loadPlugin({
    now, storage: storage || { ...storageWithAccounts([account]), 'media-tasks': [queuedVideo(firstId, account, 4), queuedVideo(secondId, account, 7)] },
    prefs: { registerProviders: false }, fetch: async () => apiResponse({}),
    open: async (url, { body }) => {
      assert.ok(url.endsWith('/v2/videos/tasks'))
      const { task_id } = JSON.parse(body)
      polls.push(task_id)
      return { status: 200, body: JSON.stringify({ code: 0, data: {
        status: 'completed', usage: { credit: Number(task_id) }, data: [{ url: 'https://media.example/fixture.mp4' }],
      } }) }
    },
  })
  await p.settle()
  return { p, polls }
}

let pollSequence = 0
async function poll(p, id = firstId, onHead) {
  const handle = 'fixture-poll-' + (++pollSequence)
  const [answer] = await p.emit('network.request', { id: handle, method: 'GET', path: '/v1/videos/' + id })
  assert.equal(answer.status, 200, answer.body)
  if (onHead) onHead(answer)
  if (answer.more) await p.waitFor(() => p.finishes.some((f) => f.handle === handle))
  const body = answer.more ? p.writes.filter((w) => w.handle === handle).map((w) => w.data).join('') : answer.body
  const task = JSON.parse(body)
  assert.equal(task.completion, undefined)
  return task
}

for (const fault of ['record', 'ledger', 'terminal']) test(`video credit is posted once when the ${fault} write fails`, async () => {
  const { p, polls } = await boot(beforeMidnight)
  const orig = p.kettu.call
  let refuse = true, attempted = false
  p.kettu.call = async (name, ...args) => {
    if (refuse && name === 'storage.set') {
      const [key, rows] = args
      if ((fault === 'ledger' && key === 'credit-daily') || (key === 'media-tasks' && rows.some((r) => r.id === firstId &&
        ((fault === 'record' && r.completion) || (fault === 'terminal' && r.status === 'completed'))))) {
        attempted = true
        return false
      }
    }
    return orig(name, ...args)
  }

  assert.equal((await poll(p)).status, 'queued')
  assert.ok(attempted)
  const persisted = p.store.get('media-tasks')[0]
  assert.equal(persisted.status, 'queued')
  assert.equal(persisted.completion?.credit, fault === 'record' ? undefined : 4)
  assert.equal(p.store.get('credit-daily')?.total || 0, fault === 'terminal' ? 4 : 0)
  assert.equal((await poll(p)).status, 'queued')
  assert.deepEqual(polls, ['4'])

  // If the recovery record could not be saved, retry the still-observed result in memory.
  // Otherwise re-open a fresh plugin with only the durable state, on the next Beijing day.
  let recovered = p, recoveredPolls = polls
  if (fault === 'record') {
    refuse = false
    p.clock.now = nextDay
  } else {
    ({ p: recovered, polls: recoveredPolls } = await boot(nextDay, Object.fromEntries(p.store)))
  }
  const done = await poll(recovered)
  assert.equal(done.status, 'completed')
  assert.equal(done.credit, 4)
  assert.equal(done.completed_at, Math.floor(beforeMidnight / 1000))
  assert.equal((await poll(recovered)).status, 'completed')
  assert.deepEqual(recoveredPolls, fault === 'record' ? ['4'] : [])
  assert.deepEqual(recovered.store.get('credit-daily').days[day], { total: 4, count: 1 })
  const [cancel] = await recovered.emit('network.request', { id: 'fixture-late-cancel', method: 'POST', path: '/v1/videos/' + firstId + '/cancel' })
  assert.equal(cancel.status, 409)

  assert.equal((await poll(recovered, secondId)).credit, 7)
  const ledger = recovered.store.get('credit-daily')
  assert.deepEqual(ledger.days[day], { total: 4, count: 1 })
  assert.equal(ledger.total, 7)
  assert.deepEqual(ledger.videoCredits, [secondId], 'only the still-needed marker survived the next charge')
})

test('concurrent video completions wait for the ledger write covering their own task', async () => {
  const { p, polls } = await boot(beforeMidnight)
  const orig = p.kettu.call
  let entered, release, held = false
  const firstWrite = new Promise((resolve) => { entered = resolve })
  const gate = new Promise((resolve) => { release = resolve })
  const terminalOrder = []
  p.kettu.call = async (name, ...args) => {
    if (name === 'storage.set' && args[0] === 'credit-daily' && args[1].total === 4 && !held) {
      held = true
      // Capture exactly what the host would have received when the call was made.
      const snapshot = structuredClone(args[1])
      entered()
      await gate
      return orig(name, args[0], snapshot)
    }
    if (name === 'storage.set' && args[0] === 'media-tasks') {
      for (const row of args[1].filter((r) => r.status === 'completed')) {
        if (!terminalOrder.some((item) => item.id === row.id)) {
          const saved = p.store.get('credit-daily')
          terminalOrder.push({ id: row.id, total: saved?.total, posted: saved?.videoCredits?.includes(row.id) })
        }
      }
    }
    return orig(name, ...args)
  }

  let receiveHead
  const firstHead = new Promise((resolve) => { receiveHead = resolve })
  const a = poll(p, firstId, receiveHead)
  await firstWrite
  const b = poll(p, secondId)
  const duplicate = poll(p, secondId)
  try {
    await p.waitFor(() => p.store.get('media-tasks').every((r) => r.completion?.credit > 0))
    assert.equal((await firstHead).more, true, 'the ledger gate forces a deferred answer')
    assert.deepEqual(terminalOrder, [])
  } finally { release() }
  assert.deepEqual((await Promise.all([a, b, duplicate])).map((t) => t.status), ['completed', 'completed', 'completed'])
  assert.deepEqual(polls.sort(), ['4', '7'])
  assert.equal(terminalOrder.length, 2)
  assert.ok(terminalOrder.every((entry) => entry.posted))
  assert.equal(terminalOrder.find((entry) => entry.id === secondId).total, 11)
  assert.deepEqual(p.store.get('credit-daily').days[day], { total: 11, count: 2 })
})
