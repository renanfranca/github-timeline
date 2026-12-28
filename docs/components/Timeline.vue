<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'

import type { Manifest } from '../../src/timeline/dataset'
import { selectionParams, type Selection } from '../../src/timeline/filters'

import { provideInlineContext } from './timeline/context-provider'
import { messages, type Locale } from './timeline/messages'
import { usePublishedWindow } from './timeline/published-window'
import { useFeed } from './timeline/use-feed'
import TimelineActions from './TimelineActions.vue'
import TimelineCoverage from './TimelineCoverage.vue'
import TimelineDay from './TimelineDay.vue'
import TimelineFeedStatus from './TimelineFeedStatus.vue'
import TimelineFilters from './TimelineFilters.vue'
import TimelineWindowStatus from './TimelineWindowStatus.vue'

defineOptions({ name: 'ActivityTimeline' })
const props = defineProps<{ locale: Locale }>()
const copy = computed(() => messages[props.locale])
const manifest = ref<Manifest>()
const selection = ref<Selection>()
const published = usePublishedWindow(manifest, selection)
const feed = useFeed({ manifest, selection }, published)
const { invalid, unsupported, loading, failure, retrying, exhausted, hasMore } = feed
const { grouped, visible, hadEvents, loaded, sentinel } = feed
const { available, coverageState } = published
const timeline = ref<HTMLElement>()
const moreButton = ref<HTMLButtonElement>()
const feedStatus = ref<InstanceType<typeof TimelineFeedStatus>>()
const moreFocused = ref(false)
const queryString = ref('')

provideInlineContext(manifest, selection, navigate)

function readSelection(): void {
  queryString.value = window.location.search
  feed.read(queryString.value).catch(() => {})
}
function pushPath(path: string): void {
  window.history.pushState(window.history.state, '', path)
  readSelection()
}
function continuationOf(firstNew: number): HTMLElement | undefined {
  const nextLink = timeline.value?.querySelectorAll<HTMLElement>(
    '.event-row .event-title a',
  )[firstNew]
  if (nextLink) return nextLink
  return feed.hasMore.value ? moreButton.value : undefined
}
function focusContinuation(previousIds: Set<string>): void {
  if (!feedStatus.value?.isRetryFocused()) return
  const firstNew = feed.visible.value.findIndex((row) => !previousIds.has(row.id))
  const target = continuationOf(firstNew)
  if (target) target.focus({ preventScroll: true })
  else feedStatus.value.focusPanel()
}
function navigate(next: Selection): void {
  const query = selectionParams(next).toString()
  window.scrollTo(0, 0)
  pushPath(window.location.pathname + (query ? '?' + query : ''))
}
function reset(): void {
  pushPath(window.location.pathname)
}
onMounted(() => {
  window.addEventListener('popstate', readSelection)
  readSelection()
})
onUnmounted(() => {
  window.removeEventListener('popstate', readSelection)
})
</script>

<template>
  <div ref="timeline" class="timeline">
    <TimelineActions
      :locale="locale"
      :query-string="queryString"
      :has-selection="Boolean(selection)"
    />
    <div role="status" aria-live="polite">
      <p v-if="invalid">
        {{ copy.invalid }} <button type="button" @click="reset">{{ copy.reset }}</button>
      </p>
      <p v-if="unsupported">{{ copy.unsupported }}</p>
    </div>
    <template v-if="selection">
      <TimelineFilters
        :selection="selection"
        :locale="locale"
        @change="navigate"
        @invalid="invalid = true"
      />
      <TimelineWindowStatus
        :manifest="manifest"
        :selection="selection"
        :published="published"
        :exhausted="exhausted"
        :has-visible="visible.length > 0"
        :had-events="hadEvents"
        :locale="locale"
      />
      <TimelineCoverage
        :coverage-state="coverageState"
        :gaps="manifest?.gaps ?? []"
        :locale="locale"
      />
      <TimelineDay
        v-for="[day, rows] in grouped"
        :key="day"
        :day="day"
        :events="rows"
        :locale="locale"
      />
      <button
        v-if="(hasMore && !failure) || moreFocused"
        ref="moreButton"
        type="button"
        :aria-disabled="loading || failure || !hasMore"
        @focus="moreFocused = true"
        @blur="moreFocused = false"
        @click="feed.loadMore()"
      >
        {{ copy.more }}
      </button>
    </template>
    <TimelineFeedStatus
      ref="feedStatus"
      :loading="loading"
      :failure="failure"
      :retrying="retrying"
      :exhausted="exhausted"
      :has-more="hasMore"
      :loaded-count="loaded.length"
      :available-count="available.length"
      :has-manifest="Boolean(manifest)"
      :locale="locale"
      @retry="feed.retry(focusContinuation)"
    />
    <div ref="sentinel" aria-hidden="true"></div>
  </div>
</template>

<style scoped src="./Timeline.css"></style>
