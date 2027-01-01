// kettu-workbuddy — session side panel: "WorkBuddy live usage".
// A narrow companion to the full WorkBuddy panel (panel.js), built for the session's
// side panel (about 300–420 px wide): today's credits with an hourly bar chart,
// KPI cards, a model / account breakdown (donut + bars) and a live request stream
// with status filters, auto-following the newest request. It speaks the same
// ui.message protocol as the panel via `usage.poll` (src/70-panel.js) and hears the
// same live broadcasts. All text is inserted with textContent; the page builds every
// node from DOM APIs and never assigns HTML markup from data or code.

const STR = {
  zh: {
    title: 'WorkBuddy 实时用量',
    headlineNone: '未添加账号',
    headlineReady: '{alive}/{total} 个账号已启用路由',
    headlineIdle: '转发未启动',
    headlineConnecting: '正在连接…',
    live: '实时',
    idle: '空闲',
    connecting: '连接中',
    refresh: '刷新',
    loadFailed: '无法读取实时用量：{reason}',
    retry: '重试',
    usedToday: '今日已用积分',
    unit: '积分',
    usedCount: '{n} 条计费记录',
    usedEst: '含估算 {n}',
    usedNone: '今日还没有完成的转发',
    liveNow: '{n} 个进行中',
    liveIdle: '暂无进行中',
    hourlyTitle: '按小时',
    hourlyNote: '今日 {n} 次调用',
    hourTipCredits: '{h}:00 · {calls} 次请求 · {value} 积分',
    hourTipTokens: '{h}:00 · {calls} 次请求 · {value} tok',
    hourTipCalls: '{h}:00 · {calls} 次请求',
    cardCalls: '今日调用',
    cardCallsSub: '成功 {ok} · 失败 {fail}',
    cardTokens: 'Token 汇总',
    statTokensSub: '↑{prompt} ↓{completion}',
    cardTokenCache: '缓存 {n}',
    cardAccounts: '账号',
    cardAccountsSub: '已启用路由 {n}',
    cardAccountsSubOff: '手动停用 {n}',
    cardAccountsSubBlocked: '凭据过期 {n}',
    relayOn: '转发 :{port}',
    relayOff: '转发未启动',
    viewModels: '模型',
    viewAccounts: '账号',
    secUsage: '用量分布',
    secUsageNote: '最近 {n} 条',
    usageEmpty: '最近没有成功的转发记录',
    usageEmptyDesc: '向 WorkBuddy 模型发送对话后，这里会显示模型与账号的用量分布。',
    usageTokensOnly: '按 Tokens 排序（积分未返回）',
    rankAccountsNote: '成功 / 失败 按调用次数占比',
    donutCredits: '积分',
    donutTokens: 'tok',
    donutCalls: '次',
    otherModels: '其他 {n} 个模型',
    accountOk: '成功 {n}',
    accountFail: '失败 {n}',
    creditsUnit: '{n} 积分',
    tokensUnit: '{n} tok',
    callsUnit: '{n} 次',
    secStream: '最近请求',
    secStreamNote: '自动跟随最新',
    streamEmpty: '还没有请求记录',
    streamEmptyDesc: '向 WorkBuddy 模型发送对话后，这里会实时显示每条转发。',
    streamMore: '显示最近 {shown} / {total} 条（完整记录在左侧 WorkBuddy 面板的「实时」页）',
    streamMoreShort: '仅显示最近 {shown} / {total} 条',
    filterAll: '全部',
    filterDone: '成功',
    filterFailed: '失败',
    filterRunning: '进行中',
    filterLimited: '限流',
    filterEmpty: '没有符合条件的请求',
    noCredits: '—',
    est: '估',
    creditSourceUpstream: '上游返回',
    creditSourceDelta: '余额差估算',
    stateRunning: '进行中',
    stateDone: '成功',
    stateFailed: '失败',
    stateLimited: '限流',
    stateExpired: '授权未通过',
    siteCn: '国内版',
    siteIntl: '国际版',
    statusCredits: '{n} 积分',
    creditShort: '{n} 积分',
    tokensMeta: '↑{prompt} ↓{completion}',
    tokensTotalMeta: '{n} tok',
    footUpdated: '更新于 {time}',
    footNever: '尚未更新',
    footAuto: '每 2.5 秒自动刷新',
    footVersion: 'v{version}',
    footVersionUnknown: 'v…',
    durationMs: '{n} ms',
    durationSec: '{n} s',
    limitLabel: '保留条数',
    limitNote: '这个窄栏最多读取最近多少条请求记录（50–2000，默认 200）；保存在插件偏好里，与完整面板实时页共用。',
    limitUnit: '条',
    limitBad: '请输入 50–2000',
  },
  en: {
    title: 'WorkBuddy Live Usage',
    headlineNone: 'No account yet',
    headlineReady: '{alive}/{total} enabled for routing',
    headlineIdle: 'Relay not running',
    headlineConnecting: 'Connecting…',
    live: 'Live',
    idle: 'Idle',
    connecting: 'Connecting',
    refresh: 'Refresh',
    loadFailed: 'Could not read live usage: {reason}',
    retry: 'Retry',
    usedToday: 'Credits used today',
    unit: 'credits',
    usedCount: '{n} usage charges',
    usedEst: 'incl. est. {n}',
    usedNone: 'No completed relay yet today',
    liveNow: '{n} running',
    liveIdle: 'Nothing running',
    hourlyTitle: 'Hourly',
    hourlyNote: '{n} calls today',
    hourTipCredits: '{h}:00 · {calls} calls · {value} credits',
    hourTipTokens: '{h}:00 · {calls} calls · {value} tok',
    hourTipCalls: '{h}:00 · {calls} calls',
    cardCalls: 'Calls today',
    cardCallsSub: '{ok} ok · {fail} failed',
    cardTokens: 'Tokens total',
    statTokensSub: '↑{prompt} ↓{completion}',
    cardTokenCache: 'cache {n}',
    cardAccounts: 'Accounts',
    cardAccountsSub: '{n} enabled for routing',
    cardAccountsSubOff: '{n} manually off',
    cardAccountsSubBlocked: '{n} expired',
    relayOn: 'Relay :{port}',
    relayOff: 'Relay off',
    viewModels: 'Models',
    viewAccounts: 'Accounts',
    secUsage: 'Usage breakdown',
    secUsageNote: 'last {n}',
    usageEmpty: 'No successful relays recently',
    usageEmptyDesc: 'Send a chat to a WorkBuddy model to see the model and account breakdown here.',
    usageTokensOnly: 'Sorted by tokens (credits not returned)',
    rankAccountsNote: 'ok / failed by call count',
    donutCredits: 'credits',
    donutTokens: 'tok',
    donutCalls: 'calls',
    otherModels: '{n} more models',
    accountOk: '{n} ok',
    accountFail: '{n} failed',
    creditsUnit: '{n} credits',
    tokensUnit: '{n} tok',
    callsUnit: '{n} calls',
    secStream: 'Recent requests',
    secStreamNote: 'following latest',
    streamEmpty: 'No requests yet',
    streamEmptyDesc: 'Send a chat to a WorkBuddy model and each relay shows up here live.',
    streamMore: 'Showing latest {shown} of {total} (full history in the WorkBuddy panel Live tab)',
    streamMoreShort: 'Latest {shown} of {total} shown',
    filterAll: 'All',
    filterDone: 'Done',
    filterFailed: 'Failed',
    filterRunning: 'Running',
    filterLimited: 'Limited',
    filterEmpty: 'No requests match this filter',
    noCredits: '—',
    est: 'est',
    creditSourceUpstream: 'from upstream',
    creditSourceDelta: 'balance estimate',
    stateRunning: 'Running',
    stateDone: 'Done',
    stateFailed: 'Failed',
    stateLimited: 'Limited',
    stateExpired: 'Authorization failed',
    siteCn: 'China',
    siteIntl: 'International',
    statusCredits: '{n} credits',
    creditShort: '{n} cr',
    tokensMeta: '↑{prompt} ↓{completion}',
    tokensTotalMeta: '{n} tok',
    footUpdated: 'Updated {time}',
    footNever: 'Not updated yet',
    footAuto: 'Auto refresh every 2.5 s',
    footVersion: 'v{version}',
    footVersionUnknown: 'v…',
    durationMs: '{n} ms',
    durationSec: '{n} s',
    limitLabel: 'Rows to keep',
    limitNote: 'How many recent request records this pane reads (50–2000, default 200); saved in plugin preferences.',
    limitUnit: 'rows',
    limitBad: 'Pick 50–2000',
  },
}

