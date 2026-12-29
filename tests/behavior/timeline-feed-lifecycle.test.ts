// @vitest-environment jsdom
import { flushPromises } from '@vue/test-utils'
import { expect, it } from 'vitest'

import { groupByDay, isFeedExhausted } from '../../docs/components/timeline/feed-buffer'
import { feedHarnesses, rowFor } from '../fakes/feed-harness'
import { monthRows } from '../fakes/published-fetch'

const newHarness = feedHarnesses()

it('groups events by local day preserving encounter order', () => {
  const first = rowFor('a', '2026-12')
  const second = rowFor('b', '2026-11')
  const third = rowFor('c', '2026-12')

  expect(groupByDay([first, second, third])).toEqual([
    ['2026-12-15', [first, third]],
    ['2026-11-15', [second]],
  ])
})

it('treats feed as exhausted only when manifest is loaded and all flags are clear', () => {
  const clear = {
    loading: false,
    retrying: false,
    failure: false,
    invalid: false,
    unsupported: false,
    hasMore: false,
  }
  expect(isFeedExhausted(false, clear)).toBe(false)
  expect(isFeedExhausted(true, clear)).toBe(true)
})

it('starts in a safe loading state', () => {
  const feed = newHarness().mountFeed()

  expect(feed).toMatchObject({
    loading: { value: true },
    retrying: { value: false },
    failure: { value: false },
    invalid: { value: false },
    unsupported: { value: false },
    exhausted: { value: false },
    hasMore: { value: false },
    hadEvents: { value: false },
    loaded: { value: [] },
    visible: { value: [] },
  })
})

it('marks invalid queries without fetching', async () => {
  const harness = newHarness()
  const feed = harness.mountFeed()
  feed.loadMore()

  await feed.read('?from=not-a-date')
  feed.loadMore()

  expect(feed.invalid.value).toBe(true)
  expect(feed.loading.value).toBe(false)
  expect(feed.exhausted.value).toBe(false)
  expect(harness.server.manifestRequests).toBe(0)
})

it('replaces the previous rows and counts on a subsequent read', async () => {
  const harness = newHarness()
  harness.server.publish({ '2026-12': [rowFor('a', '2026-12')] })
  const feed = harness.mountFeed()
  await feed.read('')
  expect(feed.visible.value.map((r) => r.id)).toEqual(['a'])

  const second = feed.read('?q=missing')
  expect(feed.loading.value).toBe(true)
  await second

  expect(feed.visible.value).toEqual([])
  expect(feed.hadEvents.value).toBe(true)
  expect(feed.displayedCount.value).toBe(0)
  expect(harness.server.requestedMonths).toEqual(['2026-12', '2026-12'])
})

it('shows the same action again on a subsequent read', async () => {
  const harness = newHarness()
  harness.server.publish({ '2026-12': [rowFor('a', '2026-12')] })
  const feed = harness.mountFeed()
  await feed.read('')

  await feed.read('?type=all')

  expect(feed.visible.value.map((row) => row.id)).toEqual(['a'])
})

it('forgets the previous actions when the published months become empty', async () => {
  const harness = newHarness()
  harness.server.publish({ '2026-12': [rowFor('a', '2026-12')] })
  const feed = harness.mountFeed()
  await feed.read('')
  harness.server.publish({ '2026-12': [] })

  await feed.read('')

  expect(feed.hadEvents.value).toBe(false)
  expect(harness.observer.unobserved).toEqual([])
  await feed.read('?q=still-empty')
  expect(feed.visible.value).toEqual([])
  await feed.read('?from=not-a-date')
  expect(feed.loaded.value).toEqual([])
  expect(feed.hadEvents.value).toBe(false)
})

it('tracks hadEvents when rows exist even if none match the selection', async () => {
  const harness = newHarness()
  harness.server.publish({ '2026-12': [rowFor('a', '2026-12')] })
  const feed = harness.mountFeed()
  await feed.read('?q=missing')

  expect(feed.hadEvents.value).toBe(true)
  expect(feed.visible.value).toEqual([])
  expect(feed.exhausted.value).toBe(true)
  feed.loadMore()
  expect(harness.server.requestedMonths).toEqual(['2026-12'])
})

it('reports hadEvents as false when published months are empty', async () => {
  const harness = newHarness()
  harness.server.publish({ '2026-12': [] })
  const feed = harness.mountFeed()
  await feed.read('')

  expect(feed.hadEvents.value).toBe(false)
  expect(feed.exhausted.value).toBe(true)
})

it('ignores loadMore while a request is already loading', async () => {
  const harness = newHarness()
  harness.server.publish({ '2026-12': monthRows('2026-12', 40, rowFor) })
  const release = harness.server.deferMonthOnce('2026-12')
  const feed = harness.mountFeed()
  const reading = feed.read('')
  await flushPromises()

  feed.loadMore()
  expect(feed.loading.value).toBe(true)
  expect(feed.exhausted.value).toBe(false)
  expect(harness.server.requestedMonths).toEqual(['2026-12'])
  release()
  await reading

  expect(feed.visible.value).toHaveLength(30)
})

it('loads the next batch automatically when the sentinel is near the viewport', async () => {
  const harness = newHarness()
  harness.server.publish({ '2026-12': monthRows('2026-12', 45, rowFor) })
  harness.observer.setViewport(800, 900, 910)
  const feed = harness.mountFeed()
  await feed.read('')
  await flushPromises()

  expect(feed.displayedCount.value).toBe(45)
  expect(feed.hasMore.value).toBe(false)
})
