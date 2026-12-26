// kettu-workbuddy — wiring: views, actions, events, agent tools and boot.

'use strict'

// ---- views and actions -------------------------------------------------------

function wbOverviewData(snap) {
  const rows = []
  const today = wbDay()
  for (const a of snap.accounts) {
    const routingOn = a.routingEnabled !== false
    const badges = [
      { text: a.expired ? '已过期' : routingOn ? '已启用' : '未启用 · 仅签到任务', tone: a.expired ? 'danger' : routingOn ? 'success' : 'warning' },
      { text: a.siteShort, tone: 'info' },
    ]
    if (a.routingAutoDisabled) badges.push({ text: '会话已吊销', tone: 'danger' })
    else if (a.routingBlocks && a.routingBlocks.length) {
      const b = a.routingBlocks[0]
      badges.push({ text: b.until ? '冷却至 ' + wbRouteWhenText(b.until, snap.now) + '（' + wbRouteReasonLabel(b.reason) + '）' : '已暂停路由（' + wbRouteReasonLabel(b.reason) + '）', tone: 'warning' })
    }
    rows.push({
      id: 'acc:' + a.id,
      title: a.name,
      subtitle: a.siteName + (a.credits ? ' · 积分 ' + a.credits.total : '') + (a.streak ? ' · 连登 ' + a.streak.days + ' 天' : ''),
      badges: badges,
      end: a.checkin && a.checkin.day === today ? wbCheckinLabel(a.checkin) : '今日未签到',
    })
  }
  if (snap.job) {
    rows.unshift({
      id: 'job',
      title: '最近任务：' + (snap.job.message || snap.job.state),
      subtitle: snap.job.progress.done + '/' + snap.job.progress.total + (snap.job.state === 'running' ? ' 进行中' : ' 已完成'),
    })
  }
  return {
    rows: rows,
    empty: { title: '还没有 WorkBuddy 账号', description: '在左侧栏打开 WorkBuddy 面板添加账号' },
    refreshSeconds: 30,
  }
}

let wbViewLocale = ''
kettu.on('app.locale', (payload) => {
  if (payload && typeof payload.locale === 'string' && payload.locale) wbViewLocale = payload.locale
})

const WB_STATUS_REASON_EN = {
  'rate-limit': 'rate limited upstream',
  'balance-exhausted': 'credits exhausted',
  'balance-empty': 'no credits left',
  'balance-reserve': '20-credit reserve kept',
  'model-quota': 'model quota reached',
  'model-quota-reserve': 'model quota reserve (5% kept)',
  'model-offline': 'model offline',
  authentication: 'sign-in expired',
  revoked: 'session revoked',
  restricted: 'account restricted',
  'quota-state-capacity': 'quota-state capacity cap',
  'trial-not-activated': 'trial not activated',
}

function wbStatusProviderText(snap, siteId, t, en) {
  const p = snap.providers && snap.providers[siteId]
  const sep = en ? ': ' : '：'
  const name = siteId === 'workbuddy' ? t('China', '国内版') : t('International', '国际版')
  if (!p) return name + sep + t('not injected', '未注入')
  if (!p.enabled) return name + sep + t('disabled', '未启用')
  if (!p.registered) {
    if (p.needsRelayOrigin) return name + sep + t('relay origin not confirmed yet', '待注入（本机转发地址未确认）')
    return name + sep + t('not injected', '未注入') + (p.lastError ? ' (' + wbHead(String(p.lastError), 80) + ')' : '')
  }
  if (p.placeholder === 'login') return name + sep + t('waiting for sign-in', '等待登录账号')
  if (p.placeholder === 'no-model') return name + sep + t('no model selected', '未勾选模型')
  if (p.placeholder === 'error') return name + sep + t('catalogue read failed', '模型目录读取失败')
  return name + sep + (en ? 'injected ' + p.models + (p.models === 1 ? ' model' : ' models') : '已注入 ' + p.models + ' 个模型')
}