// Static SVG shapes only; built with createElementNS from this fixed table.
const ICONS = {
  refresh: [['path', { d: 'M20 11a8 8 0 1 0-2.3 6.7' }], ['path', { d: 'M20 5v6h-6' }]],
  activity: [['path', { d: 'M3 12h4l3-8 4 16 3-8h4' }]],
  empty: [['path', { d: 'M3 12h4l3-8 4 16 3-8h4' }]],
  alert: [['path', { d: 'M12 3.5 2.5 20h19L12 3.5Z' }], ['path', { d: 'M12 10v4.5' }], ['path', { d: 'M12 17.2v.3' }]],
}

// Same whale mark as panel.html (static path data).
const WHALE_PATH =
  'M18.777 1.647c.28-.02.536.114.972.51 1.018.926 2.437 2.828 3.318 4.452l.34.631.482.24.11.06v3.638a5.206 5.206 0 00-5.32-1.23c-.491.166-1.021.471-2.08 1.082l-6.09 3.516c-1.057.61-1.586.916-1.975 1.259a5.208 5.208 0 00-1.493 5.572c.165.49.471 1.02 1.082 2.08l.315.543h-3.26c-.685 0-1.34-.135-1.939-.377-.169-.956-.009-1.789.469-2.335.158-.18.164-.189.13-.493a11.846 11.846 0 01-.057-1.711l.02-.444-.667-1.18C2.1 15.622 1.445 14.078 1.192 12.9c-.133-.647-.125-.934.04-1.146.1-.128.427-.261.822-.334.994-.175 3.162-.017 5.575.41l.25.043.551-.487c.915-.81 1.522-1.264 2.641-1.962 1.167-.73 2.484-1.331 3.967-1.807l.476-.152.261-.688c.937-2.471 1.896-4.293 2.58-4.9.235-.21.25-.22.422-.23z'
const WHALE_FIN =
  'M12.139 18.2a1.203 1.203 0 011.642.44l1.296 2.243a1.204 1.204 0 01-2.083 1.203l-1.296-2.243a1.203 1.203 0 01.44-1.644zM18.629 14.452a1.203 1.203 0 011.642.44l1.295 2.244a1.203 1.203 0 11-2.083 1.203l-1.295-2.243a1.203 1.203 0 01.44-1.644z'

// Data palette shared with panel.css: blue / purple / teal / orange / pink / yellow.
const PALETTE = [
  'var(--wb-c-blue)',
  'var(--wb-c-purple)',
  'var(--wb-c-teal)',
  'var(--wb-c-orange)',
  'var(--wb-c-pink)',
  'var(--wb-c-yellow)',
]
const FILTERS = [
  ['all', 'filterAll'],
  ['done', 'filterDone'],
  ['failed', 'filterFailed'],
  ['running', 'filterRunning'],
  ['limited', 'filterLimited'],
]
const ORDER = ['head', 'banner', 'hero', 'limit', 'kpis', 'usage', 'stream', 'foot']

const state = {
  data: null,
  error: '',
  loading: true,
  pollInFlight: false,
  spinning: false,
  rankBy: 'model', // 'model' | 'account'
  limitSaving: false,
  filter: 'all',
  now: Date.now(),
  timer: null,
  pendingRefresh: false,
  burstTimer: null,
  dirtyDom: false,
  localeDirty: false,
  themeDirty: false,
}

const LU_POLL_MS = 2500
const LU_BURST_MS = 120

// Section-level mounts: each part only rebuilds when its signature changes, so the
// 2.5 s poll never rebuilds (or flickers) unchanged cards and keeps hover intact.
const view = { app: null, mounts: {} }

const lang = () => ((kettu.locale || 'zh-CN').toLowerCase().indexOf('zh') === 0 ? 'zh' : 'en')

function t(key, vars) {
  let text = STR[lang()][key] !== undefined ? STR[lang()][key] : STR.zh[key] !== undefined ? STR.zh[key] : key
  if (vars) for (const k of Object.keys(vars)) text = text.split('{' + k + '}').join(String(vars[k]))
  return text
}

function el(tag, attrs) {
  const node = document.createElement(tag)
  if (attrs) {
    for (const key of Object.keys(attrs)) {
      const value = attrs[key]
      if (value === undefined || value === null || value === false) continue
      if (key === 'class') node.className = value
      else if (key === 'text') node.textContent = value
      else if (key === 'on') {
        for (const ev of Object.keys(value)) node.addEventListener(ev, value[ev])
      } else if (key === 'disabled') node.disabled = !!value
      else node.setAttribute(key, value === true ? '' : String(value))
    }
  }
  for (let i = 2; i < arguments.length; i++) {
    const child = arguments[i]
    if (child === undefined || child === null || child === false) continue
    if (Array.isArray(child)) node.append.apply(node, child.filter(Boolean))
    else node.append(child)
  }
  return node
}

function svg(tag, attrs) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag)
  if (attrs) for (const key of Object.keys(attrs)) node.setAttribute(key, String(attrs[key]))
  return node
}

function iconEl(name, size) {
  const px = size || 14
  const root = svg('svg', { viewBox: '0 0 24 24', width: px, height: px, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.9, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })
  for (const [tag, attrs] of ICONS[name] || []) root.append(svg(tag, attrs))
  return root
}

function whaleEl() {
  const root = svg('svg', { viewBox: '0 0 24 24', width: 20, height: 20, fill: 'currentColor', 'fill-rule': 'evenodd', 'aria-hidden': 'true' })
  root.append(svg('path', { d: WHALE_PATH }), svg('path', { d: WHALE_FIN }))
  return root
}

// ---- theme mode --------------------------------------------------------------
// The design palette has its own light / dark layers (see live-usage.css). Kettu
// exposes the active mode on kettu.theme; data-theme and the host --bg-app token are
// fallbacks so the page still picks the right layer set in a plain preview.

