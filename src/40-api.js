// Display metadata from the verified CLI model catalogue.
'use strict'

function wbCreditsRate(credits) {
  const s = String(credits === undefined || credits === null ? '' : credits)
    .trim()
    .toLowerCase()
    .replace(/\s+credits?$/, '')
    .replace(/^x+|x+$/g, '')
  if (s === '') return null
  const n = Number(s)
  return Number.isFinite(n) && n >= 0 ? n : null
}

/** Developer key of a model, from its id or display name. */
function wbDevOf(id, name) {
  const s = (String(id || '') + ' ' + String(name || '')).toLowerCase()
  if (/deepseek/.test(s)) return 'deepseek'
  if (/qwen/.test(s)) return 'qwen'
  if (/kimi|moonshot/.test(s)) return 'moonshot'
  if (/\bglm|zhipu|chatglm/.test(s)) return 'zhipu'
  if (/minimax/.test(s)) return 'minimax'
  if (/mimo|xiaomi/.test(s)) return 'xiaomi'
  if (/\bstep[- .]?\d|stepfun/.test(s)) return 'stepfun'
  if (/^gpt|openai|\bo[134]\b/.test(s)) return 'openai'
  if (/gemini/.test(s)) return 'google'
  if (/grok/.test(s)) return 'xai'
  if (/claude/.test(s)) return 'anthropic'
  return 'other'
}

function wbNormKey(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
}

/** Friendly display title: "DeepSeek-V4.1-Flash" → "DeepSeek V4.1 Flash", "GLM-5.4" stays. */
function wbPrettyModelName(name, id) {
  let s = String(name || id || '')
  if (/^deepseek/i.test(s) || /^kimi/i.test(s) || /^qwen/i.test(s) || /^step[- ]/i.test(s)) s = s.replace(/-/g, ' ')
  else if (/^space[- ]?bunny$/i.test(s)) s = 'Space Bunny'
  return s.replace(/\s+/g, ' ').trim()
}

function wbHhmm(raw) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(raw || '').trim())
  if (!m) return ''
  const h = Number(m[1])
  const mi = Number(m[2])
  return h <= 23 && mi <= 59 ? wbPad2(h) + ':' + wbPad2(mi) : ''
}

function wbMinutesOf(clock) {
  const m = /^(\d{2}):(\d{2})$/.exec(String(clock || ''))
  return m ? Number(m[1]) * 60 + Number(m[2]) : -1
}

function wbPromoHours(daily) {
  const parts = []
  for (const range of Array.isArray(daily) ? daily : []) {
    if (!range) continue
    const start = wbHhmm(range.start)
    const end = wbHhmm(range.end)
    if (start && end) parts.push(start + '–' + end)
  }
  return parts.join('、')
}

/** True when a promotion schedule (dated range + Beijing daily windows) covers `now`. */
function wbPromoScheduleLive(schedule, now) {
  const at = now === undefined ? Date.now() : now
  const sched = schedule && typeof schedule === 'object' ? schedule : {}
  const from = sched.validFrom ? Date.parse(sched.validFrom) : NaN
  const until = sched.validUntil ? Date.parse(sched.validUntil) : NaN
  if (Number.isFinite(from) && at < from) return false
  if (Number.isFinite(until) && at >= until) return false
  const daily = Array.isArray(sched.daily) ? sched.daily : []
  if (!daily.length) return true
  const d = new Date(at + WB_BJ_MS)
  const clock = d.getUTCHours() * 60 + d.getUTCMinutes()
  for (const range of daily) {
    if (!range) continue
    const start = wbMinutesOf(wbHhmm(range.start))
    const end = wbMinutesOf(wbHhmm(range.end))
    if (start < 0 || end < 0) continue
    if (start <= end ? clock >= start && clock <= end : clock >= start || clock <= end) return true
  }
  return false
}

/** The promotion in effect at `now` that really discounts (not a badge-only reminder). */
function wbLivePromoOf(promos, now) {
  let best = null
  for (const p of Array.isArray(promos) ? promos : []) {
    if (!wbPromoScheduleLive(p.schedule, now)) continue
    const told = p.factor === null && p.discounted === null ? /(\d+(?:\.\d+)?)\s*折/.exec(p.note || '') : null
    const noteFactor = told ? Math.min(1, Math.max(0, Number(told[1]) / 10)) : null
    const free = p.factor === 0 || p.discounted === 0
    const discounting = p.factor !== null || p.discounted !== null || noteFactor !== null
    if (!discounting) continue
    const entry = {
      label: p.label || '',
      labelEn: p.labelEn || '',
      note: p.note || '',
      noteEn: p.noteEn || '',
      free: free,
      factor: p.factor !== null ? p.factor : noteFactor,
      hours: wbPromoHours(p.schedule && p.schedule.daily),
      until: p.schedule && p.schedule.validUntil ? Date.parse(p.schedule.validUntil) || 0 : 0,
    }
    const better =
      !best ||
      (entry.free && !best.free) ||
      (entry.factor !== null && best.factor === null)
    if (better) best = entry
  }
  return best
}

