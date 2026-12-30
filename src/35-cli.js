// Optional local text transport. Only the account panel can create grants.
// Keep them outside account records, exports, identities and preferences.
'use strict'

const WB_WINDOWS_CLI_KEY = 'windows-cli-chat'
const wbCliActive = new Map()
const wbCliStatus = new Map()
const wbCliChanging = new Map()

const WB_CLI_FAILURES = {
  required: [409, '需要本机直连国内聊天和有效的 Windows CLI 绑定。手选账号、同轮或续轮已有冲突时不会发送聊天。'],
  unavailable: [503, '无法启动本机 CodeBuddy CLI 2.192.0，请检查 Windows x64、Node.js 和 Kettu 安装。'],
  login: [401, 'CodeBuddy CLI 未登录或登录失效。独立登录请在账号卡片重新授权，默认登录请在官方 CLI 登录国内站。'],
  mismatch: [401, '本机 CLI 登录与所选国内个人账号不符，请核对账号后重新启用。'],
  changed: [409, '本机 CLI 绑定或账号已变更，请停用后重新核验。'],
  bound: [409, '该账号或默认登录已绑定。添加其他账号请使用独立登录。'],
  cleanup: [503, '已停止此账号的 CLI 聊天。未能清除独立登录，请重试撤销。'],
  store: [503, '无法读取或保存本机 CLI 绑定，请稍后重试。'],
  invalid: [400, '本机 CLI 需要完整的纯文字消息历史，并以用户消息结束。'],
  tools: [400, '本机 CLI 仅支持纯文字聊天，不支持工具、附件或生成参数。请显式使用 /v1/chat/completions 或停用本机 CLI。'],
  activity: [502, '本机 CLI 返回了禁止的工具活动或控制请求，本轮已停止。'],
  denied: [403, '本机 CLI 拒绝了工具权限请求，本轮已停止。'],
  model_changed: [502, '本机 CLI 响应模型与所选模型不一致。'],
  model: [400, '所选模型在当前本机 CLI 会话中不可用。'],
  size: [413, '本机 CLI 消息或回答超过大小限制。'],
  busy: [503, '本机 CLI 正忙，请稍后重试。'],
  restricted: [429, '本机 CLI 账号的余额、额度或限流状态已变化，未发送聊天。'],
  cancelled: [502, '本机 CLI 会话已取消或中断。'],
  timeout: [504, '本机 CLI 会话超时。'],
  incomplete: [502, '本机 CLI 回答未完成。'],
  protocol: [502, '本机 CLI 会话响应不兼容，请检查版本。'],
  failed: [502, '本机 CLI 请求未成功。'],
  rate: [429, '本机 CLI 请求受限。'],
  quota: [429, '本机 CLI 模型额度已用尽。'],
  balance: [429, '本机 CLI 账号余额不足。'],
}

function wbCliError(code) {
  if (typeof code !== 'string' || !Object.prototype.hasOwnProperty.call(WB_CLI_FAILURES, code)) code = 'failed'
  const [status, message] = WB_CLI_FAILURES[code]
  return wbErr(message, { status, cliCode: code })
}

function wbCliFailure(error) {
  const meta = { code: 'windows_cli_' + error.cliCode }
  if (error.status >= 500 || error.cliCode === 'denied') meta.type = 'upstream_error'
  if (error.status === 429) meta.type = 'rate_limit_error'
  return wbErrorResponse(error.status, error.message, meta)
}

function wbCliEligible(a) {
  return !!(a && a.id && a.site === 'workbuddy' && !a.enterpriseId && !wbIsKeyAccount(a) &&
    typeof a.uid === 'string' && a.uid && a.uid === a.uid.trim() && a.uid.length <= 256)
}

function wbCliMatches(binding, a) {
  return !!(binding && !binding.revoked && typeof binding.revision === 'string' && /^[0-9a-f]{32}$/.test(binding.revision) &&
    wbCliEligible(a) && !a.expired && binding.id === a.id && binding.site === a.site &&
    binding.uid === a.uid && binding.loginAt === (a.loginAt || 0) && binding.createdAt === (a.createdAt || 0))
}

