import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'

const root = new URL('../', import.meta.url)
const read = (p) => JSON.parse(readFileSync(new URL(p, root), 'utf8'))
const exists = (p) => existsSync(new URL(p, root))
// Display width as the Marketplace measures it: a CJK / wide character counts as two.
const width = (text) => [...String(text)].reduce((n, ch) => n + (/[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f\u2018-\u201f\u2026]/.test(ch) ? 2 : 1), 0)

test('the Marketplace listing file is complete and within limits', () => {
  const listing = read('.kettu/listing.json')
  const manifest = read('plugin.json')
  const allowed = new Set(['$schema', 'language', 'name', 'description', 'category', 'tags', 'icon', 'screenshots', 'examples', 'locales', 'homepage', 'license'])
  for (const key of Object.keys(listing)) assert.ok(allowed.has(key), 'unknown listing field ' + key)
  assert.match(listing.language, /^(zh-CN|en)$/)
  assert.ok(listing.name && width(listing.name) <= 60, 'name fits one line')
  assert.ok(listing.description && width(listing.description) <= 60, 'one-line description fits one line: ' + width(listing.description))
  assert.match(listing.category, /^[a-z0-9][a-z0-9-]{0,31}$/)
  assert.ok(Array.isArray(listing.tags) && listing.tags.length <= 12 && listing.tags.every((t) => typeof t === 'string' && t.length <= 32))
  assert.equal(listing.license, manifest.license)
  assert.match(listing.homepage, /^https:\/\//)
  assert.equal(listing.icon, 'assets/icon.png')
  assert.ok(exists(listing.icon))
})

test('the listing has English and Chinese names and one-line descriptions', () => {
  const listing = read('.kettu/listing.json')
  for (const tag of ['en', 'zh-CN']) {
    const entry = listing.locales[tag]
    assert.ok(entry && entry.name && entry.description, 'locales.' + tag)
    assert.ok(width(entry.name) <= 60, tag + ' name fits')
    assert.ok(width(entry.description) <= 60, tag + ' description fits: ' + width(entry.description))
  }
  const manifest = read('plugin.json')
  const ext = manifest.extensions['sh.kettu']
  assert.ok(manifest.description && manifest.description.length <= 2000, 'manifest description within 2000 chars')
  assert.ok(manifest.locales.en.title && manifest.locales.en.description)
  assert.ok(width(manifest.locales.en.description) <= 60)
  assert.ok(width(manifest.locales['zh-CN'].description) <= 60)
  assert.ok(typeof manifest.locales.en.about === 'string' && manifest.locales.en.about.length <= 4000, 'locales.en.about <= 4000 chars: ' + (manifest.locales.en.about || '').length)
  assert.ok(typeof manifest.locales['zh-CN'].about === 'string' && manifest.locales['zh-CN'].about.length <= 4000, 'locales.zh-CN.about <= 4000 chars: ' + (manifest.locales['zh-CN'].about || '').length)
  assert.ok(ext.description.en && ext.description.zh && width(ext.description.en) <= 60 && width(ext.description.zh) <= 60)
})

test('listing screenshots and examples exist and stay within limits', () => {
  const listing = read('.kettu/listing.json')
  assert.ok(Array.isArray(listing.screenshots) && listing.screenshots.length >= 3 && listing.screenshots.length <= 8)
  for (const shot of listing.screenshots) {
    assert.ok(shot.startsWith('.kettu/screenshots/') && exists(shot), 'missing screenshot ' + shot)
    const png = readFileSync(new URL(shot, root))
    assert.ok(png.length > 24 && [137, 80, 78, 71, 13, 10, 26, 10].every((b, i) => png[i] === b), shot + ' is a PNG')
  }
  for (const tag of Object.keys(listing.examples)) {
    const list = listing.examples[tag]
    assert.ok(list.length <= 6, tag + ' has at most 6 examples')
    for (const line of list) assert.ok(width(line) <= 120, 'example too wide: ' + line)
  }
})

test('the sidebar entry uses the WorkBuddy logo as a one-colour SVG icon', () => {
  const manifest = read('plugin.json')
  const ext = manifest.extensions['sh.kettu']
  const slot = ext.slots.find((s) => s.slot === 'sidebar.page')
  assert.equal(slot.icon, './sh.kettu/icon.svg')
  assert.ok(exists('sh.kettu/icon.svg'))
  const svg = readFileSync(new URL('sh.kettu/icon.svg', root), 'utf8')
  assert.ok(svg.length <= 32768)
  assert.ok(svg.includes('viewBox="0 0 24 24"'))
  assert.ok(!/<(script|style|text|image|use|foreignObject)\b/i.test(svg))
  assert.ok(svg.includes('fill="currentColor"'), 'one colour: currentColor')
  assert.ok(!/fill="(?!currentColor")/i.test(svg), 'only currentColor fills')
  assert.ok(!/\b(stroke|style|filter|opacity)=/i.test(svg))
  // views keep Kettu's named icons (the live usage pane uses 'chart'); actions use sparkles
  for (const v of ext.views) assert.equal(v.icon, v.id === 'live-usage' || v.id === 'live-usage-overview' ? 'chart' : 'sparkles', 'view icon ' + v.id)
  for (const a of ext.actions) assert.equal(a.icon, 'sparkles')
  // icons must be valid ViewIcon names
  const viewIcons = new Set(['alert', 'bell', 'branch', 'bug', 'calendar', 'chart', 'check', 'clock', 'code', 'comment', 'database', 'file', 'flag', 'folder', 'globe', 'info', 'link', 'list', 'lock', 'mail', 'play', 'plus', 'pull-request', 'reload', 'rocket', 'search', 'settings', 'sparkles', 'star', 'tag', 'tool', 'trash', 'user'])
  for (const v of ext.views) if (v.icon) assert.ok(viewIcons.has(v.icon), 'valid ViewIcon ' + v.icon)
})

test('package.json, plugin.json and CHANGELOG agree on the version', () => {
  const manifest = read('plugin.json')
  const pkg = read('package.json')
  assert.equal(pkg.version, manifest.version)
  const changelog = readFileSync(new URL('CHANGELOG.md', root), 'utf8')
  assert.ok(changelog.includes('## ' + manifest.version), 'CHANGELOG has an entry for ' + manifest.version)
})
