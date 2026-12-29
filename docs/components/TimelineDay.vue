<script setup lang="ts">
import TimelineEventRow from './TimelineEvent.vue'
import type { TimelineEvent } from '../../src/timeline/events'
import type { Locale } from './timeline/messages'

defineProps<{ day: string; events: TimelineEvent[]; locale: Locale }>()
function formatDate(day: string, locale: Locale) {
  return new Intl.DateTimeFormat(locale === 'pt' ? 'pt-BR' : 'en', {
    dateStyle: 'full',
    timeZone: 'UTC',
  }).format(new Date(day + 'T00:00:00Z'))
}
</script>

<template>
  <section class="timeline-day">
    <h2>
      <time :datetime="day">{{ formatDate(day, locale) }}</time>
    </h2>
    <ol>
      <TimelineEventRow
        v-for="event in events"
        :key="event.id"
        :event="event"
        :locale="locale"
      />
    </ol>
  </section>
</template>

<style scoped>
.timeline-day h2 {
  font-size: 18px;
  margin: 20px 0 4px;
  padding: 0;
  border: 0;
}
.timeline-day ol {
  list-style: none;
  padding: 0;
  margin: 0;
}
</style>
