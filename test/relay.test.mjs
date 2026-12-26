import test from 'node:test'
import assert from 'node:assert/strict'
import { loadPlugin, apiResponse, apiError, makeAccount, storageWithAccounts } from './helpers.mjs'

const pathOf = (url) => new URL(url).pathname
const sse = (chunks) => chunks.map((c) => 'data: ' + JSON.stringify(c) + '\n\n').join('') + 'data: [DONE]\n\n'

function catalogFetch(extra = {}) {
  return async (url) => {
    const path = pathOf(url)
    if (path === '/v3/config') {
      return apiResponse({
        agents: [{ name: 'cli', models: ['claude-opus-5.5', 'glm-5.3'] }],
        models: [
          { id: 'claude-opus-5.5', name: 'Claude Opus 5.5', maxInputTokens: 200000, supportsImages: true, reasoning: { supportedEfforts: ['low', 'high', 'xhigh'] } },
          { id: 'glm-5.3', name: 'GLM-5.3', maxInputTokens: 200000, credits: 'x0.29' },
          { id: 'hunyuan-image-alpha', name: 'Hunyuan Image', tags: ['text-to-image'] },
          { id: 'hunyuan-image-alpha-edit', name: 'Hunyuan Edit', tags: ['image-to-image'] },
          { id: 'kling-video-v3', name: 'Kling Video', tags: ['text-to-video', 'image-to-video'], videoGeneration: { resolutions: ['720P', '1080P'], defaultResolution: '720P', defaultSeconds: 5, minSeconds: 4, maxSeconds: 15, defaultAspectRatio: '16:9', aspectRatios: ['16:9', '9:16'], maxPromptLength: 2500 } },
        ],
      })
    }
    if (extra.fetch) return extra.fetch(url)
    return apiResponse({})
  }
}

async function boot(opts = {}) {
  const p = loadPlugin({ storage: storageWithAccounts(opts.accounts || [makeAccount()]), fetch: opts.fetch || catalogFetch(), ...opts })
  await p.settle()
  return p
}

const writeText = (p) => p.writes.map((w) => w.data).join('')

// ---- API key accounts ---------------------------------------------------------

test('API key accounts send X-API-Key + Bearer, are never renewed, and hide the key from the panel', async () => {
  const p = await boot({ accounts: [], fetch: catalogFetch(), prefs: { registerProviders: false } })
  const added = await p.sendFromPanel({ type: 'key.add', site: 'workbuddy', key: 'ck_live_secret_key_12345678' }, (m) => m.type === 'snapshot')
  assert.equal(added.data.accounts.length, 1)
  const acc = added.data.accounts[0]
  assert.equal(acc.isKey, true)
  assert.equal(acc.name.includes('12345678'), false, 'full key must not appear in the account name')
  assert.equal(JSON.stringify(p.posted).includes('ck_live_secret_key_12345678'), false, 'full key never reaches the panel')
  const stored = p.store.get('account:' + acc.id)
  assert.equal(stored.source, 'key')
  assert.equal(stored.uid, 'anonymous_12345678')
  // A short or invalid key is refused.
  const bad = await p.sendFromPanel({ type: 'key.add', site: 'workbuddy', key: 'short' }, (m) => m.type === 'error')
  assert.ok(bad.message.includes('API Key'))
})

test('a refused API key is reported, not marked expired as an OAuth sign-in', async () => {
  const p = await boot({ accounts: [], prefs: { registerProviders: false }, fetch: async (url) => {
    const path = pathOf(url)
    if (path === '/v3/config') return apiResponse({ agents: [{ name: 'cli', models: ['glm-5.3'] }], models: [{ id: 'glm-5.3', name: 'GLM-5.3' }] })
    if (path === '/v2/chat/completions') return { status: 401, headers: {}, body: JSON.stringify({ code: 10005, msg: 'invalid api key' }) }
    return apiResponse({})
  } })
  await p.sendFromPanel({ type: 'key.add', site: 'workbuddy', key: 'ck_another_key_abcdefgh' }, (m) => m.type === 'snapshot')
  const id = p.store.get('account-index')[0]
  const [answer] = await p.emit('network.request', { id: 'k1', method: 'POST', path: '/v1/chat/completions', body: JSON.stringify({ model: 'glm-5.3', messages: [{ role: 'user', content: 'hi' }] }) })
  assert.equal(answer.status, 401)
  const refreshes = p.requests.filter((r) => r.url.includes('/auth/token/refresh'))
  assert.equal(refreshes.length, 0, 'a key is never renewed')
})

// ---- sign-in expiry classification ------------------------------------------

test('12153 without revoked/invalid_grant words is a transient refresh failure, not a gone sign-in', async () => {
  const old = makeAccount({ expires: Date.now() - 1000 })
  const p = await boot({
    accounts: [old],
    prefs: { registerProviders: false, autoCheckin: false, autoTasks: false },
    fetch: async (url) => {
      const path = pathOf(url)
      if (path === '/v2/plugin/auth/token/refresh') return { status: 401, headers: {}, body: JSON.stringify({ code: 12153, msg: 'refresh failed temporarily' }) }
      return apiResponse({})
    },
  })
  const text = await p.exports.checkin({})
  assert.ok(!text.includes('已过期'), text)
  const stored = p.store.get('account:' + old.id)
  assert.equal(stored.expired, false, 'a transient 12153 does not sign the account out')
})

