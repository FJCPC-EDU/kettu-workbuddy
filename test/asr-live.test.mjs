import assert from 'node:assert/strict'
import test from 'node:test'
import { apiResponse, loadPlugin, makeAccount, storageWithAccounts } from './helpers.mjs'

const now = Date.parse('2027-01-02T00:00:00Z')
const account = makeAccount({ site: 'workbuddy-ai', expires: now + 7200000 })
function wav({ rate = 16000, channels = 1, seconds = 0.05, bits = 16, format = 1 } = {}) {
  const data = Buffer.alloc(Math.floor(rate * seconds) * channels * (bits / 8))
  const h = Buffer.alloc(44)
  h.write('RIFF'); h.writeUInt32LE(data.length + 36, 4); h.write('WAVEfmt ', 8)
  h.writeUInt32LE(16, 16); h.writeUInt16LE(format, 20); h.writeUInt16LE(channels, 22)
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * channels * bits / 8, 28)
  h.writeUInt16LE(channels * bits / 8, 32); h.writeUInt16LE(bits, 34)
  h.write('data', 36); h.writeUInt32LE(data.length, 40)
  return Buffer.concat([h, data])
}
async function boot(options = {}) {
  const hooks = {}
  const p = loadPlugin({ now, timeoutCap: options.timeoutCap || 1000,
    prefs: { registerProviders: false, autoCheckin: false }, storage: storageWithAccounts([options.account || account]),
    fetch: async () => apiResponse({}), hooks,
    instrument: code => code + '\nObject.assign(__wbTestHooks, { wbWavPcm, wbAsrLive, wbAsrSockets, wbAsrText });',
  })
  await p.settle()
  return Object.assign(p, hooks)
}
function socket(p, scenario = 'done') {
  const original = p.kettu.call
  const sent = [], closed = []
  let ids = 0
  p.kettu.call = async (name, ...args) => {
    const msg = args[0]
    if (name === 'network.ws.open') {
      const id = 'fixture-socket-' + ++ids
      sent.push({ open: msg })
      await p.emit('network.ws.open', { id })
      if (scenario === 'early-close') await p.emit('network.ws.close', { id, code: 1006, reason: 'private-reason' })
      return { id }
    }
    if (name === 'network.ws.close') { closed.push(msg.id); return null }
    if (name === 'network.ws.send') {
      sent.push(msg)
      if (scenario === 'write-fail' && msg.encoding === 'base64') throw Error('private-write-error')
      const event = msg.encoding === 'text' ? JSON.parse(msg.data).event : ''
      const emit = j => p.emit('network.ws.message', { id: msg.id, encoding: 'text', data: JSON.stringify(j) })
      if (event === 'asr.start') {
        if (scenario === 'hang') return null
        await emit({ event: 'asr.started' })
        await emit({ event: 'asr.started' })
        if (scenario === 'premature') await emit({ event: 'asr.done', data: { text: 'partial' } })
      }
      if (event === 'asr.end') {
        if (scenario === 'close') await p.emit('network.ws.close', { id: msg.id, code: 1006, reason: 'private-reason' })
        else if (scenario === 'refusal') await emit({ event: 'error', code: 11140, msg: 'private-upstream-body' })
        else await emit({ event: 'asr.done', data: { text: 'First.Second.', sentences: [{ text: 'First.' }, { text: 'Second.' }] } })
      }
      return null
    }
    return original(name, ...args)
  }
  return { sent, closed }
}

test('international WAV conversion bounds expansion, validates chunks and mixes stereo', async () => {
  const p = await boot()
  for (const rate of [4000, 8000, 16000, 44100, 48000, 192000]) {
    const bytes = wav({ rate, channels: 2 })
    for (let at = 44; at < bytes.length; at += 4) { bytes.writeInt16LE(12000, at); bytes.writeInt16LE(-4000, at + 2) }
    const pcm = Buffer.from(p.wbWavPcm([...bytes]))
    assert.equal(pcm.length, 1600)
    for (let at = 0; at < pcm.length; at += 2) assert.equal(pcm.readInt16LE(at), 4000)
  }
  for (const bytes of [Buffer.from('mp3'), wav({ rate: 1 }), wav({ seconds: 61, rate: 4000 }),
    wav({ bits: 8 }), wav({ format: 3 }), wav({ channels: 3 }), wav().subarray(0, 48)]) {
    assert.throws(() => p.wbWavPcm([...bytes]), /valid 16-bit PCM WAV/)
  }
})

