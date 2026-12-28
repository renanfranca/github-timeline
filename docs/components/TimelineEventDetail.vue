<script setup lang="ts">
import { computed, inject, ref, watch } from 'vue'

import { detailKindOf, type Detail, type PublicEvent } from '../../src/timeline/dataset'
import { renderMarkdown } from '../../src/timeline/markdown'

import { inlineContextKey } from './timeline/inline-context'
import { civilDate, messages, type Locale } from './timeline/messages'

type Load<T> = { state: 'idle' | 'loading' | 'error' | 'ready'; value?: T }

const props = defineProps<{
  event: PublicEvent
  locale: Locale
  open: boolean
  panelId: string
}>()
const context = inject(inlineContextKey, undefined)
const copy = computed(() => messages[props.locale])
const detail = ref<Load<Detail>>({ state: 'idle' })

const detailLabel = computed(() => {
  const value = detail.value.value
  if (!value) return copy.value.detailKinds[detailKindOf(props.event.type)]
  if (value.kind === 'review_comment' && value.path) {
    return value.path + (value.line ? ':' + value.line : '')
  }
  return copy.value.detailKinds[value.kind]
})

const rendered = computed(() =>
  detail.value.value ? renderMarkdown(detail.value.value.text, props.locale) : '',
)

function isSettled(state: Load<Detail>['state']): boolean {
  return state === 'loading' || state === 'ready'
}

async function loadDetail(): Promise<void> {
  if (!context || isSettled(detail.value.state)) return
  detail.value = { state: 'loading' }
  try {
    const value = await context.details(props.event)
    detail.value = value ? { state: 'ready', value } : { state: 'error' }
  } catch {
    detail.value = { state: 'error' }
  }
}

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) loadDetail().catch(() => {})
  },
)
</script>

<template>
  <section v-if="open" :id="panelId" class="event-detail" :aria-label="detailLabel">
    <div role="status" aria-live="polite">
      <p v-if="detail.state === 'loading'" class="subtle">{{ copy.detailsLoading }}</p>
      <p v-else-if="detail.state === 'error'" class="subtle">
        {{ copy.detailsError }}
        <button type="button" class="inline-control" @click="loadDetail">
          {{ copy.retry }}
        </button>
      </p>
    </div>
    <template v-if="detail.value">
      <p class="detail-label">{{ detailLabel }}</p>
      <!-- Rendered only by the restricted Markdown renderer: no raw HTML, images or unsafe links. -->
      <div class="detail-text" v-html="rendered"></div>
      <p v-if="detail.value.truncated">
        <a :href="event.url">{{ copy.continueReading }}</a>
      </p>
      <p class="subtle">
        {{ copy.captured }} {{ civilDate(detail.value.capturedAt, locale) }} ·
        <a :href="event.url">{{ copy.viewOriginal }}</a>
      </p>
    </template>
  </section>
</template>

<style scoped>
.event-detail {
  margin: 10px 0 4px;
  padding: 10px 12px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  background: var(--vp-c-bg-soft);
  font-size: 14px;
  min-width: 0;
}
.event-detail p {
  margin: 4px 0;
  line-height: 1.5;
}
.detail-label {
  font-weight: 600;
  color: var(--vp-c-text-1);
}
.subtle {
  color: var(--vp-c-text-2);
  font-size: 13px;
}
.detail-text {
  min-width: 0;
  overflow-wrap: anywhere;
}
.detail-text :deep(.md-scroll) {
  overflow-x: auto;
  max-width: 100%;
  margin: 8px 0;
}
.detail-text :deep(pre) {
  margin: 0;
  padding: 8px;
  background: var(--vp-c-bg-alt);
  border-radius: 6px;
  overflow-wrap: normal;
  white-space: pre;
}
.detail-text :deep(table) {
  border-collapse: collapse;
  overflow-wrap: normal;
}
.detail-text :deep(th),
.detail-text :deep(td) {
  border: 1px solid var(--vp-c-divider);
  padding: 4px 8px;
  white-space: nowrap;
}
.detail-text :deep(h1),
.detail-text :deep(h2),
.detail-text :deep(h3),
.detail-text :deep(h4) {
  font-size: 15px;
  margin: 8px 0 4px;
  padding: 0;
  border: 0;
}
.detail-text :deep(blockquote) {
  margin: 6px 0;
  padding-left: 10px;
  border-left: 3px solid var(--vp-c-divider);
  color: var(--vp-c-text-2);
}
.detail-text :deep(ul),
.detail-text :deep(ol) {
  margin: 4px 0;
  padding-left: 20px;
}
.detail-text :deep(li) {
  margin: 2px 0;
}
.detail-text :deep(input[type='checkbox']) {
  margin-right: 4px;
}
</style>