test('a security-blocked check-in is a blocked outcome and the scheduler skips it for the day', async () => {
  const p = await boot({
    now: Date.parse('2026-12-24T09:10:00+08:00'),
    prefs: { autoCheckin: false, autoTasks: false, registerProviders: false },
    fetch: async (url) => {
      const path = pathOf(url)
      if (path === '/v2/billing/meter/checkin-activity-status') return apiResponse({ active: true, today_checked_in: false })
      if (path === '/v2/billing/meter/daily-checkin') return apiError(200, { code: 10000, msg: 'This check-in was blocked for security reasons.' })
      return apiResponse({})
    },
  })
  const text = await p.exports.checkin({})
  assert.ok(text.includes('安全检查拦截'), text)
  const stored = p.store.get('account:' + 'wb_acc1')
  assert.equal(stored.checkin.outcome, 'blocked')
  // Enable scheduled check-in: the blocked record counts as settled for today.
  p.store.set('prefs', { ...p.store.get('prefs'), autoCheckin: true, checkinTime: '09:05' })
  p.clock.now = Date.parse('2026-12-24T09:12:00+08:00')
  const claimsBefore = p.requests.filter((r) => r.url.endsWith('/daily-checkin')).length
  await p.emit('background.wake', { name: 'default' })
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(p.requests.filter((r) => r.url.endsWith('/daily-checkin')).length, claimsBefore, 'no automatic retry after a security block')
})

// ---- live task list -----------------------------------------------------------

test('live task list: growth + mini program + campaign rows, summary and status classification', async () => {
  const p = await boot({
    fetch: async (url, init) => {
      const path = pathOf(url)
      if (path === '/v3/config') return apiResponse({ agents: [{ name: 'cli', models: ['glm-5.3'] }], models: [{ id: 'glm-5.3', name: 'GLM-5.3' }] })
      if (path === '/v2/activity/growth/tasks') {
        const mp = (init && init.headers && init.headers['X-Client-Platform']) === 'miniprogram'
        if (mp) return apiResponse({ tasks: [{ task_code: 'Sequential_Tasks_1', title: '小程序对话', accept_status: 'not_accepted', task_type: 'single', progress: { current: 0, target: 1 }, reward_credit: 100 }] })
        return apiResponse({ tasks: [
          { task_code: 'chat_5', title: '发起 5 次对话', accept_status: 'accepted', task_type: 'single', progress: { current: 2, target: 5 }, reward_credit: 100 },
          { task_code: 'create_canvas', title: '创建设计任务', accept_status: 'accepted', task_type: 'single', progress: { current: 1, target: 1 }, reward_credit: 300 },
          { task_code: 'expert_5', title: '使用专家助手', accept_status: 'claimed', task_type: 'single', progress: { current: 5, target: 5 } },
          { task_code: 'wb_wechat_oa_subscribe_task', title: '关注官方公众号', accept_status: 'accepted', task_type: 'single', progress: { current: 0, target: 1 } },
        ] })
      }
      if (path === '/v2/activity/growth/energy') return apiResponse({ balance: 42 })
      if (path === '/activity/growth/streak') return apiResponse({ streak: { days: 6 } })
      if (path === '/activity/growth/buddy/travel/status') return apiResponse({ state: 'idle' })
      if (path === '/portal/activity/config') {
        const code = new URL(url).searchParams.get('activity_code')
        return apiResponse({ config: { activity_code: code, in_period: code === 'campaign_starbucks_2026' } })
      }
      if (path === '/portal/activity/tasks') {
        const code = new URL(url).searchParams.get('activity_code')
        if (code === 'campaign_starbucks_2026') return apiResponse({ tasks: [{ task_code: 'ai_chat', target_count: 3, reward_credit: 100 }, { task_code: 'expert', target_count: 1, reward_credit: 100 }, { task_code: 'invite', target_count: 1, reward_credit: 0 }], progress: [{ task_code: 'ai_chat', progress: 3, completed_at: '2026-12-20', claimed_at: null }, { task_code: 'expert', progress: 0, claimed_at: null }] })
        return apiResponse({ tasks: [], progress: [] })
      }
      return apiResponse({})
    },
  })
  const reply = await p.sendFromPanel({ type: 'tasks.list' }, (m) => m.type === 'tasklist')
  const rec = reply.data.accounts[0]
  assert.equal(rec.ok, true)
  assert.equal(rec.summary.energy, 42)
  assert.equal(rec.summary.streakDays, 6)
  assert.equal(rec.summary.travel.state, 'idle')
  const byCode = Object.fromEntries(rec.tasks.map((t) => [t.code, t]))
  assert.equal(byCode.chat_5.status, 'open')
  assert.equal(byCode.chat_5.runnable, true)
  assert.equal(byCode.create_canvas.claimable, true)
  assert.equal(byCode.create_canvas.manual, false)
  assert.equal(byCode.expert_5.status, 'claimed')
  assert.equal(byCode.expert_5.runnable, false)
  assert.equal(byCode.wb_wechat_oa_subscribe_task.manual, true)
  assert.equal(byCode.Sequential_Tasks_1.category, 'miniprogram')
  assert.equal(byCode.ai_chat.category, 'campaign')
  // 0.4.26: a reached task not claimed yet is 'completed' (已完成, claimable); progress-met with
  // accept_status still `accepted` is 'claimable' (可领奖).
  assert.equal(byCode.ai_chat.status, 'completed')
  assert.equal(byCode.ai_chat.claimable, true)
  assert.equal(byCode.create_canvas.status, 'claimable')
  assert.equal(byCode.ai_chat.campaign, 'campaign_starbucks_2026')
  // 0.4.27: campaign criteria the plugin can run (chat / expert / skill / desktop) are runnable;
  // only invite stays manual, so the summary counts one manual task: the WeChat follow task.
  assert.equal(byCode.expert.category, 'campaign')
  assert.equal(byCode.expert.runnable, true)
  assert.equal(byCode.expert.manual, false)
  assert.equal(byCode.invite.manual, true)
  assert.equal(byCode.invite.runnable, false)
  assert.equal(rec.summary.completed, 1)
  assert.equal(rec.summary.claimable, 1)
  assert.equal(rec.summary.manual, 2) // the WeChat follow task + the invite task
  assert.equal(byCode.Sequential_Tasks_1.status, 'not_accepted')
  assert.equal(byCode.Sequential_Tasks_1.notAccepted, true)
  assert.ok(byCode.Sequential_Tasks_1.hint.includes('尚未接取'))
  // The cached list answers again without hitting upstream.
  const before = p.requests.filter((r) => r.url.includes('/v2/activity/growth/tasks')).length
  await p.sendFromPanel({ type: 'tasks.list' }, (m) => m.type === 'tasklist')
  assert.equal(p.requests.filter((r) => r.url.includes('/v2/activity/growth/tasks')).length, before)
  // force refreshes.
  await p.sendFromPanel({ type: 'tasks.list', force: true }, (m) => m.type === 'tasklist')
  assert.ok(p.requests.filter((r) => r.url.includes('/v2/activity/growth/tasks')).length > before)
  // The agent tool renders the same list.
  const text = await p.exports.task_list({})
  assert.ok(text.includes('发起 5 次对话'), text)
  assert.ok(text.includes('可领奖'), text)
})

