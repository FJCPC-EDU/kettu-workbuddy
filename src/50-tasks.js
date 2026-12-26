// kettu-workbuddy — the task engine: growth tasks, sweep, activity streak,
// night task, cat travel, Buddy boxes and streak benefits.
// Adapted from magpie-workbuddy-plus engine.mjs (MIT).

'use strict'

const WB_FINDER_FOLLOW = 'wb_finder_follow'

function wbTaskCompleted(task) {
  if (!task) return false
  if (task.accept_status === 'completed') return true
  const parts = typeof wbTaskProgressParts === 'function' ? wbTaskProgressParts(task, 0) : (() => { const p = task.progress; return { current: Number(p && p.current) || 0, target: Number(p && p.target) || 0 } })()
  return !!(parts.target > 0 && parts.current >= parts.target)
}

function wbDaysBetween(a, b) {
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000)
}

function wbRound2(n) {
  return Math.round(n * 100) / 100
}

async function wbPerformAction(action, account, ctx) {
  const site = wbSite(account.site)
  const intl = site.ai
  const note = ctx.note
  const state = ctx.state
  const settings = ctx.settings || {}
  const salt = ctx.salt || state.salt || ''
  const checkpoint = async () => {
    if (ctx.checkpoint) await ctx.checkpoint()
  }
  const today = () => wbDay()
  const where = intl ? '国际版' : '国内'
  if (account.enterpriseId) {
    await note('企业账号没有个人成长奖励，跳过')
    return { skipped: true, reason: 'enterprise' }
  }

  const daily = async (name, run) => {
    const key = account.id + ':' + name
    if (state.daily[key] === today()) {
      await note((name === 'activity' ? '连登活跃' : name) + '：今天已完成')
      return { skipped: true }
    }
    const result = await run()
    state.daily[key] = today()
    await checkpoint()
    return result
  }

  // The mini program's own tasks are listed, accepted and claimed only as a mini-program client.
  const as = (mp) => (mp ? { extra: WB_MINI_PROGRAM } : {})

  const verifySubscription = async () => {
    if (intl) return
    try {
      await wbGet(account, '/v2/activity/growth/subscribe-task/status', as(true))
    } catch (e) {
      if (e.restricted || e.limited || wbDropped(e)) throw e
      await note('关注状态核对失败，仍按上游任务列表处理', 'warn')
    }
  }

  const tasks = async (mp) => {
    const result = await wbGet(account, '/v2/activity/growth/tasks', as(mp))
    if (!result || !Array.isArray(result.tasks)) throw wbErr('成长任务接口缺少 tasks 列表')
    return wbGrowthTasks(result.tasks).map((t) => (mp ? Object.assign({}, t, { mp: true }) : t))
  }

  const claim = async (task) => {
    const path = '/activity/growth/tasks/' + encodeURIComponent(task.task_code) + '/claim'
    let got
    try {
      got = await wbPost(account, path, {}, as(task.mp))
    } catch (e) {
      // Some mini-program tasks are claimed the ordinary way instead; a task not finished yet
      // upstream keeps its reward for the next run (never reported as claimed).
      if (!task.mp || e.status !== 400) {
        if (e.status === 400 && /task not completed|not completed|未完成/i.test(String(e.said || e.message || ''))) {
          await note((task.title || task.task_code) + '：上游尚未落账完成，领奖顺延到下次运行')
          return null
        }
        throw e
      }
      got = await wbPost(account, path, {})
    }
    await note((task.title || task.task_code) + '：已领奖，' + ((got && got.credit) || 0) + ' 积分 / ' + ((got && got.energy) || 0) + ' 能量', 'ok')
    return got || {}
  }

  // Batch accept (workbuddy2api-hub wb_tasks.py accept_tasks): reports on not_accepted tasks
  // never count, so accept in one batch and read the tasks back to see what really took.
  const acceptBatch = async (codes, mp) => {
    const out = { accepted: [], failed: [] }
    const list = (Array.isArray(codes) ? codes : []).filter(Boolean).slice(0, 40)
    if (!list.length) return out
    let res
    try {
      res = await wbPost(account, '/v2/activity/growth/tasks/accept', { task_codes: list }, as(mp))
    } catch (e) {
      if (e.restricted || wbDropped(e)) throw e
      out.failed = list.slice()
      out.said = String(e.said || e.message || '')
      return out
    }
    const results = (res && res.results) || []
    const statusByCode = {}
    for (const r of results) if (r && r.task_code) statusByCode[r.task_code] = String(r.status || '')
    for (const code of list) {
      const st = statusByCode[code]
      if (st === 'accepted' || st === 'already_accepted') out.accepted.push(code)
      else out.failed.push(code)
    }
    return out
  }

  // Sharing a skill counts only after a real share channel exists; reuse it the same day.
  const shareSkill = async () => {
    const key = account.id + ':skill_share:' + today()
    let share = state.shares ? state.shares[key] : null
    if (!share || !share.channelId) {
      share = await wbCreateSkillShare(account, salt)
      state.shares = state.shares || {}
      state.shares[key] = share
      await checkpoint()
      await note('分享一个技能给好友：分享渠道已创建，等待上游计分')
    }
    await wbReport(account, wbSkillShareEvents(share), 'desktop', salt)
    for (let attempt = 0; attempt < 4; attempt++) {
      await wbSleep(ctx.pollDelay !== undefined ? ctx.pollDelay : 3000)
      const updated = (await tasks()).find((t) => t.task_code === 'skill_share')
      if (!updated) throw wbErr('skill_share 在进度查询中消失')
      if (updated.accept_status === 'claimed') {
        delete state.shares[key]
        await checkpoint()
        return 'done'
      }
      if (wbTaskCompleted(updated)) {
        const got = await claim(updated)
        if (got) {
          delete state.shares[key]
          await checkpoint()
          return 'claimed'
        }
      }
    }
    await note('分享一个技能给好友：上游进度尚未落账，未领奖')
    return 'open'
  }

  // Read one task back from upstream, falling back to the given copy.
  const readBack = async (code, mp) => {
    const again = (await tasks(mp)).find((t) => t.task_code === code)
    return again || null
  }

  // Accept pending tasks in one batch, read them back and retry once; a task that still stays
  // not_accepted is skipped (upstream ignores reports for it and claim fails with "task not completed").
  const acceptPending = async (pending) => {
    const byMp = { true: [], false: [] }
    for (const t of pending) byMp[t.mp ? 'true' : 'false'].push(t)
    for (const key of Object.keys(byMp)) {
      const mp = key === 'true'
      const list = byMp[key]
      const codes = list.map((t) => t.task_code).filter(Boolean)
      if (!codes.length) continue
      await acceptBatch(codes, mp)
      await wbSleep(ctx.pollDelay !== undefined ? ctx.pollDelay : 300)
      const fresh = await tasks(mp)
      const still = []
      for (const t of list) {
        const now = fresh.find((x) => x.task_code === t.task_code)
        if (!now) continue
        if (now.accept_status === 'claimed') { t.accept_status = 'claimed'; continue }
        if (wbTaskCompleted(now)) { t.accept_status = now.accept_status || t.accept_status; continue }
        if (now.accept_status === 'not_accepted') still.push(now)
      }
      if (still.length) {
        await acceptBatch(still.map((t) => t.task_code), mp)
        await wbSleep(ctx.pollDelay !== undefined ? ctx.pollDelay : 300)
        const again = await tasks(mp)
        for (const t of still) {
          const now = again.find((x) => x.task_code === t.task_code)
          if (now && now.accept_status !== 'not_accepted') { t.accept_status = now.accept_status; continue }
          t.accept_status = 'not_accepted'
          t.mp = mp
        }
      }
    }
  }

  const progress = async (task) => {
    const code = task.task_code
    if (task.accept_status === 'claimed') return 'done'
    // first_buddy is the auto task whose reward is the Buddy instance other single tasks and
    // cat travel require: a full progress bar there only means the chat happened. It always
    // goes through the adoption chain (report → agreement → buddy/first), never a plain claim.
    if (code === 'first_buddy' && !task.intl && task.locked !== true) {
      return await firstBuddy(task)
    }
    // A completed task (or one whose progress reached its target) is claimed first — even a
    // desktop / night task that cannot be reported still settles when upstream already counts it.
    if (wbTaskCompleted(task)) {
      const got = await claim(task)
      return got ? 'claimed' : 'open'
    }
    // What only a person can do, locked tasks and WorkBuddy AI's client-only tasks are left alone.
    if (task.intl || task.locked === true || WB_UNREACHABLE.indexOf(code) >= 0) return 'skip'
    if (code === WB_FINDER_FOLLOW) return 'open'
    if (code === 'skill_share' && settings.skillShare !== true && action !== 'task') {
      await note('自动分享技能已关闭；可在面板单独执行该任务')
      return 'skip'
    }
    let spec = WB_TASK_SPECS[code]
    if (!spec) {
      const expert = wbDynamicExpert(task)
      if (expert) {
        spec = { kind: 'expert', expert: expert }
        await note((task.title || code) + '：已识别为专家任务，按真实 expertId 自动完成')
      }
    }
    if (!spec) {
      await note((task.title || code) + '：尚未适配此任务' + (task.jump_url ? '（' + task.jump_url + '）' : ''), 'warn')
      return 'manual'
    }
    if (spec.night) {
      const hour = wbHour()
      if (hour >= 8 && hour < 23) {
        await note('夜猫子任务：等待 23:00–08:00 时段')
        return 'open'
      }
    }
    let current = task
    if (current.accept_status === 'not_accepted' && current.task_type !== 'auto') {
      let accepted
      try {
        accepted = await wbPost(account, '/v2/activity/growth/tasks/accept', { task_codes: [code] }, as(current.mp))
      } catch (e) {
        if (!current.mp || e.limited || wbDropped(e)) throw e
        await note((current.title || code) + '：还不能接取（' + (e.said || e.message) + '）')
        return 'open'
      }
      const results = (accepted && accepted.results) || []
      const result = results.find((r) => r && r.task_code === code)
      // Read the task back after accepting: an accept can answer OK without really taking.
      const back = await readBack(code, current.mp).catch(() => null)
      if (back) {
        current = Object.assign({}, current, back)
        if (current.accept_status === 'claimed') return 'done'
        if (wbTaskCompleted(current)) {
          const got = await claim(current)
          return got ? 'claimed' : 'open'
        }
      }
      if (current.accept_status === 'not_accepted' || current.accept_status === undefined) {
        const ok = result && (result.status === 'accepted' || result.status === 'already_accepted')
        if (!ok && !current.mp) throw wbErr(code + ' 接取失败：' + ((result && (result.message || result.status)) || '响应缺少任务回执'))
        await note((current.title || code) + '：还不能接取' + (result && result.message ? '（' + result.message + '）' : '') + '，未接取时上报不计进度，已跳过')
        return 'skip'
      }
    }
    if (code === 'skill_share') return await shareSkill()
    const had = current.progress && current.progress.target > 0 ? current.progress : spec.target ? { current: 0, target: spec.target } : null
    if (!had) throw wbErr(code + ' 缺少有效进度信息')
    const key = account.id + ':' + code + ':' + today()
    const amount = spec.night ? 1 : Math.max(0, had.target - had.current)
    const reporting = state.reports[key] || { sent: 0, total: amount, base: had.current }
    if (reporting.sent) await note((current.title || code) + '：今天已上报 ' + reporting.sent + ' 次，核对上游进度')
    if (spec.pace && reporting.sent < reporting.total) {
      await note((current.title || code) + '：要按真人节奏上报，约需 ' + Math.ceil(((reporting.total - reporting.sent) * (ctx.pace !== undefined ? ctx.pace : spec.pace + 5000)) / 60000) + ' 分钟')
    }
    for (let i = reporting.sent; i < reporting.total; i++) {
      // Reports sent in a burst are counted, then rolled back: wait before each, the first too.
      if (spec.pace) {
        const wait = ctx.pace !== undefined ? ctx.pace : spec.pace + Math.random() * 10000
        if (ctx.sleep) await ctx.sleep(wait)
        else await wbSleep(wait)
      }
      await wbReport(account, await wbBuildEvents(account, spec, reporting.base + i), spec.via, salt)
      reporting.sent = i + 1
      state.reports[key] = reporting
      await checkpoint()
    }
    await note((current.title || code) + '：累计已上报 ' + reporting.sent + ' 次')
    for (let attempt = 0; attempt < 3; attempt++) {
      const updated = (await tasks(current.mp)).find((t) => t.task_code === code)
      if (!updated) throw wbErr(code + ' 在进度查询中消失')
      if (updated.accept_status === 'claimed') return 'done'
      if (updated.accept_status === 'not_accepted') {
        await note((updated.title || code) + '：仍未接取，上报不计进度，已跳过')
        return 'skip'
      }
      if (wbTaskCompleted(updated)) {
        const got = await claim(updated)
        if (got) return 'claimed'
        return 'open'
      }
      if (attempt < 2) await wbSleep(ctx.pollDelay !== undefined ? ctx.pollDelay : 1500)
      else await note((current.title || code) + '：上游进度 ' + ((updated.progress && updated.progress.current) || 0) + '/' + ((updated.progress && updated.progress.target) || had.target) + '，尚未达成，未领奖')
    }
    return 'open'
  }

  const runTasks = async (onlyNight) => {
    const failures = []
    const errors = []
    if (!onlyNight) await verifySubscription()
    const list = await tasks()
    // The mini program's tasks come only in its own list; each is done after the one before it.
    if (!intl && !onlyNight) {
      try {
        const extra = (await tasks(true)).filter((t) => !list.some((x) => x.task_code === t.task_code))
        extra.sort((a, b) => String(a.task_code).localeCompare(String(b.task_code)))
        list.push.apply(list, extra)
      } catch (e) {
        if (e.limited || wbDropped(e)) throw e
        await note('小程序任务列表读取失败：' + (e.said || e.message), 'warn')
      }
    }
    if (onlyNight && !list.some((t) => t.task_code === 'black_cat')) {
      await note('当前任务中心没有夜猫子任务')
      return { checked: 0, inactive: true }
    }
    // first_buddy unlocks acceptance of the other tasks and supplies the pet.
    list.sort((a, b) => Number(b.task_code === 'first_buddy') - Number(a.task_code === 'first_buddy'))
    // Batch-accept all pending runnable tasks once and read them back (reporting to a
    // not_accepted task never counts; workbuddy2api-hub wb_tasks.py accept_tasks).
    if (!onlyNight) {
      const pending = list.filter((t) => t.accept_status === 'not_accepted' && t.task_type !== 'auto' && !t.intl && t.locked !== true && t.task_code !== 'skill_share' && WB_UNREACHABLE.indexOf(t.task_code) < 0 && (WB_TASK_SPECS[t.task_code] || wbDynamicExpert(t)))
      if (pending.length) {
        try {
          await acceptPending(pending)
        } catch (e) {
          if (e.restricted || wbDropped(e)) throw e
        }
      }
    }
    const outcome = { checked: list.length, claimed: 0, open: 0, manual: [], stopped: 0 }
    state.taskStops = state.taskStops || {}
    const stops = state.taskStops
    for (const task of list) {
      if (onlyNight && task.task_code !== 'black_cat') continue
      const key = account.id + ':' + task.task_code
      const stop = stops[key]
      // A report the server keeps rejecting for its format is paused after three days; a manual run still tries it.
      if (!onlyNight && ctx.trigger !== 'manual' && stop && stop.days >= 3 && stop.last && wbDaysBetween(stop.last, today()) <= 1) {
        await note((task.title || task.task_code) + '：连续 ' + stop.days + ' 天上报失败，已暂停自动上报；手动执行可重试', 'warn')
        outcome.stopped++
        continue
      }
      try {
        const got = await progress(task)
        if (stop) {
          delete stops[key]
          await checkpoint()
        }
        if (got === 'manual') outcome.manual.push(task.title || task.task_code)
        else if (got === 'claimed') outcome.claimed++
        else if (got === 'open') outcome.open++
      } catch (e) {
        if (e.restricted || wbDropped(e)) throw e
        const line = task.task_code + '：' + (e.said || e.message)
        failures.push(line)
        errors.push(e)
        await note(line, 'error')
        // Only a report format rejection counts; a network blip or a rate limit must not pause a task for days.
        if (e.status === 400 && /\/v2\/report/.test(e.message || '')) {
          const day = today()
          const days = stop && stop.last === day ? stop.days : stop && stop.last && wbDaysBetween(stop.last, day) === 1 ? stop.days + 1 : 1
          stops[key] = { days: days, last: day, error: wbScrubText(e.message, account).slice(0, 160) }
          await checkpoint()
        }
      }
    }
    // Operational campaign tasks run on their own portal contract right after the growth list
    // (a temporary empty growth list must not stop them; workbuddy2api-hub run_growth_tasks 2c).
    // A network failure or restriction stops the round; a per-task campaign error is logged.
    let campaigns = null
    if (!intl && !onlyNight) {
      campaigns = await runCampaign({})
      await note(wbCampaignSummary(campaigns), campaigns.earned ? 'ok' : 'info')
      for (const line of campaigns.errors || []) await note(line, 'error')
    }
    await note(
      ['本次领奖 ' + outcome.claimed + ' 项', outcome.open ? outcome.open + ' 项未达成' : '', outcome.manual.length ? outcome.manual.length + ' 项尚未适配：' + outcome.manual.join('、') : '', outcome.stopped ? outcome.stopped + ' 项已暂停' : '']
        .filter(Boolean)
        .join('；'),
      'ok',
    )
    if (campaigns) {
      if (campaigns.claimed) outcome.claimed += campaigns.claimed
      outcome.campaign = campaigns
    }
    if (failures.length) {
      const err = wbErr('部分任务失败：' + failures.join('；'), {
        partial: true,
        allLimited: errors.length > 0 && errors.every((x) => x.limited),
      })
      throw err
    }
    return outcome
  }

  const runCampaign = (opts) => {
    const sleep = (ms) => (ctx.sleep ? ctx.sleep(ms) : wbSleep(ms))
    return wbCampaignRun(
      account,
      { settings: settings, salt: salt, checkpoint: checkpoint, note: note, sleep: sleep, state: state },
      Object.assign({ poll: ctx.campaignPoll !== undefined ? ctx.campaignPoll : ctx.pollDelay !== undefined ? ctx.pollDelay : 3000, sleep: sleep }, opts || {}),
    )
  }

  // One task picked from the task center: the same accept, report and claim path as a full round.
  // Campaign task codes (ai_chat / expert / app / expert_chat / skill_use / desktop_same / invite)
  // and "<campaign>/<task>" run through the campaign engine; growth codes through progress().
  const oneTask = async (code) => {
    if (!code) throw wbErr('单任务执行缺少任务码')
    let campaign = ctx.campaign ? String(ctx.campaign) : ''
    let taskCode = code
    const slash = code.indexOf('/')
    if (!campaign && slash > 0) {
      campaign = code.slice(0, slash)
      taskCode = code.slice(slash + 1)
    }
    const isCampaign = !!campaign || !!wbCampaignTaskSpec(code)
    if (isCampaign) {
      if (intl) throw wbErr('活动任务仅支持国内版账号')
      const got = await runCampaign({ campaign: campaign, task: taskCode, includeApp: ctx.includeApp === true ? true : undefined })
      const item = (got.items || []).find((x) => x.task === taskCode)
      // No item and no claim: either the campaign is not in period / not issued (skip) or the
      // code is unknown; both mean nothing was run, never "open".
      const outcome = item
        ? item.outcome === 'claimed' ? 'claimed' : item.outcome === 'done' ? 'done' : item.outcome === 'pending' ? 'open' : item.outcome === 'manual' ? 'manual' : item.outcome === 'app-skipped' ? 'app-skipped' : 'open'
        : got.claimed ? 'claimed' : got.errors && got.errors.length ? 'failed' : 'skip'
      if (got.errors && got.errors.length) await note(got.errors.join('；'), 'error')
      const label = outcome === 'claimed' ? '已领奖' : outcome === 'done' ? '已经领过' : outcome === 'manual' ? '需本人完成' : outcome === 'app-skipped' ? '未开启活动 App 对话' : outcome === 'skip' ? '活动未进行或任务未下发' : outcome === 'failed' ? '执行失败' : '未达成，未领奖'
      await note((got.items && got.items[0] ? got.items[0].label : code) + '：' + label, outcome === 'claimed' ? 'ok' : 'info')
      return { task: code, outcome: outcome, campaign: got }
    }
    if (code === WB_FINDER_FOLLOW || code === 'wb_wechat_oa_subscribe_task') await verifySubscription()
    let task = (await tasks()).find((t) => t.task_code === code)
    if (!task && !intl) {
      try {
        task = (await tasks(true)).find((t) => t.task_code === code)
      } catch (e) {
        if (e.limited || wbDropped(e)) throw e
      }
    }
    if (!task) throw wbErr('任务 ' + code + ' 不在当前任务列表')
    const got = await progress(task)
    const label = got === 'claimed' ? '已领奖' : got === 'done' ? '已经领过' : got === 'manual' ? '需要手动完成' : got === 'skip' ? '当前不处理（未接取或无可执行步骤）' : '未达成，未领奖'
    await note((task.title || code) + '：' + label, got === 'claimed' ? 'ok' : 'info')
    return { task: code, outcome: got }
  }

  // first_buddy (auto task): its reward is the Buddy instance every single task and cat travel
  // require ("prerequisite not met: first_buddy"; reward_buddy). A full progress bar only
  // means the chat happened, so the chain is: prerequisite chat report → agreement →
  // buddy/first → claim (workbuddy2api-panel runFirstBuddy + scripts/task_first_buddy.py).
  const firstBuddy = async (task) => {
    if (task.accept_status === 'claimed') return 'done'
    const key = account.id + ':first_buddy:' + today()
    const reportedToday = !!(state.reports && state.reports[key])
    const readBackFirst = async () => await readBack('first_buddy', task.mp).catch(() => null)
    let current = task
    if (!reportedToday) {
      await note('领取一只 Buddy：前置活跃上报')
      await wbReport(account, [await wbBuildEvent(account.uid, { kind: 'chat' }, 0)], '', salt)
      state.reports = state.reports || {}
      state.reports[key] = { sent: 1, total: 1, base: 0 }
      await checkpoint()
      await wbSleep(ctx.pollDelay !== undefined ? ctx.pollDelay : 1500)
      const fresh = await readBackFirst()
      if (fresh) current = Object.assign({}, current, fresh)
      if (current.accept_status === 'claimed') return 'done'
    }
    try {
      await wbPost(account, '/activity/growth/buddy/agreement', { agree: true })
    } catch (e) {
      if (e.restricted || wbDropped(e)) throw e
      await note('Buddy 协议同意失败：' + wbScrubText(e.said || e.message, account), 'warn')
    }
    try {
      const first = await wbPost(account, '/activity/growth/buddy/first', {})
      const credit = (first && first.credit) || 0
      await note('领取一只 Buddy：已领取 Buddy' + (credit ? '（+' + credit + ' 积分）' : ''), 'ok')
    } catch (e) {
      if (e.restricted || wbDropped(e)) throw e
      const said = String(e.said || e.message || '')
      if (/not completed|not enough|未完成|未满足|prerequisite/i.test(said)) {
        await note('领取一只 Buddy：领养门槛未满足（' + said + '），已上报前置活跃，稍后重试')
        return 'open'
      }
      throw e
    }
    const back = await readBackFirst()
    if (back && back.accept_status === 'claimed') return 'done'
    if (back && wbTaskCompleted(back)) {
      const got = await claim(back)
      if (got) return 'claimed'
    }
    return 'open'
  }

  // Claim-only sweep: accept pending tasks and claim reached rewards, without reporting behaviour.
  const sweep = async () => {
    if (intl) {
      await note('国际版没有可补领的成长任务')
      return { skipped: true, reason: 'intl' }
    }
    await verifySubscription()
    const merged = new Map()
    for (const task of await tasks()) merged.set(task.task_code, task)
    try {
      for (const task of await tasks(true)) if (!merged.has(task.task_code)) merged.set(task.task_code, task)
    } catch (e) {
      if (e.limited || wbDropped(e)) throw e
      await note('小程序任务列表读取失败：' + (e.said || e.message), 'warn')
    }
    let accepted = 0
    let claimed = 0
    let credit = 0
    let energy = 0
    const failures = []
    for (const task of merged.values()) {
      if (task.locked === true || task.accept_status === 'claimed') continue
      try {
        if (task.accept_status === 'not_accepted' && task.task_type !== 'auto') {
          await wbPost(account, '/v2/activity/growth/tasks/accept', { task_codes: [task.task_code] }, as(task.mp))
          accepted++
        }
        if (wbTaskCompleted(task)) {
          const got = await claim(task)
          if (got) {
            claimed++
            credit += Number(got.credit) || 0
            energy += Number(got.energy) || 0
          }
        }
      } catch (e) {
        if (e.restricted || wbDropped(e)) throw e
        failures.push(task.task_code + '：' + (e.said || e.message))
        await note(task.task_code + ' 补领失败：' + (e.said || e.message), 'error')
      }
    }
    // Claim-only sweep also claims reached campaign rewards (viewed first), without firing any
    // campaign criterion (magpie-workbuddy-plus engine.mjs sweep → campaign({ execute: false })).
    let campaignClaimed = 0
    let campaignCredit = 0
    try {
      const got = await runCampaign({ execute: false })
      campaignClaimed = got.claimed
      campaignCredit = got.earned
      for (const line of got.errors || []) {
        failures.push(line)
        await note('活动任务补领失败：' + line, 'error')
      }
    } catch (e) {
      if (e.restricted || wbDropped(e) || e.limited) throw e
      failures.push('活动任务：' + (e.said || e.message || String(e)))
      await note('活动任务补领失败：' + (e.said || e.message), 'error')
    }
    await note(['补领：接取 ' + accepted + ' 项', '领取 ' + (claimed + campaignClaimed) + ' 项' + (credit + campaignCredit ? ' +' + (credit + campaignCredit) + ' 积分' : '') + (energy ? ' / ' + energy + ' 能量' : ''), failures.length ? failures.length + ' 项失败' : ''].filter(Boolean).join('；'), 'ok')
    if (failures.length) throw wbErr('补领有失败：' + failures.join('；'), { partial: true })
    return { accepted: accepted, claimed: claimed + campaignClaimed, credit: credit + campaignCredit, energy: energy, campaignClaimed: campaignClaimed, campaignCredit: campaignCredit }
  }

  // WorkBuddy AI counts a chat to one of its own models.
  const activity = () =>
    daily('activity', async () => {
      const spec = { kind: 'chat' }
      if (intl) spec.model = ['deepseek-v4.1-flash-sg', 'Deepseek-V4.1-Flash']
      await wbReport(account, [await wbBuildEvent(account.uid, spec, 0)], '', salt)
      const got = await wbGet(account, '/activity/growth/streak')
      const days = Number(got && got.streak && got.streak.days) || 0
      if (!(days > 0)) throw wbErr('活跃已上报，但上游连登仍为 0，尚未确认生效')
      await note(where + '活跃已生效，连续 ' + days + ' 天', 'ok')
      return got.streak
    })

  const travelBase = '/activity/growth/buddy/travel'

  const safeToOpen = async (status) => {
    const travelState = status && status.state
    if (travelState === 'idle') return true
    // First-time opening can create a Buddy. A missing travel state alone does not establish that there is no trip to protect.
    if (travelState === undefined || travelState === null || travelState === '') {
      const info = await wbGet(account, '/activity/growth/buddy/info')
      const pet = info && info.buddy
      if (pet === null || (typeof pet === 'object' && !Array.isArray(pet) && Object.keys(pet).length === 0)) return true
    }
    const reason = travelState === 'traveling' ? '猫猫正在旅行' : travelState === 'arrived' ? '猫猫已归来，旅行奖励待领取' : '旅行状态无法确认'
    await note('Buddy 盲盒：' + reason + '，跳过开盒')
    return false
  }

  const buddy = async (travelStatus) => {
    if (intl) return { skipped: true, reason: 'intl' }
    const status = travelStatus === undefined ? await wbGet(account, travelBase + '/status') : travelStatus
    if (!(await safeToOpen(status))) return { skipped: true, opened: 0 }
    const quota = await wbGet(account, '/v2/activity/growth/buddy/quota')
    const affordable = Math.max(0, Number(quota && quota.affordable) || 0)
    const maxOpen = Math.max(1, Number(quota && quota.max_open_count) || 1)
    if (affordable <= 0) {
      await note('成长能量不足以开启 Buddy 盲盒')
      return { opened: 0 }
    }
    const count = Math.min(affordable, maxOpen)
    // Recheck the trip before spending energy.
    if (!(await safeToOpen(await wbGet(account, travelBase + '/status')))) return { skipped: true, opened: 0 }
    const got = await wbPost(account, '/v2/activity/growth/buddy/open', { count: count, client_token: await wbUuid() })
    const raw = (got && (got.buddy || got.name || got.buddies)) || '新 Buddy'
    const list = Array.isArray(raw) ? raw : [raw]
    const name = list.map((value) => (typeof value === 'object' && value ? value.name || value.nickname || '新 Buddy' : String(value))).join('、')
    await note('Buddy 盲盒：开启 ' + count + ' 个（' + name + '）', 'ok')
    return { opened: count, name: name }
  }

  const travel = async () => {
    // WorkBuddy AI has no Buddy travel: nothing is asked and nothing logged.
    if (intl) return { skipped: true, reason: 'intl' }
    let status = await wbGet(account, travelBase + '/status')
    let opened = false
    if (!(status && status.state) && settings.buddyAuto === true) {
      const result = await buddy(status)
      if (result.skipped) return result
      opened = result.opened > 0
      if (opened) status = await wbGet(account, travelBase + '/status')
    }
    if (!status || !status.state) {
      await note('还没有可旅行的猫猫，跳过')
      return { skipped: true }
    }
    if (status.state === 'arrived') {
      const claimPath = travelBase + '/claim'
      let reward
      try {
        reward = await wbPost(account, claimPath, {})
      } catch (e) {
        if (e.status === 403 && /no unclaimed travel/i.test(String(e.said || e.message || ''))) {
          await note('没有可领取的旅行奖励，本轮跳过')
          return { skipped: true }
        }
        throw e
      }
      await note('猫猫归来：已领取 ' + ((reward && reward.reward_credit) || 0) + ' 积分', 'ok')
      status = await wbGet(account, travelBase + '/status')
    }
    if (status.state === 'traveling') {
      await note('猫猫正在旅行')
      return status
    }
    if (status.state !== 'idle') throw wbErr('未知猫猫状态：' + status.state)
    if (status.daily_limit_reached) {
      await note('猫猫今日旅行已完成')
      return status
    }
    if (settings.buddyAuto === true && !opened) {
      await buddy(status)
      status = await wbGet(account, travelBase + '/status')
      if (status.state !== 'idle' || status.daily_limit_reached) return status
    }
    const configuration = await wbGet(account, travelBase + '/config')
    const location = configuration && configuration.locations && configuration.locations[0]
    if (!location || location.id === undefined) throw wbErr('旅行配置没有可用目的地')
    const first = (await tasks()).find((t) => t.task_code === 'first_buddy')
    if (first && first.accept_status !== 'claimed') await progress(first)
    const departed = await wbPost(account, travelBase + '/depart', { location_id: location.id })
    await note('猫猫已出发：' + (location.name || location.id), 'ok')
    return departed
  }

  // Query the limited-time compensation before claiming it. active=false is "no campaign", claimed=true is "already took it".
  const compensation = async () => {
    if (intl) return { skipped: true, reason: 'intl' }
    const status = await wbBillingRequest(account, site.billing, '/billing/meter/compensation-status', {})
    const active = !!(status && status.active === true)
    const claimed = !!(status && status.claimed === true)
    const credit = Math.max(0, Number(status && status.credit_num) || 0)
    if (!active) {
      await note('官方补偿：当前没有补偿活动')
      return { active: false }
    }
    if (claimed) {
      await note('官方补偿：已经领取')
      return { active: true, claimed: true }
    }
    if (credit <= 0) {
      await note('官方补偿：没有可领额度')
      return { active: true, credit: 0 }
    }
    const got = await wbBillingRequest(account, site.billing, '/billing/meter/claim-compensation', {})
    const earned = (got && got.credit !== undefined ? got.credit : credit) || credit
    await note('官方补偿：已领取 ' + earned + ' 积分', 'ok')
    return { active: true, claimed: true, credit: earned }
  }

  const bonus = async () => {
    const heatmap = await wbGet(account, '/activity/growth/heatmap')
    let streak = await wbGet(account, '/activity/growth/streak')
    const yesterday = wbDay(Date.now() - WB_DAY_MS)
    const cell = heatmap && Array.isArray(heatmap.cells) ? heatmap.cells.find((c) => c && c.date === yesterday) : null
    const cards = streak && streak.makeup_cards && streak.makeup_cards.balance
    if (cell && cell.score === 0 && cards > 0) {
      await wbPost(account, '/activity/growth/makeup-cards/use', { target_date: yesterday })
      await note('已使用 1 张补签卡补签 ' + yesterday, 'ok')
      streak = await wbGet(account, '/activity/growth/streak')
    }
    const redemption = streak && streak.redemption_status
    const tiers = redemption && Array.isArray(redemption.tiers) ? redemption.tiers : []
    for (const tier of tiers) {
      if (!tier || !tier.tier) continue
      const status = redemption['tier_' + tier.tier + '_status']
      if (['available', 'claimable', 'unlocked', 'ready'].indexOf(status) >= 0) {
        await wbPost(account, '/activity/growth/redeem', { tier: tier.tier, client_token: await wbUuid() })
        await note('已兑换连登 ' + tier.tier + ' 档位', 'ok')
      }
    }
    const lottery = await wbGet(account, '/activity/growth/lottery/summary')
    const chances = Number(lottery && lottery.chances) || 0
    let draws = 0
    for (; draws < chances; draws++) {
      let result
      try {
        result = await wbPost(account, '/activity/growth/lottery/draw', { client_token: await wbUuid() })
      } catch (e) {
        if (e.status === 400 && /lottery disabled/i.test(String(e.said || e.message || ''))) {
          await note('成长抽奖未开放，已跳过')
          break
        }
        throw e
      }
      const candidates = [result && result.prize_name, result && result.prize && result.prize.name, result && result.prize, result && result.name]
      const prize = (candidates.find((name) => typeof name === 'string' && name.trim()) || '奖品名称未返回').trim()
      const physical = !!(result && (result.prize_type === 'physical' || result.need_address === true || result.require_address === true))
      await note('成长抽奖 ' + (draws + 1) + '/' + chances + '：' + prize + (physical ? '（实物奖，请到成长中心填写收件信息）' : ''), physical ? 'warn' : 'ok')
    }
    // The starter gift and compensation are China's billing; WorkBuddy AI has neither.
    if (!intl) {
      const key = account.id + ':claim-gift'
      if (state.daily[key] !== 'settled') {
        try {
          const gift = await wbBillingRequest(account, site.billing, '/billing/meter/claim-gift', {})
          await note('新手礼包：已领取 ' + ((gift && gift.credit) || 0) + ' 积分', 'ok')
          state.daily[key] = 'settled'
        } catch (e) {
          const said = String(e.said || e.message || '')
          if (!/已领取|限领一次|无.*活动|活动.*结束|未开启|已过期|不符合|未满足/.test(said)) throw e
          await note('新手礼包：' + said)
          if (/已领取|限领一次/.test(said)) state.daily[key] = 'settled'
        }
        await checkpoint()
      }
      await compensation()
    }
    await note('连登兑换、补签与抽奖检查完毕', 'ok')
    return { days: streak && streak.streak ? streak.streak.days : 0, draws: draws }
  }

  if (action === 'inspect') {
    const out = { tasks: await tasks(), streak: await wbGet(account, '/activity/growth/streak'), energy: await wbGet(account, '/v2/activity/growth/energy') }
    if (!intl) out.travel = await wbGet(account, travelBase + '/status')
    return out
  }
  if (action === 'task') return await oneTask(ctx.task)
  if (action === 'sweep') return await sweep()

  // Campaign-only round (growth list untouched): used by the panel's "活动任务" action and tools.
  const campaignAction = async () => {
    if (intl) {
      await note('活动任务仅支持国内版账号')
      return { skipped: true, reason: 'intl' }
    }
    const got = await runCampaign({ includeApp: ctx.includeApp === true ? true : undefined, campaign: ctx.campaign || '', task: ctx.task || '' })
    await note(wbCampaignSummary(got), got.earned ? 'ok' : 'info')
    for (const line of got.errors || []) await note(line, 'error')
    return got
  }

  const handlers = {
    activity: activity,
    tasks: () => runTasks(false),
    campaign: campaignAction,
    travel: travel,
    buddy: () => buddy(undefined),
    bonus: bonus,
    compensation: compensation,
    night: () => runTasks(true),
  }
  if (action !== 'all') {
    const run = handlers[action]
    if (!run) throw wbErr('未知的任务动作：' + action)
    return await run()
  }

  // all: growth list, campaign tasks (inside runTasks), travel (China only), streak benefits.
  // Delayed per-task failures no longer hide which parts still succeeded.
  const order = intl ? ['activity', 'tasks', 'bonus'] : ['activity', 'tasks', 'travel', 'bonus']
  const results = {}
  const failures = []
  for (const name of order) {
    try {
      results[name] = await handlers[name]()
    } catch (e) {
      if (e.restricted || wbDropped(e) || e.limited) throw e
      if (e.partial && e.results && typeof e.results === 'object') {
        // A partially failed round still reports every part's summary.
        Object.assign(results, e.results)
        failures.push(name)
        await note((name === 'activity' ? '连登活跃' : name === 'tasks' ? '成长任务' : name === 'travel' ? '猫猫旅行' : '连登福利') + ' 部分失败：' + (e.said || e.message), 'error')
        continue
      }
      results[name] = { error: wbScrubText(e.message || String(e), account) }
      failures.push(name)
      await note((name === 'activity' ? '连登活跃' : name === 'tasks' ? '成长任务' : name === 'travel' ? '猫猫旅行' : '连登福利') + ' 失败：' + (e.said || e.message), 'error')
    }
  }
  if (failures.length) {
    const err = wbErr('本轮有部分失败：' + failures.join('、'), { partial: true, results: results })
    throw err
  }
  return results
}