function wbCatalogRow(raw) {
  const id = String(raw.id || '')
  const name = String(raw.name || id)
  const row = {
    id: id,
    name: name,
    title: wbPrettyModelName(name, id),
    sub: '',
    dev: wbDevOf(id, name),
    rate: typeof raw.rate === 'number' && Number.isFinite(raw.rate) ? raw.rate : null,
    contextWindow: Number(raw.contextWindow) || 0,
    desc: raw.desc ? String(raw.desc).slice(0, 280) : '',
    isNew: !!raw.isNew,
    promos: Array.isArray(raw.promos) ? raw.promos : [],
  }
  if (Number(raw.maxOutputTokens) > 0) row.maxOutputTokens = Number(raw.maxOutputTokens)
  if (raw.reasoning) row.reasoning = true
  if (Array.isArray(raw.efforts) && raw.efforts.length) row.efforts = raw.efforts.slice(0, 12)
  if (typeof raw.defaultEffort === 'string' && raw.defaultEffort) row.defaultEffort = raw.defaultEffort
  if (raw.images === true) row.images = true
  if (raw.custom === true) row.custom = true
  return row
}

/** Tidy display titles: duplicate names get "(SUFFIX)" and opaque names carry their id. */
function wbFinishCatalog(rows) {
  const byTitle = {}
  for (const row of rows) {
    const key = row.title.toLowerCase()
    if (!byTitle[key]) byTitle[key] = []
    byTitle[key].push(row)
  }
  const suffixed = []
  for (const key of Object.keys(byTitle)) {
    const group = byTitle[key]
    if (group.length < 2) continue
    let base = null
    for (const row of group) {
      if (group.every((other) => other === row || other.id.indexOf(row.id + '-') === 0)) {
        base = row
        break
      }
    }
    if (!base) base = group[0]
    for (const row of group) {
      if (row === base) continue
      if (row.id.indexOf(base.id + '-') === 0) {
        row.title = base.title + ' (' + row.id.slice(base.id.length + 1).replace(/[-_]+/g, ' ').toUpperCase() + ')'
        row.sub = ''
        suffixed.push(row.id)
      }
    }
  }
  for (const row of rows) {
    if (suffixed.indexOf(row.id) >= 0) continue
    // "Hy4" / hy4std, "极致" / deep-model, "Kimi K3" / kimi-k3-1: show the id when the title does not name it.
    if (wbNormKey(row.title).indexOf(wbNormKey(row.id)) < 0) row.sub = row.id
  }
  return rows
}

/** Panel view of one catalogue row at `now`: live 新 / 限时 / 免费 badges and the tooltip note. */
function wbModelOption(row, now) {
  if (!row || typeof row !== 'object') return null
  const promo = wbLivePromoOf(row.promos, now)
  const rate = typeof row.rate === 'number' ? row.rate : null
  const free = rate === 0 || !!(promo && promo.free)
  const tags = []
  if (row.isNew) tags.push('new')
  if (promo && !free) tags.push('promo')
  return {
    id: row.id,
    name: row.name || row.id,
    title: row.title || row.name || row.id,
    sub: row.sub || '',
    dev: row.dev || wbDevOf(row.id, row.name),
    rate: rate,
    free: free,
    contextWindow: Number(row.contextWindow) || 0,
    desc: row.desc || '',
    isNew: !!row.isNew,
    tags: tags,
    promo: promo ? { label: promo.label, note: promo.note, hours: promo.hours, free: promo.free, factor: promo.factor } : null,
    promoNote: promo ? [promo.label, promo.note].filter(Boolean).join('：') + (promo.hours ? '（' + promo.hours + '）' : '') : '',
    ...(Array.isArray(row.efforts) && row.efforts.length ? { efforts: row.efforts, defaultEffort: row.defaultEffort || '' } : {}),
    ...(row.images ? { images: true } : {}),
    ...(row.custom ? { custom: true } : {}),
  }
}

// The id/name/context shape Kettu's provider `models` field takes.
function wbProviderModelOf(row) {
  const out = { id: row.id, name: row.name || row.id }
  if (row.contextWindow > 0) out.contextWindow = row.contextWindow
  if (row.maxOutputTokens > 0) out.maxOutputTokens = row.maxOutputTokens
  if (row.reasoning) out.reasoning = true
  return out
}
