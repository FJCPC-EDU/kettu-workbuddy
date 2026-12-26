// kettu-workbuddy — live task list: reads the growth-task list, the mini-program task
// list and the operational activity ("campaign") tasks for each account, keeps a short
// cache and classifies failures so the panel can show what is runnable, claimable or
// needs a person. Read-only: nothing here reports simulated events.
// Protocol notes follow workbuddy2api-hub backend/wb_tasks.py (MIT).

'use strict'

const WB_TASKLIST_TTL_MS = 15 * 1000
const WB_TASKLIST_CACHE_KEY = 'tasks-live'
const WB_CAMPAIGN_BASE = 'https://www.codebuddy.cn'
const WB_CAMPAIGN_HEADERS = {
  'Content-Type': 'application/json',
  Accept: 'application/json',
  'X-Client-Product': 'workbuddy-mp',
  'X-Client-Version': '2.4.0',
  'X-Client-Platform': 'mp-weixin',
  'X-Platform': 'wechatmp',
}
const WB_CAMPAIGN_CSRF = 'https://www.codebuddy.cn'

let wbTaskListMemory = null
let wbTaskListInflight = null

/** Classifies a task-list failure for the panel: restricted / auth / rate / network / upstream. */
function wbTaskErrorKind(e) {
  if (!e) return 'upstream'
  if (e.restricted === true || wbIsRestricted(e.status, { code: e.code, msg: e.said || e.message })) return 'restricted'
  if (e.signInGone === true || wbSignInGone(e) || e.status === 401) return 'auth'
  if (e.limited === true || e.status === 429) return 'rate'
  if (wbDropped(e) || e.network === true) return 'network'
  return 'upstream'
}

/**
 * Task classification (workbuddy2api-hub wb_tasks.py):
 * - claimed: reward already received.
 * - completed: upstream says accept_status 'completed' (progress met, reward not claimed yet).
 * - claimable: progress reached its target while accept_status is still accepted (can claim).
 * - locked / not_accepted (never accepted: reports do not count until accepted) / open.
 */
function wbTaskStatusOf(task) {
  if (!task) return 'open'
  if (task.accept_status === 'claimed') return 'claimed'
  if (task.accept_status === 'completed') return 'completed'
  if (wbTaskCompleted(task)) return 'claimable'
  if (task.locked === true) return 'locked'
  if (task.accept_status === 'not_accepted') return 'not_accepted'
  return 'open'
}

/** Progress parts from either shape upstream uses: `progress: {current, target}` or flat `progress: number` / `current` / `target`. */
function wbTaskProgressParts(task, fallbackTarget) {
  const p = task && task.progress && typeof task.progress === 'object' ? task.progress : {}
  const flat = typeof task.progress === 'number' ? task.progress : 0
  const rawCurrent = p.current !== undefined ? p.current : task && task.current !== undefined ? task.current : flat
  const rawTarget = p.target !== undefined ? p.target : task && task.target !== undefined ? task.target : fallbackTarget || 0
  const current = Number(rawCurrent), target = Number(rawTarget)
  return {
    current: Number.isFinite(current) ? current : 0,
    target: Number.isFinite(target) ? target : fallbackTarget || 0,
  }
}

function wbTaskNeedsManual(task, intl) {
  const code = String(task.task_code || '')
  if (task.locked === true) return 'locked'
  if (task.intl) return 'client-only'
  if (WB_UNREACHABLE.indexOf(code) >= 0) return 'person'
  if (code === WB_FINDER_FOLLOW) return 'follow'
  // A growth task with no executor spec (neither a static spec, a dynamic expert, a mini-program
  // task with a known spec, nor skill_share) needs a person too (matches the task engine's "manual").
  if (code !== 'skill_share' && !wbSpecFor(task)) return 'person'
  return ''
}

