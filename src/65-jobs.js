// kettu-workbuddy — background jobs (check-in / tasks / account refresh) and the
// per-minute scheduler. One job runs at a time; progress goes to the panel with
// ui.postMessage and every finished account is checkpointed to storage.

'use strict'

let wbJob = null // the running job, or the last one started in this script instance
let wbJobPromise = null

const WB_ACTION_LABELS = {
  all: '执行全部任务',
  tasks: '成长任务',
  campaign: '活动任务',
  sweep: '补领奖励',
  activity: '连登活跃',
  travel: '猫猫旅行',
  bonus: '连登福利',
  compensation: '官方补偿',
  night: '夜猫子任务',
  task: '单任务',
}

function wbCheckinLabel(rec) {
  if (!rec) return '今日未签到'
  switch (rec.outcome) {
    case 'claimed':
      return '签到成功' + (rec.credit ? '，+' + rec.credit + ' 积分' : '') + (rec.streak ? '，连续 ' + rec.streak + ' 天' : '')
    case 'done':
      return '今日已签到' + (rec.credit ? '，+' + rec.credit + ' 积分' : '')
    case 'inactive':
      return '当前没有签到活动'
    case 'blocked':
      return '签到失败（被安全检查拦截，今日不再自动重试）' + (rec.message ? '：' + rec.message : '')
    case 'ineligible':
      return '不可签到' + (rec.message ? '：' + rec.message : '')
    case 'failed':
      return '签到失败' + (rec.message ? '：' + rec.message : '')
    default:
      return String(rec.outcome || '未签到')
  }
}

function wbPublicJob(job) {
  if (!job) return null
  return {
    id: job.id,
    kind: job.kind,
    action: job.action || '',
    task: job.task || '',
    campaign: job.campaign || '',
    state: job.state,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt || 0,
    message: job.message || '',
    progress: job.progress || { done: 0, total: 0 },
    results: (job.results || []).map((r) => ({
      accountId: r.accountId,
      accountName: r.accountName,
      siteShort: r.siteShort || '',
      ok: !!r.ok,
      text: r.text,
      at: r.at,
    })),
  }
}

function wbJobMessage(job) {
  const ok = (job.results || []).filter((r) => r.ok).length
  const failed = (job.results || []).length - ok
  const label = job.kind === 'checkin' ? '签到' : job.kind === 'refresh' ? '刷新' : WB_ACTION_LABELS[job.action] || '任务'
  const lines = (job.results || []).map((r) => (r.accountName || '') + '：' + r.text)
  const head = label + '：' + ok + ' 个成功' + (failed ? '，' + failed + ' 个失败' : '')
  return (lines.length ? head + '。' + lines.join('；') : head).slice(0, 400)
}

async function wbBroadcast(message) {
  try {
    await kettu.call('ui.postMessage', message)
  } catch (e) {
    // No open panel is not an error.
  }
}

async function wbNotify(title, body, id) {
  try {
    const prefs = await wbLoadPrefs()
    if (!prefs.notify) return
    await kettu.call('system.notify', { id: id || 'kettu-workbuddy', title: wbHead(wbScrubText(title), 120), body: wbHead(wbScrubText(body), 500) })
  } catch (e) {
    // Notifications are best effort.
  }
}

/** Marks (or counts a failed try of) a scheduled slot. */
async function wbNoteSlot(slot, ok) {
  if (!slot) return
  const state = await wbLoadState()
  state.slots = state.slots || {}
  const prev = state.slots[slot.kind]
  const entry = prev && prev.day === slot.day ? prev : { day: slot.day, slots: {}, tries: 0 }
  entry.slots = entry.slots || {}
  if (ok) {
    entry.slots[slot.at] = true
    entry.tries = 0
  } else {
    entry.tries = (entry.tries || 0) + 1
  }
  state.slots[slot.kind] = entry
  await wbSaveState(state)
}

async function wbTouchTasks(account) {
  try {
    const latest = (await wbLoadAccount(account.id)) || account
    latest.tasksAt = Date.now()
    await wbStoreSet('account:' + latest.id, latest)
  } catch (e) {
    // best effort
  }
}

