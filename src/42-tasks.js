// Domestic personal growth tasks. Only the official list can authorize a write.
'use strict'

const wbTaskLocks = new Set()
const wbTaskReads = new Map()
const WB_TASK_OPTIONS = { timeoutMs: 15000, noRetry: true, taskAuth: true }
const WB_TASK_WRITE = { ...WB_TASK_OPTIONS, timeoutMs: 20000 }
const WB_TASK_PAUSE_MS = 15 * 60 * 1000

function wbPauseTaskAuth(row, error) {
  if (error.taskPauseUntil && !(row.pauseUntil > error.taskPauseUntil)) {
    row.pauseUntil = error.taskPauseUntil
    row.pauseKind = error.taskPauseKind
  }
}

function wbTasksPaused(a) {
  return a?.taskPauseUntil > Date.now() || (a?.checkin?.day === wbDay() &&
    (a.checkin.outcome === 'blocked' || a.checkin.authRefused === true))
}

/** @typedef {{pauseUntil?:number, restrictedDay?:string, sweepAt?:number, tripAt?:number, at?:number, error?:string}} WBTaskTimes */
/** @param {{id:string}} a @param {WBTaskTimes} row @param {Record<string,string>} restricted @param {string} day */
function wbTaskHold(a, row, restricted, day) {
  return wbTasksPaused(a) || (row?.pauseUntil || 0) > Date.now() || row?.restrictedDay === day || restricted?.[a.id] === day
}

// 0.5.28 wrote the generated refusal text and the sweep start, but no cause.
// Only the matching local midnight and a demonstrably older 401 prove a stale hold.
/** @param {{loginAt:number, taskPauseUntil?:number, checkin?:{authRefused?:boolean, message?:string, at:number}}} a @param {WBTaskTimes} row */
function wbOldTaskAuth(a, row) {
  const until = a.taskPauseUntil || 0
  if (!Number.isFinite(until) || until <= 0 || until >= 8640000000000000 || ((row.pauseUntil || 0) > Date.now() && row.pauseUntil !== until)) return false
  const suffix = '，任务已暂停至北京时间 ' + wbDay(until) + ' ' + wbClock(until)
  /** @param {unknown} text @param {number} at */
  const matches = (text, at) => at > 0 && at < a.loginAt && wbRouteNextBeijingMidnight(at) === until &&
    typeof text === 'string' && text.endsWith(suffix) && /^(任务|签到)鉴权失败（HTTP (401(，code 12153)?|200，code 12153)）$/.test(text.slice(0, -suffix.length))
  const attempt = Math.max(row.sweepAt || 0, row.tripAt || 0)
  return (row.pauseUntil === until && !((row.at || 0) > attempt) && matches(row.error, attempt)) ||
    (a.checkin?.authRefused && matches(a.checkin.message, a.checkin.at))
}

