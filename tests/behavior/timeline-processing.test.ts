// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import Timeline from '../../docs/components/Timeline.vue'
import { getManifest, getMonth } from '../../docs/components/timeline/data-access'
import { filterEvents } from '../../src/timeline/filters'
import { monthFilename, UnsupportedVersionError, type Manifest } from '../../src/timeline/dataset'
import type { TimelineEvent } from '../../src/timeline/events'
import { opening } from '../fixtures/activity'

vi.mock('vitepress', () => ({ withBase: (path: string) => path }))
vi.mock('../../docs/components/timeline/data-access', () => ({
  getManifest: vi.fn(), getMonth: vi.fn(),
}))
vi.mock('../../src/timeline/filters', async importOriginal => {
  const actual = await importOriginal<typeof import('../../src/timeline/filters')>()
  return { ...actual, filterEvents: vi.fn(actual.filterEvents) }
})

let wrapper: VueWrapper | undefined

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('IntersectionObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 5000, 0, 0))
})
afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function monthRows(month: string, count: number) {
  return Array.from({ length: count }, (_, index) => {
    const id = month + '-' + String(index).padStart(3, '0')
    return opening({ id, subject: id, localDate: month + '-15', timestamp: month + '-15T12:00:00Z' })
  })
}

function published(months: Record<string, TimelineEvent[]>): Manifest {
  const manifest: Manifest = {
    version: 2, lastUpdated: null, gaps: [], repositories: null,
    months: Object.entries(months).map(([month, rows]) => ({
      month, filename: monthFilename(month), count: rows.length, digest: 'a'.repeat(64), coverage: [],
    })),
  }
  vi.mocked(getManifest).mockResolvedValue(manifest)
  vi.mocked(getMonth).mockImplementation(async entry => months[entry.month])
  return manifest
}

async function open(query = '') {
  window.history.replaceState({}, '', '/' + query)
  wrapper = mount(Timeline, { props: { locale: 'en' }, attachTo: document.body })
  await flushPromises()
  return wrapper
}

function visitedIds() {
  return vi.mocked(filterEvents).mock.calls.flatMap(([rows]) => rows.map(row => row.id))
}

function subjects(view: VueWrapper) {
  return view.findAll('.event-row a').map(link => link.text())
}

function requestedMonths() {
  return vi.mocked(getMonth).mock.calls.map(([entry]) => entry.month)
}

async function click(view: VueWrapper, name: string) {
  const button = view.findAll('button').find(button => button.text() === name)
  expect(button).toBeDefined()
  await button!.trigger('click')
  await flushPromises()
}

it('examines each admitted row once before announcing an exhausted search', async () => {
  const months = ['2026-12', '2026-11', '2026-10', '2026-09']
  const rows = months.map(month => monthRows(month, 300))
  published({ [months[2]]: rows[2], [months[0]]: rows[0], [months[3]]: rows[3], [months[1]]: rows[1] })
  let release!: (rows: TimelineEvent[]) => void
  vi.mocked(getMonth).mockImplementationOnce(async () => rows[0])
    .mockImplementationOnce(async () => rows[1])
    .mockImplementationOnce(async () => rows[2])
    .mockImplementationOnce(() => new Promise(resolve => { release = resolve }))

  const view = await open('?q=nonexistent')
  expect(requestedMonths()).toEqual(months)
  expect(view.text()).toContain('Loading activity…')
  expect(view.text()).not.toContain('No matching activity in the published data.')
  release(rows[3])
  await flushPromises()

  expect(subjects(view)).toEqual([])
  expect(view.text()).toContain('No matching activity in the published data.')
  expect(view.text()).toContain('End of available results.')
  expect(visitedIds()).toEqual(rows.flat().map(row => row.id))
})

