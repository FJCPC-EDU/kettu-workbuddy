// OpenAI Responses ↔ Chat Completions. The local relay translates tool calls; it never executes them.
'use strict'

function wbResponsesToChat(body) {
  const invalid = (message) => { throw wbErr(message, { status: 400 }) }
  if (!body || typeof body.model !== 'string' || !body.model.trim()) invalid('model is required')
  if (body.previous_response_id != null || body.conversation != null) invalid('Send complete Responses history in input')
  if (!wbCliOnlyKeys(body, ['model', 'instructions', 'input', 'tools', 'tool_choice', 'parallel_tool_calls', 'stream',
    'max_output_tokens', 'temperature', 'top_p', 'reasoning', 'conversation_id', 'text', 'store', 'user', 'previous_response_id', 'conversation']) ||
    (body.store != null && body.store !== false) || (body.text != null && (!wbCliOnlyKeys(body.text, ['format']) ||
      (body.text.format != null && (!wbCliOnlyKeys(body.text.format, ['type']) || body.text.format.type !== 'text'))))) throw wbCliError('options')
  if (body.stream !== undefined && typeof body.stream !== 'boolean') invalid('stream must be a boolean')
  const messages = [], seen = new Set(), pending = new Set()
  let calls = null
  if (body.instructions !== undefined && body.instructions !== null) {
    if (typeof body.instructions !== 'string') invalid('instructions must be text')
    if (body.instructions.trim()) messages.push({ role: 'system', content: body.instructions })
  }
  const input = typeof body.input === 'string' ? [body.input] : body.input
  if (!Array.isArray(input) || !input.length) invalid('input must be text or a non-empty array')
  for (const raw of input) {
    const item = typeof raw === 'string' ? { type: 'message', role: 'user', content: raw } : raw
    if (!item || typeof item !== 'object') invalid('Invalid input item')
    const type = item.type || (item.role ? 'message' : '')
    if (type === 'function_call') {
      if (!wbCliOnlyKeys(item, ['type', 'id', 'status', 'call_id', 'name', 'arguments'])) throw wbCliError('options')
      if (typeof item.call_id !== 'string' || !item.call_id || seen.has(item.call_id) || typeof item.name !== 'string' || !item.name || typeof item.arguments !== 'string') invalid('Invalid or duplicate function_call')
      if (!calls) {
        if (pending.size) invalid('Provide results for earlier function calls first')
        const last = messages[messages.length - 1]
        if (last && last.role === 'assistant') calls = last.tool_calls = []
        else { calls = []; messages.push({ role: 'assistant', content: null, tool_calls: calls }) }
      }
      seen.add(item.call_id)
      pending.add(item.call_id)
      calls.push({ id: item.call_id, type: 'function', function: { name: item.name, arguments: item.arguments } })
      continue
    }
    if (type === 'function_call_output') {
      calls = null
      if (!wbCliOnlyKeys(item, ['type', 'id', 'status', 'call_id', 'output']) || !pending.delete(item.call_id)) invalid('function_call_output must match a pending call_id')
      messages.push({ role: 'tool', tool_call_id: item.call_id, content: wbResponsesContent(item.output, true) })
      continue
    }
    if (type !== 'message') invalid('Unsupported Responses input item type')
    if (!['user', 'assistant', 'system', 'developer'].includes(item.role)) invalid('Unsupported message role')
    if (!wbCliOnlyKeys(item, ['type', 'id', 'status', 'role', 'content'])) throw wbCliError('options')
    const role = item.role
    const sameAssistant = calls && role === 'assistant'
    if (pending.size && !sameAssistant) invalid('Provide results for all pending function calls before another message')
    const content = wbResponsesContent(item.content, role === 'user')
    if (sameAssistant) {
      const last = messages[messages.length - 1]
      last.content = (last.content || '') + content
    } else {
      calls = null
      messages.push({ role, content })
    }
  }
  if (pending.size) invalid('Provide function_call_output for every pending call_id')
  const chat = { model: body.model, messages, stream: body.stream === true, max_tokens: body.max_output_tokens,
    temperature: body.temperature, top_p: body.top_p, reasoning: body.reasoning, conversation_id: body.conversation_id, user: body.user }
  if (body.tools !== undefined && body.tools !== null) {
    if (!Array.isArray(body.tools)) invalid('tools must be an array')
    chat.tools = body.tools.map((t) => {
      const fn = t && (t.function || t)
      if (!t || t.type !== 'function' || typeof fn.name !== 'string' || !fn.name) invalid('Only function tools are supported')
      if ((t.function && !wbCliOnlyKeys(t, ['type', 'function'])) || !wbCliOnlyKeys(fn, ['type', 'name', 'description', 'parameters', 'strict'])) throw wbCliError('tools')
      const { name, description, parameters, strict } = fn
      return { type: 'function', function: { name, description, parameters, strict } }
    })
  }
  if (body.tool_choice != null) {
    if (['auto', 'none', 'required'].includes(body.tool_choice)) chat.tool_choice = body.tool_choice
    else if (body.tool_choice.type === 'function' && wbCliOnlyKeys(body.tool_choice, ['type', 'name'])) {
      chat.tool_choice = { type: 'function', function: { name: body.tool_choice.name } }
    }
    else invalid('Unsupported Responses tool_choice')
  }
  if (body.parallel_tool_calls != null) chat.parallel_tool_calls = body.parallel_tool_calls
  return chat
}

