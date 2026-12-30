import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import { createFakeClock, createFakeDocument, createFakeHost } from './ui-dom.mjs'

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8')
const panelCode = read('sh.kettu/ui/panel.js')
const panelCss = read('sh.kettu/ui/panel.css')

function bootPanel(options) {
  const opts = options || {}
  const doc = createFakeDocument()
  const clock = createFakeClock()
  const host = createFakeHost({ theme: opts.theme || 'dark', locale: opts.locale || 'zh-CN' })
  const make = (tag, id) => { const node = doc.createElement(tag); if (id) node.setAttribute('id', id); return node }
  for (const [tag, id] of [['h1', 'title'], ['span', 'version'], ['span', 'headline'], ['button', 'refresh-btn'], ['div', 'job-banner'], ['div', 'toast']]) doc.documentElement.append(make(tag, id))
  const tabs = make('nav', 'tabs')
  doc.documentElement.append(tabs)
  const main = make('main', 'main')
  doc.documentElement.append(main)
  for (const name of ['accounts', 'usage', 'tasks', 'provider', 'settings', 'log', 'live']) {
    const tab = make('button', 'tab-' + name)
    tab.className = 'tab'
    tab.dataset.tab = name
    tabs.append(tab)
    const section = make('section', 'panel-' + name)
    section.className = 'panel'
    main.append(section)
  }
  const sandbox = {
    document: doc, kettu: host.kettu, console: console,
    setTimeout: (fn, ms) => clock.setTimeout(fn, ms),
    clearTimeout: (id) => clock.clearTimeout(id),
    setInterval: (fn, ms) => clock.setInterval(fn, ms),
    clearInterval: (id) => clock.clearInterval(id),
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    matchMedia: () => ({ matches: false }),
  }
  vm.createContext(sandbox)
  vm.runInContext(panelCode, sandbox, { filename: 'panel.js' })
  return { doc, clock, host }
}

function domTextOf(node) {
  if (!node) return ''
  let out = String(node._text || '')
  for (const child of node.children || []) out += ' ' + domTextOf(child)
  return out.replace(/\s+/g, ' ').trim()
}
const byClass = (root, cls) => root.querySelectorAll('.' + cls)
const buttonWith = (root, label) => root.querySelectorAll('button').find((b) => domTextOf(b).includes(label))
const walk = (node, fn) => { fn(node); for (const c of node.children || []) walk(c, fn) }

function snapshot(extra) {
  const now = Date.now()
  return Object.assign({
    type: 'snapshot',
    data: {
      version: '0.5.20', now, codebuddy: { available:true,pending:false },
      forward: { running: true, address: 'http://127.0.0.1:57675', port: 57675, stats: {} },
      live: [], liveLimit: 200,
      creditUsage: { day: new Date(now + 8 * 3600e3).toISOString().slice(0, 10), total: 1, estimated: 0, count: 1, byAccount: {}, byKind: {} },
      usage: {
        day: new Date(now + 8 * 3600e3).toISOString().slice(0, 10), total: 8.5, estimated: 0.5, count: 3, callsTotal: 5, tokensTotal: 1200, mediaCalls: 2, mediaCredits: 5.5,
        accounts: [{ name: '主号', site: 'workbuddy', siteShort: '国内版', credits: 8.5, estimated: 0.5, calls: 5 }],
        models: [
          { model: 'hunyuan-image-alpha', kind: 'image', media: true, credits: 5.5, estimated: 0, calls: 1, tokens: 0 },
          { model: 'glm-5.3', kind: 'chat', media: false, credits: 3, estimated: 0.5, calls: 4, tokens: 1200 },
        ],
        kinds: [{ kind: 'image', credits: 5.5, calls: 1, tokens: 0 }, { kind: 'chat', credits: 3, calls: 4, tokens: 1200 }],
        sources: { http: { credits: 3, calls: 3 }, mcp: { credits: 5.5, calls: 2 } },
        history: [{ day: '2026-12-25', total: 2, count: 1 }, { day: new Date(now + 8 * 3600e3).toISOString().slice(0, 10), total: 8.5, count: 3 }],
      },
      mcp: { name: 'workbuddy-media', registered: true, error: '' },
      accounts: [{
        id: 'wb_a', codebuddy:{enabled:true,status:'ready'},site: 'workbuddy', siteName: 'WorkBuddy 国内版', siteShort: '国内版', intl: false, identity: 'desktop', identityRisk: false, routingEnabled: true, name: '主号', uidTail: 'abc123', enterprise: false, enterpriseName: '', expired: false, expiredReason: '', expiresAt: now + 86400e3, hasRefresh: true, credits: { total: 10, soonest: 0, at: now }, checkin: null, streak: null, lastError: '', lastErrorAt: 0, tasksAt: 0, userAgent: 'WorkBuddy/5.13.2 WorkBuddy/5.13.2 CLI/2.185.0', routingBlocks: [], modelLimits: [] }],
      logins: [], job: { state: 'done', kind: 'refresh', message: 'ok', progress: { done: 1, total: 1 }, results: [] }, log: [],
      providers: {
        workbuddy: { site: 'workbuddy', name: 'WorkBuddy (国内版)', id: 'cn', enabled: true, registered: true, hasAccounts: true, models: 1, available: [], media: [{ id: 'hunyuan-image-alpha', name: 'Hunyuan Image', tags: ['text-to-image'], kinds: ['文生图'] }], services: [{ id: 'workbuddy-tts', kind: 'tts', tags: ['tts'], title: 'WorkBuddy TTS' }], catalogStale: false, lastError: '', placeholder: '' },
        'workbuddy-ai': { site: 'workbuddy-ai', name: 'WorkBuddy AI (国际版)', id: 'ai', enabled: true, registered: true, hasAccounts: true, models: 1, available: [], media: [{ id: 'kling-video-v3', name: 'Kling Video', tags: ['text-to-video'], kinds: ['文生视频'] }], services: [], catalogStale: false, lastError: '', placeholder: '' },
      },
      settings: { autoCheckin: true, checkinTime: '09:05', checkinTimes: ['09:05'], notify: true, registerProviders: true, statusbarPin: true, liveLimit: 200, routing: { mode: 'smart', accounts: {}, manual: {} } },
      relay: { origin: 'http://127.0.0.1:57675', defaultOrigin: 'http://127.0.0.1:57675' },
      schedule: { nextCheckin: { at: now + 3600e3, clock: '09:05' } },
      actions: [], sites: [],
    },
  }, extra || {})
}

