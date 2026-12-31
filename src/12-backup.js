// WorkBuddy account profiles only. The companion owns all file paths, the
// Windows dialog, DPAPI and the conversion of v1 files to inert profiles.
'use strict'

const WB_BACKUP_LIMIT = 500
const WB_BACKUP_BYTES = 512 * 1024
const WB_BACKUP_STAGE = 'account-backup-staging-v2'
const WB_BACKUP_ERRORS = {
  backup_busy: '正在处理账号备份，请等待当前操作结束',
  backup_request: '请在账号页使用一键导入或一键导出',
  backup_unavailable: '账号备份需要支持此功能的 Windows 原生伴随程序，请检查版本和运行权限',
  backup_empty: '没有可备份的 WorkBuddy 账号资料',
  backup_size: '备份超出上限（最多 500 个账号，资料总计 512 KiB）',
  backup_routing: '账号路由偏好超过 200 条，无法完整还原',
  backup_dialog: '无法打开 Windows 文件选择器，请重试',
  backup_invalid: '账号备份格式或内容无效，请选择本插件生成的完整备份',
  backup_read: '无法读取所选备份，请选择本机磁盘上的普通备份文件',
  backup_write: '无法保存备份，请检查本机下载目录和可用空间',
  backup_protect: 'Windows 无法加密账号备份，未保存文件',
  backup_unprotect: '无法解密备份，请使用原电脑上的同一 Windows 用户，并确认文件完整',
  backup_timeout: '账号备份操作超时，请重试',
  backup_storage: '无法读取或保存账号资料，请检查插件存储后重试',
  backup_rollback: '插件存储异常，未能完整回滚，请刷新检查账号状态',
  backup_snapshot: '账号快照超过面板大小上限，无法完整显示',
}
let wbBackupBusy = false

function wbBackupAction(type) {
  return type === 'account.backup.export' || type === 'account.backup.import'
}

function wbBackupCheck(valid, code = 'backup_invalid') {
  if (!valid) throw wbErr(code, { backupCode: code })
}

function wbBackupShape(value, fields) {
  return !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === fields.length &&
    fields.every(field => Object.prototype.hasOwnProperty.call(value, field))
}

function wbBackupFileName(value, version) {
  return typeof value === 'string' && /^workbuddy-accounts-\d{8}-\d{6}(?:-[1-9]\d{0,3})?\.(?:wbbackup|json)$/.test(value) &&
    value.endsWith(version === 1 ? '.json' : '.wbbackup')
}

function wbBackupText(value, limit) {
  return typeof value === 'string' && value === value.trim() && value.length <= limit * 2 && Array.from(value).length <= limit &&
    !/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069\ufeff\ufffd\ud800-\udfff]|:\/\/|\bbearer\s|\b(?:ck_|pt_|sk-)[\w.-]{6,}|\beyJ[\w-]+\.[\w-]+\./iu.test(value)
}

function wbBackupId(value) {
  return wbBackupText(value, 128) && /^[a-zA-Z0-9_][a-zA-Z0-9_.@:+-]*$/.test(value) &&
    !['__proto__', 'prototype', 'constructor'].includes(value)
}

function wbBackupKey(a) {
  return JSON.stringify([a.site, String(a.uid), a.enterpriseId || ''])
}

