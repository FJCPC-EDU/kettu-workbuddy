import test from 'node:test'
import assert from 'node:assert/strict'
import { loadCodeBuddy, cliRequest, cliRows, cliEnd, cliDelivered, cliSnapshot, assertRetiredService, assertLocalOnly } from './helpers.mjs'

// Retired binary services decline before reading or converting the upload,
// regardless of its old response mode, body size or transport.
for (const [path, fields] of [
  ['/v1/embeddings', {input:['private-input']}], ['/v1/audio/speech',{input:'private-speech',response_format:'wav'}],
  ['/v1/audio/transcriptions',{audio:'YQ==',response_format:'text'}], ['/v1/audio/transcriptions',{audio:'YQ==',response_format:'json'}],
]) for (const source of ['inline','multipart','stream','large']) test(path + ' ' + (fields.response_format||'json') + ' declines ' + source + ' before upload', async () => {
  const p = loadCodeBuddy()
  await p.settle()
  const extra = { stream: {body:null,bodyHandle:'fixture-upload'}, multipart: {headers:{'content-type':'multipart/form-data; boundary=test'}},
    large: {body:'A'.repeat(1400000)}, inline: {} }[source]
  await assertRetiredService(p,path,fields,extra)
  assert.equal(p.calls.some(c=>c.name==='network.read'||c.name==='network.start'||c.name.startsWith('encoding.')),false)
  assert.equal((await cliSnapshot(p)).usage.callsTotal,0)
})

for (const path of ['/v1/chat/completions','/v1/messages','/v1/responses']) for (const fail of ['none','first','last']) {
  test(path + ' bounded 1.4 MB JSON delivery ' + fail, async () => {
    const text = '多字节🙂\n'.repeat(100000)
    const p = loadCodeBuddy({ timeoutCap:3000, cli:{ answer:()=>[{text},cliEnd()] }, write:(_,chunk)=>{
      if (fail==='first' && p.writes.length===1) return false
      if (fail==='last' && chunk.endsWith('}')) throw Error('private-final-write')
    } })
    await p.settle()
    const result=await cliRequest(p,'large',path.endsWith('responses')?{messages:undefined,input:'question'}:{},{path})
    assert.equal(result.status,200)
    assert.equal(result.more,true)
    const [row]=await cliRows(p)
    assert.equal(row.state,fail==='none'?'done':'failed')
    assert.equal((await cliSnapshot(p)).usage.total, fail==='none'?0.25:0)
    for (const {data} of p.writes) assert.ok(data.length<=65536&&data.isWellFormed())
    if (fail==='none') {
      const json=JSON.parse(await cliDelivered(p,'large'))
      assert.equal(json.output_text??json.content?.[0].text??json.choices[0].message.content,text)
    }
    if(fail==='first') assert.equal(p.writes.length,1)
    assert.doesNotMatch(JSON.stringify([row,p.logs]),/private-final-write/)
    assertLocalOnly(p)
  })
}