test('usage tab renders today\'s credits by account and model (chat + non-chat) with source split and empty state', () => {
  const { doc, clock, host } = bootPanel()
  host.emit(snapshot())
  clock.advance(80)
  // The tab exists next to the other tabs and starts hidden.
  const tab = doc.getElementById('tab-usage')
  assert.ok(tab && domTextOf(tab).includes('用量'))
  assert.equal(doc.getElementById('panel-usage').getAttribute('hidden'), '')
  tab.click()
  assert.equal(doc.getElementById('tab-usage').getAttribute('aria-selected'), 'true')
  const usage = doc.getElementById('panel-usage')
  assert.equal(usage.getAttribute('hidden'), null)
  const text = domTextOf(usage)
  for (const piece of ['今日用量', '主号', 'hunyuan-image-alpha', 'glm-5.3', '非聊天', '图片', '聊天', 'MCP', '本机 HTTP', '8.5', '5.5']) {
    assert.ok(text.includes(piece), 'usage tab shows ' + piece + ': ' + text.slice(0, 200))
  }
  assert.ok(byClass(usage, 'usage-bar-row').length >= 3, 'bar rows for accounts and models')
  assert.ok(byClass(usage, 'usage-bar-fill').length >= 3, 'CSS bars rendered')
  assert.ok(byClass(usage, 'usage-kinds').length === 1, 'kinds table rendered')
  assert.ok(byClass(usage, 'usage-history').length === 1, 'history strip rendered with >1 day')
  // Empty state when there is no usage today.
  const empty = snapshot()
  empty.data.usage = { day: '2026-12-26', total: 0, estimated: 0, count: 0, callsTotal: 0, tokensTotal: 0, mediaCalls: 0, mediaCredits: 0, accounts: [], models: [], kinds: [], sources: { http: { credits: 0, calls: 0 }, mcp: { credits: 0, calls: 0 } }, history: [] }
  host.emit(empty)
  clock.advance(80)
  const emptyText = domTextOf(doc.getElementById('panel-usage'))
  assert.ok(emptyText.includes('今日还没有消耗记录'), emptyText)
  assert.equal(byClass(doc.getElementById('panel-usage'), 'usage-bar-row').length, 0, 'no bars without data')
})

