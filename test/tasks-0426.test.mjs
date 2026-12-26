import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import { loadPlugin, apiResponse, apiError, makeAccount, storageWithAccounts } from './helpers.mjs'
import { createFakeDocument } from './ui-dom.mjs'

const pathOf = (url) => new URL(url).pathname
const waitJob = async (plugin, timeout = 4000) => plugin.waitFor(() => { const job = plugin.store.get('job'); return job && job.state !== 'running' && job.finishedAt ? job : null }, timeout)
const FAR = { expires: Date.parse('2027-06-01T00:00:00Z'), refreshExpiresAt: Date.parse('2027-07-01T00:00:00Z') }

// ---- status classification -----------------------------------------------------------

test('task list statuses: claimed, completed (not claimed), claimable (progress met, accepted), not_accepted, locked, open', async () => {
  const p = loadPlugin({
    storage: storageWithAccounts([makeAccount({ ...FAR })]),
    prefs: { registerProviders: false },
    fetch: async (url, init) => {
      const path = pathOf(url)
      if (path === '/v2/activity/growth/tasks') {
        if (init.headers && init.headers['X-Client-Platform'] === 'miniprogram') return apiResponse({ tasks: [] })
        return apiResponse({ tasks: [
          { task_code: 'first_buddy', title: '已领', accept_status: 'claimed', task_type: 'manual', progress: { current: 1, target: 1 } },
          { task_code: 'black_cat', title: '完成未领', accept_status: 'completed', task_type: 'manual', progress: { current: 0, target: 1 } },
          { task_code: 'create_canvas', title: '进度达标', accept_status: 'accepted', task_type: 'single', progress: { current: 1, target: 1 } },
          { task_code: 'chat_5', title: '进行中', accept_status: 'accepted', task_type: 'single', progress: { current: 2, target: 5 } },
          { task_code: 'expert_5', title: '未接取', accept_status: 'not_accepted', task_type: 'single', progress: { current: 0, target: 5 } },
          { task_code: 'template_5', title: '未解锁', accept_status: 'not_accepted', task_type: 'single', locked: true, progress: { current: 0, target: 5 } },
          // Flat progress fields (some responses use `progress: number` / `current` / `target`).
          { task_code: 'skill_1', title: '扁平字段', accept_status: 'accepted', task_type: 'single', current: 1, target: 1 },
        ] })
      }
      return apiResponse({})
    },
  })
  await p.settle()
  const reply = await p.sendFromPanel({ type: 'tasks.list' }, (m) => m.type === 'tasklist')
  const rec = reply.data.accounts[0]
  const byCode = Object.fromEntries(rec.tasks.map((t) => [t.code, t]))
  assert.equal(byCode.first_buddy.status, 'claimed')
  assert.equal(byCode.black_cat.status, 'completed', 'accept_status completed is its own state')
  assert.equal(byCode.black_cat.claimable, true, 'completed tasks can be claimed')
  assert.equal(byCode.black_cat.completed, true)
  assert.ok(byCode.black_cat.hint.includes('已完成'))
  assert.equal(byCode.create_canvas.status, 'claimable')
  assert.equal(byCode.create_canvas.claimable, true)
  assert.equal(byCode.chat_5.status, 'open')
  assert.equal(byCode.chat_5.current, 2)
  assert.equal(byCode.chat_5.target, 5)
  assert.equal(byCode.expert_5.status, 'not_accepted')
  assert.equal(byCode.expert_5.notAccepted, true)
  assert.ok(byCode.expert_5.hint.includes('尚未接取'))
  assert.equal(byCode.expert_5.runnable, true, 'a not_accepted task can be accepted and run from the list')
  assert.equal(byCode.template_5.status, 'locked')
  assert.equal(byCode.template_5.runnable, false)
  assert.equal(byCode.skill_1.status, 'claimable', 'flat progress fields count')
  assert.equal(byCode.skill_1.current, 1)
  assert.equal(byCode.skill_1.target, 1)
  assert.equal(byCode.skill_1.claimable, true)
  // Summary splits completed (待领) from claimable.
  assert.equal(rec.summary.completed, 1)
  assert.equal(rec.summary.claimable, 2)
  assert.equal(rec.summary.notAccepted, 1)
  assert.equal(rec.summary.claimed, undefined)
  // The agent tool uses the same labels.
  const text = await p.exports.task_list({ fresh: true })
  assert.ok(text.includes('已完成（待领奖）'), text)
  assert.ok(text.includes('已完成待领 3'), text)
  assert.ok(text.includes('未接取 1'), text)
})

