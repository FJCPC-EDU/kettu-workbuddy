// kettu-workbuddy — Tier 3 native companion (0.5.0).
// The companion (sh.kettu/bin/kettu-workbuddy-win32-x64.exe, Go, no cgo) runs beside
// Kettu and talks to this script over stdin/stdout JSON lines through Kettu's
// `native.start` / `native.send` / `native.message` / `native.exited`.
//
// What it provides (things the QuickJS sandbox and Kettu's plugin API cannot do):
//   - real LAN IPv4 addresses of this computer (all private/CGNAT/link-local IPv4,
//     primary first + hostname + OS) — the 0.4.26 "fill in your LAN IP once" step
//     is no longer required;
//   - a fixed-address local reverse proxy: it listens on 127.0.0.1:<port> (only on
//     the real LAN IPv4 when LAN access is on) on the user's port (57675) and
//     forwards to Kettu's listener, adding the listener secret as an internal header
//     (`X-WB-Relay-Secret`) and the real client address for LAN requests. That gives
//     the user's wanted http://<LAN-IP>:57675/workbuddy/v1/... with no random
//     segment, while the listener keeps guarding the random path. The companion
//     never sees account tokens; the user key (Bearer / X-API-Key) is still checked
//     by the script (wbAccessResolve).
//   - read-only WorkBuddy installation metadata. No login or device proof.
//   - a TCP reachability probe (probe).
//
// Degradation: when `native` is unavailable (older Kettu, unsupported platform,
// the program refused/failed to start, or the plugin runs in the test sandbox),
// every feature falls back to the 0.4.x logic: auto-detected LAN IPs are empty,
// the panel still accepts a typed LAN IP, and the fixed-address proxy is simply
// off (the listener's /<secret>/workbuddy/v1/... routes are unchanged).

'use strict'

const WB_NATIVE_REQ_TIMEOUT_MS = 8000
// Kettu stages the program separately from the script after installation.
// This stamp says it was packaged. Only hello or pong establishes liveness.
const WB_NATIVE_BUNDLED = true
const WB_NATIVE_SEND_CHARS = 1000 * 1024 // native.send caps one message at 1 MB of JSON
const WB_NATIVE_HELLO_MS = 1500
const WB_NATIVE_RESTART_MAX = 3
const WB_NATIVE_RESTART_BACKOFF_MS = 2000
const WB_LAN_DETECT_MAX_AGE_MS = 10 * 60 * 1000
const WB_NATIVE_STATE_KEY = 'native-state'

const wbNative = {
  // A transient start failure can retry on a wake. A stop event is final.
  state: 'unknown',
  hello: false,
  version: '',
  reason: '',
  startFailures: 0,
  exitedWhileStarting: false,
  waitHello: /** @type {(() => void) | null} */ (null),
  restored: false,
  seq: 0,
  pending: new Map(), // request id -> { resolve, reject, timer, type }
  lastError: '',
  starts: 0,
  exitCount: 0,
  lastExit: null,
  restartTimer: null,
  restartAt: 0,
  startTask: /** @type {Promise<boolean> | null} */ (null),
  // Network info reported by the companion (no secrets).
  net: { at: 0, savedAt: 0, restored: false, primary: '', lanIps: [], allIps: [], hostname: '', os: '', arch: '', version: '' },
  // Fixed-address proxy state (managed by 41-lan.js).
  reverse: { wanted: false, mode: '', id: '', upstream: '', listen: '', port: 0, event: '', error: '', at: 0 },
}

function wbNativeApi() {
  if (typeof kettu === 'undefined' || !kettu || typeof kettu.call !== 'function' || typeof kettu.on !== 'function') return false
  if (!WB_NATIVE_BUNDLED) return false
  // Tests may force the unavailable path to exercise the tier 2 fallback.
  if (typeof __wbTestHooks === 'object' && __wbTestHooks && __wbTestHooks.nativeUnavailable === true) return false
  return true
}

/** True when the companion answered hello in this script instance. */
function wbNativeRunning() {
  return wbNative.state === 'running' && wbNative.hello
}

const WB_NATIVE_EXITED = 'wb-native-exited'