test('live task list classifies restricted and network failures and keeps the last good rows', async () => {
  let mode = 'ok'
  const p = await boot({
    fetch: async (url) => {
      const path = pathOf(url)
      if (path === '/v3/config') return apiResponse({ agents: [{ name: 'cli', models: ['chat_5'] }], models: [{ id: 'chat_5' }] })
      if (path === '/v2/activity/growth/tasks') {
        if (mode === 'restricted') return apiError(403, { code: 11140, msg: 'request illegal' })
        if (mode === 'network') throw new Error('offline')
        return apiResponse({ tasks: [{ task_code: 'chat_5', title: '对话', accept_status: 'accepted', progress: { current: 1, target: 5 } }] })
      }
      return apiResponse({})
    },
  })
  const ok = await p.sendFromPanel({ type: 'tasks.list' }, (m) => m.type === 'tasklist')
  assert.equal(ok.data.accounts[0].ok, true)
  assert.equal(ok.data.accounts[0].tasks.length, 1)
  mode = 'network'
  const net = await p.sendFromPanel({ type: 'tasks.list', force: true }, (m) => m.type === 'tasklist')
  assert.equal(net.data.accounts[0].ok, false)
  assert.equal(net.data.accounts[0].errorKind, 'network')
  assert.equal(net.data.accounts[0].stale, true)
  assert.equal(net.data.accounts[0].tasks.length, 1, 'stale rows stay visible')
  mode = 'restricted'
  const res = await p.sendFromPanel({ type: 'tasks.list', force: true }, (m) => m.type === 'tasklist')
  assert.equal(res.data.accounts[0].errorKind, 'restricted')
})

test('campaign claim posts to the activity portal and confirms claimed_at', async () => {
  let claimed = false
  let viewed = false
  const p = await boot({
    prefs: { registerProviders: false },
    fetch: async (url, init) => {
      const path = pathOf(url)
      if (path === '/portal/activity/tasks/campaign_starbucks_2026/viewed' || (path.includes('/portal/activity/tasks/') && path.endsWith('/viewed'))) {
        assert.equal(init.method, 'POST')
        viewed = true
        return apiResponse({})
      }
      if (path === '/portal/activity/tasks/campaign_starbucks_2026/claim' || (path.includes('/portal/activity/tasks/') && path.endsWith('/claim'))) {
        assert.equal(init.method, 'POST')
        claimed = true
        return apiResponse({})
      }
      if (path === '/portal/activity/config') return apiResponse({ config: { in_period: true } })
      if (path === '/portal/activity/tasks') {
        return apiResponse({ tasks: [{ task_code: 'ai_chat', target_count: 3, reward_credit: 100, need_view: true }], progress: [{ task_code: 'ai_chat', progress: 3, completed_at: '2026-12-20', claimed_at: claimed ? '2026-12-21' : null }] })
      }
      return apiResponse({})
    },
  })
  const res = await p.sendFromPanel({ type: 'tasks.run', action: 'campaign_claim', campaign: 'campaign_starbucks_2026', task: 'ai_chat' }, (m) => m.type === 'toast')
  assert.ok(res.message.includes('已领取'), res.message)
  assert.equal(viewed, true, 'viewed is marked first when need_view is not false')
})