test('campaign rows: progress / current shapes, completed_at and claimed_at decide completed vs claimed', async () => {
  const p = loadPlugin({
    storage: storageWithAccounts([makeAccount({ ...FAR })]),
    prefs: { registerProviders: false },
    fetch: async (url) => {
      const path = pathOf(url)
      if (path === '/portal/activity/config') {
        const code = new URL(url).searchParams.get('activity_code')
        return apiResponse({ config: { activity_code: code, in_period: code === 'campaign_starbucks_2026' } })
      }
      if (path === '/portal/activity/tasks') {
        const code = new URL(url).searchParams.get('activity_code')
        if (code === 'campaign_starbucks_2026') return apiResponse({
          tasks: [{ task_code: 'ai_chat', title: '对话3次', target_count: 3, reward_credit: 100 }, { task_code: 'expert', title: '专家', target_count: 1, reward_credit: 100 }, { task_code: 'app', title: 'App', target_count: 1, reward_credit: 100 }],
          progress: [
            { task_code: 'ai_chat', progress: 1, completed_at: '2026-12-20 10:00:00', claimed_at: null },
            { task_code: 'expert', progress: 1, claimed_at: '2026-12-21 10:00:00' },
            { task_code: 'app', current: 0, completed_at: null, claimed_at: null },
          ],
        })
        return apiResponse({ tasks: [], progress: [] })
      }
      return apiResponse({})
    },
  })
  await p.settle()
  const reply = await p.sendFromPanel({ type: 'tasks.list' }, (m) => m.type === 'tasklist')
  const rows = Object.fromEntries(reply.data.accounts[0].tasks.map((t) => [t.code, t]))
  assert.equal(rows.ai_chat.status, 'completed', 'completed_at marks completed even when the count is lower')
  assert.equal(rows.ai_chat.claimable, true)
  assert.equal(rows.ai_chat.current, 3, 'a completed task is shown at its target')
  assert.equal(rows.ai_chat.target, 3)
  assert.ok(rows.ai_chat.hint.includes('可领取'))
  assert.equal(rows.expert.status, 'claimed', 'claimed_at wins')
  assert.equal(rows.app.status, 'open')
  assert.equal(rows.app.claimable, false)
  // 0.4.27: the App criterion is runnable only when campaignApp is on; off by default.
  assert.equal(rows.app.taskType, 'app')
  assert.equal(rows.app.runnable, false)
  assert.equal(rows.app.manual, false, 'app is a runnable kind whose switch is off, not a person-only task')
  assert.ok(rows.app.hint.includes('默认关闭'), rows.app.hint)
  assert.equal(rows.expert.runnable, false, 'a claimed campaign task has no button')
})

// ---- execution engine --------------------------------------------------------------

test('a completed-but-unclaimed task is claimed directly (even a desktop-only / night task)', async () => {
  let claimed = false
  const p = loadPlugin({
    storage: storageWithAccounts([makeAccount({ ...FAR })]),
    prefs: { registerProviders: false },
    fetch: async (url, init) => {
      const path = pathOf(url)
      if (path === '/v2/activity/growth/tasks') {
        if (init.headers && init.headers['X-Client-Platform'] === 'miniprogram') return apiResponse({ tasks: [] })
        return apiResponse({ tasks: [
          { task_code: 'black_cat', title: '夜猫子任务', accept_status: claimed ? 'claimed' : 'completed', task_type: 'manual', progress: { current: 0, target: 1 } },
          { task_code: 'Buddy_App', title: '桌面应用', accept_status: claimed ? 'claimed' : 'completed', task_type: 'manual', progress: { current: 0, target: 1 } },
        ] })
      }
      if (path === '/activity/growth/tasks/black_cat/claim' || path === '/activity/growth/tasks/Buddy_App/claim') {
        claimed = path.endsWith('black_cat/claim')
        return apiResponse({ credit: 5 })
      }
      return apiResponse({})
    },
  })
  await p.settle()
  await p.exports.run_tasks({ action: 'sweep' })
  const job = await waitJob(p)
  assert.equal(job.state, 'done')
  assert.ok(job.results[0].text.includes('领取 2 项'), job.results[0].text)
  const logText = JSON.stringify(p.store.get('log'))
  assert.ok(logText.includes('已领奖'))
  // No behaviour report was sent for the desktop-only task.
  assert.equal(p.requests.filter((r) => pathOf(r.url) === '/v2/report').length, 0)
})

