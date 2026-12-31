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
    'state.snap = snap; render = () => renderTaskCenter(panel); render()',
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
  assert.equal(button('一键签到'), undefined)
  assert.equal(host.requests('checkin.run').length, 0)
})

test('reward cards retain completed tasks and campaign details with read-only refresh', () => {
  const { panel, host, button } = mount('en')
  for (const label of ['Finished', 'Completed', 'Official compensation', 'Campaigns', 'Autumn', 'Campaign voucher · read only']) assert.ok(text(panel).includes(label), label)
  assert.equal(button('Claim task reward'), undefined)
  button('Refresh travel').click()
  assert.equal(host.requests('tasks.refresh')[0].section, 'travel')
})

test('task views never submit manual actions or require confirmation', () => {
  for (const blocked of [true, false]) {
    const { panel } = mount('zh-CN', blocked)
    assert.match(text(panel), /活动券仅查询/)
    assert.doesNotMatch(text(panel), /开一次|确认执行|一键签到|仅领达标|补领清扫|自动签到已关闭/)
  }
  assert.doesNotMatch(source, /checkin\.run|tasks\.(reward|accept|claim|sweep)/)
})
