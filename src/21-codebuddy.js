// A browser approval belongs to one explicit panel action. The only shared
// account state is the verified UID and the opaque profile revision. The CLI
// owns the login files, browser, device identity and refresh lifecycle.
'use strict'

const WB_CODEBUDDY_CHANGE = 'codebuddy-login-change'
let wbCodeBuddyPending = null
let wbCodeBuddySequence = 0
let wbCodeBuddyInstalled = null
let wbCodeBuddyLoginError = null

async function wbCodeBuddyAvailable() {
  if (!wbNativeApi() || wbNative.state === 'unavailable') return false
  if (!wbCodeBuddyInstalled || Date.now() >= wbCodeBuddyInstalled.until) {
    const check = wbNativeRequest('cliAvailable', {}, 1500).then(r => r?.ready === true, () => false)
    wbCodeBuddyInstalled = { until: Date.now() + 60000, check }
  }
  const probe = wbCodeBuddyInstalled
  const available = await probe.check
  if (!available && probe === wbCodeBuddyInstalled) wbCodeBuddyInstalled = null
  return available
}

// For verification, a failed read is never the same as an absent account.
async function wbCliAccountRows() {
  const ids = await wbStoreGet('account-index', [], true)
  if (!Array.isArray(ids) || new Set(ids).size !== ids.length) throw wbCliError('store')
  const accounts = await Promise.all(ids.map(id => wbLoadAccount(id, true)))
  if (accounts.some((a, i) => !a || a.id !== ids[i])) throw wbCliError('store')
  return { ids, accounts }
}

function wbCodeBuddyStatus(a, grants, accounts) {
  const binding = grants?.find(g => g.id === a.id)
  const matches = wbCliMatches(binding, a) && !accounts?.some(other => other.id !== a.id && other.site === a.site && other.uid === a.uid)
  const code = !grants ? 'store' : binding?.revoked ? 'cleanup' : !binding ? '' :
    !matches ? 'changed' : wbCliStatus.get(binding.revision)
  const enabled = matches && code !== 'login' && code !== 'mismatch'
  if (wbCodeBuddyPending?.id === a.id && !wbCodeBuddyPending.cancelled) return { enabled, status: 'pending' }
  if (!enabled && wbCodeBuddyLoginError?.id === a.id) return { enabled, status: 'error', error: wbCodeBuddyLoginError.message }
  if (['store', 'cleanup', 'changed', 'unavailable', 'protocol', 'login', 'mismatch'].includes(code)) {
    return { enabled, status: 'error', error: wbCliError(code).message }
  }
  return { enabled, status: enabled ? 'ready' : 'login' }
}

function wbCodeBuddyBegin(id) {
  if (wbCodeBuddyPending) throw wbCliError('busy')
  const sequence = ++wbCodeBuddySequence
  if (id !== undefined && (typeof id !== 'string' || !id)) throw wbCliError('changed')
  wbCodeBuddyLoginError = null
  return wbCodeBuddyPending = { id, sequence, key: '', cancelled: false, removed: new Set() }
}

function wbCodeBuddyCancel() {
  const job = wbCodeBuddyPending
  // Invalidate even the final provider refresh / snapshot of a finished login.
  ++wbCodeBuddySequence
  wbCodeBuddyPending = null
  wbCodeBuddyLoginError = null
  if (!job || job.committed) return
  job.cancelled = true
  if (job.key) return wbCliCancel(job.key)
  if (job.committing) return wbAccountWrites
}

function wbCodeBuddyRemoving(account) {
  // The UID of an untargeted login may not be known until after removal.
  if (wbCodeBuddyPending && account.site === 'workbuddy' && account.uid) wbCodeBuddyPending.removed.add(account.uid)
  if (wbCodeBuddyLoginError?.id === account.id) wbCodeBuddyLoginError = null
}

function wbCodeBuddyAccountChanged(id, account) {
  const job = wbCodeBuddyPending
  if (job && !job.committed && job.id === id && (!account || (job.expected && !wbCliSameAccount(job.expected, account)))) wbCodeBuddyCancel()
}

