<script setup lang="ts">
import { computed, inject, ref, watch } from 'vue'

import type { PublicEvent, RepositoryEntry } from '../../src/timeline/dataset'

import { inlineContextKey } from './timeline/inline-context'
import { civilDate, formatCount, messages, type Locale } from './timeline/messages'

type Load<T> = { state: 'idle' | 'loading' | 'error' | 'ready'; value?: T }

const props = defineProps<{
  event: PublicEvent
  locale: Locale
  open: boolean
  panelId: string
}>()
const emit = defineEmits<{ close: [] }>()
const context = inject(inlineContextKey, undefined)
const copy = computed(() => messages[props.locale])
const repository = ref<Load<RepositoryEntry | undefined>>({ state: 'idle' })
const available = computed(() => {
  const value = repository.value.value
  return value && !('unavailable' in value) ? value : undefined
})

function isSettled(state: Load<RepositoryEntry | undefined>['state']): boolean {
  return state === 'loading' || state === 'ready'
}

async function loadRepository(): Promise<void> {
  if (!context || isSettled(repository.value.state)) return
  repository.value = { state: 'loading' }
  try {
    repository.value = { state: 'ready', value: await context.repository(props.event) }
  } catch {
    repository.value = { state: 'error' }
  }
}

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) loadRepository().catch(() => {})
  },
)

function isModifiedClick(event: MouseEvent): boolean {
  return event.metaKey || event.ctrlKey || event.shiftKey || event.altKey
}

function showRepository(event: MouseEvent): void {
  if (!context || isModifiedClick(event)) return
  event.preventDefault()
  context.showRepository(props.event.repository.name)
}
</script>

<template>
  <div
    v-if="open"
    :id="panelId"
    class="repository-card"
    @keydown.esc.stop="emit('close')"
  >
    <p class="card-name">{{ available?.fullName ?? event.repository.name }}</p>
    <div role="status" aria-live="polite">
      <p v-if="repository.state === 'loading'" class="subtle">
        {{ copy.repositoryLoading }}
      </p>
      <p v-else-if="repository.state === 'error'" class="subtle">
        {{ copy.repositoryError }}
        <button type="button" class="inline-control" @click="loadRepository">
          {{ copy.retry }}
        </button>
      </p>
      <p v-else-if="repository.state === 'ready' && !available">
        {{ copy.repositoryUnavailable }}
      </p>
    </div>
    <template v-if="available">
      <p>{{ available.description ?? copy.noDescription }}</p>
      <dl class="card-facts">
        <div v-if="available.language">
          <dt>{{ copy.primaryLanguage }}</dt>
          <dd>{{ available.language }}</dd>
        </div>
        <div v-if="available.topics.length">
          <dt>{{ copy.topics }}</dt>
          <dd>
            <span v-for="topic in available.topics" :key="topic" class="topic">{{
              topic
            }}</span>
          </dd>
        </div>
        <div>
          <dt>{{ copy.stars }}</dt>
          <dd>{{ formatCount(available.stars, locale) }}</dd>
        </div>
      </dl>
      <p class="subtle">
        {{ copy.repositoryFrom }} {{ civilDate(available.collectedAt, locale) }}
      </p>
    </template>
    <p v-if="repository.state === 'ready'" class="card-links">
      <a v-if="available" :href="available.url">{{ copy.openRepository }}</a>
      <a :href="context?.repositoryHref(event.repository.name)" @click="showRepository">{{
        copy.onlyRepository
      }}</a>
    </p>
  </div>
</template>

<style scoped src="./TimelineRepositoryCard.css"></style>