// Only the local China provider path opts in. Never infer loopback from a
// missing address, a LAN access key, or an untrusted forwarded header.
function wbCliLocal(event, directOnly = false) {
  const local = ip => typeof ip === 'string' && /^(?:127\.0\.0\.1|::ffff:127\.0\.0\.1|::1|0:0:0:0:0:0:0:1)$/i.test(ip)
  if (!/^\/v1\/cn\/chat\/completions\/?$/.test(event.path) || !local(event.from)) return false
  const proxied = Object.keys(event.headers || {}).some(k => /^(?:x-wb-relay-secret|x-real-ip|x-forwarded-for|forwarded)$/i.test(k))
  return !proxied || (!directOnly && wbLoopReverseActive() && local(wbReverseRealFrom(event)))
}

async function wbCliGrants() {
  try {
    const saved = await wbStoreGet(WB_WINDOWS_CLI_KEY, null, true)
    if (saved === null || saved === false) return []
    // 0.5.18 stored just the default login. Never infer another default
    // from a missing or malformed independent profile.
    if (typeof saved.id === 'string' && saved.id && saved.independent === undefined) return [saved]
    const grants = saved.grants
    if (Array.isArray(grants) && grants.every(g => typeof g?.id === 'string' && g.id && typeof g.independent === 'boolean') &&
        grants.filter(g => !g.independent).length <= 1 && new Set(grants.map(g => g.id)).size === grants.length &&
        new Set(grants.map(g => g.uid)).size === grants.length && new Set(grants.map(g => g.revision)).size === grants.length) return grants
  } catch (e) {}
  throw wbCliError('store')
}

async function wbCliSaveGrants(grants, remove = false) {
  // Keep a lone default binding readable by the previous version.
  let saved = false
  if (grants.length === 1 && !grants[0].independent) {
    saved = { ...grants[0] }
    delete saved.independent
  } else if (grants.length) saved = { grants: grants.map(g => ({ ...g, independent: !!g.independent })) }
  const ok = !saved && remove ? await wbStoreDel(WB_WINDOWS_CLI_KEY) : await wbStoreSet(WB_WINDOWS_CLI_KEY, saved)
  if (!ok) throw wbCliError('store')
}

function wbCliProfile(binding) {
  return binding.independent ? { profile: binding.revision } : {}
}

// Re-read the selected account after initialize, before committing any prompt.
// Two rows for the same domestic uid are ambiguous even if names differ.
async function wbCliVerify(binding, model) {
  try {
    const ids = await wbStoreGet('account-index', [], true)
    const rows = await Promise.all(ids.map(id => wbLoadAccount(id, true)))
    const matches = rows.filter(a => a && a.site === binding.site && a.uid === binding.uid)
    if (matches.length !== 1 || !wbCliMatches(binding, matches[0])) throw wbCliError('changed')
    if (model) {
      const grant = (await wbCliGrants()).find(g => g.id === binding.id)
      const routing = wbNormalizePrefs(await wbStoreGet(WB_PREFS_KEY, null, true)).routing
      if (!wbCliMatches(grant, matches[0]) || grant.revision !== binding.revision || !!grant.independent !== !!binding.independent ||
          !wbRouteAccountEnabled(routing, binding.id) || (routing.mode === 'manual' && routing.manual.workbuddy !== binding.id)) throw wbCliError('changed')
      const balance = matches[0].credits?.total
      if ((Number.isFinite(balance) && balance < WB_BALANCE_RESERVE) ||
          await wbRouteAtomic(d => wbRouteBlocked(d, matches[0], model, Date.now()))) throw wbCliError('restricted')
    }
  } catch (e) { throw wbCliError(e.cliCode || 'store') }
}

async function wbCliCall(type, fields, timeout) {
  let value
  if (!['cliCheck', 'cliLogin', 'cliForget'].includes(type) && !wbNativeRunning()) throw wbCliError('unavailable')
  try { value = await wbNativeRequest(type, fields, timeout) }
  catch (e) { throw wbCliError(e.code === 'native_timeout' ? 'timeout' : 'unavailable') }
  if (!value || typeof value !== 'object') throw wbCliError('protocol')
  // The client payload has its own validation. A forbidden activity in an
  // otherwise valid CLI conversation is a failure of that conversation.
  if (value.code === 'tools' && type !== 'cliSend') throw wbCliError('activity')
  if (value.code === 'model' && type === 'cliRead') throw wbCliError('model_changed')
  if (value.code) throw wbCliError(value.code)
  if (type !== 'cliRead' && value.ready !== true) throw wbCliError('protocol')
  if (fields.profile && value.scoped !== true) throw wbCliError('protocol')
  return value
}

