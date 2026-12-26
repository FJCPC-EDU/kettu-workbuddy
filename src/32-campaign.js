// kettu-workbuddy — operational activity ("campaign") task engine.
// Protocol notes: magpie-workbuddy-plus campaign.mjs (MIT) and workbuddy2api-hub
// backend/wb_tasks.py CAMPAIGN_SPECS / run_campaign_tasks (MIT). The portal lives on the
// mini-program host (www.codebuddy.cn); the App conversation task creates a real cloud App
// session on copilot.tencent.com and runs one ACP turn until "end_turn". A task that a
// person must do (invite a friend) is never faked; it stays manual in the list.

'use strict'

const WB_CAMPAIGN_APP_BASE = 'https://copilot.tencent.com'
const WB_CAMPAIGN_APP_PROMPT = '你只需要回复"Hi"'
const WB_CAMPAIGN_APP_BOX_DOMAINS = ['tencent.com', 'codebuddy.cn', 'workbuddy.cn', 'workbuddy.agentos-worker.net']
const WB_CAMPAIGN_ACTION_KINDS = ['chat', 'expert', 'skill', 'desktop', 'app']
const WB_CAMPAIGN_PICK_CATEGORY = '16-BackToSchool'
const WB_CAMPAIGN_SELF_EXPERT = ['WorkspaceBuilder', '工作台搭建师']

function wbCampaignClosedError(status, code) {
  return wbErr('活动已结束', { closed: true, status: status, code: code })
}

/** True when a portal answer says the activity is over (HTTP 410 or business code 12331). */
function wbCampaignIsClosed(e) {
  return !!(e && (e.closed === true || (!e.limited && !e.restricted && !wbDropped(e) && (e.status === 410 || Number(e.code) === 12331))))
}

/** True when a portal endpoint says the activity is over (HTTP 410 or business code 12331). */
function wbCampaignEnded(status, env) {
  const code = env && env.code !== undefined && env.code !== null ? Number(env.code) : 0
  return status === 410 || code === 12331
}

/** Stops the whole campaign round: the account was restricted, rate limited or the link dropped. */
function wbCampaignFatal(e) {
  return !!(e && (e.restricted === true || e.limited === true || wbDropped(e)))
}

function wbCampaignDone(row) {
  return !!(row && (row.completed_at || (Number(row.progress) || 0) >= (Number(row.target) || 1)))
}

/** GET /portal/activity/config?activity_code=… — in_period must be true before any task is touched. */
async function wbCampaignConfig(account, campaign) {
  const res = await wbHttp(WB_CAMPAIGN_BASE + '/portal/activity/config?activity_code=' + encodeURIComponent(campaign), {
    method: 'GET',
    headers: wbCampaignHeaders(account),
    timeoutMs: 15000,
  })
  const env = wbParseEnvelope(res)
  const code = env.code !== undefined && env.code !== null ? Number(env.code) : 0
  if (res.status === 410 || code === 12331) throw wbCampaignClosedError(res.status, code)
  if (res.status >= 400 || (code && !Number.isNaN(code))) {
    const said = env.msg || env.message || ('HTTP ' + res.status)
    if (res.status === 429) throw wbErr('活动配置接口限流（HTTP 429）', { status: 429, limited: true, said: said })
    if (wbIsRestricted(res.status, env)) throw wbErr('活动配置接口：账号被上游限制（' + said + '）', { status: res.status, code: env.code, restricted: true, said: said })
    if (res.status === 401) throw wbErr('活动配置接口拒绝登录（HTTP 401）', { status: 401, said: said })
    throw wbErr('活动配置读取失败（HTTP ' + res.status + (env.code ? ', code ' + env.code : '') + '）', { status: res.status, code: env.code, said: said })
  }
  return env.data && typeof env.data === 'object' ? env.data : {}
}

