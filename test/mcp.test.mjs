import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loadPlugin, apiResponse, makeAccount, storageWithAccounts } from './helpers.mjs'

const manifest = JSON.parse(readFileSync(new URL('../plugin.json', import.meta.url), 'utf8'))
const ext = manifest.extensions['sh.kettu']
const pathOf = (url) => new URL(url).pathname

// A /v3/config with one image, one edit and one video model plus a chat model.
function mediaCatalog() {
  return async (url) => {
    if (pathOf(url) === '/v3/config') {
      return apiResponse({
        agents: [{ name: 'cli', models: ['glm-5.3'] }],
        models: [
          { id: 'glm-5.3', name: 'GLM-5.3', maxInputTokens: 200000, credits: 'x0.29' },
          { id: 'hunyuan-image-alpha', name: 'Hunyuan Image', tags: ['text-to-image'] },
          { id: 'hunyuan-image-alpha-edit', name: 'Hunyuan Edit', tags: ['image-to-image'] },
          { id: 'kling-video-v3', name: 'Kling Video', tags: ['text-to-video', 'image-to-video'], videoGeneration: { resolutions: ['720P', '1080P'], defaultResolution: '720P', defaultSeconds: 5, minSeconds: 4, maxSeconds: 15, defaultAspectRatio: '16:9', aspectRatios: ['16:9', '9:16'], maxPromptLength: 2500 } },
        ],
      })
    }
    return apiResponse({})
  }
}

const listenerUrl = 'http://127.0.0.1:53111/secret-relay-token'
async function boot(opts = {}) {
  const p = loadPlugin({
    storage: opts.storage || storageWithAccounts(opts.accounts || [makeAccount()]),
    prefs: { registerProviders: false, ...(opts.prefs || {}) },
    fetch: opts.fetch || mediaCatalog(),
    open: opts.open,
    read: opts.read,
    start: opts.start,
    finish: opts.finish,
    timeoutCap: opts.timeoutCap,
  })
  await p.waitFor(() => p.listeners.has('WorkBuddy models'))
  await p.settle()
  return p
}

let seq = 0
const rpc = async (p, msg, path = '/mcp') => {
  const id = 'mcp-req-' + (++seq)
  const [answer] = await p.emit('network.request', { id, listener: 'WorkBuddy models', method: 'POST', path, headers: { 'content-type': 'application/json' }, body: JSON.stringify(msg) })
  return answer
}
const callTool = async (p, name, args) => {
  const a = await rpc(p, { jsonrpc: '2.0', id: ++seq, method: 'tools/call', params: { name, arguments: args || {} } })
  return JSON.parse(a.body)
}

test('manifest: extensions.register is declared and about texts stay within 4000 characters', () => {
  assert.ok(ext.permissions.includes('extensions.register'), 'extensions.register permission')
  for (const locale of ['zh-CN', 'en']) {
    assert.ok(manifest.locales[locale].about.length <= 4000, locale + ' about: ' + manifest.locales[locale].about.length)
  }
})

for (const [tool, model, path] of [
  ['workbuddy_generate_image', 'hunyuan-image-alpha', '/v2/images/generations'],
  ['workbuddy_edit_image', 'hunyuan-image-alpha-edit', '/v2/images/edits'],
  ['workbuddy_generate_video', 'kling-video-v3', '/v2/videos/generations'],
]) test(`${tool} honors an explicit site over a conflicting model prefix`, async () => {
  const sent = []
  const p = await boot({
    accounts: [makeAccount(), makeAccount({ id: 'fixture-intl-account', site: 'workbuddy-ai' })],
    open: async (url, init) => {
      sent.push([new URL(url).hostname, pathOf(url), JSON.parse(init.body).model])
      const data = path.includes('/videos/') ? { id: 'fixture-intl-task' } : { data: [{ b64_json: 'QUJD' }] }
      return { status: 200, body: JSON.stringify({ code: 0, data }) }
    },
  })
  const args = { model: 'workbuddy:' + model, site: 'workbuddy-ai', prompt: 'Fixture prompt' }
  if (tool === 'workbuddy_edit_image') args.image = 'data:image/png;base64,QUJD'
  const { result } = await callTool(p, tool, args)
  assert.ok(!result.isError, JSON.stringify(result))
  assert.deepEqual(sent, [['www.workbuddy.ai', path, model]])
})

