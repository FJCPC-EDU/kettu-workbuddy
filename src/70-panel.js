// kettu-workbuddy — the snapshot the panel shows and the ui.message protocol
// between the panel page (sh.kettu/ui/panel.js) and this script.
// Nothing here returns an access or refresh token.

'use strict'

function wbPublicLogin(login) {
  return {
    id: login.id,
    site: login.site,
    siteName: wbSite(login.site).nameZh,
    url: login.url,
    createdAt: login.createdAt,
    expiresAt: login.expiresAt,
  }
}

/** The next Beijing instant a list of HH:MM times comes due. */
function wbNextAt(times, now) {
  if (!times || !times.length) return null
  const dayStart = now - ((now + WB_BJ_MS) % WB_DAY_MS)
  for (const t of times) {
    const parts = t.split(':')
    const at = dayStart + Number(parts[0]) * 3600000 + Number(parts[1]) * 60000
    if (at > now) return { at: at, clock: t }
  }
  const parts = times[0].split(':')
  return { at: dayStart + WB_DAY_MS + Number(parts[0]) * 3600000 + Number(parts[1]) * 60000, clock: times[0] }
}

function wbMaskRelaySecrets(value) {
  if (value === null || value === undefined) return value
  if (typeof value === 'string') {
    // The LAN relay key never appears in panel snapshots; the full keyed addresses are sent
    // only in the `access` reply that the Settings page asked for.
    let s = typeof wbAccessScrub === 'function' ? wbAccessScrub(value) : value
    if (!wbForwardUrl) return s
    // The listener's whole address (with its secret) must not appear in a panel message.
    if (s.indexOf(wbForwardUrl) >= 0) s = s.split(wbForwardUrl).join('<relay>')
    const m = /^https?:\/\/([^/]+)(\/.*)$/.exec(wbForwardUrl)
    if (m && s.indexOf(m[1] + m[2]) >= 0) s = s.split(m[1] + m[2]).join('<relay>')
    return s
  }
  if (Array.isArray(value)) return value.map(wbMaskRelaySecrets)
  if (typeof value === 'object') {
    const out = {}
    for (const key of Object.keys(value)) out[key] = wbMaskRelaySecrets(value[key])
    return out
  }
  return value
}

/** Credit totals a row set contributes: credit-daily is authoritative, rows fill a rolled-over day. */
function wbUsageCreditToday(rows, day, credit) {
  const out = { total: credit.total, estimated: credit.estimated, count: credit.count }
  if (credit.day === day && (out.count > 0 || out.total > 0)) return out
  const seeded = wbCreditSeed(rows, day)
  return { total: seeded.total, estimated: seeded.estimated, count: seeded.count }
}