test('batch accept: pending tasks are accepted in one batch, read back, retried once, and skipped when still not accepted (no reports, no fake progress)', async () => {
  let accepts = 0
  let reported = 0
  let accepted = false
  const acceptsBodies = []
  const p = loadPlugin({
    storage: storageWithAccounts([makeAccount({ ...FAR })]),
    prefs: { registerProviders: false },
    fetch: async (url, init) => {
      const path = pathOf(url)
      if (path === '/v2/activity/growth/tasks') {
        if (init.headers && init.headers['X-Client-Platform'] === 'miniprogram') return apiResponse({ tasks: [] })
        return apiResponse({ tasks: [
          // Accept answers OK but the task stays not_accepted -> skipped after one batch retry.
          { task_code: 'expert_5', title: '专家', accept_status: 'not_accepted', task_type: 'manual', progress: { current: 0, target: 5 } },
          // Accept really takes -> reports then claim.
          ...(accepted ? [] : [{ task_code: 'chat_5', title: '对话', accept_status: 'not_accepted', task_type: 'manual', progress: { current: 0, target: 1 } }]),
          ...(accepted ? [{ task_code: 'chat_5', title: '对话', accept_status: reported ? 'completed' : 'accepted', task_type: 'manual', progress: { current: reported ? 1 : 0, target: 1 } }] : []),
        ] })
      }
      if (path === '/v2/activity/growth/tasks/accept') {
        accepts++
        const body = JSON.parse(init.body)
        acceptsBodies.push(body.task_codes)
        if (body.task_codes.includes('chat_5') && accepts === 1) accepted = true
        return apiResponse({ results: body.task_codes.map((c) => ({ task_code: c, status: 'accepted' })) })
      }
      if (path === '/v2/report') { reported = 1; return apiResponse({}) }
      if (path === '/activity/growth/tasks/chat_5/claim') return apiResponse({ credit: 20 })
      return apiResponse({})
    },
  })
  await p.settle()
  await p.exports.run_tasks({ action: 'tasks' })
  const job = await waitJob(p)
  assert.equal(job.state, 'done')
  assert.ok(job.results[0].text.includes('领奖 1 项'), job.results[0].text)
  // Batch accept: first batch has both pending codes; the retry only carries the still-unaccepted one.
  assert.deepEqual(acceptsBodies[0], ['expert_5', 'chat_5'])
  assert.ok(acceptsBodies.some((codes) => codes.length === 1 && codes[0] === 'expert_5'), 'retried only the task that stayed not_accepted: ' + JSON.stringify(acceptsBodies))
  // Only the accepted task was reported; the skipped one never was.
  assert.equal(p.requests.filter((r) => pathOf(r.url) === '/v2/report').length, 1)
  const logText = JSON.stringify(p.store.get('log'))
  assert.ok(logText.includes('未接取时上报不计进度') || logText.includes('还不能接取'), logText.slice(0, 400))
  assert.ok(logText.includes('已领奖'))
})

test('a claim answered with "task not completed" is deferred (not counted as claimed, no fake success)', async () => {
  let claimed = false
  let claimFailed = false
  const p = loadPlugin({
    storage: storageWithAccounts([makeAccount({ ...FAR })]),
    prefs: { registerProviders: false },
    fetch: async (url, init) => {
      const path = pathOf(url)
      if (path === '/v2/activity/growth/tasks') {
        if (init.headers && init.headers['X-Client-Platform'] === 'miniprogram') return apiResponse({ tasks: [] })
        return apiResponse({ tasks: [{ task_code: 'black_cat', title: '夜猫子', accept_status: claimed ? 'claimed' : 'completed', task_type: 'manual', progress: { current: 1, target: 1 } }] })
      }
      if (path === '/activity/growth/tasks/black_cat/claim') {
        // The first claim answers as upstream does while progress is not settled yet.
        if (!claimFailed) { claimFailed = true; return apiError(400, { code: 400, msg: 'task not completed' }) }
        claimed = true
        return apiResponse({ credit: 5 })
      }
      return apiResponse({})
    },
  })
  await p.settle()
  await p.exports.run_tasks({ action: 'sweep' })
  const job = await waitJob(p)
  assert.equal(job.state, 'done')
  assert.ok(!job.results[0].text.includes('领取 1 项'), 'deferred claim is not counted: ' + job.results[0].text)
  assert.ok(JSON.stringify(p.store.get('log')).includes('领奖顺延'))
  // Next run claims it.
  await p.exports.run_tasks({ action: 'sweep' })
  await p.waitFor(() => { const j = p.store.get('job'); return j && j.id !== job.id && j.state === 'done' && j.finishedAt })
  assert.ok(JSON.stringify(p.store.get('log')).includes('已领奖'))
})

