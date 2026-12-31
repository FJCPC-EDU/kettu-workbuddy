import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import { createFakeClock, createFakeDocument, createFakeHost } from './ui-dom.mjs'

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8')
const panelCode = read('sh.kettu/ui/panel.js')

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

function accessInfo(key, extra) {
  const k = key || 'wk-0123456789abcdef0123456789abcdef'
  const root = 'http://127.0.0.1:57675/secret-relay-token'
  const lanIp = (extra && extra.lanIp) || ''
  const lanRoot = lanIp ? 'http://' + lanIp + ':57675/secret-relay-token' : ''
  const ep = (id, method, path, url, zh, en) => ({ id, method, path, path: '/workbuddy' + path, url, zh, en })
  const rows = (rootUrl) => [
    ep('chat', 'POST', '/v1/chat/completions', rootUrl ? rootUrl + '/workbuddy/v1/chat/completions' : '', '聊天（OpenAI 兼容）', 'Chat (OpenAI compatible)'),
    ep('models', 'GET', '/v1/models', rootUrl ? rootUrl + '/workbuddy/v1/models' : '', '模型列表', 'Model list'),
    ep('images', 'POST', '/v1/images/generations', rootUrl ? rootUrl + '/workbuddy/v1/images/generations' : '', '图片生成', 'Image generation'),
    ep('videos', 'POST', '/v1/videos', rootUrl ? rootUrl + '/workbuddy/v1/videos' : '', '视频提交（异步）', 'Video submit (async)'),
    ep('tts', 'POST', '/v1/audio/speech', rootUrl ? rootUrl + '/workbuddy/v1/audio/speech' : '', '语音合成（TTS）', 'Text to speech (TTS)'),
    ep('embeddings', 'POST', '/v1/embeddings', rootUrl ? rootUrl + '/workbuddy/v1/embeddings' : '', '文本嵌入（Embeddings）', 'Embeddings'),
    ep('mcp', 'POST', '/mcp', rootUrl ? rootUrl + '/workbuddy/mcp' : '', 'MCP 端点（给智能体用，非 OpenAI 协议）', 'MCP endpoint (for agents; not OpenAI protocol)'),
  ]
  return Object.assign({
    running: true,
    enabled: false,
    hasKey: true,
    keyTail: k.slice(-4),
    key: k,
    keyValid: true,
    port: 57675,
    loopbackOrigin: 'http://127.0.0.1:57675',
    lanIp: lanIp,
    lanOrigin: lanIp ? 'http://' + lanIp + ':57675' : '',
    base: { loopback: root + '/workbuddy/v1', lan: lanRoot ? lanRoot + '/workbuddy/v1' : '' },
    authHeader: 'Authorization: Bearer ' + k,
    endpoints: { loopback: rows(root), lan: rows(lanRoot) },
    keyPath: '/u/' + k + '/v1',
    prefix: '/workbuddy',
  }, extra || {})
}