function wbBackupValidate(rows, accounts, prefs, version) {
  const manual = new Map()
  const fields = []
  for (const row of rows) {
    wbBackupCheck(wbBackupShape(row, ['site', 'uid', 'name', 'enterpriseId', 'enterpriseName', 'tags', 'routing']) &&
      WB_SITE_IDS.includes(row.site) && wbBackupId(row.uid) && !row.uid.startsWith('anonymous_') && wbBackupText(row.name, 260) &&
      (row.enterpriseId === '' ? row.enterpriseName === '' : wbBackupId(row.enterpriseId)) && wbBackupText(row.enterpriseName, 260) &&
      Array.isArray(row.tags) && row.tags.length <= 32 && row.tags.every(t => wbBackupText(t, 64) && t) && new Set(row.tags).size === row.tags.length)
    const route = row.routing
    wbBackupCheck(wbBackupShape(route, ['enabled', 'order', 'weight', 'manual']) &&
      typeof route.enabled === 'boolean' && typeof route.manual === 'boolean' &&
      Number.isInteger(route.order) && route.order >= 0 && route.order <= 10000 &&
      Number.isInteger(route.weight) && route.weight >= 1 && route.weight <= 1000)
    if (version === 1) wbBackupCheck(!row.tags.length && route.enabled && route.order === 0 && route.weight === 1 && !route.manual)
    if (route.manual) {
      wbBackupCheck(!manual.has(row.site) || manual.get(row.site) === wbBackupKey(row))
      manual.set(row.site, wbBackupKey(row))
    }
    fields.push(row.uid, row.name, row.enterpriseId, row.enterpriseName, ...row.tags)
  }
  // Also reject known private values copied into a name, UID or tag. No raw
  // account objects, preferences, local identifiers or session metadata travel.
  const text = fields.join('\n')
  const key = prefs?.access?.key
  wbBackupCheck(wbAccessScrub(text) === text && (!key || !text.includes(key)))
  for (const a of accounts) {
    for (const k of [...WB_LIVE_SECRETS, 'sessionId', 'sessionState', 'deviceId']) {
      const secret = a[k]
      if (typeof secret === 'string' && secret) wbBackupCheck(!text.includes(secret))
    }
  }
}

async function wbBackupNative(type, fields, timeout) {
  try {
    return await wbNativeRequest(type, fields, timeout)
  } catch (e) {
    if (e.code === 'native_timeout') wbBackupCheck(false, 'backup_timeout')
    if (e.code === 'native_too_large') wbBackupCheck(false, 'backup_size')
    if (e.code === 'native_error' && Object.prototype.hasOwnProperty.call(WB_BACKUP_ERRORS, e.message)) wbBackupCheck(false, e.message)
    wbBackupCheck(false, 'backup_unavailable')
  }
}

// Serialize only short local transactions with both stores. Never hold the
// account or preferences queue while waiting on native UI or filesystem I/O.
function wbBackupQueue(work) {
  return wbAccountWrite(() => {
    const task = wbPrefsQueue.then(work)
    wbPrefsQueue = task.catch(() => {})
    return task
  })
}

function wbBackupLocked(work, restoring = false) {
  return wbBackupQueue(async () => {
    if (restoring) await wbBackupRecover()
    const [accounts, prefs] = await Promise.all([wbListAccounts(true), wbStoreGet(WB_PREFS_KEY, null, true)])
    wbBackupCheck(prefs === null || (typeof prefs === 'object' && !Array.isArray(prefs)), 'backup_storage')
    return work(accounts, prefs)
  })
}

// Render through the regular public snapshot projection. Only read the
// existing history, even on the first panel action after a restart.
async function wbBackupSnapshot(accounts, prefs) {
  const settings = wbNormalizePrefs(prefs)
  for (const row of Object.values(settings.routing.accounts)) {
    if (row.autoDisabledReason) row.autoDisabledReason = '登录已吊销'
  }
  const [rows, media, credit, quota] = await Promise.all([
    wbLiveRows || wbStoreGet('forward-live', []),
    wbMediaTasksMem || wbStoreGet(WB_MEDIA_TASKS_KEY, []),
    wbCreditTodayLight(),
    wbQuotaLedger.get().catch(() => ({ buckets: {} })),
  ])
  const live = (Array.isArray(rows) ? rows : []).slice(0, WB_LIVE_SNAPSHOT_LIMIT).map(row => wbLiveSafe(row, accounts))
  const mediaTasks = (Array.isArray(media) ? media : []).filter(t => t && t.id).sort((a, b) => (b.created_at || 0) - (a.created_at || 0))
    .slice(0, 50).map(t => wbPublicMediaTask(wbMediaTrackingPending.has(t.id) ? { ...t, status: 'failed', error: WB_VIDEO_TRACKING_ERROR } : t))
  const { metrics, videoCredits, ...creditUsage } = credit
  const data = await wbBuildSnapshot({ accounts, settings, live, mediaTasks, creditUsage, quota })
  if (wbTextOverLimit(JSON.stringify(data), 1000000)) {
    data.live = []
    wbBackupCheck(!wbTextOverLimit(JSON.stringify(data), 1000000), 'backup_snapshot')
  }
  return data
}

