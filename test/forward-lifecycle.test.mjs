import test from 'node:test'
import assert from 'node:assert/strict'
import { loadCodeBuddy, cliEnd, cliDelivered, cliRequest, cliRows, assertLocalOnly } from './helpers.mjs'

async function boot(options = {}) {
  const plugin = loadCodeBuddy({ timerDelay: ms => ms === 25000 ? 50 : undefined, ...options })
  await plugin.settle()
  return plugin
}
const request = (id, extra = {}) => ({ id, from: '127.0.0.1', listener: 'CodeBuddy models', method: 'POST', path: '/v1/cn/chat/completions', body: JSON.stringify({ model: 'glm-5.2', messages: [{ role: 'user', content: 'OK' }], stream: true }), ...extra })
const cancelled = p => p.nativeSent.some(f => f.type === 'cliCancel')
function assertStream(plugin, id) {
  const lines = plugin.writes.filter(w=>w.handle===id).map(w=>w.data).join('').trim().split('\n\n')
  assert.equal(lines.pop(), 'data: [DONE]')
  const choices = lines.map(line=>JSON.parse(line.slice(6)).choices[0])
  assert.equal(choices.map(c=>c.delta.content).join(''),'OK')
  assert.equal(choices.at(-1).finish_reason,'stop')
}

test('an upstream EOF does not resend a billable chat through network.fetch', async () => {
  const plugin = await boot({ cli: { answer: () => [{code:'incomplete',raw:'private-EOF'}] } })
  const [answer] = await plugin.emit('network.request', request('open-failed'))
  assert.equal(answer.status, 502)
  assert.equal(plugin.cli.sent.length, 1)
  assert.equal(JSON.parse(answer.body).error.code,'windows_cli_incomplete')
  assertLocalOnly(plugin)
})

test('a broken response emits an explicit SSE error and cancels the CLI', async () => {
  const plugin = await boot({cli:{answer:()=>[{text:'partial'},{code:'protocol'}]}})
  await plugin.emit('network.request', request('read-failed'))
  await plugin.waitFor(() => plugin.finishes.some(f => f.handle === 'read-failed'))
  assert.ok(cancelled(plugin))
  const text = plugin.writes.map(w => w.data).join('')
  assert.match(text, /"error"/)
  assert.match(text, /upstream_error/)
  assert.ok(!text.includes('[DONE]'), 'a failed response must not claim success')
})

test('a downstream disconnect cancels the upstream instead of leaking the connection', async () => {
  // A non-terminal chunk, so the answer is still streaming when the caller closes.
  const plugin = await boot({ write: async () => { throw new Error('The other side has closed the connection') } })
  await plugin.emit('network.request', request('gone'))
  await plugin.waitFor(() => cancelled(plugin))
  assert.ok(cancelled(plugin))
  // The host forgets the response handle when the caller closes it. A network.finish
  // on it would fail and be logged, so the plugin must detect the closure from the
  // failed write and not send one.
  assert.ok(!plugin.finishes.some(f => f.handle === 'gone'), 'no network.finish for a forgotten handle')
  const snap = await plugin.sendFromPanel({type:'hello'}, m => m.type === 'snapshot')
  assert.equal(snap.data.forward.stats.finished, 0)
  assert.equal(snap.data.forward.stats.failed, 1)
})

test('an empty or truncated upstream is not recorded as a successful completion', async () => {
  for (const frames of [[], [{text:'partial'}]]) {
    const plugin = await boot({cli:{answer:()=>frames.slice()}})
    const [res] = await plugin.emit('network.request', request('truncated'))
    assert.equal(res.status, frames.length ? 200 : 502)
    const wire = res.more ? await cliDelivered(plugin,'truncated') : res.body
    assert.match(wire, /"error"/)
    assert.doesNotMatch(wire,/\[DONE\]/)
    const snap = await plugin.sendFromPanel({type:'hello'}, m => m.type === 'snapshot')
    assert.equal(snap.data.forward.stats.finished, 0)
    assert.equal(snap.data.forward.stats.failed, 1)
  }
})

test('stream false starts its JSON response before slow aggregation completes', async () => {
  let release
  const gate = new Promise(resolve => { release = resolve })
  const plugin = await boot({ cli: { read: async turn => { await gate; return turn.frames.shift() } } })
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
    const plugin=await boot({chunks:{incoming:[body]}})
    const [answer]=await plugin.emit('network.request',request('large',{body:streamed?null:body,bodyHandle:streamed?'incoming':null}))
    assert.equal(answer.status,200)
    assert.equal(plugin.cli.sent[0].messages.at(-1).content.length,300*1024)
  }
})

test('a listener deadline closes an upstream that opens after the caller timed out', async () => {
  let release
  const gate = new Promise(resolve=>{release=resolve})
  const plugin=await boot({cli:{open:async()=>{await gate}}})
  const [answer]=await plugin.emit('network.request',request('late'))
  assert.equal(answer.status,504)
  release()
  await plugin.waitFor(()=>cancelled(plugin))
  assert.equal(plugin.writes.length,0)
})