// Run after approval has committed (also on upgrade for an already re-signed-in card).
// Serialize with both account and task writes. Never remove a pending receipt.
/** @param {{id:string, source?:string, loginAt?:number, taskPauseUntil?:number, checkin?:{authRefused?:boolean}}} account */
async function wbResumeLoginTasks(account, approved = false) {
  if (account.source !== 'workbuddy' || !account.loginAt || !wbAccessValid(account)) return
  if (!approved && !account.taskPauseUntil && !account.checkin?.authRefused) return
  await wbAccountWrite(async () => {
    const a = await wbLoadAccount(account.id, true)
    if (!wbSameLogin(a, account) || !wbAccessValid(a)) return
    const key = 'tasks:v2:' + a.id, row = await wbStoreGet(key, {}, true)
    const pause = a.taskPause
    const refused = a.checkin?.outcome === 'failed' && a.checkin.authRefused && a.checkin.at <= a.loginAt
    const stale = pause ? pause.kind === 'auth' && pause.loginAt < a.loginAt && pause.until === a.taskPauseUntil : wbOldTaskAuth(a, row)
    const revoked = approved && row.pauseKind === 'auth' && row.pauseLoginAt < a.loginAt
    if (!stale && !revoked && !(refused && !a.taskPauseUntil && a.checkin.at < a.loginAt)) return
    if (row.restrictedDay === wbDay() || (a.checkin?.outcome === 'blocked' && a.checkin.day === wbDay()) ||
        (await wbStoreGet('runstate', {}, true)).restricted?.[a.id] === wbDay()) return
    const until = pause?.retryAt > Date.now() ? pause.retryAt : 0
    if (revoked || (stale && row.pauseUntil === a.taskPauseUntil && (!row.pauseKind || row.pauseKind === 'auth'))) {
      row.pauseUntil = until
      row.pauseKind = until ? 'cooldown' : ''
      delete row.pauseLoginAt
      if (/^(任务|签到)鉴权失败|^登录已被撤销/.test(row.error)) row.error = ''
      for (const section of Object.values(row.sections || {})) {
        if (!section?.stopped || !/^(任务|签到)鉴权失败/.test(section.error)) continue
        section.error = ''
        section.stopped = false
        section.blocked = true
        delete section.revision
      }
      if (!await wbStoreSet(key, row)) return
    }
    if (!stale && !refused) return
    if (refused) delete a.checkin
    if (stale && until) {
      a.taskPause = { kind: 'cooldown', until, at: pause.at }
      a.taskPauseUntil = until
    } else if (stale) {
      delete a.taskPause
      delete a.taskPauseUntil
    }
    if (await wbStoreSet('account:' + a.id, a)) wbLiveAccountChanged(a)
  })
}

// A task refusal applies to this account's check-in and rewards only. Enforce
// it for the tool, panel, scheduler and queued requests, even after a restart.
async function wbTaskRefusal(a, e) {
  const at = Date.now()
  const kind = e.limited || e.status === 429 || e.code === 429 ? 'limited' : e.verification ? 'verification' :
    e.restricted || e.blocked || e.status === 403 || e.code === 11140 ? 'restricted' :
      e.taskAuthRefusal ? 'auth' : e.retryAt > at ? 'cooldown' : ''
  if (kind) {
    const until = kind === 'cooldown' ? e.retryAt : Math.max(wbRouteNextBeijingMidnight(at), e.retryAt || 0)
    const saved = await wbUpdateAccount(a.id, latest => {
      if (!wbSameCredentials(a, latest) || latest.expired) return false
      if (latest.taskPauseUntil > at && latest.taskPause?.kind !== 'auth' && kind === 'auth') return true
      latest.taskPauseUntil = Math.max(latest.taskPauseUntil || 0, until)
      latest.taskPause = { kind, at, loginAt: a.loginAt || 0, until: latest.taskPauseUntil,
        retryAt: Math.max(e.retryAt || 0, latest.taskPause?.retryAt || 0), httpStatus: e.status, code: e.code || 0 }
    })
    if (!saved) throw wbErr('账号已变化或无法保存任务暂停状态', { stopped: true, authChanged: true })
    e.taskPauseKind = saved.taskPause?.kind
    e.taskPauseUntil = saved.taskPauseUntil
    e.message += '，任务已暂停至北京时间 ' + wbDay(saved.taskPauseUntil) + ' ' + wbClock(saved.taskPauseUntil)
  }
  throw e
}

async function wbWithTaskLock(id, work) {
  if (wbTaskLocks.has(id)) throw wbErr('该账号正在处理任务，请等本轮结束')
  wbTaskLocks.add(id)
  try { return await work() } finally { wbTaskLocks.delete(id) }
}

function wbTaskEligible(a) {
  return wbCanAuthorize(a) && !a.enterpriseId && a.site === 'workbuddy' && !wbAuthPaused(a)
}

async function wbTaskAccount(expected) {
  const a = await wbLoadAccount(expected.id, true)
  if (!wbSameLogin(a, expected)) throw wbErr('WorkBuddy 登录已变化，请刷新任务', { authChanged: true })
  if (wbTasksPaused(a)) throw wbErr('该账号任务已暂停，请次日再试', { stopped: true })
  if (!wbTaskEligible(a)) throw wbErr('需要登录 WorkBuddy 国内个人账号或检查设备状态', { stopped: true })
  return a
}

