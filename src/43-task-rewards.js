// Read-only sections. Never probe eligibility with claim, viewed or consumption calls.
'use strict'

const WB_REWARD_TTL = { travel: 120000, box: 120000, streak: 300000, benefits: 900000 }

async function wbTaskRewards(a, row, section, force) {
  if (!Object.prototype.hasOwnProperty.call(WB_REWARD_TTL, section)) throw wbErr('未知任务分区')
  const sections = row.sections || (row.sections = {})
  const old = sections[section] || {}
  if (!force && !old.error && Date.now() - old.at < WB_REWARD_TTL[section]) return
  const items = [], errors = []
  const clean = value => wbTaskText(value, a)
  const num = wbTaskNumber
  const billing = wbSite(a.site).billing
  let stopped = false, calls = 0
  async function read(path, project, base, post) {
    if (stopped) return
    if (calls++) await wbSleep(350)
    try {
      const account = await wbTaskAccount(a.id)
      const opts = { ...WB_TASK_OPTIONS, base }
      const data = post ? await wbRequest(account, 'POST', path, { ...opts, body: {} }) : await wbGet(account, path, opts)
      if (!data || typeof data !== 'object') throw wbErr('未返回状态')
      project(data)
    } catch (e) {
      if (e.signInGone) await wbNoteAccountError(a, e)
      errors.push(clean(e.message))
      stopped = e.restricted || e.status === 401 || e.status === 429 || Number(e.code) === 12153 || e.signInGone
    }
  }
  const growth = '/activity/growth/'
  if (section === 'travel' || section === 'box') {
    await read(growth + 'buddy/info', d => {
      const b = d.buddy || d
      items.push({ type: 'buddy', name: clean(b.nickname || b.name) })
    })
    await read(growth + 'buddy/travel/status', d => {
      items.push({ type: 'travel', state: clean(d.state), name: clean(d.location && d.location.name),
        start: wbTaskTime(d.depart_at), end: wbTaskTime(d.arrive_at), credit: num(d.reward_credit), limited: d.daily_limit_reached === true })
    })
    if (section === 'travel' && items.some(i => i.state === 'idle' && !i.limited)) {
      await read(growth + 'buddy/travel/config', d => {
        for (const l of (d.locations || []).slice(0, 20)) items.push({ type: 'destination', name: clean(l.name) })
      })
    }
  }
  if (section === 'box' || section === 'streak') {
    await read('/v2' + growth + 'energy', d => items.push({ type: 'energy', energy: num(d.balance), affordable: num(d.affordable) }))
  }
  if (section === 'box') {
    await read('/v2' + growth + 'buddy/quota', d => items.push({ type: 'quota', affordable: num(d.affordable), limit: num(d.max_open_count) }))
    await read(growth + 'buddy/list', d => {
      for (const b of (d.buddies || []).slice(0, 30)) items.push({ type: 'collection', name: clean(b.nickname || b.name), rarity: clean(b.rarity), current: b.current_buddy === true })
    })
  }
  if (section === 'streak') {
    await read(growth + 'streak', d => {
      const s = d.streak || d, redemption = d.redemption_status || {}
      items.push({ type: 'streak', days: num(s.days), month: num(s.month_total_days), next: num(s.next_tier), remaining: num(s.next_tier_remaining), cards: num(d.makeup_cards && d.makeup_cards.balance) })
      const tiers = redemption.tiers || [7, 14, 28].filter(n => redemption['tier_' + n + 'd_status']).map(days => ({ days }))
      for (const t of tiers) {
        const state = clean(t.status || redemption['tier_' + t.days + 'd_status'])
        items.push({ type: 'tier', days: num(t.days), name: clean(t.tier), state, done: ['claimed', 'redeemed'].includes(state), credit: num(t.credit), energy: num(t.energy), cards: num(t.cards), chances: num(t.chances) })
      }
    })
    await read(growth + 'heatmap', d => {
      for (const c of d.cells || []) if ([wbDay(), wbDay(Date.now() - 86400000)].includes(c.date)) items.push({ type: 'heat', name: c.date, score: num(c.score) })
    })
    await read(growth + 'lottery/summary', d => items.push({ type: 'lottery', enabled: d.module && d.module.enabled === true, chances: num(d.chances) }))
  }
  if (section === 'benefits') {
    await read('/billing/meter/compensation-status', d => items.push({ type: 'compensation', done: d.claimed === true,
      state: d.active === true && d.claimed === false ? 'claimable' : d.active === false ? 'closed' : '', credit: num(d.credit_num) }), billing, true)
    for (const campaign of ['campaign_starbucks_2026', 'campaign_reporter_2026']) {
      const url = part => '/portal/activity/' + part + '?activity_code=' + encodeURIComponent(campaign)
      let active = false
      await read(url('config'), d => {
        const c = d.config || d
        active = c.in_period === true
        items.push({ type: campaign, name: clean(c.title || c.name), start: wbTaskTime(c.start_at), end: wbTaskTime(c.end_at), state: active ? 'active' : c.in_period === false ? 'closed' : '' })
      }, billing)
      if (!active) continue
      await read(url('tasks'), d => {
        for (const t of (d.tasks || []).slice(0, 50)) {
          const p = (d.progress || []).find(p => p.task_code === t.task_code) || t
          const target = num(t.target_count), progress = num(p.progress)
          const ready = !!p.completed_at || (target > 0 && progress >= target)
          items.push({ type: 'campaign', name: clean(t.title || t.name || t.task_code), done: !!p.claimed_at,
            progress, target, credit: num(t.reward_credit), chances: num(t.reward_chance), state: ready ? 'claimable' : 'manual' })
        }
      }, billing)
      await read(url('vouchers'), d => {
        for (const v of (d.items || []).slice(0, 30)) items.push({ type: 'voucher', name: clean(v.prize_code), unused: num(v.unused), remaining: num(v.today_remaining), state: v.claimable === true ? 'claimable' : '' })
      }, billing)
    }
  }
  sections[section] = { at: items.length ? Date.now() : old.at || 0, error: clean(errors.join(' · ')), items: items.length ? items : old.items || [] }
  await wbTaskSave(a.id, row)
}
