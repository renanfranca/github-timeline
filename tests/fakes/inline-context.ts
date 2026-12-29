import { mount } from '@vue/test-utils'
import { defineComponent, h, inject, ref } from 'vue'

import { provideInlineContext } from '../../docs/components/timeline/context-provider'
import {
  inlineContextKey,
  type InlineContext,
} from '../../docs/components/timeline/inline-context'
import type { Manifest } from '../../src/timeline/dataset'
import type { Selection } from '../../src/timeline/filters'

// What a row of the page receives from the page that contains it.
export function mountInlineContext(initial?: Manifest) {
  const manifest = ref<Manifest | undefined>(initial)
  const selection = ref<Selection>()
  const navigations: Selection[] = []
  let captured: InlineContext | undefined
  const Row = defineComponent({
    setup() {
      captured = inject(inlineContextKey)
      return () => null
    },
  })
  const page = mount(
    defineComponent({
      setup() {
        provideInlineContext(manifest, selection, (next) => navigations.push(next))
        return () => h(Row)
      },
    }),
  )
  if (!captured) throw new Error('The page provides no inline context')
  return {
    context: captured,
    manifest,
    selection,
    navigations,
    unmount: () => page.unmount(),
  }
}
