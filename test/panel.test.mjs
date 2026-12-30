import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loadCodeBuddy, cliSnapshot, cliLogin, makeAccount, storageWithAccounts, assertRetired, assertLocalOnly, cliRequest } from './helpers.mjs'

test('hello returns the snapshot without any token', async () => {
  const cn = makeAccount({ id: 'wb_cn', credits: { total: 88, at: Date.now() }, checkin: { day: new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10), outcome: 'claimed', credit: 10 }, streak: { days: 3 } })
  const ai = makeAccount({ id: 'wb_ai', site: 'workbuddy-ai', name: '国际账号', access: 'secret-ai-access-token', refresh: 'secret-ai-refresh-token' })
  const plugin = loadCodeBuddy({ storage: { ...storageWithAccounts([cn, ai]), 'forward-live': [{ id: 'safe-live', state: 'failed', requestedModel: cn.access, error: ai.refresh, access: ai.access, usage: { total_tokens: 3, refresh: cn.refresh } }] }, prefs:{registerProviders:true} })
  await plugin.settle()
  const reply = await plugin.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(reply.data.accounts.length, 2)
  assert.equal(reply.data.accounts[0].credits.total, 88)
  assert.equal(reply.data.accounts[1].siteName, '国际版历史账号')
  assert.equal(reply.data.settings.autoCheckin, undefined)
  assert.equal(reply.data.live.length, 1)
  assert.equal(reply.data.live[0].access, undefined)
  assert.deepEqual(reply.data.live[0].usage, { total_tokens: 3 })
  assert.equal(reply.data.settings.checkinTimes, undefined)
  assert.ok(reply.data.providers.workbuddy && reply.data.providers['workbuddy-ai'])
  assert.equal(reply.data.providers.workbuddy.registered, true)
  const text = JSON.stringify(plugin.posted.map((p) => p.message))
  for (const secret of ['secret-ai-access-token', 'secret-ai-refresh-token', 'access-token-aaaa', 'refresh-token-aaaa']) {
    assert.ok(!text.includes(secret), 'token leaked: ' + secret)
  }
})

test('retired check-in button cannot schedule login or mutate the snapshot',async()=>{
  const p=loadCodeBuddy()
  await p.settle()
  const before=await cliSnapshot(p)
  await assertRetired(p,'checkin.run')
  assert.deepEqual((await cliSnapshot(p)).accounts,before.accounts)
  assert.equal(p.store.has('job'),false)
})

test('cancelling a pending approval, then removing the account cannot revive login',async()=>{
  let release
  const p=loadCodeBuddy({cli:{login:()=>new Promise(r=>{release=r})}})
  await p.settle()
  const id='wb_acc1'
  await p.sendFromPanel({type:'codebuddy.login',id},m=>m.data?.codebuddy?.pending)
  await p.waitFor(()=>release)
  const cancelled=await p.sendFromPanel({type:'codebuddy.cancel'},m=>m.saved==='codebuddy.cancel')
  assert.equal(cancelled.data.codebuddy.pending,false)
  await p.sendFromPanel({type:'account.remove',id},m=>m.saved==='account.remove')
  release('u-1001')
  await p.waitFor(()=>p.nativeSent.some(f=>f.type==='cliForget'))
  assert.deepEqual((await cliSnapshot(p)).accounts,[])
  assertLocalOnly(p)
})

test('native fallback, Search open and read-only tools reflect the same sign-in',async()=>{
  const p=loadCodeBuddy()
  await p.settle()
  const [view]=await p.emit('view.data',{view:'overview'})
  assert.equal(view.rows[0].title,'测试账号')
  assert.equal(view.rows[0].subtitle,'CodeBuddy')
  assert.equal(view.rows[0].badges[0].text,'已启用')
  assert.deepEqual(await p.emit('action.run',{action:'open'}),[{open:{view:'panel'}}])
  assert.deepEqual(Object.keys(p.exports).sort(),['accounts','status'])
  assert.match(await p.exports.accounts(),/测试账号.*已登录并启用/)
  assert.match(await p.exports.status(),/1 个账号，1 个可用/)
  assertLocalOnly(p)
})