function wbBackupDocument(accounts, prefs) {
  const routing = wbRoutePrefs(prefs?.routing)
  const rows = []
  for (const a of accounts) {
    if (wbIsKeyAccount(a) || a.source && !['workbuddy', 'browser'].includes(a.source) ||
        a.kind && !['workbuddy', 'browser'].includes(a.kind) || String(a.uid).startsWith('anonymous_')) continue
    const opt = routing.accounts[a.id] || {}
    const uid = Number.isSafeInteger(a.uid) && a.uid > 0 ? String(a.uid) : a.uid
    rows.push({
      site: a.site, uid, name: a.name === a.uid ? uid : a.name ?? '', enterpriseId: a.enterpriseId ?? '', enterpriseName: a.enterpriseName ?? '', tags: a.tags ?? [],
      routing: { enabled: opt.enabled !== false || opt.autoDisabled === true, order: opt.order ?? 0, weight: opt.weight ?? 1, manual: routing.manual[a.site] === a.id },
    })
  }
  wbBackupCheck(rows.length, 'backup_empty')
  wbBackupCheck(rows.length <= WB_BACKUP_LIMIT, 'backup_size')
  wbBackupValidate(rows, accounts, prefs, 2)
  const data = JSON.stringify({ format: 'workbuddy-accounts', version: 2, exportedAt: new Date().toISOString(), count: rows.length, mode: routing.mode, accounts: rows })
  wbBackupCheck(!wbTextOverLimit(data, WB_BACKUP_BYTES) && !wbTextOverLimit(JSON.stringify({ data }), 1000000), 'backup_size')
  return { data, count: rows.length, skipped: accounts.length - rows.length }
}

async function wbBackupFreshId(reserved) {
  for (let n = 0; n < 8; n++) {
    const id = await wbNewId('wb_')
    if (!/^wb_[0-9a-f]{12}$/.test(id) || reserved.has(id) || await wbStoreGet('account:' + id, null, true) !== null) continue
    reserved.add(id)
    return id
  }
  wbBackupCheck(false, 'backup_storage')
}

// A crash between keys leaves only unindexed rows. The marker contains no
// profile data or full preferences, just fresh IDs and routing undo fields.
function wbBackupMarker(added, prefs, next) {
  const stage = { ids: added.map(a => a.id) }
  if (prefs !== next) {
    const before = prefs?.routing || {}
    stage.absent = ['accounts', 'manual'].filter(k => before[k] === undefined)
    if (!prefs?.routing) stage.absent.push('routing')
    if (next.routing.mode !== before.mode) {
      stage.mode = next.routing.mode
      stage.oldMode = WB_ROUTE_MODES.includes(before.mode) ? before.mode : null
    }
    stage.manual = {}
    for (const site of WB_SITE_IDS) {
      if (stage.ids.includes(next.routing.manual[site])) stage.manual[site] = before.manual?.[site] ?? null
    }
  }
  return stage
}

