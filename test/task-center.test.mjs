import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import { createFakeClock, createFakeDocument, createFakeHost } from './ui-dom.mjs'

const source = readFileSync(new URL('../sh.kettu/ui/panel.js', import.meta.url), 'utf8')
const text = node => [node._text, ...node.children.map(text)].filter(Boolean).join(' ')

function mount(locale = 'zh-CN', blocked = false) {
  const document = createFakeDocument()
  const host = createFakeHost({ locale, theme: 'dark' })
  const clock = createFakeClock()
  const html = readFileSync(new URL('../sh.kettu/ui/panel.html', import.meta.url),'utf8')
  for (const [,tag,id] of html.matchAll(/<(\w+)\s[^>]*?\bid="([\w-]+)"/g)) {
    const node = document.createElement(tag)
    node.setAttribute('id',id)
    document.documentElement.append(node)
  }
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
  vm.runInNewContext(source,{document,kettu:host.kettu,setTimeout:clock.setTimeout,clearTimeout:clock.clearTimeout,
    setInterval:clock.setInterval,clearInterval:clock.clearInterval})
  host.emit({type:'snapshot',data:{...snap,providers:{},live:[]}})
  clock.advance(80)
  return {document,host,clock}
}

for (const locale of ['zh-CN','en']) for(const blocked of [true,false]) test('legacy task data cannot resume or expose actions ' + locale + ' blocked=' + blocked,()=>{
  const {document,host,clock}=mount(locale,blocked)
  assert.equal(document.getElementById('tab-tasks'),null)
  assert.equal(document.getElementById('panel-tasks'),null)
  const accounts=document.getElementById('panel-accounts')
  assert.match(text(accounts),/CodeBuddy/)
  assert.doesNotMatch(text(accounts),/Finished|Failed A|Autumn|09:05|签到|开一次|Claim task reward/)
  document.getElementById('tab-log').click()
  clock.advance(80)
  assert.match(text(document.getElementById('panel-log')), /Log A/)
  assert.deepEqual(host.posted,[{type:'hello'}])
  assert.doesNotMatch(source,/checkin\.run|tasks\.(reward|accept|claim|sweep)/)
})
