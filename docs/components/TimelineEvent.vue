<script setup lang="ts">
import { computed } from 'vue'
import { localTime } from '../../src/timeline/calendar'
import type { TimelineEvent } from '../../src/timeline/events'
import { messages, type Locale } from './timeline/messages'

const props = defineProps<{ event: TimelineEvent; locale: Locale }>()
const action = computed(() => {
  const { event, locale } = props
  if (event.relationship === 'accepted_pr') return messages[locale].accepted
  if (event.type === 'ref_created' || event.type === 'ref_deleted') {
    const created = event.type === 'ref_created'
    const kind = event.resource.kind
    if (locale === 'en') return ({ repository: 'Repository', branch: 'Branch', tag: 'Tag' })[kind] + (created ? ' created' : ' deleted')
    if (kind === 'repository') return created ? 'Repositório criado' : 'Repositório excluído'
    return (kind === 'branch' ? 'Branch' : 'Tag') + (created ? ' criada' : ' excluída')
  }
  return messages[locale].actions[event.type]
})
const outcome = computed(() => {
  const { event, locale } = props
  if (event.type !== 'review' || !event.resource.outcome) return undefined
  const values: Record<string, [string, string]> = {
    APPROVED: ['Approved', 'Aprovado'],
    CHANGES_REQUESTED: ['Changes requested', 'Alterações solicitadas'],
    COMMENTED: ['Commented', 'Comentado'],
    DISMISSED: ['Dismissed', 'Dispensado'],
  }
  return values[event.resource.outcome]?.[locale === 'pt' ? 1 : 0]
})
</script>

<template>
  <li class="event-row">
    <time :datetime="event.timestamp" :title="localTime(event.timestamp)">{{ localTime(event.timestamp).slice(0, 5) }}</time>
    <div class="event-content">
      <div class="event-meta">
        <strong>{{ action }}</strong>
        <span>{{ event.repository.name }}</span>
        <span v-if="outcome">{{ outcome }}</span>
        <span v-if="event.relationship === 'accepted_pr'">@{{ event.actor.login }}</span>
      </div>
      <a :href="event.url">{{ event.subject }}</a>
    </div>
  </li>
</template>

<style scoped>
.event-row { display: grid; grid-template-columns: 3.5rem minmax(0, 1fr); gap: 10px; padding: 12px 2px; border-bottom: 1px solid var(--vp-c-divider); margin: 0; }
time { color: var(--vp-c-text-2); font-variant-numeric: tabular-nums; font-size: 14px; }
.event-content { min-width: 0; overflow-wrap: anywhere; }
.event-meta { display: flex; flex-wrap: wrap; gap: 4px 12px; font-size: 13px; color: var(--vp-c-text-2); }
.event-meta strong { color: var(--vp-c-text-1); }
</style>
