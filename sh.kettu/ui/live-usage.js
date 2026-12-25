// kettu-workbuddy — session side panel: "WorkBuddy live usage".
// A narrow companion to the full WorkBuddy panel (panel.js), built for the session's
// side panel (about 300–420 px wide): today's credits, request / token readouts,
// per-model or per-account rank bars and a live request stream, auto-following the
// newest request. It speaks the same ui.message protocol as the panel via
// `usage.poll` (src/70-panel.js) and hears the same live broadcasts.
// All text is inserted with textContent; the page builds every node from DOM APIs
// and never assigns HTML markup from data or code.

const STR = {
  zh: {
    title: 'WorkBuddy 实时用量',
    headlineNone: '未添加账号',
    headlineReady: '{alive}/{total} 个账号可用',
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
    usedCount: '{n} 次成功请求',
    usedEst: '含估算 {n}',
    usedNone: '今日还没有完成的转发',
    liveNow: '{n} 个进行中',
    liveIdle: '暂无进行中',
    statCredits: '今日积分',
    statCalls: '今日调用',
    statTokens: 'Tokens 合计',
    statTokensSub: '↑{prompt} ↓{completion}',
    statTokensCache: '缓存 {n}',
    statAccounts: '可用账号',
    statAccountsSub: '{total} 个账号',
    statAccountsSubBlocked: '{n} 个受限 / 过期',
    statRequests: '最近请求',
    statRequestsSub: '成功 {ok} · 失败 {fail}',
    statRequestsRunning: '{n} 个进行中',
    statRequestsNone: '暂无记录',
    statForward: '转发监听',
    statForwardOn: '已启动 :{port}',
    statForwardOff: '未启动',
    statForwardSub: '{n} 个账号可路由',
    // distinct headings per card
    cardToday: '今日积分',
    cardTodaySub: '成功请求累计',
    cardCalls: '今日调用',
    cardCallsSub: '最近 {n} 条内成功',
    cardTokens: 'Token 汇总',
    cardTokensSub: '最近 {n} 条成功请求',
    cardAccounts: '账号',
    cardAccountsSub: '可路由 {n}',
    cardRequests: '最近请求',
    cardRequestsSub: '成功 {ok} · 失败 {fail}',
    cardForward: '转发监听',
    cardForwardSub: '本机 :{port}',
    cardForwardOffSub: '未启动',
    cardForwardAccount: '可路由 {n}/{total}',
    cardTokenCache: '缓存 {n}',
    cardTokenTotal: '总 {n}',
    viewModels: '模型',
    viewAccounts: '账号',
    secUsage: '用量分布',
    secUsageNote: '最近 {n} 条',
    usageEmpty: '最近没有成功的转发记录',
    usageTokensOnly: '按 Tokens 排序（积分未返回）',
    rankAccountsNote: '成功 / 失败 按调用次数占比',
    callsUnit: '{n} 次',
    creditsUnit: '{n} 积分',
    tokensUnit: '{n} tok',
    secStream: '最近请求流',
    secStreamNote: '自动跟随最新',
    streamEmpty: '还没有请求记录',
    streamEmptyDesc: '向 WorkBuddy 模型发送对话后，这里会实时显示每条转发。',
    streamMore: '显示最近 {shown} / {total} 条（完整记录在左侧 WorkBuddy 面板的「实时」页）',
    streamMoreShort: '仅显示最近 {shown} / {total} 条',
    noCredits: '—',
    est: '估',
    creditSourceUpstream: '上游返回',
    creditSourceDelta: '余额差估算',
    stateRunning: '进行中',
    stateDone: '成功',
    stateFailed: '失败',
    stateLimited: '限流',
    stateExpired: '过期',
    siteCn: '国内版',
    siteIntl: '国际版',
    statusCredits: '{n} 积分',
    tokensMeta: '↑{prompt} ↓{completion}',
    tokensTotalMeta: '{n} tok',
    tokensUnknown: '无 tokens',
    footUpdated: '更新于 {time}',
    footNever: '尚未更新',
    footVersion: 'v{version}',
    footVersionUnknown: 'v…',
    durationMs: '{n} ms',
    durationSec: '{n} s',
  },
  en: {
    title: 'WorkBuddy Live Usage',
    headlineNone: 'No account yet',
    headlineReady: '{alive}/{total} accounts ready',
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
    usedCount: '{n} successful requests',
    usedEst: 'incl. est. {n}',
    usedNone: 'No completed relay yet today',
    liveNow: '{n} running',
    liveIdle: 'Nothing running',
    statCredits: 'Credits today',
    statCalls: 'Calls today',
    statTokens: 'Tokens total',
    statTokensSub: '↑{prompt} ↓{completion}',
    statTokensCache: 'cache {n}',
    statAccounts: 'Ready accounts',
    statAccountsSub: '{total} accounts',
    statAccountsSubBlocked: '{n} restricted / expired',
    statRequests: 'Recent requests',
    statRequestsSub: '{ok} ok · {fail} failed',
    statRequestsRunning: '{n} running',
    statRequestsNone: 'No records yet',
    statForward: 'Relay listener',
    statForwardOn: 'Up :{port}',
    statForwardOff: 'Off',
    statForwardSub: '{n} accounts routable',
    cardToday: 'Credits today',
    cardTodaySub: 'Sum of successful requests',
    cardCalls: 'Calls today',
    cardCallsSub: 'Done in last {n}',
    cardTokens: 'Tokens total',
    cardTokensSub: 'Last {n} successful requests',
    cardAccounts: 'Accounts',
    cardAccountsSub: '{n} routable',
    cardRequests: 'Recent requests',
    cardRequestsSub: '{ok} ok · {fail} failed',
    cardForward: 'Relay listener',
    cardForwardSub: 'Loopback :{port}',
    cardForwardOffSub: 'Not running',
    cardForwardAccount: '{n}/{total} routable',
    cardTokenCache: 'cache {n}',
    cardTokenTotal: 'Σ {n}',
    viewModels: 'Models',
    viewAccounts: 'Accounts',
    secUsage: 'Usage breakdown',
    secUsageNote: 'last {n}',
    usageEmpty: 'No successful relays recently',
    usageTokensOnly: 'Sorted by tokens (credits not returned)',
    rankAccountsNote: 'ok / failed by call count',
    callsUnit: '{n} calls',
    creditsUnit: '{n} credits',
    tokensUnit: '{n} tok',
    secStream: 'Request stream',
    secStreamNote: 'following latest',
    streamEmpty: 'No requests yet',
    streamEmptyDesc: 'Send a chat to a WorkBuddy model and each relay shows up here live.',
    streamMore: 'Showing latest {shown} of {total} (full history in the WorkBuddy panel Live tab)',
    streamMoreShort: 'Latest {shown} of {total} shown',
    noCredits: '—',
    est: 'est',
    creditSourceUpstream: 'from upstream',
    creditSourceDelta: 'balance estimate',
    stateRunning: 'Running',
    stateDone: 'Done',
    stateFailed: 'Failed',
    stateLimited: 'Limited',
    stateExpired: 'Expired',
    siteCn: 'China',
    siteIntl: 'International',
    statusCredits: '{n} credits',
    tokensMeta: '↑{prompt} ↓{completion}',
    tokensTotalMeta: '{n} tok',
    tokensUnknown: 'no tokens',
    footUpdated: 'Updated {time}',
    footNever: 'Not updated yet',
    footVersion: 'v{version}',
    footVersionUnknown: 'v…',
    durationMs: '{n} ms',
    durationSec: '{n} s',
  },
}

