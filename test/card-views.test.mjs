import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import { createFakeClock, createFakeDocument, createFakeHost } from './ui-dom.mjs'

function view(name) {
  const document = createFakeDocument()
  const clock = createFakeClock()
  const host = createFakeHost({ theme: 'dark', locale: 'en' })
  const context = vm.createContext({
    document, kettu: host.kettu, console,
    setTimeout: clock.setTimeout.bind(clock), clearTimeout: clock.clearTimeout.bind(clock),
    setInterval: clock.setInterval.bind(clock), clearInterval: clock.clearInterval.bind(clock),
    getComputedStyle: () => ({ getPropertyValue: () => '' }), matchMedia: () => ({ matches: false }),
  })
  const source = readFileSync(new URL('../sh.kettu/ui/' + name + '.js', import.meta.url), 'utf8')
  if (name === 'panel') {
    for (const id of ['title', 'version', 'headline', 'refresh-btn', 'job-banner', 'toast', 'tabs',
      ...['accounts', 'usage', 'tasks', 'provider', 'settings', 'log', 'live'].flatMap(tab => ['tab-' + tab, 'panel-' + tab])]) {
      const node = document.createElement('div')
      node.setAttribute('id', id)
      document.documentElement.append(node)
    }
  }
  vm.runInContext(source, context)
  return context
}

const rows = Array.from({ length: 28 }, (_, i) => ({
  id: 'request-' + i, startedAt: 1000 + i, durationMs: 100, model: 'demo', site: 'workbuddy',
  state: i ? 'done' : 'failed', status: i ? 200 : 429, error: i ? '' : 'limit'.repeat(40), usage: {},
}))

test('live history selects one separate detail, keeps scroll and follows the filtered result', () => {
  const context = view('panel')
  const panel = context.document.createElement('section')
  context.panel = panel
  context.rows = rows
  vm.runInContext('state.snap = { live: rows, accounts: [], settings: {}, creditUsage: {} }; renderLive(panel)', context)
  const entries = () => panel.querySelectorAll('.live-entry')
  assert.equal(entries().length, rows.length)
  assert.equal(entries().at(-1).getAttribute('aria-pressed'), 'true')
  assert.equal(panel.querySelector('details'), null)
  panel.querySelector('.live-list').scrollTop = 120
  entries()[0].click()
  assert.equal(panel.querySelector('.live-list').scrollTop, 120)
  assert.equal(panel.querySelectorAll('.request-detail').length, 1)
  assert.match(panel.querySelector('.live-detail').children[0].textContent, /request-0/)
  assert.equal(entries()[0].getAttribute('aria-controls'), 'request-detail')
  panel.querySelector('.seg').querySelectorAll('button')[1].click()
  assert.equal(entries().length, rows.length - 1)
  assert.equal(entries().at(-1).getAttribute('aria-pressed'), 'true')
  assert.equal(panel.querySelector('.live-list').scrollTop, 0)
})

test('logs show severity and long messages as text, with no disclosures', () => {
  const context = view('panel')
  context.panel = context.document.createElement('section')
  context.message = '<b>demo</b>'.repeat(30)
  vm.runInContext("state.snap = { log: [{ level: 'error', text: message, at: 1234 }] }; renderLog(panel)", context)
  assert.equal(context.panel.querySelector('.log-text').textContent, context.message)
  assert.equal(context.panel.querySelector('.record-state').textContent, 'Error')
  assert.equal(context.panel.querySelector('details'), null)
})

test('standalone stream exposes every loaded row and the complete error in its scroll region', () => {
  const context = view('live-usage')
  context.rows = rows
  const card = vm.runInContext('renderStream({ rows })', context)
  assert.equal(card.querySelectorAll('.lu-req').length, rows.length)
  assert.equal(card.querySelector('.lu-req-err').textContent, rows[0].error)
  assert.equal(card.querySelector('.lu-stream').getAttribute('tabindex'), '0')
})
