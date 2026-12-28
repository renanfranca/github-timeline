<script setup lang="ts">
import { withBase } from 'vitepress'
import { computed, ref, watch } from 'vue'

import { messages, type Locale } from './timeline/messages'

const props = defineProps<{
  locale: Locale
  queryString: string
  hasSelection: boolean
}>()

const copy = computed(() => messages[props.locale])
const clipboardStatus = ref('')
const otherLocale = computed(
  () => withBase(props.locale === 'en' ? '/pt/' : '/') + props.queryString,
)

watch(
  () => props.queryString,
  () => {
    clipboardStatus.value = ''
  },
)

async function copyLink(): Promise<void> {
  try {
    await navigator.clipboard.writeText(window.location.href)
    clipboardStatus.value = copy.value.copied
  } catch {
    clipboardStatus.value = copy.value.copyFailed
  }
}

function hasModifier(event: MouseEvent): boolean {
  return event.metaKey || event.ctrlKey || event.shiftKey || event.altKey
}

function switchLocale(event: MouseEvent): void {
  if (hasModifier(event)) return
  event.preventDefault()
  event.stopPropagation()
  window.location.assign(otherLocale.value)
}
</script>

<template>
  <div class="selection-actions">
    <a :href="otherLocale" @click="switchLocale">{{ copy.language }}</a>
    <button v-if="hasSelection" type="button" @click="copyLink">{{ copy.copy }}</button>
    <span role="status">{{ clipboardStatus }}</span>
  </div>
</template>

<style scoped>
.selection-actions {
  margin: 6px 0;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}
</style>