test('MCP and panel report refused local video cancellation and allow retry', async () => {
  const account = makeAccount()
  const id = 'fixture-cancel-shared'
  const p = await boot({ storage: { ...storageWithAccounts([account]), 'media-tasks': [{ id, accountId: account.id, upstreamId: id, status: 'queued' }] } })
  const orig = p.kettu.call
  let refuse = true
  p.kettu.call = async (name, ...args) => {
    if (refuse && name === 'storage.set' && args[0] === 'media-tasks' && args[1][0].status === 'cancelled') return false
    return orig(name, ...args)
  }
  const cancel = () => callTool(p, 'workbuddy_cancel_video', { task_id: id }).then((r) => r.result)
  const denied = await cancel()
  assert.equal(denied.isError, true)
  assert.match(denied.content[0].text, /HTTP 503: .*请重试取消.*video_cancel_not_saved/)
  const panel = await p.sendFromPanel({ type: 'media.cancel', id }, (m) => m.type === 'error')
  assert.match(panel.message, /未停止追踪，请重试取消/)
  assert.equal(p.store.get('media-tasks')[0].status, 'queued')
  refuse = false
  const done = await cancel()
  assert.ok(!done.isError)
  assert.equal(JSON.parse(done.content[0].text).error.code, 'cancelled')
  assert.equal(p.store.get('media-tasks')[0].status, 'cancelled')
  assert.ok(!p.requests.some((r) => r.open), 'cancellation has no upstream request')
})

test('the plugin registers itself as a streamable-http MCP server with the real listener URL', async () => {
  const p = await boot()
  await p.waitFor(() => p.addedServers.has('workbuddy-media'))
  const added = p.addedServers.get('workbuddy-media')
  assert.deepEqual(added, { name: 'workbuddy-media', type: 'streamable-http', url: listenerUrl + '/mcp' })
  const registered = p.calls.filter((c) => c.name === 'extensions.addMcpServer')
  assert.equal(registered.length, 1, 'registered once per boot for the same URL')
  // The secret URL never appears in the panel snapshot, logs or status output.
  const snap = await p.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(snap.data.mcp.registered, true)
  assert.ok(!JSON.stringify(snap.data).includes('secret-relay-token'))
  assert.ok(!JSON.stringify(p.store).includes('secret-relay-token'))
  assert.ok(!(await p.exports.status({})).includes('secret-relay-token'))
  // A later wake keeps the existing registration (same URL) without calling again.
  await p.emit('background.wake', { name: 'default' })
  assert.equal(p.calls.filter((c) => c.name === 'extensions.addMcpServer').length, 1)
})

test('the MCP endpoint lives only behind the listener secret: other paths 404, non-POST 405, bad JSON errors', async () => {
  const p = await boot()
  const [other] = await p.emit('network.request', { id: 'x1', listener: 'WorkBuddy models', method: 'POST', path: '/v1/other', body: '{}' })
  assert.equal(other.status, 404)
  const mcpOther = await rpc(p, { jsonrpc: '2.0', id: 1, method: 'ping' }, '/mcpx')
  assert.equal(mcpOther.status, 404)
  // The listener itself enforces the secret path; the plugin never opens a public route.
  assert.ok(p.listeners.get('WorkBuddy models').url.endsWith('/secret-relay-token'))
  const [get] = await p.emit('network.request', { id: 'g1', listener: 'WorkBuddy models', method: 'GET', path: '/mcp' })
  assert.equal(get.status, 405)
  const [del] = await p.emit('network.request', { id: 'd1', listener: 'WorkBuddy models', method: 'DELETE', path: '/mcp' })
  assert.equal(del.status, 405)
  const [bad] = await p.emit('network.request', { id: 'b1', listener: 'WorkBuddy models', method: 'POST', path: '/mcp', body: '{not json' })
  assert.equal(bad.status, 400)
  assert.equal(JSON.parse(bad.body).error.code, -32700)
  const [unknownMethod] = await p.emit('network.request', { id: 'u1', listener: 'WorkBuddy models', method: 'POST', path: '/mcp', body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'resources/list' }) })
  assert.equal(unknownMethod.status, 200)
  assert.equal(JSON.parse(unknownMethod.body).error.code, -32601)
})