/** Task rows by task_code from /portal/activity/tasks data (definitions + progress merged). */
function wbCampaignRowMap(data) {
  const progress = {}
  for (const p of Array.isArray(data && data.progress) ? data.progress : []) if (p && p.task_code) progress[p.task_code] = p
  const rows = new Map()
  for (const t of Array.isArray(data && data.tasks) ? data.tasks : []) {
    if (!t || !t.task_code) continue
    const p = progress[t.task_code] || {}
    const target = Number(t.target_count !== undefined ? t.target_count : t.target) || 0
    // The portal stores the value as `progress`; some responses use `current` / flat counters.
    const rawCurrent = p.progress !== undefined ? p.progress : p.current !== undefined ? p.current : p.value !== undefined ? p.value : 0
    rows.set(t.task_code, {
      target: target || 1,
      credit: Number(t.reward_credit) || 0,
      needView: t.need_view !== false,
      progress: Number(rawCurrent) || 0,
      completed_at: p.completed_at || '',
      claimed_at: p.claimed_at || '',
      viewed_at: p.viewed_at || '',
    })
  }
  return rows
}

async function wbCampaignViewed(account, campaign, code) {
  const q = '?activity_code=' + encodeURIComponent(campaign)
  const got = await wbCampaignPost(account, '/portal/activity/tasks/' + encodeURIComponent(code) + '/viewed' + q)
  if (!got.ok) throw wbErr('活动任务标记已看失败：' + (got.said || '未知原因'), { status: 400, said: got.said })
  return true
}

/** Bounded poll after an event: read the task rows again until reached or tries run out. */
async function wbCampaignPoll(account, spec, code, target, options, tries) {
  const opts = options || {}
  const sleep = opts.sleep || wbSleep
  const wait = opts.poll !== undefined ? opts.poll : 3000
  const first = await wbCampaignTasks(account, spec.code).then((data) => wbCampaignRowMap(data).get(code) || null).catch((e) => {
    if (wbCampaignIsClosed(e) || wbCampaignFatal(e)) throw e
    return null
  })
  if (first && (first.completed_at || (first.progress || 0) >= (target || 1))) return first
  let row = first
  for (let attempt = 0; attempt < (tries || 5); attempt++) {
    await sleep(wait)
    let rows
    try {
      rows = wbCampaignRowMap(await wbCampaignTasks(account, spec.code))
    } catch (e) {
      if (wbCampaignIsClosed(e) || wbCampaignFatal(e)) throw e
      continue
    }
    row = rows.get(code) || null
    if (!row || row.completed_at || (row.progress || 0) >= (target || 1)) break
  }
  return row || { target: target || 1, credit: 0, needView: false, progress: 0, completed_at: '', claimed_at: '' }
}

function wbCampaignPage(spec) {
  const page = (spec && spec.page) || {}
  return { pageURL: page.url || '', pageName: page.name || '' }
}

async function wbCampaignChatEvent(spec) {
  const page = wbCampaignPage(spec)
  const conversationId = await wbUuid()
  const requestId = await wbHex32()
  return Object.assign({}, page, {
    eventCode: 'chat_request_send', mode: 'chat', inputLength: 12, isPlan: false,
    isAutoExecuteTerminal: false, isAutoModify: false, codebaseEnable: false, maxToken: 0,
    maxSteps: 500, temperature: 0, maxRetries: 0, mentionContexts: [], knowledgeId: [],
    knowledgeName: [], codebaseId: '', mentionContextCount: 0, command: '', recommendId: '',
    skillId: '', skillCount: 0, totalCount: 0, conversationId: conversationId, requestId: requestId,
    traceId: requestId, rootRequestId: requestId, parentConversationId: conversationId,
    messageId: 'msg-' + requestId.slice(-8), agentName: 'mp', agentType: 'main',
    'codebuddy.session_id': conversationId, 'codebuddy.conversation_request_id': requestId,
  })
}

