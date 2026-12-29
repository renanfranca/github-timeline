import { createHash } from 'node:crypto'

import { expect, it } from 'vitest'

import type { SnapshotStore } from '../../scripts/timeline/adapters/snapshot-store'
import type { Capture } from '../../scripts/timeline/adapters/source-store'
import { analysisHashes } from '../../scripts/timeline/analysis-keys'
import { logicalHash } from '../../scripts/timeline/known-events'
import type { TimelineEvent } from '../../src/timeline/events'
import { action, project } from '../fixtures/context-activity'
import { evidence, initializedStore, patchManifest } from '../fixtures/stored-evidence'
import { temporaryRoots } from '../fixtures/temporary-roots'

const temporaryRoot = temporaryRoots('timeline-export-privacy-')
const sha = 'c'.repeat(40)
const other = { id: 43, name: 'example/other' }
const removed = [
  action('issue_opened', { number: 7 }),
  action('commit', { sha }),
  action('star', {} as TimelineEvent['resource']),
]
const active = action('issue_opened', { number: 8 })
const elsewhere = action('issue_opened', { number: 8 }, other)
const unnumbered = action('issue_opened', { number: 8 }, { name: 'example/unnumbered' })
const events = [...removed, active, elsewhere, unnumbered]
const wholeMonth = { from: '2026-11-01', to: '2026-11-30' }
type Record = Capture['record']

function storeWithRemovals(captures: Capture[] = []): SnapshotStore {
  const store = initializedStore(temporaryRoot())
  store.update({ events, captures })
  removed.forEach((event) => store.remove(event.id))
  return store
}

function isExported(store: SnapshotStore, capture: Capture): boolean {
  store.update({ captures: [capture] })
  return store.export(wholeMonth).records.length > 0
}

const mentions = (record: Record, event = active): boolean =>
  isExported(storeWithRemovals(), evidence({ record, events: [event] }))

it('leaves keys that later versions can still compare', () => {
  const hash = (...parts: unknown[]): string =>
    createHash('sha256').update(JSON.stringify(parts)).digest('hex')
  const upper = { id: 42, name: 'Example/Project' }
  const repository = hash('repository', 'example/project')

  expect(analysisHashes(action('issue_opened', { number: 7 }, upper))).toEqual([
    hash(42, 'number', 7),
    hash('example/project', 'number', 7),
    repository,
  ])
  expect(analysisHashes(action('commit', { sha: 'C'.repeat(40) }, upper))).toEqual([
    hash(42, 'sha', sha),
    hash('example/project', 'sha', sha),
    repository,
  ])
  expect(analysisHashes(unnumbered)).toHaveLength(2)
})

it.each<[string, Record]>([
  ['its number', { number: 7 }],
  ['its number inside a list', { items: [{ issue: { number: 7 } }] }],
  ['its number inside a payload', { payload: { issue: { number: 7 } } }],
  ['its number inside a payload stored as text', { payload: '{"issue":{"number":7}}' }],
  ['its hash', { sha }],
  ['its hash as a head', { head: sha }],
  ['its hash as a base, in another letter case', { before: 'C'.repeat(40) }],
  ['its hash inside a head', { head: { sha } }],
])('does not export a record that mentions a removed action by %s', (_, record) => {
  expect(mentions(record)).toBe(false)
})

it.each<[string, Record]>([
  ['another number', { number: 8 }],
  ['the number as another field', { id: 7 }],
  ['the number in a text', { body: '{"number":7}' }],
  ['the hash as another field', { ref: sha }],
  ['a broken payload', { payload: '{"number":7' }],
  ['nothing', { value: null }],
])('exports a record that has %s', (_, record) => {
  expect(mentions(record)).toBe(true)
})

