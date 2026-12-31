// Request correlation and optional device proofs returned by WorkBuddy itself.
'use strict'

// The CN catalogue selects a product by User-Agent (Hub remote_config_headers).
// Use the browser platform and this plugin's application ID and version, as
// in UserAgentHttpInterceptor.buildUserAgent. No desktop, IDE or CLI version.
function wbModelHeaders(site, account) {
  const headers = wbSignedHeaders(site, account)
  headers['X-Domain'] = wbDomainOf(account)
  if (!site.ai) {
    headers['User-Agent'] = site.name + '/' + WB_VERSION + ' ' + WB_USER_AGENT
    headers['X-Requested-With'] = 'XMLHttpRequest'
  }
  return headers
}

async function wbRelayConversationId(uid, salt, length) {
  const digest = await kettu.call('crypto.sha256', { data: String(salt) + ':' + String(uid) })
  return String(digest && digest.hex ? digest.hex : '').slice(0, length || 36)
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

// Only an explicit proof from this WorkBuddy browser grant may be sent.
// The desktop installation and old shared caches are never sources of proof.
function wbBrowserDeviceToken(account) {
  if (account.source !== 'workbuddy' || account.expired || !(account.deviceTokenExpiresAt > Date.now())) return ''
  return wbCleanDeviceToken(account.deviceToken)
}

function wbAttachDeviceToken(headers, account) {
  const proof = wbBrowserDeviceToken(account)
  if (proof) headers['X-Device-Token'] = proof
}

/** Request trace identifiers for renewal. */
async function wbAuxTraceHeaders() {
  const trace = await wbIdentityId(), span = await wbRandomHex(16)
  return { 'X-Trace-ID': trace, traceparent: '00-' + trace + '-' + span + '-01', b3: trace + '-' + span + '-1', 'X-B3-TraceId': trace, 'X-B3-SpanId': span, 'X-B3-Sampled': '1' }
}

async function wbIdentityTrace() {
  const trace = await wbIdentityId(), span = await wbRandomHex(16), parent = await wbRandomHex(16)
  const headers = { 'X-Trace-ID': trace, 'X-B3-TraceId': trace, 'X-B3-SpanId': span, 'X-B3-ParentSpanId': parent, 'X-B3-Sampled': '1', b3: trace + '-' + span + '-1-' + parent }
  headers.traceparent = '00-' + trace + '-' + span + '-01'
  return headers
}