async function wbCampaignExpertEvents(spec, id, name) {
  const page = wbCampaignPage(spec)
  const conversationId = await wbUuid()
  const requestId = await wbHex32()
  const common = Object.assign({}, page, { id: id, name: name, expertTitle: name })
  return [
    Object.assign({}, common, { eventCode: 'expert_summon_click', type: WB_CAMPAIGN_PICK_CATEGORY, position: 0 }),
    Object.assign({}, common, { eventCode: 'expert_summoned' }),
    Object.assign({}, common, { eventCode: 'expert_actual_use', type: WB_CAMPAIGN_PICK_CATEGORY, characterCount: 14, expertType: 'builtin' }),
    Object.assign({}, page, {
      eventCode: 'chat_request_send', inputLength: 14, isPlan: false, isAutoExecuteTerminal: false, isAutoModify: false,
      codebaseEnable: false, maxToken: 0, maxSteps: 500, temperature: 0, maxRetries: 0, mentionContexts: [],
      knowledgeId: [], knowledgeName: [], codebaseId: '', mentionContextCount: 0, command: '', recommendId: '',
      skillId: '', skillCount: 0, totalCount: 0, conversationId: conversationId, requestId: requestId, expertId: id, expertName: name,
      'codebuddy.session_id': conversationId, 'codebuddy.conversation_request_id': requestId,
    }),
  ]
}

async function wbCampaignSkillEvents(spec, id, name) {
  const page = wbCampaignPage(spec)
  const conversationId = await wbUuid()
  const requestId = await wbHex32()
  return [
    Object.assign({}, page, { eventCode: 'skill_info', id: name, skillId: id, skillName: name, skillType: 'market', skillSource: 'market', position: 0, conversationId: conversationId }),
    Object.assign({}, page, {
      eventCode: 'chat_request_send', inputLength: 14, isPlan: false, isAutoExecuteTerminal: false, isAutoModify: false,
      codebaseEnable: false, maxToken: 0, maxSteps: 500, temperature: 0, maxRetries: 0, mentionContexts: [],
      knowledgeId: [], knowledgeName: [], codebaseId: '', mentionContextCount: 0, command: '', recommendId: '',
      skillId: id, skillCount: 1, totalCount: 0, conversationId: conversationId, requestId: requestId, agentName: 'mp', agentType: 'main',
      'codebuddy.session_id': conversationId, 'codebuddy.conversation_request_id': requestId,
    }),
  ]
}

async function wbCampaignDesktopEvent(caseId) {
  const item = WB_CAMPAIGN_CASES[caseId]
  if (!item) return null
  return {
    eventCode: 'playbook_prompt_send', id: item.event_id, name: item.name,
    type: item.type, promptLength: item.prompt_length, isOfficial: 1, source: 'discover', query: '', ext1: 'discover',
    requestId: await wbHex32(), conversationId: await wbUuid(),
  }
}

/** A real expert from the mini-program category list; falls back to the stable WorkspaceBuilder. */
async function wbCampaignPickExpert(account) {
  try {
    const desktop = await wbChannel('desktop', account, '')
    const payload = await wbRequest(account, 'POST', '/v2/operation-platform/market/expert/list', {
      base: WB_CAMPAIGN_BASE,
      headers: Object.assign({}, desktop.headers),
      body: {
        edition_mode: 'all,domestic', page: 1, page_size: 20, sort_by: 'use_count', sort_order: 'desc',
        categories: [WB_CAMPAIGN_PICK_CATEGORY], expert_type: 'agent',
      },
    })
    const experts = (payload && payload.experts) || []
    for (const e of experts) {
      const id = e && (e.expert_id || e.id)
      if (!id) continue
      const name = wbDisplayText(e.display_name_zh) || e.name || id
      return [String(id), String(name)]
    }
  } catch (e) {
    if (e && e.restricted) throw e
  }
  return WB_CAMPAIGN_SELF_EXPERT.slice()
}