/** Read-only summary for the session side panel's live usage view (sh.kettu/ui/live-usage.html). */
async function wbSidebarUsage() {
  const day = wbDay()
  // Read the account list once and share it with the live rows' token redaction and the counts.
  const accountPromise = wbListAccounts()
  const [rawAccounts, rows, storedPrefs] = await Promise.all([accountPromise, wbLivePublic(undefined, accountPromise), wbStoreGet('prefs', null)])
  const prefs = wbNormalizePrefs(storedPrefs)
  const accounts = rawAccounts.map((a) => ({ id: a.id, name: a.name || a.uid || 'WorkBuddy', site: a.site, siteShort: wbSite(a.site).short, intl: !!wbSite(a.site).ai, expired: !!a.expired, routingEnabled: wbRouteAccountEnabled(prefs.routing, a.id) }))
  const version = WB_VERSION
  const credit = wbUsageCreditToday(rows, day, wbCreditPublic())
  const live = {
    running: 0,
    done: 0,
    failed: 0,
    successRate: null,
    avgDurationMs: null,
    tokens: { prompt: 0, completion: 0, cached: 0, total: 0 },
  }
  const byModel = {}
  const byAccount = {}
  const byKind = {}
  // Today's requests bucketed by Beijing hour (0-23), derived from the live rows in the window.
  const hourly = []
  for (let hour = 0; hour < 24; hour++) hourly.push({ hour: hour, calls: 0, ok: 0, credits: 0, tokens: 0 })
  let hourlyRows = 0
  let finished = 0
  let timed = 0
  let durationSum = 0
  for (const r of rows) {
    if (r.state === 'running') live.running++
    else if (r.state === 'done') live.done++
    else if (r.state === 'failed') live.failed++
    if (r.state !== 'running' && typeof r.durationMs === 'number' && Number.isFinite(r.durationMs)) {
      timed++
      durationSum += r.durationMs
    }
    // Usage by request kind (chat / messages / responses / image / video / tts / asr / embedding).
    const kind = String(r.kind || 'chat')
    const k = byKind[kind] || (byKind[kind] = { kind: kind, calls: 0, ok: 0, failed: 0, credits: 0, tokens: 0 })
    k.calls++
    if (r.state === 'done') { k.ok++; k.credits = wbCreditRound(k.credits + (typeof r.credits === 'number' && r.credits > 0 ? r.credits : 0)); if (r.usage && typeof r.usage.total_tokens === 'number') k.tokens += r.usage.total_tokens }
    else if (r.state === 'failed') k.failed++
    const usage = r.usage || {}
    const prompt = typeof usage.prompt_tokens === 'number' ? usage.prompt_tokens : 0
    const completion = typeof usage.completion_tokens === 'number' ? usage.completion_tokens : 0
    const cached = typeof usage.cached_tokens === 'number' ? usage.cached_tokens : 0
    const total = typeof usage.total_tokens === 'number' ? usage.total_tokens : prompt + completion
    const startedAt = typeof r.startedAt === 'number' && Number.isFinite(r.startedAt) ? r.startedAt : 0
    const bucket = startedAt && wbDay(startedAt) === day ? hourly[wbHour(startedAt)] : null
    if (bucket) {
      hourlyRows++
      bucket.calls++
      if (r.state === 'done') {
        bucket.ok++
        bucket.credits = wbCreditRound(bucket.credits + (typeof r.credits === 'number' && Number.isFinite(r.credits) && r.credits > 0 ? r.credits : 0))
        bucket.tokens += total
      }
    }
    if (r.state === 'done') {
      live.tokens.prompt += prompt
      live.tokens.completion += completion
      live.tokens.cached += cached
      live.tokens.total += total
      finished++
      const model = String(r.model || r.requestedModel || '').trim()
      if (model) {
        const m = byModel[model] || (byModel[model] = { model: model, calls: 0, credits: 0, tokens: 0 })
        m.calls++
        m.credits = wbCreditRound(m.credits + (typeof r.credits === 'number' ? r.credits : 0))
        m.tokens += total
      }
    }
    const accountName = String(r.accountName || '').trim()
    if (accountName) {
      const a = byAccount[accountName] || (byAccount[accountName] = { account: accountName, calls: 0, ok: 0, failed: 0, credits: 0, tokens: 0 })
      a.calls++
      if (r.state === 'done') {
        a.ok++
        a.credits = wbCreditRound(a.credits + (typeof r.credits === 'number' ? r.credits : 0))
        a.tokens += total
      } else if (r.state === 'failed') a.failed++
    }
  }
  for (const key of Object.keys(credit.byAccount || {})) {
    const name = String(key).trim()
    if (!name) continue
    const a = byAccount[name] || (byAccount[name] = { account: name, calls: 0, ok: 0, failed: 0, credits: 0, tokens: 0 })
    if (!a.credits) a.credits = wbCreditRound(credit.byAccount[key])
  }
  live.successRate = finished + live.failed ? Math.round((finished / (finished + live.failed)) * 1000) / 10 : null
  live.avgDurationMs = timed ? Math.round(durationSum / timed) : null
  const sortUsage = (list) => list.sort((a, b) => b.credits - a.credits || b.tokens - a.tokens || b.calls - a.calls).slice(0, 8)
  return {
    type: 'usage',
    version: version,
    now: Date.now(),
    day: day,
    forward: wbForwardPublic(),
    accounts: accounts,
    creditUsage: credit,
    live: live,
    byModel: sortUsage(Object.keys(byModel).map((k) => byModel[k])),
    byAccount: sortUsage(Object.keys(byAccount).map((k) => byAccount[k])),
    byKind: Object.keys(byKind).map((k) => byKind[k]).sort((a, b) => b.calls - a.calls),
    hourly: hourly,
    hourlyRows: hourlyRows,
    rows: wbLivePageRows(rows.slice(0, 60), WB_LIVE_USAGE_MAX_BYTES),
    liveLimit: wbLiveLimit(),
  }
}