function applyTheme() {
  let mode = ''
  const theme = typeof kettu !== 'undefined' && kettu ? kettu.theme : null
  if (theme && (theme.mode === 'dark' || theme.mode === 'light')) mode = theme.mode
  if (!mode) {
    const attr = document.documentElement.getAttribute('data-theme')
    if (attr === 'dark' || attr === 'light') mode = attr
  }
  if (!mode) {
    try {
      const raw = String(getComputedStyle(document.documentElement).getPropertyValue('--bg-app') || '').trim().toLowerCase()
      const m = /^#([0-9a-f]{6})$/.exec(raw)
      if (m) {
        const n = parseInt(m[1], 16)
        const luma = (((n >> 16) & 255) * 0.2126 + ((n >> 8) & 255) * 0.7152 + (n & 255) * 0.0722) / 255
        mode = luma < 0.45 ? 'dark' : 'light'
      } else if (/^rgb\(/.test(raw)) {
        const parts = raw.replace(/[^0-9.,]/g, '').split(',')
        const luma = (Number(parts[0]) * 0.2126 + Number(parts[1]) * 0.7152 + Number(parts[2]) * 0.0722) / 255
        if (Number.isFinite(luma)) mode = luma < 0.45 ? 'dark' : 'light'
      }
    } catch (e) {}
  }
  if (!mode) mode = typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  if (document.documentElement.getAttribute('data-wb-theme') !== mode) document.documentElement.setAttribute('data-wb-theme', mode)
}

// ---- formatting --------------------------------------------------------------

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)

function pad2(n) {
  return (n < 10 ? '0' : '') + n
}

function clockOf(ms) {
  if (!ms) return '—'
  const d = new Date(ms)
  return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds())
}

// Short number: 1234 → 1.2K, 1234567 → 1.2M. Tabular, two decimals max.
function shortNum(n) {
  const v = num(n)
  if (v === null) return '—'
  if (v >= 1e6) return Math.round(v / 1e4) / 100 + 'M'
  if (v >= 1e4) return Math.round(v / 100) / 10 + 'K'
  if (v >= 1000) return Math.round(v / 100) / 10 + 'K'
  return String(Math.round(v))
}

function shortTokens(n) {
  const v = num(n)
  if (v === null) return '—'
  if (v >= 1e6) return Math.round(v / 1e4) / 100 + 'M'
  if (v >= 1e3) return Math.round(v / 10) / 100 + 'K'
  return String(Math.round(v))
}

function creditText(v) {
  const n = num(v)
  if (n === null) return '—'
  return String(Math.round(n * 100) / 100)
}

function durationText(ms) {
  const v = num(ms)
  if (v === null) return '—'
  if (v >= 1000) return t('durationSec', { n: (v / 1000).toFixed(v >= 10000 ? 0 : 1) })
  return t('durationMs', { n: Math.round(v) })
}

function pctText(part, whole) {
  if (!(whole > 0)) return '0%'
  const p = (part / whole) * 100
  if (p > 0 && p < 10) return (Math.round(p * 10) / 10) + '%'
  return Math.round(p) + '%'
}

function statusOf(row) {
  if (row.state === 'running') return { key: 'running', label: t('stateRunning'), cls: 'running' }
  if (row.status === 429) return { key: 'limited', label: t('stateLimited'), cls: 'limited' }
  if (row.status === 401) return { key: 'failed', label: t('stateExpired'), cls: 'expired' }
  if (row.state === 'done') return { key: 'done', label: t('stateDone'), cls: 'done' }
  return { key: 'failed', label: t('stateFailed'), cls: 'failed' }
}

function siteLabel(row) {
  if (!row.site) return ''
  return row.site === 'workbuddy-ai' ? t('siteIntl') : t('siteCn')
}

// ---- polling ----------------------------------------------------------------
// Every trigger (manual refresh, 2.5 s timer, live / snapshot broadcasts, visibility
// restore) goes through the same visibility gate: nothing is requested, rendered or
// animated while the page is hidden, an in-flight reply never leaves the gate locked,
// broadcasts visible at once coalesce into one request, and only an explicit manual
// refresh turns the refresh icon.

function isHidden() {
  return typeof document !== 'undefined' && document.hidden === true
}

function setSpinning(on) {
  const next = !!on
  if (state.spinning === next) return
  state.spinning = next
  const btn = document.querySelector('.lu-refresh')
  if (btn) btn.classList.toggle('spinning', next)
}

function poll(options) {
  const spinning = !!(options && options.spinning === true)
  if (isHidden()) {
    state.pendingRefresh = true
    return false
  }
  if (state.pollInFlight) {
    // One trailing refresh at most once the current reply settles.
    state.pendingRefresh = true
    if (spinning) setSpinning(true)
    return false
  }
  state.pendingRefresh = false
  state.pollInFlight = true
  setSpinning(spinning)
  kettu.postMessage({ type: 'usage.poll' })
  return true
}

function cancelBurst() {
  if (state.burstTimer !== null) {
    clearTimeout(state.burstTimer)
    state.burstTimer = null
  }
}

// Background pushes (live / snapshot) coalesce a burst into one silent refresh.
function scheduleRefresh() {
  if (isHidden()) {
    state.pendingRefresh = true
    cancelBurst()
    return
  }
  if (state.pollInFlight) {
    state.pendingRefresh = true
    return
  }
  if (state.burstTimer !== null) return
  state.burstTimer = setTimeout(() => {
    state.burstTimer = null
    if (isHidden()) {
      state.pendingRefresh = true
      return
    }
    poll()
  }, LU_BURST_MS)
}

function startTimer() {
  if (state.timer !== null) return
  state.timer = setInterval(() => {
    if (!isHidden()) poll()
  }, LU_POLL_MS)
}

function stopTimer() {
  if (state.timer === null) return
  clearInterval(state.timer)
  state.timer = null
}

function handleUsage(msg) {
  state.pollInFlight = false
  state.loading = false
  state.limitSaving = false
  if (isHidden()) {
    // In-flight reply while hidden: keep the state fresh without touching DOM or animations.
    if (msg && Array.isArray(msg.rows)) {
      state.data = msg
      state.error = ''
      state.now = num(msg.now) || Date.now()
    }
    state.pendingRefresh = true
    state.dirtyDom = true
    return
  }
  setSpinning(false)
  if (msg && Array.isArray(msg.rows)) {
    state.data = msg
    state.error = ''
    state.now = num(msg.now) || Date.now()
  }
  render()
  if (state.pendingRefresh) {
    // A broadcast or restore request arrived while this poll was in flight.
    state.pendingRefresh = false
    poll()
  }
}

function onBecameVisible() {
  cancelBurst()
  if (!isHidden()) {
    setSpinning(false)
    if (state.themeDirty) { state.themeDirty = false; applyTheme() }
    const localeDirty = state.localeDirty
    state.localeDirty = false
    if (localeDirty) view.mounts = {}
    if (state.dirtyDom || localeDirty) {
      state.dirtyDom = false
      if (state.data) render()
      else renderSkeleton()
    }
  }
  // Exactly one refresh on restore; pendingRefresh covers an older poll still settling.
  state.pendingRefresh = true
  poll()
}

function onVisibilityChange() {
  if (isHidden()) {
    cancelBurst()
    stopTimer()
    return
  }
  startTimer()
  onBecameVisible()
}

// ---- signatures --------------------------------------------------------------

