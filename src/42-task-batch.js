// Panel operations inspired by niyouqianma/workbuddy2api-hub v2.8.9 (MIT,
// Copyright (c) 2026). Only the local check-in record and a fresh official
// growth list can authorize a write. The panel sends local account IDs only.
'use strict'

function wbFailedCheckinToday(account, day, lastJob) {
  if (account.checkinPendingDay === day) return false
  const record = account.checkin
  if (record?.day === day) return record.outcome === 'failed' && !record.authRefused
  // Older jobs could record a failed status read without writing a check-in.
  if (lastJob?.kind !== 'checkin' || lastJob.state === 'running') return false
  return lastJob.results?.some(r => r.accountId === account.id && r.ok === false && !r.partial &&
    r.at && wbDay(r.at) === day && r.at >= (account.loginAt || 0)) === true
}

function wbPendingCheckinToday(account, day) {
  const row = account.checkin
  return account.checkinPendingDay !== day && (row?.day !== day || (row.outcome === 'failed' && !row.authRefused))
}

// The batch never confirms resource use. Individual actions still require a
// current section revision, an exact quote and a separate explicit confirmation.
const WB_PANEL_REWARDS = {
  travel: ['arrival', 'depart'], box: ['open'], streak: ['makeup', 'redeem', 'draw'],
  benefits: ['gift', 'compensation', 'campaign'],
}

/** @typedef {{action:string, state:string, reason:string, credit?:number, address?:boolean, prize?:string, accepted?:number, claimed?:number}} WBPanelStep */
/** @param {string} action @param {string} state */
function wbPanelStep(action, state, reason = '') {
  return { action, state, reason }
}

/** @param {{id:string}} a @param {string} mode @param {string} day @param {WBPanelStep[]} results */
async function wbPanelRewards(a, mode, day, results) {
  /** @type {{sections:Record<string, WBTaskSection>}} */
  const row = await wbStoreGet('tasks:v2:' + a.id, {}, true)
  for (const [section, actions] of Object.entries(WB_PANEL_REWARDS)) {
    if (mode !== 'all' && !actions.includes(mode)) continue
    if (day !== wbDay()) throw wbErr('日期已变化，请刷新任务', { stopped: true })
    await wbTaskRewards(a, row, section, true)
    for (const action of actions) {
      if (mode !== 'all' && mode !== action) continue
      const status = row.sections[section]
      if (status.stopped) {
        results.push(wbPanelStep(action, 'failed', 'paused'))
        return
      }
      const items = status.items.filter(i => i.action === action)
      const tripPending = ['open', 'depart'].includes(action) && row.sections.travel?.pending?.length
      if (status.blocked || !items.length || tripPending) {
        const pending = tripPending || status.pending.some(p => p.action === action)
        const targets = status.items.filter(i => i.type === action)
        const complete = targets.length && targets.every(i => i.done)
        results.push(pending ? wbPanelStep(action, 'pending') : status.failed?.includes(action) ? wbPanelStep(action, 'failed', 'read') :
          wbPanelStep(action, 'skipped', complete ? 'complete' : 'unavailable'))
        continue
      }
      if (WB_REWARD_CONFIRM.includes(action)) {
        results.push(wbPanelStep(action, 'confirm'))
        continue
      }
      // Only collect initially eligible free items. A readback after each
      // submission replaces the section and can withdraw the next offer.
      for (const candidate of items) {
        const current = row.sections[section]
        const item = current.items.find(i => i.action === action && i.code === candidate.code && i.campaign === candidate.campaign)
        if (current.blocked || !item) { results.push(wbPanelStep(action, 'skipped', 'changed')); continue }
        const result = wbTaskResult()
        await wbRewardExecute(a, row, section, item, day, result)
        results.push({ ...wbPanelStep(action, result.pending ? 'pending' : result.errors.length ? 'failed' : 'done'),
          credit: result.credit, address: !!result.address, prize: result.prize })
        if (row.sections[section].stopped) return
      }
    }
  }
}

/**
 * @param {{id:string}} account
 * @param {string} mode
 * @param {((account: {id:string}) => boolean) | null} checkin
 * @param {string} day
 * @param {WBPanelStep[]} results
 */
