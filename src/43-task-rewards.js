// Reward status reads. Never probe eligibility with claim, viewed or consumption calls.
'use strict'

/** @type {Record<string, number>} */
const WB_REWARD_TTL = { travel: 120000, box: 120000, streak: 300000, benefits: 900000 }

/**
 * @typedef {{type:string, action?:string, done?:boolean, code?:string, campaign?:string}} WBTaskReward
 * @typedef {{revision:string, loginAt:number, at:number, blocked:boolean, stopped:boolean,
 *   items:WBTaskReward[], pending:WBTaskReward[], failed?:string[]}} WBTaskSection
 */
/** @param {{loginAt?:number}} a @param {string} section @param {WBTaskSection} data */
function wbRewardCurrent(a, section, data) {
  return !!data?.revision && data.loginAt === (a.loginAt || 0) && !data.blocked && !data.stopped &&
    Number.isFinite(data.at) && data.at <= Date.now() && wbDay(data.at) === wbDay() && Date.now() - data.at < WB_REWARD_TTL[section]
}

async function wbTaskRewards(a, row, section, force) {
  if (!Object.prototype.hasOwnProperty.call(WB_REWARD_TTL, section)) throw wbErr('未知任务分区')
  const sections = row.sections || (row.sections = {})
  const old = sections[section] || {}
  if (!force && wbRewardCurrent(a, section, old) && !old.pending?.length && !old.error) return
  const items = [], errors = [], failed = new Set()
  const clean = value => wbTaskText(value, a)
  const num = wbTaskNumber
  const billing = wbSite(a.site).billing
  let stopped = false, restricted = false, calls = 0
  async function read(path, project, base, post) {
    if (stopped) return
    if (calls++) await wbRewardGap()
    const start = items.length
    try {
      const account = await wbTaskAccount(a)
      const opts = { ...WB_TASK_OPTIONS, base }
      const data = post ? await wbRequest(account, 'POST', path, { ...opts, body: {} }) : await wbGet(account, path, opts)
      if (!data || typeof data !== 'object' || !wbTaskOwned(data, account)) throw wbErr('未返回本账号的状态')
      project(data)
      if (!wbTaskAllowed(data, section === 'box' ? 'energy' : null) && !path.endsWith('/travel/status')) {
        for (const i of items.slice(start)) i.disabled = true
      }
    } catch (e) {
      items.length = start
      if (e.signInGone) await wbNoteAccountError(a, e)
      wbPauseTaskAuth(row, e)
      errors.push(clean(e.message))
      const actions = section === 'benefits' ? [path.includes('compensation') ? 'compensation' : path.includes('get-user-resource') ? 'gift' : 'campaign'] :
        section === 'travel' ? ['arrival', 'depart'] : section === 'box' ? ['open'] :
          path.endsWith('/summary') ? ['draw'] : path.endsWith('/heatmap') ? ['makeup'] : ['makeup', 'redeem']
      for (const action of actions) failed.add(action)
      restricted = !!e.restricted
      stopped = wbTaskStop(e)
    }
  }
  const find = type => items.find(i => i.type === type)
  const growth = '/activity/growth/'
  if (section === 'travel' || section === 'box') {
    await read(growth + 'buddy/info', d => {
      const b = d.buddy || d
      items.push({ type: 'buddy', name: clean(b.nickname || b.name) })
    })
    await read(growth + 'buddy/travel/status', d => {
      items.push({ type: 'travel', disabled: !wbTaskAllowed({ ...d, daily_limit_reached: false }) || (d.state === 'idle' && d.can_depart === false), record: wbRewardId(d.record_id, a), state: clean(d.state), name: clean(d.location && d.location.name),
        start: wbTaskTime(d.depart_at), end: wbTaskTime(d.arrive_at), credit: num(d.reward_credit), limited: typeof d.daily_limit_reached === 'boolean' ? d.daily_limit_reached : null })
    })
    if (section === 'travel' && items.some(i => i.state === 'idle' && i.limited === false)) {
      await read(growth + 'buddy/travel/config', d => {
        for (const l of (d.locations || []).slice(0, 20)) items.push({ type: 'destination', disabled: !wbTaskAllowed(l), location: wbRewardId(l.id, a), name: clean(l.name) })
      })
    }
  }
  if (section === 'box' || section === 'streak') {
    await read('/v2' + growth + 'energy', d => items.push({ type: 'energy', energy: num(d.balance), affordable: num(d.affordable) }))
  }
  if (section === 'box') {
    await read('/v2' + growth + 'buddy/quota', d => {
      const costs = [d.energy_cost, d.cost_per_open, d.open_cost].filter(v => v !== undefined).map(num)
      const cost = costs.length && costs.every(n => n === costs[0]) ? costs[0] : null
      items.push({ type: 'quota', disabled: d.can_open === false, cost, affordable: num(d.affordable), limit: num(d.max_open_count) })
    })
  }
  if (section === 'streak') {
    await read(growth + 'streak', d => {
      const s = d.streak || d, redemption = d.redemption_status || {}
      items.push({ type: 'streak', days: num(s.days), month: num(s.month_total_days), next: num(s.next_tier), remaining: num(s.next_tier_remaining), cards: wbTaskAllowed(d.makeup_cards) ? num(d.makeup_cards.balance) : null })
      const tiers = redemption.tiers || [7, 14, 28].filter(n => redemption['tier_' + n + 'd_status']).map(days => ({ days, tier: days + 'd' }))
      for (const t of tiers) {
        const tier = t.tier ?? (t.days + 'd')
        const days = num(String(tier).replace(/d$/, ''))
        const state = clean(redemption['tier_' + days + 'd_status'] || redemption['tier_' + tier + '_status'] || t.status)
        items.push({ type: 'tier', disabled: t.can_redeem === false || !wbTaskAllowed(t, 'voucher') || !wbTaskAllowed(redemption), days, tier: /^(7|14|28)d?$/.test(String(tier)) && (t.days == null || num(t.days) === days) ? tier : null, state, done: ['claimed', 'redeemed'].includes(state),
          voucherCost: num(t.voucher_cost), voucherBalance: num(t.voucher_balance), credit: num(t.credit), energy: num(t.energy), cards: num(t.cards), chances: num(t.chances) })
      }
    })
    await read(growth + 'heatmap', d => {
      for (const c of d.cells || []) if ([wbDay(), wbDay(Date.now() - 86400000)].includes(c.date)) items.push({ type: 'heat', disabled: !wbTaskAllowed(c) || c.can_makeup === false, name: c.date, score: num(c.score) })
    })
    await read(growth + 'lottery/summary', d => items.push({ type: 'lottery', disabled: d.can_draw === false, enabled: wbTaskAllowed(d.module) && d.module.enabled === true, chances: num(d.chances) }))
  }
  if (section === 'benefits') {
    await read('/billing/meter/compensation-status', d => items.push({ type: 'compensation', done: d.claimed === true,
      state: d.active === true && d.claimed === false ? 'claimable' : d.active === false ? 'closed' : '', credit: num(d.credit_num) }), billing, true)
    await read('/billing/meter/get-user-resource', d => {
      // No dedicated eligibility API. Never infer a gift from account age or a missing flag.
      if (d.gift_claimed === true || (d.can_claim_gift === true && d.gift_claimed === false)) {
        items.push({ type: 'gift', done: d.gift_claimed === true })
      }
    }, billing, true)
    for (const campaign of ['campaign_starbucks_2026', 'campaign_reporter_2026']) {
      const url = part => '/portal/activity/' + part + '?activity_code=' + encodeURIComponent(campaign)
      let active = false
      await read(url('config'), d => {
        const c = d.config || d
        const now = wbTaskTime(c.server_time || d.server_time) || Date.now()
        active = wbTaskAllowed(c) && wbTaskAllowed(d) && c.in_period === true && (!c.start_at || wbTaskTime(c.start_at) <= now) && (!c.end_at || wbTaskTime(c.end_at) > now)
        if (typeof c.in_period !== 'boolean') return
        items.push({ type: campaign, name: clean(c.title || c.name), start: wbTaskTime(c.start_at), end: wbTaskTime(c.end_at), state: active ? 'active' : c.in_period === false ? 'closed' : '' })
      }, billing)
      if (!active) continue
      await read(url('tasks'), d => {
        for (const t of (d.tasks || []).slice(0, 50)) {
          const matches = (d.progress || []).filter(p => p.task_code === t.task_code)
          const p = matches[0] || t
          const code = matches.length <= 1 && (matches.length || 'claimed_at' in t) ? wbRewardId(t.task_code, a) : null
          const target = num(t.target_count), progress = num(p.progress)
          const ready = wbTaskTime(p.completed_at) > 0 || (target > 0 && progress >= target)
          items.push({ type: 'campaign', disabled: !wbTaskOwned(t, a) || !wbTaskOwned(p, a) || !wbTaskAllowed(t) || !wbTaskAllowed(p), campaign, code, expiresAt: find(campaign).end || 0, name: clean(t.title || t.name || t.task_code), done: !!(p.claimed_at || t.claimed_at),
            progress, target, credit: num(t.reward_credit), chances: num(t.reward_chance), state: ready ? 'claimable' : 'manual' })
        }
      }, billing)
      await read(url('vouchers'), d => {
        for (const v of (d.items || []).slice(0, 30)) items.push({ type: 'voucher', name: clean(v.prize_code), unused: num(v.unused), remaining: num(v.today_remaining), state: v.claimable === true ? 'claimable' : '' })
      }, billing)
    }
  }
  const travel = find('travel'), quota = find('quota'), streak = find('streak')
  if (section === 'travel' && travel && !travel.disabled) {
    if (travel.state === 'arrived') travel.action = 'arrival'
    if (find('buddy')?.name && !find('buddy').disabled) for (const i of items) {
      if (i.type === 'destination' && i.location && i.name) i.action = 'depart'
    }
  }
  if (quota && !travel?.disabled && !find('energy')?.disabled) {
    quota.balance = find('energy')?.energy ?? null
    if (travel?.state === 'idle' && Number.isSafeInteger(quota.affordable) && Number.isSafeInteger(quota.limit) && quota.affordable >= 1 && quota.limit >= 1 && quota.cost > 0 && quota.balance >= quota.cost) quota.action = 'open'
  }
  for (const i of items) {
    if (i.disabled) { delete i.action; continue }
    if (i.done) continue
    if (i.type === 'heat' && i.name === wbDay(Date.now() - 86400000) && i.score === 0 && streak && !streak.disabled && Number.isSafeInteger(streak.cards) && streak.cards >= 1) i.action = 'makeup'
    if (i.type === 'tier' && i.tier && items.filter(t => t.type === 'tier' && t.days === i.days).length === 1 && ['available', 'claimable', 'unlocked', 'ready'].includes(i.state)) i.action = 'redeem'
    if (i.type === 'lottery' && i.enabled && Number.isSafeInteger(i.chances) && i.chances >= 1) i.action = 'draw'
    if (i.type === 'gift') i.action = 'gift'
    if (i.type === 'compensation' && i.state === 'claimable') i.action = 'compensation'
    if (i.type === 'campaign' && i.code && i.state === 'claimable' && items.filter(t => t.campaign === i.campaign && t.code === i.code).length === 1) i.action = 'campaign'
  }
  // Unrelated campaign failures do not invalidate a fresh compensation status.
  if (stopped) {
    for (const i of items) delete i.action
  }
  const pending = (old.pending || []).filter(p => !wbRewardSettled(p, items))
  sections[section] = { revision: await wbRandomHex(24), loginAt: a.loginAt || 0, pending, restricted,
    stopped: !!stopped, blocked: !!stopped || (!items.length && !!errors.length), at: items.length ? Date.now() : old.at || 0,
    error: clean(errors.join(' · ')), failed: [...failed], items: !items.length && errors.length ? old.items || [] : items }
  wbRewardMarkPending(sections[section])
  await wbTaskSave(a, row)
}
