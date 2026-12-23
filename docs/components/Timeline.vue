<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, provide, ref } from 'vue'
import { withBase } from 'vitepress'
import { coverageForMonth, UnsupportedVersionError, type Detail, type Manifest, type MonthEntry, type PublicEvent, type RepositoryEntry } from '../../src/timeline/dataset'
import { eligibleDay, parsePeriod, periodMonths, shiftDay, utcBounds } from '../../src/timeline/calendar'
import { filterEvents, parseSelection, selectionParams, type Selection } from '../../src/timeline/filters'
import { getDetails, getManifest, getMonth, getRepositories } from './timeline/data-access'
import { inlineContextKey, onceWhileSuccessful } from './timeline/inline-context'
import { messages, coverageReason, sourceLabel, type Locale } from './timeline/messages'
import TimelineDay from './TimelineDay.vue'
import TimelineFilters from './TimelineFilters.vue'

defineOptions({ name: 'ActivityTimeline' })
const props = defineProps<{ locale: Locale }>()
const copy = computed(() => messages[props.locale])
const manifest = ref<Manifest>()
const selection = ref<Selection>()
const batchSize = 30
const matches = ref<PublicEvent[]>([])
const seen = new Set<string>()
const hadEvents = ref(false)
const displayedCount = ref(0)
const sentinel = ref<HTMLElement>()
const timeline = ref<HTMLElement>()
const retryButton = ref<HTMLButtonElement>()
const moreButton = ref<HTMLButtonElement>()
const feedStatus = ref<HTMLElement>()
const retrying = ref(false)
const moreFocused = ref(false)
const cache = new Map<string, { entry: MonthEntry; rows: PublicEvent[] }>()
let target = batchSize
let observer: IntersectionObserver | undefined
const loading = ref(true)
const failure = ref(false)
const invalid = ref(false)
const unsupported = ref(false)
const loaded = ref<string[]>([])
const queryString = ref('')
let controller: AbortController | undefined

const otherLocale = computed(() => withBase(props.locale === 'en' ? '/pt/' : '/') + queryString.value)
const selectedVisiblePeriod = computed(() => {
  if (!selection.value || !manifest.value) return undefined
  const months = manifest.value.months.map(entry => entry.month).sort()
  const first = months[0]
  const last = months.at(-1)
  const lower = manifest.value.window?.from ?? (first ? first + '-01' : undefined)
  const upper = manifest.value.window?.through ?? (last ? parsePeriod(new URLSearchParams({ month: last }), '').to : undefined)
  const period = selection.value.period ?? (lower && upper ? { kind: 'interval' as const, from: lower, to: upper } : undefined)
  if (!period) return undefined
  const window = manifest.value?.window
  const from = window?.from && window.from > period.from ? window.from : period.from
  const to = window?.through && window.through < period.to ? window.through : period.to
  return from <= to ? { ...period, from, to } : undefined
})
const hiddenEarlier = computed(() => !!(manifest.value?.window?.from && selection.value && (!selection.value.period || selection.value.period.from < manifest.value.window.from)))
const notYetEligible = computed(() => !!(manifest.value?.window && selection.value && selection.value.period && selection.value.period.to > eligibleDay(new Date().toISOString())))
const awaitingCollection = computed(() => !!(manifest.value?.window?.through && selection.value &&
  (!selection.value.period || selection.value.period.to > manifest.value.window.through) && manifest.value.window.through < eligibleDay(new Date().toISOString())))
const relevant = computed(() => selectedVisiblePeriod.value && manifest.value ? periodMonths(selectedVisiblePeriod.value).map(month => ({
  month, entry: manifest.value?.months.find(entry => entry.month === month),
})) : [])
const available = computed(() => relevant.value.flatMap(item => item.entry ? [item.entry] : []))
const scopeKey = computed(() => JSON.stringify([
  selectedVisiblePeriod.value?.from, selectedVisiblePeriod.value?.to,
  available.value.map(entry => [entry.month, entry.digest, entry.count]),
]))
const remaining = computed(() => available.value.slice(loaded.value.length))
const visible = computed(() => matches.value.slice(0, displayedCount.value))
const hasMore = computed(() => remaining.value.length > 0 || matches.value.length > displayedCount.value)
const exhausted = computed(() => !!manifest.value && !loading.value && !failure.value && !invalid.value && !unsupported.value && !hasMore.value)
const coverageState = computed(() => relevant.value.map(item => {
  const month = parsePeriod(new URLSearchParams({ month: item.month }), '')
  const from = selectedVisiblePeriod.value?.from ?? month.from
  const to = selectedVisiblePeriod.value?.to ?? month.to
  return { ...item, status: coverageForMonth(item.entry?.coverage ?? [], from > month.from ? from : month.from, to < month.to ? to : month.to) }
}))
const incomplete = computed(() => coverageState.value.some(item => item.status !== 'consulted') || !!manifest.value?.gaps.length)
const grouped = computed(() => {
  const groups = new Map<string, PublicEvent[]>()
  for (const event of visible.value) {
    const group = groups.get(event.localDate) ?? []
    group.push(event)
    groups.set(event.localDate, group)
  }
  return [...groups.entries()]
})

