import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { loadPlugin, apiResponse, apiError, makeAccount, storageWithAccounts } from './helpers.mjs'
import { createFakeDocument } from './ui-dom.mjs'

const pathOf = (url) => new URL(url).pathname
const FAR = { expires: Date.parse('2027-06-01T00:00:00Z'), refreshExpiresAt: Date.parse('2027-07-01T00:00:00Z') }
const waitJob = async (plugin, timeout = 6000) =>
  await plugin.waitFor(() => {
    const job = plugin.store.get('job')
    return job && job.state !== 'running' && job.finishedAt ? job : null
  }, timeout)

// A mock of the mini-program portal (config / tasks / viewed / claim) with per-task progress.
function portalState() {
  return {
    inPeriod: true,
    closed: null, // '410' | '12331'
    rows: {
      campaign_starbucks_2026: {
        tasks: [
          { task_code: 'ai_chat', target_count: 3, reward_credit: 100, need_view: true },
          { task_code: 'expert', target_count: 1, reward_credit: 100, need_view: true },
          { task_code: 'app', target_count: 1, reward_credit: 100, need_view: true },
          { task_code: 'invite', target_count: 1, reward_credit: 0, need_view: true },
        ],
        progress: {},
        claimed: {},
        viewed: [],
      },
      campaign_reporter_2026: {
        tasks: [
          { task_code: 'expert_chat', target_count: 1, reward_credit: 50, need_view: true },
          { task_code: 'skill_use', target_count: 1, reward_credit: 50, need_view: true },
          { task_code: 'desktop_same', target_count: 1, reward_credit: 100, need_view: true },
        ],
        progress: {},
        claimed: {},
        viewed: [],
      },
    },
  }
}

// Builds a fetch handler that emulates the portal, reports and App session endpoints.
function campaignFetch(st, hooks = {}) {
  const reports = []
  const calls = []
  const fetch = async (url, init = {}) => {
    const u = new URL(url)
    const path = u.pathname
    calls.push({ url, path, init })
    if (path.startsWith('/portal/activity/')) {
      if (st.closed === '410') return { status: 410, headers: {}, body: '' }
      if (st.closed === '12331') return { status: 200, headers: {}, body: JSON.stringify({ code: 12331, msg: '活动已结束' }) }
      if (path === '/portal/activity/config') {
        assert.equal(u.searchParams.get('activity_code') !== null, true)
        return apiResponse({ config: { in_period: st.inPeriod } })
      }
      const campaign = u.searchParams.get('activity_code')
      const state = st.rows[campaign]
      if (path === '/portal/activity/tasks') {
        return apiResponse({ tasks: state.tasks, progress: Object.entries(state.progress).map(([task_code, progress]) => ({ task_code, progress, completed_at: progress >= (state.tasks.find((t) => t.task_code === task_code).target_count || 1) ? '2026-12-26 10:00:00' : null, claimed_at: state.claimed[task_code] ? '2026-12-26 10:01:00' : null })) })
      }
      const m = /^\/portal\/activity\/tasks\/([^/]+)\/(viewed|claim)$/.exec(path)
      if (m) {
        const code = decodeURIComponent(m[1])
        if (m[2] === 'viewed') {
          state.viewed.push(code)
          return apiResponse({})
        }
        if (m[2] === 'claim') {
          if (hooks.claimCode && hooks.claimCode(campaign, code)) return apiResponse({}, { code: hooks.claimCode(campaign, code), msg: '拒绝' })
          state.claimed[code] = true
          return apiResponse({})
        }
      }
    }
    if (path === '/v2/report') {
      const events = JSON.parse(init.body)
      reports.push({ host: u.host, url, via: (init.headers || {})['X-Client-Platform'] || '', ua: (init.headers || {})['User-Agent'] || '', events })
      hooks.onReport?.(events, u, init)
      return apiResponse({})
    }
    if (hooks.other) return await hooks.other(u, path, init)
    return apiResponse({})
  }
  return { fetch, reports, calls }
}

// ---- Task list rows (what the panel shows) -------------------------------------------

test('campaign rows: runnable kinds vs invite manual, app off until enabled, in_period and ended campaigns hidden', async () => {
  const st = portalState()
  st.rows.campaign_starbucks_2026.progress = { ai_chat: 3, expert: 0, app: 0, invite: 0 }
  st.rows.campaign_reporter_2026.progress = { expert_chat: 0, skill_use: 0, desktop_same: 0 }
  const fetch = async (url, init) => {
    const path = pathOf(url)
    if (path.startsWith('/portal/activity/') && st.closed) {
      if (st.closed === '410') return { status: 410, headers: {}, body: '' }
      return { status: 200, headers: {}, body: JSON.stringify({ code: 12331, msg: '活动已结束' }) }
    }
    if (path === '/v2/activity/growth/tasks') {
      if (init.headers && init.headers['X-Client-Platform'] === 'miniprogram') return apiResponse({ tasks: [] })
      return apiResponse({ tasks: [] })
    }
    if (path.startsWith('/portal/activity/')) {
      if (path === '/portal/activity/config') {
        const code = new URL(url).searchParams.get('activity_code')
        return apiResponse({ config: { in_period: st.inPeriod && code === 'campaign_starbucks_2026' } })
      }
      if (!st.inPeriod) return apiResponse({})
      const campaign = new URL(url).searchParams.get('activity_code')
      const state = st.rows[campaign]
      if (!state) return apiResponse({ tasks: [], progress: [] })
      return apiResponse({ tasks: state.tasks, progress: [{ task_code: 'ai_chat', progress: 3, completed_at: '2026-12-26', claimed_at: null }] })
    }
    return apiResponse({})
  }
  const p = loadPlugin({ storage: storageWithAccounts([makeAccount({ ...FAR })]), prefs: { registerProviders: false }, fetch })
  await p.settle()
  const reply = await p.sendFromPanel({ type: 'tasks.list' }, (m) => m.type === 'tasklist')
  const rec = reply.data.accounts[0]
  const byCode = Object.fromEntries(rec.tasks.map((t) => [t.code, t]))
  assert.equal(rec.campaigns.find((c) => c.code === 'campaign_reporter_2026').available, false, 'out-of-period campaign is not listed')
  assert.equal(byCode.ai_chat.status, 'completed')
  assert.equal(byCode.ai_chat.claimable, true)
  assert.equal(byCode.ai_chat.runnable, false, 'completed tasks show 领取 instead of 执行')
  // expert is a runnable campaign criterion
  assert.equal(byCode.expert.runnable, true)
  assert.equal(byCode.expert.manual, false)
  assert.equal(byCode.expert.taskType, 'expert')
  // app is runnable only when campaignApp is on (default off)
  assert.equal(byCode.app.taskType, 'app')
  assert.equal(byCode.app.runnable, false)
  assert.equal(byCode.app.manual, false)
  assert.ok(byCode.app.hint.includes('默认关闭'), byCode.app.hint)
  // invite stays manual with a reason
  assert.equal(byCode.invite.manual, true)
  assert.equal(byCode.invite.manualReason, 'person')
  assert.equal(byCode.invite.runnable, false)
  assert.ok(byCode.invite.hint.includes('本人'), byCode.invite.hint)
  assert.equal(rec.summary.open, 1, 'only the runnable expert task in summary.open')
  assert.equal(rec.summary.manual, 1, 'only invite in summary.manual')

  // campaignApp on: the app criterion becomes runnable.
  const p2 = loadPlugin({ storage: storageWithAccounts([makeAccount({ ...FAR })]), prefs: { registerProviders: false, campaignApp: true }, fetch })
  await p2.settle()
  const reply2 = await p2.sendFromPanel({ type: 'tasks.list' }, (m) => m.type === 'tasklist')
  const app2 = reply2.data.accounts[0].tasks.find((t) => t.code === 'app')
  assert.equal(app2.runnable, true)
  assert.ok(app2.hint.includes('App'), app2.hint)

  // in_period false: nothing listed; HTTP 410 / code 12331: treated as ended, no error shown.
  st.inPeriod = false
  const p3 = loadPlugin({ storage: storageWithAccounts([makeAccount({ ...FAR })]), prefs: { registerProviders: false }, fetch })
  await p3.settle()
  const reply3 = await p3.sendFromPanel({ type: 'tasks.list' }, (m) => m.type === 'tasklist')
  assert.equal(reply3.data.accounts[0].tasks.filter((t) => t.category === 'campaign').length, 0)
  st.inPeriod = true
  st.closed = '410'
  const p4 = loadPlugin({ storage: storageWithAccounts([makeAccount({ ...FAR })]), prefs: { registerProviders: false }, fetch })
  await p4.settle()
  const reply4 = await p4.sendFromPanel({ type: 'tasks.list' }, (m) => m.type === 'tasklist')
  const rec4 = reply4.data.accounts[0]
  assert.equal(rec4.ok, true)
  assert.equal(rec4.tasks.filter((t) => t.category === 'campaign').length, 0)
  assert.ok(rec4.campaigns.every((c) => !c.available))
})

