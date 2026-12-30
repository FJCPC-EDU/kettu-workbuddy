// kettu-workbuddy — the snapshot the panel shows and the ui.message protocol
// between the panel page (sh.kettu/ui/panel.js) and this script.
// Nothing here returns an access or refresh token.

'use strict'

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
  const [rawAccounts, rows, storedPrefs, grants] = await Promise.all([
    accountPromise, wbLivePublic(undefined, accountPromise), wbStoreGet('prefs', null), wbCliGrants().catch(() => null),
  ])
  const prefs = wbNormalizePrefs(storedPrefs)
  const accounts = rawAccounts.map(a => {
    const { id, name, site, siteShort, intl, expired, codebuddy } = wbPublicAccount(a, grants, rawAccounts)
    return { id, name, site, siteShort, intl, expired, codebuddy, routingEnabled: wbCliRouteEnabled(prefs.routing, id) }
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
    forward: wbForwardPublic(),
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
  const [settings, rawAccounts, providerState, log, live, routingState, quotaRows, cliGrants, available] = await Promise.all([
    wbReadSettings(),
    accountPromise,
    wbStoreGet(WB_PROVIDER_STATE_KEY, {}),
    wbReadLog(60),
    wbLivePublic(WB_LIVE_SNAPSHOT_LIMIT, accountPromise),
    wbStoreGet('routing-state', {}),
    wbQuotaUsageSnapshot(accountPromise),
    wbCliGrants().catch(() => null),
    wbCodeBuddyAvailable(),
  ])
  const current = rawAccounts.map(a => {
    const grant = cliGrants?.find(g => g.id === a.id)
    return wbCliMatches(grant, a) ? wbCliRouteAccount(a, grant) : a
  })
  const blocksByAccount = wbRouteActiveBlocks(routingState, current, now)
  const quotaNames = {}
  for (const siteId of WB_SITE_IDS) {
    const rec = providerState?.[siteId]?.codebuddy ? providerState[siteId] : null
    const rows = rec && rec.catalog && Array.isArray(rec.catalog.models) ? rec.catalog.models : []
    const map = {}
    for (const row of rows) if (row && row.id) map[row.id] = row.title || row.name || row.id
    quotaNames[siteId] = map
  }
  const accounts = rawAccounts.map((a, i) => {
    const row = wbPublicAccount(a, cliGrants, rawAccounts)
    return Object.assign(row, {
      routingEnabled: wbCliRouteEnabled(settings.routing, a.id),
      routingBlocks: row.codebuddy.enabled ? blocksByAccount[a.id] || [] : [],
      modelLimits: wbQuotaModelLimits(current[i], quotaRows, routingState || {}, now, quotaNames[a.site] || {}),
    })
  })
  const providers = wbMaskRelaySecrets(wbProviderPublic(providerState || {}, settings, now))
  const checkinTimes = wbParseTimes(settings.checkinTime)
  const creditUsage = wbCreditPublic()
  return {
    version: WB_VERSION,
    now: now,
    busy: false,
    codebuddy: { pending: !!wbCodeBuddyPending && !wbCodeBuddyPending.cancelled, available },
    forward: wbForwardPublic(),
    live: wbLivePageRows(live, WB_LIVE_SNAPSHOT_MAX_BYTES),
    liveLimit: wbLiveLimit(),
    creditUsage: creditUsage,
    usage: wbUsageReport(creditUsage, rawAccounts),
    accounts,
    logins: [],
    job: null,
    log,
    providers,
    settings: {
      autoCheckin: false,
      autoTravel: false,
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
    schedule: { nextCheckin: null },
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
  const requestId = Number.isSafeInteger(msg.requestId) ? msg.requestId : undefined
  const reply = (payload) => kettu.call('ui.postMessage', requestId === undefined ? payload : Object.assign({ requestId: requestId }, payload), to)
  const snapReply = async (extra, sequence) => {
    if (sequence !== undefined && sequence !== wbCodeBuddySequence) return
    const data = await wbBuildSnapshot()
    if (sequence !== undefined && sequence !== wbCodeBuddySequence) return
    await reply(Object.assign({ type: 'snapshot', data: data }, extra || {}))
    await wbUpdateStatus(data)
    await wbRefreshNativeViews()
  }
  const type = String(msg.type || '')

  if (type === 'hello' || type === 'snapshot' || type === 'accounts.autoRefresh') return await snapReply()
  if (type === 'codebuddy.login') {
    let job
    try { job = wbCodeBuddyBegin(msg.id) }
    catch (e) {
      const sequence = wbCodeBuddySequence
      if (e.cliCode === 'busy') return await snapReply(undefined, sequence)
      await reply({ type: 'error', saved: type, message: wbCliError(e.cliCode).message })
      return await snapReply({ saved: type }, sequence)
    }
    // A browser interaction can outlive the host's ui.message deadline.
    await snapReply(undefined, job.sequence).catch(() => {})
    wbCodeBuddyLogin(job).then(async () => {
      await wbEnsureProviders(false).catch(() => {})
      if (job.sequence === wbCodeBuddySequence) await reply({ type: 'toast', tone: job.cleanupPending ? 'warn' : 'ok',
        message: job.cleanupPending ? 'CodeBuddy 已登录，旧登录将在下次启动时重试清理。' : 'CodeBuddy 登录成功' })
    }, async e => {
      // The panel clears its wait on error. Follow that message with the
      // terminal snapshot, and never let an older attempt update a new one.
      if (job.sequence === wbCodeBuddySequence) await reply({ type: 'error', saved: type, message: wbCliError(e.cliCode).message })
    }).finally(() => snapReply({ saved: type }, job.sequence)).catch(() => {})
    return
  }
  if (type === 'codebuddy.cancel') {
    const cancelled = wbCodeBuddyCancel()
    const sequence = wbCodeBuddySequence
    await cancelled
    return await snapReply({ saved: type }, sequence)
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

  if (type === 'account.remove') {
    try {
      await wbRemoveAccount(String(msg.id || ''))
    } catch (e) {
      await reply({ type: 'error', saved: type, message: wbCliError(e.cliCode || 'store').message })
      return await snapReply()
    }
    await wbLog('已移除本机账号', 'info')
    await wbEnsureProviders(false).catch(() => {})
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
      // A manual choice always supersedes a legacy automatic pause.
      delete next.autoDisabled
      delete next.autoDisabledReason
      delete next.autoDisabledAt
      routing.accounts[id] = next
      return { routing: routing }
    })
    if (!enabled) wbCliAccountChanged(id, null)
    await wbEnsureProviders(false).catch(() => {})
    return await snapReply()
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
    await reply({ type: 'access', saved: 'access.save', data: wbAccessInfo(await wbReadSettings()) })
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
    await wbEnsureProviders(true, siteId || '')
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
    for (const key of ['autoCheckin', 'autoTravel', 'notify', 'registerProviders']) {
    if ((!allowed || allowed.includes('loginWarmupMinutes')) && input.loginWarmupMinutes !== undefined) {
      const minutes = Number(String(input.loginWarmupMinutes).trim())
      if (!Number.isFinite(minutes) || minutes < 0 || minutes > WB_LOGIN_WARMUP_MAX_MINUTES || Math.floor(minutes) !== minutes) return await reply({ type: 'error', message: '登录预热需为 0–' + WB_LOGIN_WARMUP_MAX_MINUTES + ' 之间的整数分钟' })
      patch.loginWarmupMinutes = minutes
    }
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

  if (type === 'routing.save') {
    await wbSavePrefs({ routing: wbRoutePrefs(msg.routing) })
    await wbEnsureProviders(false)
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

  return await reply({ type: 'error', message: '此操作已停用，请使用本机 CodeBuddy 登录。' })
}
