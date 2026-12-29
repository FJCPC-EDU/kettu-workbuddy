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
      { type: 'gift', done: true }, { type: 'campaign', name: 'Autumn', action: 'campaign' }] },
  }
  const snap = { now, settings: { autoCheckin: true, checkinTimes: ['09:05', '18:00'] },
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
  button('一键签到').click()
  button('一键签到').click()
  assert.equal(host.requests('checkin.run').length, 1)
  assert.deepEqual([...host.requests('checkin.run')[0].ids], ['a', 'b'])
})

test('completed tasks remain visible and campaign keeps original benefits index', () => {
  const { panel, host, button } = mount('en')
  for (const label of ['Finished', 'Completed', 'Official compensation', 'Campaigns', 'Autumn']) assert.ok(text(panel).includes(label), label)
  button('Claim task reward').click()
  const request = host.requests('tasks.reward')[0]
  assert.equal(request.index, 2)
  assert.equal(request.section, 'benefits')
  assert.equal(request.revision, 'benefits1')
})

test('opening costs require explicit confirmation and reject repeated or blocked submissions', () => {
  assert.ok(!mount('zh-CN', true).button('开一次'))
  const { host, button } = mount()
  button('开一次').click()
  button('取消').click()
  assert.equal(host.requests('tasks.reward').length, 0)
  button('开一次').click()
  const confirm = button('确认执行')
  confirm.click()
  confirm.click()
  const requests = host.requests('tasks.reward')
  assert.equal(requests.length, 1)
  assert.equal(requests[0].confirmed, true)
  assert.equal(requests[0].action, 'open')
})
