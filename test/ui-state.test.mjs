import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('../sh.kettu/ui/panel.js', import.meta.url), 'utf8')
const start = source.indexOf('function liveSelectedRow(')
const end = source.indexOf('function liveStageLabel(', start)
const pickFor = state => new Function('state', source.slice(start, end) + '; return liveSelectedRow')(state)

test('live follows actual newest even with an older running row and unsorted legacy records', () => {
  const state = { liveSelected: '', liveFollowing: true, liveExpanded: new Set() }, pick = pickFor(state)
  const old = { id: 'old', startedAt: 1, state: 'running' }, latest = { id: 'new', startedAt: 3, state: 'done' }
  assert.equal(pick([old, latest]).id, 'new')
  state.liveExpanded.delete('new')
  assert.equal(pick([old, latest]).id, 'new')
  assert.equal(state.liveExpanded.has('new'), false, 'polling keeps a deliberately collapsed row collapsed')
  assert.equal(pick([{ id: 'newer', startedAt: 4 }, old, latest]).id, 'newer')
})

test('manual history holds, eviction and clear restore follow, follow button state resumes latest', () => {
  const state = { liveSelected: 'old', liveFollowing: false, liveExpanded: new Set() }, pick = pickFor(state)
  const old = { id: 'old', startedAt: 1 }, latest = { id: 'new', startedAt: 3 }
  assert.equal(pick([latest, old]).id, 'old')
  assert.equal(pick([latest]).id, 'new')
  assert.equal(state.liveFollowing, true)
  state.liveSelected = 'new'; state.liveFollowing = false
  assert.equal(pick([]), null)
  assert.equal(state.liveFollowing, true)
  state.liveFollowing = true; state.liveSelected = ''
  assert.equal(pick([latest, old]).id, 'new')
})
