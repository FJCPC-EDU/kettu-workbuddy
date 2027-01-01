// Local preview of the panel with demo data and a stand-in kettu page API.
// For development only: node scripts/preview.mjs  →  http://127.0.0.1:4183
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const uiDir = join(root, 'sh.kettu', 'ui')
const port = Number(process.env.PORT || 4183)
// Opt in with npm run preview -- --fixture after build. Only the synthetic
// test host runs. Reloading the browser keeps this process's in-memory store.
const host = process.argv.includes('--fixture') ? await (await import('../test/panel-fixture.mjs')).panelFixture({ taskDemo: process.argv.includes('--tasks') }) : null
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' }
const themes = JSON.parse(readFileSync(join(root, 'scripts', 'theme-tokens.json'), 'utf8'))
const demoModels = JSON.parse(readFileSync(join(root, 'scripts', 'demo-models.json'), 'utf8'))
const demoDevelopers = { DeepSeek: 'deepseek', '月之暗面': 'moonshot', MiniMax: 'minimax', '智谱': 'zhipu' }
for (const model of demoModels) model.dev = demoDevelopers[model.dev] || 'other'
demoModels.push({ id: 'demo-vision', title: 'Demo Vision', dev: 'other', images: true, supportsToolCall: true, tags: [] })
const demoSelected = ['deepseek-v4.1-flash', 'kimi-k3.1-pro', 'minimax-m4', 'demo-vision']

