<script setup lang="ts">
import { computed } from 'vue'

import { coverageReason, messages, sourceLabel, type Locale } from './timeline/messages'
import type { CoverageItem } from './timeline/published-window'

const props = defineProps<{
  coverageState: CoverageItem[]
  gaps: string[]
  locale: Locale
}>()

const copy = computed(() => messages[props.locale])
</script>

<template>
  <details class="coverage">
    <summary>{{ copy.coverage }}</summary>
    <ul>
      <li v-for="item in coverageState" :key="item.month">
        {{ item.month }} · {{ copy[item.status] }}
        <ul v-if="item.entry?.coverage.length">
          <li
            v-for="record in item.entry.coverage"
            :key="
              record.source +
              record.from +
              record.to +
              record.status +
              record.reasons.join()
            "
          >
            {{ sourceLabel(record.source) }} · {{ record.from }} – {{ record.to }} ·
            {{ copy[record.status] }}
            <ul v-if="record.reasons.length">
              <li v-for="reason in record.reasons" :key="reason">
                {{ coverageReason(reason, locale) }}
              </li>
            </ul>
          </li>
        </ul>
      </li>
    </ul>
    <ul v-if="gaps.length">
      <li v-for="gap in gaps" :key="gap">{{ coverageReason(gap, locale) }}</li>
    </ul>
  </details>
</template>

<style scoped>
.coverage {
  font-size: 13px;
  color: var(--vp-c-text-2);
  margin: 4px 0;
}
</style>
