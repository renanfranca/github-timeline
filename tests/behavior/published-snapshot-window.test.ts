import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import type { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import { manifestSchema, type Manifest } from '../../src/timeline/dataset'
import type { TimelineEvent } from '../../src/timeline/events'
import { opening } from '../fixtures/activity'
import { initializedStore } from '../fixtures/stored-evidence'
import { temporaryRoots } from '../fixtures/temporary-roots'

const temporaryRoot = temporaryRoots('timeline-published-window-')
type Update = Parameters<SnapshotStore['update']>[0]
type Coverage = NonNullable<Update['coverage']>[number]

function published(update: Update): { manifest: Manifest; ids: string[] } {
  const root = temporaryRoot()
  const store = initializedStore(join(root, 'timeline-data'))
  store.update(update)
  const target = join(root, 'public')
  store.prepare(target)
  const read = (file: string): unknown =>
    JSON.parse(readFileSync(join(target, file), 'utf8'))
  const manifest = manifestSchema.parse(read('manifest.json'))
  const ids = manifest.months.flatMap(({ filename }) =>
    (read(filename) as { events: TimelineEvent[] }).events.map((event) => event.id),
  )
  return { manifest, ids }
}

const eventOn = (day: number): TimelineEvent => {
  const localDate = `2026-11-${day}`
  return opening({
    id: `repo:42:pr_opened:${day}`,
    resource: { number: day },
    timestamp: `${localDate}T12:00:00Z`,
    localDate,
    url: `https://github.com/example/project/pull/${day}`,
    sourceRefs: [{ source: 'rest-search', id: `pr:${day}:opened` }],
  })
}

const consulted = (from: string, to: string): Coverage => ({
  source: 'rest-search',
  from,
  to,
  status: 'consulted',
  reasons: [],
})
const november = consulted('2026-11-01', '2026-11-30')

it.each([
  [null, null, [30, 20, 10]],
  ['2026-10-15', '2026-12-15', [30, 20, 10]],
  ['2026-11-20', null, [30, 20]],
  [null, '2026-11-20', [20, 10]],
  ['2026-11-20', '2026-11-20', [20]],
])('publishes only the actions from %s through %s', (from, through, days) => {
  const events = [10, 20, 30].map(eventOn)

  const { manifest, ids } = published({ events, window: { from, through } })

  expect(ids).toEqual(days.map((day) => `repo:42:pr_opened:${day}`))
  expect(manifest.months.map((month) => month.count)).toEqual([days.length])
})

it.each([
  [null, null, [['2026-11-01', '2026-11-30']]],
  ['2026-11-05', '2026-11-25', [['2026-11-05', '2026-11-25']]],
  ['2026-11-30', null, [['2026-11-30', '2026-11-30']]],
  [null, '2026-11-01', [['2026-11-01', '2026-11-01']]],
])('publishes only the coverage from %s through %s', (from, through, ranges) => {
  const { manifest } = published({ coverage: [november], window: { from, through } })

  const coverage = manifest.months.flatMap((month) => month.coverage)
  expect(coverage.map((record) => [record.from, record.to])).toEqual(ranges)
})

it('leaves out coverage that ends before the window or starts after it', () => {
  const window = { from: '2026-11-10', through: '2026-11-20' }
  const coverage: Coverage[] = [
    consulted('2026-11-01', '2026-11-09'),
    { ...consulted('2026-11-10', '2026-11-10'), source: 'rest-events' },
    { ...consulted('2026-11-20', '2026-11-20'), source: 'gharchive' },
    consulted('2026-11-21', '2026-11-30'),
  ]

  const { manifest } = published({ coverage, window })

  expect(manifest.months[0].coverage.map((record) => record.source)).toEqual([
    'gharchive',
    'rest-events',
  ])
})

it.each([
  ['2026-12-01', null],
  [null, '2026-10-31'],
])('leaves out a month outside the window from %s through %s', (from, through) => {
  const { manifest } = published({
    events: [eventOn(30)],
    coverage: [november],
    window: { from, through },
  })

  expect(manifest.months).toEqual([])
  expect(manifest.repositories).toBeNull()
})

it.each([
  ['2026-11-10', null],
  [null, '2026-11-10'],
])('leaves out a month that is empty from %s through %s', (from, through) => {
  const day = from ? '2026-11-05' : '2026-11-15'

  const { manifest } = published({
    coverage: [consulted(day, day)],
    window: { from, through },
  })

  expect(manifest.months).toEqual([])
})

it('keeps a whole month that has neither actions nor coverage', () => {
  const root = temporaryRoot()
  const store = initializedStore(join(root, 'timeline-data'))
  store.update({ events: [eventOn(30)], window: { from: null, through: null } })
  store.remove('repo:42:pr_opened:30')

  store.prepare(join(root, 'public'))

  const file = readFileSync(join(root, 'public', 'manifest.json'), 'utf8')
  const { months, repositories } = manifestSchema.parse(JSON.parse(file))
  expect(months.map(({ month, count }) => [month, count])).toEqual([['2026-11', 0]])
  expect(repositories).toBeNull()
})

it('warns about an identity conflict in one of several periods', () => {
  const conflict: Coverage = {
    ...consulted('2026-11-10', '2026-11-10'),
    status: 'partial',
    reasons: ['identity-conflict'],
  }
  const window = { from: null, through: null }
  const others = [
    consulted('2026-11-01', '2026-11-09'),
    consulted('2026-10-01', '2026-10-31'),
  ]

  const conflicting = published({ window, coverage: [...others, conflict] })
  const settled = published({ window, coverage: others })

  expect(conflicting.manifest.gaps).toEqual(['Unresolved event identity conflict'])
  expect(settled.manifest.gaps).toEqual([])
})