function wbStatusCooldownText(a, now, en) {
  if (a.routingAutoDisabled) return en ? 'routing paused (session revoked)' : '已暂停路由（会话已吊销）'
  const blocks = Array.isArray(a.routingBlocks) ? a.routingBlocks : []
  const parts = []
  for (const b of blocks) {
    const who = b.model ? (en ? 'model ' + b.model : '模型 ' + b.model) : (en ? 'account' : '账号')
    const reason = en ? (WB_STATUS_REASON_EN[b.reason] || b.label || b.reason) : (b.label || wbRouteReasonLabel(b.reason))
    if (b.until && b.until > now) parts.push(en ? who + ' cooling until ' + wbRouteWhenText(b.until, now) + ' (' + reason + ')' : who + ' 冷却至 ' + wbRouteWhenText(b.until, now) + '（' + reason + '）')
    else parts.push(en ? who + ' routing paused (' + reason + ')' : who + ' 已暂停路由（' + reason + '）')
  }
  return parts.join(en ? '; ' : '；')
}

/** Native Kettu status view for the plugin's Status page: cached snapshot only, never a slow request. */
function wbBuildStatusView(snap, locale) {
  const en = !/^zh/i.test(String(locale || ''))
  const t = (english, chinese) => (en ? english : chinese)
  const now = snap.now || Date.now()
  const today = wbDay(now)
  const forward = snap.forward || {}
  const running = !!forward.running
  const relayOrigin = (snap.relay && snap.relay.origin) || ('http://127.0.0.1:' + WB_RELAY_DEFAULT_PORT)
  const accounts = Array.isArray(snap.accounts) ? snap.accounts : []
  const usable = accounts.filter((a) => !a.expired).length
  const checked = accounts.filter((a) => a.checkin && a.checkin.day === today && (a.checkin.outcome === 'claimed' || a.checkin.outcome === 'done')).length
  let credits = 0
  let knownCredits = false
  for (const a of accounts) {
    if (!a.credits || !Number.isFinite(Number(a.credits.total))) continue
    credits += Number(a.credits.total)
    knownCredits = true
  }
  const routingOn = accounts.filter((a) => !a.expired && a.routingEnabled !== false).length
  const cooldownLines = []
  for (const a of accounts) {
    const text = wbStatusCooldownText(a, now, en)
    if (text) cooldownLines.push((a.name || a.id) + ': ' + text)
  }
  const fields = [
    { label: t('Relay status', '本机转发状态'), value: running ? t('Running', '运行中') : t('Stopped', '已停止') },
    { label: t('Relay address', '转发地址'), value: relayOrigin, mono: true },
    { label: t('Accounts', '账号总数'), value: String(accounts.length) },
    { label: t('Usable accounts', '可用账号'), value: String(usable) },
    { label: t("Today's check-in", '今日已签到'), value: checked + '/' + accounts.length },
    { label: t('Total credits', '积分合计'), value: knownCredits ? String(Math.round(credits * 100) / 100) : '—' },
    { label: t('Routing enabled', '已启用路由账号'), value: String(routingOn) },
    { label: t('Model providers', '模型供应商注入状态'), value: wbStatusProviderText(snap, 'workbuddy', t, en) + ' · ' + wbStatusProviderText(snap, 'workbuddy-ai', t, en) },
  ]
  if (cooldownLines.length) fields.push({ label: t('Routing cooldown', '路由冷却'), value: cooldownLines.join(en ? '\n' : '；') })
  fields.push({ label: t('Plugin version', '插件版本'), value: String(snap.version || WB_VERSION), mono: true })
  return {
    title: 'WorkBuddy',
    subtitle: (en ? accounts.length + ' accounts, ' + usable + ' available' : accounts.length + ' 个账号，' + usable + ' 个可用') + ' · ' + (running ? t('Local relay running', '本机转发已启动') : t('Local relay stopped', '本机转发已停止')),
    icon: 'sparkles',
    badges: [{ text: running ? t('Running', '运行中') : t('Stopped', '已停止'), tone: running ? 'success' : 'warning' }],
    fields: fields,
    refreshSeconds: 30,
  }
}

async function wbResolveViewLocale(requested) {
  if (typeof requested === 'string' && requested) return requested
  if (wbViewLocale) return wbViewLocale
  try {
    const loc = await kettu.call('app.locale')
    if (typeof loc === 'string' && loc) {
      wbViewLocale = loc
      return loc
    }
  } catch (e) {}
  return 'zh-CN'
}

