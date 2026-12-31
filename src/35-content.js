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
  if (body.parallel_tool_calls != null && typeof body.parallel_tool_calls !== 'boolean') wbInvalidContent('Invalid parallel_tool_calls')
  if (body.conversation_id != null && (typeof body.conversation_id !== 'string' || !body.conversation_id.trim())) wbInvalidContent('Invalid conversation_id')
  const declared = new Set(), pending = new Map(), seen = new Set()
  if (body.tools != null && !Array.isArray(body.tools)) wbInvalidContent('tools must be an array')
  for (const tool of body.tools || []) {
    const name = messagesApi ? tool?.name : tool?.type === 'function' && tool.function?.name
    if (typeof name !== 'string' || !name.trim() || declared.has(name)) wbInvalidContent('Invalid or duplicate function name')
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
        if (call?.type !== 'function' || !wbFunctionArgs(call.function?.arguments)) wbInvalidContent('Invalid function arguments')
        add(call.id, call.function.name)
      }
    }
  }
  if (pending.size) wbInvalidContent('Missing tool results')
  return { images, tools: !!declared.size && (messagesApi ? choice?.type : choice) !== 'none' }
}

// Reassemble by index and validate before publishing a completed call. Each
// response has a private mapping from upstream-safe names to caller names.
function wbReplyTools(chat, names) {
  const choice = chat.tool_choice
  const named = choice?.function?.name
  return {
    names, single: chat.parallel_tool_calls === false,
    required: choice === 'required' || !!named,
    allowed: new Set(choice === 'none' ? [] : named ? [named] : (chat.tools || []).map(t => t.function.name)),
    ids: new Set(chat.messages.flatMap(m => (m.tool_calls || []).map(call => call.id))),
    calls: new Map(), bytes: 0,
  }
}

function wbReplyToolChunk(tools, call, position) {
  const index = call?.index ?? position
  const fn = call?.function
  if (!Number.isSafeInteger(index) || index < 0 || index >= 4096 || (call?.type && call.type !== 'function') ||
      (tools.single && index > 0) || !fn || (fn.name != null && typeof fn.name !== 'string') ||
      (fn.arguments != null && typeof fn.arguments !== 'string')) throw wbErr('WorkBuddy 工具调用格式无效')
  const held = tools.calls.get(index) || { id: '', type: 'function', function: { name: '', arguments: '' } }
  if (call.id != null && held.id !== call.id) {
    if (held.id || !wbCredential(call.id) || tools.ids.has(call.id)) throw wbErr('WorkBuddy 工具调用标识无效')
    held.id = call.id
    tools.ids.add(call.id)
  }
  if (fn.name) {
    if (held.function.name || !tools.allowed.has(fn.name)) throw wbErr('WorkBuddy 返回了未声明的工具调用')
    held.function.name = tools.names.get(fn.name) || fn.name
    fn.name = held.function.name
  }
  if (fn.arguments) {
    tools.bytes += wbForwardBytes(fn.arguments)
    if (tools.bytes > WB_FORWARD_MAX_UPSTREAM) throw wbErr('WorkBuddy 工具参数过大')
    held.function.arguments += fn.arguments
  }
  tools.calls.set(index, held)
}

function wbCompleteToolCalls(tools) {
  if (tools.required && !tools.calls.size) throw wbErr('WorkBuddy 未返回指定的工具调用')
  for (let i = 0; i < tools.calls.size; i++) {
    const call = tools.calls.get(i)
    if (!call?.id || !call.function.name || !wbFunctionArgs(call.function.arguments)) throw wbErr('WorkBuddy 工具调用不完整或参数无效')
  }
}