// Static SVG shapes only; built with createElementNS from this fixed table.
const ICONS = {
  refresh: [['path', { d: 'M20 11a8 8 0 1 0-2.3 6.7' }], ['path', { d: 'M20 5v6h-6' }]],
  activity: [['path', { d: 'M3 12h4l3-8 4 16 3-8h4' }]],
  empty: [['path', { d: 'M3 12h4l3-8 4 16 3-8h4' }]],
}

// Same whale mark as panel.html (static path data).
const WHALE_PATH =
  'M18.777 1.647c.28-.02.536.114.972.51 1.018.926 2.437 2.828 3.318 4.452l.34.631.482.24.11.06v3.638a5.206 5.206 0 00-5.32-1.23c-.491.166-1.021.471-2.08 1.082l-6.09 3.516c-1.057.61-1.586.916-1.975 1.259a5.208 5.208 0 00-1.493 5.572c.165.49.471 1.02 1.082 2.08l.315.543h-3.26c-.685 0-1.34-.135-1.939-.377-.169-.956-.009-1.789.469-2.335.158-.18.164-.189.13-.493a11.846 11.846 0 01-.057-1.711l.02-.444-.667-1.18C2.1 15.622 1.445 14.078 1.192 12.9c-.133-.647-.125-.934.04-1.146.1-.128.427-.261.822-.334.994-.175 3.162-.017 5.575.41l.25.043.551-.487c.915-.81 1.522-1.264 2.641-1.962 1.167-.73 2.484-1.331 3.967-1.807l.476-.152.261-.688c.937-2.471 1.896-4.293 2.58-4.9.235-.21.25-.22.422-.23z'