/** One-line summary of an action's result for job results and tool answers. */
function wbActionSummary(action, result) {
  if (!result || typeof result !== 'object') return String(result === undefined ? '完成' : result)
  if (result.error) return '失败：' + result.error
  // A run that was skipped as a whole (enterprise / intl / cn); campaign results carry a
  // numeric `skipped` count and fall through to their own summary.
  if (result.skipped && typeof result.skipped !== 'number') {
    if (result.reason === 'enterprise') return '企业账号跳过'
    if (result.reason === 'intl') return '国际版跳过'
    if (result.reason === 'cn') return '仅国际版'
    return '跳过'
  }
  switch (action) {
    case 'activity':
      return '连登活跃：连续 ' + (Number(result.days) || 0) + ' 天'
    case 'tasks':
    case 'night': {
      if (result.inactive) return '没有夜猫子任务'
      // Campaign claims count towards the round total (growth + campaign), explained separately.
      const camp = result.campaign
      const total = Number(result.claimed) || 0
      const growth = camp && (Number(camp.claimed) || 0) > 0 ? Math.max(0, total - (Number(camp.claimed) || 0)) : total
      const base = '成长任务：检查 ' + (result.checked || 0) + ' 项，领奖 ' + growth + ' 项' + (result.manual && result.manual.length ? '，' + result.manual.length + ' 项需手动' : '') + (result.stopped ? '，' + result.stopped + ' 项已暂停' : '')
      return base + (camp && (camp.tasks || camp.claimed || camp.pending || camp.manual || camp.appSkipped || (camp.errors && camp.errors.length)) ? '；' + wbCampaignSummary(camp) : '')
    }
    case 'campaign':
      return wbCampaignSummary(result)
    case 'sweep':
      return '补领：接取 ' + (result.accepted || 0) + ' 项，领取 ' + (result.claimed || 0) + ' 项' + (result.credit ? ' +' + result.credit + ' 积分' : '')
    case 'travel':
      return result.state ? '猫猫旅行：' + result.state : '猫猫旅行：完成'
    case 'buddy':
      return 'Buddy 盲盒：开启 ' + (result.opened || 0) + ' 个' + (result.name ? '（' + result.name + '）' : '')
    case 'bonus':
      return '连登福利：连续 ' + (Number(result.days) || 0) + ' 天，抽奖 ' + (result.draws || 0) + ' 次'
    case 'compensation':
      return result.active ? (result.claimed ? '官方补偿：已领取' + (result.credit ? ' ' + result.credit + ' 积分' : '') : '官方补偿：无可领额度') : '官方补偿：当前没有补偿活动'
    case 'task': {
      const label = { claimed: '已领奖', done: '已经领过', manual: '需手动完成', skip: '当前不处理', open: '未达成，未领奖', failed: '执行失败', 'app-skipped': '未开启活动 App 对话（设置里打开后执行）' }[result.outcome] || result.outcome
      const earned = result.campaign && result.campaign.earned ? ' +' + result.campaign.earned + ' 积分' : ''
      return '任务 ' + result.task + '：' + label + earned
    }
    default:
      if (result.results) return Object.keys(result.results).map((k) => wbActionSummary(k, result.results[k])).join('；')
      return '完成'
  }
}
