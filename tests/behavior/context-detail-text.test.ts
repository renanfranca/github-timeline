import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { opening } from '../fixtures/activity'
import { capture, contextStores, details, renan } from '../fixtures/context-store'

const temporaryStore = contextStores()
const event = opening()
const describedAt = (day: string, body: string) =>
  capture(
    [event],
    { number: 7, user: renan, body },
    {
      capturedAt: day + 'T13:00:00Z',
      day,
      kind: 'detail',
      identity: '/repos/example/project/pulls/7',
    },
  )
const first = describedAt('2026-11-30', 'Original description')
const edited = describedAt('2026-12-02', 'Edited description')

it.each([
  ['first', [first, edited]],
  ['last', [edited, first]],
])('publishes the earliest text and its date when it is stored %s', (_, captures) => {
  const { store, target } = temporaryStore()
  store.update({ events: [event] })
  captures.forEach((item) => store.update({ captures: [item] }))

  store.prepare(target)

  expect(details(target)).toEqual([
    {
      id: event.id,
      kind: 'pr',
      text: 'Original description',
      capturedAt: '2026-11-30T13:00:00Z',
    },
  ])
})

const body = 'a'.repeat(19_999) + '😀' + 'b'.repeat(5000)

function storeWithLongText() {
  const fixture = temporaryStore()
  const captures = [capture([event], { number: 7, user: renan, body })]
  const { sources } = fixture.store.update({ events: [event], captures })
  return { ...fixture, sources }
}

it('cuts a long text at the limit without splitting a character', () => {
  const { store, target } = storeWithLongText()

  store.prepare(target)

  const [detail] = details(target)
  expect(detail.text).toBe('a'.repeat(19_999) + '😀')
  expect(detail.truncated).toBe(true)
})

it('keeps the complete source of a long text', () => {
  const { store, sources } = storeWithLongText()
  const file = join(store.root, 'source-objects', sources[0].digest + '.json')

  expect(store.read().sources.map(({ record }) => record.body)).toEqual([body])
  expect(readFileSync(file, 'utf8')).toContain('b'.repeat(5000))
})
