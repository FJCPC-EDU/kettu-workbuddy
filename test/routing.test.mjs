import test from 'node:test'
import assert from 'node:assert/strict'
import { loadCodeBuddy, makeAccount, storageWithAccounts, cliText, cliEnd, cliRows, cliDelivered, assertLocalOnly, assertRetired, cliSnapshot, cliLogin } from './helpers.mjs'

const now = Date.now(), hour = 3600000
const accounts = [0, 1, 2].map(i => makeAccount({ id: 'a' + i, uid: 'u' + i, name: 'Account ' + i, access: 'secret-access-' + i, refresh: 'secret-refresh-' + i, expires: now + 86400000 }))
const request = (id, extra={}) => ({ id:'route-'+id, from:'127.0.0.1', method:'POST', path:'/v1/cn/chat/completions',
  body:JSON.stringify({model:'model',messages:[cliText('private-'+id)],...extra}) })
async function boot(mode='smart', {routing, catalogue, ...options}={}, list=accounts) {
  const p=loadCodeBuddy({now, storage: storageWithAccounts(list), prefs:{registerProviders:!!catalogue,routing:{mode,...routing}},
    cli: {catalog:catalogue}, instrument: s=>s+'\nexports.cache=wbInputCache;exports.classify=wbRouteRefusal;', ...options})
  await p.settle()
  if (catalogue) await p.waitFor(()=>p.providers.has('cn'))
  return p
}
async function send(p,id,extra) {
  const event=request(id,extra)
  const [res]=await p.emit('network.request',event)
  if(res.more) await cliDelivered(p,event.id)
  assertLocalOnly(p)
  return res
}
const users = p => p.nativeSent.filter(r=>r.type==='cliOpen').map(r=>r.uid)
const live = async p => (await p.sendFromPanel({type:'live.poll'},m=>m.type==='live')).rows

test('smart reload prefers completed chats over unknown accounts, respecting manual choice and new login', async () => {
  const row = { localCLI:true, path: '/v1/cn/chat/completions', model: 'model', startedAt: now - 2000, endedAt: now - 1000 }
  const failed = { ...row, accountId: 'a0', state: 'failed', stage: 'open', status: 401, error: 'HTTP 401 HTML' }
  const done = { ...row, accountId: 'a2', state: 'done', stage: 'complete', status: 200 }
  const storage = { ...storageWithAccounts(accounts), 'forward-live': [failed, done] }
  const p = await boot('smart', { storage })
  await send(p, 'healthy')
  assert.deepEqual(users(p), ['u2'])
  const manual = await boot('manual', { storage, routing: { manual: { workbuddy: 'a0' } } })
  await send(manual, 'force')
  assert.deepEqual(users(manual), ['u0'])
  const fresh = await boot('smart', { storage: { ...storage, 'forward-live': [failed], 'account:a0': { ...accounts[0], loginAt: now } } })
  await send(fresh, 'fresh')
  assert.deepEqual(users(fresh), ['u0'])
})

for (const mode of ['rotate','weight']) test('smooth distribution plus concurrency cap '+mode, async()=>{
  const p=await boot(mode,{routing:{accounts:{a0:{weight:5},a1:{weight:1},a2:{weight:1}}}})
  for(let i=0;i<21;i++) assert.equal((await send(p,i)).status,200)
  const u=users(p)
  assert.deepEqual(accounts.map(a=>u.filter(x=>x===a.uid).length), mode==='rotate'?[7,7,7]:[15,3,3])
  if(mode==='weight') assert.ok(u.slice(0,7).includes('u1') && u.slice(0,7).includes('u2'))
  let release
  const hold=new Promise(r=>{release=r})
  p.cli.open=()=>hold
  const batch=Array.from({length:21},(_,i)=>send(p,'concurrent-'+i))
  await p.waitFor(()=>users(p).length===24)
  release()
  const replies=await Promise.all(batch)
  assert.equal(replies.filter(r=>r.status===503).length,18)
  assert.deepEqual(users(p).slice(-3).sort(),['u0','u1','u2'])
})