const WHALE_FIN =
  'M12.139 18.2a1.203 1.203 0 011.642.44l1.296 2.243a1.204 1.204 0 01-2.083 1.203l-1.296-2.243a1.203 1.203 0 01.44-1.644zM18.629 14.452a1.203 1.203 0 011.642.44l1.295 2.244a1.203 1.203 0 11-2.083 1.203l-1.295-2.243a1.203 1.203 0 01.44-1.644z'

const state = {
  data: null,
  error: '',
  loading: true,
  pollInFlight: false,
  rankBy: 'model', // 'model' | 'account'
  now: Date.now(),
  timer: null,
}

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

function statusOf(row) {
  if (row.state === 'running') return { key: 'running', label: t('stateRunning'), cls: 'running' }
  if (row.status === 429) return { key: 'limited', label: t('stateLimited'), cls: 'limited' }
  if (row.status === 401) return { key: 'expired', label: t('stateExpired'), cls: 'failed' }
  if (row.state === 'done') return { key: 'done', label: t('stateDone'), cls: 'done' }
  return { key: 'failed', label: t('stateFailed'), cls: 'failed' }
}

function siteLabel(row) {
  if (!row.site) return ''
  return row.site === 'workbuddy-ai' ? t('siteIntl') : t('siteCn')
}

// ---- polling ----------------------------------------------------------------

let pollTimer = null

function poll() {
  if (state.pollInFlight) return
  state.pollInFlight = true
  const refresh = document.getElementById('app')
  if (refresh) {
    const btn = refresh.querySelector('.lu-refresh')
    if (btn) btn.classList.add('spinning')
  }
  kettu.postMessage({ type: 'usage.poll' })
}

function handleUsage(msg) {
  state.pollInFlight = false
  state.loading = false
  if (msg && Array.isArray(msg.rows)) {
    state.data = msg
    state.error = ''
    state.now = num(msg.now) || Date.now()
  }
  render()
}

// ---- rendering --------------------------------------------------------------

function renderHeader(data) {
  const head = el('header', { class: 'lu-head' })
  const total = data ? data.accounts.length : 0
  const alive = data ? data.accounts.filter((a) => !a.expired).length : 0
  const routable = data ? data.accounts.filter((a) => !a.expired && a.routingEnabled).length : 0
  const running = data && data.live ? data.live.running : 0
  const forwardOn = !!(data && data.forward && data.forward.running)
  let ledCls = ''
  let text = ''
  if (!data) text = t('headlineConnecting')
  else if (!total) text = t('headlineNone')
  else text = t('headlineReady', { alive: alive, total: total })
  if (data && total && alive > 0 && routable > 0) ledCls = running ? 'live' : 'ok'
  else if (data && total) ledCls = 'warn'
  if (data && total && alive > 0 && !forwardOn) ledCls = 'bad'

  const refreshBtn = el('button', {
    class: 'lu-refresh' + (state.pollInFlight ? ' spinning' : ''),
    type: 'button',
    title: t('refresh'),
    'aria-label': t('refresh'),
    on: { click: () => poll() },
  }, iconEl('refresh', 14))

  head.append(
    el('span', { class: 'lu-mark', 'aria-hidden': 'true' }, whaleEl()),
    el('div', { class: 'lu-titles' },
      el('h1', { class: 'lu-title', text: t('title') }),
      el('div', { class: 'lu-headline' }, el('span', { class: 'lu-led ' + ledCls, 'aria-hidden': 'true' }), el('span', { text: text })),
    ),
    refreshBtn,
  )
  return head
}

