// @vitest-environment jsdom
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it } from 'vitest'

import Timeline from '../../docs/components/Timeline.vue'
import type { Manifest } from '../../src/timeline/dataset'
import type { TimelineEvent } from '../../src/timeline/events'
import {
  FakePublishedFetch,
  installTimelineDomStubs,
  monthRows,
} from '../fakes/published-fetch'
import { opening } from '../fixtures/activity'

let wrapper: VueWrapper | undefined
let server: FakePublishedFetch
let restoreDom: () => void

beforeEach(() => {
  server = new FakePublishedFetch()
  restoreDom = installTimelineDomStubs()
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  server.restore()
  restoreDom()
})

const monthRow = (id: string, month: string): TimelineEvent =>
  opening({
    id,
    subject: id,
    localDate: `${month}-15`,
    timestamp: `${month}-15T12:00:00Z`,
  })

const rowsFor = (month: string, count: number): TimelineEvent[] =>
  monthRows(month, count, monthRow)

async function waitUntil(check: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    await flushPromises()
    if (check()) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

async function settle(view: VueWrapper): Promise<void> {
  await waitUntil(() => !view.text().includes('Loading activity…'))
}

async function open(query = '', wait = true): Promise<VueWrapper> {
  window.history.replaceState({}, '', `/${query}`)
  wrapper = mount(Timeline, { props: { locale: 'en' }, attachTo: document.body })
  if (wait) await settle(wrapper)
  else await flushPromises()

  return wrapper
}

function subjects(view: VueWrapper): string[] {
  return view.findAll('.event-row a').map((link) => link.text())
}

async function click(view: VueWrapper, name: string): Promise<void> {
  const button = view.findAll('button').find((item) => item.text() === name)
  expect(button).toBeDefined()
  await button!.trigger('click')
  await settle(view)
}

it('fetches each admitted month once before announcing an exhausted search', async () => {
  const months = ['2026-12', '2026-11', '2026-10', '2026-09']
  const rows = months.map((month) => rowsFor(month, 300))
  server.publish({
    [months[2]]: rows[2],
    [months[0]]: rows[0],
    [months[3]]: rows[3],
    [months[1]]: rows[1],
  })
  const release = server.deferMonthOnce(months[3])

  const view = await open('?q=nonexistent', false)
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

it('intersects search, type, repository and clipped interval without duplicates', async () => {
  const december = rowsFor('2026-12', 4).map((item) => ({
    ...item,
    subject: `Needle ${item.id}`,
  }))
  december[1].repository = { id: 50, name: 'different/project' }
  december[1].url = 'https://github.com/different/project/pull/7'
  december[2].type = 'pr_closed'
  december[3].subject = 'Unrelated'
  const november = [
    opening({
      id: december[0].id,
      subject: 'Needle duplicate',
      localDate: '2026-11-30',
      timestamp: '2026-11-30T12:00:00Z',
    }),
    opening({
      id: 'older',
      subject: 'Needle older',
      localDate: '2026-11-15',
      timestamp: '2026-11-15T12:00:00Z',
    }),
    opening({
      id: 'hidden',
      subject: 'Needle outside',
      localDate: '2026-11-01',
      timestamp: '2026-11-01T12:00:00Z',
    }),
  ]
  server.publish(
    { '2026-12': december, '2026-11': november },
    { window: { from: '2026-11-10', through: '2026-12-31' } },
  )

  const view = await open(
    '?from=2026-11-01&to=2026-12-15&type=pr_opened&repo=EXAMPLE%2FPROJECT&q=nEeDlE',
  )
  expect(subjects(view)).toEqual(['Needle 2026-12-000', 'Needle older'])
  expect(server.requestedMonths).toEqual(['2026-12', '2026-11'])
})

it('asks for a later reload when the published data version is unsupported', async () => {
  server.publish({}, { version: 99 as unknown as Manifest['version'] })

  const view = await open()

  expect(view.text()).toContain(
    'This page does not support the published data version. Reload the page later.',
  )
  expect(view.text()).not.toContain('Could not load all requested data.')
  expect(server.requestedMonths).toEqual([])
})