/**
 * Starts the companion once (single-flight) and resolves true when its hello line
 * arrived. Rejects when the host refuses to start it (no program for this
 * computer, user refused the permission, staying down); the caller then treats
 * the native features as unavailable (graceful tier 2).
 * The hello wait resolves at once when `native.exited` arrives meanwhile.
 */
function wbNativeStart() {
  if (!wbNativeApi()) return Promise.reject(wbErr('native api unavailable', { code: 'native_unavailable' }))
  if (wbNative.state === 'running' && wbNative.hello) return Promise.resolve(true)
  if (wbNative.startTask) return wbNative.startTask
  if (wbNative.state === 'unavailable' || ['stopped', 'down'].includes(wbNative.reason)) {
    return Promise.reject(wbErr(wbNative.lastError || 'native unavailable', { code: 'native_unavailable' }))
  }
  wbNative.state = 'starting'
  wbNative.reason = ''
  wbNative.exitedWhileStarting = false
  const task = (async () => {
    // The host can reject a call made while the plugin itself is still loading
    // with 'The plugin was stopped'. That is distinct from native.exited.
    let reason = ''
    for (let attempt = 0; attempt < 2; attempt++) {
      wbNative.starts++
      try {
        await kettu.call('native.start')
        reason = ''
        break
      } catch (e) {
        const message = e && typeof e === 'object' && 'message' in e ? String(e.message || '') : ''
        reason = /brings no program|does not say that the program works/i.test(message) ? 'missing' :
          /permission|not allowed|not what was checked|denied/i.test(message) ? 'permission' :
          /stay(?:ed|s) down/i.test(message) ? 'down' : 'start'
        wbNative.startFailures++
        if (attempt || wbNative.exitedWhileStarting || wbNative.hello || !/plugin was stopped/i.test(message)) break
        await wbSleep(WB_NATIVE_RESTART_BACKOFF_MS)
        if (wbNative.exitedWhileStarting || wbNative.hello) break
      }
    }
    if (!reason && !wbNative.hello && !wbNative.exitedWhileStarting) {
      // One deadline avoids accumulating timer delays on a busy Windows host.
      let timer = 0
      try {
        await new Promise(resolve => {
          wbNative.waitHello = () => resolve(undefined)
          timer = setTimeout(wbNative.waitHello, WB_NATIVE_HELLO_MS)
        })
      } finally {
        clearTimeout(timer)
        wbNative.waitHello = null
      }
      // native.start is a no-op for an existing process. Its first hello may
      // have gone to a previous script, so require a fresh correlated pong.
      if (!wbNative.hello && !wbNative.exitedWhileStarting) {
        const pong = await wbNativeSend('ping', {}, WB_NATIVE_HELLO_MS).catch(() => null)
        if (pong?.pong === true && !wbNative.exitedWhileStarting) wbNativeReady(pong.version)
      }
    }
    if (wbNative.hello) return true
    if (!wbNative.exitedWhileStarting) {
      wbNative.reason = reason || 'handshake'
      wbNative.lastError = reason ? 'native start failed (' + reason + ')' : 'companion did not answer hello or ping'
      wbNative.state = reason === 'start' && wbNative.startFailures <= WB_NATIVE_RESTART_MAX ? 'retry' : 'unavailable'
    }
    throw wbErr(wbNative.lastError, { code: 'native_unavailable' })
  })().finally(() => {
    wbNative.startTask = null
  })
  wbNative.startTask = task
  return task
}

/** @param {unknown} version */
function wbNativeReady(version) {
  wbNative.hello = true
  wbNative.version = typeof version === 'string' && /^\d+\.\d+\.\d+$/.test(version) ? version : ''
  wbNative.state = 'running'
  wbNative.reason = wbNative.lastError = ''
  wbNative.exitCount = wbNative.startFailures = 0
  wbNative.waitHello?.()
}

async function wbNativeDetect() {
  if (wbNative.state === 'unavailable' && ['start', 'handshake'].includes(wbNative.reason)) {
    wbNative.state = 'unknown'
    wbNative.startFailures = 0
  }
  return wbNativeRefreshNet(true)
}