// ---- App campaign conversation (cloud App session + one ACP turn) ---------------------------

/** SHA-1 hex of an ASCII string (the App client's machine id; Kettu's crypto only has sha256). */
function wbSha1Hex(input) {
  const bytes = []
  const s = String(input || '')
  for (let i = 0; i < s.length; i++) bytes.push(s.charCodeAt(i) & 0xff)
  const bitLen = bytes.length * 8
  bytes.push(0x80)
  while (bytes.length % 64 !== 56) bytes.push(0)
  const hi = Math.floor(bitLen / 0x100000000) & 0xffffffff
  const lo = bitLen >>> 0
  bytes.push((hi >>> 24) & 0xff, (hi >>> 16) & 0xff, (hi >>> 8) & 0xff, hi & 0xff, (lo >>> 24) & 0xff, (lo >>> 16) & 0xff, (lo >>> 8) & 0xff, lo & 0xff)
  const h0 = 0x67452301, h1 = 0xefcdab89, h2 = 0x98badcfe, h3 = 0x10325476, h4 = 0xc3d2e1f0
  const w = new Array(80)
  let a = h0, b = h1, c = h2, d = h3, e = h4
  for (let off = 0; off < bytes.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = ((bytes[off + i * 4] << 24) | (bytes[off + i * 4 + 1] << 16) | (bytes[off + i * 4 + 2] << 8) | bytes[off + i * 4 + 3]) >>> 0
    for (let i = 16; i < 80; i++) {
      const t = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]
      w[i] = ((t << 1) | (t >>> 31)) >>> 0
    }
    let aa = a, bb = b, cc = c, dd = d, ee = e
    for (let i = 0; i < 80; i++) {
      let f, k
      if (i < 20) { f = (bb & cc) | (~bb & dd); k = 0x5a827999 }
      else if (i < 40) { f = bb ^ cc ^ dd; k = 0x6ed9eba1 }
      else if (i < 60) { f = (bb & cc) | (bb & dd) | (cc & dd); k = 0x8f1bbcdc }
      else { f = bb ^ cc ^ dd; k = 0xca62c1d6 }
      const temp = (((aa << 5) | (aa >>> 27)) + f + ee + k + w[i]) >>> 0
      ee = dd; dd = cc; cc = ((bb << 30) | (bb >>> 2)) >>> 0; bb = aa; aa = temp
    }
    a = (a + aa) >>> 0; b = (b + bb) >>> 0; c = (c + cc) >>> 0; d = (d + dd) >>> 0; e = (e + ee) >>> 0
  }
  const hex = (n) => ('00000000' + (n >>> 0).toString(16)).slice(-8)
  return hex(a) + hex(b) + hex(c) + hex(d) + hex(e)
}

function wbCampaignAppMachine(uid) {
  return wbSha1Hex('workbuddy-app-machine:' + String(uid || '')).slice(0, 8)
}