const CATALOG_MODEL = {
  a0: [{ id: 'model', name: 'Model', maxInputTokens: 4000, credits: 'x3' }],      // expensive, mid context
  a1: [{ id: 'model', name: 'Model', maxInputTokens: 1000, credits: 'x2' }],      // mid price, small context
  a2: [{ id: 'model', name: 'Model', maxInputTokens: 2000, credits: 'x1' }],      // cheapest
}
for (const [mode, expected] of [['smart', 'u1'], ['order', 'u2'], ['usage', 'u2'], ['pace', 'u1'], ['pace-drain', 'u1'], ['cheap', 'u2'], ['fit', 'u1'], ['free', 'u0'], ['free-cheap', 'u0'], ['expiring', 'u0'], ['manual', 'u1']]) test('policy ranking: ' + mode, async () => {
  const list = accounts.map((a, i) => ({ ...a, credits: { total: [25, 30, 40][i], at: now, soonest: now + [10, 1, 20][i] * hour } }))
  const catalogue=({uid})=>({models:uid==='u0' && ['free','free-cheap','expiring'].includes(mode) ? [{id:'model',credits:'x0',maxInputTokens:4000}] : CATALOG_MODEL['a'+uid[1]]})
  const p=await boot(mode,{catalogue,routing:{manual:{workbuddy:'a1'},accounts:{a0:{order:2},a1:{order:1},a2:{order:0}}}},list)
  assert.equal((await send(p,mode)).status,200)
  assert.equal(users(p)[0],expected)
})

test('missing facts stay unknown, a real catalogue rate zero is free, catalogue context and disabled filters run first', async () => {
  for (const mode of ['smart', 'usage', 'pace', 'cheap', 'fit', 'free', 'expiring', 'free-cheap', 'fast']) {
    const p = await boot(mode)
    await send(p, mode)
    assert.equal((await live(p))[0].routing.note, 'insufficient-data', mode)
  }
  // a0 disabled; a1 catalogue context 1 (too small); a2 catalogue context 1000 with rate 0 (real free).
  const p=await boot('cheap',{routing:{accounts:{a0:{enabled:false}}},
    catalogue:({uid})=>({models:[{id:'model',maxInputTokens:uid==='u1'?1:1000,credits:uid==='u1'?'x2':'x0'}]})})
  await send(p, 'filters')
  assert.equal(users(p)[0], 'u2')
  assert.deepEqual((await live(p))[0].routing.skips.map(s => s.reason), ['disabled', 'context-too-small'])
  assert.equal((await live(p))[0].routing.note || '', '', 'a real catalogue rate zero is data, not missing')
})

test('drain does not return to the first account when it recovers; rotate keeps tool results but keeps the same session', async () => {
  const p = await boot('drain')
  await send(p, 'first')
  const a = p.store.get('account:a0'); p.store.set('account:a0', { ...a, credits: { total: 0, at: now } })
  await send(p, 'second')
  p.store.set('account:a0', a)
  await send(p, 'third')
  assert.deepEqual(users(p), ['u0', 'u1', 'u1'])
  const q = await boot('rotate')
  const first = [{ role: 'user', content: 'first anchor' }]
  await send(q, 'anchor', { messages: first })
  await send(q, 'tool', { messages: [...first, { role: 'assistant', content: '', tool_calls: [{ id: 'c', type: 'function', function: { name: 't', arguments: '{}' } }] }, { role: 'tool', tool_call_id: 'c', content: 'private result' }] })
  await send(q, 'next', { messages: [...first, { role: 'assistant', content: 'done' }, { role: 'user', content: 'next turn' }] })
  assert.deepEqual(users(q), ['u0', 'u0', 'u0'])
})

test('live route metadata is bounded and token/body free, including names that contain another account token', async () => {
  const p = await boot('smart', {}, [{ ...accounts[0], name: accounts[1].access }, accounts[1]])
  await send(p, 'metadata')
  const row = (await live(p))[0]
  assert.equal(row.routing.mode, 'smart')
  const snapshot = await cliSnapshot(p)
  for (const secret of ['private-metadata', ...accounts.flatMap(a => [a.access, a.refresh])]) {
    assert.ok(!JSON.stringify([row,snapshot,await p.exports.accounts()]).includes(secret))
  }
})

