// kettu-workbuddy — 国内版成长任务（WorkBuddy 任务中心）：只读列表 + 官方接取/领取。
// Ports the task contract of workbuddy2api-hub backend/wb_tasks.py. Real events are never
// simulated: tasks that need a real manual action are hidden instead of faked.

'use strict'

const WB_TASKS_KEY = 'tasks-state'
const WB_TASKS_TTL_MS = 60 * 1000
// Tasks that need a real-world action (follow the official WeChat account, donate) are hidden.
const WB_TASK_HIDDEN_CODES = {
  wb_wechat_oa_subscribe_task: true,
  Expert_Philanthropy: true,
  black_cat: true,
  wb_finder_follow: true,
}
const WB_TASK_DONE = { claimed: true, finished: true, done: true }
const WB_TASK_CLAIMABLE = { completed: true, claimable: true, complete: true }

/** A short pause between task calls; these are read/list operations, not long jobs. */
function wbTaskGap() { return 300 + Math.floor(Math.random() * 500) }

function wbTaskItem(raw) {
  const t = raw && typeof raw === 'object' ? raw : {}
  const code = String(t.task_code || t.taskCode || '')
  if (!code || WB_TASK_HIDDEN_CODES[code]) return null
  const title = String(t.title || t.name || '')
  const desc = String(t.description || t.task_desc || '')
  // Manual actions (follow an official account / donate) cannot be done by a plugin.
  if (/(关注|订阅).*(公众号|视频号)|(公众号|视频号).*(关注|订阅)|公益|捐赠|捐款/.test(title + ' ' + desc)) return null
  const p = t.progress && typeof t.progress === 'object' ? t.progress : {}
  const current = Math.max(0, Number(p.current !== undefined ? p.current : t.current) || 0)
  const target = Math.max(0, Number(p.target !== undefined ? p.target : t.target) || 0)
  const status = String(t.accept_status || t.acceptStatus || 'not_accepted').toLowerCase()
  const done = !!WB_TASK_DONE[status]
  const claimable = !done && (!!WB_TASK_CLAIMABLE[status] || (status === 'accepted' && target > 0 && current >= target))
  return {
    code: code.slice(0, 120),
    name: String(title || code).slice(0, 160),
    description: desc.slice(0, 400),
    jumpUrl: String(t.jump_url || '').slice(0, 500),
    status: status.slice(0, 40),
    current: current,
    target: target,
    rewardCredit: Number(t.reward_credit || t.rewardCredit || 0) || 0,
    rewardEnergy: Number(t.reward_energy || t.rewardEnergy || 0) || 0,
    done: done,
    claimable: claimable,
    action: done ? 'done' : claimable ? 'claim' : status === 'not_accepted' ? 'accept' : 'progress',
  }
}

async function wbTasksForAccount(account) {
  if (!account || account.expired || wbIsKeyAccount(account)) return { tasks: [], skipped: 'unusable' }
  if (account.enterpriseId) return { tasks: [], skipped: 'enterprise' }
  const data = await wbGet(account, '/v2/activity/growth/tasks', { timeoutMs: 15000 })
  const raw = data && Array.isArray(data.tasks) ? data.tasks : []
  const tasks = []
  const seen = {}
  for (const row of raw) {
    const task = wbTaskItem(row)
    if (!task || seen[task.code]) continue
    seen[task.code] = true
    tasks.push(task)
  }
  return { tasks: tasks, skipped: '' }
}

async function wbTasksLoad() {
  const saved = await wbStoreGet(WB_TASKS_KEY, null)
  return saved && typeof saved === 'object' && saved.accounts && typeof saved.accounts === 'object' ? saved : { at: 0, accounts: {} }
}

let wbTasksBusy = null
async function wbTasksRefresh(opts) {
  const options = opts || {}
  const state = await wbTasksLoad()
  if (!options.force && state.at && Date.now() - state.at < WB_TASKS_TTL_MS) return state
  if (wbTasksBusy) return wbTasksBusy
  wbTasksBusy = (async () => {
    const next = { at: Date.now(), accounts: {} }
    const accounts = (await wbListAccounts()).filter((a) => !a.expired && !wbIsKeyAccount(a))
    for (const account of accounts) {
      try {
        const got = await wbTasksForAccount(account)
        next.accounts[account.id] = { at: Date.now(), error: '', skipped: got.skipped || '', tasks: got.tasks }
      } catch (e) {
        next.accounts[account.id] = { at: Date.now(), error: wbScrubText(e && e.message ? e.message : String(e), account), skipped: '', tasks: [] }
      }
      await wbWaitAccountGap('tasks', wbTaskGap()).catch(() => {})
    }
    await wbStoreSet(WB_TASKS_KEY, next)
    return next
  })().finally(() => { wbTasksBusy = null })
  return wbTasksBusy
}

