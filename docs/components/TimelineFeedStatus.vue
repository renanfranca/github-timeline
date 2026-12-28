<script setup lang="ts">
import { computed, ref } from 'vue'

import { messages, type Locale } from './timeline/messages'

const props = defineProps<{
  loading: boolean
  failure: boolean
  retrying: boolean
  exhausted: boolean
  hasMore: boolean
  loadedCount: number
  availableCount: number
  hasManifest: boolean
  locale: Locale
}>()

const emit = defineEmits<{ retry: [] }>()
const copy = computed(() => messages[props.locale])
const panel = ref<HTMLElement>()
const retryButton = ref<HTMLButtonElement>()

const showStatus = computed(
  () =>
    props.loading || props.failure || props.retrying || props.exhausted || props.hasMore,
)

const statusText = computed(() => {
  if (props.loading) return copy.value.loading
  if (props.failure) return copy.value.error
  if (props.exhausted) return copy.value.end
  return props.hasMore ? copy.value.additional : ''
})

const hasRetry = computed(() => props.failure || props.retrying)

defineExpose({
  focusPanel(): void {
    panel.value?.focus({ preventScroll: true })
  },
  isRetryFocused(): boolean {
    return document.activeElement === retryButton.value
  },
})
</script>

<template>
  <div ref="panel" class="feed-status" role="status" aria-live="polite" tabindex="-1">
    <p v-if="showStatus">
      {{ statusText }}
      <span v-if="loading && hasManifest" class="subtle">
        {{ copy.progress }}: {{ loadedCount }} / {{ availableCount }}
      </span>
      <button
        v-if="hasRetry"
        ref="retryButton"
        type="button"
        :aria-disabled="retrying"
        @click="emit('retry')"
      >
        {{ copy.retry }}
      </button>
    </p>
  </div>
</template>

<style scoped>
.feed-status {
  color: var(--vp-c-text-2);
  font-size: 14px;
}
.subtle {
  font-size: 13px;
  color: var(--vp-c-text-2);
  margin: 2px 0;
  line-height: 1.5;
}
</style>
