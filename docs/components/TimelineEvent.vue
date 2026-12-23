<script setup lang="ts">
import { computed, inject, nextTick, ref } from 'vue'
import { localTime } from '../../src/timeline/calendar'
import { detailKindOf, type Detail, type PublicEvent, type RepositoryEntry } from '../../src/timeline/dataset'
import { renderMarkdown } from '../../src/timeline/markdown'
import { civilDate, formatCount, messages, type Locale } from './timeline/messages'
import { inlineContextKey } from './timeline/inline-context'

const props = defineProps<{ event: PublicEvent; locale: Locale }>()
const context = inject(inlineContextKey, undefined)
const copy = computed(() => messages[props.locale])
const action = computed(() => {
  const { event, locale } = props
  if (event.relationship === 'accepted_pr') return messages[locale].accepted
  if (event.type === 'ref_created' || event.type === 'ref_deleted') {
    const created = event.type === 'ref_created'
    const kind = event.resource.kind
    if (locale === 'en') return ({ repository: 'Repository', branch: 'Branch', tag: 'Tag' })[kind] + (created ? ' created' : ' deleted')
    if (kind === 'repository') return created ? 'Repositório criado' : 'Repositório excluído'
    return (kind === 'branch' ? 'Branch' : 'Tag') + (created ? ' criada' : ' excluída')
  }
  return messages[locale].actions[event.type]
})
const outcome = computed(() => {
  const { event, locale } = props
  if (event.type !== 'review' || !event.resource.outcome) return undefined
  const values: Record<string, [string, string]> = {
    APPROVED: ['Approved', 'Aprovado'],
    CHANGES_REQUESTED: ['Changes requested', 'Alterações solicitadas'],
    COMMENTED: ['Commented', 'Comentado'],
    DISMISSED: ['Dismissed', 'Dispensado'],
  }
  return values[event.resource.outcome]?.[locale === 'pt' ? 1 : 0]
})

const key = computed(() => props.event.id.replace(/[^A-Za-z0-9_-]/g, '-'))
type Load<T> = { state: 'idle' | 'loading' | 'error' | 'ready'; value?: T }

const detailsOpen = ref(false)
const detail = ref<Load<Detail>>({ state: 'idle' })
const detailLabel = computed(() => {
  const value = detail.value.value
  if (!value) return copy.value.detailKinds[detailKindOf(props.event.type)]
  if (value.kind === 'review_comment' && value.path) return value.path + (value.line ? ':' + value.line : '')
  return copy.value.detailKinds[value.kind]
})
const rendered = computed(() => detail.value.value ? renderMarkdown(detail.value.value.text, props.locale) : '')
async function loadDetail() {
  if (!context || detail.value.state === 'loading' || detail.value.state === 'ready') return
  detail.value = { state: 'loading' }
  try {
    const value = await context.details(props.event)
    detail.value = value ? { state: 'ready', value } : { state: 'error' }
  } catch {
    detail.value = { state: 'error' }
  }
}
function toggleDetails() {
  detailsOpen.value = !detailsOpen.value
  if (detailsOpen.value) void loadDetail()
}

