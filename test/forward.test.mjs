import test from 'node:test'
import assert from 'node:assert/strict'
import { loadCodeBuddy, cliRequest, cliDelivered, cliText, cliEnd, cliRows, assertLocalOnly, makeAccount, storageWithAccounts } from './helpers.mjs'

async function boot(options) {
  const plugin = loadCodeBuddy({prefs:{ registerProviders:true }, ...options})
  await plugin.waitFor(() => plugin.providers.has('cn'))
  await plugin.settle()
  return plugin
}

test('the relay provider is injected without an API key both before and after sign-in', async () => {
  const account = makeAccount()
  const plugin = await boot({ storage: storageWithAccounts([account]) })
  const cn = plugin.providers.get('cn')
  assert.ok(cn, 'the provider is injected as soon as the listener is up and an account is signed in')
  assert.equal(cn.baseUrl, 'http://127.0.0.1:53111/secret-relay-token/v1/cn')
  assert.equal(cn.keySetting, undefined)
  assert.equal(cn.auth, undefined)
  assert.equal(cn.name, 'CodeBuddy')
  assert.equal(plugin.providers.has('ai'),false)
  const snap = await plugin.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(snap.data.forward.running, true)
  assert.equal(snap.data.forward.address, 'http://127.0.0.1:53111')
  assert.equal(snap.data.relay.origin, 'http://127.0.0.1:53111')
  assert.equal(snap.data.providers.workbuddy.registered, true)
  assert.equal(snap.data.providers.workbuddy.viaRelay, true)
  assert.ok(!JSON.stringify(plugin.posted.map((p) => p.message)).includes('secret-relay-token'), 'the listener secret never reaches the panel')
  assert.ok(!JSON.stringify(snap.data).includes(account.access))
})

test('install time: no account still injects the domestic provider with the placeholder model', async () => {
  const plugin = await boot({accounts:[]})
  assert.deepEqual(plugin.providers.get('cn').models.map((m) => m.id), ['workbuddy-login'])
  assert.equal(plugin.providers.has('ai'),false)
  // A placeholder chat reaches the relay but is refused with a sign-in hint (no account).
  const answer = await plugin.emit('network.request', { id: 'req-ph', from:'127.0.0.1', listener: 'CodeBuddy models', method: 'POST', path: '/v1/chat/completions', body: JSON.stringify({ model: 'workbuddy-login', messages: [{ role: 'user', content: 'hi' }] }) })
  assert.equal(answer[0].status, 409)
})

for (const stream of [true,false]) test('unqualified Chat Completions selects the verified login, stream=' + stream, async () => {
  const model = 'glm-5.2'
  const plugin = await boot({ models:[{id:model}], cli:{ answer:()=>[{ text:'你' },{text:'好'},cliEnd(6,3)] } })
  const messages = [{role:'system',content:'private-system'},cliText('private-prompt')]
  const res = await cliRequest(plugin,'req',{model:'workbuddy:'+model,stream,messages},{path:'/v1/chat/completions'})
  assert.equal(res.status,200)
  assert.equal(res.headers['content-type'],stream?'text/event-stream':'application/json')
  assert.deepEqual(plugin.cli.sent[0].messages,messages)
  assert.equal(plugin.cli.sent[0].model,model)
  const wire=await cliDelivered(plugin,'req')
  if(stream) {
    const lines=wire.trim().split('\n\n')
    assert.equal(lines.pop(),'data: [DONE]')
    const frames=lines.map(l=>JSON.parse(l.slice(6)))
    assert.equal(frames.map(f=>f.choices[0].delta.content).join(''),'你好')
    assert.equal(frames.at(-1).choices[0].finish_reason,'stop')
    assert.ok(frames.every(f=>f.model===model&&f.usage===undefined))
  } else {
    const answer=JSON.parse(wire)
    assert.equal(answer.choices[0].message.content,'你好')
    assert.equal(answer.usage.total_tokens,9)
    assert.equal(answer.object,'chat.completion')
  }
  assertLocalOnly(plugin)
})