function wbTaskText(value, a) {
  return wbScrubText(value, a).replace(/\S+:\/\/\S+/g, '').slice(0, 200)
}

function wbTaskNumber(v) {
  return (typeof v === 'number' || (typeof v === 'string' && v.trim())) && Number.isFinite(+v) && +v >= 0 ? +v : null
}

function wbTaskTime(v) {
  if (!v) return 0
  return Number(v) ? Number(v) * (Number(v) < 1e11 ? 1000 : 1) : Date.parse(v)
}

// Reject paid or ambiguous overrides to fixed task-only costs.
function wbTaskAllowed(data, unit) {
  if (!data || data.enabled === false || data.disabled || data.eligible === false || data.paid || data.locked || data.cooldown) return false
  for (const [key, value] of Object.entries(data)) {
    const field = key.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase()
    if (['requires_payment', 'requires_purchase', 'is_paid', 'pay_required', 'daily_limit_reached', 'limit_reached'].includes(field) || /(^|_)trial($|_)/.test(field)) {
      if (value !== false && value !== 0) return false
    } else if (field === 'cooldown_seconds' && wbTaskNumber(value) !== 0) return false
    else if (field === 'cooldown_until' && value && !(wbTaskTime(value) <= Date.now())) return false
    else if (field === 'remaining_count' && (wbTaskNumber(value) ?? 0) <= 0) return false
    else if (['can_claim', 'is_eligible', 'can_receive'].includes(field) && value !== true) return false
    else if (['expired', 'is_expired', 'is_locked'].includes(field) && value !== false) return false
    else if (field === 'is_free' && value !== true) return false
    else if (unit === 'voucher' && key === 'voucher_cost') {
      const cost = wbTaskNumber(value), available = wbTaskNumber(data.voucher_balance)
      if (!Number.isSafeInteger(cost) || !Number.isSafeInteger(available) || cost > available) return false
    } else if (/^(cost_type|cost_unit|currency|payment_type|currency_type|pay_type)$/.test(field)) {
      if (value === 'voucher' && data.voucher_cost === undefined) return false
      if (value !== 'free' && (!unit || value !== unit)) return false
    } else if (/(^|_)(cost|fee|price|payment|consume|charge|spend|deduct|deduction|pay)($|_)/.test(field)) {
      if (unit === 'energy' && ['energy_cost', 'cost_per_open', 'open_cost'].includes(key)) continue
      if (wbTaskNumber(value) !== 0) return false
    }
  }
  return true
}

function wbTaskOwned(data, account) {
  return data && typeof data === 'object' && !Array.isArray(data) &&
    [data.uid, data.user_id, data.userId, data.owner_uid, data.ownerUid, data.owner_id, data.ownerId].every(id => id == null || String(id) === account.uid) &&
    [data.accountId, data.account_id].every(id => id == null || String(id) === account.id || String(id) === account.uid) &&
    (!data.site || data.site === account.site) && !(data.enterprise_id || data.enterpriseId)
}