// ---- panel rendering ---------------------------------------------------------------

function panelHelpers(lang) {
  const code = readFileSync(new URL('../sh.kettu/ui/panel.js', import.meta.url), 'utf8')
  const cut = (start, end) => { const a = code.indexOf(start), b = code.indexOf(end, a); assert.ok(a >= 0 && b > a, 'missing ' + start); return code.slice(a, b) }
  const doc = createFakeDocument()
  const iconAt = code.indexOf('const ICONS = {')
  const body = [
    cut('const STR = {', '\nconst ICONS = {'),
    'let currentLang = ' + JSON.stringify(lang) + '; const lang = () => currentLang; const state = {}; const post = () => {}; const showToast = () => {};',
    'function icon(name, size) { return document.createElement("span"); }',
    cut('function t(key, vars) {', 'function el(tag, attrs) {'),
    cut('function el(tag, attrs) {', 'function icon(name, size) {'),
    cut('function taskStatusKey(status) {', 'function renderTaskListBody(snap, data) {'),
    cut('function taskCategoryKey(cat) {', 'function taskMatch(t, query) {'),
    '; return { renderTaskRow, taskStatusKey, taskStatusTone, setLang: (l) => { currentLang = l } }',
  ].join('\n')
  return new Function('document', body)(doc)
}
const textOf = (node) => { if (!node) return ''; let out = String(node._text || ''); for (const c of node.children || []) out += ' ' + textOf(c); return out.replace(/\s+/g, ' ').trim() }

test('task row shows 已完成 (Completed) for completed-but-unclaimed with a claim button; 未接取 shows 接取并执行; i18n in zh and en', () => {
  const ui = panelHelpers('zh')
  const rec = { accountId: 'a', accountName: '主号' }
  const completed = { code: 'black_cat', title: '夜猫子', status: 'completed', current: 1, target: 1, claimable: true, completed: true, manual: false, runnable: true, hint: '已完成，待领取奖励', rewardCredit: 10 }
  const row = ui.renderTaskRow(rec, completed, false)
  const text = textOf(row)
  assert.ok(text.includes('已完成'), 'row shows 已完成: ' + text)
  assert.ok(!text.includes('可领奖'), 'completed is not merged with 可领奖')
  assert.ok(text.includes('领取'), 'claim button stays for completed tasks')
  assert.ok(text.includes('1 / 1'))
  const notAcc = { code: 'expert_5', title: '专家', status: 'not_accepted', current: 0, target: 5, claimable: false, notAccepted: true, manual: false, runnable: true, hint: '尚未接取：执行时会先接取，未接取时上报不计进度' }
  const na = ui.renderTaskRow(rec, notAcc, false)
  const naText = textOf(na)
  assert.ok(naText.includes('未接取'))
  assert.ok(naText.includes('接取并执行'), 'not_accepted button accepts first: ' + naText)
  assert.ok(naText.includes('0 / 5'))
  ui.setLang('en')
  const enCompleted = textOf(ui.renderTaskRow(rec, completed, false))
  assert.ok(enCompleted.includes('Completed') && enCompleted.includes('Claim'))
  const enNa = textOf(ui.renderTaskRow(rec, { ...notAcc, hint: 'Not accepted yet' }, false))
  assert.ok(enNa.includes('Not accepted') && enNa.includes('Accept & run'))
  // i18n keys present in both blocks.
  const code = readFileSync(new URL('../sh.kettu/ui/panel.js', import.meta.url), 'utf8')
  const zhBlock = code.slice(code.indexOf('zh: {'), code.indexOf('en: {'))
  const enBlock = code.slice(code.indexOf('en: {'), code.indexOf('const ICONS = {'))
  for (const key of ['taskStatusCompleted', 'taskAcceptOne', 'taskNotAcceptedHint', 'taskCompletedHint']) {
    assert.ok(new RegExp('\\b' + key + ':').test(zhBlock), 'zh has ' + key)
    assert.ok(new RegExp('\\b' + key + ':').test(enBlock), 'en has ' + key)
  }
})
