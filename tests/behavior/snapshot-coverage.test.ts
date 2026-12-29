import { expect, it } from 'vitest'

import type { Snapshot } from '../../scripts/timeline/adapters/snapshot-store'
import { initializedStore } from '../fixtures/stored-evidence'
import { temporaryRoots } from '../fixtures/temporary-roots'

type Coverage = Snapshot['manifest']['months'][number]['coverage'][number]

const temporaryRoot = temporaryRoots('timeline-coverage-')
const missedWindow = ['events-missed-window', 'events-retention-limit']

const partial = (
  source: Coverage['source'],
  [first, last]: [number, number],
  reasons: Coverage['reasons'],
): Coverage => ({ ...consulted(source, [first, last]), status: 'partial', reasons })

function consulted(
  source: Coverage['source'],
  [first, last]: [number, number],
): Coverage {
  const day = (number: number): string => '2026-11-' + String(number).padStart(2, '0')
  return { source, from: day(first), to: day(last), status: 'consulted', reasons: [] }
}

// The coverage of November after storing each record in its own update.
function coverageAfter(...records: Coverage[]): Coverage[] {
  const store = initializedStore(temporaryRoot())
  records.forEach((record) => store.update({ coverage: [record] }))
  return store.validate().manifest.months[0].coverage
}

it('keeps what the feed already answered when a later attempt misses its window', () => {
  const answered = partial('rest-events', [10, 20], ['events-failed'])

  expect(coverageAfter(answered, partial('rest-events', [1, 30], missedWindow))).toEqual([
    partial('rest-events', [1, 9], missedWindow),
    answered,
    partial('rest-events', [21, 30], missedWindow),
  ])
})

it('joins consulted ranges that touch each other', () => {
  expect(
    coverageAfter(
      partial('rest-search', [1, 30], ['search-failed']),
      consulted('rest-search', [10, 15]),
      consulted('rest-search', [16, 20]),
    ),
  ).toEqual([
    partial('rest-search', [1, 9], ['search-failed']),
    consulted('rest-search', [10, 20]),
    partial('rest-search', [21, 30], ['search-failed']),
  ])
})

it('keeps the diagnostic of an archive sample once, beside the declared month', () => {
  const declared = partial(
    'gharchive',
    [1, 30],
    ['archive-declared-full', 'unsupported-event'],
  )
  const diagnostic = partial('gharchive', [5, 5], ['archive-invalid-record'])

  expect(coverageAfter(declared, diagnostic, diagnostic)).toEqual([declared, diagnostic])
})

it('replaces the coverage of a recovered source without touching another source', () => {
  expect(
    coverageAfter(
      partial('rest-events', [1, 5], ['events-failed']),
      consulted('gharchive', [1, 30]),
      consulted('rest-events', [1, 30]),
    ),
  ).toEqual([consulted('gharchive', [1, 30]), consulted('rest-events', [1, 30])])
})
