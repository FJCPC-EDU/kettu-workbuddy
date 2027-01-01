// kettu-workbuddy — the snapshot the panel shows and the ui.message protocol
// between the panel page (sh.kettu/ui/panel.js) and this script.
// Nothing here returns an access or refresh token.

'use strict'

// Only login.start can name a target account. The other login actions use
// the pending approval ID. Explicit invalid selectors must never add an account.
function wbLoginTarget(msg) {
  const has = key => Object.prototype.hasOwnProperty.call(msg, key)
  if (!has('accountId') && !has('id')) return undefined
  const target = has('accountId') ? msg.accountId : msg.id
  if (typeof target !== 'string' || !/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,99}$/.test(target) ||
      Object.prototype.hasOwnProperty.call(Object.prototype, target) || (has('id') && msg.id !== target)) {
    throw wbErr('重新登录的目标账号无效，请重新选择')
  }
  return target
}

function wbPublicLogin(login) {
  return {
    id: login.id,
    site: login.site,
    siteName: wbSite(login.site).nameZh,
    ...(login.accountId ? { accountId: login.accountId } : {}),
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

/** Read-only summary for the session side panel's live usage view. */
async function wbSidebarUsage() {
  const day = wbDay()
  const accountPromise = wbListAccounts()
  const [rawAccounts, rows, storedPrefs] = await Promise.all([accountPromise, wbLivePublic(undefined, accountPromise), wbStoreGet('prefs', null)])
  const prefs = wbNormalizePrefs(storedPrefs)
  const accounts = rawAccounts.map(a => {
    const row = wbPublicAccount(a, rawAccounts)
    return { id: row.id, name: row.name, needsLogin: row.needsLogin, site: row.site, siteShort: row.siteShort, intl: row.intl,
      expired: row.expired, disabled: row.disabled, authPaused: row.authPaused, authState: row.authState, chatAuthorized: row.chatAuthorized,
      chatAvailable: wbAccountChatAvailable(a, prefs.routing), routingEnabled: wbRouteAccountEnabled(prefs.routing, a.id) }
  })
  const credit = wbCreditCurrent()
  const stats = credit.metrics
  const active = rows.filter((r) => r.state === 'running' && !wbLiveDiagnostic(r) && wbDay(r.startedAt) === day)
  const running = active.length
  const finished = stats.done + stats.failed
  const live = {
    calls: finished + running,
    running: running,
    done: stats.done,
    failed: stats.failed,
    successRate: finished ? Math.round(stats.done / finished * 1000) / 10 : null,
    avgDurationMs: stats.timed ? Math.round(stats.duration / stats.timed) : null,
    tokens: stats.tokens,
  }
  const sortUsage = (list) => list.sort((a, b) => b.credits - a.credits || b.tokens - a.tokens || b.calls - a.calls).slice(0, 8)
  const activeAccounts = new Map()
  for (const r of active) {
    const key = wbCreditAccountKey(r)
    if (key) activeAccounts.set(key, (activeAccounts.get(key) || 0) + 1)
  }
  const accountKeys = new Set([...Object.keys(stats.accounts), ...Object.keys(credit.byAccount), ...activeAccounts.keys()])
  const byAccount = [...accountKeys].map((key) => {
    const who = wbCreditAccountLabel(key, rawAccounts, credit.accountLabels)
    return Object.assign({ accountId: who.id, account: who.name, site: who.site, ok: 0, failed: 0, tokens: 0 }, stats.accounts[key], { credits: credit.byAccount[key] || 0, calls: (stats.accounts[key] && stats.accounts[key].calls || 0) + (activeAccounts.get(key) || 0) })
  })
  // In-progress requests only affect today's live view, not the persisted terminal counters.
  const hourly = stats.hourly.map((hour) => Object.assign({}, hour))
  for (const r of active) hourly[wbHour(r.startedAt)].calls++
  const modelKeys = new Set([...Object.keys(stats.models), ...Object.keys(credit.byModel)])
  return {
    type: 'usage',
    version: WB_VERSION,
    now: Date.now(),
    day: day,
    forward: wbForwardPublic(rawAccounts),
    accounts: accounts,
    creditUsage: { total: credit.total, estimated: credit.estimated, count: credit.count },
    live: live,
    byModel: sortUsage([...modelKeys].map((model) => Object.assign({ model: model, calls: 0, tokens: 0 }, stats.models[model], { credits: credit.byModel[model] || (stats.models[model] && stats.models[model].credits) || 0 }))),
    byAccount: sortUsage(byAccount),
    byKind: Object.keys(stats.kinds).map((kind) => Object.assign({ kind: kind }, stats.kinds[kind])).sort((a, b) => b.calls - a.calls),
    hourly: hourly,
    hourlyRows: hourly.reduce((n, hour) => n + hour.calls, 0),
    rows: wbLivePageRows(rows.slice(0, 60), WB_LIVE_USAGE_MAX_BYTES),
    liveLimit: wbLiveLimit(),
  }
}

async function wbBuildSnapshot(preview) {
  // The first view must see both halves of a recovered task checkpoint or hold.
  if (!preview && wbBootJobPending) await wbBootJobPending
  const now = Date.now()
  // The editable LAN relay key is generated once on first run; the snapshot only carries its tail.
  if (!preview) await wbEnsureAccessKey().catch(() => {})
  // Restore the last detected LAN addresses (no secrets) so the panel shows a LAN IP at once;
  // a fresh detection runs in the background on boot / when the panel asks.
  if (!preview && typeof wbNativeRestoreNet === 'function') await wbNativeRestoreNet().catch(() => {})
  // Independent storage reads run in parallel so opening the panel does not wait on a chain.
  // The account list is read once and shared with the live rows' token redaction.
  // A backup preview must not start probes, reconcile media or flush ledgers.
  const accountPromise = preview ? Promise.resolve(preview.accounts) : wbListAccounts()
  const [settings, rawAccounts, rawLogins, savedJob, savedProviders, log, live, mediaTasks, routingState, quotaRows, tasksState] = await Promise.all([
    preview ? preview.settings : wbReadSettings(),
    accountPromise,
    wbListLogins(),
    wbJob ? Promise.resolve(null) : wbReadJob(),
    wbStoreGet(WB_PROVIDER_STATE_KEY, {}),
    wbReadLog(60),
    preview ? preview.live : wbLivePublic(WB_LIVE_SNAPSHOT_LIMIT, accountPromise),
    preview ? preview.mediaTasks : wbMediaTasksListPublic(),
    wbStoreGet('routing-state', {}),
    preview ? preview.quota : wbQuotaUsageSnapshot(accountPromise),
    accountPromise.then(wbTasksLoad),
  ])
  const blocksByAccount = wbRouteActiveBlocks(routingState, rawAccounts, now)
  const providerState = await wbScopedProviders(savedProviders, rawAccounts)
  const quotaNames = {}
  for (const siteId of WB_SITE_IDS) {
    const rec = providerState && providerState[siteId]
    const rows = rec?.scope === wbCatalogScope(rawAccounts, siteId) && Array.isArray(rec.catalog?.models) ? rec.catalog.models : []
    const map = {}
    for (const row of rows) if (row && row.id) map[row.id] = row.title || row.name || row.id
    quotaNames[siteId] = map
  }
  const accounts = rawAccounts.map((a) => {
    const opt = settings.routing && settings.routing.accounts ? settings.routing.accounts[a.id] : null
    const account = wbPublicAccount(a, rawAccounts)
    const task = tasksState.accounts[a.id]
    if (tasksState.restricted?.[a.id] === wbDay(now) || task?.restrictedDay === wbDay(now)) {
      account.taskPauseUntil = Math.max(account.taskPauseUntil, wbRouteNextBeijingMidnight(now))
      account.taskPauseKind = 'restricted'
    } else if (task?.pauseUntil && task.pauseUntil > Math.max(account.taskPauseUntil, now)) {
      account.taskPauseUntil = task.pauseUntil
      account.taskPauseKind = 'cooldown'
    }
    return Object.assign(account, {
      routingEnabled: wbRouteAccountEnabled(settings.routing, a.id),
      chatAvailable: wbAccountChatAvailable(a, settings.routing, blocksByAccount[a.id] || []),
      routingBlocks: blocksByAccount[a.id] || [],
      routingAutoDisabled: !!(opt && opt.autoDisabled === true && opt.enabled === false),
      routingAutoDisabledReason: opt && opt.autoDisabled === true && opt.enabled === false ? String(opt.autoDisabledReason || '') : '',
      modelLimits: wbQuotaModelLimits(a, quotaRows, routingState || {}, now, quotaNames[a.site] || {}),
    })
  })
  const logins = (rawLogins || [])
    .filter((l) => l.expiresAt > now)
    .map(wbPublicLogin)
  const job = wbPublicJob(wbJob || savedJob)
  const providers = wbMaskRelaySecrets(wbProviderPublic(providerState || {}, settings, now, rawAccounts))
  const checkinTimes = wbParseTimes(settings.checkinTime)
  const creditUsage = preview ? preview.creditUsage : wbCreditPublic()
  const workbuddyStatus = preview ? wbInstallStatus || null : await wbWorkBuddyStatus()
  return {
    version: WB_VERSION,
    now: now,
    busy: !!(wbJob && wbJob.state === 'running'),
    forward: wbForwardPublic(rawAccounts),
    live: wbLivePageRows(live, WB_LIVE_SNAPSHOT_MAX_BYTES),
    liveLimit: wbLiveLimit(),
    creditUsage: creditUsage,
    usage: wbUsageReport(creditUsage, rawAccounts),
    mcp: wbMcpPublic(),
    accounts: accounts,
    logins: logins,
    job: job,
    log: log.map(row => ({ at: Number(row.at) || 0, level: ['warn', 'error', 'ok'].includes(row.level) ? row.level : 'info',
      text: wbScrubText(wbAccessScrub(wbLiveRedact(row.text, rawAccounts))),
      accountName: wbScrubText(wbLiveRedact(row.accountName, rawAccounts)), accountId: row.accountId })),
    providers: providers,
    routingCenter: await wbRoutingCenter(),
    tasks: wbTasksPublic(tasksState, rawAccounts),
    workbuddyStatus,
    mediaTasks: mediaTasks,
    settings: {
      autoCheckin: settings.autoCheckin,
      autoTravel: settings.autoTravel,
      checkinTime: settings.checkinTime,
      checkinTimes: checkinTimes,
      notify: settings.notify,
      registerProviders: settings.registerProviders,
      statusbarPin: settings.statusbarPin !== false,
      liveLimit: wbLiveLimitOf(settings.liveLimit),
      loginWarmupMinutes: wbLoginWarmupMinutesOf(settings.loginWarmupMinutes),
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
      preferredOrigin: typeof wbForwardPreferredText === 'function' ? wbForwardPreferredText() : 'http://127.0.0.1:' + WB_RELAY_DEFAULT_PORT,
      blocked: typeof wbForwardBlocked === 'function' ? wbForwardBlocked() : false,
      error: typeof wbForwardConflictText === 'function' ? wbForwardConflictText() : '',
    },
    // LAN access summary without the key or the listener secret (the Settings page asks for the
    // full addresses + key with `access.get`, which returns them in an `access` message only).
    access: wbAccessSummary(settings),
    native: typeof wbNativePublic === 'function' ? wbNativePublic() : null,
    schedule: {
      nextCheckin: settings.autoCheckin ? wbNextAt(checkinTimes, now) : null,
    },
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
  const to = { frame }
  const requestId = Number.isSafeInteger(msg.requestId) ? msg.requestId : undefined
  const reply = (payload) => kettu.call('ui.postMessage', requestId === undefined ? payload : Object.assign({ requestId: requestId }, payload), to)
  const snapReply = async (extra) => {
    const data = await wbBuildSnapshot()
    await reply(Object.assign({ type: 'snapshot', data: data }, extra || {}))
    await wbUpdateStatus(data)
    await wbRefreshNativeViews()
  }
  const type = String(msg.type || '')

  if (wbBackupAction(type)) {
    wbHandleBackupMessage(msg, frame).catch(() => console.error('无法回复账号备份结果'))
    return
  }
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
    const answer = await wbRelayVideoCancel(null, id, 'POST')
    if (answer.status >= 400) {
      const message = answer.status === 404 ? '任务不存在' : wbJsonParse(answer.body).value?.error?.message
      return await reply({ type: 'error', message: message || '无法停止本地视频追踪' })
    }
    return await reply({ type: 'media.tasks', data: await wbMediaTasksListPublic() })
  }
  if (type === 'live.poll') {
    const accounts = await wbListAccounts()
    const rows = await wbLivePublic(undefined, accounts)
    const credit = wbCreditPublic()
    return await reply({ type: 'live', revision: wbLiveRevision, rows: wbLivePageRows(rows), creditUsage: credit, usage: wbUsageReport(credit, accounts), liveLimit: wbLiveLimit() })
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
    return await reply({ type: 'live', revision: wbLiveRevision, saved: 'live.limit', rows: wbLivePageRows(await wbLivePublic(undefined, accounts)), creditUsage: credit, usage: wbUsageReport(credit, accounts), liveLimit: wbLiveLimitOf(n) })
  }
  // The session side panel's own view: one read-only summary assembled from the same
  // live rows, daily credit totals and account list, so it never opens the full panel.
  if (type === 'usage.poll') return await reply(await wbSidebarUsage())
  if (type === 'live.clear') {
    await wbLiveClear()
    return await reply({ type: 'live', rows: [], creditUsage: wbCreditPublic(), usage: wbUsageReport(wbCreditPublic(), wbLiveAccountsCache), liveLimit: wbLiveLimit() })
  }

  if (['login.start', 'login.open', 'login.copy', 'login.link'].includes(type)) {
    // A view-wide fallback would send the authorization page to other frames.
    if (typeof frame !== 'string' || !frame.trim() || 'url' in msg || 'authUrl' in msg) {
      return await reply({ type: 'error', message: '请从 WorkBuddy 账号面板发起登录' })
    }
    const privateReply = async payload => {
      try {
        await kettu.call('ui.postMessage', { ...payload, ...(requestId === undefined ? {} : { requestId }) }, { view: 'panel', frame })
      } catch (e) { throw wbErr('无法回复当前登录面板，请重新打开面板') }
    }
    if (type === 'login.start') {
      const { login, opened, copied } = await wbLoginStart(msg.site, wbLoginTarget(msg), frame)
      const current = login && await wbLoginForPanel(login.id, login)
      if (current && current.frame === frame) await privateReply({ type: 'login.started', login: { ...wbPublicLogin(current), url: current.url }, opened, copied })
      else if (current) await privateReply({ type: 'login.started', login: wbPublicLogin(current), otherPanel: true })
      else await privateReply({ type: 'login.gone' })
      return await snapReply()
    }
    const id = msg.id
    if (typeof id !== 'string' || !WB_LOGIN_ID.test(id)) return await reply({ type: 'error', message: '登录请求无效' })
    const login = await wbLoginForPanel(id)
    if (login && login.frame !== frame) {
      if (type === 'login.link') return await privateReply({ type, id, url: '', otherPanel: true })
      if (type === 'login.copy') return await privateReply({ type: 'login.copied', id, copied: false })
      return await reply({ type: 'error', message: '请在发起登录的面板中打开授权页' })
    }
    if (type === 'login.copy') return await privateReply({ type: 'login.copied', id, copied: !!login && await wbCopyLoginLink(id, null, login) })
    if (type === 'login.link') return await privateReply({ type, id, url: login?.url || '' })
    if (!login) return await reply({ type: 'error', message: '登录已过期或结束，请重新登录' })
    try {
      if (await kettu.call('system.open', login.url) === false) throw wbErr('无法打开浏览器')
    } catch (e) {
      return await reply({ type: 'error', message: '无法打开浏览器，请重试登录' })
    }
    return await reply({ type: 'toast', tone: 'ok', message: '已在浏览器打开登录页' })
  }

  if (type === 'login.poll') {
    const login = await wbLoadLogin(msg.id, true)
    if (!login) {
      await reply({ type: 'login.gone' })
      return await snapReply()
    }
    if (Date.now() >= login.expiresAt) {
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
      await wbLog('登录失败：' + text, 'error')
      await reply({ type: 'login.error', id: login.id, message: text, retryable: dropped })
      return await snapReply()
    }
    if (got.status === 'pending') return await reply({ type: 'login.pending', id: login.id })
    if (got.status === 'gone' || got.status === 'expired') {
      await reply({ type: 'login.' + got.status })
      return await snapReply()
    }
    const { account, refresh } = got
    await reply({
      type: 'login.done',
      id: login.id,
      account: wbPublicAccount(account),
      refresh: refresh ? refresh.text : '',
    })
    await wbNotify('WorkBuddy 已登录', (account.name || 'WorkBuddy') + '（' + wbSite(account.site).nameZh + '）')
    return await snapReply()
  }

  if (type === 'login.cancel') {
    if (typeof msg.id !== 'string' || !msg.id) return await reply({ type: 'error', message: '登录请求无效' })
    await wbRemoveLogin(msg.id)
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

  if (type === 'account.tags') {
    const accounts = await wbListAccounts(true)
    const account = accounts.find(a => a.id === msg.id)
    if (!account) return await reply({ type: 'error', message: '账号不存在' })
    const tags = wbAccountTags(msg.tags, accounts, true)
    const saved = await wbUpdateAccount(account.id, latest => {
      if (!wbSameLogin(latest, account)) return false
      latest.tags = tags
    })
    if (!saved) return await reply({ type: 'error', message: '账号已变化或无法保存标签，请刷新' })
    return await snapReply({ saved: type })
  }

  if (type === 'account.endWarmup') {
    const saved = await wbUpdateAccount(msg.id, latest => {
      if (!wbCanAuthorize(latest) || !Number.isFinite(msg.until) || latest.loginWarmupUntil !== msg.until) return false
      delete latest.loginWarmupUntil
      delete latest.loginStaggerMs
    })
    if (!saved) return await reply({ type: 'error', message: '账号状态已变化，请刷新后重试' })
    return await snapReply({ saved: type })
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
      // A manual decision always takes precedence over automatic recovery.
      delete next.autoDisabled
      delete next.autoDisabledReason
      delete next.autoDisabledAt
      routing.accounts[id] = next
      return { routing: routing }
    })
    if (enabled) {
      // Switching an account back on retries recovered cooldowns/unknown restrictions; a fresh
      // account refresh then confirms the balance and lifts a positive-balance block.
      await wbRouteRecover(id).catch(() => {})
      if (!wbJobLocked && wbCanAuthorize(account)) await wbRefreshAccount(account).catch(() => {})
    }
    return await snapReply()
  }

  if (type === 'account.refresh') {
    const account = await wbLoadAccount(String(msg.id || ''))
    if (!account) return await reply({ type: 'error', message: '账号不存在' })
    if (!wbTryJobLock()) return await reply({ type: 'error', message: '已有任务正在运行，请稍后再试' })
    try {
      const res = await wbRefreshAccount(account)
      await reply({ type: 'toast', tone: res.ok ? 'ok' : 'error', message: (account.name || '账号') + '：' + res.text })
      return await snapReply()
    } finally { wbReleaseJobLock() }
  }

  if (type === 'checkin.run') {
    if (Array.isArray(msg.ids) && !msg.ids.length) return await reply({ type: 'error', message: '未选择签到账号' })
    const accounts = (await wbResolveAccounts(msg)).filter((a) => wbCanAuthorize(a) && !a.enterpriseId)
    if (!accounts.length) return await reply({ type: 'error', message: '没有可签到的账号（已过期的账号需要重新登录）' })
    const started = await wbStartJob({ kind: 'checkin', accountIds: accounts.map((a) => a.id), trigger: 'manual' })
    if (started.error) return await reply({ type: 'error', message: started.error })
    return await reply({ type: 'job.started', job: started.job })
  }

  if (type === 'refresh.run') {
    const accounts = (await wbResolveAccounts(msg)).filter(wbCanAuthorize)
    if (!accounts.length) return await reply({ type: 'error', message: '没有可刷新的账号' })
    const started = await wbStartJob({ kind: 'refresh', accountIds: accounts.map((a) => a.id), trigger: 'manual' })
    if (started.error) return await reply({ type: 'error', message: started.error })
    return await reply({ type: 'job.started', job: started.job })
  }


  if (type === 'workbuddyStatus.refresh') {
    if (!wbNativeRunning()) await wbNativeDetect()
    await wbWorkBuddyStatus(true)
    return await snapReply({ saved: 'workbuddyStatus.refresh' })
  }
  /** @param {unknown} error */
  function taskError(error) {
    const message = error instanceof Error ? wbScrubText(error.message) : '任务执行失败'
    return reply({ type: 'error', message, busy: !!(error && typeof error === 'object' && 'busy' in error && error.busy) })
  }
  if (type === 'tasks.execute' || type === 'tasks.retryFailed' || type === 'tasks.sweepEligible' || type === 'tasks.quickCheckin') {
    try {
      await wbRunPanelTasks(msg, reply)
    } catch (e) {
      return await taskError(e)
    }
    return await snapReply({ saved: type })
  }
  if (['tasks.reward', 'tasks.refresh', 'tasks.sweep', 'tasks.accept', 'tasks.claim'].includes(type)) {
    try {
      const r = await wbTasksBatch(msg, reply)
      if (msg.background && ['tasks.reward', 'tasks.claim', 'tasks.accept'].includes(type)) {
        const failure = r.errors[0]
        const state = r.pending ? 'pending' : failure ? 'failed' : r.skipped || r.alreadyClaimed || r.alreadyAccepted ? 'skipped' : 'done'
        const reason = /正在处理/.test(failure) ? 'busy' : /暂停|受限|限流/.test(failure) ? 'paused' :
          /已变化|重新选择|不可操作|重新核对/.test(failure) ? 'changed' : state === 'skipped' ? 'complete' : ''
        const action = type === 'tasks.reward' ? msg.action : type.slice(6)
        await reply({ type: 'tasks.progress', data: { accountId: msg.account, done: 1, total: 1,
          success: Number(state === 'done'), failed: Number(state === 'failed' || state === 'pending') },
          results: [{ ...wbPanelStep(action, state, reason), credit: r.credit, prize: r.prize, address: !!r.address }] })
      }
      if (type !== 'tasks.refresh' || r.errors.length) {
        const summary = type === 'tasks.reward' ? [r.notice].filter(Boolean) : ['接取 ' + r.accepted, '领取 ' + r.claimed, '已接取 ' + r.alreadyAccepted, '已领 ' + r.alreadyClaimed]
        if (r.credit) summary.push('+' + r.credit + ' 积分')
        if (r.energy) summary.push('+' + r.energy + ' 能量')
        if (r.balanceStale) summary.push('余额待刷新')
        if (r.unknownCredit) summary.push('金额待确认')
        if (r.pending) summary.push(r.pending + ' 项结果待确认，请刷新')
        if (r.skipped) summary.push('状态已变化，已跳过')
        if (r.errors.length) summary.push(r.errors.length + ' 项失败，' + r.errors[0])
        await reply({ type: 'toast', tone: r.errors.length || r.pending ? 'warn' : 'ok', message: summary.join(' · ') })
      }
      return await snapReply({ saved: type })
    } catch (e) {
      return await taskError(e)
    }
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
    const net = await wbNativeDetect()
    const data = await wbBuildSnapshot()
    const detected = !!net.primary && !net.restored && data.native?.running && !data.native.lastError
    await reply({ type: 'access', data: wbAccessSummary(await wbReadSettings()) })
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
    if (msg.scope !== undefined) {
      if (!WB_ACCESS_SCOPES.includes(msg.scope)) return await reply({ type: 'error', message: '访问范围须为全部、聊天或媒体' })
      patch.scope = msg.scope
      changed = true
    }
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
    // Re-plan the fixed-address proxy: binding only the LAN interface while LAN access is on,
    // stopping it and returning to 127.0.0.1 only when LAN access is off.
    await wbReverseSync(await wbReadSettings())
    await reply({ type: 'access', saved: 'access.save', data: wbAccessSummary(await wbReadSettings()) })
    const data = await wbBuildSnapshot()
    await reply({ type: 'snapshot', data: data })
    await wbUpdateStatus(data)
    return
  }
  if (type === 'access.regenerate') {
    const key = await wbAccessKeyGenerate()
    await wbSaveAccess({ key: key })
    await wbLog('已重新生成局域网访问密钥（旧密钥立即失效）', 'info')
    await reply({ type: 'access', data: wbAccessSummary(await wbReadSettings()) })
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
    const scopes = { checkin: ['autoCheckin', 'autoTravel', 'checkinTime'], models: ['registerProviders', 'mediaCatalog', 'loginWarmupMinutes'], general: ['notify'], live: ['liveLimit'] }
    const allowed = scopes[msg.scope]
    if ((!allowed || allowed.includes('liveLimit')) && input.liveLimit !== undefined) {
      const n = typeof input.liveLimit === 'number' ? input.liveLimit : Number(String(input.liveLimit).trim())
      if (!Number.isFinite(n) || n < WB_LIVE_LIMIT_MIN || n > WB_LIVE_LIMIT_MAX || Math.floor(n) !== n) return await reply({ type: 'error', message: '保留条数需为 ' + WB_LIVE_LIMIT_MIN + '–' + WB_LIVE_LIMIT_MAX + ' 之间的整数' })
      patch.liveLimit = wbLiveLimitOf(n)
    }
    if ((!allowed || allowed.includes('loginWarmupMinutes')) && input.loginWarmupMinutes !== undefined) {
      const raw = input.loginWarmupMinutes
      const minutes = typeof raw === 'string' && /^\d+$/.test(raw.trim()) ? Number(raw) : raw
      if (!Number.isInteger(minutes) || minutes < 0 || minutes > WB_LOGIN_WARMUP_MAX_MINUTES) return await reply({ type: 'error', message: '登录预热需为 0–' + WB_LOGIN_WARMUP_MAX_MINUTES + ' 之间的整数分钟' })
      patch.loginWarmupMinutes = minutes
    }
    for (const key of ['autoCheckin', 'autoTravel', 'notify', 'registerProviders']) {
      if ((!allowed || allowed.includes(key)) && input[key] !== undefined) patch[key] = input[key] === true
    }
    if ((!allowed || allowed.includes('mediaCatalog')) && input.mediaCatalog !== undefined) patch.media = { models: input.mediaCatalog === true }
    if ((!allowed || allowed.includes('checkinTime')) && input.checkinTime !== undefined) {
      const text = String(input.checkinTime || '').trim()
      if (!/^(?:[01]?\d|2[0-3]):[0-5]\d(?:\s*[,，]\s*(?:[01]?\d|2[0-3]):[0-5]\d)?$/.test(text)) return await reply({ type: 'error', message: '最多两个北京时间（HH:MM），例如 09:05,18:00' })
      patch.checkinTime = text
    }
    await wbSavePrefs(patch)
    if (patch.liveLimit !== undefined) await wbLiveApplyLimit(patch.liveLimit)
    await wbEnsureProviders(false)
    const data = await wbBuildSnapshot()
    await reply({ type: 'toast', tone: 'ok', message: '设置已保存' })
    await reply({ type: 'snapshot', saved: 'prefs.save', data: data })
    await wbUpdateStatus(data)
    return
  }

  if (type === 'statusbar.pin') {
    await wbSavePrefs({ statusbarPin: msg.enabled === true })
    await wbPushStatusSlot(typeof msg.locale === 'string' ? msg.locale : '')
    return await snapReply()
  }

  if (type === 'routing.preview') {
    return await reply({ type, data: await wbRoutePreview(msg) })
  }

  if (type === 'routing.save') {
    const saved = await wbSavePrefs(async current => ({ routing: wbRouteDraft(current.routing, msg.routing, await wbListAccounts(true)) }))
    wbSlowSettingsChanged(saved.routing)
    return await snapReply({ saved: 'routing.save' })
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

  return await reply({ type: 'error', message: '未知操作，请使用 WorkBuddy 面板' })
}
