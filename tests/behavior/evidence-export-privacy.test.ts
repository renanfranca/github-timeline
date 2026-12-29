import { createHash } from 'node:crypto'

import { expect, it } from 'vitest'

import { analysisHashes } from '../../scripts/timeline/analysis-keys'
import { action } from '../fixtures/context-activity'
import {
  type Record,
  active,
  isExported,
  mentions,
  removed,
  sha,
  storeWithRemovals,
  temporaryRoot,
  unnumbered,
  wholeMonth,
} from '../fixtures/removed-evidence'
import { evidence, initializedStore } from '../fixtures/stored-evidence'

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
