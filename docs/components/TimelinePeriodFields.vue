<script setup lang="ts">
import { computed } from 'vue'

import type { Period } from '../../src/timeline/calendar'

import { messages, type Locale } from './timeline/messages'

const kind = defineModel<Period['kind'] | 'all'>('kind', { required: true })
const from = defineModel<string>('from', { required: true })
const to = defineModel<string>('to', { required: true })
const repo = defineModel<string>('repo', { required: true })
const periodValue = defineModel<string>('periodValue', { required: true })
const props = defineProps<{ locale: Locale }>()
const copy = computed(() => messages[props.locale])
</script>

<template>
  <div class="period-and-repo">
    <label
      >{{ copy.period }}
      <select v-model="kind">
        <option value="all">{{ copy.entireHistory }}</option>
        <option value="date">{{ copy.date }}</option>
        <option value="month">{{ copy.month }}</option>
        <option value="year">{{ copy.year }}</option>
        <option value="interval">{{ copy.interval }}</option>
      </select>
    </label>
    <template v-if="kind === 'interval'">
      <label>{{ copy.from }} <input v-model="from" type="date" required /></label>
      <label>{{ copy.to }} <input v-model="to" type="date" required /></label>
    </template>
    <label v-else-if="kind === 'year'"
      >{{ copy.year }}
      <input
        v-model="periodValue"
        type="text"
        inputmode="numeric"
        pattern="[0-9]{4}"
        required
    /></label>
    <label v-else-if="kind !== 'all'"
      >{{ copy[kind] }}
      <input v-model="periodValue" :type="kind === 'month' ? 'month' : 'date'" required
    /></label>
    <label>{{ copy.repo }} <input v-model="repo" type="search" maxlength="250" /></label>
  </div>
</template>

<style scoped>
.period-and-repo {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 180px), 1fr));
  gap: 8px;
}
label {
  display: flex;
  flex-direction: column;
  font-size: 13px;
  color: var(--vp-c-text-2);
  min-width: 0;
}
input,
select {
  color: var(--vp-c-text-1);
  background: var(--vp-c-bg);
  border: 1px solid var(--vp-c-divider);
  border-radius: 5px;
  padding: 6px;
  min-width: 0;
  width: 100%;
}
</style>
