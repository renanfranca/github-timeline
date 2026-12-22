<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { parseSelection, type ActivityFilter, type Selection } from '../../src/timeline/filters'
import type { Period } from '../../src/timeline/calendar'
import { activityGroups, messages, type Locale } from './timeline/messages'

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
const activityPicker = ref<HTMLDetailsElement>()
const searchField = ref<HTMLDivElement>()

const summary = computed(() => {
  const { period, type, repo } = props.selection
  const periodName = !period ? copy.value.entireHistory : period.kind === 'interval'
    ? period.from + ' – ' + period.to
    : period.from.slice(0, period.kind === 'year' ? 4 : period.kind === 'month' ? 7 : 10)
  const typeName = copy.value.activity[type ?? '']
  return [typeName, periodName, repo].filter(Boolean).join(' · ')
})

function closeFilters() {
  expanded.value = false
  if (activityPicker.value) activityPicker.value.open = false
}

function toggleFilters() {
  if (expanded.value) closeFilters()
  else expanded.value = true
}

watch(() => props.selection, selection => {
  closeFilters()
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
function revealFocusedControl(event: FocusEvent) {
  const control = event.target
  if (!(control instanceof HTMLElement) ||
    !control.matches(':focus-visible, input:is([type="date"], [type="month"]):focus-within') ||
    !activityPicker.value?.open || !searchField.value || searchField.value.contains(control)) return
  const bounds = control.getBoundingClientRect()
  const style = getComputedStyle(control)
  const outline = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset)
  const visibleTop = Math.max(searchField.value.getBoundingClientRect().bottom, parseFloat(getComputedStyle(searchField.value).top))
  if (bounds.top - outline < visibleTop || bounds.bottom + outline > window.innerHeight) {
    control.scrollIntoView({ block: 'center', inline: 'nearest' })
  }
}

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
  <form class="filters" novalidate @submit.prevent="apply" @focusin="revealFocusedControl">
    <div ref="searchField" class="search-field">
      <label>{{ copy.query }} <input v-model="q" type="search" maxlength="1000" /></label>
      <button type="submit" class="primary search-submit">{{ copy.search }}</button>
    </div>
    <div class="filter-actions">
      <button type="button" class="filter-toggle" :aria-label="copy.filters" :aria-expanded="expanded" aria-controls="timeline-filter-fields" aria-describedby="timeline-filter-summary" @click="toggleFilters">
        <strong>{{ copy.filters }}</strong> <span aria-hidden="true">{{ expanded ? '▴' : '▾' }}</span>
        <span id="timeline-filter-summary">{{ summary }}</span>
      </button>
      <button type="button" @click="emit('change', {})">{{ copy.clear }}</button>
    </div>
    <div v-show="expanded" id="timeline-filter-fields" class="filter-fields">
      <div class="period-and-repo">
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
        <label>{{ copy.repo }} <input v-model="repo" type="search" maxlength="250" /></label>
      </div>
      <details ref="activityPicker" class="activity-picker">
        <summary :aria-label="copy.type" aria-describedby="draft-activity">{{ copy.type }} <strong id="draft-activity">{{ copy.activity[type] }}</strong></summary>
        <div class="activity-options">
          <div v-for="column in activityGroups" :key="column[0].id" class="activity-column">
            <fieldset v-for="group in column" :key="group.id">
              <legend>{{ copy.groups[group.id] }}</legend>
              <label v-for="value in group.values" :key="value">
                <input v-model="type" type="radio" name="activity" :value="value" />
                <span>{{ copy.activity[value] }}</span>
              </label>
            </fieldset>
          </div>
        </div>
      </details>
    </div>
  </form>
</template>

<style scoped>
.filters { background: var(--vp-c-bg-soft); border: 1px solid var(--vp-c-divider); padding: 8px; border-radius: 8px; }
.search-field { display: flex; gap: 8px; align-items: end; margin-bottom: 4px; }
.filters:has(.activity-picker[open]) .search-field {
  position: sticky;
  /* VitePress's mobile return-to-top bar is 48px tall. */
  top: calc(48px + var(--vp-layout-top-height, 0px));
  z-index: 1;
  padding-block: 5px;
  background: var(--vp-c-bg-soft);
}
@media (min-width: 960px) {
  .filters:has(.activity-picker[open]) .search-field { top: calc(var(--vp-nav-height) + var(--vp-layout-top-height, 0px)); }
}
.search-field label { flex: 1; font-size: 15px; color: var(--vp-c-text-1); font-weight: 500; }
.search-field input { font-size: 16px; padding: 8px 10px; }
.search-field .search-submit { min-height: 42px; padding-inline: 16px; }
.filter-fields { display: grid; gap: 8px; margin-top: 8px; }
.period-and-repo { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 180px), 1fr)); gap: 8px; }
label { display: flex; flex-direction: column; font-size: 13px; color: var(--vp-c-text-2); min-width: 0; }
input, select { color: var(--vp-c-text-1); background: var(--vp-c-bg); border: 1px solid var(--vp-c-divider); border-radius: 5px; padding: 6px; min-width: 0; width: 100%; }
.filters:has(.activity-picker[open]) input:is([type="date"], [type="month"]):focus-within { outline: 2px solid var(--vp-c-brand-1); outline-offset: 3px; }
.filter-actions { display: flex; align-items: center; gap: 6px; }
.filters:has(.activity-picker[open]) .filter-actions button:focus-visible { outline-offset: 2px; }
.filter-toggle { flex: 1; min-width: 0; text-align: left; overflow-wrap: anywhere; line-height: 1.4; }
.filter-toggle #timeline-filter-summary { color: var(--vp-c-text-2); font-size: 13px; margin-inline-start: 4px; }
.filter-actions > button:last-child { flex-shrink: 0; }
.activity-picker { min-width: 0; background: var(--vp-c-bg); border: 1px solid var(--vp-c-divider); border-radius: 5px; }
.activity-picker summary { padding: 8px; cursor: pointer; color: var(--vp-c-text-2); font-size: 14px; overflow-wrap: anywhere; }
.activity-picker summary strong { margin-inline-start: 4px; color: var(--vp-c-text-1); }
.activity-picker summary:focus-visible { outline: 2px solid var(--vp-c-brand-1); outline-offset: 3px; }
.activity-options { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 250px), 1fr)); gap: 12px; padding: 4px 12px 12px; }
.activity-column { display: grid; align-content: start; gap: 12px; min-width: 0; }
.activity-options fieldset { min-width: 0; margin: 0; padding: 0; border: 0; }
.activity-options legend { max-width: 100%; padding: 0; color: var(--vp-c-text-1); font-size: 14px; font-weight: 600; overflow-wrap: anywhere; }
.activity-options label { display: flex; flex-direction: row; align-items: center; gap: 8px; padding: 5px 0; min-height: 32px; font-size: 14px; cursor: pointer; }
.activity-options label span { min-width: 0; overflow-wrap: anywhere; }
.activity-options input { appearance: auto; flex: 0 0 16px; width: 16px; height: 16px; margin: 0; padding: 0; accent-color: var(--vp-c-brand-1); cursor: pointer; }
</style>