kettu.on('view.data', async (req) => {
  const view = req && req.view
  if (view === 'overview') return wbOverviewData(await wbBuildSnapshot())
  if (view === 'live-usage-overview') return wbSidebarUsageFallback()
  if (view === 'status') {
    const locale = await wbResolveViewLocale(req && req.locale)
    return wbBuildStatusView(await wbBuildSnapshot(), locale)
  }
})

kettu.on('action.run', ({ action }) => {
  if (action === 'open') return { open: { view: 'panel' } }
})

// ---- statusbar.item slot: total remaining credits and today's used credits -------

const WB_STATUS_SLOT_ID = 'credits-summary'
const WB_STATUS_SLOT_REFRESH_SECONDS = 60
const WB_STATUS_SLOT_MAX_VALUE = 24
// Kettu clips `.k-slot-line__text` at 130px; CJK / emoji count as 2 units, other characters 1.
const WB_STATUS_SLOT_MAX_TEXT_WIDTH = 18

function wbStatusSlotCredits(accounts) {
  let sum = 0
  let known = false
  for (const account of accounts || []) {
    const credits = account && account.credits
    if (!credits) continue
    const value = Number(credits.total)
    if (Number.isFinite(value)) {
      sum += value
      known = true
    }
  }
  // Unknown (never read / failed read) stays unknown instead of looking like a real zero.
  return known ? Math.round(sum * 100) / 100 : null
}

function wbStatusSlotClip(text, max) {
  if (text.length <= max) return text
  return max > 1 ? text.slice(0, max - 1) + '…' : text.slice(0, Math.max(0, max))
}

function wbStatusSlotCharWidth(ch) {
  const cp = ch.codePointAt(0)
  if (cp > 0xffff) return 2
  return /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f]/.test(ch) ? 2 : 1
}

function wbStatusSlotWidth(text) {
  let width = 0
  for (const ch of String(text || '')) width += wbStatusSlotCharWidth(ch)
  return width
}

/** Clips text to at most `max` visual units (wide CJK counts 2, other characters 1), ending in an ellipsis. */
function wbStatusSlotClipWidth(text, max) {
  const s = String(text === undefined || text === null ? '' : text)
  if (wbStatusSlotWidth(s) <= max) return s
  if (max <= 1) return max === 1 ? '…' : ''
  let out = ''
  let width = 0
  for (const ch of s) {
    const w = wbStatusSlotCharWidth(ch)
    if (width + w > max - 1) break
    out += ch
    width += w
  }
  return out + '…'
}

/** The SlotItem for the row under the composer: cached account credits and today's used credits
 *  only, no percentage or progress bar, no request, no storage write. No `detail`: the row has no
 *  reset / top-up time, so the plugin adds no hover content beyond Kettu's own text and plugin
 *  name. Null with no accounts or when the user turned off "Pin under composer". */
async function wbStatusSlotItem(request) {
  if (!request || request.slot !== 'statusbar.item' || request.id !== WB_STATUS_SLOT_ID) return undefined
  let en = false
  try {
    en = /^en/i.test(String(request.locale || 'zh-CN'))
    const prefs = await wbLoadPrefs()
    if (prefs.statusbarPin === false) return null
    const [accounts, credit] = await Promise.all([wbListAccounts(), wbCreditTodayLight()])
    if (!accounts.length) return null
    const leftValue = wbStatusSlotCredits(accounts)
    const left = leftValue === null ? '—' : String(leftValue)
    const used = String(Math.round((Number(credit && credit.total) || 0) * 100) / 100)
    // Kettu draws one tone per row and only colours `value` and the icon, so `tone: 'success'`
    // paints today's used credits green while `text` stays the white remaining balance. `text` is
    // width-clipped to fit Kettu's 130px label (≤18 units), `value` stays ≤24 chars; no `detail`.
    const textLabel = en ? 'left ' : '剩余 '
    const text = textLabel + wbStatusSlotClipWidth(left, WB_STATUS_SLOT_MAX_TEXT_WIDTH - wbStatusSlotWidth(textLabel))
    const usedLabels = en ? ['used today ', 'used '] : ['今日已用 ', '今用 ']
    let value = ''
    for (const label of usedLabels) {
      if (label.length + used.length <= WB_STATUS_SLOT_MAX_VALUE) {
        value = label + used
        break
      }
    }
    if (!value) {
      const label = usedLabels[usedLabels.length - 1]
      value = label + wbStatusSlotClip(used, WB_STATUS_SLOT_MAX_VALUE - label.length)
    }
    return {
      text: text,
      value: value,
      tone: 'success',
      open: { view: 'panel' },
      refreshSeconds: WB_STATUS_SLOT_REFRESH_SECONDS,
    }
  } catch (e) {
    return {
      text: en ? 'Unavailable' : '读取失败',
      value: '—',
      tone: 'danger',
      open: { view: 'panel' },
      refreshSeconds: WB_STATUS_SLOT_REFRESH_SECONDS,
    }
  }
}

