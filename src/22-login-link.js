// Browser authorization pages only. Kettu QuickJS has no URL or URLSearchParams.
// Never copy an input supplied by the panel, a token endpoint or a callback.
'use strict'

function wbLoginUrlAllowed(url, site) {
  if (typeof url !== 'string' || url.length > 8192 || !WB_SITE_IDS.includes(site)) return false
  const match = /^https:\/\/([a-z0-9.-]+)(?::443)?(\/[^\s\\]*)$/i.exec(url)
  if (!match) return false
  const hosts = wbSite(site).ai ? ['www.workbuddy.ai', 'workbuddy.ai'] : ['copilot.tencent.com', 'www.workbuddy.cn', 'workbuddy.cn']
  if (!hosts.includes(match[1].toLowerCase())) return false
  let tail = match[2]
  // Inspect encoded keys, nested parameters and hash routes before using the
  // original link. Repeated escaping must not conceal a callback or a secret.
  try {
    for (let n = 0; n < 4 && tail.includes('%'); n++) tail = decodeURIComponent(tail)
  } catch (e) { return false }
  if (/[\s\x00-\x1f\x7f%\\<>"']/u.test(tail) || /\/\/|(?:javascript|data|file|workbuddy):|\beyJ[\w-]+\.[\w-]+\./i.test(tail)) return false
  const fragments = tail.split('#')
  if (fragments.length > 2 || (fragments[1] && !fragments[1].startsWith('/'))) return false
  const path = fragments.map(s => s.split('?')[0]).join('/')
  if (/(?:^|\/)\.{1,2}(?:\/|$)/.test(path) || /(?:^|[\/._-])(?:call-?back|redirect|return|(?:access|refresh|device|id)?token|code|exchange|refresh)(?:[\/._-]|$)/i.test(path)) return false
  if (!/(?:^|[\/._-])(?:log-?in|sign-?in|sso|oauth2?|auth|authorize|authorization)(?:[\/._-]|$)/i.test(path)) return false
  for (const param of tail.split(/[?#&;]/).slice(1)) {
    const key = param.split('=')[0].replace(/[^a-z0-9]/gi, '').toLowerCase()
    if (/(?:token|secret|password|passwd|credential|callback|redirect|session|cookie|apikey|bearer|ticket|signature)/.test(key) ||
        /^(?:(?:oauth|auth|authorization|grant|verification)?code|authorization|codeverifier|access|refresh|key|url|next|target|goto|continue|return|returnurl|returnto|dest|destination|jwt)$/.test(key)) return false
  }
  return true
}

const wbLoginCopies = new Map()
const wbClosingLogins = new Set()
const WB_LOGIN_ID = /^lg_[a-z0-9_.-]{1,100}$/i
let wbLoginAction = 0

function wbCancelLoginLinks(id) {
  for (const start of wbLoginStarts.values()) if (start.id === id) start.cancelled = true
  const copy = wbLoginCopies.get(id)
  if (copy) copy.cancelled = true
}

// Serialize only the record checks with account changes. A slow system.open
// or clipboard call must never keep cancellation or a new login waiting.
function wbLoginForPanel(id, expected) {
  if (typeof id !== 'string' || !WB_LOGIN_ID.test(id)) return null
  return wbAccountWrite(async () => {
    if (!(await wbLoginIds(true)).includes(id)) return null
    const login = await wbLoadLogin(id, true)
    if (!login || (login.status && login.status !== 'pending') || (login.accountId && !login.expected)) return null
    if (expected && (login.site !== expected.site || login.state !== expected.state || login.createdAt !== expected.createdAt ||
        login.url !== expected.url || login.frame !== expected.frame || login.accountId !== expected.accountId || login.expected !== expected.expected)) return null
    await wbCheckLoginAccount(login)
    if (wbClosingLogins.has(id) || wbLoginBusy.get(id)?.cancelled || login.createdAt > Date.now() || login.expiresAt <= Date.now()) return null
    return login
  }).catch(() => null)
}

function wbCopyLoginLink(id, launch, expected = launch?.login) {
  const existing = wbLoginCopies.get(id)
  if (existing) return existing.promise
  const copy = { action: launch ? launch.action : ++wbLoginAction }
  copy.promise = (async () => {
    const login = await wbLoginForPanel(id, expected)
    if (!login || copy.cancelled || launch?.cancelled || copy.action !== wbLoginAction || Date.now() >= login.expiresAt) return false
    try { return await kettu.call('system.clipboard.write', login.url) !== false } catch (e) { return false }
  })().finally(() => wbLoginCopies.delete(id))
  wbLoginCopies.set(id, copy)
  return copy.promise
}
