// Panel operations inspired by niyouqianma/workbuddy2api-hub v2.8.9 (MIT,
// Copyright (c) 2026). Only the local check-in record and a fresh official
// growth list can authorize a write. The panel sends local account IDs only.
'use strict'

function wbFailedCheckinToday(account, day, lastJob) {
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

async function wbPanelTaskAccount(account, checkin, day) {
  return wbWithTaskLock(account.id, async () => {
    const a = await wbLoadAccount(account.id, true)
    if (wbDay() !== day || !wbSameLogin(a, account) || !wbCanAuthorize(a) || a.enterpriseId || wbAuthPaused(a) || wbTasksPaused(a)) {
      throw wbErr('账号或日期已变化，请刷新')
    }
    const state = await wbStoreGet('tasks:v2:' + a.id, {}, true)
    if (state.pauseUntil > Date.now() || state.restrictedDay === day) throw wbErr('该账号任务已暂停')
    if (checkin) {
      if (!checkin(a)) return false
      const record = await wbCheckinLocked(a)
      if (record.outcome === 'inactive' || record.outcome === 'ineligible') return false
      if (!['claimed', 'done'].includes(record.outcome)) throw wbErr(wbCheckinLabel(record))
      await wbRefreshAfterAction(a)
      return true
    }
    const result = wbTaskResult()
    await wbTaskRun(a, { type: 'tasks.sweepEligible' }, result)
    if (result.pending) throw wbErr('领取结果待确认，请刷新任务')
    if (result.errors.length) throw wbErr(result.errors[0])
    return result.claimed > 0
  })
}

async function wbRunPanelTasks(msg, reply) {
  const retry = msg.type === 'tasks.retryFailed'
  const quick = msg.type === 'tasks.quickCheckin'
  if (msg.dryRun || msg.preview || msg.simulate) throw wbErr('试算不会执行任务')
  if (!Array.isArray(msg.accountIds) || !msg.accountIds.length || msg.accountIds.some(id => typeof id !== 'string' || !id)) {
    throw wbErr('请选择要处理的账号')
  }
  if (!wbTryJobLock()) throw wbErr('已有任务正在运行，请稍后再试')
  try {
    const day = wbDay(), lastJob = retry ? wbJob || await wbReadJob() : null
    const checkin = retry ? a => wbFailedCheckinToday(a, day, lastJob) : quick ? a => wbPendingCheckinToday(a, day) : null
    const accounts = new Map((await wbListAccounts(true)).map(a => [a.id, a]))
    const list = [...new Set(msg.accountIds)].map(id => accounts.get(id)).filter(a =>
      wbCanAuthorize(a) && !a.enterpriseId && !wbAuthPaused(a) && !wbTasksPaused(a) &&
      (checkin ? checkin(a) : wbTaskEligible(a)))
    let success = 0, failed = 0, done = 0, firstError = ''
    for (const a of list) {
      if (done) await wbWaitAccountGap('tasks', wbRandomInt(300, 799))
      try {
        if (await wbPanelTaskAccount(a, checkin, day)) success++
      } catch (e) {
        failed++
        if (!firstError) firstError = wbTaskText(wbLiveRedact(e.message, [...accounts.values()]), a)
      }
      done++
      await reply({ type: 'tasks.progress', data: { done, total: list.length, success, failed, accountId: a.id } })
    }
    const skipped = done - success - failed
    const message = !list.length ? (retry ? '没有可重签的今日失败记录' : quick ? '没有需要补签的账号' : '没有可补领的国内个人账号') :
      (retry ? '重签' : quick ? '补签' : '补领') + '成功 ' + success + ' 个账号' + (skipped ? '，无资格或无需操作 ' + skipped + ' 个' : '') +
      (failed ? '，失败 ' + failed + ' 个，' + firstError : '')
    await reply({ type: 'toast', tone: failed ? 'error' : success ? 'ok' : 'warn', message })
  } finally { wbReleaseJobLock() }
}
