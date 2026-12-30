// kettu-workbuddy — wiring: views, actions, events, agent tools and boot.

'use strict'

// ---- views and actions -------------------------------------------------------

function wbOverviewData(snap, locale) {
  const en = !/^zh/i.test(locale)
  const t = (english, chinese) => en ? english : chinese
  const rows = snap.accounts.map(a => {
    const ready = wbCodeBuddyReady(snap, a)
    const state = !snap.codebuddy.available ? t('CLI unavailable', '本机 CLI 不可用')
      : a.codebuddy.status === 'pending' ? t('Signing in', '登录中')
      : !a.codebuddy.enabled ? t('Sign in required', '待登录')
      : ready ? t('Enabled', '已启用') : t('Routing off', '路由已停用')
    return {
      id: 'acc:' + a.id, title: a.name,
      subtitle: wbStatusCooldownText(a, snap.now, en) || (a.intl || a.enterprise || a.isKey ? t('History only', '仅保留历史') : 'CodeBuddy'),
      badges: [{ text: state, tone: ready ? 'success' : 'warning' }],
    }
  })
  return { rows, empty: { title: t('No CodeBuddy accounts', '还没有 CodeBuddy 账号'),
    description: t('Open CodeBuddy in the sidebar to sign in', '在左侧栏打开 CodeBuddy 面板登录') }, refreshSeconds: 30 }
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
  const forward = snap.forward || {}
  const running = !!forward.running
  const relayOrigin = (snap.relay && snap.relay.origin) || ('http://127.0.0.1:' + WB_RELAY_DEFAULT_PORT)
  const accounts = Array.isArray(snap.accounts) ? snap.accounts : []
  const usable = accounts.filter(a => wbCodeBuddyReady(snap, a) && !a.routingBlocks?.some(b => !b.model) &&
    !(Number.isFinite(a.credits?.total) && a.credits.total < WB_BALANCE_RESERVE)).length
  const cooldownLines = []
  for (const a of accounts) {
    const text = wbStatusCooldownText(a, now, en)
    if (text) cooldownLines.push((a.name || a.id) + (en ? ': ' : '：') + text)
  }
  const fields = [
    { label: t('Relay status', '本机转发状态'), value: running ? t('Running', '运行中') : t('Stopped', '已停止') },
    { label: t('Relay address', '转发地址'), value: relayOrigin, mono: true },
    { label: t('Accounts', '账号总数'), value: String(accounts.length) },
    { label: t('Usable accounts', '可用账号'), value: String(usable) },
    { label: 'CodeBuddy CLI', value: !snap.codebuddy?.available ? t('Unavailable', '不可用') : snap.codebuddy.pending ? t('Signing in', '登录中') : t('Installed', '已安装') },
    { label: t('Model provider', '模型供应商'), value: wbStatusProviderText(snap, 'workbuddy', t, en) },
    { label: t('Calls today', '今日调用'), value: String(snap.usage?.callsTotal || 0) },
    { label: t('Tokens today', '今日 Tokens'), value: String(snap.usage?.tokensTotal || 0) },
  ]
  if (cooldownLines.length) fields.push({ label: t('Routing cooldown', '路由冷却'), value: cooldownLines.join(en ? '\n' : '；') })
  fields.push({ label: t('Plugin version', '插件版本'), value: String(snap.version || WB_VERSION), mono: true })
  return {
    title: 'CodeBuddy',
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
  if (view === 'overview') return wbOverviewData(await wbBuildSnapshot(), await wbResolveViewLocale(req.locale))
  if (view === 'live-usage-overview') return wbSidebarUsageFallback()
  if (view === 'status') {
    const locale = await wbResolveViewLocale(req && req.locale)
    return wbBuildStatusView(await wbBuildSnapshot(), locale)
  }
})

kettu.on('action.run', ({ action }) => {
  if (action === 'open') return { open: { view: 'panel' } }
})

// ---- statusbar.item slot: enabled accounts and today's usage -------

const WB_STATUS_SLOT_ID = 'credits-summary'
const WB_STATUS_SLOT_REFRESH_SECONDS = 60
const WB_STATUS_SLOT_MAX_VALUE = 24
// Kettu clips `.k-slot-line__text` at 130px; CJK / emoji count as 2 units, other characters 1.
const WB_STATUS_SLOT_MAX_TEXT_WIDTH = 18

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