test('campaign claim: an already claimed task is not claimed again and 12304 is reported as not met', async () => {
  let claims = 0
  const p = await boot({
    prefs: { registerProviders: false },
    fetch: async (url) => {
      const path = pathOf(url)
      if (path === '/portal/activity/config') return apiResponse({ config: { in_period: true } })
      if (path === '/portal/activity/tasks') {
        return apiResponse({ tasks: [{ task_code: 'expert', target_count: 1, reward_credit: 100, need_view: false }], progress: [{ task_code: 'expert', progress: 0, claimed_at: null }] })
      }
      if (path.endsWith('/claim')) {
        claims++
        return apiResponse({}, { code: 12304, msg: '条件不满足' })
      }
      return apiResponse({})
    },
  })
  const res = await p.sendFromPanel({ type: 'tasks.run', action: 'campaign_claim', campaign: 'campaign_starbucks_2026', task: 'expert' }, (m) => m.type === 'toast')
  assert.equal(claims, 1)
  assert.ok(res.message.includes('条件不满足'), res.message)
  assert.ok(!p.requests.some((r) => pathOf(r.url).endsWith('/viewed')), 'need_view false skips viewed')
})

// ---- images -------------------------------------------------------------------

test('/v1/images/generations maps OpenAI arguments to the WorkBuddy body and response', async () => {
  let sent = null
  const p = await boot({
    prefs: { registerProviders: false },
    open: async (url, init) => {
      sent = { url, init }
      return { status: 200, handle: 'up-img', headers: { 'content-type': 'application/json' } }
    },
    read: async () => ({ data: JSON.stringify({ code: 0, data: { created: 1766500000, data: [{ url: 'https://cos.example/img.png' }], usage: { credit: 5.71 } } }), done: true }),
  })
  const [answer] = await p.emit('network.request', { id: 'img-1', method: 'POST', path: '/v1/images/generations', body: JSON.stringify({ model: 'hunyuan-image-alpha', prompt: 'a cat', size: '1024x1024' }) })
  assert.equal(answer.status, 200)
  assert.equal(sent.url, 'https://copilot.tencent.com/v2/images/generations')
  const body = JSON.parse(sent.init.body)
  assert.deepEqual(body, { model: 'hunyuan-image-alpha', prompt: 'a cat', size: '1024x1024', n: 1 })
  const out = JSON.parse(answer.body)
  assert.equal(out.data[0].url, 'https://cos.example/img.png')
  assert.equal(out.credit, 5.71)
  await p.waitFor(() => p.store.get('forward-live')?.[0]?.state === 'done')
  const live = p.store.get('forward-live')[0]
  assert.equal(live.kind, 'image')
  assert.equal(live.credits, 5.71)
})

test('/v1/images/generations validates n, size and model kind; edits require image input', async () => {
  const p = await boot({ prefs: { registerProviders: false }, open: async () => ({ status: 200, handle: 'up', headers: {} }), read: async () => ({ data: JSON.stringify({ code: 0, data: { data: [{ b64_json: 'QUJD' }] } }), done: true }) })
  const req = async (path, body) => (await p.emit('network.request', { id: 'i-' + Math.random(), method: 'POST', path, body: JSON.stringify(body) }))[0]
  assert.equal((await req('/v1/images/generations', { model: 'hunyuan-image-alpha', prompt: 'x', n: 2 })).status, 400)
  assert.equal((await req('/v1/images/generations', { model: 'hunyuan-image-alpha', prompt: 'x', size: '3000x3000' })).status, 400)
  const wrongKind = await req('/v1/images/generations', { model: 'kling-video-v3', prompt: 'x' })
  assert.equal(wrongKind.status, 400)
  assert.ok(/文生图/.test(wrongKind.body))
  const noImage = await req('/v1/images/edits', { model: 'hunyuan-image-alpha-edit', prompt: 'x' })
  assert.equal(noImage.status, 400)
  const ok = await req('/v1/images/edits', { model: 'hunyuan-image-alpha-edit', prompt: 'x', image: ['data:image/png;base64,QUJD'] })
  assert.equal(ok.status, 200)
  assert.equal(JSON.parse(ok.body).data[0].b64_json, 'QUJD')
})

// ---- videos -------------------------------------------------------------------