function wbResponsesContent(value, allowImages) {
  if (typeof value === 'string') return value
  if (!Array.isArray(value) || !value.length) throw wbCliError('invalid')
  const parts = value.map(p => {
    if (typeof p === 'string') return { type: 'text', text: p }
    if (wbCliOnlyKeys(p, ['type', 'text', 'annotations']) && ['input_text', 'output_text', 'text'].includes(p.type) &&
        typeof p.text === 'string' && (p.annotations == null || (Array.isArray(p.annotations) && !p.annotations.length))) return { type: 'text', text: p.text }
    if (allowImages && wbCliOnlyKeys(p, ['type', 'image_url', 'detail']) && ['input_image', 'image_url'].includes(p.type)) {
      const image = typeof p.image_url === 'string' ? { url: p.image_url, detail: p.detail } : p.image_url
      if (p.detail != null && typeof p.image_url !== 'string') throw wbCliError('image')
      return { type: 'image_url', image_url: image }
    }
    throw wbCliError('invalid')
  })
  return parts.every(p => p.type === 'text') ? parts.map(p => p.text).join('') : parts
}

function wbResponsesFrame(type, fields) {
  return 'event: ' + type + '\ndata: ' + JSON.stringify(Object.assign({ type }, fields)) + '\n\n'
}

