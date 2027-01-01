// Validation shared by direct chat, Responses and Messages. All tool execution
// belongs to the caller. An input image never triggers a file or network read.
'use strict'

function wbInvalidContent(message) {
  throw wbErr(message, { status: 400 })
}

function wbInlineImage(part) {
  const source = part.source
  const url = part.type === 'image' && source?.type === 'base64'
    ? 'data:' + source.media_type + ';base64,' + source.data
    : typeof part.image_url === 'string' ? part.image_url : part.image_url?.url
  const header = typeof url === 'string' && /^data:image\/(png|jpeg|jpg|gif|webp);base64,/i.exec(url)
  if (!header) wbInvalidContent('请提供内联 PNG、JPEG、GIF 或 WebP 图片')
  const data = url.slice(header[0].length)
  const detail = part.detail ?? part.image_url?.detail
  if (!data || data.length % 4 !== 0 || /[^A-Za-z0-9+/]/.test(data.replace(/={1,2}$/, '')) ||
      (detail != null && !['low', 'high', 'auto'].includes(detail))) wbInvalidContent('内联图片格式无效')
  return { type: 'image_url', image_url: { url, ...(detail ? { detail } : {}) } }
}

function wbCheckImages(parts, allow) {
  if (!Array.isArray(parts)) return false
  let images = false
  for (const part of parts) {
    if (['input_image', 'image_url', 'image'].includes(part?.type)) {
      if (!allow) wbInvalidContent('图片只可用于用户消息或工具结果')
      wbInlineImage(part)
      images = true
    }
  }
  return images
}

function wbFunctionArgs(text) {
  if (typeof text !== 'string') return false
  const args = wbJsonParse(text).value
  return !!args && typeof args === 'object' && !Array.isArray(args)
}

function wbChatContent(body, messagesApi) {
  if (body.messages.length > 4096) wbInvalidContent('Too many messages')
  if (body.stream != null && typeof body.stream !== 'boolean') wbInvalidContent('stream must be a boolean')
  if (body.n != null && body.n !== 1) wbInvalidContent('Only one choice is supported')
  if (body.stream_options != null && (!wbMessagesObject(body.stream_options) ||
      (body.stream_options.include_usage != null && typeof body.stream_options.include_usage !== 'boolean'))) wbInvalidContent('Invalid stream_options')
  if (!messagesApi && body.stop != null && typeof body.stop !== 'string' &&
      (!Array.isArray(body.stop) || body.stop.some(s => typeof s !== 'string'))) wbInvalidContent('Invalid stop')
  if (body.parallel_tool_calls != null && typeof body.parallel_tool_calls !== 'boolean') wbInvalidContent('Invalid parallel_tool_calls')
  if (body.conversation_id != null && (typeof body.conversation_id !== 'string' || !body.conversation_id.trim())) wbInvalidContent('Invalid conversation_id')
  const declared = new Set(), pending = new Map(), seen = new Set()
  if (body.tools != null && !Array.isArray(body.tools)) wbInvalidContent('tools must be an array')
  for (const tool of body.tools || []) {
    const name = messagesApi ? tool?.name : tool?.type === 'function' && tool.function?.name
    if (typeof name !== 'string' || !name.trim() || declared.has(name)) wbInvalidContent('Invalid or duplicate function name')
    const fn = messagesApi ? tool : tool.function
    if ((fn.strict != null && typeof fn.strict !== 'boolean') || (fn.description != null && typeof fn.description !== 'string')) wbInvalidContent('Invalid function declaration')
    declared.add(name)
  }
  const choice = body.tool_choice
  if (messagesApi && choice != null && (!['auto', 'none', 'any', 'tool'].includes(choice.type) ||
      (choice.type === 'tool' && !declared.has(choice.name)) || (choice.type === 'any' && !declared.size) ||
      (choice.disable_parallel_tool_use != null && typeof choice.disable_parallel_tool_use !== 'boolean'))) wbInvalidContent('Invalid tool_choice')
  if (!messagesApi && choice === 'required' && !declared.size) wbInvalidContent('tool_choice requires a function')
  if (!messagesApi && choice != null && !['auto', 'none', 'required'].includes(choice) &&
      (choice.type !== 'function' || !declared.has(choice.function?.name))) wbInvalidContent('Unknown tool_choice')
  function add(id, name) {
    if (!wbCredential(id) || typeof name !== 'string' || !name || seen.has(id)) wbInvalidContent('Invalid or duplicate tool call')
    pending.set(id, name)
    seen.add(id)
  }
  function complete(id, name) {
    if (!pending.has(id) || (name && pending.get(id) !== name)) wbInvalidContent('Unmatched tool result')
    pending.delete(id)
  }
  let images = false
  for (const m of body.messages) {
    const roles = messagesApi ? ['user', 'assistant'] : ['user', 'assistant', 'system', 'developer', 'tool']
    if (!roles.includes(m?.role)) wbInvalidContent('Invalid message role')
    if (Object.prototype.hasOwnProperty.call(m, 'token_count')) {
      if (typeof m.token_count !== 'number' || !Number.isFinite(m.token_count) || m.token_count < 0) wbInvalidContent('Invalid token_count')
      // Hermes' local hint is neither an upstream field nor trusted usage.
      delete m.token_count
    }
    images = wbCheckImages(m.content, m.role === 'user' || m.role === 'tool') || images
    if (messagesApi) {
      if (pending.size && m.role !== 'user') wbInvalidContent('Missing tool results')
      for (const p of Array.isArray(m.content) ? m.content : []) {
        if (p?.type === 'tool_use') {
          if (m.role !== 'assistant' || !wbMessagesObject(p.input)) wbInvalidContent('Invalid tool_use')
          add(p.id, p.name)
        }
        if (p?.type === 'tool_result') {
          if (m.role !== 'user') wbInvalidContent('Invalid tool_result')
          complete(p.tool_use_id)
          images = wbCheckImages(p.content, true) || images
        }
      }
      if (m.role === 'user' && pending.size) wbInvalidContent('Missing tool results')
      continue
    }
    if (m.role === 'tool') complete(m.tool_call_id, m.name)
    else if (pending.size) wbInvalidContent('Missing tool results')
    if (m.tool_calls != null) {
      if (m.role !== 'assistant' || !Array.isArray(m.tool_calls)) wbInvalidContent('Invalid tool_calls')
      for (const call of m.tool_calls) {
        if (wbMessagesObject(call?.function?.arguments)) call.function.arguments = JSON.stringify(call.function.arguments)
        if (call?.type !== 'function' || !wbFunctionArgs(call.function?.arguments)) wbInvalidContent('Invalid function arguments')
        add(call.id, call.function.name)
      }
    }
  }
  if (pending.size) wbInvalidContent('Missing tool results')
  return { images, tools: !!declared.size && (messagesApi ? choice?.type : choice) !== 'none' }
}