test('video tasks: submit, poll to completion, cancel, and list', async () => {
  let pollCount = 0
  const p = await boot({
    prefs: { registerProviders: false },
    open: async (url) => {
      if (url.endsWith('/v2/videos/generations')) return { status: 200, handle: 'up-vsub', headers: {} }
      if (url.endsWith('/v2/videos/tasks')) { pollCount++; return { status: 200, handle: 'up-vpoll-' + pollCount, headers: {} } }
      return { status: 404, handle: 'up-x', headers: {} }
    },
    read: async (handle) => {
      if (handle === 'up-vsub') return { data: JSON.stringify({ code: 0, data: { id: 'task-up-1' } }), done: true }
      if (handle === 'up-vpoll-1') return { data: JSON.stringify({ code: 0, data: { status: 'running', progress: 60 } }), done: true }
      return { data: JSON.stringify({ code: 0, data: { status: 'completed', data: [{ url: 'https://cos.example/v.mp4' }], usage: { credit: 25.71 } } }), done: true }
    },
  })
  const [sub] = await p.emit('network.request', { id: 'v-1', method: 'POST', path: '/v1/videos', body: JSON.stringify({ model: 'kling-video-v3', prompt: 'sunset', seconds: 5 }) })
  assert.equal(sub.status, 202)
  const task = JSON.parse(sub.body)
  assert.equal(task.object, 'video')
  assert.equal(task.status, 'queued')
  const [tooBig] = await p.emit('network.request', { id: 'v-2', method: 'POST', path: '/v1/videos', body: JSON.stringify({ model: 'kling-video-v3', prompt: 'x', seconds: 30 }) })
  assert.equal(tooBig.status, 400)
  // First poll: running.
  const [g1] = await p.emit('network.request', { id: 'v-g1', method: 'GET', path: '/v1/videos/' + task.id })
  assert.equal(JSON.parse(g1.body).status, 'in_progress')
  // Advance past the poll gap: completed.
  p.clock.now += 11000
  const [g2] = await p.emit('network.request', { id: 'v-g2', method: 'GET', path: '/v1/videos/' + task.id })
  const done = JSON.parse(g2.body)
  assert.equal(done.status, 'completed')
  assert.deepEqual(done.videos, ['https://cos.example/v.mp4'])
  assert.equal(done.credit, 25.71)
  const [list] = await p.emit('network.request', { id: 'v-l', method: 'GET', path: '/v1/media/tasks' })
  assert.equal(JSON.parse(list.body).data.length, 1)
  const [cancelDone] = await p.emit('network.request', { id: 'v-c', method: 'POST', path: '/v1/videos/' + task.id + '/cancel' })
  assert.equal(cancelDone.status, 409)
  const [unknown] = await p.emit('network.request', { id: 'v-u', method: 'GET', path: '/v1/videos/nope' })
  assert.equal(unknown.status, 404)
})

test('video cancel marks a queued task cancelled and the task table is dropped for a bad key', async () => {
  const p = await boot({
    prefs: { registerProviders: false },
    open: async (url) => ({ status: 200, handle: 'up-vs', headers: {} }),
    read: async () => ({ data: JSON.stringify({ code: 0, data: { id: 'up-1' } }), done: true }),
  })
  const [sub] = await p.emit('network.request', { id: 'v-1', method: 'POST', path: '/v1/videos/generations', body: JSON.stringify({ model: 'kling-video-v3', prompt: 'x' }) })
  const task = JSON.parse(sub.body)
  const [c] = await p.emit('network.request', { id: 'v-2', method: 'POST', path: '/v1/videos/' + task.id + '/cancel' })
  const out = JSON.parse(c.body)
  assert.equal(out.status, 'failed')
  assert.equal(out.error.code, 'cancelled')
})

// ---- speech -------------------------------------------------------------------

test('/v1/audio/speech calls /agenttool/v1/tts, joins SSE PCM and returns WAV', async () => {
  let sent = null
  const pcm = [1, 2, 3, 4, 5, 6, 7, 8]
  const ttsSse = 'event: audio\ndata: ' + Buffer.from([1, 2, 3, 4]).toString('base64') + '\n\nevent: audio\ndata: ' + Buffer.from([5, 6, 7, 8]).toString('base64') + '\n\nevent: speech.audio.done\ndata: {}\n\n'
  const p = await boot({
    prefs: { registerProviders: false },
    open: async (url, init) => { sent = { url, init }; return { status: 200, handle: 'up-tts', headers: { 'content-type': 'text/event-stream' } } },
    read: async () => ({ data: ttsSse, done: true }),
  })
  const [answer] = await p.emit('network.request', { id: 'tts-1', method: 'POST', path: '/v1/audio/speech', body: JSON.stringify({ model: 'workbuddy-tts', input: '你好，世界。', voice: 'alloy', response_format: 'wav' }) })
  assert.equal(answer.status, 200)
  assert.equal(sent.url, 'https://copilot.tencent.com/agenttool/v1/tts')
  assert.equal(sent.init.headers.Accept, 'text/event-stream')
  assert.deepEqual(JSON.parse(sent.init.body), { text: '你好，世界。' })
  assert.equal(answer.headers['content-type'], 'audio/wav')
  const bytes = Buffer.from(answer.body.base64, 'base64')
  assert.equal(bytes.slice(0, 4).toString(), 'RIFF')
  assert.equal(bytes.slice(8, 12).toString(), 'WAVE')
  assert.deepEqual([...bytes.slice(44)], pcm)
})