test('initialize, notifications/initialized, ping and tools/list speak JSON-RPC 2.0', async () => {
  const p = await boot()
  const init = await rpc(p, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } } })
  assert.equal(init.status, 200)
  assert.ok(/application\/json/.test(init.headers['content-type']))
  const r = JSON.parse(init.body)
  assert.equal(r.jsonrpc, '2.0')
  assert.equal(r.id, 1)
  assert.equal(r.result.protocolVersion, '2025-03-26')
  assert.ok(r.result.capabilities && r.result.capabilities.tools)
  assert.equal(r.result.serverInfo.name, 'workbuddy-media')
  assert.equal(r.result.serverInfo.version, manifest.version)
  const notif = await rpc(p, { jsonrpc: '2.0', method: 'notifications/initialized' })
  assert.equal(notif.status, 202)
  const ping = JSON.parse((await rpc(p, { jsonrpc: '2.0', id: 2, method: 'ping' })).body)
  assert.deepEqual(ping.result, {})
  const list = JSON.parse((await rpc(p, { jsonrpc: '2.0', id: 3, method: 'tools/list' })).body).result.tools
  const names = list.map((t) => t.name)
  for (const want of ['workbuddy_generate_image', 'workbuddy_edit_image', 'workbuddy_generate_video', 'workbuddy_get_video', 'workbuddy_cancel_video', 'workbuddy_tts', 'workbuddy_transcribe', 'workbuddy_embed', 'workbuddy_list_media_models']) {
    assert.ok(names.includes(want), 'tool listed: ' + want)
  }
  for (const tool of list) {
    assert.ok(tool.description && tool.description.length > 30, tool.name + ' has a description')
    assert.equal(tool.inputSchema.type, 'object')
    assert.ok(tool.inputSchema.properties, tool.name + ' has a schema')
  }
})

test('unknown tools, unknown arguments and missing required arguments return errors without calling upstream', async () => {
  const p = await boot()
  const unknown = JSON.parse((await rpc(p, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'workbuddy_chat', arguments: {} } })).body)
  assert.equal(unknown.error.code, -32602)
  assert.ok(/Unknown tool/.test(unknown.error.message))
  const missing = await callTool(p, 'workbuddy_generate_image', {})
  assert.equal(missing.result.isError, true)
  assert.ok(/prompt/.test(missing.result.content[0].text))
  const extra = await callTool(p, 'workbuddy_generate_image', { prompt: 'x', nope: 1 })
  assert.equal(extra.result.isError, true)
  const badJson = await callTool(p, 'workbuddy_generate_image', 'not-an-object')
  assert.ok(badJson.error && badJson.error.code === -32602)
  const badSite = await callTool(p, 'workbuddy_tts', { text: 'hi', site: 'mars' })
  assert.equal(badSite.result.isError, true)
  assert.equal(p.requests.filter((r) => r.open || r.start).length, 0, 'no upstream call for invalid input')
})

test('workbuddy_generate_image calls the relay image path and returns image content with credit', async () => {
  let sent = null
  const p = await boot({
    open: async (url, init) => { sent = { url, init }; return { status: 200, handle: 'up-img', headers: { 'content-type': 'application/json' } } },
    read: async () => ({ data: JSON.stringify({ code: 0, data: { created: 1766500000, data: [{ b64_json: 'iVBORw0KGgoAAAANSUhEUg==' }], usage: { credit: 5.71 } } }), done: true }),
  })
  const out = await callTool(p, 'workbuddy_generate_image', { prompt: 'a cat', model: 'hunyuan-image-alpha', size: '1024x1024' })
  assert.equal(out.error, undefined)
  const content = out.result.content
  const img = content.find((c) => c.type === 'image')
  assert.ok(img, 'image content returned')
  assert.equal(img.mimeType, 'image/png')
  assert.equal(img.data, 'iVBORw0KGgoAAAANSUhEUg==')
  const meta = JSON.parse(content.find((c) => c.type === 'text').text)
  assert.equal(meta.credit, 5.71)
  assert.equal(meta.model, 'hunyuan-image-alpha')
  assert.equal(sent.url, 'https://copilot.tencent.com/v2/images/generations')
  assert.equal(JSON.parse(sent.init.body).model, 'hunyuan-image-alpha')
  // The MCP call is recorded like an HTTP relay call, tagged as MCP, and billed into usage.
  await p.waitFor(() => p.store.get('forward-live')?.[0]?.state === 'done')
  const live = p.store.get('forward-live')[0]
  assert.equal(live.kind, 'image')
  assert.equal(live.source, 'mcp')
  assert.equal(live.credits, 5.71)
  const snap = await p.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  const usage = snap.data.usage
  assert.equal(usage.total, 5.71)
  assert.equal(usage.mediaCredits, 5.71)
  assert.equal(usage.mediaCalls, 1)
  assert.equal(usage.sources.mcp.calls, 1)
  assert.equal(usage.sources.mcp.credits, 5.71)
  assert.equal(usage.sources.http.calls, 0)
  const imgRow = usage.models.find((m) => m.model === 'hunyuan-image-alpha')
  assert.equal(imgRow.kind, 'image')
  assert.equal(imgRow.media, true)
  assert.equal(imgRow.credits, 5.71)
  assert.equal(imgRow.calls, 1)
  const acc = usage.accounts.find((a) => a.name === '测试账号')
  assert.equal(acc.credits, 5.71)
  assert.equal(acc.calls, 1)
})