function rowsSig(rows) {
  let s = ''
  for (const r of rows || []) s += (r.id || '') + ':' + (r.state || '') + ':' + (r.status || '') + ':' + (r.durationMs === undefined ? '' : r.durationMs) + ':' + (r.credits === undefined ? '' : r.credits) + ':' + (r.usage && r.usage.total_tokens !== undefined ? r.usage.total_tokens : '') + ':' + (r.error ? 'e' : '') + '|'
  return s
}

function listSig(list) {
  let s = ''
  for (const r of list || []) s += (r.model || r.account || '') + ',' + r.calls + ',' + r.credits + ',' + r.tokens + ',' + (r.ok === undefined ? '' : r.ok) + ',' + (r.failed === undefined ? '' : r.failed) + ';'
  return s
}

function hourlyOf(data) {
  const src = Array.isArray(data.hourly) ? data.hourly : []
  const list = []
  for (let hour = 0; hour < 24; hour++) {
    const b = src[hour] && typeof src[hour] === 'object' ? src[hour] : {}
    list.push({
      hour: hour,
      calls: num(b.calls) || 0,
      ok: num(b.ok) || 0,
      credits: num(b.credits) || 0,
      tokens: num(b.tokens) || 0,
    })
  }
  let credits = 0, tokens = 0, calls = 0
  for (const b of list) { credits += b.credits; tokens += b.tokens; calls += b.calls }
  return { list: list, kind: credits > 0 ? 'credits' : tokens > 0 ? 'tokens' : 'calls', total: credits > 0 ? credits : tokens > 0 ? tokens : calls }
}

function hourOfNow(data) {
  const now = num(data.now) || Date.now()
  return Math.floor((((now + 8 * 3600000) % 86400000) + 86400000) % 86400000 / 3600000)
}

// ---- rendering: header -------------------------------------------------------

function chatAvailable(a) {
  return typeof a.chatAvailable === 'boolean' ? a.chatAvailable :
    !a.expired && !a.authPaused && a.chatAuthorized !== false && a.routingEnabled !== false
}

function renderHead(data) {
  const total = data ? data.accounts.length : 0
  const alive = data ? data.accounts.filter((a) => !a.expired).length : 0
  const routable = data ? data.accounts.filter(chatAvailable).length : 0
  const running = data && data.live ? data.live.running : 0
  const forwardOn = !!(data && data.forward && data.forward.running)
  let dotCls = ''
  let text = ''
  if (!data) text = t('headlineConnecting')
  else if (!total) text = t('headlineNone')
  else text = t('headlineReady', { alive: routable, total: total })
  if (data && total && alive > 0 && routable > 0) dotCls = running ? 'live' : 'ok'
  else if (data && total) dotCls = 'warn'
  if (data && total && alive > 0 && !forwardOn) dotCls = 'bad'

  const updated = state.now ? clockOf(state.now) : t('footNever')
  const head = el('header', { class: 'lu-head' },
    el('span', { class: 'lu-mark', 'aria-hidden': 'true' }, whaleEl()),
    el('div', { class: 'lu-titles' },
      el('h1', { class: 'lu-title', text: t('title') }),
      el('div', { class: 'lu-headline' },
        el('span', { class: 'lu-dot ' + dotCls, 'aria-hidden': 'true' }),
        el('span', { class: 'lu-headline-text', text: text }),
        el('span', { class: 'lu-sep', 'aria-hidden': 'true', text: '·' }),
        el('span', { class: 'lu-updated', text: updated }),
      ),
    ),
    el('button', {
      class: 'lu-refresh' + (state.spinning ? ' spinning' : ''),
      type: 'button',
      title: t('refresh'),
      'aria-label': t('refresh'),
      on: { click: () => poll({ spinning: true }) },
    }, iconEl('refresh', 15)),
  )
  return head
}

function renderBanner() {
  if (!state.error) return null
  return el('div', { class: 'lu-banner', role: 'alert' },
    el('span', { class: 'lu-banner-icon', 'aria-hidden': 'true' }, iconEl('alert', 15)),
    el('span', { class: 'lu-banner-text', text: t('loadFailed', { reason: state.error }) }),
    el('button', { class: 'lu-banner-btn', type: 'button', text: t('retry'), on: { click: () => { state.error = ''; poll({ spinning: true }) } } }),
  )
}

// ---- rendering: hero (today's credits + hourly bars) -------------------------

function renderHero(data) {
  const credit = data.creditUsage || {}
  const live = data.live || {}
  const usedTotal = num(credit.total)
  const usedEst = num(credit.estimated) || 0
  const usedCount = num(credit.count) || 0
  const running = num(live.running) || 0
  const hourly = hourlyOf(data)
  const nowHour = hourOfNow(data)
  const max = hourly.list.reduce((m, b) => Math.max(m, hourly.kind === 'credits' ? b.credits : hourly.kind === 'tokens' ? b.tokens : b.calls), 0)

  const cols = []
  for (const b of hourly.list) {
    const value = hourly.kind === 'credits' ? b.credits : hourly.kind === 'tokens' ? b.tokens : b.calls
    const bar = el('span', { class: 'lu-spark-bar' + (value > 0 ? '' : ' zero') })
    bar.style.height = value > 0 && max > 0 ? Math.max(8, Math.round((value / max) * 100)) + '%' : '2px'
    const tip = hourly.kind === 'credits'
      ? t('hourTipCredits', { h: pad2(b.hour), calls: b.calls, value: creditText(b.credits) })
      : hourly.kind === 'tokens'
        ? t('hourTipTokens', { h: pad2(b.hour), calls: b.calls, value: shortTokens(b.tokens) })
        : t('hourTipCalls', { h: pad2(b.hour), calls: b.calls })
    cols.push(el('span', {
      class: 'lu-spark-col' + (b.hour === nowHour ? ' now' : b.hour > nowHour ? ' future' : '') + (value > 0 ? ' has' : ''),
      title: tip,
    }, bar))
  }

  const hero = el('section', { class: 'lu-card lu-hero', 'aria-label': t('usedToday') },
    el('div', { class: 'lu-hero-top' },
      el('span', { class: 'lu-label', text: t('usedToday') }),
      el('span', { class: 'lu-chip' + (running ? ' active' : '') },
        el('span', { class: 'lu-dot ' + (running ? 'live' : 'ok'), 'aria-hidden': 'true' }),
        el('span', { text: running ? t('liveNow', { n: running }) : t('liveIdle') }),
      ),
    ),
    el('div', { class: 'lu-hero-value-row' },
      el('span', { class: 'lu-hero-value', text: usedTotal === null ? '—' : creditText(usedTotal) }),
      el('span', { class: 'lu-hero-unit', text: t('unit') }),
      el('span', { class: 'lu-hero-date', text: data.day || '' }),
    ),
    el('div', { class: 'lu-hero-meta' },
      el('span', { text: usedCount > 0 ? t('usedCount', { n: usedCount }) : t('usedNone') }),
      usedEst > 0 ? el('span', { text: t('usedEst', { n: creditText(usedEst) }) }) : null,
    ),
    el('div', { class: 'lu-spark' },
      el('div', { class: 'lu-spark-head' },
        el('span', { class: 'lu-spark-title', text: t('hourlyTitle') }),
        el('span', { class: 'lu-spark-note', text: t('hourlyNote', { n: num(data.hourlyRows) || 0 }) }),
      ),
      el('div', { class: 'lu-spark-plot', role: 'img', 'aria-label': t('hourlyTitle') }, cols),
      el('div', { class: 'lu-spark-axis', 'aria-hidden': 'true' },
        el('span', { text: '0' }), el('span', { text: '6' }), el('span', { text: '12' }), el('span', { text: '18' }), el('span', { text: '23' }),
      ),
    ),
  )
  return hero
}

