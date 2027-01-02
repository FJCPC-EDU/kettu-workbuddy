import test from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin, makeAccount, storageWithAccounts, apiResponse } from './helpers.mjs'

async function boot(options = {}) {
  const plugin = loadPlugin({ storage: storageWithAccounts([makeAccount()]), ...options })
  await plugin.settle()
  return plugin
}
const request = (id, extra = {}) => ({ id, listener: 'WorkBuddy models', method: 'POST', path: '/v1/cn/chat/completions', body: JSON.stringify({ model: 'glm-5.2', messages: [{ role: 'user', content: 'OK' }], stream: true }), ...extra })
const completion = 'data: {"choices":[{"delta":{"content":"OK"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'
const opened = () => ({ status: 200, headers: { 'content-type': 'text/event-stream' }, handle: 'upstream' })

test('an upstream EOF does not resend a billable chat through network.fetch', async () => {
  const plugin = await boot({ open: async () => { throw new Error('EOF') }, fetch: async () => apiResponse({}) })
  const [answer] = await plugin.emit('network.request', request('open-failed'))
  assert.equal(answer.status, 502)
  assert.equal(plugin.requests.filter(r => r.url.endsWith('/v2/chat/completions')).length, 1)
  assert.match(JSON.parse(answer.body).error.message, /EOF/)
})

test('a broken response emits an explicit SSE error and closes the upstream', async () => {
  const plugin = await boot({ open: async () => opened(), read: async () => { throw new Error('connection reset') } })
  await plugin.emit('network.request', request('read-failed'))
  await plugin.waitFor(() => plugin.finishes.some(f => f.handle === 'read-failed'))
  assert.ok(plugin.closed.includes('upstream'))
  const text = plugin.writes.map(w => w.data).join('')
  assert.match(text, /"error"/)
  assert.match(text, /upstream_error/)
  assert.ok(!text.includes('[DONE]'), 'a failed response must not claim success')
})

test('a downstream disconnect cancels the upstream instead of leaking the connection', async () => {
  // A non-terminal chunk, so the answer is still streaming when the caller closes.
  const partial = 'data: {"choices":[{"delta":{"content":"OK"},"finish_reason":null}]}\n\n'
  const plugin = await boot({ open: async () => opened(), read: async () => ({data: partial, done: false}), write: async () => { throw new Error('The other side has closed the connection') } })
  await plugin.emit('network.request', request('gone'))
  await plugin.waitFor(() => plugin.closed.includes('upstream'))
  assert.ok(plugin.closed.includes('upstream'))
  // The host forgets the response handle when the caller closes it. A network.finish
  // on it would fail and be logged, so the plugin must detect the closure from the
  // failed write and not send one.
  assert.ok(!plugin.finishes.some(f => f.handle === 'gone'), 'no network.finish for a forgotten handle')
  const snap = await plugin.sendFromPanel({type:'hello'}, m => m.type === 'snapshot')
  assert.equal(snap.data.forward.stats.finished, 0)
  assert.equal(snap.data.forward.stats.failed, 1)
})

test('an empty or truncated upstream is not recorded as a successful completion', async () => {
  for (const data of ['', 'data: {"choices":[{"delta":{"content":"partial"},"finish_reason":null}]}\n\n']) {
    const plugin = await boot({ open: async () => opened(), read: async () => ({data, done:true}) })
    await plugin.emit('network.request', request('truncated'))
    await plugin.waitFor(() => plugin.finishes.some(f => f.handle === 'truncated'))
    assert.match(plugin.writes.map(w => w.data).join(''), /"error"/)
    const snap = await plugin.sendFromPanel({type:'hello'}, m => m.type === 'snapshot')
    assert.equal(snap.data.forward.stats.finished, 0)
    assert.equal(snap.data.forward.stats.failed, 1)
  }
})

test('stream false starts its JSON response before slow aggregation completes', async () => {
  let release
  const gate = new Promise(resolve => { release = resolve })
  const plugin = await boot({ open: async () => opened(), read: async () => { await gate; return {data:completion,done:true} } })
  const [answer] = await plugin.emit('network.request', request('slow-json', {body:JSON.stringify({model:'glm-5.2',messages:[{role:'user',content:'OK'}],stream:false})}))
  assert.equal(answer.more, true)
  assert.equal(answer.headers['content-type'], 'application/json')
  release()
  await plugin.waitFor(() => plugin.finishes.some(f => f.handle === 'slow-json'))
  assert.equal(JSON.parse(plugin.writes.map(w=>w.data).join('')).choices[0].message.content, 'OK')
})

