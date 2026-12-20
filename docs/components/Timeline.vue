<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { withBase } from 'vitepress'
import { coverageForMonth, latestMonth, type Manifest, type MonthEntry } from '../../src/timeline/dataset'
import { eligibleDay, parsePeriod, periodMonths, periodParams, shiftDay, utcBounds } from '../../src/timeline/calendar'
import { filterEvents, parseSelection, selectionParams, type Selection } from '../../src/timeline/filters'
import type { TimelineEvent } from '../../src/timeline/events'
import { getManifest, getMonth } from './timeline/data-access'
import { messages, coverageReason, sourceLabel, type Locale } from './timeline/messages'
import TimelineDay from './TimelineDay.vue'
import TimelineFilters from './TimelineFilters.vue'

defineOptions({ name: 'ActivityTimeline' })
const props = defineProps<{ locale: Locale }>()
const copy = computed(() => messages[props.locale])
const manifest = ref<Manifest>()
const selection = ref<Selection>()
const events = ref<TimelineEvent[]>([])
const loading = ref(true)
const failure = ref(false)
const invalid = ref(false)
const loaded = ref<string[]>([])
const queryString = ref('')
let controller: AbortController | undefined

const otherLocale = computed(() => withBase(props.locale === 'en' ? '/pt/' : '/') + queryString.value)
const selectedVisiblePeriod = computed(() => {
  const period = selection.value?.period
  if (!period) return undefined
  const window = manifest.value?.window
  const from = window?.from && window.from > period.from ? window.from : period.from
  const to = window?.through && window.through < period.to ? window.through : period.to
  return from <= to ? { ...period, from, to } : undefined
})
const hiddenEarlier = computed(() => !!(manifest.value?.window?.from && selection.value && selection.value.period.from < manifest.value.window.from))
const notYetEligible = computed(() => !!(manifest.value?.window && selection.value && selection.value.period.to > eligibleDay(new Date().toISOString())))
const awaitingCollection = computed(() => !!(manifest.value?.window?.through && selection.value &&
  selection.value.period.to > manifest.value.window.through && manifest.value.window.through < eligibleDay(new Date().toISOString())))
const relevant = computed(() => selectedVisiblePeriod.value && manifest.value ? periodMonths(selectedVisiblePeriod.value).map(month => ({
  month, entry: manifest.value?.months.find(entry => entry.month === month),
})) : [])
const available = computed(() => relevant.value.flatMap(item => item.entry ? [item.entry] : []))
const remaining = computed(() => available.value.filter(entry => !loaded.value.includes(entry.month)))
const visible = computed(() => selection.value ? filterEvents(events.value, selection.value) : [])
const coverageState = computed(() => relevant.value.map(item => {
  const month = parsePeriod(new URLSearchParams({ month: item.month }), '')
  const from = selectedVisiblePeriod.value?.from ?? month.from
  const to = selectedVisiblePeriod.value?.to ?? month.to
  return { ...item, status: coverageForMonth(item.entry?.coverage ?? [], from > month.from ? from : month.from, to < month.to ? to : month.to) }
}))
const incomplete = computed(() => remaining.value.length > 0 || failure.value || coverageState.value.some(item => item.status !== 'consulted'))
const grouped = computed(() => {
  const groups = new Map<string, TimelineEvent[]>()
  for (const event of visible.value) {
    const group = groups.get(event.localDate) ?? []
    group.push(event)
    groups.set(event.localDate, group)
  }
  return [...groups.entries()]
})

async function loadEntry(entry: MonthEntry, active: AbortController) {
  const rows = await getMonth(entry, active.signal)
  if (active.signal.aborted) return
  events.value = [...events.value, ...rows]
  loaded.value = [...loaded.value, entry.month]
}

async function readSelection() {
  controller?.abort()
  const active = new AbortController()
  controller = active
  loading.value = true
  invalid.value = false
  failure.value = false
  selection.value = undefined
  loaded.value = []
  events.value = []
  queryString.value = window.location.search
  try {
    const nextManifest = await getManifest(active.signal)
    if (active.signal.aborted) return
    manifest.value = nextManifest
    try {
      const params = new URLSearchParams(queryString.value)
      selection.value = parseSelection(params, latestMonth(nextManifest))
      if (!['date', 'month', 'year', 'from', 'to'].some(key => params.has(key))) {
        for (const [key, value] of periodParams(selection.value.period)) params.set(key, value)
        queryString.value = '?' + params.toString()
        window.history.replaceState(window.history.state, '', queryString.value)
      }
    } catch {
      invalid.value = true
      return
    }
    const entry = remaining.value[0]
    if (entry) await loadEntry(entry, active)
  } catch {
    if (!active.signal.aborted) failure.value = true
  } finally {
    if (!active.signal.aborted) loading.value = false
  }
}