test('international transcription uses one authenticated socket, paced PCM and a terminal result', async () => {
  const p = await boot(), ws = socket(p)
  const [answer] = await p.emit('network.request', { id: 'asr-live', method: 'POST', path: '/v1/audio/transcriptions',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'workbuddy-ai:workbuddy-transcribe', audio: wav().toString('base64') }) })
  assert.equal(answer.status, 200, answer.body)
  assert.deepEqual(JSON.parse(answer.body), { text: 'First. Second.' })
  const open = ws.sent.find(s => s.open).open
  assert.equal(open.url, 'wss://www.workbuddy.ai/v2/audio/asr?model=cloud-asr-3')
  assert.equal(open.headers.Authorization, 'Bearer ' + account.access)
  assert.equal(open.headers['X-IDE-Name'], 'WorkBuddy')
  assert.ok(open.headers['User-Agent'].includes('kettu-workbuddy'))
  assert.equal(ws.sent.filter(s => s.encoding === 'base64').length, 1, 'duplicate started events never resend audio')
  assert.equal(Buffer.from(ws.sent.find(s => s.encoding === 'base64').data, 'base64').length, 1600)
  assert.equal(ws.closed.length, 1)
  assert.equal(p.wbAsrSockets.size, 0)
  assert.ok(!p.requests.some(r => /agenttool.*asr/.test(r.url)))
  assert.doesNotMatch(JSON.stringify([p.logs, p.posted, [...p.store]]), /First\.|Second\./)
})

for (const scenario of ['early-close', 'write-fail', 'close', 'refusal', 'premature', 'hang']) {
  test('international ASR stops once on ' + scenario + ' without replay or leaking raw errors', async () => {
    const p = await boot({ timeoutCap: scenario === 'hang' ? 10 : 1000 }), ws = socket(p, scenario)
    const answer = await p.wbAsrLive(account, [...wav()], { cancelled: false })
    assert.ok(answer.status >= 400, answer.text)
    assert.equal(ws.sent.filter(s => s.open).length, 1)
    assert.equal(ws.closed.length, 1)
    assert.equal(p.wbAsrSockets.size, 0)
    assert.doesNotMatch(JSON.stringify([answer, p.logs]), /private-/)
  })
}

test('ASR cancellation closes its socket and drops late completion', async () => {
  const p = await boot(), ws = socket(p, 'hang'), control = { cancelled: false }
  const job = p.wbAsrLive(account, [...wav()], control)
  await p.waitFor(() => control.closeResponse)
  control.cancelled = true
  control.closeResponse()
  await p.emit('network.ws.message', { id: 'fixture-socket-1', encoding: 'text', data: '{"event":"asr.done","data":{"text":"late"}}' })
  assert.equal((await job).status, 504)
  assert.equal(ws.closed.length, 1)
  assert.equal(p.wbAsrSockets.size, 0)
})

test('unsupported international audio is refused before any socket or billable request', async () => {
  const p = await boot(), ws = socket(p)
  const [answer] = await p.emit('network.request', { method: 'POST', path: '/v1/audio/transcriptions',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'workbuddy-ai:workbuddy-transcribe', audio: Buffer.from('mp3').toString('base64') }) })
  assert.equal(answer.status, 400)
  assert.equal(ws.sent.length, 0)
})

test('four simultaneous transcriptions keep socket ownership and bound a fifth', async () => {
  const p = await boot(), ws = socket(p, 'hang')
  const controls = Array.from({ length: 4 }, () => ({ cancelled: false }))
  const jobs = controls.map(control => p.wbAsrLive(account, [...wav()], control))
  await p.waitFor(() => p.wbAsrSockets.size === 4)
  await assert.rejects(p.wbAsrLive(account, [...wav()], { cancelled: false }), /Too many/)
  for (const control of controls) { control.cancelled = true; control.closeResponse() }
  assert.deepEqual((await Promise.all(jobs)).map(a => a.status), [504, 504, 504, 504])
  assert.equal(new Set(ws.closed).size, 4)
  assert.equal(p.wbAsrSockets.size, 0)
})

test('a late socket opening after timeout is closed without sending audio', async () => {
  const p = await boot({ timeoutCap: 10 }), closed = [], original = p.kettu.call
  let release
  p.kettu.call = async (name, ...args) => {
    if (name === 'network.ws.open') return new Promise(resolve => { release = resolve })
    if (name === 'network.ws.close') { closed.push(args[0].id); return null }
    assert.notEqual(name, 'network.ws.send')
    return original(name, ...args)
  }
  const job = p.wbAsrLive(account, [...wav()], { cancelled: false })
  await p.waitFor(() => release)
  assert.equal((await job).status, 504)
  release({ id: 'late-open' })
  await p.waitFor(() => closed.length)
  assert.deepEqual(closed, ['late-open'])
})

test('an explicit ASR restriction protects the account and is never counted as delivered usage', async () => {
  const p = await boot(), ws = socket(p, 'refusal')
  const [answer] = await p.emit('network.request', { id: 'restricted-asr', method: 'POST', path: '/v1/audio/transcriptions',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'workbuddy-ai:workbuddy-transcribe', audio: wav().toString('base64') }) })
  assert.equal(answer.status, 403)
  assert.equal(p.store.get('account:' + account.id).accountBanned, true)
  assert.equal(ws.sent.filter(s => s.open).length, 1)
  assert.doesNotMatch(JSON.stringify([answer, p.logs, p.posted]), /private-upstream-body/)
})
