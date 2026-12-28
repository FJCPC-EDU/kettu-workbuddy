// Header semantics from workbuddy2api-hub backend/wb_identity.py.
// An account selects one complete profile. No automatic identity fallback.
'use strict'

// Official CodeBuddy CLI Linux contract (gateway v1.14.49): the Linux build is exempt from
// TuringShield, so the CN CLI identity needs no X-Device-Token. The installed version stays
// 2.191.9 to match the plugin's existing reported CLI identity (panel-0424 snapshot).
const WB_CN_CLI_VERSION = '2.191.9'
const WB_CN_CLI_UA = 'CLI/2.191.9 CodeBuddy/2.191.9'
const WB_CN_CLI_SDK_NODE = 'v24.21.0'
const WB_CN_CLI_SDK_OS = 'Linux'

async function wbDevice(uid, salt, length) {
  const digest = await kettu.call('crypto.sha256', { data: String(salt) + ':' + String(uid) })
  return String(digest && digest.hex ? digest.hex : '').slice(0, length || 36)
}


function wbForwardSite(account) {
  const site = wbSite(account.site)
  return !site.ai && wbIdentityOf(account) === 'vscode'
    ? Object.assign({}, site, { endpoint: 'https://www.workbuddy.cn' }) : site
}

function wbIdentityProfile(site, account) {
  const identity = wbIdentityOf(account)
  if (identity === 'vscode') return { type: 'VSCode', version: '1.151.1', productVersion: '4.12.44272834', ua: 'VSCode/1.151.1 CodeBuddy/4.12.44272834' }
  if (identity === 'cli') {
    if (!site.ai) return { type: 'CLI', version: WB_CN_CLI_VERSION, ua: WB_CN_CLI_UA }
    return { type: 'CLI', version: '2.191.9', ua: 'CLI/2.191.9 CodeBuddy/2.191.9' }
  }
  return { type: 'WorkBuddy', version: site.app, ua: wbCliAgent(site) }
}

/** The User-Agent a chat relay request actually sends for this account: the desktop CLI agent
 *  string, or the VSCode / CLI profile of the selected identity. Derived from the same header
 *  construction as wbForwardChatHeaders / wbBuildIdentityHeaders (never hard-coded in the UI). */
function wbIdentityUserAgent(account) {
  const site = wbSite(account && account.site)
  return wbIdentityProfile(site, account).ua
}

function wbIdentityUuid(hex) {
  return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' + hex.slice(16, 20) + '-' + hex.slice(20)
}

function wbIdentityUuid4(hex) {
  return wbIdentityUuid(hex.slice(0, 12) + '4' + hex.slice(13, 16) + ((parseInt(hex[16], 16) & 3) | 8).toString(16) + hex.slice(17))
}

async function wbIdentityId() {
  const hex = await wbRandomHex(32)
  return Date.now().toString(16).padStart(12, '0').slice(-12) + '7' + hex.slice(13, 16) + ((parseInt(hex[16], 16) & 3) | 8).toString(16) + hex.slice(17)
}

/** Outbound X-Client-* trio shared by CN and Intl desktop captures (wb_identity.py desktop_client_headers). */
function wbClientHeaders(site, account) {
  if (account && wbIdentityOf(account) === 'cli' && !site.ai) {
    return { 'X-Client-Version': WB_CN_CLI_VERSION, 'X-Client-Platform': 'linux', 'X-Client-Product': 'CodeBuddy' }
  }
  return { 'X-Client-Version': site.app, 'X-Client-Platform': 'windows', 'X-Client-Product': site.ai ? 'workbuddy-ai' : 'WorkBuddy' }
}

let wbDeviceTokenStoreCache = null