/** Sends one request line and resolves with the companion's reply result. */
async function wbNativeRequest(type, fields, timeoutMs) {
  if (!wbNativeRunning()) await wbNativeStart()
  if (!wbNativeRunning()) throw wbErr(wbNative.lastError || 'companion not running', { code: 'native_unavailable' })
  return wbNativeSend(type, fields, timeoutMs)
}

/** @param {string} type @param {object} fields @param {number} timeoutMs @returns {Promise<any>} */
async function wbNativeSend(type, fields, timeoutMs) {
  const id = 'n' + (++wbNative.seq)
  const frame = Object.assign({ type: type, id: id }, fields || {})
  const text = JSON.stringify(frame)
  if (text.length > WB_NATIVE_SEND_CHARS) throw wbErr('native request too large: ' + type, { code: 'native_too_large' })
  const limit = Number(timeoutMs) > 0 ? Number(timeoutMs) : WB_NATIVE_REQ_TIMEOUT_MS
  return await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const entry = wbNative.pending.get(id)
      if (!entry) return
      wbNative.pending.delete(id)
      reject(wbErr('native ' + type + ' timed out', { code: 'native_timeout' }))
    }, limit)
    wbNative.pending.set(id, { resolve: resolve, reject: reject, timer: timer, type: type })
    Promise.resolve()
      .then(() => kettu.call('native.send', frame))
      .catch((e) => {
        const entry = wbNative.pending.get(id)
        if (!entry) return
        wbNative.pending.delete(id)
        clearTimeout(entry.timer)
        entry.reject(wbErr(wbScrubText(e && e.message ? e.message : String(e), null), { code: 'native_send' }))
      })
  })
}

function wbNativeSettlePending(message) {
  for (const [id, entry] of [...wbNative.pending]) {
    wbNative.pending.delete(id)
    clearTimeout(entry.timer)
    try {
      entry.reject(wbErr(message || 'native exited', { code: 'native_exited' }))
    } catch (e) {}
  }
}

/** Handles one line from the companion (native.message event). */
function wbNativeOnMessage(payload) {
  const msg = payload && typeof payload === 'object' ? payload.message : payload
  if (!msg || typeof msg !== 'object') return
  const type = String(msg.type || '')
  if (type === 'hello') {
    wbNativeReady(msg.version)
    return
  }
  if (type === 'reply') {
    const id = String(msg.id || '')
    const entry = wbNative.pending.get(id)
    if (!entry) return
    wbNative.pending.delete(id)
    clearTimeout(entry.timer)
    if (msg.ok === true) entry.resolve(msg.result === undefined ? null : msg.result)
    else entry.reject(wbErr(wbScrubText(msg.error || 'native error', null), { code: 'native_error' }))
    return
  }
  if (type === 'reverse') {
    // Proxy lifecycle events from the companion (listening / error / stopped).
    if (typeof wbReverseOnEvent === 'function') wbReverseOnEvent(msg)
    return
  }
  if (type === 'log') {
    const text = wbScrubText(msg.text || '', null)
    if (text) console.error('native: ' + text)
    return
  }
  // Unknown message types are ignored so either side can learn new ones first.
}