const now = Date.now()
const bjDay = new Date(now + 8 * 3600 * 1000).toISOString().slice(0, 10)
const demoMedia = [
  { id: 'hunyuan-image-alpha', name: 'Hunyuan Image', title: 'Hunyuan Image', dev: 'other', tags: ['text-to-image'], kinds: ['文生图'] },
  { id: 'hunyuan-image-alpha-edit', name: 'Hunyuan Image Edit', title: 'Hunyuan Image Edit', dev: 'other', tags: ['image-to-image'], kinds: ['改图'] },
  { id: 'kling-video-v3', name: 'Kling Video V3', title: 'Kling Video V3', dev: 'other', tags: ['text-to-video', 'image-to-video'], kinds: ['文生视频', '图生视频'], videoGeneration: { resolutions: ['720P', '1080P'], defaultResolution: '720P', defaultSeconds: 5, minSeconds: 4, maxSeconds: 15, defaultAspectRatio: '16:9', aspectRatios: ['16:9', '9:16'] } },
]
const demoServices = [
  { id: 'workbuddy-tts', name: 'WorkBuddy TTS', title: 'WorkBuddy TTS', dev: 'workbuddy', kind: 'tts', api: '/v1/audio/speech', tags: ['tts'], desc: '文生语音：/v1/audio/speech（WAV / 24k PCM）' },
  { id: 'workbuddy-transcribe', name: 'WorkBuddy speech recognition', title: 'WorkBuddy Transcribe', dev: 'workbuddy', kind: 'asr', api: '/v1/audio/transcriptions', tags: ['asr'], desc: '语音转文字：/v1/audio/transcriptions（json / text）' },
  { id: 'bge-m3', name: 'bge-m3', title: 'BGE-M3 Embeddings', dev: 'workbuddy', kind: 'embedding', api: '/v1/embeddings', tags: ['embedding'], desc: '文本嵌入：/v1/embeddings（1024 维）' },
]
const demoUsage = {
  day: bjDay, total: 3.65, estimated: 0.5, count: 4, callsTotal: 9, tokensTotal: 52000, mediaCalls: 2, mediaCredits: 1.1,
  accounts: [
    { name: '示例账号 · 演示团队', site: 'workbuddy', siteShort: '国内版', intl: false, credits: 2.75, estimated: 0.5, calls: 6 },
    { name: '演示个人 · 演示账号', site: 'workbuddy', siteShort: '国内版', intl: false, credits: 0.65, estimated: 0, calls: 2 },
    { name: 'Demo AI Account', site: 'workbuddy-ai', siteShort: '国际版', intl: true, credits: 0.25, estimated: 0, calls: 1 },
  ],
  models: [
    { model: 'deepseek-v4.1-flash', kind: 'chat', media: false, credits: 1.95, estimated: 0.5, calls: 4, tokens: 42000 },
    { model: 'glm-5.3', kind: 'chat', media: false, credits: 0.6, estimated: 0, calls: 2, tokens: 8000 },
    { model: 'kimi-k3.1-pro', kind: 'chat', media: false, credits: 0.5, estimated: 0, calls: 1, tokens: 2000 },
    { model: 'hunyuan-image-alpha', kind: 'image', media: true, credits: 0.85, estimated: 0, calls: 1, tokens: 0 },
    { model: 'glm-5.3-flash', kind: 'chat', media: false, credits: 0.5, estimated: 0, calls: 1, tokens: 0 },
  ],
  kinds: [
    { kind: 'chat', credits: 2.55, calls: 7, tokens: 52000 },
    { kind: 'image', credits: 0.85, calls: 1, tokens: 0 },
    { kind: 'tts', credits: 0, calls: 1, tokens: 0 },
  ],
  sources: { http: { credits: 2.15, calls: 6 }, mcp: { credits: 1.5, calls: 3 } },
  history: [
    { day: '2026-12-24', total: 1.8, count: 3 },
    { day: '2026-12-25', total: 4.2, count: 5 },
    { day: bjDay, total: 3.65, count: 9 },
  ],
}
const snapshot = {
  version: '0.5.30',
  workbuddyStatus: { found: [{ client: 'workbuddy', version: '5.13.2', layout: 'versioned' }], count: 1, nativeLoginSupported: false, deviceTokenSupported: false, checkedAt: now, error: '' },
  now,
  busy: false,
  liveLimit: 200,
  usage: demoUsage,
  mcp: { name: 'workbuddy-media', registered: true, error: '' },
  creditUsage: { day: bjDay, total: 3.65, estimated: 0.5, count: 4, byAccount: { '演示个人 · 演示账号': 1.9, '示例账号 · 演示团队': 1.5, 'Demo AI Account': 0.25 } },
  live: [
    { id: 'live-demo-6', startedAt: now - 8000, endedAt: now - 3200, durationMs: 4800, tPreparedMs: 240, tOpenMs: 760, tFirstByteMs: 1260, tEndMs: 4800, state: 'done', stage: 'complete', requestedModel: 'workbuddy:deepseek-v4.1-flash', model: 'deepseek-v4.1-flash', site: 'workbuddy', accountName: '演示个人 · 演示账号', uidTail: 'demo01', path: '/v1/cn/chat/completions', status: 200, messages: 24, tools: 12, stream: true, maxTokens: 8192, context: { system: 9800, tools: 5600, toolResults: 55300, conversation: 4300, total: 75000, estimated: true, messageCount: 24, toolCount: 12 }, usage: { prompt_tokens: 442394, completion_tokens: 536, total_tokens: 442936 }, credits: 0.4, creditSource: 'upstream', error: '' },
    { id: 'live-demo-3', startedAt: now - 1500, state: 'running', stage: 'response', requestedModel: 'workbuddy:glm-5.3-flash', model: 'glm-5.3-flash', site: 'workbuddy', accountName: '示例账号 · 演示团队', uidTail: 'a1b2c3', path: '/v1/cn/chat/completions', status: 200, messages: 8, tools: 3, stream: true, maxTokens: 4096, tPreparedMs: 180, tOpenMs: 640, tFirstByteMs: 1130, context: { system: 2100, tools: 1400, toolResults: 3200, conversation: 900, total: 7600, estimated: true, messageCount: 8, toolCount: 3 }, usage: {} },
    { id: 'live-demo-2', startedAt: now - 15000, endedAt: now - 12500, durationMs: 2500, tPreparedMs: 210, tOpenMs: 890, tFirstByteMs: 1120, tEndMs: 2500, state: 'done', stage: 'complete', requestedModel: 'glm-5.3', model: 'glm-5.3', site: 'workbuddy-ai', accountName: 'Demo AI Account', uidTail: 'd4e5f6', path: '/v1/intl/chat/completions', status: 200, messages: 4, tools: 1, stream: false, maxTokens: 2048, context: { system: 320, tools: 180, toolResults: 0, conversation: 640, total: 1140, estimated: true, messageCount: 4, toolCount: 1 }, usage: { prompt_tokens: 1280, completion_tokens: 320, total_tokens: 1600 }, credits: 0.25, creditSource: 'upstream' },
    { id: 'live-demo-1', startedAt: now - 25000, endedAt: now - 24500, durationMs: 500, tPreparedMs: 160, tOpenMs: 500, tEndMs: 500, state: 'failed', stage: 'open', requestedModel: 'glm-5.3-flash', model: 'glm-5.3-flash', site: 'workbuddy', accountName: '示例账号 · 演示团队', path: '/v1/chat/completions', status: 429, messages: 2, tools: 0, stream: true, error: 'Too many requests', context: { system: 120, tools: 0, toolResults: 0, conversation: 420, total: 540, estimated: true, messageCount: 2, toolCount: 0 }, usage: {} },
    { id: 'live-demo-error', startedAt: now - 35000, endedAt: now - 29000, durationMs: 6000, tPreparedMs: 230, tOpenMs: 1200, tFirstByteMs: 1950, tEndMs: 6000, state: 'failed', stage: 'response', requestedModel: 'deepseek-v4.1-flash', model: 'deepseek-v4.1-flash', site: 'workbuddy', accountName: '演示个人 · 演示账号', path: '/v1/cn/chat/completions', status: 200, messages: 8, tools: 2, stream: true, maxTokens: 4096, context: { system: 1600, tools: 900, toolResults: 8400, conversation: 1300, total: 12200, estimated: true, messageCount: 8, toolCount: 2 }, error: 'response: WorkBuddy 回答未完成（upstream EOF） · Incomplete upstream response before completion marker', usage: { prompt_tokens: 12000, completion_tokens: 150 } },
    { id: 'live-demo-expired', startedAt: now - 45000, endedAt: now - 44800, durationMs: 200, tPreparedMs: 200, tEndMs: 200, state: 'failed', stage: 'open', requestedModel: 'glm-5.3', model: 'glm-5.3', site: 'workbuddy-ai', accountName: 'Demo AI Account', path: '/v1/intl/chat/completions', status: 401, messages: 1, tools: 0, stream: false, error: 'Sign-in expired; please sign in again', usage: {} },
  ],
  accounts: [
    {
      id: 'wb_demo1', site: 'workbuddy', siteName: 'WorkBuddy 国内版', siteShort: '国内版', intl: false,
      routingEnabled: true, name: '演示个人 · 演示账号', uidTail: 'demo01', enterprise: false, enterpriseName: '',
      expired: false, expiredReason: '', expiresAt: now + 20 * 86400000, hasRefresh: true,
      tags: ['Demo', 'Studio'], credits: { total: 128.5, soonest: now + 4 * 86400000, at: now, resourcePointsRemain: 16,
        dailySlicePackages: [{ name: 'Demo', remain: 28.5, expiresAt: now + 4 * 86400000 }] },
      checkin: { day: bjDay, outcome: 'claimed', credit: 100, streak: 12, at: now },
      streak: { days: 12, nextTier: '14d', remaining: 2, makeup: 1, active: true, at: now }, lastError: '', lastErrorAt: 0,
      modelLimits: [{
        model: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash', aliases: ['deepseek-v4.1-flash-sg'],
        quota: 200000000, used: 86800000, calls: 152, percent: 43.4, estimated: true, quotaSource: 'estimated', usedSource: 'local',
        spanMs: 86400000, windowStart: Math.floor((now + 8 * 3600000) / 86400000) * 86400000 - 8 * 3600000,
        resetAt: Math.floor((now + 8 * 3600000) / 86400000) * 86400000 - 8 * 3600000 + 86400000,
        resetSource: 'window', reservePercent: 5, reserveAt: 190000000, blocked: false, blockReason: '', upstreamLimited: false,
      }],
    },
    {
      id: 'wb_demo2', site: 'workbuddy-ai', siteName: 'WorkBuddy AI 国际版', siteShort: '国际版', intl: true,
      routingEnabled: false, name: 'Demo AI Account', uidTail: 'd4e5f6', enterprise: false, enterpriseName: '',
      expired: false, expiredReason: '', expiresAt: now + 5 * 86400000, hasRefresh: true,
      tags: ['Demo'], credits: { total: 42, soonest: 0, at: now }, checkin: { day: bjDay, outcome: 'failed', at: now },
      streak: { days: 3, nextTier: '14d', remaining: 11, makeup: 0, active: false, at: now }, lastError: '', lastErrorAt: 0,
      modelLimits: [{
        model: 'kimi-k3.2-flash', name: 'Kimi K3.2 Flash', aliases: [],
        quota: 25000000, used: 5000000, calls: 4, percent: 20, estimated: true, quotaSource: 'estimated', usedSource: 'local',
        spanMs: 18000000,
        windowStart: Math.floor((now + 8 * 3600000) / 86400000) * 86400000 - 8 * 3600000 + Math.floor(((now + 8 * 3600000) % 86400000) / 18000000) * 18000000,
        resetAt: Math.floor((now + 8 * 3600000) / 86400000) * 86400000 - 8 * 3600000 + Math.floor(((now + 8 * 3600000) % 86400000) / 18000000) * 18000000 + 18000000,
        resetSource: 'window', reservePercent: 5, reserveAt: 23750000, blocked: false, blockReason: '', upstreamLimited: false,
      }],
    },
    {
      id: 'wb_demo3', site: 'workbuddy', siteName: 'WorkBuddy 国内版', siteShort: '国内版', intl: false,
      routingEnabled: false, routingAutoDisabled: true,
      name: '旧账号', uidTail: '998877', enterprise: false, enterpriseName: '',
      expired: true, needsLogin: true, expiredReason: '需要登录 WorkBuddy', expiresAt: now - 2 * 86400000, hasRefresh: false,
      credits: null, checkin: null, streak: null, lastError: '', lastErrorAt: 0,
    },
    {
      id: 'wb_demo4', site: 'workbuddy', siteName: 'WorkBuddy 国内版', siteShort: '国内版', intl: false,
      routingEnabled: true, name: '示例账号 · 演示团队', uidTail: 'a1b2c3', enterprise: true, enterpriseName: '演示团队',
      expired: false, expiresAt: now + 14 * 86400000, hasRefresh: true, credits: { total: 65, at: now }, checkin: null, streak: null,
    },
  ],
  logins: [],
  log: [
    { at: now - 90000, level: 'warn', text: 'HTTP 429' },
    { at: now - 180000, level: 'warn', text: 'HTTP 429' },
    { at: now - 240000, level: 'error', text: 'HTTP 503' },
    { at: now - 600000, level: 'warn', text: '6004' },
    { at: now, level: 'ok', accountId: 'wb_demo1', accountName: '演示个人 · 演示账号', text: '签到成功，+100 积分，连续 12 天' },
    { at: now - 36000000, level: 'error', accountId: 'wb_demo3', accountName: '旧账号', text: '登录已过期，请重新登录' },
  ],
  relay: { origin: 'http://127.0.0.1:57675', defaultOrigin: 'http://127.0.0.1:57675' },
  job: {
    kind: 'checkin', state: 'done', startedAt: now - 5000, finishedAt: now, progress: { done: 1, total: 1 },
    results: [{ accountId: 'wb_demo1', accountName: '演示个人 · 演示账号', siteShort: '国内版', ok: true, text: '签到成功，+100 积分' }],
  },
  tasks: { accounts: [] },
  access: { running: true, enabled: false, hasKey: true, keyTail: 'demo', port: 57675, loopbackOrigin: 'http://127.0.0.1:57675', lanIp: '192.168.1.20', lanIps: ['192.168.1.20', '192.168.1.21', '10.0.0.20'], lanOrigin: 'http://192.168.1.20:57675', listenerName: 'WorkBuddy models' },
  forward: { running: true, address: 'http://127.0.0.1:57675', port: 57675, defaultOrigin: 'http://127.0.0.1:57675', stats: { started: 12, finished: 12, failed: 0, lastAt: now, lastAccount: '示例账号', lastModel: 'glm-5.3', lastError: '' } },
  providers: {
    workbuddy: { site: 'workbuddy', name: 'WorkBuddy (国内版)', id: 'cn', baseUrl: 'https://copilot.tencent.com/v2', enabled: true, registered: true, viaRelay: true, placeholder: '', hasAccounts: true, models: demoSelected.length, available: demoModels, media: demoMedia, services: demoServices, selected: demoSelected, source: 'catalog', updatedAt: now - 7200000, availableAt: now - 7200000, catalogAt: now - 7200000, catalogAttemptAt: now - 7200000, catalogError: '', catalogStale: false, catalogTtlMinutes: 60, lastError: '', needsRelayOrigin: false, keyOnly: false },
    'workbuddy-ai': { site: 'workbuddy-ai', name: 'WorkBuddy AI (国际版)', id: 'ai', baseUrl: 'https://www.workbuddy.ai/v2', enabled: true, registered: true, viaRelay: true, placeholder: '', hasAccounts: true, models: 1, available: demoModels.slice(-1), media: [], services: demoServices, selected: null, source: '', updatedAt: now - 7200000, availableAt: 0, catalogAt: 0, catalogAttemptAt: 0, catalogError: '', catalogStale: false, catalogTtlMinutes: 60, lastError: '', needsRelayOrigin: false, keyOnly: false },
  },
  mediaTasks: [],
  settings: { autoCheckin: true, checkinTime: '09:05', checkinTimes: ['09:05'], notify: true, registerProviders: true, statusbarPin: true, liveLimit: 200, mediaCatalog: true },
  schedule: { nextCheckin: null },
  actions: [],
  sites: [],
}