function renderBanner() {
  if (!state.error) return null
  return el('div', { class: 'lu-banner', role: 'alert' },
    el('span', { class: 'lu-banner-text', text: t('loadFailed', { reason: state.error }) }),
    el('button', { type: 'button', text: t('retry'), on: { click: () => { poll() } } }),
  )
}

function renderHero(data) {
  const credit = data.creditUsage || {}
  const live = data.live || {}
  const usedTotal = num(credit.total)
  const usedEst = num(credit.estimated) || 0
  const usedCount = num(credit.count) || 0
  const running = num(live.running) || 0
  const hero = el('section', { class: 'lu-hero', 'aria-label': t('usedToday') })
  const liveChip = el('span', { class: 'lu-live-chip' + (running ? ' active' : ''), title: t('live') },
    el('span', { class: 'lu-led ' + (running ? 'live' : 'ok'), 'aria-hidden': 'true' }),
    el('span', { text: running ? t('liveNow', { n: running }) : t('liveIdle') }),
  )
  hero.append(
    el('div', { class: 'lu-hero-top' }, el('span', { class: 'lu-label', text: t('usedToday') }), el('span', { class: 'lu-hero-date', text: data.day || '' })),
    el('div', { class: 'lu-hero-value-row' },
      el('span', { class: 'lu-hero-value', text: usedTotal === null ? '—' : creditText(usedTotal) }),
      el('span', { class: 'lu-hero-unit', text: t('unit') }),
    ),
    el('div', { class: 'lu-hero-meta' },
      usedCount > 0 ? el('span', { text: t('usedCount', { n: usedCount }) }) : el('span', { text: t('usedNone') }),
      usedEst > 0 ? el('span', { text: t('usedEst', { n: creditText(usedEst) }) }) : null,
      liveChip,
    ),
  )
  return hero
}

function renderCells(data) {
  const live = data.live || {}
  const tokens = live.tokens || {}
  const accounts = data.accounts || []
  const alive = accounts.filter((a) => !a.expired).length
  const blocked = accounts.length - alive
  const routable = accounts.filter((a) => !a.expired && a.routingEnabled).length
  const forward = data.forward || {}
  const card = (value, label, subs, tone) =>
    el('div', { class: 'lu-cell' },
      el('div', { class: 'lu-cell-value', text: value }),
      el('div', { class: 'lu-cell-label', text: label }),
      ...subs.map((s) => el('div', { class: 'lu-cell-sub' + (s.tone || tone ? ' ' + (s.tone || tone) : ''), text: s.text, title: s.text })),
    )

  const grid = el('div', { class: 'lu-grid' })
  // 1) calls today (successful relays counted into today's credits)
  const calls = num(data.creditUsage && data.creditUsage.count) || 0
  const ok = num(live.done) || 0
  const fail = num(live.failed) || 0
  grid.append(card(String(calls), t('cardCalls'), [{ text: t('cardCallsSub', { n: ok + fail }) }]))
  // 2) tokens total of successful rows in the window
  grid.append(card(shortTokens(tokens.total), t('cardTokens'), [{ text: t('statTokensSub', { prompt: shortTokens(tokens.prompt), completion: shortTokens(tokens.completion) }) }, tokens.cached ? { text: t('cardTokenCache', { n: shortTokens(tokens.cached) }) } : { text: t('cardTokenTotal', { n: shortTokens(tokens.total) }) }]))
  // 3) accounts ready / blocked
  grid.append(card(alive + '/' + accounts.length, t('cardAccounts'), [
    blocked > 0 ? { text: t('statAccountsSubBlocked', { n: blocked }), tone: 'warn' } : { text: t('cardAccountsSub', { n: routable }) },
  ]))
  return grid
}