// ---- Campaign execution end to end ----------------------------------------------------

test('campaign run: config in_period gate, viewed, chat loop to target, expert 4 events with pick fallback, skill, desktop, claim read-back, invite manual', async () => {
  const st = portalState()
  let pickedList = false
  const { fetch, reports, calls } = campaignFetch(st, {
    onReport(events, u, init) {
      // The report is stamped by the channel: mp events go to www.codebuddy.cn, desktop events to copilot.tencent.com.
      const codes = new Set(events.map((e) => e.eventCode))
      const href = u.href
      if (href.startsWith('https://www.codebuddy.cn') && codes.has('skill_info')) st.rows.campaign_reporter_2026.progress.skill_use = 1
      if (href.startsWith('https://www.codebuddy.cn') && codes.has('expert_actual_use')) {
        const id = events.find((e) => e.expertId)?.expertId
        if (id === 'ex_NaiDbO06Adf3') st.rows.campaign_reporter_2026.progress.expert_chat = 1
        else st.rows.campaign_starbucks_2026.progress.expert = 1
      }
      if (href.startsWith('https://www.codebuddy.cn') && codes.has('chat_request_send') && !events.some((e) => e.skillId || e.expertId)) {
        st.rows.campaign_starbucks_2026.progress.ai_chat = (st.rows.campaign_starbucks_2026.progress.ai_chat || 0) + 1
      }
      if (href.startsWith('https://copilot.tencent.com') && codes.has('playbook_prompt_send') && events[0].extName === 'workbuddy-desktop') {
        st.rows.campaign_reporter_2026.progress.desktop_same = 1
      }
    },
    other: async (u, path) => {
      if (path === '/v2/operation-platform/market/expert/list') {
        pickedList = true
        return apiResponse({ experts: [{ expert_id: 'ex_Pick123456', display_name_zh: { zh: '被选专家' } }] })
      }
      return apiResponse({})
    },
  })
  const plugin = loadPlugin({
    storage: storageWithAccounts([makeAccount({ ...FAR })]),
    prefs: { registerProviders: false, skillShare: false },
    fetch: async (url, init) => {
      if (pathOf(url) === '/v2/activity/growth/tasks') {
        if (init.headers && init.headers['X-Client-Platform'] === 'miniprogram') return apiResponse({ tasks: [] })
        return apiResponse({ tasks: [] })
      }
      if (pathOf(url) === '/v2/activity/growth/subscribe-task/status') return apiResponse({})
      return await fetch(url, init)
    },
  })
  await plugin.settle()
  const started = await plugin.exports.run_tasks({ action: 'campaign' })
  assert.ok(started.includes('已开始'), started)
  const job = await waitJob(plugin)
  assert.equal(job.state, 'done', job.message)
  // ai_chat 100 + expert 100 + expert_chat 50 + skill_use 50 + desktop_same 100 = 5 tasks, +400; invite manual; app off.
  assert.ok(job.results[0].text.includes('活动任务：领奖 5 项 +400 积分'), job.results[0].text)
  assert.deepEqual(st.rows.campaign_starbucks_2026.viewed, ['ai_chat', 'expert'], 'viewed before firing')
  assert.equal(st.rows.campaign_starbucks_2026.progress.ai_chat, 3, 'chat landed on the target')
  // The chat loop stops as soon as the portal shows the target (bounded poll); at most target reports.
  const chatReports = reports.filter((r) => r.host === 'www.codebuddy.cn' && r.events.some((e) => e.eventCode === 'chat_request_send' && !e.skillId && !e.expertId))
  assert.ok(chatReports.length >= 1 && chatReports.length <= 3, 'chat reports bounded: ' + chatReports.length)
  for (const r of chatReports) {
    assert.equal(r.events[0].pageURL, 'subpackages/secondary/starbucks-activity-428/index')
    assert.equal(r.events[0].pageName, 'starbucks_activity')
    assert.equal(r.events[0].agentName, 'mp')
  }
  // expert (starbucks) has no fixed id: picks from the market list (or falls back to WorkspaceBuilder)
  const expertReports = reports.filter((r) => r.events.some((e) => e.eventCode === 'expert_actual_use'))
  assert.equal(expertReports.length, 2)
  const starExpert = expertReports.find((r) => r.events.some((e) => e.expertId && e.expertId !== 'ex_NaiDbO06Adf3'))
  assert.ok(starExpert, 'starbucks expert used a picked real id')
  if (pickedList) assert.equal(starExpert.events.find((e) => e.expertId).expertId, 'ex_Pick123456')
  const seq = starExpert.events.map((e) => e.eventCode)
  assert.deepEqual(seq, ['expert_summon_click', 'expert_summoned', 'expert_actual_use', 'chat_request_send'])
  assert.ok(starExpert.events.every((e) => e.pageURL === 'subpackages/secondary/starbucks-activity-428/index'))
  // reporter expert: fixed id and name from the spec
  const repExpert = expertReports.find((r) => r.events.some((e) => e.expertId === 'ex_NaiDbO06Adf3'))
  assert.ok(repExpert)
  assert.equal(repExpert.events.find((e) => e.eventCode === 'chat_request_send').expertName, '媒体工作助理')
  // skill: skill_info + chat_request_send with skillId
  const skillRep = reports.find((r) => r.events.some((e) => e.eventCode === 'skill_info'))
  assert.ok(skillRep)
  assert.equal(skillRep.events[0].skillId, 'skill_2117491159283752960')
  assert.equal(skillRep.events[0].skillName, 'interview-material-organizer')
  assert.equal(skillRep.events[1].skillId, 'skill_2117491159283752960')
  // desktop: playbook_prompt_send with the product-directory case, via the desktop channel host
  const deskRep = reports.find((r) => r.host === 'copilot.tencent.com' && r.events.some((e) => e.eventCode === 'playbook_prompt_send'))
  assert.ok(deskRep)
  assert.equal(deskRep.events[0].id, 'cnb-content-calendar')
  assert.equal(deskRep.events[0].name, '内容发布排期表')
  assert.equal(deskRep.events[0].type, 'table')
  assert.equal(deskRep.events[0].promptLength, 359)
  assert.equal(deskRep.ua.includes('WorkBuddy/'), true)
  // invite: never viewed, never fired, never claimed
  assert.ok(!calls.some((c) => c.path.includes('/invite/')))
  assert.equal(st.rows.campaign_starbucks_2026.claimed.invite, undefined)
  // app: skipped while campaignApp is off (default) — no App conversation created
  assert.ok(!calls.some((c) => c.path === '/v2/as/conversations/'))
  assert.ok(job.results[0].text.includes('1 项 App 对话未开启'), job.results[0].text)
  // claims were confirmed by reading claimed_at back
  assert.deepEqual(Object.keys(st.rows.campaign_starbucks_2026.claimed).sort(), ['ai_chat', 'expert'])
  assert.deepEqual(Object.keys(st.rows.campaign_reporter_2026.claimed).sort(), ['desktop_same', 'expert_chat', 'skill_use'])
  // A second run finds everything claimed and fires nothing.
  const before = reports.length
  await plugin.exports.run_tasks({ action: 'campaign' })
  const job2 = await plugin.waitFor(() => { const j = plugin.store.get('job'); return j && j.id !== job.id && j.state !== 'running' && j.finishedAt ? j : null })
  assert.equal(job2.state, 'done')
  assert.equal(reports.length, before, 'no event is fired again after claims')
})

