import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (file) => readFileSync(new URL('../sh.kettu/ui/' + file, import.meta.url), 'utf8')
const tokens = read('ui-tokens.css')
const panel = read('panel.css')
const liveUsage = read('live-usage.css')

function assertRule(css, selector, expected) {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const rules = [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, selectors]) => selectors.trim() === selector || selectors.trim().split(/,\s*/).includes(selector))
  assert.ok(rules.length > 0, 'Missing CSS rule for ' + selector)
  for (const [property, value] of Object.entries(expected)) {
    const declarations = rules.flatMap(([, , body]) => [...body.matchAll(/([\w-]+):\s*([^;]+);/g)])
    assert.ok(declarations.some(([, name, actual]) => name === property && actual.trim() === value),
      selector + ' should set ' + property + ' to ' + value)
  }
}

test('both custom views load the same spacing and control sizes', () => {
  for (const view of ['panel', 'live-usage']) {
    const html = read(view + '.html')
    const shared = html.indexOf('href="./ui-tokens.css"')
    assert.ok(shared >= 0 && shared < html.indexOf('href="./' + view + '.css"'))
  }
  assertRule(tokens, ':root', {
    '--s-2': '4px', '--s-4': '8px', '--s-5': '12px', '--s-6': '16px', '--s-8': '24px',
    '--wb-card-pad': 'var(--s-6)', '--wb-card-gap': 'var(--s-6)',
    '--h-1': 'calc(26px * var(--ui-scale, 1))', '--h-2': 'calc(32px * var(--ui-scale, 1))',
  })
  assertRule(panel, '.btn', { height: 'var(--h-2)' })
  assertRule(panel, '.btn.small', { height: 'var(--h-1)' })
  assertRule(liveUsage, '.lu-filter', { height: 'var(--h-1)' })
})

test('panel stacks keep cards and controls separated', () => {
  assertRule(panel, 'main', { padding: 'var(--s-8) var(--s-6) var(--s-8)' })
  for (const selector of ['.panel', '.cards', '.usage-grid', '.live-overview']) {
    assertRule(panel, selector, { gap: 'var(--wb-card-gap)' })
  }
  for (const selector of ['.login-card', '.provider-card']) {
    assertRule(panel, selector, { gap: 'var(--s-5)' })
  }
  assertRule(panel, '#panel-tasks .tc-account', { gap: 'var(--s-4)' })
  assertRule(panel, '#panel-tasks .tc-grid', { gap: 'var(--wb-card-gap)' })
  assertRule(panel, '.auto-row', { padding: 'var(--s-5) 0' })
  assertRule(panel, '.nc-pill', { 'flex-wrap': 'wrap', 'max-width': '100%' })
  assertRule(panel, '.log-row', { padding: 'var(--s-5) var(--wb-card-pad)' })
  assertRule(panel, '.live-detail', {
    padding: 'var(--s-5) var(--wb-card-pad) var(--s-6) calc(var(--wb-card-pad) + var(--s-6))',
    gap: 'var(--s-4) var(--s-6)',
  })
  assertRule(liveUsage, '.lu', { gap: 'var(--wb-card-gap)' })
  assertRule(liveUsage, '.lu-card-head', { 'margin-bottom': 'var(--s-5)' })
  assertRule(liveUsage, '.lu-stream', { margin: 'var(--s-5) calc(var(--wb-card-pad) * -1) 0' })
})

test('settings keep LAN IP chips below the input and compact when they wrap', () => {
  assertRule(panel, '.pref-row', { padding: 'var(--s-5) 0' })
  assertRule(panel, '.access-block', { padding: 'var(--s-6) 0' })
  assertRule(panel, '.access-key-row', { 'margin-top': 'var(--s-5)', gap: 'var(--s-4)' })
  assertRule(panel, '.access-lanips', {
    display: 'flex', 'flex-wrap': 'wrap', 'align-items': 'center', gap: 'var(--s-4)', 'margin-top': 'var(--s-5)',
  })
  assertRule(panel, '.btn.access-lanip-chip', { 'min-height': 'var(--h-1)', padding: '3px 9px', 'font-size': 'var(--fs-sm)' })
})
