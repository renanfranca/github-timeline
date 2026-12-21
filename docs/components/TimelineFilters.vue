<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { parseSelection, type Selection } from '../../src/timeline/filters'
import type { Period } from '../../src/timeline/calendar'
import { eventTypes } from '../../src/timeline/events'
import { messages, type Locale } from './timeline/messages'

const props = defineProps<{ selection: Selection; locale: Locale }>()
const emit = defineEmits<{ change: [selection: Selection]; invalid: [] }>()
const copy = computed(() => messages[props.locale])
const kind = ref<Period['kind'] | 'all'>('all')
const from = ref('')
const to = ref('')
const type = ref('')
const repo = ref('')
const q = ref('')
const expanded = ref(false)

const summary = computed(() => {
  const { period, type, repo } = props.selection
  const periodName = !period ? copy.value.entireHistory : period.kind === 'interval'
    ? period.from + ' – ' + period.to
    : period.from.slice(0, period.kind === 'year' ? 4 : period.kind === 'month' ? 7 : 10)
  const typeName = !type ? copy.value.standard : type === 'all' ? copy.value.all : copy.value.actions[type]
  return [typeName, periodName, repo].filter(Boolean).join(' · ')
})

watch(() => props.selection, selection => {
  expanded.value = false
  kind.value = selection.period?.kind ?? 'all'
  from.value = selection.period?.from ?? ''
  to.value = selection.period?.to ?? ''
  type.value = selection.type ?? ''
  repo.value = selection.repo ?? ''
  q.value = selection.q ?? ''
}, { immediate: true })

const periodValue = computed({
  get: () => from.value.slice(0, kind.value === 'year' ? 4 : kind.value === 'month' ? 7 : 10),
  set: value => { from.value = value + (kind.value === 'year' ? '-01-01' : kind.value === 'month' ? '-01' : '') },
})
function apply() {
  const parameters = kind.value === 'all' ? new URLSearchParams() : kind.value === 'interval'
    ? new URLSearchParams({ from: from.value, to: to.value })
    : new URLSearchParams({ [kind.value]: periodValue.value })
  if (type.value) parameters.set('type', type.value)
  if (repo.value) parameters.set('repo', repo.value)
  if (q.value) parameters.set('q', q.value)
  try {
    emit('change', parseSelection(parameters))
  } catch {
    expanded.value = true
    emit('invalid')
  }
}
</script>

<template>
  <form class="filters" novalidate @submit.prevent="apply">
    <div class="search-field">
      <label>{{ copy.query }} <input v-model="q" type="search" maxlength="1000" /></label>
      <button type="submit" class="primary search-submit">{{ copy.search }}</button>
    </div>
    <div class="filter-actions">
      <button type="button" class="filter-toggle" :aria-label="copy.filters" :aria-expanded="expanded" aria-controls="timeline-filter-fields" aria-describedby="timeline-filter-summary" @click="expanded = !expanded">
        <strong>{{ copy.filters }}</strong> <span aria-hidden="true">{{ expanded ? '▴' : '▾' }}</span>
        <span id="timeline-filter-summary">{{ summary }}</span>
      </button>
      <button type="button" @click="emit('change', {})">{{ copy.clear }}</button>
    </div>
    <div v-show="expanded" id="timeline-filter-fields" class="filter-fields">
      <label>{{ copy.period }}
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
      <label v-else-if="kind === 'year'">{{ copy.year }} <input v-model="periodValue" type="text" inputmode="numeric" pattern="[0-9]{4}" required /></label>
      <label v-else-if="kind !== 'all'">{{ copy[kind] }} <input v-model="periodValue" :type="kind === 'month' ? 'month' : 'date'" required /></label>
      <label>{{ copy.type }}
        <select v-model="type">
          <option value="">{{ copy.standard }}</option>
          <option value="all">{{ copy.all }}</option>
          <option v-for="action in eventTypes" :key="action" :value="action">{{ copy.actions[action] }}</option>
        </select>
      </label>
      <label>{{ copy.repo }} <input v-model="repo" type="search" maxlength="250" /></label>
    </div>
  </form>
</template>

<style scoped>
.filters { background: var(--vp-c-bg-soft); border: 1px solid var(--vp-c-divider); padding: 8px; border-radius: 8px; }
.search-field { display: flex; gap: 8px; align-items: end; margin-bottom: 4px; }
.search-field label { flex: 1; font-size: 15px; color: var(--vp-c-text-1); font-weight: 500; }
.search-field input { font-size: 16px; padding: 8px 10px; }
.search-field .search-submit { min-height: 42px; padding-inline: 16px; }
.filter-fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 155px), 1fr)); gap: 8px; margin-top: 8px; }
label { display: flex; flex-direction: column; font-size: 13px; color: var(--vp-c-text-2); min-width: 0; }
input, select { color: var(--vp-c-text-1); background: var(--vp-c-bg); border: 1px solid var(--vp-c-divider); border-radius: 5px; padding: 6px; min-width: 0; width: 100%; }
.filter-actions { display: flex; align-items: center; gap: 6px; }
.filter-toggle { flex: 1; min-width: 0; text-align: left; overflow-wrap: anywhere; line-height: 1.4; }
.filter-toggle #timeline-filter-summary { color: var(--vp-c-text-2); font-size: 13px; margin-inline-start: 4px; }
.filter-actions > button:last-child { flex-shrink: 0; }
</style>
