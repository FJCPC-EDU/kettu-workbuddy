import test from 'node:test'
import assert from 'node:assert/strict'
import { loadCodeBuddy, makeAccount, assertLocalOnly, cliRequest, cliDelivered, cliRows, cliCall, cliEnd, cliText, cliModel, assertRetired } from './helpers.mjs'

const extra = { 'X-Stainless-Package-Version':'999', 'X-Agent-Intent':'fixture-private', 'X-Private-Data':'fixture-private',
  'X-Device-Token':'fixture-private', 'X-Client-Product':'fixture-private', 'x-user-id':'fixture-private',
  'x-conversation-id':'fixture-private', 'x-api-key':'fixture-private', authorization:'Bearer fixture-private' }
for (const account of [makeAccount(), makeAccount({site:'workbuddy-ai'}), makeAccount({source:'key'}),makeAccount({enterpriseId:'team'})]) {
  test('only the official client handles identity for ' + [account.site,account.source,account.enterpriseId].join('-'), async () => {
    const p=loadCodeBuddy({accounts:[account],prefs:{registerProviders:true}})
    await p.settle()
    const res=await cliRequest(p,'headers',{}, {headers:extra})
    const signed = account.site==='workbuddy' && account.source!=='key' && !account.enterpriseId
    assert.equal(res.status,signed?200:409)
    if(signed) {
      await cliDelivered(p,'headers')
      const open=p.nativeSent.find(f=>f.type==='cliOpen')
      assert.equal(open.uid,account.uid)
      assert.deepEqual(Object.keys(open).sort(),['data','id','key','model','site','type','uid'])
      assert.deepEqual(JSON.parse(open.data),{v:1,rich:false})
    }
    await assertRetired(p, {type:'account.refresh',id:account.id})
    await assertRetired(p, {type:'checkin.run',id:account.id})
    assert.doesNotMatch(JSON.stringify([p.posted,p.nativeSent,p.logs]), /Stainless|X-Agent|X-Device|Authorization|fixture-private/i)
    assertLocalOnly(p)
  })
}

for (const status of [400,401,403,429,500]) test('legacy HTTP '+status+' replies are never requested during a CLI rejection',async()=>{
  const p=loadCodeBuddy({cli:{answer:()=>[{code:'denied'}]},fetch:async()=>({status,body:'fixture-private'})})
  await p.settle()
  const messages=[{role:'system',content:'You are Claude Code, Anthropic’s official CLI for Claude'},cliText('question')]
  const response=await cliRequest(p,'rejected',{messages})
  assert.equal(response.status,403)
  assert.deepEqual(p.cli.sent.map(t=>t.messages),[messages])
  assert.deepEqual((await cliRows(p))[0].routing.attempts.map(t=>t.status),[403])
  assertLocalOnly(p)
})

test('developer, system, role and text content survive as-is, no plugin sampling or reasoning defaults', async()=>{
  const p=loadCodeBuddy({storage:{providers:{workbuddy:{catalog:{models:[{id:cliModel,temperature:0.7,top_p:1,defaultEffort:'low'}]}}}}})
  await p.settle()
  const messages=[{role:'developer',content:'rules'}, {role:'system',content:'prefix'},cliText('a'),{role:'assistant',content:'b'},cliText([{type:'text',text:'a'},{type:'text',text:'b'}])]
  assert.equal((await cliRequest(p,'roles',{messages,max_tokens:256})).status,200)
  assert.deepEqual(p.cli.sent[0].messages,[...messages.slice(0,-1),cliText('ab')])
  assert.deepEqual(p.cli.sent[0].controls,{v:1,rich:false,maxTokens:256})
  assertLocalOnly(p)
})

for (const choice of ['required','auto',{type:'function',function:{name:'mcp__fixture__lookup'}}]) {
  test('caller function identity, tool result, schema and salted turn IDs for '+JSON.stringify(choice),async()=>{
    const name='mcp__fixture__lookup'
    const tools=[{ type:'function', function:{name,description:'fixture-private', parameters:{type:'object',properties:{v:{anyOf:[{type:'number'},{type:'null'}]}},required:['v']}} }]
    const p=loadCodeBuddy({cli:{answer:(_,i)=>i===1?[cliCall(0,'a',name,'{"v":42}'),cliEnd(12,3,0.5,'tool_calls')]:[{text:'ok'},cliEnd()]}})
    await p.settle()
    const messages=[cliText('private-question')]
    assert.equal((await cliRequest(p,'call',{tools,tool_choice:choice,messages})).status,200)
    const first=JSON.parse(await cliDelivered(p,'call')).choices[0]
    assert.equal(first.message.tool_calls[0].function.name,name)
    assert.deepEqual(p.cli.sent[0].tools,[tools[0].function])
    messages.push(first.message,{role:'tool',tool_call_id:'a',content:'private-result'})
    assert.equal((await cliRequest(p,'reply',{messages})).status,200)
    await cliDelivered(p,'reply')
    assert.equal((await cliRows(p,2))[0].routing.reason,'same-turn')
    messages.push({role:'assistant',content:'ok'},cliText('new question'))
    await cliRequest(p,'new',{messages})
    await cliDelivered(p,'new')
    assert.equal((await cliRows(p,3))[0].routing.reason,'same-session')
    const affinity=p.store.get('windows-cli-affinity')
    assert.equal(affinity.turns.length,2)
    assert.equal(affinity.sessions.length,1)
    assert.doesNotMatch(JSON.stringify([affinity,p.logs,p.posted]),/private-question|private-result|fixture-private/)
    assertLocalOnly(p)
  })
}

for(const signature of ['', 'synthetic-signature']) test('unsupported thinking blocks are refused without rewriting history, signature='+!!signature,async()=>{
  const p=loadCodeBuddy()
  await p.settle()
  const messages=[cliText('a'),{role:'assistant',content:[{type:'thinking',thinking:'hidden',signature}]},cliText('b')]
  assert.equal((await cliRequest(p,'thinking',{messages})).status,400)
  assert.equal(p.nativeSent.some(f=>f.type==='cliOpen'),false)
  assertLocalOnly(p)
})