test('workbuddy_edit_image sends every input image to the edits endpoint', async () => {
  let sent = null
  const p = await boot({
    open: async (url, init) => {
      if (String(url).startsWith('https://copilot.tencent.com/generated/')) return { status: 200, headers: { 'content-type': 'image/png' }, body: 'iVBORw0KGgo=' }
      sent = { url, init }
      return { status: 200, handle: 'up-edit', headers: {} }
    },
    read: async () => ({ data: JSON.stringify({ code: 0, data: { data: [{ url: 'https://copilot.tencent.com/generated/out.png' }] } }), done: true }),
  })
  const out = await callTool(p, 'workbuddy_edit_image', { prompt: 'make it blue', model: 'hunyuan-image-alpha-edit', image: ['data:image/png;base64,QUJD', 'https://example.com/a.png'] })
  assert.equal(out.error, undefined)
  const body = JSON.parse(sent.init.body)
  assert.equal(sent.url, 'https://copilot.tencent.com/v2/images/edits')
  assert.deepEqual(body.image, ['data:image/png;base64,QUJD', 'https://example.com/a.png'])
  // The URL result was converted to base64 image content for MCP.
  const img = out.result.content.find((c) => c.type === 'image')
  assert.ok(img && img.data === 'iVBORw0KGgo=' && img.mimeType === 'image/png')
  // No credit returned upstream: the call is counted, credits stay 0 (never invented).
  await p.waitFor(() => p.store.get('forward-live')?.[0]?.state === 'done')
  const snap = await p.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  const row = snap.data.usage.models.find((m) => m.model === 'hunyuan-image-alpha-edit')
  assert.equal(row.credits, 0)
  assert.equal(row.calls, 1)
  assert.equal(snap.data.usage.total, 0)
})