function renderUsage(data) {
  const sec = el('section', { class: 'lu-section' })
  const byModel = state.rankBy === 'model'
  const list = (byModel ? data.byModel : data.byAccount) || []
  const sw = el('div', { class: 'lu-switch', role: 'group', 'aria-label': t('secUsage') },
    el('button', { type: 'button', 'aria-pressed': String(byModel), text: t('viewModels'), on: { click: () => { if (state.rankBy !== 'model') { state.rankBy = 'model'; render() } } } }),
    el('button', { type: 'button', 'aria-pressed': String(!byModel), text: t('viewAccounts'), on: { click: () => { if (state.rankBy !== 'account') { state.rankBy = 'account'; render() } } } }),
  )
  const note = t('secUsageNote', { n: data.rows ? data.rows.length : 0 })
  sec.append(el('div', { class: 'lu-sec-head' }, el('h2', { class: 'lu-sec-title', text: t('secUsage') }), el('span', { class: 'lu-sec-note', text: note }), sw))
  if (!list.length) {
    sec.append(el('div', { class: 'lu-empty' }, el('strong', { text: t('usageEmpty') })))
    return sec
  }
  const maxCredit = list.reduce((m, r) => Math.max(m, num(r.credits) || 0), 0)
  const maxTokens = list.reduce((m, r) => Math.max(m, num(r.tokens) || 0), 0)
  const useTokens = maxCredit <= 0
  const totalCredit = list.reduce((s, r) => s + (num(r.credits) || 0), 0)
  const totalTokens = list.reduce((s, r) => s + (num(r.tokens) || 0), 0)
  const palette = ['var(--wb-accent)', 'var(--focus)', 'var(--warning)', 'var(--success)', '#8b5cf6']
  // Share bar of the top five, coloured by the same rank position as the rows below.
  const share = el('div', { class: 'lu-share', role: 'img', 'aria-label': t('secUsage') })
  list.slice(0, 5).forEach((r, i) => {
    const sharePart = useTokens ? (totalTokens > 0 ? (num(r.tokens) || 0) / totalTokens : 0) : totalCredit > 0 ? (num(r.credits) || 0) / totalCredit : 0
    if (sharePart <= 0) return
    const seg = el('span', { class: 'lu-share-seg' })
    seg.style.width = Math.max(1, Math.round(sharePart * 1000) / 10) + '%'
    seg.style.background = palette[i % palette.length]
    share.append(seg)
  })
  if (share.childElementCount) sec.append(share)
  const rank = el('div', { class: 'lu-rank' })
  list.forEach((r, i) => {
    const name = byModel ? r.model || '—' : r.account || '—'
    // A model row shows its share of the top model; an account row shows ok vs failed calls.
    let track
    if (byModel) {
      const part = useTokens ? (maxTokens > 0 ? (num(r.tokens) || 0) / maxTokens : 0) : maxCredit > 0 ? (num(r.credits) || 0) / maxCredit : 0
      const fill = el('span', { class: 'lu-rank-fill' })
      fill.style.width = Math.round(part * 100) + '%'
      if (i < palette.length) fill.style.background = palette[i % palette.length]
      track = el('span', { class: 'lu-rank-track', 'aria-hidden': 'true' }, fill)
    } else {
      const calls = Math.max(0, num(r.calls) || 0)
      const okN = Math.max(0, num(r.ok) || 0)
      const failN = Math.max(0, num(r.failed) || 0)
      const okFill = el('span', { class: 'lu-rank-split-ok' })
      okFill.style.width = calls > 0 ? Math.round((okN / calls) * 100) + '%' : '0%'
      const failFill = el('span', { class: 'lu-rank-split-fail' })
      failFill.style.width = calls > 0 ? Math.round((failN / calls) * 100) + '%' : '0%'
      track = el('span', { class: 'lu-rank-split', 'aria-hidden': 'true' }, okFill, failFill)
    }
    const bar = el('span', { class: 'lu-rank-bar', 'aria-hidden': 'true' })
    if (byModel && i < palette.length) bar.style.background = palette[i % palette.length]
    else if (!byModel) bar.style.background = 'var(--text-tertiary)'
    const nums = []
    if (num(r.credits) !== null && num(r.credits) > 0) nums.push(el('b', { text: t('creditsUnit', { n: creditText(r.credits) }) }))
    if (num(r.tokens) !== null && num(r.tokens) > 0) nums.push(el('span', { text: t('tokensUnit', { n: shortTokens(r.tokens) }) }))
    nums.push(el('span', { text: t('callsUnit', { n: r.calls }) }))
    rank.append(
      el('div', { class: 'lu-rank-row', title: name },
        bar,
        el('div', { class: 'lu-rank-main' }, el('span', { class: 'lu-rank-name', text: name }), track),
        el('div', { class: 'lu-rank-nums' }, nums),
      ),
    )
  })
  sec.append(rank)
  if (!byModel) sec.append(el('p', { class: 'lu-foot-updated', text: t('rankAccountsNote') }))
  if (useTokens) sec.append(el('p', { class: 'lu-foot-updated', text: t('usageTokensOnly') }))
  return sec
}

