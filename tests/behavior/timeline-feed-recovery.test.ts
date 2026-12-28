// @vitest-environment jsdom
import { flushPromises } from '@vue/test-utils'
import { watch } from 'vue'
import { afterEach, beforeEach, expect, it } from 'vitest'

import type { Manifest } from '../../src/timeline/dataset'
import {
  createFeedHarness,
  prepareRetryState,
  rowFor,
  type FeedHarness,
} from '../fakes/feed-harness'
import { monthRows } from '../fakes/published-fetch'

let harness: FeedHarness

beforeEach(() => {
  harness = createFeedHarness()
})

afterEach(() => {
  harness.cleanup()
})

it('guards retry before read, when healthy, and during active retry', async () => {
  let focused = 0
  const focus = (): void => {
    focused += 1
  }
  const feed = harness.mountFeed()
  await feed.retry(focus)

  harness.server.publish({ '2026-12': [rowFor('a', '2026-12')] })
  await feed.read('')
  await feed.retry(focus)

  expect(focused).toBe(0)
  expect(harness.server.manifestRequests).toBe(1)
})

it('passes previousIds to focusContinuation only after retry succeeds', async () => {
  const { feed, dec } = await prepareRetryState(harness)
  feed.loadMore()
  expect(feed.failure.value).toBe(true)

  const capturedIds: string[][] = []
  const seenLoaded: string[][] = []
  watch(feed.loaded, (value) => seenLoaded.push([...value]), { flush: 'sync' })
  await feed.retry((ids) => capturedIds.push([...ids]))

  expect(seenLoaded).not.toContainEqual([])
  expect(capturedIds).toEqual([dec.map((r) => r.id)])
  expect(feed.retrying.value).toBe(false)
  expect(feed.failure.value).toBe(false)
})

it('does not call focusContinuation when retry fails again or is aborted', async () => {
  const { feed } = await prepareRetryState(harness)
  harness.server.failMonthOnce('2026-11')

  let focused = 0
  await feed.retry(() => {
    focused += 1
  })
  expect(focused).toBe(0)
  expect(feed.failure.value).toBe(true)
  expect(feed.retrying.value).toBe(false)

  const release = harness.server.deferManifestOnce()
  const retrying = feed.retry(() => {
    focused += 1
  })
  await flushPromises()
  expect(feed.retrying.value).toBe(true)
  const freshRead = feed.read('')
  release()
  await Promise.all([retrying, freshRead])
  expect(focused).toBe(0)
  expect(feed.unsupported.value).toBe(false)
})

it('invalidates cached month when manifest count changes with same digest', async () => {
  const { feed } = await prepareRetryState(harness)
  harness.server.tamperManifestCount('2026-12', 99)
  await feed.retry(() => {})

  expect(feed.failure.value).toBe(true)
  expect(harness.server.requestedMonths).toEqual(['2026-12', '2026-11', '2026-12'])
})

it('invalidates cached month when manifest digest changes on retry', async () => {
  const { feed, dec, nov } = await prepareRetryState(harness)
  harness.server.publish({
    '2026-12': [...dec.slice(0, 29), rowFor('2026-12-replaced', '2026-12')],
    '2026-11': nov,
  })
  await feed.retry(() => {})

  expect(feed.failure.value).toBe(false)
  expect(harness.server.requestedMonths).toEqual([
    '2026-12',
    '2026-11',
    '2026-12',
    '2026-11',
  ])
})

it('clears failure flag when starting a subsequent invalid read', async () => {
  const { feed } = await prepareRetryState(harness)
  expect(feed.failure.value).toBe(true)

  await feed.read('?from=not-a-date')
  expect(feed.failure.value).toBe(false)
  expect(feed.invalid.value).toBe(true)
})

it('resumes automatic loading after retry succeeds near the viewport', async () => {
  const dec = monthRows('2026-12', 30, rowFor)
  const nov = monthRows('2026-11', 45, rowFor)
  harness.server.publish({ '2026-12': dec, '2026-11': nov })
  harness.server.failMonthOnce('2026-11')
  const feed = harness.mountFeed()
  await feed.read('')
  feed.loadMore()
  await flushPromises()

  harness.observer.setViewport(800, 900, 910)
  await feed.retry(() => {})
  await flushPromises()

  expect(feed.displayedCount.value).toBe(75)
  expect(feed.hasMore.value).toBe(false)
})

it('reports exhausted false when manifest is unsupported', async () => {
  harness.server.publish({}, { version: 99 as unknown as Manifest['version'] })
  const feed = harness.mountFeed()
  await feed.read('')

  expect(feed.unsupported.value).toBe(true)
  expect(feed.exhausted.value).toBe(false)
})