// WorkBuddy2API Hub v2.8.9–v2.9.5 (MIT, see THIRD_PARTY_NOTICES.md).
// Only announce a call after both its ID and its declared name are known.
function wbReplyTools(chat, names, messageId, includeUsage) {
  const choice = chat.tool_choice
  const named = choice?.function?.name
  return {
    names, single: chat.parallel_tool_calls === false, messageId, includeUsage,
    selected: named && chat.tools.find(t => t.function.name === named)?.function,
    hideReasoning: chat.reasoning_effort === 'none' || chat.reasoning?.effort === 'none' || chat.enable_thinking === false || chat.thinking?.type === 'disabled',
    required: choice === 'required' || !!named,
    allowed: new Set(choice === 'none' ? [] : named ? [named] : (chat.tools || []).map(t => t.function.name)),
    ids: new Map(chat.messages.flatMap(m => (m.tool_calls || []).map(call => [call.id, -1]))),
    calls: new Map(), announced: new Set(), bytes: 0,
  }
}

function wbReplyToolChunk(tools, call) {
  const fn = call?.id && call.function === undefined ? {} : call?.function
  const known = tools.ids.get(call?.id)
  let index = call?.index ?? known
  if (index == null) {
    // An ID-less continuation belongs to the preceding call, even at index 1.
    if (call?.id == null || !tools.calls.get(tools.last)?.id) index = tools.last ?? 0
    else {
      index = tools.calls.size
      while (tools.calls.has(index)) index++
    }
  }
  if (!Number.isSafeInteger(index) || index < 0 || index >= 4096 || (call?.type != null && call.type !== 'function') ||
      !wbMessagesObject(fn) || (fn.name != null && typeof fn.name !== 'string') ||
      (fn.arguments !== undefined && typeof fn.arguments !== 'string')) throw wbErr('WorkBuddy 工具调用格式无效')
  if (tools.single && tools.calls.size && !tools.calls.has(index)) throw wbErr('WorkBuddy 返回了并行工具调用')
  const held = tools.calls.get(index) || { id: '', type: 'function', function: { name: '', arguments: '' } }
  if (call.id != null) {
    if (!wbCredential(call.id) || (known != null && known !== index) || (held.id && held.id !== call.id)) throw wbErr('WorkBuddy 工具调用标识无效')
    held.id = call.id
    tools.ids.set(call.id, index)
  }
  const announced = tools.announced.has(index)
  if (fn.name && announced) {
    if (!tools.legacy || (tools.names.get(fn.name) || fn.name) !== held.function.name) throw wbErr('WorkBuddy 工具名冲突')
  } else if (fn.name) {
    held.function.name += fn.name
    if (held.function.name.length > 64) throw wbErr('WorkBuddy 工具名无效')
  }
  if (fn.arguments) {
    tools.bytes += wbForwardBytes(fn.arguments)
    if (tools.bytes > WB_FORWARD_MAX_UPSTREAM) throw wbErr('WorkBuddy 工具参数过大')
    held.function.arguments += fn.arguments
  }
  tools.last = index
  tools.calls.set(index, held)
  if (announced) return { index, id: call.id, type: call.type, function: { arguments: fn.arguments } }
  if (!held.id || !tools.allowed.has(held.function.name)) return null
  // A prefix can itself be another declared tool. Wait for the first argument.
  if (!held.function.arguments && [...tools.allowed].some(name => name !== held.function.name && name.startsWith(held.function.name))) return null
  tools.announced.add(index)
  held.function.name = tools.names.get(held.function.name) || held.function.name
  return { index, id: held.id, type: 'function', function: { name: held.function.name, arguments: held.function.arguments || fn.arguments } }
}