// ---- account refresh ---------------------------------------------------------

const WB_ACCOUNT_REFRESH_MS = 60 * 60 * 1000
const WB_AUTO_REFRESH_GAP_MS = 60 * 1000
let wbAutoRefreshAt = 0
let wbAutoRefreshBusy = null
let wbAutoRefreshPending = false
const wbRefreshBusy = new Map()

/** Refreshes one account: credit balance, check-in status and streak. One refresh per account
 *  at a time. `opts.auto` marks background work (no rate-limit retry sleeps). A failed credit
 *  read never overwrites the last valid balance; every attempt persists lastRefreshAt so the
 *  hourly scheduler does not repeat or drift across restarts. */
function wbRefreshAccount(account, opts) {
  const key = account && account.id
  if (key && wbRefreshBusy.has(key)) return wbRefreshBusy.get(key)
  const task = wbRefreshAccountOnce(account, opts || {}).finally(() => {
    if (key) wbRefreshBusy.delete(key)
  })
  if (key) wbRefreshBusy.set(key, task)
  return task
}

async function wbRefreshAccountOnce(account, opts) {
  const attemptAt = Date.now()
  try {
    const latest = (await wbLoadAccount(account.id)) || account
    latest.lastRefreshAt = attemptAt
    await wbStoreSet('account:' + latest.id, latest)
  } catch (e) {
    // Throttling is best effort when storage is unavailable; the refresh still runs.
  }
  const notes = []
  let ok = true
  try {
    const credits = await wbFetchCredits(account)
    notes.push(credits ? '积分 ' + credits.total : '积分未知')
  } catch (e) {
    ok = false
    notes.push('积分读取失败：' + (e.said || e.message || e))
    await wbNoteAccountError(account, e)
    if (e.signInGone === true || wbSignInGone(e)) return { ok: false, text: notes.join('；') }
  }
  try {
    const st = await wbCheckinStatus(account)
    const latest = (await wbLoadAccount(account.id)) || account
    const today = wbDay()
    if (st.checked) {
      const cur = latest.checkin
      if (!cur || cur.day !== today || cur.outcome === 'failed' || cur.outcome === 'inactive') {
        latest.checkin = { day: today, outcome: 'done', credit: st.credit, streak: st.streak, at: st.at, source: 'upstream' }
        await wbStoreSet('account:' + latest.id, latest)
      }
    }
  } catch (e) {
    // Status is informational; credits and streak still stand.
  }
  try {
    const streak = await wbFetchStreak(account, opts.auto ? { noRetry: true } : undefined)
    notes.push('连登 ' + streak.days + ' 天')
  } catch (e) {
    // Streak is informational.
  }
  if (ok) {
    try {
      await wbRouteRecover(account.id)
    } catch (e) {
      // Routing recovery is best effort.
    }
  }
  return { ok: ok, text: notes.join('；') }
}

/** Refreshes one account after an action that may change its balance (check-in, tasks, claims). */
async function wbRefreshAfterAction(account) {
  if (!account || account.expired) return null
  // The live task list changes with tasks/claims; drop the 15 s cache and ask open panels to reread.
  if (typeof wbTaskListInvalidate === 'function') wbTaskListInvalidate(account.id)
  wbBroadcast({ type: 'tasks.poll' }).catch(() => {})
  try {
    return await wbRefreshAccount(account, { auto: true })
  } catch (e) {
    await wbNoteAccountError(account, e).catch(() => {})
    return null
  }
}

/** Refreshes a set of accounts sequentially; one failure never stops the others. */
async function wbRefreshAccountsList(accounts, opts) {
  const options = opts || {}
  let refreshed = 0
  let failed = 0
  for (const account of accounts || []) {
    if (!account || account.expired || wbIsKeyAccount(account)) continue
    if (options.stopWhenBusy && wbJob && wbJob.state === 'running') break
    try {
      const res = await wbRefreshAccount(account, options)
      if (res && res.ok) refreshed++
      else failed++
    } catch (e) {
      failed++
      await wbNoteAccountError(account, e).catch(() => {})
    }
  }
  return { refreshed: refreshed, failed: failed }
}

