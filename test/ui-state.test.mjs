import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('../sh.kettu/ui/panel.js', import.meta.url), 'utf8')
const start = source.indexOf('function liveSelectedRow(')
const end = source.indexOf('function liveStageLabel(', start)
const pickFor = state => new Function('state', source.slice(start, end) + '; return liveSelectedRow')(state)

const hourStart = source.indexOf('function panelHourly(')
const hourEnd = source.indexOf('function statCard(', hourStart)
const hourlyFor = new Function(source.slice(hourStart, hourEnd) + '; return panelHourly')()

test('panelHourly buckets today Beijing hours and ignores other days', () => {
  const day = '2026-12-25'
  const now = Date.parse(day + 'T20:30:00+08:00')
  const dayStart = Date.parse(day + 'T00:00:00+08:00')
  const rows = [
    { startedAt: dayStart + 9 * 3600000 + 5 * 60000, state: 'done', credits: 0.4, usage: { total_tokens: 1200 } },
    { startedAt: dayStart + 9 * 3600000 + 30 * 60000, state: 'failed' },
    { startedAt: dayStart + 12 * 3600000 + 1000, state: 'done', credits: 0.25, usage: { total_tokens: 800 } },
    { startedAt: dayStart - 60 * 1000, state: 'done', credits: 9, usage: { total_tokens: 9999 } },
    { state: 'done' },
  ]
  const hourly = hourlyFor(rows, now)
  assert.equal(hourly.list.length, 24)
  assert.equal(hourly.kind, 'credits')
  assert.equal(hourly.total, 0.65)
  assert.equal(hourly.nowHour, 20)
  assert.equal(hourly.list[9].calls, 2)
  assert.equal(hourly.list[9].ok, 1)
  assert.equal(hourly.list[9].failed, 1)
  assert.equal(hourly.list[9].credits, 0.4)
  assert.equal(hourly.list[9].tokens, 1200)
  assert.equal(hourly.list[12].credits, 0.25)
  assert.equal(hourly.list[23].calls, 0)
  // Without any credits the chart falls back to tokens, then to calls.
  assert.equal(hourlyFor([{ startedAt: dayStart + 3600000, state: 'done', usage: { total_tokens: 500 } }], now).kind, 'tokens')
  const callsOnly = hourlyFor([{ startedAt: dayStart + 3600000, state: 'failed' }], now)
  assert.equal(callsOnly.kind, 'calls')
  assert.equal(callsOnly.total, 1)
})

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