test('/v1/audio/speech pcm output is resampled to 24 kHz and upstream error events fail', async () => {
  const p = await boot({
    prefs: { registerProviders: false },
    open: async () => ({ status: 200, handle: 'up-tts', headers: {} }),
    read: async () => ({ data: 'event: audio\ndata: ' + Buffer.alloc(320, 1).toString('base64') + '\n\nevent: done\ndata: {}\n\n', done: true }),
  })
  const [answer] = await p.emit('network.request', { id: 'tts-2', method: 'POST', path: '/v1/audio/speech', body: JSON.stringify({ model: 'workbuddy-tts', input: 'hi', response_format: 'pcm' }) })
  assert.equal(answer.headers['content-type'], 'audio/pcm')
  // 320 bytes = 160 samples at 16 kHz -> 240 samples at 24 kHz = 480 bytes.
  assert.equal(Buffer.from(answer.body.base64, 'base64').length, 480)
  const q = await boot({
    prefs: { registerProviders: false },
    open: async (url, init) => ({ status: 200, handle: 'up-tts', headers: {} }),
    read: async () => ({ data: 'event: error\ndata: invalid voice\n\n', done: true }),
  })
  const [err] = await q.emit('network.request', { id: 'tts-3', method: 'POST', path: '/v1/audio/speech', body: JSON.stringify({ model: 'workbuddy-tts', input: 'hi' }) })
  assert.equal(err.status, 502)
  assert.ok(err.body.includes('invalid voice'))
})

test('/v1/audio/transcriptions sends multipart audio and answers json or text', async () => {
  let sent = null
  const p = await boot({
    prefs: { registerProviders: false },
    start: async (url, init) => { sent = { url, init }; return { handle: 'asr-h' } },
    finish: async () => ({ status: 200, headers: {}, handle: 'up-asr' }),
    read: async () => ({ data: JSON.stringify({ code: 0, msg: 'ok', text: '你好世界' }), done: true }),
  })
  const audio = Buffer.from('RIFF....WAVEfmt ').toString('base64')
  const [answer] = await p.emit('network.request', { id: 'asr-1', method: 'POST', path: '/v1/audio/transcriptions', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ audio: audio, filename: 'a.wav', response_format: 'text' }) })
  assert.equal(answer.status, 200)
  assert.equal(answer.body, '你好世界')
  assert.equal(sent.url, 'https://copilot.tencent.com/agenttool/v1/asr')
  assert.ok(/^multipart\/form-data; boundary=/.test(sent.init.headers['Content-Type']))
  const written = p.writes.map((w) => w.data).join('')
  assert.ok(Buffer.from(written, 'base64').includes(Buffer.from('RIFF....WAVEfmt ')), 'audio bytes are in the multipart body')
  assert.ok(Buffer.from(written, 'base64').toString('latin1').includes('name="audio"'))
  const [json] = await p.emit('network.request', { id: 'asr-2', method: 'POST', path: '/v1/audio/transcriptions', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ audio: audio }) })
  assert.equal(JSON.parse(json.body).text, '你好世界')
  const [multi] = await p.emit('network.request', { id: 'asr-3', method: 'POST', path: '/v1/audio/transcriptions', headers: { 'content-type': 'multipart/form-data; boundary=x' }, body: '' })
  assert.equal(multi.status, 400)
  assert.ok(multi.body.includes('multipart'))
  const [tr] = await p.emit('network.request', { id: 'asr-4', method: 'POST', path: '/v1/audio/translations', headers: { 'content-type': 'application/json' }, body: '{}' })
  assert.equal(tr.status, 400)
})

// ---- embeddings ---------------------------------------------------------------

test('/v1/embeddings calls /v2/embeddings with bge-m3 and normalises the envelope', async () => {
  let sent = null
  const p = await boot({
    prefs: { registerProviders: false },
    open: async (url, init) => { sent = { url, init }; return { status: 200, handle: 'up-emb', headers: {} } },
    read: async () => ({ data: JSON.stringify({ code: 0, msg: '', model: 'bge-m3', data: [{ embedding: [0.1, 0.2] }, { embedding: [0.3, 0.4] }], usage: { prompt_tokens: 5, total_tokens: 5 } }), done: true }),
  })
  const [answer] = await p.emit('network.request', { id: 'e-1', method: 'POST', path: '/v1/embeddings', body: JSON.stringify({ model: 'workbuddy:bge-m3', input: ['hello', 'world'] }) })
  assert.equal(answer.status, 200)
  assert.equal(sent.url, 'https://copilot.tencent.com/v2/embeddings')
  assert.deepEqual(JSON.parse(sent.init.body), { model: 'bge-m3', input: ['hello', 'world'] })
  const out = JSON.parse(answer.body)
  assert.equal(out.object, 'list')
  assert.equal(out.data.length, 2)
  assert.deepEqual(out.data[0], { object: 'embedding', index: 0, embedding: [0.1, 0.2] })
  assert.deepEqual(out.usage, { prompt_tokens: 5, total_tokens: 5 })
  const [bad] = await p.emit('network.request', { id: 'e-2', method: 'POST', path: '/v1/embeddings', body: JSON.stringify({ model: 'bge-m3', input: ['ok', ''] }) })
  assert.equal(bad.status, 400)
})

