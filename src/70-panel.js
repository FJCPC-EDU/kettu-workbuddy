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
    if (!wbForwardUrl) return value
    // The listener's whole address (with its secret) must not appear in a panel message.
    if (value.indexOf(wbForwardUrl) >= 0) return value.split(wbForwardUrl).join('<relay>')
    const m = /^https?:\/\/([^/]+)(\/.*)$/.exec(wbForwardUrl)
    if (m && value.indexOf(m[1] + m[2]) >= 0) return value.split(m[1] + m[2]).join('<relay>')
    return value
  }
  if (Array.isArray(value)) return value.map(wbMaskRelaySecrets)
  if (typeof value === 'object') {
    const out = {}
    for (const key of Object.keys(value)) out[key] = wbMaskRelaySecrets(value[key])
    return out
  }
  return value
}

async function wbBuildSnapshot() {
  const now = Date.now()
  // Independent storage reads run in parallel so opening the panel does not wait on a chain.
  // The account list is read once and shared with the live rows' token redaction.
  const accountPromise = wbListAccounts()
  const [settings, rawAccounts, rawLogins, savedJob, providerState, log, live] = await Promise.all([
    wbReadSettings(),
    accountPromise,
    wbListLogins(),
    wbJob ? Promise.resolve(null) : wbReadJob(),
    wbStoreGet(WB_PROVIDER_STATE_KEY, {}),
    wbReadLog(60),
    wbLivePublic(WB_LIVE_SNAPSHOT_LIMIT, accountPromise),
  ])
  const accounts = rawAccounts.map((a) => Object.assign(wbPublicAccount(a), { routingEnabled: wbRouteAccountEnabled(settings.routing, a.id) }))
  const logins = (rawLogins || [])
    .filter((l) => l.expiresAt > now)
    .map(wbPublicLogin)
  const job = wbJob ? wbPublicJob(wbJob) : savedJob || null
  const providers = wbMaskRelaySecrets(wbProviderPublic(providerState || {}, settings, now))
  const checkinTimes = wbParseTimes(settings.checkinTime)
  const taskTimesList = wbParseTimes(settings.taskTimes)
  return {
    version: WB_VERSION,
    now: now,
    busy: !!(wbJob && wbJob.state === 'running'),
    forward: wbForwardPublic(),
    live: live,
    creditUsage: wbCreditPublic(),
    accounts: accounts,
    logins: logins,
    job: job,
    log: log,
    providers: providers,
    settings: {
      autoCheckin: settings.autoCheckin,
      checkinTime: settings.checkinTime,
      checkinTimes: checkinTimes,
      autoTasks: settings.autoTasks,
      taskTimes: settings.taskTimes,
      taskTimesList: taskTimesList,
      skillShare: settings.skillShare,
      buddyAuto: settings.buddyAuto,
      notify: settings.notify,
      registerProviders: settings.registerProviders,
      routing: settings.routing,
    },
    relay: {
      origin: wbForwardOrigin(),
      defaultOrigin: 'http://127.0.0.1:' + WB_RELAY_DEFAULT_PORT,
    },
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
  }
  const type = String(msg.type || '')

  if (type === 'hello' || type === 'snapshot') return await snapReply()
  if (type === 'live.poll') return await reply({ type: 'live', rows: await wbLivePublic(undefined, wbListAccounts()), creditUsage: wbCreditPublic() })
  if (type === 'live.clear') {
    await wbLiveClear()
    return await reply({ type: 'live', rows: [], creditUsage: wbCreditPublic() })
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

  if (type === 'account.identity') {
    if (WB_IDENTITIES.indexOf(msg.identity) < 0) return await reply({ type: 'error', message: '未知的转发身份' })
    const account = await wbLoadAccount(String(msg.id || ''))
    if (!account) return await reply({ type: 'error', message: '账号不存在' })
    account.identity = msg.identity
    await wbSaveAccount(account)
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
      routing.accounts[id] = Object.assign({}, prev, { enabled: enabled })
      return { routing: routing }
    })
    return await snapReply()
  }

  if (type === 'account.refresh') {
    const account = await wbLoadAccount(String(msg.id || ''))
    if (!account) return await reply({ type: 'error', message: '账号不存在' })
    const res = await wbRefreshAccount(account)
    if (res.ok) await wbRouteRecover(account.id)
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
    if (!WB_ACTION_LABELS[action]) return await reply({ type: 'error', message: '未知的任务动作：' + action })
    const task = String(msg.task || '').trim()
    if (action === 'task' && !task) return await reply({ type: 'error', message: '请填写任务码' })
    const accounts = (await wbResolveAccounts(msg)).filter((a) => !a.expired)
    if (!accounts.length) return await reply({ type: 'error', message: '没有可用的账号（已过期的账号需要重新登录）' })
    const started = await wbStartJob({ kind: 'tasks', action: action, task: task, accountIds: accounts.map((a) => a.id), trigger: 'manual' })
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

  if (type === 'prefs.save') {
    const input = msg.prefs && typeof msg.prefs === 'object' ? msg.prefs : {}
    const patch = {}
    const scopes = { tasks: ['autoCheckin', 'checkinTime', 'autoTasks', 'taskTimes', 'skillShare', 'buddyAuto'], models: ['registerProviders'], general: ['notify'] }
    const allowed = scopes[msg.scope]
    for (const key of ['autoCheckin', 'autoTasks', 'skillShare', 'buddyAuto', 'notify', 'registerProviders']) {
      if ((!allowed || allowed.includes(key)) && input[key] !== undefined) patch[key] = input[key] === true
    }
    for (const key of ['checkinTime', 'taskTimes']) {
      if ((!allowed || allowed.includes(key)) && input[key] !== undefined) {
        const text = String(input[key] || '').trim()
        if (!text) return await reply({ type: 'error', message: (key === 'checkinTime' ? '签到时间' : '任务时段') + '不能为空，例如 09:05' })
        if (!wbParseTimes(text).length) return await reply({ type: 'error', message: (key === 'checkinTime' ? '签到时间' : '任务时段') + '格式应为 HH:MM（多个用逗号分隔），例如 09:05 或 09:15,21:15' })
        patch[key] = text
      }
    }
    await wbSavePrefs(patch)
    await wbEnsureProviders(false)
    const data = await wbBuildSnapshot()
    await reply({ type: 'toast', tone: 'ok', message: '设置已保存' })
    await reply({ type: 'snapshot', data: data })
    await wbUpdateStatus(data)
    return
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