/** One task row from an upstream growth/mini-program task for the panel list. */
function wbTaskListRow(task, category) {
  const code = String(task.task_code || '')
  const spec = wbSpecFor(task)
  const parts = wbTaskProgressParts(task, spec && spec.target ? spec.target : 0)
  const status = wbTaskStatusOf(task)
  const done = status === 'claimed' || status === 'completed' || status === 'claimable'
  const manual = status === 'claimed' || status === 'locked' ? '' : wbTaskNeedsManual(task)
  const night = !!(spec && spec.night)
  const hour = wbHour()
  const nightWait = night && hour >= 8 && hour < 23 && !done
  const row = {
    code: code,
    title: String(task.title || (spec && spec.name) || code),
    category: category,
    status: status,
    current: parts.current,
    target: parts.target,
    taskType: String(task.task_type || ''),
    rewardCredit: Number(task.reward_credit) || 0,
    rewardEnergy: Number(task.reward_energy) || 0,
    claimable: status === 'claimable' || status === 'completed',
    completed: status === 'completed',
    notAccepted: status === 'not_accepted' && task.task_type !== 'auto',
    progressMet: done,
    manual: !!manual,
    manualReason: manual,
    night: night,
    nightWait: nightWait,
    runnable: status !== 'claimed' && status !== 'locked' && !manual && !nightWait,
    mp: category === 'miniprogram' || !!task.mp,
    hint: status === 'completed' ? (manual ? '已完成（待领奖）；' + (manual === 'client-only' ? '需在官方客户端内完成' : manual === 'person' ? '需本人完成' : manual === 'follow' ? '需在微信关注公众号' : '') : code === 'first_buddy' ? '已完成：执行时完成领养（同意协议并领取 Buddy）' : '已完成，待领取奖励')
      : status === 'claimable' ? (code === 'first_buddy' ? '进度已满：执行时完成领养（同意协议并领取 Buddy）并领奖' : '进度已达成，可领取奖励')
      : status === 'not_accepted' && task.task_type !== 'auto' ? '尚未接取：执行时会先接取，未接取时上报不计进度'
      : nightWait ? '等待 23:00–08:00（北京时间）时段' : manual === 'client-only' ? '需在官方客户端内完成' : manual === 'person' ? '需本人完成，插件不代做' : manual === 'follow' ? '需在微信关注公众号后自动计分' : code === 'first_buddy' ? '执行时：活跃上报 → 同意协议 → 领取 Buddy（其他任务的前置）' : '',
  }
  if (task.jump_url && typeof task.jump_url === 'string') row.jumpUrl = wbHead(task.jump_url, 200)
  return row
}

async function wbFetchGrowthTaskList(account, mp) {
  const result = await wbGet(account, '/v2/activity/growth/tasks', mp ? { extra: WB_MINI_PROGRAM } : undefined)
  if (!result || !Array.isArray(result.tasks)) throw wbErr('成长任务接口缺少 tasks 列表', { status: 502 })
  return wbGrowthTasks(result.tasks).map((t) => (mp ? Object.assign({}, t, { mp: true }) : t))
}

function wbCampaignHeaders(account) {
  return Object.assign({}, WB_CAMPAIGN_HEADERS, { Authorization: 'Bearer ' + account.access, 'X-User-Id': account.uid || '' }, wbEnterpriseHeaders(account))
}

/** GET /portal/activity/tasks?activity_code=… on the mini-program host. Returns {tasks, progress} or null. */
async function wbCampaignTasks(account, campaign) {
  const res = await wbHttp(WB_CAMPAIGN_BASE + '/portal/activity/tasks?activity_code=' + encodeURIComponent(campaign), {
    method: 'GET',
    headers: wbCampaignHeaders(account),
    timeoutMs: 15000,
  })
  const env = wbParseEnvelope(res)
  const code = env.code !== undefined && env.code !== null ? Number(env.code) : 0
  if (wbCampaignEnded(res.status, env)) return null
  if (res.status >= 400 || (code && !Number.isNaN(code))) {
    if (res.status === 404 || res.status === 403) return null
    const said = env.msg || env.message
    if (res.status === 429) throw wbErr('活动任务接口限流（HTTP 429）', { status: 429, limited: true, said: said })
    if (wbIsRestricted(res.status, env)) throw wbErr('活动任务接口：账号被上游限制（' + (said || 'HTTP ' + res.status) + '）', { status: res.status, code: env.code, restricted: true, said: said })
    throw wbErr('活动任务读取失败（HTTP ' + res.status + (env.code ? ', code ' + env.code : '') + '）', { status: res.status, code: env.code, said: said })
  }
  return env.data && typeof env.data === 'object' ? env.data : null
}