test('the international model prefix cannot switch the verified domestic login to a legacy endpoint',async()=>{
  const p=await boot({})
  const res=await cliRequest(p,'international',{model:'workbuddy-ai:glm-5.2'},{path:'/v1/chat/completions'})
  assert.equal(res.status,409)
  assert.equal(p.cli.sent.length,0)
  assertLocalOnly(p)
})

test('invalid function names cannot be silently renamed or used for a tool result', async()=>{
  const p=await boot({})
  for(const name of ['a b','x\n--option','', 'x'.repeat(257)]) {
    const fn={name,parameters:{type:'object'}}
    assert.equal((await cliRequest(p,'bad',{tools:[{type:'function',function:fn}]})).status,400)
    const messages=[cliText('start'),{role:'assistant',content:null,tool_calls:[{type:'function',id:'f',function:{name,arguments:'{}'}}]}, {role:'tool',tool_call_id:'f',content:'value'}]
    assert.equal((await cliRequest(p,'history',{messages})).status,400)
  }
  assert.equal(p.nativeSent.filter(f=>f.type==='cliOpen').length,0)
  assertLocalOnly(p)
})

test('CLI sign-in error is a scrubbed OpenAI 401 with no request replay',async()=>{
  const p=await boot({cli:{open:()=>({code:'login',detail:'private-response'})}})
  const res=await cliRequest(p,'auth')
  assert.equal(res.status,401)
  assert.equal(JSON.parse(res.body).error.type,'authentication_error')
  assert.doesNotMatch(res.body,/private-response/)
  assert.equal((await cliRows(p))[0].status,401)
  assert.equal(p.nativeSent.filter(f=>f.type==='cliOpen').length,1)
  assertLocalOnly(p)
})

test('no account gives 409, and unknown paths and bad JSON are refused', async () => {
  const plugin = await boot({accounts:[]})
  const noAccount = await plugin.emit('network.request', { id: 'r1', from:'127.0.0.1', listener: 'CodeBuddy models', method: 'POST', path: '/v1/chat/completions', body: JSON.stringify({ model: 'glm-5.2', messages: [{ role: 'user', content: 'x' }] }) })
  assert.equal(noAccount[0].status, 409)
  assert.ok(JSON.parse(noAccount[0].body).error.message.includes('登录'))
  const notFound = await plugin.emit('network.request', { id: 'r2', from:'127.0.0.1', listener: 'CodeBuddy models', method: 'GET', path: '/v1/other' })
  assert.equal(notFound[0].status, 404)
  const bad = await plugin.emit('network.request', { id: 'r3', from:'127.0.0.1', listener: 'CodeBuddy models', method: 'POST', path: '/v1/chat/completions', body: '{not json' })
  assert.equal(bad[0].status, 400)
  const empty = await plugin.emit('network.request', { id: 'r4', from:'127.0.0.1', listener: 'CodeBuddy models', method: 'POST', path: '/v1/chat/completions', body: JSON.stringify({ model: 'glm-5.2', messages: [] }) })
  assert.equal(empty[0].status, 400)
})

for (const available of [false,true]) test('GET /v1/models has only verified chat rows, /health is public, available=' + available, async()=>{
  const p=await boot({cli:{catalog:()=>available?{models:[{id:'test-model',supportsReasoning:true},{id:'bge-m3'},{id:'kling-video-x'}]}:{code:'login'}}})
  const get=async path=>(await p.emit('network.request',{method:'GET',from:'127.0.0.1',path}))[0]
  const health=await get('/health')
  assert.equal(health.status,200)
  assert.equal(JSON.parse(health.body).accounts,1)
  for(const [path,prefix] of [['/v1/models','workbuddy:'],['/v1/cn/models','']]) {
    const list=JSON.parse((await get(path)).body)
    assert.equal(list.object,'list')
    assert.deepEqual(list.data.map(row=>row.id),available?[prefix+'test-model']:[])
    if(available) assert.deepEqual(list.data[0].capabilities,['chat','reasoning'])
  }
  assertLocalOnly(p)
})
