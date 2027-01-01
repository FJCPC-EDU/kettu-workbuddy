// kettu-workbuddy — background jobs (check-in / account refresh) and the
// per-minute scheduler. One job runs at a time; progress goes to the panel with
// ui.postMessage and every finished account is checkpointed to storage.

'use strict'

let wbJob = null // the running job, or the last one started in this script instance
let wbJobPromise = null
let wbJobLocked = false
/** @type {Promise<unknown> | null} */
let wbBootJobPending = null
let wbJobCleanupPending = null
let wbJobCleanupTask = null

function wbTryJobLock() {
  if (wbBootJobPending || wbJobLocked || wbRefreshBusy.size || wbAutoRefreshBusy || wbHourlyRefreshBusy) return false
  wbJobLocked = true
  return true
}

function wbReleaseJobLock() {
  wbJobLocked = false
  if (wbAutoRefreshPending) {
    wbAutoRefreshPending = false
    wbAutoRefreshAccounts({ force: true }).catch(() => {})
  }
}

async function wbFinishJobStorage(job) {
  if (!await wbSaveJob(job) || !await wbDelTaskCheckpoint()) {
    wbJobCleanupPending = job
    return false
  }
  wbJobCleanupPending = null
  return true
}

function wbRetryJobCleanup() {
  if (!wbJobCleanupPending || wbJobCleanupTask) return wbJobCleanupTask
  wbJobCleanupTask = wbFinishJobStorage(wbJobCleanupPending).then((ok) => {
    if (ok) wbReleaseJobLock()
  }).finally(() => { wbJobCleanupTask = null })
  return wbJobCleanupTask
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
      ...(r.partial ? { partial: true } : {}),
      text: r.text,
      at: r.at,
    })),
  }
}