/** Posts one campaign action (viewed / claim) on the mini-program host. Returns {ok:true} or {ok:false, said, ...}. */
async function wbCampaignPost(account, path) {
  const res = await wbHttp(WB_CAMPAIGN_BASE + path, { method: 'POST', headers: wbCampaignHeaders(account), body: '{}', timeoutMs: 15000 })
  const env = wbParseEnvelope(res)
  if (wbCampaignEnded(res.status, env)) throw wbCampaignClosedError(res.status, env.code)
  if (res.status === 429) throw wbErr('活动任务接口限流（HTTP 429）', { status: 429, limited: true, said: env.msg || env.message })
  if (wbIsRestricted(res.status, env)) throw wbErr('活动任务接口：账号被上游限制（' + (env.msg || env.message || 'HTTP ' + res.status) + '）', { status: res.status, code: env.code, restricted: true, said: env.msg || env.message })
  if (res.status === 401) throw wbErr('活动任务接口拒绝登录（HTTP 401）', { status: 401, said: env.msg || env.message })
  if (res.status >= 400 || (env.code !== undefined && env.code !== null && Number(env.code) !== 0)) {
    const code = env.code !== undefined && env.code !== null ? Number(env.code) : 0
    return { ok: false, code: Number.isNaN(code) ? undefined : code, said: env.msg || env.message || 'HTTP ' + res.status }
  }
  return { ok: true }
}

/** Claims a reached campaign task and confirms via the progress list (a bare POST success is not enough). */
async function wbCampaignClaim(account, campaign, code, options) {
  const opts = options || {}
  const q = '?activity_code=' + encodeURIComponent(campaign)
  const path = '/portal/activity/tasks/' + encodeURIComponent(code)
  const got = await wbCampaignPost(account, path + '/claim' + q)
  if (!got.ok) {
    // 12304 / 409: the criterion is not met yet (an expected branch, not a failure).
    if (got.code === 12304 || got.code === 409) return { claimed: false, notMet: true, said: got.said || '条件不满足' }
    return { claimed: false, said: got.said || '领奖失败' }
  }
  const sleep = opts.sleep || wbSleep
  const gap = opts.gap !== undefined ? opts.gap : 1500
  for (let i = 0; i < (opts.tries || 3); i++) {
    if (i) await sleep(gap)
    let data
    try {
      data = await wbCampaignTasks(account, campaign)
    } catch (e) {
      if (wbCampaignEnded(e.status, e) || wbCampaignIsClosed(e) || wbCampaignFatal(e) || e.restricted) throw e
      continue
    }
    const prog = ((data && data.progress) || []).find((p) => p && p.task_code === code)
    if (prog && prog.claimed_at) return { claimed: true }
  }
  return { claimed: false, pending: true, said: '已提交领奖但未回读到 claimed_at，稍后刷新' }
}

