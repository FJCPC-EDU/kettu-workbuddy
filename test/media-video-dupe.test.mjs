import test from 'node:test'
import assert from 'node:assert/strict'
import { loadCodeBuddy, assertRetiredService, assertRetired, cliSnapshot } from './helpers.mjs'

const path = '/v1/videos'
const body = { model: 'kling-video-v3', prompt: 'private-request', seconds: 5 }
// Every state that previously allowed polling, cancellation or resubmission
// must survive upgrade, reload and a burst of equivalent submissions verbatim.
for (const state of [
  { status: 'submitting', submit_dispatched: false }, { status: 'submitting', submit_dispatched: true },
  { status: 'lost', submit_uncertain: true }, { status: 'queued', upstreamId: 'private-upstream' },
  { status: 'running', submit_fingerprint: 'v2:' + 'a'.repeat(64) }, { status: 'completed', usage: { credit: 3 } },
  { status: 'cancelled' }, ...['invalid_token', 'broken body', 'HTTP 408', 'transport error', 'HTTP 500'].map(error => ({ status: 'failed', error, submit_uncertain: true })),
]) for (const count of [1,60]) {
  test('video history remains read-only (' + count + ') ' + JSON.stringify(state), async () => {
    const tasks = Array.from({ length: count }, (_, i) => ({ id: 'video-' + i, site: 'workbuddy', accountId: 'wb_acc1', ...state }))
    let storage = { 'media-tasks': tasks }
    for (let i = 0; i < 2; i++) {
      const p = loadCodeBuddy({ storage })
      await p.settle()
      await Promise.all([p.emit('background.wake'), ...Array.from({length: 5}, () => assertRetiredService(p, path, body)),
        assertRetiredService(p, path + '/video-0', {}, { method: 'GET' }), assertRetiredService(p, path + '/video-0/cancel'),
        assertRetiredService(p, '/mcp', { method: 'tools/call', params: { name: 'workbuddy_generate_video', arguments: body } })])
      await assertRetired(p, { type: 'media.cancel', id: 'video-0' })
      const snapshot = await cliSnapshot(p)
      assert.equal(snapshot.usage.callsTotal, 0)
      assert.equal(snapshot.usage.total, 0)
      assert.doesNotMatch(JSON.stringify(snapshot), /private-upstream|submit_fingerprint|video-0/)
      assert.deepEqual(p.store.get('media-tasks'), tasks)
      assert.deepEqual(p.calls.filter(c => c.args[0] === 'media-tasks'), [])
      assert.equal(p.calls.some(c => c.name === 'crypto.sha256'), false)
      storage = Object.fromEntries(p.store)
    }
  })
}

for (const size of [512,896]) test('a pair of different images cannot trigger reservation or uploads ' + size, async () => {
  const p = loadCodeBuddy()
  await p.settle()
  for (const byte of [1,2]) {
    const image = Buffer.alloc(size * size)
    image[image.length / 2] = byte
    await assertRetiredService(p, path, { ...body, image: 'data:image/png;base64,' + image.toString('base64') })
  }
  assert.equal(p.store.has('media-tasks'), false)
  assert.equal(p.calls.filter(c => c.name === 'encoding.base64Decode').length, 0)
})