async function loadMore(refresh = false) {
  const active = controller
  if (!active || loading.value || !selection.value) return
  loading.value = true
  failure.value = false
  try {
    if (refresh) {
      const updated = await getManifest(active.signal)
      if (active.signal.aborted) return
      const sameMonths = loaded.value.filter(month => updated.months.find(entry => entry.month === month)?.digest ===
        manifest.value?.months.find(entry => entry.month === month)?.digest)
      events.value = events.value.filter(event => sameMonths.includes(event.localDate.slice(0, 7)))
      loaded.value = sameMonths
      manifest.value = updated
    }
    const entry = remaining.value[0]
    if (entry) await loadEntry(entry, active)
  } catch {
    if (!active.signal.aborted) failure.value = true
  } finally {
    if (!active.signal.aborted) loading.value = false
  }
}
function retry() {
  if (selection.value) void loadMore(true)
  else void readSelection()
}
function navigate(next: Selection) {
  window.history.pushState(window.history.state, '', '?' + selectionParams(next).toString())
  void readSelection()
}
const clipboardStatus = ref('')
const formattedUpdate = computed(() => manifest.value?.lastUpdated
  ? Intl.DateTimeFormat(props.locale === 'pt' ? 'pt-BR' : 'en', { dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23', timeZone: 'America/Sao_Paulo' }).format(new Date(manifest.value.lastUpdated))
  : copy.value.never)
const stale = computed(() => {
  if (!selection.value || !manifest.value) return false
  const now = Date.now()
  if (manifest.value.recentThrough !== undefined) {
    const day = eligibleDay(new Date(now).toISOString())
    return selection.value.period.from <= day && selection.value.period.to >= shiftDay(day, -1) &&
      (!manifest.value.recentThrough || manifest.value.recentThrough < day)
  }
  if (!manifest.value.lastUpdated) return false
  const bounds = utcBounds(selection.value.period)
  return now - Date.parse(manifest.value.lastUpdated) > 86400000 &&
    Date.parse(bounds.start) < now && Date.parse(bounds.end) > now - 2 * 86400000
})
async function copyLink() {
  try {
    await navigator.clipboard.writeText(window.location.href)
    clipboardStatus.value = copy.value.copied
  } catch {
    clipboardStatus.value = copy.value.copyFailed
  }
}
function reset() {
  window.history.pushState(window.history.state, '', window.location.pathname)
  void readSelection()
}
function switchLocale(event: MouseEvent) {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  event.stopPropagation()
  window.location.assign(otherLocale.value)
}
onMounted(() => {
  window.addEventListener('popstate', readSelection)
  void readSelection()
})
onUnmounted(() => {
  controller?.abort()
  window.removeEventListener('popstate', readSelection)
})
</script>

<template>
  <div class="timeline">
    <a :href="otherLocale" @click="switchLocale">{{ copy.language }}</a>
    <p class="subtle">{{ copy.zone }}</p>
    <p v-if="manifest" class="subtle">{{ copy.updated }}: {{ formattedUpdate }}</p>
    <p v-if="manifest?.recentThrough !== undefined" class="subtle">
      {{ manifest.recentThrough ? copy.recentThrough + ' ' + manifest.recentThrough : copy.noRecent }}
    </p>
    <p v-if="stale" class="subtle">{{ copy.stale }}</p>
    <div role="status" aria-live="polite">
      <p v-if="loading">{{ copy.loading }}</p>
      <p v-if="failure">{{ copy.error }} <button type="button" @click="retry">{{ copy.retry }}</button></p>
      <p v-if="invalid">{{ copy.invalid }} <button type="button" @click="reset">{{ copy.reset }}</button></p>
    </div>
    <template v-if="selection">
      <TimelineFilters :selection="selection" :locale="locale" @change="navigate" @invalid="invalid = true" />
      <div class="selection-actions">
        <p class="subtle">{{ selection.period.from }} – {{ selection.period.to }}</p>
        <button type="button" @click="copyLink">{{ copy.copy }}</button>
        <span role="status">{{ clipboardStatus }}</span>
      </div>
      <div role="status" aria-live="polite">
        <p class="subtle">{{ copy.progress }}: {{ loaded.length }} / {{ available.length }}</p>
        <p v-if="hiddenEarlier">{{ copy.hiddenEarlier }}</p>
        <p v-if="notYetEligible">{{ copy.notYetEligible }}</p>
        <p v-if="awaitingCollection">{{ copy.awaitingCollection }} {{ manifest?.window?.through }}.</p>
        <p v-if="selectedVisiblePeriod && incomplete">{{ copy.incomplete }}</p>
        <p v-if="selectedVisiblePeriod && !loading && !failure && !visible.length && !invalid">
          {{ events.length ? copy.noMatches : coverageState.every(item => item.status === 'unimported') ? copy.noCoverage : copy.noEvents }}
        </p>
      </div>
      <details class="coverage">
        <summary>{{ copy.coverage }}</summary>
        <ul>
          <li v-for="item in coverageState" :key="item.month">
            {{ item.month }} · {{ copy[item.status] }}
            <ul v-if="item.entry?.coverage.length">
              <li v-for="record in item.entry.coverage" :key="record.source + record.from + record.to + record.status + record.reasons.join()">
                {{ sourceLabel(record.source) }} · {{ record.from }} – {{ record.to }} · {{ copy[record.status] }}
                <ul v-if="record.reasons.length">
                  <li v-for="reason in record.reasons" :key="reason">{{ coverageReason(reason, locale) }}</li>
                </ul>
              </li>
            </ul>
          </li>
        </ul>
              <ul v-if="manifest?.gaps.length">
          <li v-for="gap in manifest.gaps" :key="gap">{{ coverageReason(gap, locale) }}</li>
        </ul>
      </details>
      <TimelineDay v-for="[day, rows] in grouped" :key="day" :day="day" :events="rows" :locale="locale" />
      <button v-if="remaining.length && !failure" type="button" :disabled="loading" @click="loadMore()">{{ copy.more }}</button>
    </template>
  </div>
</template>

<style scoped>
.timeline { min-width: 0; }
.coverage { font-size: 13px; color: var(--vp-c-text-2); }
.selection-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.subtle { font-size: 13px; color: var(--vp-c-text-2); margin: 6px 0; }
</style>