test('tool history over 190 KB is accepted equally inline and through bodyHandle', async () => {
  const body=JSON.stringify({model:'glm-5.2',messages:[{role:'user',content:'x'.repeat(300*1024)}],stream:true})
  for (const streamed of [false,true]) {
    let sent
    const plugin=await boot({open:async (_,init)=>{sent=JSON.parse(init.body);return opened()},read:async handle=>handle==='incoming'?{data:body,done:true}:{data:completion,done:true}})
    const [answer]=await plugin.emit('network.request',request('large',{body:streamed?null:body,bodyHandle:streamed?'incoming':null}))
    assert.equal(answer.status,200)
    assert.equal(sent.messages.at(-1).content.length,300*1024)
  }
})

test('a listener deadline closes an upstream that opens after the caller timed out', async () => {
  let release
  const gate = new Promise(resolve=>{release=resolve})
  const plugin=await boot({open:async()=>{await gate;return opened()}})
  const [answer]=await plugin.emit('network.request',request('late'))
  assert.equal(answer.status,504)
  release()
  await plugin.waitFor(()=>plugin.closed.includes('upstream'))
  assert.equal(plugin.writes.length,0)
})

test('large multilingual tool history uses network.start and bounded writes without splitting surrogate pairs', async () => {
  const content = '中🙂'.repeat(160000)
  const plugin = await boot({
    start: async () => ({handle:'upload'}),
    finish: async handle => handle === 'upload' ? {...opened(),handle:'upload'} : null,
    read: async () => ({data:completion,done:true}),
  })
  const [answer] = await plugin.emit('network.request',request('upload-large',{body:JSON.stringify({model:'glm-5.2',messages:[{role:'user',content}],stream:true})}))
  assert.equal(answer.status,200)
  assert.equal(plugin.requests.filter(r=>r.url.endsWith('/v2/chat/completions') && r.start).length,1)
  const parts=plugin.writes.filter(w=>w.handle==='upload').map(w=>w.data)
  assert.ok(parts.length>1)
  assert.ok(parts.every(s=>Buffer.byteLength(s)<=512*1024 && !/[\uD800-\uDBFF]$/.test(s)))
  assert.equal(JSON.parse(parts.join('')).messages.at(-1).content,content)
})

test('oversized Unicode requests are refused with 413 for both body paths', async () => {
  const body=JSON.stringify({model:'glm-5.2',messages:[{role:'user',content:'中'.repeat(1500000)}]})
  for(const streamed of [false,true]) {
    const plugin=await boot({read:async()=>({data:body,done:true})})
    const [answer]=await plugin.emit('network.request',request('too-big',{body:streamed?null:body,bodyHandle:streamed?'incoming':null}))
    assert.equal(answer.status,413)
    assert.equal(plugin.requests.filter(r=>r.url.endsWith('/v2/chat/completions')).length,0)
    if(streamed)assert.ok(plugin.closed.includes('incoming'))
  }
})

test('DeepSeek history that expands past 4 MiB fails before the chat upload', async () => {
  const plugin = await boot()
  const body = JSON.stringify({ model: 'deepseek-v4-flash', reasoning_effort: 'high', messages: [
    { role: 'assistant', content: 'earlier', reasoning_content: '中'.repeat(710000) }, { role: 'user', content: 'next' },
  ] })
  assert.ok(Buffer.byteLength(body) < 4 * 1024 * 1024)
  const [answer] = await plugin.emit('network.request', request('expanded-history', { body }))
  assert.equal(answer.status, 413)
  assert.equal(plugin.requests.filter(r => r.url.endsWith('/v2/chat/completions')).length, 0)
})

test('SSE validation handles split events, empty polls, reasoning, and tool-call completion', async () => {
  const text='data: '+JSON.stringify({choices:[{delta:{tool_calls:[{index:0,id:'call_1',type:'function',function:{name:'probe',arguments:'{}'}}]},finish_reason:'tool_calls'}]})+'\n\ndata: [DONE]\n\n'
  const chunks=[{data:text.slice(0,17),done:false},{data:'',done:false},{data:text.slice(17),done:true}]
  const plugin=await boot({open:async()=>opened(),read:async()=>chunks.shift()})
  const req = request('split')
  req.body = JSON.stringify({ ...JSON.parse(req.body), tools: [{ type: 'function', function: { name: 'probe' } }] })
  await plugin.emit('network.request', req)
  await plugin.waitFor(()=>plugin.finishes.some(f=>f.handle==='split'))
  assert.equal(plugin.writes.filter(w=>w.handle==='split').map(w=>w.data).join(''),text)
})