function wbCliCancel(key) {
  if (wbNativeRunning()) wbNativeRequest('cliCancel', { key }, 2000).catch(() => {})
}

function wbCliAccountChanged(id, account) {
  const pending = wbCliChanging.get(id)
  if (pending && (!account || (pending.binding && !wbCliMatches(pending.binding, account)))) {
    pending.cancelled = true
    if (pending.key) wbCliCancel(pending.key)
  }
  for (const job of wbCliActive.values()) {
    if (job.binding.id === id && !wbCliMatches(job.binding, account)) job.close()
  }
}

function wbCliPublic(a, grants) {
  const grant = grants?.find(g => g.id === a.id)
  if (!grant && !wbCliEligible(a)) return null
  const change = wbCliChanging.get(a.id)
  const status = !grant ? '' : grant.revoked ? 'cleanup' : !wbCliMatches(grant, a) ? 'changed' : wbCliStatus.get(grant.revision) || ''
  return { enabled: !!grant && !grant.revoked, status, other: !grant && !!grants?.some(g => !g.independent),
    ...(grant?.independent ? { independent: true } : {}), ...(change?.independent && !change.cancelled ? { pending: true } : {}) }
}

async function wbCliForget(binding) {
  const { uid, site, revision } = binding
  try { await wbCliCall('cliForget', { key: revision, profile: revision, uid, site }) }
  catch (e) { throw wbCliError('cleanup') }
}

// Called inside wbAccountWrite. Keep a disabled entry until its private
// directory is gone so failed cleanup can be retried after restart.
async function wbCliRevoke(id, remove = false) {
  wbCliAccountChanged(id, null)
  const grants = await wbCliGrants()
  const grant = grants.find(g => g.id === id)
  if (!grant) return
  wbCliStatus.delete(grant.revision)
  if (grant.independent) {
    grant.revoked = true
    await wbCliSaveGrants(grants)
    await wbCliForget(grant)
  }
  await wbCliSaveGrants(grants.filter(g => g !== grant), remove)
}

function wbCliCheckAvailable(grants, binding) {
  if (grants.some(g => g.id === binding.id || g.uid === binding.uid || g.revision === binding.revision ||
      (!g.independent && !binding.independent))) throw wbCliError('bound')
}

async function wbCliConfigure(id, enabled, independent = false) {
  if (enabled === false) return wbAccountWrite(() => wbCliRevoke(id))
  if (wbCliChanging.has(id)) throw wbCliError('busy')
  const change = { independent }
  wbCliChanging.set(id, change)
  let created = false
  try {
    const a = await wbLoadAccount(id, true)
    if (enabled !== true || !wbCliEligible(a) || a.expired || a.id !== id) throw wbCliError('mismatch')
    const key = await wbRandomHex(32)
    const binding = change.binding = { id, uid: a.uid, site: a.site, loginAt: a.loginAt || 0, createdAt: a.createdAt || 0, revision: key, independent }
    wbCliCheckAvailable(await wbCliGrants(), binding)
    await wbCliVerify(binding)
    if (independent && !wbNativeRunning()) {
      try { await wbNativeStart() } catch (e) { throw wbCliError('unavailable') }
    }
    if (change.cancelled) throw wbCliError('cancelled')
    change.key = key
    await wbCliCall(independent ? 'cliLogin' : 'cliCheck', { key, uid: a.uid, site: a.site, ...wbCliProfile(binding) }, independent ? 185000 : 20000)
    change.key = ''
    created = independent
    await wbAccountWrite(async () => {
      if (change.cancelled) throw wbCliError('cancelled')
      await wbCliVerify(binding)
      const grants = await wbCliGrants()
      wbCliCheckAvailable(grants, binding)
      await wbCliSaveGrants(grants.concat(binding))
      wbCliStatus.set(key, 'verified')
    })
  } catch (e) {
    if (change.key) wbCliCancel(change.key)
    if (created) await wbCliForget(change.binding)
    throw wbCliError(e.cliCode || 'store')
  } finally { wbCliChanging.delete(id) }
}