function resetPrefix() {
  matches.value = []
  seen.clear()
  hadEvents.value = false
  loaded.value = []
}

async function loadBatch(active: AbortController, refresh: boolean) {
  loading.value = true
  failure.value = false
  try {
    if (refresh || !manifest.value) {
      const updated = await getManifest(active.signal)
      if (active.signal.aborted) return
      const previousScope = scopeKey.value
      manifest.value = updated
      if (scopeKey.value !== previousScope) resetPrefix()
    }
    while (remaining.value.length && matches.value.length < target) {
      const entry = remaining.value[0]
      const cached = cache.get(entry.month)
      const rows = cached?.entry.digest === entry.digest && cached.entry.count === entry.count
        ? cached.rows : await getMonth(entry, active.signal)
      if (active.signal.aborted) return
      cache.set(entry.month, { entry, rows })
      hadEvents.value ||= rows.length > 0
      for (const row of filterEvents(rows, { ...selection.value, period: selectedVisiblePeriod.value })) {
        if (seen.has(row.id)) continue
        seen.add(row.id)
        matches.value.push(row)
      }
      loaded.value.push(entry.month)
    }
  } catch (error) {
    if (active.signal.aborted) return
    if (error instanceof UnsupportedVersionError) unsupported.value = true
    else failure.value = true
  } finally {
    if (!active.signal.aborted) {
      displayedCount.value = Math.min(target, matches.value.length)
      loading.value = false
      await nextTick()
      resumeAutomaticLoading(active)
    }
  }
}

async function readSelection() {
  controller?.abort()
  const active = new AbortController()
  controller = active
  loading.value = true
  invalid.value = false
  unsupported.value = false
  failure.value = false
  retrying.value = false
  manifest.value = undefined
  selection.value = undefined
  resetPrefix()
  displayedCount.value = 0
  target = batchSize
  cache.clear()
  queryString.value = window.location.search
  clipboardStatus.value = ''
  try {
    selection.value = parseSelection(new URLSearchParams(queryString.value))
  } catch {
    invalid.value = true
    loading.value = false
    return
  }
  await loadBatch(active, false)
}

function loadMore() {
  if (!controller || loading.value || retrying.value || failure.value || invalid.value || !hasMore.value) return
  target = displayedCount.value + batchSize
  void loadBatch(controller, false)
}
function checkNearEnd() {
  const bounds = sentinel.value?.getBoundingClientRect()
  if (bounds && bounds.top <= window.innerHeight + 200 && bounds.bottom >= 0) loadMore()
}
function resumeAutomaticLoading(active: AbortController) {
  if (active.signal.aborted || loading.value || retrying.value || failure.value || invalid.value || !hasMore.value) return
  if (observer && sentinel.value) {
    observer.unobserve(sentinel.value)
    observer.observe(sentinel.value)
  }
  checkNearEnd()
}
async function retry() {
  if (!controller || !failure.value || loading.value || retrying.value) return
  const active = controller
  const previousIds = new Set(visible.value.map(row => row.id))
  retrying.value = true
  await loadBatch(active, true)
  if (active.signal.aborted) return
  if (!failure.value && document.activeElement === retryButton.value) {
    const firstNew = visible.value.findIndex(row => !previousIds.has(row.id))
    const nextLink = timeline.value?.querySelectorAll<HTMLElement>('.event-row .event-title a')[firstNew]
    const continuation = nextLink ?? (hasMore.value ? moreButton.value : feedStatus.value)
    continuation?.focus({ preventScroll: true })
  }
  retrying.value = false
  await nextTick()
  resumeAutomaticLoading(active)
}
const detailFiles = onceWhileSuccessful<Map<string, Detail>>()
const repositoryFile = onceWhileSuccessful<RepositoryEntry[]>()
provide(inlineContextKey, {
  async details(event) {
    const entry = manifest.value?.months.find(item => item.month === event.localDate.slice(0, 7))
    if (!entry?.details) throw new Error('No published details')
    const details = entry.details
    return (await detailFiles(details.filename + ':' + details.digest, () => getDetails(entry))).get(event.id)
  },
  async repository(event) {
    const current = manifest.value
    if (!current) throw new Error('No manifest')
    const entries = await repositoryFile(current.repositories?.digest ?? 'none', () => getRepositories(current))
    const name = event.repository.name.toLowerCase()
    return entries.find(entry => event.repository.id !== undefined && entry.id === event.repository.id) ??
      entries.find(entry => entry.names.some(item => item.toLowerCase() === name))
  },
  repositoryHref(repo) {
    const query = selection.value ? selectionParams({ ...selection.value, repo }).toString() : new URLSearchParams({ repo }).toString()
    return window.location.pathname + '?' + query
  },
  showRepository(repo) {
    if (selection.value) navigate({ ...selection.value, repo })
  },
})
function navigate(next: Selection) {
  const query = selectionParams(next).toString()
  window.history.pushState(window.history.state, '', window.location.pathname + (query ? '?' + query : ''))
  window.scrollTo(0, 0)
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
    return (!selection.value.period || (selection.value.period.from <= day && selection.value.period.to >= shiftDay(day, -1))) &&
      (!manifest.value.recentThrough || manifest.value.recentThrough < day)
  }
  if (!manifest.value.lastUpdated) return false
  if (!selection.value.period) return now - Date.parse(manifest.value.lastUpdated) > 86400000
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
  observer = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) checkNearEnd()
  }, { rootMargin: '200px' })
  if (sentinel.value) observer.observe(sentinel.value)
  window.addEventListener('popstate', readSelection)
  void readSelection()
})
onUnmounted(() => {
  controller?.abort()
  observer?.disconnect()
  window.removeEventListener('popstate', readSelection)
})
</script>