test('video: submit returns a task id at once, get polls to completion and credits the account once, cancel works', async () => {
  let pollCount = 0
  const p = await boot({
    open: async (url) => {
      if (url.endsWith('/v2/videos/generations')) return { status: 200, handle: 'up-vsub', headers: {} }
      if (url.endsWith('/v2/videos/tasks')) { pollCount++; return { status: 200, handle: 'up-vpoll-' + pollCount, headers: {} } }
      return { status: 404, handle: 'up-x', headers: {} }
    },
    read: async (handle) => {
      if (handle === 'up-vsub') return { data: JSON.stringify({ code: 0, data: { id: 'task-mcp-1' } }), done: true }
      if (handle === 'up-vpoll-1') return { data: JSON.stringify({ code: 0, data: { status: 'running', progress: 60 } }), done: true }
      return { data: JSON.stringify({ code: 0, data: { status: 'completed', data: [{ url: 'https://cos.example/v.mp4' }], usage: { credit: 25.5 } } }), done: true }
    },
  })
  const sub = await callTool(p, 'workbuddy_generate_video', { prompt: 'sunset', model: 'kling-video-v3', seconds: 5 })
  assert.equal(sub.error, undefined)
  const taskId = /"id":"([^"]+)"/.exec(sub.result.content[0].text)[1]
  assert.ok(sub.result.content[0].text.includes('workbuddy_get_video'))
  await p.waitFor(() => p.store.get('forward-live')?.[0]?.state === 'done')
  // Submit call counted once as a video call, no credit yet.
  let snap = await p.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  let row = snap.data.usage.models.find((m) => m.model === 'kling-video-v3')
  assert.equal(row.kind, 'video')
  assert.equal(row.calls, 1)
  assert.equal(row.credits, 0)
  const g1 = await callTool(p, 'workbuddy_get_video', { task_id: taskId })
  assert.equal(JSON.parse(g1.result.content[0].text).status, 'in_progress')
  p.clock.now += 11000
  const g2 = await callTool(p, 'workbuddy_get_video', { task_id: taskId })
  const done = JSON.parse(g2.result.content[0].text)
  assert.equal(done.status, 'completed')
  assert.equal(done.credit, 25.5)
  assert.deepEqual(done.videos, ['https://cos.example/v.mp4'])
  // Polling again does not bill twice.
  await callTool(p, 'workbuddy_get_video', { task_id: taskId })
  snap = await p.sendFromPanel({ type: 'live.poll' }, (m) => m.type === 'live')
  row = snap.usage.models.find((m) => m.model === 'kling-video-v3')
  assert.equal(row.credits, 25.5, 'video credit counted once on completion')
  assert.equal(row.calls, 1, 'polling is not a new call')
  assert.equal(snap.usage.sources.mcp.credits, 25.5)
  // A new task can be cancelled.
  const sub2 = await callTool(p, 'workbuddy_generate_video', { prompt: 'others', model: 'kling-video-v3', seconds: 5 })
  const id2 = /"id":"([^"]+)"/.exec(sub2.result.content[0].text)[1]
  const cancel = await callTool(p, 'workbuddy_cancel_video', { task_id: id2 })
  assert.equal(JSON.parse(cancel.result.content[0].text).status, 'failed')
  const missing = await callTool(p, 'workbuddy_get_video', { task_id: 'nope' })
  assert.equal(missing.result.isError, true)
})

for (const [tool, args, path, payload] of [
  ['workbuddy_tts', { text: 'Fixture speech' }, '/agenttool/v1/tts', 'event: audio\ndata: AQIDBA==\n\n'],
  ['workbuddy_embed', { input: 'Fixture embedding' }, '/v2/embeddings', '{"code":0,"data":[{"embedding":[0.5]}]}'],
]) test(`${tool} pins the default service to the explicit site without fallback`, async () => {
  const cn = makeAccount()
  const intl = makeAccount({ id: 'fixture-service-intl', site: 'workbuddy-ai' })
  const sent = []
  const record = (url) => sent.push([new URL(url).hostname, pathOf(url)])
  const transport = {
    open: async (url) => { record(url); return { status: 200, body: payload } },
    start: async (url) => { record(url); return { handle: 'fixture-asr-upload' } },
    finish: async () => ({ status: 200, body: payload }),
  }
  const p = await boot({ accounts: [cn, intl], ...transport })
  const selected = await callTool(p, tool, { ...args, site: 'workbuddy-ai' })
  assert.ok(!selected.result.isError, JSON.stringify(selected.result))
  assert.deepEqual(sent, [['www.workbuddy.ai', path]])
  const unavailable = await boot({ accounts: [cn], ...transport })
  const missing = await callTool(unavailable, tool, { ...args, site: 'workbuddy-ai' })
  assert.equal(missing.result.isError, true)
  assert.match(missing.result.content[0].text, /HTTP 503/)
  assert.deepEqual(sent, [['www.workbuddy.ai', path]], 'no paid request to the other version')
})

