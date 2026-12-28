// @vitest-environment jsdom
import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import { defineComponent, h, inject, ref } from 'vue'

import { provideInlineContext } from '../../docs/components/timeline/context-provider'
import {
  inlineContextKey,
  onceWhileSuccessful,
  type InlineContext,
} from '../../docs/components/timeline/inline-context'
import type { Manifest } from '../../src/timeline/dataset'
import { parseSelection, type Selection } from '../../src/timeline/filters'

function mountLinkContext(initialSelection: Selection | undefined): {
  context: InlineContext
  selection: ReturnType<typeof ref<Selection | undefined>>
  navigations: Selection[]
  unmount: () => void
} {
  const manifest = ref<Manifest | undefined>(undefined)
  const selection = ref<Selection | undefined>(initialSelection)
  const navigations: Selection[] = []
  let captured: InlineContext | undefined
  const Child = defineComponent({
    setup() {
      captured = inject(inlineContextKey)
      return () => null
    },
  })
  const Parent = defineComponent({
    setup() {
      provideInlineContext(manifest, selection, (next) => navigations.push(next))
      return () => h(Child)
    },
  })
  const wrapper = mount(Parent)
  expect(captured).toBeDefined()
  return { context: captured!, selection, navigations, unmount: () => wrapper.unmount() }
}

it('identifies the inline context injection key', () => {
  expect(inlineContextKey.description).toBe('inline-context')
})

it('shares pending and resolved requests per key and retries after rejection', async () => {
  const once = onceWhileSuccessful<string>()
  let calls = 0
  let release!: (value: string) => void

  const first = once(
    'shared',
    () =>
      new Promise((resolve) => {
        calls += 1
        release = resolve
      }),
  )
  const second = once('shared', async () => {
    calls += 1
    return 'unexpected'
  })
  release('ready')

  expect(await Promise.all([first, second])).toEqual(['ready', 'ready'])
  expect(await once('shared', async () => 'stale')).toBe('ready')
  expect(await once('other', async () => 'distinct')).toBe('distinct')
  expect(calls).toBe(1)

  let attempts = 0
  const flaky = async (): Promise<string> => {
    attempts += 1
    if (attempts === 1) throw new Error('temporary')
    return 'recovered'
  }
  await expect(once('retry', flaky)).rejects.toThrow('temporary')
  expect(await once('retry', flaky)).toBe('recovered')
  expect(attempts).toBe(2)
})

it('builds repository links and navigates while preserving active filters', () => {
  window.history.replaceState({}, '', '/pt/')
  const { context, selection, navigations, unmount } = mountLinkContext(undefined)

  expect(context.repositoryHref('owner/repo')).toBe('/pt/?repo=owner%2Frepo')
  context.showRepository('owner/repo')
  expect(navigations).toEqual([])

  const active = parseSelection(new URLSearchParams('q=fix&type=pr_opened'))
  selection.value = active
  expect(context.repositoryHref('owner/repo')).toBe(
    '/pt/?type=pr_opened&repo=owner%2Frepo&q=fix',
  )
  context.showRepository('owner/repo')
  expect(navigations).toEqual([{ ...active, repo: 'owner/repo' }])
  unmount()
})
