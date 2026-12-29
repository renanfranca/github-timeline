import { expect, it } from 'vitest'

import type { Capture } from '../../scripts/timeline/adapters/source-store'
import { logicalHash } from '../../scripts/timeline/known-events'
import type { TimelineEvent } from '../../src/timeline/events'
import { project } from '../fixtures/context-activity'
import {
  type Record,
  active,
  elsewhere,
  isExported,
  mentions,
  other,
  storeWithRemovals,
  temporaryRoot,
  unnumbered,
} from '../fixtures/removed-evidence'
import { evidence, initializedStore, patchManifest } from '../fixtures/stored-evidence'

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
