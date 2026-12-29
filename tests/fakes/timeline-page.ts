import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach } from 'vitest'

import Timeline from '../../docs/components/Timeline.vue'

import { FakePublishedFetch } from './published-fetch'

// The sentinel stays far below the viewport, so only the button loads more.
function installDomStubs(): () => void {
  const originalObserver = globalThis.IntersectionObserver
  const originalBounds = HTMLElement.prototype.getBoundingClientRect
  globalThis.IntersectionObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof IntersectionObserver
  HTMLElement.prototype.getBoundingClientRect = () => new DOMRect(0, 5000, 0, 0)

  return () => {
    globalThis.IntersectionObserver = originalObserver
    HTMLElement.prototype.getBoundingClientRect = originalBounds
  }
}

export async function waitUntil(check: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    await flushPromises()
    if (check()) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

export async function settle(view: VueWrapper): Promise<void> {
  await waitUntil(() => !view.text().includes('Loading activity…'))
}

export function subjects(view: VueWrapper): string[] {
  return view.findAll('.event-row a').map((link) => link.text())
}

export async function click(view: VueWrapper, name: string): Promise<void> {
  const button = view.findAll('button').find((item) => item.text() === name)
  if (!button) throw new Error('No button ' + name)
  await button.trigger('click')
  await settle(view)
}

// The whole page with its own published files, removed when the test ends.
export function timelinePages() {
  const cleanups: Array<() => void> = []
  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup()
  })
  return () => {
    const server = new FakePublishedFetch()
    cleanups.push(() => server.restore(), installDomStubs())
    const start = async (query = ''): Promise<VueWrapper> => {
      window.history.replaceState({}, '', `/${query}`)
      const view = mount(Timeline, { props: { locale: 'en' }, attachTo: document.body })
      cleanups.unshift(() => view.unmount())
      await flushPromises()
      return view
    }
    const open = async (query = ''): Promise<VueWrapper> => {
      const view = await start(query)
      await settle(view)
      return view
    }
    return { server, start, open }
  }
}