test('campaign run: closed campaign (410 / 12331 / in_period false) is skipped without error; restricted aborts the job', async () => {
  for (const closed of ['410', '12331']) {
    const st = portalState()
    st.closed = closed
    const { fetch, reports } = campaignFetch(st)
    const plugin = loadPlugin({
      storage: storageWithAccounts([makeAccount({ ...FAR })]),
      prefs: { registerProviders: false },
      fetch: async (url, init) => {
        if (pathOf(url) === '/v2/as/conversations/') throw new Error('app must not start for a closed campaign')
        return await fetch(url, init)
      },
    })
    await plugin.settle()
    await plugin.exports.run_tasks({ action: 'campaign' })
    const job = await waitJob(plugin)
    assert.equal(job.state, 'done', job.message)
    assert.ok(job.results[0].text.includes('当前没有进行中的活动'), job.results[0].text)
    assert.equal(reports.length, 0)
  }
  // out of period: no task read at all
  const st = portalState()
  st.inPeriod = false
  const calls = []
  const { fetch } = campaignFetch(st)
  const plugin = loadPlugin({
    storage: storageWithAccounts([makeAccount({ ...FAR })]),
    prefs: { registerProviders: false },
    fetch: async (url, init) => {
      calls.push(pathOf(url))
      return await fetch(url, init)
    },
  })
  await plugin.settle()
  await plugin.exports.run_tasks({ action: 'campaign' })
  const job = await waitJob(plugin)
  assert.equal(job.state, 'done')
  assert.ok(!calls.includes('/portal/activity/tasks'), 'no task read when in_period is false')
  // restricted response aborts the round (the job fails and records the error)
  const plugin2 = loadPlugin({
    storage: storageWithAccounts([makeAccount({ ...FAR })]),
    prefs: { registerProviders: false },
    fetch: async (url, init) => {
      if (pathOf(url) === '/portal/activity/config') return apiError(403, { code: 11140, msg: 'request illegal' })
      return apiResponse({})
    },
  })
  await plugin2.settle()
  await plugin2.exports.run_tasks({ action: 'campaign' })
  const job2 = await waitJob(plugin2)
  assert.equal(job2.state, 'failed')
  assert.ok(job2.results[0].text.includes('request illegal'), job2.results[0].text)
})

