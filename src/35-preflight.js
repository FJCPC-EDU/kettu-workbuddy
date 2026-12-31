// Local WorkBuddy estimates and read-only balance/limit summaries. Based on
// workbuddy2api-hub v2.9.3–v2.9.6, MIT, Copyright (c) 2026. No business calls.
'use strict'

function wbReadRealm(event, pathRealm) {
  const choices = [pathRealm, event.query?.realm, wbRouteHeader(event.headers, 'x-realm')].filter(Boolean)
    .map(s => String(s).trim().toLowerCase())
  if (event.query?.site && WB_SITE_IDS.includes(event.query.site)) choices.push(wbSite(event.query.site).ai ? 'intl' : 'cn')
  if (choices.some(realm => !['cn', 'intl', 'all'].includes(realm) || realm !== choices[0])) throw wbErr('Invalid or conflicting realm', { status: 400 })
  return choices[0]
}

async function wbPreflightScope(requested) {
  if (requested != null && !['all', 'cn', 'intl'].includes(requested)) throw wbErr('realm must be cn, intl or all', { status: 400 })
  const [accounts, prefs] = await Promise.all([wbListAccounts(true), wbLoadPrefs(true)])
  const realm = requested || (wbRouteDefaultSite(accounts, prefs.routing) === 'workbuddy-ai' && accounts.length ? 'intl' : 'cn')
  const selected = accounts.filter(a => wbCanAuthorize(a) && wbRouteAccountEnabled(prefs.routing, a.id) &&
    (realm === 'all' || (realm === 'intl') === wbSite(a.site).ai))
  return { realm, selected, prefs }
}

async function wbBalanceSummary(requested) {
  const { realm, selected } = await wbPreflightScope(requested)
  // Do not initialize, seed, flush or derive the ledger from trimmed live rows.
  const ledger = wbCreditDaily || await wbStoreGet(WB_CREDIT_DAILY_KEY, {}, true)
  let balance = 0, deducted = 0, count = 0, updated = 0
  for (const a of selected) {
    const observation = wbCreditObservation(a)
    const total = a.credits?.total
    if (!observation || !Number.isFinite(total) || total < 0) continue
    const spend = ledger.spend?.['@' + a.id]
    const cost = spend?.at === observation.at && spend.loginAt === observation.loginAt &&
      Number.isFinite(spend.amount) && spend.amount > 0 ? Math.min(total, spend.amount) : 0
    deducted += cost
    balance += total - cost
    count++
    updated = Math.max(updated, observation.at)
  }
  return { realm, unit: 'credit', balance: count ? wbCreditRound(balance) : null,
    accounts_enabled: selected.length, accounts_with_credit_data: count, updated_at: updated ? updated / 1000 : null,
    deducted: wbCreditRound(deducted), cached: true }
}

async function wbModelRemaining(requested, model) {
  const { realm, selected, prefs } = await wbPreflightScope(requested)
  if (model != null && typeof model !== 'string') throw wbErr('model must be a string')
  const filter = (model || '').trim().toLowerCase()
  const now = Date.now()
  const [limits, usage] = await Promise.all([wbStoreGet('routing-state', {}, true), wbQuotaLedger.get()])
  const blocks = wbRouteActiveBlocks(limits, selected, now)
  const totals = new Map(), rows = []
  for (const a of selected) {
    for (const r of wbQuotaModelLimits(a, usage, limits, now, {})) {
      if (!r.model.toLowerCase().includes(filter) || !wbRouteAllowsModel(prefs, a, r.model) ||
          wbScrubText(wbAccessScrub(wbLiveRedact(r.model, selected))) !== r.model) continue
      const site = wbSite(a.site).ai ? 'intl' : 'cn'
      const known = r.quota > 0
      const remaining = known ? Math.max(0, r.quota - r.used) : null
      const cooling = !!(r.blocked || wbAuthPaused(a) || limits.holds?.[a.site] > now ||
        blocks[a.id]?.some(b => !b.model || b.model === r.model))
      const key = site + ':' + r.model
      const line = totals.get(key) || { realm: site, model: r.model, total_remaining: null, budget: r.quota || null,
        pairs: 0, available: 0, cooling: 0, estimated: 0, unknown: 0 }
      line.pairs++
      if (cooling) line.cooling++
      if (known) {
        line.estimated++
        line.total_remaining = (line.total_remaining || 0) + remaining
        if (!cooling && r.used < r.reserveAt && !(a.credits?.total < WB_BALANCE_RESERVE) &&
            (prefs.routing.mode !== 'manual' || prefs.routing.manual[a.site] === a.id)) line.available++
      } else line.unknown++
      totals.set(key, line)
      rows.push({ realm: site, model: r.model, budget: r.quota || null, used: known ? r.used : null, remaining, cooling,
        estimated: r.estimated, window_seconds: r.spanMs / 1000 || null, reset_at: r.resetAt / 1000 || null })
    }
  }
  return { realm, generated_at: now / 1000, estimated: rows.some(r => r.estimated), models: [...totals.values()], rows }
}

async function wbMessagesCount(event) {
  if (event.method !== 'POST') return wbAnthropicError(405, 'Use POST for /v1/messages/count_tokens')
  try {
    const body = wbJsonParse(await wbListenerBody(event)).value
    if (typeof body?.model !== 'string' || !body.model.trim()) return wbAnthropicError(400, 'model is required')
    const chat = wbMessagesToChat(body)
    const stats = wbContextStats(chat)
    let estimate = stats.total + stats.messageCount * 3
    for (const message of chat.messages) {
      if (message.tool_calls) estimate += wbEstimateTokens(JSON.stringify(message.tool_calls))
    }
    return wbMediaJson(200, { input_tokens: estimate }, { 'x-workbuddy-estimated': 'true' })
  } catch (e) {
    return wbAnthropicError(e.status === 413 ? 413 : 400, e.status === 413 ? 'Request too large' : 'Invalid Messages request')
  }
}