// Keep the original text wire format for ordinary chat and older companions.
function wbCliText(body, model, plan = {}) {
  if (typeof body.model !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(model)) throw wbCliError('model')
  if (body.temperature != null || body.top_p != null) throw wbCliError('sampling')
  if (!wbCliOnlyKeys(body, ['model', 'messages', 'conversation_id', 'user', 'stream', 'stream_options', 'n', 'tools', 'tool_choice',
        'parallel_tool_calls', 'response_format', 'max_tokens', 'max_completion_tokens', 'reasoning_effort', 'reasoning',
        'temperature', 'top_p', 'stop']) || body.stop != null ||
      (body.stream != null && typeof body.stream !== 'boolean') || (body.n != null && body.n !== 1) ||
      (body.stream_options != null && (!wbCliOnlyKeys(body.stream_options, ['include_usage']) ||
        (body.stream_options.include_usage != null && typeof body.stream_options.include_usage !== 'boolean'))) ||
      (body.parallel_tool_calls != null && typeof body.parallel_tool_calls !== 'boolean') ||
      (body.response_format != null && (!wbCliOnlyKeys(body.response_format, ['type']) || body.response_format.type !== 'text'))) throw wbCliError('options')
  const tools = wbCliFunctions(body, plan)
  const messages = wbCliHistory(body.messages, plan)
  const rich = !!(tools.length || plan.ids.size || messages.some(m => m.name || Array.isArray(m.content)))
  plan.open = wbCliOptions(body, rich, plan)
  const payload = JSON.stringify(rich ? { messages, tools } : messages)
  if (wbTextOverLimit(payload, WB_FORWARD_MAX_BODY)) throw wbCliError('size')
  return payload
}

// CodeBuddy reports the model's prompt total for Chat Completions, including
// cache hits. Keep cache details separate, never add those tokens a second time.
function wbCliUsage(u) {
  const count = value => Number.isSafeInteger(value) && value >= 0
  if (!u || !count(u.input_tokens) || !count(u.output_tokens)) return null
  const usage = { prompt_tokens: u.input_tokens, completion_tokens: u.output_tokens, total_tokens: u.input_tokens + u.output_tokens }
  if (count(u.cache_read_input_tokens)) {
    usage.cached_tokens = u.cache_read_input_tokens
    usage.prompt_tokens_details = { cached_tokens: usage.cached_tokens }
  }
  return usage
}

function wbCliStream(key, binding, model, id, streaming, includeUsage, live, plan = {}) {
  const base = { id: 'chatcmpl-' + id, created: Math.floor(Date.now() / 1000), object: 'chat.completion.chunk', model }
  const frame = (delta, finish) => 'data: ' + JSON.stringify({ ...base, choices: [{ index: 0, delta, finish_reason: finish }] }) + '\n\n'
  let closed = false, complete = false, bytes = 0
  const job = {
    binding,
    check() { if (closed) throw wbCliError('cancelled') },
    close() {
      if (closed) return
      closed = true
      wbCliActive.delete(key)
      if (!complete) wbCliCancel(key)
    },
    async read() {
      // JSON cannot be delivered until the CLI confirms the whole reply.
      const text = [], calls = []
      const sentRole = streaming && bytes > 0
      for (;;) {
        job.check()
        const part = await wbCliCall('cliRead', { key }, 185000)
        job.check()
        if (part.done === true) {
          if (part.text != null || part.call != null) throw wbCliError('protocol')
          if (plan.required && !calls.length) throw wbCliError('choice')
          if (!bytes || (calls.length ? part.finish !== 'tool_calls' : !['stop', 'length', 'content_filter'].includes(part.finish))) throw wbCliError('incomplete')
          let data = calls.length ? wbCliCallFrames(calls, frame, text.join(''), sentRole)
            : frame(streaming ? {} : { role: 'assistant', content: text.join('') }, part.finish)
          const usage = wbCliUsage(part.usage)
          if (usage && (!streaming || includeUsage)) {
            data += 'data: ' + JSON.stringify({ ...base, choices: [], usage }) + '\n\n'
          }
          data += 'data: [DONE]\n\n'
          if (wbTextOverLimit(data, WB_FORWARD_MAX_UPSTREAM)) throw wbCliError('size')
          complete = true
          return { data, done: true, usage, credits: part.credits }
        }
        const first = !bytes
        if (first) wbLiveUpdate(live, { tFirstByteMs: wbLiveElapsedMs(live) })
        if (part.call != null) {
          if (part.text != null) throw wbCliError('protocol')
          bytes += wbCliCallChunk(part.call, calls, plan)
          if (bytes > WB_FORWARD_MAX_BODY) throw wbCliError('size')
          continue
        }
        if (calls.length || typeof part.text !== 'string' || !part.text) throw wbCliError('incomplete')
        bytes += wbForwardBytes(part.text)
        if (bytes > WB_FORWARD_MAX_BODY) throw wbCliError('size')
        if (streaming && !plan.required) return { data: frame(first ? { role: 'assistant', content: part.text } : { content: part.text }, null), done: false }
        text.push(part.text)
      }
    },
  }
  wbCliActive.set(key, job)
  return job
}

