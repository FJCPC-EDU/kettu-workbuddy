// kettu-workbuddy — wiring: views, actions, events, agent tools and boot.

'use strict'

// ---- views and actions -------------------------------------------------------

function wbAccountAuthLabel(a) {
  return a.disabled ? '账号已停用' : a.needsLogin ? '待登录' : a.authPaused ? '授权暂时受限' :
    a.expired ? '等待续期' : a.authState === 'catalog-refused' ? '目录鉴权失败，暂不可用' : ''
}

function wbOverviewData(snap) {
  const rows = []
  const today = wbDay()
  for (const a of snap.accounts) {
    const routingOn = a.routingEnabled !== false
    const badges = [
      { text: wbAccountAuthLabel(a) || (routingOn ? '已启用' : '未启用 · 仅签到任务'), tone: a.needsLogin ? 'danger' : wbAccountAuthLabel(a) ? 'warning' : routingOn ? 'success' : 'warning' },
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
  const usable = accounts.filter(wbPublicChatAvailable).length
  const checked = accounts.filter((a) => a.checkin && a.checkin.day === today && (a.checkin.outcome === 'claimed' || a.checkin.outcome === 'done')).length
  let credits = 0
  let knownCredits = false
  for (const a of accounts) {
    if (a.expired || !a.credits || !Number.isFinite(Number(a.credits.total))) continue
    credits += Number(a.credits.total)
    knownCredits = true
  }
  const routingOn = accounts.filter(a => a.routingEnabled !== false && !a.disabled).length
  const cooldownLines = []
  for (const a of accounts) {
    const text = wbStatusCooldownText(a, now, en)
    if (text) cooldownLines.push((a.name || a.id) + ': ' + text)
  }
  const fields = [
    { label: t('Relay status', '本机转发状态'), value: running ? t('Running', '运行中') : t('Stopped', '已停止') },
    { label: t('Native companion', '原生伴随程序'), value: snap.native?.running
      ? [t('Running', '运行中'), snap.native.version].filter(Boolean).join(' · ')
      : snap.native?.state === 'starting' ? t('Connecting', '正在连接') : t('Disconnected', '未连接') },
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
    const leftValue = wbStatusSlotCredits(accounts.filter(wbAccessValid))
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
      badges: [{ text: wbAccountAuthLabel(a) || '可用', tone: a.needsLogin ? 'danger' : wbAccountAuthLabel(a) ? 'warning' : 'success' }],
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
  // The host provides both identifiers. Never accept an origin from a page's payload.
  if (typeof frame !== 'string' || !frame.trim()) return
  if (!message || typeof message !== 'object' || !('type' in message) || typeof message.type !== 'string') return
  if (view !== 'panel' && !(view === 'live-usage' && ['usage.poll', 'live.limit'].includes(message.type))) return
  const work = wbHandleUiMessage(message, frame).catch(async e => {
    const text = wbScrubText(e && e.message ? e.message : String(e), null)
    try {
      await kettu.call('ui.postMessage', { type: 'error', message: text, ...('requestId' in message && Number.isSafeInteger(message.requestId) ? { requestId: message.requestId } : {}) }, { frame })
    } catch (err) {
      console.error('ui.postMessage failed: ' + (err && err.message))
    }
  })
  // A multi-account run and its readbacks can outlive the 115 s UI event.
  // Progress and the final snapshot are addressed to the requesting frame.
  if ('background' in message && message.background === true && /^tasks\./.test(message.type)) return
  await work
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
// Register all events first and let the host finish loading the plugin.
setTimeout(wbNativeBoot, 0)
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
  const today = wbDay()
  return accounts
    .map((a) => {
      const parts = [a.name + '（' + a.siteName + (a.enterprise ? '，企业' : '') + '）', wbAccountAuthLabel(a) || '登录正常']
      if (a.expiredReason) parts.push(a.expiredReason)
      if (a.catalogCheck) parts.push('目录核验 ' + a.catalogCheck.kind + ' · HTTP ' + a.catalogCheck.httpStatus + ' · ' + wbDay(a.catalogCheck.at) + ' ' + wbClock(a.catalogCheck.at))
      parts.push(wbLastChatText(a.lastChat))
      if (!a.expired) parts.push(a.routingEnabled === false ? '未启用路由（仅签到/刷新/续签）' : '已启用路由')
      if (a.credits) parts.push('积分 ' + a.credits.total)
      if (a.streak) parts.push('连登 ' + a.streak.days + ' 天')
      if (a.checkin?.day === today) parts.push('今日：' + wbCheckinLabel(a.checkin))
      parts.push('id: ' + a.id)
      return '- ' + parts.join('；')
    })
    .join('\n')
}

exports.accounts = async () => {
  const [rawAccounts, prefs, routingState] = await Promise.all([wbListAccounts(), wbLoadPrefs(), wbStoreGet('routing-state', {})])
  await wbLivePublic(undefined, rawAccounts)
  const now = Date.now()
  const blockMap = wbRouteActiveBlocks(routingState, rawAccounts, now)
  const accounts = rawAccounts.map((a) => {
    const opt = prefs.routing && prefs.routing.accounts ? prefs.routing.accounts[a.id] : null
    return Object.assign(wbPublicAccount(a, rawAccounts), {
      routingEnabled: wbRouteAccountEnabled(prefs.routing, a.id),
      chatAvailable: wbAccountChatAvailable(a, prefs.routing, blockMap[a.id] || []),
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
  const usable = accounts.filter((a) => wbCanAuthorize(a) && !a.enterpriseId)
  if (!usable.length) return '没有可签到的 WorkBuddy 账号（或在查找条件下不存在）。'
  if (!wbTryJobLock()) return '已有任务正在运行，请稍后再试'
  try {
    const lines = []
    for (let i = 0; i < usable.length; i++) {
      const account = usable[i]
      try {
        const fresh = await wbLoadAccount(account.id)
        if (!wbSameLogin(fresh, account) || !wbCanAuthorize(fresh) || fresh.enterpriseId) throw wbErr('账号已移除或不可用，未执行')
        const rec = await wbCheckin(fresh)
        // Refresh the balance, streak and check-in card right away, persisted with the account.
        await wbRefreshAfterAction(fresh)
        lines.push('- ' + wbDisplayName(account, accounts) + '：' + wbCheckinLabel(rec))
      } catch (e) {
        await wbNoteAccountError(account, e)
        lines.push('- ' + wbDisplayName(account, accounts) + '：签到失败：' + wbScrubText(e.said || e.message, account))
      }
      if (i < usable.length - 1) await wbWaitAccountGap('checkin')
    }
    await wbUpdateStatus()
    return lines.join('\n')
  } finally { wbReleaseJobLock() }
}

exports.status = async () => {
  const snap = await wbBuildSnapshot()
  const lines = []
  lines.push('WorkBuddy 账号：' + snap.accounts.length + ' 个，可用 ' + snap.accounts.filter(wbPublicChatAvailable).length + ' 个')
  if (snap.job) lines.push('最近任务：' + (snap.job.message || snap.job.state) + '（' + snap.job.progress.done + '/' + snap.job.progress.total + '，' + snap.job.state + '）')
  else lines.push('最近任务：无')
  lines.push(
    '定时：' +
      (snap.settings.autoCheckin
        ? '每日签到 ' + (snap.settings.checkinTimes.join('、') || '未设置') + (snap.schedule.nextCheckin ? '（下次 ' + wbDay(snap.schedule.nextCheckin.at) + ' ' + snap.schedule.nextCheckin.clock + '）' : '')
        : '签到关闭'),
  )
  for (const id of WB_SITE_IDS) {
    const p = snap.providers[id]
    const stateText = !p.enabled
      ? '未启用'
      : !p.registered
        ? '未注入' + (p.needsRelayOrigin ? '（在 WorkBuddy 插件页的「设置」里点一次「保存」即可，地址已填好：' + (snap.relay ? snap.relay.origin : '') + '）' : p.lastError ? '：' + p.lastError : '')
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
    lines.push(a.name + ' · ' + wbLastChatText(a.lastChat))
    if (wbAccountAuthLabel(a)) lines.push(a.name + '：' + wbAccountAuthLabel(a) + (a.expiredReason ? ' · ' + a.expiredReason : ''))
    if (a.routingAutoDisabled) lines.push('路由自动停用 ' + a.name + '：登录已被 WorkBuddy 吊销，重新登录后自动恢复')
    else if (a.routingBlocks && a.routingBlocks.length) lines.push('路由冷却 ' + a.name + '：' + wbRouteBlocksText(a.routingBlocks, snap.now))
  }
  if (snap.forward && snap.forward.running) lines.push('本机转发监听中（' + snap.forward.address + '），已累计转发 ' + snap.forward.stats.started + ' 次')
  if (snap.access && snap.access.enabled && snap.access.lanIp) {
    const fixed = snap.access.reverse && snap.access.reverse.active ? '；固定地址 http://' + snap.access.lanIp + ':' + (snap.access.reverse.port || snap.access.port) + '/health' : ''
    lines.push('局域网访问开启：本机局域网 IP ' + snap.access.lanIp + (snap.access.lanIpSource === 'native' ? '（自动读取）' : '（手动填写）') + '，仅提供健康检查' + fixed)
  }
  return lines.join('\n')
}

// ---- boot --------------------------------------------------------------------

wbListenerKey().then(() => wbStoreSet('boot-version', WB_VERSION)).catch(() => console.error('listener settings unavailable'))
wbBootJobPending = wbBootJob().catch((e) => console.error('boot job: ' + (e && e.message))).finally(() => { wbBootJobPending = null })
// Browser authorization and the loopback listener work independently of the
// optional companion. Register providers after Kettu assigns the listener URL.
wbEnsureAccessKey().catch(() => console.error('access key unavailable'))
wbForwardStart()
  .then(() => wbEnsureProviders(true).then(() => wbMcpEnsureRegistered()))
  .catch((e) => {
    console.error('boot forwarder: ' + (e && e.message))
    return wbEnsureProviders(false)
  })
  .then(() => wbReverseSync())
  .catch((e) => console.error('native sync: ' + (e && e.message)))
