<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'

import { localTime } from '../../src/timeline/calendar'
import type { PublicEvent } from '../../src/timeline/dataset'

import { messages, type Locale } from './timeline/messages'
import TimelineEventDetail from './TimelineEventDetail.vue'
import TimelineRepositoryCard from './TimelineRepositoryCard.vue'

const props = defineProps<{ event: PublicEvent; locale: Locale }>()
const copy = computed(() => messages[props.locale])

const refLabels: Record<Locale, Record<string, { created: string; deleted: string }>> = {
  en: {
    repository: { created: 'Repository created', deleted: 'Repository deleted' },
    branch: { created: 'Branch created', deleted: 'Branch deleted' },
    tag: { created: 'Tag created', deleted: 'Tag deleted' },
  },
  pt: {
    repository: { created: 'Repositório criado', deleted: 'Repositório excluído' },
    branch: { created: 'Branch criada', deleted: 'Branch excluída' },
    tag: { created: 'Tag criada', deleted: 'Tag excluída' },
  },
}

const reviewOutcomes: Record<string, Record<Locale, string>> = {
  APPROVED: { en: 'Approved', pt: 'Aprovado' },
  CHANGES_REQUESTED: { en: 'Changes requested', pt: 'Alterações solicitadas' },
  COMMENTED: { en: 'Commented', pt: 'Comentado' },
  DISMISSED: { en: 'Dismissed', pt: 'Dispensado' },
}

const action = computed(() => {
  const { event, locale } = props
  if (event.relationship === 'accepted_pr') return messages[locale].accepted
  if (event.type === 'ref_created' || event.type === 'ref_deleted') {
    const mode = event.type === 'ref_created' ? 'created' : 'deleted'
    return refLabels[locale][event.resource.kind][mode]
  }
  return messages[locale].actions[event.type]
})

const outcome = computed(() => {
  const { event, locale } = props
  if (event.type !== 'review' || !event.resource.outcome) return undefined
  return reviewOutcomes[event.resource.outcome]?.[locale]
})

const key = computed(() => props.event.id.replace(/[^A-Za-z0-9_-]/g, '-'))
const detailsOpen = ref(false)
const cardOpen = ref(false)
const repositoryButton = ref<HTMLButtonElement>()

function toggleDetails(): void {
  detailsOpen.value = !detailsOpen.value
}
function toggleCard(): void {
  cardOpen.value = !cardOpen.value
}
async function closeCard(): Promise<void> {
  if (!cardOpen.value) return
  cardOpen.value = false
  await nextTick()
  repositoryButton.value?.focus({ preventScroll: true })
}
</script>

<template>
  <li class="event-row">
    <time :datetime="event.timestamp" :title="localTime(event.timestamp)">{{
      localTime(event.timestamp).slice(0, 5)
    }}</time>
    <div class="event-content">
      <div class="event-meta">
        <strong>{{ action }}</strong>
        <button
          ref="repositoryButton"
          type="button"
          class="inline-control repository-button"
          :aria-expanded="cardOpen"
          :aria-controls="'repository-' + key"
          :aria-label="event.repository.name + ', ' + copy.repositoryInfo"
          @click="toggleCard"
          @keydown.esc="closeCard"
        >
          {{ event.repository.name }}
        </button>
        <span v-if="outcome">{{ outcome }}</span>
        <span v-if="event.relationship === 'accepted_pr'">@{{ event.actor.login }}</span>
      </div>
      <TimelineRepositoryCard
        :event="event"
        :locale="locale"
        :open="cardOpen"
        :panel-id="'repository-' + key"
        @close="closeCard"
      />
      <div class="event-heading">
        <span class="event-title"
          ><a :href="event.url">{{ event.subject }}</a></span
        >
        <button
          v-if="event.details"
          type="button"
          class="inline-control details-button"
          :aria-expanded="detailsOpen"
          :aria-controls="'detail-' + key"
          :aria-label="copy.details + ': ' + action + ', ' + event.subject"
          @click="toggleDetails"
        >
          {{ copy.details }}
        </button>
      </div>
      <TimelineEventDetail
        v-if="event.details"
        :event="event"
        :locale="locale"
        :open="detailsOpen"
        :panel-id="'detail-' + key"
      />
    </div>
  </li>
</template>

<style scoped src="./TimelineEvent.css"></style>