for (const [usage, expected] of [[{ prompt_tokens_details: { cached_tokens: 8 }, prompt_cache_hit_tokens: 9, cached_tokens: 0 }, 8], [{ prompt_tokens_details: { cached_tokens: 0 }, prompt_cache_hit_tokens: 9 }, 9], [{ cache_read_input_tokens: 7 }, 7], [{ cached_tokens: 6 }, 6], [{ input_tokens_details: { cached_tokens: 5 } }, 5], [{ cacheReadInputTokens: 4 }, 4], [{ cached_tokens: 0 }, 0], [{ cached_tokens: -1 }, undefined], [{ cached_tokens: '8' }, undefined], [{ completion_tokens_details: { cached_tokens: 99 } }, undefined], [{}, undefined]]) test('input cache aliases: ' + JSON.stringify(usage), async () => {
  const p=await boot()
  assert.equal(p.exports.cache(usage),expected)
})

test('concurrent scoped preference saves and model selection preserve each other and inert legacy preferences',async()=>{
  const p=await boot()
  await Promise.all([
    p.sendFromPanel({type:'prefs.save',scope:'models',prefs:{registerProviders:false}}),
    p.sendFromPanel({type:'prefs.save',scope:'live',prefs:{liveLimit:88}}),
    p.sendFromPanel({type:'models.save',site:'workbuddy',ids:['model']}),
    p.sendFromPanel({type:'routing.save',routing:{mode:'rotate'}}),
  ])
  const prefs=p.store.get('prefs')
  assert.equal(prefs.checkinTime,'09:05')
  assert.equal(prefs.notify,true)
  assert.equal(prefs.liveLimit,88)
  assert.equal(prefs.registerProviders,false)
  assert.deepEqual(prefs.models.workbuddy,['model'])
  assert.equal(prefs.routing.mode,'rotate')
  assertLocalOnly(p)
})

test('fast weighs recent measured streams and explores unknown accounts without measuring nonstream calls', async () => {
  const storage = { ...storageWithAccounts(accounts), 'routing-state': { blocks: {}, catalogs: {}, speed: { 'a0|model': { score: 10, at: now }, 'a1|model': { score: 40, at: now } } } }
  const p = await boot('fast', { storage })
  for (let i = 0; i < 12; i++) await send(p, 'fast-' + i, { stream: false })
  const u = users(p), counts = accounts.map(a => u.filter(x => x === a.uid).length)
  assert.equal(counts[2], 3, 'explore an unknown account every fifth new turn')
  assert.ok(counts[0] > counts[1] && counts[1] > 0, JSON.stringify(counts))
  assert.equal(p.store.get('routing-state').speed['a2|model'], undefined, 'nonstream caller does not create speed measurements')
})

test('all cooldowns return earliest Retry-After without a busy loop; explicit reset restores selection', async () => {
  const blocks = Object.fromEntries(accounts.map((a, i) => [a.id + '|model', { reason: 'model-quota', at: now, until: now + (90 + i) * 1000 }]))
  const p = await boot('order', { storage: { ...storageWithAccounts(accounts), 'routing-state': { blocks } } })
  const [answer] = await p.emit('network.request', request('all-cooling'))
  assert.equal(answer.status, 429); assert.equal(answer.headers['retry-after'], '90'); assert.equal(users(p).length, 0)
  p.clock.now += 91000
  await send(p, 'reset')
  assert.equal(users(p)[0], 'u0')
})

test('conflicting path/prefix builds are rejected before any upstream request', async () => {
  const p = await boot('order')
  const [answer] = await p.emit('network.request', request('conflict', { model: 'workbuddy-ai:model' }))
  assert.equal(answer.status, 400); assert.equal(users(p).length, 0)
})