const cardOpen = ref(false)
const repositoryButton = ref<HTMLButtonElement>()
const repository = ref<Load<RepositoryEntry | undefined>>({ state: 'idle' })
const available = computed(() => {
  const value = repository.value.value
  return value && !('unavailable' in value) ? value : undefined
})
async function loadRepository() {
  if (!context || repository.value.state === 'loading' || repository.value.state === 'ready') return
  repository.value = { state: 'loading' }
  try {
    repository.value = { state: 'ready', value: await context.repository(props.event) }
  } catch {
    repository.value = { state: 'error' }
  }
}
function toggleCard() {
  cardOpen.value = !cardOpen.value
  if (cardOpen.value) void loadRepository()
}
async function closeCard() {
  if (!cardOpen.value) return
  cardOpen.value = false
  await nextTick()
  repositoryButton.value?.focus({ preventScroll: true })
}
function showRepository(event: MouseEvent) {
  if (!context || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  context.showRepository(props.event.repository.name)
}
</script>

<template>
  <li class="event-row">
    <time :datetime="event.timestamp" :title="localTime(event.timestamp)">{{ localTime(event.timestamp).slice(0, 5) }}</time>
    <div class="event-content">
      <div class="event-meta">
        <strong>{{ action }}</strong>
        <button
          ref="repositoryButton" type="button" class="inline-control repository-button"
          :aria-expanded="cardOpen" :aria-controls="'repository-' + key"
          :aria-label="event.repository.name + ', ' + copy.repositoryInfo"
          @click="toggleCard" @keydown.esc="closeCard"
        >{{ event.repository.name }}</button>
        <span v-if="outcome">{{ outcome }}</span>
        <span v-if="event.relationship === 'accepted_pr'">@{{ event.actor.login }}</span>
      </div>
      <div v-if="cardOpen" :id="'repository-' + key" class="repository-card" @keydown.esc.stop="closeCard">
        <p class="card-name">{{ available?.fullName ?? event.repository.name }}</p>
        <div role="status" aria-live="polite">
          <p v-if="repository.state === 'loading'" class="subtle">{{ copy.repositoryLoading }}</p>
          <p v-else-if="repository.state === 'error'" class="subtle">
            {{ copy.repositoryError }}
            <button type="button" class="inline-control" @click="loadRepository">{{ copy.retry }}</button>
          </p>
          <p v-else-if="repository.state === 'ready' && !available">{{ copy.repositoryUnavailable }}</p>
        </div>
        <template v-if="available">
          <p>{{ available.description ?? copy.noDescription }}</p>
          <dl class="card-facts">
            <div v-if="available.language"><dt>{{ copy.primaryLanguage }}</dt><dd>{{ available.language }}</dd></div>
            <div v-if="available.topics.length"><dt>{{ copy.topics }}</dt><dd><span v-for="topic in available.topics" :key="topic" class="topic">{{ topic }}</span></dd></div>
            <div><dt>{{ copy.stars }}</dt><dd>{{ formatCount(available.stars, locale) }}</dd></div>
          </dl>
          <p class="subtle">{{ copy.repositoryFrom }} {{ civilDate(available.collectedAt, locale) }}</p>
        </template>
        <p v-if="repository.state === 'ready'" class="card-links">
          <a v-if="available" :href="available.url">{{ copy.openRepository }}</a>
          <a :href="context?.repositoryHref(event.repository.name)" @click="showRepository">{{ copy.onlyRepository }}</a>
        </p>
      </div>
      <div class="event-heading">
        <span class="event-title"><a :href="event.url">{{ event.subject }}</a></span>
        <button
          v-if="event.details" type="button" class="inline-control details-button"
          :aria-expanded="detailsOpen" :aria-controls="'detail-' + key"
          :aria-label="copy.details + ': ' + action + ', ' + event.subject"
          @click="toggleDetails"
        >{{ copy.details }}</button>
      </div>
      <section v-if="detailsOpen" :id="'detail-' + key" class="event-detail" :aria-label="detailLabel">
        <div role="status" aria-live="polite">
          <p v-if="detail.state === 'loading'" class="subtle">{{ copy.detailsLoading }}</p>
          <p v-else-if="detail.state === 'error'" class="subtle">
            {{ copy.detailsError }}
            <button type="button" class="inline-control" @click="loadDetail">{{ copy.retry }}</button>
          </p>
        </div>
        <template v-if="detail.value">
          <p class="detail-label">{{ detailLabel }}</p>
          <!-- Rendered only by the restricted Markdown renderer: no raw HTML, images or unsafe links. -->
          <!-- eslint-disable-next-line vue/no-v-html -->
          <div class="detail-text" v-html="rendered"></div>
          <p v-if="detail.value.truncated"><a :href="event.url">{{ copy.continueReading }}</a></p>
          <p class="subtle">{{ copy.captured }} {{ civilDate(detail.value.capturedAt, locale) }} · <a :href="event.url">{{ copy.viewOriginal }}</a></p>
        </template>
      </section>
    </div>
  </li>
</template>

<style scoped>
.event-row { display: grid; grid-template-columns: 3.5rem minmax(0, 1fr); gap: 10px; padding: 12px 2px; border-bottom: 1px solid var(--vp-c-divider); margin: 0; }
time { color: var(--vp-c-text-2); font-variant-numeric: tabular-nums; font-size: 14px; }
.event-content { min-width: 0; overflow-wrap: anywhere; }
.event-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; font-size: 13px; color: var(--vp-c-text-2); }
.event-meta strong { color: var(--vp-c-text-1); }
.event-heading { display: block; }
.event-title { margin-right: 6px; }
/* 44 px targets that keep the visible line height: the negative margin cancels the extra height. */
.timeline .inline-control {
  min-height: 44px; min-width: 44px; margin: -12px 0; padding: 0 6px; border: 0; background: none;
  font: inherit; color: var(--vp-c-brand-1); cursor: pointer; text-align: left;
}
.timeline .event-meta .repository-button { color: var(--vp-c-text-2); text-decoration: underline dotted; text-underline-offset: 3px; padding: 0; min-width: 0; }
.timeline .inline-control:hover { text-decoration: underline; }
.timeline .details-button { display: inline-flex; align-items: center; vertical-align: middle; font-size: 13px; padding: 0 4px; }
.timeline .details-button[aria-expanded="true"], .timeline .repository-button[aria-expanded="true"] { font-weight: 600; }
.repository-card, .event-detail {
  margin: 10px 0 4px; padding: 10px 12px; border: 1px solid var(--vp-c-divider); border-radius: 8px;
  background: var(--vp-c-bg-soft); font-size: 14px; min-width: 0;
}
.repository-card p, .event-detail p { margin: 4px 0; line-height: 1.5; }
.card-name, .detail-label { font-weight: 600; color: var(--vp-c-text-1); }
.card-facts { margin: 4px 0; display: flex; flex-wrap: wrap; gap: 4px 16px; }
.card-facts div { display: flex; gap: 6px; align-items: baseline; flex-wrap: wrap; }
.card-facts dt { color: var(--vp-c-text-2); }
.card-facts dd { margin: 0; display: flex; flex-wrap: wrap; gap: 4px; }
.topic { border: 1px solid var(--vp-c-divider); border-radius: 10px; padding: 0 8px; font-size: 12px; }
.card-links { display: flex; flex-wrap: wrap; gap: 4px 16px; }
.subtle { color: var(--vp-c-text-2); font-size: 13px; }
.detail-text { min-width: 0; overflow-wrap: anywhere; }
.detail-text :deep(.md-scroll) { overflow-x: auto; max-width: 100%; margin: 8px 0; }
.detail-text :deep(pre) { margin: 0; padding: 8px; background: var(--vp-c-bg-alt); border-radius: 6px; overflow-wrap: normal; white-space: pre; }
.detail-text :deep(table) { border-collapse: collapse; overflow-wrap: normal; }
.detail-text :deep(th), .detail-text :deep(td) { border: 1px solid var(--vp-c-divider); padding: 4px 8px; white-space: nowrap; }
.detail-text :deep(h1), .detail-text :deep(h2), .detail-text :deep(h3), .detail-text :deep(h4) { font-size: 15px; margin: 8px 0 4px; padding: 0; border: 0; }
.detail-text :deep(blockquote) { margin: 6px 0; padding-left: 10px; border-left: 3px solid var(--vp-c-divider); color: var(--vp-c-text-2); }
.detail-text :deep(ul), .detail-text :deep(ol) { margin: 4px 0; padding-left: 20px; }
.detail-text :deep(li) { margin: 2px 0; }
.detail-text :deep(input[type="checkbox"]) { margin-right: 4px; }
</style>