// Only read local grant summaries and today's ledger. Never launch a CLI process here.
async function wbStatusSlotItem(request) {
  if (!request || request.slot !== 'statusbar.item' || request.id !== WB_STATUS_SLOT_ID) return undefined
  let en = false
  try {
    en = /^en/i.test(String(request.locale || 'zh-CN'))
    const prefs = await wbLoadPrefs()
    if (prefs.statusbarPin === false) return null
    const [accounts, credit, grants] = await Promise.all([wbListAccounts(), wbCreditTodayLight(), wbCliGrants()])
    if (!accounts.length) return null
    const enabled = accounts.filter(a => wbCodeBuddyStatus(a, grants, accounts).enabled && wbCliRouteEnabled(prefs.routing, a.id)).length
    const left = enabled + '/' + accounts.length
    const used = String(Math.round((Number(credit && credit.total) || 0) * 100) / 100)
    const textLabel = en ? 'enabled ' : '已启用 '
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
      badges: [{ text: a.codebuddy.enabled ? '已登录' : '待登录', tone: a.expired ? 'danger' : 'success' }],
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
  return { rows: rows, empty: { title: '暂无实时用量', description: '打开 CodeBuddy 实时用量面板查看' }, refreshSeconds: 15 }
}

kettu.on('ui.message', async ({ view, message, frame }) => {
  try {
    await wbHandleUiMessage(message, frame)
  } catch (e) {
    const text = wbScrubText(e && e.message ? e.message : String(e), null)
    try {
      await kettu.call('ui.postMessage', { type: 'error', message: text, ...(message && Number.isSafeInteger(message.requestId) ? { requestId: message.requestId } : {}) }, frame !== undefined && frame !== null ? { frame: frame } : { view: view || 'panel' })
    } catch (err) {
      console.error('ui.postMessage failed: ' + (err && err.message))
    }
  }
})

kettu.on('background.wake', async () => {
  try {
    await wbTick()
  } catch (e) {
    console.error('Local relay maintenance failed')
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
    if (key === 'relay_origin' || !key) await wbForwardStart()
    await wbEnsureProviders(key === 'relay_origin' || !key)
    await wbUpdateStatus()
  } catch (e) {
    console.error('Provider settings sync failed')
  }
})

// Expose the pure native helpers to the offline test harness (it tests wbNativeRequest
// timeouts and the fixed-address source restore directly). No effect inside Kettu.
if (typeof __wbTestHooks === 'object' && __wbTestHooks) {
  __wbTestHooks.wbNativeRequest = wbNativeRequest
  __wbTestHooks.wbReverseRealFrom = wbReverseRealFrom
  __wbTestHooks.wbNative = wbNative
}

// ---- tools for agents --------------------------------------------------------

function wbToolAccountsText(snap) {
  if (!snap.accounts.length) return '请在 Kettu 左侧栏打开 CodeBuddy 登录。'
  return snap.accounts.map(a => {
    const state = !snap.codebuddy.available ? '本机 CLI 不可用' : a.codebuddy.status === 'pending' ? '登录中'
      : !a.codebuddy.enabled ? '待登录' : a.routingEnabled ? '已登录并启用' : '已登录，路由已停用'
    const note = wbStatusCooldownText(a, snap.now, false)
    return '- ' + a.name + ' · ' + a.id + ' · ' + state + (note ? ' · ' + note : '')
  }).join('\n')
}

exports.accounts = async () => wbToolAccountsText(await wbBuildSnapshot())
exports.status = async () => {
  const snap = await wbBuildSnapshot()
  const view = wbBuildStatusView(snap, 'zh-CN')
  return ['CodeBuddy · ' + view.subtitle, ...view.fields.map(field => field.label + ' ' + field.value)].join('\n')
}

// Register every handler synchronously before starting the companion. Only the
// listener's original name and port keep previously issued local URLs valid.
async function wbBoot() {
  try {
    await wbListenerKey()
    await wbStoreSet('boot-version', WB_VERSION)
  } catch (e) { console.error('Listener identifier unavailable') }
  try { await wbEnsureAccessKey() } catch (e) { console.error('Relay key unavailable') }
  try { await wbNativeStart() } catch (e) { console.error('CodeBuddy companion unavailable') }
  try { await wbForwardStart() } catch (e) { console.error('Local relay unavailable') }
  await wbNativeTick()
  await wbEnsureProviders(true)
  await wbUpdateStatus()
}
wbBoot().catch(() => console.error('CodeBuddy startup failed'))
