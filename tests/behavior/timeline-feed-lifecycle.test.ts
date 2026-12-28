// @vitest-environment jsdom
import { flushPromises } from '@vue/test-utils'
import { watch } from 'vue'
import { afterEach, beforeEach, expect, it } from 'vitest'

import { groupByDay, isFeedExhausted } from '../../docs/components/timeline/feed-buffer'
import { createFeedHarness, rowFor, type FeedHarness } from '../fakes/feed-harness'
import { monthRows } from '../fakes/published-fetch'

let harness: FeedHarness

beforeEach(() => {
  harness = createFeedHarness()
})

afterEach(() => {
  harness.cleanup()
})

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

it('starts in a safe loading state and marks invalid queries without fetching', async () => {
  const feed = harness.mountFeed()
  expect(feed.loading.value).toBe(true)
  expect(feed.retrying.value).toBe(false)
  expect(feed.failure.value).toBe(false)
  expect(feed.invalid.value).toBe(false)
  expect(feed.unsupported.value).toBe(false)
  expect(feed.exhausted.value).toBe(false)
  expect(feed.hadEvents.value).toBe(false)
  expect(feed.visible.value).toEqual([])
  harness.unmount()

  const activeFeed = harness.mountFeed()
  activeFeed.loadMore()
  await activeFeed.read('?from=not-a-date')

  expect(activeFeed.invalid.value).toBe(true)
  expect(activeFeed.loading.value).toBe(false)
  expect(activeFeed.exhausted.value).toBe(false)
  activeFeed.loadMore()
  expect(harness.server.manifestRequests).toBe(0)
})

it('resets previous rows, counts, flags, and cache on a subsequent read', async () => {
  harness.server.publish({ '2026-12': [rowFor('a', '2026-12')] })
  const feed = harness.mountFeed()
  await feed.read('')
  expect(feed.visible.value.map((r) => r.id)).toEqual(['a'])
  expect(feed.hadEvents.value).toBe(true)

  const second = feed.read('?q=missing')
  expect(feed.loading.value).toBe(true)
  await second
  expect(feed.visible.value).toEqual([])
  expect(feed.hadEvents.value).toBe(true)
  expect(feed.displayedCount.value).toBe(0)
  expect(harness.server.requestedMonths).toEqual(['2026-12', '2026-12'])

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
  harness.server.publish({ '2026-12': [] })
  const feed = harness.mountFeed()
  await feed.read('')

  expect(feed.hadEvents.value).toBe(false)
  expect(feed.exhausted.value).toBe(true)
})

it('ignores loadMore while a request is already loading', async () => {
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
  harness.server.publish({ '2026-12': monthRows('2026-12', 45, rowFor) })
  harness.observer.setViewport(800, 900, 910)
  const feed = harness.mountFeed()
  await feed.read('')
  await flushPromises()

  expect(feed.displayedCount.value).toBe(45)
  expect(feed.hasMore.value).toBe(false)
})

it('keeps aborted manifest and month reads from mutating state', async () => {
  harness.server.publish({ '2026-12': [rowFor('old', '2026-12')] })
  const releaseOld = harness.server.deferManifestOnce()
  const feed = harness.mountFeed()
  const oldRead = feed.read('')
  await flushPromises()

  const newRead = feed.read('?from=not-a-date')
  await newRead
  releaseOld()
  await oldRead

  expect(feed.invalid.value).toBe(true)
  expect(feed.visible.value).toEqual([])
  expect(harness.manifest()).toBeUndefined()
  expect(feed.exhausted.value).toBe(false)
  expect(harness.server.requestedMonths).toEqual([])
  expect(feed.loading.value).toBe(false)
  expect(harness.observer.unobserved).toEqual([])
})

it('ignores an error thrown by an aborted manifest request', async () => {
  harness.server.publish({ '2026-12': [rowFor('a', '2026-12')] })
  const releaseOld = harness.server.deferManifestOnce(500)
  const feed = harness.mountFeed()
  const oldRead = feed.read('')
  await flushPromises()

  await feed.read('?from=not-a-date')
  releaseOld()
  await oldRead

  expect(feed.failure.value).toBe(false)
  expect(feed.invalid.value).toBe(true)
})

it('rebuilds state cleanly when a new valid read supersedes an aborted one', async () => {
  harness.server.publish({ '2026-12': [rowFor('fresh', '2026-12')] })
  const releaseOld = harness.server.deferManifestOnce()
  const releaseMonth = harness.server.deferMonthOnce('2026-12')
  const feed = harness.mountFeed()
  const oldRead = feed.read('')
  await flushPromises()

  const newRead = feed.read('')
  await flushPromises()
  releaseOld()
  await oldRead
  expect(harness.server.requestedMonths).toEqual(['2026-12'])

  releaseMonth()
  await newRead
  expect(feed.visible.value.map((r) => r.id)).toEqual(['fresh'])
  expect(feed.loading.value).toBe(false)
})

it('skips automatic sentinel refresh when aborted right after loading finishes', async () => {
  harness.server.publish({ '2026-12': monthRows('2026-12', 40, rowFor) })
  const feed = harness.mountFeed()
  watch(
    feed.loading,
    (isLoading) => {
      if (!isLoading) harness.unmount()
    },
    { flush: 'sync' },
  )

  await feed.read('')
  expect(harness.observer.unobserved).toEqual([])
  expect(feed.displayedCount.value).toBe(30)
})

it('ignores a deferred month settling after unmount', async () => {
  harness.server.publish({ '2026-12': [rowFor('a', '2026-12')] })
  const release = harness.server.deferMonthOnce('2026-12')
  const feed = harness.mountFeed()
  const reading = feed.read('')
  await flushPromises()

  harness.unmount()
  release()
  await reading

  expect(feed.loaded.value).toEqual([])
  expect(feed.loading.value).toBe(true)
  expect(harness.observer.disconnected).toBe(1)
})