// Inspect only the plugin's fixed transaction key. Never look for files or
// finish an interrupted restore. A published index is the commit point.
async function wbBackupRecover() {
  const stage = await wbStoreGet(WB_BACKUP_STAGE, null, true)
  if (stage === null) return
  wbBackupCheck(Array.isArray(stage.ids) && stage.ids.length > 0 && stage.ids.length <= WB_BACKUP_LIMIT &&
    stage.ids.every(id => typeof id === 'string' && /^wb_[0-9a-f]{12}$/.test(id)), 'backup_rollback')
  const indexed = new Set(await wbAccountIds(true))
  if (!stage.ids.some(id => indexed.has(id))) {
    for (const id of stage.ids) {
      const key = 'account:' + id
      const row = await wbStoreGet(key, null, true)
      if (!row) continue
      wbBackupCheck(row.id === id && row.expired === true && wbBackupShape(row,
        ['id', 'site', 'uid', 'name', 'enterpriseId', 'enterpriseName', 'tags', 'expired', 'createdAt', 'updatedAt']), 'backup_rollback')
      wbBackupCheck(await wbStoreDel(key), 'backup_rollback')
    }
    const prefs = await wbStoreGet(WB_PREFS_KEY, null, true)
    const route = prefs?.routing
    if (route && Array.isArray(stage.absent)) {
      const before = JSON.stringify(route)
      for (const id of stage.ids) if (route.accounts) delete route.accounts[id]
      for (const site of WB_SITE_IDS) {
        if (!stage.ids.includes(route.manual?.[site])) continue
        const prior = stage.manual?.[site]
        if (typeof prior === 'string') route.manual[site] = prior
        else delete route.manual[site]
      }
      if (stage.mode && route.mode === stage.mode) {
        if (WB_ROUTE_MODES.includes(stage.oldMode)) route.mode = stage.oldMode
        else delete route.mode
      }
      for (const k of ['manual', 'accounts']) if (stage.absent.includes(k) && !Object.keys(route[k] || {}).length) delete route[k]
      if (stage.absent.includes('routing') && !Object.keys(route).length) delete prefs.routing
      if (JSON.stringify(prefs.routing) !== before) wbBackupCheck(await wbStoreSet(WB_PREFS_KEY, prefs), 'backup_rollback')
    }
  }
  wbBackupCheck(await wbStoreDel(WB_BACKUP_STAGE), 'backup_rollback')
}

// Kettu commits one storage key at a time. Stage only new IDs and publish
// them together through the index, last. The full undo values stay in memory.
async function wbBackupCommit(accounts, added, prefs, next, deadline) {
  const ids = accounts.map(a => a.id)
  const before = ids.length ? ids : await wbStoreGet('account-index', null, true)
  const undo = []
  async function write(key, value, prior) {
    wbBackupCheck(Date.now() < deadline, 'backup_timeout')
    // A host can fail while acknowledging an already completed write.
    undo.push({ key, prior })
    wbBackupCheck(await wbStoreSet(key, value), 'backup_storage')
  }
  try {
    wbBackupCheck(await wbStoreSet(WB_BACKUP_STAGE, wbBackupMarker(added, prefs, next)), 'backup_storage')
    for (const row of added) await write('account:' + row.id, row, null)
    if (next !== prefs) await write(WB_PREFS_KEY, next, prefs)
    await write('account-index', ids.concat(added.map(a => a.id)), before)
  } catch (e) {
    let restored = true
    for (const { key, prior } of undo.reverse()) {
      const ok = prior === null ? await wbStoreDel(key) : await wbStoreSet(key, prior)
      if (!ok && JSON.stringify(await wbStoreGet(key, null, true).catch(() => undefined)) !== JSON.stringify(prior)) {
        restored = false
        if (key === 'account-index') break // never delete rows still referenced by an index
      }
    }
    wbBackupCheck(restored, 'backup_rollback')
    await wbStoreDel(WB_BACKUP_STAGE)
    throw e
  }
  await wbStoreDel(WB_BACKUP_STAGE)
}