// ---- rendering: rows-to-keep setting ----------------------------------------
// The pane shares the plugin's live keep-limit (50–2000, default 200). Changing it posts
// live.limit; the script saves the preference and replies with the trimmed rows.

function renderLimit(data) {
  const current = num(data && data.liveLimit) || 200
  const options = [100, 200, 500, 1000, 2000]
  if (options.indexOf(current) < 0) options.push(current)
  options.sort((a, b) => a - b)
  const select = el('select', { class: 'lu-limit-select', 'aria-label': t('limitLabel'), disabled: state.limitSaving, value: String(current) },
    ...options.map((n) => el('option', { value: String(n), text: String(n), selected: n === current })),
  )
  select.addEventListener('change', () => {
    const n = Number(select.value)
    if (!Number.isFinite(n) || n < 50 || n > 2000) return
    state.limitSaving = false
    kettu.postMessage({ type: 'live.limit', limit: n })
  })
  return el('section', { class: 'lu-limit', 'aria-label': t('limitLabel') },
    el('div', { class: 'lu-limit-row' },
      el('span', { class: 'lu-limit-label', text: t('limitLabel') }),
      el('span', { class: 'lu-limit-ctrl' }, select, el('span', { class: 'lu-note', text: t('limitUnit') })),
    ),
    el('p', { class: 'lu-limit-note', text: t('limitNote') }),
  )
}

// ---- rendering: KPI cards ----------------------------------------------------

function renderKpis(data) {
  const live = data.live || {}
  const tokens = live.tokens || {}
  const accounts = data.accounts || []
  const alive = accounts.filter((a) => !a.expired).length
  const blocked = accounts.length - alive
  const routable = accounts.filter(chatAvailable).length
  const idle = Math.max(0, alive - routable)
  const forward = data.forward || {}
  const ok = num(live.done) || 0
  const fail = num(live.failed) || 0
  const running = num(live.running) || 0
  const calls = num(live.calls) ?? (ok + fail + running)
  const settled = ok + fail

  const callsBar = el('span', { class: 'lu-bar', 'aria-hidden': 'true' })
  if (settled > 0) {
    if (ok > 0) { const seg = el('span', { class: 'lu-bar-seg ok' }); seg.style.width = (ok / settled) * 100 + '%'; callsBar.append(seg) }
    if (fail > 0) { const seg = el('span', { class: 'lu-bar-seg bad' }); seg.style.width = (fail / settled) * 100 + '%'; callsBar.append(seg) }
  }
  const callsSub = t('cardCallsSub', { ok: ok, fail: fail })

  const totalTok = num(tokens.total) || 0
  const promptTok = num(tokens.prompt) || 0
  const completionTok = num(tokens.completion) || 0
  const cachedTok = num(tokens.cached) || 0
  const tokBar = el('span', { class: 'lu-bar', 'aria-hidden': 'true' })
  if (totalTok > 0) {
    if (promptTok > 0) { const seg = el('span', { class: 'lu-bar-seg prompt' }); seg.style.width = (promptTok / totalTok) * 100 + '%'; tokBar.append(seg) }
    if (completionTok > 0) { const seg = el('span', { class: 'lu-bar-seg completion' }); seg.style.width = (completionTok / totalTok) * 100 + '%'; tokBar.append(seg) }
  }

  const kpis = el('div', { class: 'lu-kpis' },
    el('div', { class: 'lu-card lu-kpi' },
      el('div', { class: 'lu-kpi-head' },
        el('span', { class: 'lu-label', text: t('cardCalls') }),
        running > 0 ? el('span', { class: 'lu-mini-chip active', text: t('liveNow', { n: running }) }) : null,
      ),
      el('div', { class: 'lu-kpi-value', text: String(calls) }),
      callsBar,
      el('div', { class: 'lu-kpi-sub', text: callsSub }),
    ),
    el('div', { class: 'lu-card lu-kpi' },
      el('div', { class: 'lu-kpi-head' },
        el('span', { class: 'lu-label', text: t('cardTokens') }),
        cachedTok > 0 ? el('span', { class: 'lu-mini-chip', text: t('cardTokenCache', { n: shortTokens(cachedTok) }) }) : null,
      ),
      el('div', { class: 'lu-kpi-value', text: totalTok > 0 ? shortTokens(totalTok) : '—' }),
      tokBar,
      el('div', { class: 'lu-kpi-sub', text: t('statTokensSub', { prompt: shortTokens(promptTok), completion: shortTokens(completionTok) }) }),
    ),
  )

  const accBar = el('span', { class: 'lu-bar acc-bar', 'aria-hidden': 'true' })
  const total = accounts.length
  if (total > 0) {
    if (routable > 0) { const seg = el('span', { class: 'lu-bar-seg accent' }); seg.style.width = (routable / total) * 100 + '%'; accBar.append(seg) }
    if (idle > 0) { const seg = el('span', { class: 'lu-bar-seg idle' }); seg.style.width = (idle / total) * 100 + '%'; accBar.append(seg) }
    if (blocked > 0) { const seg = el('span', { class: 'lu-bar-seg bad' }); seg.style.width = (blocked / total) * 100 + '%'; accBar.append(seg) }
  }
  const accSub = []
  accSub.push(t('cardAccountsSub', { n: routable }))
  if (idle > 0) accSub.push(t('cardAccountsSubOff', { n: idle }))
  if (blocked > 0) accSub.push(t('cardAccountsSubBlocked', { n: blocked }))
  const relayOn = !!forward.running
  const accCard = el('div', { class: 'lu-card lu-acc' },
    el('div', { class: 'lu-acc-main' },
      el('div', { class: 'lu-acc-top' },
        el('span', { class: 'lu-label', text: t('cardAccounts') }),
        el('span', { class: 'lu-acc-value', text: alive + '/' + accounts.length }),
      ),
      accBar,
      el('div', { class: 'lu-kpi-sub', text: accSub.join(' · ') }),
    ),
    el('span', { class: 'lu-chip relay' + (relayOn ? '' : ' off') },
      el('span', { class: 'lu-dot ' + (relayOn ? 'ok' : 'bad'), 'aria-hidden': 'true' }),
      el('span', { text: relayOn ? t('relayOn', { port: forward.port || '—' }) : t('relayOff') }),
    ),
  )
  return el('div', { class: 'lu-kpis-wrap' }, kpis, accCard)
}

// ---- rendering: usage breakdown ---------------------------------------------

