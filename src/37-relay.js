// Anthropic Messages ↔ the same validated local CodeBuddy turn as Chat and Responses.
'use strict'

function wbMessagesToChat(body) {
  const invalid = () => { throw wbCliError('invalid') }
  if (!wbCliOnlyKeys(body, ['model', 'messages', 'system', 'max_tokens', 'stream', 'tools', 'tool_choice',
    'temperature', 'top_p', 'metadata', 'conversation_id']) ||
    (body.metadata != null && (!wbCliOnlyKeys(body.metadata, ['user_id']) || typeof body.metadata.user_id !== 'string'))) throw wbCliError('options')
  if (!Array.isArray(body.messages) || !body.messages.length) invalid()
  const messages = []
  const chat = { model: body.model, messages, max_tokens: body.max_tokens, stream: body.stream ?? false,
    temperature: body.temperature, top_p: body.top_p, conversation_id: body.conversation_id }
  const part = (block, allowImage) => {
    if (block?.type === 'text' && wbCliOnlyKeys(block, ['type', 'text']) && typeof block.text === 'string') return block
    if (block?.type !== 'image' || !allowImage) invalid()
    const source = block.source
    if (!wbCliOnlyKeys(block, ['type', 'source']) || !wbCliOnlyKeys(source, ['type', 'media_type', 'data']) ||
        source.type !== 'base64' || typeof source.data !== 'string' || !/^image\/(?:png|jpe?g|gif|webp)$/i.test(source.media_type)) throw wbCliError('image')
    return { type: 'image_url', image_url: { url: 'data:' + source.media_type + ';base64,' + source.data } }
  }
  const parts = value => {
    if (typeof value === 'string') return [{ type: 'text', text: value }]
    if (Array.isArray(value) && value.length) return value
    invalid()
  }
  if (body.system != null) messages.push({ role: 'system', content: parts(body.system).map(b => part(b, false)) })
  for (const m of body.messages) {
    if (!wbCliOnlyKeys(m, ['role', 'content']) || !['user', 'assistant'].includes(m.role)) invalid()
    const content = [], calls = []
    for (const b of parts(m.content)) {
      if (m.role === 'assistant' && b?.type === 'tool_use') {
        if (!wbCliOnlyKeys(b, ['type', 'id', 'name', 'input']) || !wbCliObject(b.input)) invalid()
        calls.push({ type: 'function', id: b.id, function: { name: b.name, arguments: JSON.stringify(b.input) } })
      } else if (m.role === 'user' && b?.type === 'tool_result') {
        if (content.length || !wbCliOnlyKeys(b, ['type', 'tool_use_id', 'content', 'is_error']) ||
            (b.is_error != null && typeof b.is_error !== 'boolean')) invalid()
        const result = parts(b.content).map(v => part(v, true))
        if (b.is_error) result.unshift({ type: 'text', text: '[Tool error] ' })
        messages.push({ role: 'tool', tool_call_id: b.tool_use_id, content: result })
      } else content.push(part(b, m.role === 'user'))
    }
    if (content.length || calls.length) messages.push({ role: m.role, content: content.length ? content : null,
      ...(calls.length ? { tool_calls: calls } : {}) })
  }
  if (body.tools != null) {
    if (!Array.isArray(body.tools)) throw wbCliError('tools')
    chat.tools = body.tools.map(t => {
      if (!wbCliOnlyKeys(t, ['name', 'description', 'input_schema', 'strict', 'type']) ||
          (t.type != null && t.type !== 'custom') || !wbCliObject(t.input_schema)) throw wbCliError('tools')
      return { type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema, strict: t.strict } }
    })
  }
  const choice = body.tool_choice
  if (choice != null) {
    if (!wbCliOnlyKeys(choice, ['type', 'name', 'disable_parallel_tool_use']) || !['auto', 'none', 'any', 'tool'].includes(choice.type) ||
        (choice.type !== 'tool' && choice.name != null) || (choice.disable_parallel_tool_use != null && typeof choice.disable_parallel_tool_use !== 'boolean')) throw wbCliError('tools')
    chat.tool_choice = choice.type === 'tool' ? { type: 'function', function: { name: choice.name } } : choice.type === 'any' ? 'required' : choice.type
    chat.parallel_tool_calls = !choice.disable_parallel_tool_use
  }
  return chat
}

function wbMessagesError(status, message) {
  const type = ({ 400: 'invalid_request_error', 401: 'authentication_error', 403: 'permission_error', 404: 'not_found_error',
    413: 'request_too_large', 429: 'rate_limit_error', 503: 'overloaded_error' })[status] || 'api_error'
  return { type: 'error', error: { type, message } }
}

function wbMessagesOutput(model, messageId, streaming) {
  const msg = { id: 'msg_' + messageId, type: 'message', role: 'assistant', model, content: [], stop_reason: null,
    stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 } }
  const event = (type, fields) => streaming ? 'event: ' + type + '\ndata: ' + JSON.stringify({ type, ...fields }) + '\n\n' : ''
  let started = false, index = -1, finish, fragments
  const stop = () => {
    if (index < 0) return ''
    if (fragments) {
      const args = wbJsonParse(fragments.join(''))
      if (!args.ok || !wbCliObject(args.value)) throw wbCliError('arguments')
      msg.content[index].input = args.value
      fragments = null
    }
    return event('content_block_stop', { index })
  }
  const start = block => {
    let frames = stop()
    if (!started) frames += event('message_start', { message: msg })
    started = true
    index = msg.content.push(block) - 1
    return frames + event('content_block_start', { index, content_block: block })
  }
  const chunk = packet => {
    let frames = ''
    for (const c of packet.choices || []) {
      if (c.finish_reason) finish = c.finish_reason
      const delta = c.delta || {}
      if (delta.content) {
        if (index < 0) frames += start({ type: 'text', text: '' })
        msg.content[index].text += delta.content
        frames += event('content_block_delta', { index, delta: { type: 'text_delta', text: delta.content } })
      }
      for (const call of delta.tool_calls || []) {
        if (call.id) {
          frames += start({ type: 'tool_use', id: call.id, name: call.function.name, input: {} })
          fragments = []
        }
        if (!fragments) throw wbCliError('protocol')
        fragments.push(call.function.arguments)
        frames += event('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: call.function.arguments } })
      }
    }
    return frames
  }
  const end = (usage, created) => {
    if (!started || !finish) throw wbCliError('incomplete')
    const frames = stop()
    msg.stop_reason = ({ tool_calls: 'tool_use', stop: 'end_turn', length: 'max_tokens', content_filter: 'refusal' })[finish]
    if (!msg.stop_reason) throw wbCliError('protocol')
    if (usage) {
      // CLI reports total input. Messages reports cache reads and writes separately.
      const cached = Math.min(usage.cached_tokens || 0, usage.prompt_tokens)
      const made = Number.isSafeInteger(created) && created > 0 ? Math.min(created, usage.prompt_tokens - cached) : 0
      msg.usage = { input_tokens: usage.prompt_tokens - cached - made, cache_read_input_tokens: cached,
        cache_creation_input_tokens: made, output_tokens: usage.completion_tokens }
    }
    return streaming ? frames + event('message_delta', { delta: { stop_reason: msg.stop_reason, stop_sequence: null }, usage: msg.usage }) +
      event('message_stop', {}) : JSON.stringify(msg)
  }
  return { chunk, end, error: (message, status) => event('error', wbMessagesError(status, message)) }
}