function wbJobMessage(job) {
  const ok = (job.results || []).filter((r) => r.ok).length
  const failed = (job.results || []).length - ok
  const label = job.kind === 'checkin' ? '签到' : '刷新'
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
function wbSlotEntry(state, slot) {
  const prev = state.slots && state.slots[slot.kind]
  return prev && prev.day === slot.day ? prev : { day: slot.day, slots: {}, attempts: {}, settled: {} }
}

function wbRememberSlotResults(state, slot, results) {
  if (!slot) return null
  const entry = wbSlotEntry(state, slot)
  entry.slots = entry.slots || {}
  entry.attempts = entry.attempts || {}
  entry.settled = entry.settled || {}
  const settled = new Set(entry.settled[slot.at] || [])
  for (const result of results) if (result.ok || result.partial) settled.add(result.accountId)
  entry.settled[slot.at] = [...settled]
  state.slots[slot.kind] = entry
  return entry
}

async function wbNoteSlot(slot, ok, results = []) {
  if (!slot) return
  const state = await wbLoadState()
  const entry = wbRememberSlotResults(state, slot, results)
  if (ok && slot.deferred) return wbSaveState(state)
  if (ok) entry.slots[slot.at] = true
  else entry.attempts[slot.at] = (entry.attempts[slot.at] || 0) + 1
  await wbSaveState(state)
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
  const key = account && wbLoginKey(account)
  if (key && wbRefreshBusy.has(key)) return wbRefreshBusy.get(key)
  const task = wbRefreshAccountOnce(account, opts || {}).finally(() => {
    if (key) wbRefreshBusy.delete(key)
  })
  if (key) wbRefreshBusy.set(key, task)
  return task
}

async function wbRefreshAccountOnce(account, opts) {
  const attemptAt = Date.now()
  const current = await wbLoadAccount(account.id)
  if (wbIsKeyAccount(current)) return { ok: false, text: '历史密钥账号不支持个人状态刷新，请登录 WorkBuddy' }
  if (!wbSameLogin(current, account) || !wbWorkBuddyGrant(current)) return { ok: false, text: '需要登录 WorkBuddy' }
  if (wbAccountDisabled(current)) return { ok: false, text: '账号已停用' }
  if (!wbCanAuthorize(current) && wbRenewalHold(current)) return { ok: false, text: wbRenewalHold(current) }
  if (!wbCanAuthorize(current)) {
    await wbMarkExpired(current, current.expiredReason || '登录已过期，请重新登录')
    return { ok: false, text: '需要重新登录 WorkBuddy' }
  }
  account = current
  await wbUpdateAccount(account.id, latest => {
    if (!wbSameLogin(account, latest)) return false
    latest.lastRefreshAt = attemptAt
  })
  const notes = []
  let ok = true
  try {
    const credits = await wbFetchCredits(account)
    notes.push(credits ? '积分 ' + credits.total : '积分未知')
  } catch (e) {
    ok = false
    notes.push('积分读取失败：' + (e.said || e.message || e))
    await wbNoteAccountError(account, e)
    if (e.billingAuthRefusal || e.signInGone === true || e.renewalFailed || e.authChanged || e.redirect || wbSignInGone(e)) return { ok: false, text: notes.join('；') }
  }
  if (!account.enterpriseId && !wbTasksPaused(account)) try {
    const st = await wbCheckinStatus(account)
    if (st.checked) await wbUpdateAccount(account.id, (latest) => {
      if (!wbSameLogin(account, latest) || latest.expired) return false
      const today = wbDay()
      const cur = latest.checkin
      if (!cur || cur.day !== today || cur.outcome === 'failed' || cur.outcome === 'inactive') {
        latest.checkin = { day: today, outcome: 'done', credit: st.credit, streak: st.streak, at: st.at, source: 'upstream' }
        if (latest.checkinPendingDay === today) delete latest.checkinPendingDay
      } else return false
    })
  } catch (e) {
    // Status is informational; credits and streak still stand.
  }
  if (wbTaskEligible(account) && !wbTasksPaused(account)) try {
    const streak = await wbFetchStreak(account, opts.auto ? { noRetry: true } : undefined)
    if (streak) notes.push('连登 ' + streak.days + ' 天')
  } catch (e) {
    // Streak is informational.
  }
  if (ok && wbSameLogin(account, await wbLoadAccount(account.id))) {
    try {
      await wbRouteRecover(account.id)
    } catch (e) {
      // Routing recovery is best effort.
    }
  }
  return { ok: ok, text: notes.join('；') }
}

/** Refreshes one account after an action that may change its balance (check-in). */
async function wbRefreshAfterAction(account) {
  if (!wbCanAuthorize(account)) return null
  try {
    const latest = await wbLoadAccount(account.id, true)
    if (!wbSameLogin(account, latest) || wbTasksPaused(latest) ||
        (latest.checkin?.day === wbDay() && latest.checkin.outcome === 'failed')) return null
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
    if (!wbCanAuthorize(account)) continue
    if (options.stopWhenBusy && wbJobLocked) break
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
  if (!wbCanAuthorize(account)) return false
  const last = wbAccountRefreshAt(account)
  return !last || now - last >= WB_ACCOUNT_REFRESH_MS
}

let wbHourlyRefreshBusy = null

/** Hourly background refresh of due accounts (sequential, silent, persisted throttle in
 *  account.lastRefreshAt). A running job skips the round; the next tick retries. */
async function wbHourlyRefresh(now, knownAccounts) {
  if (wbHourlyRefreshBusy) return wbHourlyRefreshBusy
  const task = (async () => {
    if (wbJobLocked) return { busy: true }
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
  if (wbJobLocked) {
    wbAutoRefreshPending = true
    return { busy: true }
  }
  if (wbAutoRefreshBusy) return wbAutoRefreshBusy
  const now = Date.now()
  if (!options.force && wbAutoRefreshAt && now - wbAutoRefreshAt < WB_AUTO_REFRESH_GAP_MS) return { throttled: true }
  wbAutoRefreshAt = now
  const task = (async () => {
    try {
      const accounts = (await wbListAccounts()).filter(wbCanAuthorize)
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

/**
 * @typedef {{authChanged?:boolean, stopped?:boolean, taskPauseUntil?:number, taskPauseKind?:string, redirect?:boolean,
 *   restricted?:boolean, signInGone?:boolean, status?:number, code?:number|string}} WBTaskFailure
 * @param {unknown} e
 * @returns {e is WBTaskFailure}
 */
function wbTaskStop(e) {
  if (!e || typeof e !== 'object') return false
  const failure = /** @type {WBTaskFailure} */ (e)
  return !!(failure.authChanged || failure.stopped || failure.taskPauseUntil || failure.redirect || failure.restricted ||
    failure.signInGone || [401, 403, 429].includes(failure.status || 0) || Number(failure.code) === 12153)
}

// Called inside the account lock. Persist the attempt before network I/O, including on restart.
async function wbAutomaticTasks(account, day, slot) {
  const key = 'tasks:v2:' + account.id
  const row = await wbStoreGet(key, {}, true)
  const now = Date.now()
  if (day !== wbDay() || row.pauseUntil > now || row.restrictedDay === day || wbTasksPaused(account)) return []
  const travelOnly = !slot && row.sweepAt && wbDay(row.sweepAt) === day && now - row.sweepAt < 900000
  if (travelOnly) {
    const travel = row.sections?.travel
    const trip = travel?.items.find(i => i.type === 'travel')
    const arrival = trip?.state === 'traveling' && trip.end > travel.at ? trip.end : Infinity
    if (now < Math.min(arrival, (row.tripAt || row.sweepAt) + 300000) || now - row.tripAt < 60000) return []
    if (trip?.limited && ['idle', 'finished'].includes(trip.state)) return []
  } else row.sweepAt = now
  row.tripAt = now
  await wbTaskSave(account, row)
  const notes = []
  try {
    if (!travelOnly) {
      const result = wbTaskResult()
      try {
        await wbTaskRun(account, { type: 'tasks.sweep', scheduled: true }, result)
        notes.push('接取 ' + result.accepted + '，领取 ' + result.claimed + '，待核对 ' + result.pending, ...result.errors)
      } catch (e) {
        if (wbTaskStop(e)) throw e
        notes.push('成长跳过：' + wbTaskText(e.message, account))
      }
    }
    notes.push(...await wbScheduledRewards(account, day, travelOnly))
  } catch (e) {
    if (wbTaskStop(e)) {
      if (e.authChanged) throw e
      const latest = await wbStoreGet(key, {}, true)
      if (!(latest.pauseUntil > Date.now())) {
        latest.pauseUntil = e.taskPauseUntil || Date.now() + WB_TASK_PAUSE_MS
        latest.pauseKind = e.signInGone ? 'auth' : e.taskPauseKind || 'cooldown'
        if (e.signInGone) latest.pauseLoginAt = account.loginAt || 0
      }
      if (e.restricted) latest.restrictedDay = day
      await wbTaskSave(account, latest)
      throw e
    }
    notes.push('奖励暂停：' + wbTaskText(e.message, account))
  }
  return notes
}

async function wbRewardTick(accounts, now) {
  if (!wbTryJobLock()) return
  try {
    const day = wbDay(now), state = await wbLoadState()
    for (const a of accounts) {
      if (!wbTaskEligible(a) || wbTasksPaused(a) || state.restricted?.[a.id] === day) continue
      try {
        const notes = await wbWithTaskLock(a.id, () => wbAutomaticTasks(a, day, false))
        if (notes.length) await wbRewardGap()
      } catch (e) {
        if (e.signInGone) await wbNoteAccountError(a, e)
      }
    }
  } finally { wbReleaseJobLock() }
}

async function wbRunJobAccount(job, account, state) {
  // A restricted account stays paused for each scheduled check-in for the rest of
  // the Beijing day. Only a manual or single-account action from the panel/tools is allowed.
  if (job.trigger === 'schedule' && state.restricted && state.restricted[account.id] === wbDay()) {
    return { ok: true, text: '账号今日被 WorkBuddy 限制，自动签到已暂停' }
  }
  if (job.kind === 'checkin') {
    if (job.trigger === 'schedule') return wbWithTaskLock(account.id, async () => {
      const settings = await wbReadSettings(), day = wbDay()
      if (job.slot?.day !== day || !settings.checkinTimes.includes(job.slot.at) || wbAuthPaused(account)) return { ok: true, text: '自动任务已暂停' }
      const previous = account.checkin
      const rec = previous?.day === day && previous.outcome !== 'failed' ? previous : await wbCheckinLocked(account)
      const notes = [wbCheckinLabel(rec)]
      if (rec.outcome === 'failed' || rec.outcome === 'blocked') return { ok: false, partial: rec.outcome === 'blocked' || !!rec.authRefused, text: notes[0] }
      if (wbTaskEligible(account)) notes.push(...await wbAutomaticTasks(account, day, true))
      await wbRefreshAfterAction(account)
      return { ok: true, text: notes.join(' · ') }
    })
    const rec = await wbCheckin(account)
    // Keep the balance, streak and check-in card in sync right after a check-in.
    await wbRefreshAfterAction(account)
    return { ok: rec.outcome !== 'failed' && rec.outcome !== 'blocked', text: wbCheckinLabel(rec) }
  }
  if (job.kind === 'refresh') {
    return await wbRefreshAccount(account)
  }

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
 * opts: { kind: 'checkin'|'refresh', accountIds, trigger, slot }
 */
async function wbStartJob(options) {
  if (!options || (options.kind !== 'checkin' && options.kind !== 'refresh')) return { error: '不支持的操作' }
  if (!wbTryJobLock()) return { error: '已有任务正在运行，请稍后再试' }
  let started = false
  try {
    const answer = await wbStartJobLocked(options || {})
    started = !!answer.job
    return answer
  } finally {
    if (!started) wbReleaseJobLock()
  }
}

async function wbStartJobLocked(options) {
  const accounts = []
  for (const id of options.accountIds || []) {
    const acc = await wbLoadAccount(id)
    if (wbCanAuthorize(acc) && (options.kind !== 'checkin' || !acc.enterpriseId)) accounts.push(acc)
  }
  if (!accounts.length) return { error: '没有可用的 WorkBuddy 账号' }
  const state = await wbLoadState()
  const job = {
    id: await wbNewId('job_'),
    kind: options.kind,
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
        const fresh = await wbLoadAccount(account.id)
        let result
        try {
          result = !wbSameLogin(account, fresh) || !wbCanAuthorize(fresh)
            ? { ok: false, partial: true, text: '账号已移除或不可用，未执行' }
            : await wbRunJobAccount(job, fresh, state)
        } catch (e) {
          if (e && e.restricted === true && job.trigger !== 'manual') state.restricted[fresh.id] = wbDay()
          if (fresh) await wbNoteAccountError(fresh, e)
          result = { ok: false, partial: !!(e && e.jobPartial), text: wbScrubText(e && e.message ? e.message : String(e), fresh) }
        }
        job.results.push({
          accountId: account.id,
          accountName: wbDisplayName(fresh || account, accounts),
          siteShort: wbSite(account.site).short,
          ok: !!result.ok,
          partial: result.partial === true,
          text: wbScrubText(result.text || '', fresh),
          at: Date.now(),
        })
        job.progress.done++
        // Recover completed slot accounts from the same atomic checkpoint after a reload.
        wbRememberSlotResults(state, job.slot, [job.results[job.results.length - 1]])
        await wbSaveTaskCheckpoint(state, job)
        const more = job.progress.done < job.progress.total
        const gapMs = !more ? 0 : job.trigger === 'schedule' ? wbRandomInt(300, 799) : wbAccountGapMs(job.kind)
        job.message = more && gapMs >= 1000 ? wbAccountGapText(job.kind, gapMs) : ''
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
      job.state = failed === 0 ? 'done' : failed === job.results.length && !job.results.some((r) => r.partial) ? 'failed' : 'partial'
      await wbNoteSlot(job.slot, job.state === 'done', job.results)
    } catch (e) {
      await wbSaveState(state).catch(() => {})
      job.state = 'failed'
      job.message = wbScrubText(e && e.message ? e.message : String(e), null)
      await wbNoteSlot(job.slot, false, job.results)
    } finally {
      job.finishedAt = Date.now()
      if (!job.message) job.message = wbJobMessage(job)
      await wbFinishJobStorage(job)
      await wbBroadcast({ type: 'job', job: wbPublicJob(job) })
      await wbRefreshNativeViews()
      let snapshot = null
      try {
        snapshot = await wbBuildSnapshot()
        await wbBroadcast({ type: 'snapshot', data: snapshot })
      } catch (e) {
        console.error('snapshot after job: ' + (e && e.message))
      }
      await wbNotify(job.kind === 'checkin' ? 'WorkBuddy 签到完成' : 'WorkBuddy 刷新完成', job.message)
      await wbUpdateStatus(snapshot)
    }
  })().finally(() => { if (!wbJobCleanupPending) wbReleaseJobLock() })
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
  for (const account of await wbListAccounts()) await wbResumeLoginTasks(account)
  return job
}

let wbStatusLast = { set: false, text: null }

/** Keeps the line under the plugin's name: accounts, job, next scheduled run. Writes only when it changes. */
async function wbUpdateStatus(snapshot) {
  try {
    const snap = snapshot || (await wbBuildSnapshot())
    const alive = snap.accounts.filter(wbPublicChatAvailable).length
    let text = null
    if (!snap.accounts.length) text = null
    else if (snap.busy && snap.job) text = '正在执行：' + (snap.job.kind === 'checkin' ? '签到' : '刷新') + ' ' + snap.job.progress.done + '/' + snap.job.progress.total
    else text = alive + '/' + snap.accounts.length + ' 个账号可用'
    if (wbStatusLast.set && wbStatusLast.text === text) return
    await kettu.call('status.set', text)
    wbStatusLast = { set: true, text: text }
  } catch (e) {
    // status is cosmetic
  }
}

const WB_AUTO_RENEW_WINDOW_MS = 60 * 60 * 1000
let wbAutoRenewBusy = null

/** Urgent 401s and expiring grants go first. All renewal triggers share the
 *  durable hold and backoff in wbEnsureFresh, including long-lived grants. */
async function wbAutoRenewNear(now) {
  if (wbAutoRenewBusy) return wbAutoRenewBusy
  const task = (async () => {
    const accounts = (await wbListAccounts()).filter(wbRefreshable).sort((a, b) =>
      Number(!!b.authFailed401) - Number(!!a.authFailed401) || (a.expires || 0) - (b.expires || 0))
    let renewed = 0
    for (const account of accounts) {
      if (wbAuthPaused(account, now) || account.aheadRetryAt > now) continue
      // Short-lived browser grants must not enter the renewal window at issuance.
      const windowMs = account.accessLifeMs > 0 ? Math.min(WB_AUTO_RENEW_WINDOW_MS, account.accessLifeMs / 2) : WB_AUTO_RENEW_WINDOW_MS
      const near = account.authFailed401 || wbTokenNear(account, now) || (!!account.expires && now > account.expires - windowMs)
      const ahead = !near && wbAheadDue(account, now)
      if (!near && !ahead) continue
      try {
        await wbEnsureFresh(account, { force: true, background: true })
        renewed++
        if (ahead) await wbLog('已提前续期 ' + (account.name || account.id) + ' 的登录', 'info', account)
      } catch (e) {
        if (ahead && e.renewalFailed) await wbLog(wbScrubText(e.message, account), 'warn', account)
        else await wbNoteAccountError(account, e)
      }
    }
    return renewed
  })().finally(() => {
    wbAutoRenewBusy = null
  })
  wbAutoRenewBusy = task
  return task
}

/** The per-minute scheduler: pending sign-ins, providers, near-expiry renewal, due check-in slots and hourly account refresh. A started job defers the hourly refresh to the
 *  next tick; a running job skips it without error. */
async function wbTick() {
  await wbRetryJobCleanup()
  await Promise.all([wbCreditLedger.retry(), wbQuotaLedger.retry()])
  const now = Date.now()
  let signedIn = false
  try {
    signedIn = await wbPollPendingLogins(now)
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
  await wbNativeTick().catch(() => {})
  // Completing an approval only reads state. Resume scheduled jobs on the next wake.
  if (signedIn) return { signedIn: true }
  if (wbJobLocked) return { busy: true }
  const settings = await wbReadSettings()
  const accounts = (await wbListAccounts()).filter(wbCanAuthorize)
  if (accounts.length) {
    const state = await wbLoadState()
    state.slots = state.slots || {}
    const day = wbDay(now)
    const slotDone = (kind, at) => {
      const entry = state.slots[kind]
      return !!(entry && entry.day === day && entry.slots && entry.slots[at])
    }
    const slotTries = (kind, at) => (wbSlotEntry(state, { kind: kind, day: day }).attempts || {})[at] || 0
    const due = wbDueSlot(wbParseTimes(settings.checkinTime), now)
    if (due && !slotDone('checkin', due) && slotTries('checkin', due) < 3) {
      // Check-in settles daily. Domestic rewards settle separately in each scheduled slot.
      const settled = new Set((wbSlotEntry(state, { kind: 'checkin', day: day }).settled || {})[due] || [])
      let deferred = false
      const pending = accounts.filter(a => {
        if (a.enterpriseId || settled.has(a.id) || wbTasksPaused(a) || state.restricted?.[a.id] === day) return false
        if (wbAuthPaused(a)) { deferred = true; return false }
        if (a.checkin?.day !== day || a.checkin.outcome === 'failed') return true
        return wbTaskEligible(a) && a.checkin.outcome !== 'blocked'
      })
      if (pending.length) {
        const started = await wbStartJob({ kind: 'checkin', accountIds: pending.map((a) => a.id), trigger: 'schedule', slot: { kind: 'checkin', day: day, at: due, deferred } })
        return { started: started.job ? 'checkin' : started.error }
      }
      if (!deferred) await wbNoteSlot({ kind: 'checkin', day: day, at: due }, true)
    }
    try {
      const hourly = await wbHourlyRefresh(now, accounts)
      await wbRewardTick(accounts, now)
      if (hourly && (hourly.refreshed || hourly.failed)) return { refreshed: hourly.refreshed, failed: hourly.failed }
    } catch (e) {
      console.error('account refresh: ' + (e && e.message))
    }
  }
  return { idle: true }
}