async function wbRefreshNativeViews() {
  for (const view of ['overview', 'status']) {
    try {
      await kettu.call('views.refresh', { view: view })
    } catch (e) {}
  }
}

/** Pushes the current snapshot to open panels and native views; contains no tokens. */
async function wbPushSnapshot() {
  let snapshot = null
  try {
    snapshot = await wbBuildSnapshot()
    await wbBroadcast({ type: 'snapshot', data: snapshot })
  } catch (e) {
    console.error('snapshot push: ' + (e && e.message))
    return null
  }
  await wbRefreshNativeViews()
  await wbUpdateStatus(snapshot)
  return snapshot
}

/** Last refresh evidence of an account; accounts saved before lastRefreshAt use their last read time. */
function wbAccountRefreshAt(account) {
  const direct = Number(account && account.lastRefreshAt) || 0
  if (direct) return direct
  return Math.max(
    Number(account && account.credits && account.credits.at) || 0,
    Number(account && account.streak && account.streak.at) || 0,
    Number(account && account.checkin && account.checkin.at) || 0,
  )
}

function wbAccountRefreshDue(account, now) {
  if (!account || account.expired || wbIsKeyAccount(account)) return false
  const last = wbAccountRefreshAt(account)
  return !last || now - last >= WB_ACCOUNT_REFRESH_MS
}

let wbHourlyRefreshBusy = null

/** Hourly background refresh of due accounts (sequential, silent, persisted throttle in
 *  account.lastRefreshAt). A running job skips the round; the next tick retries. */
async function wbHourlyRefresh(now, knownAccounts) {
  if (wbHourlyRefreshBusy) return wbHourlyRefreshBusy
  const task = (async () => {
    if (wbJob && wbJob.state === 'running') return { busy: true }
    const at = now === undefined ? Date.now() : now
    const all = knownAccounts || (await wbListAccounts())
    const due = all.filter((a) => wbAccountRefreshDue(a, at))
    if (!due.length) return { due: 0 }
    const result = await wbRefreshAccountsList(due, { auto: true, stopWhenBusy: true })
    if (result.refreshed || result.failed) await wbPushSnapshot()
    return result
  })().finally(() => {
    wbHourlyRefreshBusy = null
  })
  wbHourlyRefreshBusy = task
  return task
}

/** Panel-driven background refresh: the caller answers at once with the cached snapshot, then
 *  this refreshes usable accounts (at most once per minute) and pushes the fresh snapshot. */
async function wbAutoRefreshAccounts(opts) {
  const options = opts || {}
  if (wbJob && wbJob.state === 'running') {
    wbAutoRefreshPending = true
    return { busy: true }
  }
  if (wbAutoRefreshBusy) return wbAutoRefreshBusy
  const now = Date.now()
  if (!options.force && wbAutoRefreshAt && now - wbAutoRefreshAt < WB_AUTO_REFRESH_GAP_MS) return { throttled: true }
  wbAutoRefreshAt = now
  const task = (async () => {
    try {
      const accounts = (await wbListAccounts()).filter((a) => !a.expired && !wbIsKeyAccount(a))
      if (!accounts.length) return { refreshed: 0, failed: 0 }
      const result = await wbRefreshAccountsList(accounts, { auto: true, stopWhenBusy: true })
      if (result.refreshed || result.failed) await wbPushSnapshot()
      return result
    } finally {
      wbAutoRefreshBusy = null
    }
  })()
  wbAutoRefreshBusy = task
  return task
}