test('a saved HTML 401 never blocks chat after restart', async () => {
  const loginAt = now - 5000
  const row = { path: '/v1/cn/chat/completions', model: 'model', accountId: 'a0' }
  const late = { ...row, startedAt: loginAt - 1000, endedAt: now - 1000, state: 'done', stage: 'complete', status: 200 }
  const failed = { ...row, startedAt: loginAt + 1000, endedAt: now - 2000, state: 'failed', stage: 'open', status: 401, error: 'HTTP 401 HTML' }
  const storage = { ...storageWithAccounts([{ ...accounts[0], loginAt }]), 'forward-live': [late, failed] }
  const p = await boot('smart', { storage })
  const [answer] = await p.emit('network.request', request('after-reload'))
  assert.equal(answer.status, 200)
  assert.deepEqual(users(p), ['u0'])
})

test('equal official catalogue facts do not distinguish peers', async()=>{
  const p=await boot('cheap',{catalogue:()=>({models:[{id:'model',credits:'x2',maxInputTokens:4000}]})})
  await send(p,'equal')
  assert.equal((await live(p))[0].routing.note,'same-model-no-difference')
})

test('official context and model availability are checked before opening the selected client',async()=>{
  const p=await boot('order',{catalogue:({uid})=>({models:[{id:uid==='u0'?'other':'model',maxInputTokens:uid==='u1'?20:1000}]})})
  await send(p,'big',{max_tokens:100})
  await send(p,'small')
  assert.deepEqual(users(p),['u2','u1'])
  const rows=await live(p)
  assert.deepEqual(rows[1].routing.skips.map(s=>s.reason),['model-unavailable','context-too-small'])
  assert.ok(rows.every(r=>r.routing.attempts.length===1))
  assert.deepEqual(p.store.get('routing-state').blocks,{})
})

for (const [code,status,scope] of [
  ['rate',429,'*'],['quota',429,'model'],['balance',429,'*'],['denied',403],['login',401],['mismatch',401],['failed',502],['incomplete',502],['timeout',504],['tools',502],
]) for(const first of [true,false]) test('no replay or browser renewal for ' + code + ' on ' + (first?'opening':'continuation'), async()=>{
  const p=await boot('order')
  const messages=[cliText('private-anchor')]
  if(!first){
    await send(p,'start',{messages})
    messages.push({role:'assistant',content:'OK'},cliText('follow'))
    p.clock.now+=5000
  }
  p.cli.answer=()=>[{code,raw:'private-data',error:{code:6004}}]
  const res=await send(p,'reject',{messages})
  assert.equal(res.status,status)
  assert.doesNotMatch(res.body,/private-data/)
  assert.deepEqual(users(p),first?['u0']:['u0','u0'])
  assert.equal((await live(p))[0].routing.attempts.length,1)
  const stats=(await cliSnapshot(p)).forward.stats
  assert.equal(stats.failed,1)
  assert.equal(stats.finished,first?0:1)
  for(const a of accounts) assert.deepEqual(p.store.get('account:'+a.id),a)
  if(scope){
    await p.waitFor(()=>p.store.get('routing-state')?.blocks?.['a0|'+scope])
    const q=await boot('order',{storage:Object.fromEntries(p.store)})
    const retry=await send(q,'retry',{messages})
    assert.equal(retry.status,429)
    if(code==='balance') assert.equal(retry.headers['retry-after'],undefined)
    assert.equal((await send(q,'new')).status,200)
    assert.deepEqual(users(q),['u1'])
    assert.equal((await send(q,'sibling',{model:'sibling'})).status,200)
    assert.equal(users(q).at(-1), scope==='*'?'u1':'u0')
  }
  assertLocalOnly(p)
})

for (const stream of [true,false]) test('a late failure after content never binds a session, stream='+stream,async()=>{
  const p=await boot('order',{cli:{answer:()=>[{text:'partial'},{code:'quota'}]}})
  const res=await send(p,'late',{stream,conversation_id:'fixed'})
  assert.equal(res.status,stream?200:429)
  const [row]=await cliRows(p)
  assert.equal(row.state,'failed')
  assert.doesNotMatch(JSON.stringify(p.writes),/DONE/)
  assert.equal(p.store.get('windows-cli-affinity').sessions.length,0)
  assert.deepEqual(users(p),['u0'])
  const reset=await boot('order',{storage:Object.fromEntries(p.store)})
  await send(reset,'after-stream')
  assert.deepEqual(users(reset),['u1'])
})