/** Only an https box URL on an official domain (no userinfo, port or query) may receive the session token. */
function wbCampaignAppBox(raw) {
  const s = String(raw || '').trim()
  const m = /^https:\/\/([^\/?#]+)(\/[^?#]*)?$/i.exec(s)
  if (!m) return null
  const hostPort = m[1]
  if (hostPort.indexOf('@') >= 0) return null
  let host = hostPort
  let port = ''
  const pm = /^([^:]+):(\d+)$/.exec(hostPort)
  if (pm) { host = pm[1]; port = pm[2] } else if (hostPort.indexOf(':') >= 0) return null
  if (port && port !== '443') return null
  host = host.toLowerCase()
  if (!host || host.indexOf('..') >= 0 || /\s/.test(host)) return null
  if (!WB_CAMPAIGN_APP_BOX_DOMAINS.some((domain) => host === domain || host.endsWith('.' + domain))) return null
  const path = m[2] ? m[2].replace(/\/+$/, '') : ''
  return 'https://' + hostPort.toLowerCase() + path
}

function wbCampaignAppHeaders(token, uid, accept) {
  return {
    Authorization: 'Bearer ' + token, 'X-User-Id': uid, 'User-Agent': 'WorkBuddyApp/2.8.0', 'Content-Type': 'application/json',
    'X-Client-Version': '2.8.0', 'X-Client-Product': 'workbuddy-app', 'X-Client-Platform': 'android', Accept: accept,
  }
}

function wbHeaderOf(headers, name) {
  if (!headers || typeof headers !== 'object') return ''
  const want = String(name).toLowerCase()
  for (const key of Object.keys(headers)) if (key.toLowerCase() === want) return String(headers[key] == null ? '' : headers[key])
  return ''
}

/**
 * The App task counts a finished cloud App conversation, not a report event: create the App
 * conversation, then run one ACP turn in its sandbox and wait for "stopReason":"end_turn"
 * (magpie-workbuddy-plus campaign.mjs appChat). Read through network.open + network.read so
 * the stream is consumed as it arrives and closed the moment end_turn is seen.
 */
async function wbCampaignAppChat(account, ctx) {
  const a = await wbEnsureFresh(account)
  const uid = String(a.uid || '')
  if (!a.access) throw wbErr('App 会话缺少登录令牌，无法创建会话', { status: 401 })
  const created = await wbHttp(WB_CAMPAIGN_APP_BASE + '/v2/as/conversations/', {
    method: 'POST',
    headers: wbCampaignAppHeaders(a.access, uid, 'application/json'),
    body: JSON.stringify({ name: '开始新对话', conversationOrigin: 'agents' }),
    timeoutMs: 20000,
  })
  const env = wbParseEnvelope(created)
  const createCode = env.code !== undefined && env.code !== null ? Number(env.code) : 0
  if (created.status >= 400 || (createCode && !Number.isNaN(createCode))) {
    const said = env.msg || env.message || ('HTTP ' + created.status)
    if (created.status === 429) throw wbErr('创建 App 会话被限流（HTTP 429）', { status: 429, limited: true, said: said })
    if (wbIsRestricted(created.status, env)) throw wbErr('创建 App 会话：账号被上游限制（' + said + '）', { status: created.status, code: env.code, restricted: true, said: said })
    throw wbErr('创建 App 会话失败（HTTP ' + created.status + '：' + wbScrubText(said, account) + '）', { status: 500, said: said })
  }
  const session = env.data && env.data.session ? env.data.session : null
  if (!session || !session.boxUrl || !session.token) throw wbErr('App 会话缺少 boxUrl 或会话令牌', { status: 502 })
  const box = wbCampaignAppBox(session.boxUrl)
  if (!box) throw wbErr('App 会话返回了不受信任的 boxUrl，已拒绝向其发送会话令牌', { status: 502 })

  const span = (await wbHex32()).slice(0, 16)
  const info = {
    ideType: 'WorkBuddy_APP', ideName: 'app_cloud', ideVersion: '2.8.0', extName: 'WorkBuddy_APP', extVersion: '2.8.0',
    machineId: wbCampaignAppMachine(uid), userId: uid,
  }
  const meta = { 'codebuddy.ai': { telemetryClientInfo: info } }
  const body = {
    initialize: { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'WorkBuddyApp', version: '2.8.0' } } },
    sessionNew: { jsonrpc: '2.0', id: 2, method: 'session/new', params: { cwd: '/workspace', mcpServers: [], _meta: meta } },
    prompt: { jsonrpc: '2.0', id: 3, method: 'session/prompt', params: { prompt: [{ type: 'text', text: WB_CAMPAIGN_APP_PROMPT }], _meta: meta } },
  }
  const headers = Object.assign({}, wbCampaignAppHeaders(session.token, uid, 'application/json, text/event-stream'), {
    'X-Span-Id': span,
    'X-Client-Request-Id': 'sse_' + (await wbHex32()).slice(0, 10),
    Traceparent: '00-' + (await wbHex32()) + '-' + span + '-01',
  })
  let res
  try {
    res = await kettu.call('network.open', box + '/acp/bootstrap?includeUserEcho=true', {
      method: 'POST', headers: headers, body: JSON.stringify(body), timeoutMs: 30000, redirect: 'manual',
    })
  } catch (e) {
    throw wbErr('App 会话启动请求失败：' + wbScrubText(e && e.message ? e.message : String(e), account), { network: true })
  }
  if (!res || typeof res.status !== 'number' || res.status <= 0) throw wbErr('App 会话启动没有返回响应', { network: true, status: 0 })
  const handle = res.handle
  if (res.status < 200 || res.status >= 300 || !handle) {
    if (handle) await kettu.call('network.close', handle).catch(() => {})
    throw wbErr('App 会话启动失败（HTTP ' + res.status + '）', { status: 502 })
  }
  if (!wbHeaderOf(res.headers, 'acp-connection-id')) {
    await kettu.call('network.close', handle).catch(() => {})
    throw wbErr('App 会话启动响应缺少 Acp-Connection-Id（HTTP ' + res.status + '）', { status: 502 })
  }
  const endTurn = /"stopReason"\s*:\s*"end_turn"/
  const deadline = Date.now() + 120000
  const maxChars = 512 * 1024
  let stream = ''
  let closed = false
  const closeHandle = async () => {
    if (closed) return
    closed = true
    await kettu.call('network.close', handle).catch(() => {})
  }
  try {
    for (let reads = 0; reads < 600; reads++) {
      if (Date.now() > deadline) break
      let part
      try {
        part = await kettu.call('network.read', handle)
      } catch (e) {
        throw wbErr('读取 App 会话输出失败：' + wbScrubText(e && e.message ? e.message : String(e), account), { network: true })
      }
      const data = part && part.data ? String(part.data) : ''
      if (data) {
        stream += data
        if (endTurn.test(stream)) {
          await closeHandle()
          return
        }
        if (stream.length > maxChars) break
      }
      if (!part || part.done) break
    }
  } finally {
    await closeHandle()
  }
  throw wbErr('App 会话未在时限内返回 end_turn，本轮未完成', { status: 504 })
}

