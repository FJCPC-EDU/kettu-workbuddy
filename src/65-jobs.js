// Local housekeeping only. The official CLI owns sign-in and renewal.
'use strict'

async function wbBroadcast(message) {
  try {
    await kettu.call('ui.postMessage', message)
  } catch (e) {
    // No open panel is not an error.
  }
}

async function wbRefreshNativeViews() {
  for (const view of ['overview', 'status']) {
    try {
      await kettu.call('views.refresh', { view: view })
    } catch (e) {}
  }
}

let wbStatusLast

function wbCodeBuddyReady(snap, row) {
  return !!(snap.codebuddy?.available && row.codebuddy?.enabled && row.routingEnabled !== false)
}

async function wbUpdateStatus(snapshot) {
  let snap = snapshot
  if (!snap) {
    const [accounts, grants, prefs, available] = await Promise.all([wbListAccounts(), wbCliGrants(), wbLoadPrefs(), wbCodeBuddyAvailable()])
    snap = { codebuddy: { available, pending: !!wbCodeBuddyPending }, accounts: accounts.map(a => ({
      codebuddy: wbCodeBuddyStatus(a, grants, accounts), routingEnabled: wbCliRouteEnabled(prefs.routing, a.id),
    })) }
  }
  const count = snap.accounts.filter(row => wbCodeBuddyReady(snap, row)).length
  const en = !/^zh/i.test(await wbResolveViewLocale())
  const text = !snap.codebuddy?.available ? (en ? 'CodeBuddy CLI unavailable' : '本机 CodeBuddy CLI 不可用')
    : snap.codebuddy.pending ? (en ? 'Signing in to CodeBuddy' : '正在登录 CodeBuddy')
    : !snap.accounts.length ? (en ? 'Sign in to CodeBuddy' : '请登录 CodeBuddy')
    : count + '/' + snap.accounts.length + (en ? ' accounts enabled' : ' 个账号已登录并启用')
  if (wbStatusLast === text) return
  try {
    await kettu.call('status.set', text)
    wbStatusLast = text
  } catch (e) { console.error('CodeBuddy status update failed') }
}

// Do not resume retired job checkpoints, pending media, OAuth or device tasks.
// The catalogue TTL and per-login locks are maintained by wbEnsureProviders.
let wbMaintenance
function wbTick() {
  if (wbMaintenance) return wbMaintenance
  wbMaintenance = (async () => {
    await Promise.all([wbCreditLedger.retry(), wbQuotaLedger.retry()])
    try { await wbForwardStart() } catch (e) { console.error('Local relay unavailable') }
    await wbNativeTick()
    await wbEnsureProviders(false)
  })().finally(() => { wbMaintenance = null })
  return wbMaintenance
}