// Like the hub's 5-second device-token cache: chat requests stay cheap while an updated
// plugin-storage token is picked up within seconds.
async function wbDeviceTokenStore() {
  const now = Date.now()
  if (wbDeviceTokenStoreCache && now - wbDeviceTokenStoreCache.at < 5000) return wbDeviceTokenStoreCache.value
  const saved = await wbStoreGet('device-tokens', null)
  const raw = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {}
  const accounts = raw.accounts && typeof raw.accounts === 'object' && !Array.isArray(raw.accounts) ? raw.accounts : {}
  const global = raw.global && typeof raw.global === 'object' ? raw.global : null
  const legacy = await wbStoreGet('device-token', '')
  const literal = typeof legacy === 'string' ? legacy : legacy && typeof legacy === 'object' ? legacy.token : ''
  const value = { accounts: accounts, global: global, literal: literal || '' }
  wbDeviceTokenStoreCache = { at: now, value: value }
  return value
}

function wbDeviceTokenFresh(entry, now) {
  if (!entry) return ''
  if (typeof entry === 'string') return wbCleanDeviceToken(entry)
  if (typeof entry !== 'object') return ''
  const expires = Number(entry.expiresAt || entry.expires_at || 0)
  if (expires > 0 && expires <= now) return ''
  return wbCleanDeviceToken(entry.token)
}

/**
 * Five-layer X-Device-Token resolution (hub v2.9.1/v2.9.2) adapted to plugin storage:
 *   1. per-UID push   (device-tokens.accounts[uid])
 *   2. login-saved    (account.deviceToken)
 *   3. imported field (account.device_token)
 *   4. global push    (device-tokens.global, CN only)
 *   5. global static  (device-token, CN only)
 * Shared global layers are never sent to the Intl build, so accounts cannot be
 * cross-linked by one device token. Every value is capped at 128 KiB visible ASCII.
 */
async function wbDeviceTokenOf(account, site) {
  const now = Date.now()
  const uid = account && typeof account.uid === 'string' ? account.uid.trim() : ''
  const store = await wbDeviceTokenStore()
  if (uid) {
    const pushed = wbDeviceTokenFresh(store.accounts[uid], now)
    if (pushed) return { token: pushed, channel: 'push_account', bytes: pushed.length }
  }
  if (account) {
    const saved = wbCleanDeviceToken(account.deviceToken)
    if (saved) return { token: saved, channel: 'account_saved', bytes: saved.length }
    const imported = wbCleanDeviceToken(account.device_token)
    if (imported) return { token: imported, channel: 'account_imported', bytes: imported.length }
  }
  if (!(site && site.ai)) {
    const global = wbDeviceTokenFresh(store.global, now)
    if (global) return { token: global, channel: 'push_global', bytes: global.length }
    const literal = wbCleanDeviceToken(store.literal)
    if (literal) return { token: literal, channel: 'global_static', bytes: literal.length }
  }
  return { token: '', channel: 'none', bytes: 0 }
}

async function wbResolveDeviceToken(account, site) {
  return (await wbDeviceTokenOf(account, site)).token
}

/** Six-channel audit view: source channel, byte length and readiness, never the token. */
async function wbDeviceTokenAudit(account, site) {
  const got = await wbDeviceTokenOf(account, site)
  return { channel: got.channel, bytes: got.bytes, ready: !!got.token }
}

/** Adds X-Device-Token (or the official VSCode missing-SDK marker) to an outbound header map. */
async function wbAttachDeviceToken(headers, site, account) {
  if (!headers || !account || wbIsKeyAccount(account)) return headers
  const identity = wbIdentityOf(account)
  // The Linux CLI build is exempt from TuringShield and sends neither token nor error header.
  if (identity === 'cli' && !site.ai) return headers
  const token = await wbResolveDeviceToken(account, site)
  if (token) {
    headers['X-Device-Token'] = token
    return headers
  }
  // The official non-enterprise VSCode extension always sends token or error (hub #431).
  if (identity === 'vscode' && !site.ai && !account.enterpriseId) headers['X-Device-Token-Error'] = 'sdk_not_initialized'
  return headers
}

/** Link headers of desktop auxiliary calls (refresh): traceparent + three-part b3, no parent span. */
async function wbAuxTraceHeaders() {
  const trace = await wbIdentityId(), span = await wbRandomHex(16)
  return { 'X-Trace-ID': trace, traceparent: '00-' + trace + '-' + span + '-01', b3: trace + '-' + span + '-1', 'X-B3-TraceId': trace, 'X-B3-SpanId': span, 'X-B3-Sampled': '1' }
}

