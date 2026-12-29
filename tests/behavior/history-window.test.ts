import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { eligibleDay } from '../../src/timeline/calendar'
import { opening } from '../fixtures/activity'
import { read } from '../fixtures/context-store'
import { initializedStore } from '../fixtures/stored-evidence'
import { temporaryRoots } from '../fixtures/temporary-roots'
import { timelineCommand } from '../fixtures/timeline-command'

const temporaryRoot = temporaryRoots('timeline-window-')
const window = { from: '2026-12-15', through: '2026-12-19' }
const days = ['2026-11-30', '2026-12-01', '2026-12-15', '2026-12-19', '2026-12-20']
const events = days.map((day, index) =>
  opening({
    id: 'repo:42:pr_opened:' + (index + 1),
    resource: { number: index + 1 },
    timestamp: day + 'T12:00:00Z',
    localDate: day,
    sourceRefs: [{ source: 'rest-search', id: 'pr_opened:' + (index + 1) }],
  }),
)
const coverage = {
  source: 'rest-search' as const,
  from: '2026-11-01',
  to: '2026-12-20',
  status: 'consulted' as const,
  reasons: [],
}

// Five days are stored and only the ones inside the window are published.
function publishedWindow() {
  const root = temporaryRoot()
  const store = initializedStore(root)
  const original = store.update({ events, coverage: [coverage] })
  store.update({ window })
  const target = join(root, 'public')
  store.prepare(target)
  return { root, store, target, original }
}

it('publishes only the actions and the coverage of the visible days', () => {
  const { store, target, original } = publishedWindow()

  const manifest = read(target, 'manifest.json')
  expect(manifest.window).toEqual(window)
  expect(manifest.months).toHaveLength(1)
  expect(manifest.months[0]).toMatchObject({
    month: '2026-12',
    count: 2,
    coverage: [{ from: window.from, to: window.through, status: 'consulted' }],
  })
  expect(readdirSync(join(target, '2026'))).toEqual(['2026-12.json'])
  const visible = read(target, '2026/2026-12.json').events as { localDate: string }[]
  expect(visible.map((event) => event.localDate)).toEqual(['2026-12-19', '2026-12-15'])
  expect(store.validatePublic(target)).toMatch(/^[a-f0-9]{64}$/)
  expect(store.validate().manifest.months).toEqual(original.manifest.months)
})

it('refuses an altered month and a month that should not be public', () => {
  const { store, target } = publishedWindow()
  const december = join(target, '2026/2026-12.json')

  writeFileSync(december, readFileSync(december, 'utf8') + ' ')
  expect(() => store.validatePublic(target)).toThrow()

  store.prepare(target)
  writeFileSync(join(target, '2026/2026-11.json'), '{}')
  expect(() => store.validatePublic(target)).toThrow()
})

it('publishes the hidden days again when the window includes them', () => {
  const { root, store, target, original } = publishedWindow()

  store.update({ window: { from: null, through: window.through } })
  store.prepare(target)

  const { digest } = original.manifest.months[1]
  const canonical = read(root, join('objects', digest + '.json'))
  expect(canonical.version).toBe(1)
  expect(read(target, '2026/2026-11.json')).toEqual({ ...canonical, version: 2 })
  expect(store.validate().events).toHaveLength(5)
  expect(store.validatePublic(target)).toMatch(/^[a-f0-9]{64}$/)
})

const fixed = '2026-12-20T12:00:00Z'
const through = eligibleDay(fixed)

// The recent days are settled, so the command needs no network, at a fixed time.
function settledProject() {
  const root = temporaryRoot()
  const store = initializedStore(join(root, 'timeline-data'))
  const range = { from: through, to: through }
  const valid = store.update({
    recentFrom: through,
    settled: { 'rest-events': [range], 'rest-search': [range] },
    window: { from: '2013-11-22', through },
    recentEligible: through,
  })
  const clock = join(root, 'clock.mjs')
  writeFileSync(
    clock,
    `Date.now = () => Date.parse('${fixed}')\nglobalThis.fetch = () => { throw new Error('Network forbidden in fixture') }\n`,
  )
  const synchronize = (enabled: string, from: string) =>
    timelineCommand(root, {
      NODE_OPTIONS: '--import=' + clock,
      TIMELINE_HISTORY_ENABLED: enabled,
      TIMELINE_HISTORY_FROM: from,
    })('sync', '--recent')
  return { store, valid, synchronize }
}

it.each([
  ['yes', '', 'TIMELINE_HISTORY_ENABLED'],
  ['true', '', 'TIMELINE_HISTORY_FROM'],
  ['false', '2013-11-21', 'TIMELINE_HISTORY_FROM'],
  ['false', '9999-12-31', 'TIMELINE_HISTORY_FROM'],
])(
  'keeps the last valid view with the history settings %s and "%s"',
  async (enabled, from, diagnostic) => {
    const { store, valid, synchronize } = settledProject()

    await expect(synchronize(enabled, from)).rejects.toMatchObject({
      code: 3,
      stderr: expect.stringContaining(diagnostic),
    })
    expect(store.validate().manifest).toEqual(valid.manifest)
  },
)

it('shows only the recent days when the history is disabled', async () => {
  const { store, valid, synchronize } = settledProject()

  await synchronize('false', '')

  const { manifest } = store.validate()
  expect(manifest.window).toEqual({ from: null, through })
  expect(manifest.collector).toEqual(valid.manifest.collector)
})
