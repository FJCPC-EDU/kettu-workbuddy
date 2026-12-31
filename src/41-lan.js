// kettu-workbuddy — fixed-address LAN relay via the native companion (0.5.0).
//
// The companion listens on the user's fixed port (57675, or the listener's actual
// port when 57675 is taken; the panel shows the real address) and forwards to
// Kettu's listener, adding the listener secret as an internal header
// (`X-WB-Relay-Secret`). The public address is therefore the one the user asked for:
//     http://<LAN-IP>:57675/workbuddy/v1/...   +  Authorization: Bearer <userKey>
// with no random secret segment (the legacy listener URLs keep working too).
//
// What is bound (least exposure):
// - LAN access off: the LAN proxy is NOT started at all; only the Kettu listener works
//   (a loopback helper may front a random listener when the pinned port is busy).
// - LAN access on (`prefs.access.lan`): the proxy binds the real LAN IPv4 on the
//   fixed port (127.0.0.1:<port> stays Kettu's listener for this computer). Other
//   devices can only reach it when the host's own "Allow from your local network"
//   switch is on; otherwise Kettu's listener refuses the forwarded hop and the
//   companion reports the error to the panel. Turning LAN access off stops it.
//
// Security:
// - The companion never receives account tokens or the user key; it only gets the
//   listener's upstream origin and secret path (kept in memory, never logged).
// - The script checks the listener-secret header (`X-WB-Relay-Secret`) against the
//   stored secret on every request; requests without it keep the 0.4.x behaviour.
// - A proxied request (header matches) is attributed to its real client address
//   (`x-real-ip` / first `x-forwarded-for` hop) for the loopback exemption;
//   `/workbuddy/...` always requires the user key regardless of source, and raw
//   `/v1/...` / `/mcp` from a non-loopback source require the user key too.

'use strict'

const WB_REVERSE_ID = 'fixed'
const WB_LOOP_REVERSE_ID = 'fixed-loop'

let wbLoopReverseToken = ''
const wbNativeLoop = { wanted: false, listen: '', upstream: '', port: 0, event: '', error: '', at: 0 }

function wbLoopReverseActive() {
  return !!(wbNativeLoop.wanted && wbNativeLoop.event === 'listening' && wbNativeLoop.listen)
}

async function wbNativeProbePort(host, port, timeoutMs) {
  try {
    const res = await wbNativeRequest('probe', { host: String(host || '127.0.0.1'), port: Number(port) || 0, timeoutMs: Number(timeoutMs) || 800 }, 2500)
    if (!res || typeof res !== 'object') return null
    return { ok: res.ok === true, error: String(res.error || '') }
  } catch (e) {
    return null
  }
}

async function wbLoopReverseStop() {
  const r = wbNativeLoop
  const was = r.wanted || r.event === 'listening' || r.listen
  r.wanted = false
  r.event = ''
  r.listen = ''
  r.port = 0
  r.error = ''
  r.at = Date.now()
  wbLoopReverseToken = ''
  if (!was) return
  if (wbNativeRunning()) {
    try {
      await wbNativeRequest('reverseStop', { key: WB_LOOP_REVERSE_ID }, 2000)
    } catch (e) {}
  }
}

async function wbLoopReverseEnsure(listen, upstream, token) {
  if (!listen || !upstream || !token) return false
  if (!wbNativeRunning()) {
    try {
      await wbNativeStart()
    } catch (e) {
      return false
    }
  }
  if (!wbNativeRunning()) return false
  const r = wbNativeLoop
  if (r.wanted && r.event === 'listening' && r.listen === listen && r.upstream === upstream) return true
  const host = String(listen).slice(0, String(listen).lastIndexOf(':'))
  const port = Number(String(listen).slice(String(listen).lastIndexOf(':') + 1)) || 0
  const probe = await wbNativeProbePort(host, port, 800)
  if (probe && probe.ok) return false
  await wbLoopReverseStop()
  r.wanted = true
  r.listen = listen
  r.upstream = upstream
  r.port = port
  r.event = ''
  r.error = ''
  r.at = Date.now()
  wbLoopReverseToken = token
  try {
    const res = await wbNativeRequest('reverse', { key: WB_LOOP_REVERSE_ID, listen: listen, upstream: upstream, token: token }, 4000)
    if (res && typeof res === 'object') {
      r.port = Number(res.port) || port
      r.event = 'listening'
      r.error = ''
      return true
    }
  } catch (e) {
    r.event = 'error'
    r.error = wbScrubText(e && e.message ? e.message : String(e), null)
    r.wanted = false
    r.listen = ''
    wbLoopReverseToken = ''
  }
  return false
}