async function wbRunJobAccount(job, account, settings, state) {
  // A restricted account stays paused for every scheduled job (check-in and tasks) for the rest of
  // the Beijing day. Only a manual or single-account action from the panel/tools is allowed.
  if (job.trigger === 'schedule' && state.restricted && state.restricted[account.id] === wbDay()) {
    return { ok: true, text: job.kind === 'checkin' ? '账号今日被 WorkBuddy 限制，自动签到已暂停' : '账号今日被 WorkBuddy 限制，自动任务已暂停' }
  }
  if (job.kind === 'checkin') {
    const rec = await wbCheckin(account)
    // Keep the balance, streak and check-in card in sync right after a check-in.
    await wbRefreshAfterAction(account)
    return { ok: rec.outcome !== 'failed' && rec.outcome !== 'blocked', text: wbCheckinLabel(rec) }
  }
  if (job.kind === 'refresh') {
    return await wbRefreshAccount(account)
  }
  // tasks (manual) continue below
  const ctx = {
    settings: settings,
    state: state,
    salt: state.salt,
    trigger: job.trigger || 'manual',
    task: job.task || '',
    campaign: job.campaign || '',
    includeApp: job.includeApp === true ? true : undefined,
    // Atomic: progress state and job record land together in one storage.set.
    checkpoint: async () => {
      await wbSaveTaskCheckpoint(state, job)
    },
    note: async (text, level) => {
      await wbLog(text, level || 'info', account)
    },
  }
  const action = job.action || 'tasks'
  if (action === 'all') {
    try {
      const results = await wbPerformAction('all', account, ctx)
      if (results && results.skipped) return { ok: true, text: wbActionSummary('all', results) }
      await wbTouchTasks(account)
      const parts = Object.keys(results).map((k) => wbActionSummary(k, results[k]))
      await wbRefreshAfterAction(account)
      return { ok: true, text: parts.join('；') || '完成' }
    } catch (e) {
      if (e && e.partial) {
        const results = e.results || {}
        const parts = Object.keys(results).map((k) => wbActionSummary(k, results[k]))
        await wbRefreshAfterAction(account)
        return { ok: false, text: '部分失败：' + parts.join('；') + (e.said ? '；' + e.said : '') }
      }
      throw e
    }
  }
  const res = await wbPerformAction(action, account, ctx)
  await wbTouchTasks(account)
  if (!(res && res.skipped)) await wbRefreshAfterAction(account)
  return { ok: true, text: wbActionSummary(action, res) }
}

// Between accounts of one job: a batch check-in waits 1–5 random minutes and every other kind
// waits 1–60 random seconds, so requests from many accounts never arrive back to back.
const WB_CHECKIN_GAP_MIN_MS = 60 * 1000
const WB_CHECKIN_GAP_MAX_MS = 5 * 60 * 1000
const WB_JOB_GAP_MIN_MS = 1000
const WB_JOB_GAP_MAX_MS = 60 * 1000

// Test seam: test/helpers.mjs can pass hooks here; the Kettu sandbox never defines this name.
const wbTestHooks = typeof __wbTestHooks === 'object' && __wbTestHooks ? __wbTestHooks : null

/** Uniform integer in [min, max], both ends included. */
function wbRandomInt(min, max) {
  return min + Math.floor(Math.random() * (max - min + 1))
}

/** Random pause before the next account: 1–5 min for check-in, 1–60 s for every other kind. */
function wbAccountGapMs(kind) {
  if (kind === 'checkin') return wbRandomInt(WB_CHECKIN_GAP_MIN_MS, WB_CHECKIN_GAP_MAX_MS)
  return wbRandomInt(WB_JOB_GAP_MIN_MS, WB_JOB_GAP_MAX_MS)
}

function wbAccountGapText(kind, ms) {
  if (kind === 'checkin') return '等待 ' + Math.max(1, Math.round(ms / 60000)) + ' 分钟后继续下一个账号'
  return '等待 ' + Math.max(1, Math.round(ms / 1000)) + ' 秒后继续下一个账号'
}

/** Waits the random gap; the test hook can record or replace the wait without changing the draw. */
function wbWaitAccountGap(kind, ms) {
  const delay = ms === undefined ? wbAccountGapMs(kind) : ms
  if (wbTestHooks && typeof wbTestHooks.accountGap === 'function') return wbTestHooks.accountGap(delay, kind)
  return wbSleep(delay)
}

/**
 * Starts a background job. Returns at once with { job } or { error }.
 * opts: { kind: 'checkin'|'tasks'|'refresh', action, task, accountIds, trigger, slot }
 */