async function wbBuildSnapshot() {
  const now = Date.now()
  // The editable LAN relay key is generated once on first run; the snapshot only carries its tail.
  await wbEnsureAccessKey().catch(() => {})
  // Restore the last detected LAN addresses (no secrets) so the panel shows a LAN IP at once;
  // a fresh detection runs in the background on boot / when the panel asks.
  if (typeof wbNativeRestoreNet === 'function') await wbNativeRestoreNet().catch(() => {})
  // Independent storage reads run in parallel so opening the panel does not wait on a chain.
  // The account list is read once and shared with the live rows' token redaction.
  const accountPromise = wbListAccounts()
  const [settings, rawAccounts, rawLogins, savedJob, providerState, log, live, taskList, mediaTasks, routingState, quotaRows] = await Promise.all([
    wbReadSettings(),
    accountPromise,
    wbListLogins(),
    wbJob ? Promise.resolve(null) : wbReadJob(),
    wbStoreGet(WB_PROVIDER_STATE_KEY, {}),
    wbReadLog(60),
    wbLivePublic(WB_LIVE_SNAPSHOT_LIMIT, accountPromise),
    wbTaskListSnapshot(),
    wbMediaTasksListPublic(),
    wbStoreGet('routing-state', {}),
    wbQuotaUsageSnapshot(),
  ])
  const blocksByAccount = wbRouteActiveBlocks(routingState, rawAccounts, now)
  const quotaNames = {}
  for (const siteId of WB_SITE_IDS) {
    const rec = providerState && providerState[siteId]
    const rows = rec && rec.catalog && Array.isArray(rec.catalog.models) ? rec.catalog.models : []
    const map = {}
    for (const row of rows) if (row && row.id) map[row.id] = row.title || row.name || row.id
    quotaNames[siteId] = map
  }
  const accounts = rawAccounts.map((a) => {
    const opt = settings.routing && settings.routing.accounts ? settings.routing.accounts[a.id] : null
    return Object.assign(wbPublicAccount(a), {
      routingEnabled: wbRouteAccountEnabled(settings.routing, a.id),
      routingBlocks: blocksByAccount[a.id] || [],
      routingAutoDisabled: !!(opt && opt.autoDisabled === true && opt.enabled === false),
      routingAutoDisabledReason: opt && opt.autoDisabled === true && opt.enabled === false ? String(opt.autoDisabledReason || '') : '',
      modelLimits: wbQuotaModelLimits(a, quotaRows, routingState || {}, now, quotaNames[a.site] || {}),
      // The User-Agent the chat relay actually sends for this account (identity + build).
      userAgent: wbIdentityUserAgent(a),
    })
  })
  const logins = (rawLogins || [])
    .filter((l) => l.expiresAt > now)
    .map(wbPublicLogin)
  const job = wbJob ? wbPublicJob(wbJob) : savedJob || null
  const providers = wbMaskRelaySecrets(wbProviderPublic(providerState || {}, settings, now))
  const checkinTimes = wbParseTimes(settings.checkinTime)
  const taskTimesList = wbParseTimes(settings.taskTimes)
  const creditUsage = wbCreditPublic()
  return {
    version: WB_VERSION,
    now: now,
    busy: !!(wbJob && wbJob.state === 'running'),
    forward: wbForwardPublic(),
    live: wbLivePageRows(live, WB_LIVE_SNAPSHOT_MAX_BYTES),
    liveLimit: wbLiveLimit(),
    creditUsage: creditUsage,
    usage: wbUsageReport(creditUsage, rawAccounts),
    mcp: wbMcpPublic(),
    accounts: accounts,
    logins: logins,
    job: job,
    log: log,
    providers: providers,
    taskList: taskList,
    mediaTasks: mediaTasks,
    settings: {
      autoCheckin: settings.autoCheckin,
      checkinTime: settings.checkinTime,
      checkinTimes: checkinTimes,
      autoTasks: settings.autoTasks,
      taskTimes: settings.taskTimes,
      taskTimesList: taskTimesList,
      skillShare: settings.skillShare,
      buddyAuto: settings.buddyAuto,
      campaignApp: settings.campaignApp === true,
      notify: settings.notify,
      registerProviders: settings.registerProviders,
      statusbarPin: settings.statusbarPin !== false,
      liveLimit: wbLiveLimitOf(settings.liveLimit),
      mediaCatalog: !!(settings.media && settings.media.models !== false),
      routing: settings.routing,
      nonChatTitles: {
        workbuddy: 'WorkBuddy 国内版',
        'workbuddy-ai': 'WorkBuddy AI 国际版',
      },
    },
    relay: {
      origin: wbForwardOrigin(),
      defaultOrigin: 'http://127.0.0.1:' + WB_RELAY_DEFAULT_PORT,
    },
    // LAN access summary without the key or the listener secret (the Settings page asks for the
    // full addresses + key with `access.get`, which returns them in an `access` message only).
    access: wbAccessSummary(settings),
    native: typeof wbNativePublic === 'function' ? wbNativePublic() : null,
    schedule: {
      nextCheckin: settings.autoCheckin ? wbNextAt(checkinTimes, now) : null,
      nextTasks: settings.autoTasks ? wbNextAt(taskTimesList, now) : null,
    },
    actions: Object.keys(WB_ACTION_LABELS).map((id) => ({ id: id, label: WB_ACTION_LABELS[id] })),
    sites: WB_SITE_IDS.map((id) => ({
      id: id,
      name: WB_SITES[id].nameZh,
      short: WB_SITES[id].short,
      providerName: WB_SITES[id].providerName,
    })),
  }
}

async function wbResolveAccounts(sel) {
  const all = await wbListAccounts()
  if (sel && typeof sel.id === 'string' && sel.id) return all.filter((a) => a.id === sel.id)
  if (sel && Array.isArray(sel.ids) && sel.ids.length) return all.filter((a) => sel.ids.indexOf(a.id) >= 0)
  if (sel && typeof sel.account === 'string' && sel.account) return all.filter((a) => a.id === sel.account || a.name === sel.account)
  return all
}