<template>
  <div ref="timeline" class="timeline">
    <div class="selection-actions">
      <a :href="otherLocale" @click="switchLocale">{{ copy.language }}</a>
      <button v-if="selection" type="button" @click="copyLink">{{ copy.copy }}</button>
      <span role="status">{{ clipboardStatus }}</span>
    </div>
    <div role="status" aria-live="polite">
      <p v-if="invalid">{{ copy.invalid }} <button type="button" @click="reset">{{ copy.reset }}</button></p>
      <p v-if="unsupported">{{ copy.unsupported }}</p>
    </div>
    <template v-if="selection">
      <TimelineFilters :selection="selection" :locale="locale" @change="navigate" @invalid="invalid = true" />
      <div class="metadata">
        <p class="subtle">{{ copy.zone }}</p>
        <p v-if="manifest" class="subtle">{{ copy.updated }}: {{ formattedUpdate }}</p>
        <p v-if="manifest?.recentThrough !== undefined" class="subtle">
          {{ manifest.recentThrough ? copy.recentThrough + ' ' + manifest.recentThrough : copy.noRecent }}
        </p>
        <p v-if="stale" class="subtle">{{ copy.stale }}</p>
      </div>
      <div role="status" aria-live="polite">
        <p v-if="hiddenEarlier" class="subtle">{{ copy.hiddenEarlier }}</p>
        <p v-if="notYetEligible" class="subtle">{{ copy.notYetEligible }}</p>
        <p v-if="awaitingCollection" class="subtle">{{ copy.awaitingCollection }} {{ manifest?.window?.through }}.</p>
        <p v-if="incomplete" class="subtle">{{ copy.incomplete }}</p>
        <p v-if="exhausted && !visible.length && (selectedVisiblePeriod || !selection.period)">
          {{ selection.q || selection.repo || selection.type || hadEvents ? copy.noMatches : coverageState.every(item => item.status === 'unimported') ? copy.noCoverage : copy.noEvents }}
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
      <button v-if="(hasMore && !failure) || moreFocused" ref="moreButton" type="button" :aria-disabled="loading || failure || !hasMore" @focus="moreFocused = true" @blur="moreFocused = false" @click="loadMore()">{{ copy.more }}</button>
    </template>
    <div ref="feedStatus" class="feed-status" role="status" aria-live="polite" tabindex="-1">
      <p v-if="loading || failure || retrying || exhausted || hasMore">
        <template v-if="loading">{{ copy.loading }} <span v-if="manifest" class="subtle">{{ copy.progress }}: {{ loaded.length }} / {{ available.length }}</span></template>
        <template v-else-if="failure">{{ copy.error }}</template>
        <template v-else-if="exhausted">{{ copy.end }}</template>
        <template v-else-if="hasMore">{{ copy.additional }}</template>
        <button v-if="failure || retrying" ref="retryButton" type="button" :aria-disabled="retrying" @click="retry">{{ copy.retry }}</button>
      </p>
    </div>
    <div ref="sentinel" aria-hidden="true"></div>
  </div>
</template>

<style scoped>
.timeline { min-width: 0; }
.metadata { display: flex; flex-wrap: wrap; column-gap: 12px; row-gap: 2px; margin: 4px 0; }
.timeline .metadata .subtle { margin: 0; }
.feed-status { color: var(--vp-c-text-2); font-size: 14px; }
.coverage { font-size: 13px; color: var(--vp-c-text-2); }
.selection-actions { margin: 6px 0; display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.timeline .subtle { font-size: 13px; color: var(--vp-c-text-2); margin: 2px 0; line-height: 1.5; }
.timeline .coverage { margin: 4px 0; }
</style>