test('a browser-only row is restored by one official login and no extra binding', async()=>{
  const a=makeAccount()
  const p=loadCodeBuddy({accounts:[],storage:storageWithAccounts([a])})
  await p.settle()
  assert.equal((await cliSnapshot(p)).accounts[0].codebuddy.enabled,false)
  assert.equal((await cliLogin(p,a.id)).accounts[0].codebuddy.enabled,true)
  assert.equal((await cliRequest(p,'one')).status,200)
  assert.equal(p.nativeSent.filter(f=>f.type==='cliLogin').length,1)
  assert.deepEqual(p.store.get('account:'+a.id),a)
  assertLocalOnly(p)
})

test('account.toggle persists routingEnabled while preserving order and weight (user model facts removed), and reflects in tools', async () => {
  const cn = makeAccount({ id: 'wb_cn', name: '国内主号' })
  const ai = makeAccount({ id: 'wb_ai', site: 'workbuddy-ai', name: '国际辅号' })
  const plugin = loadCodeBuddy({
    storage: storageWithAccounts([cn, ai]),
    prefs: {
      routing: {
        mode: 'weight',
        accounts: {
          wb_cn: { enabled: true, order: 3, weight: 7, models: { 'glm-5.3': { price: 1.5, contextWindow: 128000 } } },
        },
        manual: { workbuddy: 'wb_cn', 'workbuddy-ai': '' },
      },
    },
  })
  await plugin.settle()

  const offSnap = await plugin.sendFromPanel({ type: 'account.toggle', id: 'wb_cn', enabled: false }, (m) => m.type === 'snapshot')
  assert.equal(offSnap.data.accounts.find((a) => a.id === 'wb_cn').routingEnabled, false)
  assert.equal(offSnap.data.accounts.find((a) => a.id === 'wb_ai').routingEnabled, true)
  const savedOff = plugin.store.get('prefs').routing
  assert.equal(savedOff.mode, 'weight')
  assert.equal(savedOff.accounts.wb_cn.enabled, false)
  assert.equal(savedOff.accounts.wb_cn.order, 3)
  assert.equal(savedOff.accounts.wb_cn.weight, 7)
  assert.deepEqual(savedOff.accounts.wb_cn.models, { 'glm-5.3': { price:1.5, contextWindow:128000 } })
  assert.equal(offSnap.data.settings.routing.accounts.wb_cn.models,undefined)
  const toolText = await plugin.exports.accounts()
  assert.match(toolText,/国内主号.*路由已停用/)
  assert.match(toolText,/国际辅号.*待登录/)
  assert.equal(plugin.exports.checkin, undefined)
  // Toggling back on restores routingEnabled while keeping routing config intact.
  const onSnap = await plugin.sendFromPanel({ type: 'account.toggle', id: 'wb_cn', enabled: true }, (m) => m.type === 'snapshot')
  assert.equal(onSnap.data.accounts.find((a) => a.id === 'wb_cn').routingEnabled, true)
  assert.equal(plugin.store.get('prefs').routing.accounts.wb_cn.weight, 7)
})

test('user-facing find entries say 查找 instead of 筛选', () => {
  const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8')
  const panel = read('sh.kettu/ui/panel.js')
  assert.ok(!panel.includes('筛选'), 'panel.js has no 筛选 copy')
  assert.ok(panel.includes("modelClearFilters: '清除查找'"), 'clear-find button uses 清除查找')
  assert.ok(panel.includes('可搜索和查找'), 'model pick hint uses 查找')
  const main = read('src/80-main.js')
  assert.ok(!main.includes('筛选'), 'checkin empty message has no 筛选')
  assert.ok(!main.includes('exports.checkin'), 'retired action is absent')
  const manifest = JSON.parse(read('plugin.json'))
  assert.ok(!manifest.locales['zh-CN'].about.includes('筛选'), 'about has no 筛选')
  assert.ok(manifest.locales['zh-CN'].about.includes('搜索、查找'), 'about uses 查找')
})
