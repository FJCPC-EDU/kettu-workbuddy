// Test harness: loads the built sh.kettu/main.js inside a fake Kettu sandbox
// (the same six globals Kettu gives the script) with answers tests make up.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash, createHmac } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const code = readFileSync(path.join(root, 'sh.kettu', 'main.js'), 'utf8')

const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)))

export function loadPlugin(options = {}) {
  const store = new Map(Object.entries(options.storage || {}))
  // All day-to-day preferences live in plugin storage (`prefs`), edited from the panel.
  const prefs = Object.assign(
    {
      autoCheckin: true,
      checkinTime: '09:05',
      notify: true,
      registerProviders: true,
      models: { workbuddy: null, 'workbuddy-ai': null },
    },
    options.prefs || {},
  )
  if (!store.has('prefs')) store.set('prefs', prefs)
  // The plugin page keeps a single url setting (relay_origin) for network.custom.
  const settings = Object.assign({ relay_origin: 'http://127.0.0.1:53111' }, options.settings || {})
  const secrets = Object.assign({}, options.secrets || {})
  const handlers = new Map()
  const calls = []
  const posted = []
  const requests = []
  const providerMap = new Map()
  const notifications = []
  const opened = []
  const clipboard = []
  const toasts = []
  const writes = []
  const finishes = []
  const closed = []
  const listeners = new Map()
  const listenerOptions = Object.assign({ url: 'http://127.0.0.1:53111/secret-relay-token', handle: 'lh-1' }, options.listener || {})
  const statuses = []
  const refreshed = []
  const logs = []
  const addedServers = new Map()
  const nativeSent = []
  const extensions = options.extensions || {}
  const clock = { now: options.now !== undefined ? options.now : Date.now() }
  const fetcher = options.fetch || (async () => ({ status: 200, headers: {}, body: JSON.stringify({ code: 0, data: {} }) }))
  let idCounter = 0

  const kettu = {
    on(name, fn) {
      if (!handlers.has(name)) handlers.set(name, [])
      handlers.get(name).push(fn)
      return () => {}
    },
    async call(name, ...args) {
      calls.push({ name, args })
      switch (name) {
        case 'storage.get':
          return store.has(args[0]) ? clone(store.get(args[0])) : null
        case 'storage.set':
          store.set(args[0], clone(args[1]))
          return null
        case 'storage.delete':
          store.delete(args[0])
          return null
        case 'storage.keys':
          return [...store.keys()]
        case 'settings.get':
          return settings[args[0]] === undefined ? null : settings[args[0]]
        case 'settings.secret':
          return secrets[args[0]] === undefined ? null : secrets[args[0]]
        case 'settings.set':
          settings[args[0]] = args[1]
          return null
        case 'network.fetch': {
          requests.push({ url: args[0], init: args[1] || {} })
          return await fetcher(args[0], args[1] || {})
        }
        case 'network.listen': {
          if (typeof options.listen === 'function') {
            const opts = args[0] || {}
            const result = await options.listen(opts)
            if (result === undefined || result === null) throw new Error('network.listen is unavailable in this fixture')
            listeners.set(opts.name, clone(result))
            return clone(result)
          }
          if (listenerOptions.fail) throw new Error('network.listen is unavailable in this fixture')
          listeners.set(args[0] && args[0].name, listenerOptions)
          return clone(listenerOptions)
        }
        case 'network.open': {
          requests.push({ url: args[0], init: args[1] || {}, open: true })
          if (options.open) return await options.open(args[0], args[1] || {})
          const res = await fetcher(args[0], args[1] || {})
          return Object.assign({ handle: 'up-' + requests.length }, res, { body: undefined, handle: res.handle || 'up-' + requests.length })
        }
        case 'network.start':
          requests.push({ url: args[0], init: args[1] || {}, start: true })
          if (options.start) return await options.start(args[0], args[1] || {})
          throw new Error('network.start requires a fixture')
        case 'network.read': {
          if (options.read) return await options.read(args[0], args[1])
          if (options.chunks && options.chunks[args[0]]) {
            const chunks = options.chunks[args[0]]
            const data = chunks.shift()
            return data === undefined ? { data: '', done: true } : { data: String(data), done: chunks.length === 0 }
          }
          const res = options.responses && options.responses[args[0]]
          if (res) {
            if (!res.read) {
              res.read = true
              return { data: String(res.body || ''), done: true }
            }
            return { data: '', done: true }
          }
          // An error body from network.open is read via the generic fetcher response too.
          if (options.errorBodies && options.errorBodies[args[0]]) {
            const value = options.errorBodies[args[0]]
            delete options.errorBodies[args[0]]
            return { data: String(value), done: true }
          }
          // No body left for this handle.
          return { data: '', done: true }
        }
        case 'network.write':
          writes.push({ handle: args[0], data: args[1] })
          if (options.write) return await options.write(args[0], args[1])
          return null
        case 'network.finish':
          finishes.push({ handle: args[0], options: args[1] })
          if (options.finish) return await options.finish(args[0], args[1])
          return null
        case 'network.close':
          closed.push(args[0])
          if (options.close) return await options.close(args[0])
          return null
        case 'providers.register':
          if (options.providerError) throw new Error(options.providerError)
          providerMap.set(args[0].id, clone(args[0]))
          return { provider: 'pv:' + args[0].id }
        case 'providers.update': {
          if (!providerMap.has(args[0].id)) throw new Error('no such provider ' + args[0].id)
          providerMap.set(args[0].id, Object.assign({}, providerMap.get(args[0].id), clone(args[0])))
          return { provider: 'pv:' + args[0].id }
        }
        case 'providers.unregister':
          providerMap.delete(args[0])
          return null
        case 'providers.list':
          return [...providerMap.values()]
        case 'ui.postMessage':
          posted.push({ message: clone(args[0]), to: args[1] })
          return 1
        case 'ui.toast':
          toasts.push(args[0])
          return null
        case 'ui.setBadge':
          return null
        case 'ui.setItem':
          return null
        case 'status.set':
          statuses.push(args[0])
          return null
        case 'system.notify':
          notifications.push(args[0])
          return { shown: true }
        case 'system.open':
          opened.push(args[0])
          return null
        case 'system.clipboard.write':
          if (options.clipboardFail) throw new Error('clipboard refused')
          clipboard.push(args[0])
          return null
        case 'views.refresh':
          refreshed.push(args[0])
          return null
        case 'extensions.addMcpServer': {
          const server = Object.assign({}, args[0] || {})
          if (extensions.fail) throw new Error(String(extensions.fail))
          let added = { kind: 'mcp', name: server.name, type: server.type, on: true, agents: 'all' }
          if (typeof extensions.addMcpServer === 'function') added = await extensions.addMcpServer(server)
          addedServers.set(server.name, server)
          return added
        }
        case 'extensions.list':
          return [...addedServers.values()].map((s) => ({ kind: 'mcp', name: s.name, type: s.type }))
        case 'random.bytes': {
          idCounter++
          const len = Math.max(2, Number(args[0]) * 2)
          return createHash('sha256').update('workbuddy-test-' + idCounter).digest('hex').slice(0, len)
        }
        case 'encoding.base64Decode': {
          const input = args[0] || {}
          const text = String(input.data || '').replace(/-/g, '+').replace(/_/g, '/')
          const buf = Buffer.from(text, 'base64')
          return input.output === 'bytes' ? { bytes: [...buf], byteLength: buf.length } : { text: buf.toString('utf8'), byteLength: buf.length }
        }
        case 'encoding.base64Encode': {
          const input = args[0] || {}
          const buf = input.bytes ? Buffer.from(input.bytes) : Buffer.from(String(input.data || ''), 'utf8')
          return { base64: input.urlSafe ? buf.toString('base64url') : buf.toString('base64'), byteLength: buf.length }
        }
        case 'crypto.sha256': {
          const hex = createHash('sha256').update(String((args[0] || {}).data || ''), 'utf8').digest('hex')
          return { hex, base64: Buffer.from(hex, 'hex').toString('base64') }
        }
        case 'crypto.hmacSha256': {
          const input = args[0] || {}
          const hex = createHmac('sha256', String(input.key || '')).update(String(input.data || ''), 'utf8').digest('hex')
          return { hex, base64: Buffer.from(hex, 'hex').toString('base64') }
        }
        case 'native.start': {
          if (options.native && typeof options.native.start === 'function') return await options.native.start()
          throw new Error('The plugin brings no program for this computer: its system or architecture')
        }
        case 'native.stop': {
          if (options.native && typeof options.native.stop === 'function') return await options.native.stop()
          return null
        }
        case 'native.send': {
          nativeSent.push(clone(args[0]))
          if (options.native && typeof options.native.send === 'function') return await options.native.send(args[0])
          throw new Error('The program does not run; start it with native.start')
        }
        case 'app.locale':
          return options.locale || 'zh-CN'
        case 'app.colorMode':
          return 'light'
        case 'api.version':
          return 1
        default:
          throw new Error('unexpected kettu.call: ' + name)
      }
    },
  }

  const RealDate = Date
  class FakeDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(clock.now)
      else super(...args)
    }
    static now() {
      return clock.now
    }
  }

  const sandboxConsole = {
    log(...args) {
      logs.push(args.join(' '))
    },
    warn(...args) {
      logs.push(args.join(' '))
    },
    error(...args) {
      logs.push(args.join(' '))
    },
  }
  // Compress timers so polling sleeps finish quickly in tests; keep the requested delays.
  const timeouts = []
  const fastTimeout = (fn, ms, ...rest) => {
    timeouts.push(Number(ms) || 0)
    const delay = options.timerDelay?.(ms) ?? Math.min(Number(ms) || 0, options.timeoutCap || 8)
    return setTimeout(fn, delay, ...rest)
  }

  const module = { exports: {} }
  const run = new Function('kettu', 'console', 'setTimeout', 'clearTimeout', 'module', 'exports', 'Date', '__wbTestHooks', options.instrument ? options.instrument(code) : code)
  run(kettu, sandboxConsole, fastTimeout, clearTimeout, module, module.exports, FakeDate, options.hooks || null)

  const emit = async (name, event) => {
    const out = []
    for (const fn of handlers.get(name) || []) out.push(await fn(event))
    return out
  }

  /** Waits until check() is truthy, polling every few milliseconds. */
  const waitFor = async (check, timeoutMs = 2000) => {
    const start = RealDate.now()
    for (;;) {
      const value = check()
      if (value) return value
      if (RealDate.now() - start > timeoutMs) throw new Error('waitFor timed out')
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
  }

  /** Waits for the script's boot calls (local listener, CLI availability and providers) to settle. */
  const settle = async () => {
    await new Promise((resolve) => setTimeout(resolve, 20))
  }

  /** Sends a ui.message from the panel and waits for a posted message matching predicate. */
  const sendFromPanel = async (message, predicate, frame = 'frame-1') => {
    const before = posted.length
    await emit('ui.message', { view: 'panel', message, frame })
    if (!predicate) return posted.slice(before).map((p) => p.message)
    const found = await waitFor(() => posted.slice(before).map((p) => p.message).find(predicate))
    return found
  }

  const snapshot = () => {
    const found = [...posted].reverse().map((p) => p.message).find((m) => m && m.type === 'snapshot')
    return found ? found.data : null
  }

  return {
    exports: module.exports,
    kettu,
    emit,
    calls,
    posted,
    requests,
    providers: providerMap,
    notifications,
    opened,
    clipboard,
    toasts,
    statuses,
    refreshed,
    logs,
    writes,
    finishes,
    closed,
    listeners,
    addedServers,
    nativeSent,
    clock,
    store,
    settings,
    secrets,
    timeouts,
    waitFor,
    settle,
    sendFromPanel,
    snapshot,
    raw: code,
  }
}