async function wbHandleUiMessage(message, frame) {
  const msg = message && typeof message === 'object' ? message : {}
  const to = frame !== undefined && frame !== null ? { frame: frame } : { view: 'panel' }
  const reply = (payload) => kettu.call('ui.postMessage', payload, to)
  const snapReply = async (extra) => {
    const data = await wbBuildSnapshot()
    await reply(Object.assign({ type: 'snapshot', data: data }, extra || {}))
    await wbUpdateStatus(data)
    await wbRefreshNativeViews()
  }
  const type = String(msg.type || '')

  if (type === 'hello' || type === 'snapshot') return await snapReply()
  if (type === 'accounts.autoRefresh') {
    // Answer immediately with the cached snapshot (the page opens instantly), then refresh
    // usable accounts in the background and push the updated snapshot to every open panel.
    const data = await wbBuildSnapshot()
    await reply({ type: 'snapshot', data: data })
    await wbUpdateStatus(data)
    wbAutoRefreshAccounts().catch((e) => console.error('auto refresh: ' + (e && e.message)))
    return
  }
  if (type === 'tasks.list') {
    // Live task list for the Tasks tab: cached 15 s per account; force=true refreshes now.
    const data = await wbTaskListPublic({ force: msg.force === true, accountId: msg.accountId ? String(msg.accountId) : undefined })
    return await reply({ type: 'tasklist', data: data })
  }
  if (type === 'key.add') {
    let account
    try {
      account = await wbAddKeyAccount(String(msg.site || ''), String(msg.key || ''))
    } catch (e) {
      return await reply({ type: 'error', message: wbScrubText(e.message || String(e), null) })
    }
    await wbEnsureProviders(true).catch(() => {})
    await reply({ type: 'toast', tone: 'ok', message: '已添加 ' + wbSite(account.site).nameZh + ' API Key 账号' })
    return await snapReply()
  }
  if (type === 'media.tasks') {
    return await reply({ type: 'media.tasks', data: await wbMediaTasksListPublic() })
  }
  if (type === 'media.poll') {
    const id = String(msg.id || '')
    const tasks = await wbMediaTasksLoad()
    const task = tasks.find((t) => t.id === id)
    if (!task) return await reply({ type: 'error', message: '任务不存在' })
    await wbMediaPollTask(task, { force: true })
    return await reply({ type: 'media.tasks', data: await wbMediaTasksListPublic() })
  }
  if (type === 'media.cancel') {
    const id = String(msg.id || '')
    const tasks = await wbMediaTasksLoad()
    const task = tasks.find((t) => t.id === id)
    if (!task) return await reply({ type: 'error', message: '任务不存在' })
    if (task.status === 'queued' || task.status === 'running') {
      task.status = 'cancelled'
      task.error = 'cancelled before polling（上游已受理，仍可能跑完并计费）'
      task.completed_at = Math.floor(Date.now() / 1000)
      await wbMediaTasksSave()
    }
    return await reply({ type: 'media.tasks', data: await wbMediaTasksListPublic() })
  }
  if (type === 'live.poll') {
    const accounts = await wbListAccounts()
    const rows = await wbLivePublic(undefined, accounts)
    const credit = wbCreditPublic()
    return await reply({ type: 'live', rows: wbLivePageRows(rows), creditUsage: credit, usage: wbUsageReport(credit, accounts), liveLimit: wbLiveLimit() })
  }
  // How many recent live rows to keep: validated (50–2000), saved in prefs and applied at once
  // to the in-memory buffer, storage and every open page.
  if (type === 'live.limit') {
    const raw = msg.limit
    const n = typeof raw === 'number' ? raw : Number(String(raw === undefined || raw === null ? '' : raw).trim())
    if (!Number.isFinite(n) || n < WB_LIVE_LIMIT_MIN || n > WB_LIVE_LIMIT_MAX || Math.floor(n) !== n) {
      return await reply({ type: 'error', message: '保留条数需为 ' + WB_LIVE_LIMIT_MIN + '–' + WB_LIVE_LIMIT_MAX + ' 之间的整数' })
    }
    await wbSavePrefs({ liveLimit: wbLiveLimitOf(n) })
    await wbLiveApplyLimit(n)
    const accounts = await wbListAccounts()
    const credit = wbCreditPublic()
    await reply({ type: 'toast', tone: 'ok', message: '实时记录将保留最近 ' + wbLiveLimitOf(n) + ' 条' })
    return await reply({ type: 'live', rows: wbLivePageRows(await wbLivePublic(undefined, accounts)), creditUsage: credit, usage: wbUsageReport(credit, accounts), liveLimit: wbLiveLimitOf(n) })
  }
  // The session side panel's own view: one read-only summary assembled from the same
  // live rows, daily credit totals and account list, so it never opens the full panel.
  if (type === 'usage.poll') return await reply(await wbSidebarUsage())
  if (type === 'live.clear') {
    await wbLiveClear()
    return await reply({ type: 'live', rows: [], creditUsage: wbCreditPublic(), usage: wbUsageReport(wbCreditPublic(), wbLiveAccountsCache), liveLimit: wbLiveLimit() })
  }

  if (type === 'login.start') {
    const login = await wbLoginStart(String(msg.site || ''))
    let opened = false
    try {
      await kettu.call('system.open', login.url)
      opened = true
    } catch (e) {
      opened = false
    }
    await wbLog('开始登录 ' + wbSite(login.site).nameZh + (opened ? '（已在浏览器打开登录页）' : '（请手动打开登录页）'), 'info')
    await reply({ type: 'login.started', login: wbPublicLogin(login), opened: opened })
    return await snapReply()
  }

  if (type === 'login.open') {
    const login = await wbLoadLogin(String(msg.id || ''))
    if (!login) return await reply({ type: 'error', message: '登录已结束，请重新开始添加账号' })
    if (Date.now() > login.expiresAt) return await reply({ type: 'error', message: '登录已超时，请重新开始添加账号' })
    try {
      await kettu.call('system.open', login.url)
    } catch (e) {
      return await reply({ type: 'error', message: '无法打开浏览器：' + (e.message || e) })
    }
    return await reply({ type: 'toast', tone: 'ok', message: '已在浏览器打开登录页' })
  }

  if (type === 'login.poll') {
    const login = await wbLoadLogin(String(msg.id || ''))
    if (!login) {
      await reply({ type: 'login.gone' })
      return await snapReply()
    }
    if (Date.now() > login.expiresAt) {
      await wbRemoveLogin(login.id)
      await reply({ type: 'login.expired' })
      return await snapReply()
    }
    let got
    try {
      got = await wbLoginPollSafe(login)
    } catch (e) {
      const text = wbScrubText((e && (e.said || e.message)) || String(e), null)
      const dropped = wbDropped(e)
      if (!dropped) await wbRemoveLogin(login.id)
      await wbLog('登录失败：' + text, 'error')
      await reply({ type: 'login.error', id: login.id, message: text, retryable: dropped })
      return await snapReply()
    }
    if (got.status === 'pending') return await reply({ type: 'login.pending', id: login.id })
    const account = got.account
    const refresh = await wbRefreshAccount(account).catch(() => null)
    await wbEnsureProviders(true).catch(() => {})
    await reply({
      type: 'login.done',
      id: login.id,
      account: wbPublicAccount((await wbLoadAccount(account.id)) || account),
      refresh: refresh ? refresh.text : '',
    })
    await wbNotify('WorkBuddy 已登录', (account.name || 'WorkBuddy') + '（' + wbSite(account.site).nameZh + '）')
    return await snapReply()
  }

  if (type === 'login.cancel') {
    await wbRemoveLogin(String(msg.id || ''))
    return await snapReply()
  }

  if (type === 'account.remove') {
    const account = await wbLoadAccount(String(msg.id || ''))
    if (account) {
      await wbRemoveAccount(account.id)
      await wbLog('已移除账号 ' + (account.name || account.id), 'info')
      await wbEnsureProviders(true).catch(() => {})
    }
    return await snapReply()
  }

  if (type === 'account.import') {
    let result
    try {
      result = await wbImportAccounts(msg.text, msg.kind === 'url' ? 'url' : 'file')
    } catch (e) {
      return await reply({ type: 'error', message: wbScrubText(e && e.message ? e.message : String(e), null) })
    }
    if (!result.ok) return await reply({ type: 'error', message: result.message })
    await wbEnsureProviders(true).catch(() => {})
    await reply({ type: 'toast', tone: 'ok', message: result.message })
    return await snapReply()
  }

  if (type === 'account.importPath') {
    // Tier 3: read a local account-export file the user picked with the system file dialog in
    // the panel. The companion reads only regular files ≤ 2 MB, read-only; the text is parsed
    // by the same importer (tokens never reach logs or messages).
    const path = String(msg.path || '').trim()
    if (!path) return await reply({ type: 'error', message: '请选择要导入的账号文件' })
    let got
    try {
      got = await wbNativeRequest('importRead', { path: path, maxBytes: WB_NATIVE_IMPORT_MAX_BYTES }, 5000)
    } catch (e) {
      return await reply({ type: 'error', message: '无法读取账号文件：' + wbScrubText(e && e.message ? e.message : String(e), null) })
    }
    const text = got && typeof got.text === 'string' ? got.text : ''
    if (!text) return await reply({ type: 'error', message: '账号文件不是 UTF-8 文本或为空' })
    if (text.length > WB_IMPORT_TEXT_MAX) return await reply({ type: 'error', message: '账号文件过大（最多 1 MB）' })
    let result
    try {
      result = await wbImportAccounts(text, 'file')
    } catch (e) {
      return await reply({ type: 'error', message: wbScrubText(e && e.message ? e.message : String(e), null) })
    }
    if (!result.ok) return await reply({ type: 'error', message: result.message })
    await wbEnsureProviders(true).catch(() => {})
    await reply({ type: 'toast', tone: 'ok', message: result.message })
    return await snapReply()
  }

  if (type === 'account.identity') {
    if (WB_IDENTITIES.indexOf(msg.identity) < 0) return await reply({ type: 'error', message: '未知的转发身份' })
    const account = await wbLoadAccount(String(msg.id || ''))
    if (!account) return await reply({ type: 'error', message: '账号不存在' })
    account.identity = msg.identity
    await wbSaveAccount(account)
    if (!account.expired && !wbIsKeyAccount(account)) await wbRefreshAccount(account).catch(() => {})
    return await snapReply()
  }

  if (type === 'account.toggle') {
    const id = String(msg.id || '')
    const account = await wbLoadAccount(id)
    if (!account) return await reply({ type: 'error', message: '账号不存在' })
    const enabled = msg.enabled === true
    await wbSavePrefs((current) => {
      const routing = wbRoutePrefs(current.routing)
      const prev = routing.accounts[id] || { enabled: true, order: 0, weight: 1, models: {} }
      const next = Object.assign({}, prev, { enabled: enabled })
      // A manual switch-on clears the automatic revoked-account flag.
      if (enabled) { delete next.autoDisabled; delete next.autoDisabledReason; delete next.autoDisabledAt }
      routing.accounts[id] = next
      return { routing: routing }
    })
    if (enabled) {
      // Switching an account back on retries recovered cooldowns/unknown restrictions; a fresh
      // account refresh then confirms the balance and lifts a positive-balance block.
      await wbRouteRecover(id).catch(() => {})
      if (!account.expired && !wbIsKeyAccount(account)) await wbRefreshAccount(account).catch(() => {})
    }
    return await snapReply()
  }

  if (type === 'account.refresh') {
    const account = await wbLoadAccount(String(msg.id || ''))
    if (!account) return await reply({ type: 'error', message: '账号不存在' })
    const res = await wbRefreshAccount(account)
    await reply({ type: 'toast', tone: res.ok ? 'ok' : 'error', message: (account.name || '账号') + '：' + res.text })
    return await snapReply()
  }

  if (type === 'checkin.run') {
    const accounts = (await wbResolveAccounts(msg)).filter((a) => !a.expired)
    if (!accounts.length) return await reply({ type: 'error', message: '没有可签到的账号（已过期的账号需要重新登录）' })
    const started = await wbStartJob({ kind: 'checkin', accountIds: accounts.map((a) => a.id), trigger: 'manual' })
    if (started.error) return await reply({ type: 'error', message: started.error })
    return await reply({ type: 'job.started', job: started.job })
  }

  if (type === 'refresh.run') {
    const accounts = (await wbResolveAccounts(msg)).filter((a) => !a.expired)
    if (!accounts.length) return await reply({ type: 'error', message: '没有可刷新的账号' })
    const started = await wbStartJob({ kind: 'refresh', accountIds: accounts.map((a) => a.id), trigger: 'manual' })
    if (started.error) return await reply({ type: 'error', message: started.error })
    return await reply({ type: 'job.started', job: started.job })
  }

  if (type === 'tasks.run') {
    const action = String(msg.action || 'all')
    // A specific task from the live list: action 'task' (growth code, or campaign task code /
    // "<campaign>/<task>" with optional campaign + includeApp), 'campaign' (one campaign or
    // all of them), or 'campaign_claim' (claim a reached campaign task now).
    const taskCode = String(msg.task || '').trim()
    const campaign = msg.campaign ? String(msg.campaign) : ''
    if (action === 'campaign_claim') {
      if (!campaign || !taskCode) return await reply({ type: 'error', message: '缺少活动任务信息' })
      const accs = (await wbResolveAccounts(msg)).filter((a) => !a.expired && !a.intl && !wbIsKeyAccount(a))
      if (!accs.length) return await reply({ type: 'error', message: '没有可领取活动任务的账号' })
      const lines = []
      let anyClaimed = false
      for (const acc of accs) {
        try {
          const data = await wbCampaignTasks(acc, campaign).catch(() => null)
          const plist = ((data && data.progress) || []).find((p) => p && p.task_code === taskCode)
          if (plist && plist.claimed_at) {
            lines.push((acc.name || acc.id) + '：已领过')
            continue
          }
          const tdef = ((data && data.tasks) || []).find((t) => t && t.task_code === taskCode)
          // need_view !== false requires the viewed mark before a claim is accepted.
          if (data && (!tdef || tdef.need_view !== false)) {
            try { await wbCampaignViewed(acc, campaign, taskCode) } catch (e) { if (e && (e.restricted || e.limited || e.closed)) throw e }
          }
          const got = await wbCampaignClaim(acc, campaign, taskCode)
          if (got.claimed) {
            anyClaimed = true
            lines.push((acc.name || acc.id) + '：已领取')
            await wbRefreshAfterAction(acc)
          } else {
            lines.push((acc.name || acc.id) + '：' + (got.said || '未领取'))
          }
        } catch (e) {
          lines.push((acc.name || acc.id) + '：' + wbScrubText(e.said || e.message, acc))
        }
      }
      await wbTaskListRefresh({ force: true }).catch(() => {})
      await reply({ type: 'toast', tone: anyClaimed || lines.length ? 'ok' : 'error', message: lines.join('；') })
      return await snapReply()
    }
    if (!WB_ACTION_LABELS[action]) return await reply({ type: 'error', message: '未知的任务动作：' + action })
    if (action === 'task' && !taskCode) return await reply({ type: 'error', message: '请填写任务码' })
    const accounts = (await wbResolveAccounts(msg)).filter((a) => !a.expired)
    if (!accounts.length) return await reply({ type: 'error', message: '没有可用的账号（已过期的账号需要重新登录）' })
    // The App campaign conversation spends credits, so it only runs when the request says so
    // (the panel sends includeApp after its explicit confirmation) or the switch is on.
    const started = await wbStartJob({ kind: 'tasks', action: action, task: taskCode, campaign: campaign, includeApp: msg.includeApp === true ? true : undefined, accountIds: accounts.map((a) => a.id), trigger: 'manual' })
    if (started.error) return await reply({ type: 'error', message: started.error })
    return await reply({ type: 'job.started', job: started.job })
  }

  if (type === 'provider.sync') {
    await wbEnsureProviders(true)
    const data = await wbBuildSnapshot()
    const providers = data.providers || {}
    const failed = WB_SITE_IDS.map((id) => providers[id]).find((p) => p && p.enabled && p.hasAccounts && (p.placeholder === 'error' || p.catalogStale))
    if (failed) await reply({ type: 'toast', tone: 'error', message: '同步模型目录未完成：' + (failed.lastError || '读取失败') })
    else await reply({ type: 'toast', tone: 'ok', message: '已同步模型供应商与模型目录' })
    await reply({ type: 'snapshot', data: data })
    await wbUpdateStatus(data)
    return
  }

  // ---- LAN access (0.4.25; 0.4.26 fixed /workbuddy path + real LAN IP) ---------------------
  // The full key and the keyed addresses go only in the `access` reply to the Settings page
  // that asked for them; snapshots carry only the secret-free summary (wbAccessSummary).
  if (type === 'access.get') {
    await wbEnsureAccessKey().catch(() => {})
    return await reply({ type: 'access', data: wbAccessInfo(await wbReadSettings()) })
  }
  if (type === 'access.detect') {
    // Re-read the real LAN IPv4 addresses from the native companion (saved in memory + storage;
    // never in the snapshot's secret fields). Falls back to the typed IP when unavailable.
    const net = await wbNativeRefreshNet(true)
    const data = await wbBuildSnapshot()
    const detected = !!net.primary
    await reply({ type: 'access', data: wbAccessInfo(await wbReadSettings()) })
    await reply({
      type: 'toast',
      tone: detected ? 'ok' : 'error',
      message: detected ? '已读取本机局域网 IP：' + net.primary : '未读到局域网 IP（原生伴随程序不可用或没有局域网网卡）',
    })
    await reply({ type: 'snapshot', data: data })
    await wbUpdateStatus(data)
    await wbReverseSync(await wbReadSettings())
    return
  }
  if (type === 'access.save') {
    const patch = {}
    let changed = false
    if (msg.lan !== undefined) {
      patch.lan = msg.lan === true
      changed = true
    }
    // 0.5.0: the manual override can also be cleared in one step (back to auto-detected IP).
    if (msg.auto === true) {
      patch.lanIp = ''
      changed = true
    }
    if (msg.key !== undefined) {
      const key = wbAccessKeyClean(msg.key)
      if (!key) return await reply({ type: 'error', message: '密钥需为 ' + WB_ACCESS_KEY_MIN + '–' + WB_ACCESS_KEY_MAX + ' 位，只能包含字母、数字和 . _ -' })
      patch.key = key
      changed = true
    }
    if (msg.lanIp !== undefined) {
      // Empty clears the manual override (auto-detection applies again); otherwise it must be a
      // private / CGNAT / link-local IPv4.
      const raw = String(msg.lanIp === null ? '' : msg.lanIp).trim()
      const ip = wbAccessLanIpClean(raw)
      if (raw && !ip) return await reply({ type: 'error', message: '本机局域网 IP 需为局域网 IPv4 地址，例如 192.168.1.10、10.0.0.5 或 172.16.0.8（不含端口和路径）' })
      patch.lanIp = ip
      changed = true
    }
    if (!changed) return await reply({ type: 'error', message: '没有要保存的局域网访问设置' })
    const prev = await wbLoadPrefs()
    await wbSaveAccess(patch)
    if (patch.key !== undefined && patch.key !== prev.access.key) await wbLog('已更新局域网访问密钥', 'info')
    if (patch.lanIp !== undefined && patch.lanIp !== prev.access.lanIp) await wbLog(patch.lanIp ? '已更新本机局域网 IP：' + patch.lanIp : '已清除本机局域网 IP', 'info')
    if (patch.lan !== undefined && patch.lan !== prev.access.lan && patch.key === undefined) await wbLog('局域网访问偏好已' + (patch.lan ? '开启' : '关闭') + '（还需在插件页打开 Allow from your local network）', 'info')
    await reply({ type: 'access', data: wbAccessInfo(await wbReadSettings()) })
    // Re-plan the fixed-address proxy: binding only the LAN interface while LAN access is on,
    // stopping it and returning to 127.0.0.1 only when LAN access is off.
    await wbReverseSync(await wbReadSettings())
    await reply({ type: 'access', data: wbAccessInfo(await wbReadSettings()) })
    const data = await wbBuildSnapshot()
    await reply({ type: 'snapshot', data: data })
    await wbUpdateStatus(data)
    return
  }
  if (type === 'access.regenerate') {
    const key = await wbAccessKeyGenerate()
    await wbSaveAccess({ key: key })
    await wbLog('已重新生成局域网访问密钥（旧密钥立即失效）', 'info')
    await reply({ type: 'access', data: wbAccessInfo(await wbReadSettings()) })
    await reply({ type: 'toast', tone: 'ok', message: '已重新生成密钥，旧密钥已失效' })
    const data = await wbBuildSnapshot()
    await reply({ type: 'snapshot', data: data })
    await wbUpdateStatus(data)
    return
  }
  if (type === 'access.copy') {
    // Copy is built server-side from the live key and listener path; the page never sends a secret back.
    const text = wbAccessCopyText(wbAccessInfo(await wbReadSettings()), msg)
    if (!text) return await reply({ type: 'error', message: '没有可复制的地址或密钥' })
    try {
      await kettu.call('system.clipboard.write', text)
      return await reply({ type: 'toast', tone: 'ok', message: '已复制到剪贴板' })
    } catch (e) {
      return await reply({ type: 'error', message: '无法写入剪贴板：' + wbScrubText(e && e.message ? e.message : String(e), null) })
    }
  }
  if (type === 'provider.refresh') {
    const siteId = String(msg.site || '')
    if (siteId && !WB_SITES[siteId]) return await reply({ type: 'error', message: '未知的版本：' + siteId })
    // Re-read the real /v3/config catalogue for this build (or both) and re-inject it.
    const state = await wbEnsureProviders(true, siteId || '')
    const data = await wbBuildSnapshot()
    const providers = data.providers || {}
    const targets = siteId ? [siteId] : WB_SITE_IDS
    const failed = targets.map((id) => providers[id]).find((p) => p && p.enabled && p.hasAccounts && (p.placeholder === 'error' || p.catalogStale || (!p.registered && p.lastError)))
    if (failed) await reply({ type: 'toast', tone: 'error', message: (failed.name || '模型目录') + ' 刷新失败：' + (failed.lastError || '读取失败') })
    else await reply({ type: 'toast', tone: 'ok', message: siteId ? (WB_SITES[siteId].nameZh + ' 模型目录已刷新') : '已刷新模型目录与注入状态' })
    await reply({ type: 'snapshot', data: data })
    await wbUpdateStatus(data)
    await wbRefreshNativeViews()
    return
  }

  if (type === 'prefs.save') {
    const input = msg.prefs && typeof msg.prefs === 'object' ? msg.prefs : {}
    const patch = {}
    const scopes = { tasks: ['autoCheckin', 'checkinTime', 'autoTasks', 'taskTimes', 'skillShare', 'buddyAuto', 'campaignApp'], models: ['registerProviders', 'mediaCatalog'], general: ['notify'], live: ['liveLimit'] }
    const allowed = scopes[msg.scope]
    if ((!allowed || allowed.includes('liveLimit')) && input.liveLimit !== undefined) {
      const n = typeof input.liveLimit === 'number' ? input.liveLimit : Number(String(input.liveLimit).trim())
      if (!Number.isFinite(n) || n < WB_LIVE_LIMIT_MIN || n > WB_LIVE_LIMIT_MAX || Math.floor(n) !== n) return await reply({ type: 'error', message: '保留条数需为 ' + WB_LIVE_LIMIT_MIN + '–' + WB_LIVE_LIMIT_MAX + ' 之间的整数' })
      patch.liveLimit = wbLiveLimitOf(n)
    }
    for (const key of ['autoCheckin', 'autoTasks', 'skillShare', 'buddyAuto', 'campaignApp', 'notify', 'registerProviders']) {
      if ((!allowed || allowed.includes(key)) && input[key] !== undefined) patch[key] = input[key] === true
    }
    if ((!allowed || allowed.includes('mediaCatalog')) && input.mediaCatalog !== undefined) patch.media = { models: input.mediaCatalog === true }
    for (const key of ['checkinTime', 'taskTimes']) {
      if ((!allowed || allowed.includes(key)) && input[key] !== undefined) {
        const text = String(input[key] || '').trim()
        if (!text) return await reply({ type: 'error', message: (key === 'checkinTime' ? '签到时间' : '任务时段') + '不能为空，例如 09:05' })
        if (!wbParseTimes(text).length) return await reply({ type: 'error', message: (key === 'checkinTime' ? '签到时间' : '任务时段') + '格式应为 HH:MM（多个用逗号分隔），例如 09:05 或 09:15,21:15' })
        patch[key] = text
      }
    }
    await wbSavePrefs(patch)
    if (patch.liveLimit !== undefined) await wbLiveApplyLimit(patch.liveLimit)
    await wbEnsureProviders(false)
    const data = await wbBuildSnapshot()
    await reply({ type: 'toast', tone: 'ok', message: '设置已保存' })
    await reply({ type: 'snapshot', data: data })
    await wbUpdateStatus(data)
    return
  }

  if (type === 'statusbar.pin') {
    await wbSavePrefs({ statusbarPin: msg.enabled === true })
    await wbPushStatusSlot(typeof msg.locale === 'string' ? msg.locale : '')
    return await snapReply()
  }

  if (type === 'routing.save') {
    await wbSavePrefs({ routing: wbRoutePrefs(msg.routing) })
    return await snapReply()
  }

  if (type === 'models.save') {
    const siteId = String(msg.site || '')
    if (!WB_SITES[siteId]) return await reply({ type: 'error', message: '未知的版本：' + siteId })
    let ids = null
    if (Array.isArray(msg.ids)) {
      ids = []
      for (const raw of msg.ids) {
        const id = String(raw || '').trim()
        if (id && ids.indexOf(id) < 0) ids.push(id)
      }
    } else if (msg.ids !== null && msg.ids !== undefined) {
      return await reply({ type: 'error', message: 'ids 必须是模型 id 列表或 null' })
    }
    await wbSavePrefs({ models: { [siteId]: ids } })
    await wbEnsureProviders(false)
    await wbLog('已更新 ' + wbSite(siteId).nameZh + ' 的模型选择：' + (ids === null ? '全部模型' : ids.length + ' 个模型'), 'info')
    const data = await wbBuildSnapshot()
    await reply({ type: 'toast', tone: 'ok', message: '模型选择已保存' })
    await reply({ type: 'snapshot', data: data })
    await wbUpdateStatus(data)
    return
  }

  if (type === 'log.clear') {
    await wbClearLog()
    return await snapReply()
  }

  return await reply({ type: 'error', message: '未知操作：' + type })
}