/** Pushes the current row with ui.setItem so toggling the pin takes effect at once: null clears
 *  the shown row, otherwise the fresh item replaces it and asks for a refresh in 60 s. */
async function wbPushStatusSlot(locale) {
  try {
    const item = await wbStatusSlotItem({ slot: 'statusbar.item', id: WB_STATUS_SLOT_ID, locale: locale || 'zh-CN' })
    const options = { refreshSeconds: WB_STATUS_SLOT_REFRESH_SECONDS }
    if (!item) {
      await kettu.call('ui.setItem', WB_STATUS_SLOT_ID, null, options)
      return
    }
    const line = Object.assign({}, item)
    delete line.refreshSeconds
    await kettu.call('ui.setItem', WB_STATUS_SLOT_ID, line, options)
  } catch (e) {
    console.error('push status slot: ' + (e && e.message))
  }
}

kettu.on('slot.item', (request) => wbStatusSlotItem(request))

// Clients that do not draw the live usage page (phones, older builds) get this native list,
// read from the same wbSidebarUsage() summary as the page's usage.poll.
async function wbSidebarUsageFallback() {
  const data = await wbSidebarUsage()
  const rows = []
  rows.push({ id: 'credits', title: data.creditUsage.count + ' · ' + data.creditUsage.total + ' 积分', subtitle: data.day })
  rows.push({ id: 'requests', title: data.live.running + ' 进行中 · ' + data.live.done + ' 成功 · ' + data.live.failed + ' 失败', subtitle: data.live.tokens.total + ' tokens' })
  for (const a of data.accounts) {
    rows.push({
      id: 'acc:' + a.id,
      title: a.name,
      subtitle: a.siteShort + (a.routingEnabled ? '' : ' · 未启用路由'),
      badges: [{ text: a.expired ? '已过期' : '可用', tone: a.expired ? 'danger' : 'success' }],
    })
  }
  for (const r of data.rows.slice(0, 20)) {
    rows.push({
      id: r.id || 'live',
      title: (r.model || r.requestedModel || '—') + ' · ' + (r.status ? 'HTTP ' + r.status : r.state),
      subtitle: (r.accountName || '') + ' · ' + (typeof r.durationMs === 'number' ? r.durationMs + 'ms' : r.state),
      badges: [{ text: r.state, tone: r.state === 'done' ? 'success' : r.state === 'failed' ? 'danger' : 'info' }],
    })
  }
  return { rows: rows, empty: { title: '暂无实时用量', description: '在桌面端打开 WorkBuddy 实时用量面板查看' }, refreshSeconds: 15 }
}

kettu.on('ui.message', async ({ view, message, frame }) => {
  try {
    await wbHandleUiMessage(message, frame)
  } catch (e) {
    const text = wbScrubText(e && e.message ? e.message : String(e), null)
    try {
      await kettu.call('ui.postMessage', { type: 'error', message: text }, frame !== undefined && frame !== null ? { frame: frame } : { view: view || 'panel' })
    } catch (err) {
      console.error('ui.postMessage failed: ' + (err && err.message))
    }
  }
})

kettu.on('background.wake', async () => {
  try {
    await wbTick()
  } catch (e) {
    console.error('wake: ' + (e && e.message))
  }
})

kettu.on('network.request', async (event) => {
  try {
    return await wbForwardRequest(event)
  } catch (e) {
    return wbErrorResponse(500, '转发器内部错误：' + wbScrubText(e && e.message ? e.message : String(e), null))
  }
})

