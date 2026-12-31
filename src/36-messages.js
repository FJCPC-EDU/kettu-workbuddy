// Messages for domestic models served through WorkBuddy Chat Completions.
// Native Messages models use the original endpoint directly in 37-relay.js.
'use strict'

function wbMessagesObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function wbMessagesKeys(value, keys) {
  return wbMessagesObject(value) && Object.keys(value).every(k => keys.includes(k))
}

function wbMessagesToChat(body) {
  const invalid = () => { wbInvalidContent('Invalid Messages history') }
  if (!wbMessagesKeys(body, ['model', 'messages', 'system', 'max_tokens', 'stream', 'tools', 'tool_choice',
    'temperature', 'top_p', 'metadata', 'conversation_id', 'stop_sequences']) ||
    (body.stop_sequences != null && !Array.isArray(body.stop_sequences)) ||
    (body.metadata != null && (!wbMessagesKeys(body.metadata, ['user_id']) || typeof body.metadata.user_id !== 'string'))) wbInvalidContent('Unsupported Messages option')
  if (!Array.isArray(body.messages) || !body.messages.length) invalid()
  const messages = []
  const chat = { model: body.model, messages, max_tokens: body.max_tokens, stream: body.stream ?? false,
    temperature: body.temperature, top_p: body.top_p, conversation_id: body.conversation_id, stop: body.stop_sequences }
  const part = (block, allowImage) => {
    if (block?.type === 'text' && wbMessagesKeys(block, ['type', 'text']) && typeof block.text === 'string') return block
    if (block?.type !== 'image' || !allowImage || block.source?.type !== 'base64') invalid()
    return wbInlineImage(block)
  }
  const parts = value => {
    if (typeof value === 'string') return [{ type: 'text', text: value }]
    if (Array.isArray(value) && value.length) return value
    invalid()
  }
  if (body.system != null) messages.push({ role: 'system', content: parts(body.system).map(b => part(b, false)) })
  for (const m of body.messages) {
    if (!wbMessagesKeys(m, ['role', 'content']) || !['user', 'assistant'].includes(m.role)) invalid()
    const content = [], calls = []
    for (const b of parts(m.content)) {
      if (m.role === 'assistant' && b?.type === 'tool_use') {
        if (!wbMessagesKeys(b, ['type', 'id', 'name', 'input']) || !wbMessagesObject(b.input)) invalid()
        calls.push({ type: 'function', id: b.id, function: { name: b.name, arguments: JSON.stringify(b.input) } })
      } else if (m.role === 'user' && b?.type === 'tool_result') {
        if (content.length || !wbMessagesKeys(b, ['type', 'tool_use_id', 'content', 'is_error']) ||
            (b.is_error != null && typeof b.is_error !== 'boolean')) invalid()
        const empty = b.content == null || (Array.isArray(b.content) && !b.content.length)
        const result = parts(empty ? '' : b.content).map(v => part(v, true))
        if (b.is_error) result.unshift({ type: 'text', text: '[Tool error] ' })
        messages.push({ role: 'tool', tool_call_id: b.tool_use_id, content: result })
      } else content.push(part(b, m.role === 'user'))
    }
    if (content.length || calls.length) messages.push({ role: m.role, content: content.length ? content : null,
      ...(calls.length ? { tool_calls: calls } : {}) })
  }
  if (body.tools != null) {
    if (!Array.isArray(body.tools)) wbInvalidContent('Invalid Messages tools or tool_choice')
    chat.tools = body.tools.map(t => {
      if (!wbMessagesKeys(t, ['name', 'description', 'input_schema', 'strict', 'type']) ||
          (t.type != null && t.type !== 'custom') || !wbMessagesObject(t.input_schema)) wbInvalidContent('Invalid Messages tools or tool_choice')
      return { type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema, strict: t.strict } }
    })
  }
  const choice = body.tool_choice
  if (choice != null) {
    if (!wbMessagesKeys(choice, ['type', 'name', 'disable_parallel_tool_use']) || !['auto', 'none', 'any', 'tool'].includes(choice.type) ||
        (choice.type !== 'tool' && choice.name != null) || (choice.disable_parallel_tool_use != null && typeof choice.disable_parallel_tool_use !== 'boolean')) wbInvalidContent('Invalid Messages tools or tool_choice')
    chat.tool_choice = choice.type === 'tool' ? { type: 'function', function: { name: choice.name } } : choice.type === 'any' ? 'required' : choice.type
    chat.parallel_tool_calls = !choice.disable_parallel_tool_use
  }
  return chat
}

// Chat may interleave fragments from several calls. Use only the validated
// complete calls and emit one contiguous Messages block per tool at the end.
function wbMessagesOutput(model, messageId, streaming, tools) {
  const msg = { id: 'msg_' + messageId, type: 'message', role: 'assistant', model, content: [], stop_reason: null,
    stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 } }
  const event = (type, fields) => streaming ? 'event: ' + type + '\ndata: ' + JSON.stringify({ type, ...fields }) + '\n\n' : ''
  let text, finish
  const chunk = packet => {
    let frames = ''
    for (const choice of packet.choices || []) {
      const delta = choice.delta || choice.message || {}
      if ((choice.index ?? 0) !== 0 || delta.function_call || (delta.content != null && typeof delta.content !== 'string')) {
        throw wbErr('Unsupported Messages output')
      }
      if (choice.finish_reason) finish = choice.finish_reason
      if (!delta.content) continue
      if (!text) {
        frames += event('message_start', { message: msg })
        text = { type: 'text', text: '' }
        msg.content.push(text)
        frames += event('content_block_start', { index: 0, content_block: text })
      }
      text.text += delta.content
      frames += event('content_block_delta', { index: 0, delta: { type: 'text_delta', text: delta.content } })
    }
    return frames
  }
  const end = usage => {
    const reason = ({ tool_calls: 'tool_use', stop: 'end_turn', length: 'max_tokens', content_filter: 'refusal' })[finish]
    if (!reason || (!text && !tools.calls.size && reason === 'end_turn')) throw wbErr('Incomplete Messages output')
    let frames = text ? event('content_block_stop', { index: 0 }) : event('message_start', { message: msg })
    for (const i of [...tools.calls.keys()].sort((a, b) => a - b)) {
      const { id, function: fn } = tools.calls.get(i)
      const index = msg.content.length
      const block = { type: 'tool_use', id, name: fn.name, input: {} }
      frames += event('content_block_start', { index, content_block: block })
      frames += event('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: fn.arguments } })
      frames += event('content_block_stop', { index })
      msg.content.push({ ...block, input: JSON.parse(fn.arguments) })
    }
    msg.stop_reason = reason
    const input = usage?.prompt_tokens || 0
    const cached = Math.min(usage?.cached_tokens || 0, input)
    const created = Math.min(usage?.prompt_cache_write_tokens || 0, input - cached)
    msg.usage = { input_tokens: input - cached - created, cache_read_input_tokens: cached,
      cache_creation_input_tokens: created, output_tokens: usage?.completion_tokens || 0 }
    return streaming ? frames + event('message_delta', { delta: { stop_reason: reason, stop_sequence: null }, usage: msg.usage }) +
      event('message_stop', {}) : JSON.stringify(msg)
  }
  return { chunk, end, error: (message, code) => {
    const body = wbAnthropicError(code === '429' || code === '6004' ? 429 : 502, message, undefined, { code }).body
    return streaming ? 'event: error\ndata: ' + body + '\n\n' : body
  } }
}