test('international MCP transcription uses its explicit site and never falls back to China', async () => {
  const cn = makeAccount(), intl = makeAccount({ id: 'fixture-asr-intl', site: 'workbuddy-ai' })
  const p = await boot({ accounts: [cn, intl], timeoutCap: 1000 })
  const bytes = Buffer.alloc(46)
  bytes.write('RIFF'); bytes.writeUInt32LE(38, 4); bytes.write('WAVEfmt ', 8)
  bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(16000, 24); bytes.writeUInt32LE(32000, 28); bytes.writeUInt16LE(2, 32)
  bytes.writeUInt16LE(16, 34); bytes.write('data', 36); bytes.writeUInt32LE(2, 40)
  const args = { audio: bytes.toString('base64'), site: 'workbuddy-ai' }
  const call = p.kettu.call, opens = []
  p.kettu.call = async (name, ...values) => {
    if (name === 'network.ws.open') {
      opens.push(values[0]); await p.emit('network.ws.open', { id: 'mcp-asr' }); return { id: 'mcp-asr' }
    }
    if (name === 'network.ws.close') return null
    if (name === 'network.ws.send') {
      const m = values[0], type = m.encoding === 'text' ? JSON.parse(m.data).event : ''
      if (type) await p.emit('network.ws.message', { id: m.id, encoding: 'text', data: JSON.stringify(
        type === 'asr.start' ? { event: 'asr.started' } : { event: 'asr.done', data: { text: 'Fixture transcript' } }) })
      return null
    }
    return call(name, ...values)
  }
  const selected = await callTool(p, 'workbuddy_transcribe', args)
  assert.ok(!selected.result.isError, JSON.stringify(selected.result))
  assert.equal(selected.result.content[0].text, 'Fixture transcript')
  assert.equal(opens.length, 1)
  assert.equal(opens[0].url, 'wss://www.workbuddy.ai/v2/audio/asr?model=cloud-asr-3')
  const unavailable = await boot({ accounts: [cn] })
  const missing = await callTool(unavailable, 'workbuddy_transcribe', args)
  assert.match(missing.result.content[0].text, /HTTP 503/)
  assert.equal(unavailable.requests.some(r => r.open || r.start), false)
})

for (const trigger of ['deadline', 'size']) for (const refuse of [false, true]) test(`MCP ${trigger} continuation accounts only for delivered results (refuse=${refuse})`, async () => {
  const data = Array.from({ length: trigger === 'size' ? 48 : 1 }, (_, index) => ({ index,
    embedding: Array.from({ length: trigger === 'size' ? 1024 : 1 }, (_, i) => 0.0012345678901234567 + (i + index) * 1e-20) }))
  const upstream = { status: 200, body: JSON.stringify({ code: 0, data, usage: { total_tokens: 3 } }) }
  let release, enter, allowWrite
  const delayed = new Promise((r) => { release = r })
  const entered = new Promise((r) => { enter = r })
  const gate = new Promise((r) => { allowWrite = r })
  let opens = 0
  const p = await boot({ timeoutCap: 500, open: async () => { opens++; return trigger === 'deadline' ? await delayed : upstream } })
  const id = 'fixture-mcp-continuation', orig = p.kettu.call, chunks = []
  let committed = false, busy = false, attempts = 0
  p.kettu.call = async (name, ...args) => {
    if (args[0] === id && name === 'network.write') {
      enter()
      assert.equal(committed, true, 'writes cannot start before the listener commits headers')
      assert.equal(busy, false, 'writes must be awaited in order')
      assert.ok(Buffer.byteLength(args[1]) <= 512 * 1024)
      busy = true
      try {
        await gate
        attempts++
        if (refuse) throw Error('fixture refused write')
        chunks.push(args[1])
      } finally { busy = false }
    }
    if (args[0] === id && name === 'network.finish') assert.equal(busy, false)
    return orig(name, ...args)
  }
  const request = { jsonrpc: '2.0', id: 19, method: 'tools/call', params: { name: 'workbuddy_embed', arguments: { input: data.map(() => 'fixture') } } }
  const [head] = await p.emit('network.request', { id, path: '/mcp', method: 'POST', body: JSON.stringify(request) })
  committed = true
  release(upstream)
  try {
    assert.equal(head.more, true)
    assert.equal(head.status, 200)
    assert.match(head.headers['content-type'], /^application\/json/)
    await entered
    await p.settle()
    assert.ok(!p.store.get('forward-live')?.some((r) => r.state === 'done'))
    assert.equal(p.store.get('credit-daily')?.calls.total || 0, 0)
  } finally { allowWrite() }
  await p.waitFor(() => p.store.get('credit-daily')?.metrics?.[refuse ? 'failed' : 'done'] === 1)
  await p.waitFor(() => p.store.get('forward-live')?.[0]?.state === (refuse ? 'failed' : 'done'))
  const row = p.store.get('forward-live')[0], ledger = p.store.get('credit-daily')
  assert.equal(row.source, 'mcp')
  assert.equal(ledger.calls.total, refuse ? 0 : 1)
  assert.equal(ledger.tokens.total, refuse ? 0 : 3)
  assert.equal(opens, 1, 'delivery failure does not resend the upstream request')
  assert.equal(p.finishes.filter((f) => f.handle === id).length, 1)
  if (refuse) {
    assert.match(row.error, /delivery failed/i)
    assert.equal(attempts, 1)
    assert.deepEqual(chunks, [])
  } else {
    const payload = JSON.parse(chunks.join(''))
    assert.equal(payload.jsonrpc, '2.0')
    assert.equal(payload.id, 19)
    assert.ok(!payload.result.isError)
    assert.deepEqual(JSON.parse(payload.result.content[0].text).data, data.map((item) => ({ object: 'embedding', ...item })))
    assert.equal(attempts > 1, trigger === 'size')
  }
})