function snapshot(extra) {
  const now = Date.now()
  return Object.assign({
    type: 'snapshot',
    data: {
      version: '0.4.25', now: now, busy: false,
      forward: { running: true, address: 'http://127.0.0.1:57675', port: 57675, stats: {} },
      live: [], liveLimit: 200,
      creditUsage: { day: new Date(now + 8 * 3600e3).toISOString().slice(0, 10), total: 0, estimated: 0, count: 0, byAccount: {}, byKind: {} },
      usage: { day: new Date(now + 8 * 3600e3).toISOString().slice(0, 10), total: 0, estimated: 0, count: 0, callsTotal: 0, tokensTotal: 0, mediaCalls: 0, mediaCredits: 0, accounts: [], models: [], kinds: [], sources: { http: { credits: 0, calls: 0 }, mcp: { credits: 0, calls: 0 } }, history: [] },
      mcp: { name: 'workbuddy-media', registered: true, error: '' },
      access: { running: true, enabled: false, hasKey: true, keyTail: 'cdef', port: 57675, loopbackOrigin: 'http://127.0.0.1:57675', lanIp: '', lanOrigin: '', listenerName: 'WorkBuddy models' },
      accounts: [{ id: 'demo', site: 'workbuddy', name: 'Demo', expired: false }],
      logins: [], job: null, log: [],
      providers: {
        workbuddy: { site: 'workbuddy', name: 'WorkBuddy (国内版)', id: 'cn', enabled: true, registered: true, hasAccounts: true, models: 1, available: [{ id: 'glm-5.3', name: 'GLM-5.3', title: 'GLM-5.3', dev: 'zhipu', rate: 0.29, tags: [], free: false, contextWindow: 200000 }], media: [{ id: 'hunyuan-image-alpha', name: 'Hunyuan Image', title: 'Hunyuan Image', tags: ['text-to-image'], kinds: ['文生图'] }, { id: 'kling-video-v3', name: 'Kling Video', title: 'Kling Video', tags: ['text-to-video', 'image-to-video'], kinds: ['文生视频', '图生视频'] }], services: [{ id: 'workbuddy-tts', kind: 'tts', title: 'WorkBuddy TTS', tags: ['tts'] }, { id: 'bge-m3', kind: 'embedding', title: 'BGE-M3 Embeddings', tags: ['embedding'] }], catalogStale: false, lastError: '', placeholder: '', selected: null, source: 'catalog' },
        'workbuddy-ai': { site: 'workbuddy-ai', name: 'WorkBuddy AI (国际版)', id: 'ai', enabled: true, registered: true, hasAccounts: false, models: 0, available: [], media: [], services: [], catalogStale: false, lastError: '', placeholder: 'login' },
      },
      settings: { autoCheckin: true, checkinTime: '09:05', checkinTimes: ['09:05'], notify: true, registerProviders: true, statusbarPin: true, liveLimit: 200, mediaCatalog: true, routing: { mode: 'smart', accounts: {}, manual: {} } },
      relay: { origin: 'http://127.0.0.1:57675', defaultOrigin: 'http://127.0.0.1:57675' },
      schedule: { nextCheckin: null },
      actions: [], sites: [],
    },
  }, extra || {})
}

test('0.4.26 access settings block: i18n copy in both languages, fixed /workbuddy base URLs, editable key, real LAN IP field (no <LAN-IP> placeholder)', () => {
  const { doc, clock, host } = bootPanel()
  host.emit(snapshot())
  clock.advance(80)
  assert.equal(host.requests('access.get').length, 0)
  doc.getElementById('tab-settings').click()
  assert.equal(host.requests('access.get').length, 0, 'settings uses the public summary by default')
  assert.equal(doc.querySelector('.access-key-input').value, '')
  assert.equal(doc.querySelector('.access-key-input').getAttribute('type'), 'password')
  doc.querySelector('.access-show').click()
  assert.equal(host.requests('access.get').length, 1, 'only a reveal requests the full LAN access info')
  host.emit({ type: 'access', data: accessInfo() })
  clock.advance(80)
  const settings = doc.getElementById('panel-settings')
  const text = domTextOf(settings)
  for (const piece of ['局域网访问', '允许局域网设备访问', 'Allow from your local network', '访问密钥', 'Authorization: Bearer', 'http://127.0.0.1:57675/secret-relay-token/workbuddy/v1', '/workbuddy/v1/images/generations', '/workbuddy/v1/videos', '/workbuddy/v1/audio/speech', '/workbuddy/v1/embeddings', '/workbuddy/mcp', '57675', '本机局域网 IP', '保存 IP']) {
    assert.ok(text.includes(piece), 'settings shows ' + piece + ': ' + text.slice(0, 260))
  }
  // No placeholder anywhere before a LAN IP is entered; the LAN tab waits for a real IP.
  assert.ok(!text.includes('<LAN-IP>'), 'no <LAN-IP> placeholder in the block')
  const lanTab = buttonWith(settings, '局域网 IP')
  assert.ok(lanTab && lanTab.disabled, 'LAN host tab is disabled until a real LAN IP is saved')
  // Enter the real LAN IP: addresses and table show it (no placeholder).
  const ipInput = settings.querySelector('.access-lanip-input')
  assert.ok(ipInput, 'LAN IP input rendered')
  ipInput.value = '192.168.50.8'
  ipInput.dispatch('input', { type: 'input' })
  buttonWith(settings, '保存 IP').click()
  assert.deepEqual(host.requests('access.save'), [{ type: 'access.save', lanIp: '192.168.50.8', requestId: 1 }])
  host.clearPosted()
  host.emit({ type: 'access', saved: 'access.save', requestId: 1, data: accessInfo('wk-0123456789abcdef0123456789abcdef', { lanIp: '192.168.50.8' }) })
  clock.advance(80)
  const withIp = domTextOf(doc.getElementById('panel-settings'))
  assert.ok(withIp.includes('http://192.168.50.8:57675/secret-relay-token/workbuddy/v1'), 'LAN base URL shows the real IP')
  assert.ok(!withIp.includes('<LAN-IP>'), 'still no placeholder after saving the IP')
  const lanEnabled = buttonWith(doc.getElementById('panel-settings'), '局域网 IP 192.168.50.8')
  assert.ok(lanEnabled && !lanEnabled.disabled)
  // Invalid IPs are refused locally (toast, nothing sent).
  host.clearPosted()
  const badIp = doc.getElementById('panel-settings').querySelector('.access-lanip-input')
  badIp.value = '8.8.8.8'
  badIp.dispatch('input', { type: 'input' })
  buttonWith(doc.getElementById('panel-settings'), '保存 IP').click()
  assert.equal(host.requests('access.save').length, 0, 'invalid LAN IP is not sent')
  assert.ok(domTextOf(doc.getElementById('toast')).includes('局域网 IPv4'))
  host.emit({ type: 'access', data: accessInfo() })
  clock.advance(80)
  // Revealing is scoped to this visit to Settings.
  const input = settings.querySelector('.access-key-input')
  assert.ok(input)
  assert.equal(input.value, 'wk-0123456789abcdef0123456789abcdef')
  assert.equal(input.getAttribute('type'), 'text')
  doc.getElementById('tab-accounts').click()
  host.emit({ type: 'access', data: accessInfo() })
  clock.advance(80)
  assert.equal(settings.childElementCount, 0, 'leaving clears sensitive addresses, including late replies')
  doc.getElementById('tab-settings').click()
  assert.equal(settings.querySelector('.access-key-input').value, '')
  assert.equal(settings.querySelector('.access-key-input').getAttribute('type'), 'password')
  assert.ok(!domTextOf(settings).includes('secret-relay-token'))
  // The snapshot alone (without the access reply) never shows the full key or the listener secret.
  const snapOnly = JSON.stringify(snapshot().data.access)
  assert.ok(!snapOnly.includes('wk-0123456789abcdef0123456789abcdef'))
  assert.ok(!snapOnly.includes('secret-relay-token'))
})

