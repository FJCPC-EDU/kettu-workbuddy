// WorkBuddy AI's explicit transcription requests, using Kettu's managed sockets.
// Protocol: magpie-community/plugins workbuddy 0.2.104 (MIT; THIRD_PARTY_NOTICES.md).
'use strict'

const wbAsrSockets = new Map()
const wbAsrEarly = new Map()
let wbAsrOpening = 0

function wbAsrSocketEvent(type, event) {
  const session = wbAsrSockets.get(event.id)
  if (session) session.event(type, event)
  // The host may deliver open before the call carrying its id has returned.
  else if (wbAsrOpening && wbAsrEarly.size < 4 && String(event.data || '').length < 16384) {
    const early = wbAsrEarly.get(event.id) || []
    if (early.length < 4) early.push([type, event])
    wbAsrEarly.set(event.id, early)
  }
}
for (const type of ['open', 'message', 'error', 'close']) {
  kettu.on('network.ws.' + type, event => wbAsrSocketEvent(type, event))
}

async function wbAsrLive(account, bytes, control) {
  const pcm = wbWavPcm(bytes)
  if (wbAsrSockets.size + wbAsrOpening >= 4) throw wbErr('Too many active transcriptions', { status: 429 })
  wbAsrOpening++
  let id, timer, pace, settle, finalData, finished = false, started = false, opened = false, sentEnd = false, ending = false
  const done = new Promise(resolve => { settle = resolve })
  const end = (status, payload) => {
    if (finished) return
    finished = true
    clearTimeout(timer)
    clearTimeout(pace)
    wbAsrSockets.delete(id)
    if (id) kettu.call('network.ws.close', { id }).catch(() => {})
    settle({ status, headers: {}, text: JSON.stringify(payload), account })
  }
  const fail = (status = 502) => end(status, { msg: status === 504 ? 'Transcription timed out' : 'Transcription connection failed' })
  const send = async data => {
    wbForwardCheck(control)
    if (finished) return
    await kettu.call('network.ws.send', { id, data, encoding: 'text' })
  }
  const stream = async (from = 0) => {
    wbForwardCheck(control)
    if (finished) return
    if (from >= pcm.length) {
      ending = true
      await send('{"event":"asr.end"}')
      sentEnd = true
      if (finalData) end(200, { code: 0, text: wbAsrText(finalData) })
      return
    }
    await kettu.call('network.ws.send', { id, data: wbBytesToBase64(pcm.subarray(from, from + 6400)), encoding: 'base64' })
    if (!finished) pace = setTimeout(() => stream(from + 6400).catch(() => fail()), 20)
  }
  const session = { event(type, event) {
    if (finished) return
    if (type === 'open') {
      if (!opened) {
        opened = true
        send(JSON.stringify({ event: 'asr.start', audio: { format: 'pcm', sample_rate: 16000, channel: 1 } })).catch(() => fail())
      }
    } else if (type === 'close' || type === 'error') fail()
    else if (type === 'message') {
      if (event.encoding !== 'text' || typeof event.data !== 'string' || event.data.length > 262144) return fail()
      const parsed = wbJsonParse(event.data)
      const j = parsed.value
      if (!parsed.ok || !j || typeof j !== 'object' || Array.isArray(j)) return fail()
      const kind = j.type || j.event
      if (kind === 'error' || j.error || (j.code && Number(j.code) !== 0)) {
        const rawCode = wbResponseCode(j)
        const code = /^\d{1,10}$/.test(rawCode) ? rawCode : ''
        const revoked = wbRevokedResponse({}, event.data)
        if (revoked) wbMarkExpired(account, '登录已被 WorkBuddy 撤销').catch(() => {})
        end(revoked ? 401 : code === '11140' ? 403 : code === '6004' ? 429 : 400, { code: code || undefined, msg: 'Transcription refused' })
      } else if (kind === 'asr.started' && opened && !started) {
        started = true
        stream().catch(() => fail())
      } else if (kind === 'asr.done') {
        if (!started || !ending || typeof j.data?.text !== 'string') return fail()
        if (sentEnd) end(200, { code: 0, text: wbAsrText(j.data) })
        else finalData = j.data
      }
    }
  } }
  const closeResponse = () => fail(504)
  try {
    account = await wbEnsureFresh(account)
    wbForwardCheck(control)
    const headers = await wbRelayHeaders(wbSite(account.site), account, '', 'speech')
    headers['X-IDE-Type'] = headers['X-IDE-Name'] = 'WorkBuddy'
    headers['User-Agent'] = wbSite(account.site).name + '/' + WB_VERSION + ' ' + WB_USER_AGENT
    wbForwardCheck(control)
    if (!wbSameCredentials(account, await wbLoadAccount(account.id, true))) throw wbErr('Authorization changed', { status: 409 })
    timer = setTimeout(() => fail(504), 50000)
    const opening = kettu.call('network.ws.open', {
      url: wbSite(account.site).endpoint.replace(/^https:/, 'wss:') + '/v2/audio/asr?model=cloud-asr-3', headers,
    })
    opening.then(result => {
      if (finished && result?.id && result.id !== id) kettu.call('network.ws.close', { id: result.id }).catch(() => {})
    }, () => {})
    const result = await Promise.race([opening, done])
    id = result?.id
    if (!id) throw wbErr('Transcription socket unavailable')
    if (finished || control.cancelled) {
      await kettu.call('network.ws.close', { id }).catch(() => {})
      fail(504)
    } else {
      wbAsrSockets.set(id, session)
      control.closeResponse = closeResponse
      for (const [type, event] of wbAsrEarly.get(id) || []) session.event(type, event)
    }
  } catch (e) { fail(e.status || 502) }
  finally {
    wbAsrOpening--
    wbAsrEarly.delete(id)
    if (!wbAsrOpening) wbAsrEarly.clear()
  }
  try { return await done }
  finally { if (control.closeResponse === closeResponse) delete control.closeResponse }
}