function wbResponsesOutput(model, messageId, streaming, names) {
  const root = 'resp_' + messageId
  const output = [], tools = new Map()
  const resp = { id: root, object: 'response', created_at: Math.floor(Date.now() / 1000), status: 'in_progress', model, output: [], output_text: '', usage: null, error: null }
  let text, created = false, sequence = 0, finish = ''
  const event = (type, fields) => streaming ? wbResponsesFrame(type, { sequence_number: sequence++, ...fields }) : ''
  const start = () => {
    if (created) return ''
    created = true
    return event('response.created', { response: resp }) + event('response.in_progress', { response: resp })
  }
  const add = (row, prefix) => {
    row.index = output.length
    row.item.id = prefix + messageId + '_' + row.index
    output.push(row)
    return row
  }
  const toolStart = (row) => {
    if (row.started) return ''
    if (!row.item.call_id || !row.name) throw wbErr('Incomplete CodeBuddy function call')
    row.started = true
    // Reserve the index when the item can be announced, not on its first fragment.
    add(row, 'fc_')
    row.item.name = names.get(row.name) || row.name
    return event('response.output_item.added', { output_index: row.index, item: row.item })
  }
  const chunk = (packet) => {
    if (typeof packet.created === 'number' && !created) resp.created_at = packet.created
    let frames = ''
    for (const choice of packet.choices || []) {
      if ((choice.index ?? 0) !== 0) throw wbErr('Multiple Chat choices are not supported by this Responses bridge')
      const delta = choice.delta || choice.message || {}
      if (choice.finish_reason) finish = choice.finish_reason
      if (delta.function_call || delta.refusal || delta.audio || (delta.tool_calls != null && !Array.isArray(delta.tool_calls)) || (delta.content != null && typeof delta.content !== 'string')) throw wbErr('Unsupported CodeBuddy Responses output')
      if (delta.content) {
        frames += start()
        if (!text) {
          text = add({ item: { type: 'message', status: 'in_progress', role: 'assistant', content: [] } }, 'msg_')
          frames += event('response.output_item.added', { output_index: text.index, item: text.item })
          text.item.content.push({ type: 'output_text', text: '', annotations: [] })
          frames += event('response.content_part.added', { item_id: text.item.id, output_index: text.index, content_index: 0, part: text.item.content[0] })
        }
        text.item.content[0].text += delta.content
        frames += event('response.output_text.delta', { item_id: text.item.id, output_index: text.index, content_index: 0, delta: delta.content })
      }
      for (const [position, call] of (delta.tool_calls || []).entries()) {
        const index = call?.index ?? position
        if (!call || !Number.isSafeInteger(index) || index < 0 || (call.type && call.type !== 'function')) throw wbErr('Unsupported CodeBuddy tool call')
        let row = tools.get(index)
        if (!row) {
          row = { name: '', item: { type: 'function_call', status: 'in_progress', arguments: '' } }
          tools.set(index, row)
        }
        if (call.id != null) {
          if (typeof call.id !== 'string' || !call.id || (row.item.call_id && row.item.call_id !== call.id)) throw wbErr('Invalid CodeBuddy call ID')
          row.item.call_id = call.id
        }
        const fn = call.function || {}
        if (fn.name != null) {
          if (typeof fn.name !== 'string' || (row.started && fn.name !== row.name)) throw wbErr('Invalid CodeBuddy function name')
          if (!row.started) row.name += fn.name
        }
        if (fn.arguments != null && typeof fn.arguments !== 'string') throw wbErr('Invalid CodeBuddy function arguments')
        if (fn.arguments != null && (fn.arguments || (row.item.call_id && row.name))) {
          frames += start() + toolStart(row)
          if (fn.arguments) {
            row.item.arguments += fn.arguments
            frames += event('response.function_call_arguments.delta', { item_id: row.item.id, output_index: row.index, delta: fn.arguments })
          }
        }
      }
    }
    return frames
  }
  const end = (usage) => {
    const incomplete = finish === 'length' || finish === 'content_filter'
    if (!output.length && !tools.size && !incomplete) throw wbErr('CodeBuddy returned no supported Responses output')
    if (new Set([...tools.values()].map((row) => row.item.call_id)).size !== tools.size) throw wbErr('Duplicate CodeBuddy function call ID')
    let frames = start()
    for (const row of tools.values()) frames += toolStart(row)
    for (const row of output) {
      const item = row.item
      if (item.type === 'function_call') {
        frames += event('response.function_call_arguments.done', { item_id: item.id, output_index: row.index, name: item.name, arguments: item.arguments })
      } else {
        const part = item.content[0]
        frames += event('response.output_text.done', { item_id: item.id, output_index: row.index, content_index: 0, text: part.text })
        frames += event('response.content_part.done', { item_id: item.id, output_index: row.index, content_index: 0, part })
        resp.output_text = part.text
      }
      item.status = incomplete ? 'incomplete' : 'completed'
      frames += event('response.output_item.done', { output_index: row.index, item })
    }
    const input = usage?.prompt_tokens || 0, out = usage?.completion_tokens || 0
    Object.assign(resp, { status: incomplete ? 'incomplete' : 'completed', output: output.map((row) => row.item), usage: { input_tokens: input, output_tokens: out, total_tokens: usage?.total_tokens ?? input + out } })
    if (usage?.cached_tokens != null) resp.usage.input_tokens_details = { cached_tokens: usage.cached_tokens }
    if (incomplete) resp.incomplete_details = { reason: finish === 'length' ? 'max_output_tokens' : 'content_filter' }
    return streaming ? frames + event(incomplete ? 'response.incomplete' : 'response.completed', { response: resp }) : JSON.stringify(resp)
  }
  return { chunk, end, error: (message) => event('error', { code: 'upstream_error', message, param: null }) }
}
