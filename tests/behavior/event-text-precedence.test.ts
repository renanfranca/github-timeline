import { expect, it } from 'vitest'

import { reconcile } from '../../src/timeline/reconcile'
import { opening } from '../fixtures/activity'

it('keeps the previous subject only when asked to preserve existing facts', () => {
  const archived = opening({ sourceRefs: [{ source: 'gharchive', id: '900' }] })
  const searched = opening({ subject: 'New subject' })

  expect(
    reconcile([archived], [searched], true).events.map((event) => event.subject),
  ).toEqual(['Add timeline'])
  expect(reconcile([archived], [searched]).events.map((event) => event.subject)).toEqual([
    'New subject',
  ])
})

it('keeps a Search subject when a less authoritative archive record arrives', () => {
  const archived = opening({
    subject: 'New subject',
    sourceRefs: [{ source: 'gharchive', id: '900' }],
  })

  expect(reconcile([opening()], [archived]).events.map((event) => event.subject)).toEqual(
    ['Add timeline'],
  )
})

it('prefers the Events subject over the archive subject in either arrival order', () => {
  const feed = opening({
    subject: 'Feed subject',
    sourceRefs: [{ source: 'rest-events', id: '900' }],
  })
  const archive = opening({
    subject: 'Archive subject',
    sourceRefs: [{ source: 'gharchive', id: '900' }],
  })

  expect(reconcile([feed], [archive]).events.map((event) => event.subject)).toEqual([
    'Feed subject',
  ])
  expect(reconcile([archive], [feed]).events.map((event) => event.subject)).toEqual([
    'Feed subject',
  ])
})
