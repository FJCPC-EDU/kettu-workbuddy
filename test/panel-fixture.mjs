// The optional loopback preview and the integration suite share this fake host.
// Store, clipboard, browser, native dialog and all WorkBuddy responses are in memory.
import { apiResponse, apiError, loadPlugin, makeAccount, storageWithAccounts } from './helpers.mjs'

export async function panelFixture({ now = Date.now(), storage, taskDemo = false } = {}) {
  const day = new Date(now + 8 * 3600000).toISOString().slice(0, 10)
  const midnight = Date.parse(day + 'T00:00:00+08:00') + 86400000
  const profile = (id, name, site, tags) => makeAccount({ id, name, site, tags,
    source: 'workbuddy', uid: 'fixture-user-' + id, access: 'fixture-access-' + id, refresh: 'fixture-renewal-' + id,
    loginAt: now - 7200000, createdAt: now - 7200000, expires: now + 86400000, lastRefreshAt: now,
    checkin: { day, at: now - 60000, outcome: id === 'demo_b' ? 'done' : 'failed' },
    credits: { at: now - 20000, total: 164, soonest: now + (id === 'demo_b' ? 3600000 : 7200000) },
  })
  const accounts = [profile('demo_a', 'Alpha', 'workbuddy', ['Blue', 'QA']),
    profile('demo_b', 'Beta', 'workbuddy', ['Green']), profile('demo_c', 'Gamma', 'workbuddy-ai', ['Blue'])]
  if (taskDemo) {
    const limited = profile('demo_limited', 'Delta', 'workbuddy', ['Cooldown'])
    accounts.push(limited)
    for (const a of [accounts[0], limited]) {
      a.taskPauseUntil = midnight
      a.taskPause = { at: now - 60000, loginAt: a.loginAt, until: midnight, kind: a === limited ? 'limited' : 'auth' }
    }
    accounts[0].checkin.authRefused = true
  }
  const checked = new Set([accounts[1].uid])
  const slots = { importResult: 'new', saved: null, launches: 0, copies: 0, profiles: [], writes: [], wakes: 0 }
  const fileName = 'workbuddy-accounts-20261231-091500.wbbackup'
  const native = {
    async start() { queueMicrotask(() => emit({ type: 'hello', version: '0.5.30' })) },
    async send(msg) {
      const answer = (result, error) => emit({ type: 'reply', id: msg.id, ok: !error, result, error })
      if (msg.type === 'info') return answer({ os: 'windows', lanIps: [] })
      if (msg.type === 'workbuddyStatus') return answer({ found: [{ client: 'workbuddy', version: '5.13.2', layout: 'versioned' }] })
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
  // Synthetic server state. Only a submitted operation changes the corresponding readback.
  const earned = new Map(accounts.map(a => [a.uid, new Set()]))
  function taskResponse(url, init, uid) {
    const { pathname: path, search } = new URL(url)
    const op = path.split('/').pop(), state = earned.get(uid)
    const beta = uid === accounts[1].uid
    if (path.includes('/auth/token')) return apiResponse({ accessToken: 'fixture-renewed-grant', refreshToken: 'fixture-renewal', expiresIn: 3600 })
    if (path.endsWith('/login/account')) return apiResponse({ uid: accounts[0].uid, nickname: 'Alpha', type: 'personal' })
    if (!state) return
    if (path.endsWith('/growth/tasks')) return beta ? apiError(503, {}) : apiResponse({ tasks: [
      { task_code: 'ai_chat', name: 'Chat', status: state.has('accept') ? 'accepted' : 'not_accepted', current: 0, target: 2 },
      { task_code: 'expert', name: 'Expert', status: state.has('growth') ? 'claimed' : 'completed', reward_credit: 4 },
      { task_code: 'template_5', name: 'Templates', status: 'completed', cooldown_seconds: 720 },
    ] })
    const data = {
      info: { name: 'Buddy' }, status: { state: state.has('depart') ? 'traveling' : beta && !state.has('arrival') ? 'arrived' : 'idle', daily_limit_reached: false },
      config: path.includes('/travel/') ? { locations: [{ id: 1, name: 'Hangzhou' }, { id: 2, name: 'Suzhou' }] } : { in_period: search.includes('starbucks') },
      energy: { balance: state.has('open') ? 0 : 8 }, quota: { affordable: 1, max_open_count: 1, energy_cost: 8 },
      streak: { streak: { days: 8 }, makeup_cards: { balance: 1 }, redemption_status: { tiers: [
        { days: 7, voucher_cost: 1, voucher_balance: 1, status: state.has('redeem') ? 'redeemed' : 'available' },
      ] } }, heatmap: { cells: [{ date: new Date(midnight - 86400000).toISOString().slice(0, 10), score: state.has('use') ? 1 : 0 }] },
      summary: { module: { enabled: true }, chances: state.has('draw') ? 0 : 1 },
      'compensation-status': { active: true, claimed: state.has('claim-compensation') },
      tasks: { tasks: [{ task_code: 'summer', name: 'Demo activity', progress: 1, target_count: 1, claimed_at: state.has('campaign') ? now : null }] },
      vouchers: { items: [{ prize_code: 'Offline', unused: 1 }] },
    }[op]
    if (data) return apiResponse(data)
    if (op === 'get-user-resource' && path.startsWith('/billing/')) return apiResponse({ can_claim_gift: true, gift_claimed: state.has('claim-gift') })
    if (init.method !== 'POST' || !['accept', 'claim', 'claim-gift', 'claim-compensation', 'draw', 'use', 'open', 'redeem', 'depart'].includes(op)) return
    const action = op !== 'claim' ? op : path.includes('/travel/') ? 'arrival' : path.includes('/portal/') ? 'campaign' : 'growth'
    slots.writes.push(action)
    state.add(action)
    return apiResponse(op === 'accept' ? { results: [{ task_code: 'ai_chat', status: 'accepted' }] } : { claimed: true, credit: 4 })
  }
  async function fetch(url, init) {
    const { pathname } = new URL(url)
    const uid = init.headers['X-User-Id']
    if (taskDemo && pathname !== '/v3/config') {
      const result = taskResponse(url, init, uid)
      if (result) return result
    }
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
    if (pathname.endsWith('/daily-checkin')) { slots.writes.push('checkin'); checked.add(uid); return apiResponse({ credit: 2 }) }
    if (pathname.endsWith('/growth/tasks')) return apiResponse({ tasks: [{ task_code: 'demo', name: 'Demo', current: 1, target: 3, status: 'active' }] })
    return apiResponse({})
  }
  const emit = message => plugin.emit('native.message', { message })
  const plugin = loadPlugin({ now, storage: initial, native, fetch, timeoutCap: taskDemo ? 35 : 1000,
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
    if (taskDemo && message.type === 'tasks.execute' && message.action === 'all') {
      slots.wakes++
      await plugin.emit('background.wake')
    }
    if (message.type?.startsWith('account.backup.')) await plugin.waitFor(() => replies().length)
    if (message.background) {
      await plugin.waitFor(() => replies().some(r => r.type === 'error' || r.saved === message.type), 30000)
    }
    return replies()
  }
  return { plugin, slots, dispatch }
}