// Synthetic route/cache examples, never a real account request.
snapshot.accounts[0].catalogCheck = { kind: 'ok', httpStatus: 200, at: now - 5000 }
snapshot.accounts[0].lastChat = { kind: 'delivered', model: 'deepseek-v4.1-flash', httpStatus: 200, tools: 0, at: now - 3200 }
snapshot.accounts[3].catalogCheck = { kind: 'ok', httpStatus: 200, at: now - 5000 }
snapshot.accounts[3].lastChat = { kind: 'channel-rejected', model: 'demo-vision', httpStatus: 400, tools: 12, at: now - 2000 }
snapshot.settings.routing = { mode: 'smart', accounts: {
  wb_demo2: { enabled: false, order: 0, weight: 1 },
  wb_demo3: { enabled: false, autoDisabled: true, order: 1, weight: 2 },
}, manual: {}, slowMode: { enabled: false, preferExpiring: false, maxConcurrent: 1 },
order: ['model_fallback', 'realm_fallback'], keyOrders: {}, modelFallbacks: {}, realmFallback: false }
snapshot.routingCenter = {
  stats24h: { requests: 48, successes: 45, failures: 3, modelFallbacks: 2, realmFallbacks: 0, queued: 7 },
  channels: [{ site: 'workbuddy', active: 1, waiting: 0, accountId: '' },
    { site: 'workbuddy-ai', active: 0, waiting: 0, accountId: '' }],
}
snapshot.live[0].cacheObserved = true
snapshot.live[0].usage.cached_tokens = 400000
snapshot.live[0].routing = { mode: 'smart', reason: 'smart', candidates: 2, skips: [{ account: '旧账号', reason: 'expired', until: 0 }], attempts: [{ account: '示例账号 · 演示团队', status: 429, durationMs: 120, reason: 'balance-exhausted', until: 0 }, { account: snapshot.live[0].accountName, status: 200, durationMs: 640, reason: 'accepted', until: 0 }] }
snapshot.live[1].startedAt = now - 12000
// Earlier-today demo rows so the hourly chart has a realistic spread (same shape as real live rows).
const bjDayStart = Math.floor((now + 8 * 3600 * 1000) / 86400000) * 86400000 - 8 * 3600 * 1000
const bjHourNow = Math.floor((now - bjDayStart) / 3600000)
const earlier = [
  ['07', 'deepseek-v4.1-flash', '示例账号 · 演示团队', 'workbuddy', 0.4, 18000, 900],
  ['09', 'glm-5.3', 'Demo AI Account', 'workbuddy-ai', 0.25, 4200, 640],
  ['09', 'glm-5.3-flash', '示例账号 · 演示团队', 'workbuddy', 0.1, 8600, 1200],
  ['11', 'deepseek-v4.1-flash', '示例账号 · 演示团队', 'workbuddy', 0.35, 52000, 2400],
  ['12', 'kimi-k3.1-pro', '示例账号 · 演示团队', 'workbuddy', 0.5, 31000, 1800],
  ['12', 'deepseek-v4.1-flash', '示例账号 · 演示团队', 'workbuddy', 0.6, 48000, 2100],
  ['12', 'glm-5.3-flash', 'Demo AI Account', 'workbuddy-ai', 0.1, 5600, 800],
  ['12', 'deepseek-v4.1-flash', '演示个人 · 演示账号', 'workbuddy', 0.3, 26000, 1100],
  ['12', 'minimax-m4', '示例账号 · 演示团队', 'workbuddy', 0.2, 12000, 1500],
  ['12', 'glm-5.3', '示例账号 · 演示团队', 'workbuddy', 0.2, 7000, 500],
]
earlier.filter(([h]) => Number(h) < bjHourNow).forEach(([h, model, accountName, site, credits, prompt, completion], i) => {
  const startedAt = bjDayStart + Number(h) * 3600000 + (5 + i * 4) * 60000
  snapshot.live.push({ id: 'live-demo-h' + i, startedAt, endedAt: startedAt + 2600 + i * 400, durationMs: 2600 + i * 400, tPreparedMs: 180, tOpenMs: 700, tFirstByteMs: 1150, tEndMs: 2600 + i * 400, state: i === 4 ? 'failed' : 'done', stage: i === 4 ? 'open' : 'complete', requestedModel: 'workbuddy:' + model, model, site, accountName, uidTail: 'd0e001', path: '/v1/chat/completions', status: i === 4 ? 429 : 200, messages: 6 + i, tools: 2, stream: true, error: i === 4 ? 'Too many requests' : '', usage: i === 4 ? {} : { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion }, credits: i === 4 ? undefined : credits, creditSource: i === 4 ? undefined : 'upstream' })
})
snapshot.live.sort((a, b) => b.startedAt - a.startedAt)