/** Handles native.exited: reject pending requests, reset, and schedule a bounded restart. */
function wbNativeOnExited(payload) {
  const info = payload && typeof payload === 'object' ? payload : {}
  const outcome = String(info.outcome || 'ended')
  wbInstallStatus = null
  wbNative.version = ''
  wbNative.reason = outcome === 'stopped' || outcome === 'down' ? outcome : 'exit'
  if (wbNative.state === 'starting' || wbNative.startTask) wbNative.exitedWhileStarting = true
  wbNative.waitHello?.()
  // A user-initiated stop is final until the user starts the companion again.
  if (outcome === 'stopped' || outcome === 'down') {
    if (wbNative.restartTimer) clearTimeout(wbNative.restartTimer)
    wbNative.restartTimer = null
    wbNative.restartAt = 0
  }
  if (outcome === 'stopped') {
    wbNative.hello = false
    wbNative.lastExit = { outcome: outcome, exitCode: info.exitCode === undefined ? null : info.exitCode, signal: info.signal === undefined ? null : info.signal, at: Date.now() }
    wbNativeSettlePending('companion exited (' + outcome + ')')
    if (typeof wbReverseMarkStopped === 'function') wbReverseMarkStopped('exited')
    wbNative.state = 'down'
    wbNative.lastError = 'companion stopped'
    return
  }
  wbNative.hello = false
  wbNative.exitCount++
  wbNative.lastExit = { outcome: outcome, exitCode: info.exitCode === undefined ? null : info.exitCode, signal: info.signal === undefined ? null : info.signal, at: Date.now() }
  wbNativeSettlePending('companion exited (' + outcome + ')')
  if (typeof wbReverseMarkStopped === 'function') wbReverseMarkStopped('exited')
  if (outcome === 'down') {
    // It ended by itself three times in a minute: Kettu keeps it down until the user
    // starts it on the plugin page, so do not retry in a loop.
    wbNative.state = 'down'
    wbNative.lastError = 'companion ended three times in a minute; waiting for the user'
    return
  }
  // 'ended' or 'restarting': Kettu restarts it itself only with start: auto; we
  // restart on a growing backoff a bounded number of times so a crashing program
  // does not spin.
  if (wbNative.exitCount > WB_NATIVE_RESTART_MAX) {
    wbNative.state = 'down'
    wbNative.reason = 'down'
    wbNative.lastError = 'companion keeps exiting; stopped retrying'
    return
  }
  wbNative.state = 'down'
  // With start: "auto" Kettu restarts the program itself a second later (outcome
  // "restarting"); our timer then finds it already running (native.start is a no-op)
  // and re-applies the proxy. With start: "demand" our timer is the only restart.
  const wait = WB_NATIVE_RESTART_BACKOFF_MS * wbNative.exitCount
  if (wbNative.restartTimer) clearTimeout(wbNative.restartTimer)
  wbNative.restartAt = Date.now() + wait
  wbNative.lastError = 'companion exited (' + outcome + '), restarting'
  wbNative.restartTimer = setTimeout(() => {
    wbNative.restartTimer = null
    wbNative.restartAt = 0
    // A restart is a fresh start: allow up to WB_NATIVE_RESTART_MAX consecutive
    // restarts, and reset the counter once the program says hello again.
    wbNativeStart()
      .then(() => {
        // Once back: re-apply the reverse proxy if it was wanted, and refresh the LAN IPs
        // if none are known yet (a restart after a failed first detection).
        return wbNativeRefreshNet(true).then(() => wbReverseReapply())
      })
      .catch(() => {})
  }, wait)
}

/** Reads host / LAN IPv4 info from the companion (cached 10 minutes in memory). Never throws. */
async function wbNativeRefreshNet(force) {
  const now = Date.now()
  if (!force && wbNative.net.at && now - wbNative.net.at < WB_LAN_DETECT_MAX_AGE_MS) return wbNative.net
  try {
    const res = await wbNativeRequest('info', {}, 4000)
    if (res && typeof res === 'object' && wbNativeRunning()) {
      wbNative.lastError = ''
      if (typeof res.version === 'string' && /^\d+\.\d+\.\d+$/.test(res.version)) wbNative.version = res.version
      const lanIps = (Array.isArray(res.lanIps) ? res.lanIps : [])
        .map((row) => ({ ip: wbAccessLanIpClean(row && row.ip), mask: String((row && row.mask) || ''), ifName: String((row && row.ifName) || '') }))
        .filter((row) => row.ip)
      const primary = wbAccessLanIpClean(res.primary) || (lanIps[0] ? lanIps[0].ip : '')
      wbNative.net = {
        at: now,
        savedAt: now,
        restored: false,
        primary: primary,
        lanIps: lanIps,
        allIps: (Array.isArray(res.allIps) ? res.allIps : []).slice(0, 16).map((row) => ({ ip: String((row && row.ip) || ''), ifName: String((row && row.ifName) || '') })),
        hostname: String(res.hostname || ''),
        os: String(res.os || ''),
        arch: String(res.arch || ''),
        version: String(res.version || ''),
      }
      wbNativePersistNet().catch(() => {})
    }
  } catch (e) {
    if (wbNativeRunning()) wbNative.lastError = 'native info unavailable'
  }
  return wbNative.net
}