function requestRow(row) {
  const status = statusOf(row)
  const usage = row.usage || {}
  const prompt = num(usage.prompt_tokens)
  const completion = num(usage.completion_tokens)
  const total = num(usage.total_tokens) !== null ? usage.total_tokens : prompt !== null || completion !== null ? (prompt || 0) + (completion || 0) : null
  const hasCredits = num(row.credits) !== null
  const errorText = String(row.error || '').trim()
  // The error summary is the only place the failure reason shows; keep it concise.
  const errorShort = errorText.length > 140 ? errorText.slice(0, 139) + '…' : errorText
  const tokensText = prompt !== null || completion !== null ? t('tokensMeta', { prompt: prompt === null ? '—' : shortTokens(prompt), completion: completion === null ? '—' : shortTokens(completion) }) : total !== null ? t('tokensTotalMeta', { n: shortTokens(total) }) : ''
  return el('div', { class: 'lu-req ' + status.cls },
    el('span', { class: 'lu-req-dot', 'aria-hidden': 'true' }),
    el('div', { class: 'lu-req-body' },
      el('div', { class: 'lu-req-line' },
        el('span', { class: 'lu-req-model', text: row.model || row.requestedModel || '—', title: (row.requestedModel || row.model || '') }),
        el('span', { class: 'lu-req-status ' + status.cls, text: status.label + (row.status ? ' · ' + row.status : '') }),
      ),
      el('div', { class: 'lu-req-meta' },
        row.accountName ? el('span', { class: 'lu-req-account', text: row.accountName, title: row.accountName }) : null,
        row.accountName && siteLabel(row) ? el('span', { class: 'lu-req-sep', text: '·' }) : null,
        siteLabel(row) ? el('span', { class: 'lu-req-site', text: siteLabel(row) }) : null,
        durationText(row.durationMs) !== '—' ? el('span', { class: 'lu-req-sep', text: '·' }) : null,
        durationText(row.durationMs) !== '—' ? el('span', { class: 'lu-req-site', text: durationText(row.durationMs) }) : null,
      ),
      errorShort ? el('div', { class: 'lu-req-err', text: errorShort, title: errorText }) : null,
    ),
    el('div', { class: 'lu-req-side' },
      el('span', { class: 'lu-req-credit' + (hasCredits ? '' : ' none'), text: hasCredits ? t('statusCredits', { n: creditText(row.credits) }) : t('noCredits') }),
      tokensText ? el('span', { class: 'lu-req-tokens', text: tokensText }) : null,
      el('span', { class: 'lu-req-time', text: clockOf(row.startedAt) }),
    ),
  )
}