async function wbIdentityTrace(vscode) {
  const trace = await wbIdentityId(), span = await wbRandomHex(16), parent = await wbRandomHex(16)
  const headers = { 'X-Trace-ID': trace, 'X-B3-TraceId': trace, 'X-B3-SpanId': span, 'X-B3-ParentSpanId': parent, 'X-B3-Sampled': '1', b3: trace + '-' + span + '-1-' + parent }
  if (!vscode) headers.traceparent = '00-' + trace + '-' + span + '-01'
  return headers
}

async function wbBuildIdentityHeaders(site, account, ids, model) {
  const identity = wbIdentityOf(account), vscode = identity === 'vscode', cliCN = identity === 'cli' && !site.ai
  const profile = wbIdentityProfile(site, account)
  const state = !vscode && !(ids && ids.conv) ? await wbLoadState() : null
  const conv = vscode ? await wbRandomHex(32) : ids && ids.conv ? ids.conv.replace(/-/g, '') : await wbDevice(account.id, state.salt + ':identity-aux', 32)
  const turn = vscode || !(ids && ids.turn) ? await wbIdentityId() : ids.turn
  const message = await wbIdentityId()
  const headers = Object.assign({
    'Content-Type': 'application/json', Accept: 'application/json',
    Authorization: 'Bearer ' + account.access, 'X-User-Id': account.uid || '',
    'X-Domain': wbHostOf(site.endpoint), 'X-Product': 'SaaS',
    'User-Agent': profile.ua, 'X-IDE-Type': profile.type, 'X-IDE-Name': profile.type, 'X-IDE-Version': profile.version,
    'X-Agent-Intent': 'craft', 'X-Agent-Type': 'main',
    'X-Conversation-ID': vscode ? conv : wbIdentityUuid4(conv),
    'X-Conversation-Request-ID': turn, 'X-Conversation-Message-ID': message, 'X-Request-ID': vscode ? turn : message,
  }, wbEnterpriseHeaders(account), await wbIdentityTrace(vscode))
  if (vscode) {
    headers['X-Product-Version'] = profile.productVersion
    headers['X-Env-ID'] = 'production'
    const hex = await wbRandomHex(32)
    headers['X-Request-Trace-Id'] = wbIdentityUuid4(hex)
    if (site.ai) headers['X-Private-Data'] = 'true'
    // network:* lets Kettu accept underscore header names (ANY_HEADER_NAME).
    // Chat requests keep the official monitor timestamps and model header.
    if (model) {
      headers['X-Model-ID'] = model
      headers.monitor_promptPrepareStartTime = String(Date.now())
      headers.monitor_httpSendTime = String(Date.now())
    }
  } else {
    Object.assign(headers, {
      'X-Agent-Purpose': 'conversation', 'X-Agent-Runtime': 'other', 'X-Agent-Core': 'agent-cli',
      'X-Root-Request-ID': turn, 'X-Private-Data': account.enterpriseId ? 'true' : 'false',
      'X-Stainless-Lang': 'js', 'X-Stainless-Package-Version': WB_OPENAI_SDK,
      'X-Stainless-OS': cliCN ? WB_CN_CLI_SDK_OS : WB_SDK_OS, 'X-Stainless-Arch': WB_SDK_ARCH, 'X-Stainless-Runtime': 'node',
      'X-Stainless-Runtime-Version': cliCN ? WB_CN_CLI_SDK_NODE : WB_SDK_NODE, 'X-Stainless-Retry-Count': '0', 'X-Stainless-Timeout': '1200',
    })
    if (cliCN) {
      Object.assign(headers, {
        'X-Client-Version': WB_CN_CLI_VERSION, 'X-Client-Platform': 'linux', 'X-Client-Product': 'CodeBuddy',
        'X-Codebuddy-Request': '1', 'X-Feature-Module': 'cli_local',
      })
    }
  }
  if (wbCustomModel(model)) {
    delete headers['X-Private-Data']
    delete headers['X-Agent-Intent']
  }
  await wbAttachDeviceToken(headers, site, account)
  return headers
}
