import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import { createFakeDocument, createFakeHost } from './ui-dom.mjs'

const source = readFileSync(new URL('../sh.kettu/ui/panel.js', import.meta.url), 'utf8')
const text = node => [node._text, ...node.children.map(text)].filter(Boolean).join(' ')

function mount(locale = 'zh-CN', blocked = false) {
  const document = createFakeDocument()
  const host = createFakeHost({ locale, theme: 'dark' })
  const panel = document.createElement('section')
  const now = Date.parse('2026-10-01T23:00:00+08:00')
  const account = { id: 'a', name: 'Alpha', site: 'workbuddy' }
  const sections = {
    box: { blocked, revision: 'box1', items: [{ type: 'travel', state: 'idle' },
      { type: 'quota', action: 'open', cost: 8, balance: 16, affordable: 2, limit: 1 }] },
    benefits: { revision: 'benefits1', items: [{ type: 'compensation', done: true },
      { type: 'voucher', state: 'claimable', unused: 1 }, { type: 'gift', done: true }, { type: 'campaign', name: 'Autumn', action: 'campaign' }] },
  }
  const snap = { now, settings: { autoCheckin: false, autoTravel: false, checkinTimes: ['09:05', '18:00'] },
    schedule: { nextCheckin: { clock: '09:05', at: now + 36300000 } },
    accounts: [account, { id: 'b', name: 'Beta', intl: true }, { id: 'c', name: 'Paused', authPaused: true }],
    tasks: { accounts: [{ ...account, sections, open: [], done: [{ name: 'Finished' }] }] },
    job: { kind: 'checkin', state: 'failed', startedAt: now, results: [{ accountId: 'a', ok: false, text: 'Failed A' }] },
    log: [{ at: now, text: 'Log A' }] }
  vm.runInNewContext(source.slice(0, source.indexOf('kettu.onMessage(')) +
    "state.tab = 'tasks'; state.snap = snap; render = () => renderTaskCenter(panel); render()",
  { document, kettu: host.kettu, panel, snap, setTimeout, clearTimeout })
  const button = label => panel.querySelectorAll('button').find(b => text(b).includes(label))
  return { panel, host, button }
}

test('schedule, queue and latest run use snapshot data and respect Beijing midnight', () => {
  const { panel, button, host } = mount()
  assert.match(text(panel), /明天 09:05/)
  assert.equal(panel.querySelectorAll('.tc-site').length, 2)
  assert.match(text(panel), /Failed A/)
  button('日志').click()
  assert.match(text(panel), /Log A/)
  button('执行记录').click()
  assert.match(text(panel), /Failed A/)
  button('队列').click()
  button('一键签到').click()
  assert.deepEqual(host.requests('tasks.quickCheckin')[0].accountIds, ['a', 'b'])
  assert.equal(host.requests('checkin.run').length, 0)
})

test('reward cards retain completed tasks and campaign details with read-only refresh', () => {
  const { panel, host, button } = mount('en')
  for (const label of ['Finished', 'Completed', 'Official compensation', 'Campaigns', 'Autumn', 'Campaign voucher · read only']) assert.ok(text(panel).includes(label), label)
  assert.equal(button('Claim task reward'), undefined)
  button('Refresh travel').click()
  assert.equal(host.requests('tasks.refresh')[0].section, 'travel')
})

test('task controls cover each category and require a current quote and a separate click to spend', () => {
  for (const blocked of [true, false]) {
    const { panel, host, button } = mount('zh-CN', blocked)
    assert.match(text(panel), /活动券仅查询/)
    const bar = panel.querySelector('.tc-controls')
    for (const label of ['一键签到', '一键执行（签到+任务）', '成长接取与领取', '到站领奖', '派出旅行', '开盒', '补签昨日', '连签兑换', '抽奖', '领取礼包', '领取补偿', '活动领奖']) {
      assert.ok(text(bar).includes(label), label)
    }
    assert.equal(host.requests().length, 0)
    const open = panel.querySelectorAll('.tc-item-action').find(b => text(b).includes(blocked ? '请先刷新' : '开盒'))
    assert.equal(open.disabled, blocked)
    if (blocked) continue
    open.click()
    assert.equal(host.requests('tasks.reward').length, 0)
    assert.match(text(panel), /开一次，消耗 8 能量/)
    const confirm = button('确认执行')
    confirm.click()
    confirm.click()
    const writes = host.requests('tasks.reward')
    assert.equal(writes.length, 1)
    const { account, section, action, index, revision, confirmed } = writes[0]
    assert.deepEqual({ account, section, action, index, revision, confirmed }, {
      account: 'a', section: 'box', action: 'open', index: 1, revision: 'box1', confirmed: true,
    })
  }
})