async function wbStartJob(opts) {
  const options = opts || {}
  if (wbJob && wbJob.state === 'running') return { error: '已有任务正在运行：' + (wbJob.message || WB_ACTION_LABELS[wbJob.action] || wbJob.kind) }
  const accounts = []
  for (const id of options.accountIds || []) {
    const acc = await wbLoadAccount(id)
    if (acc) accounts.push(acc)
  }
  if (!accounts.length) return { error: '没有可用的 WorkBuddy 账号' }
  const settings = await wbReadSettings()
  const state = await wbLoadState()
  const job = {
    id: await wbNewId('job_'),
    kind: options.kind || 'tasks',
    action: options.action || '',
    task: options.task || '',
    campaign: options.campaign || '',
    includeApp: options.includeApp === true ? true : undefined,
    accountIds: accounts.map((a) => a.id),
    state: 'running',
    startedAt: Date.now(),
    finishedAt: 0,
    message: '',
    progress: { done: 0, total: accounts.length },
    results: [],
    slot: options.slot || null,
    trigger: options.trigger || 'manual',
  }
  wbJob = job
  await wbSaveJob(job)
  await wbBroadcast({ type: 'job', job: wbPublicJob(job) })
  wbJobPromise = (async () => {
    try {
      for (const account of accounts) {
        const fresh = (await wbLoadAccount(account.id)) || account
        let result
        try {
          result = await wbRunJobAccount(job, fresh, settings, state)
        } catch (e) {
          if (e && e.restricted === true && job.trigger !== 'manual') state.restricted[fresh.id] = wbDay()
          await wbNoteAccountError(fresh, e)
          result = { ok: false, text: wbScrubText(e && e.message ? e.message : String(e), fresh) }
        }
        job.results.push({
          accountId: fresh.id,
          accountName: fresh.name || wbSite(fresh.site).nameZh,
          siteShort: wbSite(fresh.site).short,
          ok: !!result.ok,
          text: wbScrubText(result.text || '', fresh),
          at: Date.now(),
        })
        job.progress.done++
        // One atomic write for the updated state (e.g. restricted) and the job result.
        await wbSaveTaskCheckpoint(state, job)
        const more = job.progress.done < job.progress.total
        const gapMs = more ? wbAccountGapMs(job.kind) : 0
        job.message = more ? wbAccountGapText(job.kind, gapMs) : ''
        await wbBroadcast({ type: 'job', job: wbPublicJob(job) })
        if (more) {
          try {
            await wbWaitAccountGap(job.kind, gapMs)
          } finally {
            job.message = ''
          }
        }
      }
      // Mirror the final state to runstate before wbNoteSlot merges the slot into it.
      await wbSaveState(state)
      const failed = job.results.filter((r) => !r.ok).length
      job.state = failed === 0 ? 'done' : failed === job.results.length ? 'failed' : 'partial'
      await wbNoteSlot(job.slot, job.state !== 'failed')
    } catch (e) {
      await wbSaveState(state).catch(() => {})
      job.state = 'failed'
      job.message = wbScrubText(e && e.message ? e.message : String(e), null)
      await wbNoteSlot(job.slot, false)
    } finally {
      job.finishedAt = Date.now()
      if (!job.message) job.message = wbJobMessage(job)
      await wbSaveJob(job)
      await wbDelTaskCheckpoint().catch(() => {})
      await wbBroadcast({ type: 'job', job: wbPublicJob(job) })
      await wbRefreshNativeViews()
      let snapshot = null
      try {
        snapshot = await wbBuildSnapshot()
        await wbBroadcast({ type: 'snapshot', data: snapshot })
      } catch (e) {
        console.error('snapshot after job: ' + (e && e.message))
      }
      await wbNotify(job.kind === 'checkin' ? 'WorkBuddy 签到完成' : job.kind === 'refresh' ? 'WorkBuddy 刷新完成' : 'WorkBuddy 任务完成', job.message)
      await wbUpdateStatus(snapshot)
      if (wbAutoRefreshPending) {
        wbAutoRefreshPending = false
        try {
          await wbAutoRefreshAccounts({ force: true })
        } catch (e) {
          console.error('deferred auto refresh: ' + (e && e.message))
        }
      }
    }
  })()
  return { job: wbPublicJob(job) }
}