test('MCP speech advertises only WAV and PCM and rejects unsupported formats', async () => {
  const p = await boot({ open: async () => assert.fail('unsupported audio format reached upstream') })
  const listed = await rpc(p, { jsonrpc: '2.0', id: 1, method: 'tools/list' })
  const tts = JSON.parse(listed.body).result.tools.find((tool) => tool.name === 'workbuddy_tts')
  assert.deepEqual(tts.inputSchema.properties.format.enum, ['wav', 'pcm'])
  const { result } = await callTool(p, 'workbuddy_tts', { text: 'Fixture', format: 'opus' })
  assert.equal(result.isError, true)
  assert.equal(p.requests.filter((r) => r.open).length, 0)
})

test('workbuddy_tts returns audio content; workbuddy_transcribe returns the transcript; workbuddy_embed returns vectors and tokens', async () => {
  const ttsSse = 'event: audio\ndata: ' + Buffer.from([1, 2, 3, 4]).toString('base64') + '\n\nevent: speech.audio.done\ndata: {}\n\n'
  let ttsSent = null
  const p = await boot({
    open: async (url, init) => {
      if (url.endsWith('/agenttool/v1/tts')) { ttsSent = init; return { status: 200, handle: 'up-tts', headers: { 'content-type': 'text/event-stream' } } }
      if (url.endsWith('/v2/embeddings')) return { status: 200, handle: 'up-emb', headers: {} }
      return { status: 404, handle: 'x', headers: {} }
    },
    start: async () => ({ handle: 'asr-h' }),
    finish: async () => ({ status: 200, headers: {}, handle: 'up-asr' }),
    read: async (handle) => {
      if (handle === 'up-tts') return { data: ttsSse, done: true }
      if (handle === 'up-asr') return { data: JSON.stringify({ code: 0, msg: 'ok', text: '你好世界' }), done: true }
      if (handle === 'up-emb') return { data: JSON.stringify({ code: 0, msg: '', model: 'bge-m3', data: [{ embedding: [0.1, 0.2] }, { embedding: [0.3, 0.4] }], usage: { prompt_tokens: 7, total_tokens: 7 } }), done: true }
      return { data: '', done: true }
    },
  })
  const tts = await callTool(p, 'workbuddy_tts', { text: '你好，世界。', format: 'wav' })
  assert.equal(tts.error, undefined)
  const audio = tts.result.content.find((c) => c.type === 'audio')
  assert.ok(audio && audio.data, 'audio content returned')
  assert.equal(audio.mimeType, 'audio/wav')
  const ttsMeta = JSON.parse(tts.result.content.find((c) => c.type === 'text').text)
  assert.equal(ttsMeta.model, 'workbuddy-tts')
  assert.ok(ttsMeta.bytes > 44)
  assert.deepEqual(JSON.parse(ttsSent.body), { text: '你好，世界。' })

  const audioB64 = Buffer.from('RIFF....WAVEfmt ').toString('base64')
  const asr = await callTool(p, 'workbuddy_transcribe', { audio: audioB64, filename: 'a.wav' })
  assert.equal(asr.error, undefined)
  assert.equal(asr.result.content[0].text, '你好世界')
  assert.ok(p.writes.map((w) => w.data).join('').length > 0, 'audio was sent as multipart via network.start/write/finish')

  const emb = await callTool(p, 'workbuddy_embed', { input: ['hello', 'world'] })
  assert.equal(emb.error, undefined)
  const vectors = JSON.parse(emb.result.content[0].text)
  assert.equal(vectors.object, 'list')
  assert.equal(vectors.data.length, 2)
  assert.deepEqual(vectors.usage, { prompt_tokens: 7, total_tokens: 7 })

  await p.waitFor(() => p.store.get('forward-live')?.length >= 3 && p.store.get('forward-live').every((r) => r.state !== 'running'))
  const snap = await p.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  const usage = snap.data.usage
  const kinds = Object.fromEntries(usage.kinds.map((k) => [k.kind, k]))
  assert.equal(kinds.tts.calls, 1)
  assert.equal(kinds.asr.calls, 1)
  assert.equal(kinds.embedding.calls, 1)
  assert.equal(kinds.embedding.tokens, 7, 'embedding tokens recorded')
  const embRow = usage.models.find((m) => m.model === 'bge-m3')
  assert.equal(embRow.kind, 'embedding')
  assert.equal(embRow.calls, 1)
  assert.equal(embRow.tokens, 7)
  assert.ok(usage.models.some((m) => m.model === 'workbuddy-tts' && m.kind === 'tts'))
  assert.ok(usage.models.some((m) => m.model === 'workbuddy-transcribe' && m.kind === 'asr'))
  assert.equal(usage.mediaCalls, 3)
})