export function apiResponse(data, extra = {}) {
  return { status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify(Object.assign({ code: 0, data }, extra)) }
}

export function apiError(status, body) {
  return { status, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
}

/** Makes a JWT-shaped token whose payload carries the given claims (not signed). */
export function fakeJwt(claims) {
  const enc = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url')
  return enc({ alg: 'RS256', typ: 'JWT' }) + '.' + enc(claims) + '.sig'
}

/** A stored account fixture, as the script keeps it in plugin storage. */
export function makeAccount(overrides = {}) {
  const now = Date.now()
  return Object.assign(
    {
      id: 'wb_acc1',
      site: 'workbuddy',
      name: '测试账号',
      uid: 'u-1001',
      enterpriseId: '',
      enterpriseName: '',
      domain: '',
      tokenType: 'Bearer',
      access: 'access-token-aaaa',
      refresh: 'refresh-token-aaaa',
      expires: now + 3600 * 1000,
      refreshExpiresAt: now + 30 * 86400 * 1000,
      createdAt: now - 86400 * 1000,
      updatedAt: now,
      expired: false,
    },
    overrides,
  )
}

export function storageWithAccounts(accounts) {
  const storage = { 'account-index': accounts.map((a) => a.id) }
  for (const a of accounts) storage['account:' + a.id] = a
  return storage
}

// Only explicit test callers get synthetic CLI grants. An ordinary legacy
// account in loadPlugin never implies a login, even in a test.
export const cliGrantKey = 'windows-cli-chat'
export const cliModel = 'deepseek-v4.1-flash'
export const cliEnd = (input_tokens = 9, output_tokens = 5, credits = 0.25, finish = 'stop') => ({
  done: true, finish, usage: { input_tokens, output_tokens }, credits,
})
export const cliCall = (index, id, name, args) => ({ call: { index, id, name, arguments: args } })
export const cliText = content => ({ role: 'user', content })
export const cliStorage = accounts => {
  const grants = accounts.filter(a => a.uid && a.site === 'workbuddy' && !a.enterpriseId && a.source !== 'key' && a.kind !== 'key')
    .map((a, i) => ({ id: a.id, site: a.site, uid: a.uid, createdAt: a.createdAt || 0, loginAt: a.loginAt || 0,
      revision: (i + 1).toString(16).padStart(32, '0'), independent: i > 0 }))
  return { ...storageWithAccounts(accounts), [cliGrantKey]: { grants } }
}
export const cliGrants = p => {
  const stored = p.store.get(cliGrantKey)
  return stored?.grants || (stored?.id ? [stored] : [])
}
export const cliSnapshot = p => p.sendFromPanel({ type: 'snapshot' }, m => m.type === 'snapshot').then(m => m.data)
export const cliLogin = (p, id) => p.sendFromPanel({ type: 'codebuddy.login', ...(id ? { id } : {}) },
  m => m.type === 'snapshot' && m.saved === 'codebuddy.login').then(m => m.data)
export const cliRequest = async (p, id, body = {}, event = {}) => {
  const [answer] = await p.emit('network.request', { id, from: '127.0.0.1', method: 'POST', path: '/v1/cn/chat/completions',
    body: JSON.stringify({ model: cliModel, messages: [cliText('fixture-question-' + id)], stream: false, ...body }), ...event })
  return answer
}
export const cliOutput = (p, id) => p.writes.filter(w => w.handle === id).map(w => w.data).join('')
export async function cliDelivered(p, id) {
  await p.waitFor(() => p.finishes.some(f => f.handle === id))
  assert.equal(p.finishes.filter(f => f.handle === id).length, 1)
  return cliOutput(p, id)
}
export const cliRows = (p, count = 1) => p.waitFor(() => {
  const rows = p.store.get('forward-live') || []
  return rows.length >= count && rows.every(r => r.state !== 'running') && rows
})

// Exercise the same native.message / native.send handshake as the Windows
// companion with an isolated, programmable fake for each test.
export function loadCodeBuddy({ storage = {}, accounts = storage['account-index']?.map(id => storage['account:' + id]) || [makeAccount()], cli = {}, models, prefs, ...options } = {}) {
  const initial = structuredClone({ ...cliStorage(accounts), ...storage })
  const grants = initial[cliGrantKey]?.grants || (initial[cliGrantKey]?.id ? [initial[cliGrantKey]] : [])
  const peer = {
    available: true, current: grants.find(g => !g.independent)?.uid || '',
    profiles: new Map(grants.filter(g => g.independent).map(g => [g.revision, g.uid])),
    login: frame => frame.uid || 'synthetic-new-account',
    catalog: () => ({ models: models || [{ id: cliModel, name: 'Demo', supportsToolCall: true, supportsImages: true }] }),
    answer: () => [{ text: 'OK' }, cliEnd()], active: new Map(), sent: [], ...cli,
  }
  let p
  const emit = message => Promise.resolve().then(() => p.emit('native.message', { message }))
  p = loadPlugin({ timeoutCap: 500, storage: initial, prefs: { registerProviders: false, ...prefs }, native: {
    async start() { emit({ type: 'hello', version: '0.5.20' }) },
    async send(frame) {
      const { id, type, key, profile, uid } = frame
      const reply = result => emit({ type: 'reply', id, ok: true, result })
      const ready = fields => reply({ ready: true, scoped: !!profile, ...fields })
      const fail = code => reply({ code, raw: 'private-native-diagnostic' })
      if (type === 'info') return reply({ version: '0.5.20', os: 'windows', arch: 'amd64', ...peer.info })
      if (type === 'cliAvailable') return reply({ ready: peer.available })
      if (!type.startsWith('cli')) return reply({})
      if (type === 'cliCancel') { peer.active.delete(key); await peer.cancel?.(frame); return reply({}) }
      if (type === 'cliForget') {
        if (peer.cleanupError || !profile || profile !== key || (peer.profiles.has(profile) && peer.profiles.get(profile) !== uid)) return fail('cleanup')
        peer.profiles.delete(profile)
        return ready()
      }
      if (!peer.available) return fail('unavailable')
      if (type === 'cliCheck') return peer.current ? ready({ uid: peer.current }) : fail('login')
      if (type === 'cliLogin') {
        const approved = await peer.login(frame)
        if (!profile || profile !== key || peer.profiles.has(profile)) return fail('invalid')
        if (!approved || (uid && approved !== uid)) return fail(approved ? 'mismatch' : 'login')
        peer.profiles.set(profile, approved)
        return ready(uid ? {} : { uid: approved })
      }
      if (type === 'cliCatalog' || type === 'cliOpen') {
        const actual = profile ? peer.profiles.get(profile) : peer.current
        if (!uid || uid !== actual) return fail(actual ? 'mismatch' : 'login')
        if (type === 'cliCatalog') return ready(await peer.catalog(frame))
        const controls = JSON.parse(frame.data)
        if (controls.v !== 1) return fail('options')
        const result = await peer.open?.(frame)
        if (result?.code) return reply(result)
        peer.active.set(key, { key, uid, profile, model: frame.model, controls, chunks: [] })
        return ready({ content: true, ...result })
      }
      const turn = peer.active.get(key)
      if (!turn) return fail('cancelled')
      if (type === 'cliPart' || type === 'cliSend') {
        turn.chunks.push(frame.data)
        if (type === 'cliSend') {
          const input = JSON.parse(turn.chunks.join(''))
          turn.messages = input.messages || input
          turn.tools = input.tools || []
          peer.sent.push(turn)
          turn.frames = await peer.answer(turn, peer.sent.length)
          if (turn.frames.code) return reply(turn.frames)
        }
        return ready()
      }
      if (type === 'cliRead') {
        const part = (peer.read ? await peer.read(turn) : turn.frames.shift()) || { code: 'incomplete' }
        if (part.done || part.code) peer.active.delete(key)
        return reply(part)
      }
      return fail('invalid')
    },
  }, ...options })
  return Object.assign(p, { cli: peer })
}

export function assertLocalOnly(p) {
  assert.deepEqual(p.requests, [], 'no outbound HTTP')
  assert.deepEqual(p.opened, [], 'only the official CLI may open its browser')
  assert.equal(p.addedServers.size, 0)
  assert.deepEqual(p.nativeSent.filter(f => !['info','probe','reverse','reverseStop','cliAvailable','cliCheck','cliLogin','cliCatalog',
    'cliOpen','cliPart','cliSend','cliRead','cliCancel','cliForget'].includes(f.type)), [])
  assert.doesNotMatch(JSON.stringify([p.posted.filter(x => x.message.type !== 'access'), p.logs, p.notifications, p.statuses,
    p.store.get('forward-live')]), /access-token-aaaa|refresh-token-aaaa|private-native-diagnostic|secret-relay-token/)
}

// Old clients and saved jobs can still send actions after an upgrade. Exercise
// real panel dispatch and background wake, including the signed-in case.
export async function assertRetired(p, message) {
  const action = typeof message === 'string' ? { type: message } : message
  const before = p.nativeSent.length
  const result = await p.sendFromPanel({ requestId: 78, ...action }, m => m.type === 'error')
  assert.match(result.message, /停用|不支持/)
  assert.equal(result.requestId, 78)
  assert.equal(p.nativeSent.length, before, 'retired action must stop before native dispatch')
  assertLocalOnly(p)
  return result
}

export async function checkRetiredJobs({ accounts = [makeAccount()], storage = {}, prefs = {}, messages = [], now = Date.parse('2026-12-28T10:00:00+08:00') } = {}) {
  const before = structuredClone({ ...cliStorage(accounts), ...storage })
  const p = loadCodeBuddy({ now, accounts, storage, prefs: { autoCheckin: true, autoTravel: true, checkinTime: '09:05,18:00', ...prefs } })
  await p.settle()
  for (const message of messages) await assertRetired(p, message)
  for (const dt of [0, 900000, 3600000, 86400000]) {
    p.clock.now = now + dt
    await p.emit('background.wake', {})
  }
  const snapshot = await cliSnapshot(p)
  assert.equal(snapshot.job, undefined)
  assert.equal(snapshot.schedule, undefined)
  assert.equal(snapshot.tasks, undefined)
  assert.equal(p.exports.checkin, undefined)
  assert.deepEqual(p.notifications, [])
  assert.equal(p.nativeSent.some(f => f.type.startsWith('cli') && f.type !== 'cliAvailable'), false)
  for (const [k, value] of Object.entries(before)) {
    assert.deepEqual(p.store.get(k), value, 'retained ' + k)
    assert.equal(p.calls.some(c => ['storage.set', 'storage.delete'].includes(c.name) && c.args[0] === k), false, 'no writes to ' + k)
  }
  assertLocalOnly(p)
  return p
}

export async function assertRetiredService(p, path, fields = {}, extra = {}) {
  const [result] = await p.emit('network.request', { id: 'retired', from: '127.0.0.1', path, method: 'POST', body: JSON.stringify(fields), ...extra })
  assert.equal(result.status, 410, path)
  assert.equal(result.headers['content-type'], 'application/json')
  assert.equal(JSON.parse(result.body).error.code, 'service_unavailable')
  assert.doesNotMatch(result.body, /private-|fixture-|https?:|data:image/)
  assert.equal(result.more, undefined)
  assert.equal(p.cli.sent.length, 0)
  assert.deepEqual(p.finishes, [])
  assert.deepEqual(p.writes, [])
  assertLocalOnly(p)
}