function wbTaskItem(t, a) {
  if (!t) return null
  const code = String(t.task_code || t.taskCode || '')
  const name = wbTaskText(t.title || t.name || code, a)
  const description = wbTaskText(t.description || t.task_desc, a)
  if (!/^[\w.-]+$/.test(code) || code !== wbScrubText(code, a) ||
      /^(wb_wechat_oa_subscribe_task|Expert_Philanthropy|wb_finder_follow|black_cat)$/i.test(code) ||
      /公众号|视频号|公益|捐赠|捐款|邀请好友|试用|开通会员|购买|trial/i.test(code + name + description)) return null
  const p = t.progress || t
  const current = wbTaskNumber(p.current), target = wbTaskNumber(p.target)
  const states = [t.accept_status || t.acceptStatus, t.status].map(s => String(s || '').toLowerCase())
  const has = (...values) => states.some(s => values.includes(s))
  const done = has('claimed', 'finished', 'done', 'already_claimed') || !!t.claimed_at || t.claimed === true || t.already_claimed === true
  const until = t.valid_end || t.expires_at || t.expiresAt
  const endsAt = wbTaskTime(until)
  const locked = !wbTaskOwned(t, a) || !wbTaskOwned(p, a) || !wbTaskAllowed(t) || !wbTaskAllowed(p) ||
    has('locked', 'expired', 'disabled', 'ineligible', 'restricted') || (!!until && !(endsAt > Date.now())) ||
    (!!t.valid_start && !(wbTaskTime(t.valid_start) <= Date.now()))
  const manual = /^(Buddy_App|RichMeow_Chat|skill_share|Sequential_Tasks_|school_season|app$|invite|desktop)/i.test(code) || /桌面|手机|小程序|授权|分享/.test(name + description)
  const known = /^(ai_chat|expert|first_buddy|create_canvas|template_5|expert_5|Expert_team_use_3|skill_1|automation_1|playbook_prompt|Expert_lighthouse|WorkBuddy_Valorant|workstation_expert|expert_use_[\w.-]+|Hp_Appearance|Library_read|chat_5|Model_chat_GLM5.2)$/i.test(code)
  const ready = has('completed', 'claimable', 'complete') || (target > 0 && current >= target)
  const auto = code === 'first_buddy' || has('auto') || /^auto$/i.test(t.task_type || t.taskType) || t.auto === true
  const claimable = !done && !locked && (known || (manual && has('completed', 'claimable', 'complete'))) && ready
  const accept = t.can_accept !== false && known && !manual && !auto && !locked && has('not_accepted') && !has('accepted')
  return { code, name, description, current, target, endsAt, manual, locked, done, claimable,
    period: wbTaskText(t.period_key || (t.task_type === 'daily' ? wbDay() : ''), a),
    rewardCredit: wbTaskNumber(t.reward_credit), rewardEnergy: wbTaskNumber(t.reward_energy), rewardBuddy: !!t.reward_buddy,
    action: done ? 'done' : claimable ? 'claim' : accept ? 'accept' : 'progress' }
}

async function wbTasksLoad(list) {
  const legacy = await wbStoreGet('tasks-state', {})
  /** @type {Record<string, WBTaskTimes>} */
  const accounts = {}
  await wbAccountMap(list.filter(wbTaskEligible), async ({ id }) => {
    const row = await wbStoreGet('tasks:v2:' + id, null)
    if (row) accounts[id] = row
    else if (legacy && legacy.accounts && legacy.accounts[id]) accounts[id] = { error: '旧版数据，请刷新任务' }
  })
  return { accounts, restricted: (await wbStoreGet('runstate', {})).restricted }
}

function wbTasksPublic(state, accounts) {
  const rows = accounts.filter(wbTaskEligible).map(a => {
    const row = state.accounts[a.id] || {}
    const stale = !row.at || wbDay(row.at) !== wbDay() || !!row.error || Date.now() - (row.at || 0) > 60000
    const tasks = row.tasks || []
    /** @type {Record<string, WBTaskSection>} */
    const sections = {}
    for (const [key, status] of Object.entries(row.sections || {})) {
      if (!Object.prototype.hasOwnProperty.call(WB_REWARD_TTL, key) || !status) continue
      sections[key] = wbRewardCurrent(a, key, status) ? status : { ...status, blocked: true, revision: '' }
    }
    return { id: a.id, name: wbDisplayName(a, accounts), site: a.site, siteName: wbSite(a.site).nameZh,
      at: row.at || 0, error: row.error || '', sections, stale,
      open: tasks.filter(t => !t.done), done: tasks.filter(t => t.done) }
  })
  return { at: Math.max(0, ...rows.map(r => r.at)), accounts: rows }
}

function wbTaskSave(account, row, receipts = false) {
  return wbAccountWrite(async () => {
    if (!wbSameLogin(account, await wbLoadAccount(account.id, true))) throw wbErr('账号已变化，请刷新任务', { authChanged: true })
    if (!await wbStoreSet((receipts ? 'tasks:receipts:' : 'tasks:v2:') + account.id, row)) {
      throw wbErr(receipts ? '无法保存领取记录，已停止提交' : '任务缓存保存失败')
    }
  })
}