test('large multilingual tool history uses cliPart/cliSend and bounded writes without splitting surrogate pairs', async () => {
  const content = '中🙂'.repeat(160000)
  const plugin = await boot()
  const [answer] = await plugin.emit('network.request',request('upload-large',{body:JSON.stringify({model:'glm-5.2',messages:[{role:'user',content}],stream:true})}))
  assert.equal(answer.status,200)
  assertLocalOnly(plugin)
  assert.equal(plugin.cli.sent.length,1)
  const parts=plugin.cli.sent[0].chunks
  assert.ok(parts.length>1)
  assert.ok(parts.every(s=>Buffer.byteLength(s)<=512*1024 && !/[\uD800-\uDBFF]$/.test(s)))
  assert.equal(JSON.parse(parts.join('')).at(-1).content,content)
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

test('SSE validation handles split events, empty polls, reasoning, and tool-call completion', async () => {
  const text='data: '+JSON.stringify({choices:[{delta:{tool_calls:[{index:0,id:'call_1',type:'function',function:{name:'probe',arguments:'{}'}}]},finish_reason:'tool_calls'}]})+'\n\ndata: [DONE]\n\n'
  const p = await boot({instrument:c=>c+'\nexports.check=wbForwardSse; exports.join=wbJoinState;'})
  const state = {rest:'', join:p.exports.join()}
  for (const chunk of [text.slice(0,17),'',text.slice(17)]) p.exports.check(state,chunk,false)
  p.exports.check(state,'',true)
  assert.equal(state.terminal,true)
  assert.equal(state.join.toolCalls.get(0).id,'call_1')
  assert.equal(state.join.finish,'tool_calls')
})

test('429 is not replayed and reports a bounded retry interval to subsequent turns', async () => {
  const p = await boot({cli:{answer:()=>[{code:'rate',raw:'private-error'}]}})
  assert.equal((await cliRequest(p,'one')).status,429)
  const next=await cliRequest(p,'two')
  assert.equal(next.status,429)
  assert.equal(next.headers['retry-after'],'60')
  assert.equal(p.cli.sent.length,1)
  assert.doesNotMatch(next.body,/private-error/)
  assertLocalOnly(p)
})

test('a heartbeat detects a disconnected caller during an idle read', async () => {
  let release
  const plugin = await boot({ timerDelay:ms=>[10000,25000].includes(ms)?30:undefined,
    cli:{read:()=>new Promise(r=>{release=r}),cancel:()=>release({code:'cancelled'})},
    write:()=>{throw Error('caller disconnected')} })
  await plugin.emit('network.request',request('idle-gone'))
  await plugin.waitFor(()=>cancelled(plugin))
  assert.equal((await cliRows(plugin))[0].state,'failed')
  assert.equal(plugin.finishes.length,0)
})

test('the last write and network.finish are issued back to back', async () => {
  const plugin = await boot({ cli: { answer: () => [{text:'OK'},cliEnd()] } })
  await plugin.emit('network.request', request('adjacent'))
  await plugin.waitFor(() => plugin.finishes.some(f => f.handle === 'adjacent'))
  // The final bytes and finish go out in the same host turn so a caller that stops
  // at the terminator cannot close the handle between the last write and the finish.
  const names = plugin.calls.map(c => c.name)
  const at = names.lastIndexOf('network.finish')
  assert.ok(at > 0)
  assert.equal(names[at - 1], 'network.write', 'network.write immediately precedes network.finish')
  assert.equal(plugin.calls[at - 1].args[0], 'adjacent')
  assertStream(plugin,'adjacent')
})

test('a caller closing mid-answer never sends a network.finish for the forgotten handle', async () => {
  // The caller stops and the host forgets the handle; finish would throw the exact
  // "handle is unknown" error the host logs. The plugin must not send one.
  const plugin = await boot({ write: async () => { throw new Error('The handle is unknown, or what it stood for has ended') } })
  await plugin.emit('network.request', request('forgotten'))
  await plugin.waitFor(() => cancelled(plugin))
  assert.ok(!plugin.finishes.some(f => f.handle === 'forgotten'))
  const snap = await plugin.sendFromPanel({ type: 'hello' }, m => m.type === 'snapshot')
  assert.equal(snap.data.forward.stats.finished, 0)
  assert.equal(snap.data.forward.stats.failed, 1)
})

test('a fully written answer stays successful when the finish handle has already ended', async () => {
  const plugin = await boot({ cli: { answer: () => [{text:'OK'},cliEnd()] }, finish: async () => { throw new Error('The handle is unknown, or what it stood for has ended') } })
  const [answer] = await plugin.emit('network.request', request('ended-finish'))
  assert.equal(answer.more, true)
  await plugin.waitFor(() => plugin.finishes.some(f => f.handle === 'ended-finish') && plugin.store.get('forward-live')?.[0]?.state === 'done')
  // Delivery, success accounting and the live record survive the ended finish handle;
  // the ended handle is not turned into a failure (reports are covered in live.test).
  assertStream(plugin,'ended-finish')
  assert.equal(plugin.store.get('forward-live')[0].state, 'done')
  const snap = await plugin.sendFromPanel({ type: 'hello' }, m => m.type === 'snapshot')
  assert.equal(snap.data.forward.stats.finished, 1)
  assert.equal(snap.data.forward.stats.failed, 0)
})

test('a final write that cannot be delivered is a failure, not a success', async () => {
  // The upstream read finishes, but the caller never receives the held answer
  // because its write fails. Nothing reached the caller, so it must not count.
  const plugin = await boot({ write: async () => { throw new Error('The handle is unknown, or what it stood for has ended') } })
  await plugin.emit('network.request', request('undelivered'))
  await plugin.waitFor(() => plugin.store.get('forward-live')?.[0]?.state === 'failed')
  const snap = await plugin.sendFromPanel({ type: 'hello' }, m => m.type === 'snapshot')
  assert.equal(snap.data.forward.stats.finished, 0)
  assert.equal(snap.data.forward.stats.failed, 1)
})