function wbReplyToolDeltas(tools, delta) {
  if (delta.tool_calls != null && !Array.isArray(delta.tool_calls)) throw wbErr('WorkBuddy 工具调用格式无效')
  const legacy = delta.function_call
  delete delta.function_call
  if (legacy != null && !wbMessagesObject(legacy)) throw wbErr('WorkBuddy 工具调用格式无效')
  if (legacy && (legacy.name || legacy.arguments)) {
    if (delta.tool_calls?.length || (tools.calls.size && !tools.legacy)) throw wbErr('WorkBuddy 工具调用冲突')
    tools.legacy = true
    delta.tool_calls = [{ index: 0, id: 'call_' + tools.messageId, type: 'function', function: legacy }]
  } else if (tools.legacy && delta.tool_calls?.length) throw wbErr('WorkBuddy 工具调用冲突')
  if (delta.tool_calls?.length) delta.tool_calls = delta.tool_calls.map(call => wbReplyToolChunk(tools, call)).filter(Boolean)
  if (!delta.tool_calls?.length) delete delta.tool_calls
}

function wbCompleteToolCalls(tools) {
  if (tools.required && !tools.calls.size) throw wbErr('WorkBuddy 未返回指定的工具调用')
  if (tools.announced.size !== tools.calls.size) throw wbErr('WorkBuddy 工具标识不完整或工具未声明')
  for (const call of tools.calls.values()) {
    if (!wbFunctionArgs(call.function.arguments)) throw wbErr('WorkBuddy 工具调用不完整或参数无效')
  }
}