function wbCodeBuddyCheck(job, uid) {
  if (job.cancelled || job !== wbCodeBuddyPending || job.removed.has(uid)) throw wbCliError('cancelled')
}

function wbCodeBuddyBinding(a, revision, independent) {
  return { id: a.id, uid: a.uid, site: a.site, loginAt: a.loginAt || 0, createdAt: a.createdAt || 0,
    revision, independent, authorizedAt: Date.now() }
}

async function wbCodeBuddyKey(grants) {
  for (let i = 0; i < 4; i++) {
    const key = await wbRandomHex(32)
    if (/^[0-9a-f]{32}$/.test(key) && !wbCliActive.has(key) && !grants.some(g => g.revision === key)) return key
  }
  throw wbCliError('store')
}

// Only invoked from an explicit login click. Never open a browser on a global
// login or switch it. A new profile starts empty and must survive a fresh CLI.
async function wbCodeBuddyAuthorize(job, grants) {
  const site = 'workbuddy'
  if (!job.id && !grants.some(g => !g.independent)) {
    const key = await wbCodeBuddyKey(grants)
    wbCodeBuddyCheck(job)
    job.key = key
    try {
      const check = await wbCliCall('cliCheck', { key, site }, 20000)
      if (!wbCliUID(check.uid) || check.scoped) throw wbCliError('protocol')
      if (!grants.some(g => g.uid === check.uid)) return { uid: check.uid, revision: key, independent: false }
    } catch (e) {
      if (e.cliCode === 'timeout') wbCliCancel(key)
      if (!['login', 'mismatch'].includes(e.cliCode)) throw e
    } finally {
      job.key = ''
    }
  }
  const key = await wbCodeBuddyKey(grants)
  wbCodeBuddyCheck(job)
  job.key = key
  const expected = job.expected?.uid
  const proof = await wbCliCall('cliLogin', { key, site, profile: key, ...(expected ? { uid: expected } : {}) }, 185000)
  job.key = ''
  const uid = proof.uid ?? expected
  if (!wbCliUID(uid)) throw wbCliError('protocol')
  return { uid, revision: key, independent: true, site }
}

// The grants key is the commit point. A small journal (no account object or
// credentials) lets a restart finish rollback or retire the previous profile.
// All calls run on the account write queue.
async function wbCodeBuddyRecover() {
  const change = await wbStoreGet(WB_CODEBUDDY_CHANGE, null, true)
  if (!change) return
  const { next, previous, creating } = change
  const grants = await wbCliGrants()
  const saved = grants.some(g => g.id === next.id && g.revision === next.revision)
  if (!saved && creating) {
    const a = await wbLoadAccount(next.id, true)
    if (a && a.source === 'codebuddy' && wbCliMatches(next, a) && !grants.some(g => g.id === next.id)) {
      const ids = await wbStoreGet('account-index', [], true)
      if (!Array.isArray(ids) || (ids.includes(a.id) && !await wbStoreSet('account-index', ids.filter(id => id !== a.id)))) throw wbCliError('store')
      if (!await wbStoreDel('account:' + a.id)) throw wbCliError('store')
    }
  }
  const retire = saved ? previous : next
  if (retire?.independent && !grants.some(g => g.revision === retire.revision)) await wbCliForget(retire)
  if (!await wbStoreDel(WB_CODEBUDDY_CHANGE)) throw wbCliError('store')
}

