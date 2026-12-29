// @vitest-environment jsdom
import { flushPromises } from '@vue/test-utils'
import { expect, it } from 'vitest'
import { watch } from 'vue'

import { feedHarnesses, rowFor } from '../fakes/feed-harness'
import { monthRows } from '../fakes/published-fetch'

const newHarness = feedHarnesses()

// A feed whose first read waits for the manifest until it is released.
async function waitingForManifest(status?: number) {
  const harness = newHarness()
  harness.server.publish({ '2026-12': [rowFor('fresh', '2026-12')] })
  const releaseManifest = harness.server.deferManifestOnce(status)
  const feed = harness.mountFeed()
  const reading = feed.read('')
  await flushPromises()
  const finishOldRead = async () => {
    releaseManifest()
    await reading
  }
  return { harness, feed, finishOldRead }
}

it('ignores the manifest of a read that another one replaced', async () => {
  const { harness, feed, finishOldRead } = await waitingForManifest()

  await feed.read('?from=not-a-date')
  await finishOldRead()

  expect(feed.invalid.value).toBe(true)
  expect(feed.visible.value).toEqual([])
  expect(harness.manifest()).toBeUndefined()
  expect(feed.exhausted.value).toBe(false)
  expect(harness.server.requestedMonths).toEqual([])
  expect(feed.loading.value).toBe(false)
  expect(harness.observer.unobserved).toEqual([])
})

it('ignores the failure of a read that another one replaced', async () => {
  const { feed, finishOldRead } = await waitingForManifest(500)

  await feed.read('?from=not-a-date')
  await finishOldRead()

  expect(feed.failure.value).toBe(false)
  expect(feed.invalid.value).toBe(true)
})

it('loads the newer of two valid reads', async () => {
  const { harness, feed, finishOldRead } = await waitingForManifest()
  const releaseMonth = harness.server.deferMonthOnce('2026-12')
  const newRead = feed.read('')
  await flushPromises()

  await finishOldRead()
  expect(harness.server.requestedMonths).toEqual(['2026-12'])
  releaseMonth()
  await newRead

  expect(feed.visible.value.map((r) => r.id)).toEqual(['fresh'])
  expect(feed.loading.value).toBe(false)
})

it('does not look at the sentinel when the page leaves right after loading', async () => {
  const harness = newHarness()
  harness.server.publish({ '2026-12': monthRows('2026-12', 40, rowFor) })
  const feed = harness.mountFeed()
  // The feed was loading before, so the first change is the end of the loading.
  watch(feed.loading, () => harness.unmount(), { flush: 'sync', once: true })

  await feed.read('')

  expect(harness.observer.unobserved).toEqual([])
  expect(feed.displayedCount.value).toBe(30)
})

it('ignores a month that arrives after the page left', async () => {
  const harness = newHarness()
  harness.server.publish({ '2026-12': [rowFor('a', '2026-12')] })
  const release = harness.server.deferMonthOnce('2026-12')
  const feed = harness.mountFeed()
  const reading = feed.read('')

  await flushPromises().then(harness.unmount)
  release()
  await reading

  expect(feed.loaded.value).toEqual([])
  expect(feed.loading.value).toBe(true)
  expect(harness.observer.disconnected).toBe(1)
})