it('consumes unused matching rows without re-examining the month', async () => {
  const december = monthRows('2026-12', 65)
  const excluded = [
    opening({ id: 'star', type: 'star', resource: {}, subject: 'Hidden star', localDate: '2026-12-14', timestamp: '2026-12-14T12:00:00Z' }),
    opening({ id: 'fork', type: 'fork', resource: { fork: { name: 'renanfranca/project' } }, subject: 'Hidden fork', localDate: '2026-12-14', timestamp: '2026-12-14T12:00:00Z' }),
  ].reverse()
  const november = monthRows('2026-11', 8)
  published({ '2026-12': [...december, ...excluded], '2026-11': november })

  const view = await open()
  expect(subjects(view)).toEqual(december.slice(0, 30).map(row => row.subject))
  expect(requestedMonths()).toEqual(['2026-12'])
  expect(visitedIds()).toEqual([...december, ...excluded].map(row => row.id))
  await click(view, 'Load more')
  expect(subjects(view)).toEqual(december.slice(0, 60).map(row => row.subject))
  expect(requestedMonths()).toEqual(['2026-12'])
  expect(visitedIds()).toEqual([...december, ...excluded].map(row => row.id))
  await click(view, 'Load more')
  expect(subjects(view)).toEqual([...december, ...november].map(row => row.subject))
  expect(requestedMonths()).toEqual(['2026-12', '2026-11'])
  expect(visitedIds()).toEqual([...december, ...excluded, ...november].map(row => row.id))
})

it('retries the missing month without re-examining the verified prefix of an unchanged manifest', async () => {
  const december = monthRows('2026-12', 30)
  const november = monthRows('2026-11', 8)
  published({ '2026-12': december, '2026-11': november })
  vi.mocked(getMonth).mockResolvedValueOnce(december).mockRejectedValueOnce(new Error('Unavailable'))

  const view = await open()
  await click(view, 'Load more')
  expect(subjects(view)).toEqual(december.map(row => row.subject))
  expect(view.text()).toContain('Could not load all requested data.')
  expect(visitedIds()).toEqual(december.map(row => row.id))
  await click(view, 'Retry')

  expect(subjects(view)).toEqual([...december, ...november].map(row => row.subject))
  expect(requestedMonths()).toEqual(['2026-12', '2026-11', '2026-11'])
  expect(getManifest).toHaveBeenCalledTimes(2)
  expect(visitedIds()).toEqual([...december, ...november].map(row => row.id))
})

it('rebuilds the matching prefix when the published window changes during recovery', async () => {
  const december = monthRows('2026-12', 30)
  const november = monthRows('2026-11', 8)
  const manifest = published({ '2026-12': december, '2026-11': november })
  vi.mocked(getMonth).mockResolvedValueOnce(december).mockRejectedValueOnce(new Error('Unavailable'))

  const view = await open()
  await click(view, 'Load more')
  expect(subjects(view)).toEqual(december.map(row => row.subject))
  vi.mocked(getManifest).mockResolvedValue({ ...manifest, window: { from: '2026-11-01', through: '2026-12-14' } })
  await click(view, 'Retry')

  expect(subjects(view)).toEqual(november.map(row => row.subject))
  expect(requestedMonths()).toEqual(['2026-12', '2026-11', '2026-11'])
  expect(visitedIds()).toEqual([...december, ...december, ...november].map(row => row.id))
})

it('intersects an explicit search, type, repository and clipped interval while deduplicating matches', async () => {
  const december = monthRows('2026-12', 4).map(row => ({ ...row, subject: 'Needle ' + row.id }))
  december[1].repository = { id: 50, name: 'different/project' }
  december[2].type = 'pr_closed'
  december[3].subject = 'Unrelated'
  const november = [
    opening({ id: december[0].id, subject: 'Needle duplicate', localDate: '2026-11-30', timestamp: '2026-11-30T12:00:00Z' }),
    opening({ id: 'older', subject: 'Needle older', localDate: '2026-11-15', timestamp: '2026-11-15T12:00:00Z' }),
    opening({ id: 'hidden', subject: 'Needle outside', localDate: '2026-11-01', timestamp: '2026-11-01T12:00:00Z' }),
  ]
  const manifest = published({ '2026-12': december, '2026-11': november })
  vi.mocked(getManifest).mockResolvedValue({ ...manifest, window: { from: '2026-11-10', through: '2026-12-31' } })

  const view = await open('?from=2026-11-01&to=2026-12-15&type=pr_opened&repo=EXAMPLE%2FPROJECT&q=nEeDlE')
  expect(subjects(view)).toEqual(['Needle 2026-12-000', 'Needle older'])
  expect(visitedIds()).toEqual([...december, ...november].map(row => row.id))
})

it('asks for a later reload instead of a retry when the published data version is unsupported', async () => {
  vi.mocked(getManifest).mockRejectedValue(new UnsupportedVersionError())

  const view = await open()

  expect(view.text()).toContain('This page does not support the published data version. Reload the page later.')
  expect(view.text()).not.toContain('Could not load all requested data.')
  expect(requestedMonths()).toEqual([])
})