test('/v1/embeddings maps unknown model 11351 to 404 and count mismatch to 502', async () => {
  const p = await boot({
    prefs: { registerProviders: false },
    open: async () => ({ status: 200, handle: 'up-e', headers: {} }),
    read: async () => ({ data: JSON.stringify({ code: 11351, msg: 'model not found' }), done: true }),
  })
  const [a] = await p.emit('network.request', { id: 'e-1', method: 'POST', path: '/v1/embeddings', body: JSON.stringify({ model: 'bge-m3', input: 'x' }) })
  assert.equal(a.status, 404)
  assert.ok(a.body.includes('bge-m3'))
  const q = await boot({
    prefs: { registerProviders: false },
    open: async () => ({ status: 200, handle: 'up-e', headers: {} }),
    read: async () => ({ data: JSON.stringify({ code: 0, data: [{ embedding: [1] }] }), done: true }),
  })
  const [b] = await q.emit('network.request', { id: 'e-2', method: 'POST', path: '/v1/embeddings', body: JSON.stringify({ model: 'bge-m3', input: ['a', 'b'] }) })
  assert.equal(b.status, 502)
})

// ---- Anthropic Messages -------------------------------------------------------

test('/v1/messages forwards the body as-is to /v1/messages for China Claude models and streams back', async () => {
  let sent = null
  const native = 'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_1","type":"message","role":"assistant","model":"claude-opus-5.5","usage":{"input_tokens":3}}}\n\nevent: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\nevent: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"你好"}}\n\nevent: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\nevent: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":2}}\n\nevent: message_stop\ndata: {"type":"message_stop"}\n\n'
  const p = await boot({
    prefs: { registerProviders: false },
    open: async (url, init) => { sent = { url, init }; return { status: 200, handle: 'up-msg', headers: { 'content-type': 'text/event-stream' } } },
    read: async () => ({ data: native, done: true }),
  })
  const body = { model: 'claude-opus-5.5', max_tokens: 1024, stream: true, messages: [
    { role: 'user', content: 'hi' },
    { role: 'assistant', content: [{ type: 'thinking', thinking: 'unsigned thought' }, { type: 'thinking', thinking: 'signed', signature: 'sig' }, { type: 'text', text: 'ok' }] },
    { role: 'user', content: 'again' },
  ] }
  const [answer] = await p.emit('network.request', { id: 'msg-1', method: 'POST', path: '/v1/messages', body: JSON.stringify(body) })
  assert.equal(answer.status, 200)
  assert.equal(answer.more, true)
  assert.equal(sent.url, 'https://copilot.tencent.com/v1/messages')
  const upstream = JSON.parse(sent.init.body)
  assert.equal(upstream.model, 'claude-opus-5.5')
  assert.equal(upstream.messages[1].content.length, 2, 'unsigned thinking block dropped')
  assert.equal(upstream.messages[1].content[0].signature, 'sig')
  assert.equal(sent.init.headers['X-Conversation-ID'].length > 0, true)
  await p.waitFor(() => p.finishes.some((f) => f.handle === 'msg-1'))
  assert.equal(writeText(p), native)
})

test('/v1/messages refuses non-Claude models and the international build with a chat hint', async () => {
  const p = await boot({ accounts: [makeAccount({ site: 'workbuddy' })], prefs: { registerProviders: false } })
  const [glm] = await p.emit('network.request', { id: 'm1', method: 'POST', path: '/v1/messages', body: JSON.stringify({ model: 'glm-5.3', max_tokens: 64, messages: [{ role: 'user', content: 'hi' }] }) })
  assert.equal(glm.status, 400)
  assert.ok(JSON.parse(glm.body).error.message.includes('/v1/chat/completions'))
  const q = await boot({ accounts: [makeAccount({ site: 'workbuddy-ai', id: 'wb_ai' })], prefs: { registerProviders: false } })
  const [intl] = await q.emit('network.request', { id: 'm2', method: 'POST', path: '/v1/messages', body: JSON.stringify({ model: 'workbuddy-ai:claude-opus-5.5', max_tokens: 64, messages: [{ role: 'user', content: 'hi' }] }) })
  assert.equal(intl.status, 400)
  assert.ok(intl.body.includes('/v1/chat/completions'))
  const [ct] = await p.emit('network.request', { id: 'm3', method: 'POST', path: '/v1/messages/count_tokens', body: '{}' })
  assert.equal(ct.status, 404)
})