function wbCampaignRows(account, spec, data, options) {
  const opts = options || {}
  const appEnabled = opts.appEnabled !== false
  const progress = {}
  for (const p of Array.isArray(data && data.progress) ? data.progress : []) if (p && p.task_code) progress[p.task_code] = p
  const rows = []
  for (const t of Array.isArray(data && data.tasks) ? data.tasks : []) {
    if (!t || !t.task_code) continue
    const prog = progress[t.task_code] || {}
    const target = Number(t.target_count !== undefined ? t.target_count : t.target) || 0
    // The portal stores the value as `progress`; some responses use `current` / flat counters.
    // A reached task whose count lags (completed_at set) is shown at its target.
    const rawCurrent = prog.progress !== undefined ? prog.progress : prog.current !== undefined ? prog.current : prog.value !== undefined ? prog.value : 0
    const current = Number(rawCurrent) || 0
    const claimed = !!prog.claimed_at || t.accept_status === 'claimed'
    const completedAt = !!prog.completed_at
    const completed = completedAt || (target > 0 && current >= target)
    const status = claimed ? 'claimed' : completed ? 'completed' : 'open'
    const meta = (spec.tasks || []).find((x) => x.task === t.task_code) || {}
    const kind = String(meta.kind || '')
    // Runnable campaign criteria (chat / expert / skill / desktop / app) run from the panel;
    // only invite (a friend must really join) and unknown kinds stay manual. The App
    // conversation spends credits and runs only when its switch is on.
    const appOff = kind === 'app' && !appEnabled
    const canRun = WB_CAMPAIGN_ACTION_KINDS.indexOf(kind) >= 0
    const manualReason = canRun ? '' : 'person'
    const runnable = !claimed && !completed && canRun && !appOff
    const hint = status === 'completed' ? '已完成，可领取奖励' : status === 'claimed' ? '已领奖'
      : kind === 'app' ? (appOff ? 'App 对话会消耗积分，默认关闭；开启「活动 App 对话」后可执行，或在手机端 App 完成一次 AI 对话' : '执行时创建 App 云端会话并发送一条「Hi」，达标后自动领奖（会消耗积分）')
      : kind === 'invite' ? '邀请好友加入活动后自动计分，需本人邀请' : canRun ? '执行时按活动要求上报对应客户端事件，达标后自动领奖' : '活动判据需在客户端/小程序内完成，达成后可在此领取'
    rows.push({
      code: t.task_code,
      title: String(meta.label || t.title || t.task_code),
      category: 'campaign',
      campaign: spec.code,
      campaignLabel: spec.label,
      status: status,
      current: completed && target > 0 && current < target ? target : current,
      target: target || 1,
      taskType: kind,
      rewardCredit: Number(t.reward_credit) || Number(meta.credit) || 0,
      rewardEnergy: 0,
      claimable: status === 'completed',
      completed: status === 'completed',
      notAccepted: false,
      progressMet: status === 'completed' || status === 'claimed',
      manual: !claimed && !completed && !canRun,
      manualReason: claimed || completed ? '' : manualReason,
      night: false,
      nightWait: false,
      runnable: runnable,
      mp: true,
      hint: hint,
    })
  }
  return rows
}