async function wbPanelTaskAccount(account, mode, checkin, day, results) {
  return wbWithTaskLock(account.id, async () => {
    const a = await wbLoadAccount(account.id, true)
    /** @param {string} reason */
    const skip = reason => results.push(wbPanelStep(mode, 'skipped', reason))
    if (wbDay() !== day || !wbSameLogin(a, account)) return skip('changed')
    if (!wbCanAuthorize(a) || a.enterpriseId) return skip('ineligible')
    const state = await wbStoreGet('tasks:v2:' + a.id, {}, true)
    if (wbAuthPaused(a) || wbTaskHold(a, state, (await wbStoreGet('runstate', {}, true)).restricted, day)) return skip('paused')
    if (checkin || mode === 'all') {
      const due = checkin ? checkin(a) : wbPendingCheckinToday(a, day)
      if (!due) {
        const reason = ['claimed', 'done'].includes(a.checkin?.outcome) ? 'complete' : 'unavailable'
        results.push(a.checkinPendingDay === day ? wbPanelStep('checkin', 'pending') : wbPanelStep('checkin', 'skipped', reason))
      } else {
        const record = await wbCheckinLocked(a)
        const ok = ['claimed', 'done'].includes(record.outcome)
        const inactive = ['inactive', 'ineligible'].includes(record.outcome)
        const current = await wbLoadAccount(a.id, true)
        const pending = current?.checkinPendingDay === day
        results.push({ ...wbPanelStep('checkin', pending ? 'pending' : ok ? 'done' : inactive ? 'skipped' : 'failed', pending ? '' : record.outcome),
          credit: record.outcome === 'claimed' ? record.credit : 0 })
        if (ok && (checkin || a.site === 'workbuddy-ai')) await wbRefreshAfterAction(a)
        if (mode === 'all' && wbTasksPaused(current)) return skip('paused')
      }
      if (checkin) return
    }
    if (!wbTaskEligible(a)) return skip(a.site === 'workbuddy-ai' ? 'international' : 'ineligible')
    if (wbDay() !== day) return skip('changed')
    if (mode === 'all' || mode === 'growth' || mode === 'sweepEligible') {
      const result = wbTaskResult()
      try {
        const msg = mode === 'sweepEligible' ? { type: 'tasks.sweepEligible' } : { type: 'tasks.sweep', combined: true }
        await wbTaskRun(a, msg, result)
      } catch (e) {
        if (wbTaskStop(e)) throw e
        result.errors.push('growth')
      }
      const changed = result.claimed || result.accepted
      const state = result.pending ? 'pending' : result.errors.length ? 'failed' : changed ? 'done' : 'skipped'
      results.push({ ...wbPanelStep('growth', state, state === 'skipped' ? 'unavailable' : ''), claimed: result.claimed, accepted: result.accepted })
    }
    if (mode !== 'growth' && mode !== 'sweepEligible') await wbPanelRewards(a, mode, day, results)
    if (mode !== 'sweepEligible' && results.some(r => r.state === 'done')) {
      await wbTaskAccount(a).then(wbFetchCredits).catch(() => {})
    }
  })
}

async function wbRunPanelTasks(msg, reply) {
  const retry = msg.type === 'tasks.retryFailed'
  const quick = msg.type === 'tasks.quickCheckin'
  const run = msg.type === 'tasks.execute'
  const mode = run ? msg.action : retry || quick ? 'checkin' : 'sweepEligible'
  if (run && !['all', 'growth', 'arrival', 'gift', 'compensation', 'campaign'].includes(mode)) throw wbErr('请选择任务，消耗类操作需逐项确认')
  if (msg.dryRun || msg.preview || msg.simulate) throw wbErr('试算不会执行任务')
  if (!Array.isArray(msg.accountIds) || !msg.accountIds.length || msg.accountIds.some(id => typeof id !== 'string' || !id)) {
    throw wbErr('请选择要处理的账号')
  }
  if (!wbTryJobLock()) throw wbErr('已有任务正在运行，请稍后再试', { busy: true })
  try {
    const day = wbDay(), lastJob = retry ? wbJob || await wbReadJob() : null
    const checkin = retry ? a => wbFailedCheckinToday(a, day, lastJob) : quick ? a => wbPendingCheckinToday(a, day) : null
    const accounts = new Map((await wbListAccounts(true)).map(a => [a.id, a]))
    const list = [...new Set(msg.accountIds)].map(id => accounts.get(id)).filter(a => run ? !!a :
      wbCanAuthorize(a) && !a.enterpriseId && !wbAuthPaused(a) && !wbTasksPaused(a) &&
      (checkin ? checkin(a) : wbTaskEligible(a)))
    let success = 0, failed = 0, done = 0
    for (const a of list) {
      if (done) await wbWaitAccountGap('tasks', wbRandomInt(300, 799))
      /** @type {WBPanelStep[]} */
      const results = []
      try {
        await wbPanelTaskAccount(a, mode, checkin, day, results)
      } catch (e) {
        results.push(wbPanelStep(mode, 'failed', wbTaskStop(e) ? e.authChanged ? 'changed' : 'paused' : 'failed'))
      }
      if (results.some(r => r.state === 'failed' || r.state === 'pending')) failed++
      else if (results.some(r => r.state === 'done')) success++
      done++
      await reply({ type: 'tasks.progress', data: { done, total: list.length, success, failed, accountId: a.id }, results })
    }
    const skipped = done - success - failed
    const message = !list.length ? (retry ? '没有可重签的今日失败记录' : quick ? '没有需要补签的账号' : '没有可处理的账号') :
      (retry ? '重签' : quick ? '签到' : run ? '执行' : '补领') + '成功 ' + success + ' 个账号' + (skipped ? '，无需操作或待确认 ' + skipped + ' 个' : '') +
      (failed ? '，失败或待核对 ' + failed + ' 个' : '')
    await reply({ type: 'toast', tone: failed ? 'error' : success ? 'ok' : 'warn', message })
  } finally { wbReleaseJobLock() }
}
