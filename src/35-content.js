// Chat Completions input for the local CodeBuddy transport. The SDK has one
// inbound user message per turn, so preserve the complete role/call history.
'use strict'

Object.assign(WB_CLI_FAILURES, {
  invalid: [400, '请发送完整的消息历史，以用户消息或配对的工具结果结束。'],
  tools: [400, '本机 CLI 只接受请求内声明的函数，参数必须符合声明。'],
  image: [400, '请提供有效的内联 base64 PNG、JPEG、GIF 或 WebP 图片。'],
  options: [400, '本机 CLI 不支持该请求参数或参数值。'],
  sampling: [400, '本机 CodeBuddy CLI 没有对应的采样设置，请省略 temperature 和 top_p。'],
  legacy: [400, '当前原生程序只支持文字聊天，请更新原生程序。'],
  choice: [502, '本机 CLI 返回的调用不符合指定的工具选择。'],
  arguments: [502, '本机 CLI 返回了无效的函数参数。'],
})

function wbCliObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function wbCliOnlyKeys(value, keys) {
  return wbCliObject(value) && Object.keys(value).every(k => keys.includes(k))
}

function wbCliFunctionName(name) {
  return typeof name === 'string' && /^[A-Za-z0-9_.-]{1,256}$/.test(name)
}

function wbCliCallId(id) {
  return typeof id === 'string' && /^[\x21-\x7e]{1,256}$/.test(id)
}

function wbCliArguments(value) {
  if (typeof value !== 'string') return false
  const parsed = wbJsonParse(value)
  return parsed.ok && wbCliObject(parsed.value)
}

function wbCliFunctions(body, plan) {
  const declared = new Map()
  if (body.tools != null && !Array.isArray(body.tools)) throw wbCliError('tools')
  for (const t of body.tools || []) {
    const fn = t?.function
    if (!wbCliOnlyKeys(t, ['type', 'function']) || t.type !== 'function' ||
        !wbCliOnlyKeys(fn, ['name', 'description', 'parameters', 'strict']) || !wbCliFunctionName(fn.name) || declared.has(fn.name) ||
        (fn.description != null && typeof fn.description !== 'string') || (fn.strict != null && typeof fn.strict !== 'boolean') ||
        (fn.parameters != null && (!wbCliObject(fn.parameters) || (fn.parameters.type != null && fn.parameters.type !== 'object')))) throw wbCliError('tools')
    declared.set(fn.name, fn)
  }
  const choice = body.tool_choice ?? (declared.size ? 'auto' : 'none')
  let tools = [...declared.values()]
  if (choice === 'none') tools = []
  else if (choice !== 'auto' && choice !== 'required') {
    if (!wbCliOnlyKeys(choice, ['type', 'function']) || choice.type !== 'function' ||
        !wbCliOnlyKeys(choice.function, ['name']) || !declared.has(choice.function.name)) throw wbCliError('tools')
    tools = [declared.get(choice.function.name)]
  }
  if (choice !== 'none' && !tools.length) throw wbCliError('tools')
  plan.names = new Set(tools.map(t => t.name))
  plan.required = choice === 'required' || wbCliObject(choice)
  plan.single = body.parallel_tool_calls === false
  return tools
}

function wbCliImage(image) {
  if (typeof image === 'string') image = { url: image }
  if (!wbCliOnlyKeys(image, ['url', 'detail']) || typeof image.url !== 'string' ||
      (image.detail != null && !['low', 'high', 'auto'].includes(image.detail))) throw wbCliError('image')
  const header = /^data:image\/(png|jpeg|jpg|gif|webp);base64,/i.exec(image.url)
  if (!header) throw wbCliError('image')
  const type = header[1].toLowerCase().replace(/^jpg$/, 'jpeg')
  const data = image.url.slice(header[0].length)
  // No URL or file reference ever reaches an image loader. The companion
  // additionally checks the decoded signature against the declared MIME type.
  if (!data || data.length % 4 !== 0 || /[^A-Za-z0-9+/]/.test(data.replace(/={1,2}$/, ''))) throw wbCliError('image')
  return { type: 'image', source: { type: 'base64', media_type: 'image/' + type, data } }
}

function wbCliContent(role, content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) throw wbCliError('invalid')
  let image = false
  const blocks = content.map(block => {
    if (block?.type === 'image_url' && (role === 'user' || role === 'tool') && wbCliOnlyKeys(block, ['type', 'image_url'])) {
      image = true
      return wbCliImage(block.image_url)
    }
    if (!wbCliOnlyKeys(block, ['type', 'text']) || block.type !== 'text' || typeof block.text !== 'string') throw wbCliError('invalid')
    return block
  })
  return image ? blocks : blocks.map(block => block.text).join('')
}