test('provider shows the verified model capabilities and never advertises retired services',()=>{
  const {doc,clock,host}=bootPanel()
  const msg=snapshot()
  msg.data.providers.workbuddy.available=[{id:'demo',name:'Fixture',supportsToolCall:true,supportsImages:true,supportsReasoning:true}]
  host.emit(msg)
  clock.advance(80)
  doc.getElementById('tab-provider').click()
  const panel=doc.getElementById('panel-provider')
  assert.equal(byClass(panel,'nonchat-card').length,0)
  assert.equal(byClass(panel,'provider-card').length,1)
  assert.doesNotMatch(domTextOf(panel),/hunyuan-image|workbuddy-tts|kling-video/)
  assert.match(domTextOf(panel),/工具.*推理.*图片输入/)
  host.setLocale('en')
  clock.advance(80)
  assert.match(domTextOf(panel),/Tools.*Reasoning.*Image input/)
  panel.querySelector('.provider-refresh').click()
  assert.deepEqual(host.requests('provider.refresh'),[{type:'provider.refresh',site:'workbuddy'}])
})

for(const [mode,field] of [['手动','manual'],['顺序','order'],['权重','weight']]) test('routing controls expose only the field in use '+field,()=>{
  const {doc,clock,host}=bootPanel()
  host.emit(snapshot())
  clock.advance(80)
  doc.getElementById('tab-provider').click()
  const provider=doc.getElementById('panel-provider')
  assert.doesNotMatch(domTextOf(provider),/用户配置|模型价格|WorkBuddy\/|User-Agent/)
  assert.equal(byClass(provider,'route-account').length,1)
  assert.equal(byClass(provider,'route-account-ua').length,0)
  assert.equal(byClass(provider,'route-field').length,0)
  buttonWith(provider.querySelector('.route-modes'),mode).click()
  assert.equal(byClass(provider,'route-manual-select').length,field==='manual'?1:0)
  const fields=byClass(provider,'route-field')
  assert.equal(fields.length,field==='manual'?0:1)
  if(fields.length)assert.ok(domTextOf(fields[0]).includes(mode))
  assert.doesNotMatch(panelCss,/\.route-facts/)
})

test('cached task switches cannot restore the removed tab',()=>{
  const {doc,clock,host}=bootPanel()
  host.emit(snapshot())
  clock.advance(80)
  assert.equal(doc.getElementById('tab-tasks').hidden,true)
  doc.getElementById('tab-tasks').click()
  assert.equal(doc.getElementById('panel-tasks').childElementCount,0)
  assert.equal(host.requests('prefs.save').length,0)
})

test('live tab: keep-rows setting posts live.limit, validates the range, and the route card omits the account UA', () => {
  const { doc, clock, host } = bootPanel()
  host.emit(snapshot())
  clock.advance(80)
  doc.getElementById('tab-live').click()
  const live = doc.getElementById('panel-live')
  const card = byClass(live, 'live-limit-card')[0]
  assert.ok(card, 'keep-rows card rendered')
  assert.ok(domTextOf(card).includes('保留条数'))
  const input = byClass(card, 'live-limit-input')[0]
  assert.equal(input.getAttribute('value'), '200')
  const apply = buttonWith(card, '应用')
  assert.ok(apply.disabled, 'apply disabled until changed')
  input.value = '500'
  input.dispatch('input', { type: 'input' })
  const card2 = byClass(doc.getElementById('panel-live'), 'live-limit-card')[0]
  const apply2 = buttonWith(card2, '应用')
  assert.equal(apply2.disabled, false)
  host.clearPosted()
  apply2.click()
  assert.deepEqual(host.requests('live.limit'), [{ type: 'live.limit', limit: 500, requestId: 1 }])
  // Out-of-range values are blocked in the page with a toast and nothing is posted.
  const input3 = byClass(doc.getElementById('panel-live'), 'live-limit-input')[0]
  input3.value = '10'
  input3.dispatch('input', { type: 'input' })
  host.clearPosted()
  const apply3 = buttonWith(byClass(doc.getElementById('panel-live'), 'live-limit-card')[0], '应用')
  apply3.click()
  assert.equal(host.requests('live.limit').length, 0, 'invalid limit not posted')
  assert.ok(domTextOf(doc.getElementById('toast')).includes('50'))
  // Legacy user-agent metadata must not become visible on the live route.
  const liveMsg = snapshot().data.live.concat([{ id: 'live-1', startedAt: Date.now() - 1000, endedAt: Date.now(), durationMs: 1000, tPreparedMs: 100, tOpenMs: 400, tFirstByteMs: 600, tEndMs: 1000, state: 'done', stage: 'complete', requestedModel: 'glm-5.3', model: 'glm-5.3', site: 'workbuddy', accountName: '主号', accountId: 'wb_a', uidTail: 'abc123', path: '/v1/chat/completions', status: 200, usage: { total_tokens: 10 }, credits: 0.5, creditSource: 'upstream', error: '' }])
  host.emit({ type: 'live', rows: liveMsg, creditUsage: snapshot().data.creditUsage, liveLimit: 200 })
  clock.advance(80)
  const ua = byClass(doc.getElementById('panel-live'), 'live-flow-ua')[0]
  assert.equal(ua,undefined)
  assert.doesNotMatch(domTextOf(live), /WorkBuddy\/|User-Agent/)
  assert.match(domTextOf(live), /主号/)
})