/** Reads one account's live task list and summary. Never throws: failures are classified into the record. */
async function wbTaskListAccount(account) {
  const site = wbSite(account.site)
  const now = Date.now()
  const rec = {
    accountId: account.id,
    accountName: account.name || account.uid || 'WorkBuddy',
    site: account.site,
    siteShort: site.short,
    intl: !!site.ai,
    at: now,
    ok: true,
    error: '',
    errorKind: '',
    stale: false,
    summary: {},
    tasks: [],
    campaigns: [],
  }
  if (wbIsKeyAccount(account)) {
    return Object.assign(rec, { ok: true, skipped: 'key', summary: {} })
  }
  if (account.expired) {
    return Object.assign(rec, { ok: false, error: '登录已过期，请重新登录', errorKind: 'auth' })
  }
  let growth = null
  try {
    growth = await wbFetchGrowthTaskList(account, false)
    // Enterprise accounts have no personal growth rewards: the list is shown only when upstream returns one.
    rec.tasks = growth.map((t) => wbTaskListRow(t, 'growth'))
    if (account.enterpriseId && !growth.length) rec.skipped = 'enterprise'
  } catch (e) {
    rec.ok = false
    rec.errorKind = wbTaskErrorKind(e)
    rec.error = wbScrubText(e.message || String(e), account)
    if (rec.errorKind === 'restricted' || rec.errorKind === 'auth') {
      await wbNoteAccountError(account, e)
      return rec
    }
  }
  if (!site.ai && !account.enterpriseId) {
    try {
      const extra = (await wbFetchGrowthTaskList(account, true)).filter((t) => !(growth || []).some((x) => x.task_code === t.task_code))
      extra.sort((a, b) => String(a.task_code).localeCompare(String(b.task_code)))
      for (const t of extra) rec.tasks.push(wbTaskListRow(t, 'miniprogram'))
    } catch (e) {
      if (!rec.error && wbTaskErrorKind(e) !== 'upstream') {
        rec.ok = false
        rec.errorKind = wbTaskErrorKind(e)
        rec.error = '小程序任务列表：' + wbScrubText(e.message || String(e), account)
      }
      if (e.restricted || e.signInGone) {
        rec.ok = false
        rec.errorKind = wbTaskErrorKind(e)
        rec.error = wbScrubText(e.message || String(e), account)
        await wbNoteAccountError(account, e)
        return rec
      }
    }
  }
  // Campaign (operational activity) tasks use a separate /portal/activity contract. A campaign
  // whose config is outside its period (in_period !== true) or has ended (410 / 12331) is left
  // out, the same way the campaign runner skips it.
  if (!site.ai && !account.enterpriseId) {
    const prefs = await wbLoadPrefs().catch(() => ({}))
    const appEnabled = prefs.campaignApp === true
    for (const spec of WB_CAMPAIGN_SPECS) {
      try {
        const cfg = await wbCampaignConfig(account, spec.code)
        if (!cfg || !cfg.config || cfg.config.in_period !== true) {
          rec.campaigns.push({ code: spec.code, label: spec.label, available: false })
          continue
        }
        const data = await wbCampaignTasks(account, spec.code)
        if (!data) {
          rec.campaigns.push({ code: spec.code, label: spec.label, available: false })
          continue
        }
        const rows = wbCampaignRows(account, spec, data, { appEnabled: appEnabled })
        rec.campaigns.push({ code: spec.code, label: spec.label, available: true, count: rows.length })
        for (const row of rows) rec.tasks.push(row)
      } catch (e) {
        if (wbCampaignIsClosed(e)) {
          rec.campaigns.push({ code: spec.code, label: spec.label, available: false })
          continue
        }
        const said = wbScrubText(e.message || String(e), account)
        rec.campaigns.push({ code: spec.code, label: spec.label, available: false, error: said })
        if (!rec.error && wbTaskErrorKind(e) !== 'upstream') {
          rec.ok = false
          rec.errorKind = wbTaskErrorKind(e)
          rec.error = '活动任务：' + said
        }
      }
    }
  }
  // Read-only summary: growth energy, streak days and cat travel state.
  const sum = rec.summary
  const soft = async (path, take) => {
    try { take(await wbGet(account, path)) } catch (e) {}
  }
  await soft('/v2/activity/growth/energy', (d) => { if (d && Number.isFinite(Number(d.balance))) sum.energy = Number(d.balance) })
  await soft('/activity/growth/streak', (d) => { if (d && d.streak && Number.isFinite(Number(d.streak.days))) sum.streakDays = Number(d.streak.days) })
  if (!site.ai) await soft('/activity/growth/buddy/travel/status', (d) => { if (d && typeof d.state === 'string') sum.travel = { state: d.state, dailyLimitReached: !!d.daily_limit_reached } })
  sum.claimable = rec.tasks.filter((t) => t.claimable && t.status !== 'completed').length
  sum.completed = rec.tasks.filter((t) => t.status === 'completed').length
  sum.notAccepted = rec.tasks.filter((t) => t.status === 'not_accepted').length
  sum.total = rec.tasks.length
  sum.open = rec.tasks.filter((t) => t.runnable && !t.claimable).length
  sum.manual = rec.tasks.filter((t) => t.manual && t.status !== 'claimed' && t.status !== 'completed').length
  return rec
}

function wbTaskListCachePublic(records) {
  const out = []
  for (const r of Array.isArray(records) ? records : []) {
    if (!r || typeof r !== 'object') continue
    out.push({
      accountId: r.accountId,
      accountName: r.accountName,
      site: r.site,
      siteShort: r.siteShort,
      intl: !!r.intl,
      at: Number(r.at) || 0,
      ok: r.ok !== false,
      error: r.error ? String(r.error).slice(0, 240) : '',
      errorKind: r.errorKind || '',
      stale: !!r.stale,
      skipped: r.skipped || '',
      summary: r.summary && typeof r.summary === 'object' ? r.summary : {},
      campaigns: Array.isArray(r.campaigns) ? r.campaigns.slice(0, 8) : [],
      tasks: (Array.isArray(r.tasks) ? r.tasks : []).slice(0, 200).map((t) => Object.assign({}, t, { jumpUrl: t.jumpUrl ? String(t.jumpUrl).slice(0, 200) : undefined })),
    })
  }
  return out
}