function renderDonut(segments, total, centerValue, centerUnit) {
  const r = 44
  const ring = svg('svg', { viewBox: '0 0 120 120', class: 'lu-donut-svg', 'aria-hidden': 'true' })
  ring.append(svg('circle', { cx: 60, cy: 60, r: r, fill: 'none', class: 'lu-donut-track', 'stroke-width': 13 }))
  const whole = segments.reduce((s, x) => s + x.value, 0)
  let offset = 0
  for (const seg of segments) {
    if (seg.value <= 0 || whole <= 0) continue
    const span = (seg.value / whole) * 100
    if (span <= 0) continue
    const gap = segments.length > 1 ? Math.min(1.2, span / 3) : 0
    ring.append(svg('circle', {
      cx: 60, cy: 60, r: r, fill: 'none',
      stroke: seg.color, 'stroke-width': 13,
      'stroke-dasharray': Math.max(0.5, span - gap) + ' ' + (100 - Math.max(0.5, span - gap)),
      'stroke-dashoffset': -offset,
      pathLength: 100,
      transform: 'rotate(-90 60 60)',
      class: 'lu-donut-seg',
    }))
    offset += span
  }
  return el('div', { class: 'lu-donut', role: 'img', 'aria-label': t('secUsage') },
    ring,
    el('div', { class: 'lu-donut-center' },
      el('strong', { text: centerValue }),
      el('span', { text: centerUnit }),
    ),
  )
}

function renderUsage(data) {
  const byModel = state.rankBy === 'model'
  const list = (byModel ? data.byModel : data.byAccount) || []
  const sw = el('div', { class: 'lu-seg', role: 'group', 'aria-label': t('secUsage') },
    el('button', { type: 'button', 'aria-pressed': String(byModel), text: t('viewModels'), on: { click: () => { if (state.rankBy !== 'model') { state.rankBy = 'model'; render() } } } }),
    el('button', { type: 'button', 'aria-pressed': String(!byModel), text: t('viewAccounts'), on: { click: () => { if (state.rankBy !== 'account') { state.rankBy = 'account'; render() } } } }),
  )
  const card = el('section', { class: 'lu-card lu-usage' },
    el('div', { class: 'lu-card-head' },
      el('div', { class: 'lu-card-title-wrap' },
        el('h2', { class: 'lu-card-title', text: t('secUsage') }),
        el('span', { class: 'lu-card-note', text: t('secUsageNote', { n: data.rows ? data.rows.length : 0 }) }),
      ),
      sw,
    ),
  )
  if (!list.length) {
    card.append(el('div', { class: 'lu-empty' },
      el('span', { class: 'lu-empty-icon', 'aria-hidden': 'true' }, iconEl('activity', 18)),
      el('strong', { text: t('usageEmpty') }),
      el('span', { text: t('usageEmptyDesc') }),
    ))
    return card
  }
  const totalCredit = list.reduce((s, r) => s + (num(r.credits) || 0), 0)
  const totalTokens = list.reduce((s, r) => s + (num(r.tokens) || 0), 0)
  const totalCalls = list.reduce((s, r) => s + (num(r.calls) || 0), 0)
  const metric = !byModel ? 'calls' : totalCredit > 0 ? 'credits' : totalTokens > 0 ? 'tokens' : 'calls'
  const metricValue = (r) => metric === 'credits' ? (num(r.credits) || 0) : metric === 'tokens' ? (num(r.tokens) || 0) : (num(r.calls) || 0)
  const totalMetric = metric === 'credits' ? totalCredit : metric === 'tokens' ? totalTokens : totalCalls
  const maxMetric = list.reduce((m, r) => Math.max(m, metricValue(r)), 0)

  if (byModel) {
    const totalShare = list.reduce((s, r) => s + metricValue(r), 0)
    const segments = list.slice(0, 6).map((r, i) => ({ value: metricValue(r), color: PALETTE[i % PALETTE.length] }))
    const rest = list.slice(6).reduce((s, r) => s + metricValue(r), 0)
    if (rest > 0) segments.push({ value: rest, color: 'var(--wb-fg-3)' })
    const centerValue = metric === 'credits' ? creditText(totalMetric) : metric === 'tokens' ? shortTokens(totalMetric) : String(totalMetric)
    const centerUnit = metric === 'credits' ? t('donutCredits') : metric === 'tokens' ? t('donutTokens') : t('donutCalls')
    const legend = el('div', { class: 'lu-donut-legend' })
    const top = list.slice(0, 3)
    top.forEach((r, i) => {
      const share = totalShare > 0 ? metricValue(r) / totalShare : 0
      legend.append(el('div', { class: 'lu-legend-row', title: r.model || '' },
        el('span', { class: 'lu-rank-dot', 'aria-hidden': 'true', style: 'background:' + PALETTE[i % PALETTE.length] }),
        el('span', { class: 'lu-legend-name', text: r.model || '—' }),
        el('b', { class: 'lu-legend-pct', text: pctText(share, 1) }),
      ))
    })
    if (list.length > top.length) {
      const restShare = list.slice(top.length).reduce((s, r) => s + metricValue(r), 0) / (totalShare || 1)
      legend.append(el('div', { class: 'lu-legend-row muted' },
        el('span', { class: 'lu-rank-dot', 'aria-hidden': 'true' }),
        el('span', { class: 'lu-legend-name', text: t('otherModels', { n: list.length - top.length }) }),
        el('b', { class: 'lu-legend-pct', text: pctText(restShare, 1) }),
      ))
    }
    card.append(el('div', { class: 'lu-donut-row' }, renderDonut(segments, totalShare, centerValue, centerUnit), legend))
  }

  const ranks = el('div', { class: 'lu-ranks' })
  list.forEach((r, i) => {
    if (byModel) {
      const name = r.model || '—'
      const value = metricValue(r)
      const share = totalMetric > 0 ? value / totalMetric : 0
      const color = i < 6 ? PALETTE[i % PALETTE.length] : 'var(--wb-fg-3)'
      const shareText = pctText(share, 1)
      const trackFill = el('span', { class: 'lu-rank-fill' })
      trackFill.style.width = maxMetric > 0 ? Math.max(2, Math.round((value / maxMetric) * 100)) + '%' : '0%'
      trackFill.style.background = color
      const nums = []
      if (num(r.credits) !== null && num(r.credits) > 0) nums.push(el('b', { text: t('creditsUnit', { n: creditText(r.credits) }) }))
      if (num(r.tokens) !== null && num(r.tokens) > 0) nums.push(el('span', { text: t('tokensUnit', { n: shortTokens(r.tokens) }) }))
      nums.push(el('span', { text: t('callsUnit', { n: r.calls }) }))
      ranks.append(el('div', { class: 'lu-rank-row', title: name },
        el('span', { class: 'lu-rank-dot', 'aria-hidden': 'true', style: 'background:' + color }),
        el('div', { class: 'lu-rank-main' },
          el('div', { class: 'lu-rank-top' },
            el('span', { class: 'lu-rank-name', text: name }),
            el('span', { class: 'lu-rank-share', text: shareText }),
          ),
          el('span', { class: 'lu-rank-track', 'aria-hidden': 'true' }, trackFill),
        ),
        el('div', { class: 'lu-rank-nums' }, nums),
      ))
    } else {
      const name = r.account || '—'
      const calls = Math.max(0, num(r.calls) || 0)
      const okN = Math.max(0, num(r.ok) || 0)
      const failN = Math.max(0, num(r.failed) || 0)
      const restN = Math.max(0, calls - okN - failN)
      const track = el('span', { class: 'lu-rank-track split', 'aria-hidden': 'true' })
      if (calls > 0) {
        if (okN > 0) { const s = el('span', { class: 'lu-rank-seg ok' }); s.style.width = (okN / calls) * 100 + '%'; track.append(s) }
        if (failN > 0) { const s = el('span', { class: 'lu-rank-seg bad' }); s.style.width = (failN / calls) * 100 + '%'; track.append(s) }
        if (restN > 0) { const s = el('span', { class: 'lu-rank-seg idle' }); s.style.width = (restN / calls) * 100 + '%'; track.append(s) }
      }
      const nums = []
      if (num(r.credits) !== null && num(r.credits) > 0) nums.push(el('b', { text: t('creditsUnit', { n: creditText(r.credits) }) }))
      if (num(r.tokens) !== null && num(r.tokens) > 0) nums.push(el('span', { text: t('tokensUnit', { n: shortTokens(r.tokens) }) }))
      const callBits = [okN > 0 ? t('accountOk', { n: okN }) : '', failN > 0 ? t('accountFail', { n: failN }) : '', calls > 0 && !okN && !failN ? t('callsUnit', { n: calls }) : ''].filter(Boolean)
      nums.push(el('span', { text: callBits.join(' · ') || t('callsUnit', { n: calls }) }))
      ranks.append(el('div', { class: 'lu-rank-row', title: name },
        el('span', { class: 'lu-rank-dot', 'aria-hidden': 'true', style: 'background:' + PALETTE[i % PALETTE.length] }),
        el('div', { class: 'lu-rank-main' },
          el('div', { class: 'lu-rank-top' },
            el('span', { class: 'lu-rank-name', text: name }),
            el('span', { class: 'lu-rank-share', text: t('callsUnit', { n: calls }) }),
          ),
          track,
        ),
        el('div', { class: 'lu-rank-nums' }, nums),
      ))
    }
  })
  card.append(ranks)
  if (!byModel) card.append(el('p', { class: 'lu-note', text: t('rankAccountsNote') }))
  if (byModel && metric !== 'credits' && totalCredit <= 0) card.append(el('p', { class: 'lu-note', text: t('usageTokensOnly') }))
  return card
}

