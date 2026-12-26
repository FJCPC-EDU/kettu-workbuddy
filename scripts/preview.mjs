// Local preview of the panel with demo data and a stand-in kettu page API.
// For development only: node scripts/preview.mjs  →  http://127.0.0.1:4183
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const uiDir = join(root, 'sh.kettu', 'ui')
const port = Number(process.env.PORT || 4183)
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' }
const themes = JSON.parse(readFileSync(join(root, 'scripts', 'theme-tokens.json'), 'utf8'))
const demoModels = JSON.parse(readFileSync(join(root, 'scripts', 'demo-models.json'), 'utf8'))
const demoSelected = ['deepseek-v4.1-flash', 'kimi-k3.1-pro', 'minimax-m4']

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
const demoTaskList = {
  at: now,
  ttlMs: 15000,
  accounts: [
    {
      accountId: 'wb_demo1', accountName: '示例账号 · 演示团队', site: 'workbuddy', siteShort: '国内版', intl: false, at: now, ok: true, error: '', errorKind: '', stale: false, skipped: '',
      summary: { energy: 86, streakDays: 12, travel: { state: 'idle', dailyLimitReached: false }, claimable: 1, total: 5, open: 2, manual: 1 },
      campaigns: [{ code: 'campaign_starbucks_2026', label: '星巴克协作', available: true, count: 1 }],
      tasks: [
        { code: 'chat_5', title: '发起 5 次对话', category: 'growth', status: 'open', current: 2, target: 5, claimable: false, manual: false, runnable: true, rewardCredit: 100, hint: '' },
        { code: 'create_canvas', title: '创建设计任务', category: 'growth', status: 'claimable', current: 1, target: 1, claimable: true, manual: false, runnable: false, rewardCredit: 300, hint: '' },
        { code: 'expert_5', title: '使用专家助手', category: 'growth', status: 'claimed', current: 5, target: 5, claimable: false, manual: false, runnable: false, rewardCredit: 200, hint: '' },
        { code: 'Sequential_Tasks_1', title: '小程序对话', category: 'miniprogram', status: 'not_accepted', current: 0, target: 1, claimable: false, manual: false, runnable: true, mp: true, rewardCredit: 100, hint: '' },
        { code: 'wb_wechat_oa_subscribe_task', title: '关注官方公众号', category: 'growth', status: 'open', current: 0, target: 1, claimable: false, manual: true, manualReason: 'follow', runnable: false, rewardCredit: 100, hint: '需在微信关注公众号后自动计分' },
        { code: 'ai_chat', title: '与 AI 对话3次', category: 'campaign', campaign: 'campaign_starbucks_2026', campaignLabel: '星巴克协作', status: 'claimable', current: 3, target: 3, claimable: true, manual: false, runnable: false, mp: true, rewardCredit: 100, hint: '已达成，可领取' },
        { code: 'expert', title: '召唤专家并对话', category: 'campaign', campaign: 'campaign_starbucks_2026', campaignLabel: '星巴克协作', status: 'open', taskType: 'expert', current: 0, target: 1, claimable: false, manual: false, runnable: true, mp: true, rewardCredit: 100, hint: '执行时按活动要求上报对应客户端事件，达标后自动领奖' },
        { code: 'invite', title: '邀请好友', category: 'campaign', campaign: 'campaign_starbucks_2026', campaignLabel: '星巴克协作', status: 'open', taskType: 'invite', current: 0, target: 1, claimable: false, manual: true, manualReason: 'person', runnable: false, mp: true, rewardCredit: 0, hint: '邀请好友加入活动后自动计分，需本人邀请' },
      ],
    },
    {
      accountId: 'wb_demo2', accountName: 'Demo AI Account', site: 'workbuddy-ai', siteShort: '国际版', intl: true, at: now, ok: false, error: 'offline', errorKind: 'network', stale: true, skipped: '',
      summary: { energy: 12, streakDays: 3, claimable: 0, total: 1, open: 1, manual: 0 },
      campaigns: [],
      tasks: [{ code: 'activity', title: 'Daily activity', category: 'growth', status: 'open', current: 0, target: 1, claimable: false, manual: false, runnable: true, rewardCredit: 0, hint: '按 WorkBuddy AI 客户端里的实际使用计入' }],
    },
  ],
}
const demoUsage = {
  day: bjDay, total: 3.65, estimated: 0.5, count: 4, callsTotal: 9, tokensTotal: 52000, mediaCalls: 2, mediaCredits: 1.1,
  accounts: [
    { name: '示例账号 · 演示团队', site: 'workbuddy', siteShort: '国内版', intl: false, credits: 2.75, estimated: 0.5, calls: 6 },
    { name: '157****5332 · 演示账号', site: 'workbuddy', siteShort: '国内版', intl: false, credits: 0.65, estimated: 0, calls: 2 },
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
  version: '0.4.27',
  now,
  busy: false,
  liveLimit: 200,
  usage: demoUsage,
  mcp: { name: 'workbuddy-media', registered: true, error: '' },
  creditUsage: { day: bjDay, total: 3.65, estimated: 0.5, count: 4, byAccount: { '157****5332 · 演示账号': 1.9, '示例账号 · 演示团队': 1.5, 'Demo AI Account': 0.25 } },
  live: [
    { id: 'live-demo-6', startedAt: now - 8000, endedAt: now - 3200, durationMs: 4800, tPreparedMs: 240, tOpenMs: 760, tFirstByteMs: 1260, tEndMs: 4800, state: 'done', stage: 'complete', requestedModel: 'workbuddy:deepseek-v4.1-flash', model: 'deepseek-v4.1-flash', site: 'workbuddy', accountName: '157****5332 · 演示账号', uidTail: 'demo01', path: '/v1/cn/chat/completions', status: 200, messages: 24, tools: 12, stream: true, maxTokens: 8192, context: { system: 9800, tools: 5600, toolResults: 55300, conversation: 4300, total: 75000, estimated: true, messageCount: 24, toolCount: 12 }, usage: { prompt_tokens: 442394, completion_tokens: 536, total_tokens: 442930 }, credits: 0.4, creditSource: 'upstream', error: '' },
    { id: 'live-demo-3', startedAt: now - 1500, state: 'running', stage: 'response', requestedModel: 'workbuddy:glm-5.3-flash', model: 'glm-5.3-flash', site: 'workbuddy', accountName: '示例账号 · 演示团队', uidTail: 'a1b2c3', path: '/v1/cn/chat/completions', status: 200, messages: 8, tools: 3, stream: true, maxTokens: 4096, tPreparedMs: 180, tOpenMs: 640, tFirstByteMs: 1130, context: { system: 2100, tools: 1400, toolResults: 3200, conversation: 900, total: 7600, estimated: true, messageCount: 8, toolCount: 3 }, usage: {} },
    { id: 'live-demo-2', startedAt: now - 15000, endedAt: now - 12500, durationMs: 2500, tPreparedMs: 210, tOpenMs: 890, tFirstByteMs: 1120, tEndMs: 2500, state: 'done', stage: 'complete', requestedModel: 'glm-5.3', model: 'glm-5.3', site: 'workbuddy-ai', accountName: 'Demo AI Account', uidTail: 'd4e5f6', path: '/v1/intl/chat/completions', status: 200, messages: 4, tools: 1, stream: false, maxTokens: 2048, context: { system: 320, tools: 180, toolResults: 0, conversation: 640, total: 1140, estimated: true, messageCount: 4, toolCount: 1 }, usage: { prompt_tokens: 1280, completion_tokens: 320, total_tokens: 1600 }, credits: 0.25, creditSource: 'upstream' },
    { id: 'live-demo-1', startedAt: now - 25000, endedAt: now - 24500, durationMs: 500, tPreparedMs: 160, tOpenMs: 500, tEndMs: 500, state: 'failed', stage: 'open', requestedModel: 'glm-5.3-flash', model: 'glm-5.3-flash', site: 'workbuddy', accountName: '示例账号 · 演示团队', path: '/v1/chat/completions', status: 429, messages: 2, tools: 0, stream: true, error: 'Too many requests', context: { system: 120, tools: 0, toolResults: 0, conversation: 420, total: 540, estimated: true, messageCount: 2, toolCount: 0 }, usage: {} },
    { id: 'live-demo-error', startedAt: now - 35000, endedAt: now - 29000, durationMs: 6000, tPreparedMs: 230, tOpenMs: 1200, tFirstByteMs: 1950, tEndMs: 6000, state: 'failed', stage: 'response', requestedModel: 'deepseek-v4.1-flash', model: 'deepseek-v4.1-flash', site: 'workbuddy', accountName: '157****5332 · 演示账号', path: '/v1/cn/chat/completions', status: 200, messages: 8, tools: 2, stream: true, maxTokens: 4096, context: { system: 1600, tools: 900, toolResults: 8400, conversation: 1300, total: 12200, estimated: true, messageCount: 8, toolCount: 2 }, error: 'response: WorkBuddy 回答未完成（upstream EOF） · Incomplete upstream response before completion marker', usage: { prompt_tokens: 12000, completion_tokens: 150 } },
    { id: 'live-demo-expired', startedAt: now - 45000, endedAt: now - 44800, durationMs: 200, tPreparedMs: 200, tEndMs: 200, state: 'failed', stage: 'open', requestedModel: 'glm-5.3', model: 'glm-5.3', site: 'workbuddy-ai', accountName: 'Demo AI Account', path: '/v1/intl/chat/completions', status: 401, messages: 1, tools: 0, stream: false, error: 'Sign-in expired; please sign in again', usage: {} },
  ],
  accounts: [
    {
      id: 'wb_demo1', site: 'workbuddy', siteName: 'WorkBuddy 国内版', siteShort: '国内版', intl: false,
      identity: 'desktop', identityRisk: false, routingEnabled: true,
      name: '示例账号 · 演示团队', uidTail: 'a1b2c3', enterprise: true, enterpriseName: '演示团队', userAgent: 'WorkBuddy/5.13.2 WorkBuddy/5.13.2 CLI/2.185.0',
      expired: false, expiredReason: '', expiresAt: now + 20 * 86400000, hasRefresh: true,
      credits: { total: 128.5, soonest: now + 4 * 86400000, at: now }, checkin: { day: bjDay, outcome: 'claimed', credit: 100, streak: 12, at: now },
      streak: { days: 12, nextTier: '14d', remaining: 2, makeup: 1, active: true, at: now }, lastError: '', lastErrorAt: 0, tasksAt: now,
      modelLimits: [{
        model: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash', aliases: ['deepseek-v4.1-flash-sg'],
        quota: 200000000, used: 86800574, calls: 152, percent: 43.4, estimated: true, quotaSource: 'estimated', usedSource: 'local',
        spanMs: 86400000, windowStart: Math.floor((now + 8 * 3600000) / 86400000) * 86400000 - 8 * 3600000,
        resetAt: Math.floor((now + 8 * 3600000) / 86400000) * 86400000 - 8 * 3600000 + 86400000,
        resetSource: 'window', reservePercent: 5, reserveAt: 190000000, blocked: false, blockReason: '', upstreamLimited: false,
      }],
    },
    {
      id: 'wb_demo2', site: 'workbuddy-ai', siteName: 'WorkBuddy AI 国际版', siteShort: '国际版', intl: true,
      identity: 'vscode', identityRisk: false, routingEnabled: false,
      name: 'Demo AI Account', uidTail: 'd4e5f6', enterprise: false, enterpriseName: '', userAgent: 'VSCode/1.151.1 CodeBuddy/4.12.44272834',
      expired: false, expiredReason: '', expiresAt: now + 5 * 86400000, hasRefresh: true,
      credits: { total: 42, soonest: 0, at: now }, checkin: null,
      streak: { days: 3, nextTier: '14d', remaining: 11, makeup: 0, active: false, at: now }, lastError: '', lastErrorAt: 0, tasksAt: now,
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
      identity: 'cli', identityRisk: true, routingEnabled: true,
      name: '旧账号', uidTail: '998877', enterprise: false, enterpriseName: '',
      expired: true, expiredReason: '续期令牌被 WorkBuddy 拒绝', expiresAt: now - 2 * 86400000, hasRefresh: true,
      credits: null, checkin: null, streak: null, lastError: 'WorkBuddy 拒绝了续期令牌，请重新登录：旧账号', lastErrorAt: now - 3600000, tasksAt: 0,
    },
  ],
  logins: [],
  job: {
    id: 'job_demo', kind: 'tasks', action: 'all', task: '', state: 'done', startedAt: now - 3600000, finishedAt: now - 3540000,
    message: '执行全部任务：1 个成功。示例账号 · 演示团队：连登活跃：连续 12 天；成长任务：检查 9 项，领奖 2 项；活动任务：领奖 1 项 +100 积分，1 项需本人完成；猫猫旅行：traveling；连登福利：连续 12 天，抽奖 1 次',
    progress: { done: 2, total: 2 },
    results: [
      { accountId: 'wb_demo1', accountName: '示例账号 · 演示团队', siteShort: '国内版', ok: true, text: '连登活跃：连续 12 天；成长任务：检查 9 项，领奖 2 项；猫猫旅行：traveling；连登福利：连续 12 天，抽奖 1 次', at: now - 3540000 },
      { accountId: 'wb_demo2', accountName: 'Demo AI Account', siteShort: '国际版', ok: false, text: '部分失败：连登活跃：连续 3 天；成长任务：检查 0 项，领奖 0 项', at: now - 3530000 },
    ],
  },
  log: [
    { at: now - 3600000, level: 'ok', accountId: 'wb_demo1', accountName: '示例账号 · 演示团队', text: '签到成功，+100 积分，连续 12 天' },
    { at: now - 3540000, level: 'info', accountId: 'wb_demo1', accountName: '示例账号 · 演示团队', text: '猫猫已出发：咖啡馆' },
    { at: now - 36000000, level: 'error', accountId: 'wb_demo3', accountName: '旧账号', text: 'WorkBuddy 拒绝了续期令牌，请重新登录' },
  ],
  relay: { origin: 'http://127.0.0.1:57675', defaultOrigin: 'http://127.0.0.1:57675' },
  access: { running: true, enabled: false, hasKey: true, keyTail: 'demo', port: 57675, loopbackOrigin: 'http://127.0.0.1:57675', lanIp: '', lanOrigin: '', listenerName: 'WorkBuddy models' },
  forward: { running: true, address: 'http://127.0.0.1:57675', port: 57675, defaultOrigin: 'http://127.0.0.1:57675', stats: { started: 12, finished: 12, failed: 0, reports: 12, lastAt: now, lastAccount: '示例账号', lastModel: 'glm-5.3', lastError: '' } },
  providers: {
    workbuddy: { site: 'workbuddy', name: 'WorkBuddy (国内版)', id: 'cn', baseUrl: 'https://copilot.tencent.com/v2', enabled: true, registered: true, viaRelay: true, placeholder: '', hasAccounts: true, models: demoSelected.length, available: demoModels, media: demoMedia, services: demoServices, selected: demoSelected, source: 'catalog', updatedAt: now - 7200000, availableAt: now - 7200000, catalogAt: now - 7200000, catalogAttemptAt: now - 7200000, catalogError: '', catalogStale: false, catalogTtlMinutes: 60, lastError: '', needsRelayOrigin: false, keyOnly: false },
    'workbuddy-ai': { site: 'workbuddy-ai', name: 'WorkBuddy AI (国际版)', id: 'ai', baseUrl: 'https://www.workbuddy.ai/v2', enabled: true, registered: true, viaRelay: true, placeholder: 'login', hasAccounts: false, models: 0, available: [], media: [], services: demoServices, selected: null, source: '', updatedAt: now - 7200000, availableAt: 0, catalogAt: 0, catalogAttemptAt: 0, catalogError: '', catalogStale: false, catalogTtlMinutes: 60, lastError: '', needsRelayOrigin: false, keyOnly: false },
  },
  taskList: demoTaskList,
  mediaTasks: [],
  settings: { autoCheckin: true, checkinTime: '09:05', checkinTimes: ['09:05'], autoTasks: false, taskTimes: '09:15,21:15', taskTimesList: ['09:15', '21:15'], skillShare: false, buddyAuto: false, notify: true, registerProviders: true, statusbarPin: true, liveLimit: 200, mediaCatalog: true },
  schedule: { nextCheckin: { at: now + 18 * 3600000, clock: '09:05' }, nextTasks: null },
  actions: [],
  sites: [],
}

// Synthetic route/cache examples, never a real account request.
snapshot.settings.routing = { mode: 'smart', accounts: { wb_demo2: { enabled: false, order: 0, weight: 1, models: {} } }, manual: {} }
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
  ['12', 'deepseek-v4.1-flash', '157****5332 · 演示账号', 'workbuddy', 0.3, 26000, 1100],
  ['12', 'minimax-m4', '示例账号 · 演示团队', 'workbuddy', 0.2, 12000, 1500],
  ['12', 'glm-5.3', '示例账号 · 演示团队', 'workbuddy', 0.2, 7000, 500],
]
earlier.filter(([h]) => Number(h) < bjHourNow).forEach(([h, model, accountName, site, credits, prompt, completion], i) => {
  const startedAt = bjDayStart + Number(h) * 3600000 + (5 + i * 4) * 60000
  snapshot.live.push({ id: 'live-demo-h' + i, startedAt, endedAt: startedAt + 2600 + i * 400, durationMs: 2600 + i * 400, tPreparedMs: 180, tOpenMs: 700, tFirstByteMs: 1150, tEndMs: 2600 + i * 400, state: i === 4 ? 'failed' : 'done', stage: i === 4 ? 'open' : 'complete', requestedModel: 'workbuddy:' + model, model, site, accountName, uidTail: 'd0e001', path: '/v1/chat/completions', status: i === 4 ? 429 : 200, messages: 6 + i, tools: 2, stream: true, error: i === 4 ? 'Too many requests' : '', usage: i === 4 ? {} : { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion }, credits: i === 4 ? undefined : credits, creditSource: i === 4 ? undefined : 'upstream' })
})
snapshot.live.sort((a, b) => b.startedAt - a.startedAt)