it.each<[string, Record, TimelineEvent, boolean]>([
  ['of another repository', {}, elsewhere, true],
  [
    'whose origin has the number of the repository',
    { repo: { id: 42 } },
    elsewhere,
    false,
  ],
  ['whose repository has the number', { repository: { id: 42 } }, elsewhere, false],
  [
    'whose origin has only its name, when numbers are known',
    { repo: { name: project.name } },
    elsewhere,
    true,
  ],
  ['whose origin has its name', { repo: { name: 'Example/Project' } }, unnumbered, false],
  [
    'whose repository has its full name',
    { repository: { full_name: project.name } },
    unnumbered,
    false,
  ],
  [
    'whose names are not text',
    { repo: { name: 12 }, repository: { id: 'x' } },
    unnumbered,
    true,
  ],
  [
    'whose address is of the repository',
    { repository_url: 'https://api.github.com/repos/Example/Project' },
    unnumbered,
    false,
  ],
])(
  'decides on the number of a removed action in a record %s',
  (_, origin, event, exported) => {
    expect(mentions({ number: 7, ...origin }, event)).toBe(exported)
  },
)

it('prefers the address in the record to the address that was consulted', () => {
  const identity = '/repos/example/project/issues/7'
  const consulted = (record: Record): boolean =>
    isExported(storeWithRemovals(), evidence({ identity, record, events: [unnumbered] }))

  expect(consulted({ number: 7 })).toBe(false)
  expect(consulted({ number: 7, repository_url: 'x/repos/example/other' })).toBe(true)
  expect(consulted({ number: 7, repository_url: null })).toBe(false)
})

it('does not export what was already stored about a removed action', () => {
  const store = storeWithRemovals(
    [
      [removed[2]],
      [active, removed[2]],
      [action('issue_closed', { number: 7 })],
      [active],
    ].map((described, index) =>
      evidence({ identity: String(index), record: { title: index }, events: described }),
    ),
  )

  expect(store.export(wholeMonth).records.map(({ record }) => record)).toEqual([
    { title: 3 },
  ])
})

it('does not export a removed action through another record with the same content', () => {
  const record = { title: 'Shared' }
  const store = storeWithRemovals([
    evidence({ identity: '1', record, events: [active] }),
    evidence({ identity: '2', record, events: [removed[2]] }),
  ])

  expect(store.export(wholeMonth).records).toEqual([])
})

it('does not export another action on a removed number', () => {
  const store = initializedStore(temporaryRoot())
  const closed = action('issue_closed', { number: 7 })
  const record = { title: 'Closed' }
  store.update({ events: [removed[0], closed] })
  const before = isExported(store, evidence({ record, events: [closed] }))

  store.remove(removed[0].id)

  expect([before, store.export(wholeMonth).records.length]).toEqual([true, 0])
  expect(store.export(wholeMonth).events.map(({ id }) => id)).toEqual([closed.id])
})

it.each<[string, Partial<Capture>, boolean]>([
  ['without any repository', {}, false],
  [
    'of the repository of a removed action',
    { record: { repo: { name: project.name } } },
    false,
  ],
  ['of another repository', { record: { repo: { name: other.name } } }, true],
  [
    'of another repository, but known as removed',
    { record: { repo: { name: other.name } }, suppressed: true },
    false,
  ],
  [
    'to retry in the repository of a removed action',
    { events: [active], retryable: true },
    false,
  ],
  ['to retry in another repository', { events: [elsewhere], retryable: true }, true],
])('treats with care an unexplained record %s', (_, overrides, exported) => {
  expect(isExported(storeWithRemovals(), evidence(overrides))).toBe(exported)
})

it('exports an unexplained record when nothing was removed', () => {
  expect(isExported(initializedStore(temporaryRoot()), evidence())).toBe(true)
})

it('exports no unexplained record while an old removal has no analysis keys', () => {
  const root = temporaryRoot()
  const store = initializedStore(root)
  patchManifest(root, (manifest) => ({
    ...manifest,
    collector: { recentFrom: null, settled: {}, exclusions: [logicalHash('gone')] },
  }))
  const record = { repo: { name: other.name } }

  expect(isExported(store, evidence({ record }))).toBe(false)
})
