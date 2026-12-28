<script setup lang="ts">
import { computed } from 'vue'

import type { Manifest } from '../../src/timeline/dataset'
import type { Selection } from '../../src/timeline/filters'

import { messages, type Locale } from './timeline/messages'
import type { PublishedWindowState } from './timeline/published-window'

const props = defineProps<{
  manifest: Manifest | undefined
  selection: Selection
  published: PublishedWindowState
  exhausted: boolean
  hasVisible: boolean
  hadEvents: boolean
  locale: Locale
}>()

const copy = computed(() => messages[props.locale])
const formattedUpdate = computed(() => {
  if (!props.manifest?.lastUpdated) return copy.value.never
  return Intl.DateTimeFormat(props.locale === 'pt' ? 'pt-BR' : 'en', {
    dateStyle: 'medium',
    timeStyle: 'short',
    hourCycle: 'h23',
    timeZone: 'America/Sao_Paulo',
  }).format(new Date(props.manifest.lastUpdated))
})

const hasActiveFilter = computed(() =>
  Boolean(
    props.selection.q || props.selection.repo || props.selection.type || props.hadEvents,
  ),
)

const shouldShowEmpty = computed(
  () =>
    props.exhausted &&
    !props.hasVisible &&
    Boolean(props.published.selectedVisiblePeriod.value || !props.selection.period),
)

const emptyMessage = computed(() => {
  if (!shouldShowEmpty.value) return ''
  if (hasActiveFilter.value) return copy.value.noMatches
  const noCoverage = props.published.coverageState.value.every(
    (item) => item.status === 'unimported',
  )
  return noCoverage ? copy.value.noCoverage : copy.value.noEvents
})
</script>

<template>
  <div class="metadata">
    <p class="subtle">{{ copy.zone }}</p>
    <p v-if="manifest" class="subtle">{{ copy.updated }}: {{ formattedUpdate }}</p>
    <p v-if="manifest?.recentThrough !== undefined" class="subtle">
      {{
        manifest.recentThrough
          ? copy.recentThrough + ' ' + manifest.recentThrough
          : copy.noRecent
      }}
    </p>
    <p v-if="published.stale.value" class="subtle">{{ copy.stale }}</p>
  </div>
  <div role="status" aria-live="polite">
    <p v-if="published.hiddenEarlier.value" class="subtle">{{ copy.hiddenEarlier }}</p>
    <p v-if="published.notYetEligible.value" class="subtle">{{ copy.notYetEligible }}</p>
    <p v-if="published.awaitingCollection.value" class="subtle">
      {{ copy.awaitingCollection }} {{ manifest?.window?.through }}.
    </p>
    <p v-if="published.incomplete.value" class="subtle">{{ copy.incomplete }}</p>
    <p v-if="emptyMessage">{{ emptyMessage }}</p>
  </div>
</template>

<style scoped>
.metadata {
  display: flex;
  flex-wrap: wrap;
  column-gap: 12px;
  row-gap: 2px;
  margin: 4px 0;
}
.subtle {
  font-size: 13px;
  color: var(--vp-c-text-2);
  margin: 2px 0;
  line-height: 1.5;
}
.metadata .subtle {
  margin: 0;
}
</style>