/** Marks a job left "running" by a previous script instance as interrupted. */
async function wbBootJob() {
  const stored = await wbReadJob()
  let job = stored
  // Recover the atomic progress checkpoint left by a job that was running when the plugin
  // stopped: restore state and job together, then mark the job interrupted.
  const cp = await wbReadTaskCheckpoint().catch(() => null)
  if (cp) {
    const cpJob = cp.job
    const finished = stored && stored.id === cpJob.id && stored.state && stored.state !== 'running'
    const superseded = stored && stored.id !== cpJob.id && stored.finishedAt && stored.finishedAt > (cp.at || 0)
    if (!finished && !superseded && cpJob.state === 'running' && cp.state && typeof cp.state === 'object') {
      await wbSaveState(cp.state)
      job = cpJob
      await wbSaveJob(job)
    }
    await wbDelTaskCheckpoint().catch(() => {})
  }
  if (job && job.state === 'running') {
    job.state = 'interrupted'
    job.finishedAt = Date.now()
    job.message = '插件重载或 Kettu 退出时任务被中断'
    await wbSaveJob(job)
  }
  return job
}

let wbStatusLast = { set: false, text: null }

/** Keeps the line under the plugin's name: accounts, job, next scheduled run. Writes only when it changes. */
async function wbUpdateStatus(snapshot) {
  try {
    const snap = snapshot || (await wbBuildSnapshot())
    const alive = snap.accounts.filter((a) => !a.expired).length
    let text = null
    if (!snap.accounts.length) text = null
    else if (snap.busy && snap.job) text = '正在执行：' + (WB_ACTION_LABELS[snap.job.action] || (snap.job.kind === 'checkin' ? '签到' : '任务')) + ' ' + snap.job.progress.done + '/' + snap.job.progress.total
    else text = alive + '/' + snap.accounts.length + ' 个账号可用'
    if (wbStatusLast.set && wbStatusLast.text === text) return
    await kettu.call('status.set', text)
    wbStatusLast = { set: true, text: text }
  } catch (e) {
    // status is cosmetic
  }
}

const WB_AUTO_RENEW_WINDOW_MS = 30 * 60 * 1000
let wbAutoRenewBusy = null

/** Quietly renews tokens nearing expiry for all non-expired accounts (including routing-disabled ones).
 *  Long-lived browser sign-ins (>= 20 days) are also renewed ahead: 10 days before the end, or once
 *  a day old; a failed ahead renewal backs off 1, 2, 4 … 30 minutes (magpie README "Signing in"). */
async function wbAutoRenewNear(now) {
  if (wbAutoRenewBusy) return wbAutoRenewBusy
  const task = (async () => {
    const accounts = (await wbListAccounts()).filter((a) => !a.expired)
    let renewed = 0
    for (const account of accounts) {
      if (wbIsKeyAccount(account) || !wbRefreshable(account)) continue
      const near = wbTokenNear(account, now) || (!!account.expires && now >= account.expires - WB_AUTO_RENEW_WINDOW_MS)
      const ahead = !near && wbAheadDue(account, now)
      if (!near && !ahead) continue
      if (ahead && account.aheadRetryAt && now < account.aheadRetryAt) continue
      try {
        await wbEnsureFresh(account, { force: near && !wbTokenNear(account, now) })
        renewed++
        if (ahead) await wbLog('已提前续期 ' + (account.name || account.id) + ' 的登录', 'info', account)
      } catch (e) {
        if (ahead && !wbSignInGone(e)) {
          const fails = (Number(account.aheadFails) || 0) + 1
          const latest = (await wbLoadAccount(account.id)) || account
          latest.aheadFails = fails
          latest.aheadRetryAt = now + Math.min(30 * 60 * 1000, 60 * 1000 * Math.pow(2, Math.min(5, fails - 1)))
          await wbStoreSet('account:' + latest.id, latest)
          await wbLog('提前续期失败，稍后重试：' + wbScrubText(e.message || String(e), account), 'warn', account)
        } else await wbNoteAccountError(account, e)
      }
    }
    return renewed
  })().finally(() => {
    wbAutoRenewBusy = null
  })
  wbAutoRenewBusy = task
  return task
}