/** Emits one campaign criterion for a task (chat / expert / skill / desktop / app) and polls. */
async function wbCampaignFire(account, spec, task, row, options, ctx) {
  const salt = (ctx && ctx.salt) || ''
  const target = task.target || row.target || task.times || 1
  if (task.kind === 'chat') {
    // One chat report per unit, checking the portal between reports so a report never doubles.
    // This bounded loop is the only retry; an event that did not land yet stays for the next run.
    let current = row
    for (let guard = 0; guard < 60; guard++) {
      const before = Number(current.progress) || 0
      if (before >= target) return current
      await wbReport(account, [await wbCampaignChatEvent(spec)], 'mp', salt)
      current = await wbCampaignPoll(account, spec, task.task, target, options, 5)
      if (wbCampaignDone(current) || (Number(current.progress) || 0) <= before) return current
    }
    return current
  }
  if (task.kind === 'expert') {
    let id = task.expert_id || ''
    let name = task.expert_name || ''
    if (!id) {
      const picked = await wbCampaignPickExpert(account)
      id = picked[0]
      name = picked[1]
    }
    await wbReport(account, await wbCampaignExpertEvents(spec, id, name), 'mp', salt)
    return await wbCampaignPoll(account, spec, task.task, target, options, 5)
  }
  if (task.kind === 'skill') {
    await wbReport(account, await wbCampaignSkillEvents(spec, task.skill_id, task.skill_name), 'mp', salt)
    return await wbCampaignPoll(account, spec, task.task, target, options, 5)
  }
  if (task.kind === 'desktop') {
    const ev = await wbCampaignDesktopEvent(task.case_id)
    if (!ev) throw wbErr('未内置灵感案例：' + task.case_id, { status: 400 })
    await wbReport(account, [ev], 'desktop', salt)
    return await wbCampaignPoll(account, spec, task.task, target, options, 6)
  }
  if (task.kind === 'app') {
    await wbCampaignAppChat(account, ctx)
    const poll = Math.max(Number(options.poll) || 0, 5000)
    return await wbCampaignPoll(account, spec, task.task, target, { poll: poll, sleep: options.sleep }, 6)
  }
  return row
}