const stub = `
<script>
(() => {
  const snapshot = ${JSON.stringify(snapshot)};
  const THEMES = ${JSON.stringify(themes)};
  const params = new URLSearchParams(location.search);
  const mode = params.get('theme') === 'dark' ? 'dark' : 'light';
  const locale = params.get('lang') === 'en' ? 'en' : 'zh-CN';
  document.documentElement.dataset.theme = mode;
  document.documentElement.lang = locale;
  for (const [k, v] of Object.entries(THEMES[mode])) document.documentElement.style.setProperty(k, v);
  if (params.get('confirm') === '0') {
    for (const p of Object.values(snapshot.providers)) { p.registered = false; p.needsRelayOrigin = true; p.placeholder = ''; p.models = 0; p.source = ''; }
  }
  if (params.get('pending') === '1') {
    snapshot.logins = [{ id: 'lg_demo', site: 'workbuddy', siteName: 'WorkBuddy 国内版', url: 'https://copilot.tencent.com/login?state=demo', createdAt: Date.now(), expiresAt: Date.now() + 300000 }];
  }
  const listeners = [];
  // Same shape as the script's usage.poll (src/70-panel.js wbSidebarUsage).
  function usageMessage() {
    const round = (n) => Math.round((Number(n) || 0) * 1e6) / 1e6;
    const day = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
    const credit = snapshot.creditUsage && snapshot.creditUsage.day === day ? snapshot.creditUsage : { day, total: 0, estimated: 0, count: 0, byAccount: {} };
    const rows = snapshot.live || [];
    const accounts = (snapshot.accounts || []).map((a) => ({ id: a.id, name: a.name, site: a.site, siteShort: a.siteShort, intl: a.intl, expired: a.expired, routingEnabled: a.routingEnabled !== false }));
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
    view: location.pathname.indexOf('live-usage') >= 0 ? 'live-usage' : 'panel', params: {}, locale, theme: { mode, tokens: THEMES[mode] },
    onLocale(fn) { return () => {} },
    onTheme(fn) { return () => {} },
    postMessage(message) {
      window.__sent = window.__sent || [];
      window.__sent.push(message);
      // Match the real page IPC: the panel must not share mutable host objects.
      const emit = (msg) => { const copy = JSON.parse(JSON.stringify(msg)); setTimeout(() => listeners.forEach((fn) => fn(copy)), 60); };
      if (message.type === 'hello' || message.type === 'snapshot') {
        emit({ type: 'snapshot', data: snapshot });
        const tab = params.get('tab');
        if (tab) setTimeout(() => { const btn = document.querySelector('[data-tab="' + tab + '"]'); if (btn) btn.click() }, 160);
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
          emit({ type: 'live', rows: snapshot.live, creditUsage: snapshot.creditUsage, usage: snapshot.usage, liveLimit: n });
        }
      }
      else if (message.type === 'provider.refresh') {
        emit({ type: 'toast', tone: 'ok', message: '模型目录已刷新（预览）' });
        emit({ type: 'snapshot', data: snapshot });
      }
      else if (message.type === 'account.import') {
        emit({ type: 'toast', tone: 'ok', message: '已导入 1 个账号（预览）' });
        emit({ type: 'snapshot', data: snapshot });
      }
      else if (message.type === 'tasks.list') {
        emit({ type: 'tasklist', data: snapshot.taskList });
      }
      else if (message.type === 'key.add') {
        snapshot.accounts.push({ id: 'wb_keydemo', site: message.site || 'workbuddy', siteName: message.site === 'workbuddy-ai' ? 'WorkBuddy AI 国际版' : 'WorkBuddy 国内版', siteShort: message.site === 'workbuddy-ai' ? '国际版' : '国内版', intl: message.site === 'workbuddy-ai', identity: 'desktop', identityRisk: false, routingEnabled: true, isKey: true, keyTail: String(message.key || '').slice(-4), name: '演示 API Key 账号', uidTail: 'key', enterprise: false, enterpriseName: '', expired: false, expiredReason: '', expiresAt: 0, hasRefresh: false, credits: null, checkin: null, streak: null, lastError: '', lastErrorAt: 0, tasksAt: 0 });
        emit({ type: 'toast', tone: 'ok', message: '已添加 API Key 账号（预览）' });
        emit({ type: 'snapshot', data: snapshot });
      }
      else if (message.type === 'usage.poll') {
        if (params.get('empty') === '1') { snapshot.live = []; snapshot.creditUsage = { day: new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10), total: 0, estimated: 0, count: 0, byAccount: {} }; }
        emit(usageMessage());
      }
      else if (message.type === 'account.identity') {
        const account = snapshot.accounts.find((a) => a.id === message.id);
        if (account) { account.identity = message.identity; account.identityRisk = !account.intl && message.identity === 'cli'; }
        emit({ type: 'snapshot', data: snapshot });
      }
      else if (message.type === 'account.toggle') {
        const account = snapshot.accounts.find((a) => a.id === message.id);
        const on = message.enabled === true;
        if (account) account.routingEnabled = on;
        snapshot.settings.routing.accounts = snapshot.settings.routing.accounts || {};
        snapshot.settings.routing.accounts[message.id] = Object.assign({ order: 0, weight: 1, models: {} }, snapshot.settings.routing.accounts[message.id] || {}, { enabled: on });
        emit({ type: 'snapshot', data: snapshot });
      }
      else if (message.type === 'login.start') {
        const login = { id: 'lg_demo', site: message.site, siteName: message.site === 'workbuddy' ? 'WorkBuddy 国内版' : 'WorkBuddy AI 国际版', url: 'https://copilot.tencent.com/login?state=demo', createdAt: Date.now(), expiresAt: Date.now() + 300000 };
        snapshot.logins = [login];
        emit({ type: 'login.started', login, opened: true });
        emit({ type: 'snapshot', data: snapshot });
      } else if (message.type === 'login.poll') {
        emit({ type: 'login.pending', id: message.id });
      } else if (message.type === 'login.cancel') {
        snapshot.logins = []; emit({ type: 'snapshot', data: snapshot });
      } else if (message.type === 'checkin.run' || message.type === 'tasks.run' || message.type === 'refresh.run') {
        const job = Object.assign({}, snapshot.job, { id: 'job_run', state: 'running', progress: { done: 0, total: 2 }, results: [], action: message.action || '', kind: message.type === 'checkin.run' ? 'checkin' : message.type === 'refresh.run' ? 'refresh' : 'tasks', message: '' });
        snapshot.job = job; snapshot.busy = true;
        emit({ type: 'job', job });
        setTimeout(() => { job.progress = { done: 1, total: 2 }; emit({ type: 'job', job }); }, 400);
        setTimeout(() => { job.state = 'done'; job.progress = { done: 2, total: 2 }; job.finishedAt = Date.now(); job.message = '签到：2 个成功。示例账号：签到成功，+100 积分；Demo AI Account：今日已签到'; job.results = [{ accountId: 'wb_demo1', accountName: '示例账号 · 演示团队', siteShort: '国内版', ok: true, text: '签到成功，+100 积分' }, { accountId: 'wb_demo2', accountName: 'Demo AI Account', siteShort: '国际版', ok: true, text: '今日已签到' }]; snapshot.busy = false; emit({ type: 'job', job }); emit({ type: 'snapshot', data: snapshot }); }, 1100);
      } else if (message.type === 'provider.sync') {
        emit({ type: 'toast', tone: 'ok', message: '已重新同步模型供应商与模型目录' });
        emit({ type: 'snapshot', data: snapshot });
      } else if (message.type === 'access.get' || message.type === 'access.save' || message.type === 'access.regenerate') {
        if (message.type === 'access.save' && typeof message.lan === 'boolean') { snapshot.access.enabled = message.lan; snapshot.settings.accessLan = message.lan; }
        if (message.type === 'access.save' && typeof message.lanIp === 'string') { snapshot.access.lanIp = message.lanIp; snapshot.access.lanOrigin = message.lanIp ? 'http://' + message.lanIp + ':57675' : ''; emit({ type: 'toast', tone: 'ok', message: message.lanIp ? '已保存本机局域网 IP' : '已清除本机局域网 IP' }); }
        if (message.type === 'access.save' && typeof message.key === 'string' && /^[A-Za-z0-9._-]{8,64}$/.test(message.key)) { snapshot.access.keyTail = message.key.slice(-4); emit({ type: 'toast', tone: 'ok', message: '设置已保存' }); }
        if (message.type === 'access.regenerate') { snapshot.access.keyTail = '9f3a'; emit({ type: 'toast', tone: 'ok', message: '已重新生成密钥，旧密钥已失效' }); }
        const key = 'wk-' + 'demo0key0demo0key0demo0key0demo';
        const root = 'http://127.0.0.1:57675/secret-relay-token';
        const lanIp = snapshot.access.lanIp || '';
        const lanRoot = lanIp ? 'http://' + lanIp + ':57675/secret-relay-token' : '';
        const eps = (r) => [
          { id: 'chat', method: 'POST', path: '/workbuddy/v1/chat/completions', url: r ? r + '/workbuddy/v1/chat/completions' : '', zh: '聊天（OpenAI 兼容）', en: 'Chat (OpenAI compatible)' },
          { id: 'models', method: 'GET', path: '/workbuddy/v1/models', url: r ? r + '/workbuddy/v1/models' : '', zh: '模型列表（聊天 + 媒体 / 语音 / 嵌入）', en: 'Model list (chat + media / speech / embedding)' },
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
        emit({ type: 'access', data: { running: true, enabled: snapshot.access.enabled, hasKey: true, keyTail: snapshot.access.keyTail, key: key, keyValid: true, port: 57675, loopbackOrigin: 'http://127.0.0.1:57675', lanIp: lanIp, lanOrigin: lanIp ? 'http://' + lanIp + ':57675' : '', base: { loopback: root + '/workbuddy/v1', lan: lanRoot ? lanRoot + '/workbuddy/v1' : '' }, authHeader: 'Authorization: Bearer ' + key, endpoints: { loopback: eps(root), lan: eps(lanRoot) }, keyPath: '/u/' + key + '/v1', prefix: '/workbuddy' } });
        emit({ type: 'snapshot', data: snapshot });
      } else if (message.type === 'access.copy') {
        emit({ type: 'toast', tone: 'ok', message: '已复制到剪贴板' });
      } else if (message.type === 'prefs.save') {
        Object.assign(snapshot.settings, message.prefs || {});
        emit({ type: 'toast', tone: 'ok', message: '设置已保存' });
        emit({ type: 'snapshot', data: snapshot });
      } else if (message.type === 'statusbar.pin') {
        snapshot.settings.statusbarPin = message.enabled === true;
        emit({ type: 'snapshot', data: snapshot });
      } else if (message.type === 'routing.save') {
        snapshot.settings.routing = JSON.parse(JSON.stringify(message.routing));
        for (const a of snapshot.accounts) {
          const opt = snapshot.settings.routing.accounts && snapshot.settings.routing.accounts[a.id];
          a.routingEnabled = !opt || opt.enabled !== false;
        }
        emit({ type: 'snapshot', data: snapshot });
      } else if (message.type === 'models.save') {
        const p = snapshot.providers[message.site];
        if (p) {
          p.selected = Array.isArray(message.ids) ? message.ids : null;
          if (p.selected !== null && p.selected.length === 0) { p.placeholder = 'no-model'; p.models = 0; }
          else { p.placeholder = ''; p.models = p.selected === null ? p.available.length : p.selected.length; p.registered = true; }
        }
        emit({ type: 'toast', tone: 'ok', message: '模型选择已保存' });
        emit({ type: 'snapshot', data: snapshot });
      } else if (message.type === 'log.clear') {
        snapshot.log = []; emit({ type: 'snapshot', data: snapshot });
      } else if (message.type === 'account.remove' || message.type === 'account.refresh' || message.type === 'login.open') {
        emit({ type: 'snapshot', data: snapshot });
      }
    },
    onMessage(fn) { listeners.push(fn); return () => {}; },
  };
})();
</script>
`

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost')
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
    if (path === '/panel.html' || path === '/live-usage.html') body = body.replace('<body>', '<body>' + stub)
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