async function wbLoopReverseReapply() {
  if (!wbNativeRunning()) return
  const r = wbNativeLoop
  if (!r.wanted || !wbLoopReverseToken) return
  r.event = ''
  await wbLoopReverseEnsure(r.listen, r.upstream, wbLoopReverseToken)
}

function wbReverseSecret() {
  const path = typeof wbAccessSecretPath === 'function' ? wbAccessSecretPath() : ''
  return path.replace(/^\//, '')
}

function wbReverseOrigin() {
  return typeof wbForwardOrigin === 'function' ? wbForwardOrigin() : ''
}

/** Public, secret-free reverse proxy state for snapshots. */
function wbReversePublic() {
  const r = wbNative.reverse
  return {
    wanted: !!r.wanted,
    active: r.event === 'listening',
    mode: r.mode || '',
    listen: r.listen || '',
    port: r.port || 0,
    event: r.event || '',
    error: r.error || '',
    at: r.at || 0,
  }
}

/** Decides the bind addresses: nothing when LAN access is off; the LAN IPv4 (+ 127.0.0.1) when on. */
function wbReversePlan(settings) {
  const origin = wbReverseOrigin()
  const secret = wbReverseSecret()
  const port = Number(String(origin).split(':').pop()) || WB_RELAY_DEFAULT_PORT
  if (!origin || !secret) return null
  const acc = settings && settings.access ? settings.access : {}
  if (acc.lan !== true) return null
  const lanIp = wbAccessResolvedLanIp(settings)
  if (!lanIp) return null
  return { listen: lanIp + ':' + port, mode: 'lan', lanIp: lanIp, port: port, upstream: origin, secret: secret }
}

/** Stops the proxy (if running) and clears the wanted flag. */
async function wbReverseStop() {
  const r = wbNative.reverse
  const wasActive = r.event === 'listening' || r.wanted || r.listen
  r.wanted = false
  r.event = ''
  r.listen = ''
  r.port = 0
  r.error = ''
  r.mode = ''
  r.at = Date.now()
  if (!wasActive) return
  if (wbNativeRunning()) {
    try {
      await wbNativeRequest('reverseStop', { key: WB_REVERSE_ID }, 2000)
    } catch (e) {}
  }
}

/**
 * Ensures the fixed-address proxy matches the current preferences: starts it when
 * LAN access is on and a LAN IPv4 is known, re-binds when the LAN address or port
 * changes, and stops it when LAN access is off. Never throws.
 */
async function wbReverseSync(settings) {
  try {
    if (!wbNativeRunning()) return
    const s = settings || (await wbReadSettings())
    const plan = wbReversePlan(s)
    const r = wbNative.reverse
    if (!plan) {
      await wbReverseStop()
      return
    }
    if (r.wanted && r.event === 'listening' && r.listen === plan.listen && r.upstream === plan.upstream) return
    await wbReverseStop()
    r.wanted = true
    r.mode = plan.mode
    r.listen = plan.listen
    r.upstream = plan.upstream
    r.port = plan.port
    r.event = ''
    r.error = ''
    r.at = Date.now()
    try {
      // Bind the real LAN IPv4 on the fixed port only. The same computer already reaches
      // the relay on 127.0.0.1:<port> through Kettu's listener (the listener holds that
      // loopback port itself, so the companion cannot bind it again); cross-device clients
      // use http://<LAN-IP>:<port>/workbuddy/v1/... through this binding.
      const res = await wbNativeRequest('reverse', { key: WB_REVERSE_ID, listen: plan.listen, upstream: plan.upstream, token: plan.secret }, 4000)
      if (res && typeof res === 'object') {
        r.port = Number(res.port) || plan.port
        r.event = 'listening'
        r.listen = plan.listen
        r.error = ''
      }
    } catch (e) {
      r.event = 'error'
      r.error = wbScrubText(e && e.message ? e.message : String(e), null)
      r.wanted = false
      console.error('fixed-address proxy: ' + r.error)
    }
  } catch (e) {
    console.error('reverse sync: ' + (e && e.message))
  }
}

/** Re-applies the proxy after the companion restarted. */
async function wbReverseReapply() {
  if (!wbNativeRunning()) return
  if (wbNativeLoop.wanted) await wbLoopReverseReapply()
  if (!wbNative.reverse.wanted) return
  wbNative.reverse.event = ''
  await wbReverseSync()
}

/** Lifecycle events from the companion's `reverse` messages. */
function wbReverseOnEvent(msg) {
  const r = wbNative.reverse
  const ev = String(msg && msg.event ? msg.event : '')
  const id = String(msg && msg.id ? msg.id : '')
  if (id === WB_LOOP_REVERSE_ID) {
    const l = wbNativeLoop
    if (ev === 'listening') {
      l.event = 'listening'
      l.error = ''
      l.port = Number(msg.port) || l.port
      l.at = Date.now()
    } else if (ev === 'error' || ev === 'stopped') {
      l.event = ev
      l.error = msg && msg.error ? wbScrubText(msg.error, null) : ''
      l.at = Date.now()
    }
    return
  }
  if (id && id !== WB_REVERSE_ID) return
  if (ev === 'listening') {
    r.event = 'listening'
    r.error = ''
    r.port = Number(msg.port) || r.port
    r.at = Date.now()
  } else if (ev === 'error' || ev === 'stopped') {
    r.event = ev
    r.error = msg && msg.error ? wbScrubText(msg.error, null) : ''
    r.at = Date.now()
  }
}

function wbReverseMarkStopped() {
  const r = wbNative.reverse
  if (r.event === 'listening') r.event = 'stopped'
}

/**
 * Resolves the real client address for access checks. A request that carries the
 * companion's listener-secret header (proxied through the fixed-address proxy) is
 * attributed to its `x-real-ip` / first `x-forwarded-for` hop; a request without
 * the header keeps Kettu's own `event.from` and cannot spoof its source.
 */
function wbReverseRealFrom(event) {
  if (!event || !event.headers) return undefined
  const h = event.headers
  const secret = wbReverseSecret()
  if (!secret) return undefined
  const presented = String(h['x-wb-relay-secret'] || h['X-WB-Relay-Secret'] || '')
  if (!presented || !wbAccessKeyEqual(presented, secret)) return undefined
  const real = String(h['x-real-ip'] || h['X-Real-IP'] || '').trim()
  if (real) return real
  const fwd = String(h['x-forwarded-for'] || h['X-Forwarded-For'] || '').trim()
  if (fwd) return fwd.split(',')[0].trim()
  return undefined
}

/**
 * Per-minute housekeeping driven by wbTick: starts the companion when it is not
 * running (bounded), refreshes the LAN IPv4 list when stale or missing, and keeps
 * the fixed-address proxy aligned with the preferences. Cheap when nothing changed.
 * Bounded inside the minute tick: one attempt per tick, never a spinning retry.
 */
async function wbNativeTick() {
  if (!wbNativeApi() || wbNative.state === 'unavailable') return
  if (!wbNativeRunning() && (wbNative.state === 'down' || wbNative.exitCount > WB_NATIVE_RESTART_MAX)) return
  if (!wbNativeRunning()) {
    if (wbNative.startTask || wbNative.restartTimer) return
    try { await wbNativeStart() } catch (e) { return }
  }
  const now = Date.now()
  if (!wbNative.net.at || wbNative.net.restored || now - wbNative.net.at >= WB_LAN_DETECT_MAX_AGE_MS) {
    // At most one automatic refresh per tick; a failed read does not retry in a loop.
    if (!wbNative.net.retryAt || now >= wbNative.net.retryAt) {
      const before = wbNative.net.at
      await wbNativeRefreshNet(true)
      if (wbNative.net.at === before) wbNative.net.retryAt = now + WB_LAN_DETECT_MAX_AGE_MS
    }
  }
  await wbReverseSync()
  if (wbNativeLoop.wanted && !wbLoopReverseActive()) await wbLoopReverseReapply()
  if (typeof wbForwardBlocked === 'function' && wbForwardBlocked() && typeof wbForwardStart === 'function') {
    await wbForwardStart().catch(() => {})
  }
}