function wbReceiptKey(t, action) { return JSON.stringify([t.code, t.period, action]) }

/** @returns {Promise<Array<NonNullable<ReturnType<typeof wbTaskItem>> & {pending?:boolean}>>} */
async function wbTaskList(a, row, receipts) {
  const data = await wbGet(await wbTaskAccount(a), '/v2/activity/growth/tasks', WB_TASK_OPTIONS)
  if (!data || !Array.isArray(data.tasks)) throw wbErr('任务列表不完整，请刷新')
  const allowed = wbTaskOwned(data, a) && wbTaskAllowed(data)
  const seen = new Map()
  for (const raw of data.tasks) {
    const t = wbTaskItem(raw, a)
    if (!t) continue
    if (!allowed) {
      t.locked = true
      t.claimable = false
      t.action = 'progress'
    }
    if (seen.has(t.code)) {
      // Ambiguous channels cannot be addressed safely by a code-only endpoint.
      const previous = seen.get(t.code)
      previous.action = 'progress'
      previous.claimable = false
      previous.locked = true
      continue
    }
    for (const action of ['accept', 'claim']) {
      const key = wbReceiptKey(t, action)
      if (!receipts[key]) continue
      if (t.done || (action === 'accept' && (t.claimable || raw.accept_status === 'accepted'))) receipts[key].confirmed = true
      if (t.action === action) {
        t.pending = true
        t.claimable = false
        t.action = 'progress'
      }
    }
    seen.set(t.code, t)
  }
  const rank = { claim: 0, accept: 1, progress: 2, done: 3 }
  row.tasks = Array.from(seen.values()).sort((x, y) => rank[x.action] - rank[y.action] ||
    (x.endsAt || Infinity) - (y.endsAt || Infinity) || y.rewardCredit - x.rewardCredit)
  row.at = Date.now()
  row.error = ''
  await wbTaskSave(a, row)
  return row.tasks
}