function wbCliHistory(source, plan) {
  if (!Array.isArray(source) || !source.length) throw wbCliError('invalid')
  if (source.length > 4096) throw wbCliError('size')
  const pending = new Map()
  const seen = plan.ids = new Set()
  const messages = source.map(m => {
    const role = m?.role
    if (!['system', 'developer', 'user', 'assistant', 'tool'].includes(role) ||
        !wbCliOnlyKeys(m, ['role', 'content', 'name', 'tool_calls', 'tool_call_id', 'refusal']) || m.refusal != null ||
        (m.name != null && !wbCliFunctionName(m.name)) || (role !== 'assistant' && m.tool_calls != null) ||
        (role !== 'tool' && (pending.size || m.tool_call_id != null))) throw wbCliError('invalid')
    const out = { role, ...(m.name != null ? { name: m.name } : {}) }
    if (role === 'tool') {
      if (!pending.has(m.tool_call_id) || (m.name && pending.get(m.tool_call_id) !== m.name)) throw wbCliError('invalid')
      pending.delete(m.tool_call_id)
      out.tool_call_id = m.tool_call_id
    }
    if (m.tool_calls != null) {
      if (!Array.isArray(m.tool_calls)) throw wbCliError('tools')
      for (const call of m.tool_calls) {
        if (!wbCliOnlyKeys(call, ['id', 'type', 'function', 'index']) || call.type !== 'function' ||
            !wbCliCallId(call.id) || seen.has(call.id) || !wbCliOnlyKeys(call.function, ['name', 'arguments']) ||
            !wbCliFunctionName(call.function.name) || !wbCliArguments(call.function.arguments)) throw wbCliError('tools')
        seen.add(call.id)
        pending.set(call.id, call.function.name)
      }
      if (m.tool_calls.length) out.tool_calls = m.tool_calls.map(({ id, type, function: fn }) => ({ id, type, function: fn }))
    }
    out.content = out.tool_calls && m.content == null ? null : wbCliContent(role, m.content)
    return out
  })
  const last = messages[messages.length - 1]
  if (pending.size || (last.role !== 'tool' && (last.role !== 'user' || (typeof last.content === 'string' && !last.content.trim())))) throw wbCliError('invalid')
  return messages
}

// Only fixed switches and validated generation controls cross cliOpen. No
// messages, image data or tool definitions are sent before account verification.
function wbCliOptions(body, rich, plan) {
  const maxTokens = body.max_tokens ?? body.max_completion_tokens
  const effort = body.reasoning_effort ?? body.reasoning?.effort
  if ((body.max_tokens != null && body.max_completion_tokens != null) ||
      (maxTokens != null && (!Number.isSafeInteger(maxTokens) || maxTokens <= 0 || maxTokens > 100000)) ||
      (body.reasoning != null && (!wbCliOnlyKeys(body.reasoning, ['effort']) || body.reasoning_effort != null)) ||
      (effort != null && !['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(effort))) throw wbCliError('options')
  return { v: 1, rich, ...(plan.names.size ? { tools: true, required: plan.required, single: plan.single } : {}),
    ...(maxTokens != null ? { maxTokens } : {}), ...(effort != null ? { effort } : {}) }
}

// Arguments can exceed one Kettu native.message. A call starts with its ID
// and name. All subsequent pieces belong to that same, contiguous index.
function wbCliCallChunk(call, calls, plan) {
  if (!wbCliOnlyKeys(call, ['id', 'name', 'index', 'arguments']) || typeof call.arguments !== 'string' || !call.arguments) throw wbCliError('protocol')
  const index = call.index
  if (index === calls.length) {
    if (!plan.names?.has(call.name) || !wbCliCallId(call.id) || plan.ids.has(call.id)) throw wbCliError('activity')
    if (plan.single && index > 0) throw wbCliError('choice')
    plan.ids.add(call.id)
    calls.push({ id: call.id, name: call.name, pieces: [] })
  } else if (!calls.length || index !== calls.length - 1 || call.id != null || call.name != null) throw wbCliError('protocol')
  calls[index].pieces.push(call.arguments)
  return wbForwardBytes(call.arguments) + (call.id ? call.id.length + call.name.length : 0)
}

// Wait for the whole validated set before publishing executable arguments.
// Both response modes use the same indexed deltas and the common SSE joiner.
function wbCliCallFrames(calls, frame, content, sentRole) {
  let data = content ? frame({ role: 'assistant', content }, null) : ''
  for (const [index, { id, name, pieces }] of calls.entries()) {
    if (!wbCliArguments(pieces.join(''))) throw wbCliError('arguments')
    for (const [i, args] of pieces.entries()) {
      const delta = i === 0 ? { index, id, type: 'function', function: { name, arguments: args } }
        : { index, function: { arguments: args } }
      data += frame({ ...(!sentRole && !data ? { role: 'assistant' } : {}), tool_calls: [delta] }, null)
    }
  }
  return data + frame({}, 'tool_calls')
}