function wbCliRefusal(code) {
  if (code === 'rate') return wbRouteRefusal(429, {}, '')
  if (code === 'quota' || code === 'balance') return wbRouteRefusal(429, {}, JSON.stringify({ code: code === 'quota' ? 6004 : 14018 }))
  return null
}

async function wbCliChat(event, body, control, target) {
  const { account, model } = target
  const binding = target.cliBinding
  let job
  try {
    wbLiveUpdate(control.live, { localCLI: true }, account)
    const plan = {}
    const payload = wbCliText(body, model, plan)
    if (target.siteId !== 'workbuddy' || !wbCliMatches(binding, account)) throw wbCliError('changed')
    await wbCliVerify(binding, model)
    const key = await wbRandomHex(32), messageId = await wbRandomHex(32)
    wbForwardCheck(control)
    wbForwardStats.lastAccount = account.name || account.id
    wbLiveUpdate(control.live, { tPreparedMs: wbLiveElapsedMs(control.live), stage: 'open' }, account)
    if (!wbNativeRunning()) {
      try { await wbNativeStart() } catch (e) { throw wbCliError('unavailable') }
      wbForwardCheck(control)
    }
    // The released text-only companions reject any cliOpen data. If this
    // process has already identified one, fail before starting a CLI child.
    const legacy = !wbNative.net.restored && /^0\.5\.1[6-9]$/.test(wbNative.net.version)
    if (legacy && (plan.open.rich || plan.open.maxTokens || plan.open.effort)) throw wbCliError('legacy')
    const options = legacy ? {} : { data: JSON.stringify(plan.open) }
    const streaming = body.stream !== false
    control.cliJob = job = wbCliStream(key, binding, model, messageId, streaming, body.stream_options?.include_usage, control.live, plan)
    const opened = await wbCliCall('cliOpen', { key, site: account.site, uid: account.uid, model, ...wbCliProfile(binding), ...options }, 20000)
    if (!legacy && opened.content !== true) throw wbCliError('legacy')
    job.check()
    wbLiveUpdate(control.live, { tOpenMs: wbLiveElapsedMs(control.live) }, account)
    const parts = wbForwardSplitParts(payload)
    for (let i = 0; i < parts.length - 1; i++) {
      job.check()
      await wbCliCall('cliPart', { key, data: parts[i] })
    }
    await wbCliVerify(binding, model)
    job.check()
    wbForwardCheck(control)
    // A normal request may have claimed the turn while the CLI initialized.
    if (target.cliRoute) wbClaimCliTurn(control.live, target.cliRoute)
    // The SDK registration handshake can outlast a regular native request.
    // The outer 25-second timer still covers open, registration and send.
    await wbCliCall('cliSend', { key, data: parts[parts.length - 1] }, plan.open.tools ? WB_FORWARD_DEADLINE : undefined)
    job.check()
    wbForwardCheck(control)
    // A successful stdin write says nothing about the response. Wait for the
    // first deliverable SSE text or complete JSON, within the shared deadline.
    // If it takes longer the pump inherits the same read, without replay.
    wbLiveUpdate(control.live, { stage: 'response' }, account)
    const first = job.read()
    const deadline = new Promise(resolve => { control.releaseCliHeaders = resolve })
    try { await Promise.race([first, deadline]) }
    finally { control.releaseCliHeaders = null }
    wbForwardCheck(control)
    wbCliStatus.set(binding.revision, 'verified')
    wbLiveUpdate(control.live, { status: 200 }, account)
    const responses = control.responses ? wbResponsesOutput(model, messageId, streaming, new Map()) : null
    return wbForwardRespond(event, { more: streaming, cli: job, first }, account, messageId, wbSite(account.site), model, control.live, responses)
  } catch (e) {
    if (job) job.close()
    const error = wbCliError(control.cancelled ? 'timeout' : e.cliCode)
    if (job && !control.cancelled && error.cliCode !== 'cancelled') wbCliStatus.set(binding.revision, error.cliCode)
    wbForwardStats.lastError = error.message
    control.cliRefusal = wbCliRefusal(error.cliCode)
    return wbCliFailure(error)
  }
}