for(const reason of ['authentication','revoked','chat-gateway']) test('legacy '+reason+' errors do not disable CLI but manual choices still apply',async()=>{
  const storage={...storageWithAccounts(accounts),'routing-state':{blocks:{'a0|*':{reason,until:now+hour}}}}
  const p=await boot('order',{storage})
  assert.equal((await send(p,'legacy')).status,200)
  assert.deepEqual(users(p),['u0'])
  assert.deepEqual((await cliSnapshot(p)).accounts[0].routingBlocks,[])
  await p.sendFromPanel({type:'account.toggle',id:'a0',enabled:false})
  assert.equal((await send(p,'new')).status,200)
  assert.deepEqual(users(p),['u0','u1'])
})

for(const body of ['<html>401 OpenResty</html>', '{}', '{"code":"invalid_grant"}', '{"externalRevocation":true}']) {
  test('saved 401 remains diagnostic ' + body,async()=>{
    const storage={...storageWithAccounts(accounts),'forward-live':[{accountId:'a0',model:'model',status:401,state:'failed',stage:'open',startedAt:now-1000,error:body}]}
    const p=await boot('smart',{storage})
    for(const type of ['account.refresh','checkin.run']) await assertRetired(p,type)
    await send(p,'active')
    assert.deepEqual(users(p),['u0'])
    assert.equal(p.nativeSent.some(f=>f.type==='cliLogin'),false)
  })
}

test('smart concurrent sessions reserve each login through final delivery',async()=>{
  let release
  const held=new Promise(r=>{release=r})
  const p=await boot('smart',{write:async id=>{ if(id==='route-one') await held }})
  const first=send(p,'one',{conversation_id:'one'})
  await p.waitFor(()=>p.writes.length)
  await send(p,'two',{conversation_id:'two'})
  assert.deepEqual(users(p),['u0','u1'])
  assert.equal((await send(p,'same',{conversation_id:'one'})).status,503)
  release()
  await first
  await send(p,'back',{conversation_id:'one'})
  assert.deepEqual(users(p),['u0','u1','u0'])
})

test('login replacement cancels an older pending read without seeding recent success',async()=>{
  let release
  const p=await boot('smart',{cli:{read:()=>new Promise(r=>{release=r})}})
  const pending=send(p,'old')
  await p.waitFor(()=>release)
  p.clock.now+=1000
  await cliLogin(p,'a0')
  release({text:'private-late'})
  assert.equal((await pending).status,502)
  p.cli.read=null
  p.store.set('account-index',['a1','a0','a2'])
  await send(p,'new')
  assert.deepEqual(users(p),['u0','u1'])
  assert.doesNotMatch(JSON.stringify(p.writes),/private-late/)
})

test('two legacy logins after 105 minutes and restart do not refresh any web credentials',async()=>{
  const list=accounts.slice(0,2)
  let storage={...storageWithAccounts(list),'device-tokens':{global:{token:'private-proof'}},'session-heartbeat':{enabled:true}}
  for(const elapsed of [0,105*60000,24*hour+1]){
    const p=await boot('smart',{storage,now:now+elapsed})
    await p.emit('background.wake')
    const replies=await Promise.all(list.map(a=>send(p,elapsed+a.id)))
    assert.deepEqual(replies.map(r=>r.status),[200,200])
    assert.deepEqual(users(p).sort(),['u0','u1'])
    for(const a of list)assert.deepEqual(p.store.get('account:'+a.id),a)
    assert.doesNotMatch(JSON.stringify(p.nativeSent),/secret-access|secret-refresh|private-proof/)
    assert.deepEqual(p.nativeSent.filter(f=>['cliCheck','cliLogin'].includes(f.type)),[])
    storage=Object.fromEntries(p.store)
  }
})