/**
 * Runs the campaign tasks of one China account (or one campaign / one task when filtered).
 * options: { execute = true, includeApp, campaign, task, poll = 3000, sleep }
 * Returns { tasks, ready, claimed, earned, manual, skipped, pending, appSkipped, errors, items }.
 * A closed campaign (in_period false, HTTP 410, code 12331) is skipped without error; a
 * restricted account, rate limit or dropped link aborts the round so the caller pauses it.
 */
async function wbCampaignRun(account, ctx, options) {
  const opts = options || {}
  const context = ctx || {}
  const execute = opts.execute !== false
  const onlyCampaign = opts.campaign ? String(opts.campaign) : ''
  const onlyTask = opts.task ? String(opts.task) : ''
  const settings = context.settings || {}
  const includeApp = opts.includeApp !== undefined ? opts.includeApp === true : settings.campaignApp === true
  const sleep = opts.sleep || context.sleep || wbSleep
  const pollOpts = { poll: opts.poll !== undefined ? opts.poll : 3000, sleep: sleep }
  const checkpoint = context.checkpoint || (async () => {})
  const note = context.note || (async () => {})
  const out = { tasks: 0, ready: 0, claimed: 0, earned: 0, manual: 0, skipped: 0, pending: 0, appSkipped: 0, errors: [], items: [] }
  if (wbIsKeyAccount(account)) {
    out.skipped = 1
    return out
  }
  const acc = await wbEnsureFresh(account)

  const labelOf = (spec, task) => spec.label + ' · ' + task.label
  const view = async (spec, task) => {
    await wbCampaignViewed(acc, spec.code, task.task)
  }
  const take = async (spec, task, credit) => {
    try {
      const got = await wbCampaignClaim(acc, spec.code, task.task, { sleep: sleep })
      if (got.claimed) {
        out.claimed++
        out.earned += credit
        out.items.push({ campaign: spec.code, task: task.task, label: labelOf(spec, task), outcome: 'claimed', credit: credit })
        await note('活动任务「' + labelOf(spec, task) + '」已领奖' + (credit ? ' +' + credit + ' 积分' : ''), 'ok')
      } else if (got.notMet) {
        // 12304 / 409: the criterion has not landed yet; leave it for the next round, not an error.
        out.pending++
        out.items.push({ campaign: spec.code, task: task.task, label: labelOf(spec, task), outcome: 'pending', credit: credit })
      } else {
        out.errors.push(labelOf(spec, task) + '：' + (got.said || '领奖失败'))
      }
    } catch (e) {
      if (wbCampaignIsClosed(e) || wbCampaignFatal(e) || e.restricted) throw e
      out.errors.push(labelOf(spec, task) + '：' + wbScrubText(e.said || e.message || String(e), account))
    }
  }

  for (const spec of WB_CAMPAIGN_SPECS) {
    if (onlyCampaign && spec.code !== onlyCampaign) continue
    // A filtered single task that is not in the built-in spec can never be issued by the portal.
    if (onlyTask && !spec.tasks.some((task) => task.task === onlyTask)) continue
    const tasks = spec.tasks.filter((task) => !onlyTask || task.task === onlyTask)
    try {
      const config = await wbCampaignConfig(acc, spec.code)
      // Outside its period, or before it starts (in_period !== true): leave it alone.
      if (!config || !config.config || config.config.in_period !== true) {
        out.skipped++
        continue
      }
      const rows = wbCampaignRowMap(await wbCampaignTasks(acc, spec.code))
      if (!rows.size) {
        out.skipped++
        continue
      }
      if (!onlyTask) out.tasks += rows.size
      for (const task of tasks) {
        const row = rows.get(task.task)
        if (!row) continue
        const target = row.target || task.times || 1
        const credit = row.credit || task.credit || 0
        if (row.claimed_at) {
          out.items.push({ campaign: spec.code, task: task.task, label: labelOf(spec, task), outcome: 'done', credit: credit })
          continue
        }
        const label = labelOf(spec, task)
        if (wbCampaignDone(row)) {
          try {
            if (row.needView) await view(spec, task)
          } catch (e) {
            if (wbCampaignIsClosed(e) || wbCampaignFatal(e) || e.restricted) throw e
            out.errors.push(label + '：' + wbScrubText(e.said || e.message || String(e), account))
            continue
          }
          out.ready++
          await take(spec, task, credit)
          continue
        }
        if (!execute) continue
        if (task.kind === 'app' && !includeApp) {
          out.appSkipped++
          out.items.push({ campaign: spec.code, task: task.task, label: label, outcome: 'app-skipped', credit: credit })
          continue
        }
        if (WB_CAMPAIGN_ACTION_KINDS.indexOf(task.kind) < 0) {
          out.manual++
          out.items.push({ campaign: spec.code, task: task.task, label: label, outcome: 'manual', credit: credit })
          continue
        }
        try {
          if (row.needView) await view(spec, task)
          const after = await wbCampaignFire(acc, spec, Object.assign({}, task, { target: target }), row, pollOpts, context)
          if (wbCampaignDone(after)) {
            out.ready++
            await take(spec, task, credit)
          } else {
            out.pending++
            out.items.push({ campaign: spec.code, task: task.task, label: label, outcome: 'pending', credit: credit })
            await note('活动任务「' + label + '」已触发，进度 ' + (Number(after.progress) || 0) + '/' + target + ' 尚未落账，下轮自动补领')
          }
        } catch (e) {
          if (wbCampaignIsClosed(e) || wbCampaignFatal(e) || e.restricted) throw e
          out.errors.push(label + '：' + wbScrubText(e.said || e.message || String(e), account))
        }
      }
    } catch (e) {
      if (wbCampaignIsClosed(e)) {
        out.skipped++
        continue
      }
      if (wbCampaignFatal(e) || e.restricted) throw e
      out.errors.push(spec.label + '：' + wbScrubText(e.said || e.message || String(e), account))
    }
  }
  return out
}

/** One-line summary of a campaign run for jobs and tool answers. */
function wbCampaignSummary(got) {
  if (!got) return '活动任务：无'
  const touched = (got.tasks || 0) + (got.claimed || 0) + (got.pending || 0) + (got.manual || 0) + (got.appSkipped || 0) + ((got.items && got.items.length) || 0)
  if (!touched && !(got.errors && got.errors.length)) return '活动任务：当前没有进行中的活动'
  const parts = ['活动任务：领奖 ' + (got.claimed || 0) + ' 项' + (got.earned ? ' +' + got.earned + ' 积分' : '')]
  if (got.pending) parts.push(got.pending + ' 项待落账')
  if (got.manual) parts.push(got.manual + ' 项需本人完成')
  if (got.appSkipped) parts.push(got.appSkipped + ' 项 App 对话未开启')
  if (got.errors && got.errors.length) parts.push(got.errors.length + ' 项失败')
  return parts.join('，')
}

/** Finds a campaign task spec by its task code (for the single-task entry). */
function wbCampaignTaskSpec(code) {
  for (const spec of WB_CAMPAIGN_SPECS) {
    for (const task of spec.tasks) if (task.task === code) return { spec: spec, task: task }
  }
  return null
}