test('only CodeBuddy login, no legacy credential reader or upload',()=>{
  const {doc,clock,host}=bootPanel()
  host.emit(snapshot())
  clock.advance(80)
  const main=doc.getElementById('panel-accounts')
  assert.doesNotMatch(domTextOf(main),/账号导入|导出|API Key|User-Agent/)
  assert.doesNotMatch(panelCode,/FileReader|account\.import/)
  buttonWith(main,'登录 CodeBuddy').click()
  assert.deepEqual(host.requests('codebuddy.login'),[{type:'codebuddy.login'}])
})

test('session live-usage pane: rows-to-keep select posts live.limit with the chosen limit', () => {
  const doc = createFakeDocument()
  const clock = createFakeClock()
  const host = createFakeHost({ theme: 'dark' })
  const sandbox = {
    document: doc, kettu: host.kettu, console: console,
    setTimeout: (fn, ms) => clock.setTimeout(fn, ms), clearTimeout: (id) => clock.clearTimeout(id),
    setInterval: (fn, ms) => clock.setInterval(fn, ms), clearInterval: (id) => clock.clearInterval(id),
    getComputedStyle: () => ({ getPropertyValue: () => '' }), matchMedia: () => ({ matches: false }),
  }
  vm.createContext(sandbox)
  vm.runInContext(read('sh.kettu/ui/live-usage.js'), sandbox, { filename: 'live-usage.js' })
  const now = Date.now()
  host.emit({
    type: 'usage', version: '0.4.24', now: now, day: new Date(now + 8 * 3600e3).toISOString().slice(0, 10), liveLimit: 200,
    forward: { running: true, port: 57675 }, accounts: [], creditUsage: { day: '', total: 0, estimated: 0, count: 0, byAccount: {} },
    live: { running: 0, done: 0, failed: 0, tokens: { prompt: 0, completion: 0, cached: 0, total: 0 } }, byModel: [], byAccount: [], hourly: [], hourlyRows: 0, rows: [],
  })
  const select = doc.querySelector('.lu-limit-select')
  assert.ok(select, 'limit select rendered')
  assert.equal(select.getAttribute('aria-label'), '保留条数')
  assert.equal(select.value, '200')
  host.clearPosted()
  select.value = '500'
  select.dispatch('change', { type: 'change' })
  assert.deepEqual(host.requests('live.limit'), [{ type: 'live.limit', limit: 500 }])
  // The next reply carries the new limit, so the select rebuilds with 500 selected.
  host.emit({
    type: 'usage', version: '0.4.24', now: now, day: new Date(now + 8 * 3600e3).toISOString().slice(0, 10), liveLimit: 500,
    forward: { running: true, port: 57675 }, accounts: [], creditUsage: { day: '', total: 0, estimated: 0, count: 0, byAccount: {} },
    live: { running: 0, done: 0, failed: 0, tokens: { prompt: 0, completion: 0, cached: 0, total: 0 } }, byModel: [], byAccount: [], hourly: [], hourlyRows: 0, rows: [],
  })
  assert.equal(doc.querySelector('.lu-limit-select').value, '500')
})

test('panel UI: all new i18n keys exist in both zh and en', () => {
  const keys = ['tabUsage','modelTakesImages','modelTools','modelReasoning','codebuddyLogin','codebuddyCancel','codebuddyReady',
    'codebuddyLink','codebuddyWaiting','codebuddyHistory','codebuddyUnavailable','routeManualTitle','routeOrder','routeWeight',
    'liveLimitLabel','liveLimitHint','liveLimitApply','liveLimitRange','usageTotalCalls','usageTotalTokens','usageNoData','usageSourceMcp',
    'usageKindChat','usageKindImage','usageKindVideo','usageKindTts','usageKindAsr','usageKindEmbedding','usageKindMessages','usageKindResponses']
  const zhBlock = panelCode.slice(panelCode.indexOf('zh: {'), panelCode.indexOf('en: {'))
  const enBlock = panelCode.slice(panelCode.indexOf('en: {'), panelCode.indexOf('const ICONS = {'))
  for (const key of keys) {
    assert.ok(new RegExp('\\b' + key + ':').test(zhBlock), 'zh has ' + key)
    assert.ok(new RegExp('\\b' + key + ':').test(enBlock), 'en has ' + key)
  }
})