async function wbTaskListStore(records) {
  wbTaskListMemory = records
  await wbStoreSet(WB_TASKLIST_CACHE_KEY, records)
}

/** Returns cached live task records for accounts (stored per account id). */
async function wbTaskListCached() {
  if (wbTaskListMemory) return wbTaskListMemory
  const saved = await wbStoreGet(WB_TASKLIST_CACHE_KEY, [])
  wbTaskListMemory = Array.isArray(saved) ? saved : []
  return wbTaskListMemory
}

/**
 * Reads the live task list for the given accounts (or all usable accounts).
 * opts: { force, accountId, ids }
 * A record younger than WB_TASKLIST_TTL_MS is reused unless force is true.
 * Concurrent callers share one in-flight pass.
 */
async function wbTaskListRefresh(opts) {
  const options = opts || {}
  const all = (await wbListAccounts()).filter((a) => !a.expired)
  const wanted = all.filter((a) => (options.accountId ? a.id === options.accountId : true) && (Array.isArray(options.ids) ? options.ids.indexOf(a.id) >= 0 : true))
  if (wbTaskListInflight && !options.force) {
    try { await wbTaskListInflight } catch (e) {}
  }
  const run = async () => {
    const cached = (await wbTaskListCached()).slice()
    const now = Date.now()
    const byId = {}
    for (const r of cached) if (r && r.accountId) byId[r.accountId] = r
    const jobs = []
    for (const account of wanted) {
      const prev = byId[account.id]
      if (!options.force && prev && prev.site === account.site && now - (prev.at || 0) < WB_TASKLIST_TTL_MS) continue
      jobs.push((async () => {
        const fresh = await wbTaskListAccount(account)
        // A temporary failure keeps the last good rows marked stale instead of an empty list.
        if (!fresh.ok && prev && Array.isArray(prev.tasks) && prev.tasks.length && prev.site === account.site && account.id === prev.accountId) {
          fresh.tasks = prev.tasks
          fresh.campaigns = prev.campaigns || []
          fresh.summary = prev.summary || {}
          fresh.stale = true
        }
        byId[account.id] = fresh
      })())
    }
    if (jobs.length) await Promise.all(jobs)
    const ids = []
    for (const a of await wbListAccounts()) ids.push(a.id)
    for (const r of cached) if (r && r.accountId && ids.indexOf(r.accountId) < 0) delete byId[r.accountId]
    let list = ids.map((id) => byId[id]).filter(Boolean)
    if (list.length > 40) list = list.slice(0, 40)
    await wbTaskListStore(list)
    return list
  }
  const task = run().finally(() => { if (wbTaskListInflight === task) wbTaskListInflight = null })
  wbTaskListInflight = task
  return task
}

/** Drops one account's cached live task record (after an action changed its tasks) so the next read is fresh. */
function wbTaskListInvalidate(accountId) {
  if (!wbTaskListMemory || !accountId) return
  wbTaskListMemory = wbTaskListMemory.filter((r) => !r || r.accountId !== accountId)
}

/** Public task list for the panel: refreshes when the cache is stale (or forced). */
async function wbTaskListPublic(opts) {
  try {
    await wbTaskListRefresh(opts)
  } catch (e) {
    console.error('task list: ' + (e && e.message))
  }
  const list = await wbTaskListCached()
  return { at: Date.now(), ttlMs: WB_TASKLIST_TTL_MS, accounts: wbTaskListCachePublic(list) }
}

/** Memory-only public view for snapshots: never blocks on network. */
async function wbTaskListSnapshot() {
  const list = await wbTaskListCached()
  return { at: Date.now(), ttlMs: WB_TASKLIST_TTL_MS, accounts: wbTaskListCachePublic(list) }
}