kettu.on('settings.changed', async (event) => {
  try {
    // relay_origin is the one plugin-page setting (it allows the loopback provider URL).
    const key = event && event.key
    await wbEnsureProviders(key === 'relay_origin' || !key)
    await wbUpdateStatus()
  } catch (e) {
    console.error('settings.changed: ' + (e && e.message))
  }
})

// ---- native companion wiring (Tier 3, 0.5.0) -----------------------------------
// Start the companion on load (when the host can) and read the real LAN IPv4
// addresses. Everything degrades to the tier 2 behaviour when `native` is missing.
function wbNativeBoot() {
  wbNativeStart()
    .then(() => wbNativeRefreshNet(true))
    .then(() => wbReverseSync())
    .catch((e) => {
      // Not an error: older Kettu hosts have no `native`, or the program is not runnable here.
      console.error('native companion unavailable: ' + ((e && e.message) || e))
    })
}
// Providers.register reads wbForwardUrl; the native boot runs alongside it.
wbNativeBoot()
// Expose the pure native helpers to the offline test harness (it tests wbNativeRequest
// timeouts and the fixed-address source restore directly). No effect inside Kettu.
if (typeof __wbTestHooks === 'object' && __wbTestHooks) {
  __wbTestHooks.wbNativeRequest = wbNativeRequest
  __wbTestHooks.wbReverseRealFrom = wbReverseRealFrom
  __wbTestHooks.wbNative = wbNative
}

// ---- tools for agents --------------------------------------------------------

function wbToolAccountsText(accounts) {
  if (!accounts.length) return '还没有登录任何 WorkBuddy 账号。请在 Kettu 左侧栏的 WorkBuddy 面板添加账号。'
  return accounts
    .map((a) => {
      const parts = [a.name + '（' + a.siteName + (a.enterprise ? '，企业' : '') + '）', a.expired ? '已过期，需要重新登录' : '登录正常']
      parts.push(a.routingEnabled === false ? '未启用路由（仅签到/任务/续签）' : '已启用路由')
      parts.push('identity: ' + a.identity + '（' + ({ desktop: '桌面端', vscode: 'VSCode 扩展', cli: '独立 CLI' }[a.identity]) + '）')
      if (a.identityRisk) parts.push(a.identityWarning)
      if (a.credits) parts.push('积分 ' + a.credits.total)
      if (a.streak) parts.push('连登 ' + a.streak.days + ' 天')
      if (a.checkin) parts.push('今日：' + wbCheckinLabel(a.checkin))
      parts.push('id: ' + a.id)
      return '- ' + parts.join('；')
    })
    .join('\n')
}

exports.accounts = async () => {
  const [rawAccounts, prefs, routingState] = await Promise.all([wbListAccounts(), wbLoadPrefs(), wbStoreGet('routing-state', {})])
  const now = Date.now()
  const blockMap = wbRouteActiveBlocks(routingState, rawAccounts, now)
  const accounts = rawAccounts.map((a) => {
    const opt = prefs.routing && prefs.routing.accounts ? prefs.routing.accounts[a.id] : null
    return Object.assign(wbPublicAccount(a), {
      routingEnabled: wbRouteAccountEnabled(prefs.routing, a.id),
      routingBlocks: blockMap[a.id] || [],
      routingAutoDisabled: !!(opt && opt.autoDisabled === true && opt.enabled === false),
    })
  })
  let text = wbToolAccountsText(accounts)
  const notes = []
  for (const a of accounts) {
    if (a.routingAutoDisabled) notes.push('- ' + a.name + '：登录已被 WorkBuddy 吊销，会话路由已自动停用（重新登录后自动恢复）')
    else if (a.routingBlocks.length) notes.push('- ' + a.name + '：' + wbRouteBlocksText(a.routingBlocks, now))
  }
  if (notes.length) text += '\n路由状态：\n' + notes.join('\n')
  return text
}