/** The per-minute scheduler: pending sign-ins, providers, near-expiry renewal, due check-in and
 *  task slots, then the hourly account refresh. A started job defers the hourly refresh to the
 *  next tick; a running job skips it without error. */
async function wbTick() {
  const now = Date.now()
  try {
    await wbPollPendingLogins(now)
  } catch (e) {
    console.error('login poll: ' + (e && e.message))
  }
  try {
    await wbForwardStart()
  } catch (e) {
    console.error('forward listener: ' + (e && e.message))
  }
  try {
    // Runs every minute: reconciles provider state and triggers the 60-minute
    // catalogue refresh internally when its TTL is due (not once per wake).
    await wbEnsureProviders(false)
    // Keep the auto-added MCP server pointed at the current listener address.
    if (wbForwardUrl) await wbMcpEnsureRegistered()
  } catch (e) {
    console.error('provider sync: ' + (e && e.message))
  }
  try {
    // Polls unfinished video tasks (bounded, >= 10 s apart per task).
    await wbMediaTick()
  } catch (e) {
    console.error('media tick: ' + (e && e.message))
  }
  try {
    await wbAutoRenewNear(now)
  } catch (e) {
    console.error('auto renew: ' + (e && e.message))
  }
  if (wbJob && wbJob.state === 'running') return { busy: true }
  const settings = await wbReadSettings()
  const accounts = (await wbListAccounts()).filter((a) => !a.expired)
  if (accounts.length && (settings.autoCheckin || settings.autoTasks)) {
    const state = await wbLoadState()
    state.slots = state.slots || {}
    const day = wbDay(now)
    const slotDone = (kind, at) => {
      const entry = state.slots[kind]
      return !!(entry && entry.day === day && entry.slots && entry.slots[at])
    }
    const slotTries = (kind) => {
      const entry = state.slots[kind]
      return entry && entry.day === day ? entry.tries || 0 : 0
    }
    if (settings.autoCheckin) {
      const due = wbDueSlot(wbParseTimes(settings.checkinTime), now)
      if (due && !slotDone('checkin', due) && slotTries('checkin') < 3) {
        // Today's settled records: done/claimed/inactive/ineligible or a security block (blocked is
        // not 'failed'); only a "failed" attempt and accounts without a record are retried.
        const pending = accounts.filter((a) => !(a.checkin && a.checkin.day === day && a.checkin.outcome !== 'failed') && !(state.restricted && state.restricted[a.id] === day))
        if (pending.length) {
          const started = await wbStartJob({ kind: 'checkin', accountIds: pending.map((a) => a.id), trigger: 'schedule', slot: { kind: 'checkin', day: day, at: due } })
          return { started: started.job ? 'checkin' : started.error }
        }
        await wbNoteSlot({ kind: 'checkin', day: day, at: due }, true)
      }
    }
    if (settings.autoTasks) {
      const due = wbDueSlot(wbParseTimes(settings.taskTimes), now)
      if (due && !slotDone('tasks', due) && slotTries('tasks') < 3) {
        const started = await wbStartJob({ kind: 'tasks', action: 'all', accountIds: accounts.map((a) => a.id), trigger: 'schedule', slot: { kind: 'tasks', day: day, at: due } })
        return { started: started.job ? 'tasks' : started.error }
      }
    }
  }
  if (accounts.length) {
    try {
      const hourly = await wbHourlyRefresh(now, accounts)
      if (hourly && (hourly.refreshed || hourly.failed)) return { refreshed: hourly.refreshed, failed: hourly.failed }
    } catch (e) {
      console.error('account refresh: ' + (e && e.message))
    }
  }
  return { idle: true }
}