// ---- rendering: live request stream ------------------------------------------

function requestRow(row) {
  const status = statusOf(row)
  const usage = row.usage || {}
  const prompt = num(usage.prompt_tokens)
  const completion = num(usage.completion_tokens)
  const total = num(usage.total_tokens) !== null ? usage.total_tokens : prompt !== null || completion !== null ? (prompt || 0) + (completion || 0) : null
  const hasCredits = num(row.credits) !== null
  const errorText = String(row.error || '').trim()

  const tokensText = prompt !== null || completion !== null ? t('tokensMeta', { prompt: prompt === null ? '—' : shortTokens(prompt), completion: completion === null ? '—' : shortTokens(completion) }) : total !== null ? t('tokensTotalMeta', { n: shortTokens(total) }) : ''
  const metaBits = []
  if (row.accountName) metaBits.push(el('span', { class: 'lu-req-account', text: row.accountName, title: row.accountName }))
  const site = siteLabel(row)
  if (site) metaBits.push(el('span', { class: 'lu-req-bit', text: site }))
  if (num(row.durationMs) !== null) metaBits.push(el('span', { class: 'lu-req-bit', text: durationText(row.durationMs) }))
  const statusText = status.label + (row.status ? ' ' + row.status : '')
  const creditTitle = hasCredits ? t(row.creditSource === 'balance-delta' ? 'creditSourceDelta' : 'creditSourceUpstream') : ''
  return el('div', { class: 'lu-req ' + status.cls },
    el('span', { class: 'lu-req-dot', 'aria-hidden': 'true' }),
    el('div', { class: 'lu-req-body' },
      el('div', { class: 'lu-req-line' },
        el('span', { class: 'lu-req-model', text: row.model || row.requestedModel || '—', title: row.requestedModel || row.model || '' }),
        el('span', { class: 'lu-req-pill ' + status.cls, text: statusText }),
      ),
      metaBits.length ? el('div', { class: 'lu-req-meta' }, metaBits) : null,
      errorText ? el('div', { class: 'lu-req-err', text: errorText }) : null,
    ),
    el('div', { class: 'lu-req-side' },
      el('span', { class: 'lu-req-credit' + (hasCredits ? '' : ' none'), text: hasCredits ? t('creditShort', { n: creditText(row.credits) }) : t('noCredits'), title: creditTitle }),
      tokensText ? el('span', { class: 'lu-req-tokens', text: tokensText }) : null,
      el('span', { class: 'lu-req-time', text: clockOf(row.startedAt) }),
    ),
  )
}

function renderStream(data) {
  const all = Array.isArray(data.rows) ? data.rows.slice().sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0)) : []
  const counts = { all: all.length, done: 0, failed: 0, running: 0, limited: 0 }
  for (const r of all) {
    const key = statusOf(r).key
    if (counts[key] !== undefined) counts[key]++
  }
  const rows = state.filter === 'all' ? all : all.filter((r) => statusOf(r).key === state.filter)

  const filters = el('div', { class: 'lu-filters', role: 'group', 'aria-label': t('secStream') })
  for (const [id, key] of FILTERS) {
    filters.append(el('button', {
      class: 'lu-filter' + (state.filter === id ? ' on' : ''),
      type: 'button',
      'aria-pressed': state.filter === id ? 'true' : 'false',
      on: { click: () => { if (state.filter !== id) { state.filter = id; render() } } },
    },
    el('span', { text: t(key) }),
    el('span', { class: 'lu-filter-count', text: String(counts[id] || 0) }),
    ))
  }

  const card = el('section', { class: 'lu-card lu-stream-card' },
    el('div', { class: 'lu-card-head' },
      el('div', { class: 'lu-card-title-wrap' },
        el('h2', { class: 'lu-card-title', text: t('secStream') }),
        el('span', { class: 'lu-card-note live' }, el('span', { class: 'lu-dot live' + (counts.running ? '' : ' idle'), 'aria-hidden': 'true' }), el('span', { text: t('secStreamNote') })),
      ),
    ),
    filters,
  )
  if (!all.length) {
    card.append(el('div', { class: 'lu-empty' },
      el('span', { class: 'lu-empty-icon', 'aria-hidden': 'true' }, iconEl('empty', 18)),
      el('strong', { text: t('streamEmpty') }),
      el('span', { text: t('streamEmptyDesc') }),
    ))
    return card
  }
  if (!rows.length) {
    card.append(el('div', { class: 'lu-empty small' }, el('span', { text: t('filterEmpty') })))
    return card
  }
  const list = el('div', { class: 'lu-stream', tabindex: '0', 'aria-label': t('secStream') })
  for (const row of rows) list.append(requestRow(row))
  card.append(list)
  return card
}

function renderFoot(data) {
  const version = data && data.version ? t('footVersion', { version: data.version }) : t('footVersionUnknown')
  return el('footer', { class: 'lu-foot' },
    el('span', { class: 'lu-foot-auto', text: t('footAuto') }),
    el('span', { class: 'lu-foot-version', text: version }),
  )
}

// ---- rendering: shell + incremental mounts ----------------------------------

function initShell() {
  const app = document.getElementById('app')
  if (view.app === app && view.skeleton !== true && app.childElementCount) return
  view.app = app
  view.mounts = {}
  view.skeleton = false
  app.replaceChildren()
}