exports.checkin = async (args) => {
  const accounts = await wbResolveAccounts({ account: args && args.account })
  const usable = accounts.filter((a) => !a.expired)
  if (!usable.length) return '没有可签到的 WorkBuddy 账号（或在查找条件下不存在）。'
  const lines = []
  for (let i = 0; i < usable.length; i++) {
    const account = usable[i]
    try {
      const rec = await wbCheckin(account)
      // Refresh the balance, streak and check-in card right away, persisted with the account.
      await wbRefreshAfterAction(account)
      lines.push('- ' + (account.name || account.id) + '：' + wbCheckinLabel(rec))
    } catch (e) {
      await wbNoteAccountError(account, e)
      lines.push('- ' + (account.name || account.id) + '：签到失败：' + wbScrubText(e.said || e.message, account))
    }
    if (i < usable.length - 1) await wbWaitAccountGap('checkin')
  }
  await wbUpdateStatus()
  return lines.join('\n')
}

exports.run_tasks = async (args) => {
  const action = String((args && args.action) || 'all')
  if (!WB_ACTION_LABELS[action]) return '未知 action：' + action + '。可用：' + Object.keys(WB_ACTION_LABELS).join('、')
  const task = String((args && args.task) || '').trim()
  if (action === 'task' && !task) return 'action 为 task 时需要 task 参数（任务码，例如 chat_5 或活动任务 ai_chat）。'
  const accounts = (await wbResolveAccounts({ account: args && args.account })).filter((a) => !a.expired)
  if (!accounts.length) return '没有可用的 WorkBuddy 账号。'
  const started = await wbStartJob({ kind: 'tasks', action: action, task: task, accountIds: accounts.map((a) => a.id), trigger: 'manual' })
  if (started.error) return started.error
  return '已开始' + WB_ACTION_LABELS[action] + '（' + accounts.length + ' 个账号）。任务在后台运行，完成后会显示在 WorkBuddy 面板和系统通知里。'
}

exports.task_list = async (args) => {
  const sel = args && args.account ? { accountId: String(args.account) } : {}
  const list = await wbTaskListPublic({ force: args && args.fresh === true, accountId: sel.accountId })
  if (!list.accounts.length) return '没有可读取的任务列表（请先登录 WorkBuddy 账号；API Key 账号没有成长任务）。'
  const kindLabel = { restricted: '账号被上游限制', auth: '登录失效', rate: '上游限流', network: '网络错误', upstream: '上游错误' }
  const statusLabel = { completed: '已完成（待领奖）', claimable: '可领奖', open: '进行中', claimed: '已领奖', not_accepted: '未接取', locked: '未解锁' }
  const lines = []
  for (const acc of list.accounts) {
    const sum = acc.summary || {}
    lines.push('## ' + acc.accountName + '（' + acc.siteShort + '）' + (acc.stale ? '（缓存，刷新失败）' : '') + ' · 更新于 ' + wbClock(acc.at) + ' 北京时间')
    if (acc.skipped === 'key') { lines.push('- API Key 账号没有个人成长任务'); continue }
    if (acc.error) lines.push('- 读取问题（' + (kindLabel[acc.errorKind] || acc.errorKind) + '）：' + acc.error)
    if (!acc.tasks.length) { lines.push('- 没有可显示的任务'); continue }
    lines.push('- 汇总：' + acc.tasks.length + ' 项，已完成待领 ' + ((sum.completed || 0) + (sum.claimable || 0)) + '，可执行 ' + (sum.open || 0) + '，未接取 ' + (sum.notAccepted || 0) + '，需手动 ' + (sum.manual || 0) + (typeof sum.energy === 'number' ? '，能量 ' + sum.energy : '') + (typeof sum.streakDays === 'number' ? '，连登 ' + sum.streakDays + ' 天' : '') + (sum.travel ? '，猫猫 ' + sum.travel.state : ''))
    for (const t of acc.tasks) {
      const tag = t.category === 'campaign' ? '活动' : t.category === 'miniprogram' ? '小程序' : '成长'
      lines.push('- [' + tag + '] ' + t.title + '（' + t.code + '）' + t.current + '/' + t.target + ' · ' + (statusLabel[t.status] || t.status) + (t.manual && t.status !== 'claimed' ? ' · 需手动：' + (t.hint || t.manualReason) : t.nightWait ? ' · 等待夜间时段' : '') + (t.rewardCredit ? ' · 奖励 ' + t.rewardCredit + ' 积分' : ''))
    }
  }
  return lines.join('\n')
}