function renderStream(data) {
  const rows = Array.isArray(data.rows) ? data.rows.slice().sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0)) : []
  const sec = el('section', { class: 'lu-section' })
  sec.append(
    el('div', { class: 'lu-sec-head' },
      el('h2', { class: 'lu-sec-title', text: t('secStream') }),
      el('span', { class: 'lu-sec-note' }, el('span', { class: 'lu-led live', 'aria-hidden': 'true' }), ' ' + t('secStreamNote')),
    ),
  )
  if (!rows.length) {
    sec.append(el('div', { class: 'lu-empty' }, iconEl('empty', 20), el('strong', { text: t('streamEmpty') }), el('span', { text: t('streamEmptyDesc') })))
    return sec
  }
  const shown = rows.slice(0, 24)
  const list = el('div', { class: 'lu-stream' })
  for (const row of shown) list.append(requestRow(row))
  if (rows.length > shown.length) list.append(el('div', { class: 'lu-more', text: t('streamMoreShort', { shown: shown.length, total: rows.length }) }))
  sec.append(list)
  return sec
}

function renderSkeleton() {
  const app = document.getElementById('app')
  app.replaceChildren(
    el('header', { class: 'lu-head' },
      el('span', { class: 'lu-mark', 'aria-hidden': 'true' }, whaleEl()),
      el('div', { class: 'lu-titles' }, el('h1', { class: 'lu-title', text: t('title') }), el('div', { class: 'lu-headline' }, el('span', { class: 'lu-led', 'aria-hidden': 'true' }), el('span', { text: t('headlineConnecting') }))),
    ),
    el('div', { class: 'lu-skeleton' }, el('span', { class: 'lu-skel-bar' }), el('span', { class: 'lu-skel-bar short' })),
  )
}

function render() {
  const app = document.getElementById('app')
  if (!app) return
  const data = state.data
  const kids = [renderHeader(data)]
  const banner = renderBanner()
  if (banner) kids.push(banner)
  if (!data) {
    kids.push(el('div', { class: 'lu-empty' }, el('strong', { text: t('headlineConnecting') })))
    app.replaceChildren.apply(app, kids)
    return
  }
  kids.push(renderHero(data))
  kids.push(renderCells(data))
  kids.push(renderUsage(data))
  kids.push(renderStream(data))
  const updated = state.now ? clockOf(state.now) : t('footNever')
  kids.push(el('footer', { class: 'lu-foot' },
    el('span', { class: 'lu-foot-updated', text: t('footUpdated', { time: updated }) }),
    el('span', { class: 'lu-foot-version', text: data.version ? t('footVersion', { version: data.version }) : t('footVersionUnknown') }),
  ))
  app.replaceChildren.apply(app, kids)
}

// ---- lifecycle --------------------------------------------------------------

kettu.onMessage((msg) => {
  if (!msg || typeof msg !== 'object') return
  if (msg.type === 'usage') return handleUsage(msg)
  if (msg.type === 'live' && state.data) {
    // Broadcasts carry the newest rows and today's credits; fold them into the summary.
    state.data.rows = Array.isArray(msg.rows) ? msg.rows : state.data.rows
    if (msg.creditUsage && typeof msg.creditUsage === 'object') state.data.creditUsage = msg.creditUsage
    state.now = Date.now()
    poll()
    return
  }
  if (msg.type === 'snapshot' && msg.data) {
    // A snapshot arrives after actions such as sign-in; take the same fresh read.
    poll()
    return
  }
  if (msg.type === 'error') {
    state.pollInFlight = false
    state.loading = false
    state.error = String(msg.message || 'error')
    render()
  }
})

kettu.onLocale(() => render())
if (typeof kettu.onTheme === 'function') kettu.onTheme(() => render())

renderSkeleton()
// The script does not know that a page opened, so the page speaks first.
poll()
// A page may miss broadcasts while closed; polling only runs while it is visible.
state.timer = setInterval(() => { if (!document.hidden) poll() }, 2500)
