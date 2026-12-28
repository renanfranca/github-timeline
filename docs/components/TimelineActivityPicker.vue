<script setup lang="ts">
import { computed, ref } from 'vue'

import type { ActivityFilter } from '../../src/timeline/filters'

import { activityGroups, messages, type Locale } from './timeline/messages'

const model = defineModel<ActivityFilter | ''>({ required: true })
const props = defineProps<{ locale: Locale }>()
const copy = computed(() => messages[props.locale])
const details = ref<HTMLDetailsElement>()

defineExpose({
  close(): void {
    if (details.value) details.value.open = false
  },
  isOpen(): boolean {
    return Boolean(details.value?.open)
  },
})
</script>

<template>
  <details ref="details" class="activity-picker">
    <summary :aria-label="copy.type" aria-describedby="draft-activity">
      {{ copy.type }} <strong id="draft-activity">{{ copy.activity[model] }}</strong>
    </summary>
    <div class="activity-options">
      <div v-for="column in activityGroups" :key="column[0].id" class="activity-column">
        <fieldset v-for="group in column" :key="group.id">
          <legend>{{ copy.groups[group.id] }}</legend>
          <label v-for="value in group.values" :key="value">
            <input v-model="model" type="radio" name="activity" :value="value" />
            <span>{{ copy.activity[value] }}</span>
          </label>
        </fieldset>
      </div>
    </div>
  </details>
</template>

<style scoped>
.activity-picker {
  min-width: 0;
  background: var(--vp-c-bg);
  border: 1px solid var(--vp-c-divider);
  border-radius: 5px;
}
.activity-picker summary {
  padding: 8px;
  cursor: pointer;
  color: var(--vp-c-text-2);
  font-size: 14px;
  overflow-wrap: anywhere;
}
.activity-picker summary strong {
  margin-inline-start: 4px;
  color: var(--vp-c-text-1);
}
.activity-picker summary:focus-visible {
  outline: 2px solid var(--vp-c-brand-1);
  outline-offset: 3px;
}
.activity-options {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 250px), 1fr));
  gap: 12px;
  padding: 4px 12px 12px;
}
.activity-column {
  display: grid;
  align-content: start;
  gap: 12px;
  min-width: 0;
}
.activity-options fieldset {
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}
.activity-options legend {
  max-width: 100%;
  padding: 0;
  color: var(--vp-c-text-1);
  font-size: 14px;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.activity-options label {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 8px;
  padding: 5px 0;
  min-height: 32px;
  min-width: 0;
  color: var(--vp-c-text-2);
  font-size: 14px;
  cursor: pointer;
}
.activity-options label span {
  min-width: 0;
  overflow-wrap: anywhere;
}
.activity-options input {
  appearance: auto;
  flex: 0 0 16px;
  width: 16px;
  height: 16px;
  min-width: 0;
  margin: 0;
  padding: 0;
  accent-color: var(--vp-c-brand-1);
  cursor: pointer;
}
</style>