test('W22 blank live-limit and edited routing drafts survive refresh, and only matching successful replies clear them', () => {
  const { doc, clock, host } = bootPanel()
  host.emit(snapshot())
  clock.advance(80)
  doc.getElementById('tab-live').click()
  let input = doc.querySelector('.live-limit-input')
  input.value = ''
  input.dispatch('input', { type: 'input' })
  host.emit(snapshot())
  clock.advance(80)
  assert.equal(doc.querySelector('.live-limit-input').getAttribute('value'), '')
  input = doc.querySelector('.live-limit-input')
  input.value = '700'
  input.dispatch('input', { type: 'input' })
  buttonWith(doc.querySelector('.live-limit-card'), '应用').click()
  const limit = host.requests('live.limit').at(-1)
  const newer = doc.querySelector('.live-limit-input')
  newer.value = '800'
  newer.dispatch('input', { type: 'input' })
  host.emit({ type: 'live', saved: 'live.limit', requestId: limit.requestId, rows: [], liveLimit: 700 })
  clock.advance(80)
  assert.equal(doc.querySelector('.live-limit-input').getAttribute('value'), '800')

  doc.getElementById('tab-provider').click()
  const panel = doc.getElementById('panel-provider')
  const save = buttonWith(panel, '保存路由策略')
  assert.ok(save)
  const rotate = panel.querySelectorAll('button').find((b) => domTextOf(b).includes('轮询'))
  assert.ok(rotate)
  rotate.click()
  buttonWith(panel, '保存路由策略').click()
  const request = host.requests('routing.save').at(-1)
  host.emit(snapshot())
  clock.advance(80)
  buttonWith(panel, '保存路由策略').click()
  assert.equal(host.requests('routing.save').at(-1).routing.mode, 'rotate')
  assert.equal(request.routing.mode, 'rotate')
})

for(const [locale,wait,cancel] of [['zh-CN','等待浏览器授权','取消登录'],['en','Waiting','Cancel']]) test('login and cancel use a single pending state '+locale,()=>{
  const {doc,clock,host}=bootPanel({locale})
  const msg=snapshot()
  msg.data.accounts[0].codebuddy={enabled:false,status:'pending'}
  msg.data.codebuddy.pending=true
  host.emit(msg)
  clock.advance(80)
  const panel=doc.getElementById('panel-accounts')
  assert.match(domTextOf(panel),new RegExp(wait))
  buttonWith(panel,cancel).click()
  assert.deepEqual(host.requests('codebuddy.cancel'),[{type:'codebuddy.cancel'}])
  assert.equal(host.requests('account.windowsCLI').length,0)
})

test('account cards keep model limits without routing cooldowns', () => {
  const { doc, clock, host } = bootPanel()
  const msg = snapshot()
  const a = msg.data.accounts[0]
  a.identity = 'cli'
  a.identityRisk = true
  a.lastError = '真实错误 401'
  a.routingBlocks = ['', 'hy4.1-flash', 'deepseek'].map(model => ({ model, reason: 'model-quota', until: Date.now() + 60000 }))
  a.modelLimits = [{ model: 'hy4.1-flash', quota: 10, used: 3, hours: 24 }]
  host.emit(msg)
  clock.advance(80)
  const text = domTextOf(doc.getElementById('panel-accounts'))
  assert.doesNotMatch(text, /冷却至|路由冷却|独立 CLI|默认建议使用桌面端/)
  assert.doesNotMatch(text, /真实错误 401/)
  assert.match(text, /CLI/)
  assert.match(text, /有限额模型/)
  assert.match(text, /hy4.1-flash/)
})

test('task center cannot render old reward or check-in fields',()=>{
  const {doc,host,clock}=bootPanel()
  const msg=snapshot()
  msg.data.tasks={accounts:[{open:[{name:'obsolete-task-label'}]}]}
  msg.data.accounts[0].checkin={outcome:'claimed',credit:100}
  host.emit(msg)
  clock.advance(80)
  assert.doesNotMatch(domTextOf(doc.documentElement), /obsolete-task-label|签到|开盒|领取奖励/)
  assert.equal(host.posted.some(m=>m.type.startsWith('tasks.')),false)
})