async function wbCodeBuddyCommit(job, proof) {
  const { ids, accounts } = await wbCliAccountRows()
  const grants = await wbCliGrants()
  const { uid, revision, independent } = proof
  wbCodeBuddyCheck(job, uid)
  const matches = accounts.filter(a => a.site === 'workbuddy' && a.uid === uid)
  let account = matches[0]
  if (matches.length > 1 || (account && !wbCliEligible(account)) ||
      (job.expected && !wbCliSameAccount(job.expected, account))) throw wbCliError('mismatch')
  const previous = grants.find(g => g.id === account?.id)
  if ((previous && previous.uid !== uid) || grants.some(g => g !== previous && (g.uid === uid || (!g.independent && !independent))) ||
      grants.some(g => g.revision === revision)) throw wbCliError('changed')
  // Re-adding a working UID keeps its grant, including ongoing conversations.
  if (!job.id && previous && wbCodeBuddyStatus(account, grants).enabled) return
  const creating = !account
  if (creating) {
    const id = await wbNewId('wb_')
    if (ids.includes(id) || await wbStoreGet('account:' + id, null, true)) throw wbCliError('store')
    const now = Date.now()
    account = { id, site: 'workbuddy', uid, source: 'codebuddy', name: 'CodeBuddy · ' + wbTail(uid.length > 6 ? uid : id, 6),
      createdAt: now, loginAt: now, updatedAt: now, expired: false }
  }
  // Existing records are reused verbatim, including their original id, usage
  // references and settings. Old WorkBuddy authorization is never replaced.
  const next = wbCodeBuddyBinding(account, revision, independent)
  if (!await wbStoreSet(WB_CODEBUDDY_CHANGE, { next, previous: previous || null, creating })) throw wbCliError('store')
  job.journaled = true
  try {
    wbCodeBuddyCheck(job, uid)
    job.committing = true
    if (creating && (!await wbStoreSet('account:' + account.id, account) || !await wbStoreSet('account-index', ids.concat(account.id)))) throw wbCliError('store')
    wbCodeBuddyCheck(job, uid)
    await wbCliSaveGrants(grants.filter(g => g !== previous).concat(next))
    if (job.cancelled) {
      await wbCliSaveGrants(grants, !grants.length)
      throw wbCliError('cancelled')
    }
    job.committed = true
    if (previous) {
      wbCliAccountChanged(account.id, null)
      wbCliStatus.delete(previous.revision)
    }
    wbCliStatus.set(next.revision, 'verified')
    wbLiveAccountChanged(account)
  } finally {
    try { await wbCodeBuddyRecover() }
    catch (e) {
      // A saved replacement is already usable. Its journal will retry retiring
      // the old private profile on restart or on the next login.
      if (!job.committed) throw e
      job.cleanupPending = true
    }
  }
}

async function wbCodeBuddyLogin(job) {
  let proof
  try {
    wbCodeBuddyCheck(job)
    await wbAccountWrite(wbCodeBuddyRecover)
    const grants = await wbCliGrants()
    if (job.id) {
      const { accounts } = await wbCliAccountRows()
      const target = accounts.find(a => a.id === job.id)
      if (!wbCliEligible(target) || accounts.some(a => a.id !== target.id && a.site === target.site && a.uid === target.uid)) throw wbCliError('mismatch')
      job.expected = wbCodeBuddyBinding(target)
    }
    if (!await wbCodeBuddyAvailable()) throw wbCliError('unavailable')
    try { await wbNativeStart() } catch (e) { throw wbCliError('unavailable') }
    proof = await wbCodeBuddyAuthorize(job, grants)
    wbCodeBuddyCheck(job, proof.uid)
    await wbAccountWrite(() => wbCodeBuddyCommit(job, proof))
  } catch (e) {
    if (job.key && !job.cancelled) wbCliCancel(job.key)
    const error = wbCliError(job.cancelled ? 'cancelled' : e.cliCode || 'store')
    if (job.id && job.sequence === wbCodeBuddySequence) wbCodeBuddyLoginError = { id: job.id, message: error.message }
    throw error
  } finally {
    try {
      if (proof?.independent && !job.journaled) {
        try { await wbCliForget(proof) }
        catch (e) {
          // A duplicate or late approval has no account row. Remember only
          // its private profile for a later cleanup if the CLI was busy.
          await wbAccountWrite(async () => {
            if (!await wbStoreGet(WB_CODEBUDDY_CHANGE, null, true)) await wbStoreSet(WB_CODEBUDDY_CHANGE, { next: proof })
          })
          throw e
        }
      }
    } finally {
      if (wbCodeBuddyPending === job) wbCodeBuddyPending = null
    }
  }
}