test('workbuddy_list_media_models lists the real catalogue media models and fixed services; a missing model is a tool error', async () => {
  const p = await boot({ prefs: { registerProviders: true } })
  // The provider state is filled by wbEnsureProviders on boot (registerProviders true).
  await p.waitFor(() => p.providers.has('cn'))
  const list = await callTool(p, 'workbuddy_list_media_models', {})
  const data = JSON.parse(list.result.content[0].text).data
  const ids = data.map((m) => m.id)
  assert.ok(ids.includes('workbuddy:hunyuan-image-alpha'))
  assert.ok(ids.includes('workbuddy:hunyuan-image-alpha-edit'))
  assert.ok(ids.includes('workbuddy:kling-video-v3'))
  assert.ok(ids.includes('workbuddy:workbuddy-tts'))
  assert.ok(ids.includes('workbuddy:bge-m3'))
  assert.ok(!ids.includes('workbuddy:glm-5.3'), 'chat models stay out of the media list')
  const bad = await callTool(p, 'workbuddy_generate_image', { prompt: 'x', model: 'not-in-catalogue' })
  assert.equal(bad.result.isError, true)
  assert.ok(/not-in-catalogue/.test(bad.result.content[0].text))
})

test('HTTP relay calls and MCP calls share the same daily usage accounting (source http vs mcp)', async () => {
  const p = await boot({
    open: async (url) => ({ status: 200, handle: 'h', headers: {} }),
    read: async () => ({ data: JSON.stringify({ code: 0, data: { created: 1, data: [{ b64_json: 'iVBORw0KGgo=' }], usage: { credit: 2 } } }), done: true }),
  })
  const [http] = await p.emit('network.request', { id: 'http-img', listener: 'WorkBuddy models', method: 'POST', path: '/v1/images/generations', body: JSON.stringify({ model: 'hunyuan-image-alpha', prompt: 'cat' }) })
  assert.equal(http.status, 200)
  await p.waitFor(() => p.store.get('forward-live')?.some((r) => r.id && r.source === 'http' && r.state === 'done'))
  const mcp = await callTool(p, 'workbuddy_generate_image', { prompt: 'dog', model: 'hunyuan-image-alpha' })
  assert.equal(mcp.error, undefined)
  await p.waitFor(() => p.store.get('forward-live')?.filter((r) => r.state === 'done').length >= 2)
  await p.settle()
  const snap = await p.sendFromPanel({ type: 'live.poll' }, (m) => m.type === 'live')
  const usage = snap.usage
  assert.equal(usage.total, 4)
  assert.equal(usage.sources.http.calls, 1)
  assert.equal(usage.sources.http.credits, 2)
  assert.equal(usage.sources.mcp.calls, 1)
  assert.equal(usage.sources.mcp.credits, 2)
  const model = usage.models.find((m) => m.model === 'hunyuan-image-alpha')
  assert.equal(model.credits, 4)
  assert.equal(model.calls, 2)
})