// Only a whole DSML envelope for a function explicitly chosen by the caller
// can supply data. Never infer a tool from prose, XML examples or commands.
function wbDsmlCall(tools, content) {
  const fn = tools.selected
  if (!fn || !/^\s*<\s*[|｜]+\s*DSML\s*[|｜]+\s*calls>/.test(content)) return null
  const unsafe = /bash|shell|terminal|exec|command|script|python|local|mcp|kettu|file|process|computer|(?:^|[._-])(?:run|cmd|code|eval|read|write|edit|glob|grep)(?:[._-]|$)/i
  if (unsafe.test(fn.name) || tools.names.has(fn.name)) return null
  // Normalize bars in tags only. Parameter text can itself contain bars.
  const text = content.trim().replace(/<(\/?)\s*[|｜]+\s*DSML\s*[|｜]+\s*/g, '<$1DSML ')
  const open = /^<DSML calls>\s*<DSML invoke\s+name=(["'])([\w-]+)\1>\s*/.exec(text)
  if (!open || open[2] !== fn.name) return null
  const args = Object.create(null), schema = fn.parameters
  const param = /<DSML parameter\s+name=(["'])([\w.-]+)\1(?:\s+string=(["'])(true|false)\3)?>([^<]*)<\/DSML parameter>\s*/y
  let offset = open[0].length
  for (;;) {
    param.lastIndex = offset
    const found = param.exec(text)
    if (!found) break
    offset = param.lastIndex
    const key = found[2]
    if (unsafe.test(key) || key in Object.prototype || key in args || !Object.prototype.hasOwnProperty.call(schema.properties || {}, key)) return null
    const raw = found[5].replace(/&(lt|gt|quot|apos|amp);/g, (_, entity) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' })[entity])
    const parsed = found[4] === 'false' ? wbJsonParse(raw) : { ok: true, value: raw }
    if (!parsed.ok) return null
    const rule = schema.properties[key], value = parsed.value, kind = wbValueType(value)
    const types = Array.isArray(rule?.type) ? rule.type : [rule?.type]
    if ((!types.includes(kind) && !(kind === 'integer' && types.includes('number'))) ||
        (typeof value === 'number' && !Number.isFinite(value)) || (rule.enum && !rule.enum.includes(value))) return null
    args[key] = value
  }
  if (!/^<\/DSML invoke>\s*<\/DSML calls>$/.test(text.slice(offset)) || schema.required?.some(k => !(k in args))) return null
  return { index: 0, id: 'call_' + tools.messageId, type: 'function', function: { name: fn.name, arguments: JSON.stringify(args) } }
}

// Discard private inline thinking even when a tag crosses deltas. Do not
// synthesize reasoning fields or treat its contents as candidate tool calls.
function wbVisibleText(state, piece, finish) {
  const text = (state.tag || '') + piece
  const tags = /<(\/?)(?:think|thinking)>/gi
  let from = 0, result = '', match
  while ((match = tags.exec(text))) {
    if (!state.hidden) result += text.slice(from, match.index)
    state.hidden = Math.max(0, (state.hidden || 0) + (match[1] ? -1 : 1))
    from = tags.lastIndex
  }
  const cut = text.lastIndexOf('<')
  const possible = !finish && cut >= from && text.length - cut < 11 && text.slice(cut).toLowerCase()
  state.tag = possible && ['<think>', '<thinking>', '</think>', '</thinking>'].some(t => t.startsWith(possible)) ? text.slice(cut) : ''
  if (!state.hidden) result += text.slice(from, text.length - state.tag.length)
  else if (finish) throw wbErr('WorkBuddy 回答未完成')
  return result
}

function wbReplyContent(state, delta, finish) {
  const tools = state.tools
  const reason = delta.reasoning_content || delta.reasoning
  if (!state.text && typeof reason === 'string') {
    state.echo = (state.echo || '') + reason
    if (state.echo.length > WB_FORWARD_MAX_UPSTREAM) throw wbErr('WorkBuddy 的回答过大')
  }
  if (tools.hideReasoning || typeof delta.reasoning_content !== 'string') delete delta.reasoning_content
  delete delta.reasoning
  if (!delta.content && !finish && !delta.tool_calls?.length && !delta.function_call) return
  let text = wbVisibleText(state, delta.content || '', finish)
  if (state.hidden && (delta.tool_calls?.length || delta.function_call)) throw wbErr('WorkBuddy 工具调用位置无效')
  if (state.echo) {
    const echo = state.echo.trim()
    text = (state.prefix || '') + text
    if (text.length > WB_FORWARD_MAX_UPSTREAM) throw wbErr('WorkBuddy 的回答过大')
    const start = text.trimStart()
    if (echo.length >= 16 && !finish && echo.startsWith(start)) {
      state.prefix = text
      delete delta.content
      return
    }
    if (echo.length >= 16 && start.startsWith(echo)) text = start.slice(echo.length).trimStart()
    state.echo = state.prefix = ''
  }
  if (tools.selected && !tools.calls.size && !state.text && (state.printed || /^\s*</.test(text))) {
    text = (state.printed || '') + text
    if (text.length > 1024 * 1024) throw wbErr('WorkBuddy 工具响应过大')
    if (!delta.tool_calls?.length && !delta.function_call) {
      if (!finish) { state.printed = text; delete delta.content; return }
      const call = (finish === 'stop' || finish === 'tool_calls') && wbDsmlCall(tools, text)
      if (call) { delta.tool_calls = [call]; text = '' }
    }
    state.printed = ''
  }
  if (text) delta.content = text
  else if (delta.content) delete delta.content
}
