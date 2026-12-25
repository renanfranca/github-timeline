<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { withBase } from 'vitepress'
import { selectionParams, type Selection } from '../../src/timeline/filters'
import type { Manifest } from '../../src/timeline/dataset'
import { provideInlineContext } from './timeline/context-provider'
import { messages, coverageReason, sourceLabel, type Locale } from './timeline/messages'
import { usePublishedWindow } from './timeline/published-window'
import { useFeed } from './timeline/use-feed'
import TimelineDay from './TimelineDay.vue'
import TimelineFilters from './TimelineFilters.vue'

defineOptions({ name: 'ActivityTimeline' })
const props = defineProps<{ locale: Locale }>()
const copy = computed(() => messages[props.locale])
const manifest = ref<Manifest>()
const selection = ref<Selection>()
const { selectedVisiblePeriod, hiddenEarlier, notYetEligible, awaitingCollection, available, coverageState, incomplete, stale } = usePublishedWindow(manifest, selection)
const feed = useFeed({ manifest, selection }, { selectedVisiblePeriod, available })
const { hadEvents, sentinel, retrying, loading, failure, invalid, unsupported, loaded, visible, hasMore, exhausted, grouped } = feed
const timeline = ref<HTMLElement>()
const retryButton = ref<HTMLButtonElement>()
const moreButton = ref<HTMLButtonElement>()
const feedStatus = ref<HTMLElement>()
const moreFocused = ref(false)
const queryString = ref('')
const clipboardStatus = ref('')

const otherLocale = computed(() => withBase(props.locale === 'en' ? '/pt/' : '/') + queryString.value)
const formattedUpdate = computed(() => manifest.value?.lastUpdated
  ? Intl.DateTimeFormat(props.locale === 'pt' ? 'pt-BR' : 'en', { dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23', timeZone: 'America/Sao_Paulo' }).format(new Date(manifest.value.lastUpdated))
  : copy.value.never)
provideInlineContext(manifest, selection, navigate)

async function readSelection() {
  queryString.value = window.location.search
  clipboardStatus.value = ''
  await feed.read(queryString.value)
}
function focusContinuation(previousIds: Set<string>) {
  if (document.activeElement !== retryButton.value) return
  const firstNew = visible.value.findIndex(row => !previousIds.has(row.id))
  const nextLink = timeline.value?.querySelectorAll<HTMLElement>('.event-row .event-title a')[firstNew]
  const continuation = nextLink ?? (hasMore.value ? moreButton.value : feedStatus.value)
  continuation?.focus({ preventScroll: true })
}
function navigate(next: Selection) {
  const query = selectionParams(next).toString()
  window.history.pushState(window.history.state, '', window.location.pathname + (query ? '?' + query : ''))
  window.scrollTo(0, 0)
  void readSelection()
}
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
      <button v-if="(hasMore && !failure) || moreFocused" ref="moreButton" type="button" :aria-disabled="loading || failure || !hasMore" @focus="moreFocused = true" @blur="moreFocused = false" @click="feed.loadMore()">{{ copy.more }}</button>
    </template>
    <div ref="feedStatus" class="feed-status" role="status" aria-live="polite" tabindex="-1">
      <p v-if="loading || failure || retrying || exhausted || hasMore">
        <template v-if="loading">{{ copy.loading }} <span v-if="manifest" class="subtle">{{ copy.progress }}: {{ loaded.length }} / {{ available.length }}</span></template>
        <template v-else-if="failure">{{ copy.error }}</template>
        <template v-else-if="exhausted">{{ copy.end }}</template>
        <template v-else-if="hasMore">{{ copy.additional }}</template>
        <button v-if="failure || retrying" ref="retryButton" type="button" :aria-disabled="retrying" @click="feed.retry(focusContinuation)">{{ copy.retry }}</button>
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
