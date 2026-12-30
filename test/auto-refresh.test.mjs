import test from 'node:test'
import assert from 'node:assert/strict'
import { loadCodeBuddy, cliRequest, cliLogin, cliRows, cliGrants, cliSnapshot, makeAccount, assertRetired, assertLocalOnly } from './helpers.mjs'

const hour = 3600000
const a = makeAccount({ uid: 'fixture-owner', expires: 1, expired: true, credits: { total: 1, at: Date.now() - 2*hour }, lastRefreshAt: 100 })
const b = makeAccount({ id: 'peer', uid: 'fixture-peer' })
const boot = async options => {
  const p = loadCodeBuddy({accounts:[a,b],prefs:{registerProviders:true}, ...options})
  await p.waitFor(() => p.providers.has('cn'))
  await p.settle()
  return p
}
const reads = p => p.nativeSent.filter(f => f.type === 'cliCatalog')
const wake = p => p.emit('background.wake')

test('one catalogue refresh per hour and login, no legacy lastRefreshAt write even after reload', async () => {
  const p = await boot()
  assert.deepEqual(reads(p).map(f=>f.uid), [a.uid,b.uid])
  p.clock.now += hour-1
  await wake(p)
  assert.equal(reads(p).length,2)
  p.clock.now++
  await Promise.all([wake(p),wake(p)])
  assert.equal(reads(p).length,4)
  const q = await boot({storage:Object.fromEntries(p.store)})
  assert.deepEqual(reads(q).map(f=>f.uid), [a.uid,b.uid])
  assert.deepEqual(q.store.get('account:'+a.id),a)
  assertLocalOnly(p)
  assertLocalOnly(q)
})

test('catalogues are bound to login revisions, stale 401 and UA caches do not leak through reload', async () => {
  const stale = { identity: 'desktop', at: Date.now(), models:[{id:'private-stale'}] }
  const p = await boot({ storage: { 'routing-state': { catalogs: { [a.id]: stale } }, providers: { workbuddy: {
    registered:true, lastError:'private-401', available:stale.models, catalog:stale, catalogAttemptAt:Date.now() } } } })
  const gallery = p.store.get('routing-state').catalogs
  for (const {id,revision} of cliGrants(p)) assert.equal(gallery[id].cliRevision, revision)
  assert.doesNotMatch(JSON.stringify([gallery,await cliSnapshot(p)]), /private-stale|private-401|desktop/)
  assertLocalOnly(p)
})

test('opening accounts reads a cached snapshot without polling legacy balances or logging in', async () => {
  const p = await boot()
  for (let i=0;i<4;i++) {
    p.clock.now += 70000
    const snap = await cliSnapshot(p)
    assert.equal(snap.accounts[0].credits,null)
    assert.equal(snap.accounts[0].codebuddy.enabled,true)
  }
  assert.equal(reads(p).length,2)
  assert.equal(p.nativeSent.filter(f => f.type==='cliLogin'||f.type==='cliCheck').length,0)
  for (const type of ['checkin.run','accounts.autoRefresh','account.refresh','account.identity']) await assertRetired(p,{type,id:a.id})
  assert.deepEqual(p.store.get('account:'+a.id),a)
})

for (const code of ['login','mismatch','timeout','protocol']) test('account-specific catalogue failure ' + code + ' leaves peer usable without stale authorization', async () => {
  const p = await boot({cli:{catalog:({uid})=>({models:[{id:uid===a.uid?'first':'second'}]})}})
  p.cli.catalog = ({uid}) => uid===a.uid ? {code,raw:'private-error'} : {models:[{id:'second'}]}
  const {data} = await p.sendFromPanel({type:'provider.sync'},m=>m.type==='snapshot')
  const lost = ['login','mismatch'].includes(code)
  assert.deepEqual(data.providers.workbuddy.available.map(m=>m.id), lost?['second']:['first','second'])
  assert.equal(data.accounts[0].codebuddy.enabled,!lost)
  assert.equal(data.accounts[1].codebuddy.enabled,true)
  assert.equal((await cliRequest(p,'peer',{model:'second'})).status,200)
  assert.equal((await cliRows(p))[0].accountId,b.id)
  assert.doesNotMatch(JSON.stringify(data), /private-error/)
  assertLocalOnly(p)
})

test('replacing a login disallows the previous model catalogue even when the new read fails', async () => {
  const p = await boot({accounts:[a]})
  const old = cliGrants(p)[0]
  p.cli.catalog = () => ({code:'timeout'})
  const row = (await cliLogin(p,a.id)).providers.workbuddy
  assert.notEqual(cliGrants(p)[0].revision,old.revision)
  assert.equal(row.placeholder,'error')
  assert.deepEqual(row.available,[])
  assert.deepEqual(p.providers.get('cn').models.map(m=>m.id), ['workbuddy-catalog-error'])
  assertLocalOnly(p)
})

test('enable and disable update the provider without clearing a real rate limit or old preferences', async () => {
  const block = {reason:'rate-limit', until:Date.now()+hour}
  const p = await boot({storage:{'routing-state':{blocks:{[a.id+'|*']:block}}}})
  for (const enabled of [false,true]) {
    await p.sendFromPanel({ type:'account.toggle',id:a.id,enabled })
    assert.deepEqual(p.store.get('routing-state').blocks[a.id+'|*'],block)
    assert.deepEqual(p.store.get('account:'+a.id),a)
  }
  assertLocalOnly(p)
})