async function wbTaskRun(a, msg, result) {
  const id = a.id, key = 'tasks:receipts:' + id, day = wbDay()
  const row = await wbStoreGet('tasks:v2:' + id, {}, true)
  const receipts = await wbStoreGet(key, {}, true)
  for (const k of Object.keys(receipts)) {
    if (receipts[k].confirmed && Date.now() - receipts[k].at > 7 * 86400000) delete receipts[k]
  }
  async function persist() {
    await wbTaskSave(a, receipts, true)
  }
  let claimedHere = false
  async function submit(items, action) {
    if (msg.scheduled || msg.combined || msg.type === 'tasks.sweepEligible') {
      const latest = await wbTaskList(a, row, receipts)
      items = items.map(t => latest.find(i => i.action === action && (action === 'claim' || !i.manual) && i.code === t.code && i.period === t.period)).filter(Boolean)
      if (!items.length) return
    }
    const account = await wbTaskAccount(a)
    if (day !== wbDay() || items.some(t => t.endsAt && t.endsAt <= Date.now())) throw wbErr('任务跨日或已过期，请刷新')
    const accept = action === 'accept', codes = items.map(t => t.code)
    for (const t of items) receipts[wbReceiptKey(t, action)] = { at: Date.now() }
    await persist()
    try {
      const path = accept ? '/v2/activity/growth/tasks/accept' : '/activity/growth/tasks/' + encodeURIComponent(codes[0]) + '/claim'
      const data = await wbRequest(account, 'POST', path, { ...WB_TASK_WRITE, taskDay: day, body: accept ? { task_codes: codes } : {} })
      for (const t of items) {
        const k = wbReceiptKey(t, action)
        if (accept) {
          const r = data && Array.isArray(data.results) && data.results.find(r => r && r.task_code === t.code)
          if (!r || !r.status) { result.pending++; continue }
          if (r.status === 'accepted') result.accepted++
          else if (r.status === 'already_accepted') result.alreadyAccepted++
          else {
            delete receipts[k]
            result.errors.push(t.name + ' 接取未成功，请刷新')
            continue
          }
        } else if (!wbTaskOwned(data, account) || data.ok === false || data.success === false || data.claimed === false ||
            (data.task_code && data.task_code !== t.code)) { result.pending++; continue }
        else if (data.already_claimed === true || data.status === 'already_claimed') result.alreadyClaimed++
        else if (wbTaskNumber(data.credit) !== null || wbTaskNumber(data.energy) !== null || data.buddy || data.claimed === true) {
          claimedHere = true
          result.claimed++
          if (wbTaskNumber(data.credit) === null) result.unknownCredit++
          else result.credit += Number(data.credit)
          result.energy += wbTaskNumber(data.energy) || 0
        } else { result.pending++; continue }
        receipts[k].confirmed = true
      }
    } catch (e) {
      if (e.notSent || e.status === 429 || e.status === 400 || e.status === 401 || Number(e.code) === 12153) for (const t of items) delete receipts[wbReceiptKey(t, action)]
      else result.pending += items.length
      await persist()
      if (wbTaskStop(e)) throw e
      result.errors.push(wbTaskText(e.message, a))
    }
    await persist()
    await wbSleep(1000)
  }
  try {
    if (msg.section && msg.type === 'tasks.refresh') {
      await wbTaskRewards(a, row, msg.section, msg.force)
      return
    }
    if (msg.type === 'tasks.refresh' && msg.includeTravel) {
      await wbTaskRewards(a, row, 'travel', msg.force)
      if (row.sections.travel.stopped) return
    }
    if (msg.type === 'tasks.refresh' && msg.force === false && row.at && wbDay(row.at) === day && !row.error && Date.now() - row.at < 60000) return
    const tasks = await wbTaskList(a, row, receipts)
    await persist()
    if (msg.type === 'tasks.refresh') return
    if (msg.type === 'tasks.sweepEligible') {
      // Claim only. Use the server's current eligibility on every submission.
      for (const t of tasks) {
        const previous = receipts[wbReceiptKey(t, 'claim')]
        if (t.pending && previous && !previous.confirmed) { result.pending++; continue }
        if (!t.claimable) continue
        await submit([t], 'claim')
        if (result.pending || result.errors.length) break
      }
      if (!claimedHere && !result.pending && !result.errors.length) return
    } else if (msg.type !== 'tasks.sweep') {
      const item = tasks.find(t => t.code === msg.code)
      if (msg.period !== undefined && msg.period !== item?.period) throw wbErr('任务周期已变化，请刷新状态')
      if (!item || !['claim', 'accept'].includes(item.action) || msg.type !== 'tasks.' + item.action) {
        if (item && msg.type === 'tasks.accept' && item.action === 'progress' && !item.locked) result.skipped++
        else throw wbErr('当前任务不可操作，请刷新状态')
        return
      }
      await submit([item], item.action)
    } else {
      if (msg.scheduled) {
        // Each readback can unlock another task. Receipts suppress repeats across rounds.
        let list = tasks
        for (let round = 0; round < 20; round++) {
          const claim = list.find(t => t.claimable)
          const batch = claim ? [claim] : list.filter(t => t.action === 'accept').slice(0, 20)
          if (!batch.length) break
          await submit(batch, claim ? 'claim' : 'accept')
          list = await wbTaskList(a, row, receipts)
          if (result.errors.length || result.pending) break
        }
        await persist()
        return
      }
      const written = new Set()
      if (msg.combined) {
        result.pending += tasks.filter(t => t.pending && ['claim', 'accept'].some(k => {
          const receipt = receipts[wbReceiptKey(t, k)]
          return receipt && !receipt.confirmed
        })).length
        if (!tasks.some(t => t.claimable || t.action === 'accept')) return
      }
      async function claim(list) {
        for (const t of list) if (t.claimable && (!t.manual || msg.combined) && !written.has(t.code)) {
          written.add(t.code)
          await submit([t], 'claim')
        }
      }
      await claim(tasks)
      if (msg.mode !== 'claimOnly') {
        const accepts = tasks.filter(t => t.action === 'accept')
        for (let i = 0; i < accepts.length; i += 20) await submit(accepts.slice(i, i + 20), 'accept')
        if (accepts.length) await claim(await wbTaskList(a, row, receipts))
      }
    }
    await wbTaskList(a, row, receipts)
    await persist()
    if (claimedHere && !msg.scheduled && !msg.combined) {
      if (msg.type !== 'tasks.sweepEligible') await wbTaskRewards(a, row, 'streak', true)
      await wbFetchCredits(await wbTaskAccount(a)).catch(() => { result.balanceStale = true })
    }
  } catch (e) {
    if (e.signInGone) await wbNoteAccountError(a, e)
    wbPauseTaskAuth(row, e)
    row.error = wbTaskText(e.message, a)
    if (!e.authChanged && await wbLoadAccount(id, true)) await wbTaskSave(a, row)
    throw e
  }
}

