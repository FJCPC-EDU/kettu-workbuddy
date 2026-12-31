// The optional loopback preview and the integration suite share this fake host.
// Store, clipboard, browser, native dialog and all WorkBuddy responses are in memory.
import { apiResponse, apiError, loadPlugin, makeAccount, storageWithAccounts } from './helpers.mjs'

export async function panelFixture({ now = Date.now(), storage } = {}) {
  const day = new Date(now + 8 * 3600000).toISOString().slice(0, 10)
  const profile = (id, name, site, tags) => makeAccount({ id, name, site, tags,
    source: 'workbuddy', uid: 'fixture-user-' + id, access: 'fixture-access-' + id, refresh: 'fixture-renewal-' + id,
    loginAt: now - 7200000, createdAt: now - 7200000, expires: now + 86400000, lastRefreshAt: now,
    checkin: { day, at: now - 60000, outcome: id === 'demo_b' ? 'done' : 'failed' },
    credits: { at: now - 20000, total: 164, soonest: now + (id === 'demo_b' ? 3600000 : 7200000) },
  })
  const accounts = [profile('demo_a', 'Alpha', 'workbuddy', ['Blue', 'QA']),
    profile('demo_b', 'Beta', 'workbuddy', ['Green']), profile('demo_c', 'Gamma', 'workbuddy-ai', ['Blue'])]
  const checked = new Set([accounts[1].uid])
  const slots = { importResult: 'new', saved: null, launches: 0, copies: 0, profiles: [] }
  const fileName = 'workbuddy-accounts-20261231-091500.wbbackup'
  const native = {
    async start() { queueMicrotask(() => emit({ type: 'hello', version: 'fixture' })) },
    async send(msg) {
      const answer = (result, error) => emit({ type: 'reply', id: msg.id, ok: !error, result, error })
      if (msg.type === 'info') return answer({ os: 'windows', lanIps: [] })
      if (msg.type === 'backupExport') {
        const { mode, accounts, count } = JSON.parse(msg.data)
        slots.saved = { version: 2, fileName, mode, accounts, count }
        return answer({ fileName, count })
      }
      if (msg.type === 'backupImport') {
        if (slots.hold) await slots.hold
        if (slots.importResult === 'cancel') return answer({ cancelled: true })
        if (slots.importResult === 'timeout') return answer(null, 'backup_timeout')
        if (slots.importResult === 'duplicate') return answer(slots.saved || { cancelled: true })
        const legacy = slots.importResult === 'legacy'
        const accounts = slots.profiles.length ? slots.profiles : [{ site: 'workbuddy', uid: 'fixture-user-d', name: 'Delta',
          enterpriseId: '', enterpriseName: '', tags: legacy ? [] : ['Imported'], routing: { enabled: true, manual: false, weight: 1, order: 0 } }]
        return answer({ version: legacy ? 1 : 2, fileName: legacy ? fileName.replace('.wbbackup', '.json') : fileName,
          mode: legacy ? '' : 'smart', accounts, count: accounts.length })
      }
      return answer({})
    },
  }
  const initial = storage || { ...storageWithAccounts(accounts), 'boot-version': '0.5.21',
    prefs: { registerProviders: true, access: { key: 'fixture-key-for-tests' }, checkinTime: '09:05',
      models: { workbuddy: ['main', 'backup'], 'workbuddy-ai': null }, routing: { mode: 'order' } },
    'routing-state': { blocks: Object.fromEntries(accounts.slice(0, 2).map(a => [a.id + '|main',
      { at: now, loginAt: a.loginAt, until: now + 3600000, reason: 'model-quota' }])) },
  }
  async function fetch(url, init) {
    const { pathname } = new URL(url)
    const uid = init.headers['X-User-Id']
    if (pathname === '/v3/config') return apiResponse({ agents: { workbuddy: { models: [] }, cli: { models: ['main', 'backup', 'vision'] } },
      models: [{ id: 'main', name: 'Main', credits: 'x0', supportsToolCall: true }, { id: 'backup', name: 'Backup', credits: 'x0' },
        { id: 'vision', name: 'Vision', credits: 'x1', supportsImages: true }, { id: 'demo-image', tags: ['text-to-image'] }] })
    if (pathname === '/v2/plugin/auth/state') return apiResponse({ state: 'demo-state-' + ++slots.launches,
      authUrl: 'https://' + (url.includes('workbuddy.ai') ? 'www.workbuddy.ai' : 'copilot.tencent.com') + '/login?example=offline' })
    if (pathname.includes('/auth/token')) return apiError(200, { code: 11217 })
    if (pathname.endsWith('get-user-resource-summary')) return apiResponse({ IsPaidUser: true, SubscriptionPackageName: 'Pro',
      Packages: [{ PackageCode: 'demo', CapacityUnit: 'credits', CycleTotalCapacity: 200, CycleRemainCapacity: 164 }] })
    if (pathname.endsWith('get-user-resource-paid-packages')) return apiResponse({ Accounts: [] })
    if (pathname.endsWith('get-user-resource-free-packages') || pathname.endsWith('get-user-resource')) return apiResponse({ Accounts: [
      { AccountId: 'one', PackageCode: 'demo', CapacityRemain: 124 },
      { AccountId: 'two', PackageCode: 'demo', CapacityRemain: 40, CapacityType: 4, PackageName: 'Daily', CycleEndTime: now + (uid === accounts[1].uid ? 3600000 : 7200000) },
      { AccountId: 'three', CapacityUnit: 'point', CapacityRemain: 15000 },
    ] })
    if (pathname.endsWith('checkin-activity-status')) return apiResponse({ active: true, today_checked_in: checked.has(uid) })
    if (pathname.endsWith('/daily-checkin')) { checked.add(uid); return apiResponse({ credit: 2 }) }
    if (pathname.endsWith('/growth/tasks')) return apiResponse({ tasks: [{ task_code: 'demo', name: 'Demo', current: 1, target: 3, status: 'active' }] })
    return apiResponse({})
  }
  const emit = message => plugin.emit('native.message', { message })
  const plugin = loadPlugin({ now, storage: initial, native, fetch, timeoutCap: 1000,
    hooks: { accountGap() {} },
    open: async () => ({ status: 200, handle: 'fixture-up' }),
    read: async () => ({ data: 'data: {"choices":[{"delta":{"content":"OK"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', done: true }),
    instrument: code => code.replace('const WB_NATIVE_BUNDLED = false', 'const WB_NATIVE_BUNDLED = true'),
  })
  const call = plugin.kettu.call
  plugin.kettu.call = async (op, ...args) => {
    if (op === 'system.clipboard.write') slots.copies++
    if (op === 'storage.set' && args[0] === 'account-index' && slots.failIndex) {
      slots.failIndex = false
      throw Error('Synthetic index failure')
    }
    return call(op, ...args)
  }
  await plugin.waitFor(() => plugin.providers.has('cn') && plugin.providers.has('ai'))
  await plugin.settle()
  async function dispatch(message, frame = 'preview-panel') {
    const start = plugin.posted.length
    const replies = () => plugin.posted.slice(start).filter(r => r.to?.frame === frame && r.message.requestId === message.requestId)
      .map(r => r.message)
    await plugin.emit('ui.message', { view: 'panel', frame, message: structuredClone(message) })
    if (message.type?.startsWith('account.backup.')) await plugin.waitFor(() => replies().length)
    return replies()
  }
  return { plugin, slots, dispatch }
}
