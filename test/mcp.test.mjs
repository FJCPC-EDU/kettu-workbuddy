import test from 'node:test'
import assert from 'node:assert/strict'
import { loadCodeBuddy, assertRetired, assertRetiredService, cliRequest } from './helpers.mjs'

import { readFileSync } from 'node:fs'

const tools = {
  workbuddy_generate_image: { model: 'hunyuan-image-alpha', prompt: 'private-cat', size: '1024x1024' },
  workbuddy_edit_image: { prompt: 'private-blue', image: ['data:image/png;base64,QUJD', 'https://example.invalid/img'] },
  workbuddy_generate_video: { prompt: 'private-video', model: 'kling-video-v3', seconds: 5 },
  workbuddy_get_video: { task_id: 'fixture-queued' }, workbuddy_cancel_video: { task_id: 'fixture-queued' },
  workbuddy_tts: { text: 'private-speech', format: 'wav' }, workbuddy_transcribe: { audio: 'AQIDBA==' },
  workbuddy_embed: { input: ['private-embedding'] }, workbuddy_list_media_models: {},
}

test('no registration permission or old MCP server on boot, wake, listener or settings changes', async () => {
  const m = JSON.parse(readFileSync(new URL('../plugin.json', import.meta.url), 'utf8'))
  assert.equal(m.extensions['sh.kettu'].permissions.includes('extensions.register'), false)
  for (const loc of Object.values(m.locales)) assert.ok(loc.about.length <= 4000)
  const p = loadCodeBuddy({ prefs: { registerProviders: true, media: { models: true } } })
  await p.settle()
  await p.emit('background.wake')
  await p.emit('settings.changed', { key: 'relay_origin' })
  assert.equal(p.addedServers.size, 0)
  assert.equal(p.calls.find(c => c.name.startsWith('extensions.')), undefined)
  assert.equal(p.providers.get('cn').models.some(row => /video|image|tts|embed/.test(row.id)), false)
})

for (const [name, args] of Object.entries(tools)) for (const site of ['workbuddy','workbuddy-ai']) {
  test('retired MCP ' + name + ' refuses site ' + site + ' before reads, writes or cancellation', async () => {
    const tasks = [{ id: 'fixture-queued', status: 'queued', upstreamId: 'private-task' }]
    const p = loadCodeBuddy({ storage: { 'media-tasks': tasks } })
    await p.settle()
    const key = p.store.get('prefs').access.key
    const params = { name, arguments: { site, ...args } }
    const rpc = { jsonrpc: '2.0', id: 11, method: 'tools/call', params }
    await assertRetiredService(p, '/mcp', rpc)
    for (const path of ['/workbuddy/mcp','/u/mcp']) {
      assert.equal((await cliRequest(p, 'no-key', {}, { path })).status, 401)
      await assertRetiredService(p, path, rpc, { headers: { 'x-api-key': key } })
    }
    assert.deepEqual(p.store.get('media-tasks'), tasks)
    assert.equal(p.calls.some(c => c.args[0] === 'media-tasks'), false)
    assert.equal(p.store.has('credit-daily'), false)
  })
}
for (const method of ['initialize','notifications/initialized','tools/list','tools/call','ping']) test('old RPC ' + method + ' and malformed calls are unavailable', async () => {
  const p = loadCodeBuddy()
  await p.settle()
  await assertRetiredService(p, '/mcp', { jsonrpc: '2.0', method, params: { name: 'unknown', arguments: null } })
  await assertRetiredService(p, '/mcp', {}, { body: '{' })
  await assertRetired(p, { type: 'media.cancel', taskId: 'private-video' })
})
