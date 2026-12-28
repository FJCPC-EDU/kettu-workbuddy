// Header semantics from workbuddy2api-hub backend/wb_identity.py.
// An account selects one complete profile. No automatic identity fallback.
'use strict'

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
  if (identity === 'cli') return { type: 'CLI', version: '2.191.9', ua: 'CLI/2.191.9 CodeBuddy/2.191.9' }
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
function wbClientHeaders(site) {
  return { 'X-Client-Version': site.app, 'X-Client-Platform': 'windows', 'X-Client-Product': site.ai ? 'workbuddy-ai' : 'WorkBuddy' }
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
  const identity = wbIdentityOf(account), vscode = identity === 'vscode'
  const profile = wbIdentityProfile(site, account)
  const state = !vscode && !(ids && ids.conv) ? await wbLoadState() : null
  const conv = vscode ? await wbRandomHex(32) : ids && ids.conv ? ids.conv.replace(/-/g, '') : await wbDevice(account.id, state.salt + ':identity-aux', 32)
  const turn = vscode || !(ids && ids.turn) ? await wbIdentityId() : ids.turn
  const message = await wbIdentityId()
  const headers = Object.assign({
    'Content-Type': 'application/json', Accept: 'application/json',
    Authorization: 'Bearer ' + account.access, 'X-User-Id': account.uid || '',
    'X-Domain': vscode ? wbHostOf(site.endpoint) : wbDomainOf(account), 'X-Product': 'SaaS',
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
      'X-Stainless-OS': WB_SDK_OS, 'X-Stainless-Arch': WB_SDK_ARCH, 'X-Stainless-Runtime': 'node',
      'X-Stainless-Runtime-Version': WB_SDK_NODE, 'X-Stainless-Retry-Count': '0', 'X-Stainless-Timeout': '1200',
    })
  }
  if (wbCustomModel(model)) {
    delete headers['X-Private-Data']
    delete headers['X-Agent-Intent']
  }
  return headers
}