test('0.4.25 access settings: toggle, save key, regenerate, invalid key guard, host switch and copy send the right messages', () => {
  const { doc, clock, host } = bootPanel()
  host.emit(snapshot())
  clock.advance(80)
  doc.getElementById('tab-settings').click()
  doc.querySelector('.access-show').click()
  host.emit({ type: 'access', data: accessInfo() })
  clock.advance(80)
  host.clearPosted()
  // Toggle LAN preference on.
  const settings = doc.getElementById('panel-settings')
  const sw = settings.querySelector('.switch[aria-label="允许局域网设备访问（偏好开关）"]') || settings.querySelector('.access-card').querySelector('.switch')
  assert.ok(sw)
  assert.equal(sw.getAttribute('aria-checked'), 'false')
  sw.click()
  assert.deepEqual(host.requests('access.save'), [{ type: 'access.save', lan: true }])
  // Save key button sends the edited key.
  host.clearPosted()
  host.emit({ type: 'access', data: accessInfo('new-key-12345678') })
  clock.advance(80)
  const input = doc.getElementById('panel-settings').querySelector('.access-key-input')
  input.value = 'my-new-custom-key'
  input.dispatch('input', { type: 'input' })
  buttonWith(doc.getElementById('panel-settings'), '保存密钥').click()
  assert.deepEqual(host.requests('access.save'), [{ type: 'access.save', key: 'my-new-custom-key', requestId: 1 }])
  // Regenerate button.
  host.clearPosted()
  host.emit({ type: 'access', saved: 'access.save', requestId: 1, data: accessInfo('my-new-custom-key') })
  clock.advance(80)
  buttonWith(doc.getElementById('panel-settings'), '重新生成').click()
  assert.deepEqual(host.requests('access.regenerate'), [{ type: 'access.regenerate' }])
  // An invalid key is refused before posting (toast shown, nothing sent).
  host.clearPosted()
  host.emit({ type: 'access', data: accessInfo('new-key-12345678') })
  clock.advance(80)
  const badInput = doc.getElementById('panel-settings').querySelector('.access-key-input')
  badInput.value = 'short'
  badInput.dispatch('input', { type: 'input' })
  buttonWith(doc.getElementById('panel-settings'), '保存密钥').click()
  assert.equal(host.requests('access.save').length, 0, 'invalid key is not sent')
  assert.ok(domTextOf(doc.getElementById('toast')).includes('8–64'))
  // Copy buttons: key / base / endpoint pass kind, host, id only.
  host.clearPosted()
  host.emit({ type: 'access', data: accessInfo('new-key-12345678') })
  clock.advance(80)
  const copies = byClass(doc.getElementById('panel-settings'), 'access-copy')
  assert.ok(copies.length >= 8)
  const authCopy = copies.find((b) => b.getAttribute('data-copy') === 'auth:loopback')
  authCopy.click()
  assert.deepEqual(host.requests('access.copy'), [{ type: 'access.copy', kind: 'auth', host: 'loopback', id: '' }])
  // With a real LAN IP saved: switch to the LAN host and endpoint URLs show the real IP.
  host.clearPosted()
  host.emit({ type: 'access', data: accessInfo('new-key-12345678', { lanIp: '192.168.50.8' }) })
  clock.advance(80)
  buttonWith(doc.getElementById('panel-settings'), '局域网 IP 192.168.50.8').click()
  const lanText = domTextOf(doc.getElementById('panel-settings'))
  assert.ok(lanText.includes('http://192.168.50.8:57675/secret-relay-token/workbuddy/v1/images/generations'), lanText.slice(0, 300))
  assert.ok(!lanText.includes('<LAN-IP>'), 'LAN view has no placeholder')
  const lanCopy = byClass(doc.getElementById('panel-settings'), 'access-copy').find((b) => (b.getAttribute('data-copy') || '').endsWith(':lan') && (b.getAttribute('data-copy') || '').startsWith('endpoint:'))
  assert.ok(lanCopy, 'endpoint copy buttons carry the LAN host')
  lanCopy.click()
  assert.deepEqual(host.requests('access.copy'), [{ type: 'access.copy', kind: 'endpoint', host: 'lan', id: lanCopy.getAttribute('data-copy').split(':')[1] }])
  // English locale strings render too.
  host.setLocale('en')
  const en = domTextOf(doc.getElementById('panel-settings'))
  for (const piece of ['LAN access', 'Access key (editable)', 'Save key', 'Regenerate', 'Loopback OpenAI-compatible base URL', 'LAN OpenAI-compatible base URL']) assert.ok(en.includes(piece), 'en settings shows ' + piece)
})

