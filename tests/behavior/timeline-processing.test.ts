// @vitest-environment jsdom
import { expect, it } from 'vitest'

import type { Manifest } from '../../src/timeline/dataset'
import type { TimelineEvent } from '../../src/timeline/events'
import { monthRows } from '../fakes/published-fetch'
import { click, settle, subjects, timelinePages, waitUntil } from '../fakes/timeline-page'
import { opening } from '../fixtures/activity'

const newPage = timelinePages()

const monthRow = (id: string, month: string): TimelineEvent =>
  opening({
    id,
    subject: id,
    localDate: `${month}-15`,
    timestamp: `${month}-15T12:00:00Z`,
  })

const rowsFor = (month: string, count: number): TimelineEvent[] =>
  monthRows(month, count, monthRow)

it('fetches each admitted month once before announcing an exhausted search', async () => {
  const { server, start } = newPage()
  const months = ['2026-12', '2026-11', '2026-10', '2026-09']
  const rows = months.map((month) => rowsFor(month, 300))
  server.publish({
    [months[2]]: rows[2],
    [months[0]]: rows[0],
    [months[3]]: rows[3],
    [months[1]]: rows[1],
  })
  const release = server.deferMonthOnce(months[3])

  const view = await start('?q=nonexistent')
  await waitUntil(() => server.requestedMonths.length === months.length)
  expect(server.requestedMonths).toEqual(months)
  expect(view.text()).toContain('Loading activity…')
  expect(view.text()).not.toContain('No matching activity in the published data.')
  release()
  await settle(view)

  expect(subjects(view)).toEqual([])
  expect(view.text()).toContain('No matching activity in the published data.')
  expect(view.text()).toContain('End of available results.')
})

it('consumes unused matching rows without re-fetching the month', async () => {
  const { server, open } = newPage()
  const december = rowsFor('2026-12', 65)
  const excluded = [
    opening({
      id: 'star',
      type: 'star',
      resource: {},
      subject: 'Hidden star',
      localDate: '2026-12-14',
      timestamp: '2026-12-14T12:00:00Z',
    }),
    opening({
      id: 'fork',
      type: 'fork',
      resource: { fork: { name: 'renanfranca/project' } },
      subject: 'Hidden fork',
      localDate: '2026-12-14',
      timestamp: '2026-12-14T12:00:00Z',
    }),
  ].reverse()
  const november = rowsFor('2026-11', 8)
  server.publish({ '2026-12': [...december, ...excluded], '2026-11': november })

  const view = await open()
  expect(subjects(view)).toEqual(december.slice(0, 30).map((item) => item.subject))
  expect(server.requestedMonths).toEqual(['2026-12'])
  await click(view, 'Load more')
  expect(subjects(view)).toEqual(december.slice(0, 60).map((item) => item.subject))
  expect(server.requestedMonths).toEqual(['2026-12'])
  await click(view, 'Load more')
  expect(subjects(view)).toEqual([...december, ...november].map((item) => item.subject))
  expect(server.requestedMonths).toEqual(['2026-12', '2026-11'])
})

it('retries the missing month without re-fetching the verified prefix', async () => {
  const { server, open } = newPage()
  const december = rowsFor('2026-12', 30)
  const november = rowsFor('2026-11', 8)
  server.publish({ '2026-12': december, '2026-11': november })
  server.failMonthOnce('2026-11')

  const view = await open()
  await click(view, 'Load more')
  expect(subjects(view)).toEqual(december.map((item) => item.subject))
  expect(view.text()).toContain('Could not load all requested data.')
  await click(view, 'Retry')

  expect(subjects(view)).toEqual([...december, ...november].map((item) => item.subject))
  expect(server.requestedMonths).toEqual(['2026-12', '2026-11', '2026-11'])
  expect(server.manifestRequests).toBe(2)
})

it('rebuilds the matching prefix when the published window changes during recovery', async () => {
  const { server, open } = newPage()
  const december = rowsFor('2026-12', 30)
  const november = rowsFor('2026-11', 8)
  const months = { '2026-12': december, '2026-11': november }
  server.publish(months)
  server.failMonthOnce('2026-11')

  const view = await open()
  await click(view, 'Load more')
  expect(subjects(view)).toEqual(december.map((item) => item.subject))
  server.publish(months, { window: { from: '2026-11-01', through: '2026-12-14' } })
  await click(view, 'Retry')

  expect(subjects(view)).toEqual(november.map((item) => item.subject))
  expect(server.requestedMonths).toEqual(['2026-12', '2026-11', '2026-11'])
})

const dated = (id: string, subject: string, localDate: string): TimelineEvent =>
  opening({ id, subject, localDate, timestamp: `${localDate}T12:00:00Z` })

it('intersects search, type, repository and clipped interval without duplicates', async () => {
  const { server, open } = newPage()
  const elsewhere = {
    repository: { id: 50, name: 'different/project' },
    url: 'https://github.com/different/project/pull/7',
  }
  const december = [
    dated('both', 'Needle newest', '2026-12-15'),
    { ...dated('closed', 'Needle closed', '2026-12-15'), type: 'pr_closed' },
    { ...dated('elsewhere', 'Needle elsewhere', '2026-12-15'), ...elsewhere },
    dated('unrelated', 'Unrelated', '2026-12-15'),
  ] as TimelineEvent[]
  const november = [
    dated('both', 'Needle duplicate', '2026-11-30'),
    dated('older', 'Needle older', '2026-11-15'),
    dated('hidden', 'Needle outside', '2026-11-01'),
  ]
  server.publish(
    { '2026-12': december, '2026-11': november },
    { window: { from: '2026-11-10', through: '2026-12-31' } },
  )

  const view = await open(
    '?from=2026-11-01&to=2026-12-15&type=pr_opened&repo=EXAMPLE%2FPROJECT&q=nEeDlE',
  )

  expect(subjects(view)).toEqual(['Needle newest', 'Needle older'])
  expect(server.requestedMonths).toEqual(['2026-12', '2026-11'])
})

it('asks for a later reload when the published data version is unsupported', async () => {
  const { server, open } = newPage()
  server.publish({}, { version: 99 as unknown as Manifest['version'] })

  const view = await open()

  expect(view.text()).toContain(
    'This page does not support the published data version. Reload the page later.',
  )
  expect(view.text()).not.toContain('Could not load all requested data.')
  expect(server.requestedMonths).toEqual([])
})