exports.status = async () => {
  const snap = await wbBuildSnapshot()
  const lines = []
  lines.push('WorkBuddy 账号：' + snap.accounts.length + ' 个，可用 ' + snap.accounts.filter((a) => !a.expired).length + ' 个')
  if (snap.job) lines.push('最近任务：' + (snap.job.message || snap.job.state) + '（' + snap.job.progress.done + '/' + snap.job.progress.total + '，' + snap.job.state + '）')
  else lines.push('最近任务：无')
  lines.push(
    '定时：' +
      (snap.settings.autoCheckin
        ? '每日签到 ' + (snap.settings.checkinTimes.join('、') || '未设置') + (snap.schedule.nextCheckin ? '（下次 ' + wbDay(snap.schedule.nextCheckin.at) + ' ' + snap.schedule.nextCheckin.clock + '）' : '')
        : '签到关闭') +
      '；' +
      (snap.settings.autoTasks ? '任务 ' + (snap.settings.taskTimesList.join('、') || '未设置') : '任务关闭'),
  )
  for (const id of WB_SITE_IDS) {
    const p = snap.providers[id]
    const stateText = !p.enabled
      ? '未启用'
      : !p.registered
        ? '未注入' + (p.needsRelayOrigin ? '（打开 市场 → WorkBuddy → 设置，在「本机模型转发地址」末尾加个 / 再点一下别处，就会自动注入：' + (snap.relay ? snap.relay.origin : '') + '）' : p.lastError ? '：' + p.lastError : '')
        : p.placeholder === 'login'
          ? '已注入占位（等待登录账号）'
          : p.placeholder === 'no-model'
            ? '已注入占位（未勾选模型）'
            : p.placeholder === 'error'
              ? '已注入占位（模型目录读取失败，请在 WorkBuddy 面板同步模型目录）'
              : '已接入转发（' + p.models + ' 个模型，来自模型目录' + (p.catalogStale ? '；上次刷新失败：' + (p.lastError || '') : '') + '）'
    lines.push('模型供应商 ' + p.name + '：' + stateText)
  }
  for (const a of snap.accounts) {
    if (a.routingAutoDisabled) lines.push('路由自动停用 ' + a.name + '：登录已被 WorkBuddy 吊销，重新登录后自动恢复')
    else if (a.routingBlocks && a.routingBlocks.length) lines.push('路由冷却 ' + a.name + '：' + wbRouteBlocksText(a.routingBlocks, snap.now))
  }
  if (snap.forward && snap.forward.running) lines.push('本机转发监听中（' + snap.forward.address + '），已累计转发 ' + snap.forward.stats.started + ' 次')
  if (snap.access && snap.access.enabled && snap.access.lanIp) {
    const fixed = snap.access.reverse && snap.access.reverse.active ? '；固定地址 http://' + snap.access.lanIp + ':' + (snap.access.reverse.port || snap.access.port) + '/workbuddy/v1/...' : ''
    lines.push('局域网访问开启：本机局域网 IP ' + snap.access.lanIp + (snap.access.lanIpSource === 'native' ? '（自动读取）' : '（手动填写）') + '，需在插件页打开 Allow from your local network' + fixed)
  }
  return lines.join('\n')
}

// ---- boot --------------------------------------------------------------------

wbBootJob().catch((e) => console.error('boot job: ' + (e && e.message)))
wbNormalizeRevokedAccounts().catch((e) => console.error('normalize revoked: ' + (e && e.message)))
// The listener must be open before anything else: providers.register validates baseUrl
// against the server the user typed in `relay_origin`, so start it first and then inject.
wbForwardStart()
  .then(() => wbEnsureProviders(true).then(() => wbMcpEnsureRegistered()))
  .then(() => wbEnsureAccessKey().catch((e) => console.error('access key: ' + (e && e.message))))
  .then(() => wbNativeStart().then(() => wbNativeRefreshNet(false)).then(() => wbReverseSync()).catch(() => {}))
  .catch((e) => {
    console.error('boot forwarder: ' + (e && e.message))
    return wbEnsureProviders(false)
  })