/** Saves the detected addresses (never secrets) so a freshly loaded script has them at once. */
async function wbNativePersistNet() {
  const cur = wbNative.net
  if (!cur || !cur.at || cur.restored) return
  await wbStoreSet(WB_NATIVE_STATE_KEY, {
    net: { at: cur.at, primary: cur.primary, lanIps: cur.lanIps, hostname: cur.hostname, os: cur.os, arch: cur.arch, version: cur.version },
  })
}

/** Restores the last detected addresses saved by a previous script instance. */
async function wbNativeRestoreNet() {
  if (wbNative.net.at || wbNative.restored) return
  wbNative.restored = true
  try {
    const saved = await wbStoreGet(WB_NATIVE_STATE_KEY, null)
    const net = saved && saved.net && typeof saved.net === 'object' ? saved.net : null
    if (!net || !net.at) return
    const lanIps = (Array.isArray(net.lanIps) ? net.lanIps : []).map((row) => ({ ip: wbAccessLanIpClean(row && row.ip), mask: String((row && row.mask) || ''), ifName: String((row && row.ifName) || '') })).filter((row) => row.ip)
    const primary = wbAccessLanIpClean(net.primary) || (lanIps[0] ? lanIps[0].ip : '')
    if (!primary && !lanIps.length) return
    wbNative.net = {
      at: Number(net.at) || Date.now(),
      savedAt: Number(net.at) || Date.now(),
      restored: true,
      primary: primary,
      lanIps: lanIps,
      allIps: [],
      hostname: String(net.hostname || ''),
      os: String(net.os || ''),
      arch: String(net.arch || ''),
      version: String(net.version || ''),
    }
  } catch (e) {}
}

/** Public native state for snapshots (no secrets). */
function wbNativePublic() {
  return {
    state: wbNative.state,
    reason: wbNativeApi() ? wbNative.reason : 'missing',
    running: wbNativeRunning(),
    version: wbNative.version,
    hostname: wbNativeRunning() && !wbNative.net.restored ? wbNative.net.hostname : '',
    os: wbNative.net.os || '',
    netAt: wbNative.net.at || 0,
    lastError: wbNative.lastError || '',
  }
}

/** The real LAN IPv4 list, primary first (from the companion, or the last saved detection). */
function wbNativeLanIps() {
  return { primary: wbNative.net.primary || '', list: Array.isArray(wbNative.net.lanIps) ? wbNative.net.lanIps.slice() : [] }
}

// Installation metadata is only for display. Neither a positive result nor
// the availability of the companion authorizes a request.
let wbInstallStatus, wbInstallProbe
async function wbWorkBuddyStatus(force = false) {
  const empty = { found: [], count: 0, nativeLoginSupported: false, deviceTokenSupported: false }
  if (!wbNativeRunning()) return { ...empty, checkedAt: 0, error: '暂时无法检测 WorkBuddy 安装，仍可使用浏览器登录' }
  if (wbInstallProbe) return wbInstallProbe
  if (!force && wbInstallStatus && Date.now() - wbInstallStatus.checkedAt < 300000) return wbInstallStatus
  wbInstallProbe = (async () => {
    const result = await wbNativeRequest('workbuddyStatus', {}, 4000).catch(() => null)
    const checkedAt = Date.now()
    if (!Array.isArray(result?.found)) return { ...empty, checkedAt, error: '无法检测 WorkBuddy 安装，仍可使用浏览器登录' }
    const found = result.found.filter(item => WB_SITE_IDS.includes(item?.client) &&
      typeof item.version === 'string' && /^\d{1,5}(?:\.\d{1,5}){2,3}$/.test(item.version) &&
      ['flat', 'versioned'].includes(item.layout)).map(({ client, version, layout }) => ({ client, version, layout }))
    return { ...empty, found, count: found.length, checkedAt, error: '' }
  })().finally(() => { wbInstallProbe = null })
  wbInstallStatus = await wbInstallProbe
  return wbInstallStatus
}

/** One-time top-level listeners; registered synchronously because Kettu requires it. */
kettu.on('native.message', (payload) => {
  try {
    wbNativeOnMessage(payload)
  } catch (e) {
    console.error('native.message: ' + (e && e.message))
  }
})
kettu.on('native.exited', (payload) => {
  try {
    wbNativeOnExited(payload)
  } catch (e) {
    console.error('native.exited: ' + (e && e.message))
  }
})