test('429 is passed through once with Retry-After and scrubbed account tokens', async () => {
  const account=makeAccount()
  const plugin=await boot({open:async()=>({status:429,headers:{'retry-after':'20'},handle:'limited'}),read:async()=>({data:JSON.stringify({msg:'limited '+account.access,code:429}),done:true})})
  const [answer]=await plugin.emit('network.request',request('limited'))
  assert.equal(answer.status,429)
  assert.equal(answer.headers['retry-after'],'20')
  assert.ok(!answer.body.includes(account.access))
  assert.equal(plugin.requests.filter(r=>r.url.endsWith('/v2/chat/completions')).length,1)
})

test('a heartbeat detects a disconnected caller during an idle upstream read', async () => {
  let release
  const gate=new Promise(resolve=>{release=resolve})
  const plugin=await boot({open:async()=>opened(),read:async()=>gate,write:async()=>{throw new Error('caller disconnected')},close:async()=>{release({data:'',done:true})}})
  await plugin.emit('network.request',request('idle-gone'))
  await plugin.waitFor(()=>plugin.closed.includes('upstream'))
  assert.ok(plugin.closed.includes('upstream'))
  // The caller is gone, so finish is skipped rather than sent to a forgotten handle.
  assert.ok(!plugin.finishes.some(f=>f.handle==='idle-gone'))
})

test('the last write and network.finish are issued back to back', async () => {
  const plugin = await boot({ open: async () => opened(), read: async () => ({ data: completion, done: true }) })
  await plugin.emit('network.request', request('adjacent'))
  await plugin.waitFor(() => plugin.finishes.some(f => f.handle === 'adjacent'))
  // The final bytes and finish go out in the same host turn so a caller that stops
  // at the terminator cannot close the handle between the last write and the finish.
  const names = plugin.calls.map(c => c.name)
  const at = names.lastIndexOf('network.finish')
  assert.ok(at > 0)
  assert.equal(names[at - 1], 'network.write', 'network.write immediately precedes network.finish')
  assert.equal(plugin.calls[at - 1].args[0], 'adjacent')
  assert.equal(plugin.writes.filter(w => w.handle === 'adjacent').map(w => w.data).join(''), completion)
})

test('a caller closing mid-answer never sends a network.finish for the forgotten handle', async () => {
  // The caller stops and the host forgets the handle; finish would throw the exact
  // "handle is unknown" error the host logs. The plugin must not send one.
  const partial = 'data: {"choices":[{"delta":{"content":"OK"},"finish_reason":null}]}\n\n'
  const plugin = await boot({ open: async () => opened(), read: async () => ({ data: partial, done: false }), write: async () => { throw new Error('The handle is unknown, or what it stood for has ended') } })
  await plugin.emit('network.request', request('forgotten'))
  await plugin.waitFor(() => plugin.closed.includes('upstream'))
  assert.ok(!plugin.finishes.some(f => f.handle === 'forgotten'))
  const snap = await plugin.sendFromPanel({ type: 'hello' }, m => m.type === 'snapshot')
  assert.equal(snap.data.forward.stats.finished, 0)
  assert.equal(snap.data.forward.stats.failed, 1)
})

test('a fully written answer stays successful when the finish handle has already ended', async () => {
  const plugin = await boot({ open: async () => opened(), read: async () => ({ data: completion, done: true }), finish: async () => { throw new Error('The handle is unknown, or what it stood for has ended') } })
  const [answer] = await plugin.emit('network.request', request('ended-finish'))
  assert.equal(answer.more, true)
  await plugin.waitFor(() => plugin.finishes.some(f => f.handle === 'ended-finish') && plugin.store.get('forward-live')?.[0]?.state === 'done')
  // Delivery, success accounting and the live record survive the ended finish handle;
  // the ended handle is not turned into a failure (reports are covered in live.test).
  assert.equal(plugin.writes.filter(w => w.handle === 'ended-finish').map(w => w.data).join(''), completion)
  assert.equal(plugin.store.get('forward-live')[0].state, 'done')
  const snap = await plugin.sendFromPanel({ type: 'hello' }, m => m.type === 'snapshot')
  assert.equal(snap.data.forward.stats.finished, 1)
  assert.equal(snap.data.forward.stats.failed, 0)
})

test('a final write that cannot be delivered is a failure, not a success', async () => {
  // The upstream read finishes, but the caller never receives the held answer
  // because its write fails. Nothing reached the caller, so it must not count.
  const plugin = await boot({ open: async () => opened(), read: async () => ({ data: completion, done: true }), write: async () => { throw new Error('The handle is unknown, or what it stood for has ended') } })
  await plugin.emit('network.request', request('undelivered'))
  await plugin.waitFor(() => plugin.store.get('forward-live')?.[0]?.state === 'failed')
  const snap = await plugin.sendFromPanel({ type: 'hello' }, m => m.type === 'snapshot')
  assert.equal(snap.data.forward.stats.finished, 0)
  assert.equal(snap.data.forward.stats.failed, 1)
})