async function wbTasksAccept(account, codes) {
  const list = (Array.isArray(codes) ? codes : []).filter((c) => typeof c === 'string' && c).slice(0, 40)
  if (!list.length) return { accepted: [], failed: [] }
  const data = await wbRequest(account, 'POST', '/v2/activity/growth/tasks/accept', { body: { task_codes: list }, timeoutMs: 20000 })
  const results = data && Array.isArray(data.results) ? data.results : []
  const accepted = []
  const failed = []
  for (const item of results) {
    const code = String((item && item.task_code) || '')
    const status = String((item && item.status) || '')
    if (status === 'accepted' || status === 'already_accepted') accepted.push(code)
    else failed.push({ code: code, message: String((item && item.message) || status || '') })
  }
  return { accepted: accepted, failed: failed }
}

async function wbTasksClaim(account, code) {
  const data = await wbRequest(account, 'POST', '/activity/growth/tasks/' + encodeURIComponent(String(code || '')) + '/claim', { body: {}, timeoutMs: 20000 })
  return { credit: Number((data && data.credit) || 0) || 0, energy: Number((data && data.energy) || 0) || 0 }
}

/** Runs accept on every not-accepted task and claim on every claimable task, serially per account. */
async function wbTasksSweep(accounts) {
  const list = Array.isArray(accounts) ? accounts : []
  const state = await wbTasksLoad()
  const result = { accounts: 0, accepted: 0, claimed: 0, credit: 0, errors: [] }
  for (const account of list) {
    if (!account || account.expired || wbIsKeyAccount(account) || account.enterpriseId) continue
    const held = state.accounts[account.id] && Array.isArray(state.accounts[account.id].tasks) ? state.accounts[account.id].tasks : []
    const accepts = held.filter((t) => t.action === 'accept').map((t) => t.code)
    const claims = held.filter((t) => t.action === 'claim').map((t) => t.code)
    try {
      if (accepts.length) {
        const got = await wbTasksAccept(account, accepts)
        result.accepted += got.accepted.length
        for (const f of got.failed) result.errors.push((account.name || account.id) + '：' + (f.code || '') + ' ' + f.message)
      }
      for (const code of claims) {
        try {
          const got = await wbTasksClaim(account, code)
          result.claimed++
          result.credit += got.credit
        } catch (e) {
          result.errors.push((account.name || account.id) + '：' + code + ' ' + wbScrubText(e && e.message ? e.message : String(e), account))
        }
        await wbWaitAccountGap('tasks', wbTaskGap()).catch(() => {})
      }
      result.accounts++
    } catch (e) {
      result.errors.push((account.name || account.id) + '：' + wbScrubText(e && e.message ? e.message : String(e), account))
    }
    await wbWaitAccountGap('tasks', wbTaskGap()).catch(() => {})
  }
  if (result.accepted || result.claimed) await wbTasksRefresh({ force: true })
  return result
}

/** Public task view for the snapshot: account names plus their task rows. */
function wbTasksPublic(state, accounts) {
  const saved = state && typeof state === 'object' && state.accounts ? state : { at: 0, accounts: {} }
  const byId = {}
  for (const a of accounts || []) byId[a.id] = a
  const out = []
  for (const id of Object.keys(saved.accounts)) {
    const row = saved.accounts[id]
    const account = byId[id]
    if (!row || !account) continue
    const tasks = Array.isArray(row.tasks) ? row.tasks : []
    out.push({
      id: id,
      name: account.name || account.id,
      site: account.site,
      siteName: wbSite(account.site).nameZh,
      at: Number(row.at) || 0,
      error: String(row.error || ''),
      skipped: String(row.skipped || ''),
      open: tasks.filter((t) => !t.done),
      done: tasks.filter((t) => t.done),
    })
  }
  return { at: Number(saved.at) || 0, accounts: out }
}