test('0.4.25 provider/media: non-chat cards show the /v1/models ids + type tags and the fetch-models hint; media switch state is shown', () => {
  const { doc, clock, host } = bootPanel()
  host.emit(snapshot())
  clock.advance(80)
  doc.getElementById('tab-provider').click()
  const provider = doc.getElementById('panel-provider')
  const text = domTextOf(provider)
  assert.ok(text.includes('workbuddy:hunyuan-image-alpha'), 'media model id in /v1/models form')
  assert.ok(text.includes('workbuddy:kling-video-v3'))
  assert.ok(text.includes('workbuddy:workbuddy-tts'))
  assert.ok(text.includes('workbuddy:bge-m3'))
  assert.ok(text.includes('包含在 /v1/models 与「获取模型」结果中'))
  assert.ok(text.includes('获取模型'), 'provider card mentions fetch models')
  const cards = byClass(provider, 'nonchat-card')
  assert.equal(cards.length, 1, 'only the edition with a catalogue shows media')
  assert.ok(byClass(cards[0], 'nc-model-id').some((n) => domTextOf(n) === 'workbuddy:hunyuan-image-alpha'))
  assert.ok(byClass(cards[0], 'nc-pill').some((n) => n.getAttribute('data-type') === 'image'))
  assert.ok(byClass(cards[0], 'nc-pill').some((n) => n.getAttribute('data-type') === 'video'))
  assert.ok(byClass(cards[0], 'nc-pill').some((n) => n.getAttribute('data-type') === 'tts'))
  // Media listing off: card says not listed.
  const off = snapshot()
  off.data.settings.mediaCatalog = false
  host.emit(off)
  clock.advance(80)
  const offText = domTextOf(doc.getElementById('panel-provider'))
  assert.ok(offText.includes('未包含在 /v1/models'))
  // English.
  host.emit(snapshot())
  clock.advance(80)
  host.emit({ type: 'access', data: accessInfo() })
  clock.advance(80)
  host.setLocale('en')
  const en = domTextOf(doc.getElementById('panel-provider'))
  assert.ok(en.includes('Listed by /v1/models and "fetch models"'))
  assert.ok(en.includes('fetch models / test connection'))
})
