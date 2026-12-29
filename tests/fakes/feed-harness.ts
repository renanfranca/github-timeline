import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach } from 'vitest'
import { defineComponent, h, ref } from 'vue'

import { usePublishedWindow } from '../../docs/components/timeline/published-window'
import { useFeed } from '../../docs/components/timeline/use-feed'
import type { Manifest } from '../../src/timeline/dataset'
import type { TimelineEvent } from '../../src/timeline/events'
import type { Selection } from '../../src/timeline/filters'
import { opening } from '../fixtures/activity'

import { FakeIntersectionObserver } from './feed-observer'
import { FakePublishedFetch, monthRows } from './published-fetch'

type FeedHarness = {
  server: FakePublishedFetch
  observer: FakeIntersectionObserver
  mountFeed: () => ReturnType<typeof useFeed>
  manifest: () => Manifest | undefined
  unmount: () => void
  cleanup: () => void
}

function createFeedHarness(): FeedHarness {
  const server = new FakePublishedFetch()
  const observer = new FakeIntersectionObserver()
  let wrapper: VueWrapper | undefined
  let currentManifest: { value: Manifest | undefined } = { value: undefined }

  const unmount = (): void => {
    wrapper?.unmount()
    wrapper = undefined
  }

  const mountFeed = (): ReturnType<typeof useFeed> => {
    let captured!: ReturnType<typeof useFeed>
    const Host = defineComponent({
      setup() {
        const manifest = ref<Manifest>()
        currentManifest = manifest
        const selection = ref<Selection>()
        const published = usePublishedWindow(manifest, selection)
        captured = useFeed(
          { manifest, selection },
          {
            selectedVisiblePeriod: published.selectedVisiblePeriod,
            available: published.available,
          },
        )
        return () => h('div', { ref: captured.sentinel })
      },
    })
    wrapper = mount(Host, { attachTo: document.body })
    return captured
  }

  const cleanup = (): void => {
    unmount()
    server.restore()
    observer.restore()
  }

  return {
    server,
    observer,
    mountFeed,
    manifest: () => currentManifest.value,
    unmount,
    cleanup,
  }
}

// A feed with its own published files and viewport, removed when the test ends.
export function feedHarnesses(): () => FeedHarness {
  const harnesses: FeedHarness[] = []
  afterEach(() => {
    for (const harness of harnesses.splice(0)) harness.cleanup()
  })
  return () => {
    const harness = createFeedHarness()
    harnesses.push(harness)
    return harness
  }
}

export function rowFor(id: string, month: string): TimelineEvent {
  return opening({
    id,
    subject: id,
    localDate: `${month}-15`,
    timestamp: `${month}-15T12:00:00Z`,
  })
}

// December is shown and November could not be loaded.
export async function prepareRetryState(
  harness: FeedHarness,
  older = 1,
): Promise<{
  feed: ReturnType<typeof useFeed>
  dec: TimelineEvent[]
  nov: TimelineEvent[]
}> {
  const dec = monthRows('2026-12', 30, rowFor)
  const nov = monthRows('2026-11', older, rowFor)
  harness.server.publish({ '2026-12': dec, '2026-11': nov })
  harness.server.failMonthOnce('2026-11')
  const feed = harness.mountFeed()
  await feed.read('')
  feed.loadMore()
  await flushPromises()
  return { feed, dec, nov }
}
