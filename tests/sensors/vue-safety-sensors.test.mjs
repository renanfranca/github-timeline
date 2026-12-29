import { rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { ESLint } from 'eslint'
import { afterAll, describe, expect, it } from 'vitest'

const createdFixtures = []

afterAll(() => {
  for (const file of createdFixtures) {
    rmSync(file, { force: true })
  }
})

describe('vue template and script guards', () => {
  it('refuses void expressions inside vue script blocks', async () => {
    const fixture = path.resolve('docs/components/__vue-sensor-no-void__.vue')
    createdFixtures.push(fixture)
    writeFileSync(
      fixture,
      '<script setup lang="ts">\nconst task = Promise.resolve()\nvoid task\n</script>\n<template><div /></template>\n',
    )
    const eslint = new ESLint()
    const [result] = await eslint.lintFiles([fixture])

    expect(result.messages.map((message) => message.ruleId)).toContain('no-void')
  })

  it('narrows the vue/no-v-html exception to TimelineEventDetail.vue', async () => {
    const eslint = new ESLint()
    const eventConfig = await eslint.calculateConfigForFile(
      path.resolve('docs/components/TimelineEvent.vue'),
    )
    const detailConfig = await eslint.calculateConfigForFile(
      path.resolve('docs/components/TimelineEventDetail.vue'),
    )

    expect(eventConfig.rules['vue/no-v-html']?.[0]).toBe(2)
    expect(detailConfig.rules['vue/no-v-html']?.[0]).toBe(0)
  })
})