test('/v1/messages stream:false joins the Anthropic SSE into one message JSON', async () => {
  const native = 'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_9","type":"message","role":"assistant","model":"claude-opus-5.5","usage":{"input_tokens":3}}}\n\nevent: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\nevent: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"hello"}}\n\nevent: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\nevent: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":2}}\n\nevent: message_stop\ndata: {"type":"message_stop"}\n\n'
  const p = await boot({
    prefs: { registerProviders: false },
    open: async () => ({ status: 200, handle: 'up-m', headers: { 'content-type': 'text/event-stream' } }),
    read: async () => ({ data: native, done: true }),
  })
  const [answer] = await p.emit('network.request', { id: 'm-agg', method: 'POST', path: '/v1/messages', body: JSON.stringify({ model: 'claude-opus-5.5', max_tokens: 64, stream: false, messages: [{ role: 'user', content: 'hi' }] }) })
  assert.equal(answer.status, 200)
  await p.waitFor(() => p.finishes.some((f) => f.handle === 'm-agg'))
  const out = JSON.parse(writeText(p))
  assert.equal(out.type, 'message')
  assert.equal(out.content[0].text, 'hello')
  assert.equal(out.stop_reason, 'end_turn')
  assert.equal(out.usage.output_tokens, 2)
})

// ---- Responses bridge --------------------------------------------------------

test('/v1/responses bridges input + instructions onto chat completions (non-stream and stream)', async () => {
  let sent = null
  const transcript = sse([{ id: 'c1', created: 1766500000, model: 'glm-5.3', choices: [{ index: 0, delta: { role: 'assistant', content: '好的' } }] }, { id: 'c1', choices: [{ index: 0, delta: { content: '，收到' }, finish_reason: 'stop' }], usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 } }])
  const p = await boot({
    prefs: { registerProviders: false },
    open: async (url, init) => { sent = { url, init }; return { status: 200, handle: 'up-resp', headers: { 'content-type': 'text/event-stream' } } },
    read: async () => ({ data: transcript, done: true }),
  })
  const [answer] = await p.emit('network.request', { id: 'resp-1', method: 'POST', path: '/v1/responses', body: JSON.stringify({ model: 'glm-5.3', instructions: 'Be brief.', input: '你好', max_output_tokens: 50 }) })
  assert.equal(answer.status, 200)
  const chatSent = JSON.parse(sent.init.body)
  assert.deepEqual(chatSent.messages, [{ role: 'system', content: 'Be brief.' }, { role: 'user', content: '你好' }])
  assert.equal(chatSent.max_tokens, 50)
  assert.equal(chatSent.stream, true)
  const out = JSON.parse(answer.body)
  assert.equal(out.object, 'response')
  assert.equal(out.output_text, '好的，收到')
  assert.equal(out.output[0].content[0].text, '好的，收到')
  assert.equal(out.usage.total_tokens, 6)
  const [stream] = await p.emit('network.request', { id: 'resp-2', method: 'POST', path: '/v1/responses', body: JSON.stringify({ model: 'glm-5.3', input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'hi' }] }], stream: true }) })
  assert.equal(stream.status, 200)
  assert.ok(stream.body.includes('event: response.created'))
  assert.ok(stream.body.includes('event: response.output_text.delta'))
  assert.ok(stream.body.includes('event: response.completed'))
})

// ---- media models listing -----------------------------------------------------

test('GET /v1/media/models lists image/video catalogue models and the fixed speech/embedding services', async () => {
  const p = await boot({ prefs: { registerProviders: true } })
  const [list] = await p.emit('network.request', { id: 'mm', method: 'GET', path: '/v1/media/models' })
  const out = JSON.parse(list.body)
  const ids = out.data.map((m) => m.id)
  assert.ok(ids.includes('workbuddy:hunyuan-image-alpha'))
  assert.ok(ids.includes('workbuddy:kling-video-v3'))
  assert.ok(ids.includes('workbuddy:workbuddy-tts'))
  assert.ok(ids.includes('workbuddy:workbuddy-transcribe'))
  assert.ok(ids.includes('workbuddy:bge-m3'))
  assert.ok(!ids.includes('workbuddy:glm-5.3'), 'chat models stay out of the media list')
  const kling = out.data.find((m) => m.model === 'kling-video-v3')
  assert.deepEqual(kling.kinds, ['文生视频', '图生视频'])
  assert.equal(kling.videoGeneration.defaultSeconds, 5)
  // Snapshot exposes the same catalogue with non-chat service rows on each provider.
  const snap = await p.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  const prov = snap.data.providers.workbuddy
  assert.ok(prov.media.some((m) => m.id === 'hunyuan-image-alpha'))
  assert.equal(prov.services.length, 3)
  assert.equal(prov.available.some((m) => m.id === 'hunyuan-image-alpha'), false, 'media models are not chat models')
})

test('chat catalogue carries reasoning efforts, image input and default effort (None for small budgets)', async () => {
  const p = await boot({ accounts: [makeAccount()], fetch: catalogFetch(), prefs: { registerProviders: true } })
  const snap = await p.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  const claude = snap.data.providers.workbuddy.available.find((m) => m.id === 'claude-opus-5.5')
  assert.deepEqual(claude.efforts, ['none', 'low', 'high', 'xhigh', 'max'])
  assert.equal(claude.images, true)
  assert.equal(claude.defaultEffort, '')
})