// This host is injected only by the loopback preview. All state lives in the page.
// ?empty=1 starts without accounts. ?login=pending|error|expired controls the
// next simulated authorization. ?opened=0&copied=0 exercises manual recovery.
// ?backup=legacy|duplicate|cancel|fail simulates native replies without touching files.
function installPreview(snapshot, themes) {
  const params = new URLSearchParams(location.search)
  const mode = params.get('theme') === 'dark' ? 'dark' : 'light'
  const en = params.get('lang') === 'en'
  const locale = en ? 'en' : 'zh-CN'
  const preview = en ? 'Offline preview' : '离线预览'
  document.documentElement.dataset.theme = mode
  document.documentElement.lang = locale
  document.title = 'WorkBuddy · ' + preview
  for (const [k, v] of Object.entries(themes[mode])) document.documentElement.style.setProperty(k, v)
  document.addEventListener('DOMContentLoaded', () => document.querySelector('.brand-sub')?.append(' · ' + preview))
  const loginResult = params.get('fail') === '1' ? 'error' : params.get('login')
  let sequence = 0
  if (params.get('queue') === '1') {
    snapshot.settings.routing.slowMode.enabled = true
    Object.assign(snapshot.routingCenter.channels[0], { waiting: 2, accountId: 'wb_demo1' })
  }
  if (params.get('renewing') === '1') Object.assign(snapshot.accounts[2], { needsLogin: false, hasRefresh: true, routingAutoDisabled: false, expiredReason: '等待 WorkBuddy 续期' })
  if (params.get('auth') === 'revoked') Object.assign(snapshot.accounts[0], { expired: true, needsLogin: true, authState: 'needs-login',
    expiredReason: '登录已被 WorkBuddy 撤销，请重新登录', catalogCheck: { kind: 'revoked', at: snapshot.now, httpStatus: 401, code: 12153 } })
  if (params.get('auth') === 'refused') Object.assign(snapshot.accounts[0], { authState: 'catalog-refused', chatAuthorized: false, chatAvailable: false,
    catalogCheck: { kind: 'unauthorized', at: snapshot.now, httpStatus: 401, code: 0 } })
  const catalogues = structuredClone(snapshot.providers)
  const demoKey = 'preview-only-demo'
  if (params.get('empty') === '1') {
    snapshot.accounts = []
    snapshot.log = []
    snapshot.job = null
    snapshot.live = []
    snapshot.settings.routing.accounts = {}
    delete snapshot.routingCenter
    snapshot.creditUsage = { day: snapshot.creditUsage.day, total: 0, estimated: 0, count: 0, byAccount: {} }
    snapshot.usage = { day: snapshot.creditUsage.day, total: 0, callsTotal: 0, accounts: [], models: [], kinds: [], history: [] }
  }

  function schedule() {
    const offset = 8 * 3600000, day = 86400000, now = Date.now()
    const start = Math.floor((now + offset) / day) * day - offset
    const times = snapshot.settings.checkinTime.split(/[,，]/).map(clock => clock.trim().padStart(5, '0'))
    snapshot.settings.checkinTimes = [...new Set(times)].sort()
    snapshot.schedule.nextCheckin = snapshot.settings.checkinTimes.map(clock => {
      const [h, m] = clock.split(':').map(Number)
      const at = start + (h * 60 + m) * 60000
      return { clock, at: at > now ? at : at + day }
    }).sort((a, b) => a.at - b.at)[0]
  }

  function tasks({ id, name, site, siteName }) {
    const at = Date.now()
    const section = (...items) => ({ at, revision: 'demo', pending: [], items })
    return { id, name, site, siteName, at, stale: false,
      open: [
        { code: 'demo-progress', name: en ? 'Start a conversation' : '完成对话', action: 'progress', target: 3, current: 1, rewardCredit: 10 },
        { code: 'demo-manual', name: en ? 'Share a skill' : '分享技能', action: 'progress', manual: true, rewardEnergy: 5 },
      ],
      done: [{ code: 'demo-done', name: en ? 'First task' : '首次使用', action: 'done', done: true, rewardCredit: 10 }],
      sections: {
        travel: section({ type: 'buddy', name: en ? 'Snow' : '小白' }, { type: 'travel', state: 'idle', limited: false },
          { type: 'destination', name: '杭州', action: 'depart' }),
        box: section({ type: 'travel', state: 'idle' }, { type: 'energy', energy: 28 },
          { type: 'quota', cost: 8, balance: 28, affordable: 3, limit: 5, action: 'open' }),
        streak: section({ type: 'energy', energy: 28 }, { type: 'streak', days: 12, next: 14, remaining: 2, cards: 1 },
          { type: 'tier', days: 7, done: true }, { type: 'tier', days: 14, state: 'locked' },
          { type: 'lottery', enabled: true, chances: 1, action: 'draw' }),
        benefits: section({ type: 'gift', done: true }, { type: 'compensation', state: 'claimable', action: 'compensation' },
          { type: 'campaign', name: en ? 'Demo event' : '示例活动', state: 'manual', progress: 1, target: 2 },
          { type: 'voucher', unused: 2 }),
      },
    }
  }

  function updateAccounts() {
    const eligible = snapshot.accounts.filter(a => !a.expired)
    snapshot.tasks.accounts = eligible.filter(a => !a.intl && !a.isKey && !a.enterprise).map(tasks)
    for (const [site, provider] of Object.entries(snapshot.providers)) {
      const active = eligible.some(a => a.site === site)
      provider.enabled = snapshot.settings.registerProviders
      provider.registered = provider.enabled && !provider.needsRelayOrigin
      provider.hasAccounts = active
      const cached = params.get('cache') === '1' && site === 'workbuddy'
      provider.available = active || cached ? catalogues[site].available : []
      provider.media = active || cached ? catalogues[site].media : []
      provider.availableAt = cached ? snapshot.now - 7200000 : active ? snapshot.now : 0
      provider.catalogAttemptAt = active ? snapshot.now : 0
      provider.catalogStale = cached
      provider.catalogError = cached ? preview : ''
      provider.models = active && provider.registered ? (provider.selected ?? provider.available).length : 0
      provider.placeholder = !active ? 'login' : provider.selected?.length === 0 ? 'no-model' : ''
    }
  }

  function newLogin(site, accountId) {
    const createdAt = Date.now()
    return { id: 'demo-login-' + ++sequence, accountId, site, siteName: snapshot.providers[site].name,
      createdAt, expiresAt: createdAt + 300000 }
  }
  const previewLink = login => 'https://' + (login.site === 'workbuddy' ? 'copilot.tencent.com' : 'www.workbuddy.ai') +
    '/login?offline-preview=' + login.id + '&example=' + 'synthetic'.repeat(12)
  if (params.get('confirm') === '0') {
    for (const p of Object.values(snapshot.providers)) { p.registered = false; p.needsRelayOrigin = true; p.placeholder = ''; p.models = 0; p.source = ''; }
  }
  if (params.get('pending') === '1') snapshot.logins = [newLogin('workbuddy')]
  schedule()
  updateAccounts()
  const listeners = [];
  // Same shape as the script's usage.poll (src/70-panel.js wbSidebarUsage).
  function usageMessage() {
    const round = (n) => Math.round((Number(n) || 0) * 1e6) / 1e6;
    const day = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
    const credit = snapshot.creditUsage && snapshot.creditUsage.day === day ? snapshot.creditUsage : { day, total: 0, estimated: 0, count: 0, byAccount: {} };
    const rows = snapshot.live || [];
    const accounts = (snapshot.accounts || []).map((a) => ({ id: a.id, name: a.name, site: a.site, siteShort: a.siteShort, intl: a.intl, expired: a.expired, chatAuthorized: a.chatAuthorized, chatAvailable: a.chatAvailable, routingEnabled: a.routingEnabled !== false }));
    const live = { running: 0, done: 0, failed: 0, successRate: null, avgDurationMs: null, tokens: { prompt: 0, completion: 0, cached: 0, total: 0 } };
    const byModel = {}, byAccount = {};
    const hourly = Array.from({ length: 24 }, (_, hour) => ({ hour, calls: 0, ok: 0, credits: 0, tokens: 0 }));
    let hourlyRows = 0, timed = 0, durationSum = 0;
    for (const r of rows) {
      if (r.state === 'running') live.running++;
      else if (r.state === 'done') live.done++;
      else if (r.state === 'failed') live.failed++;
      if (r.state !== 'running' && typeof r.durationMs === 'number') { timed++; durationSum += r.durationMs; }
      const usage = r.usage || {};
      const prompt = typeof usage.prompt_tokens === 'number' ? usage.prompt_tokens : 0;
      const completion = typeof usage.completion_tokens === 'number' ? usage.completion_tokens : 0;
      const cached = typeof usage.cached_tokens === 'number' ? usage.cached_tokens : 0;
      const total = typeof usage.total_tokens === 'number' ? usage.total_tokens : prompt + completion;
      if (typeof r.startedAt === 'number' && new Date(r.startedAt + 8 * 3600 * 1000).toISOString().slice(0, 10) === day) {
        const bucket = hourly[new Date(r.startedAt + 8 * 3600 * 1000).getUTCHours()];
        hourlyRows++; bucket.calls++;
        if (r.state === 'done') { bucket.ok++; bucket.credits = round(bucket.credits + (typeof r.credits === 'number' ? r.credits : 0)); bucket.tokens += total; }
      }
      if (r.state === 'done') {
        live.tokens.prompt += prompt; live.tokens.completion += completion; live.tokens.cached += cached; live.tokens.total += total;
        const model = String(r.model || r.requestedModel || '').trim();
        if (model) {
          const m = byModel[model] || (byModel[model] = { model, calls: 0, credits: 0, tokens: 0 });
          m.calls++; m.credits = round(m.credits + (typeof r.credits === 'number' ? r.credits : 0)); m.tokens += total;
        }
      }
      const accountName = String(r.accountName || '').trim();
      if (accountName) {
        const a = byAccount[accountName] || (byAccount[accountName] = { account: accountName, calls: 0, ok: 0, failed: 0, credits: 0, tokens: 0 });
        a.calls++;
        if (r.state === 'done') { a.ok++; a.credits = round(a.credits + (typeof r.credits === 'number' ? r.credits : 0)); a.tokens += total; }
        else if (r.state === 'failed') a.failed++;
      }
    }
    for (const key of Object.keys(credit.byAccount || {})) {
      const name = String(key).trim();
      if (!name) continue;
      const a = byAccount[name] || (byAccount[name] = { account: name, calls: 0, ok: 0, failed: 0, credits: 0, tokens: 0 });
      if (!a.credits) a.credits = round(credit.byAccount[key]);
    }
    live.successRate = live.done + live.failed ? Math.round((live.done / (live.done + live.failed)) * 1000) / 10 : null;
    live.avgDurationMs = timed ? Math.round(durationSum / timed) : null;
    const sortUsage = (list) => list.sort((a, b) => b.credits - a.credits || b.tokens - a.tokens || b.calls - a.calls).slice(0, 8);
    return { type: 'usage', version: snapshot.version, now: Date.now(), day, liveLimit: snapshot.liveLimit, forward: snapshot.forward, accounts, creditUsage: { day: credit.day, total: credit.total, estimated: credit.estimated, count: credit.count, byAccount: credit.byAccount || {} }, live, byModel: sortUsage(Object.keys(byModel).map((k) => byModel[k])), byAccount: sortUsage(Object.keys(byAccount).map((k) => byAccount[k])), hourly, hourlyRows, rows: rows.slice(0, 60) };
  }
  window.kettu = {
    view: location.pathname.indexOf('live-usage') >= 0 ? 'live-usage' : 'panel', params: {}, locale, theme: { mode, tokens: themes[mode] },
    onLocale(fn) { return () => {} },
    onTheme(fn) { return () => {} },
    postMessage(message) {
      // Retain a safe trace for checking UI events, without input fields or addresses.
      const { type, requestId, site, id, accountId, accountIds, section, force, includeTravel } = message
      window.__sent ||= []
      window.__sent.push({ type, requestId, site, id, accountId, accountIds, section, force, includeTravel, action: message.action })
      if (window.__fixture && this.view === 'panel') {
        fetch('/fixture', { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ frame: window.__fixture, message }) }).then(r => r.json()).then(({ replies, copies, writes, wakes }) => {
          window.__fixtureCopies = copies
          window.__tasks = { writes, wakes }
          for (const reply of replies) listeners.forEach(fn => fn(reply))
          if (type === 'hello' && params.get('tab')) setTimeout(() => document.getElementById('tab-' + params.get('tab'))?.click(), 120)
        }).catch(() => listeners.forEach(fn => fn({ type: 'error', requestId, message: preview })))
        return
      }
      const emit = payload => {
        const copy = structuredClone({ requestId, ...payload })
        setTimeout(() => listeners.forEach(fn => fn(copy)), 60)
      }
      const snap = (saved, extra) => {
        snapshot.now = Date.now()
        emit({ type: 'snapshot', data: snapshot, saved, ...extra })
      }
      if (['hello', 'snapshot', 'accounts.autoRefresh'].includes(type)) {
        snap()
        const tab = params.get('tab')
        if (type === 'hello' && tab) setTimeout(() => document.getElementById('tab-' + tab)?.click(), 180)
      } else if (type === 'tasks.retryFailed' || type === 'tasks.sweepEligible' || type === 'tasks.quickCheckin') {
        let failed = 0
        accountIds.forEach((id, index) => setTimeout(() => {
          const done = index + 1, total = accountIds.length
          const account = snapshot.accounts.find(a => a.id === id)
          if (!account || params.get('batch') === 'fail') failed++
          else if (type !== 'tasks.sweepEligible') account.checkin = { day: snapshot.creditUsage.day, outcome: 'done', at: Date.now() }
          emit({ type: 'tasks.progress', data: { done, total, success: done - failed, failed, accountId: id } })
          if (done === total) snap(type)
        }, 500 * (index + 1)))
      } else if (type === 'tasks.execute' || type === 'tasks.reward' || type === 'tasks.accept' || type === 'tasks.claim') {
        emit({ type: 'error', message: preview })
      } else if (type === 'tasks.refresh') {
        const at = Date.now()
        for (const row of snapshot.tasks.accounts) {
          if (accountIds && !accountIds.includes(row.id)) continue
          if (section) row.sections[section].at = at
          else row.at = at
          if (message.includeTravel) row.sections.travel.at = at
        }
        snap(type)
      }
      else if (message.type === 'live.clear') {
        snapshot.live = [];
        emit({ type: 'live', rows: [], creditUsage: snapshot.creditUsage, usage: snapshot.usage, liveLimit: snapshot.liveLimit });
      }
      else if (message.type === 'live.poll') {
        emit({ type: 'live', rows: snapshot.live, creditUsage: snapshot.creditUsage, usage: snapshot.usage, liveLimit: snapshot.liveLimit });
      }
      else if (message.type === 'live.limit') {
        const n = Number(message.limit);
        if (!(n >= 50 && n <= 2000)) emit({ type: 'error', message: '保留条数需为 50–2000 之间的整数' });
        else {
          snapshot.liveLimit = n; snapshot.settings.liveLimit = n;
          snapshot.live = snapshot.live.slice(0, n);
          emit({ type: 'live', saved: type, rows: snapshot.live, creditUsage: snapshot.creditUsage, usage: snapshot.usage, liveLimit: n });
        }
      }
      else if (type === 'provider.refresh' || type === 'provider.sync') {
        emit({ type: 'toast', tone: 'ok', message: preview })
        snap()
      } else if (type === 'usage.poll') {
        emit(usageMessage())
      } else if (type === 'account.backup.import' || type === 'account.backup.export') {
        const result = params.get('backup')
        setTimeout(() => {
          if (result === 'fail') return emit({ type: 'error', saved: type, message: preview })
          if (result === 'timeout') return emit({ type: 'error', saved: type, code: 'backup_timeout' })
          if (result === 'cancel') return snap(type, { backup: { cancelled: true } })
          if (type === 'account.backup.export') return snap(type, { backup: {
            count: snapshot.accounts.length, fileName: 'workbuddy-accounts-20261231-091500.wbbackup',
          } })
          const duplicate = result === 'duplicate' || snapshot.accounts.some(a => a.id === 'demo-import')
          if (!duplicate) {
            snapshot.accounts.push({ id: 'demo-import', name: en ? 'Restored demo' : '演示还原账号', site: 'workbuddy',
              siteShort: '国内版', enterprise: false, intl: false, needsLogin: true, expired: true,
              routingAutoDisabled: false, routingEnabled: true, tags: result === 'legacy' ? [] : ['Demo'] })
            updateAccounts()
          }
          snap(type, { backup: { count: 1, added: duplicate ? 0 : 1, skipped: duplicate ? 1 : 0, needsLogin: duplicate ? 0 : 1 } })
        }, 450)
      } else if (type === 'account.endWarmup') {
        const account = snapshot.accounts.find(a => a.id === id)
        if (account) delete account.loginWarmupUntil
        snap(type)
      } else if (type === 'account.tags') {
        const account = snapshot.accounts.find(a => a.id === id)
        if (!account) return emit({ type: 'error', message: preview })
        account.tags = [...message.tags]
        snap(type)
      } else if (type === 'account.toggle') {
        const account = snapshot.accounts.find(a => a.id === id)
        const enabled = message.enabled === true
        if (account) {
          account.routingEnabled = enabled
          const prefs = snapshot.settings.routing.accounts
          prefs[id] = { order: 0, weight: 1, ...prefs[id], enabled }
        }
        snap()
      } else if (type === 'login.start') {
        const login = newLogin(site, accountId)
        snapshot.logins.push(login)
        emit({ type: 'login.started', login: { ...login, url: previewLink(login) },
          opened: params.get('opened') !== '0', copied: params.get('copied') !== '0' })
        snap()
      } else if (type === 'login.link' || type === 'login.copy') {
        const login = snapshot.logins.find(l => l.id === id && l.expiresAt > Date.now())
        if (!login) return emit({ type: 'error', message: preview })
        if (type === 'login.link') emit({ type, id, url: previewLink(login) })
        else emit({ type: 'login.copied', id, copied: params.get('copy') !== 'fail' })
      } else if (type === 'login.open') {
        emit({ type: 'toast', tone: 'ok', message: preview })
      } else if (type === 'login.cancel') {
        snapshot.logins = snapshot.logins.filter(l => l.id !== id)
        snap()
      } else if (type === 'login.poll') {
        const login = snapshot.logins.find(l => l.id === id)
        if (!login) {
          emit({ type: 'login.gone' })
          return snap()
        }
        if (loginResult === 'pending' || params.get('pending') === '1' || Date.now() - login.createdAt < 2200) {
          return emit({ type: 'login.pending', id })
        }
        snapshot.logins = snapshot.logins.filter(l => l.id !== id)
        const original = snapshot.accounts.find(a => a.id === login.accountId)
        if (loginResult === 'expired') emit({ type: 'login.expired' })
        else if (loginResult === 'error' || (login.accountId && !original)) {
          emit({ type: 'login.error', id, retryable: false, message: preview })
        } else {
          const intl = login.site === 'workbuddy-ai'
          const account = original || {
            id: 'demo-new-' + sequence, name: (en ? 'Demo account ' : '演示账号 ') + sequence,
            site: login.site, siteName: login.siteName, siteShort: intl ? '国际版' : '国内版', intl,
            enterprise: false, credits: { total: 50, at: Date.now() }, checkin: null, streak: null,
          }
          if (!original) snapshot.accounts.push(account)
          const opt = snapshot.settings.routing.accounts[account.id]
          if (opt?.autoDisabled) { opt.enabled = true; delete opt.autoDisabled }
          Object.assign(account, { expired: false, needsLogin: false, expiredReason: '', lastError: '', routingAutoDisabled: false, authState: 'ready', chatAuthorized: true, chatAvailable: account.routingEnabled !== false, catalogAuthFailure: null, catalogCheck: null, refreshCheck: null,
            routingEnabled: opt?.enabled !== false, expiresAt: Date.now() + 86400000 * 20 })
          updateAccounts()
          emit({ type: 'login.done', id, account, refresh: '' })
        }
        snap()
      } else if (type === 'refresh.run' || type === 'account.refresh') {
        for (const account of snapshot.accounts) {
          if ((!id || id === account.id) && !account.expired && account.credits) account.credits.at = Date.now()
        }
        snap()
      } else if (type === 'workbuddyStatus.refresh') {
        snapshot.workbuddyStatus.checkedAt = Date.now()
        snap(type)
      } else if (['access.get', 'access.save', 'access.regenerate', 'access.detect'].includes(type)) {
        if (type === 'access.save' && ['all', 'chat', 'media'].includes(message.scope)) snapshot.access.scope = message.scope
        if (type === 'access.save' && typeof message.lan === 'boolean') snapshot.access.enabled = message.lan
        if (type === 'access.save' && typeof message.lanIp === 'string') {
          snapshot.access.lanIp = message.lanIp || snapshot.access.lanIps[0]
          snapshot.access.lanOrigin = 'http://' + snapshot.access.lanIp + ':57675'
        }
        const key = demoKey
        const root = 'http://127.0.0.1:57675/demo-not-a-secret';
        const lanIp = snapshot.access.lanIp || '';
        const eps = (r) => [
          { id: 'chat', method: 'POST', path: '/workbuddy/v1/chat/completions', url: r ? r + '/workbuddy/v1/chat/completions' : '', zh: '聊天（OpenAI 兼容）', en: 'Chat (OpenAI compatible)' },
          { id: 'models', method: 'GET', path: '/workbuddy/v1/models', url: r ? r + '/workbuddy/v1/models' : '', zh: '模型列表（聊天 + 媒体 / 语音 / 嵌入）', en: 'Model list (chat + media / speech / embedding)' },
          { id: 'codexModels', method: 'GET', path: '/workbuddy/v1/codex/models', url: r ? r + '/workbuddy/v1/codex/models' : '', zh: 'Codex 聊天模型目录', en: 'Codex chat model catalogue' },
          { id: 'responses', method: 'POST', path: '/workbuddy/v1/responses', url: r ? r + '/workbuddy/v1/responses' : '', zh: 'Responses 桥接', en: 'Responses bridge' },
          { id: 'messages', method: 'POST', path: '/workbuddy/v1/messages', url: r ? r + '/workbuddy/v1/messages' : '', zh: 'Messages（国内版 Claude 原生）', en: 'Messages (China Claude native)' },
          { id: 'images', method: 'POST', path: '/workbuddy/v1/images/generations', url: r ? r + '/workbuddy/v1/images/generations' : '', zh: '图片生成', en: 'Image generation' },
          { id: 'edits', method: 'POST', path: '/workbuddy/v1/images/edits', url: r ? r + '/workbuddy/v1/images/edits' : '', zh: '图片编辑', en: 'Image edits' },
          { id: 'videos', method: 'POST', path: '/workbuddy/v1/videos', url: r ? r + '/workbuddy/v1/videos' : '', zh: '视频提交（异步）', en: 'Video submit (async)' },
          { id: 'videoGet', method: 'GET', path: '/workbuddy/v1/videos/{id}', url: r ? r + '/workbuddy/v1/videos/{id}' : '', zh: '视频查询', en: 'Video status' },
          { id: 'videoCancel', method: 'POST', path: '/workbuddy/v1/videos/{id}/cancel', url: r ? r + '/workbuddy/v1/videos/{id}/cancel' : '', zh: '视频取消', en: 'Video cancel' },
          { id: 'tts', method: 'POST', path: '/workbuddy/v1/audio/speech', url: r ? r + '/workbuddy/v1/audio/speech' : '', zh: '语音合成（TTS）', en: 'Text to speech (TTS)' },
          { id: 'asr', method: 'POST', path: '/workbuddy/v1/audio/transcriptions', url: r ? r + '/workbuddy/v1/audio/transcriptions' : '', zh: '语音转写（ASR）', en: 'Speech to text (ASR)' },
          { id: 'embeddings', method: 'POST', path: '/workbuddy/v1/embeddings', url: r ? r + '/workbuddy/v1/embeddings' : '', zh: '文本嵌入（Embeddings）', en: 'Embeddings' },
          { id: 'media', method: 'GET', path: '/workbuddy/v1/media/models', url: r ? r + '/workbuddy/v1/media/models' : '', zh: '媒体模型列表', en: 'Media model list' },
          { id: 'mcp', method: 'POST', path: '/workbuddy/mcp', url: r ? r + '/workbuddy/mcp' : '', zh: 'MCP 端点（给智能体用，非 OpenAI 协议）', en: 'MCP endpoint (for agents; not OpenAI protocol)' },
        ];
        const active = snapshot.access.enabled && !!lanIp
        const fixed = { active, port: 57675, lan: active ? 'http://' + lanIp + ':57675/health' : '' }
        emit({ type: 'access', saved: type, data: type === 'access.get' ? { ...snapshot.access, key, fixed,
          base: { loopback: root + '/workbuddy/v1', lan: '' },
          authHeader: 'Authorization: Bearer ' + key, endpoints: { loopback: eps(root), lan: [] } } : snapshot.access })
        if (type !== 'access.get') snap()
      } else if (message.type === 'access.copy') {
        emit({ type: 'toast', message: en ? 'Preview only. Clipboard unchanged.' : '仅供预览，未写入剪贴板。' })
      } else if (message.type === 'prefs.save') {
        Object.assign(snapshot.settings, message.prefs || {})
        schedule()
        updateAccounts()
        emit({ type: 'toast', tone: 'ok', message: preview })
        snap(type)
      } else if (message.type === 'statusbar.pin') {
        snapshot.settings.statusbarPin = message.enabled === true;
        emit({ type: 'snapshot', data: snapshot });
      } else if (type === 'routing.preview') {
        const { keyId, routing, model } = message
        const order = routing.keyOrders[keyId] || routing.order
        const fixed = ['alias', 'unified', 'hard_gate', 'pinned', 'restriction', 'credit', 'account']
        const target = site || 'workbuddy'
        const reasons = { unified: target, credit: '预留 20 积分和 5% 模型额度',
          account: routing.slowMode.enabled ? '慢速模式' : routing.mode,
          realm_fallback: !site && routing.realmFallback ? '允许使用另一站点的已授权免费模型' : '限当前站点',
          model_fallback: Object.keys(routing.modelFallbacks).some(k => k.toLowerCase() === model.toLowerCase())
            ? '仅使用已授权且确认免费的备选模型' : '未启用' }
        const steps = [...fixed, ...order].map(id => ({ id, label: id, locked: fixed.includes(id), reason: reasons[id] || '' }))
        const candidates = snapshot.accounts.filter(a => a.site === target).map(a => {
          const reason = a.expired ? 'expired' : !a.routingEnabled ? 'disabled'
            : routing.mode === 'manual' && routing.manual[a.site] !== a.id ? 'manual-other' : ''
          return { accountId: a.id, site: a.site, model, reason, eligible: !reason }
        })
        const selected = candidates.find(row => row.eligible) || null
        emit({ type, data: { steps, candidates, selected } })
      } else if (message.type === 'routing.save') {
        snapshot.settings.routing = JSON.parse(JSON.stringify(message.routing));
        if (!message.routing.slowMode.enabled && snapshot.routingCenter) {
          for (const channel of snapshot.routingCenter.channels) Object.assign(channel, { accountId: '', waiting: 0 })
        }
        for (const a of snapshot.accounts) {
          const opt = snapshot.settings.routing.accounts && snapshot.settings.routing.accounts[a.id];
          a.routingEnabled = !opt || opt.enabled !== false;
        }
        snap(type)
      } else if (message.type === 'models.save') {
        snapshot.providers[site].selected = Array.isArray(message.ids) ? message.ids : null
        updateAccounts()
        snap()
      } else if (message.type === 'log.clear') {
        snapshot.log = []; emit({ type: 'snapshot', data: snapshot });
      } else if (type === 'account.remove') {
        snapshot.accounts = snapshot.accounts.filter(a => a.id !== id)
        updateAccounts()
        snap()
      }
    },
    onMessage(fn) { listeners.push(fn); return () => {}; },
  };
}
const fixture = JSON.stringify([snapshot, themes]).replaceAll('<', '\\u003c')
let frameNumber = 0

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost')
  if (host && url.pathname === '/fixture') {
    if (req.method !== 'POST' || req.headers.origin !== 'http://127.0.0.1:' + port || req.headers['content-type'] !== 'application/json') {
      res.writeHead(403).end()
      return
    }
    try {
      let body = ''
      req.setEncoding('utf8')
      for await (const chunk of req) {
        body += chunk
        if (body.length > 256 * 1024) throw Error()
      }
      const { frame, message } = JSON.parse(body)
      if (!/^preview-\d+$/.test(frame) || typeof message?.type !== 'string') throw Error()
      host.plugin.clock.now = Date.now()
      const replies = await host.dispatch(message, frame)
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      res.end(JSON.stringify({ replies, copies: host.slots.copies, writes: host.slots.writes, wakes: host.slots.wakes }))
    } catch { res.writeHead(400).end() }
    return
  }
  let path = decodeURIComponent(url.pathname)
  if (path === '/') path = '/panel.html'
  const file = normalize(join(uiDir, path))
  if (!file.startsWith(uiDir)) {
    res.writeHead(403)
    res.end('forbidden')
    return
  }
  try {
    let body = readFileSync(file, 'utf8')
    if (path === '/panel.html' || path === '/live-usage.html') {
      const frame = host && url.searchParams.get('fixture') === '1' ? 'preview-' + ++frameNumber : ''
      const stub = '<script>window.__fixture=' + JSON.stringify(frame) + ';(' + installPreview.toString() + ')(...' + fixture + ')</script>'
      body = body.replace('<body>', '<body>' + stub)
    }
    res.writeHead(200, { 'content-type': types[file.slice(file.lastIndexOf('.'))] || 'application/octet-stream' })
    res.end(body)
  } catch {
    res.writeHead(404)
    res.end('not found')
  }
})

server.listen(port, '127.0.0.1', () => {
  console.log(`WorkBuddy panel preview: http://127.0.0.1:${port}/  (+ /live-usage.html for the session side panel view)`)
})
