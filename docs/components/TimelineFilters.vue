<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import type { Period } from '../../src/timeline/calendar'
import {
  parseSelection,
  type ActivityFilter,
  type Selection,
} from '../../src/timeline/filters'

import { messages, type Locale } from './timeline/messages'
import TimelineActivityPicker from './TimelineActivityPicker.vue'
import TimelinePeriodFields from './TimelinePeriodFields.vue'

const props = defineProps<{ selection: Selection; locale: Locale }>()
const emit = defineEmits<{ change: [selection: Selection]; invalid: [] }>()
const copy = computed(() => messages[props.locale])
const kind = ref<Period['kind'] | 'all'>('all')
const from = ref('')
const to = ref('')
const type = ref<ActivityFilter | ''>('')
const repo = ref('')
const q = ref('')
const expanded = ref(false)
const activityPicker = ref<InstanceType<typeof TimelineActivityPicker>>()
const searchField = ref<HTMLDivElement>()

const periodConfig: Record<Period['kind'] | 'all', [number, string]> = {
  year: [4, '-01-01'],
  month: [7, '-01'],
  date: [10, ''],
  interval: [10, ''],
  all: [10, ''],
}

function formatPeriod(period: Period | undefined): string {
  if (!period) return copy.value.entireHistory
  if (period.kind === 'interval') return period.from + ' – ' + period.to
  return period.from.slice(0, periodConfig[period.kind][0])
}

const summary = computed(() => {
  const { period, type: selectedType, repo: selectedRepo } = props.selection
  const typeName = copy.value.activity[selectedType ?? '']
  return [typeName, formatPeriod(period), selectedRepo].filter(Boolean).join(' · ')
})

function closeFilters(): void {
  expanded.value = false
  activityPicker.value?.close()
}

function toggleFilters(): void {
  if (expanded.value) closeFilters()
  else expanded.value = true
}

const emptyPeriod = { kind: 'all' as const, from: '', to: '' }

function syncDraft(selection: Selection): void {
  closeFilters()
  const active = selection.period ?? emptyPeriod
  kind.value = active.kind
  from.value = active.from
  to.value = active.to
  type.value = selection.type ?? ''
  repo.value = selection.repo ?? ''
  q.value = selection.q ?? ''
}

watch(() => props.selection, syncDraft, { immediate: true })

const periodValue = computed({
  get: () => from.value.slice(0, periodConfig[kind.value][0]),
  set: (value) => {
    from.value = value + periodConfig[kind.value][1]
  },
})

function isOutsideSearch(target: HTMLElement): boolean {
  const field = searchField.value
  return Boolean(activityPicker.value?.isOpen() && field && !field.contains(target))
}

function isRevealTarget(target: EventTarget | null): target is HTMLElement {
  if (!(target instanceof HTMLElement)) return false
  const selector = ':focus-visible, input:is([type="date"], [type="month"]):focus-within'
  return target.matches(selector) && isOutsideSearch(target)
}

function revealFocusedControl(event: FocusEvent): void {
  if (!isRevealTarget(event.target) || !searchField.value) return
  const bounds = event.target.getBoundingClientRect()
  const style = getComputedStyle(event.target)
  const outline = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset)
  const stickyTop = parseFloat(getComputedStyle(searchField.value).top)
  const visibleTop = Math.max(searchField.value.getBoundingClientRect().bottom, stickyTop)
  if (bounds.top - outline < visibleTop || bounds.bottom + outline > window.innerHeight) {
    event.target.scrollIntoView({ block: 'center', inline: 'nearest' })
  }
}

function buildSelectionParams(): URLSearchParams {
  if (kind.value === 'all') return new URLSearchParams()
  if (kind.value === 'interval')
    return new URLSearchParams({ from: from.value, to: to.value })
  return new URLSearchParams({ [kind.value]: periodValue.value })
}

function apply(): void {
  const parameters = buildSelectionParams()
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
  <form
    class="filters"
    novalidate
    @submit.prevent="apply"
    @focusin="revealFocusedControl"
  >
    <div ref="searchField" class="search-field">
      <label>{{ copy.query }} <input v-model="q" type="search" maxlength="1000" /></label>
      <button type="submit" class="primary search-submit">{{ copy.search }}</button>
    </div>
    <div class="filter-actions">
      <button
        type="button"
        class="filter-toggle"
        :aria-label="copy.filters"
        :aria-expanded="expanded"
        aria-controls="timeline-filter-fields"
        aria-describedby="timeline-filter-summary"
        @click="toggleFilters"
      >
        <strong>{{ copy.filters }}</strong>
        <span aria-hidden="true">{{ expanded ? '▴' : '▾' }}</span>
        <span id="timeline-filter-summary">{{ summary }}</span>
      </button>
      <button type="button" @click="emit('change', {})">{{ copy.clear }}</button>
    </div>
    <div v-show="expanded" id="timeline-filter-fields" class="filter-fields">
      <TimelinePeriodFields
        v-model:kind="kind"
        v-model:from="from"
        v-model:to="to"
        v-model:repo="repo"
        v-model:period-value="periodValue"
        :locale="locale"
      />
      <TimelineActivityPicker ref="activityPicker" v-model="type" :locale="locale" />
    </div>
  </form>
</template>

<style scoped src="./TimelineFilters.css"></style>