async function wbBackupMerge(input, accounts, prefs, deadline) {
  const { count, version, mode, fileName, accounts: rows } = input
  wbBackupCheck(wbBackupShape(input, ['fileName', 'version', 'count', 'mode', 'accounts']) &&
    (version === 1 || version === 2) && wbBackupFileName(fileName, version) &&
    (version === 1 ? mode === '' : WB_ROUTE_MODES.includes(mode)) && Array.isArray(rows) &&
    Number.isSafeInteger(count) && count > 0 && (version === 1 ? rows.length <= count : rows.length === count))
  wbBackupCheck(count <= WB_BACKUP_LIMIT && !wbTextOverLimit(JSON.stringify(rows), WB_BACKUP_BYTES), 'backup_size')
  wbBackupValidate(rows, accounts, prefs, version)
  const seen = new Set(accounts.map(wbBackupKey))
  const routing = prefs?.routing || {}
  const options = { ...routing.accounts }
  const manual = { ...routing.manual }
  const reserved = new Set([...accounts.map(a => a.id), ...Object.keys(options), ...Object.values(manual)])
  const added = []
  let changed = false
  for (const row of rows) {
    wbBackupCheck(Date.now() < deadline, 'backup_timeout')
    const key = wbBackupKey(row)
    if (seen.has(key)) continue
    seen.add(key)
    wbBackupCheck(accounts.length + added.length < WB_BACKUP_LIMIT, 'backup_size')
    const id = await wbBackupFreshId(reserved)
    const now = Date.now()
    const { site, uid, name, enterpriseId, enterpriseName, tags } = row
    // No source or grant. This preserves the card's name and allows only the
    // official targeted login to bind this site, full UID and enterprise.
    added.push({ id, site, uid, name, enterpriseId, enterpriseName, tags, expired: true, createdAt: now, updatedAt: now })
    const route = row.routing
    if (!route.enabled || route.order || route.weight !== 1) {
      wbBackupCheck(Object.keys(options).length < 200, 'backup_routing') // wbRoutePrefs bound
      options[id] = { enabled: route.enabled, order: route.order, weight: route.weight }
      changed = true
    }
    if (route.manual && (!manual[site] || !accounts.some(a => a.site === site))) {
      manual[site] = id
      changed = true
    }
  }
  // An existing installation keeps its mode and occupied manual selections.
  const restoreMode = !accounts.length && added.length && version === 2 && mode !== (routing.mode || 'smart')
  const next = changed || restoreMode ? { ...prefs, routing: { ...routing, ...(restoreMode ? { mode } : {}), accounts: options, manual } } : prefs
  const data = await wbBackupSnapshot(accounts.concat(added), next)
  if (added.length) await wbBackupCommit(accounts, added, prefs, next, deadline)
  return { data, backup: { count, added: added.length, skipped: count - added.length, needsLogin: added.length, fileName, cancelled: false } }
}

async function wbBackupRun(type) {
  wbBackupCheck(!wbBackupBusy, 'backup_busy')
  wbBackupCheck(wbNativeApi() && wbNative.state !== 'unavailable', 'backup_unavailable')
  wbBackupBusy = true
  try {
    const empty = { count: 0, added: 0, skipped: 0, needsLogin: 0, fileName: '', cancelled: false }
    if (type === 'account.backup.export') {
      const doc = await wbBackupLocked(wbBackupDocument)
      const saved = await wbBackupNative('backupExport', { data: doc.data }, 15000)
      wbBackupCheck(wbBackupShape(saved, ['fileName', 'count']) && wbBackupFileName(saved.fileName, 2) && saved.count === doc.count)
      return { data: await wbBackupLocked(wbBackupSnapshot), backup: { ...empty, count: doc.count, skipped: doc.skipped, fileName: saved.fileName } }
    }
    const deadline = Date.now() + 105000 // allow rollback before Kettu's 115-second UI deadline
    const input = await wbBackupNative('backupImport', {}, 95000)
    if (wbBackupShape(input, ['cancelled']) && input.cancelled === true) {
      return { data: await wbBackupLocked(wbBackupSnapshot), backup: { ...empty, cancelled: true } }
    }
    wbBackupCheck(input && typeof input === 'object')
    return await wbBackupLocked((accounts, prefs) => wbBackupMerge(input, accounts, prefs, deadline), true)
  } finally {
    wbBackupBusy = false
  }
}

// Queue after synchronous script initialization and before any account edit.
wbBackupQueue(wbBackupRecover).catch(() => console.error('账号备份回滚未完成'))

// The panel dispatcher has already checked the host's view and frame. The
// picker has its own 90 s deadline. Finish independently of the UI listener
// so native startup, a large restore or a rollback cannot time that hook out.
async function wbHandleBackupMessage(message, frame) {
  const type = message.type
  const requestId = Number.isSafeInteger(message.requestId) ? message.requestId : undefined
  let reply
  try {
    wbBackupCheck(requestId !== undefined && wbBackupShape(message, ['type', 'requestId']), 'backup_request')
    reply = { type: 'snapshot', saved: type, requestId, ...await wbBackupRun(type) }
  } catch (e) {
    const code = Object.prototype.hasOwnProperty.call(WB_BACKUP_ERRORS, e?.backupCode) ? e.backupCode : 'backup_storage'
    reply = { type: 'error', saved: type, requestId, code, message: WB_BACKUP_ERRORS[code] }
  }
  await kettu.call('ui.postMessage', reply, { frame }).catch(() => {})
}
