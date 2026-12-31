// WorkBuddy browser grant rotation. See niyouqianma/workbuddy2api-hub
// v2.9.4–v2.9.6, docs/REFRESH-ENGINE-PARITY.md (MIT, Copyright (c) 2026).
'use strict'

const WB_REFRESH_UNKNOWN = '续期结果未知，已停止重复提交，请重新登录 WorkBuddy'
const WB_RENEWAL_FIELDS = ['uncertainRefreshDigest', 'authFailed401', 'aheadFails', 'aheadRetryAt',
  'refreshFailureKind', 'refreshFailureTotal', 'refreshExhausted']

function wbRetryAfterAt(headers) {
  const raw = wbRouteHeader(headers, 'retry-after')
  if (!raw) return 0
  const at = /^\d+$/.test(raw) ? Date.now() + Number(raw) * 1000 : Date.parse(raw)
  return Number.isFinite(at) && at > Date.now() && at < 8640000000000000 - WB_DAY_MS ? at : 0
}

async function wbGrantDigest(a) {
  const result = await kettu.call('crypto.sha256', { data: JSON.stringify([a.access, a.refresh]) })
  if (!/^[a-f0-9]{64}$/i.test(result?.hex)) throw wbErr('无法核对 WorkBuddy 授权，请稍后重试')
  return result.hex
}

// Old browser rows can carry the enterprise ID only in the access token. Use
// claims to restrict an existing grant, never to authorize an unknown source.
async function wbRestoreGrant(a) {
  if (!wbWorkBuddyGrant(a)) return a
  if (a.refreshRevocationConfirmed === true) {
    a.expired = true
    a.expiredReason = '登录已被 WorkBuddy 撤销，请重新登录'
  }
  if (a.access.includes('.')) {
    const claims = await wbJwtClaims(a.access)
    const ent = claims?.enterprise_id ? String(claims.enterprise_id) : ''
    if ((claims?.sub && String(claims.sub) !== a.uid) || (ent && (!wbCredential(ent) || (a.enterpriseId && a.enterpriseId !== ent)))) {
      a.expired = true
      a.expiredReason = '授权账号不匹配，请重新登录 WorkBuddy'
    } else if (ent) a.enterpriseId = ent
  }
  if (a.uncertainRefreshDigest && a.uncertainRefreshDigest !== await wbGrantDigest(a)) {
    for (const key of WB_RENEWAL_FIELDS) delete a[key]
  }
  return a
}

function wbRenewalHold(a) {
  return a.uncertainRefreshDigest ? WB_REFRESH_UNKNOWN : a.refreshExhausted ? '续期已暂停，请重新登录 WorkBuddy' : ''
}

// Record intent before dispatch. A crash, lost response or failed credential
// commit leaves this exact pair protected, including after the next startup.
async function wbBeginRenewal(account, rejected) {
  const digest = await wbGrantDigest(account)
  const saved = await wbUpdateAccount(account.id, current => {
    if (!wbSameCredentials(account, current) || !wbRefreshable(current) || current.uncertainRefreshDigest ||
        wbAuthPaused(current) || current.aheadRetryAt > Date.now()) return false
    current.uncertainRefreshDigest = digest
    if (rejected) current.authFailed401 = true
  })
  if (!saved) throw wbErr('账号已变化或无法保存续期记录，未提交续期', { status: 409, notSent: true })
  return digest
}

async function wbRejectAccess(account) {
  await wbUpdateAccount(account.id, current => {
    if (!wbSameCredentials(current, account) || current.expired || current.authFailed401) return false
    current.authFailed401 = true
  })
}

async function wbRenewalFailure(account, digest, e) {
  const now = Date.now()
  const retry = e.notSent || e.refused || e.authChanged
  const saved = await wbUpdateAccount(account.id, latest => {
    if (!wbSameCredentials(account, latest) || latest.expired || latest.uncertainRefreshDigest !== digest) return false
    if (e.identityMismatch || e.unusable) {
      delete latest.uncertainRefreshDigest
      latest.expired = true
      latest.expiredAt = now
      latest.expiredReason = e.identityMismatch ? '授权账号不匹配，请重新登录 WorkBuddy' : '授权无法续期，请重新登录 WorkBuddy'
    } else if (retry) {
      delete latest.uncertainRefreshDigest
      const kind = e.notSent ? 'unsent' : String(e.status) + '/' + (Number(e.code) || 0)
      const failures = latest.refreshFailureKind === kind ? (latest.aheadFails || 0) + 1 : 1
      latest.refreshFailureKind = kind
      latest.aheadFails = failures
      latest.refreshFailureTotal = (latest.refreshFailureTotal || 0) + 1
      latest.aheadRetryAt = Math.max(e.retryAt || 0, now + 60000 * Math.pow(2, Math.min(4, failures - 1)))
      if (!e.notSent && (failures >= 6 || latest.refreshFailureTotal >= 12)) latest.refreshExhausted = true
    }
    latest.lastError = latest.expiredReason || wbRenewalHold(latest) || 'WorkBuddy 续期失败，稍后自动重试'
    latest.lastErrorAt = now
  })
  return saved
}
