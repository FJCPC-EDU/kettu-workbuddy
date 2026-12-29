// The panel selects an item, never a URL, amount or request body.
'use strict'

function wbRewardGap() { return wbSleep(300 + Math.floor(Math.random() * 500)) }

function wbRewardId(id, a) {
  if (Number.isSafeInteger(id) && id > 0) return id
  return typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id) && id !== '0' && wbTaskText(id, a) === id ? id : null
}

function wbRewardSettled(p, items) {
  const find = type => items.find(i => i.type === type)
  switch (p.action) {
    case 'arrival': return find('travel')?.state === 'idle' || (find('travel')?.limited && find('travel').state === 'finished')
    case 'depart': return ['traveling', 'arrived'].includes(find('travel')?.state)
    case 'open': return find('energy')?.energy != null && find('energy').energy < p.balance
    case 'makeup': return items.some(i => i.type === 'heat' && i.name === p.name && i.score > 0)
    case 'redeem': return items.some(i => i.type === 'tier' && i.days === p.days && i.done)
    case 'draw': return find('lottery')?.chances != null && find('lottery').chances < p.chances
    case 'campaign': return items.some(i => i.campaign === p.campaign && i.code === p.code && i.done)
    default: return find(p.action)?.done
  }
}

async function wbRewardRequest(a, item) {
  const growth = '/activity/growth/', base = wbSite(a.site).billing
  const uuid = async () => wbIdentityUuid4(await wbRandomHex(32))
  switch (item.action) {
    case 'arrival': return { path: growth + 'buddy/travel/claim', body: {} }
    case 'depart': return { path: growth + 'buddy/travel/depart', body: { location_id: item.location } }
    case 'open': return { path: '/v2' + growth + 'buddy/open', body: { count: 1, client_token: await uuid() } }
    case 'makeup': return { path: growth + 'makeup-cards/use', body: { target_date: item.name } }
    case 'redeem': return { path: growth + 'redeem', body: { tier: item.tier, client_token: await uuid() } }
    case 'draw': return { path: growth + 'lottery/draw', body: { client_token: await uuid() } }
    case 'gift': return { base, path: '/billing/meter/claim-gift', body: {} }
    case 'compensation': return { base, path: '/billing/meter/claim-compensation', body: {} }
    case 'campaign': return { base, path: '/portal/activity/tasks/' + encodeURIComponent(item.code) + '/claim?activity_code=' + encodeURIComponent(item.campaign), body: {} }
    default: throw wbErr('未知奖励操作')
  }
}

async function wbRewardSubmit(a, msg, result) {
  const { section, action, index } = msg
  const day = wbDay(), row = await wbStoreGet('tasks:v2:' + a.id, {}, true)
  const old = row.sections?.[section]
  const item = old?.items?.[index]
  if (!Number.isInteger(index) || !item || !action || item.action !== action || !old.revision || old.revision !== msg.revision ||
      old.blocked || item.pending || wbDay(old.at) !== day || Date.now() - old.at >= WB_REWARD_TTL[section]) throw wbErr('请刷新后重新选择奖励')
  if (['depart', 'open', 'makeup', 'redeem', 'draw'].includes(action) && msg.confirmed !== true) throw wbErr('请先确认本次消耗')

  await wbTaskRewards(a, row, section, true)
  const fresh = row.sections[section]
  // Storage can reorder JSON keys. Reward items contain only scalar fields.
  const keys = Object.keys(item)
  const matches = fresh.items.filter(i => Object.keys(i).length === keys.length && keys.every(k => i[k] === item[k]))
  if (fresh.blocked || matches.length !== 1) throw wbErr(fresh.error || '资格或费用已变化，请重新核对')
  const { path, base, body } = await wbRewardRequest(a, item)
  await wbRewardGap()
  if (day !== wbDay() || (item.expiresAt && item.expiresAt <= Date.now())) throw wbErr('已跨日或活动已结束，请刷新')
  // Persist the intent before sending. A restart or a second panel cannot replay it.
  if (section === 'travel' && row.sections.box) row.sections.box.blocked = true
  fresh.pending.push(item)
  wbRewardMarkPending(fresh)
  await wbTaskSave(a.id, row)
  const account = await wbTaskAccount(a.id)
  let data, failure
  try {
    data = await wbRequest(account, 'POST', path, { ...WB_TASK_WRITE, base, body })
  } catch (e) {
    failure = e
    if (e.signInGone) await wbNoteAccountError(a, e)
    if ([400, 401, 403, 409, 429].includes(e.status)) fresh.pending.pop()
  }
  await wbRewardGap()
  await wbTaskRewards(a, row, section, true)
  const after = row.sections[section]
  if (failure) result.errors.push(wbTaskText(failure.status === 429 ? '上游限流，请稍后刷新' : failure.message, a))
  if (after.pending.includes(item)) result.pending++
  if (after.blocked && after.error) result.errors.push(after.error)
  if (failure) return
  const prize = data?.prize || data || {}
  const name = wbTaskText(data?.prize_name || prize.name || data?.buddy?.name || data?.buddies?.[0]?.name, a)
  const address = [data, prize].some(p => p && (p.need_address || p.require_address || /physical|实物/i.test(p.prize_type || p.type)))
  result.notice = [result.pending ? '已提交' : '已回查确认', name, address && '实物奖励请到官方客户端填写收货地址'].filter(Boolean).join(' · ')
  if (!result.pending && !data?.already_claimed) {
    result.credit = wbTaskNumber(data?.reward_credit ?? data?.credit)
    if (result.credit === null && ['arrival', 'gift', 'compensation'].includes(action)) result.unknownCredit++
  }
}

function wbRewardMarkPending(s) {
  for (const i of s.items) {
    if (!i.action) continue
    if (s.pending.some(p => p.action === i.action && p.days === i.days && p.code === i.code && p.campaign === i.campaign &&
      (i.action !== 'makeup' || p.name === i.name))) {
      i.pending = true
      delete i.action
    }
  }
}