function wbTaskResult() {
  return { accepted: 0, alreadyAccepted: 0, claimed: 0, alreadyClaimed: 0, pending: 0, skipped: 0, credit: 0, energy: 0, unknownCredit: 0,
    balanceStale: false, address: false, prize: '', notice: '', errors: /** @type {string[]} */ ([]) }
}

async function wbTasksBatch(msg, progress) {
  if (msg.type === 'tasks.refresh') return wbTaskBatchItems(msg, progress)
  if (msg.dryRun || msg.preview || msg.simulate) throw wbErr('试算不会执行任务')
  if (!wbTryJobLock()) throw wbErr('正在处理任务，请等本轮结束', { busy: true })
  try { return await wbTaskBatchItems(msg, progress) } finally { wbReleaseJobLock() }
}

/**
 * @param {{type:string, account?:string, accountIds?:string[], section?:string, mode?:string}} msg
 * @param {(update:object) => Promise<unknown>} progress
 */
async function wbTaskBatchItems(msg, progress) {
  const single = msg.type === 'tasks.reward' || msg.type === 'tasks.accept' || msg.type === 'tasks.claim'
  const ids = single ? [msg.account] : msg.accountIds
  if (msg.type === 'tasks.sweep' && msg.mode !== undefined && !['claimOnly', 'acceptAndClaim'].includes(msg.mode)) throw wbErr('清扫模式无效')
  const list = (await wbListAccounts()).filter(a => wbTaskEligible(a) && (ids === undefined || (Array.isArray(ids) && ids.includes(a.id))))
  const result = wbTaskResult()
  if (!list.length && msg.type !== 'tasks.refresh') throw wbErr('没有可操作的国内个人账号')
  for (let i = 0; i < list.length; i++) {
    const a = list[i]
    if (i) await wbWaitAccountGap('tasks', 300 + Math.floor(Math.random() * 500))
    if (msg.type === 'tasks.sweep') await progress({ type: 'tasks.progress', index: i + 1, total: list.length, accepted: result.accepted, claimed: result.claimed, pending: result.pending, failed: result.errors.length }).catch(() => {})
    try {
      const key = wbLoginKey(a) + ':' + (msg.section || 'growth')
      if (msg.type === 'tasks.refresh' && wbTaskReads.has(key)) await wbTaskReads.get(key)
      else {
        const run = wbWithTaskLock(a.id, async () => {
          const row = await wbStoreGet('tasks:v2:' + a.id, {}, true)
          if (wbTaskHold(a, row, (await wbStoreGet('runstate', {}, true)).restricted, wbDay())) throw wbErr('任务暂时暂停，请稍后刷新')
          return msg.type === 'tasks.reward' ? wbRewardSubmit(a, msg, result) : wbTaskRun(a, msg, result)
        })
        if (msg.type === 'tasks.refresh') wbTaskReads.set(key, run)
        try { await run } finally { if (wbTaskReads.get(key) === run) wbTaskReads.delete(key) }
      }
    } catch (e) { result.errors.push(wbTaskText(a.name + ' ' + (e instanceof Error ? e.message : '任务执行失败'), a)) }
  }
  return result
}