function syncSection(key, sig, build) {
  const cur = view.mounts[key]
  if (cur && cur.sig === sig) return
  const node = build()
  if (!node) {
    if (cur) { cur.node.remove(); delete view.mounts[key] }
    return
  }
  if (cur) {
    const previous = cur.node.querySelector('.lu-stream, .lu-ranks')
    const next = node.querySelector('.lu-stream, .lu-ranks')
    const scroll = previous?.scrollTop || 0
    const focus = Array.from(cur.node.querySelectorAll('button')).indexOf(document.activeElement)
    cur.node.replaceWith(node)
    if (next) next.scrollTop = scroll
    if (focus >= 0) node.querySelectorAll('button')[focus]?.focus({ preventScroll: true })
    cur.node = node
    cur.sig = sig
    return
  }
  const idx = ORDER.indexOf(key)
  let before = null
  for (let i = idx + 1; i < ORDER.length; i++) {
    if (view.mounts[ORDER[i]]) { before = view.mounts[ORDER[i]].node; break }
  }
  if (before && before.parentNode === view.app) view.app.insertBefore(node, before)
  else view.app.append(node)
  view.mounts[key] = { node: node, sig: sig }
}

function render() {
  initShell()
  const data = state.data
  const zh = lang()
  // The header's updated clock is patched in place, so the header only rebuilds on status changes.
  const headSig = [zh, data ? data.accounts.length : -1, data ? data.accounts.filter((a) => !a.expired).length : -1, data ? data.accounts.filter(chatAvailable).length : -1, data && data.forward ? !!data.forward.running : false, data && data.live ? data.live.running : -1, state.pollInFlight].join('|')
  syncSection('head', headSig, () => renderHead(data))
  const updatedNode = view.mounts.head && view.mounts.head.node.querySelector('.lu-updated')
  if (updatedNode) updatedNode.textContent = state.now ? clockOf(state.now) : t('footNever')
  syncSection('banner', state.error || '', () => renderBanner())
  if (!data) {
    syncSection('hero', '', () => null)
    syncSection('limit', '', () => null)
    syncSection('kpis', '', () => null)
    syncSection('usage', '', () => null)
    syncSection('stream', '', () => null)
    syncSection('foot', '', () => null)
    return
  }
  const credit = data.creditUsage || {}
  const live = data.live || {}
  const hourly = hourlyOf(data)
  const heroSig = [zh, data.day, credit.total, credit.estimated, credit.count, live.running, data.hourlyRows, hourly.kind, hourly.list.map((b) => b.calls + '/' + b.ok + '/' + b.credits + '/' + b.tokens).join(','), hourOfNow(data)].join('|')
  syncSection('hero', heroSig, () => renderHero(data))
  const limitSig = [zh, num(data.liveLimit) || 200, state.limitSaving].join('|')
  syncSection('limit', limitSig, () => renderLimit(data))

  const kpiSig = [zh, live.calls, live.done, live.failed, live.running, live.tokens && live.tokens.prompt, live.tokens && live.tokens.completion, live.tokens && live.tokens.total, live.tokens && live.tokens.cached, data.accounts.length, data.accounts.filter((a) => !a.expired).length, data.accounts.filter(chatAvailable).length, data.forward ? data.forward.running + ':' + data.forward.port : ''].join('|')
  syncSection('kpis', kpiSig, () => renderKpis(data))

  const usageSig = [zh, state.rankBy, data.rows ? data.rows.length : 0, listSig(state.rankBy === 'model' ? data.byModel : data.byAccount)].join('|')
  syncSection('usage', usageSig, () => renderUsage(data))

  const streamSig = [zh, state.filter, rowsSig(data.rows)].join('|')
  syncSection('stream', streamSig, () => renderStream(data))

  syncSection('foot', [zh, data.version || ''].join('|'), () => renderFoot(data))
}

function renderSkeleton() {
  const app = document.getElementById('app')
  if (!app) return
  view.app = app
  view.mounts = {}
  view.skeleton = true
  const head = el('header', { class: 'lu-head' },
    el('span', { class: 'lu-mark', 'aria-hidden': 'true' }, whaleEl()),
    el('div', { class: 'lu-titles' }, el('h1', { class: 'lu-title', text: t('title') }), el('div', { class: 'lu-headline' }, el('span', { class: 'lu-dot', 'aria-hidden': 'true' }), el('span', { class: 'lu-headline-text', text: t('headlineConnecting') }))),
  )
  const skel = el('div', { class: 'lu-skeleton' },
    el('div', { class: 'lu-card lu-skel-card' },
      el('span', { class: 'lu-skel-bar short' }),
      el('span', { class: 'lu-skel-bar value' }),
      el('span', { class: 'lu-skel-bar' }),
    ),
    el('div', { class: 'lu-skel-row' },
      el('div', { class: 'lu-card lu-skel-card' }, el('span', { class: 'lu-skel-bar short' }), el('span', { class: 'lu-skel-bar value' })),
      el('div', { class: 'lu-card lu-skel-card' }, el('span', { class: 'lu-skel-bar short' }), el('span', { class: 'lu-skel-bar value' })),
    ),
  )
  app.replaceChildren(head, skel)
}

// ---- lifecycle --------------------------------------------------------------

kettu.onMessage((msg) => {
  if (!msg || typeof msg !== 'object') return
  if (msg.type === 'usage') return handleUsage(msg)
  if (msg.type === 'live' && state.data) {
    if (isHidden()) {
      // No state folding, request or DOM work while hidden; restore refreshes once.
      state.pendingRefresh = true
      cancelBurst()
      return
    }
    // Broadcasts carry the newest rows and today's credits; fold them into the summary.
    state.data.rows = Array.isArray(msg.rows) ? msg.rows : state.data.rows
    if (msg.creditUsage && typeof msg.creditUsage === 'object') state.data.creditUsage = msg.creditUsage
    state.now = Date.now()
    scheduleRefresh()
    return
  }
  if (msg.type === 'snapshot' && msg.data) {
    // A snapshot arrives after actions such as sign-in; take the same fresh read.
    scheduleRefresh()
    return
  }
  if (msg.type === 'error') {
    state.pollInFlight = false
    state.loading = false
    state.error = String(msg.message || 'error')
    if (isHidden()) {
      state.pendingRefresh = true
      state.dirtyDom = true
      cancelBurst()
      return
    }
    setSpinning(false)
    render()
    if (state.pendingRefresh) {
      state.pendingRefresh = false
      poll()
    }
  }
})

kettu.onLocale(() => {
  if (isHidden()) {
    // Language changes while hidden are applied on the next visible pass.
    state.localeDirty = true
    state.dirtyDom = true
    return
  }
  // Language changes every label: drop cached signatures so every part rebuilds.
  view.mounts = {}
  if (state.data) render()
  else renderSkeleton()
})
if (typeof kettu.onTheme === 'function') {
  kettu.onTheme(() => {
    if (isHidden()) {
      state.themeDirty = true
      return
    }
    applyTheme()
  })
}

applyTheme()
renderSkeleton()
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('visibilitychange', onVisibilityChange)
}
if (isHidden()) {
  state.pendingRefresh = true
} else {
  startTimer()
  // The script does not know that a page opened, so the page speaks first (silently).
  poll()
}
