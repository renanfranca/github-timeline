import { expect, it } from 'vitest'

import type { Capture } from '../../scripts/timeline/adapters/source-store'
import type { TimelineEvent } from '../../src/timeline/events'
import { action } from '../fixtures/context-activity'
import { evidence, initializedStore, rewriteIndex } from '../fixtures/stored-evidence'
import { temporaryRoots } from '../fixtures/temporary-roots'

const temporaryRoot = temporaryRoots('timeline-export-period-')
const period = { from: '2026-11-10', to: '2026-11-20' }
const on = (day: string, number = 7): TimelineEvent => ({
  ...action('issue_opened', { number }),
  localDate: day,
  timestamp: day + 'T12:00:00Z',
})

it('exports the actions of the period, with its first and last days', () => {
  const store = initializedStore(temporaryRoot())
  const days = ['2026-11-09', '2026-11-10', '2026-11-20', '2026-11-21']
  store.update({ events: days.map((day, index) => on(day, index + 1)) })

  const exported = store.export(period)

  expect(exported.events.map((event) => event.localDate)).toEqual([
    '2026-11-20',
    '2026-11-10',
  ])
  expect({ from: exported.from, to: exported.to }).toEqual(period)
})

it.each<[string, Partial<Capture>, boolean]>([
  ['the day before the period', { day: '2026-11-09' }, false],
  ['its first day', { day: '2026-11-10' }, true],
  ['its last day', { day: '2026-11-20' }, true],
  ['the day after it', { day: '2026-11-21' }, false],
  ['an unknown day', { day: '2026-11-15', dateUnknown: true }, false],
  [
    'a range that ends before it',
    { actionRange: { from: '2026-11-01', to: '2026-11-09' } },
    false,
  ],
  [
    'a range that ends on its first day',
    { actionRange: { from: '2026-11-01', to: '2026-11-10' } },
    true,
  ],
  [
    'a range that starts on its last day',
    { actionRange: { from: '2026-11-20', to: '2026-11-30' } },
    true,
  ],
  [
    'a range that starts after it',
    { day: '2026-11-15', actionRange: { from: '2026-11-21', to: '2026-11-30' } },
    false,
  ],
])('selects a record by its own date: %s', (_, overrides, exported) => {
  const store = initializedStore(temporaryRoot())
  store.update({ captures: [evidence(overrides)] })

  expect(store.export(period).records).toHaveLength(exported ? 1 : 0)
})

it('selects a record by any action that it describes', () => {
  const described = (days: string[]): number => {
    const store = initializedStore(temporaryRoot())
    const events = days.map((day, index) => on(day, index + 1))
    const capture = evidence({ day: '2026-12-01', events })
    store.update({ events, captures: [capture] })
    return store.export(period).records.length
  }

  expect(described(['2026-11-09', '2026-11-21'])).toBe(0)
  expect(described(['2026-11-09', '2026-11-10'])).toBe(1)
  expect(described(['2026-11-20', '2026-11-21'])).toBe(1)
})

it('exports equal contents once, with where each one came from', () => {
  const root = temporaryRoot()
  const store = initializedStore(root)
  const event = on('2026-11-15')
  const captures = ['1', '2'].map((identity) =>
    evidence({ identity, day: '2026-11-15', events: [event] }),
  )
  const stored = store.update({ events: [event], captures })
  const unaccepted = on('2026-11-16', 9)
  rewriteIndex(root, stored, (entries) =>
    entries.map((entry) => ({ ...entry, events: [event, unaccepted] })),
  )
  store.recover()

  const { records } = store.export(period)

  const { capturedAt, day, kind, source } = captures[0]
  const origin = { capturedAt, day, kind, source, logicalIds: [event.id] }
  expect(records).toEqual([
    {
      digest: stored.sources[0].digest,
      record: { id: '900' },
      provenance: [
        { ...origin, identity: '1' },
        { ...origin, identity: '2' },
      ],
    },
  ])
})
