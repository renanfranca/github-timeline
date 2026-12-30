// @vitest-environment jsdom
import { ref } from 'vue'
import { afterEach, expect, it } from 'vitest'

import { FeedSentinel } from '../../docs/components/timeline/feed-sentinel'
import { FakeIntersectionObserver } from '../fakes/feed-observer'

const observers: FakeIntersectionObserver[] = []

afterEach(() => {
  for (const observer of observers.splice(0)) observer.restore()
})

function newObserver(): FakeIntersectionObserver {
  const observer = new FakeIntersectionObserver()
  observers.push(observer)
  return observer
}

function createSentinel(): {
  observer: FakeIntersectionObserver
  target: ReturnType<typeof ref<HTMLElement | undefined>>
  calls: () => number
  watcher: FeedSentinel
} {
  const observer = newObserver()
  let count = 0
  const target = ref<HTMLElement | undefined>(document.createElement('div'))
  const watcher = new FeedSentinel(target, () => {
    count += 1
  })
  return { observer, target, calls: () => count, watcher }
}

it('observes sentinel with a 200px root margin and disconnects on unmount', () => {
  const { observer, target, watcher } = createSentinel()
  watcher.mount()

  expect(observer.options).toEqual({ rootMargin: '200px' })
  expect(observer.observed).toEqual([target.value])

  watcher.unmount()
  expect(observer.disconnected).toBe(1)
})

it('accepts being removed before it was shown', () => {
  const { observer, watcher } = createSentinel()

  expect(() => watcher.unmount()).not.toThrow()
  expect(observer.disconnected).toBe(0)
})

it('skips observing when sentinel element is missing', () => {
  const observer = newObserver()
  const watcher = new FeedSentinel(ref<HTMLElement | undefined>(), () => {})
  watcher.mount()

  expect(observer.observed).toEqual([])
  watcher.refresh()
  expect(observer.unobserved).toEqual([])
})

it('triggers only for intersecting entries within the exact viewport bounds', () => {
  const { observer, calls, watcher } = createSentinel()
  watcher.mount()

  observer.setViewport(800, 1000, 1010)
  observer.trigger(false)
  expect(calls()).toBe(0)

  observer.triggerEntries([{ isIntersecting: false }, { isIntersecting: true }])
  expect(calls()).toBe(1)

  observer.setViewport(800, 1001, 1011)
  observer.trigger(true)
  expect(calls()).toBe(1)

  observer.setViewport(800, -10, 0)
  observer.trigger(true)
  expect(calls()).toBe(2)

  observer.setViewport(800, -11, -1)
  observer.trigger(true)
  expect(calls()).toBe(2)
})

it('re-observes sentinel and rechecks viewport position on refresh', () => {
  const { observer, target, calls, watcher } = createSentinel()
  observer.setViewport(800, 950, 960)
  watcher.mount()
  watcher.refresh()

  expect(observer.unobserved).toEqual([target.value])
  expect(observer.observed).toEqual([target.value, target.value])
  expect(calls()).toBe(1)
})