test('campaign app task: creates the cloud App session, bootstraps ACP in the official box, waits for end_turn, then claims', async () => {
  const st = portalState()
  st.rows.campaign_starbucks_2026.progress = { ai_chat: 3, expert: 1 }
  st.rows.campaign_starbucks_2026.claimed = { ai_chat: true, expert: true }
  const { fetch, reports } = campaignFetch(st)
  const opened = []
  const reads = []
  const closed = []
  const chunks = [
    'event: message\ndata: {"jsonrpc":"2.0","id":1,"result":{}}\n\n',
    'event: message\ndata: {"jsonrpc":"2.0","method":"session/update","params":{"update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"Hi"}}}}\n\n',
    'event: message\ndata: {"result":{"stopReason":"end_turn"}}\n\n',
  ]
  const plugin = loadPlugin({
    storage: storageWithAccounts([makeAccount({ ...FAR })]),
    prefs: { registerProviders: false, campaignApp: true },
    fetch: async (url, init) => {
      const path = pathOf(url)
      if (path === '/v2/as/conversations/') {
        assert.equal(new URL(url).host, 'copilot.tencent.com')
        assert.equal(init.method, 'POST')
        assert.equal(init.headers['X-Client-Product'], 'workbuddy-app')
        assert.equal(init.headers['X-Client-Version'], '2.8.0')
        assert.equal(init.headers['X-Client-Platform'], 'android')
        assert.match(init.headers['User-Agent'], /^WorkBuddyApp\//)
        assert.equal(init.headers.Authorization, 'Bearer access-token-aaaa')
        assert.deepEqual(JSON.parse(init.body), { name: '开始新对话', conversationOrigin: 'agents' })
        return apiResponse({ session: { boxUrl: 'https://box.workbuddy.agentos-worker.net/session/abc', token: 'sandbox-session-token' } })
      }
      return await fetch(url, init)
    },
    open: async (url, init) => {
      opened.push({ url, init })
      // the session finished server-side as soon as the turn was sent
      st.rows.campaign_starbucks_2026.progress.app = 1
      return { status: 200, handle: 'acp-1', headers: { 'Acp-Connection-Id': 'acp-conn-1' }, url }
    },
    read: async (handle) => {
      reads.push(handle)
      const data = chunks.shift()
      return data === undefined ? { data: '', done: true } : { data, done: chunks.length === 0 }
    },
    close: async (handle) => { closed.push(handle) },
  })
  await plugin.settle()
  await plugin.exports.run_tasks({ action: 'task', task: 'app' })
  const job = await waitJob(plugin)
  assert.equal(job.state, 'done', job.message)
  assert.ok(job.results[0].text.includes('+100 积分'), job.results[0].text)
  assert.equal(opened.length, 1)
  assert.equal(opened[0].url, 'https://box.workbuddy.agentos-worker.net/session/abc/acp/bootstrap?includeUserEcho=true')
  assert.equal(opened[0].init.method, 'POST')
  assert.equal(opened[0].init.headers.Accept, 'application/json, text/event-stream')
  assert.equal(opened[0].init.headers.Authorization, 'Bearer sandbox-session-token', 'the sandbox session token, not the account token')
  assert.equal(opened[0].init.redirect, 'manual')
  assert.equal(opened[0].init.timeoutMs, 30000)
  assert.match(opened[0].init.headers.Traceparent, /^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/)
  const body = JSON.parse(opened[0].init.body)
  assert.equal(body.initialize.method, 'initialize')
  assert.equal(body.sessionNew.method, 'session/new')
  assert.equal(body.sessionNew.params.cwd, '/workspace')
  assert.equal(body.prompt.method, 'session/prompt')
  assert.deepEqual(body.prompt.params.prompt, [{ type: 'text', text: '你只需要回复"Hi"' }])
  assert.equal(body.prompt.params._meta['codebuddy.ai'].telemetryClientInfo.ideType, 'WorkBuddy_APP')
  assert.equal(body.prompt.params._meta['codebuddy.ai'].telemetryClientInfo.machineId, createHash('sha1').update('workbuddy-app-machine:u-1001').digest('hex').slice(0, 8), 'machineId is sha1("workbuddy-app-machine:<uid>")[0:8]')
  assert.equal(body.prompt.params._meta['codebuddy.ai'].telemetryClientInfo.extName, 'WorkBuddy_APP')
  assert.equal(body.prompt.params._meta['codebuddy.ai'].telemetryClientInfo.userId, 'u-1001')
  assert.deepEqual(reads, ['acp-1', 'acp-1', 'acp-1'], 'stops reading as soon as end_turn arrives')
  assert.deepEqual(closed, ['acp-1'], 'the stream handle is closed')
  assert.equal(st.rows.campaign_starbucks_2026.claimed.app, true)
  assert.equal(reports.length, 0, 'the App task is not a report event')
})

test('campaign app task: untrusted boxUrl (wrong host, http, port, userinfo) is refused before any bootstrap request', async () => {
  for (const boxUrl of ['https://attacker.example/session', 'http://box.tencent.com/s', 'https://box.tencent.com:8443/s', 'https://user:pw@box.tencent.com/s', 'https://box.tencent.com/s?x=1', 'https://eviltencent.com/s']) {
    const st = portalState()
    st.rows.campaign_starbucks_2026.progress = { ai_chat: 3, expert: 1 }
    st.rows.campaign_starbucks_2026.claimed = { ai_chat: true, expert: true }
    const { fetch } = campaignFetch(st)
    let opened = 0
    const plugin = loadPlugin({
      storage: storageWithAccounts([makeAccount({ ...FAR })]),
      prefs: { registerProviders: false, campaignApp: true },
      fetch: async (url, init) => {
        if (pathOf(url) === '/v2/as/conversations/') return apiResponse({ session: { boxUrl, token: 'sandbox-session-token' } })
        return await fetch(url, init)
      },
      open: async () => { opened++; return { status: 200, handle: 'x', headers: {} } },
    })
    await plugin.settle()
    await plugin.exports.run_tasks({ action: 'task', task: 'app' })
    const job = await waitJob(plugin)
    assert.equal(job.state, 'done', job.message)
    assert.equal(opened, 0, 'refused boxUrl: ' + boxUrl)
    assert.ok(!job.results[0].text.includes('+100'), job.results[0].text)
    const log = JSON.stringify(plugin.store.get('log'))
    assert.ok(log.includes('不受信任的 boxUrl') || log.includes('App 会话缺少'), log.slice(0, 300))
    assert.ok(!JSON.stringify(plugin.store).includes('sandbox-session-token'), 'the session token never lands in storage or logs')
  }
})

test('campaign app task: missing Acp-Connection-Id, stream without end_turn and HTTP error fail cleanly and close the handle', async () => {
  const run = async (openResult, streamChunks) => {
    const st = portalState()
    st.rows.campaign_starbucks_2026.progress = { ai_chat: 3, expert: 1 }
    st.rows.campaign_starbucks_2026.claimed = { ai_chat: true, expert: true }
    const { fetch } = campaignFetch(st)
    const closed = []
    let n = 0
    const plugin = loadPlugin({
      storage: storageWithAccounts([makeAccount({ ...FAR })]),
      prefs: { registerProviders: false, campaignApp: true },
      fetch: async (url, init) => {
        if (pathOf(url) === '/v2/as/conversations/') return apiResponse({ session: { boxUrl: 'https://box.tencent.com/s', token: 'tok' } })
        return await fetch(url, init)
      },
      open: async () => openResult,
      read: async () => { const d = streamChunks[n++]; return d === undefined ? { data: '', done: true } : { data: d, done: n === streamChunks.length } },
      close: async (h) => { closed.push(h) },
    })
    await plugin.settle()
    await plugin.exports.run_tasks({ action: 'task', task: 'app' })
    const job = await waitJob(plugin)
    return { job, closed, log: JSON.stringify(plugin.store.get('log')) }
  }
  const noConn = await run({ status: 200, handle: 'h1', headers: {} }, ['data: {}\n\n'])
  assert.equal(noConn.job.state, 'done')
  assert.ok(noConn.log.includes('缺少 Acp-Connection-Id'), noConn.log.slice(0, 300))
  assert.deepEqual(noConn.closed, ['h1'])
  const noEnd = await run({ status: 200, handle: 'h2', headers: { 'acp-connection-id': 'c2' } }, ['event: message\ndata: {"result":{"stopReason":"max_tokens"}}\n\n'])
  assert.ok(noEnd.log.includes('未在时限内返回 end_turn'), noEnd.log.slice(0, 300))
  assert.deepEqual(noEnd.closed, ['h2'])
  const badStatus = await run({ status: 500, handle: 'h3', headers: {} }, [])
  assert.ok(badStatus.log.includes('App 会话启动失败（HTTP 500）'), badStatus.log.slice(0, 300))
  assert.deepEqual(badStatus.closed, ['h3'])
  // A 403 status with Acp-Connection-Id header still fails (not 2xx) and closes.
  const refused = await run({ status: 403, handle: 'h4', headers: { 'Acp-Connection-Id': 'x' } }, [])
  assert.ok(refused.log.includes('HTTP 403'), refused.log.slice(0, 300))
  assert.deepEqual(refused.closed, ['h4'])
})

test('campaign claim 12304 (not met) is not an error and leaves the task for the next round', async () => {
  const st = portalState()
  st.rows.campaign_starbucks_2026.progress = { ai_chat: 3, expert: 1, app: 0, invite: 0 }
  st.rows.campaign_starbucks_2026.claimed = {}
  st.rows.campaign_reporter_2026.progress = { expert_chat: 1, skill_use: 1, desktop_same: 1 }
  st.rows.campaign_reporter_2026.claimed = {}
  const { fetch } = campaignFetch(st, { claimCode: (campaign, code) => (code === 'ai_chat' ? 12304 : 0) })
  const plugin = loadPlugin({ storage: storageWithAccounts([makeAccount({ ...FAR })]), prefs: { registerProviders: false }, fetch })
  await plugin.settle()
  await plugin.exports.run_tasks({ action: 'campaign' })
  const job = await waitJob(plugin)
  assert.equal(job.state, 'done', job.message)
  // 4 other reached tasks were claimed (+50+50+100+100 = 300); ai_chat 12304 is pending, not an error.
  assert.ok(job.results[0].text.includes('活动任务：领奖 4 项 +300 积分'), job.results[0].text)
  assert.ok(job.results[0].text.includes('1 项待落账'), job.results[0].text)
  assert.ok(job.results[0].text.includes('1 项需本人完成'), job.results[0].text)
  assert.ok(job.results[0].text.includes('1 项 App 对话未开启'), job.results[0].text)
  assert.equal(st.rows.campaign_starbucks_2026.claimed.ai_chat, undefined, 'not met: not counted as claimed')
})

test('task round (action tasks) includes campaign tasks after the growth list, and a scheduled all round runs them too', async () => {
  const now = Date.parse('2026-12-26T09:20:00+08:00')
  const st = portalState()
  st.rows.campaign_starbucks_2026.progress = { ai_chat: 3, expert: 1 }
  st.rows.campaign_starbucks_2026.claimed = {}
  st.rows.campaign_reporter_2026.progress = { expert_chat: 1, skill_use: 1, desktop_same: 1 }
  st.rows.campaign_reporter_2026.claimed = {}
  const { fetch } = campaignFetch(st)
  let growthReported = false
  const plugin = loadPlugin({
    storage: storageWithAccounts([makeAccount({ ...FAR })]),
    now,
    prefs: { registerProviders: false },
    fetch: async (url, init) => {
      const path = pathOf(url)
      if (path === '/v2/activity/growth/tasks') {
        if (init.headers && init.headers['X-Client-Platform'] === 'miniprogram') return apiResponse({ tasks: [] })
        return apiResponse({ tasks: [{ task_code: 'chat_5', title: '对话 5 次', accept_status: 'accepted', task_type: 'single', progress: { current: growthReported ? 5 : 4, target: 5 } }] })
      }
      if (path === '/v2/activity/growth/subscribe-task/status') return apiResponse({})
      if (path === '/activity/growth/tasks/chat_5/claim') return apiResponse({ credit: 100 })
      if (path === '/v2/report') {
        const events = JSON.parse(init.body)
        if (events.some((e) => e.eventCode === 'chat_request_send') && init.headers && !init.headers['X-Client-Product']) growthReported = true
        return apiResponse({})
      }
      return await fetch(url, init)
    },
  })
  await plugin.settle()
  await plugin.exports.run_tasks({ action: 'tasks' })
  const job = await waitJob(plugin)
  assert.equal(job.state, 'done', job.message)
  assert.ok(job.results[0].text.includes('成长任务：检查 1 项，领奖 1 项'), job.results[0].text)
  // 2 starbucks (ai_chat + expert) + 3 reporter tasks claimed; 1 invite manual; 1 app off.
  assert.ok(job.results[0].text.includes('活动任务：领奖 5 项 +400 积分'), job.results[0].text)
  assert.ok(job.results[0].text.includes('1 项需本人完成'), job.results[0].text)
  assert.equal(st.rows.campaign_starbucks_2026.claimed.ai_chat, true)

  // A scheduled all round (autoTasks) includes campaign tasks as well.
  const st2 = portalState()
  st2.rows.campaign_reporter_2026.progress = { expert_chat: 1, skill_use: 1, desktop_same: 1 }
  const { fetch: fetch2 } = campaignFetch(st2)
  const now2 = Date.parse('2026-12-26T09:21:00+08:00')
  const p2 = loadPlugin({
    storage: storageWithAccounts([makeAccount({ ...FAR })]),
    now: now2,
    prefs: { registerProviders: false, autoTasks: true, taskTimes: '09:15', autoCheckin: false },
    fetch: async (url, init) => {
      const path = pathOf(url)
      if (path === '/v2/activity/growth/tasks') return apiResponse({ tasks: [] })
      if (path === '/v2/activity/growth/subscribe-task/status') return apiResponse({})
      if (path === '/activity/growth/streak') return apiResponse({ streak: { days: 3 } })
      if (path === '/activity/growth/heatmap') return apiResponse({ cells: [] })
      if (path === '/activity/growth/lottery/summary') return apiResponse({ chances: 0 })
      if (path === '/billing/meter/claim-gift') return apiError(400, { code: 400, msg: '已领取' })
      if (path === '/billing/meter/compensation-status') return apiResponse({ active: false })
      if (path === '/activity/growth/buddy/travel/status') return apiResponse({ state: 'traveling' })
      return await fetch2(url, init)
    },
  })
  await p2.settle()
  await p2.emit('background.wake', { name: 'default' })
  const job2 = await waitJob(p2)
  assert.equal(job2.state, 'done', job2.message)
  assert.ok(job2.results[0].text.includes('活动任务：领奖 3 项 +200 积分'), job2.results[0].text)
})

// ---- Growth tasks fixed alongside (0.4.27) ------------------------------------------

test('first_buddy runs the adoption chain: prerequisite chat report → agreement → buddy/first → claim, never a plain claim', async () => {
  const order = []
  let stage = 0
  let agreed = null
  const plugin = loadPlugin({
    storage: storageWithAccounts([makeAccount({ ...FAR })]),
    prefs: { registerProviders: false },
    fetch: async (url, init) => {
      const path = pathOf(url)
      if (path === '/v2/activity/growth/tasks') {
        if (init.headers && init.headers['X-Client-Platform'] === 'miniprogram') return apiResponse({ tasks: [] })
        return apiResponse({ tasks: [{ task_code: 'first_buddy', title: '领取一只 Buddy', accept_status: stage >= 2 ? 'completed' : 'accepted', task_type: 'auto', progress: { current: stage >= 1 ? 1 : 0, target: 1 }, reward_credit: 300 }] })
      }
      if (path === '/v2/activity/growth/subscribe-task/status') return apiResponse({})
      if (path === '/v2/report') {
        const events = JSON.parse(init.body)
        assert.equal(events[0].eventCode, 'chat_request_send')
        assert.equal(new URL(url).host, 'www.workbuddy.cn')
        order.push('report')
        stage = 1
        return apiResponse({})
      }
      if (path === '/activity/growth/buddy/agreement') {
        assert.equal(init.method, 'POST')
        assert.deepEqual(JSON.parse(init.body), { agree: true })
        agreed = true
        order.push('agreement')
        return apiResponse({})
      }
      if (path === '/activity/growth/buddy/first') {
        assert.equal(init.method, 'POST')
        order.push('buddy-first')
        stage = 2
        return apiResponse({ credit: 300, energy: 8 })
      }
      if (path === '/activity/growth/tasks/first_buddy/claim') {
        order.push('claim')
        stage = 3
        return apiResponse({ credit: 300, energy: 8 })
      }
      return apiResponse({})
    },
  })
  await plugin.settle()
  await plugin.exports.run_tasks({ action: 'task', task: 'first_buddy' })
  const job = await waitJob(plugin)
  assert.equal(job.state, 'done', job.message)
  assert.equal(agreed, true)
  assert.deepEqual(order, ['report', 'agreement', 'buddy-first', 'claim'])
  assert.ok(job.results[0].text.includes('已领奖'), job.results[0].text)
  const log = JSON.stringify(plugin.store.get('log'))
  assert.ok(log.includes('已领取 Buddy'), log.slice(0, 300))
})

test('first_buddy: a failed adoption threshold (400 buddy task not completed) stays open, not failed', async () => {
  const plugin = loadPlugin({
    storage: storageWithAccounts([makeAccount({ ...FAR })]),
    prefs: { registerProviders: false },
    fetch: async (url, init) => {
      const path = pathOf(url)
      if (path === '/v2/activity/growth/tasks') {
        if (init.headers && init.headers['X-Client-Platform'] === 'miniprogram') return apiResponse({ tasks: [] })
        return apiResponse({ tasks: [{ task_code: 'first_buddy', title: '领取一只 Buddy', accept_status: 'accepted', task_type: 'auto', progress: { current: 0, target: 1 }, reward_credit: 300 }] })
      }
      if (path === '/v2/activity/growth/subscribe-task/status') return apiResponse({})
      if (path === '/v2/report') return apiResponse({})
      if (path === '/activity/growth/buddy/agreement') return apiResponse({})
      if (path === '/activity/growth/buddy/first') return apiError(400, { code: 400, msg: 'buddy task not completed' })
      return apiResponse({})
    },
  })
  await plugin.settle()
  await plugin.exports.run_tasks({ action: 'task', task: 'first_buddy' })
  const job = await waitJob(plugin)
  assert.equal(job.state, 'done', job.message)
  assert.ok(JSON.stringify(plugin.store.get('log')).includes('领养门槛未满足'))
})

test('growth events fixed: RichMeow_Chat closes with agent_task_completed; template_5 sends the 4-event group with distinct scenes; expert pools use distinct real ids; playbook sends cta + prompt', async () => {
  const reports = []
  let templateSent = 0
  let expertSent = 0
  let playbookSent = 0
  const plugin = loadPlugin({
    storage: storageWithAccounts([makeAccount({ ...FAR })]),
    prefs: { registerProviders: false },
    fetch: async (url, init) => {
      const path = pathOf(url)
      if (path === '/v2/activity/growth/tasks') {
        if (init.headers && init.headers['X-Client-Platform'] === 'miniprogram') return apiResponse({ tasks: [] })
        return apiResponse({ tasks: [
          { task_code: 'RichMeow_Chat', title: '桌面对话', accept_status: 'accepted', task_type: 'single', progress: { current: 0, target: 1 } },
          { task_code: 'template_5', title: '模板创建任务', accept_status: 'accepted', task_type: 'single', progress: { current: templateSent, target: 2 } },
          { task_code: 'expert_5', title: '使用专家助手', accept_status: 'accepted', task_type: 'single', progress: { current: expertSent, target: 4 } },
          { task_code: 'Expert_team_use_3', title: '使用专家团队', accept_status: 'accepted', task_type: 'single', progress: { current: 0, target: 1 } },
          { task_code: 'playbook_prompt', title: '灵感案例使用', accept_status: 'accepted', task_type: 'single', progress: { current: 0, target: 1 } },
        ] })
      }
      if (path === '/v2/activity/growth/subscribe-task/status') return apiResponse({})
      if (path === '/v2/report') {
        const events = JSON.parse(init.body)
        reports.push({ url: new URL(url), headers: init.headers, events })
        const codes = events.map((e) => e.eventCode)
        if (codes.includes('agent_task_completed')) templateSent = 0
        if (codes.includes('template_used')) templateSent = (templateSent || 0) + 1
        if (codes.includes('expert_actual_use') && new URL(url).host === 'copilot.tencent.com' && events[0].source !== 'mini_program') expertSent++
        if (codes.includes('playbook_prompt_send') && codes.includes('playbook_cta_click')) playbookSent = 1
        return apiResponse({})
      }
      if (path.endsWith('/claim')) return apiResponse({ credit: 100 })
      return apiResponse({})
    },
  })
  await plugin.settle()
  await plugin.exports.run_tasks({ action: 'tasks' })
  const job = await waitJob(plugin)
  assert.equal(job.state, 'done', job.message)
  // RichMeow_Chat → desktop channel → 7 events ending with agent_task_completed
  const rich = reports.find((r) => r.events.some((e) => e.eventCode === 'agent_task_completed'))
  assert.ok(rich)
  assert.equal(rich.url.host, 'copilot.tencent.com')
  assert.equal(rich.headers['X-Domain'], 'copilot.tencent.com')
  assert.equal(rich.events[0].extName, 'workbuddy-desktop')
  assert.equal(rich.events.at(-1).eventCode, 'agent_task_completed')
  assert.equal(rich.events.at(-1).status, 'success')
  assert.equal(rich.events.find((e) => e.eventCode === 'chat_message_response').isSuccessful, true)
  // template_5 → two groups (current 0 → target 2), each 4 events, distinct scene ids
  const templates = reports.filter((r) => r.events.some((e) => e.eventCode === 'template_used'))
  assert.equal(templates.length, 2)
  for (const t of templates) assert.deepEqual(t.events.map((e) => e.eventCode), ['agent_task_created', 'agent_task_created_with_template', 'template_used', 'playbook_prompt_send'])
  assert.notEqual(templates[0].events[0].template_id, templates[1].events[0].template_id)
  // expert_5 (3 units) → 3 distinct real expert ids; Expert_team_use_3 → team id with expertType team
  const expertUses = reports.flatMap((r) => r.events).filter((e) => e.eventCode === 'expert_actual_use' && e.source === 'builtin')
  assert.equal(expertUses.length, 5, 'four experts + one team')
  const expertIds = expertUses.filter((e) => e.expertType === 'agent').map((e) => e.id)
  assert.equal(new Set(expertIds).size, 4, 'each expert_5 unit uses a different expert id: ' + JSON.stringify(expertIds))
  assert.ok(expertIds.every((id) => /^ex_[A-Za-z0-9]{6,64}$/.test(id)))
  assert.ok(expertIds.includes('ex_ZTR062oVBOCW'), 'the corrected 4th expert id is used: ' + JSON.stringify(expertIds))
  const teamUse = expertUses.find((e) => e.expertType === 'team')
  assert.equal(teamUse.id, 'CloudOpsTeam')
  // playbook_prompt → playbook_cta_click + playbook_prompt_send with the document case
  const pb = reports.find((r) => r.events.some((e) => e.eventCode === 'playbook_cta_click'))
  assert.ok(pb)
  assert.equal(pb.events.length, 2)
  assert.equal(pb.events[0].id, 'worker-ledger-freedom-dashboard')
  assert.equal(pb.events[0].type, 'document')
  assert.equal(playbookSent, 1)
  assert.deepEqual(Object.keys(plugin.store.get('state') || {}), [])
})

test('Buddy_APP_Click is covered by the same five-step Buddy app chain (desktop channel)', async () => {
  const reports = []
  const plugin = loadPlugin({
    storage: storageWithAccounts([makeAccount({ ...FAR })]),
    prefs: { registerProviders: false },
    fetch: async (url, init) => {
      const path = pathOf(url)
      if (path === '/v2/activity/growth/tasks') {
        if (init.headers && init.headers['X-Client-Platform'] === 'miniprogram') return apiResponse({ tasks: [] })
        return apiResponse({ tasks: [{ task_code: 'Buddy_APP_Click', title: '体验发现应用', accept_status: 'accepted', task_type: 'single', progress: { current: reports.length ? 1 : 0, target: 1 } }] })
      }
      if (path === '/v2/activity/growth/subscribe-task/status') return apiResponse({})
      if (path === '/v2/report') { reports.push(JSON.parse(init.body)); return apiResponse({}) }
      if (path.endsWith('/claim')) return apiResponse({ credit: 50 })
      return apiResponse({})
    },
  })
  await plugin.settle()
  await plugin.exports.run_tasks({ action: 'tasks' })
  const job = await waitJob(plugin)
  assert.equal(job.state, 'done', job.message)
  assert.equal(reports.length, 1)
  assert.deepEqual(reports[0].map((e) => e.eventCode), ['buddyapp_discover_click', 'buddyapp_show', 'buddyapp_enter_click', 'buddyapp_auth_confirm_click', 'buddyapp_bindaccount_skip_click'])
  assert.equal(reports[0][0].extName, 'workbuddy-desktop')
  assert.equal(reports[0][2].isFirstPage, true)
})

test('growth row manual judgement: a mini-program task with a known spec is runnable; an unknown task is manual', async () => {
  const p = loadPlugin({
    storage: storageWithAccounts([makeAccount({ ...FAR })]),
    prefs: { registerProviders: false },
    fetch: async (url, init) => {
      const path = pathOf(url)
      if (path === '/v2/activity/growth/tasks') {
        if (init.headers && init.headers['X-Client-Platform'] === 'miniprogram') return apiResponse({ tasks: [{ task_code: 'Sequential_Tasks_2', title: '小程序专家对话', accept_status: 'accepted', task_type: 'single', progress: { current: 0, target: 1 } }, { task_code: 'Future_Unknown', title: '未来任务', accept_status: 'accepted', task_type: 'single', progress: { current: 0, target: 1 } }] })
        return apiResponse({ tasks: [] })
      }
      return apiResponse({})
    },
  })
  await p.settle()
  const reply = await p.sendFromPanel({ type: 'tasks.list' }, (m) => m.type === 'tasklist')
  const byCode = Object.fromEntries(reply.data.accounts[0].tasks.map((t) => [t.code, t]))
  assert.equal(byCode.Sequential_Tasks_2.manual, false)
  assert.equal(byCode.Sequential_Tasks_2.runnable, true)
  assert.equal(byCode.Future_Unknown.manual, true)
  assert.equal(byCode.Future_Unknown.runnable, false)
})

test('campaignApp preference defaults off, saves through prefs.save (tasks scope) and shows in the snapshot', async () => {
  const plugin = loadPlugin({ storage: storageWithAccounts([makeAccount({ ...FAR })]), prefs: { registerProviders: false } })
  await plugin.settle()
  const snap0 = await plugin.sendFromPanel({ type: 'hello' }, (m) => m.type === 'snapshot')
  assert.equal(snap0.data.settings.campaignApp, false)
  const saved = await plugin.sendFromPanel({ type: 'prefs.save', scope: 'tasks', prefs: { campaignApp: true } }, (m) => m.type === 'snapshot')
  assert.equal(saved.data.settings.campaignApp, true)
  assert.equal(plugin.store.get('prefs').campaignApp, true)
  // other scopes do not patch it
  await plugin.sendFromPanel({ type: 'prefs.save', scope: 'general', prefs: { campaignApp: false } }, (m) => m.type === 'snapshot')
  assert.equal(plugin.store.get('prefs').campaignApp, true)
})

// ---- Panel rendering -----------------------------------------------------------------

function panelRowHelpers() {
  const code = readFileSync(new URL('../sh.kettu/ui/panel.js', import.meta.url), 'utf8')
  const cut = (start, end) => { const a = code.indexOf(start), b = code.indexOf(end, a); assert.ok(a >= 0 && b > a, 'missing ' + start); return code.slice(a, b) }
  const doc = createFakeDocument()
  const posts = []
  const body = [
    cut('const STR = {', '\nconst ICONS = {'),
    'let currentLang = "zh"; const lang = () => currentLang; const state = { taskConfirmApp: "", confirmCampaignApp: false }; let renders = 0;',
    'const post = (m) => outPosts.push(m); const showToast = () => {}; const render = () => { renders++; };',
    'function icon(name, size) { return document.createElement("span"); }',
    cut('function t(key, vars) {', 'function el(tag, attrs) {'),
    cut('function el(tag, attrs) {', 'function icon(name, size) {'),
    cut('function taskStatusKey(status) {', 'function renderTaskListBody(snap, data) {'),
    cut('function taskCategoryKey(cat) {', 'function taskMatch(t, query) {'),
    '; return { renderTaskRow, state, renders: () => renders, setLang: (l) => { currentLang = l } }',
  ].join('\n')
  const ui = new Function('document', 'outPosts', body)(doc, posts)
  const textOf = (node) => { if (!node) return ''; let out = String(node._text || ''); for (const c of node.children || []) out += ' ' + textOf(c); return out.replace(/\s+/g, ' ').trim() }
  ui.posts = posts
  return { ui, textOf }
}

test('panel task row: campaign runnable shows 执行活动任务; app needs a second click (再点一次确认) before it runs; invite has no button', () => {
  const { ui, textOf } = panelRowHelpers()
  const rec = { accountId: 'a', accountName: '主号' }
  const clickButton = (node) => { const btns = node.querySelectorAll('button'); assert.equal(btns.length, 1); btns[0].click() }
  const expert = { code: 'expert', title: '召唤专家并对话', category: 'campaign', campaign: 'campaign_starbucks_2026', taskType: 'expert', status: 'open', current: 0, target: 1, claimable: false, manual: false, runnable: true, hint: '' }
  const row = textOf(ui.renderTaskRow(rec, expert, false))
  assert.ok(row.includes('执行活动任务'), row)
  clickButton(ui.renderTaskRow(rec, expert, false))
  assert.deepEqual(ui.posts.at(-1), { type: 'tasks.run', action: 'task', campaign: 'campaign_starbucks_2026', task: 'expert', id: 'a', includeApp: undefined })
  // app runnable (switch on): first click arms the button, second click posts includeApp: true
  const app = { ...expert, code: 'app', title: '解锁 App 强大能力', taskType: 'app', runnable: true }
  const firstText = textOf(ui.renderTaskRow(rec, app, false))
  assert.ok(firstText.includes('执行 App 任务'), firstText)
  const before = ui.posts.length
  clickButton(ui.renderTaskRow(rec, app, false))
  assert.equal(ui.posts.length, before, 'first click only arms the button')
  assert.equal(ui.state.taskConfirmApp, 'a:campaign_starbucks_2026:app')
  const armedText = textOf(ui.renderTaskRow(rec, app, false))
  assert.ok(armedText.includes('再点一次确认'), armedText)
  assert.ok(armedText.includes('会创建一次 App 云端会话'), 'the confirmation explains what will happen')
  clickButton(ui.renderTaskRow(rec, app, false))
  assert.equal(ui.posts.length, before + 1)
  assert.equal(ui.posts.at(-1).action, 'task')
  assert.equal(ui.posts.at(-1).campaign, 'campaign_starbucks_2026')
  assert.equal(ui.posts.at(-1).task, 'app')
  assert.equal(ui.posts.at(-1).includeApp, true)
  assert.equal(ui.state.taskConfirmApp, '', 'armed state is cleared after running')
  // completed campaign → claim
  const done = { ...expert, status: 'completed', current: 1, claimable: true, runnable: false }
  assert.ok(textOf(ui.renderTaskRow(rec, done, false)).includes('领取活动奖励'))
  clickButton(ui.renderTaskRow(rec, done, false))
  assert.deepEqual(ui.posts.at(-1), { type: 'tasks.run', action: 'campaign_claim', campaign: 'campaign_starbucks_2026', task: 'expert', id: 'a' })
  // invite manual: no action button
  const invite = { ...expert, code: 'invite', title: '邀请好友', taskType: 'invite', manual: true, manualReason: 'person', runnable: false, hint: '邀请好友加入活动后自动计分，需本人邀请' }
  const inviteRow = ui.renderTaskRow(rec, invite, false)
  assert.equal(inviteRow.querySelectorAll('button').length, 0)
  assert.ok(textOf(inviteRow).includes('需手动'))
  // English copy exists for both languages
  ui.setLang('en')
  assert.ok(textOf(ui.renderTaskRow(rec, app, false)).includes('Run App task'))
  assert.ok(textOf(ui.renderTaskRow(rec, expert, false)).includes('Run campaign task'))
})

test('panel task row: a not-yet-runnable campaign task has no button when the App switch is off but says why', () => {
  const code = readFileSync(new URL('../sh.kettu/ui/panel.js', import.meta.url), 'utf8')
  const cut = (start, end) => { const a = code.indexOf(start), b = code.indexOf(end, a); assert.ok(a >= 0 && b > a, 'missing ' + start); return code.slice(a, b) }
  const doc = createFakeDocument()
  const body = [
    cut('const STR = {', '\nconst ICONS = {'), 'let currentLang = "zh"; const lang = () => currentLang; const state = {}; const post = () => {}; const showToast = () => {};',
    'function icon(name, size) { return document.createElement("span"); }',
    cut('function t(key, vars) {', 'function el(tag, attrs) {'), cut('function el(tag, attrs) {', 'function icon(name, size) {'),
    cut('function taskStatusKey(status) {', 'function renderTaskListBody(snap, data) {'), cut('function taskCategoryKey(cat) {', 'function taskMatch(t, query) {'),
    '; return { renderTaskRow }',
  ].join('\n')
  const ui = new Function('document', body)(doc)
  const app = { code: 'app', title: '解锁 App 强大能力', category: 'campaign', campaign: 'campaign_starbucks_2026', taskType: 'app', status: 'open', current: 0, target: 1, claimable: false, manual: false, runnable: false, hint: 'App 对话会消耗积分，默认关闭；开启「活动 App 对话」后可执行' }
  const row = ui.renderTaskRow({ accountId: 'a' }, app, false)
  assert.equal(row.querySelectorAll('button').length, 0)
  assert.ok(row.children.length > 0)
})

// ---- Single-task entries, campaign-scoped runs and panel wiring ------------------------

test('single task: an unknown campaign code is a skip (not open); chat campaign code stops reporting at the target; "<campaign>/<task>" narrows the run', async () => {
  // unknown activity code: nothing ran, no request to an unknown activity
  const calls = []
  const p = loadPlugin({
    storage: storageWithAccounts([makeAccount({ ...FAR })]),
    prefs: { registerProviders: false },
    fetch: async (url, init) => {
      calls.push(url)
      return { status: 410, headers: {}, body: '' }
    },
  })
  await p.settle()
  await p.exports.run_tasks({ action: 'task', task: 'no_such_activity/ai_chat' })
  const job = await waitJob(p)
  assert.equal(job.state, 'done', job.message)
  assert.ok(job.results[0].text.includes('当前不处理'), job.results[0].text)

  // chat: the mock portal moves progress on each report, so the loop must stop at target 3 and never overshoot
  const st = portalState()
  st.rows.campaign_starbucks_2026.progress = { expert: 1, invite: 0 }
  st.rows.campaign_starbucks_2026.claimed = { expert: true }
  st.rows.campaign_reporter_2026.progress = {}
  st.rows.campaign_reporter_2026.claimed = {}
  let chatReports = 0
  const { fetch } = campaignFetch(st, {
    onReport(events, u) {
      if (u.href.startsWith('https://www.codebuddy.cn') && events.some((e) => e.eventCode === 'chat_request_send' && !e.skillId && !e.expertId)) {
        chatReports++
        st.rows.campaign_starbucks_2026.progress.ai_chat = (st.rows.campaign_starbucks_2026.progress.ai_chat || 0) + 1
      }
    },
  })
  // expert is already claimed and app is off, so only ai_chat runs; the other campaign is out of scope.
  const p2 = loadPlugin({
    storage: storageWithAccounts([makeAccount({ ...FAR })]),
    prefs: { registerProviders: false },
    fetch: async (url, init) => (pathOf(url) === '/v2/as/conversations/' ? apiResponse({}) : fetch(url, init)),
  })
  await p2.settle()
  await p2.exports.run_tasks({ action: 'task', task: 'campaign_starbucks_2026/ai_chat' })
  const job2 = await waitJob(p2)
  assert.equal(job2.state, 'done', job2.message)
  assert.ok(job2.results[0].text.includes('任务 campaign_starbucks_2026/ai_chat：已领奖 +100 积分'), job2.results[0].text)
  assert.equal(chatReports, 3, 'one report per unit until the target, then stop')
  assert.equal(st.rows.campaign_starbucks_2026.progress.ai_chat, 3)
  assert.equal(st.rows.campaign_reporter_2026.claimed.expert_chat, undefined, 'other campaign untouched')
})

test('single campaign task: already claimed reports 已经领过 without any new claim or report', async () => {
  const st = portalState()
  st.rows.campaign_starbucks_2026.progress = { ai_chat: 3, expert: 1, app: 0, invite: 0 }
  st.rows.campaign_starbucks_2026.claimed = { ai_chat: true, expert: true }
  const { fetch, reports, calls } = campaignFetch(st)
  const p = loadPlugin({ storage: storageWithAccounts([makeAccount({ ...FAR })]), prefs: { registerProviders: false }, fetch })
  await p.settle()
  await p.exports.run_tasks({ action: 'task', task: 'expert' })
  const job = await waitJob(p)
  assert.equal(job.state, 'done', job.message)
  assert.ok(job.results[0].text.includes('已经领过'), job.results[0].text)
  assert.equal(reports.length, 0)
  assert.ok(!calls.some((c) => c.path.endsWith('/claim')), 'no claim for an already claimed task')
})

test('panel wiring: campaign action button asks twice when campaignApp is off, then runs with includeApp=true; an enabled switch posts campaign at once', () => {
  const code = readFileSync(new URL('../sh.kettu/ui/panel.js', import.meta.url), 'utf8')
  const cut = (start, end) => { const a = code.indexOf(start), b = code.indexOf(end, a); assert.ok(a >= 0 && b > a, 'missing ' + start); return code.slice(a, b) }
  const doc = createFakeDocument()
  const body = [
    cut('const STR = {', '\nconst ICONS = {'),
    'let currentLang = "zh"; const lang = () => currentLang;',
    'const state = { snap: { settings: { campaignApp: false }, accounts: [], busy: false }, confirmCampaignApp: false, taskList: null, taskFilter: { account: "", status: "all" }, taskQuery: "" };',
    'let renders = 0; const render = () => { renders++; }; const post = (m) => outPosts.push(m); const showToast = () => {};',
    cut('function t(key, vars) {', 'function el(tag, attrs) {'),
    cut('function el(tag, attrs) {', 'function icon(name, size) {'),
    'function icon(name, size) { return document.createElement("span"); }',
    cut('function actionLabel(action) {', 'function jobHeadline(job) {'),
    cut('const TASK_ACTIONS = [', 'function renderJobCard(job) {'),
    // renderTasks + the helpers it touches (no other i18n keys are needed by these lines)
    cut('function renderTasks(panel) {', "  // Live task list (growth / mini program / campaign) with progress and one-click run / claim."),
    '  panel.replaceChildren.apply(panel, kids)', '}',
    '; return { renderTasks, state, renders: () => renders }',
  ].join('\n')
  const posts = []
  const ui = new Function('document', 'outPosts', body)(doc, posts)
  const textOf = (n) => { if (!n) return ''; let o = String(n._text || ''); for (const c of n.children || []) o += ' ' + textOf(c); return o.replace(/\s+/g, ' ').trim() }
  const host = doc.createElement('section')
  ui.renderTasks(host)
  const findBtn = () => host.querySelectorAll('button').find((b) => textOf(b).includes('活动任务') || textOf(b).includes('再点一次确认'))
  let btn = findBtn()
  assert.ok(btn, 'campaign action button rendered: ' + host.querySelectorAll('button').map(textOf).join(' | '))
  btn.click()
  assert.equal(posts.length, 0, 'first click only arms the confirmation')
  assert.equal(ui.state.confirmCampaignApp, true)
  assert.ok(ui.renders() >= 1)
  ui.renderTasks(host)
  assert.ok(textOf(host).includes('再点一次确认'), 'armed button copy: ' + textOf(host))
  assert.ok(textOf(host).includes('会创建一次 App 云端会话'), 'the consequence is explained next to the button')
  findBtn().click()
  assert.equal(posts.at(-1).type, 'tasks.run')
  assert.equal(posts.at(-1).action, 'campaign')
  assert.equal(posts.at(-1).includeApp, true)
  assert.equal(ui.state.confirmCampaignApp, false)
  // Switch on: one click runs the campaign action without the App confirmation.
  ui.state.snap.settings.campaignApp = true
  posts.length = 0
  findBtn().click()
  assert.deepEqual(posts, [{ type: 'tasks.run', action: 'campaign' }])
})
